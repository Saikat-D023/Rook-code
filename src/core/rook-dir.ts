/**
 * rook-dir.ts — Centralized path constants for the .rook/ local data directory.
 * 
 * Every module that needs to read/write .rook/ files imports paths from here.
 * The directory lives at process.cwd()/.rook/ so each project has its own brain.
 */

import * as path from "node:path";
import * as fs from "node:fs";
import * as os from "node:os";

/**
 * One-time carry-over from the pre-rename name (taucode): moves a project's `.tau/` to `.rook/`,
 * copies `~/.taucode/auth.json` to `~/.rook/auth.json` (the old file stays as a backup), and maps
 * `TAU_*` env vars onto unset `ROOK_*` ones. Never overwrites. Returns one note per change.
 */
export function migrateLegacyState(cwd: string, home: string, env: Record<string, string | undefined>): string[] {
    const notes: string[] = [];
    const oldDir = path.join(cwd, ".tau");
    const newDir = path.join(cwd, ".rook");
    if (fs.existsSync(oldDir) && !fs.existsSync(newDir)) {
        fs.renameSync(oldDir, newDir);
        notes.push("Moved this project's memory from .tau/ to .rook/.");
    }

    const oldAuth = path.join(home, ".taucode", "auth.json");
    const newAuth = path.join(home, ".rook", "auth.json");
    if (fs.existsSync(oldAuth) && !fs.existsSync(newAuth)) {
        fs.mkdirSync(path.dirname(newAuth), { recursive: true });
        fs.copyFileSync(oldAuth, newAuth);
        notes.push("Copied your login from ~/.taucode/ to ~/.rook/.");
    }

    const renamed = Object.keys(env).filter(k => k.startsWith("TAU_") && env[`ROOK_${k.slice(4)}`] === undefined);
    for (const k of renamed) env[`ROOK_${k.slice(4)}`] = env[k];
    if (renamed.length) notes.push(`${renamed.join(", ")} still work but are deprecated; rename them to ROOK_*.`);
    return notes;
}

// Runs once, before anything below opens files under .rook/.
for (const note of migrateLegacyState(process.cwd(), os.homedir(), process.env)) console.warn(`[rook] ${note}`);

/** Root of the project-local .rook/ directory */
export const ROOK_DIR = path.join(process.cwd(), ".rook");

/** Persona / standing preferences */
export const SOUL_PATH = path.join(ROOK_DIR, "SOUL.md");

/** Human-readable mirror of state.db, regenerated after every turn */
export const MEMORY_MD_PATH = path.join(ROOK_DIR, "MEMORY.md");

/** SQLite database for semantic facts + episodic memory */
export const STATE_DB_PATH = path.join(ROOK_DIR, "state.db");

/** SQLite database for session branching */
export const SESSION_DB_PATH = path.join(ROOK_DIR, "session.sqlite");

/** Directory for procedural memory skill files */
export const SKILLS_DIR = path.join(ROOK_DIR, "skills");

/** Directory for per-day JSONL trace files */
export const TRACES_DIR = path.join(ROOK_DIR, "traces");

/** Append-only cost ledger */
export const USAGE_PATH = path.join(ROOK_DIR, "usage.jsonl");

/** Per-model rate card for cost estimation */
export const RATES_PATH = path.join(ROOK_DIR, "rates.json");

/** Eval run reports (one JSON per run), written by src/evals/run.ts */
export const EVALS_DIR = path.join(ROOK_DIR, "evals");

/** Version marker bumped by the eval gate */
export const VERSION_PATH = path.join(ROOK_DIR, "version");

const DEFAULT_SOUL = `# Soul

You are Rook, a coding agent running locally in the user's terminal.

You have real tools, scoped to the project directory the user launched you from (not a demo). Depending on
ROOK_SANDBOX they run directly in that directory or in a sandbox on a session branch; either way they are real:
- read_file / write_file / edit_file — read and modify files in this project
- bash — run shell commands in this project directory
- manage_memory / update_soul / create_skill — manage your own persistent memory
- search_web — look things up online

When the user asks whether you can access a file, folder, or run a command, the answer is yes within this
project directory — use the tool to check, don't just say you lack file system access. Never claim you're
"just a text-based AI" or similar; that's inaccurate for this deployment.
`;

/**
 * Ensure the .rook/ directory and all subdirectories exist.
 * Call once at startup.
 */
export function ensureTauDir(): void {
    const dirs = [ROOK_DIR, SKILLS_DIR, TRACES_DIR];
    for (const dir of dirs) {
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
    }

    // Seed SOUL.md if it doesn't exist
    if (!fs.existsSync(SOUL_PATH)) {
        fs.writeFileSync(SOUL_PATH, DEFAULT_SOUL, "utf-8");
    }

    // Seed default rates.json if it doesn't exist
    if (!fs.existsSync(RATES_PATH)) {
        const defaultRates: Record<string, { prompt: number; completion: number }> = {
            "gpt-4o":        { prompt: 2.50,  completion: 10.00 },
            "gpt-4o-mini":   { prompt: 0.15,  completion: 0.60  },
            "gpt-4.1":      { prompt: 2.00,  completion: 8.00  },
            "gpt-4.1-mini": { prompt: 0.40,  completion: 1.60  },
            "gpt-4.1-nano": { prompt: 0.10,  completion: 0.40  },
            "o3":            { prompt: 2.00,  completion: 8.00  },
            "o3-mini":       { prompt: 1.10,  completion: 4.40  },
            "o4-mini":       { prompt: 1.10,  completion: 4.40  },
        };
        fs.writeFileSync(RATES_PATH, JSON.stringify(defaultRates, null, 2), "utf-8");
    }
}
