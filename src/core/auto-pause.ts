/** Below this reported speed (m/s, ≈ 2.5 km/h) the runner may be stopping; walking is ~1.3 m/s. */
export const AUTO_PAUSE_STOP_SPEED = 0.7;
/** Seconds of consecutive slow fixes before the clock auto-pauses. */
export const AUTO_PAUSE_CONFIRM_SEC = 2;
/** At or above this speed (m/s) an auto-paused run resumes (hysteresis against GPS speed jitter). */
export const AUTO_PAUSE_RESUME_SPEED = 1.2;
/**
 * Consecutive fixes at ≥ AUTO_PAUSE_STOP_SPEED that also resume it: a slow walk (a steep climb after a
 * stop) is below AUTO_PAUSE_RESUME_SPEED; one or two such fixes can be Doppler jitter while standing.
 */
export const AUTO_PAUSE_WALK_FIXES = 3;

export type AutoPauseTransition = 'paused' | 'resumed' | null;

/**
 * Detects stops (traffic lights, crossings) from the GPS Doppler speed of active fixes and accounts the
 * stopped time so the run clock can leave it out. The clock pauses from the fix that confirms a stop
 * (≈ 2 s after slowing) and resumes from the last stopped fix when the runner moves again: one fix at
 * ≥ AUTO_PAUSE_RESUME_SPEED, or AUTO_PAUSE_WALK_FIXES in a row at ≥ AUTO_PAUSE_STOP_SPEED (walking), so
 * run time never goes backwards and the confirmation and walking seconds still count. Fixes without a
 * speed change nothing.
 * Deterministic: the same fixes give the same spans, so replays reproduce live runs exactly.
 */
export class AutoPause {
  private state: 'moving' | 'pending' | 'stopped' = 'moving';
  private pendingSince: number | null = null;
  private stoppedAt: number | null = null;
  /** While stopped: walking fixes in a row, and the last fix before them (where the stop would end). */
  private walkFixes = 0;
  private walkFrom: number | null = null;
  private lastFixT: number | null = null;
  private readonly spans: { start: number; end: number }[] = [];

  /** Whether the clock is auto-paused now. */
  get paused(): boolean {
    return this.state === 'stopped';
  }

  /** Feeds one active fix (in time order). Returns the transition it caused, if any. */
  observe(t: number, speed: number | null): AutoPauseTransition {
    const prevT = this.lastFixT;
    this.lastFixT = t;
    if (speed === null || !(speed >= 0)) return null; // no usable Doppler speed: keep the state
    switch (this.state) {
      case 'moving':
        if (speed < AUTO_PAUSE_STOP_SPEED) {
          this.state = 'pending';
          this.pendingSince = t;
        }
        return null;
      case 'pending':
        if (speed >= AUTO_PAUSE_STOP_SPEED) {
          this.state = 'moving';
          this.pendingSince = null;
          return null;
        }
        if ((t - (this.pendingSince as number)) / 1000 >= AUTO_PAUSE_CONFIRM_SEC) {
          this.state = 'stopped';
          this.stoppedAt = t;
          return 'paused';
        }
        return null;
      case 'stopped': {
        // the stop ends at the last stopped fix; the interval from it (setting off) counts as running
        const lastStopped = Math.max(this.stoppedAt as number, prevT ?? (this.stoppedAt as number));
        if (speed < AUTO_PAUSE_STOP_SPEED) {
          this.walkFixes = 0;
          this.walkFrom = null;
          return null;
        }
        if (this.walkFixes === 0) this.walkFrom = lastStopped;
        this.walkFixes++;
        if (speed < AUTO_PAUSE_RESUME_SPEED && this.walkFixes < AUTO_PAUSE_WALK_FIXES) return null;
        this.close(this.walkFrom as number);
        return 'resumed';
      }
    }
  }

  /** Ends any detection at `t` (a manual pause or the finish); a stop in progress is closed there. */
  interrupt(t: number): void {
    if (this.state === 'stopped') this.close(Math.max(this.stoppedAt as number, t));
    this.state = 'moving';
    this.pendingSince = null;
  }

  /** Auto-paused milliseconds between the start and epoch ms `t`. */
  pausedMsAt(t: number): number {
    let ms = 0;
    for (const s of this.spans) if (s.start < t) ms += Math.min(t, s.end) - s.start;
    if (this.state === 'stopped' && this.stoppedAt !== null && t > this.stoppedAt) ms += t - this.stoppedAt;
    return ms;
  }

  /** Closed auto-pause spans (epoch ms). */
  spansUntil(t: number): { start: number; end: number }[] {
    const out = this.spans.map((s) => ({ ...s }));
    if (this.state === 'stopped' && this.stoppedAt !== null) out.push({ start: this.stoppedAt, end: Math.max(this.stoppedAt, t) });
    return out;
  }

  private close(end: number): void {
    const start = this.stoppedAt as number;
    this.spans.push({ start, end });
    this.stoppedAt = null;
    this.pendingSince = null;
    this.walkFixes = 0;
    this.walkFrom = null;
    this.state = 'moving';
  }
}
