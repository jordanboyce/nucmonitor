import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  acknowledgeAlarms,
  adjustBoron,
  adjustControlRods,
  CONTROL_ROOM_SCENARIOS,
  createControlRoomState,
  resetAndStartEdgB,
  setAdvOpen,
  setCircPumps,
  setFeedwaterTarget,
  setTurbineTarget,
  stepControlRoom,
  submitNrcNotification,
  toggleAfwPump,
  triggerScram,
  WATERFORD_PLANT_META,
} from '../src/sim/control-room-engine.ts';
import { renderPlantSchematicSvg } from '../src/sim/control-room-schematic.ts';
import { getUsNuclearFacility } from '../src/config/us-nuclear-facilities.ts';

function stepFor(state: ReturnType<typeof createControlRoomState>, totalSec: number, dt = 0.5): void {
  const steps = Math.ceil(totalSec / dt);
  for (let i = 0; i < steps; i++) {
    if (state.phase !== 'running') break;
    stepControlRoom(state, dt);
  }
}

describe('Control Room Shift simulator — Waterford Unit 3', () => {
  it('grounds the plant metadata in the real Waterford 3 registry entry', () => {
    const facility = getUsNuclearFacility(WATERFORD_PLANT_META.facilityId);
    assert.ok(facility, 'Waterford facility must exist in US_NUCLEAR_FACILITIES');
    assert.equal(facility.state, 'LA');
    assert.ok(facility.units?.some((u) => u.docket === WATERFORD_PLANT_META.docket));
    assert.equal(CONTROL_ROOM_SCENARIOS.length, 3);
  });

  it('plays through Hurricane Landfall & LOOP with EDG-B recovery, ADV decay heat removal, and NOUE 50.72 report', () => {
    const state = createControlRoomState('hurricane-loop');
    assert.equal(state.offsitePower, true);
    assert.equal(state.annunciators.STORM.active, true);

    // Advance past the 32s Loss of Offsite Power event
    stepFor(state, 36);
    assert.equal(state.offsitePower, false);
    assert.equal(state.scrammed, true);
    assert.equal(state.edgA, 'running');
    assert.equal(state.edgB, 'fault');
    assert.equal(state.annunciators.EDG_B_FAULT.active, true);
    assert.equal(state.annunciators.NRC_5072.active, true);

    // Operator resets EDG-B, opens ADV to reject decay heat, acknowledges alarms, and calls NRC Ops Center
    resetAndStartEdgB(state);
    assert.equal(state.edgB, 'running');
    assert.equal(state.edgBRestored, true);
    assert.equal(state.annunciators.EDG_B_FAULT.active, false);

    setAdvOpen(state, 45);
    acknowledgeAlarms(state);
    const receipt = submitNrcNotification(state, 'noue', '50.72-emergency');
    assert.equal(receipt.accurate, true);

    // Run to shift completion keeping SG level healthy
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

  it('rewards safety culture over production in Gulf Heatwave & Grid Stress', () => {
    const state = createControlRoomState('gulf-heatwave');
    setCircPumps(state, 4);
    assert.equal(state.circPumpsRunning, 4);

    // Advance until river intake crosses 95°F Tech Spec limit
    stepFor(state, 70);
    assert.equal(state.techSpecLcoActive, true);
    assert.equal(state.annunciators.TS_LCO.active, true);

    // Downpower cleanly to ~65% and file non-emergency Tech Spec 50.72 notification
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
    assert.equal(state.scrammed, false, 'coordinated ramp-down should not trigger auto-SCRAM');
    assert.ok(state.xenonPct > 52, 'Xenon-135 should build up as power is lowered');

    // Bring down below 15%, execute clean manual trip and file routine operational update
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

  it('triggers automatic RPS overpower trip if rods are withdrawn excessively', () => {
    const state = createControlRoomState('refuel-rampdown');
    adjustControlRods(state, 18);
    adjustBoron(state, -240);
    stepFor(state, 20);
    assert.equal(state.scrammed, true);
    assert.equal(state.scramKind, 'auto-power');
  });

  it('renders a valid SVG schematic reflecting live Waterford 3 state', () => {
    const state = createControlRoomState('hurricane-loop');
    const svg = renderPlantSchematicSvg(state);
    assert.match(svg, /^<svg\b/);
    assert.match(svg, /WATERFORD UNIT 3/);
    assert.match(svg, /1168/);
    assert.match(svg, /2250 psia/);
  });
});
