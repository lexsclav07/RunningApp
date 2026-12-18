import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

/**
 * The time (epoch ms) for a screen that says "Today" or "This Week". It moves on when the screen is shown
 * again and when the app comes back to the foreground: an app left in memory can reopen days later on the
 * same screen, which isn't shown anew. Pass it on (`formatRelativeDay(t, now)`), so what depends on it
 * is redrawn.
 */
export function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useFocusEffect(useCallback(() => setNow(Date.now()), []));
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => state === 'active' && setNow(Date.now()));
    return () => sub.remove();
  }, []);
  return now;
}
