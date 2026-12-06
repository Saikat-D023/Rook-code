import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SandboxOperations, type SandboxHandle } from "./operations.ts";
import { LocalOperations } from "../operations.ts";

let dir: string;
let commands: string[];
let closed: number;

/** A fake sandbox that really runs POSIX sh in a temp dir, like the providers' exec. */
function fakeSandbox(root: string): SandboxHandle {
    return {
        branch: "rook/test",
        worktreePath: root,
        async exec(command, options) {
            commands.push(command);
            // Async like the real providers, so close() can race an in-flight command.
            const proc = Bun.spawn(["sh", "-c", command], {
                cwd: root, stdout: "pipe", stderr: "pipe",
                stdin: options?.stdin !== undefined ? new Blob([options.stdin]) : "ignore",
            });
            const [stdout, stderr, exitCode] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
            return { stdout, stderr, exitCode };
        },
        async close() {
            closed++;
            return {};
        },
    };
}

beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "rook-sbx-"));
    commands = [];
    closed = 0;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const ops = (over: Partial<ConstructorParameters<typeof SandboxOperations>[0]> = {}) =>
    new SandboxOperations({ create: async () => fakeSandbox(dir), branch: "rook/test", label: "test", ...over });

describe("file operations through the sandbox shell", () => {
    test("write then read, with spaces and quotes in path and content", async () => {
        const o = ops();
        expect(await o.writeFile("sub dir/it's.txt", "a 'quoted' $HOME `x`\n")).toBe("[Sandbox] Wrote to sub dir/it's.txt");
        expect(fs.readFileSync(path.join(dir, "sub dir", "it's.txt"), "utf-8")).toBe("a 'quoted' $HOME `x`\n");
        expect(await o.readFile("sub dir/it's.txt")).toBe("a 'quoted' $HOME `x`\n");
    });

    test("edit replaces like LocalOperations", async () => {
        fs.writeFileSync(path.join(dir, "c.json"), '{"port": 3000}');
        const o = ops();
        expect(await o.editFile("c.json", "3000", "8080")).toBe("[Sandbox] Edited c.json");
        expect(fs.readFileSync(path.join(dir, "c.json"), "utf-8")).toBe('{"port": 8080}');
    });

    test("reading a missing file throws", async () => {
        await expect(ops().readFile("nope.txt")).rejects.toThrow();
    });

    test("paths cannot escape the repo", async () => {
        const o = ops();
        await expect(o.readFile("../secret")).rejects.toThrow(/outside the workspace/);
        await expect(o.writeFile("/etc/passwd", "x")).rejects.toThrow(/outside the workspace/);
        await expect(o.readFile("C:\\Windows\\win.ini")).rejects.toThrow(/outside the workspace/);
        expect(commands).toHaveLength(0);
    });

    test("subdirectory prefix is applied to paths and bash", async () => {
        fs.mkdirSync(path.join(dir, "pkg"));
        const o = ops({ prefix: "pkg" });
        await o.writeFile("x.txt", "in pkg");
        expect(fs.existsSync(path.join(dir, "pkg", "x.txt"))).toBe(true);
        expect(await o.executeBash("ls")).toContain("x.txt");
    });
});

describe("bash", () => {
    test("output format matches LocalOperations", async () => {
        const o = ops();
        expect(await o.executeBash("echo hi")).toBe("stdout:\nhi\n\n");
        expect(await o.executeBash("true")).toBe("[Sandbox] Command executed successfully with no output.");
        const err = await o.executeBash("echo bad >&2; exit 3");
        expect(err).toStartWith("[Sandbox Error] Command failed (exit 3):");
        expect(err).toContain("bad");
    });
});

