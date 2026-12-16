import { describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { palettes } from '../../theme';
import { SegmentedControl } from '../SegmentedControl';

describe('SegmentedControl', () => {
  it.each([[true, palettes.dark.segment], [false, palettes.light.segment]])('raises the selected segment off its track (dark: %s)', async (dark, color) => {
    await render(
      <SegmentedControl forceDark={dark} value="a" onChange={jest.fn()} options={[{ value: 'a', label: 'One' }, { value: 'b', label: 'Two' }]} />,
    );
    const background = (name: string) => StyleSheet.flatten(screen.getByRole('tab', { name }).props.style).backgroundColor;
    expect(color).toBeDefined();
    expect(background('One')).toBe(color);
    expect(background('Two')).toBeUndefined();
  });
});
