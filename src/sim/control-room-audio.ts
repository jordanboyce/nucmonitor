/**
 * Minimal Web Audio API synthesizer for indie nuclear control room cues:
 * subtle tactile relay clicks, annunciator alarm chimes, SCRAM klaxon pulse,
 * and NRC Operations Center phone chime. Zero audio assets required; fails
 * silently when muted or when AudioContext is unavailable.
 */

export class ControlRoomAudio {
  private ctx: AudioContext | null = null;
  private muted = false;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctor = window.AudioContext
        ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      try {
        this.ctx = new Ctor();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private tone(freq: number, durationSec: number, type: OscillatorType, gainPeak: number, delaySec = 0): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  /** Tactile control switch / rod step click. */
  public click(): void {
    this.tone(520, 0.045, 'triangle', 0.045);
  }

  /** Heavy electrical breaker close (EDG-B tie / AFW pump). */
  public breaker(): void {
    this.tone(180, 0.09, 'sawtooth', 0.06);
    this.tone(360, 0.07, 'triangle', 0.05, 0.05);
  }

  /** Control room annunciator two-tone alert chime. */
  public annunciator(critical = false): void {
    if (critical) {
      this.tone(780, 0.14, 'square', 0.05);
      this.tone(580, 0.16, 'square', 0.05, 0.15);
    } else {
      this.tone(660, 0.12, 'sine', 0.045);
    }
  }

  /** Reactor Trip (SCRAM) triple-pulse klaxon cue. */
  public scram(): void {
    this.tone(440, 0.18, 'sawtooth', 0.07, 0);
    this.tone(330, 0.22, 'sawtooth', 0.07, 0.2);
    this.tone(440, 0.24, 'sawtooth', 0.06, 0.44);
  }

  /** NRC Operations Center acknowledgment chime. */
  public nrcChime(): void {
    this.tone(523.25, 0.12, 'sine', 0.05, 0);
    this.tone(659.25, 0.14, 'sine', 0.05, 0.11);
    this.tone(783.99, 0.2, 'sine', 0.05, 0.22);
  }
}
