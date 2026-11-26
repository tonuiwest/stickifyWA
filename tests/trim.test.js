const test = require('node:test');
const assert = require('node:assert');
const T = require('../src/trim');

const W = 300, DUR = 12; // 300 px strip over a 12 s video -> 25 px per second

test('initial selection is 2 s, or the whole clip when shorter', () => {
  assert.deepStrictEqual(T.initialSelection(12), { start: 0, len: 2 });
  assert.deepStrictEqual(T.initialSelection(1.4), { start: 0, len: 1.4 });
});

test('dragging the middle slides the window and stays inside the video', () => {
  const g = { start: 2, len: 2 };
  assert.deepStrictEqual(T.applyDrag('move', g, 50, W, DUR), { start: 4, len: 2 });
  assert.deepStrictEqual(T.applyDrag('move', g, -500, W, DUR), { start: 0, len: 2 }, 'clamped at the start');
  assert.deepStrictEqual(T.applyDrag('move', g, 5000, W, DUR), { start: 10, len: 2 }, 'clamped at the end');
});

test('left handle changes the start; past 3 s it pulls the end along', () => {
  const g = { start: 4, len: 2 }; // end = 6; resizing uses at least 45 px per second
  assert.deepStrictEqual(T.applyDrag('left', g, -45, W, DUR), { start: 3, len: 3 });   // longer by 1 s, end still 6
  assert.deepStrictEqual(T.applyDrag('left', g, -90, W, DUR), { start: 2, len: 3 }, 'stays 3 s, end follows');
  assert.deepStrictEqual(T.applyDrag('left', g, 450, W, DUR), { start: 5, len: 1 }, 'cannot go below 1 s');
  assert.deepStrictEqual(T.applyDrag('left', { start: 0.5, len: 2 }, -900, W, DUR), { start: 0, len: 2.5 }, 'never before 0');
});

test('right handle changes the end; past 3 s it pulls the start along', () => {
  const g = { start: 4, len: 2 };
  assert.deepStrictEqual(T.applyDrag('right', g, 45, W, DUR), { start: 4, len: 3 });
  assert.deepStrictEqual(T.applyDrag('right', g, 90, W, DUR), { start: 5, len: 3 }, 'stays 3 s, start follows');
  assert.deepStrictEqual(T.applyDrag('right', g, -900, W, DUR), { start: 4, len: 1 }, 'min 1 s');
  assert.deepStrictEqual(T.applyDrag('right', { start: 10, len: 1 }, 900, W, DUR), { start: 10, len: 2 }, 'cannot pass the end of the video');
});

test('long videos: resizing is fine-grained, sliding follows the finger', () => {
  const g = { start: 30, len: 2 };
  assert.deepStrictEqual(T.applyDrag('right', g, 22.5, W, 120), { start: 30, len: 2.5 });
  assert.deepStrictEqual(T.applyDrag('move', g, 25, W, 120), { start: 40, len: 2 });
});

test('touch targets: slim handles still have wide grab zones', () => {
  const sel = { start: 4, len: 2 }; // 100..150 px
  assert.strictEqual(T.pickTarget(80, sel, W, DUR), 'left');
  assert.strictEqual(T.pickTarget(105, sel, W, DUR), 'left');
  assert.strictEqual(T.pickTarget(125, sel, W, DUR), 'move');
  assert.strictEqual(T.pickTarget(170, sel, W, DUR), 'right');
  assert.strictEqual(T.pickTarget(40, sel, W, DUR), 'jump');
  assert.strictEqual(T.pickTarget(250, sel, W, DUR), 'jump');
  const narrow = { start: 60, len: 1 }; // 150..152.5 px on a 120 s video
  assert.strictEqual(T.pickTarget(151.25, narrow, W, 120), 'move');
  assert.strictEqual(T.pickTarget(140, narrow, W, 120), 'left');
  assert.strictEqual(T.pickTarget(165, narrow, W, 120), 'right');
});

test('short videos: window can never be longer than the video', () => {
  const dur = 1.5;
  assert.deepStrictEqual(T.applyDrag('right', { start: 0, len: 1.5 }, 500, W, dur), { start: 0, len: 1.5 });
  assert.deepStrictEqual(T.applyDrag('move', { start: 0, len: 1.5 }, 100, W, dur), { start: 0, len: 1.5 });
  const v = T.applyDrag('left', { start: 0, len: 1.5 }, 100, W, dur);
  assert.ok(v.start >= 0 && v.start + v.len <= dur + 1e-9 && v.len >= 1 - 1e-9, JSON.stringify(v));
});

test('every drag result is always a valid selection (fuzz)', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 2000; i++) {
    const dur = 1 + rnd() * 20;
    const L = T.limits(dur);
    const len = L.minLen + rnd() * (L.maxLen - L.minLen);
    const start = rnd() * (dur - len);
    const kind = ['move', 'left', 'right'][i % 3];
    const r = T.applyDrag(kind, { start, len }, (rnd() - 0.5) * 1200, 100 + rnd() * 400, dur);
    assert.ok(r.start >= -1e-9, 'start>=0 ' + JSON.stringify([kind, dur, r]));
    assert.ok(r.start + r.len <= dur + 1e-6, 'end<=dur ' + JSON.stringify([kind, dur, r]));
    assert.ok(r.len >= L.minLen - 1e-6 && r.len <= L.maxLen + 1e-6, 'len in range ' + JSON.stringify([kind, dur, r]));
  }
});

test('videos under 1 s: window is the whole clip (rounded down), never past the end', () => {
  let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 300; i++) {
    const dur = 0.2 + rnd() * 0.79;
    const r = T.applyDrag(['move', 'left', 'right'][i % 3], T.initialSelection(dur), (rnd() - 0.5) * 800, 300, dur);
    assert.ok(r.start >= 0 && r.len > 0 && r.start + r.len <= dur + 1e-6, JSON.stringify([dur, r]));
  }
});

test('tapping the strip centres the window there', () => {
  assert.deepStrictEqual(T.applyTap(150, { start: 0, len: 2 }, W, DUR), { start: 5, len: 2 });
  assert.deepStrictEqual(T.applyTap(0, { start: 5, len: 2 }, W, DUR), { start: 0, len: 2 });
  assert.deepStrictEqual(T.applyTap(300, { start: 0, len: 2 }, W, DUR), { start: 10, len: 2 });
});

test('zero width / duration never produces NaN', () => {
  assert.deepStrictEqual(T.applyDrag('move', { start: 1, len: 2 }, 50, 0, DUR), { start: 1, len: 2 });
  assert.deepStrictEqual(T.applyDrag('move', { start: 1, len: 2 }, 50, W, 0), { start: 1, len: 2 });
});
