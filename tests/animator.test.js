const test = require('node:test');
const assert = require('node:assert');
const W = require('../src/webp');
const A = require('../src/animator');

const le = (n, b) => { const a = []; for (let i = 0; i < b; i++) a.push((n >>> (8 * i)) & 255); return a; };
const chunk = (id, body) => [...Buffer.from(id), ...le(body.length, 4), ...body, ...(body.length & 1 ? [0] : [])];
const riff = (chunks) => { const body = [...Buffer.from('WEBP'), ...chunks]; return Uint8Array.from([...Buffer.from('RIFF'), ...le(body.length, 4), ...body]); };

// A static lossy WebP with alpha, like Android's encoder writes: VP8X + ALPH + "VP8 ".
function staticFrame({ dim = 512, payload = 800, alpha = true, seed = 1 } = {}) {
  const vp8 = chunk('VP8 ', [0x10, 0, 0, 0x9d, 0x01, 0x2a, ...le(dim, 2), ...le(dim, 2), ...new Array(payload).fill(seed)]);
  const parts = [...chunk('VP8X', [alpha ? 0x10 : 0, 0, 0, 0, ...le(dim - 1, 3), ...le(dim - 1, 3)])];
  if (alpha) parts.push(...chunk('ALPH', new Array(101).fill(seed + 1))); // odd length -> exercises padding
  parts.push(...vp8);
  return riff(parts);
}

test('mux produces a valid animated WebP that the validator accepts', () => {
  const frames = [1, 2, 3, 4].map((s) => ({ bytes: staticFrame({ seed: s }), durationMs: 100 }));
  const out = A.muxAnimatedWebP(frames);
  const info = W.inspectWebP(out);
  assert.ok(info.ok, info.error);
  assert.deepStrictEqual([info.width, info.height, info.animated, info.hasAlpha, info.frameCount, info.totalMs], [512, 512, true, true, 4, 400]);
  assert.deepStrictEqual(W.validateSticker(info, out.length, { animated: true }), []);
  // RIFF size field must match the real length
  assert.strictEqual(new DataView(out.buffer, out.byteOffset).getUint32(4, true), out.length - 8);
});

test('mux keeps each frame\'s ALPH and VP8 data intact (byte for byte), including padded odd chunks', () => {
  const f = staticFrame({ seed: 7 });
  const out = A.muxAnimatedWebP([{ bytes: f, durationMs: 50 }, { bytes: staticFrame({ seed: 9 }), durationMs: 50 }]);
  const wanted = A.imageChunks(f);
  assert.strictEqual(wanted.length, 2);
  const hay = Buffer.from(out);
  wanted.forEach((c) => assert.ok(hay.indexOf(Buffer.from(c)) > 0, 'frame chunk present in output'));
});

test('mux without alpha clears the alpha flag; clamps tiny durations to the 8 ms minimum', () => {
  const out = A.muxAnimatedWebP([{ bytes: staticFrame({ alpha: false }), durationMs: 1 }, { bytes: staticFrame({ alpha: false }), durationMs: 1 }]);
  const info = W.inspectWebP(out);
  assert.strictEqual(info.hasAlpha, false);
  assert.deepStrictEqual(info.durations, [8, 8]);
});

test('mux rejects too few frames, wrong sizes and already-animated input', () => {
  assert.throws(() => A.muxAnimatedWebP([{ bytes: staticFrame(), durationMs: 100 }]), /at least 2/);
  assert.throws(() => A.muxAnimatedWebP([{ bytes: staticFrame(), durationMs: 100 }, { bytes: staticFrame({ dim: 256 }), durationMs: 100 }]), /512x512/);
  const anim = A.muxAnimatedWebP([{ bytes: staticFrame(), durationMs: 100 }, { bytes: staticFrame(), durationMs: 100 }]);
  assert.throws(() => A.muxAnimatedWebP([{ bytes: anim, durationMs: 100 }, { bytes: staticFrame(), durationMs: 100 }]), /already animated/);
});

