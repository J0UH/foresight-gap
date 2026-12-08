export type CycleBasis = "usable" | "nameplate";

export interface BatterySpec {
  readonly powerMw: number;
  readonly durationHours: number;
  /** Round-trip efficiency in (0, 1]. One-way efficiency eta = sqrt(roundTripEfficiency). */
  readonly roundTripEfficiency: number;
  readonly socMin: number;
  readonly socMax: number;
  readonly maxCyclesPerDay: number;
  readonly cycleBasis: CycleBasis;
  /** Interval length in hours (0.25 for 15-minute MTU). */
  readonly dtHours: number;
  /**
   * Optional explicit stored-energy lattice step (MWh).
   * When omitted, delta = (powerMw * dtHours * eta) / chargeSubsteps so full-power charge is exact.
   */
  readonly deltaMwh?: number;
  /** Substeps per full-power charge interval when deltaMwh is omitted (default 4). */
  readonly chargeSubsteps?: number;
}

export interface LatticeMeta {
  readonly eta: number;
  readonly nameplateMwh: number;
  readonly usableMwh: number;
  readonly deltaMwh: number;
  readonly socLevels: number; // N (states 0..N, count S = N + 1)
  readonly maxThroughputSteps: number; // J (states 0..J, count Q = J + 1)
  readonly maxChargeSteps: number; // kc
  readonly maxDischargeSteps: number; // kd
  readonly dtHours: number;
}

export interface DayPolicy {
  readonly intervals: number;
  readonly lattice: LatticeMeta;
  /** Flat Int16Array indexed by (t * S + i) * Q + j; positive = charge steps, negative = discharge steps. */
  readonly actions: Int16Array;
  readonly optimalForecastRevenueEur: number;
}

export interface SettledDaySchedule {
  readonly intervals: number;
  /** Action in lattice steps per interval (>0 charge stored energy, <0 discharge stored energy). */
  readonly actionSteps: Int16Array;
  /** Grid power per interval in MW (>0 charging / importing from grid, <0 discharging / exporting to grid). */
  readonly gridImportMw: Float64Array;
  /** Stored energy fraction in [socMin, socMax] after each interval (length intervals + 1, index 0 is start). */
  readonly socFraction: Float64Array;
  /** Realized day-ahead revenue settled at actual prices (EUR, total for the battery). */
  readonly revenueEur: number;
  /** Realized revenue normalized per MW of power capacity (EUR/MW). */
  readonly revenueEurPerMw: number;
  /** Total discharged stored energy over the day (MWh). */
  readonly dischargedStoredMwh: number;
  /** Equivalent full cycles used on the configured cycle basis. */
  readonly cyclesUsed: number;
}

export const DEFAULT_RETWIN_SPEC: BatterySpec = {
  powerMw: 1.0,
  durationHours: 2.0,
  roundTripEfficiency: 0.95 * 0.95, // 0.9025 (95% one-way charge/discharge)
  socMin: 0.1,
  socMax: 0.9,
  maxCyclesPerDay: 1.5,
  cycleBasis: "usable",
  dtHours: 0.25,
  chargeSubsteps: 4,
};
