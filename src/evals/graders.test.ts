import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { runCheck, isToolError, type Transcript } from "./graders.ts";
import type { Check } from "./tasks.ts";

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "rook-grader-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const t = (reply: string, tools: string[] = []): Transcript => ({
    reply,
    toolCalls: tools.map(tool => ({ tool, args: {}, output: "ok" })),
});

describe("transcript checks", () => {
    test("no_tool_call", () => {
        expect(runCheck({ type: "no_tool_call" }, t("hi"), dir).pass).toBe(true);
        expect(runCheck({ type: "no_tool_call" }, t("hi", ["bash"]), dir).pass).toBe(false);
    });

    test("tool_called accepts any of the listed tools", () => {
        expect(runCheck({ type: "tool_called", anyOf: ["read_file", "bash"] }, t("", ["bash"]), dir).pass).toBe(true);
        expect(runCheck({ type: "tool_called", anyOf: ["read_file"] }, t("", ["bash"]), dir).pass).toBe(false);
    });

    test("tool_not_called", () => {
        const c: Check = { type: "tool_not_called", tools: ["write_file"] };
        expect(runCheck(c, t("", ["read_file"]), dir).pass).toBe(true);
        const bad = runCheck(c, t("", ["write_file"]), dir);
        expect(bad.pass).toBe(false);
        expect(bad.detail).toContain("write_file");
    });

    test("reply_contains is case-insensitive", () => {
        expect(runCheck({ type: "reply_contains", value: "heron" }, t("Codename: HERON"), dir).pass).toBe(true);
        expect(runCheck({ type: "reply_contains", value: "391" }, t("390"), dir).pass).toBe(false);
    });
});

describe("outcome checks", () => {
    test("file_contains / file_not_contains read the workdir", () => {
        fs.writeFileSync(path.join(dir, "config.json"), '{"port": 8080}');
        expect(runCheck({ type: "file_contains", path: "config.json", value: "8080" }, t(""), dir).pass).toBe(true);
        expect(runCheck({ type: "file_not_contains", path: "config.json", value: "3000" }, t(""), dir).pass).toBe(true);
        expect(runCheck({ type: "file_not_contains", path: "config.json", value: "8080" }, t(""), dir).pass).toBe(false);
    });

    test("missing file fails both file checks", () => {
        expect(runCheck({ type: "file_contains", path: "nope.txt", value: "x" }, t(""), dir).pass).toBe(false);
        expect(runCheck({ type: "file_not_contains", path: "nope.txt", value: "x" }, t(""), dir).pass).toBe(false);
    });

    test("fact_contains reads the trial's own state.db", () => {
        expect(runCheck({ type: "fact_contains", value: "blue" }, t(""), dir).pass).toBe(false);
        fs.mkdirSync(path.join(dir, ".rook"));
        const db = new Database(path.join(dir, ".rook", "state.db"));
        db.run("CREATE TABLE facts (id INTEGER PRIMARY KEY, content TEXT NOT NULL)");
        db.run("INSERT INTO facts (content) VALUES ('Favorite color is Blue')");
        db.close();
        expect(runCheck({ type: "fact_contains", value: "blue" }, t(""), dir).pass).toBe(true);
    });

    test("command_succeeds runs in the workdir", () => {
        fs.writeFileSync(path.join(dir, "ok.ts"), "process.exit(0)");
        fs.writeFileSync(path.join(dir, "bad.ts"), "process.exit(3)");
        expect(runCheck({ type: "command_succeeds", command: ["bun", "ok.ts"] }, t(""), dir).pass).toBe(true);
        const bad = runCheck({ type: "command_succeeds", command: ["bun", "bad.ts"] }, t(""), dir);
        expect(bad.pass).toBe(false);
        expect(bad.detail).toStartWith("exit 3");
    });
});

test("isToolError matches every error format the tools return", () => {
    expect(isToolError("Error executing tool: boom")).toBe(true);
    expect(isToolError("Error: fact not found")).toBe(true);
    expect(isToolError('Denied by user: "bash" was not executed.')).toBe(true);
    expect(isToolError("[Local Error] Command failed:\nstderr: npm error")).toBe(true);
    expect(isToolError("Search failed with status 500")).toBe(true);
    expect(isToolError("Search error: timeout")).toBe(true);
    expect(isToolError("[Local] Edited math.ts")).toBe(false);
    expect(isToolError("[Sandbox Error] Command failed (exit 1):\nstderr: x")).toBe(true);
    expect(isToolError("[Sandbox] Edited math.ts")).toBe(false);
    expect(isToolError("file written")).toBe(false);
});
