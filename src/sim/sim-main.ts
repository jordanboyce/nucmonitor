import '@/styles/sim.css';
import { escapeHtml } from '@/utils/sanitize';
import { setTrustedHtml, trustedHtml } from '@/utils/dom-utils';
import { declareOverlay } from '@/utils/open-modal';
import { safeStorageGet, safeStorageSet } from '@/utils/safe-storage';
import { nrcDocketUrl, nrcFacilityPageUrl } from '@/config/us-nuclear-facilities';
import {
  acknowledgeAlarms,
  adjustBoron,
  adjustControlRods,
  CONTROL_ROOM_SCENARIOS,
  createControlRoomState,
  getScenarioSpec,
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
  type ControlRoomState,
  type EmergencyClassChoice,
  type ReportingBasisChoice,
  type ScenarioId,
} from './control-room-engine';
import { renderPlantSchematicSvg } from './control-room-schematic';
import { ControlRoomAudio } from './control-room-audio';

const BEST_GRADES_KEY = 'nucmonitor:sim:best-grades-v1';
const TICK_MS = 200;

interface SavedScores {
  [scenarioId: string]: { grade: string; score: number };
}

function loadBestScores(): SavedScores {
  try {
    const raw = safeStorageGet(BEST_GRADES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as SavedScores) : {};
  } catch {
    return {};
  }
}

function saveBestScore(scenarioId: ScenarioId, grade: string, score: number): void {
  const current = loadBestScores();
  const prev = current[scenarioId];
  if (!prev || score > prev.score) {
    current[scenarioId] = { grade, score };
    safeStorageSet(BEST_GRADES_KEY, JSON.stringify(current));
  }
}

