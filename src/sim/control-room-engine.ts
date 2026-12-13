/**
 * Control Room Shift: Waterford Unit 3 — Pure PWR Simulation Engine.
 *
 * Educational indie simulator grounded in an actual US nuclear facility from
 * NucMonitor's registry: Waterford Steam Electric Station, Unit 3 (Killona, LA;
 * Combustion Engineering 2-loop PWR; 1,168 MWe; Docket 05000382; NRC Region IV).
 *
 * Physics and procedures are deliberately simplified for a 3-minute playable
 * shift while teaching real nuclear operations concepts: reactivity balance
 * (rods, boron, moderator temperature feedback, Xenon-135), primary-to-secondary
 * heat transfer, decay heat removal via Auxiliary Feedwater & Atmospheric Dump
 * Valves, Emergency Diesel Generator redundancy, Nuclear Safety Culture vs.
 * grid pressure, and 10 CFR 50.72 NRC Operations Center notifications.
 *
 * Pure module (no DOM, no timers, no storage) so node tests can deterministically
 * step every scenario and verify failure modes, safety trips, and scoring.
 */

export type ScenarioId = 'hurricane-loop' | 'gulf-heatwave' | 'refuel-rampdown';

export type EmergencyClassChoice = 'non-emergency' | 'noue' | 'alert' | 'sae';

export type ReportingBasisChoice =
  | '50.72-emergency'
  | '50.72-rps-scram'
  | '50.72-tech-spec'
  | 'routine-update';

export type DieselState = 'standby' | 'running' | 'fault';

export type AnnunciatorId =
  | 'HI_PWR'
  | 'HI_TAVG'
  | 'HI_PRESS'
  | 'LO_PRESS'
  | 'LO_SG_LVL'
  | 'HI_SG_LVL'
  | 'LO_VAC'
  | 'LOOP'
  | 'EDG_A_RUN'
  | 'EDG_B_FAULT'
  | 'AFW_RUN'
  | 'RX_TRIP'
  | 'TS_LCO'
  | 'NRC_5072'
  | 'XENON'
  | 'STORM';

export interface AnnunciatorTile {
  id: AnnunciatorId;
  label: string;
  severity: 'info' | 'amber' | 'red';
  active: boolean;
  acknowledged: boolean;
}

export interface ShiftLogEntry {
  simSec: number;
  kind: 'info' | 'warn' | 'alarm' | 'operator' | 'nrc';
  text: string;
}

export interface NrcNotificationRecord {
  simSec: number;
  emergencyClass: EmergencyClassChoice;
  basis: ReportingBasisChoice;
  accurate: boolean;
  feedback: string;
}

export interface ScenarioSpec {
  id: ScenarioId;
  title: string;
  subtitle: string;
  difficulty: 'Standard' | 'Moderate' | 'Technical';
  durationSec: number;
  lesson: string;
  briefing: string;
  objectives: readonly string[];
  expectedClass: EmergencyClassChoice;
  expectedBases: readonly ReportingBasisChoice[];
  realWorldNote: string;
}

export const WATERFORD_PLANT_META = {
  facilityId: 'waterford',
  name: 'Waterford Steam Electric Station, Unit 3',
  shortName: 'Waterford 3',
  location: 'Killona, St. Charles Parish, LA',
  docket: '05000382',
  region: 'NRC Region IV (Arlington, TX)',
  operator: 'Entergy Operations, Inc.',
  reactorType: 'CE 2-Loop PWR',
  ratedMwe: 1168,
  licenseExpires: 2044,
} as const;

