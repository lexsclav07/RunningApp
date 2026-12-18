import { describe, expect, it, jest } from '@jest/globals';

import type { LiveActivityPayload } from '@/core';

import { liveActivityService } from '../live-activity.ios';

const mockActivity = { update: jest.fn((..._args: unknown[]) => Promise.resolve()), end: jest.fn((..._args: unknown[]) => Promise.resolve()) };
jest.mock('@/widgets/RunActivity', () => ({ __esModule: true, default: { getInstances: () => [], start: () => mockActivity } }));

const payload = { routeName: 'River loop', pausedAtMs: 1_800_000_125_000 } as LiveActivityPayload;

describe('liveActivityService (iOS)', () => {
  it('a finished run leaves its final state on the Lock Screen for a while', () => {
    liveActivityService.start(payload);
    liveActivityService.end(payload);
    expect(mockActivity.end).toHaveBeenLastCalledWith('default', payload);
  });

  it('a discarded run is taken off the Lock Screen at once, not left counting', () => {
    liveActivityService.start(payload);
    liveActivityService.end(null);
    expect(mockActivity.end).toHaveBeenLastCalledWith('immediate', undefined);
  });
});
