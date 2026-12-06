/**
 * select.ts — Decides where Operations run, from ROOK_SANDBOX and the platform. Pure.
 *
 * unset / "auto": the native sandbox when one exists (seatbelt on macOS, bwrap on Linux),
 *                 otherwise local execution with a reason the CLI prints.
 * "local":        local execution, no sandbox (ADR 0001 behaviour).
 * a provider:     that Sandcastle provider; failures are errors, never a silent fallback.
 */

export const SANDBOX_PROVIDERS = ["seatbelt", "bwrap", "docker", "podman", "daytona", "e2b", "modal", "vercel", "sprites"] as const;
export type SandboxProviderName = (typeof SANDBOX_PROVIDERS)[number];

/** Billed by the provider to the user's own account. */
export const CLOUD_PROVIDERS: readonly SandboxProviderName[] = ["daytona", "e2b", "modal", "vercel", "sprites"];

export type SandboxChoice =
    | { kind: "local"; reason: string | null }
    | { kind: "sandbox"; provider: SandboxProviderName; explicit: boolean };

export function isProvider(v: string): v is SandboxProviderName {
    return (SANDBOX_PROVIDERS as readonly string[]).includes(v);
}

export function chooseSandbox(
    value: string | undefined,
    platform: NodeJS.Platform,
    hasBinary: (name: string) => boolean,
): SandboxChoice {
    const v = (value ?? "").trim().toLowerCase();

    if (v === "local") return { kind: "local", reason: null };
    if (isProvider(v)) return { kind: "sandbox", provider: v, explicit: true };
    if (v !== "" && v !== "auto") {
        throw new Error(`Unknown ROOK_SANDBOX value "${value}". Use auto, local, or one of: ${SANDBOX_PROVIDERS.join(", ")}.`);
    }

    if (platform === "darwin") return { kind: "sandbox", provider: "seatbelt", explicit: false };
    if (platform === "linux") {
        return hasBinary("bwrap")
            ? { kind: "sandbox", provider: "bwrap", explicit: false }
            : { kind: "local", reason: "bubblewrap (bwrap) is not installed; install it to sandbox tool execution" };
    }
    return {
        kind: "local",
        reason: `no native sandbox on ${platform}; set ROOK_SANDBOX=docker (free) or a cloud provider such as daytona (billed to you)`,
    };
}
