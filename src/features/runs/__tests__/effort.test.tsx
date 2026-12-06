import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { EffortPicker } from '../RunNotes';
import { effortBand, effortShort, effortText } from '../effort';

describe('effort wording', () => {
  it('uses Apple’s Workout Effort bands', () => {
    expect([1, 3, 4, 6, 7, 8, 9, 10].map(effortBand)).toEqual(['easy', 'easy', 'moderate', 'moderate', 'hard', 'hard', 'allOut', 'allOut']);
    expect(effortText(7)).toBe('7 · Hard');
    expect(effortText(null)).toBe('Not Rated');
    expect(effortShort(10)).toBe('Effort 10');
    expect(effortShort(null)).toBeNull();
  });
});

describe('EffortPicker', () => {
  it('tapping a level rates the run; tapping it again clears the rating', async () => {
    const onChange = jest.fn();
    await render(<EffortPicker value={null} onChange={onChange} />);
    expect(screen.getByText('Not Rated')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('effort-7'));
    expect(onChange).toHaveBeenLastCalledWith(7);

    await render(<EffortPicker value={7} onChange={onChange} />);
    expect(screen.getByText('7 · Hard')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('effort-7'));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('is adjustable with VoiceOver, within 1–10', async () => {
    const onChange = jest.fn();
    const action = (name: string) => ({ nativeEvent: { actionName: name } });
    await render(<EffortPicker value={null} onChange={onChange} />);
    const picker = screen.getByLabelText('Effort');
    expect(picker.props.accessibilityValue).toEqual({ text: 'Not Rated' });
    await fireEvent(picker, 'accessibilityAction', action('increment'));
    expect(onChange).toHaveBeenLastCalledWith(1);
    await fireEvent(picker, 'accessibilityAction', action('decrement'));
    expect(onChange).toHaveBeenLastCalledWith(10);

    await render(<EffortPicker value={10} onChange={onChange} />);
    await fireEvent(screen.getByLabelText('Effort'), 'accessibilityAction', action('increment'));
    expect(onChange).toHaveBeenLastCalledWith(10);
    await fireEvent(screen.getByLabelText('Effort'), 'accessibilityAction', action('decrement'));
    expect(onChange).toHaveBeenLastCalledWith(9);
  });
});