test('base64 helpers round-trip arbitrary bytes', () => {
  for (const n of [0, 1, 2, 3, 4, 100, 1001]) {
    const b = Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) & 255);
    assert.deepStrictEqual(Buffer.from(W.base64ToBytes(W.bytesToBase64(b))), Buffer.from(b));
    assert.strictEqual(W.bytesToBase64(b), Buffer.from(b).toString('base64'));
  }
});

test('motion presets loop seamlessly and stay inside sane bounds', () => {
  assert.strictEqual(A.MOTIONS.length, 6);
  A.MOTIONS.forEach((m) => {
    const a = m.at(0), b = m.at(0.999999);
    // periodic: end of the cycle is (nearly) where it started (spin wraps by a full turn)
    const dr = Math.abs(((b.rotation - a.rotation) % 360 + 360) % 360);
    assert.ok(Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01 && Math.abs(a.scale - b.scale) < 0.001 && (dr < 0.01 || Math.abs(dr - 360) < 0.01), m.id + ' loops');
    for (let i = 0; i < 40; i++) { const v = m.at(i / 40); assert.ok(Math.abs(v.x) <= 30 && Math.abs(v.y) <= 30 && v.scale > 0.5 && v.scale < 1.3, m.id + ' bounds'); }
  });
  const plan = A.planFrames(A.MOTIONS[0], 10, 1.5);
  assert.strictEqual(plan.length, 15);
  assert.strictEqual(A.planFrames(A.MOTIONS[0], 30, 5).length, 30, 'capped at 30 frames');
});

// ---- size-budget loop with fake device APIs ----
function fakeDeps(sizeFor) {
  const files = new Map(); let n = 0;
  const FS = {
    cacheDirectory: 'file:///cache/', EncodingType: { Base64: 'base64' },
    async readAsStringAsync(u, o) { return files.get(u).toString('base64'); },
    async writeAsStringAsync(u, s, o) { files.set(u, Buffer.from(s, 'base64')); },
    async deleteAsync(u) { files.delete(u); }
  };
  const IM = { SaveFormat: { WEBP: 'webp' }, qualities: [], async manipulateAsync(u, a, o) { this.qualities.push(o.compress); const out = 'file:///cache/f' + (n++) + '.webp'; files.set(out, Buffer.from(staticFrame({ payload: sizeFor(o.compress) }))); return { uri: out }; } };
  return { FS, IM, files, deps: { FileSystem: FS, ImageManipulator: IM } };
}
const pngs = (n) => Array.from({ length: n }, (_, i) => 'file:///cache/p' + i + '.png');

test('builder: first quality that fits wins and the file is a valid animated sticker', async () => {
  const e = fakeDeps(() => 6000);
  const r = await A.buildAnimatedSticker(pngs(12), 10, e.deps);
  assert.strictEqual(r.quality, 0.6);
  assert.strictEqual(r.frames, 12);
  assert.ok(r.bytes <= 500 * 1024);
  const info = W.inspectWebP(new Uint8Array(e.files.get(r.uri)));
  assert.deepStrictEqual([info.animated, info.frameCount, info.totalMs], [true, 12, 1200]);
});

test('builder: steps quality down when too big', async () => {
  const e = fakeDeps((q) => (q > 0.5 ? 40000 : q > 0.3 ? 30000 : 8000)); // 16 frames: 640K, 480K, 128K
  const r = await A.buildAnimatedSticker(pngs(16), 10, e.deps);
  assert.ok(r.quality <= 0.4);
  assert.ok(r.bytes <= 500 * 1024);
});

test('builder: thins frames (same duration) when even the lowest quality is too big, then gives up clearly', async () => {
  const thin = fakeDeps((q) => 40000); // 20 frames * 40K = 800K at every quality; 10 frames = 400K fits
  const r = await A.buildAnimatedSticker(pngs(20), 10, thin.deps);
  assert.strictEqual(r.frames, 10);
  assert.ok(Math.abs(r.totalMs - 2000) < 5, 'duration preserved');
  const huge = fakeDeps(() => 90000);
  await assert.rejects(A.buildAnimatedSticker(pngs(20), 10, huge.deps), /under 500 KB/);
});
