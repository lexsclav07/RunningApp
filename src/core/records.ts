/** Distances (m) whose fastest times are kept as personal records: 1 km, 5 km, 10 km, half and full marathon. */
export const RECORD_DISTANCES: readonly number[] = [1000, 5000, 10000, 21097.5, 42195];

/** The fastest time (s) a run covered `distance` (m) in, anywhere within it. */
export interface Effort {
  distance: number;
  sec: number;
}

/**
 * Best efforts: for each distance, the shortest run time between any two points of the run that far
 * apart. `d` is cumulative distance (m) and `t` run time (s) per sample, both non-decreasing (pauses are
 * already out of run time). The start of each window is interpolated, so the result doesn't depend on
 * where the fixes fell. Distances longer than the run are left out.
 */
export function bestEfforts(d: readonly number[], t: readonly number[], distances: readonly number[] = RECORD_DISTANCES): Effort[] {
  const n = Math.min(d.length, t.length);
  const out: Effort[] = [];
  if (n < 2) return out;
  for (const D of distances) {
    if (!(D > 0) || d[n - 1] - d[0] < D) continue;
    let best = Infinity;
    let i = 0;
    for (let j = 1; j < n; j++) {
      const target = d[j] - D; // where a window ending at j starts
      if (target < d[0]) continue;
      while (i + 1 < j && d[i + 1] <= target) i++;
      const span = d[i + 1] - d[i];
      const start = span > 0 ? t[i] + ((target - d[i]) / span) * (t[i + 1] - t[i]) : t[i];
      best = Math.min(best, t[j] - start);
    }
    if (Number.isFinite(best)) out.push({ distance: D, sec: Math.max(0, best) });
  }
  return out;
}

/** Tracks whole-kilometre crossings as samples arrive, interpolating the run time at each. */
export class KmSplitTracker {
  private readonly times: number[] = [];
  private prevD: number | null = null;
  private prevT: number | null = null;

  constructor(private readonly every = 1000) {}

  /** Adds a sample (cumulative distance m, run time s); returns the number of new crossings. */
  push(d: number, t: number): number {
    let crossed = 0;
    if (this.prevD !== null && this.prevT !== null && d > this.prevD) {
      for (let mark = (this.times.length + 1) * this.every; mark <= d; mark += this.every) {
        this.times.push(this.prevT + ((mark - this.prevD) / (d - this.prevD)) * (t - this.prevT));
        crossed++;
      }
    }
    if (this.prevD === null || d >= this.prevD) {
      this.prevD = d;
      this.prevT = t;
    }
    return crossed;
  }

  /** Time (s) of each whole kilometre on its own (the split), in order. */
  splits(): number[] {
    return this.times.map((x, i) => x - (i > 0 ? this.times[i - 1] : 0));
  }

  /** The latest kilometre and its split; null before the first. */
  last(): { km: number; splitSec: number } | null {
    const n = this.times.length;
    return n === 0 ? null : { km: n, splitSec: this.times[n - 1] - (n > 1 ? this.times[n - 2] : 0) };
  }
}

/** One run as the records need it. */
export interface RecordRun {
  id: string;
  startedAt: number;
  distance: number;
  efforts: readonly Effort[];
}

export interface PersonalRecords {
  /** Fastest time per record distance (only distances someone has run), in RECORD_DISTANCES order. */
  fastest: { distance: number; sec: number; runId: string; startedAt: number }[];
  longest: { distance: number; runId: string; startedAt: number } | null;
}

/** Fastest effort per distance and the longest run; ties go to the earlier run. */
export function personalRecords(runs: readonly RecordRun[]): PersonalRecords {
  const ordered = [...runs].sort((a, b) => a.startedAt - b.startedAt);
  const fastest = new Map<number, PersonalRecords['fastest'][number]>();
  let longest: PersonalRecords['longest'] = null;
  for (const r of ordered) {
    for (const e of r.efforts) {
      const cur = fastest.get(e.distance);
      if (!cur || e.sec < cur.sec) fastest.set(e.distance, { distance: e.distance, sec: e.sec, runId: r.id, startedAt: r.startedAt });
    }
    if (Number.isFinite(r.distance) && r.distance > 0 && (!longest || r.distance > longest.distance)) {
      longest = { distance: r.distance, runId: r.id, startedAt: r.startedAt };
    }
  }
  const order = (x: number) => (RECORD_DISTANCES.indexOf(x) === -1 ? Infinity : RECORD_DISTANCES.indexOf(x));
  return { fastest: [...fastest.values()].sort((a, b) => order(a.distance) - order(b.distance) || a.distance - b.distance), longest };
}

/** Which records `run` set against the runs before it (a first run sets every record it has). */
export function recordsSetBy(run: RecordRun, others: readonly RecordRun[]): { distances: number[]; longest: boolean } {
  const before = personalRecords(others.filter((o) => o.id !== run.id && o.startedAt < run.startedAt));
  const distances = run.efforts
    .filter((e) => {
      const prev = before.fastest.find((f) => f.distance === e.distance);
      return !prev || e.sec < prev.sec;
    })
    .map((e) => e.distance);
  const longest = run.distance > 0 && (!before.longest || run.distance > before.longest.distance);
  return { distances, longest };
}
