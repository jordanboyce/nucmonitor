import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  acknowledgeAlarms,
  adjustBoron,
  adjustControlRods,
  buildPlantProfileFromFacility,
  CONTROL_ROOM_SCENARIOS,
  createControlRoomState,
  deployFlexGenerator,
  getGuidedEopStep,
  injectSandboxFault,
  isolateFaultedSg,
  resetAndStartEdgB,
  setAdvOpen,
  setCircPumps,
  setFeedwaterTarget,
  setPressurizerMode,
  setRecircFlow,
  setTurbineTarget,
  shedDcLoads,
  stepControlRoom,
  submitNrcNotification,
  toggleAfwPump,
  toggleTdafw,
  triggerScram,
  WATERFORD_PLANT_META,
} from '../src/sim/control-room-engine.ts';
import { renderPlantSchematicSvg, renderStripChartSvg } from '../src/sim/control-room-schematic.ts';
import { getUsNuclearFacility } from '../src/config/us-nuclear-facilities.ts';

function stepFor(state: ReturnType<typeof createControlRoomState>, totalSec: number, dt = 0.5): void {
  const steps = Math.ceil(totalSec / dt);
  for (let i = 0; i < steps; i++) {
    if (state.phase !== 'running') break;
    stepControlRoom(state, dt);
  }
}

