/**
 * Dynamic retro-modern SVG schematic & live multi-channel strip chart recorder
 * for Control Room Shift v2 (supports PWR, BWR, and AP1000 passive designs).
 *
 * Interactive hotspots (`data-schem-action`) let operators click EDG-B, AFW,
 * TDAFW, ADV, or PZR directly on the mimic board.
 *
 * Pure string renderer: every interpolated number is formatted cleanly and
 * strings are escaped via `escapeHtml`.
 */

import { escapeHtml } from '@/utils/sanitize';
import type { ControlRoomState } from './control-room-engine';

export function renderPlantSchematicSvg(state: ControlRoomState): string {
  const isBwr = state.plant.archetype === 'bwr';
  const isAp1000 = state.plant.archetype === 'ap1000';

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

  const rodDropY = 132 - (state.rodPositionPct / 100) * 56;
  const sgFillH = Math.max(4, Math.min(90, (state.sgLevelPct / 100) * 90));
  const sgFillY = 178 - sgFillH;
  const sgColor = state.sgTubeLeakActive
    ? '#ef4444'
    : state.sgLevelPct < 25 || state.sgLevelPct > 84
      ? '#ef4444'
      : state.sgLevelPct < 35 || state.sgLevelPct > 76
        ? '#f59e0b'
        : '#38bdf8';

  const pzrFillH = Math.max(4, Math.min(56, (state.pzrLevelPct / 100) * 56));
  const pzrFillY = 118 - pzrFillH;

  const primaryHot = state.rcsTavgF > 588 ? '#ef4444' : state.scrammed ? '#f59e0b' : '#fb923c';
  const primaryCold = '#38bdf8';
  const steamColor = state.sgTubeLeakActive ? '#f87171' : state.scrammed && state.advOpenPct === 0 ? '#64748b' : '#e2e8f0';
  const gridColor = state.offsitePower ? '#22c55e' : '#ef4444';
  const edgAColor = state.flexDeployed ? '#38bdf8' : state.edgA === 'running' ? '#22c55e' : state.edgA === 'fault' ? '#ef4444' : '#64748b';
  const edgBColor = state.edgB === 'running' ? '#22c55e' : state.edgB === 'fault' ? '#ef4444' : '#64748b';
  const afwActive = state.afwPumpA || state.afwPumpB || state.tdafwRunning;
  const afwColor = afwActive ? '#38bdf8' : '#475569';
  const pzrStroke = state.pzrMode === 'spray' ? '#38bdf8' : state.pzrMode === 'heaters' ? '#f97316' : 'rgba(255,255,255,0.35)';
  const flowClass = state.paused ? '' : 'sim-flow';

  const containmentTitle = `${state.plant.name.toUpperCase()} · ${state.plant.reactorType.toUpperCase()}`;
  const sgTitle = isBwr ? 'RPV STEAM' : 'STEAM GEN';
  const sgMicro = state.sgTubeLeakActive ? 'TUBE LEAK!' : state.sgFaultIsolated ? 'ISOLATED' : isBwr ? 'RPV LVL' : 'SG LVL';

  return `<svg class="sim-schematic-svg" viewBox="0 0 760 314" role="img" aria-label="${escapeHtml(state.plant.name)} Live Plant Schematic">
    <defs>
      <radialGradient id="simCoreGlow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="${coreColor}" stop-opacity="${coreGlow.toFixed(2)}" />
        <stop offset="100%" stop-color="${coreColor}" stop-opacity="0.05" />
      </radialGradient>
    </defs>

    <!-- Containment Dome Outline -->
    <path d="M 28 242 L 28 96 A 145 78 0 0 1 318 96 L 318 242 Z" fill="rgba(255,255,255,0.025)" stroke="${state.passiveCoolingActive ? '#38bdf8' : 'rgba(255,255,255,0.14)'}" stroke-width="1.5" stroke-dasharray="5 4" />
    <text x="173" y="34" text-anchor="middle" class="sim-svg-zone">CONTAINMENT (${escapeHtml(containmentTitle.slice(0, 48))})</text>
    ${isAp1000 ? `<text x="173" y="47" text-anchor="middle" class="sim-svg-micro" fill="${state.passiveCoolingActive ? '#38bdf8' : '#64748b'}">AP1000 PASSIVE COOLING: ${state.passiveCoolingActive ? 'ENGAGED' : 'STANDBY'}</text>` : ''}

    <!-- Primary Hot Leg -->
    <path d="M 136 142 L 222 142" fill="none" stroke="${primaryHot}" stroke-width="5" stroke-linecap="round" />
    <path d="M 136 142 L 222 142" fill="none" stroke="#fff" stroke-opacity="0.45" stroke-width="2" stroke-dasharray="6 8" class="${flowClass}" />

    <!-- Primary Cold Leg -->
    <path d="M 222 184 L 136 184" fill="none" stroke="${primaryCold}" stroke-width="5" stroke-linecap="round" />
    <path d="M 222 184 L 136 184" fill="none" stroke="#fff" stroke-opacity="0.45" stroke-width="2" stroke-dasharray="6 8" class="${flowClass} sim-flow-rev" />
    <circle cx="179" cy="184" r="11" fill="#0f172a" stroke="${primaryCold}" stroke-width="2" />
    <text x="179" y="187" text-anchor="middle" class="sim-svg-micro">${isBwr ? 'RECIRC' : 'RCP'}</text>

    <!-- Pressurizer / Pressure Dome (clickable to cycle spray/auto/heaters) -->
    <g class="sim-schem-click" data-schem-action="cycle-pzr" role="button" tabindex="0">
      <title>Click to cycle Pressurizer control (AUTO / SPRAY / HEATERS)</title>
      <path d="M 176 142 L 176 118" fill="none" stroke="${primaryHot}" stroke-width="3" />
      <rect x="160" y="60" width="32" height="58" rx="12" fill="#0f172a" stroke="${pzrStroke}" stroke-width="1.8" />
      <rect x="162" y="${pzrFillY.toFixed(1)}" width="28" height="${pzrFillH.toFixed(1)}" rx="6" fill="rgba(56,189,248,0.45)" />
      <text x="176" y="54" text-anchor="middle" class="sim-svg-label">${isBwr ? 'PRESS' : 'PZR'} ${state.pzrMode !== 'auto' ? `[${state.pzrMode.toUpperCase()}]` : ''}</text>
      <text x="176" y="131" text-anchor="middle" class="sim-svg-val">${Math.round(state.rcsPressurePsia)} psia</text>
    </g>

    <!-- Reactor Pressure Vessel -->
    <rect x="66" y="102" width="70" height="114" rx="22" fill="#0f172a" stroke="rgba(255,255,255,0.45)" stroke-width="2" />
    <rect x="74" y="130" width="54" height="72" rx="6" fill="url(#simCoreGlow)" stroke="${coreColor}" stroke-opacity="0.55" stroke-width="1" />
    <line x1="88" y1="68" x2="88" y2="${rodDropY.toFixed(1)}" stroke="#cbd5e1" stroke-width="3" />
    <line x1="101" y1="68" x2="101" y2="${rodDropY.toFixed(1)}" stroke="#cbd5e1" stroke-width="3" />
    <line x1="114" y1="68" x2="114" y2="${rodDropY.toFixed(1)}" stroke="#cbd5e1" stroke-width="3" />
    <rect x="82" y="64" width="38" height="7" rx="2" fill="#64748b" />
    <text x="101" y="164" text-anchor="middle" class="sim-svg-big">${state.thermalPowerPct.toFixed(1)}%</text>
    <text x="101" y="179" text-anchor="middle" class="sim-svg-micro">${state.scrammed ? 'DECAY HEAT' : 'CORE PWR'}</text>
    <text x="101" y="232" text-anchor="middle" class="sim-svg-val">T-avg ${state.rcsTavgF.toFixed(1)}°F</text>

    <!-- Steam Generator / RPV Level Vessel -->
    <rect x="222" y="84" width="66" height="112" rx="16" fill="#0f172a" stroke="${state.sgTubeLeakActive ? '#ef4444' : 'rgba(255,255,255,0.42)'}" stroke-width="2" />
    <rect x="225" y="${sgFillY.toFixed(1)}" width="60" height="${sgFillH.toFixed(1)}" rx="6" fill="${sgColor}" fill-opacity="0.38" />
    <line x1="222" y1="160" x2="232" y2="160" stroke="#ef4444" stroke-width="1.5" />
    <line x1="222" y1="99" x2="232" y2="99" stroke="#f59e0b" stroke-width="1.5" />
    <text x="255" y="76" text-anchor="middle" class="sim-svg-label">${sgTitle}</text>
    <text x="255" y="144" text-anchor="middle" class="sim-svg-big">${Math.round(state.sgLevelPct)}%</text>
    <text x="255" y="158" text-anchor="middle" class="sim-svg-micro">${sgMicro}</text>

    <!-- Main Steam Line + Clickable Atmospheric Dump Valve (ADV) -->
    <path d="M 288 102 L 424 102" fill="none" stroke="${steamColor}" stroke-width="4.5" />
    ${!state.scrammed ? `<path d="M 288 102 L 424 102" fill="none" stroke="#fff" stroke-opacity="0.55" stroke-width="2" stroke-dasharray="6 8" class="${flowClass}" />` : ''}
    <g class="sim-schem-click" data-schem-action="bump-adv" role="button" tabindex="0">
      <title>Click to cycle Atmospheric Dump Valve (0% → 40% → 75%)</title>
      <path d="M 352 102 L 352 62" fill="none" stroke="${state.advOpenPct > 0 ? '#e2e8f0' : '#475569'}" stroke-width="3.5" />
      <rect x="326" y="42" width="52" height="20" rx="4" fill="#0f172a" stroke="${state.advOpenPct > 0 ? '#38bdf8' : '#475569'}" stroke-width="1.5" />
      <text x="352" y="55" text-anchor="middle" class="sim-svg-micro">ADV ${state.advOpenPct}%</text>
      ${state.advOpenPct > 0 ? `<path d="M 344 38 Q 352 24 360 36 M 348 34 Q 354 18 364 30" fill="none" stroke="#e2e8f0" stroke-opacity="0.7" stroke-width="2" class="${flowClass}" />` : ''}
    </g>

    <!-- Turbine & Generator -->
    <polygon points="424,84 494,72 494,132 424,120" fill="#0f172a" stroke="${state.scrammed ? '#64748b' : '#f5c518'}" stroke-width="2" />
    <text x="459" y="106" text-anchor="middle" class="sim-svg-label">TURBINE</text>
    <line x1="494" y1="102" x2="520" y2="102" stroke="#94a3b8" stroke-width="4" />
    <rect x="520" y="78" width="76" height="48" rx="8" fill="#0f172a" stroke="${state.electricMwe > 0 ? '#22c55e' : '#64748b'}" stroke-width="2" />
    <text x="558" y="99" text-anchor="middle" class="sim-svg-big">${state.electricMwe}</text>
    <text x="558" y="114" text-anchor="middle" class="sim-svg-micro">MWe NET</text>

    <!-- Switchyard / Offsite Grid -->
    <line x1="596" y1="102" x2="646" y2="102" stroke="${gridColor}" stroke-width="3.5" stroke-dasharray="${state.offsitePower ? 'none' : '4 4'}" />
    <rect x="646" y="72" width="96" height="60" rx="8" fill="#0f172a" stroke="${gridColor}" stroke-width="2" />
    <text x="694" y="96" text-anchor="middle" class="sim-svg-label">OFFSITE GRID</text>
    <text x="694" y="113" text-anchor="middle" class="sim-svg-val" fill="${gridColor}">${state.offsitePower ? 'ENERGIZED' : 'LOOP FAULT'}</text>

    <!-- Condenser & Ultimate Heat Sink Cooling -->
    <line x1="459" y1="126" x2="459" y2="162" stroke="${steamColor}" stroke-width="3" />
    <rect x="406" y="162" width="112" height="52" rx="8" fill="#0f172a" stroke="${state.condenserVacuumInHg < 24.5 && state.offsitePower ? '#f59e0b' : 'rgba(255,255,255,0.35)'}" stroke-width="1.5" />
    <text x="462" y="181" text-anchor="middle" class="sim-svg-label">CONDENSER</text>
    <text x="462" y="197" text-anchor="middle" class="sim-svg-val">${state.condenserVacuumInHg.toFixed(1)} inHg · ${state.circPumpsRunning}/4 CW</text>
    <text x="462" y="229" text-anchor="middle" class="sim-svg-micro">COOLING INTAKE: ${state.riverIntakeTempF.toFixed(1)}°F ${state.techSpecLcoActive ? '(>95°F LCO!)' : ''}</text>

    <!-- Main Feedwater Return -->
    <path d="M 406 190 L 288 190" fill="none" stroke="${state.offsitePower && !state.scrammed ? '#38bdf8' : '#475569'}" stroke-width="3.5" />
    ${state.offsitePower && !state.scrammed ? `<path d="M 406 190 L 288 190" fill="none" stroke="#fff" stroke-opacity="0.45" stroke-width="1.5" stroke-dasharray="5 7" class="${flowClass} sim-flow-rev" />` : ''}
    <text x="348" y="205" text-anchor="middle" class="sim-svg-micro">MAIN FW ${Math.round(state.offsitePower && !state.scrammed ? state.feedwaterTargetPct : 0)}%</text>

    <!-- Emergency Safety Trains: EDG-A/FLEX, EDG-B, AFW/TDAFW, DC Battery & NRC -->
    <rect x="28" y="252" width="714" height="52" rx="8" fill="rgba(255,255,255,0.03)" stroke="rgba(255,255,255,0.1)" stroke-width="1" />
    <text x="42" y="269" class="sim-svg-zone">SAFETY TRAINS, DC BATTERY &amp; BACKUP POWER (CLICK TILES TO ACTUATE)</text>

    <g class="sim-schem-click" data-schem-action="flex-or-edg" role="button" tabindex="0">
      <rect x="42" y="276" width="132" height="20" rx="4" fill="#0f172a" stroke="${edgAColor}" stroke-width="1.5" />
      <text x="108" y="289" text-anchor="middle" class="sim-svg-micro" fill="${edgAColor}">${state.flexDeployed ? 'FLEX: TIED IN' : `EDG-A: ${escapeHtml(state.edgA.toUpperCase())}`}</text>
    </g>

    <g class="sim-schem-click" data-schem-action="reset-edg-b" role="button" tabindex="0">
      <title>Click to reset &amp; tie EDG-B when faulted</title>
      <rect x="182" y="276" width="128" height="20" rx="4" fill="#0f172a" stroke="${edgBColor}" stroke-width="1.5" />
      <text x="246" y="289" text-anchor="middle" class="sim-svg-micro" fill="${edgBColor}">EDG-B: ${escapeHtml(state.edgB.toUpperCase())}</text>
    </g>

    <g class="sim-schem-click" data-schem-action="toggle-tdafw" role="button" tabindex="0">
      <title>Click to toggle Steam-Driven TDAFW/RCIC</title>
      <rect x="318" y="276" width="166" height="20" rx="4" fill="#0f172a" stroke="${afwColor}" stroke-width="1.5" />
      <text x="401" y="289" text-anchor="middle" class="sim-svg-micro" fill="${afwColor}">AFW A:${state.afwPumpA ? 'ON' : 'OFF'} · TD:${state.tdafwRunning ? 'ON' : 'OFF'}</text>
    </g>

    <rect x="492" y="276" width="90" height="20" rx="4" fill="#0f172a" stroke="${state.batteryPct < 40 ? '#ef4444' : state.batteryPct < 70 ? '#f59e0b' : '#22c55e'}" stroke-width="1.5" />
    <text x="537" y="289" text-anchor="middle" class="sim-svg-micro" fill="${state.batteryPct < 40 ? '#ef4444' : '#cbd5e1'}">DC ${Math.round(state.batteryPct)}%</text>

    <rect x="590" y="276" width="142" height="20" rx="4" fill="#0f172a" stroke="${state.nrcNotification ? '#22c55e' : state.annunciators.NRC_5072.active ? '#f59e0b' : '#475569'}" stroke-width="1.5" />
    <text x="661" y="289" text-anchor="middle" class="sim-svg-micro" fill="${state.nrcNotification ? '#22c55e' : state.annunciators.NRC_5072.active ? '#f59e0b' : '#94a3b8'}">
      ${state.nrcNotification ? `NRC: ${escapeHtml(state.nrcNotification.emergencyClass.toUpperCase())}` : state.annunciators.NRC_5072.active ? 'NRC 50.72 REQ' : 'NRC: STANDBY'}
    </text>
  </svg>`;
}

