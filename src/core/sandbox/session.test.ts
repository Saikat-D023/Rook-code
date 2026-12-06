import { test, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createSessionOperations, withSetupHint } from "./session.ts";

let dir: string;
const saved = process.env.ROOK_SANDBOX;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "rook-session-")); });
afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    if (saved === undefined) delete process.env.ROOK_SANDBOX; else process.env.ROOK_SANDBOX = saved;
});

const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: dir });

test("cloud provider errors carry the setup hint, whatever stage they fail at", () => {
    const err = withSetupHint("daytona", new Error("Cannot find module '@daytona/sdk'"));
    expect(err.message).toContain("Cannot find module '@daytona/sdk'");
    expect(err.message).toContain("bun add @daytona/sdk");
    expect(err.message).toContain("DAYTONA_API_KEY");
    expect(withSetupHint("docker", new Error("Image 'rook-sandbox' not found locally")).message).toContain("rook sandbox build");
    expect(withSetupHint("podman", new Error("x")).message).toContain("rook sandbox build podman");
    expect(withSetupHint("seatbelt", new Error("x")).message).toBe("x");
});

test("a repo with no commits is rejected up front for an explicit provider", () => {
    git("init", "-q");
    process.env.ROOK_SANDBOX = "docker";
    expect(() => createSessionOperations(dir, "s1")).toThrow(/at least one commit/);
});

test("auto mode in a repo with no commits runs locally and says why", async () => {
    git("init", "-q");
    process.env.ROOK_SANDBOX = "auto";
    const s = createSessionOperations(dir, "s1");
    expect(s.sandbox).toBeNull();
    expect(await s.start()).toMatch(/locally/);
});

test("setup hints don't eat the end of the original message", () => {
    expect(withSetupHint("docker", new Error("missing keys")).message).toStartWith("missing keys. To use docker");
    expect(withSetupHint("docker", new Error("Build it first.. ")).message).toStartWith("Build it first. To use docker");
});
