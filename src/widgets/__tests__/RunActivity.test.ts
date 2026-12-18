import { describe, expect, it, jest } from '@jest/globals';
import * as modifiers from '@expo/ui/swift-ui/modifiers';

import type { LiveActivityPayload } from '@/core';

import RunActivity from '../RunActivity';

// the widget is compiled to source text that the widget extension evaluates with SwiftUI's views and
// modifiers as globals; this evaluates it the same way, with views as plain { type, props } elements
jest.mock('expo-widgets', () => ({ createLiveActivity: (_name: string, layout: string) => layout }));

interface El {
  type: string;
  props: { modifiers?: { $type: string; [k: string]: unknown }[]; children?: unknown };
}

function render(p: LiveActivityPayload): Record<string, El> {
  const source = RunActivity as unknown as string;
  const el = (type: string, props: El['props']): El => ({ type, props });
  const views = Object.fromEntries(['HStack', 'VStack', 'Image', 'Rectangle', 'Spacer', 'Text'].map((v) => [v, v]));
  const globals: Record<string, unknown> = { ...modifiers, ...views, _jsx: el, _jsxs: el };
  const names = Object.keys(globals).filter((k) => /^[A-Za-z_$][\w$]*$/.test(k));
  const layout = new Function(...names, `return (${source});`)(...names.map((k) => globals[k]));
  return layout(p, { isLuminanceReduced: false, colorScheme: 'light' });
}

const payload: LiveActivityPayload = {
  routeName: 'River loop',
  startedAtMs: 1_800_000_000_000,
  pausedAtMs: null,
  runSec: 125,
  paceText: '5:12',
  deltaText: '+0:08',
  deltaSec: 8,
  status: 'ahead',
  comparisonLabel: 'GHOST',
  barFraction: 0.4,
  distanceText: '0.42 km',
};

describe('RunActivity', () => {
  it('draws its white text on a black Lock Screen card, which iOS would make white in Light Mode', () => {
    const banner = render(payload).banner;
    expect(banner.type).toBe('VStack');
    expect(banner.props.modifiers).toContainEqual({ $type: 'activityBackgroundTint', color: '#000000' });
  });
});
