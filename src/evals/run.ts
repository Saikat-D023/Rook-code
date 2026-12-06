/**
 * run.ts — Eval harness. Runs every task k times, each trial isolated in a fresh temp dir,
 * grades outcomes with code checks (+ optional LLM judge), and writes .rook/evals/<id>.json.
 *
 *   bun run src/evals/run.ts [--k 3] [--task id,id] [--kind regression|capability] [--no-judge] [--keep] [--strict]
 *                            [--sandbox docker|podman|seatbelt|bwrap|daytona|e2b|modal|vercel|sprites]
 *
 * --sandbox runs each trial's tools in that Sandcastle sandbox, the way users run rook (ADR 0004):
 * the workdir becomes a git repo, the agent works on a branch, and the branch is merged back before grading.
 * Without it, trials run tools locally (ROOK_SANDBOX=local) in their temp dir.
 *
 * Exit code: 0 if the gate passes (or is n/a, unless --strict), 1 otherwise, 2 if the harness crashes.
 * Env: ROOK_EVAL_K, ROOK_EVAL_THRESHOLD (default 80), ROOK_EVAL_TIMEOUT_MS (default 180000), ROOK_JUDGE_MODEL.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { EVALS_DIR } from "../core/rook-dir.ts";
import { getCost } from "../core/ops/rates.ts";
import { TASKS, type EvalTask } from "./tasks.ts";
import { runCheck, isToolError } from "./graders.ts";
import { createJudgeClient, judgeModel, judgeTaskCompletion } from "./judge/judge.ts";
import { parseTrialOutput, type TrialOutput } from "./trial-output.ts";
import { summarizeRun, computeGate, type EvalReport, type TaskRecord, type TrialRecord } from "./report.ts";
import type { ModelClient } from "../core/model-client.ts";
import { SANDBOX_PROVIDERS, isProvider, type SandboxProviderName } from "../core/sandbox/select.ts";

const TRIAL_SCRIPT = path.join(import.meta.dir, "trial.ts");

interface Options {
    k: number;
    taskIds: string[] | null;
    kind: EvalTask["kind"] | null;
    judge: boolean;
    keep: boolean;
    strict: boolean;
    sandbox: SandboxProviderName | null;
}

function parseArgs(argv: string[]): Options {
    const opts: Options = { k: Number(process.env.ROOK_EVAL_K ?? 3), taskIds: null, kind: null, judge: true, keep: false, strict: false, sandbox: null };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === "--k") opts.k = Number(argv[++i]);
        else if (a === "--task") opts.taskIds = (argv[++i] ?? "").split(",").filter(Boolean);
        else if (a === "--kind") {
            const v = argv[++i];
            if (v !== "regression" && v !== "capability") throw new Error(`--kind must be regression or capability, got ${v}`);
            opts.kind = v;
        }
        else if (a === "--no-judge") opts.judge = false;
        else if (a === "--keep") opts.keep = true;
        else if (a === "--strict") opts.strict = true;
        else if (a === "--sandbox") {
            const v = argv[++i] ?? "";
            if (!isProvider(v)) throw new Error(`--sandbox must be one of ${SANDBOX_PROVIDERS.join(", ")}, got ${v}`);
            opts.sandbox = v;
        }
        else throw new Error(`unknown argument: ${a}`);
    }
    if (!Number.isInteger(opts.k) || opts.k < 1) throw new Error(`--k must be a positive integer, got ${opts.k}`);
    return opts;
}

function selectTasks(opts: Options): EvalTask[] {
    const unknown = (opts.taskIds ?? []).filter(id => !TASKS.some(t => t.id === id));
    if (unknown.length) throw new Error(`unknown task(s): ${unknown.join(", ")}. Known: ${TASKS.map(t => t.id).join(", ")}`);
    return TASKS.filter(t => (!opts.taskIds || opts.taskIds.includes(t.id)) && (!opts.kind || t.kind === opts.kind));
}

function git(cwd: string, args: string[]): { ok: boolean; out: string } {
    const res = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
    return { ok: res.exitCode === 0, out: (res.stdout.toString() + res.stderr.toString()).trim() };
}

function seedWorkdir(task: EvalTask, asGitRepo: boolean): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `rook-eval-${task.id}-`));
    for (const [rel, content] of Object.entries(task.fixtures ?? {})) {
        const p = path.join(dir, rel);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, content);
    }
    if (asGitRepo) {
        const steps = [["init", "-q"], ["add", "-A"], ["-c", "user.name=rook-eval", "-c", "user.email=eval@localhost", "commit", "-q", "--allow-empty", "-m", "fixtures"]];
        for (const args of steps) {
            const r = git(dir, args);
            if (!r.ok) throw new Error(`could not seed git workdir (git ${args.join(" ")}): ${r.out}`);
        }
    }
    return dir;
}

function isPriced(model: string): boolean {
    return getCost(model, 1_000_000, 1_000_000) > 0;
}

async function spawnTrial(task: EvalTask, workdir: string, sandbox: SandboxProviderName | null): Promise<{ out: TrialOutput | null; error: string | null }> {
    // Result and logs go to files outside the workdir: no pipes for leftover grandchildren (e.g. bash-tool
    // processes after a timeout on Windows) to hold open, and nothing the agent can read or overwrite.
    const io = fs.mkdtempSync(path.join(os.tmpdir(), `rook-eval-io-`));
    const outPath = path.join(io, "result.json");
    const logPath = path.join(io, "trial.log");
    const env: Record<string, string | undefined> = { ...process.env, ROOK_EVAL_PROMPT: task.prompt, ROOK_EVAL_OUT: outPath };
    delete env.ROOK_GRAPH_WORKFLOWS; // the graph route bypasses the loop and reports no tool calls or tokens
    env.ROOK_SANDBOX = sandbox ?? "local";
    const timeoutMs = Number(process.env.ROOK_EVAL_TIMEOUT_MS ?? 180_000);
    env.ROOK_EVAL_DEADLINE_MS = String(Math.max(Math.round(timeoutMs * 0.75), timeoutMs - 30_000));

    try {
        const proc = Bun.spawn([process.execPath, "run", TRIAL_SCRIPT], {
            cwd: workdir,
            env,
            stdin: "ignore",
            stdout: Bun.file(logPath),
            stderr: Bun.file(logPath),
            timeout: timeoutMs,
        });
        const code = await proc.exited;
        const read = (p: string) => (fs.existsSync(p) ? fs.readFileSync(p, "utf-8") : null);
        return parseTrialOutput(read(outPath), code, proc.signalCode ?? null, read(logPath) ?? "");
    } finally {
        removeDir(io);
    }
}

function removeDir(dir: string): void {
    try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    } catch (err) {
        console.warn(`    could not remove ${dir}: ${err instanceof Error ? err.message : err}`);
    }
}

async function runTrial(task: EvalTask, n: number, judge: ModelClient | null, opts: Options): Promise<{ record: TrialRecord; model: string | null }> {
    const workdir = seedWorkdir(task, opts.sandbox !== null);
    try {
        let { out, error } = await spawnTrial(task, workdir, opts.sandbox);
        // Sandboxed edits land on the session branch; bring them into the workdir so outcome checks see them.
        if (out?.sandboxBranch) {
            const merged = git(workdir, ["merge", "-q", "--ff-only", out.sandboxBranch]);
            if (!merged.ok) ({ out, error } = { out: null, error: `could not merge sandbox branch ${out.sandboxBranch}: ${merged.out}` });
        }
        if (!out) {
            return {
                model: null,
                record: {
                    trial: n, pass: false, checks: [], judge: null, reply: "", toolCalls: [], steps: 0, hit_iteration_limit: false,
                    tokens: { prompt: 0, completion: 0 }, llm_calls: 0, cost_usd: null, latency_ms: null, error,
                },
            };
        }

        const transcript = { reply: out.reply, toolCalls: out.toolCalls };
        const checks = task.checks.map(c => runCheck(c, transcript, workdir));
        return {
            model: out.model,
            record: {
                trial: n,
                pass: checks.every(c => c.pass),
                checks,
                judge: judge ? await judgeTaskCompletion(judge, task.prompt, transcript) : null,
                reply: out.reply,
                toolCalls: out.toolCalls.map(tc => ({ ...tc, error: isToolError(tc.output) })),
                steps: out.iterations,
                hit_iteration_limit: out.hitIterationLimit,
                tokens: { prompt: out.usage.prompt_tokens, completion: out.usage.completion_tokens },
                llm_calls: out.usage.llm_calls,
                cost_usd: isPriced(out.model) ? getCost(out.model, out.usage.prompt_tokens, out.usage.completion_tokens) : null,
                latency_ms: out.latency_ms,
                error: null,
            },
        };
    } finally {
        if (opts.keep) console.log(`    kept workdir: ${workdir}`);
        else removeDir(workdir);
    }
}

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);

function printReport(r: EvalReport, file: string): void {
    const s = r.summary;
    console.log("\n" + "=".repeat(78));
    console.log(`${"task".padEnd(26)}${"kind".padEnd(12)}${"pass".padEnd(8)}${`pass@${r.k}`.padEnd(9)}${`pass^${r.k}`.padEnd(9)}judge`);
    for (const t of r.tasks) {
        console.log(`${t.id.padEnd(26)}${t.kind.padEnd(12)}${`${t.passes}/${t.n}`.padEnd(8)}${pct(t.pass_at_k).padEnd(9)}${pct(t.pass_hat_k).padEnd(9)}${pct(t.judge_mean)}`);
    }
    console.log("-".repeat(78));
    console.log(`regression   pass ${pct(s.regression.pass_rate)}  pass@${r.k} ${pct(s.regression.pass_at_k)}  pass^${r.k} ${pct(s.regression.pass_hat_k)}  (${s.regression.tasks} tasks)`);
    console.log(`capability   pass ${pct(s.capability.pass_rate)}  pass@${r.k} ${pct(s.capability.pass_at_k)}  pass^${r.k} ${pct(s.capability.pass_hat_k)}  (${s.capability.tasks} tasks)`);
    console.log(`judge        task completion ${pct(s.judge.mean)}  (${s.judge.scored} scored, ${s.judge.unknown} unknown, ${s.judge.errors} errors)`);
    console.log(`latency      p50 ${s.latency_ms.p50 ?? "—"} ms  p95 ${s.latency_ms.p95 ?? "—"} ms`);
    console.log(`tokens       ${s.tokens.prompt} in / ${s.tokens.completion} out   cost ${s.cost_usd === null ? "unpriced" : `$${s.cost_usd.toFixed(4)}`}${s.unpriced_trials ? ` (${s.unpriced_trials} unpriced trials)` : ""}`);
    console.log(`behaviour    steps ${s.mean_steps?.toFixed(1) ?? "—"}  tool calls ${s.mean_tool_calls?.toFixed(1) ?? "—"}  tool errors ${pct(s.tool_error_rate)}  iter-limit ${pct(s.iteration_limit_rate)}  harness errors ${s.harness_errors}`);
    console.log(`execution    ${r.sandbox ? `${r.sandbox} sandbox (latency includes sandbox setup)` : "local, no sandbox"}`);
    console.log(`gate         ${r.gate.metric} ${pct(r.gate.value)} vs ${r.gate.threshold}% → ${r.gate.verdict.toUpperCase()}`);
    console.log(`report       ${file}`);
}

async function main() {
    const opts = parseArgs(process.argv.slice(2));
    const tasks = selectTasks(opts);
    const threshold = Number(process.env.ROOK_EVAL_THRESHOLD ?? 80);
    const startedAt = new Date();
    const judge = opts.judge ? createJudgeClient() : null;

    console.log(`Running ${tasks.length} tasks × k=${opts.k}${judge ? `, judge ${judgeModel()}` : ", no judge"}, tools ${opts.sandbox ? `in ${opts.sandbox} sandbox` : "local"}`);

    let model: string | null = null;
    const records: TaskRecord[] = [];
    for (const task of tasks) {
        const trials: TrialRecord[] = [];
        for (let i = 1; i <= opts.k; i++) {
            const { record, model: m } = await runTrial(task, i, judge, opts);
            model ??= m;
            trials.push(record);
            const failed = record.checks.filter(c => !c.pass).map(c => `${c.check}: ${c.detail}`);
            const note = record.error ?? failed.join("; ");
            console.log(`  ${task.id} #${i} ${record.pass ? "PASS" : "FAIL"}${record.judge ? ` judge=${record.judge.verdict}` : ""}${note ? `  ${note.slice(0, 200)}` : ""}`);
        }
        records.push({ id: task.id, kind: task.kind, prompt: task.prompt, trials });
    }

    const { summary, perTask } = summarizeRun(records, opts.k);
    const id = startedAt.toISOString().replace(/[:.]/g, "-");
    const report: EvalReport = {
        id,
        started_at: startedAt.toISOString(),
        finished_at: new Date().toISOString(),
        model: model ?? "unknown",
        judge_model: judge ? judgeModel() : null,
        sandbox: opts.sandbox,
        k: opts.k,
        summary,
        gate: computeGate(summary, threshold),
        tasks: perTask.map((t, i) => ({ ...t, trials: records[i]!.trials })),
    };

    fs.mkdirSync(EVALS_DIR, { recursive: true });
    const file = path.join(EVALS_DIR, `${id}.json`);
    fs.writeFileSync(file, JSON.stringify(report, null, 2));
    printReport(report, file);
    process.exit(report.gate.verdict === "pass" || (report.gate.verdict === "n/a" && !opts.strict) ? 0 : 1);
}

main().catch((err: unknown) => {
    console.error("Eval run crashed:", err instanceof Error ? err.message : err);
    process.exit(2);
});
