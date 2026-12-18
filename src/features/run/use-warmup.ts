import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { qualityOf, type GpsQuality } from '@/core';
import { getPermissionState, watchWarmup } from '@/services/location';

export interface Warmup {
  permission: 'granted' | 'denied' | 'undetermined' | null;
  quality: GpsQuality;
  accuracy: number | null;
}

/**
 * GPS readiness while the Run tab is on screen (foreground only, stops when you leave). Location access is
 * read again when the app comes back to the front, which is how a permission alert closing or a return from
 * the Settings app shows (neither changes the tab's focus), and on `refresh()`.
 */
export function useWarmup(enabled: boolean): Warmup & { refresh: () => void } {
  const [state, setState] = useState<Warmup>({ permission: null, quality: 'none', accuracy: null });
  const [checks, setChecks] = useState(0);
  const refresh = useCallback(() => setChecks((n) => n + 1), []);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => s === 'active' && refresh());
    return () => sub.remove();
  }, [refresh]);
  useFocusEffect(
    useCallback(() => {
      if (!enabled) return undefined;
      let stop: (() => void) | null = null;
      let live = true;
      (async () => {
        const perm = await getPermissionState();
        if (!live) return;
        setState((s) => ({ ...s, permission: perm.foreground }));
        if (perm.foreground !== 'granted') return;
        const unsub = await watchWarmup((fix) => setState({ permission: 'granted', quality: qualityOf(fix.hAcc), accuracy: fix.hAcc }));
        if (live) stop = unsub;
        else unsub();
      })().catch(() => undefined);
      return () => {
        live = false;
        stop?.();
      };
      // `checks`: each refresh runs it again, after the last one's cleanup stopped its watch
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [enabled, checks]),
  );
  return { ...state, refresh };
}
