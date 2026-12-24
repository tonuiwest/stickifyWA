// Pure rules for *when* to remind someone to rate the app. State lives in one small object persisted through an
// injected storage and time is injected, so this is unit tested under Node (tests/rate.test.js).
//
// Goals: ask people who have actually used the app (2nd visit, or after they made something), and leave them alone for a
// long time once Google's star sheet has been shown. Google never says whether they rated, so "shown" is all we know.

const DAY = 24 * 60 * 60 * 1000;

const POLICY = {
  MIN_SESSIONS: 2,
  SHOWN_SNOOZE_MS: 60 * DAY,  // the sheet was shown: they rated it or closed it
  RETRY_SNOOZE_MS: 2 * DAY,   // Google showed nothing (quota, offline, not a Play install): try again later
  MAX_SHOWN: 4
};

// `dismissals` counts how often the sheet was shown. The name is kept from the old "Later" button, so saved state on
// phones that update still counts. `rated` is also from then: anyone who tapped "Rate now" is never asked again.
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
        const longest = Math.max(P.SHOWN_SNOOZE_MS, P.RETRY_SNOOZE_MS);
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
    if (!ready) return false; // never ask before the saved state is read
    if (state.rated) return false;
    if (state.dismissals >= P.MAX_SHOWN) return false;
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
    // They opened the store page from Settings: never ask again.
    async recordRated() { await load(); state.rated = true; await persist(); emit(); },
    // We asked Google to show its star sheet. `shown`: it was on screen (see reviewOutcome).
    async recordAsked(shown) {
      await load();
      if (shown) state.dismissals += 1;
      state.snoozedUntil = clock() + (shown ? P.SHOWN_SNOOZE_MS : P.RETRY_SNOOZE_MS);
      await persist();
      emit();
    }
  };
}

// Google's in-app review flow never says whether its star sheet was shown (over its quota it returns at once, and it
// does nothing at all outside a Play install). So: a flow that reported "done" and stayed up for at least MIN_SHOWN_MS
// counts as shown; anything else means the person saw nothing, and we quietly try again another day.
const MIN_SHOWN_MS = 1000;
function reviewOutcome(result, elapsedMs, minShownMs) {
  const min = typeof minShownMs === 'number' ? minShownMs : MIN_SHOWN_MS;
  return result === 'done' && elapsedMs >= min ? 'shown' : 'notShown';
}

module.exports = { POLICY: POLICY, create: create, reviewOutcome: reviewOutcome, MIN_SHOWN_MS: MIN_SHOWN_MS };
