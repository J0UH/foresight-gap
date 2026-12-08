import { describe, expect, it } from "vitest";
import { getSnapshot } from "../data/datasets.js";
import { buildLattice, settlePolicyAtActual, solveAndSettle, solveDayPolicy } from "./dp.js";
import { DEFAULT_RETWIN_SPEC, type BatterySpec } from "./types.js";

describe("lattice DP reference battery", () => {
  it("matches exact closed-form revenue on a two-price charge/discharge cycle", () => {
    // 1 MW / 1 MWh usable (0-100% SoC), dt = 1h, RTE = 0.81 (eta = 0.9), 1 cycle/day
    // Charge 1h at pLow = 20 -> buys 1 MWh, stores 0.9 MWh, costs 20 EUR
    // Discharge 0.9 MWh stored at pHigh = 100 -> delivers 0.81 MWh, earns 81 EUR
    // Net closed-form revenue = 81 - 20 = 61 EUR
    const spec: BatterySpec = {
      powerMw: 1,
      durationHours: 1,
      roundTripEfficiency: 0.81,
      socMin: 0,
      socMax: 1,
      maxCyclesPerDay: 1,
      cycleBasis: "usable",
      dtHours: 1,
      chargeSubsteps: 1,
    };
    const lattice = buildLattice(spec);
    expect(lattice.deltaMwh).toBeCloseTo(0.9, 10);
    expect(lattice.maxChargeSteps).toBe(1);
    expect(lattice.maxDischargeSteps).toBe(1);

    const prices = [20, 100];
    const res = solveAndSettle(prices, prices, spec);
    expect(res.revenueEur).toBeCloseTo(61, 8);
    expect(res.actionSteps[0]).toBe(1);
    expect(res.actionSteps[1]).toBe(-1);
  });

  it("stays idle when spread is smaller than round-trip efficiency loss", () => {
    // RTE = 0.81 -> profitable only if pHigh * 0.81 > pLow.
    // pLow = 100, pHigh = 120 -> 120 * 0.81 = 97.2 < 100 -> stay idle (0 EUR).
    const spec: BatterySpec = {
      ...DEFAULT_RETWIN_SPEC,
      roundTripEfficiency: 0.81,
      dtHours: 1,
      chargeSubsteps: 2,
    };
    const res = solveAndSettle([100, 120], [100, 120], spec);
    expect(res.revenueEur).toBeCloseTo(0, 10);
    expect(Array.from(res.actionSteps)).toEqual([0, 0]);
  });

  it("excludes simultaneous charge/discharge in any interval at negative prices and obeys cycle cap", () => {
    const spec: BatterySpec = {
      powerMw: 1,
      durationHours: 1,
      roundTripEfficiency: 0.81,
      socMin: 0,
      socMax: 1,
      maxCyclesPerDay: 2,
      cycleBasis: "usable",
      dtHours: 1,
      chargeSubsteps: 1,
    };
    // Single negative-price interval: can only charge once (+50 EUR); cannot simultaneously discharge.
    const single = solveAndSettle([-50], [-50], spec);
    expect(single.revenueEur).toBeCloseTo(50, 8);
    expect(single.actionSteps[0]).toBe(1);

    // 10 consecutive -50 EUR/MWh intervals: physical round-trip loss burning is allowed ONLY across
    // distinct intervals and strictly capped at maxCyclesPerDay = 2:
    // +50 (initial fill) + 2 * 50 * (1 - 0.81) = 69 EUR (unlike an LP that burns simultaneously in every slot).
    const tenNeg = solveAndSettle(
      Array.from({ length: 10 }, () => -50),
      Array.from({ length: 10 }, () => -50),
      spec,
    );
    expect(tenNeg.revenueEur).toBeCloseTo(69, 8);
    expect(tenNeg.cyclesUsed).toBeLessThanOrEqual(spec.maxCyclesPerDay + 1e-9);
  });

  it("reproduces the Q1 2026 DE-LU golden reference (delta=0.025 MWh -> 15,166 EUR/MW)", () => {
    const q1 = getSnapshot("q1-2026");
    const evalDays = q1.days.filter((d) => d.date >= q1.evalStart && d.date <= q1.evalEnd);
    expect(evalDays.length).toBe(90);

    const spec: BatterySpec = {
      ...DEFAULT_RETWIN_SPEC,
      deltaMwh: 0.025, // N=64, J=96, kc=9, kd=10
    };
    const lattice = buildLattice(spec);
    expect(lattice.socLevels).toBe(64);
    expect(lattice.maxThroughputSteps).toBe(96);
    expect(lattice.maxChargeSteps).toBe(9);
    expect(lattice.maxDischargeSteps).toBe(10);

    const t0 = performance.now();
    let totalPerfect = 0;
    for (const day of evalDays) {
      const pol = solveDayPolicy(day.pricesEurMwh, spec);
      const settled = settlePolicyAtActual(pol, day.pricesEurMwh, spec);
      totalPerfect += settled.revenueEurPerMw;
    }
    const elapsedMs = performance.now() - t0;
    console.log(`Q1 2026 (90d, N=64) solved in ${elapsedMs.toFixed(0)}ms: €${Math.round(totalPerfect)}/MW`);
    expect(Math.round(totalPerfect)).toBe(15166);
  });
});