describe('Control Room Shift simulator v2', () => {
  it('grounds the default plant metadata in the real Waterford 3 registry entry', () => {
    const facility = getUsNuclearFacility(WATERFORD_PLANT_META.facilityId);
    assert.ok(facility, 'Waterford facility must exist in US_NUCLEAR_FACILITIES');
    assert.equal(facility.state, 'LA');
    assert.ok(facility.units?.some((u) => u.docket === WATERFORD_PLANT_META.docket));
    assert.equal(CONTROL_ROOM_SCENARIOS.length, 6);
  });

  it('plays through Hurricane Landfall & LOOP with EDG-B recovery, ADV decay heat removal, and NOUE 50.72 report', () => {
    const state = createControlRoomState('hurricane-loop');
    assert.equal(state.offsitePower, true);
    assert.equal(state.annunciators.STORM.active, true);

    stepFor(state, 36);
    assert.equal(state.offsitePower, false);
    assert.equal(state.scrammed, true);
    assert.equal(state.edgA, 'running');
    assert.equal(state.edgB, 'fault');
    assert.equal(state.annunciators.EDG_B_FAULT.active, true);
    assert.equal(state.annunciators.NRC_5072.active, true);

    resetAndStartEdgB(state);
    assert.equal(state.edgB, 'running');
    assert.equal(state.edgBRestored, true);
    assert.equal(state.annunciators.EDG_B_FAULT.active, false);

    setAdvOpen(state, 45);
    acknowledgeAlarms(state);
    const receipt = submitNrcNotification(state, 'noue', '50.72-emergency');
    assert.equal(receipt.accurate, true);

    while (state.phase === 'running') {
      if (state.sgLevelPct < 45 && !state.afwPumpA) toggleAfwPump(state, 'A');
      if (state.sgLevelPct > 70 && state.afwPumpA) toggleAfwPump(state, 'A');
      stepControlRoom(state, 0.5);
    }

    assert.equal(state.phase, 'completed');
    assert.ok(state.scorecard);
    assert.equal(state.scorecard.nrcReporting, 25);
    assert.ok(state.scorecard.totalScore >= 85, `expected strong score, got ${state.scorecard.totalScore}`);
  });

  it('rewards safety culture over production in Heat Dome & Grid Stress', () => {
    const state = createControlRoomState('gulf-heatwave');
    setCircPumps(state, 4);
    assert.equal(state.circPumpsRunning, 4);

    stepFor(state, 70);
    assert.equal(state.techSpecLcoActive, true);
    assert.equal(state.annunciators.TS_LCO.active, true);

    adjustControlRods(state, -16);
    adjustBoron(state, 120);
    setTurbineTarget(state, 65);
    setFeedwaterTarget(state, 65);
    const receipt = submitNrcNotification(state, 'non-emergency', '50.72-tech-spec');
    assert.equal(receipt.accurate, true);

    while (state.phase === 'running') {
      const desiredFw = Math.max(20, Math.min(110, Math.round(state.turbineLoadPct + (55 - state.sgLevelPct) * 1.5)));
      setFeedwaterTarget(state, desiredFw);
      stepControlRoom(state, 0.5);
    }

    assert.equal(state.phase, 'completed');
    assert.equal(state.downpoweredForHeatwave, true);
    assert.equal(state.unplannedScramCount, 0);
    assert.ok((state.scorecard?.totalScore ?? 0) >= 88);
  });

  it('models Xenon-135 transient and clean controlled shutdown in Refueling Outage Ramp-Down', () => {
    const state = createControlRoomState('refuel-rampdown');
    adjustControlRods(state, -20);
    adjustBoron(state, 160);
    setTurbineTarget(state, 45);
    setFeedwaterTarget(state, 45);
    stepFor(state, 65);
    assert.equal(state.scrammed, false);
    assert.ok(state.xenonPct > 52);

    adjustControlRods(state, -45);
    adjustBoron(state, 320);
    setTurbineTarget(state, 10);
    setFeedwaterTarget(state, 10);
    stepFor(state, 35);
    assert.ok(state.thermalPowerPct <= 15);
    triggerScram(state, 'manual');
    setAdvOpen(state, 35);
    const receipt = submitNrcNotification(state, 'non-emergency', 'routine-update');
    assert.equal(receipt.accurate, true);

    while (state.phase === 'running') {
      if (state.sgLevelPct < 45 && !state.afwPumpA) toggleAfwPump(state, 'A');
      if (state.sgLevelPct > 70 && state.afwPumpA) toggleAfwPump(state, 'A');
      stepControlRoom(state, 0.5);
    }
    assert.equal(state.phase, 'completed');
    assert.equal(state.reachedLowPowerControlled, true);
  });

  it('plays through Station Blackout (SBO) & FLEX with TDAFW, DC load shed, FLEX tie-in, and SAE call', () => {
    const state = createControlRoomState('sbo-flex');
    stepFor(state, 20);
    assert.equal(state.offsitePower, false);
    assert.equal(state.annunciators.SBO.active, true);
    assert.equal(state.afwPumpA, false);

    // Start steam-driven TDAFW, shed DC loads, open ADV, and declare SAE
    toggleTdafw(state);
    shedDcLoads(state);
    setAdvOpen(state, 42);
    const receipt = submitNrcNotification(state, 'sae', '50.72-emergency');
    assert.equal(receipt.accurate, true);

    // Wait for FLEX staging at 75s while keeping SG level in band
    while (state.phase === 'running' && !state.flexReady) {
      if (state.sgLevelPct < 45 && !state.tdafwRunning) toggleTdafw(state);
      if (state.sgLevelPct > 70 && state.tdafwRunning) toggleTdafw(state);
      stepControlRoom(state, 0.5);
    }
    assert.equal(state.flexReady, true);
    deployFlexGenerator(state);
    assert.equal(state.flexDeployed, true);
    assert.equal(state.annunciators.SBO.active, false);

    while (state.phase === 'running') {
      if (state.sgLevelPct < 45 && !state.tdafwRunning) toggleTdafw(state);
      if (state.sgLevelPct > 70 && state.tdafwRunning) toggleTdafw(state);
      stepControlRoom(state, 0.5);
    }
    assert.equal(state.phase, 'completed');
    assert.ok((state.scorecard?.totalScore ?? 0) >= 85);
  });

  it('plays through Steam Generator Tube Rupture (SGTR) with PZR Spray depressurization and E-3 isolation', () => {
    const state = createControlRoomState('sgtr');
    stepFor(state, 20);
    assert.equal(state.sgTubeLeakActive, true);
    assert.equal(state.annunciators.SG_RAD.active, true);

    triggerScram(state, 'manual');
    setPressurizerMode(state, 'spray');
    setAdvOpen(state, 45);
    const receipt = submitNrcNotification(state, 'alert', '50.72-emergency');
    assert.equal(receipt.accurate, true);

    stepFor(state, 24);
    isolateFaultedSg(state);
    assert.equal(state.sgFaultIsolated, true);
    assert.equal(state.sgTubeLeakActive, false);
    setPressurizerMode(state, 'auto');

    while (state.phase === 'running') {
      if (state.sgLevelPct < 45 && !state.afwPumpA) toggleAfwPump(state, 'A');
      if (state.sgLevelPct > 70 && state.afwPumpA) toggleAfwPump(state, 'A');
      stepControlRoom(state, 0.5);
    }
    assert.equal(state.phase, 'completed');
    assert.ok((state.scorecard?.totalScore ?? 0) >= 85);
  });

  it('supports BWR recirculation void control, AP1000 passive cooling, and Sandbox fault injection', () => {
    const brownsFerry = getUsNuclearFacility('browns-ferry');
    assert.ok(brownsFerry);
    const bwrProfile = buildPlantProfileFromFacility(brownsFerry);
    assert.equal(bwrProfile.archetype, 'bwr');

    const bwrState = createControlRoomState('sandbox', { plant: bwrProfile });
    assert.equal(bwrState.rcsPressurePsia, 1040);
    setRecircFlow(bwrState, 70);
    stepFor(bwrState, 12);
    assert.ok(bwrState.thermalPowerPct < 90, 'Lowering BWR recirc flow should decrease power via void reactivity');

    injectSandboxFault(bwrState, 'loop');
    assert.equal(bwrState.offsitePower, false);
    assert.equal(bwrState.edgB, 'fault');

    const vogtle = getUsNuclearFacility('vogtle');
    assert.ok(vogtle);
    const ap1000Profile = buildPlantProfileFromFacility({
      ...vogtle,
      units: vogtle.units?.filter((u) => u.type.includes('AP1000')),
    });
    assert.equal(ap1000Profile.archetype, 'ap1000');
    const apState = createControlRoomState('sbo-flex', { plant: ap1000Profile });
    stepFor(apState, 20);
    assert.equal(apState.passiveCoolingActive, true);
  });

  it('triggers automatic RPS overpower trip if rods are withdrawn excessively', () => {
    const state = createControlRoomState('refuel-rampdown');
    adjustControlRods(state, 18);
    adjustBoron(state, -240);
    stepFor(state, 20);
    assert.equal(state.scrammed, true);
    assert.equal(state.scramKind, 'auto-power');
  });

  it('renders valid SVG schematic, guided EOP steps, and live strip chart telemetry', () => {
    const state = createControlRoomState('hurricane-loop');
    const initialSvg = renderPlantSchematicSvg(state);
    assert.match(initialSvg, /1168/);
    assert.match(initialSvg, /2250 psia/);

    stepFor(state, 10);
    assert.ok(state.history.length >= 4);
    const eop = getGuidedEopStep(state);
    assert.ok(eop.procedureCode.length > 0);

    const svg = renderPlantSchematicSvg(state);
    assert.match(svg, /^<svg\b/);
    assert.match(svg, /WATERFORD/);
    assert.match(svg, /MWe NET/);

    const strip = renderStripChartSvg(state);
    assert.match(strip, /^<svg\b/);
    assert.match(strip, /<polyline/);
  });
});
