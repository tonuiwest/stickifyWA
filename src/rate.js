// "Rate Stickify" reminder: a card on the first screen (and a row in Settings) that opens the Play Store listing.
// *When* it appears is decided by ./ratePolicy (unit tested); this file wires storage, the store link and the UI.

const React = require('react');
const { useState, useEffect } = React;
const { View, Text, TouchableOpacity, Linking, Platform } = require('react-native');
const Policy = require('./ratePolicy');
const Wa = require('../modules/wa-stickers');

const h = React.createElement;
const PACKAGE = 'com.twesst.stickify';

const storage = {
  _file: function() { return require('expo-file-system/legacy').documentDirectory + 'rate_state.json'; },
  read: async function() {
    const FS = require('expo-file-system/legacy'); const f = this._file();
    const info = await FS.getInfoAsync(f);
    return info.exists ? JSON.parse(await FS.readAsStringAsync(f)) : null;
  },
  write: async function(state) {
    const FS = require('expo-file-system/legacy');
    await FS.writeAsStringAsync(this._file(), JSON.stringify(state));
  }
};
const policy = Policy.create(storage);

// Only Android has a store listing to open.
const supported = Platform.OS === 'android';

// Test builds (EXPO_PUBLIC_TEST_ADS=1, the same switch as the test ad units) always show the card, so the rating flow
// can be tried without clearing app data. Expo only inlines the variable when it is written exactly like this, and
// production builds do not set it, so this is false there.
const ALWAYS_SHOW = process.env.EXPO_PUBLIC_TEST_ADS === '1';

// Call once per app launch.
function recordLaunch() { return policy.recordSessionStart().catch(function() {}); }

// Opens the Play listing (the Play app if present, the website otherwise). Resolves true if something opened.
async function openStore() {
  const targets = ['market://details?id=' + PACKAGE, 'https://play.google.com/store/apps/details?id=' + PACKAGE];
  for (let i = 0; i < targets.length; i++) {
    try { await Linking.openURL(targets[i]); return true; } catch (e) { /* try the next one */ }
  }
  return false;
}

// Opens the store page (used by the Settings row, and as the fallback below).
async function rateOnStore() {
  const opened = await openStore();
  // Count it as rated only if the store really opened, so a failed tap does not silence the reminder.
  if (opened) await policy.recordRated().catch(function() {});
  return opened;
}

// The card's "Rate now": Google's in-app star sheet, so the rating is left without leaving the app. If Play does not
// show it (not a Play install, over Google's quota, no Play services) fall back to the store page.
async function rate() {
  const started = Date.now();
  const result = await Wa.requestInAppReview();
  if (Policy.reviewOutcome(result, Date.now() - started) === 'shown') {
    await policy.recordRated().catch(function() {}); // Google does not say if they rated; do not keep nagging
    return true;
  }
  return rateOnStore();
}

// Re-renders when the reminder state changes. `madeSomething`: the person has already created a sticker or pack.
function useRatePrompt(madeSomething) {
  const tick = useState(0);
  useEffect(function() {
    const bump = function() { tick[1](function(n) { return n + 1; }); };
    const unsub = policy.subscribe(bump);
    policy.load().catch(function() {});
    return unsub;
  }, []);
  return { show: supported && (ALWAYS_SHOW || policy.shouldPrompt(madeSomething)), rated: policy.isRated() };
}

// The card shown on the first screen. Renders nothing when it is not time (or the person already rated).
function RateCard(props) {
  const t = props.theme;
  const s = useRatePrompt(props.madeSomething);
  if (!s.show) return null;
  return h(View, { style: { marginTop: 14, backgroundColor: t.card, borderRadius: 18, borderWidth: 1, borderColor: t.border, padding: 14 } },
    h(View, { style: { flexDirection: 'row', alignItems: 'center' } },
      h(Text, { style: { fontSize: 22, marginRight: 10 } }, '⭐'),
      h(View, { style: { flex: 1 } },
        h(Text, { style: { color: t.textPrimary, fontWeight: '800', fontSize: 15 } }, 'Enjoying Stickify?'),
        h(Text, { style: { color: t.textSecondary, fontSize: 12, marginTop: 2 } }, 'A quick rating on Google Play helps others find it and keeps it free.'))),
    h(View, { style: { flexDirection: 'row', marginTop: 12 } },
      h(TouchableOpacity, { accessibilityLabel: 'Rate Stickify on Google Play', activeOpacity: 0.85, onPress: function() { rate(); }, style: { flex: 1, backgroundColor: t.primary, borderRadius: 12, paddingVertical: 11, alignItems: 'center' } },
        h(Text, { style: { color: '#FFF', fontWeight: '800' } }, 'Rate now')),
      h(TouchableOpacity, { accessibilityLabel: 'Remind me later', activeOpacity: 0.85, onPress: function() { policy.recordDismissed().catch(function() {}); }, style: { marginLeft: 10, paddingVertical: 11, paddingHorizontal: 18, borderRadius: 12, backgroundColor: '#2D2D4E', alignItems: 'center' } },
        h(Text, { style: { color: t.textSecondary, fontWeight: '700' } }, 'Later'))));
}

module.exports = { RateCard: RateCard, recordLaunch: recordLaunch, rate: rate, rateOnStore: rateOnStore, openStore: openStore, supported: supported, policy: policy };
