/** @jest-environment node */
import { describe, expect, it } from '@jest/globals';
import { PASS_GAP_SEC, PassDetector } from '../passing';

describe('PassDetector', () => {
  it('reports the runner dropping behind, and getting back ahead', () => {
    const p = new PassDetector();
    expect(p.update(5, true, 100)).toBeNull(); // the first side is not a pass
    expect(p.update(-5, true, 130)).toEqual({ side: 'behind', runSec: 130 });
    expect(p.update(-6, true, 131)).toBeNull();
    expect(p.update(4, true, 160)).toEqual({ side: 'ahead', runSec: 160 });
  });

  it('ignores the on-target band (±2 s)', () => {
    const p = new PassDetector();
    expect(p.update(1.9, true, 1)).toBeNull();
    expect(p.update(-5, true, 2)).toBeNull(); // the first decided side
    expect(p.update(1.9, true, 20)).toBeNull();
    expect(p.update(0, true, 21)).toBeNull();
    expect(p.update(-3, true, 22)).toBeNull(); // still behind
    expect(p.update(-1.9, true, 23)).toBeNull();
    expect(p.update(2, true, 24)).toEqual({ side: 'ahead', runSec: 24 });
  });

  it('reports at most one pass per 10 s, still following the side in between', () => {
    expect(PASS_GAP_SEC).toBe(10);
    const soon = new PassDetector();
    soon.update(5, true, 90);
    expect(soon.update(-5, true, 100)).not.toBeNull();
    expect(soon.update(5, true, 109)).toBeNull();
    expect(soon.update(5, true, 115)).toBeNull(); // already noted as ahead
    expect(soon.update(-5, true, 116)).toEqual({ side: 'behind', runSec: 116 });

    const later = new PassDetector();
    later.update(5, true, 90);
    expect(later.update(-5, true, 100)).not.toBeNull();
    expect(later.update(5, true, 110)).toEqual({ side: 'ahead', runSec: 110 });
  });

  it('ignores missing and unreliable readings', () => {
    const p = new PassDetector();
    expect(p.update(null, true, 1)).toBeNull();
    expect(p.update(-5, false, 2)).toBeNull();
    expect(p.update(5, true, 3)).toBeNull(); // the first side: the unreliable one didn't count
    expect(p.update(-5, false, 30)).toBeNull();
    expect(p.update(null, false, 31)).toBeNull();
    expect(p.update(5, true, 32)).toBeNull();
    expect(p.update(-5, true, 33)).toEqual({ side: 'behind', runSec: 33 });
  });

  it('starts afresh after a reset', () => {
    const p = new PassDetector();
    p.update(5, true, 100);
    p.update(-5, true, 120);
    p.reset();
    expect(p.update(5, true, 121)).toBeNull();
    expect(p.update(-5, true, 122)).toEqual({ side: 'behind', runSec: 122 }); // no wait left over from before
  });
});
