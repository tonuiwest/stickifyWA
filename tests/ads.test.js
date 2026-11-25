const test = require('node:test');
const assert = require('node:assert');
const Policy = require('../src/adPolicy');

const MIN = 60 * 1000;
const N = Policy.POLICY.REWARD_ADS_REQUIRED; // ads needed to unlock
const unlock = async (p) => { for (let i = 0; i < N; i++) await p.recordRewardedAd(); };
function env() {
  let t = 1_000_000_000_000;
  const mem = { data: null };
  const storage = { read: async () => mem.data && JSON.parse(mem.data), write: async (s) => { mem.data = JSON.stringify(s); } };
  const mk = () => Policy.create(storage, () => t);
  return { mk, mem, advance: (ms) => { t += ms; }, now: () => t };
}

test('the required number of rewarded ads unlocks 10 ad-free minutes, then ads return', async () => {
  const e = env(); const p = e.mk();
  for (let i = 1; i <= N - 1; i++) {
    const r = await p.recordRewardedAd();
    assert.deepStrictEqual([r.unlocked, r.progress], [false, i]);
    assert.strictEqual(p.isAdFree(), false);
  }
  const last = await p.recordRewardedAd();
  assert.strictEqual(last.unlocked, true);
  assert.strictEqual(last.progress, 0);
  assert.strictEqual(p.isAdFree(), true);
  assert.strictEqual(p.shouldShowInline(), false);
  e.advance(9 * MIN + 59_000); assert.strictEqual(p.isAdFree(), true);
  e.advance(2_000);            assert.strictEqual(p.isAdFree(), false);
  assert.strictEqual(p.shouldShowInline(), true);
});

test('unlocking again while ad-free stacks the time', async () => {
  const e = env(); const p = e.mk();
  await unlock(p);
  e.advance(4 * MIN);
  await unlock(p);
  assert.ok(Math.abs(p.remainingMs() - 16 * MIN) < 1000);
});

test('progress and ad-free time survive an app restart', async () => {
  const e = env(); let p = e.mk();
  for (let i = 0; i < N - 1; i++) await p.recordRewardedAd();
  p = e.mk(); await p.load();
  assert.strictEqual(p.snapshot().progress, N - 1);
  await p.recordRewardedAd();
  p = e.mk(); await p.load();
  assert.strictEqual(p.isAdFree(), true);
});

test('a absurd stored expiry (clock tampering) is discarded', async () => {
  const e = env();
  e.mem.data = JSON.stringify({ adFreeUntil: e.now() + 1000 * 60 * MIN });
  const p = e.mk(); await p.load();
  assert.strictEqual(p.isAdFree(), false);
});

test('interstitial: only every 3rd save once the gap since the last ad has passed', async () => {
  const e = env(); const p = e.mk();
  e.advance(10 * MIN);
  assert.strictEqual(await p.shouldShowInterstitialAfterSave(), false); // 1
  assert.strictEqual(await p.shouldShowInterstitialAfterSave(), false); // 2
  assert.strictEqual(await p.shouldShowInterstitialAfterSave(), true);  // 3
  await p.recordFullscreenShown('interstitial');
  e.advance(5 * MIN);
  for (let i = 0; i < 2; i++) assert.strictEqual(await p.shouldShowInterstitialAfterSave(), false); // 4,5
  assert.strictEqual(await p.shouldShowInterstitialAfterSave(), true);  // 6, gap satisfied
});

test('interstitial respects the gap and ad-free state', async () => {
  const e = env(); const p = e.mk();
  e.advance(10 * MIN);
  await p.shouldShowInterstitialAfterSave(); await p.shouldShowInterstitialAfterSave();
  await p.recordFullscreenShown('rewarded');                       // an ad was just shown
  assert.strictEqual(await p.shouldShowInterstitialAfterSave(), false, 'too soon after another full-screen ad');
  for (let i = 0; i < 2; i++) await p.shouldShowInterstitialAfterSave();
  e.advance(4 * MIN);
  assert.strictEqual(await p.shouldShowInterstitialAfterSave(), true, 'save #6: multiple of 3 and the gap has passed');
  await unlock(p);
  await p.shouldShowInterstitialAfterSave(); await p.shouldShowInterstitialAfterSave();
  assert.strictEqual(await p.shouldShowInterstitialAfterSave(), false, 'ad-free');
});

test('app-open: not in first session, needs >=5 min away, 4 h cooldown, not ad-free', async () => {
  const e = env(); const p = e.mk();
  e.advance(10 * MIN);
  await p.recordSessionStart();
  assert.strictEqual(await p.shouldShowAppOpen(60 * MIN), false, 'first session');
  await p.recordSessionStart();
  assert.strictEqual(await p.shouldShowAppOpen(2 * MIN), false, 'too brief an absence');
  assert.strictEqual(await p.shouldShowAppOpen(6 * MIN), true);
  await p.recordFullscreenShown('appOpen');
  e.advance(3 * 60 * MIN);
  assert.strictEqual(await p.shouldShowAppOpen(60 * MIN), false, 'cooldown');
  e.advance(61 * MIN);
  assert.strictEqual(await p.shouldShowAppOpen(60 * MIN), true);
  await unlock(p);
  assert.strictEqual(await p.shouldShowAppOpen(60 * MIN), false, 'ad-free');
});

test('subscribers are notified on changes', async () => {
  const e = env(); const p = e.mk(); let n = 0;
  const off = p.subscribe(() => n++);
  await p.recordRewardedAd(); assert.ok(n >= 1);
  off(); const before = n; await p.recordRewardedAd(); assert.strictEqual(n, before);
});
