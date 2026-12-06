import { test, expect } from "bun:test";
import { chooseSandbox } from "./select.ts";

const has = (bins: string[]) => (name: string) => bins.includes(name);

test("auto picks the native sandbox per platform", () => {
    expect(chooseSandbox(undefined, "darwin", has([]))).toEqual({ kind: "sandbox", provider: "seatbelt", explicit: false });
    expect(chooseSandbox("auto", "linux", has(["bwrap"]))).toEqual({ kind: "sandbox", provider: "bwrap", explicit: false });
});

test("auto falls back to local with a reason when no native sandbox exists", () => {
    const linux = chooseSandbox("", "linux", has([]));
    expect(linux.kind).toBe("local");
    expect(linux.kind === "local" && linux.reason).toContain("bwrap");

    const win = chooseSandbox(undefined, "win32", has(["bwrap"]));
    expect(win.kind).toBe("local");
    expect(win.kind === "local" && win.reason).toContain("ROOK_SANDBOX=docker");
});

test("explicit values", () => {
    expect(chooseSandbox("local", "darwin", has([]))).toEqual({ kind: "local", reason: null });
    expect(chooseSandbox(" Docker ", "win32", has([]))).toEqual({ kind: "sandbox", provider: "docker", explicit: true });
    expect(chooseSandbox("daytona", "linux", has([]))).toEqual({ kind: "sandbox", provider: "daytona", explicit: true });
});

test("unknown values are rejected, not silently ignored", () => {
    expect(() => chooseSandbox("dockr", "linux", has([]))).toThrow(/Unknown ROOK_SANDBOX/);
});
