import type { BatterySpec, DayPolicy, LatticeMeta, SettledDaySchedule } from "./types.js";

const NEG_INF = -1e18;
const EPS = 1e-9;

export function buildLattice(spec: BatterySpec): LatticeMeta {
  if (spec.powerMw <= 0) throw new Error("powerMw must be positive");
  if (spec.durationHours <= 0) throw new Error("durationHours must be positive");
  if (spec.roundTripEfficiency <= 0 || spec.roundTripEfficiency > 1) {
    throw new Error("roundTripEfficiency must be in (0, 1]");
  }
  if (spec.socMin < 0 || spec.socMax > 1 || spec.socMax <= spec.socMin) {
    throw new Error("Invalid SoC bounds");
  }
  if (spec.maxCyclesPerDay < 0) throw new Error("maxCyclesPerDay must be >= 0");
  if (spec.dtHours <= 0) throw new Error("dtHours must be positive");

  const eta = Math.sqrt(spec.roundTripEfficiency);
  const nameplateMwh = spec.powerMw * spec.durationHours;
  const usableMwh = nameplateMwh * (spec.socMax - spec.socMin);
  const substeps = spec.chargeSubsteps ?? 4;
  if (substeps < 1) throw new Error("chargeSubsteps must be >= 1");

  const deltaMwh = spec.deltaMwh ?? (spec.powerMw * spec.dtHours * eta) / substeps;
  if (deltaMwh <= 0) throw new Error("deltaMwh must be positive");

  const socLevels = Math.floor(usableMwh / deltaMwh + EPS);
  const cycleEnergy = spec.cycleBasis === "nameplate" ? nameplateMwh : usableMwh;
  const maxThroughputSteps = Math.floor((spec.maxCyclesPerDay * cycleEnergy) / deltaMwh + EPS);
  const maxChargeSteps = Math.floor((spec.powerMw * spec.dtHours * eta) / deltaMwh + EPS);
  const maxDischargeSteps = Math.floor((spec.powerMw * spec.dtHours) / (eta * deltaMwh) + EPS);

  return {
    eta,
    nameplateMwh,
    usableMwh,
    deltaMwh,
    socLevels,
    maxThroughputSteps,
    maxChargeSteps,
    maxDischargeSteps,
    dtHours: spec.dtHours,
  };
}

/**
 * Exact backward dynamic programming on a stored-energy lattice.
 *
 * State at interval t: (i, j)
 *   i in [0, N]: stored energy above socMin, in units of deltaMwh
 *   j in [0, J]: cumulative discharged stored energy today, in units of deltaMwh
 *
 * Transition at interval t with price p (EUR/MWh):
 *   Idle (k = 0):       reward = 0,               next = (i, j)
 *   Charge (k in 1..kc): reward = -p * k*d / eta, next = (i + k, j)      (requires i + k <= N)
 *   Discharge (k in 1..kd): reward = +p * k*d*eta, next = (i - k, j + k) (requires i >= k and j + k <= J)
 *
 * Because each interval selects a single signed action k, simultaneous charging and
 * discharging at negative prices is excluded by construction.
 * Boundary conditions: start at (i=0, j=0), terminal value V_T(i, j) = 0 (end SoC free).
 */
