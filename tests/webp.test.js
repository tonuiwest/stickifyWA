const test = require('node:test');
const assert = require('node:assert');
const W = require('../src/webp');

function le(n, bytes) { const a = []; for (let i = 0; i < bytes; i++) a.push((n >>> (8 * i)) & 255); return a; }
function chunk(id, body) {
  const pad = body.length & 1 ? [0] : [];
  return [...Buffer.from(id), ...le(body.length, 4), ...body, ...pad];
}
// Build a synthetic animated WebP (parser doesn't decode frame payloads).
function riff(chunks) { const body = [...Buffer.from('WEBP'), ...chunks]; return Uint8Array.from([...Buffer.from('RIFF'), ...le(body.length, 4), ...body]); }
// Static lossy: "VP8 " key frame header = 3-byte tag, start code 9d 01 2a, then 14-bit width/height.
function lossy(w, h) { return riff(chunk('VP8 ', [0x10, 0, 0, 0x9d, 0x01, 0x2a, ...le(w, 2), ...le(h, 2), 0, 0, 0, 0])); }
// Static lossless: "VP8L" signature 0x2f then (w-1) 14 bits | (h-1) 14 bits | alpha bit.
function lossless(w, h, alpha) { const bits = ((w - 1) | ((h - 1) << 14) | ((alpha ? 1 : 0) << 28)) >>> 0; return riff(chunk('VP8L', [0x2f, ...le(bits, 4), 0, 0])); }
function animated({ w = 512, h = 512, durations = [100, 100, 100], pad = 0 }) {
  const vp8x = chunk('VP8X', [0x12, 0, 0, 0, ...le(w - 1, 3), ...le(h - 1, 3)]); // anim + alpha
  const anim = chunk('ANIM', [0, 0, 0, 0, 0, 0]);
  const frames = durations.flatMap((d) => chunk('ANMF', [0,0,0, 0,0,0, ...le(w - 1, 3), ...le(h - 1, 3), ...le(d, 3), 0, ...new Array(pad).fill(7)]));
  const body = [...Buffer.from('WEBP'), ...vp8x, ...anim, ...frames];
  return Uint8Array.from([...Buffer.from('RIFF'), ...le(body.length, 4), ...body]);
}

test('inspects static lossy, lossless and rejects wrong sizes', () => {
  const bytes = lossy(512, 512);
  const info = W.inspectWebP(bytes);
  assert.ok(info.ok, info.error);
  assert.strictEqual(info.width, 512);
  assert.strictEqual(info.height, 512);
  assert.strictEqual(info.animated, false);
  assert.deepStrictEqual(W.validateSticker(info, bytes.length, { animated: false }), []);
  const ll = W.inspectWebP(lossless(512, 512, true));
  assert.deepStrictEqual([ll.width, ll.height, ll.hasAlpha, ll.animated], [512, 512, true, false]);
  assert.match(W.validateSticker(W.inspectWebP(lossy(256, 300)), 1000, {}).join(), /got 256x300/);
});

test('rejects non-webp and truncated input', () => {
  assert.strictEqual(W.inspectWebP(new Uint8Array(40)).ok, false);
  const bytes = lossy(512, 512);
  assert.strictEqual(W.inspectWebP(bytes.subarray(0, 30)).ok, false);
});

test('parses an animated sticker', () => {
  const bytes = animated({});
  const info = W.inspectWebP(bytes);
  assert.ok(info.ok, info.error);
  assert.strictEqual(info.animated, true);
  assert.strictEqual(info.frameCount, 3);
  assert.strictEqual(info.totalMs, 300);
  assert.deepStrictEqual(W.validateSticker(info, bytes.length, { animated: true }), []);
});

test('flags animated-spec violations', () => {
  const fast = W.inspectWebP(animated({ durations: [4, 100] }));
  assert.match(W.validateSticker(fast, 1000, {}).join(), /under 8 ms/);
  const long = W.inspectWebP(animated({ durations: Array(11).fill(1000) }));
  assert.match(W.validateSticker(long, 1000, {}).join(), /max 10 s/);
  const big = W.inspectWebP(animated({}));
  assert.match(W.validateSticker(big, 501 * 1024, {}).join(), /max 500 KB/);
  const wrongSize = W.inspectWebP(animated({ w: 256, h: 256 }));
  assert.match(W.validateSticker(wrongSize, 1000, {}).join(), /512x512/);
});

test('flags static size and pack-type mixing', () => {
  const bytes = lossy(512, 512);
  const info = W.inspectWebP(bytes);
  assert.match(W.validateSticker(info, 101 * 1024, {}).join(), /max 100 KB/);
  assert.match(W.validateSticker(info, 1000, { animated: true }).join(), /Pack is animated/);
});

test('base64 round trip', () => {
  const src = Buffer.from('hello sticker world!!');
  assert.deepStrictEqual(Buffer.from(W.base64ToBytes(src.toString('base64'))), src);
  const odd = Buffer.from('ab');
  assert.deepStrictEqual(Buffer.from(W.base64ToBytes(odd.toString('base64'))), odd);
});

test('validatePack', () => {
  const ok = { identifier: 'my_pack-1', name: 'N', publisher: 'P', animated_sticker_pack: false,
    stickers: [1, 2, 3].map(() => ({ emojis: ['😀'], animated: false })) };
  assert.deepStrictEqual(W.validatePack(ok), []);
  assert.match(W.validatePack({ ...ok, stickers: ok.stickers.slice(0, 2) }).join(), /at least 3/);
  assert.match(W.validatePack({ ...ok, identifier: 'a.b' }).join(), /identifier/);
  assert.match(W.validatePack({ ...ok, stickers: Array(31).fill(ok.stickers[0]) }).join(), /at most 30/);
  assert.match(W.validatePack({ ...ok, stickers: [{ emojis: [] }, ...ok.stickers] }).join(), /at least 1 emoji/);
  assert.match(W.validatePack({ ...ok, stickers: [{ emojis: ['😀','😀','😀','😀'] }, ...ok.stickers] }).join(), /more than 3/);
  assert.match(W.validatePack({ ...ok, animated_sticker_pack: true }).join(), /mixes animated and static/);
});

test('parseEmojis', () => {
  assert.deepStrictEqual(W.parseEmojis('hi 😀 😎'), ['😀', '😎']);
  assert.deepStrictEqual(W.parseEmojis('👨‍👩‍👧❤️'), ['👨‍👩‍👧', '❤️']);
  assert.strictEqual(W.parseEmojis('😀😁😂🤣').length, 3);
  assert.deepStrictEqual(W.parseEmojis('abc 123'), []);
});
