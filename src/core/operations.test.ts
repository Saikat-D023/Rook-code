import { test, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { LocalOperations } from "./operations.ts";

let base: string;
let proj: string;
beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "rook-local-"));
    proj = path.join(base, "proj");
    fs.mkdirSync(proj);
    fs.mkdirSync(path.join(base, "proj-evil"));
    fs.writeFileSync(path.join(base, "proj-evil", "secret.txt"), "s");
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

test("a sibling directory sharing the project's name prefix is outside the workspace", async () => {
    const o = new LocalOperations(proj);
    await expect(o.readFile("../proj-evil/secret.txt")).rejects.toThrow(/outside the workspace/);
    await expect(o.readFile(path.join(base, "proj-evil", "secret.txt"))).rejects.toThrow(/outside the workspace/);
});

test("edit treats the replacement literally and fails loudly when the text is missing", async () => {
    fs.writeFileSync(path.join(proj, "p.txt"), "price: 10");
    const o = new LocalOperations(proj);
    await o.editFile("p.txt", "10", "$& USD");
    expect(fs.readFileSync(path.join(proj, "p.txt"), "utf-8")).toBe("price: $& USD");
    await expect(o.editFile("p.txt", "not there", "x")).rejects.toThrow(/not found/);
});