/**
 * Render a live multi-channel control room strip-chart recorder (Core Power,
 * SG/RPV Level, RCS T-avg, and normalized Primary Pressure).
 */
export function renderStripChartSvg(state: ControlRoomState): string {
  const samples = state.history;
  const w = 720;
  const h = 98;
  const padL = 8;
  const padR = 8;
  const padT = 10;
  const padB = 14;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const isBwr = state.plant.archetype === 'bwr';

  const polyline = (getNorm: (s: ControlRoomState['history'][number]) => number): string => {
    if (samples.length === 0) return '';
    if (samples.length === 1) {
      const y = padT + (1 - Math.max(0, Math.min(1, getNorm(samples[0]!)))) * plotH;
      return `${padL},${y.toFixed(1)} ${(padL + plotW).toFixed(1)},${y.toFixed(1)}`;
    }
    const maxIdx = Math.max(1, samples.length - 1);
    return samples.map((pt, i) => {
      const x = padL + (i / maxIdx) * plotW;
      const n = Math.max(0, Math.min(1, getNorm(pt)));
      const y = padT + (1 - n) * plotH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
  };

  const pwrPts = polyline((s) => s.power / 112);
  const sgPts = polyline((s) => s.sgLevel / 100);
  const tavgPts = polyline((s) => (s.tavg - 510) / 110);
  const pressPts = polyline((s) => isBwr ? (s.pressure - 700) / 600 : (s.pressure - 1500) / 1050);

  return `<svg class="sim-strip-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Control Room Live Telemetry Trend Strip Chart">
    <line x1="${padL}" y1="${padT}" x2="${w - padR}" y2="${padT}" stroke="rgba(255,255,255,0.08)" stroke-dasharray="3 4" />
    <line x1="${padL}" y1="${(padT + plotH / 2).toFixed(1)}" x2="${w - padR}" y2="${(padT + plotH / 2).toFixed(1)}" stroke="rgba(255,255,255,0.1)" stroke-dasharray="3 4" />
    <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.08)" />
    <polyline fill="none" stroke="#f5c518" stroke-width="2" points="${pwrPts}" />
    <polyline fill="none" stroke="#38bdf8" stroke-width="1.8" points="${sgPts}" />
    <polyline fill="none" stroke="#fb923c" stroke-width="1.6" stroke-dasharray="4 2" points="${tavgPts}" />
    <polyline fill="none" stroke="#a78bfa" stroke-width="1.6" points="${pressPts}" />
  </svg>`;
}
