import { parseStartLink, setStartRequest } from '@/state/start-link';

/**
 * Rewrites incoming links before navigation. A start link (ghostpace://start…, used by Shortcuts and
 * the Action button) is handed to the Run tab, which starts the run; every other link is left alone.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  try {
    const req = parseStartLink(path, initial);
    if (!req) return path;
    setStartRequest(req);
    return '/';
  } catch {
    return path;
  }
}
