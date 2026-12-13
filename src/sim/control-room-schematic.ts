/**
 * Dynamic retro-modern SVG schematic of Waterford Unit 3 (CE 2-Loop PWR):
 * Reactor Vessel & Control Rods -> Pressurizer -> Steam Generator & ADV ->
 * Turbine-Generator -> Condenser (Mississippi River) + 230 kV Grid / EDG-A /
 * EDG-B / Aux Feedwater trains.
 *
 * Pure string renderer: every interpolated number is formatted cleanly and
 * strings are escaped via `escapeHtml`.
 */

import { escapeHtml } from '@/utils/sanitize';
import type { ControlRoomState } from './control-room-engine';

export function renderPlantSchematicSvg(state: ControlRoomState): string {
  const coreGlow = state.scrammed
    ? 0.22 + (state.decayHeatPct / 10) * 0.45
    : 0.2 + (state.thermalPowerPct / 105) * 0.78;
  const coreColor = state.rcsTavgF > 590
    ? '#ef4444'
    : state.scrammed
      ? '#38bdf8'
      : state.thermalPowerPct > 102
        ? '#f97316'
        : '#f5c518';

  // Control rods slide down from y=76 (100% withdrawn) to y=132 (0% fully inserted)
  const rodDropY = 132 - (state.rodPositionPct / 100) * 56;

  // Steam generator water level bar inside SG body (y=178 bottom, height=90)
  const sgFillH = Math.max(4, Math.min(90, (state.sgLevelPct / 100) * 90));
  const sgFillY = 178 - sgFillH;
  const sgColor = state.sgLevelPct < 25 || state.sgLevelPct > 84
    ? '#ef4444'
    : state.sgLevelPct < 35 || state.sgLevelPct > 76
      ? '#f59e0b'
      : '#38bdf8';

  // Pressurizer level inside PZR (y=118 bottom, height=56)
  const pzrFillH = Math.max(4, Math.min(56, (state.pzrLevelPct / 100) * 56));
  const pzrFillY = 118 - pzrFillH;

  const primaryHot = state.rcsTavgF > 588 ? '#ef4444' : state.scrammed ? '#f59e0b' : '#fb923c';
  const primaryCold = '#38bdf8';
  const steamColor = state.scrammed && state.advOpenPct === 0 ? '#64748b' : '#e2e8f0';
  const gridColor = state.offsitePower ? '#22c55e' : '#ef4444';
  const edgAColor = state.edgA === 'running' ? '#22c55e' : state.edgA === 'fault' ? '#ef4444' : '#64748b';
  const edgBColor = state.edgB === 'running' ? '#22c55e' : state.edgB === 'fault' ? '#ef4444' : '#64748b';
  const afwActive = state.afwPumpA || state.afwPumpB;
  const afwColor = afwActive ? '#38bdf8' : '#475569';
  const flowClass = state.paused ? '' : 'sim-flow';

  return `<svg class="sim-schematic-svg" viewBox="0 0 760 310" role="img" aria-label="Waterford Unit 3 Pressurized Water Reactor Live Schematic">
    <defs>
      <radialGradient id="simCoreGlow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="${coreColor}" stop-opacity="${coreGlow.toFixed(2)}" />
        <stop offset="100%" stop-color="${coreColor}" stop-opacity="0.05" />
      </radialGradient>
    </defs>

    <!-- Containment Dome Outline -->
    <path d="M 28 242 L 28 96 A 145 78 0 0 1 318 96 L 318 242 Z" fill="rgba(255,255,255,0.025)" stroke="rgba(255,255,255,0.14)" stroke-width="1.5" stroke-dasharray="5 4" />
    <text x="173" y="34" text-anchor="middle" class="sim-svg-zone">CONTAINMENT (WATERFORD UNIT 3 · CE 2-LOOP PWR)</text>

    <!-- Primary Hot Leg (Reactor -> SG) -->
    <path d="M 136 142 L 222 142" fill="none" stroke="${primaryHot}" stroke-width="5" stroke-linecap="round" />
    <path d="M 136 142 L 222 142" fill="none" stroke="#fff" stroke-opacity="0.45" stroke-width="2" stroke-dasharray="6 8" class="${flowClass}" />

    <!-- Primary Cold Leg (SG -> RCP -> Reactor) -->
    <path d="M 222 184 L 136 184" fill="none" stroke="${primaryCold}" stroke-width="5" stroke-linecap="round" />
    <path d="M 222 184 L 136 184" fill="none" stroke="#fff" stroke-opacity="0.45" stroke-width="2" stroke-dasharray="6 8" class="${flowClass} sim-flow-rev" />
    <!-- Reactor Coolant Pump -->
    <circle cx="179" cy="184" r="10" fill="#0f172a" stroke="${primaryCold}" stroke-width="2" />
    <text x="179" y="187" text-anchor="middle" class="sim-svg-micro">RCP</text>

    <!-- Pressurizer (connected to hot leg) -->
    <path d="M 176 142 L 176 118" fill="none" stroke="${primaryHot}" stroke-width="3" />
    <rect x="160" y="60" width="32" height="58" rx="12" fill="#0f172a" stroke="rgba(255,255,255,0.35)" stroke-width="1.5" />
    <rect x="162" y="${pzrFillY.toFixed(1)}" width="28" height="${pzrFillH.toFixed(1)}" rx="6" fill="rgba(56,189,248,0.45)" />
    <text x="176" y="54" text-anchor="middle" class="sim-svg-label">PZR</text>
    <text x="176" y="131" text-anchor="middle" class="sim-svg-val">${Math.round(state.rcsPressurePsia)} psia</text>

    <!-- Reactor Pressure Vessel -->
    <rect x="66" y="102" width="70" height="114" rx="22" fill="#0f172a" stroke="rgba(255,255,255,0.45)" stroke-width="2" />
    <rect x="74" y="130" width="54" height="72" rx="6" fill="url(#simCoreGlow)" stroke="${coreColor}" stroke-opacity="0.55" stroke-width="1" />
    <!-- Control Rod Drive Mechanisms -->
    <line x1="88" y1="68" x2="88" y2="${rodDropY.toFixed(1)}" stroke="#cbd5e1" stroke-width="3" />
    <line x1="101" y1="68" x2="101" y2="${rodDropY.toFixed(1)}" stroke="#cbd5e1" stroke-width="3" />
    <line x1="114" y1="68" x2="114" y2="${rodDropY.toFixed(1)}" stroke="#cbd5e1" stroke-width="3" />
    <rect x="82" y="64" width="38" height="7" rx="2" fill="#64748b" />
    <text x="101" y="164" text-anchor="middle" class="sim-svg-big">${state.thermalPowerPct.toFixed(1)}%</text>
    <text x="101" y="179" text-anchor="middle" class="sim-svg-micro">${state.scrammed ? 'DECAY HEAT' : 'CORE PWR'}</text>
    <text x="101" y="232" text-anchor="middle" class="sim-svg-val">T-avg ${state.rcsTavgF.toFixed(1)}°F</text>

    <!-- Steam Generator -->
    <rect x="222" y="84" width="66" height="112" rx="16" fill="#0f172a" stroke="rgba(255,255,255,0.42)" stroke-width="2" />
    <rect x="225" y="${sgFillY.toFixed(1)}" width="60" height="${sgFillH.toFixed(1)}" rx="6" fill="${sgColor}" fill-opacity="0.38" />
    <!-- Low/High trip markers on SG -->
    <line x1="222" y1="160" x2="232" y2="160" stroke="#ef4444" stroke-width="1.5" />
    <line x1="222" y1="99" x2="232" y2="99" stroke="#f59e0b" stroke-width="1.5" />
    <text x="255" y="76" text-anchor="middle" class="sim-svg-label">STEAM GEN</text>
    <text x="255" y="144" text-anchor="middle" class="sim-svg-big">${Math.round(state.sgLevelPct)}%</text>
    <text x="255" y="158" text-anchor="middle" class="sim-svg-micro">SG LVL</text>

    <!-- Main Steam Line (SG -> Turbine) + Atmospheric Dump Valve (ADV) -->
    <path d="M 288 102 L 424 102" fill="none" stroke="${steamColor}" stroke-width="4.5" />
    ${!state.scrammed ? `<path d="M 288 102 L 424 102" fill="none" stroke="#fff" stroke-opacity="0.55" stroke-width="2" stroke-dasharray="6 8" class="${flowClass}" />` : ''}
    <!-- ADV branch upward -->
    <path d="M 352 102 L 352 62" fill="none" stroke="${state.advOpenPct > 0 ? '#e2e8f0' : '#475569'}" stroke-width="3.5" />
    <rect x="330" y="42" width="44" height="20" rx="4" fill="#0f172a" stroke="${state.advOpenPct > 0 ? '#38bdf8' : '#475569'}" stroke-width="1.5" />
    <text x="352" y="55" text-anchor="middle" class="sim-svg-micro">ADV ${state.advOpenPct}%</text>
    ${state.advOpenPct > 0 ? `<path d="M 344 38 Q 352 24 360 36 M 348 34 Q 354 18 364 30" fill="none" stroke="#e2e8f0" stroke-opacity="0.7" stroke-width="2" class="${flowClass}" />` : ''}

    <!-- Turbine & Generator -->
    <polygon points="424,84 494,72 494,132 424,120" fill="#0f172a" stroke="${state.scrammed ? '#64748b' : '#f5c518'}" stroke-width="2" />
    <text x="459" y="106" text-anchor="middle" class="sim-svg-label">TURBINE</text>
    <line x1="494" y1="102" x2="520" y2="102" stroke="#94a3b8" stroke-width="4" />
    <rect x="520" y="78" width="76" height="48" rx="8" fill="#0f172a" stroke="${state.electricMwe > 0 ? '#22c55e' : '#64748b'}" stroke-width="2" />
    <text x="558" y="99" text-anchor="middle" class="sim-svg-big">${state.electricMwe}</text>
    <text x="558" y="114" text-anchor="middle" class="sim-svg-micro">MWe NET</text>

    <!-- 230 kV Switchyard / Offsite Grid -->
    <line x1="596" y1="102" x2="646" y2="102" stroke="${gridColor}" stroke-width="3.5" stroke-dasharray="${state.offsitePower ? 'none' : '4 4'}" />
    <rect x="646" y="72" width="96" height="60" rx="8" fill="#0f172a" stroke="${gridColor}" stroke-width="2" />
    <text x="694" y="96" text-anchor="middle" class="sim-svg-label">230 kV GRID</text>
    <text x="694" y="113" text-anchor="middle" class="sim-svg-val" fill="${gridColor}">${state.offsitePower ? 'ENERGIZED' : 'LOOP FAULT'}</text>

    <!-- Condenser & Mississippi River Cooling -->
    <line x1="459" y1="126" x2="459" y2="162" stroke="${steamColor}" stroke-width="3" />
    <rect x="406" y="162" width="112" height="52" rx="8" fill="#0f172a" stroke="${state.condenserVacuumInHg < 24.5 && state.offsitePower ? '#f59e0b' : 'rgba(255,255,255,0.35)'}" stroke-width="1.5" />
    <text x="462" y="181" text-anchor="middle" class="sim-svg-label">CONDENSER</text>
    <text x="462" y="197" text-anchor="middle" class="sim-svg-val">${state.condenserVacuumInHg.toFixed(1)} inHg · ${state.circPumpsRunning}/4 CW</text>
    <text x="462" y="229" text-anchor="middle" class="sim-svg-micro">MISSISSIPPI RIVER INTAKE: ${state.riverIntakeTempF.toFixed(1)}°F ${state.techSpecLcoActive ? '(>95°F LCO!)' : ''}</text>

    <!-- Main Feedwater Return (Condenser -> SG) -->
    <path d="M 406 190 L 288 190" fill="none" stroke="${state.offsitePower && !state.scrammed ? '#38bdf8' : '#475569'}" stroke-width="3.5" />
    ${state.offsitePower && !state.scrammed ? `<path d="M 406 190 L 288 190" fill="none" stroke="#fff" stroke-opacity="0.45" stroke-width="1.5" stroke-dasharray="5 7" class="${flowClass} sim-flow-rev" />` : ''}
    <text x="348" y="205" text-anchor="middle" class="sim-svg-micro">MAIN FW ${Math.round(state.offsitePower && !state.scrammed ? state.feedwaterTargetPct : 0)}%</text>

    <!-- Emergency Safety Trains: EDG-A, EDG-B, Aux Feedwater -->
    <rect x="28" y="252" width="714" height="48" rx="8" fill="rgba(255,255,255,0.03)" stroke="rgba(255,255,255,0.1)" stroke-width="1" />
    <text x="42" y="269" class="sim-svg-zone">SAFETY TRAINS &amp; BACKUP POWER</text>

    <!-- EDG A -->
    <rect x="42" y="274" width="142" height="20" rx="4" fill="#0f172a" stroke="${edgAColor}" stroke-width="1.5" />
    <text x="113" y="287" text-anchor="middle" class="sim-svg-micro" fill="${edgAColor}">EDG-A: ${escapeHtml(state.edgA.toUpperCase())}</text>

    <!-- EDG B -->
    <rect x="196" y="274" width="142" height="20" rx="4" fill="#0f172a" stroke="${edgBColor}" stroke-width="1.5" />
    <text x="267" y="287" text-anchor="middle" class="sim-svg-micro" fill="${edgBColor}">EDG-B: ${escapeHtml(state.edgB.toUpperCase())}</text>

    <!-- AFW -->
    <rect x="350" y="274" width="176" height="20" rx="4" fill="#0f172a" stroke="${afwColor}" stroke-width="1.5" />
    <text x="438" y="287" text-anchor="middle" class="sim-svg-micro" fill="${afwColor}">AFW: A ${state.afwPumpA ? 'ON' : 'OFF'} · B ${state.afwPumpB ? 'ON' : 'OFF'}</text>

    <!-- NRC 50.72 Status -->
    <rect x="538" y="274" width="192" height="20" rx="4" fill="#0f172a" stroke="${state.nrcNotification ? '#22c55e' : state.annunciators.NRC_5072.active ? '#f59e0b' : '#475569'}" stroke-width="1.5" />
    <text x="634" y="287" text-anchor="middle" class="sim-svg-micro" fill="${state.nrcNotification ? '#22c55e' : state.annunciators.NRC_5072.active ? '#f59e0b' : '#94a3b8'}">
      ${state.nrcNotification ? `NRC 50.72: ${escapeHtml(state.nrcNotification.emergencyClass.toUpperCase())}` : state.annunciators.NRC_5072.active ? 'NRC 50.72 CALL REQUIRED' : 'NRC OPS CENTER: STANDBY'}
    </text>
  </svg>`;
}
