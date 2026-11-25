// AdMob ids. Debug builds always use Google's test units so you never click your own live ads
// (which can get the AdMob account suspended).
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

module.exports = { UNITS: (typeof __DEV__ !== 'undefined' && __DEV__) ? TEST : LIVE, LIVE: LIVE };
