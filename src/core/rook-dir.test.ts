import { test, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { migrateLegacyState } from "./rook-dir.ts";

let cwd: string;
let home: string;
beforeEach(() => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "rook-mig-cwd-"));
    home = fs.mkdtempSync(path.join(os.tmpdir(), "rook-mig-home-"));
});
afterEach(() => {
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
});

test("moves a project's .tau/ to .rook/, keeping its contents", () => {
    fs.mkdirSync(path.join(cwd, ".tau", "evals"), { recursive: true });
    fs.writeFileSync(path.join(cwd, ".tau", "SOUL.md"), "soul");
    const notes = migrateLegacyState(cwd, home, {});
    expect(fs.existsSync(path.join(cwd, ".tau"))).toBe(false);
    expect(fs.readFileSync(path.join(cwd, ".rook", "SOUL.md"), "utf-8")).toBe("soul");
    expect(fs.existsSync(path.join(cwd, ".rook", "evals"))).toBe(true);
    expect(notes.join()).toContain(".rook");
});

test("never overwrites an existing .rook/", () => {
    fs.mkdirSync(path.join(cwd, ".tau"));
    fs.mkdirSync(path.join(cwd, ".rook"));
    fs.writeFileSync(path.join(cwd, ".rook", "SOUL.md"), "new");
    migrateLegacyState(cwd, home, {});
    expect(fs.existsSync(path.join(cwd, ".tau"))).toBe(true);
    expect(fs.readFileSync(path.join(cwd, ".rook", "SOUL.md"), "utf-8")).toBe("new");
});

test("copies the login from ~/.taucode, leaving the old file in place", () => {
    fs.mkdirSync(path.join(home, ".taucode"));
    fs.writeFileSync(path.join(home, ".taucode", "auth.json"), '{"providers":{}}');
    migrateLegacyState(cwd, home, {});
    expect(fs.readFileSync(path.join(home, ".rook", "auth.json"), "utf-8")).toBe('{"providers":{}}');
    expect(fs.existsSync(path.join(home, ".taucode", "auth.json"))).toBe(true);

    fs.writeFileSync(path.join(home, ".rook", "auth.json"), "kept");
    migrateLegacyState(cwd, home, {});
    expect(fs.readFileSync(path.join(home, ".rook", "auth.json"), "utf-8")).toBe("kept");
});

test("old TAU_* env vars still work, without overriding ROOK_*", () => {
    const env: Record<string, string | undefined> = { TAU_SANDBOX: "docker", TAU_EVAL_K: "5", ROOK_EVAL_K: "2" };
    const notes = migrateLegacyState(cwd, home, env);
    expect(env.ROOK_SANDBOX).toBe("docker");
    expect(env.ROOK_EVAL_K).toBe("2");
    expect(notes.join()).toContain("TAU_SANDBOX");
});

test("nothing to migrate means no notes", () => {
    expect(migrateLegacyState(cwd, home, {})).toEqual([]);
});
