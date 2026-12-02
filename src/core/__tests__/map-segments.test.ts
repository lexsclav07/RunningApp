/** @jest-environment node */
import { describe, expect, it } from '@jest/globals';

import { advantageSegments } from '../map-segments';

const line = Array.from({ length: 11 }, (_, i) => ({ lat: 51.5 + i * 0.001, lon: -0.13, d: i * 100 }));

describe('advantageSegments', () => {
  it('splits the route where the runner moves from behind to ahead, sharing boundary points', () => {
    const series = [
      { d: 0, advantage: -10 },
      { d: 400, advantage: -10 },
      { d: 700, advantage: 10 }, // the 500–600 m stretch averages 0 s: even
      { d: 1000, advantage: 10 },
    ];
    const segs = advantageSegments(line, series);
    expect(segs.map((s) => s.side)).toEqual(['behind', 'even', 'ahead']);
    // contiguous: each segment starts where the previous ended
    for (let i = 1; i < segs.length; i++) expect(segs[i].coords[0]).toEqual(segs[i - 1].coords[segs[i - 1].coords.length - 1]);
    // every route point is drawn
    expect(segs.reduce((n, s) => n + s.coords.length, 0) - (segs.length - 1)).toBe(line.length);
  });

  it('is a single even stretch without comparison data', () => {
    const segs = advantageSegments(line, []);
    expect(segs).toHaveLength(1);
    expect(segs[0]).toMatchObject({ side: 'even' });
    expect(segs[0].coords).toHaveLength(11);
  });

  it('uses the on-target band so tiny differences read as even', () => {
    expect(advantageSegments(line, [{ d: 0, advantage: 1.5 }, { d: 1000, advantage: -1.5 }]).map((s) => s.side)).toEqual(['even']);
  });

  it('needs at least two points', () => {
    expect(advantageSegments(line.slice(0, 1), [])).toEqual([]);
  });
});
