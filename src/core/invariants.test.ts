import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { getSnapshot } from "../data/datasets.js";
import { solveAndSettle } from "./dp.js";
import { DEFAULT_RETWIN_SPEC, type BatterySpec } from "./types.js";

const FAST_SPEC: BatterySpec = {
  ...DEFAULT_RETWIN_SPEC,
  chargeSubsteps: 2,
};

const priceSeriesArb = (minLen = 8, maxLen = 24) =>
  fc.array(fc.double({ min: -100, max: 500, noNaN: true, noDefaultInfinity: true }), {
    minLength: minLen,
    maxLength: maxLen,
  });

describe("property-based battery dispatch invariants", () => {
  it("enforces SoC, power, and cycle-cap feasibility for arbitrary forecast/actual pairs", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 8, max: 24 }).chain((len) =>
          fc.tuple(
            fc.array(fc.double({ min: -80, max: 400, noNaN: true, noDefaultInfinity: true }), {
              minLength: len,
              maxLength: len,
            }),
            fc.array(fc.double({ min: -80, max: 400, noNaN: true, noDefaultInfinity: true }), {
              minLength: len,
              maxLength: len,
            }),
          ),
        ),
        ([forecast, actual]) => {
          const res = solveAndSettle(forecast, actual, FAST_SPEC);
          for (let t = 0; t < res.socFraction.length; t++) {
            const soc = res.socFraction[t]!;
            expect(soc).toBeGreaterThanOrEqual(FAST_SPEC.socMin - 1e-9);
            expect(soc).toBeLessThanOrEqual(FAST_SPEC.socMax + 1e-9);
          }
          for (let t = 0; t < res.gridImportMw.length; t++) {
            const mw = res.gridImportMw[t]!;
            expect(Math.abs(mw)).toBeLessThanOrEqual(FAST_SPEC.powerMw + 1e-9);
          }
          expect(res.cyclesUsed).toBeLessThanOrEqual(FAST_SPEC.maxCyclesPerDay + 1e-9);
        },
      ),
      { numRuns: 50 },
    );
  });

  it("satisfies perfect-foresight dominance: no forecast beats settling on actual prices", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 8, max: 24 }).chain((len) =>
          fc.tuple(
            fc.array(fc.double({ min: -50, max: 350, noNaN: true, noDefaultInfinity: true }), {
              minLength: len,
              maxLength: len,
            }),
            fc.array(fc.double({ min: -50, max: 350, noNaN: true, noDefaultInfinity: true }), {
              minLength: len,
              maxLength: len,
            }),
          ),
        ),
        ([forecast, actual]) => {
          const perfect = solveAndSettle(actual, actual, FAST_SPEC);
          const realized = solveAndSettle(forecast, actual, FAST_SPEC);
          expect(realized.revenueEur).toBeLessThanOrEqual(perfect.revenueEur + 1e-8);
        },
      ),
      { numRuns: 50 },
    );
  });

  it("satisfies nested-lattice monotonicity: halving delta never lowers perfect-foresight revenue", () => {
    fc.assert(
      fc.property(priceSeriesArb(8, 20), (prices) => {
        const coarse: BatterySpec = { ...DEFAULT_RETWIN_SPEC, deltaMwh: 0.1 };
        const fine: BatterySpec = { ...DEFAULT_RETWIN_SPEC, deltaMwh: 0.05 };
        const revCoarse = solveAndSettle(prices, prices, coarse).revenueEur;
        const revFine = solveAndSettle(prices, prices, fine).revenueEur;
        expect(revFine).toBeGreaterThanOrEqual(revCoarse - 1e-8);
      }),
      { numRuns: 30 },
    );
  });

  it("satisfies positive price homogeneity: scaling prices by alpha > 0 scales revenue by alpha", () => {
    fc.assert(
      fc.property(
        priceSeriesArb(8, 20),
        fc.double({ min: 0.1, max: 10, noNaN: true, noDefaultInfinity: true }),
        (prices, alpha) => {
          const base = solveAndSettle(prices, prices, FAST_SPEC).revenueEur;
          const scaled = solveAndSettle(
            prices.map((p) => p * alpha),
            prices.map((p) => p * alpha),
            FAST_SPEC,
          ).revenueEur;
          expect(scaled).toBeCloseTo(base * alpha, 6);
        },
      ),
      { numRuns: 40 },
    );
  });

  it("handles DST days dynamically without hardcoding 96 intervals (Mar 29 = 92, fall-back = 100)", () => {
    const q1 = getSnapshot("q1-2026");
    const dstSpring = q1.days.find((d) => d.date === "2026-03-29");
    expect(dstSpring).toBeDefined();
    expect(dstSpring!.pricesEurMwh.length).toBe(92);

    const springRes = solveAndSettle(dstSpring!.pricesEurMwh, dstSpring!.pricesEurMwh, DEFAULT_RETWIN_SPEC);
    expect(springRes.intervals).toBe(92);
    expect(springRes.revenueEur).toBeGreaterThan(0);

    // Synthetic 100-interval autumn DST day
    const autumnPrices = Array.from({ length: 100 }, (_, i) => 40 + 60 * Math.sin((i / 100) * Math.PI * 4));
    const autumnRes = solveAndSettle(autumnPrices, autumnPrices, DEFAULT_RETWIN_SPEC);
    expect(autumnRes.intervals).toBe(100);
    expect(autumnRes.revenueEur).toBeGreaterThan(0);
  });
});
