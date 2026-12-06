import { test, expect } from "bun:test";
import { parseTrialOutput } from "./trial-output.ts";

const ok = JSON.stringify({
    model: "m", reply: "hi", toolCalls: [], iterations: 1, hitIterationLimit: false, latency_ms: 5,
    usage: { prompt_tokens: 1, completion_tokens: 1, llm_calls: 1 },
});

test("valid output parses", () => {
    expect(parseTrialOutput(ok, 0, null, "")).toMatchObject({ out: { reply: "hi" }, error: null });
});

test("missing or garbled output is a harness error, not a crash", () => {
    expect(parseTrialOutput(null, 0, null, "boom").error).toContain("no trial output");
    expect(parseTrialOutput("{trunc", 0, null, "").error).toContain("unparseable");
});

test("non-zero exit and timeout are harness errors", () => {
    expect(parseTrialOutput(ok, 1, null, "stack").error).toStartWith("exit 1");
    expect(parseTrialOutput(null, 143, "SIGTERM", "").error).toContain("timeout");
});

test("a turn that made no model calls is a harness error", () => {
    const none = ok.replace('"llm_calls":1', '"llm_calls":0');
    expect(parseTrialOutput(none, 0, null, "").error).toContain("no model calls");
});
