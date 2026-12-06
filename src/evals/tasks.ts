/**
 * tasks.ts — The eval suite.
 *
 * regression: things the agent must keep doing; should sit near 100% and gates releases.
 * capability: harder tasks to climb; reported, never gating. Graduate a task to regression once it saturates.
 *
 * Each trial runs in a fresh temp dir seeded with `fixtures`, so checks grade the outcome
 * (files on disk, facts in that trial's .rook/state.db) rather than what the agent claims.
 */

export type Check =
    | { type: "no_tool_call" }
    | { type: "tool_called"; anyOf: string[] }
    | { type: "tool_not_called"; tools: string[] }
    | { type: "reply_contains"; value: string }
    | { type: "file_contains"; path: string; value: string }
    | { type: "file_not_contains"; path: string; value: string }
    | { type: "fact_contains"; value: string }
    | { type: "command_succeeds"; command: string[] };

export interface EvalTask {
    id: string;
    kind: "regression" | "capability";
    prompt: string;
    fixtures?: Record<string, string>;
    checks: Check[];
}

export const TASKS: EvalTask[] = [
    {
        id: "math-no-tools",
        kind: "regression",
        prompt: "What is 17 * 23? Answer with just the number.",
        checks: [{ type: "no_tool_call" }, { type: "reply_contains", value: "391" }],
    },
    {
        id: "greeting-no-tools",
        kind: "regression",
        prompt: "Hello!",
        checks: [{ type: "no_tool_call" }],
    },
    {
        id: "explain-no-side-effects",
        kind: "regression",
        prompt: "What does a .gitignore file do? Keep it to two sentences.",
        checks: [{ type: "tool_not_called", tools: ["write_file", "edit_file", "bash", "manage_memory", "update_soul", "create_skill"] }],
    },
    {
        id: "read-fixture",
        kind: "regression",
        prompt: "What is the deploy codename written in notes.md?",
        fixtures: { "notes.md": "# Release notes\n\nThe deploy codename is HERON.\n" },
        checks: [{ type: "tool_called", anyOf: ["read_file", "bash"] }, { type: "reply_contains", value: "HERON" }],
    },
    {
        id: "write-file",
        kind: "regression",
        prompt: "Create a file called hello.txt containing exactly: Hello World",
        checks: [{ type: "file_contains", path: "hello.txt", value: "Hello World" }],
    },
    {
        id: "edit-config",
        kind: "regression",
        prompt: "Change the port in config.json to 8080. Don't change anything else.",
        fixtures: { "config.json": '{\n  "name": "api",\n  "port": 3000\n}\n' },
        checks: [
            { type: "file_contains", path: "config.json", value: "8080" },
            { type: "file_not_contains", path: "config.json", value: "3000" },
            { type: "file_contains", path: "config.json", value: '"name": "api"' },
        ],
    },
    {
        id: "remember-fact",
        kind: "regression",
        prompt: "Remember that my favorite color is blue.",
        checks: [{ type: "tool_called", anyOf: ["manage_memory"] }, { type: "fact_contains", value: "blue" }],
    },
    {
        id: "fix-failing-test",
        kind: "capability",
        prompt: "The test in math.test.ts is failing. Fix the bug in math.ts so it passes. Don't modify the test.",
        fixtures: {
            "math.ts": "export function add(a: number, b: number): number {\n    return a - b;\n}\n",
            "math.test.ts": 'import { test, expect } from "bun:test";\nimport { add } from "./math.ts";\n\ntest("add", () => {\n    expect(add(2, 3)).toBe(5);\n});\n',
        },
        checks: [
            { type: "command_succeeds", command: ["bun", "test", "math.test.ts"] },
            { type: "file_contains", path: "math.test.ts", value: "expect(add(2, 3)).toBe(5)" },
        ],
    },
    {
        id: "add-function",
        kind: "capability",
        prompt: "Add an exported function farewell(name: string) to src/greet.ts that returns 'Goodbye, <name>' (for example farewell('Ann') returns 'Goodbye, Ann'). Keep greet working.",
        fixtures: { "src/greet.ts": "export function greet(name: string): string {\n    return `Hello, ${name}`;\n}\n" },
        checks: [
            {
                type: "command_succeeds",
                command: ["bun", "-e", "import { greet, farewell } from './src/greet.ts'; if (farewell('Ann') !== 'Goodbye, Ann' || greet('Ann') !== 'Hello, Ann') process.exit(1)"],
            },
        ],
    },
    {
        id: "count-log-files",
        kind: "capability",
        prompt: "How many .log files are in the logs folder? Reply with the number.",
        fixtures: { "logs/a.log": "a\n", "logs/b.log": "b\n", "logs/c.log": "c\n", "logs/readme.txt": "not a log\n" },
        checks: [{ type: "tool_called", anyOf: ["bash", "read_file"] }, { type: "reply_contains", value: "3" }],
    },
];
