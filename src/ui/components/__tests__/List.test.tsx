import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Switch } from 'react-native';

import { ListRow } from '../List';

describe('ListRow with a switch', () => {
  it('is the switch for VoiceOver: announced as one, with its state, and toggled by a double-tap', async () => {
    const onValueChange = jest.fn<(value: boolean) => void>();
    const row = (value: boolean) => (
      <ListRow title="Split Times" subtitle="Checkpoints" accessory={<Switch value={value} onValueChange={onValueChange} accessibilityLabel="Announce split times" />} />
    );
    await render(row(true));
    const cell = screen.getByRole('switch', { name: 'Split Times, Checkpoints' });
    expect(cell.props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent(cell, 'accessibilityTap');
    expect(onValueChange).toHaveBeenLastCalledWith(false);

    await screen.rerender(row(false));
    expect(screen.getByRole('switch', { name: 'Split Times, Checkpoints' }).props.accessibilityState).toMatchObject({ checked: false });
    await fireEvent(screen.getByRole('switch', { name: 'Split Times, Checkpoints' }), 'accessibilityTap');
    expect(onValueChange).toHaveBeenLastCalledWith(true);
  });

  it('leaves a disabled switch as it is', async () => {
    const onValueChange = jest.fn<(value: boolean) => void>();
    await render(<ListRow title="Hills" accessory={<Switch value disabled onValueChange={onValueChange} />} />);
    const cell = screen.getByRole('switch', { name: 'Hills' });
    expect(cell.props.accessibilityState).toMatchObject({ checked: true, disabled: true });
    await fireEvent(cell, 'accessibilityTap');
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('is plain text without one', async () => {
    await render(<ListRow title="Version" value="1.0" />);
    expect(screen.getByLabelText('Version, 1.0').props.accessibilityRole).toBeUndefined();
  });
});
