// AdMob ids and the test/live switch.
let TestIds = {};
try { TestIds = require('react-native-google-mobile-ads').TestIds || {}; } catch (e) {}

const LIVE = {
  appId: 'ca-app-pub-7561161015961675~6743757260',
  appOpen: 'ca-app-pub-7561161015961675/1327779058',
  banner: 'ca-app-pub-7561161015961675/6580105733',
  interstitial: 'ca-app-pub-7561161015961675/4610663924',
  native: 'ca-app-pub-7561161015961675/2612940567',
  rewarded: 'ca-app-pub-7561161015961675/1984500582',
  rewardedInterstitial: 'ca-app-pub-7561161015961675/6829808166'
};

const TEST = {
  appId: LIVE.appId,
  appOpen: TestIds.APP_OPEN,
  banner: TestIds.ADAPTIVE_BANNER || TestIds.BANNER,
  interstitial: TestIds.INTERSTITIAL,
  native: TestIds.NATIVE,
  rewarded: TestIds.REWARDED,
  rewardedInterstitial: TestIds.REWARDED_INTERSTITIAL
};

// Fail-safe: live ads need BOTH a release bundle and EXPO_PUBLIC_ADS_MODE=live,
// which only the "production" profile in eas.json sets. Every other build,
// including a local release APK, gets Google's test ads.
// Expo only inlines the variable when it is written exactly as process.env.EXPO_PUBLIC_...
const useTestUnits = (typeof __DEV__ !== 'undefined' && __DEV__) || process.env.EXPO_PUBLIC_ADS_MODE !== 'live';

/**
 * Phones used by the developer and testers. The SDK serves these devices test
 * ads even in the Play Store build. To find an ID, open the app on the phone and
 * search Logcat for "setTestDeviceIds" (AdMob matches devices, not Google accounts).
 */
const OWNER_TEST_DEVICE_IDS = [
  '0DEF3DFB28730E541F5EA4E63855AFFD', // Samsung SM-G998U, apps built on the PC
  'BD41F368592B2909FFB8023E46E9BB1B', // Samsung SM-G998U, Google Play copy
];

module.exports = { UNITS: useTestUnits ? TEST : LIVE, LIVE: LIVE, OWNER_TEST_DEVICE_IDS: OWNER_TEST_DEVICE_IDS };
