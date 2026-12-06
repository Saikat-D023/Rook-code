/**
 * sandbox-build.ts — `rook sandbox build [docker|podman]`.
 *
 * Builds the image for ROOK_SANDBOX=docker/podman from the .sandcastle/Dockerfile shipped with rook,
 * so npm users don't need a clone. Uses Sandcastle's own builder (it aligns the container user's UID/GID).
 */

import * as path from "node:path";
import { DEFAULT_SANDBOX_IMAGE } from "../core/sandbox/session.ts";

export async function buildSandboxImage(engine: string | undefined): Promise<number> {
    const e = engine ?? "docker";
    if (e !== "docker" && e !== "podman") {
        console.error(`Usage: rook sandbox build [docker|podman]   (got "${e}")`);
        return 2;
    }
    // Sandcastle's builder expects a .sandcastle/ folder in its cwd and uses the cwd as build context:
    // run it from rook's own package root (which ships .sandcastle/Dockerfile), never the user's project.
    const packageRoot = path.join(import.meta.dir, "..", "..");
    const sandcastleCli = path.join(path.dirname(Bun.resolveSync("@ai-hero/sandcastle", import.meta.dir)), "main.js");
    const image = process.env.ROOK_SANDBOX_IMAGE || DEFAULT_SANDBOX_IMAGE;

    console.log(`Building ${e} image "${image}" for Rook's sandbox…`);
    const proc = Bun.spawn(
        [process.execPath, sandcastleCli, e, "build-image", "--image-name", image, "--dockerfile", path.join(packageRoot, ".sandcastle", "Dockerfile")],
        { cwd: packageRoot, stdio: ["inherit", "inherit", "inherit"] },
    );
    const code = await proc.exited;
    if (code === 0) console.log(`Done. Start a sandboxed session with: ROOK_SANDBOX=${e} rook`);
    return code;
}