export function solveDayPolicy(forecastPrices: readonly number[], spec: BatterySpec): DayPolicy {
  const n = forecastPrices.length;
  const lattice = buildLattice(spec);
  const { eta, deltaMwh, socLevels: N, maxThroughputSteps: J, maxChargeSteps: kc, maxDischargeSteps: kd } = lattice;
  const S = N + 1;
  const Q = J + 1;
  const stateCount = S * Q;

  let vNext = new Float64Array(stateCount); // V_T = 0
  let vCurr = new Float64Array(stateCount);
  const actions = new Int16Array(n * stateCount);

  const maxKCharge = Math.min(kc, N);
  const maxKDischarge = Math.min(kd, N, J);

  for (let t = n - 1; t >= 0; t--) {
    const p = forecastPrices[t] ?? 0;
    const chargeUnitCost = (p * deltaMwh) / eta;
    const dischargeUnitRev = p * deltaMwh * eta;
    const tOffset = t * stateCount;

    for (let i = 0; i < S; i++) {
      const iRow = i * Q;
      const kcLim = Math.min(maxKCharge, N - i);
      const kdLim = Math.min(maxKDischarge, i);

      for (let j = 0; j < Q; j++) {
        const idx = iRow + j;
        let best = vNext[idx] ?? NEG_INF;
        let bestAct = 0;

        // Try charging k = 1..kcLim
        for (let k = 1; k <= kcLim; k++) {
          const cand = (vNext[(i + k) * Q + j] ?? NEG_INF) - k * chargeUnitCost;
          if (cand > best) {
            best = cand;
            bestAct = k;
          }
        }

        // Try discharging k = 1..min(kdLim, J - j)
        const kdJLim = Math.min(kdLim, J - j);
        for (let k = 1; k <= kdJLim; k++) {
          const cand = (vNext[(i - k) * Q + (j + k)] ?? NEG_INF) + k * dischargeUnitRev;
          if (cand > best) {
            best = cand;
            bestAct = -k;
          }
        }

        vCurr[idx] = best;
        actions[tOffset + idx] = bestAct;
      }
    }

    // Swap DP value buffers
    const tmp = vNext;
    vNext = vCurr;
    vCurr = tmp;
  }

  return {
    intervals: n,
    lattice,
    actions,
    optimalForecastRevenueEur: vNext[0] ?? 0,
  };
}

/**
 * Rolls out a day-ahead policy (planned on forecast prices) and settles
 * the resulting physical dispatch against actual cleared day-ahead prices.
 */
export function settlePolicyAtActual(
  policy: DayPolicy,
  actualPrices: readonly number[],
  spec: BatterySpec,
): SettledDaySchedule {
  const n = actualPrices.length;
  if (policy.intervals !== n) {
    throw new Error(`Policy length (${policy.intervals}) does not match actual prices (${n})`);
  }

  const { eta, deltaMwh, socLevels: N, maxThroughputSteps: J, dtHours, nameplateMwh, usableMwh } = policy.lattice;
  const S = N + 1;
  const Q = J + 1;
  const stateCount = S * Q;

  const actionSteps = new Int16Array(n);
  const gridImportMw = new Float64Array(n);
  const socFraction = new Float64Array(n + 1);

  let i = 0;
  let j = 0;
  let revenueEur = 0;
  socFraction[0] = spec.socMin;

  for (let t = 0; t < n; t++) {
    const k = policy.actions[t * stateCount + i * Q + j] ?? 0;
    const p = actualPrices[t] ?? 0;
    actionSteps[t] = k;

    if (k > 0) {
      const gridMwh = (k * deltaMwh) / eta;
      revenueEur -= p * gridMwh;
      gridImportMw[t] = gridMwh / dtHours;
      i += k;
    } else if (k < 0) {
      const steps = -k;
      const gridMwh = steps * deltaMwh * eta;
      revenueEur += p * gridMwh;
      gridImportMw[t] = -gridMwh / dtHours;
      i -= steps;
      j += steps;
    } else {
      gridImportMw[t] = 0;
    }

    socFraction[t + 1] = spec.socMin + (i * deltaMwh) / nameplateMwh;
  }

  const dischargedStoredMwh = j * deltaMwh;
  const cycleBasisMwh = spec.cycleBasis === "nameplate" ? nameplateMwh : usableMwh;
  const cyclesUsed = cycleBasisMwh > 0 ? dischargedStoredMwh / cycleBasisMwh : 0;

  return {
    intervals: n,
    actionSteps,
    gridImportMw,
    socFraction,
    revenueEur,
    revenueEurPerMw: revenueEur / spec.powerMw,
    dischargedStoredMwh,
    cyclesUsed,
  };
}

/** Convenience helper for perfect-foresight dispatch on actual prices. */
export function solveAndSettle(
  forecastPrices: readonly number[],
  actualPrices: readonly number[],
  spec: BatterySpec,
): SettledDaySchedule {
  const policy = solveDayPolicy(forecastPrices, spec);
  return settlePolicyAtActual(policy, actualPrices, spec);
}
