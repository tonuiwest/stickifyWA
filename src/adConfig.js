// AdMob ids. Debug builds and test builds (EXPO_PUBLIC_TEST_ADS=1, set for the EAS "preview" profile) use Google's
// test units so nobody clicks live ads while testing (which can get the AdMob account suspended).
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
// Live collapsible banners use the normal banner unit; the collapsible format is requested per ad.
LIVE.bannerCollapsible = LIVE.banner;

const TEST = {
  appId: LIVE.appId,
  appOpen: TestIds.APP_OPEN,
  banner: TestIds.ADAPTIVE_BANNER || TestIds.BANNER,
  // Google's collapsible-banner test unit (Android); the plain test banner never shows the expanded format.
  bannerCollapsible: 'ca-app-pub-3940256099942544/2014213617',
  interstitial: TestIds.INTERSTITIAL,
  native: TestIds.NATIVE,
  rewarded: TestIds.REWARDED,
  rewardedInterstitial: TestIds.REWARDED_INTERSTITIAL
};

// Expo only inlines the variable when it is written exactly as process.env.EXPO_PUBLIC_...
const useTestUnits = (typeof __DEV__ !== 'undefined' && __DEV__) || process.env.EXPO_PUBLIC_TEST_ADS === '1';

module.exports = { UNITS: useTestUnits ? TEST : LIVE, LIVE: LIVE };
