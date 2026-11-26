// Google Play hides an app from devices that lack hardware it appears to need: the CAMERA permission implies a rear
// autofocus camera, and the portrait-locked activity implies a portrait screen. Stickify works without either (photos
// can come from the gallery), so declare them optional and keep tablets, Chromebooks, cars and TVs supported.
const { withAndroidManifest } = require('expo/config-plugins');

const OPTIONAL = [
  'android.hardware.camera',
  'android.hardware.camera.autofocus',
  'android.hardware.screen.portrait'
];

module.exports = function withOptionalHardware(config) {
  return withAndroidManifest(config, function(c) {
    const manifest = c.modResults.manifest;
    const others = (manifest['uses-feature'] || []).filter(function(f) { return OPTIONAL.indexOf(f.$['android:name']) < 0; });
    manifest['uses-feature'] = others.concat(OPTIONAL.map(function(name) {
      return { $: { 'android:name': name, 'android:required': 'false' } };
    }));
    return c;
  });
};
