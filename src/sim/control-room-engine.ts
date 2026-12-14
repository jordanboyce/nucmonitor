/**
 * Control Room Shift v2 — Pure Multi-Design Nuclear Operations Engine.
 *
 * Educational simulator grounded in real US nuclear facilities from NucMonitor's
 * 169-site registry (defaulting to Waterford Steam Electric Station, Unit 3;
 * CE 2-loop PWR; 1,168 MWe; Docket 05000382; NRC Region IV), plus support for
 * launching ANY operating US PWR, BWR, or Gen III+ AP1000 plant directly from
 * the live dashboard map or the Sim Hub facility selector.
 *
 * Pure module (no DOM, no timers, no storage) so node tests can deterministically
 * step every scenario and verify failure modes, safety trips, physics, and scoring.
 */

import { getNrcRegion, NRC_REGION_NAMES, type UsNuclearFacility } from '@/config/us-nuclear-facilities';

export type ReactorArchetype = 'pwr' | 'bwr' | 'ap1000';

export type ScenarioId =
  | 'hurricane-loop'
  | 'gulf-heatwave'
  | 'refuel-rampdown'
  | 'sbo-flex'
  | 'sgtr'
  | 'sandbox';

export type EmergencyClassChoice = 'non-emergency' | 'noue' | 'alert' | 'sae';

export type ReportingBasisChoice =
  | '50.72-emergency'
  | '50.72-rps-scram'
  | '50.72-tech-spec'
  | 'routine-update';

export type DieselState = 'standby' | 'running' | 'fault';
export type PressurizerMode = 'auto' | 'spray' | 'heaters';
export type SandboxFaultKind = 'loop' | 'edg-fault' | 'sgtr' | 'heatwave';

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
  | 'STORM'
  | 'SBO'
  | 'SG_RAD';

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

export interface TelemetrySample {
  simSec: number;
  power: number;
  tavg: number;
  pressure: number;
  sgLevel: number;
  xenon: number;
}

export interface SimPlantProfile {
  facilityId: string;
  name: string;
  shortName: string;
  location: string;
  docket: string;
  region: string;
  operator: string;
  reactorType: string;
  archetype: ReactorArchetype;
  ratedMwe: number;
  licenseExpires?: number;
}

export interface ScenarioSpec {
  id: ScenarioId;
  title: string;
  subtitle: string;
  difficulty: 'Standard' | 'Moderate' | 'Technical' | 'Advanced' | 'Open';
  durationSec: number;
  endless?: boolean;
  lesson: string;
  briefing: string;
  objectives: readonly string[];
  expectedClass: EmergencyClassChoice;
  expectedBases: readonly ReportingBasisChoice[];
  realWorldNote: string;
}

export interface GuidedEopStep {
  procedureCode: string;
  stepTitle: string;
  actionHint: string;
  urgency: 'normal' | 'warn' | 'critical';
}

export const WATERFORD_PLANT_META: SimPlantProfile = {
  facilityId: 'waterford',
  name: 'Waterford Steam Electric Station, Unit 3',
  shortName: 'Waterford 3',
  location: 'Killona, St. Charles Parish, LA',
  docket: '05000382',
  region: 'NRC Region IV (Arlington, TX)',
  operator: 'Entergy Operations, Inc.',
  reactorType: 'CE 2-Loop PWR',
  archetype: 'pwr',
  ratedMwe: 1168,
  licenseExpires: 2044,
};

export function inferReactorArchetype(reactorType: string): ReactorArchetype {
  const upper = reactorType.toUpperCase();
  if (upper.includes('AP1000')) return 'ap1000';
  if (upper.includes('BWR') || upper.includes('GE ')) return 'bwr';
  return 'pwr';
}

export function buildPlantProfileFromFacility(facility: UsNuclearFacility): SimPlantProfile {
  if (facility.id === 'waterford') return { ...WATERFORD_PLANT_META };
  const activeUnit = facility.units?.find((u) => u.status === 'operating') ?? facility.units?.[0];
  const reactorType = activeUnit?.type ?? 'Commercial PWR';
  const regionNum = getNrcRegion(facility.state);
  const shortName = activeUnit ? `${facility.name} ${activeUnit.name}`.slice(0, 32) : facility.name;
  return {
    facilityId: facility.id,
    name: activeUnit ? `${facility.name}, ${activeUnit.name}` : facility.name,
    shortName,
    location: facility.city ? `${facility.city}, ${facility.state}` : facility.state,
    docket: activeUnit?.docket ?? facility.docket ?? '05000000',
    region: regionNum ? `NRC ${NRC_REGION_NAMES[regionNum]}` : 'US NRC',
    operator: facility.operator,
    reactorType,
    archetype: inferReactorArchetype(reactorType),
    ratedMwe: activeUnit?.netMwe && activeUnit.netMwe > 0 ? activeUnit.netMwe : 1100,
    licenseExpires: activeUnit?.licenseExpires,
  };
}

