import { runController } from '@/state/controller-instance';
import { parseGhostFileUrl, queueIncomingGhost } from '@/state/incoming-ghost';
import { parseStartLink, setStartRequest } from '@/state/start-link';

/**
 * Rewrites incoming links before navigation. A ghost file opened from another app (file:///….ghostpace) is
 * queued for the import screen; a start link (ghostpace://start…, used by Shortcuts and the Action button)
 * is handed to the Run tab, which starts the run; every other link is left alone. A file path is never
 * routed as a screen: without this, expo-router would show "Unmatched Route".
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  try {
    const ghost = parseGhostFileUrl(path);
    if (ghost) {
      queueIncomingGhost(ghost);
      // during a run the run screen stays; the queued ghost opens once the run is over
      return runController.getSnapshot().status === 'active' ? null : '/import-ghost';
    }
    const req = parseStartLink(path, initial);
    if (!req) return path;
    setStartRequest(req);
    return '/';
  } catch {
    return /^file:/i.test(path) ? '/' : path;
  }
}
