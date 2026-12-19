import type { LiveActivity } from 'expo-widgets';

import type { LiveActivityPayload } from '@/core';

import type { LiveActivityBridge } from './live-activity';

export type { LiveActivityBridge } from './live-activity';

/**
 * ActivityKit via expo-widgets. Failures (Live Activities turned off in Settings, unsupported device)
 * are ignored: a run never depends on its Live Activity.
 */
let current: LiveActivity<LiveActivityPayload> | null = null;

type RunActivityWidget = (typeof import('@/widgets/RunActivity'))['default'];
let widget: RunActivityWidget | null | undefined;

/**
 * The widget, loaded on first use rather than at app start: Expo Go has no ExpoWidgets module, and loading
 * it there throws. Null when it can't load, and the run goes on without a Live Activity.
 */
function runActivity(): RunActivityWidget | null {
  if (widget === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      widget = (require('@/widgets/RunActivity') as typeof import('@/widgets/RunActivity')).default;
    } catch {
      widget = null;
    }
  }
  return widget;
}

/** After an app relaunch the activity still exists; reattach to it instead of starting another. */
function instance(): LiveActivity<LiveActivityPayload> | null {
  if (current) return current;
  try {
    current = runActivity()?.getInstances()[0] ?? null;
  } catch {
    current = null;
  }
  return current;
}

export const liveActivityService: LiveActivityBridge = {
  start(p) {
    try {
      const w = runActivity();
      current = w ? (instance() ?? w.start(p, 'ghostpace://live')) : null;
    } catch {
      current = null;
    }
  },
  update(p) {
    instance()
      ?.update(p)
      .catch(() => undefined);
  },
  /** With a final payload (a finished run) it stays on the Lock Screen a while; without one (discarded) it goes at once. */
  end(p) {
    const a = instance();
    current = null;
    a?.end(p ? 'default' : 'immediate', p ?? undefined).catch(() => undefined);
  },
};
