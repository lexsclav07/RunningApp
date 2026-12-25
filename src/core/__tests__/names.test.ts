import { describe, expect, it } from '@jest/globals';

import { cleanName, possessive, ROUTE_NAME_MAX, SENDER_MAX, shortName } from '../names';

describe('cleanName', () => {
  it('removes bidi controls and trims', () => {
    expect(cleanName('  Sam‮  ', 20)).toBe('Sam');
    expect(cleanName('⁦Sam⁩ ‪Lee‬', 20)).toBe('Sam Lee');
  });

  it('removes zero-width and control characters, and collapses spaces', () => {
    expect(cleanName('A​l\u0000ex  Smith', 20)).toBe('Alex Smith');
    expect(cleanName('﻿Sam‏\u0085\u009F', 20)).toBe('Sam');
    expect(cleanName('Alex\tSmith\n', 20)).toBe('Alex Smith');
  });

  it('cuts to the limit in code points, never splitting a surrogate pair', () => {
    expect(cleanName('x'.repeat(10_000), 20)).toHaveLength(20);
    expect(cleanName('😀'.repeat(30), 20)).toBe('😀'.repeat(20));
    // the cut never leaves a trailing space
    expect(cleanName('Alexandra Montgomery-Smith', 10)).toBe('Alexandra');
  });

  it('normalises to NFC', () => {
    expect(cleanName('José', 20)).toBe('José');
  });

  it('can come out empty, for the caller to replace', () => {
    expect(cleanName(' ​‮ ', 20)).toBe('');
  });

  it('has the file limits', () => {
    expect(SENDER_MAX).toBe(20);
    expect(ROUTE_NAME_MAX).toBe(60);
  });
});

describe('possessive', () => {
  it('always adds ’s, with the typographic apostrophe', () => {
    expect(possessive('Sam')).toBe('Sam’s');
    expect(possessive('James')).toBe('James’s');
  });
});

describe('shortName', () => {
  it('is the first word when it fits', () => {
    expect(shortName('Alexandra Smith', 12)).toBe('Alexandra');
    expect(shortName('Sam', 12)).toBe('Sam');
  });

  it('is cut with an ellipsis when the first word is too long', () => {
    expect(shortName('Bartholomew-Jones', 8)).toBe('Barthol…');
    expect(shortName('😀'.repeat(10), 4)).toBe('😀😀😀…');
  });
});
