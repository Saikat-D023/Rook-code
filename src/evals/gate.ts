/**
 * gate.ts — Release gate. Runs the full eval suite (k trials, with judge) and bumps
 * .rook/version only when regression pass^k ≥ ROOK_EVAL_THRESHOLD (default 80).
 *
 * Run with: bun run eval:gate
 */

import { VERSION_PATH } from "../core/rook-dir.ts";
import * as fs from "node:fs";
import * as path from "node:path";

const proc = Bun.spawn([process.execPath, "run", path.join(import.meta.dir, "run.ts"), "--strict"], { stdout: "inherit", stderr: "inherit" });
const code = await proc.exited;

if (code !== 0) {
    console.log(`\nRelease gate BLOCKED (eval run exited ${code}).`);
    process.exit(1);
}

const current = fs.existsSync(VERSION_PATH) ? parseInt(fs.readFileSync(VERSION_PATH, "utf-8").trim(), 10) : 0;
const version = (Number.isNaN(current) ? 0 : current) + 1;
fs.writeFileSync(VERSION_PATH, String(version), "utf-8");
console.log(`\nRelease gate PASSED — version bumped to v${version} (${VERSION_PATH})`);
