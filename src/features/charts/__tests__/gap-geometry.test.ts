import { describe, expect, it } from '@jest/globals';

import type { GapPoint } from '@/core';

import { gapGeometry, kmTicks, scaleLabel, steady } from '../gap-geometry';

const inset = { top: 10, right: 20, bottom: 30, left: 5 };
const box = { width: 325, height: 240, inset };
const NUM = /-?\d+(?:\.\d+)?/g;

/** Points sampled along a path made of M, L, C and Z commands. */
function trace(d: string, perCurve = 12): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  let at = { x: 0, y: 0 };
  for (const [, cmd, args] of d.matchAll(/([MLCZ])([^MLCZ]*)/g)) {
    const n = (args.match(NUM) ?? []).map(Number);
    if (cmd === 'C') {
      expect(n).toHaveLength(6);
      const p = [at, { x: n[0], y: n[1] }, { x: n[2], y: n[3] }, { x: n[4], y: n[5] }];
      for (let i = 1; i <= perCurve; i++) {
        const t = i / perCurve;
        const b = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
        out.push({ x: b.reduce((s, k, j) => s + k * p[j].x, 0), y: b.reduce((s, k, j) => s + k * p[j].y, 0) });
      }
      at = p[3];
    } else if (cmd !== 'Z') {
      expect(n).toHaveLength(2);
      at = { x: n[0], y: n[1] };
      out.push(at);
    }
  }
  return out;
}

const series = (...advantages: number[]): GapPoint[] => advantages.map((advantage, i) => ({ d: i * 100, advantage }));

