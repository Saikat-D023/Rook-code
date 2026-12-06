import { describe, test, expect } from "bun:test";
import { passAtK, passHatK, percentile, mean } from "./metrics.ts";

describe("pass@k / pass^k", () => {
    test("equal to plain pass rate at k=1", () => {
        expect(passAtK(4, 3, 1)).toBeCloseTo(0.75);
        expect(passHatK(4, 3, 1)).toBeCloseTo(0.75);
    });

    test("with n == k, pass@k is any-success and pass^k is all-success", () => {
        expect(passAtK(3, 1, 3)).toBe(1);
        expect(passAtK(3, 0, 3)).toBe(0);
        expect(passHatK(3, 2, 3)).toBe(0);
        expect(passHatK(3, 3, 3)).toBe(1);
    });

    test("unbiased estimator for n > k", () => {
        // 5 trials, 2 passes, k=2: pass@2 = 1 - C(3,2)/C(5,2) = 1 - 3/10; pass^2 = C(2,2)/C(5,2) = 1/10
        expect(passAtK(5, 2, 2)).toBeCloseTo(0.7);
        expect(passHatK(5, 2, 2)).toBeCloseTo(0.1);
    });

    test("pass@k rises and pass^k falls as k grows", () => {
        expect(passAtK(10, 7, 5)).toBeGreaterThan(passAtK(10, 7, 1));
        expect(passHatK(10, 7, 5)).toBeLessThan(passHatK(10, 7, 1));
    });

    test("rejects impossible counts", () => {
        expect(() => passAtK(3, 4, 1)).toThrow();
        expect(() => passHatK(3, 1, 4)).toThrow();
        expect(() => passAtK(0, 0, 1)).toThrow();
    });
});

describe("percentile / mean", () => {
    test("nearest-rank percentile", () => {
        const v = [5, 1, 4, 2, 3];
        expect(percentile(v, 50)).toBe(3);
        expect(percentile(v, 95)).toBe(5);
        expect(percentile(v, 0)).toBe(1);
        expect(percentile([], 50)).toBeNull();
    });

    test("mean", () => {
        expect(mean([1, 2, 3])).toBe(2);
        expect(mean([])).toBeNull();
    });
});
