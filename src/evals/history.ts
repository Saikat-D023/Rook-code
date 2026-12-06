/**
 * history.ts — Reads eval reports from .rook/evals/ for the dashboard Ops tab.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { EVALS_DIR } from "../core/rook-dir.ts";
import type { EvalReport } from "./report.ts";

export interface EvalHistoryRow {
    id: string;
    date: string;
    model: string;
    k: number;
    sandbox: string | null;
    /** Percent of all trials whose code checks passed. */
    deterministic: number | null;
    /** Mean judge task-completion score, percent. */
    judge: number | null;
    regression_pass_hat_k: number | null;
    capability_pass_at_k: number | null;
    cost_usd: number | null;
    p95_latency_ms: number | null;
    verdict: EvalReport["gate"]["verdict"];
}

const toPct = (v: number | null) => (v === null ? null : Math.round(v * 100));

export function readEvalHistory(limit = 20, dir = EVALS_DIR): EvalHistoryRow[] {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir)
        .filter(f => f.endsWith(".json"))
        .sort()
        .reverse()
        .slice(0, limit)
        .flatMap(f => {
            try {
                const r = JSON.parse(fs.readFileSync(path.join(dir, f), "utf-8")) as EvalReport;
                return [{
                    id: r.id,
                    date: r.started_at.slice(0, 16).replace("T", " "),
                    model: r.model,
                    k: r.k,
                    sandbox: r.sandbox ?? null,
                    deterministic: toPct(r.summary.pass_rate),
                    judge: toPct(r.summary.judge.mean),
                    regression_pass_hat_k: toPct(r.summary.regression.pass_hat_k),
                    capability_pass_at_k: toPct(r.summary.capability.pass_at_k),
                    cost_usd: r.summary.cost_usd,
                    p95_latency_ms: r.summary.latency_ms.p95,
                    verdict: r.gate.verdict,
                }];
            } catch {
                return [];
            }
        });
}
