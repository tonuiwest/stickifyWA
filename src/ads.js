// Ads runtime: consent, SDK init, full-screen ad managers, reward flow and the inline components.
// *When* an ad may appear is decided by ./adPolicy (unit tested); this file only wires the SDK.
//
// Design goals ("not disruptive"):
//  - Inline ads only (adaptive banner + a compact, clearly-labelled native card) on browse screens,
//    never in the Studio while you are editing.
//  - Interstitial: right after a *save or share*, from the 2nd one since the last ad, >= 2 min apart.
//  - App-open: only when returning after >= 5 min away, once per 4 h, never in the first session.
//  - No full-screen ad when adding a pack to WhatsApp or while the user is ad-free.
//  - Rewarded: user-initiated only; 3 completed rewarded ads => 10 minutes with no ads at all.

const React = require('react');
const { useState, useEffect } = React;
const RN = require('react-native');
const { View, Text, TouchableOpacity, AppState, Image, ActivityIndicator } = RN;
const Policy = require('./adPolicy');
const { UNITS } = require('./adConfig');

let GMA = null;
try { GMA = require('react-native-google-mobile-ads'); } catch (e) { GMA = null; }

const h = React.createElement;

// ---- persistence ----------------------------------------------------------------------
const storage = {
  _file: function() {
    try { return require('expo-file-system/legacy').documentDirectory + 'ads_state.json'; } catch (e) { return null; }
  },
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

// ---- shared UI state ------------------------------------------------------------------
const store = { ready: false, privacyRequired: false, listeners: [] };
function setStore(patch) { Object.assign(store, patch); store.listeners.slice().forEach(function(l) { l(); }); }

function useAds() {
  const tick = useState(0);
  useEffect(function() {
    const bump = function() { tick[1](function(n) { return n + 1; }); };
    store.listeners.push(bump);
    const unsub = policy.subscribe(bump);
    policy.load();
    return function() { const i = store.listeners.indexOf(bump); if (i >= 0) store.listeners.splice(i, 1); unsub(); };
  }, []);
  const snap = policy.snapshot();
  // While ad-free, refresh the countdown and re-enable ads the moment it ends.
  useEffect(function() {
    if (!snap.adFree) return;
    const t = setInterval(function() { tick[1](function(n) { return n + 1; }); }, 15000);
    return function() { clearInterval(t); };
  }, [snap.adFree]);
  return Object.assign({ ready: store.ready, privacyRequired: store.privacyRequired }, snap);
}

// ---- full-screen ads ------------------------------------------------------------------
let fullscreenActive = false; // also used to ignore the AppState flicker an ad causes

function makeFullscreen(Cls, unitId, rewarded) {
  let ad = null, loaded = false, loading = false, failed = false, retryTimer = null, loadSubs = [];
  const LOADED = rewarded ? GMA.RewardedAdEventType.LOADED : GMA.AdEventType.LOADED;

  function clearLoadSubs() { loadSubs.forEach(function(u) { try { u(); } catch (e) {} }); loadSubs = []; }

  function load() {
    if (!GMA || !store.ready || loading || loaded) return;
    loading = true; failed = false;
    try {
      ad = Cls.createForAdRequest(unitId);
      loadSubs.push(ad.addAdEventListener(LOADED, function() { loaded = true; loading = false; clearLoadSubs(); }));
      loadSubs.push(ad.addAdEventListener(GMA.AdEventType.ERROR, function() {
        loaded = false; loading = false; failed = true; clearLoadSubs();
        clearTimeout(retryTimer); retryTimer = setTimeout(load, 60000); // back off, don't hammer the ad server
      }));
      ad.load();
    } catch (e) { loading = false; failed = true; }
  }

  function waitLoaded(timeoutMs) {
    return new Promise(function(resolve) {
      load();
      const t0 = Date.now();
      const iv = setInterval(function() {
        if (loaded) { clearInterval(iv); resolve(true); }
        else if (failed || Date.now() - t0 > timeoutMs) { clearInterval(iv); resolve(false); }
      }, 200);
    });
  }

  // -> { shown, earned }
  async function show(opts) {
    const wait = (opts && opts.waitMs) || 0;
    if (fullscreenActive) return { shown: false, earned: false };
    if (!loaded && !(wait && (await waitLoaded(wait)))) { load(); return { shown: false, earned: false }; }
    const cur = ad;
    fullscreenActive = true;
    return new Promise(function(resolve) {
      let earned = false; const subs = [];
      const done = function(shown) {
        subs.forEach(function(u) { try { u(); } catch (e) {} });
        loaded = false; ad = null;
        setTimeout(function() { fullscreenActive = false; }, 1500);
        setTimeout(load, 800);
        resolve({ shown: shown, earned: earned });
      };
      subs.push(cur.addAdEventListener(GMA.AdEventType.CLOSED, function() { done(true); }));
      subs.push(cur.addAdEventListener(GMA.AdEventType.ERROR, function() { done(false); }));
      if (rewarded) subs.push(cur.addAdEventListener(GMA.RewardedAdEventType.EARNED_REWARD, function() { earned = true; }));
      cur.show().catch(function() { done(false); });
    });
  }

  return { load: load, show: show, isLoaded: function() { return loaded; } };
}

let interstitial = null, appOpen = null, rewardedAd = null, rewardedInterstitial = null;

// ---- init ---------------------------------------------------------------------------------
let initPromise = null;
function initAds() {
  if (initPromise) return initPromise;
  initPromise = (async function() {
    await policy.load();
    await policy.recordSessionStart();
    if (!GMA) return;
    let canRequest = true;
    try {
      // EU/UK consent (Google UMP). Only shows a form where the law requires one.
      await GMA.AdsConsent.requestInfoUpdate();
      const info = await GMA.AdsConsent.loadAndShowConsentFormIfRequired();
      if (info && info.canRequestAds === false) canRequest = false;
      if (info && info.privacyOptionsRequirementStatus === 'REQUIRED') setStore({ privacyRequired: true });
    } catch (e) {
      // The update failed (e.g. offline): go by what an earlier session recorded, as Google's consent SDK requires.
      try {
        const last = await GMA.AdsConsent.getConsentInfo();
        if (last && last.canRequestAds === false) canRequest = false;
        if (last && last.privacyOptionsRequirementStatus === 'REQUIRED') setStore({ privacyRequired: true });
      } catch (e2) { canRequest = false; }
    }
    if (!canRequest) return;
    try {
      await GMA.default().setRequestConfiguration({
        maxAdContentRating: GMA.MaxAdContentRating.PG,
        tagForChildDirectedTreatment: false,
        tagForUnderAgeOfConsent: false
      });
      await GMA.default().initialize();
    } catch (e) { return; }
    setStore({ ready: true });

    interstitial = makeFullscreen(GMA.InterstitialAd, UNITS.interstitial, false);
    appOpen = makeFullscreen(GMA.AppOpenAd, UNITS.appOpen, false);
    rewardedAd = makeFullscreen(GMA.RewardedAd, UNITS.rewarded, true);
    rewardedInterstitial = makeFullscreen(GMA.RewardedInterstitialAd, UNITS.rewardedInterstitial, true);
    // Preload what may be needed soon. App-open is only preloaded if it could actually show.
    interstitial.load(); rewardedAd.load(); appOpen.load();

    let backgroundedAt = 0;
    AppState.addEventListener('change', async function(next) {
      if (fullscreenActive) return;
      if (next === 'background') { backgroundedAt = Date.now(); return; }
      if (next === 'active' && backgroundedAt) {
        const away = Date.now() - backgroundedAt; backgroundedAt = 0;
        if (appOpen.isLoaded() && (await policy.shouldShowAppOpen(away))) {
          const r = await appOpen.show();
          if (r.shown) policy.recordFullscreenShown('appOpen');
        }
      }
    });
  })();
  return initPromise;
}

// Call after a successful save or share (a natural break). Safe to call anytime; it is a no-op unless the policy
// allows an ad. Deliberately NOT called from the WhatsApp "add pack" flow.
async function afterSaveOrShare() {
  try {
    if (!(await policy.shouldShowInterstitialAfterAction())) return;
    if (!store.ready || !interstitial) return;
    if (!interstitial.isLoaded()) { interstitial.load(); return; }
    await new Promise(function(r) { setTimeout(r, 900); }); // let the "saved" feedback register first
    if (AppState.currentState !== 'active') return; // the user is still in the app they shared to
    const res = await interstitial.show();
    if (res.shown) await policy.recordFullscreenShown('interstitial');
  } catch (e) {}
}

// User tapped "watch an ad". -> { ok, unlocked, progress, message }
async function watchAdForAdFree() {
  try { return await watchAdForAdFreeUnsafe(); }
  catch (e) { return { ok: false, message: 'No ad is available right now. Please try again in a moment.' }; }
}

async function watchAdForAdFreeUnsafe() {
  const required = policy.P.REWARD_ADS_REQUIRED;
  if (!store.ready || !rewardedAd) return { ok: false, message: 'Ads are not available right now. Check your connection and try again.' };
  let res = await rewardedAd.show({ waitMs: 12000 });
  if (!res.shown && rewardedInterstitial) res = await rewardedInterstitial.show({ waitMs: 8000 }); // fallback inventory
  if (!res.shown) return { ok: false, message: 'No ad is available right now. Please try again in a moment.' };
  if (!res.earned) return { ok: false, message: 'Watch the whole ad to get credit.' };
  policy.recordFullscreenShown('rewarded'); // also resets the cooldown so no interstitial follows right away
  const r = await policy.recordRewardedAd();
  const mins = Math.round(policy.P.AD_FREE_MS / 60000);
  return {
    ok: true, unlocked: r.unlocked, progress: r.progress,
    message: r.unlocked ? 'Ad-free for ' + mins + ' minutes!' : r.progress + '/' + required + ' ads watched'
  };
}

async function openPrivacyOptions() {
  try { await GMA.AdsConsent.showPrivacyOptionsForm(); } catch (e) {}
}

// ---- components ---------------------------------------------------------------------------
// Adaptive banner. Takes no space until it has loaded and while ad-free.
// collapsible: pinned to the bottom of a screen; the first ad opens larger and collapses to a normal banner
// (AdMob collapsible banner). Only use it where the banner is anchored to the screen's bottom edge.
// pinned: anchored to the screen's bottom edge. collapsible: also allow the expanded (collapsible) format, but
// only for the first banner of the session; after that every banner is a normal one, so it never feels pushy.
let collapsibleUsed = false;
function AdBanner(props) {
  const s = useAds();
  const failed = useState(false);
  const pinned = !!(props && (props.pinned || props.collapsible));
  // Decided once per banner instance, so a re-render never re-requests the ad.
  const expand = useState(function() { return !!(props && props.collapsible) && !collapsibleUsed; })[0];
  if (!GMA || !GMA.BannerAd || !s.ready || s.adFree || failed[0]) return null;
  return h(View, { style: pinned ? { alignItems: 'center', backgroundColor: '#0D0D1A' } : { alignItems: 'center', marginTop: 12 } },
    h(GMA.BannerAd, {
      unitId: expand ? UNITS.bannerCollapsible : UNITS.banner,
      size: GMA.BannerAdSize.ANCHORED_ADAPTIVE_BANNER,
      requestOptions: expand ? { networkExtras: { collapsible: 'bottom' } } : undefined,
      onAdLoaded: function() { if (expand) collapsibleUsed = true; },
      onAdFailedToLoad: function() { failed[1](true); }
    }));
}

// Compact native ad styled like a list row, always labelled "Ad". Renders nothing until loaded.
function NativeAdCard(props) {
  const t = props.theme;
  const s = useAds();
  const adS = useState(null);
  useEffect(function() {
    if (!GMA || !GMA.NativeAd || !s.ready || s.adFree) { adS[1](null); return; }
    let dead = false, mine = null;
    GMA.NativeAd.createForAdRequest(UNITS.native, {
      aspectRatio: GMA.NativeMediaAspectRatio ? GMA.NativeMediaAspectRatio.LANDSCAPE : undefined,
      startVideoMuted: true
    }).then(function(a) { if (dead) { a.destroy(); return; } mine = a; adS[1](a); })
      .catch(function() { /* no fill: show nothing */ });
    return function() { dead = true; adS[1](null); if (mine) { try { mine.destroy(); } catch (e) {} } };
  }, [s.ready, s.adFree]);

  const ad = adS[0];
  if (!ad || s.adFree) return null;
  const T = GMA.NativeAssetType;
  const hasVideo = ad.mediaContent && ad.mediaContent.hasVideoContent;
  return h(GMA.NativeAdView, { nativeAd: ad, style: { backgroundColor: t.card, borderRadius: 12, padding: 12, marginBottom: 14 } },
    h(View, { style: { flexDirection: 'row', alignItems: 'center' } },
      ad.icon ? h(GMA.NativeAsset, { assetType: T.ICON }, h(Image, { source: { uri: ad.icon.url }, style: { width: 44, height: 44, borderRadius: 10, marginRight: 10 } })) : null,
      h(View, { style: { flex: 1 } },
        h(View, { style: { flexDirection: 'row', alignItems: 'center' } },
          h(View, { style: { backgroundColor: '#FBBF24', borderRadius: 4, paddingHorizontal: 5, marginRight: 6 } }, h(Text, { style: { fontSize: 10, fontWeight: '800', color: '#000' } }, 'Ad')),
          h(GMA.NativeAsset, { assetType: T.HEADLINE }, h(Text, { numberOfLines: 1, style: { flex: 1, color: t.textPrimary, fontWeight: '700' } }, ad.headline))),
        h(GMA.NativeAsset, { assetType: T.BODY }, h(Text, { numberOfLines: 2, style: { color: t.textSecondary, fontSize: 12, marginTop: 2 } }, ad.body))),
      ad.callToAction ? h(GMA.NativeAsset, { assetType: T.CALL_TO_ACTION }, h(Text, { style: { color: '#FFF', backgroundColor: t.primary, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 8, overflow: 'hidden', marginLeft: 8, fontWeight: '700', fontSize: 12 } }, ad.callToAction)) : null),
    // AdMob requires the media view whenever the creative has video; otherwise we keep the card compact.
    hasVideo ? h(GMA.NativeMediaView, { style: { marginTop: 10, borderRadius: 8, overflow: 'hidden' }, resizeMode: 'cover' }) : null);
}

// "Remove ads for 10 minutes" card (Settings; a compact variant is used on Home).
function AdFreeCard(props) {
  const t = props.theme;
  const s = useAds();
  const busy = useState(false);
  const msg = useState('');
  const watch = async function() {
    busy[1](true); msg[1]('');
    const r = await watchAdForAdFree();
    msg[1](r.message);
    busy[1](false);
  };
  const mins = Math.ceil(s.remainingMs / 60000);
  const total = Math.round(Policy.POLICY.AD_FREE_MS / 60000);
  if (!GMA || (!s.ready && !s.adFree)) {
    return props.compact ? null : h(View, { style: { backgroundColor: t.card, borderRadius: 12, padding: 14 } }, h(Text, { style: { color: t.textSecondary } }, 'Ads are not available on this device.'));
  }
  if (props.compact) {
    // Small, quiet text link.
    return h(TouchableOpacity, { onPress: watch, disabled: busy[0] || !s.ready, style: { marginTop: 12, alignSelf: 'center', padding: 6 } },
      h(Text, { style: { color: s.adFree ? t.green : t.textSecondary, fontSize: 12, textDecorationLine: s.adFree ? 'none' : 'underline' } },
        busy[0] ? 'Loading ad…' : s.adFree ? 'Ad-free for ' + mins + ' more min' : 'Remove ads for ' + total + ' min (' + s.progress + '/' + s.required + ')'));
  }
  return h(View, { style: { backgroundColor: t.card, borderRadius: 12, padding: 14 } },
    h(Text, { style: { color: t.textPrimary, fontSize: 16, fontWeight: '800' } }, 'Ad-free time'),
    h(Text, { style: { color: t.textSecondary, marginTop: 4 } },
      s.adFree ? 'No ads for ' + mins + ' more minute' + (mins === 1 ? '' : 's') + '. Watch more to add time.'
        : 'Watch ' + s.required + ' short ads to use Stickify with no ads for ' + total + ' minutes.'),
    h(View, { style: { flexDirection: 'row', marginTop: 10 } },
      Array.from({ length: s.required }).map(function(_, i) { return h(View, { key: i, style: { flex: 1, height: 6, marginRight: 3, borderRadius: 3, backgroundColor: i < s.progress ? t.primary : '#2D2D4E' } }); })),
    h(Text, { style: { color: t.textSecondary, fontSize: 12, marginTop: 4 } }, s.progress + ' of ' + s.required + ' watched'),
    h(TouchableOpacity, { onPress: watch, disabled: busy[0] || !s.ready, style: { backgroundColor: s.ready ? t.primary : '#3F3F5A', padding: 12, borderRadius: 10, marginTop: 10, alignItems: 'center' } },
      busy[0] ? h(ActivityIndicator, { color: '#FFF' }) : h(Text, { style: { color: '#FFF', fontWeight: '700' } }, 'Watch an ad')),
    msg[0] ? h(Text, { style: { color: t.textSecondary, marginTop: 8 } }, msg[0]) : null,
    s.privacyRequired ? h(TouchableOpacity, { onPress: openPrivacyOptions, style: { marginTop: 12 } }, h(Text, { style: { color: t.textSecondary, textDecorationLine: 'underline', fontSize: 12 } }, 'Ad privacy choices')) : null);
}

module.exports = {
  initAds: initAds, afterSaveOrShare: afterSaveOrShare, watchAdForAdFree: watchAdForAdFree,
  useAds: useAds, AdBanner: AdBanner, NativeAdCard: NativeAdCard, AdFreeCard: AdFreeCard, policy: policy
};
