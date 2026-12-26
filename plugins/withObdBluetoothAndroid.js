const { withAndroidManifest } = require('@expo/config-plugins');

/**
 * Ensures Bluetooth permissions on Android 12+ (API 31+) have appropriate
 * maxSdkVersion / usesPermissionFlags and declares optional Bluetooth hardware features
 * so the APK installs cleanly on all Android phones.
 */
function withObdBluetoothAndroid(config) {
  return withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;

    if (!manifest['uses-permission']) {
      manifest['uses-permission'] = [];
    }
    const perms = manifest['uses-permission'];

    const upsertPerm = (name, extraAttrs = {}) => {
      const existing = perms.find((p) => p.$ && p.$['android:name'] === name);
      if (existing) {
        Object.assign(existing.$, extraAttrs);
      } else {
        perms.push({ $: { 'android:name': name, ...extraAttrs } });
      }
    };

    upsertPerm('android.permission.BLUETOOTH', { 'android:maxSdkVersion': '30' });
    upsertPerm('android.permission.BLUETOOTH_ADMIN', { 'android:maxSdkVersion': '30' });
    upsertPerm('android.permission.BLUETOOTH_SCAN');
    upsertPerm('android.permission.BLUETOOTH_CONNECT');

    if (!manifest['uses-feature']) {
      manifest['uses-feature'] = [];
    }
    const features = manifest['uses-feature'];
    const upsertFeature = (name, required) => {
      const existing = features.find((f) => f.$ && f.$['android:name'] === name);
      if (existing) {
        existing.$['android:required'] = required;
      } else {
        features.push({ $: { 'android:name': name, 'android:required': required } });
      }
    };
    upsertFeature('android.hardware.bluetooth', 'false');
    upsertFeature('android.hardware.bluetooth_le', 'false');
    upsertFeature('android.hardware.location.gps', 'false');

    return modConfig;
  });
}

module.exports = withObdBluetoothAndroid;
