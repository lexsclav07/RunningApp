/** @jest-environment node */
/// <reference types="node" />
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** app.json is native configuration that Apple checks at upload and review, so its keys are pinned here. */
const config = JSON.parse(readFileSync(join(__dirname, '..', '..', 'app.json'), 'utf8')).expo;
const ios = config.ios;
type Plugin = string | [string, Record<string, unknown>];
const plugins: Plugin[] = config.plugins;
const pluginNames = plugins.map((p) => (typeof p === 'string' ? p : p[0]));
const location = (plugins.find((p) => Array.isArray(p) && p[0] === 'expo-location') as [string, Record<string, unknown>])[1];

describe('app.json for the App Store', () => {
  it('declares the ghost file type, opened as a copy', () => {
    expect(ios.infoPlist.CFBundleDocumentTypes[0].LSItemContentTypes).toEqual(['com.lexsclav.ghostpace.ghost']);
    expect(ios.infoPlist.UTExportedTypeDeclarations[0].UTTypeIdentifier).toBe('com.lexsclav.ghostpace.ghost');
    expect(ios.infoPlist.UTExportedTypeDeclarations[0].UTTypeConformsTo).toEqual(['public.data', 'public.content']);
    expect(ios.infoPlist.UTExportedTypeDeclarations[0].UTTypeTagSpecification['public.filename-extension']).toEqual(['ghostpace']);
    expect(ios.infoPlist.UTExportedTypeDeclarations[0].UTTypeTagSpecification['public.mime-type']).toEqual(['application/vnd.ghostpace.ghost+json']);
    expect(ios.infoPlist.LSSupportsOpeningDocumentsInPlace).toBe(false);
  });

  it('keeps the icon, bundle id and background modes', () => {
    expect(ios.icon).toEqual({ light: './assets/images/icon.png', dark: './assets/images/icon-dark.png', tinted: './assets/images/icon-tinted.png' });
    expect(ios.bundleIdentifier).toBe('com.lexsclav.ghostpace');
    expect(ios.infoPlist.UIBackgroundModes).toEqual(['location', 'audio']);
    expect(ios.infoPlist.ITSAppUsesNonExemptEncryption).toBe(false);
  });

  it('has a privacy manifest with the required-reason APIs', () => {
    expect(ios.privacyManifests.NSPrivacyTracking).toBe(false);
    expect(ios.privacyManifests.NSPrivacyCollectedDataTypes).toEqual([]);
    expect(ios.privacyManifests.NSPrivacyAccessedAPITypes.map((t: { NSPrivacyAccessedAPIType: string }) => t.NSPrivacyAccessedAPIType)).toEqual([
      'NSPrivacyAccessedAPICategoryUserDefaults',
      'NSPrivacyAccessedAPICategoryFileTimestamp',
      'NSPrivacyAccessedAPICategorySystemBootTime',
      'NSPrivacyAccessedAPICategoryDiskSpace',
    ]);
  });

  it('location texts describe the use, with no motion or temporary-accuracy text', () => {
    expect(location.motionUsagePermission).toBe(false);
    expect(location.locationFullAccuracyPermission).toBe(false);
    expect(location.locationAlwaysPermission).toMatch(/unless you send one\.$/);
    expect(location.locationAlwaysAndWhenInUsePermission).toBe(location.locationAlwaysPermission);
  });

  it('lists the App Store plugin before expo-widgets, so the widget target exists when it runs', () => {
    expect(pluginNames).toContain('./plugins/with-app-store.js');
    expect(pluginNames.indexOf('./plugins/with-app-store.js')).toBeLessThan(pluginNames.indexOf('expo-widgets'));
  });
});