export const CONTROL_ROOM_SCENARIOS: readonly ScenarioSpec[] = [
  {
    id: 'hurricane-loop',
    title: 'Hurricane Landfall & LOOP',
    subtitle: 'External hazard · Emergency diesels · Decay heat removal',
    difficulty: 'Standard',
    durationSec: 150,
    lesson: 'Defense-in-depth, Loss of Offsite Power (LOOP), decay heat removal, and 10 CFR 50.72 emergency classification.',
    briefing: 'Category 3 Hurricane Marisol is crossing St. Charles Parish with 115 mph gusts. Waterford 3 is at 100% power while 230 kV offsite lines are whipping. Prepare for a Loss of Offsite Power, restore redundant Emergency Diesel Generator power, maintain decay heat removal via Aux Feedwater and Atmospheric Dump Valves, and notify the NRC Operations Center.',
    objectives: [
      'Survive Loss of Offsite Power (LOOP) without exceeding RCS pressure or SG level limits',
      'Reset and tie Emergency Diesel Generator B (EDG-B) after its auto-start breaker faults',
      'Modulate Aux Feedwater (AFW) & Atmospheric Dump Valve (ADV) to stabilize Steam Generator level (30–80%) and cooldown',
      'Transmit a 10 CFR 50.72 Notification of Unusual Event (NOUE) to the NRC Operations Center',
    ],
    expectedClass: 'noue',
    expectedBases: ['50.72-emergency', '50.72-rps-scram'],
    realWorldNote: 'In a real hurricane, US plants typically pre-emptively shut down before hurricane-force winds arrive on site (per site severe-weather procedures). If offsite power is lost, safety-grade EDGs start automatically in ~10 seconds, AFW supplies the steam generators, and licensees notify the NRC Operations Center immediately (within 1 hour for an emergency class under 10 CFR 50.72(a)(1)(i)).',
  },
  {
    id: 'gulf-heatwave',
    title: 'Gulf Heatwave & Grid Stress',
    subtitle: 'Nuclear safety culture vs. grid production pressure',
    difficulty: 'Moderate',
    durationSec: 150,
    lesson: 'Prioritizing Technical Specification safety margins over electrical production pressure during extreme weather.',
    briefing: 'A Gulf Coast heat dome has pushed Mississippi River cooling intake temperatures toward Waterford 3\'s 95°F Technical Specification limit while the grid operator declares an Energy Emergency Alert (EEA-1) asking for full 1,168 MWe output. Use all 4 circulating water pumps, downpower cleanly when Tech Spec limits are challenged, and file the right non-emergency 10 CFR 50.72 notification.',
    objectives: [
      'Start Circulating Water Pump #4 to maximize condenser cooling',
      'Reduce reactor & turbine power to ≤75% once river intake exceeds 95°F Tech Spec limit — resist grid pressure to stay at 100%',
      'Keep RCS T-avg below 586°F and Condenser Vacuum above 23.0 inHg without causing an unplanned SCRAM',
      'Notify the NRC Operations Center (Non-Emergency · 10 CFR 50.72(b)(2)(i) Tech Spec action)',
    ],
    expectedClass: 'non-emergency',
    expectedBases: ['50.72-tech-spec'],
    realWorldNote: 'Real nuclear operators and NRC resident inspectors treat "safety over production" as foundational nuclear safety culture. When ultimate heat sink (river/lake/ocean) temperatures approach Technical Specification limits, plants derate or enter a Limiting Condition for Operation (LCO) shutdown track — regardless of wholesale electricity prices or grid peak demand.',
  },
  {
    id: 'refuel-rampdown',
    title: 'Refueling Outage Ramp-Down',
    subtitle: 'Reactivity control · Boron · Xenon-135 transient',
    difficulty: 'Technical',
    durationSec: 150,
    lesson: 'Coordinating control rods, boron concentration, turbine unloading, and Xenon-135 poison buildup during a planned shutdown.',
    briefing: 'Waterford Unit 3 is beginning scheduled Refueling Outage 27 (RF27). Smoothly ramp thermal and electrical power down from 100% toward Hot Standby (≤15% power, then controlled manual trip), compensating for Xenon-135 negative reactivity buildup while keeping RCS T-avg and Steam Generator level smoothly in band.',
    objectives: [
      'Coordinate control rod insertion, boron additions, and turbine load reduction smoothly',
      'Compensate for Xenon-135 buildup as power drops below 60% without causing an unplanned auto-SCRAM',
      'Bring reactor power to ≤15% and perform a clean manual shutdown (Mode 3 Hot Standby) before shift end',
      'Log a Routine Operational Update (recognizing a planned shutdown is NOT an emergency declaration)',
    ],
    expectedClass: 'non-emergency',
    expectedBases: ['routine-update'],
    realWorldNote: 'During real refueling ramp-downs, licensed Reactor Operators follow detailed reactivity management plans prepared by reactor engineers. As neutron flux drops, Xenon-135 (a fission product with a huge neutron absorption cross-section) temporarily peaks over 8–10 hours, requiring careful boration/dilution and rod-bank coordination.',
  },
];

export interface ShiftScorecard {
  grade: 'A+' | 'A' | 'B' | 'C' | 'D';
  totalScore: number;
  reactorSafety: number;
  techSpecCompliance: number;
  nrcReporting: number;
  plantControl: number;
  headline: string;
  takeaways: string[];
}

export interface ControlRoomState {
  scenarioId: ScenarioId;
  phase: 'running' | 'completed' | 'failed';
  failReason?: string;
  simSec: number;
  durationSec: number;
  paused: boolean;
  speed: 1 | 2;

  // Core & reactivity
  thermalPowerPct: number;       // 0..112 (% rated thermal)
  decayHeatPct: number;          // ~0..6.5% after SCRAM
  rodPositionPct: number;        // 0 (all in) .. 100 (all out)
  boronPpm: number;              // 0..1800 ppm (nominal 900 at 100% BOL/MOL)
  xenonPct: number;              // 0..100 normalized Xenon-135 concentration
  scrammed: boolean;
  scramKind?: 'manual' | 'auto-loop' | 'auto-power' | 'auto-pressure' | 'auto-sg-low' | 'auto-sg-high' | 'auto-vacuum';

  // Primary system (RCS)
  rcsTavgF: number;              // Nominal 575°F at 100%, 545°F at 0%
  rcsPressurePsia: number;       // Nominal 2250 psia
  pzrLevelPct: number;           // Nominal 55%

  // Secondary system
  sgLevelPct: number;            // Nominal 55% (low trip <20%, high trip >88%)
  turbineLoadPct: number;        // Actual turbine load % (0..100)
  turbineTargetPct: number;      // Operator setpoint % (0..100)
  electricMwe: number;           // 0..1168 MWe
  feedwaterFlowPct: number;      // Actual total FW/AFW flow %
  feedwaterTargetPct: number;    // Main FW auto/manual trim (0..120%)
  afwPumpA: boolean;
  afwPumpB: boolean;
  advOpenPct: number;            // Atmospheric Dump Valve 0..100%
  condenserVacuumInHg: number;   // Nominal 27.8 inHg (trip <21.0)
  circPumpsRunning: number;      // 1..4
  riverIntakeTempF: number;      // Nominal 82°F (heatwave climbs to 97°F)