describe('gapGeometry', () => {
  it('puts the ghost line in the middle of the inset area and ± scale at its edges', () => {
    const g = gapGeometry({ ...box, points: [], scale: 30, xMax: 1000 });
    expect(g.zeroY).toBe(110);
    expect(g.y(0)).toBe(110);
    expect(g.y(30)).toBe(10);
    expect(g.y(-30)).toBe(210);
    expect(g.y(15)).toBe(60);
    expect(g.x(0)).toBe(5);
    expect(g.x(500)).toBe(155);
    expect(g.x(1000)).toBe(305);
  });

  it('a tail carries the fill on at the level of the latest point, and leaves the line alone', () => {
    const o = { ...box, points: series(0, 10, 15), scale: 30, xMax: 200 };
    const plain = gapGeometry(o);
    const g = gapGeometry({ ...o, tail: 20 });
    expect(g.line).toBe(plain.line);
    expect(g.last).toEqual({ x: 305, y: 60 });
    expect(trace(g.area).slice(-3)).toEqual([{ x: 305, y: 60 }, { x: 325, y: 60 }, { x: 325, y: 110 }]);
    expect(trace(plain.area).slice(-1)).toEqual([{ x: 305, y: 110 }]);
  });

  it('clamps gaps beyond the scale and distances beyond the end', () => {
    const g = gapGeometry({ ...box, points: series(0, 900, 1200, -5000), scale: 600, xMax: 250 });
    expect(g.y(5 * 600)).toBe(10);
    expect(g.y(-5 * 600)).toBe(210);
    expect(g.x(9000)).toBe(305);
    expect(g.x(-10)).toBe(5);
    for (const p of trace(g.line)) {
      expect(p.y).toBeGreaterThanOrEqual(10 - 1e-9);
      expect(p.y).toBeLessThanOrEqual(210 + 1e-9);
      expect(p.x).toBeLessThanOrEqual(305 + 1e-9);
    }
    expect(g.last).toEqual({ x: 305, y: 210 });
  });

  it('uses the whole size without an inset', () => {
    const g = gapGeometry({ points: series(0, 10), width: 200, height: 100, scale: 10, xMax: 100 });
    expect(g.zeroY).toBe(50);
    expect(g.last).toEqual({ x: 200, y: 0 });
  });

  it('draws no line for an empty series or a single point', () => {
    const empty = gapGeometry({ ...box, points: [], scale: 10, xMax: 0 });
    expect(empty).toMatchObject({ line: '', area: '', last: null });
    const one = gapGeometry({ ...box, points: [{ d: 50, advantage: 5 }], scale: 10, xMax: 100 });
    expect(one).toMatchObject({ line: '', area: '', last: { x: 155, y: 60 } });
  });

  it('copes with standing still, tiny steps, steps backwards and bad values', () => {
    const points: GapPoint[] = [
      { d: 0, advantage: 0 },
      { d: 100, advantage: 4 },
      { d: 100, advantage: 1 },
      { d: 100, advantage: -6 },
      { d: 100.01, advantage: 8 },
      { d: 99.5, advantage: -6 },
      { d: 160, advantage: Number.NaN },
      { d: 200, advantage: -2 },
      { d: 200, advantage: -9 },
    ];
    const g = gapGeometry({ ...box, points, scale: 10, xMax: 200 });
    expect(g.line + g.area).not.toMatch(/NaN|Infinity|e/);
    const xs = trace(g.line).map((p) => p.x);
    for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThanOrEqual(xs[i - 1] - 1e-9);
    expect(g.last).toEqual({ x: 305, y: 200 });
  });

  it('copes with no distance covered, no size and no scale', () => {
    for (const o of [
      { ...box, scale: 10, xMax: 0 },
      { ...box, scale: 0, xMax: 100 },
      { ...box, width: 0, height: 0, scale: 10, xMax: 100 },
    ]) {
      const g = gapGeometry({ ...o, points: series(0, 5, -5) });
      expect(g.line + g.area).not.toMatch(/NaN|Infinity/);
      expect(Number.isFinite(g.last!.x) && Number.isFinite(g.last!.y)).toBe(true);
    }
  });

  it('puts you at the right edge, where "now" is, before any distance is covered', () => {
    const g = gapGeometry({ ...box, points: [{ d: 0, advantage: 0 }], scale: 10, xMax: 0 });
    expect(g.last).toEqual({ x: 305, y: 110 });
    const waiting = gapGeometry({ ...box, points: [{ d: 0, advantage: 0 }, { d: 0, advantage: -5 }], scale: 10, xMax: 0 });
    expect(waiting.last).toEqual({ x: 305, y: 160 });
  });

  it('drops straight down where you stood still', () => {
    const points = [
      { d: 0, advantage: 0 },
      { d: 100, advantage: 5 },
      { d: 100, advantage: -5 },
      { d: 200, advantage: -5 },
    ];
    const g = gapGeometry({ ...box, points, scale: 10, xMax: 200 });
    const at = trace(g.line).filter((p) => p.x === 155).map((p) => p.y);
    expect(at[0]).toBeCloseTo(60);
    expect(at[at.length - 1]).toBeCloseTo(160);
  });

  it.each([
    ['a plateau', [0, 10, 10, 0]],
    ['a peak and a dip', [0, 10, 5, 5.5]],
    ['a steep rise between gentle ones', [0, 0.2, 10, 10.2]],
  ])('smooths %s without leaving the range of each pair of points', (_, gaps) => {
    const g = gapGeometry({ ...box, points: series(...gaps), scale: 20, xMax: 300 });
    expect(g.line.match(/C/g)).toHaveLength(3);
    const drawn = trace(g.line, 40);
    for (let i = 0; i < 3; i++) {
      const ends = [g.y(gaps[i]), g.y(gaps[i + 1])];
      for (const p of drawn.slice(i * 40, (i + 1) * 40 + 1)) {
        // paths are rounded to 1/100 pt
        expect(p.y).toBeGreaterThanOrEqual(Math.min(...ends) - 0.02);
        expect(p.y).toBeLessThanOrEqual(Math.max(...ends) + 0.02);
      }
    }
  });

  it('passes through every point', () => {
    const points = series(0, 3, -2, 7, 7, 1, -9, -4);
    const g = gapGeometry({ ...box, points, scale: 10, xMax: 700 });
    const drawn = trace(g.line);
    for (const p of points) {
      expect(drawn.some((q) => Math.abs(q.x - g.x(p.d)) < 0.01 && Math.abs(q.y - g.y(p.advantage)) < 0.01)).toBe(true);
    }
  });

  describe('with room around its peaks', () => {
    const drawn = (points: GapPoint[], peakRoom?: number) =>
      trace(gapGeometry({ width: 300, height: 200, points, scale: 10, xMax: 300, peakRoom }).line, 1);

    it('drops the points that nick the highest and the lowest one, and nothing else', () => {
      const points = [[0, 0], [98.5, 5.9], [100, 6], [101.5, 5.95], [110, 5], [198, -5.9], [200, -6], [300, 1]].map(([d, advantage]) => ({ d, advantage }));
      expect(drawn(points)).toHaveLength(8);
      expect(drawn(points, 3)).toEqual([0, 2, 4, 6, 7].map((i) => ({ x: points[i].d, y: 100 - 10 * points[i].advantage })));
    });

    it('keeps the first and latest points, however close to a peak', () => {
      const points = [[0, 5], [1, 5.05], [2, 5.1], [150, 0], [298, -6], [299, -5.98], [300, -5.95]].map(([d, advantage]) => ({ d, advantage }));
      expect(drawn(points, 3).map((p) => p.x)).toEqual([0, 2, 150, 298, 300]);
    });

    it('keeps a straight drop where you stood still', () => {
      const points = [[0, 0], [200, 5], [200, 2], [200, -3], [200, -6], [300, -4]].map(([d, advantage]) => ({ d, advantage }));
      expect(drawn(points, 3)).toEqual(drawn(points));
    });

    it('copes with one or two points', () => {
      expect(drawn([{ d: 0, advantage: 1 }, { d: 1, advantage: 1 }], 3)).toHaveLength(2);
      expect(gapGeometry({ width: 300, height: 200, points: [{ d: 9, advantage: 1 }], scale: 10, xMax: 9, peakRoom: 3 }).last).toEqual({ x: 300, y: 90 });
    });
  });

  it('closes the area along the ghost line', () => {
    const g = gapGeometry({ ...box, points: series(4, 8, -3), scale: 10, xMax: 200 });
    expect(g.area).toMatch(/^M5 110L5 70C.*L305 110Z$/);
    expect(g.area).toContain(g.line.slice(1));
  });
});

