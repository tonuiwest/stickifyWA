// Pure rules for *when* to remind someone to rate the app. State lives in one small object persisted through an
// injected storage and time is injected, so this is unit tested under Node (tests/rate.test.js).
//
// Goals: ask people who have actually used the app (2nd visit, or after they made something), keep the reminder on the
// first screen until they rate, back off after "Later" (2 days, then a week, then three weeks), and stop for good after
// they rate or after MAX_PROMPTS dismissals.

const DAY = 24 * 60 * 60 * 1000;

const POLICY = {
  MIN_SESSIONS: 2,
  SNOOZE_MS: [2 * DAY, 7 * DAY, 21 * DAY],
  MAX_DISMISSALS: 4
};

function freshState() {
  return { sessions: 0, rated: false, dismissals: 0, snoozedUntil: 0 };
}

function create(storage, now, overrides) {
  const P = Object.assign({}, POLICY, overrides || {});
  const clock = now || Date.now;
  let state = freshState();
  let loaded = null;
  let ready = false;
  const listeners = [];

  function emit() { listeners.slice().forEach(function(l) { try { l(); } catch (e) {} }); }
  async function persist() { try { await storage.write(state); } catch (e) {} }

  // Concurrent callers share one read, so a launch and the first screen never race each other.
  function load() {
    if (!loaded) {
      loaded = (async function() {
        try {
          const saved = await storage.read();
          if (saved && typeof saved === 'object') state = Object.assign(freshState(), saved);
        } catch (e) {}
        // A clock moved backwards (or a corrupt value) must not silence the reminder for months.
        const longest = P.SNOOZE_MS[P.SNOOZE_MS.length - 1];
        if (!(state.snoozedUntil <= clock() + longest)) state.snoozedUntil = 0;
        ready = true;
        emit();
        return state;
      })();
    }
    return loaded;
  }

  // `madeSomething`: the person has already created a sticker or pack, so they know what they would be rating.
  function shouldPrompt(madeSomething) {
    if (!ready) return false; // never flash the card before the saved state is read
    if (state.rated) return false;
    if (state.dismissals >= P.MAX_DISMISSALS) return false;
    if (clock() < state.snoozedUntil) return false;
    return state.sessions >= P.MIN_SESSIONS || !!madeSomething;
  }

  return {
    P: P,
    load: load,
    subscribe: function(l) { listeners.push(l); return function() { const i = listeners.indexOf(l); if (i >= 0) listeners.splice(i, 1); }; },
    shouldPrompt: shouldPrompt,
    isRated: function() { return state.rated; },

    async recordSessionStart() { await load(); state.sessions += 1; await persist(); emit(); },
    // They tapped Rate (or went to the store from Settings): never ask again.
    async recordRated() { await load(); state.rated = true; await persist(); emit(); },
    // They tapped Later.
    async recordDismissed() {
      await load();
      const step = Math.min(state.dismissals, P.SNOOZE_MS.length - 1);
      state.dismissals += 1;
      state.snoozedUntil = clock() + P.SNOOZE_MS[step];
      await persist();
      emit();
    }
  };
}

module.exports = { POLICY: POLICY, create: create };