  // Electrical & site hazards
  offsitePower: boolean;
  edgA: DieselState;
  edgB: DieselState;
  windMph: number;
  techSpecLcoActive: boolean;
  gridPressurePrompted: boolean;

  // Scenario script milestones already fired
  firedMilestones: string[];
  // Objective & penalty telemetry
  timeInLimitViolationSec: number;
  unplannedScramCount: number;
  edgBRestored: boolean;
  downpoweredForHeatwave: boolean;
  reachedLowPowerControlled: boolean;
  maxPressurePsia: number;
  minSgLevelPct: number;
  maxTavgF: number;

  // Communications & alarms
  nrcNotification: NrcNotificationRecord | null;
  annunciators: Record<AnnunciatorId, AnnunciatorTile>;
  log: ShiftLogEntry[];
  scorecard: ShiftScorecard | null;
}

const ANNUNCIATOR_DEFS: Array<{ id: AnnunciatorId; label: string; severity: AnnunciatorTile['severity'] }> = [
  { id: 'HI_PWR', label: 'HI RX PWR', severity: 'red' },
  { id: 'HI_TAVG', label: 'HI RCS T-AVG', severity: 'amber' },
  { id: 'HI_PRESS', label: 'HI RCS PRESS', severity: 'red' },
  { id: 'LO_PRESS', label: 'LO RCS PRESS', severity: 'red' },
  { id: 'LO_SG_LVL', label: 'LO SG LEVEL', severity: 'red' },
  { id: 'HI_SG_LVL', label: 'HI SG LEVEL', severity: 'amber' },
  { id: 'LO_VAC', label: 'LO COND VAC', severity: 'amber' },
  { id: 'LOOP', label: 'OFFSITE PWR LOSS', severity: 'red' },
  { id: 'EDG_A_RUN', label: 'EDG-A RUNNING', severity: 'info' },
  { id: 'EDG_B_FAULT', label: 'EDG-B BKR FAULT', severity: 'red' },
  { id: 'AFW_RUN', label: 'AUX FW ACTIVE', severity: 'info' },
  { id: 'RX_TRIP', label: 'REACTOR TRIP', severity: 'red' },
  { id: 'TS_LCO', label: 'TECH SPEC LCO', severity: 'amber' },
  { id: 'NRC_5072', label: 'NRC 50.72 REQ', severity: 'amber' },
  { id: 'XENON', label: 'XENON TRANSIENT', severity: 'amber' },
  { id: 'STORM', label: 'SEVERE WEATHER', severity: 'amber' },
];

function createAnnunciators(): Record<AnnunciatorId, AnnunciatorTile> {
  const map = {} as Record<AnnunciatorId, AnnunciatorTile>;
  for (const def of ANNUNCIATOR_DEFS) {
    map[def.id] = { ...def, active: false, acknowledged: false };
  }
  return map;
}

