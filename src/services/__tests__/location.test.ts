import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import * as Location from 'expo-location';

import { startRunTracking } from '../location';

jest.mock('expo-location', () => ({
  PermissionStatus: { GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined' },
  Accuracy: { BestForNavigation: 6 },
  ActivityType: { Fitness: 3 },
  getForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  getBackgroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  hasStartedLocationUpdatesAsync: jest.fn(async () => false),
  startLocationUpdatesAsync: jest.fn(async () => undefined),
  watchPositionAsync: jest.fn(async () => ({ remove: () => undefined })),
}));

const location = { timestamp: 1_800_000_000_000, coords: { latitude: -33.86, longitude: 151.2, accuracy: 5, altitude: null, altitudeAccuracy: null, speed: 3, heading: 90 } };

beforeEach(() => {
  jest.clearAllMocks();
});

describe('startRunTracking', () => {
  it('with Always, records in the background', async () => {
    expect(await startRunTracking(() => undefined)).toBe('background');
    expect(Location.startLocationUpdatesAsync).toHaveBeenCalledTimes(1);
    expect(Location.watchPositionAsync).not.toHaveBeenCalled();
  });

  it('when background updates cannot start (Expo Go has no background mode), records with the app open', async () => {
    jest.mocked(Location.startLocationUpdatesAsync).mockRejectedValueOnce(new Error("Background location has not been configured"));
    jest.mocked(Location.watchPositionAsync).mockImplementationOnce(async (_options, cb) => {
      cb(location as Location.LocationObject);
      return { remove: () => undefined };
    });
    const fixes: unknown[] = [];
    expect(await startRunTracking((f) => fixes.push(...f))).toBe('foreground');
    expect(fixes).toEqual([expect.objectContaining({ t: location.timestamp, lat: -33.86, lon: 151.2 })]);
  });
});
