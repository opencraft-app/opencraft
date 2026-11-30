const stableEventNotice = require("../../packages/react-runtime/NOTICE.json");

// The published app is app.opencraft in App Store Connect and on Android.
// app.json keeps dev.opencraft.workbench for development-key and Expo Go builds,
// so internal and published installs stay separate apps with separate data.
const publishedApplicationId = "app.opencraft";
const profileName = "OpenCraft TestFlight CI";

module.exports = ({ config }) => {
  const rawReleaseTag = process.env.OPENCRAFT_RELEASE_TAG?.trim() ?? "";
  const releaseVersion = /^v[0-9]+\.[0-9]+\.[0-9]+(?:-beta\.[1-9][0-9]*)?$/u.test(rawReleaseTag)
    ? rawReleaseTag.slice(1)
    : config.version;
  const androidVersionCode = process.env.OPENCRAFT_ANDROID_VERSION_CODE;
  let parsedAndroidVersionCode = null;
  if (androidVersionCode !== undefined) {
    // Published APKs take a tag-derived code (scripts/release/android-version-code.mjs).
    if (!/^[1-9][0-9]{0,9}$/.test(androidVersionCode) || Number(androidVersionCode) > 2_100_000_000) {
      throw new Error("OPENCRAFT_ANDROID_VERSION_CODE must be a positive integer no greater than 2100000000");
    }
    parsedAndroidVersionCode = Number(androidVersionCode);
    config = { ...config, android: { ...config.android, versionCode: parsedAndroidVersionCode } };
  }
  const directReleaseApk =
    process.env.OPENCRAFT_ANDROID_RELEASE === "1" && process.env.OPENCRAFT_ANDROID_CHANNEL !== "play";
  config = {
    ...config,
    extra: {
      ...config.extra,
      releaseVersion,
      androidVersionCode: parsedAndroidVersionCode ?? config.android?.versionCode ?? null,
      directReleaseApk,
      // Expo embeds this public metadata in the native app manifest. Keep the
      // complete MIT notice even when the JS bundle is minified to bytecode.
      openSourceNotices: [...(config.extra?.openSourceNotices ?? []), stableEventNotice],
    },
  };
  // Set only by the production-key APK build (scripts/build-android-release-apk.sh).
  if (process.env.OPENCRAFT_ANDROID_RELEASE === "1") {
    const basePermissions = config.android?.permissions ?? [];
    const nextPermissions = directReleaseApk
      ? [...new Set([...basePermissions, "android.permission.REQUEST_INSTALL_PACKAGES"])]
      : basePermissions.filter((p) => p !== "android.permission.REQUEST_INSTALL_PACKAGES");
    config = {
      ...config,
      android: {
        ...config.android,
        package: publishedApplicationId,
        permissions: nextPermissions,
      },
    };
  }
  if (process.env.OPENCRAFT_IOS_EXPORT_METHOD !== "app-store-connect") return config;

  const buildNumber = process.env.OPENCRAFT_IOS_BUILD_NUMBER;
  const teamId = process.env.APPLE_TEAM_ID;
  if (!/^[1-9][0-9]{0,3}$/.test(buildNumber ?? "")) {
    throw new Error("OPENCRAFT_IOS_BUILD_NUMBER must be a positive integer with at most four digits");
  }
  if (!/^[A-Z0-9]{10}$/.test(teamId ?? "")) throw new Error("TestFlight requires a valid APPLE_TEAM_ID");

  const { withXcodeProject } = require("expo/config-plugins");
  return withXcodeProject({ ...config, ios: { ...config.ios, bundleIdentifier: publishedApplicationId, buildNumber } }, (signed) => {
    const project = signed.modResults;
    const { uuid, firstTarget: target } = project.getFirstTarget();
    const attributes = project.getFirstProject().firstProject.attributes;
    const targetAttributes = attributes.TargetAttributes ??= {};
    (targetAttributes[uuid] ??= {}).ProvisioningStyle = "Manual";

    const configurations = project.pbxXCConfigurationList()[target.buildConfigurationList].buildConfigurations;
    const entries = project.pbxXCBuildConfigurationSection();
    for (const { value } of configurations) {
      const configuration = entries[value];
      if (configuration.name !== "Release") continue;
      Object.assign(configuration.buildSettings, {
        CODE_SIGN_IDENTITY: '"Apple Distribution"',
        CODE_SIGN_STYLE: "Manual",
        CURRENT_PROJECT_VERSION: buildNumber,
        DEVELOPMENT_TEAM: teamId,
        PROVISIONING_PROFILE_SPECIFIER: `"${profileName}"`,
      });
    }
    return signed;
  });
};