function formatClock(sec: number): string {
  const whole = Math.max(0, Math.floor(sec));
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

class ControlRoomApp {
  private readonly root: HTMLElement;
  private readonly audio = new ControlRoomAudio();
  private state: ControlRoomState | null = null;
  private timer: number | null = null;
  private lastTickMs = 0;
  private prevActiveAlarms = new Set<string>();
  private prevScrammed = false;
  private autoFeedwater = true;
  private debriefRendered = false;

  constructor(root: HTMLElement) {
    this.root = root;
    this.renderHub();
    this.bindGlobalEvents();
  }

  private bindGlobalEvents(): void {
    document.addEventListener('keydown', (e) => {
      if (!this.state || this.state.phase !== 'running') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.code === 'Space') {
        e.preventDefault();
        this.state.paused = !this.state.paused;
        this.syncLiveView();
      } else if (e.key.toLowerCase() === 'a') {
        acknowledgeAlarms(this.state);
        this.audio.click();
        this.syncLiveView();
      }
    });
  }

  private stopLoop(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  // ── Hub Screen ─────────────────────────────────────────────────────────────

  private renderHub(): void {
    this.stopLoop();
    this.state = null;
    const best = loadBestScores();
    const nrcPage = nrcFacilityPageUrl(WATERFORD_PLANT_META.docket);
    const adamsUrl = nrcDocketUrl(WATERFORD_PLANT_META.docket);

    const scenarioCards = CONTROL_ROOM_SCENARIOS.map((sc) => {
      const saved = best[sc.id];
      const objs = sc.objectives.map((o) => `<li>${escapeHtml(o)}</li>`).join('');
      return `
        <article class="sim-card">
          <div class="sim-card-top">
            <span class="sim-badge sim-badge-live">${escapeHtml(sc.difficulty)} · ${Math.round(sc.durationSec / 60 * 10) / 10} min</span>
            ${saved ? `<span class="sim-best-grade">Best: ${escapeHtml(saved.grade)} (${saved.score})</span>` : ''}
          </div>
          <h3>${escapeHtml(sc.title)}</h3>
          <div class="sim-card-sub">${escapeHtml(sc.subtitle)}</div>
          <p>${escapeHtml(sc.briefing)}</p>
          <ul class="sim-obj-list">${objs}</ul>
          <button type="button" class="sim-btn sim-btn-primary" data-launch-scenario="${escapeHtml(sc.id)}">Start Shift at Waterford 3 →</button>
        </article>`;
    }).join('');

    const html = `
      <header class="sim-topbar">
        <a class="sim-brand" href="/"><span class="sim-brand-dot" aria-hidden="true"></span>NucMonitor · Training &amp; Sim Hub</a>
        <span class="sim-disclaimer-pill">Educational Simulation · Simplified Physics</span>
        <nav class="sim-topbar-links" aria-label="Primary">
          <a href="/dashboard">Live Dashboard</a>
          <a href="/">Home</a>
        </nav>
      </header>
      <main class="sim-hub">
        <section class="sim-hero">
          <p class="sim-eyebrow">Interactive Nuclear Operations &amp; Regulatory Arcade</p>
          <h1>Control Room Shift — Waterford Unit 3</h1>
          <p>Step onto the Main Control Room floor of an operating US pressurized water reactor. Balance reactivity, primary-to-secondary heat transfer, Emergency Diesel Generators, and Nuclear Safety Culture while making real-time 10 CFR 50.72 calls to the NRC Operations Center.</p>
          <div class="sim-plant-strip">
            <div><span>Facility:</span> <strong>${escapeHtml(WATERFORD_PLANT_META.name)}</strong></div>
            <div><span>Location:</span> <strong>${escapeHtml(WATERFORD_PLANT_META.location)}</strong></div>
            <div><span>Design:</span> <strong>${escapeHtml(WATERFORD_PLANT_META.reactorType)} · ${WATERFORD_PLANT_META.ratedMwe.toLocaleString()} MWe</strong></div>
            <div><span>Region:</span> <strong>${escapeHtml(WATERFORD_PLANT_META.region)}</strong></div>
            <div><span>Docket:</span> <a href="${escapeHtml(adamsUrl)}" target="_blank" rel="noopener">${escapeHtml(WATERFORD_PLANT_META.docket)} (ADAMS ↗)</a>${nrcPage ? ` · <a href="${escapeHtml(nrcPage)}" target="_blank" rel="noopener">NRC Page ↗</a>` : ''}</div>
          </div>
        </section>

        <div class="sim-section-head">
          <h2>Module 1: Control Room Shift (Playable Now)</h2>
          <span>Choose a 2.5-minute shift scenario · Keyboard: Space = Pause, A = Ack Alarms</span>
        </div>
        <section class="sim-cards">${scenarioCards}</section>

        <div class="sim-section-head">
          <h2>Upcoming NucMonitor Simulator Modules</h2>
          <span>Planned additions to the educational arcade</span>
        </div>
        <section class="sim-cards">
          <article class="sim-card sim-card-soon">
            <div class="sim-card-top"><span class="sim-badge sim-badge-soon">Module 2 · Planned</span></div>
            <h3>Outage Control Center: 21-Day Refuel</h3>
            <div class="sim-card-sub">Turn-based strategy · ALARA · Shutdown Defense-in-Depth</div>
            <p>Manage a commercial refueling outage on critical path: schedule fuel moves and maintenance crews, protect shutdown safety colors (Green → Yellow → Orange → Red), manage radiation dose budgets, and respond to Part 21 vendor defect discoveries.</p>
          </article>
          <article class="sim-card sim-card-soon">
            <div class="sim-card-top"><span class="sim-badge sim-badge-soon">Module 3 · Planned</span></div>
            <h3>NRC Operations Desk: Morning Watch</h3>
            <div class="sim-card-sub">Regulatory triage · 10 CFR 50.72 · Regional dispatch</div>
            <p>Sit at the NRC Headquarters Operations Center desk as licensee notifications, severe weather warnings, RadNet anomalies, and regional updates arrive. Verify 10 CFR 50.72 reporting criteria, coordinate resident inspectors, and brief Commission leadership.</p>
          </article>
        </section>
      </main>`;

    setTrustedHtml(this.root, trustedHtml(html, 'ControlRoomApp hub render: all dynamic values escaped'));
    this.root.querySelectorAll<HTMLButtonElement>('[data-launch-scenario]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.launchScenario as ScenarioId;
        this.audio.click();
        this.startScenario(id);
      });
    });
  }

  // ── Live Shift Console ─────────────────────────────────────────────────────

  private startScenario(scenarioId: ScenarioId): void {
    this.stopLoop();
    this.state = createControlRoomState(scenarioId);
    this.autoFeedwater = true;
    this.debriefRendered = false;
    this.prevActiveAlarms = new Set(
      Object.values(this.state.annunciators).filter((t) => t.active).map((t) => t.id),
    );
    this.prevScrammed = false;
    this.mountConsoleShell();
    this.syncLiveView();

    this.lastTickMs = performance.now();
    this.timer = window.setInterval(() => {
      if (!this.state) return;
      const now = performance.now();
      const dtSec = Math.min(0.4, (now - this.lastTickMs) / 1000);
      this.lastTickMs = now;
      if (this.state.phase !== 'running' || this.state.paused) return;

      // Optional auto-feedwater controller smoothly matches SG level during normal ops
      if (this.autoFeedwater && !this.state.scrammed && this.state.offsitePower) {
        const levelError = 55 - this.state.sgLevelPct;
        const desiredFw = Math.max(0, Math.min(120, Math.round(this.state.turbineLoadPct + levelError * 1.6)));
        this.state.feedwaterTargetPct = desiredFw;
      }

      stepControlRoom(this.state, dtSec);
      this.checkAudioCues();
      this.syncLiveView();
    }, TICK_MS);
  }

  private checkAudioCues(): void {
    if (!this.state) return;
    if (this.state.scrammed && !this.prevScrammed) {
      this.audio.scram();
      this.prevScrammed = true;
    }
    for (const tile of Object.values(this.state.annunciators)) {
      if (tile.active && !this.prevActiveAlarms.has(tile.id)) {
        if (tile.severity === 'red') this.audio.annunciator(true);
        else if (tile.severity === 'amber') this.audio.annunciator(false);
        this.prevActiveAlarms.add(tile.id);
      } else if (!tile.active) {
        this.prevActiveAlarms.delete(tile.id);
      }
    }
  }

  private mountConsoleShell(): void {
    if (!this.state) return;
    const spec = getScenarioSpec(this.state.scenarioId);
    const html = `
      <header class="sim-topbar">
        <span class="sim-brand"><span class="sim-brand-dot" aria-hidden="true"></span>WATERFORD UNIT 3 · MAIN CONTROL ROOM</span>
        <span class="sim-disclaimer-pill">${escapeHtml(spec.title)}</span>
        <div class="sim-topbar-links">
          <button type="button" class="sim-btn sim-btn-sm" id="simBackHub">← Exit Shift</button>
          <a href="/dashboard">Live Dashboard</a>
        </div>
      </header>
      <main class="sim-console">
        <div class="sim-status-bar">
          <span class="sim-clock" id="simClock">00:00 / ${formatClock(spec.durationSec)}</span>
          <span class="sim-mode-pill" id="simModePill">MODE 1 · POWER OPS</span>
          <span class="sim-ctrl-val" id="simWeatherLine"></span>
          <div class="sim-status-actions">
            <button type="button" class="sim-btn sim-btn-sm" id="simAckBtn">Ack Alarms (A)</button>
            <button type="button" class="sim-btn sim-btn-sm" id="simPauseBtn">Pause (Space)</button>
            <button type="button" class="sim-btn sim-btn-sm" id="simSpeedBtn">Speed: 1x</button>
            <button type="button" class="sim-btn sim-btn-sm" id="simMuteBtn">Sound: ON</button>
            <button type="button" class="sim-btn sim-btn-sm" id="simResetBtn">Restart</button>
          </div>
        </div>

        <section class="sim-annunciators" id="simAnnunciators" aria-label="Control Room Annunciator Panel"></section>

        <div class="sim-grid">
          <div class="sim-left">
            <section class="sim-panel">
              <div class="sim-panel-title">
                <span>Live PWR Plant Mimic — Waterford 3 (Docket 05000382)</span>
                <span id="simSubStatus"></span>
              </div>
              <div id="simSchematicHost"></div>
            </section>

            <section class="sim-gauges" id="simGauges" aria-label="Key Plant Telemetry"></section>

            <section class="sim-panel">
              <div class="sim-panel-title">
                <span>Shift Operations &amp; Event Log</span>
                <span>Newest first</span>
              </div>
              <div class="sim-log" id="simLog"></div>
            </section>
          </div>

          <div class="sim-right">
            <section class="sim-panel">
              <div class="sim-panel-title">
                <span>Reactivity &amp; Core Control</span>
                <span id="simXeBadge">Xe-135: 48%</span>
              </div>
              <div class="sim-ctrl-row">
                <div class="sim-ctrl-meta">
                  <span class="sim-ctrl-name">Control Rods</span>
                  <span class="sim-ctrl-val" id="simRodVal">82% withdrawn</span>
                </div>
                <div class="sim-ctrl-btns">
                  <button type="button" class="sim-btn sim-btn-sm" data-rod="-5">-5% In</button>
                  <button type="button" class="sim-btn sim-btn-sm" data-rod="-1">-1%</button>
                  <button type="button" class="sim-btn sim-btn-sm" data-rod="1">+1%</button>
                  <button type="button" class="sim-btn sim-btn-sm" data-rod="5">+5% Out</button>
                </div>
              </div>
              <div class="sim-ctrl-row">
                <div class="sim-ctrl-meta">
                  <span class="sim-ctrl-name">RCS Boron</span>
                  <span class="sim-ctrl-val" id="simBoronVal">900 ppm</span>
                </div>
                <div class="sim-ctrl-btns">
                  <button type="button" class="sim-btn sim-btn-sm" data-boron="40">+40 Borate</button>
                  <button type="button" class="sim-btn sim-btn-sm" data-boron="-40">-40 Dilute</button>
                </div>
              </div>
              <div class="sim-scram-box">
                <div class="sim-ctrl-meta">
                  <span class="sim-ctrl-name">Reactor Protection System</span>
                  <span class="sim-ctrl-val" id="simScramHint">Drops all rods to 0% &amp; starts AFW-A</span>
                </div>
                <button type="button" class="sim-scram-btn" id="simScramBtn">REACTOR TRIP</button>
              </div>
            </section>

            <section class="sim-panel">
              <div class="sim-panel-title">
                <span>Secondary, Cooling &amp; Decay Heat</span>
                <button type="button" class="sim-btn sim-btn-sm sim-btn-active" id="simAutoFwBtn">Auto FW: ON</button>
              </div>
              <div class="sim-ctrl-row">
                <div class="sim-ctrl-meta">
                  <span class="sim-ctrl-name">Turbine Load Target</span>
                  <span class="sim-ctrl-val" id="simTurbineVal">100% (1,168 MWe)</span>
                </div>
                <div class="sim-ctrl-btns">
                  <input type="range" class="sim-slider" id="simTurbineSlider" min="0" max="100" step="5" value="100" aria-label="Turbine Load Target">
                </div>
              </div>
              <div class="sim-ctrl-row">
                <div class="sim-ctrl-meta">
                  <span class="sim-ctrl-name">Main Feedwater Flow</span>
                  <span class="sim-ctrl-val" id="simFwVal">100%</span>
                </div>
                <div class="sim-ctrl-btns">
                  <input type="range" class="sim-slider" id="simFwSlider" min="0" max="120" step="2" value="100" aria-label="Main Feedwater Flow">
                </div>
              </div>
              <div class="sim-ctrl-row">
                <div class="sim-ctrl-meta">
                  <span class="sim-ctrl-name">Atmospheric Dump Valve (ADV)</span>
                  <span class="sim-ctrl-val" id="simAdvVal">0% open</span>
                </div>
                <div class="sim-ctrl-btns">
                  <input type="range" class="sim-slider" id="simAdvSlider" min="0" max="100" step="5" value="0" aria-label="Atmospheric Dump Valve">
                </div>
              </div>
              <div class="sim-ctrl-row">
                <div class="sim-ctrl-meta">
                  <span class="sim-ctrl-name">Circulating Water Pumps</span>
                  <span class="sim-ctrl-val" id="simCircVal">4 / 4 running</span>
                </div>
                <div class="sim-ctrl-btns">
                  <button type="button" class="sim-btn sim-btn-sm" data-circ="-1">-1</button>
                  <button type="button" class="sim-btn sim-btn-sm" data-circ="1">+1 Pump</button>
                </div>
              </div>
              <div class="sim-ctrl-row">
                <div class="sim-ctrl-meta">
                  <span class="sim-ctrl-name">Auxiliary Feedwater (AFW)</span>
                  <span class="sim-ctrl-val" id="simAfwVal">Train A: OFF · Train B: OFF</span>
                </div>
                <div class="sim-ctrl-btns">
                  <button type="button" class="sim-btn sim-btn-sm" id="simAfwABtn">AFW-A</button>
                  <button type="button" class="sim-btn sim-btn-sm" id="simAfwBBtn">AFW-B</button>
                </div>
              </div>
            </section>

            <section class="sim-panel">
              <div class="sim-panel-title">
                <span>Electrical Safety Buses (EDG)</span>
                <span id="simGridBadge">230 kV: OK</span>
              </div>
              <div class="sim-ctrl-row">
                <div class="sim-ctrl-meta">
                  <span class="sim-ctrl-name">Emergency Diesel Generators</span>
                  <span class="sim-ctrl-val" id="simEdgVal">EDG-A: STANDBY · EDG-B: STANDBY</span>
                </div>
                <div class="sim-ctrl-btns">
                  <button type="button" class="sim-btn sim-btn-sm sim-btn-green" id="simEdgBBtn" disabled>Reset &amp; Tie EDG-B</button>
                </div>
              </div>
            </section>

            <section class="sim-panel">
              <div class="sim-panel-title">
                <span>NRC Operations Center (10 CFR 50.72)</span>
                <a href="https://www.ecfr.gov/current/title-10/chapter-I/part-50/section-50.72" target="_blank" rel="noopener">50.72 ref ↗</a>
              </div>
              <form class="sim-nrc-form" id="simNrcForm">
                <select id="simNrcClass" aria-label="Emergency classification">
                  <option value="non-emergency">Non-Emergency Event / Operational Report</option>
                  <option value="noue">Notification of Unusual Event (NOUE)</option>
                  <option value="alert">Alert</option>
                  <option value="sae">Site Area Emergency (SAE)</option>
                </select>
                <select id="simNrcBasis" aria-label="10 CFR 50.72 reporting basis">
                  <option value="50.72-emergency">10 CFR 50.72(a)(1)(i) — Emergency Class Declaration (1 hr)</option>
                  <option value="50.72-rps-scram">10 CFR 50.72(b)(2)(iv)(B) — RPS Actuation / SCRAM (4 hr)</option>
                  <option value="50.72-tech-spec">10 CFR 50.72(b)(2)(i) — Tech Spec Shutdown / LCO (4 hr)</option>
                  <option value="routine-update">Routine Operational Update (Planned Outage / No 50.72)</option>
                </select>
                <button type="submit" class="sim-btn sim-btn-primary sim-btn-sm">Transmit to NRC Operations Center</button>
                <div id="simNrcReceipt"></div>
              </form>
            </section>
          </div>
        </div>
      </main>
      <div id="simDebriefHost"></div>`;

    setTrustedHtml(this.root, trustedHtml(html, 'ControlRoomApp console shell: all dynamic values escaped'));
    this.bindConsoleEvents();
  }

  private bindConsoleEvents(): void {
    this.root.querySelector('#simBackHub')?.addEventListener('click', () => this.renderHub());
    this.root.querySelector('#simResetBtn')?.addEventListener('click', () => {
      if (this.state) this.startScenario(this.state.scenarioId);
    });
    this.root.querySelector('#simAckBtn')?.addEventListener('click', () => {
      if (!this.state) return;
      acknowledgeAlarms(this.state);
      this.audio.click();
      this.syncLiveView();
    });
    this.root.querySelector('#simPauseBtn')?.addEventListener('click', () => {
      if (!this.state) return;
      this.state.paused = !this.state.paused;
      this.audio.click();
      this.syncLiveView();
    });
    this.root.querySelector('#simSpeedBtn')?.addEventListener('click', () => {
      if (!this.state) return;
      this.state.speed = this.state.speed === 1 ? 2 : 1;
      this.audio.click();
      this.syncLiveView();
    });
    this.root.querySelector('#simMuteBtn')?.addEventListener('click', () => {
      this.audio.setMuted(!this.audio.isMuted());
      this.syncLiveView();
    });
    this.root.querySelector('#simAutoFwBtn')?.addEventListener('click', () => {
      this.autoFeedwater = !this.autoFeedwater;
      this.audio.click();
      this.syncLiveView();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-rod]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.state) return;
        adjustControlRods(this.state, Number(btn.dataset.rod));
        this.audio.click();
        this.syncLiveView();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-boron]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.state) return;
        adjustBoron(this.state, Number(btn.dataset.boron));
        this.audio.click();
        this.syncLiveView();
      });
    });

    this.root.querySelector('#simScramBtn')?.addEventListener('click', () => {
      if (!this.state || this.state.scrammed) return;
      triggerScram(this.state, 'manual');
      this.audio.scram();
      this.prevScrammed = true;
      this.syncLiveView();
    });

    this.root.querySelector<HTMLInputElement>('#simTurbineSlider')?.addEventListener('input', (e) => {
      if (!this.state) return;
      setTurbineTarget(this.state, Number((e.target as HTMLInputElement).value));
      this.syncLiveView();
    });

    this.root.querySelector<HTMLInputElement>('#simFwSlider')?.addEventListener('input', (e) => {
      if (!this.state) return;
      this.autoFeedwater = false;
      setFeedwaterTarget(this.state, Number((e.target as HTMLInputElement).value));
      this.syncLiveView();
    });

    this.root.querySelector<HTMLInputElement>('#simAdvSlider')?.addEventListener('input', (e) => {
      if (!this.state) return;
      setAdvOpen(this.state, Number((e.target as HTMLInputElement).value));
      this.syncLiveView();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-circ]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.state) return;
        setCircPumps(this.state, this.state.circPumpsRunning + Number(btn.dataset.circ));
        this.audio.breaker();
        this.syncLiveView();
      });
    });

    this.root.querySelector('#simAfwABtn')?.addEventListener('click', () => {
      if (!this.state) return;
      toggleAfwPump(this.state, 'A');
      this.audio.breaker();
      this.syncLiveView();
    });
    this.root.querySelector('#simAfwBBtn')?.addEventListener('click', () => {
      if (!this.state) return;
      toggleAfwPump(this.state, 'B');
      this.audio.breaker();
      this.syncLiveView();
    });

    this.root.querySelector('#simEdgBBtn')?.addEventListener('click', () => {
      if (!this.state) return;
      resetAndStartEdgB(this.state);
      this.audio.breaker();
      this.syncLiveView();
    });

    this.root.querySelector<HTMLFormElement>('#simNrcForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!this.state) return;
      const cls = (this.root.querySelector<HTMLSelectElement>('#simNrcClass')?.value ?? 'non-emergency') as EmergencyClassChoice;
      const basis = (this.root.querySelector<HTMLSelectElement>('#simNrcBasis')?.value ?? 'routine-update') as ReportingBasisChoice;
      submitNrcNotification(this.state, cls, basis);
      this.audio.nrcChime();
      this.syncLiveView();
    });
  }

  private syncLiveView(): void {
    const s = this.state;
    if (!s) return;

    const clockEl = this.root.querySelector('#simClock');
    if (clockEl) clockEl.textContent = `${formatClock(s.simSec)} / ${formatClock(s.durationSec)}`;

    const modeEl = this.root.querySelector('#simModePill');
    if (modeEl) {
      modeEl.textContent = s.scrammed ? 'MODE 3 · HOT STANDBY (TRIPPED)' : 'MODE 1 · POWER OPERATIONS';
      modeEl.classList.toggle('tripped', s.scrammed);
    }

    const weatherEl = this.root.querySelector('#simWeatherLine');
    if (weatherEl) {
      weatherEl.textContent = `Wind ${Math.round(s.windMph)} mph · River ${s.riverIntakeTempF.toFixed(1)}°F`;
    }

    const pauseBtn = this.root.querySelector<HTMLButtonElement>('#simPauseBtn');
    if (pauseBtn) pauseBtn.textContent = s.paused ? 'Resume (Space)' : 'Pause (Space)';
    const speedBtn = this.root.querySelector<HTMLButtonElement>('#simSpeedBtn');
    if (speedBtn) speedBtn.textContent = `Speed: ${s.speed}x`;
    const muteBtn = this.root.querySelector<HTMLButtonElement>('#simMuteBtn');
    if (muteBtn) muteBtn.textContent = this.audio.isMuted() ? 'Sound: OFF' : 'Sound: ON';
    const autoFwBtn = this.root.querySelector<HTMLButtonElement>('#simAutoFwBtn');
    if (autoFwBtn) {
      autoFwBtn.textContent = this.autoFeedwater ? 'Auto FW: ON' : 'Auto FW: MAN';
      autoFwBtn.classList.toggle('sim-btn-active', this.autoFeedwater);
    }

    // 16-tile annunciator board
    const annHost = this.root.querySelector<HTMLElement>('#simAnnunciators');
    if (annHost) {
      const tilesHtml = Object.values(s.annunciators).map((t) => {
        const cls = `sim-tile sev-${t.severity}${t.active ? ' active' : ''}${t.active && !t.acknowledged ? ' flashing' : ''}`;
        return `<div class="${cls}" title="${escapeHtml(t.label)}">${escapeHtml(t.label)}</div>`;
      }).join('');
      setTrustedHtml(annHost, trustedHtml(tilesHtml, 'ControlRoomApp annunciators: escaped static labels'));
    }

    // Live SVG schematic
    const schemHost = this.root.querySelector<HTMLElement>('#simSchematicHost');
    if (schemHost) {
      setTrustedHtml(schemHost, trustedHtml(renderPlantSchematicSvg(s), 'ControlRoomApp SVG schematic: numeric & escaped'));
    }

    // 4 digital gauges
    const gaugesHost = this.root.querySelector<HTMLElement>('#simGauges');
    if (gaugesHost) {
      const pwrCls = s.thermalPowerPct > 103 ? 'crit' : s.thermalPowerPct > 101 ? 'warn' : '';
      const rcsCls = s.rcsTavgF > 590 || s.rcsPressurePsia > 2380 || s.rcsPressurePsia < 1900 ? 'crit'
        : s.rcsTavgF > 584 || s.rcsPressurePsia > 2330 ? 'warn' : '';
      const sgCls = s.sgLevelPct < 24 || s.sgLevelPct > 84 ? 'crit'
        : s.sgLevelPct < 32 || s.sgLevelPct > 76 ? 'warn' : '';
      const vacCls = s.offsitePower && !s.scrammed && s.condenserVacuumInHg < 22.5 ? 'crit'
        : s.offsitePower && !s.scrammed && s.condenserVacuumInHg < 24.8 ? 'warn' : '';
      const gaugesHtml = `
        <div class="sim-gauge">
          <div class="sim-gauge-label">Core Power / Output</div>
          <div class="sim-gauge-val ${pwrCls}">${s.thermalPowerPct.toFixed(1)}%</div>
          <div class="sim-gauge-sub">${s.electricMwe.toLocaleString()} MWe · Rods ${Math.round(s.rodPositionPct)}%</div>
        </div>
        <div class="sim-gauge">
          <div class="sim-gauge-label">RCS T-Avg / Pressure</div>
          <div class="sim-gauge-val ${rcsCls}">${s.rcsTavgF.toFixed(1)}°F</div>
          <div class="sim-gauge-sub">${Math.round(s.rcsPressurePsia)} psia · PZR ${Math.round(s.pzrLevelPct)}%</div>
        </div>
        <div class="sim-gauge">
          <div class="sim-gauge-label">Steam Gen Level</div>
          <div class="sim-gauge-val ${sgCls}">${Math.round(s.sgLevelPct)}%</div>
          <div class="sim-gauge-sub">FW ${s.feedwaterFlowPct.toFixed(0)}% · ADV ${s.advOpenPct}%</div>
        </div>
        <div class="sim-gauge">
          <div class="sim-gauge-label">Condenser / Intake</div>
          <div class="sim-gauge-val ${vacCls}">${s.condenserVacuumInHg.toFixed(1)} inHg</div>
          <div class="sim-gauge-sub">River ${s.riverIntakeTempF.toFixed(1)}°F · ${s.circPumpsRunning}/4 CW</div>
        </div>`;
      setTrustedHtml(gaugesHost, trustedHtml(gaugesHtml, 'ControlRoomApp digital gauges: numeric values only'));
    }

    // Shift log
    const logHost = this.root.querySelector<HTMLElement>('#simLog');
    if (logHost) {
      const logHtml = s.log.map((entry) => `
        <div class="sim-log-item sim-log-${entry.kind}">
          <span class="sim-log-time">${formatClock(entry.simSec)}</span>
          <span>${escapeHtml(entry.text)}</span>
        </div>`).join('');
      setTrustedHtml(logHost, trustedHtml(logHtml, 'ControlRoomApp shift log: all text escaped'));
    }

    // Control readouts & button states
    const setText = (sel: string, val: string) => {
      const el = this.root.querySelector(sel);
      if (el) el.textContent = val;
    };
    setText('#simXeBadge', `Xe-135: ${Math.round(s.xenonPct)}%`);
    setText('#simRodVal', s.scrammed ? '0% (SCRAMMED)' : `${Math.round(s.rodPositionPct)}% withdrawn`);
    setText('#simBoronVal', `${Math.round(s.boronPpm)} ppm`);
    setText('#simTurbineVal', `${Math.round(s.turbineTargetPct)}% setpoint (${s.electricMwe.toLocaleString()} MWe)`);
    setText('#simFwVal', `${Math.round(s.feedwaterTargetPct)}% Main · Total ${s.feedwaterFlowPct.toFixed(0)}%`);
    setText('#simAdvVal', `${s.advOpenPct}% open`);
    setText('#simCircVal', `${s.circPumpsRunning} / 4 running`);
    setText('#simAfwVal', `Train A: ${s.afwPumpA ? 'ON' : 'OFF'} · Train B: ${s.afwPumpB ? 'ON' : 'OFF'}`);
    setText('#simGridBadge', s.offsitePower ? '230 kV: ENERGIZED' : '230 kV: LOOP');
    setText('#simEdgVal', `EDG-A: ${s.edgA.toUpperCase()} · EDG-B: ${s.edgB.toUpperCase()}`);

    const turbSlider = this.root.querySelector<HTMLInputElement>('#simTurbineSlider');
    if (turbSlider) {
      turbSlider.disabled = s.scrammed;
      if (document.activeElement !== turbSlider) turbSlider.value = String(Math.round(s.turbineTargetPct));
    }
    const fwSlider = this.root.querySelector<HTMLInputElement>('#simFwSlider');
    if (fwSlider) {
      fwSlider.disabled = s.scrammed || !s.offsitePower;
      if (document.activeElement !== fwSlider) fwSlider.value = String(Math.round(s.feedwaterTargetPct));
    }
    const advSlider = this.root.querySelector<HTMLInputElement>('#simAdvSlider');
    if (advSlider && document.activeElement !== advSlider) {
      advSlider.value = String(s.advOpenPct);
    }

    const scramBtn = this.root.querySelector<HTMLButtonElement>('#simScramBtn');
    if (scramBtn) scramBtn.disabled = s.scrammed;

    const afwABtn = this.root.querySelector<HTMLButtonElement>('#simAfwABtn');
    if (afwABtn) {
      afwABtn.classList.toggle('sim-btn-active', s.afwPumpA);
      afwABtn.textContent = s.afwPumpA ? 'AFW-A: ON' : 'AFW-A: OFF';
    }
    const afwBBtn = this.root.querySelector<HTMLButtonElement>('#simAfwBBtn');
    if (afwBBtn) {
      afwBBtn.classList.toggle('sim-btn-active', s.afwPumpB);
      afwBBtn.textContent = s.afwPumpB ? 'AFW-B: ON' : 'AFW-B: OFF';
    }
    const edgBBtn = this.root.querySelector<HTMLButtonElement>('#simEdgBBtn');
    if (edgBBtn) {
      edgBBtn.disabled = s.edgB !== 'fault';
      edgBBtn.classList.toggle('sim-btn-danger', s.edgB === 'fault');
      edgBBtn.classList.toggle('sim-btn-green', s.edgB !== 'fault');
      edgBBtn.textContent = s.edgB === 'fault' ? '⚡ Reset & Tie EDG-B' : s.edgB === 'running' ? 'EDG-B Tied' : 'EDG-B Standby';
    }

    const receiptHost = this.root.querySelector<HTMLElement>('#simNrcReceipt');
    if (receiptHost && s.nrcNotification) {
      const cls = s.nrcNotification.accurate ? 'sim-nrc-receipt' : 'sim-nrc-receipt warn';
      setTrustedHtml(
        receiptHost,
        trustedHtml(
          `<div class="${cls}"><strong>Sent at ${formatClock(s.nrcNotification.simSec)}</strong> (${escapeHtml(s.nrcNotification.emergencyClass.toUpperCase())}): ${escapeHtml(s.nrcNotification.feedback)}</div>`,
          'ControlRoomApp NRC receipt: all values escaped',
        ),
      );
    }

    // Debrief overlay once shift ends
    if (s.phase !== 'running' && s.scorecard && !this.debriefRendered) {
      this.debriefRendered = true;
      this.stopLoop();
      saveBestScore(s.scenarioId, s.scorecard.grade, s.scorecard.totalScore);
      this.renderDebrief(s);
    }
  }

  private renderDebrief(s: ControlRoomState): void {
    const host = this.root.querySelector<HTMLElement>('#simDebriefHost');
    const card = s.scorecard;
    if (!host || !card) return;
    const spec = getScenarioSpec(s.scenarioId);
    const nextIdx = (CONTROL_ROOM_SCENARIOS.findIndex((x) => x.id === s.scenarioId) + 1) % CONTROL_ROOM_SCENARIOS.length;
    const nextSpec = CONTROL_ROOM_SCENARIOS[nextIdx]!;

    const pillar = (name: string, val: number) => `
      <div class="sim-pillar">
        <div class="sim-pillar-top"><span>${escapeHtml(name)}</span><span>${val} / 25</span></div>
        <div class="sim-bar"><div class="sim-bar-fill" style="width:${Math.round((val / 25) * 100)}%"></div></div>
      </div>`;

    const takeaways = card.takeaways.map((t) => `<li>${escapeHtml(t)}</li>`).join('');
    const html = `
      <div class="sim-overlay" role="dialog" aria-modal="true" aria-label="Shift Debrief">
        <div class="sim-debrief">
          <div class="sim-debrief-head">
            <div class="sim-grade-box">
              <span class="sim-grade-letter">${escapeHtml(card.grade)}</span>
              <span class="sim-grade-pts">${card.totalScore}/100</span>
            </div>
            <div>
              <p class="sim-eyebrow">${escapeHtml(spec.title)} · Shift Debrief</p>
              <h2 style="margin:0 0 4px;font-size:20px">${escapeHtml(card.headline)}</h2>
              ${s.failReason ? `<p style="margin:0;color:#fca5a5;font-size:13px">${escapeHtml(s.failReason)}</p>` : ''}
            </div>
          </div>

          <div class="sim-pillars">
            ${pillar('Reactor Safety & Defense-in-Depth', card.reactorSafety)}
            ${pillar('Tech Spec & Safety Culture', card.techSpecCompliance)}
            ${pillar('NRC 10 CFR 50.72 Reporting', card.nrcReporting)}
            ${pillar('Plant Control & Stability', card.plantControl)}
          </div>

          ${takeaways ? `<div><strong style="font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:#93a4b8">Key Shift Takeaways</strong><ul class="sim-obj-list">${takeaways}</ul></div>` : ''}

          <div class="sim-realworld">
            <strong>How this compares to real nuclear plant operations:</strong><br>
            ${escapeHtml(spec.realWorldNote)}
          </div>

          <div class="sim-debrief-actions">
            <button type="button" class="sim-btn" id="simDebriefHub">Back to Sim Hub</button>
            <button type="button" class="sim-btn" id="simDebriefReplay">Replay Shift</button>
            <button type="button" class="sim-btn sim-btn-primary" id="simDebriefNext">Next: ${escapeHtml(nextSpec.title)} →</button>
          </div>
        </div>
      </div>`;

    setTrustedHtml(host, trustedHtml(html, 'ControlRoomApp debrief modal: all dynamic values escaped'));
    const overlay = host.querySelector<HTMLElement>('.sim-overlay');
    if (overlay) declareOverlay(overlay, { reload: 'safe' });
    host.querySelector('#simDebriefHub')?.addEventListener('click', () => this.renderHub());
    host.querySelector('#simDebriefReplay')?.addEventListener('click', () => this.startScenario(s.scenarioId));
    host.querySelector('#simDebriefNext')?.addEventListener('click', () => this.startScenario(nextSpec.id));
  }
}

const mount = document.getElementById('simApp');
if (mount) {
  new ControlRoomApp(mount);
}
