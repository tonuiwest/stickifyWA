// Asks for a Play Store rating with Google's own star sheet, which opens over the app and closes by itself: the rating
// goes straight to the Play listing and nobody is sent to the store. Only Google's sheet can do that, so the app must not
// draw its own stars (Google also forbids asking "do you like it?" first). *When* to ask is decided by ./ratePolicy
// (unit tested); this file wires storage, the sheet, and the store link used by the row in Settings.

const React = require('react');
const { useEffect } = React;
const { AppState, Linking, Platform } = require('react-native');
const Policy = require('./ratePolicy');
const Wa = require('../modules/wa-stickers');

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

// Test builds (EXPO_PUBLIC_TEST_ADS=1, set by the EAS "preview" profile) ask on every launch, so the sheet can be tried
// without clearing app data. Expo only inlines the variable when it is written exactly like this, and production builds
// do not set it, so this is false there. Google only shows the sheet in a copy installed from Google Play.
const ALWAYS_ASK = process.env.EXPO_PUBLIC_TEST_ADS === '1';

const HOME_DELAY_MS = 1500;    // let the first screen settle before anything opens over it
const LAUNCH_DELAY_MS = 8000;  // stay clear of the Play update prompt, which checks 4 seconds after launch
const launchedAt = Date.now();
let askedThisLaunch = false;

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

// The "Rate Stickify" row in Settings. A row must always do something when tapped, and Google may decide not to show its
// sheet, so this one opens the store page.
async function rateOnStore() {
  const opened = await openStore();
  // Count it as rated only if the store really opened, so a failed tap does not silence the reminder.
  if (opened) await policy.recordRated().catch(function() {});
  return opened;
}

// Shows Google's star sheet if it is time. Asks at most once per launch, and never opens the store.
async function askIfDue(madeSomething) {
  if (!supported || askedThisLaunch) return;
  await policy.load();
  if (askedThisLaunch || !(ALWAYS_ASK || policy.shouldPrompt(madeSomething))) return;
  if (AppState.currentState !== 'active') return; // an ad, a picker or another app is in front
  askedThisLaunch = true;
  const started = Date.now();
  const result = await Wa.requestInAppReview();
  await policy.recordAsked(Policy.reviewOutcome(result, Date.now() - started) === 'shown');
}

// Used by the first screen: asks shortly after it is opened or returned to, and not if the person has moved on.
// `madeSomething`: they have already created a sticker or pack.
function useRatePrompt(navigation, madeSomething) {
  useEffect(function() {
    let timer = null;
    const stop = function() { if (timer) clearTimeout(timer); timer = null; };
    const start = function() {
      stop();
      timer = setTimeout(function() { askIfDue(madeSomething).catch(function() {}); }, Math.max(HOME_DELAY_MS, launchedAt + LAUNCH_DELAY_MS - Date.now()));
    };
    if (navigation.isFocused()) start();
    const offFocus = navigation.addListener('focus', start);
    const offBlur = navigation.addListener('blur', stop);
    return function() { stop(); offFocus(); offBlur(); };
  }, [navigation, madeSomething]);
}

module.exports = { useRatePrompt: useRatePrompt, recordLaunch: recordLaunch, rateOnStore: rateOnStore, supported: supported };
