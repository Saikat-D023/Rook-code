/**
 * metrics.ts — Pure aggregation math for the eval harness.
 *
 * pass@k: probability at least one of k trials succeeds.
 * pass^k: probability all k trials succeed.
 * Both use the unbiased estimators over n trials with c successes:
 *   pass@k = 1 - C(n-c, k) / C(n, k)      pass^k = C(c, k) / C(n, k)
 */

function choose(n: number, k: number): number {
    if (k < 0 || k > n) return 0;
    let r = 1;
    for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
    return r;
}

function checkCounts(n: number, c: number, k: number): void {
    if (!Number.isInteger(n) || !Number.isInteger(c) || !Number.isInteger(k)) throw new Error("n, c, k must be integers");
    if (n < 1 || k < 1 || k > n || c < 0 || c > n) throw new Error(`invalid counts n=${n} c=${c} k=${k}`);
}

export function passAtK(n: number, c: number, k: number): number {
    checkCounts(n, c, k);
    return 1 - choose(n - c, k) / choose(n, k);
}

export function passHatK(n: number, c: number, k: number): number {
    checkCounts(n, c, k);
    return choose(c, k) / choose(n, k);
}

/** Nearest-rank percentile; null for an empty list. */
export function percentile(values: number[], p: number): number | null {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
    return sorted[rank - 1]!;
}

export function mean(values: number[]): number | null {
    if (values.length === 0) return null;
    return values.reduce((a, b) => a + b, 0) / values.length;
}
