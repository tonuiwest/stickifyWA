const test = require('node:test');
const assert = require('node:assert');
const Policy = require('../src/ratePolicy');

const DAY = 24 * 60 * 60 * 1000;
function env() {
  let t = 1_000_000_000_000;
  const mem = { data: null };
  const storage = { read: async () => mem.data && JSON.parse(mem.data), write: async (s) => { mem.data = JSON.stringify(s); } };
  const mk = () => Policy.create(storage, () => t);
  return { mk, mem, advance: (ms) => { t += ms; } };
}

test('nothing is shown before the saved state has been read', async () => {
  const p = env().mk();
  assert.strictEqual(p.shouldPrompt(true), false);
  await p.load();
  assert.strictEqual(p.shouldPrompt(true), true);
});

test('a brand-new visitor who has made nothing is not asked on the very first launch', async () => {
  const p = env().mk();
  await p.recordSessionStart();
  assert.strictEqual(p.shouldPrompt(false), false);
});

test('asked from the second visit, or straight away once they have made something', async () => {
  const p = env().mk();
  await p.recordSessionStart();
  assert.strictEqual(p.shouldPrompt(true), true);
  await p.recordSessionStart();
  assert.strictEqual(p.shouldPrompt(false), true);
});

test('Later hides it for 2 days, then 7, then 21, and stops after the last allowed dismissal', async () => {
  const e = env(); const p = e.mk();
  await p.recordSessionStart(); await p.recordSessionStart();
  for (const days of [2, 7, 21]) {
    await p.recordDismissed();
    assert.strictEqual(p.shouldPrompt(true), false);
    e.advance(days * DAY - 1000);
    assert.strictEqual(p.shouldPrompt(true), false);
    e.advance(2000);
    assert.strictEqual(p.shouldPrompt(true), true);
  }
  await p.recordDismissed(); // 4th
  e.advance(365 * DAY);
  assert.strictEqual(p.shouldPrompt(true), false);
});

test('rating stops the reminder for good, across restarts', async () => {
  const e = env(); const p = e.mk();
  await p.recordSessionStart(); await p.recordSessionStart();
  await p.recordRated();
  assert.strictEqual(p.shouldPrompt(true), false);
  const again = e.mk(); await again.load();
  e.advance(365 * DAY);
  assert.strictEqual(again.shouldPrompt(true), false);
  assert.strictEqual(again.isRated(), true);
});

test('the visit count and snooze survive a restart', async () => {
  const e = env(); const p = e.mk();
  await p.recordSessionStart(); await p.recordSessionStart(); await p.recordDismissed();
  const again = e.mk(); await again.load();
  assert.strictEqual(again.shouldPrompt(true), false);
  e.advance(2 * DAY + 1000);
  assert.strictEqual(again.shouldPrompt(true), true);
});

test('a clock set far into the past cannot silence the reminder for months', async () => {
  const e = env();
  e.mem.data = JSON.stringify({ sessions: 5, rated: false, dismissals: 1, snoozedUntil: 1_000_000_000_000 + 900 * DAY });
  const p = e.mk(); await p.load();
  assert.strictEqual(p.shouldPrompt(true), true);
});

test('corrupt or unreadable storage falls back to a clean state', async () => {
  const p = Policy.create({ read: async () => { throw new Error('bad'); }, write: async () => { throw new Error('full'); } });
  await p.recordSessionStart();
  await p.recordSessionStart();
  assert.strictEqual(p.shouldPrompt(false), true);
});

test('in-app review: a flow that stayed up counts as shown, everything else falls back to the store page', () => {
  assert.strictEqual(Policy.reviewOutcome('done', 4000), 'shown');
  assert.strictEqual(Policy.reviewOutcome('done', Policy.MIN_SHOWN_MS), 'shown');
  assert.strictEqual(Policy.reviewOutcome('done', 50), 'fallback');          // over Google's quota: returns at once
  assert.strictEqual(Policy.reviewOutcome('unavailable', 5000), 'fallback'); // not a Play install / no Play services
  assert.strictEqual(Policy.reviewOutcome(undefined, 5000), 'fallback');
});
