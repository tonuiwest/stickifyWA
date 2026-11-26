// Pure, device-independent rules for *when* ads may be shown, plus the "ad-free time" reward.
// All state lives in one small object persisted through an injected storage, and time is injected,
// so this is unit tested under Node (tests/ads.test.js).

const POLICY = {
  // Rewarded unlock: watch this many rewarded ads (3) -> get AD_FREE_MS (10 min) of ad-free use.
  REWARD_ADS_REQUIRED: 3,
  AD_FREE_MS: 10 * 60 * 1000,

  // Interstitial: only at a natural break (right after something was saved or shared). It needs this many saves/shares
  // since the last full-screen ad (so the first one is always free) AND this much time.
  INTERSTITIAL_EVERY_N_ACTIONS: 2,
  MIN_GAP_BETWEEN_FULLSCREEN_MS: 2 * 60 * 1000,

  // App-open: only when coming back to the app after a real absence, rarely, and never in the first session.
  APP_OPEN_MIN_BACKGROUND_MS: 5 * 60 * 1000,
  APP_OPEN_COOLDOWN_MS: 4 * 60 * 60 * 1000,
  APP_OPEN_MIN_SESSIONS: 2
};

function freshState() {
  return { adFreeUntil: 0, rewardProgress: 0, actionsSinceAd: 0, sessions: 0, lastFullscreenAt: 0, lastAppOpenAt: 0 };
}

function create(storage, now, overrides) {
  const P = Object.assign({}, POLICY, overrides || {});
  const clock = now || Date.now;
  let state = freshState();
  let loaded = false;
  const listeners = [];

  function emit() { listeners.slice().forEach(function(l) { try { l(); } catch (e) {} }); }
  async function persist() { try { await storage.write(state); } catch (e) {} }

  async function load() {
    if (loaded) return state;
    try {
      const saved = await storage.read();
      if (saved && typeof saved === 'object') state = Object.assign(freshState(), saved);
    } catch (e) {}
    // A clock moved backwards (or a corrupt value) must not grant unlimited ad-free time.
    if (state.adFreeUntil > clock() + P.AD_FREE_MS * 50) state.adFreeUntil = 0;
    loaded = true;
    emit();
    return state;
  }

  const isAdFree = function() { return state.adFreeUntil > clock(); };
  const remainingMs = function() { return Math.max(0, state.adFreeUntil - clock()); };

  return {
    P: P,
    load: load,
    subscribe: function(l) { listeners.push(l); return function() { const i = listeners.indexOf(l); if (i >= 0) listeners.splice(i, 1); }; },
    snapshot: function() {
      return { adFree: isAdFree(), remainingMs: remainingMs(), progress: state.rewardProgress, required: P.REWARD_ADS_REQUIRED };
    },
    isAdFree: isAdFree,
    remainingMs: remainingMs,

    // One rewarded ad completed. Returns { unlocked, progress }.
    async recordRewardedAd() {
      await load();
      state.rewardProgress += 1;
      let unlocked = false;
      if (state.rewardProgress >= P.REWARD_ADS_REQUIRED) {
        // Stack on top of any time still remaining so nobody loses minutes by watching early.
        state.adFreeUntil = Math.max(clock(), state.adFreeUntil) + P.AD_FREE_MS;
        state.rewardProgress = 0;
        unlocked = true;
      }
      await persist();
      emit();
      return { unlocked: unlocked, progress: state.rewardProgress };
    },

    async recordFullscreenShown(kind) {
      await load();
      state.lastFullscreenAt = clock();
      if (kind !== 'appOpen') state.actionsSinceAd = 0;
      if (kind === 'appOpen') state.lastAppOpenAt = clock();
      await persist();
    },

    async recordSessionStart() { await load(); state.sessions += 1; await persist(); },

    // Call once per successful save or share. Returns true if an interstitial may be shown now. If it cannot be (too
    // soon, or no ad loaded) the count is kept, so the next save or share gets the chance.
    async shouldShowInterstitialAfterAction() {
      await load();
      state.actionsSinceAd += 1;
      await persist();
      if (isAdFree()) return false;
      if (state.actionsSinceAd < P.INTERSTITIAL_EVERY_N_ACTIONS) return false;
      return clock() - state.lastFullscreenAt >= P.MIN_GAP_BETWEEN_FULLSCREEN_MS;
    },

    // `backgroundedMs` = how long the app was in the background before returning.
    async shouldShowAppOpen(backgroundedMs) {
      await load();
      if (isAdFree()) return false;
      if (state.sessions < P.APP_OPEN_MIN_SESSIONS) return false;
      if (backgroundedMs < P.APP_OPEN_MIN_BACKGROUND_MS) return false;
      if (clock() - state.lastAppOpenAt < P.APP_OPEN_COOLDOWN_MS) return false;
      return clock() - state.lastFullscreenAt >= P.MIN_GAP_BETWEEN_FULLSCREEN_MS;
    },

    // Banner / native placements: simply "not ad-free".
    shouldShowInline: function() { return !isAdFree(); }
  };
}

module.exports = { POLICY: POLICY, create: create };