describe('steady', () => {
  const gaps = (p: readonly GapPoint[]) => p.map((q) => q.advantage);

  it('evens out GPS wobble, keeping the first and latest gaps exactly', () => {
    const wobbly = series(5, 6, 5, 6, 5, 6, 5, 6, 5);
    const out = steady(wobbly);
    expect(out.map((p) => p.d)).toEqual(wobbly.map((p) => p.d));
    expect(out[0].advantage).toBe(5);
    expect(out[8].advantage).toBe(5);
    for (const a of gaps(out).slice(2, 7)) expect(Math.abs(a - 5.5)).toBeLessThan(0.1);
  });

  it('never moves a point by more than a second, so spikes and stops stay', () => {
    const points = series(0, 0, 40, 0, 0, 0, -30, -30, -30, -29);
    const out = gaps(steady(points));
    out.forEach((a, i) => expect(Math.abs(a - points[i].advantage)).toBeLessThanOrEqual(1));
    expect(out[2]).toBe(39);
  });

  it('leaves straight stretches and short series alone', () => {
    expect(gaps(steady(series(0, 2, 4, 6, 8)))).toEqual([0, 2, 4, 6, 8]);
    for (const s of [series(), series(3), series(3, 9)]) expect(steady(s)).toEqual(s);
  });
});

describe('scaleLabel', () => {
  it('reads in seconds below a minute and in minutes from there', () => {
    expect(scaleLabel(10)).toBe('10 s');
    expect(scaleLabel(30)).toBe('30 s');
    expect(scaleLabel(60)).toBe('1 min');
    expect(scaleLabel(600)).toBe('10 min');
  });
});

describe('kmTicks', () => {
  it('marks every kilometre while there is room', () => {
    expect(kmTicks(5020, 300)).toEqual([1000, 2000, 3000, 4000, 5000]);
    expect(kmTicks(1000, 300)).toEqual([1000]);
  });
  it('thins out on longer routes', () => {
    expect(kmTicks(21_097, 300)).toEqual([5000, 10_000, 15_000, 20_000]);
    expect(kmTicks(42_195, 300)).toEqual([5000, 10_000, 15_000, 20_000, 25_000, 30_000, 35_000, 40_000]);
  });
  it('has none under a kilometre or without a size', () => {
    expect(kmTicks(900, 300)).toEqual([]);
    expect(kmTicks(5000, 0)).toEqual([]);
    expect(kmTicks(0, 300)).toEqual([]);
  });
});
