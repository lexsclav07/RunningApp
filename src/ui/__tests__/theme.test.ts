import { describe, expect, it } from '@jest/globals';

import { palettes } from '../theme';

/** WCAG contrast of two #RRGGBB colours. */
function contrast(a: string, b: string): number {
  const [x, y] = [a, b].map((hex) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  });
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe('palettes', () => {
  it.each(['light', 'dark'] as const)('%s: small ahead and behind text is readable on a card', (mode) => {
    const p = palettes[mode];
    expect(contrast(p.aheadText, p.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(p.behindText, p.surface)).toBeGreaterThanOrEqual(4.5);
  });
});
