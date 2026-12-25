// App Store build settings that app.json can't express. List it in app.json before "expo-widgets":
// an Xcode project mod listed earlier runs later, so the widget target already exists here.
const fs = require('fs');
const path = require('path');
const plist = require('@expo/plist').default;
const { withInfoPlist, withXcodeProject, IOSConfig } = require('expo/config-plugins');

const WIDGET_TARGET = 'ExpoWidgetsTarget';

// The Live Activity extension is its own executable: it links expo-widgets (UserDefaults in the
// app group) and React Native, and Apple wants a manifest in every bundle with such an executable.
const WIDGET_MANIFEST = {
  NSPrivacyTracking: false,
  NSPrivacyTrackingDomains: [],
  NSPrivacyCollectedDataTypes: [],
  NSPrivacyAccessedAPITypes: [
    { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults', NSPrivacyAccessedAPITypeReasons: ['CA92.1', '1C8F.1'] },
    { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp', NSPrivacyAccessedAPITypeReasons: ['C617.1'] },
    { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime', NSPrivacyAccessedAPITypeReasons: ['35F9.1'] },
  ],
};

/** expo-task-manager always adds "fetch"; the app only runs a location task. */
const withoutBackgroundFetch = (config) =>
  withInfoPlist(config, (c) => {
    c.modResults.UIBackgroundModes = (c.modResults.UIBackgroundModes ?? []).filter((m) => m !== 'fetch');
    return c;
  });

const withWidgetPrivacyManifest = (config) =>
  withXcodeProject(config, (c) => {
    const project = c.modResults;
    const targetUuid = project.findTargetKey(WIDGET_TARGET);
    if (!targetUuid) throw new Error(`with-app-store: no ${WIDGET_TARGET} target; list this plugin before expo-widgets`);
    const file = path.join(c.modRequest.platformProjectRoot, WIDGET_TARGET, 'PrivacyInfo.xcprivacy');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, plist.build(WIDGET_MANIFEST));
    const target = project.pbxNativeTargetSection()[targetUuid];
    const phases = project.hash.project.objects.PBXResourcesBuildPhase ?? {};
    if (!target.buildPhases.some((p) => phases[p.value])) {
      project.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', targetUuid);
    }
    // the ExpoWidgetsTarget group has path = ExpoWidgetsTarget, so its files are named relative to it
    if (!project.hasFile('PrivacyInfo.xcprivacy')) {
      c.modResults = IOSConfig.XcodeUtils.addResourceFileToGroup({
        filepath: 'PrivacyInfo.xcprivacy',
        groupName: WIDGET_TARGET,
        project,
        isBuildFile: true,
        targetUuid,
        verbose: true,
      });
    }
    return c;
  });

module.exports = (config) => withWidgetPrivacyManifest(withoutBackgroundFetch(config));
