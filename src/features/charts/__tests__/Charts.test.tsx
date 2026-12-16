import { describe, expect, it } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { FinishTimeChart } from '../Charts';

/** The chart's time labels, top to bottom, for these finish times (s). */
async function labels(...times: number[]): Promise<string[]> {
  const series = times.map((finishSec, i) => ({ runId: `r${i}`, startedAt: Date.UTC(2026, 10, 1 + i), finishSec }));
  await render(<FinishTimeChart series={series} baselineSec={times[0]} bestRunId={null} />);
  await fireEvent(screen.getByLabelText(/^Finish times/), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 319, height: 170 } } });
  const texts = screen.container.queryAll((e) => e.type === 'RNSVGTSpan').map((e) => String(e.props.content));
  return texts.filter((t) => /^[\d:]+$/.test(t));
}

describe('FinishTimeChart', () => {
  it('labels the best and the slowest time as they were run, and the middle', async () => {
    expect(await labels(1538.4, 1500, 1485.2)).toEqual(['24:45', '25:12', '25:38']);
  });

  it('leaves out labels that would overlap or repeat', async () => {
    expect(await labels(604, 600)).toEqual(['10:00', '10:02', '10:04']);
    expect(await labels(601.9, 600)).toEqual(['10:00', '10:02']);
    expect(await labels(600.9, 600)).toEqual(['10:00']);
    expect(await labels(600)).toEqual(['10:00']);
  });
});
