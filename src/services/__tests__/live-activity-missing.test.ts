import { describe, expect, it, jest } from '@jest/globals';

import type { LiveActivityPayload } from '@/core';

import { liveActivityService } from '../live-activity.ios';

// Expo Go has no ExpoWidgets module: loading the widget there throws
jest.mock('@/widgets/RunActivity', () => {
  throw new Error("Cannot find native module 'ExpoWidgets'");
});

const payload = { routeName: 'River loop', pausedAtMs: null } as LiveActivityPayload;

describe('liveActivityService without the Live Activity module (Expo Go)', () => {
  it('the app still loads, and a run goes on without a Live Activity', () => {
    expect(() => {
      liveActivityService.start(payload);
      liveActivityService.update(payload);
      liveActivityService.end(payload);
      liveActivityService.end(null);
    }).not.toThrow();
  });
});
