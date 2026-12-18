import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';

import type { Cue, CueHaptic, CueKind } from '@/core';
import type { Settings } from '@/data';

export type TapKind = 'start' | 'pause' | 'resume' | 'finish';

function haptic(kind: CueHaptic | TapKind): void {
  const run = () => {
    switch (kind) {
      case 'success':
      case 'finish':
        return Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      case 'warning':
        return Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      case 'start':
      case 'resume':
        return Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      case 'pause':
      case 'light':
        return Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      case 'none':
        return undefined;
    }
  };
  // haptics are unavailable in the background or on some devices; never let feedback break a run
  Promise.resolve(run()).catch(() => undefined);
}

/**
 * Cues Settings promises are always given, most important first: route complete, the warnings, and auto-pause
 * stopping or restarting the clock ("Paused." / "Resumed.").
 */
const ALWAYS_GIVEN: readonly CueKind[] = ['routeComplete', 'offRoute', 'gpsLost', 'autoPaused', 'autoResumed'];

/** The one cue to give when several arrive together: route complete or a warning, else the latest. */
export function cueToGive(cues: readonly Cue[]): Cue | undefined {
  for (const kind of ALWAYS_GIVEN) {
    const cue = cues.find((c) => c.kind === kind);
    if (cue) return cue;
  }
  return cues[cues.length - 1];
}

/**
 * The normal speech rate (expo-speech's default, iOS's own), in a separate audio session that the system
 * manages, mixing the speech with other audio and ducking it. The app's own session is the default
 * soloAmbient, which the lock and the Silent switch silence. Still to check on an iPhone: locked, Silent on.
 */
const SPEECH: Speech.SpeechOptions = { useApplicationAudioSession: false };

/**
 * Audio and haptic cues. iOS plays no haptics while the app is in the background, so spoken cues are what
 * reach a runner with the phone in a pocket. When several cues arrive together only one is given (cueToGive).
 */
export const feedbackService = {
  play(cues: Cue[], settings: Settings): void {
    const cue = cueToGive(cues);
    if (!cue) return;
    if (settings.haptics) haptic(cue.haptic);
    if (settings.audioCues) Speech.speak(cue.text, SPEECH);
  },
  tap(kind: TapKind, settings: Settings): void {
    if (settings.haptics) haptic(kind);
  },
  /** One countdown step before a run: "3", "2", "1" (light taps), then "Go" (success) at 0. */
  countdown(remaining: number, settings: Settings): void {
    if (settings.haptics) haptic(remaining > 0 ? 'light' : 'success');
    if (settings.audioCues) Speech.speak(remaining > 0 ? String(remaining) : 'Go', SPEECH);
  },
};
