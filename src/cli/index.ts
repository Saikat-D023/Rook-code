#!/usr/bin/env bun
import { Agent } from "../core/loop.ts";
import { CliGateway } from "../gateway/cli/index.ts";
import { DashboardGateway } from "../gateway/dashboard/index.ts";
import { ensureTauDir } from "../core/rook-dir.ts";
import { runAuthFlow, isAuthenticated } from "./auth.ts";
import { buildSandboxImage } from "./sandbox-build.ts";

async function main() {
    // `rook sandbox build [docker|podman]` builds the image for ROOK_SANDBOX=docker/podman
    if (process.argv[2] === "sandbox") {
        if (process.argv[3] !== "build") {
            console.error("Usage: rook sandbox build [docker|podman]");
            process.exit(2);
        }
        process.exit(await buildSandboxImage(process.argv[4]));
    }

    // Ensure all local data directories exist
    ensureTauDir();

    // `rook auth` explicitly re-runs the provider picker/login
    if (process.argv[2] === "auth") {
        await runAuthFlow();
        return;
    }

    // First run: no provider logged in yet, so onboarding is the picker itself
    if (!isAuthenticated()) {
        console.log("Welcome to Rook! Let's get you logged in.");
        await runAuthFlow();
    }

    const agent = new Agent({ maxIterations: 10 });
    try {
        console.log(await agent.startExecution());
    } catch (err) {
        // An explicitly chosen sandbox that can't start is a setup problem, not a crash: one clear line, then stop.
        console.error(err instanceof Error ? err.message : String(err));
        process.exit(1);
    }

    // A sandbox left running leaks a container or a billed cloud machine, so every way out closes it.
    const endSession = async () => {
        const closed = await agent.shutdown();
        if (!closed) return;
        console.log(closed.preservedWorktreePath
            ? `Sandbox closed. Uncommitted work kept at ${closed.preservedWorktreePath}`
            : closed.changed
                ? `Sandbox closed. This session's changes are on branch ${closed.branch}: review with \`git diff HEAD...${closed.branch}\`, then merge.`
                : "Sandbox closed. No changes were made.");
    };
    for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const) {
        process.once(signal, () => { void endSession().finally(() => process.exit(code)); });
    }

    const dashboard = new DashboardGateway();
    try {
        await dashboard.start(agent);
        const cli = new CliGateway();
        await cli.start(agent);
    } finally {
        // The CLI loop exiting (via `exit`/`quit`/stdin closing) means the user is done —
        // shut the dashboard's HTTP server down too instead of leaving the process hanging.
        await dashboard.stop();
        await endSession();
    }
    process.exit(0);
}

main().catch(console.error);