export const CONTROL_ROOM_SCENARIOS: readonly ScenarioSpec[] = [
  {
    id: 'hurricane-loop',
    title: 'Hurricane Landfall & LOOP',
    subtitle: 'External hazard · Emergency diesels · Decay heat removal',
    difficulty: 'Standard',
    durationSec: 150,
    lesson: 'Defense-in-depth, Loss of Offsite Power (LOOP), decay heat removal, and 10 CFR 50.72 emergency classification.',
    briefing: 'Category 3 Hurricane Marisol is crossing the plant switchyard with 115 mph gusts. Prepare for Loss of Offsite Power, restore redundant Emergency Diesel Generator power, maintain decay heat removal via Aux Feedwater and Atmospheric Dump Valves, and notify the NRC Operations Center.',
    objectives: [
      'Survive Loss of Offsite Power (LOOP) without exceeding RCS pressure or SG/RPV level limits',
      'Reset and tie Emergency Diesel Generator B (EDG-B) after its auto-start breaker faults',
      'Modulate Aux Feedwater (AFW) & Atmospheric Dump Valve (ADV) to stabilize water level (30–80%) and cooldown',
      'Transmit a 10 CFR 50.72 Notification of Unusual Event (NOUE) to the NRC Operations Center',
    ],
    expectedClass: 'noue',
    expectedBases: ['50.72-emergency', '50.72-rps-scram'],
    realWorldNote: 'In a real hurricane, US plants typically pre-emptively shut down before hurricane-force winds arrive on site. If offsite power is lost, safety-grade EDGs start automatically in ~10 seconds (or passive cooling engages on AP1000), AFW/RCIC supplies cooling water, and licensees notify the NRC Operations Center within 1 hour for an emergency class under 10 CFR 50.72(a)(1)(i).',
  },
  {
    id: 'gulf-heatwave',
    title: 'Heat Dome & Grid Stress',
    subtitle: 'Nuclear safety culture vs. grid production pressure',
    difficulty: 'Moderate',
    durationSec: 150,
    lesson: 'Prioritizing Technical Specification safety margins over electrical production pressure during extreme weather.',
    briefing: 'An extreme heat dome has pushed cooling water intake temperatures toward the 95°F Technical Specification limit while the grid operator declares an Energy Emergency Alert (EEA-1) asking for 100% output. Align all 4 circulating water pumps, downpower cleanly when Tech Spec limits are challenged, and file the right non-emergency 10 CFR 50.72 notification.',
    objectives: [
      'Start Circulating Water Pump #4 to maximize condenser cooling',
      'Reduce reactor & turbine power to ≤75% once intake exceeds 95°F Tech Spec limit — resist grid pressure to stay at 100%',
      'Keep Coolant T-avg below 586°F and Condenser Vacuum above 23.0 inHg without causing an unplanned SCRAM',
      'Notify the NRC Operations Center (Non-Emergency · 10 CFR 50.72(b)(2)(i) Tech Spec action)',
    ],
    expectedClass: 'non-emergency',
    expectedBases: ['50.72-tech-spec'],
    realWorldNote: 'Real nuclear operators and NRC resident inspectors treat "safety over production" as foundational nuclear safety culture. When ultimate heat sink temperatures approach Technical Specification limits, plants derate or enter a Limiting Condition for Operation (LCO) shutdown track — regardless of wholesale electricity prices or peak demand.',
  },
  {
    id: 'refuel-rampdown',
    title: 'Refueling Outage Ramp-Down',
    subtitle: 'Reactivity control · Boron / Recirc · Xenon-135 transient',
    difficulty: 'Technical',
    durationSec: 150,
    lesson: 'Coordinating control rods, boron (or BWR recirc flow), turbine unloading, and Xenon-135 poison buildup during a planned shutdown.',
    briefing: 'The unit is beginning a scheduled Refueling Outage ramp-down. Smoothly reduce thermal and electrical power from 100% toward Hot Standby (≤15% power, then controlled manual trip), compensating for Xenon-135 negative reactivity buildup while keeping temperature and water level smoothly in band.',
    objectives: [
      'Coordinate control rod insertion, boron/recirc adjustments, and turbine load reduction smoothly',
      'Compensate for Xenon-135 buildup as power drops below 60% without causing an unplanned auto-SCRAM',
      'Bring reactor power to ≤15% and perform a clean manual shutdown (Mode 3 Hot Standby) before shift end',
      'Log a Routine Operational Update (recognizing a planned shutdown is NOT an emergency declaration)',
    ],
    expectedClass: 'non-emergency',
    expectedBases: ['routine-update'],
    realWorldNote: 'During real refueling ramp-downs, licensed Reactor Operators follow detailed reactivity management plans prepared by reactor engineers. As neutron flux drops, Xenon-135 temporarily peaks over 8–10 hours, requiring careful boration/dilution (PWR) or recirculation flow & rod-pattern coordination (BWR).',
  },
  {
    id: 'sbo-flex',
    title: 'Station Blackout (SBO) & FLEX',
    subtitle: 'Total AC loss · Steam-driven AFW · Battery shedding · FLEX',
    difficulty: 'Advanced',
    durationSec: 165,
    lesson: 'Managing Extended Loss of AC Power (ELAP) under ECA-0.0 using steam-driven cooling, DC battery conservation, and post-Fukushima FLEX portable diesels.',
    briefing: 'A severe grid fault causes Loss of Offsite Power and BOTH Emergency Diesel Generators fail to energize the safety buses (Station Blackout). Start the steam-driven Turbine-Driven AFW/RCIC pump, shed non-essential DC battery loads, open ADV to remove decay heat, deploy the portable FLEX diesel generator once staged, and declare a Site Area Emergency (SAE).',
    objectives: [
      'Start the steam-driven Turbine-Driven AFW (TDAFW) pump to maintain SG/RPV level without AC power',
      'Shed non-essential DC loads to preserve station battery charge above 40%',
      'Modulate ADV (35–55%) to reject decay heat and deploy the portable FLEX generator when staging completes (~75s)',
      'Declare a 10 CFR 50.72 Site Area Emergency (SAE) to the NRC Operations Center',
    ],
    expectedClass: 'sae',
    expectedBases: ['50.72-emergency'],
    realWorldNote: 'Following Fukushima (2011), every US commercial reactor implemented NRC Order EA-12-049 ("FLEX" diverse and flexible coping strategies): hardened on-site portable diesel generators, pumps, and regional response centers in Memphis and Phoenix capable of delivering backup equipment within 24 hours. Gen III+ AP1000 plants (Vogtle 3 & 4) also include 72-hour passive gravity/convection cooling.',
  },
  {
    id: 'sgtr',
    title: 'Steam Generator Tube Rupture',
    subtitle: 'Primary-to-secondary leak · Depressurization · E-3 isolation',
    difficulty: 'Technical',
    durationSec: 160,
    lesson: 'Diagnosing a primary-to-secondary leak via falling RCS pressure and rising SG level + secondary rad alarm, then equalizing pressure and isolating the ruptured path under EOP E-3.',
    briefing: 'A Steam Generator U-tube ruptures during full-power operation. Primary coolant is leaking into the secondary side: RCS pressure is falling, Steam Generator level is rising unexpectedly, and the Secondary Radiation Monitor alarms. Trip the reactor, depressurize RCS using Pressurizer Spray & ADV cooldown, isolate the ruptured Steam Generator once RCS pressure drops below 1,950 psia, and declare an Alert.',
    objectives: [
      'Recognize the tube rupture signature (falling RCS pressure + rising SG level + Secondary Rad alarm) and trip the reactor',
      'Engage Pressurizer Spray & ADV cooldown to reduce RCS pressure below 1,950 psia',
      'Isolate the ruptured Steam Generator once depressurized to arrest primary-to-secondary leakage',
      'Transmit a 10 CFR 50.72 Alert notification to the NRC Operations Center',
    ],
    expectedClass: 'alert',
    expectedBases: ['50.72-emergency', '50.72-rps-scram'],
    realWorldNote: 'Steam Generator Tube Ruptures (like Ginna 1982 and North Anna 1987) are classic design-basis transients drilled regularly on full-scope simulators under EOP E-3. Operators cool down and depressurize the primary system until primary pressure matches the faulted Steam Generator, stopping break flow before isolating the ruptured SG.',
  },
  {
    id: 'sandbox',
    title: 'Freeplay & Fault Injector',
    subtitle: 'Endless shift · Instructor fault triggers · Reactivity lab',
    difficulty: 'Open',
    durationSec: 3600,
    endless: true,
    lesson: 'Experiment freely with PWR/BWR/AP1000 plant physics, reactivity coefficients, pressurizer control, and on-demand instructor fault injections.',
    briefing: 'Open-ended control room laboratory with no countdown timer. Practice power maneuvering, Xenon transients, BWR recirculation flow control, Pressurizer spray/heaters, or use the Instructor Fault Injector to trigger LOOP, EDG faults, Tube Ruptures, or Heatwaves whenever you are ready.',
    objectives: [
      'Experiment with reactivity balance (control rods, boron or BWR recirc flow, and Xenon-135)',
      'Test Pressurizer Heaters & Spray to steer RCS pressure independently of T-avg',
      'Trigger on-demand faults with the Instructor Console and practice recovery procedures',
    ],
    expectedClass: 'non-emergency',
    expectedBases: ['routine-update', '50.72-emergency', '50.72-rps-scram', '50.72-tech-spec'],
    realWorldNote: 'Full-scope nuclear control room simulators replicate every switch, meter, and annunciator of the reference unit. Licensed operators spend 1 week in every 6-week training cycle inside the simulator running normal evolutions, rare accidents, and instructor-injected compound faults.',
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

export interface ControlRoomStateOptions {
  plant?: SimPlantProfile;
  liveHazardContext?: string;
}

export interface ControlRoomState {
  scenarioId: ScenarioId;
  plant: SimPlantProfile;
  liveHazardContext?: string;
  phase: 'running' | 'completed' | 'failed';
  failReason?: string;
  simSec: number;
  durationSec: number;
  paused: boolean;
  speed: 1 | 2;
  guidedMode: boolean;

  // Core & reactivity
  thermalPowerPct: number;       // 0..112 (% rated thermal)
  decayHeatPct: number;          // ~0..6.5% after SCRAM
  rodPositionPct: number;        // 0 (all in) .. 100 (all out)
  boronPpm: number;              // 0..1800 ppm (PWR / AP1000)
  recircFlowPct: number;         // 40..105% (BWR void reactivity control)
  xenonPct: number;              // 0..100 normalized Xenon-135 concentration
  scrammed: boolean;
  scramKind?: 'manual' | 'auto-loop' | 'auto-power' | 'auto-pressure' | 'auto-sg-low' | 'auto-sg-high' | 'auto-vacuum';

  // Primary system (RCS / RPV)
  rcsTavgF: number;              // Nominal 575°F at 100%, 545°F at 0%
  rcsPressurePsia: number;       // Nominal 2250 psia (PWR/AP1000) or 1040 psia (BWR)
  pzrLevelPct: number;           // Nominal 56%
  pzrMode: PressurizerMode;      // Active Pressurizer spray / heater control
  pzrBiasPsia: number;           // Cumulative operator pressure trim from spray/heaters

  // Secondary system
  sgLevelPct: number;            // Nominal 55% (low trip <20%, high trip >88%)
  turbineLoadPct: number;        // Actual turbine load % (0..100)
  turbineTargetPct: number;      // Operator setpoint % (0..100)
  electricMwe: number;           // 0..ratedMwe
  feedwaterFlowPct: number;      // Actual total FW/AFW flow %
  feedwaterTargetPct: number;    // Main FW auto/manual trim (0..120%)
  afwPumpA: boolean;
  afwPumpB: boolean;
  tdafwRunning: boolean;         // Steam-driven Turbine-Driven AFW / RCIC (works in SBO!)
  advOpenPct: number;            // Atmospheric Dump Valve 0..100%
  condenserVacuumInHg: number;   // Nominal 27.8 inHg (trip <21.0)
  circPumpsRunning: number;      // 0..4
  riverIntakeTempF: number;      // Nominal 81°F (heatwave climbs to 97°F)

  // Electrical, SBO/FLEX & SGTR state
  offsitePower: boolean;
  edgA: DieselState;
  edgB: DieselState;
  batteryPct: number;            // 0..100% station DC battery SoC
  dcLoadShed: boolean;
  flexReady: boolean;            // True once portable FLEX generator is staged
  flexDeployed: boolean;
  passiveCoolingActive: boolean; // AP1000 passive heat removal (PRHR/PCS)
  sgTubeLeakActive: boolean;     // True during active SGTR before isolation
  sgFaultIsolated: boolean;
  windMph: number;
  techSpecLcoActive: boolean;
  gridPressurePrompted: boolean;

  // Scenario script milestones already fired
  firedMilestones: string[];
  // Telemetry strip chart history (sampled every 2s)
  history: TelemetrySample[];
  lastSampleSec: number;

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
  { id: 'HI_TAVG', label: 'HI T-AVG', severity: 'amber' },
  { id: 'HI_PRESS', label: 'HI PRESS', severity: 'red' },
  { id: 'LO_PRESS', label: 'LO PRESS', severity: 'red' },
  { id: 'LO_SG_LVL', label: 'LO LVL', severity: 'red' },
  { id: 'HI_SG_LVL', label: 'HI LVL', severity: 'amber' },
  { id: 'LO_VAC', label: 'LO COND VAC', severity: 'amber' },
  { id: 'LOOP', label: 'OFFSITE LOSS', severity: 'red' },
  { id: 'EDG_A_RUN', label: 'EDG-A RUN', severity: 'info' },
  { id: 'EDG_B_FAULT', label: 'EDG-B FAULT', severity: 'red' },
  { id: 'AFW_RUN', label: 'AUX FW / RCIC', severity: 'info' },
  { id: 'RX_TRIP', label: 'REACTOR TRIP', severity: 'red' },
  { id: 'TS_LCO', label: 'TECH SPEC LCO', severity: 'amber' },
  { id: 'NRC_5072', label: 'NRC 50.72 REQ', severity: 'amber' },
  { id: 'XENON', label: 'XENON PEAK', severity: 'amber' },
  { id: 'STORM', label: 'SEV WEATHER', severity: 'amber' },
  { id: 'SBO', label: 'STATION BLKOUT', severity: 'red' },
  { id: 'SG_RAD', label: 'SEC RAD HI', severity: 'red' },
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

function nominalPressure(archetype: ReactorArchetype): number {
  return archetype === 'bwr' ? 1040 : 2250;
}

function addLog(state: ControlRoomState, kind: ShiftLogEntry['kind'], text: string): void {
  state.log.unshift({ simSec: Math.round(state.simSec), kind, text });
  if (state.log.length > 50) state.log.length = 50;
}

function setAnnunciator(state: ControlRoomState, id: AnnunciatorId, active: boolean): void {
  const tile = state.annunciators[id];
  if (!tile) return;
  if (active && !tile.active) {
    tile.active = true;
    tile.acknowledged = false;
  } else if (!active && tile.active) {
    tile.active = false;
    tile.acknowledged = false;
  }
}

export function createControlRoomState(
  scenarioId: ScenarioId,
  options: ControlRoomStateOptions = {},
): ControlRoomState {
  const spec = getScenarioSpec(scenarioId);
  const plant = options.plant ? { ...options.plant } : { ...WATERFORD_PLANT_META };
  const nomPress = nominalPressure(plant.archetype);

  const state: ControlRoomState = {
    scenarioId,
    plant,
    liveHazardContext: options.liveHazardContext,
    phase: 'running',
    simSec: 0,
    durationSec: spec.durationSec,
    paused: false,
    speed: 1,
    guidedMode: true,

    thermalPowerPct: 100,
    decayHeatPct: 0,
    rodPositionPct: 82,
    boronPpm: 900,
    recircFlowPct: 100,
    xenonPct: 48,
    scrammed: false,

    rcsTavgF: 575,
    rcsPressurePsia: nomPress,
    pzrLevelPct: 56,
    pzrMode: 'auto',
    pzrBiasPsia: 0,

    sgLevelPct: 55,
    turbineLoadPct: 100,
    turbineTargetPct: 100,
    electricMwe: plant.ratedMwe,
    feedwaterFlowPct: 100,
    feedwaterTargetPct: 100,
    afwPumpA: false,
    afwPumpB: false,
    tdafwRunning: false,
    advOpenPct: 0,
    condenserVacuumInHg: 27.8,
    circPumpsRunning: scenarioId === 'gulf-heatwave' ? 3 : 4,
    riverIntakeTempF: scenarioId === 'gulf-heatwave' ? 89 : 81,

    offsitePower: true,
    edgA: 'standby',
    edgB: 'standby',
    batteryPct: 100,
    dcLoadShed: false,
    flexReady: false,
    flexDeployed: false,
    passiveCoolingActive: false,
    sgTubeLeakActive: false,
    sgFaultIsolated: false,
    windMph: scenarioId === 'hurricane-loop' ? 78 : 12,
    techSpecLcoActive: false,
    gridPressurePrompted: false,

    firedMilestones: [],
    history: [{ simSec: 0, power: 100, tavg: 575, pressure: nomPress, sgLevel: 55, xenon: 48 }],
    lastSampleSec: 0,

    timeInLimitViolationSec: 0,
    unplannedScramCount: 0,
    edgBRestored: false,
    downpoweredForHeatwave: false,
    reachedLowPowerControlled: false,
    maxPressurePsia: nomPress,
    minSgLevelPct: 55,
    maxTavgF: 575,

    nrcNotification: null,
    annunciators: createAnnunciators(),
    log: [],
    scorecard: null,
  };

  if (options.liveHazardContext) {
    addLog(state, 'warn', `Live dashboard context for ${plant.shortName}: ${options.liveHazardContext}`);
  }

  if (scenarioId === 'hurricane-loop') {
    setAnnunciator(state, 'STORM', true);
    addLog(state, 'warn', `Shift turnover (${plant.shortName}): Hurricane Marisol approaching (78 mph gusts). Monitor switchyard & prepare for LOOP.`);
  } else if (scenarioId === 'gulf-heatwave') {
    addLog(state, 'warn', `Shift turnover (${plant.shortName}): Extreme heat dome. Cooling intake at 89°F (Tech Spec limit 95°F). 3 of 4 Circ Water pumps running.`);
  } else if (scenarioId === 'refuel-rampdown') {
    addLog(state, 'info', `Shift turnover (${plant.shortName}): Begin planned refueling ramp-down from 100% toward Hot Standby (≤15%, then clean manual trip).`);
  } else if (scenarioId === 'sbo-flex') {
    addLog(state, 'warn', `Shift turnover (${plant.shortName}): Severe grid instability reported on offsite 230/500 kV ties. Watch emergency AC buses carefully.`);
  } else if (scenarioId === 'sgtr') {
    addLog(state, 'info', `Shift turnover (${plant.shortName}): Steady 100% power ops. Monitor primary pressure, pressurizer level, and secondary radiation channels.`);
  } else {
    addLog(state, 'info', `Sandbox shift ready at ${plant.shortName} (${plant.reactorType} · ${plant.ratedMwe.toLocaleString()} MWe). Maneuver freely or inject faults below.`);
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
  state.decayHeatPct = Math.max(1.8, state.thermalPowerPct * 0.062);
  state.thermalPowerPct = state.decayHeatPct;

  const hasTrainAPower = state.offsitePower || state.edgA === 'running' || state.flexDeployed;
  if (hasTrainAPower) {
    state.afwPumpA = true;
    setAnnunciator(state, 'AFW_RUN', true);
  }
  if (state.plant.archetype === 'ap1000' && !state.offsitePower) {
    state.passiveCoolingActive = true;
  }
  setAnnunciator(state, 'RX_TRIP', true);

  if (kind === 'manual') {
    if (state.scenarioId === 'refuel-rampdown' && state.decayHeatPct <= 2.2) {
      state.reachedLowPowerControlled = true;
      addLog(state, 'operator', 'Controlled manual reactor trip executed at low power. Entering Mode 3 (Hot Standby).');
    } else {
      addLog(state, 'operator', `Manual Reactor Trip (SCRAM) executed! Control rods fully inserted; Turbine tripped${hasTrainAPower ? '; AFW-A started' : ''}.`);
    }
  } else {
    state.unplannedScramCount += 1;
    const reasonMap: Record<typeof kind, string> = {
      'auto-loop': 'Loss of Offsite Power (switchyard bus de-energized)',
      'auto-power': 'High Reactor Power (>106%)',
      'auto-pressure': 'High Primary Pressure',
      'auto-sg-low': 'Low-Low SG / RPV Water Level (<20%)',
      'auto-sg-high': 'High-High SG / RPV Water Level (>88%)',
      'auto-vacuum': 'Low Condenser Vacuum (<21.0 inHg)',
    };
    addLog(state, 'alarm', `AUTOMATIC REACTOR TRIP (RPS): ${reasonMap[kind]}. Control rods dropped.`);
    if (state.scenarioId !== 'refuel-rampdown' && state.scenarioId !== 'sandbox') {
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

export function setRecircFlow(state: ControlRoomState, pct: number): void {
  if (state.phase !== 'running' || state.scrammed) return;
  const next = clamp(Math.round(pct), 40, 105);
  if (next === state.recircFlowPct) return;
  state.recircFlowPct = next;
  addLog(state, 'operator', `BWR Recirculation flow set to ${next}% (void reactivity trim).`);
}

export function setPressurizerMode(state: ControlRoomState, mode: PressurizerMode): void {
  if (state.phase !== 'running') return;
  if (state.pzrMode === mode) return;
  state.pzrMode = mode;
  const labels: Record<PressurizerMode, string> = {
    auto: 'Pressurizer pressure control returned to AUTO.',
    spray: 'Pressurizer SPRAY engaged — actively depressurizing primary coolant.',
    heaters: 'Pressurizer BACKUP HEATERS energized — raising primary pressure.',
  };
  addLog(state, 'operator', labels[mode]);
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
    if (!state.offsitePower && state.edgA !== 'running' && !state.flexDeployed) {
      addLog(state, 'warn', 'Cannot start AFW-A: Train A AC bus de-energized (use Steam-Driven TDAFW during SBO).');
      return;
    }
    state.afwPumpA = !state.afwPumpA;
    addLog(state, 'operator', `Auxiliary Feedwater Pump A ${state.afwPumpA ? 'STARTED' : 'STOPPED'}.`);
  } else {
    if (!state.offsitePower && state.edgB !== 'running' && !state.flexDeployed) {
      addLog(state, 'warn', 'Cannot start AFW-B: Train B AC bus de-energized — restore EDG-B or deploy FLEX first.');
      return;
    }
    state.afwPumpB = !state.afwPumpB;
    addLog(state, 'operator', `Auxiliary Feedwater Pump B ${state.afwPumpB ? 'STARTED' : 'STOPPED'}.`);
  }
  setAnnunciator(state, 'AFW_RUN', state.afwPumpA || state.afwPumpB || state.tdafwRunning);
}

export function toggleTdafw(state: ControlRoomState): void {
  if (state.phase !== 'running') return;
  if (state.batteryPct <= 5 && !state.offsitePower && !state.flexDeployed) {
    addLog(state, 'alarm', 'DC control power depleted — cannot stroke TDAFW/RCIC steam admission valve.');
    return;
  }
  state.tdafwRunning = !state.tdafwRunning;
  setAnnunciator(state, 'AFW_RUN', state.afwPumpA || state.afwPumpB || state.tdafwRunning);
  addLog(
    state,
    'operator',
    `Steam-Driven ${state.plant.archetype === 'bwr' ? 'RCIC' : 'TDAFW'} Pump ${state.tdafwRunning ? 'STARTED (no AC power required)' : 'STOPPED'}.`,
  );
}

export function shedDcLoads(state: ControlRoomState): void {
  if (state.phase !== 'running' || state.dcLoadShed) return;
  state.dcLoadShed = true;
  addLog(state, 'operator', 'ECA-0.0 Deep DC Load Shed completed — non-essential loads stripped; battery coping time doubled.');
}

export function deployFlexGenerator(state: ControlRoomState): void {
  if (state.phase !== 'running' || state.flexDeployed) return;
  if (!state.flexReady) {
    addLog(state, 'warn', 'FLEX portable diesel staging still in progress — hold stable on TDAFW & ADV until site crew reports ready.');
    return;
  }
  state.flexDeployed = true;
  state.edgA = 'running';
  setAnnunciator(state, 'SBO', false);
  setAnnunciator(state, 'EDG_A_RUN', true);
  addLog(state, 'operator', 'FLEX portable 480V/4.16kV diesel generator TIED IN! Station batteries charging and AC safety bus restored.');
}

export function isolateFaultedSg(state: ControlRoomState): void {
  if (state.phase !== 'running' || !state.sgTubeLeakActive || state.sgFaultIsolated) return;
  const threshold = state.plant.archetype === 'bwr' ? 920 : 1980;
  if (state.rcsPressurePsia > threshold) {
    addLog(
      state,
      'warn',
      `Primary pressure (${Math.round(state.rcsPressurePsia)} psia) still above ${threshold} psia — engage Pressurizer Spray & ADV cooldown before isolating faulted SG!`,
    );
    return;
  }
  state.sgTubeLeakActive = false;
  state.sgFaultIsolated = true;
  setAnnunciator(state, 'SG_RAD', false);
  addLog(state, 'operator', 'E-3 Isolation complete: Faulted Steam Generator MSIV & feedwater isolated — primary-to-secondary tube leak ARRESTED.');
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
  if (state.scenarioId === 'sbo-flex' && !state.flexDeployed) {
    addLog(state, 'alarm', 'EDG-B mechanical governor seized during SBO — cannot start locally. Use TDAFW + FLEX generator!');
    return;
  }
  if (state.edgB === 'running') return;
  state.edgB = 'running';
  state.edgBRestored = true;
  setAnnunciator(state, 'EDG_B_FAULT', false);
  addLog(state, 'operator', 'EDG-B output breaker reset & closed — Train B safety bus ENERGIZED (redundant power restored).');
}

export function injectSandboxFault(state: ControlRoomState, fault: SandboxFaultKind): void {
  if (state.phase !== 'running' || state.scenarioId !== 'sandbox') return;
  if (fault === 'loop') {
    state.offsitePower = false;
    state.circPumpsRunning = 0;
    state.feedwaterTargetPct = 0;
    setAnnunciator(state, 'LOOP', true);
    if (!state.scrammed) triggerScram(state, 'auto-loop');
    state.edgA = 'running';
    state.edgB = 'fault';
    setAnnunciator(state, 'EDG_A_RUN', true);
    setAnnunciator(state, 'EDG_B_FAULT', true);
    addLog(state, 'alarm', '[INSTRUCTOR] Injected Loss of Offsite Power + EDG-B breaker fault.');
  } else if (fault === 'edg-fault') {
    state.edgB = 'fault';
    setAnnunciator(state, 'EDG_B_FAULT', true);
    addLog(state, 'warn', '[INSTRUCTOR] Injected EDG-B output breaker fault.');
  } else if (fault === 'sgtr') {
    state.sgTubeLeakActive = true;
    state.sgFaultIsolated = false;
    setAnnunciator(state, 'SG_RAD', true);
    addLog(state, 'alarm', '[INSTRUCTOR] Injected Steam Generator Tube Rupture — depressurize with PZR Spray & isolate.');
  } else if (fault === 'heatwave') {
    state.riverIntakeTempF = 96.2;
    state.techSpecLcoActive = true;
    setAnnunciator(state, 'TS_LCO', true);
    addLog(state, 'warn', '[INSTRUCTOR] Injected 96.2°F ultimate heat sink heatwave (>95°F Tech Spec LCO).');
  }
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
  const accurate = state.scenarioId === 'sandbox' ? true : classMatches && basisMatches;

  let feedback = '';
  if (state.scenarioId === 'sandbox') {
    feedback = `Logged in sandbox training record (${emergencyClass.toUpperCase()} · ${basis}).`;
  } else if (accurate) {
    feedback = 'NRC Operations Center acknowledged receipt — classification and 10 CFR 50.72 reporting basis match site EALs.';
  } else if (classMatches) {
    feedback = 'Emergency class matches, though a different 10 CFR 50.72 reporting basis applies for this event.';
  } else if (state.scenarioId === 'hurricane-loop' && emergencyClass === 'alert') {
    feedback = 'Conservative over-classification (Alert instead of NOUE). In practice, LOOP with EDGs running is typically a Notification of Unusual Event unless AC power is lost to both safety buses.';
  } else if (state.scenarioId === 'sbo-flex' && emergencyClass !== 'sae') {
    feedback = 'Loss of ALL onsite & offsite AC power (Station Blackout >15 min) meets EAL criteria for a Site Area Emergency (SAE).';
  } else if (state.scenarioId === 'sgtr' && emergencyClass !== 'alert') {
    feedback = 'Primary-to-secondary leakage exceeding charging capacity (SGTR) meets EAL criteria for an Alert.';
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

// ── Guided EOP Live Checklist Helper ─────────────────────────────────────────

export function getGuidedEopStep(state: ControlRoomState): GuidedEopStep {
  if (state.scenarioId === 'sbo-flex') {
    if (state.offsitePower) {
      return { procedureCode: 'AOP-GRID', stepTitle: 'Monitor Switchyard Buses', actionHint: 'Grid voltage oscillating — stay ready for Station Blackout.', urgency: 'warn' };
    }
    if (!state.tdafwRunning && !state.flexDeployed) {
      return { procedureCode: 'ECA-0.0 Step 4', stepTitle: 'Establish Steam-Driven Cooling', actionHint: 'Start TDAFW/RCIC immediately — it runs on steam without AC power!', urgency: 'critical' };
    }
    if (!state.dcLoadShed && !state.flexDeployed) {
      return { procedureCode: 'ECA-0.0 Step 9', stepTitle: 'Conserve Station Batteries', actionHint: 'Click "Shed DC Loads" to double battery coping time while FLEX stages.', urgency: 'warn' };
    }
    if (state.advOpenPct < 25) {
      return { procedureCode: 'ECA-0.0 Step 12', stepTitle: 'Reject Decay Heat via ADV', actionHint: 'Open Atmospheric Dump Valve (ADV) to ~40% to control RCS T-avg & pressure.', urgency: 'warn' };
    }
    if (state.flexReady && !state.flexDeployed) {
      return { procedureCode: 'FSG-4', stepTitle: 'Tie In Portable FLEX Diesel', actionHint: 'FLEX crew reports ready — click "Deploy FLEX Diesel" to restore AC power!', urgency: 'critical' };
    }
    if (!state.nrcNotification) {
      return { procedureCode: 'EP-EAL', stepTitle: 'Declare Site Area Emergency', actionHint: 'Transmit SAE (10 CFR 50.72(a)(1)(i)) to the NRC Operations Center.', urgency: 'warn' };
    }
    return { procedureCode: 'ECA-0.0', stepTitle: 'Hold Stable Mode 3', actionHint: 'Keep SG/RPV level between 35–75% and monitor cooldown until shift end.', urgency: 'normal' };
  }

  if (state.scenarioId === 'sgtr') {
    if (!state.sgTubeLeakActive && !state.sgFaultIsolated) {
      return { procedureCode: 'GOP-1', stepTitle: 'Monitor Primary & Secondary Trends', actionHint: 'Watch RCS pressure, SG level, and secondary radiation channels.', urgency: 'normal' };
    }
    if (state.sgTubeLeakActive && !state.scrammed) {
      return { procedureCode: 'E-0 / E-3', stepTitle: 'Trip Reactor Immediately', actionHint: 'Tube rupture detected! Execute REACTOR TRIP to enter E-0 → E-3.', urgency: 'critical' };
    }
    if (state.sgTubeLeakActive && state.rcsPressurePsia > (state.plant.archetype === 'bwr' ? 920 : 1980)) {
      return { procedureCode: 'E-3 Step 16', stepTitle: 'Cooldown & Depressurize RCS', actionHint: 'Engage Pressurizer SPRAY and open ADV (~45%) until RCS pressure drops below 1,980 psia.', urgency: 'critical' };
    }
    if (state.sgTubeLeakActive && !state.sgFaultIsolated) {
      return { procedureCode: 'E-3 Step 20', stepTitle: 'Isolate Ruptured Steam Generator', actionHint: 'Pressure equalized! Click "Isolate Faulted SG" to stop the primary-to-secondary leak.', urgency: 'critical' };
    }
    if (!state.nrcNotification) {
      return { procedureCode: 'EP-EAL', stepTitle: 'Declare 10 CFR 50.72 Alert', actionHint: 'Notify the NRC Operations Center (Alert · 50.72(a)(1)(i)).', urgency: 'warn' };
    }
    return { procedureCode: 'E-3', stepTitle: 'Maintain Post-Isolation Cooldown', actionHint: 'Return Pressurizer to AUTO and hold SG level 35–75% through shift turnover.', urgency: 'normal' };
  }

  if (state.scenarioId === 'hurricane-loop') {
    if (state.offsitePower) {
      return { procedureCode: 'AOP-STORM', stepTitle: 'Severe Weather Preparation', actionHint: 'Hurricane gusts rising — prepare for Loss of Offsite Power & auto-SCRAM.', urgency: 'warn' };
    }
    if (state.edgB === 'fault') {
      return { procedureCode: 'E-0 / LOOP', stepTitle: 'Restore Redundant Safety Power', actionHint: 'Click "Reset & Tie EDG-B" to re-energize Train B safety bus.', urgency: 'critical' };
    }
    if (state.advOpenPct < 25) {
      return { procedureCode: 'E-0 Step 6', stepTitle: 'Establish Decay Heat Rejection', actionHint: 'Open ADV to ~40–50% and balance AFW pumps to hold SG level 35–75%.', urgency: 'warn' };
    }
    if (!state.nrcNotification) {
      return { procedureCode: '10 CFR 50.72', stepTitle: 'Notify NRC Operations Center', actionHint: 'Transmit NOUE (10 CFR 50.72(a)(1)(i)) to the NRC Operations Center.', urgency: 'warn' };
    }
    return { procedureCode: 'ES-0.1', stepTitle: 'Hold Mode 3 Hot Standby', actionHint: 'Keep SG level 35–75% and watch RCS T-avg & pressure smoothly stabilize.', urgency: 'normal' };
  }

  if (state.scenarioId === 'gulf-heatwave') {
    if (state.circPumpsRunning < 4) {
      return { procedureCode: 'AOP-CW', stepTitle: 'Maximize Condenser Cooling', actionHint: 'Start Circulating Water Pump #4 to improve condenser vacuum margin.', urgency: 'warn' };
    }
    if (state.techSpecLcoActive && state.thermalPowerPct > 75) {
      return { procedureCode: 'TS LCO 3.7', stepTitle: 'Downpower to ≤75% (Safety First)', actionHint: 'Insert control rods, add boron (or lower BWR recirc), and lower turbine load ≤75%.', urgency: 'critical' };
    }
    if (state.techSpecLcoActive && !state.nrcNotification) {
      return { procedureCode: '10 CFR 50.72', stepTitle: 'File Non-Emergency Tech Spec Notice', actionHint: 'Send Non-Emergency · 50.72(b)(2)(i) Tech Spec LCO notification to NRC.', urgency: 'warn' };
    }
    return { procedureCode: 'GOP-2', stepTitle: 'Hold Reduced Power Safely', actionHint: 'Monitor condenser vacuum (>23 inHg) and T-avg (<586°F) until shift completion.', urgency: 'normal' };
  }

  if (state.scenarioId === 'refuel-rampdown') {
    if (!state.scrammed && state.thermalPowerPct > 15) {
      return { procedureCode: 'GOP-3', stepTitle: 'Coordinated Ramp-Down (≤15%)', actionHint: 'Insert rods, borate (or reduce BWR recirc), and match turbine load while watching Xenon-135.', urgency: 'normal' };
    }
    if (!state.scrammed) {
      return { procedureCode: 'GOP-3 Final', stepTitle: 'Execute Clean Manual Trip', actionHint: 'Power ≤15% — press REACTOR TRIP to enter Mode 3 Hot Standby cleanly.', urgency: 'warn' };
    }
    if (!state.nrcNotification) {
      return { procedureCode: 'OPS LOG', stepTitle: 'File Routine Operational Update', actionHint: 'Log Non-Emergency · Routine Operational Update (planned outage is not an emergency).', urgency: 'normal' };
    }
    return { procedureCode: 'Mode 3', stepTitle: 'Stabilize Decay Heat Cooldown', actionHint: 'Open ADV ~35% and regulate AFW to hold SG level 35–75%.', urgency: 'normal' };
  }

  return {
    procedureCode: 'SANDBOX',
    stepTitle: 'Open Training Lab',
    actionHint: 'Experiment with reactivity, Pressurizer control, or trigger faults with the Instructor Console.',
    urgency: 'normal',
  };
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
        addLog(state, 'warn', 'Switchyard weather: 104 mph gusts across offsite lines. Grid voltage oscillating — prepare for LOOP.');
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
        addLog(state, 'alarm', 'OFFSITE POWER LOST! Switchyard breakers open. Main Feedwater and Circ Water pumps tripped.');
        state.edgA = 'running';
        state.edgB = 'fault';
        if (!state.scrammed) {
          triggerScram(state, 'auto-loop');
        }
        setAnnunciator(state, 'EDG_A_RUN', true);
        setAnnunciator(state, 'EDG_B_FAULT', true);
        addLog(state, 'alarm', 'EDG-A auto-started & loaded Train A. EDG-B OUTPUT BREAKER FAULT — manually reset/start EDG-B! Open ADV (~35–55%) to reject decay heat.');
      });
    }
    if (state.simSec >= 95) {
      fire('eye-pass', () => {
        state.windMph = 92;
        addLog(state, 'info', 'Storm eyewall moving northeast of site. Hold Mode 3 Hot Standby stability and confirm NRC 50.72 NOUE report sent.');
      });
    }
  } else if (state.scenarioId === 'gulf-heatwave') {
    state.riverIntakeTempF = Math.min(97.2, 89 + (state.simSec / 95) * 8.2);
    if (state.riverIntakeTempF >= 93.0) {
      fire('intake-93', () => {
        addLog(state, 'warn', 'Cooling intake reached 93°F — condenser vacuum dropping. Align Circ Water Pump #4 for extra cooling margin.');
      });
    }
    if (state.riverIntakeTempF >= 95.0) {
      state.techSpecLcoActive = true;
      setAnnunciator(state, 'TS_LCO', true);
      fire('intake-95', () => {
        state.gridPressurePrompted = true;
        setAnnunciator(state, 'NRC_5072', true);
        addLog(state, 'alarm', `TECH SPEC LCO ENTERED: Cooling intake >95°F! Grid Dispatcher asks to hold ${state.plant.ratedMwe.toLocaleString()} MWe — prioritize safety: downpower to ≤75% and notify NRC (50.72 Tech Spec).`);
      });
    }
  } else if (state.scenarioId === 'refuel-rampdown') {
    if (state.simSec >= 20) {
      fire('rf-step1', () => {
        addLog(state, 'info', 'Outage Step 1: Begin smooth ramp-down toward ~65% power using control rods, boron/recirc trim, and matching turbine load.');
      });
    }
    if (state.simSec >= 65) {
      fire('rf-xenon', () => {
        setAnnunciator(state, 'XENON', true);
        addLog(state, 'warn', 'Xenon-135 transient building as power drops — adjust turbine load smoothly to match thermal power.');
      });
    }
    if (state.simSec >= 105) {
      fire('rf-final', () => {
        addLog(state, 'info', 'Outage Final Step: Bring reactor power ≤15%, execute clean Manual Reactor Trip to enter Mode 3, and log a Routine Operational Update.');
      });
    }
  } else if (state.scenarioId === 'sbo-flex') {
    if (state.simSec >= 16) {
      fire('sbo-onset', () => {
        state.offsitePower = false;
        state.circPumpsRunning = 0;
        state.feedwaterTargetPct = 0;
        state.edgA = 'fault';
        state.edgB = 'fault';
        setAnnunciator(state, 'LOOP', true);
        setAnnunciator(state, 'EDG_B_FAULT', true);
        setAnnunciator(state, 'SBO', true);
        setAnnunciator(state, 'NRC_5072', true);
        if (!state.scrammed) triggerScram(state, 'auto-loop');
        state.afwPumpA = false;
        state.afwPumpB = false;
        setAnnunciator(state, 'AFW_RUN', false);
        if (state.plant.archetype === 'ap1000') {
          state.passiveCoolingActive = true;
          addLog(state, 'alarm', 'STATION BLACKOUT! Offsite power & both EDGs lost. AP1000 Passive Heat Removal (PRHR) auto-actuated — also start TDAFW, shed DC loads, and declare SAE!');
        } else {
          addLog(state, 'alarm', 'STATION BLACKOUT (ECA-0.0)! Offsite power AND both EDGs failed! Start Steam-Driven TDAFW/RCIC immediately, shed DC loads, open ADV, and declare SAE!');
        }
      });
    }
    if (state.simSec >= 75) {
      fire('flex-ready', () => {
        state.flexReady = true;
        addLog(state, 'info', 'FLEX site crew reports portable diesel generator staged and cables landed — click "Deploy FLEX Diesel" to energize safety bus!');
      });
    }
  } else if (state.scenarioId === 'sgtr') {
    if (state.simSec >= 16) {
      fire('sgtr-onset', () => {
        state.sgTubeLeakActive = true;
        setAnnunciator(state, 'SG_RAD', true);
        setAnnunciator(state, 'NRC_5072', true);
        addLog(state, 'alarm', 'STEAM GENERATOR TUBE RUPTURE (E-3)! Secondary Radiation Monitor HIGH; RCS pressure dropping while SG level rises! Trip reactor, engage PZR Spray & ADV cooldown, isolate SG below 1,980 psia, and declare Alert.');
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

  const isBwr = state.plant.archetype === 'bwr';
  const nomPress = nominalPressure(state.plant.archetype);

  // 1. Reactivity & Thermal Power
  if (state.scrammed) {
    state.decayHeatPct = Math.max(1.4, state.decayHeatPct - state.decayHeatPct * 0.0085 * dt);
    state.thermalPowerPct = state.decayHeatPct;
    state.turbineLoadPct = 0;
    state.electricMwe = 0;
  } else {
    const xenonEquilibrium = state.thermalPowerPct < 80
      ? 48 + (80 - state.thermalPowerPct) * 0.45
      : 48;
    state.xenonPct += (xenonEquilibrium - state.xenonPct) * 0.035 * dt;
    setAnnunciator(state, 'XENON', state.xenonPct > 60);

    const rodTerm = (state.rodPositionPct - 82) * 1.45;
    // PWR uses soluble boron; BWR uses recirculation pump flow (void coefficient)
    const trimTerm = isBwr
      ? (state.recircFlowPct - 100) * 0.72
      : (900 - state.boronPpm) * 0.095;
    const xenonTerm = (48 - state.xenonPct) * 0.45;
    const mtcTerm = (575 - state.rcsTavgF) * 0.55;
    const targetPower = clamp(100 + rodTerm + trimTerm + xenonTerm + mtcTerm, 0, 112);

    state.thermalPowerPct += (targetPower - state.thermalPowerPct) * Math.min(1, 0.45 * dt);

    state.turbineLoadPct += (state.turbineTargetPct - state.turbineLoadPct) * Math.min(1, 0.5 * dt);
    const vacEfficiency = clamp((state.condenserVacuumInHg - 20) / 7.8, 0.65, 1.02);
    state.electricMwe = Math.round(state.plant.ratedMwe * (state.turbineLoadPct / 100) * vacEfficiency);
  }

  // 2. Station DC Battery Dynamics (SBO)
  const inSbo = !state.offsitePower && state.edgA !== 'running' && state.edgB !== 'running' && !state.flexDeployed;
  setAnnunciator(state, 'SBO', inSbo);
  if (inSbo) {
    const drainPerSec = state.dcLoadShed ? 0.28 : 0.72;
    state.batteryPct = clamp(state.batteryPct - drainPerSec * dt, 0, 100);
  } else if (state.batteryPct < 100) {
    state.batteryPct = clamp(state.batteryPct + 0.65 * dt, 0, 100);
  }

  // 3. Condenser Vacuum
  if (!state.offsitePower) {
    state.condenserVacuumInHg += (12 - state.condenserVacuumInHg) * 0.08 * dt;
  } else {
    const circBonus = (state.circPumpsRunning - 4) * 1.35;
    const tempPenalty = Math.max(0, state.riverIntakeTempF - 84) * 0.28 * (0.45 + 0.55 * (state.turbineLoadPct / 100));
    const targetVac = clamp(28.0 + circBonus - tempPenalty, 18.0, 28.5);
    state.condenserVacuumInHg += (targetVac - state.condenserVacuumInHg) * 0.25 * dt;
  }

  // 4. Feedwater / Auxiliary Feedwater / TDAFW & SG/RPV Water Level
  const afwFlow = (state.afwPumpA ? 3.8 : 0) + (state.afwPumpB ? 3.8 : 0) + (state.tdafwRunning ? 4.1 : 0);
  const mainFwFlow = state.offsitePower && !state.scrammed ? state.feedwaterTargetPct : 0;
  state.feedwaterFlowPct = mainFwFlow + afwFlow;

  const passiveHeatRemoval = state.passiveCoolingActive ? 3.2 : 0;
  const advHeatRemovalPct = (state.advOpenPct / 100) * 8.5;
  const steamDemandPct = state.scrammed
    ? Math.max(state.decayHeatPct * 0.7, advHeatRemovalPct + passiveHeatRemoval)
    : state.turbineLoadPct + advHeatRemovalPct;

  // SGTR injects primary inventory into the secondary side, raising SG level
  const sgtrInflow = state.sgTubeLeakActive ? 0.52 : 0;
  const sgRate = state.scrammed
    ? (afwFlow - steamDemandPct * 0.92) * 0.55 + sgtrInflow
    : (state.feedwaterFlowPct - steamDemandPct) * 0.09 + sgtrInflow;
  state.sgLevelPct = clamp(state.sgLevelPct + sgRate * dt, 0, 100);

  // 5. Primary Coolant Temperature (RCS T-avg) & Pressure (with active Pressurizer control)
  const sgHeatSinkFactor = state.sgLevelPct >= 22 ? 1.0 : clamp(state.sgLevelPct / 22, 0.15, 1.0);
  const heatRemovedPct = (steamDemandPct * sgHeatSinkFactor) + (state.passiveCoolingActive ? 2.4 : 0);
  const powerMismatch = state.thermalPowerPct - heatRemovedPct;

  const baseTavg = 545 + (state.thermalPowerPct / 100) * 30;
  const tavgDrift = powerMismatch * (state.scrammed ? 0.45 : 0.085);
  state.rcsTavgF = clamp(state.rcsTavgF + ((baseTavg - state.rcsTavgF) * 0.12 + tavgDrift) * dt, 490, 650);

  // Active Pressurizer spray / heater trim
  if (state.pzrMode === 'spray') {
    state.pzrBiasPsia = clamp(state.pzrBiasPsia - 24 * dt, -480, 220);
  } else if (state.pzrMode === 'heaters') {
    state.pzrBiasPsia = clamp(state.pzrBiasPsia + 20 * dt, -480, 220);
  } else {
    state.pzrBiasPsia += (0 - state.pzrBiasPsia) * 0.08 * dt;
  }

  // Tube rupture continuously depressurizes primary coolant
  const sgtrPressDrop = state.sgTubeLeakActive ? -210 : 0;
  const pressScale = isBwr ? 4.2 : 9.5;
  const minP = isBwr ? 700 : 1500;
  const maxP = isBwr ? 1320 : 2550;
  const targetPress = nomPress + (state.rcsTavgF - 565) * pressScale + state.pzrBiasPsia + sgtrPressDrop;
  state.rcsPressurePsia = clamp(state.rcsPressurePsia + (targetPress - state.rcsPressurePsia) * 0.22 * dt, minP, maxP);
  state.pzrLevelPct = clamp(
    55 + (state.rcsTavgF - 565) * 1.1 - (state.sgTubeLeakActive ? 18 : 0),
    10,
    95,
  );

  // 6. Track Telemetry Peaks & Rolling Strip Chart Samples
  state.maxPressurePsia = Math.max(state.maxPressurePsia, state.rcsPressurePsia);
  state.minSgLevelPct = Math.min(state.minSgLevelPct, state.sgLevelPct);
  state.maxTavgF = Math.max(state.maxTavgF, state.rcsTavgF);

  if (state.simSec - state.lastSampleSec >= 2) {
    state.lastSampleSec = state.simSec;
    state.history.push({
      simSec: Math.round(state.simSec),
      power: Number(state.thermalPowerPct.toFixed(1)),
      tavg: Number(state.rcsTavgF.toFixed(1)),
      pressure: Math.round(state.rcsPressurePsia),
      sgLevel: Math.round(state.sgLevelPct),
      xenon: Math.round(state.xenonPct),
    });
    if (state.history.length > 90) state.history.shift();
  }

  if (state.scenarioId === 'gulf-heatwave' && state.techSpecLcoActive && state.thermalPowerPct <= 75) {
    state.downpoweredForHeatwave = true;
  }
  if (state.scenarioId === 'refuel-rampdown' && state.thermalPowerPct <= 15) {
    state.reachedLowPowerControlled = true;
  }

  // 7. Automatic Reactor Protection System (RPS) Trips
  const hiPressTrip = isBwr ? 1160 : 2385;
  if (!state.scrammed) {
    if (state.thermalPowerPct > 106) triggerScram(state, 'auto-power');
    else if (state.rcsPressurePsia > hiPressTrip) triggerScram(state, 'auto-pressure');
    else if (state.sgLevelPct < 20) triggerScram(state, 'auto-sg-low');
    else if (state.sgLevelPct > 88) triggerScram(state, 'auto-sg-high');
    else if (state.offsitePower && state.condenserVacuumInHg < 21.0 && state.turbineLoadPct > 15) {
      triggerScram(state, 'auto-vacuum');
    }
  }

  // 8. Annunciator Updates
  setAnnunciator(state, 'HI_PWR', !state.scrammed && state.thermalPowerPct > 102);
  setAnnunciator(state, 'HI_TAVG', state.rcsTavgF > 584);
  setAnnunciator(state, 'HI_PRESS', state.rcsPressurePsia > (isBwr ? 1120 : 2340));
  setAnnunciator(state, 'LO_PRESS', state.rcsPressurePsia < (isBwr ? 880 : 1950));
  setAnnunciator(state, 'LO_SG_LVL', state.sgLevelPct < 30);
  setAnnunciator(state, 'HI_SG_LVL', state.sgLevelPct > 78);
  setAnnunciator(state, 'LO_VAC', state.offsitePower && !state.scrammed && state.condenserVacuumInHg < 24.5);

  const inViolation = state.rcsTavgF > 590
    || state.rcsPressurePsia > (isBwr ? 1180 : 2400)
    || (!state.sgTubeLeakActive && !state.sgFaultIsolated && state.rcsPressurePsia < (isBwr ? 840 : 1850))
    || state.sgLevelPct < 22
    || state.sgLevelPct > 86;
  if (inViolation) state.timeInLimitViolationSec += dt;

  // 9. Hard Failure Guardrails
  if (state.sgLevelPct <= 5) {
    state.phase = 'failed';
    state.failReason = 'Heat sink dryout (<5% SG/RPV water level). Start Auxiliary Feedwater (or Steam-Driven TDAFW during SBO) immediately after a trip.';
    state.scorecard = evaluateShiftScore(state);
    return state;
  }
  const reliefFailPress = isBwr ? 1270 : 2500;
  if (state.rcsPressurePsia >= reliefFailPress) {
    state.phase = 'failed';
    state.failReason = `Primary pressure exceeded ${reliefFailPress.toLocaleString()} psia (Safety Relief Valve lift). Open ADV or engage Pressurizer Spray to control pressure.`;
    state.scorecard = evaluateShiftScore(state);
    return state;
  }
  if (state.batteryPct <= 0) {
    state.phase = 'failed';
    state.failReason = 'Station DC batteries exhausted (0%) during Station Blackout. Shed DC loads early and tie in the portable FLEX diesel once staged.';
    state.scorecard = evaluateShiftScore(state);
    return state;
  }

  // Shift completion check (sandbox is endless)
  const spec = getScenarioSpec(state.scenarioId);
  if (!spec.endless && state.simSec >= state.durationSec) {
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
    if (state.scenarioId === 'hurricane-loop') {
      if (!state.edgBRestored) {
        reactorSafety -= 8;
        takeaways.push('EDG-B stayed faulted — restoring redundant safety power is a top priority during LOOP.');
      } else {
        takeaways.push('Restored redundant EDG-B safety bus promptly after breaker fault.');
      }
    } else if (state.scenarioId === 'sbo-flex') {
      if (!state.flexDeployed) {
        reactorSafety -= 10;
        takeaways.push('Portable FLEX diesel was not tied in — restoring AC power ends Station Blackout and recharges station batteries.');
      } else {
        takeaways.push('Successfully bridged Station Blackout with TDAFW and deployed portable FLEX AC power.');
      }
    } else if (state.scenarioId === 'sgtr') {
      if (!state.sgFaultIsolated) {
        reactorSafety -= 10;
        takeaways.push('Ruptured Steam Generator remained unisolated — depressurize below 1,980 psia and isolate per EOP E-3.');
      } else {
        takeaways.push('Depressurized primary coolant and isolated the ruptured Steam Generator cleanly per EOP E-3.');
      }
    }
  }

  // 2. Tech Spec & Safety Culture Compliance (0–25)
  let techSpecCompliance = 25;
  if (state.scenarioId === 'gulf-heatwave') {
    if (!state.downpoweredForHeatwave) {
      techSpecCompliance -= 15;
      takeaways.push('Held power above 75% after cooling intake crossed the 95°F Tech Spec limit — nuclear safety margins always outrank grid MW demand.');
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
      takeaways.push('Reactor power remained above 15% at shift end — coordinate rods and boron/recirc earlier to stay ahead of Xenon-135.');
    } else {
      takeaways.push('Completed controlled refueling ramp-down into Mode 3 Hot Standby.');
    }
  } else if (state.scenarioId === 'sbo-flex') {
    if (!state.dcLoadShed) {
      techSpecCompliance -= 8;
      takeaways.push('Did not perform deep DC load shedding — shedding non-essential loads early preserves vital instrumentation batteries.');
    } else {
      takeaways.push(`Preserved station DC battery margin (${Math.round(state.batteryPct)}% remaining) via ECA-0.0 load shedding.`);
    }
  } else {
    if (state.minSgLevelPct < 25) {
      techSpecCompliance -= 6;
      takeaways.push(`Water level dipped to ${state.minSgLevelPct.toFixed(0)}% — balance AFW/TDAFW flow against ADV steam dump.`);
    } else {
      takeaways.push('Maintained healthy cooling inventory and decay heat removal throughout the transient.');
    }
  }

  // 3. NRC 10 CFR 50.72 Reporting (0–25)
  let nrcReporting = 0;
  if (!state.nrcNotification) {
    nrcReporting = state.scenarioId === 'refuel-rampdown' || state.scenarioId === 'sandbox' ? 18 : 4;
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
  const expectedAutoScram = (state.scenarioId === 'hurricane-loop' || state.scenarioId === 'sbo-flex') ? 1 : 0;
  const extraScrams = Math.max(0, state.unplannedScramCount - expectedAutoScram);
  if (extraScrams > 0) {
    plantControl -= Math.min(15, extraScrams * 10);
    takeaways.push('Triggered an avoidable automatic RPS reactor trip — watch thermal limits and level trends earlier.');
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
