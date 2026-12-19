import { describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';

import { RunMap } from '../RunMap';

// Expo Go has no ExpoMaps module: loading expo-maps there throws
jest.mock('expo-maps', () => {
  throw new Error("Cannot find native module 'ExpoMaps'");
});

const points = Array.from({ length: 50 }, (_, i) => ({ d: i * 20, lat: -33.86 + i * 0.0002, lon: 151.2 + Math.sin(i / 8) * 0.001, ele: null }));

describe('RunMap', () => {
  it('without Apple Maps (Expo Go) draws the route outline instead of failing', async () => {
    await render(<RunMap points={points} series={[]} kind={null} />);
    expect(screen.queryByLabelText(/^Map of the route/)).toBeNull();
    expect(screen.toJSON()).not.toBeNull();
  });
});
