import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import * as Speech from 'expo-speech';

import type { Cue } from '@/core';
import { DEFAULT_SETTINGS } from '@/data';

import { cueToGive, feedbackService } from '../feedback';

jest.mock('expo-speech', () => ({ speak: jest.fn() }));
jest.mock('expo-haptics', () => ({
  notificationAsync: jest.fn(),
  impactAsync: jest.fn(),
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
  ImpactFeedbackStyle: { Medium: 'medium', Light: 'light' },
}));

const speak = jest.mocked(Speech.speak);
const cue = (kind: Cue['kind'], text: string): Cue => ({ kind, text, haptic: 'light' });

beforeEach(() => {
  speak.mockClear();
});

describe('feedbackService', () => {
  it('speaks at the normal rate, in the audio session the system manages for speech', () => {
    feedbackService.play([cue('checkpoint', '500 metres. 4 seconds ahead.')], DEFAULT_SETTINGS);
    feedbackService.countdown(3, DEFAULT_SETTINGS);
    feedbackService.countdown(0, DEFAULT_SETTINGS);
    expect(speak.mock.calls.map(([text]) => text)).toEqual(['500 metres. 4 seconds ahead.', '3', 'Go']);
    for (const [, options] of speak.mock.calls) {
      expect(options?.rate ?? 1).toBe(1); // expo-speech's 1 is iOS's normal rate
      expect(options?.useApplicationAudioSession).toBe(false);
    }
  });

  it('says the route is complete when a hill best comes with it (a route that ends on its climb)', () => {
    const finish = cue('routeComplete', 'Route complete in 10 minutes 7 seconds. 1 minute ahead. New best on this route.');
    feedbackService.play([finish, cue('climbBest', 'Best on this hill. 2 minutes 11 seconds, 9 seconds faster.')], DEFAULT_SETTINGS);
    expect(speak.mock.calls.map(([text]) => text)).toEqual([finish.text]);
  });

  it('is silent with spoken cues off', () => {
    feedbackService.play([cue('checkpoint', '500 metres.')], { ...DEFAULT_SETTINGS, audioCues: false });
    expect(speak).not.toHaveBeenCalled();
  });
});

describe('cueToGive', () => {
  it('gives route complete and the warnings Settings promises over the rest, else the latest', () => {
    expect(cueToGive([cue('gpsLost', 'GPS signal lost.'), cue('targetAtRisk', 'Target at risk.')])?.kind).toBe('gpsLost');
    expect(cueToGive([cue('offRoute', 'Off route.'), cue('targetAtRisk', 'Target at risk.')])?.kind).toBe('offRoute');
    expect(cueToGive([cue('checkpoint', '500 metres.'), cue('statusChange', 'Now 6 seconds ahead.')])?.kind).toBe('statusChange');
    // Settings: "…and so are Paused and Resumed when auto-pause stops the clock"
    expect(cueToGive([cue('autoResumed', 'Resumed.'), cue('hillAhead', 'Hill ahead.')])?.text).toBe('Resumed.');
    expect(cueToGive([cue('autoPaused', 'Paused.'), cue('checkpoint', '500 metres.')])?.text).toBe('Paused.');
    expect(cueToGive([cue('autoPaused', 'Paused.'), cue('gpsLost', 'GPS signal lost.')])?.kind).toBe('gpsLost');
    expect(cueToGive([])).toBeUndefined();
  });
});