describe("lifecycle", () => {
    test("sandbox is created lazily, once", async () => {
        let created = 0;
        const o = ops({ create: async () => { created++; return fakeSandbox(dir); } });
        expect(created).toBe(0);
        await o.executeBash("true");
        await o.executeBash("true");
        expect(created).toBe(1);
    });

    test("close commits the session branch, then closes", async () => {
        const o = ops();
        await o.executeBash("true");
        const res = await o.close();
        expect(res).toMatchObject({ branch: "rook/test" });
        expect(commands.at(-1)).toContain("safe.directory=*");
        expect(commands.at(-1)).toContain("commit");
        expect(closed).toBe(1);
    });

    test("close passes extra git config to the commit (e.g. CRLF normalisation for Windows hosts)", async () => {
        const o = ops({ commitGitConfig: ["core.autocrlf=input"] });
        await o.executeBash("true");
        await o.close();
        expect(commands.at(-1)).toContain("-c 'core.autocrlf=input' add -A");
    });

    test("close without any tool call creates nothing", async () => {
        let created = 0;
        const o = ops({ create: async () => { created++; return fakeSandbox(dir); } });
        expect(await o.close()).toBeNull();
        expect(created).toBe(0);
    });

    test("creation failure falls back to local when allowed (auto mode)", async () => {
        const warnings: string[] = [];
        const o = ops({
            create: async () => { throw new Error("seatbelt unavailable"); },
            fallback: new LocalOperations(dir),
            onWarn: w => warnings.push(w),
        });
        expect(await o.writeFile("f.txt", "x")).toStartWith("[Local]");
        expect(warnings.join()).toContain("seatbelt unavailable");
        expect(await o.close()).toBeNull();
    });

    test("creation failure is an error when the provider was explicit", async () => {
        const o = ops({ create: async () => { throw new Error("DAYTONA_API_KEY missing"); } });
        await expect(o.executeBash("true")).rejects.toThrow(/DAYTONA_API_KEY missing/);
    });
});

describe("review fixes", () => {
    test("start() creates eagerly and reports the outcome", async () => {
        let created = 0;
        const o = ops({ create: async () => { created++; return fakeSandbox(dir); } });
        expect(await o.start()).toBe("sandbox");
        expect(created).toBe(1);

        const fb = ops({ create: async () => { throw new Error("no bwrap"); }, fallback: new LocalOperations(dir) });
        expect(await fb.start()).toBe("local");
        expect(fb.fallbackReason).toBe("no bwrap");

        await expect(ops({ create: async () => { throw new Error("no key"); } }).start()).rejects.toThrow(/no key/);
    });

    test("close is idempotent, waits for in-flight commands, and blocks later ones", async () => {
        const o = ops();
        const slow = o.executeBash("sleep 0.3; echo late > late.txt");
        const [a, b] = await Promise.all([o.close(), o.close()]);
        expect(a).toBe(b);
        expect(closed).toBe(1);
        expect(await slow).toBe("[Sandbox] Command executed successfully with no output.");
        expect(commands.findIndex(c => c.includes("commit"))).toBeGreaterThan(commands.findIndex(c => c.includes("sleep")));
        await expect(o.executeBash("true")).rejects.toThrow(/closed/);
    });

    test("close does not wait forever for a hung command", async () => {
        const o = ops({ closeWaitMs: 200 });
        void o.executeBash("sleep 5").catch(() => {});
        await Bun.sleep(50);
        const t = performance.now();
        await o.close();
        expect(performance.now() - t).toBeLessThan(2000);
        expect(closed).toBe(1);
    });

    test("a failed session commit is reported, and hooks are skipped", async () => {
        const warnings: string[] = [];
        const o = ops({ onWarn: w => warnings.push(w) }); // the temp dir is not a git repo, so the commit fails
        await o.executeBash("true");
        await o.close();
        expect(commands.at(-1)).toContain("--no-verify");
        expect(warnings.join()).toContain("Could not commit the session");
    });

    test("absolute paths inside the project map to the sandbox; outside are denied", async () => {
        const o = ops({ hostRoot: dir });
        await o.writeFile(path.join(dir, "abs.txt"), "x");
        expect(fs.readFileSync(path.join(dir, "abs.txt"), "utf-8")).toBe("x");
        await expect(o.readFile(path.join(path.dirname(dir), "elsewhere.txt"))).rejects.toThrow(/outside the workspace/);
    });

    test("edit treats the replacement literally and fails loudly when the text is missing", async () => {
        fs.writeFileSync(path.join(dir, "p.txt"), "price: 10");
        const o = ops();
        await o.editFile("p.txt", "10", "$& USD $1");
        expect(fs.readFileSync(path.join(dir, "p.txt"), "utf-8")).toBe("price: $& USD $1");
        await expect(o.editFile("p.txt", "not there", "x")).rejects.toThrow(/not found/);
    });

    test("bash with a prefix cannot escape it via ||", async () => {
        const o = ops({ prefix: "missing-dir" });
        const out = await o.executeBash("false || echo ran-at-root");
        expect(out).toStartWith("[Sandbox Error]");
        expect(out).not.toContain("ran-at-root");
    });
});
