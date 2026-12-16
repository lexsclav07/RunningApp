import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';

import { GhostMark } from '../GhostMark';

describe('GhostMark', () => {
  it('is a ghost from 16 pt and the icon’s dashed ring below that', async () => {
    const { rerender } = await render(<GhostMark size={16} />);
    expect(screen.getByTestId('ghost-shape', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('ghost-ring', { includeHiddenElements: true })).toBeNull();
    await rerender(<GhostMark size={15} />);
    expect(screen.getByTestId('ghost-ring', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('ghost-shape', { includeHiddenElements: true })).toBeNull();
  });

  it('is decoration: VoiceOver skips it', async () => {
    await render(<GhostMark />);
    expect(screen.queryByTestId('ghost-shape', { includeHiddenElements: false })).toBeNull();
  });
});