export function getScenarioSpec(id: ScenarioId): ScenarioSpec {
  return CONTROL_ROOM_SCENARIOS.find((s) => s.id === id) ?? CONTROL_ROOM_SCENARIOS[0]!;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function addLog(state: ControlRoomState, kind: ShiftLogEntry['kind'], text: string): void {
  state.log.unshift({ simSec: Math.round(state.simSec), kind, text });
  if (state.log.length > 40) state.log.length = 40;
}

function setAnnunciator(state: ControlRoomState, id: AnnunciatorId, active: boolean): void {
  const tile = state.annunciators[id];
  if (active && !tile.active) {
    tile.active = true;
    tile.acknowledged = false;
  } else if (!active && tile.active) {
    tile.active = false;
    tile.acknowledged = false;
  }
}

export function createControlRoomState(scenarioId: ScenarioId): ControlRoomState {
  const spec = getScenarioSpec(scenarioId);
  const state: ControlRoomState = {
    scenarioId,
    phase: 'running',
    simSec: 0,
    durationSec: spec.durationSec,
    paused: false,
    speed: 1,

    thermalPowerPct: 100,
    decayHeatPct: 0,
    rodPositionPct: 82,
    boronPpm: 900,
    xenonPct: 48,
    scrammed: false,

    rcsTavgF: 575,
    rcsPressurePsia: 2250,
    pzrLevelPct: 56,

    sgLevelPct: 55,
    turbineLoadPct: 100,
    turbineTargetPct: 100,
    electricMwe: WATERFORD_PLANT_META.ratedMwe,
    feedwaterFlowPct: 100,
    feedwaterTargetPct: 100,
    afwPumpA: false,
    afwPumpB: false,
    advOpenPct: 0,
    condenserVacuumInHg: 27.8,
    circPumpsRunning: scenarioId === 'gulf-heatwave' ? 3 : 4,
    riverIntakeTempF: scenarioId === 'gulf-heatwave' ? 89 : 81,

    offsitePower: true,
    edgA: 'standby',
    edgB: 'standby',
    windMph: scenarioId === 'hurricane-loop' ? 78 : 12,
    techSpecLcoActive: false,
    gridPressurePrompted: false,

    firedMilestones: [],
    timeInLimitViolationSec: 0,
    unplannedScramCount: 0,
    edgBRestored: false,
    downpoweredForHeatwave: false,
    reachedLowPowerControlled: false,
    maxPressurePsia: 2250,
    minSgLevelPct: 55,
    maxTavgF: 575,

    nrcNotification: null,
    annunciators: createAnnunciators(),
    log: [],
    scorecard: null,
  };

  if (scenarioId === 'hurricane-loop') {
    setAnnunciator(state, 'STORM', true);
    addLog(state, 'warn', 'Shift turnover: Hurricane Marisol approaching St. Charles Parish (78 mph gusts). Monitor 230 kV switchyard & prepare for LOOP.');
  } else if (scenarioId === 'gulf-heatwave') {
    addLog(state, 'warn', 'Shift turnover: Extreme Gulf heatwave. Mississippi River intake at 89°F (Tech Spec limit 95°F). 3 of 4 Circ Water pumps running.');
  } else {
    addLog(state, 'info', 'Shift turnover: Begin planned Refueling Outage 27 (RF27) ramp-down from 100% toward Hot Standby (≤15%, then clean manual trip).');
  }
  return state;
}

// ── Operator Actions ──────────────────────────────────────────────────────────

export function triggerScram(state: ControlRoomState, kind: NonNullable<ControlRoomState['scramKind']>): void {
  if (state.scrammed || state.phase !== 'running') return;
  state.scrammed = true;
  state.scramKind = kind;
  state.rodPositionPct = 0;
  state.turbineTargetPct = 0;
  state.turbineLoadPct = 0;
  state.electricMwe = 0;
  // Immediate post-scram fission product decay heat (~6.2% of prior power)
  state.decayHeatPct = Math.max(1.8, state.thermalPowerPct * 0.062);
  state.thermalPowerPct = state.decayHeatPct;
  // Auto-actuate Auxiliary Feedwater Train A on reactor trip
  state.afwPumpA = true;
  setAnnunciator(state, 'RX_TRIP', true);
  setAnnunciator(state, 'AFW_RUN', true);

  if (kind === 'manual') {
    if (state.scenarioId === 'refuel-rampdown' && state.decayHeatPct <= 2.2) {
      state.reachedLowPowerControlled = true;
      addLog(state, 'operator', 'Controlled manual reactor trip executed at low power. Entering Mode 3 (Hot Standby) for RF27.');
    } else {
      addLog(state, 'operator', 'Manual Reactor Trip (SCRAM) executed! Control rods fully inserted; Turbine tripped; AFW-A started.');
    }
  } else {
    state.unplannedScramCount += 1;
    const reasonMap: Record<typeof kind, string> = {
      'auto-loop': 'Loss of Offsite Power (230 kV bus de-energized)',
      'auto-power': 'High Reactor Power (>106%)',
      'auto-pressure': 'High RCS Pressure (>2385 psia)',
      'auto-sg-low': 'Low-Low Steam Generator Level (<20%)',
      'auto-sg-high': 'High-High Steam Generator Level (>88%)',
      'auto-vacuum': 'Low Condenser Vacuum (<21.0 inHg)',
    };
    addLog(state, 'alarm', `AUTOMATIC REACTOR TRIP (RPS): ${reasonMap[kind]}. Control rods dropped; AFW-A auto-started.`);
    if (state.scenarioId !== 'refuel-rampdown') {
      setAnnunciator(state, 'NRC_5072', true);
    }
  }
}

export function adjustControlRods(state: ControlRoomState, deltaPct: number): void {
  if (state.phase !== 'running' || state.scrammed) return;
  const next = clamp(Math.round((state.rodPositionPct + deltaPct) * 10) / 10, 0, 100);
  if (next === state.rodPositionPct) return;
  state.rodPositionPct = next;
  addLog(state, 'operator', `Control rods ${deltaPct > 0 ? 'withdrawn' : 'inserted'} to ${next.toFixed(0)}%.`);
}

export function adjustBoron(state: ControlRoomState, deltaPpm: number): void {
  if (state.phase !== 'running') return;
  const next = clamp(Math.round(state.boronPpm + deltaPpm), 0, 1800);
  if (next === state.boronPpm) return;
  state.boronPpm = next;
  addLog(state, 'operator', `${deltaPpm > 0 ? 'Borating' : 'Diluting'} RCS: boron now ${next} ppm.`);
}

export function setTurbineTarget(state: ControlRoomState, pct: number): void {
  if (state.phase !== 'running' || state.scrammed) return;
  state.turbineTargetPct = clamp(Math.round(pct), 0, 100);
}

export function setFeedwaterTarget(state: ControlRoomState, pct: number): void {
  if (state.phase !== 'running') return;
  state.feedwaterTargetPct = clamp(Math.round(pct), 0, 120);
}

export function toggleAfwPump(state: ControlRoomState, train: 'A' | 'B'): void {
  if (state.phase !== 'running') return;
  if (train === 'A') {
    if (!state.offsitePower && state.edgA !== 'running') {
      addLog(state, 'warn', 'Cannot start AFW-A: Train A electrical bus de-energized.');
      return;
    }
    state.afwPumpA = !state.afwPumpA;
    addLog(state, 'operator', `Auxiliary Feedwater Pump A ${state.afwPumpA ? 'STARTED' : 'STOPPED'}.`);
  } else {
    if (!state.offsitePower && state.edgB !== 'running') {
      addLog(state, 'warn', 'Cannot start AFW-B: Train B electrical bus has no power — restore EDG-B first.');
      return;
    }
    state.afwPumpB = !state.afwPumpB;
    addLog(state, 'operator', `Auxiliary Feedwater Pump B ${state.afwPumpB ? 'STARTED' : 'STOPPED'}.`);
  }
  setAnnunciator(state, 'AFW_RUN', state.afwPumpA || state.afwPumpB);
}

export function setAdvOpen(state: ControlRoomState, pct: number): void {
  if (state.phase !== 'running') return;
  state.advOpenPct = clamp(Math.round(pct), 0, 100);
}

export function setCircPumps(state: ControlRoomState, count: number): void {
  if (state.phase !== 'running') return;
  const maxAllowed = state.offsitePower ? 4 : 0;
  const next = clamp(Math.round(count), 0, maxAllowed);
  if (next === state.circPumpsRunning) return;
  state.circPumpsRunning = next;
  addLog(state, 'operator', `Circulating Water pumps aligned: ${next} of 4 running.`);
}

export function resetAndStartEdgB(state: ControlRoomState): void {
  if (state.phase !== 'running') return;
  if (state.edgB === 'running') return;
  state.edgB = 'running';
  state.edgBRestored = true;
  setAnnunciator(state, 'EDG_B_FAULT', false);
  addLog(state, 'operator', 'EDG-B output breaker reset & closed — Train B safety bus ENERGIZED (redundant power restored).');
}

export function acknowledgeAlarms(state: ControlRoomState): void {
  for (const tile of Object.values(state.annunciators)) {
    if (tile.active) tile.acknowledged = true;
  }
}

export function submitNrcNotification(
  state: ControlRoomState,
  emergencyClass: EmergencyClassChoice,
  basis: ReportingBasisChoice,
): NrcNotificationRecord {
  const spec = getScenarioSpec(state.scenarioId);
  const classMatches = emergencyClass === spec.expectedClass;
  const basisMatches = spec.expectedBases.includes(basis);
  const accurate = classMatches && basisMatches;

  let feedback = '';
  if (accurate) {
    feedback = 'NRC Operations Center acknowledged receipt — classification and 10 CFR 50.72 reporting basis match site EALs.';
  } else if (classMatches) {
    feedback = 'Emergency class matches, though a different 10 CFR 50.72 reporting basis applies for this event.';
  } else if (state.scenarioId === 'hurricane-loop' && emergencyClass === 'alert') {
    feedback = 'Conservative over-classification (Alert instead of NOUE). In practice, LOOP with EDGs running is typically a Notification of Unusual Event unless AC power is lost to both safety buses.';
  } else if (state.scenarioId === 'refuel-rampdown' && emergencyClass !== 'non-emergency') {
    feedback = 'A planned refueling outage ramp-down does not trigger an emergency declaration — file a Routine Operational Update instead.';
  } else {
    feedback = `Classification mismatch for this scenario (expected ${spec.expectedClass.toUpperCase()}). Review the Event Classification guide in the debrief.`;
  }

  const record: NrcNotificationRecord = {
    simSec: Math.round(state.simSec),
    emergencyClass,
    basis,
    accurate,
    feedback,
  };
  state.nrcNotification = record;
  setAnnunciator(state, 'NRC_5072', false);
  addLog(state, 'nrc', `NRC Ops Center notified (${emergencyClass.toUpperCase()} · ${basis}): ${feedback}`);
  return record;
}

// ── Scenario Milestones ───────────────────────────────────────────────────────

function runScenarioEvents(state: ControlRoomState): void {
  const fire = (key: string, fn: () => void) => {
    if (state.firedMilestones.includes(key)) return;
    state.firedMilestones.push(key);
    fn();
  };

  if (state.scenarioId === 'hurricane-loop') {
    if (state.simSec >= 15) {
      fire('gusts', () => {
        state.windMph = 104;
        addLog(state, 'warn', 'Switchyard weather: 104 mph gusts across Killona 230 kV lines. Grid voltage oscillating — prepare for LOOP.');
      });
    }
    if (state.simSec >= 32) {
      fire('loop', () => {
        state.windMph = 118;
        state.offsitePower = false;
        state.circPumpsRunning = 0;
        state.feedwaterTargetPct = 0;
        setAnnunciator(state, 'LOOP', true);
        setAnnunciator(state, 'NRC_5072', true);
        addLog(state, 'alarm', '230 kV OFFSITE POWER LOST! Switchyard breakers open. Main Feedwater and Circ Water pumps tripped.');
        if (!state.scrammed) {
          triggerScram(state, 'auto-loop');
        }
        state.edgA = 'running';
        state.edgB = 'fault';
        setAnnunciator(state, 'EDG_A_RUN', true);
        setAnnunciator(state, 'EDG_B_FAULT', true);
        addLog(state, 'alarm', 'EDG-A auto-started & loaded Train A. EDG-B OUTPUT BREAKER FAULT — manually reset/start EDG-B! Open ADV (~35–55%) to reject decay heat.');
      });
    }
    if (state.simSec >= 95) {
      fire('eye-pass', () => {
        state.windMph = 92;
        addLog(state, 'info', 'Storm eyewall moving northeast of Waterford 3. Hold Mode 3 Hot Standby stability and confirm NRC 50.72 NOUE report sent.');
      });
    }
  } else if (state.scenarioId === 'gulf-heatwave') {
    // River intake steadily climbs from 89°F to 97°F over the shift
    state.riverIntakeTempF = Math.min(97.2, 89 + (state.simSec / 95) * 8.2);
    if (state.riverIntakeTempF >= 93.0) {
      fire('intake-93', () => {
        addLog(state, 'warn', 'Mississippi River intake reached 93°F — condenser vacuum dropping. Align Circ Water Pump #4 for extra cooling margin.');
      });
    }
    if (state.riverIntakeTempF >= 95.0) {
      state.techSpecLcoActive = true;
      setAnnunciator(state, 'TS_LCO', true);
      fire('intake-95', () => {
        state.gridPressurePrompted = true;
        setAnnunciator(state, 'NRC_5072', true);
        addLog(state, 'alarm', 'TECH SPEC LCO ENTERED: River intake >95°F! MISO Grid Dispatcher calls asking to hold 1,168 MWe — prioritize safety: downpower to ≤75% and notify NRC (50.72 Tech Spec).');
      });
    }
  } else if (state.scenarioId === 'refuel-rampdown') {
    if (state.simSec >= 20) {
      fire('rf-step1', () => {
        addLog(state, 'info', 'RF27 Step 1: Begin smooth ramp-down toward ~65% power using control rods, boron (+40 ppm steps), and matching turbine load.');
      });
    }
    if (state.simSec >= 65) {
      fire('rf-xenon', () => {
        setAnnunciator(state, 'XENON', true);
        addLog(state, 'warn', 'Xenon-135 transient building as power drops — watch core power decay faster than rod position alone; adjust turbine load to match thermal power.');
      });
    }
    if (state.simSec >= 105) {
      fire('rf-final', () => {
        addLog(state, 'info', 'RF27 Final Step: Bring reactor power ≤15%, execute clean Manual Reactor Trip to enter Mode 3, and log a Routine Operational Update.');
      });
    }
  }
}

// ── Physics Step ──────────────────────────────────────────────────────────────

export function stepControlRoom(state: ControlRoomState, dtSec: number): ControlRoomState {
  if (state.phase !== 'running' || state.paused || dtSec <= 0) return state;

  const dt = Math.min(dtSec, 0.5) * state.speed;
  state.simSec += dt;

  runScenarioEvents(state);

  // 1. Reactivity & Thermal Power
  if (state.scrammed) {
    // Exponentially decaying fission-product decay heat (6.2% -> ~1.5% over the shift)
    state.decayHeatPct = Math.max(1.4, state.decayHeatPct - state.decayHeatPct * 0.0085 * dt);
    state.thermalPowerPct = state.decayHeatPct;
    state.turbineLoadPct = 0;
    state.electricMwe = 0;
  } else {
    // Xenon-135 builds up when power is lowered below 85% in ramp-down (classic iodine-135 decay peak)
    const xenonEquilibrium = state.thermalPowerPct < 80
      ? 48 + (80 - state.thermalPowerPct) * 0.45
      : 48;
    state.xenonPct += (xenonEquilibrium - state.xenonPct) * 0.035 * dt;
    setAnnunciator(state, 'XENON', state.xenonPct > 60);

    // Target equilibrium power from control rods (82% = 100% power at 900 ppm boron & nominal Xe/Tavg)
    const rodTerm = (state.rodPositionPct - 82) * 1.45;
    const boronTerm = (900 - state.boronPpm) * 0.095;
    const xenonTerm = (48 - state.xenonPct) * 0.45;
    const mtcTerm = (575 - state.rcsTavgF) * 0.55; // Negative moderator temperature coefficient (inherent PWR stability!)
    const targetPower = clamp(100 + rodTerm + boronTerm + xenonTerm + mtcTerm, 0, 112);

    state.thermalPowerPct += (targetPower - state.thermalPowerPct) * Math.min(1, 0.45 * dt);

    // Smooth turbine governor tracking
    state.turbineLoadPct += (state.turbineTargetPct - state.turbineLoadPct) * Math.min(1, 0.5 * dt);
    const vacEfficiency = clamp((state.condenserVacuumInHg - 20) / 7.8, 0.65, 1.02);
    state.electricMwe = Math.round(WATERFORD_PLANT_META.ratedMwe * (state.turbineLoadPct / 100) * vacEfficiency);
  }

  // 2. Condenser Vacuum (depends on river intake temp, circulating water pumps, and turbine steam load)
  if (!state.offsitePower) {
    state.condenserVacuumInHg += (12 - state.condenserVacuumInHg) * 0.08 * dt;
  } else {
    const circBonus = (state.circPumpsRunning - 4) * 1.35; // -1.35 inHg per missing circ pump
    const tempPenalty = Math.max(0, state.riverIntakeTempF - 84) * 0.28 * (0.45 + 0.55 * (state.turbineLoadPct / 100));
    const targetVac = clamp(28.0 + circBonus - tempPenalty, 18.0, 28.5);
    state.condenserVacuumInHg += (targetVac - state.condenserVacuumInHg) * 0.25 * dt;
  }

  // 3. Feedwater / Auxiliary Feedwater Flow & Steam Generator Level
  const afwFlow = (state.afwPumpA ? 3.8 : 0) + (state.afwPumpB ? 3.8 : 0);
  const mainFwFlow = state.offsitePower && !state.scrammed ? state.feedwaterTargetPct : 0;
  state.feedwaterFlowPct = mainFwFlow + afwFlow;

  // Steam leaving SG = turbine steam draw + Atmospheric Dump Valve discharge + small boiloff from core heat
  const advHeatRemovalPct = (state.advOpenPct / 100) * 8.5; // 50% ADV removes ~4.25% decay heat
  const steamDemandPct = state.scrammed
    ? Math.max(state.decayHeatPct * 0.7, advHeatRemovalPct)
    : state.turbineLoadPct + advHeatRemovalPct;

  // SG water level integrates (feedwater in - steam out)
  const sgRate = state.scrammed
    ? (afwFlow - steamDemandPct * 0.92) * 0.55
    : (state.feedwaterFlowPct - steamDemandPct) * 0.09;
  state.sgLevelPct = clamp(state.sgLevelPct + sgRate * dt, 0, 100);

  // 4. Primary Coolant Temperature (RCS T-avg) & Pressure
  // Heat removed from primary depends on steam demand (when SG has water!)
  const sgHeatSinkFactor = state.sgLevelPct >= 22 ? 1.0 : clamp(state.sgLevelPct / 22, 0.15, 1.0);
  const heatRemovedPct = steamDemandPct * sgHeatSinkFactor;
  const powerMismatch = state.thermalPowerPct - heatRemovedPct;

  // Target equilibrium T-avg: 545°F at 0% power, 575°F at 100% power, shifted by power mismatch
  const baseTavg = 545 + (state.thermalPowerPct / 100) * 30;
  const tavgDrift = powerMismatch * (state.scrammed ? 0.45 : 0.085);
  state.rcsTavgF = clamp(state.rcsTavgF + ((baseTavg - state.rcsTavgF) * 0.12 + tavgDrift) * dt, 490, 650);

  // RCS Pressure tracks T-avg expansion + pressurizer control (stabilizes around 2250 psia when T-avg is nominal)
  const targetPress = 2250 + (state.rcsTavgF - 565) * 9.5;
  state.rcsPressurePsia = clamp(state.rcsPressurePsia + (targetPress - state.rcsPressurePsia) * 0.22 * dt, 1500, 2550);
  state.pzrLevelPct = clamp(55 + (state.rcsTavgF - 565) * 1.1, 10, 95);

  // 5. Track Telemetry Peaks & Scenario Milestones
  state.maxPressurePsia = Math.max(state.maxPressurePsia, state.rcsPressurePsia);
  state.minSgLevelPct = Math.min(state.minSgLevelPct, state.sgLevelPct);
  state.maxTavgF = Math.max(state.maxTavgF, state.rcsTavgF);

  if (state.scenarioId === 'gulf-heatwave' && state.techSpecLcoActive && state.thermalPowerPct <= 75) {
    state.downpoweredForHeatwave = true;
  }
  if (state.scenarioId === 'refuel-rampdown' && state.thermalPowerPct <= 15) {
    state.reachedLowPowerControlled = true;
  }

  // 6. Automatic Reactor Protection System (RPS) Trips
  if (!state.scrammed) {
    if (state.thermalPowerPct > 106) triggerScram(state, 'auto-power');
    else if (state.rcsPressurePsia > 2385) triggerScram(state, 'auto-pressure');
    else if (state.sgLevelPct < 20) triggerScram(state, 'auto-sg-low');
    else if (state.sgLevelPct > 88) triggerScram(state, 'auto-sg-high');
    else if (state.offsitePower && state.condenserVacuumInHg < 21.0 && state.turbineLoadPct > 15) {
      triggerScram(state, 'auto-vacuum');
    }
  }

  // 7. Annunciator Updates
  setAnnunciator(state, 'HI_PWR', !state.scrammed && state.thermalPowerPct > 102);
  setAnnunciator(state, 'HI_TAVG', state.rcsTavgF > 584);
  setAnnunciator(state, 'HI_PRESS', state.rcsPressurePsia > 2340);
  setAnnunciator(state, 'LO_PRESS', state.rcsPressurePsia < 1950);
  setAnnunciator(state, 'LO_SG_LVL', state.sgLevelPct < 30);
  setAnnunciator(state, 'HI_SG_LVL', state.sgLevelPct > 78);
  setAnnunciator(state, 'LO_VAC', state.offsitePower && !state.scrammed && state.condenserVacuumInHg < 24.5);

  // Track time spent outside safe operating band
  const inViolation = state.rcsTavgF > 590
    || state.rcsPressurePsia > 2400
    || state.rcsPressurePsia < 1850
    || state.sgLevelPct < 22
    || state.sgLevelPct > 86;
  if (inViolation) state.timeInLimitViolationSec += dt;

  // Hard failure guardrails (extreme loss of heat sink or overpressure)
  if (state.sgLevelPct <= 5) {
    state.phase = 'failed';
    state.failReason = 'Steam Generator dryout (<5% level) — secondary heat sink lost. Start Auxiliary Feedwater immediately after a trip.';
    state.scorecard = evaluateShiftScore(state);
    return state;
  }
  if (state.rcsPressurePsia >= 2500) {
    state.phase = 'failed';
    state.failReason = 'RCS Pressure exceeded 2,500 psia (Pressurizer Safety Relief Valve lift). Open the Atmospheric Dump Valve (ADV) to reject decay heat.';
    state.scorecard = evaluateShiftScore(state);
    return state;
  }

  // Shift completion check
  if (state.simSec >= state.durationSec) {
    state.phase = 'completed';
    state.scorecard = evaluateShiftScore(state);
  }

  return state;
}

// ── Shift Debrief & Safety Culture Grading ────────────────────────────────────

export function evaluateShiftScore(state: ControlRoomState): ShiftScorecard {
  const takeaways: string[] = [];

  // 1. Reactor Safety & Defense-in-Depth (0–25)
  let reactorSafety = 25;
  if (state.phase === 'failed') reactorSafety = 5;
  else {
    if (state.timeInLimitViolationSec > 8) reactorSafety -= Math.min(12, Math.round(state.timeInLimitViolationSec * 0.5));
    if (state.scenarioId === 'hurricane-loop' && !state.edgBRestored) {
      reactorSafety -= 8;
      takeaways.push('EDG-B stayed faulted — restoring redundant safety power is a top priority during LOOP.');
    } else if (state.scenarioId === 'hurricane-loop' && state.edgBRestored) {
      takeaways.push('Restored redundant EDG-B safety bus promptly after breaker fault.');
    }
  }

  // 2. Tech Spec & Safety Culture Compliance (0–25)
  let techSpecCompliance = 25;
  if (state.scenarioId === 'gulf-heatwave') {
    if (!state.downpoweredForHeatwave) {
      techSpecCompliance -= 15;
      takeaways.push('Held power above 75% after river intake crossed the 95°F Tech Spec limit — nuclear safety margins always outrank grid MW demand.');
    } else {
      takeaways.push('Prioritized Technical Specification cooling margins over grid dispatcher production pressure.');
    }
    if (state.circPumpsRunning < 4) {
      techSpecCompliance -= 5;
      takeaways.push('Aligning Circulating Water Pump #4 early provides extra condenser vacuum margin.');
    }
  } else if (state.scenarioId === 'refuel-rampdown') {
    if (!state.reachedLowPowerControlled) {
      techSpecCompliance -= 12;
      takeaways.push('Reactor power remained above 15% at shift end — coordinate rods and boron earlier to stay ahead of Xenon-135.');
    } else {
      takeaways.push('Completed controlled refueling ramp-down into Mode 3 Hot Standby.');
    }
  } else {
    if (state.minSgLevelPct < 25) {
      techSpecCompliance -= 6;
      takeaways.push(`Steam Generator level dipped to ${state.minSgLevelPct.toFixed(0)}% — balance AFW flow against ADV steam dump.`);
    } else {
      takeaways.push('Maintained healthy Steam Generator inventory and decay heat removal throughout LOOP.');
    }
  }

  // 3. NRC 10 CFR 50.72 Reporting (0–25)
  let nrcReporting = 0;
  if (!state.nrcNotification) {
    nrcReporting = state.scenarioId === 'refuel-rampdown' ? 14 : 4;
    takeaways.push('No call placed to the NRC Operations Center — use the 10 CFR 50.72 desk panel to report significant events.');
  } else if (state.nrcNotification.accurate) {
    nrcReporting = 25;
    takeaways.push('Accurate, timely 10 CFR 50.72 notification transmitted to the NRC Operations Center.');
  } else {
    nrcReporting = 15;
    takeaways.push(state.nrcNotification.feedback);
  }

  // 4. Plant Control & Stability (0–25)
  let plantControl = 25;
  const expectedAutoScram = state.scenarioId === 'hurricane-loop' ? 1 : 0;
  const extraScrams = Math.max(0, state.unplannedScramCount - expectedAutoScram);
  if (extraScrams > 0) {
    plantControl -= Math.min(15, extraScrams * 10);
    takeaways.push('Triggered an avoidable automatic RPS reactor trip — watch thermal limits and SG level trends earlier.');
  }
  if (state.maxTavgF > 590) plantControl -= 5;
  if (state.phase === 'failed') plantControl = Math.min(plantControl, 8);

  const totalScore = clamp(reactorSafety + techSpecCompliance + nrcReporting + plantControl, 0, 100);
  const grade: ShiftScorecard['grade'] =
    state.phase === 'failed' ? 'D'
      : totalScore >= 94 ? 'A+'
        : totalScore >= 85 ? 'A'
          : totalScore >= 74 ? 'B'
            : totalScore >= 60 ? 'C'
              : 'D';

  const headline = state.phase === 'failed'
    ? 'Shift Terminated — Plant Safety Limit Exceeded'
    : totalScore >= 90
      ? 'Exemplary Shift — Textbook Defense-in-Depth & Safety Culture'
      : totalScore >= 75
        ? 'Solid Shift — Plant Stabilized Safely'
        : 'Challenging Shift — Plant Safe, Review Procedure Takeaways';

  return {
    grade,
    totalScore,
    reactorSafety,
    techSpecCompliance,
    nrcReporting,
    plantControl,
    headline,
    takeaways,
  };
}
