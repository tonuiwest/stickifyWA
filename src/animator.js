// Animated sticker builder.
//
// Android/Expo can encode a *static* WebP but not an animated one, and animated WebP is only a RIFF container:
// a VP8X header, an ANIM chunk and one ANMF chunk per frame, where each frame's payload is the (ALPH +) VP8 /
// VP8L chunks of an ordinary static WebP. So we encode every frame with the platform encoder and mux them
// ourselves. Pure JS + injected device APIs => unit tested under Node (tests/animator.test.js).

const W = require('./webp');
const LIMITS = W.LIMITS;

function le(n, bytes) { const a = []; for (let i = 0; i < bytes; i++) a.push((n >>> (8 * i)) & 255); return a; }
function ascii(s) { return [s.charCodeAt(0), s.charCodeAt(1), s.charCodeAt(2), s.charCodeAt(3)]; }
function tagAt(b, o) { return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]); }
function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }

// The image-data chunks (ALPH, VP8, VP8L) of a static WebP, as raw bytes including their chunk headers.
function imageChunks(bytes) {
  const out = [];
  let pos = 12;
  const end = Math.min(bytes.length, 8 + u32(bytes, 4));
  while (pos + 8 <= end) {
    const id = tagAt(bytes, pos);
    const size = u32(bytes, pos + 4);
    const total = 8 + size + (size & 1);
    if (id === 'ALPH' || id === 'VP8 ' || id === 'VP8L') out.push(bytes.subarray(pos, Math.min(pos + total, bytes.length)));
    pos += total;
  }
  return out;
}

// frames: [{ bytes: Uint8Array (static WebP, 512x512), durationMs }]  ->  Uint8Array (animated WebP)
function muxAnimatedWebP(frames, opts) {
  const size = LIMITS.STICKER_SIZE;
  const loop = (opts && opts.loop) || 0; // 0 = forever
  if (!frames || frames.length < 2) throw new Error('Need at least 2 frames');
  let alpha = false;
  const anmf = [];
  frames.forEach(function(f, i) {
    const info = W.inspectWebP(f.bytes);
    if (!info.ok) throw new Error('Frame ' + (i + 1) + ': ' + info.error);
    if (info.animated) throw new Error('Frame ' + (i + 1) + ' is already animated');
    if (info.width !== size || info.height !== size) throw new Error('Frame ' + (i + 1) + ' must be ' + size + 'x' + size);
    if (info.hasAlpha) alpha = true;
    const parts = imageChunks(f.bytes);
    if (!parts.length) throw new Error('Frame ' + (i + 1) + ' has no image data');
    const dur = Math.max(LIMITS.ANIMATED_MIN_FRAME_MS, Math.min(0xffffff, Math.round(f.durationMs)));
    // flags: bit0 = dispose to background, bit1 = do not blend  -> every frame fully replaces the last (no ghosting)
    let body = [0, 0, 0, 0, 0, 0].concat(le(size - 1, 3), le(size - 1, 3), le(dur, 3), [3]);
    const head = Uint8Array.from(body);
    let len = head.length; parts.forEach(function(p) { len += p.length; });
    const chunk = new Uint8Array(8 + len + (len & 1));
    chunk.set(ascii('ANMF'), 0); chunk.set(le(len, 4), 4); chunk.set(head, 8);
    let off = 8 + head.length; parts.forEach(function(p) { chunk.set(p, off); off += p.length; });
    anmf.push(chunk);
  });
  const vp8x = Uint8Array.from(ascii('VP8X').concat(le(10, 4), [0x02 | (alpha ? 0x10 : 0), 0, 0, 0], le(size - 1, 3), le(size - 1, 3)));
  const anim = Uint8Array.from(ascii('ANIM').concat(le(6, 4), [0, 0, 0, 0], le(loop, 2)));
  let total = 4 + vp8x.length + anim.length; anmf.forEach(function(c) { total += c.length; });
  const out = new Uint8Array(8 + total);
  out.set(ascii('RIFF'), 0); out.set(le(total, 4), 4); out.set(ascii('WEBP'), 8);
  let o = 12; out.set(vp8x, o); o += vp8x.length; out.set(anim, o); o += anim.length;
  anmf.forEach(function(c) { out.set(c, o); o += c.length; });
  return out;
}

// ---- motion presets -------------------------------------------------------------------------------
// at(t) with t in [0,1) -> { x, y, scale, rotation(deg) } applied to the whole sticker (x/y in canvas px, 260 base).
// Every preset is periodic (value at t=0 == value at t=1) so the loop has no jump.
const TAU = Math.PI * 2;
const MOTIONS = [
  { id: 'bounce', label: 'Bounce', at: function(t) { const a = Math.abs(Math.sin(t * Math.PI)); return { x: 0, y: -a * 26, scale: 1 - (1 - a) * 0.05, rotation: 0 }; } },
  { id: 'shake', label: 'Shake', at: function(t) { return { x: Math.sin(t * TAU * 4) * 9, y: 0, scale: 1, rotation: Math.sin(t * TAU * 4) * 5 }; } },
  { id: 'pulse', label: 'Pulse', at: function(t) { return { x: 0, y: 0, scale: 1 + 0.1 * Math.sin(t * TAU), rotation: 0 }; } },
  { id: 'spin', label: 'Spin', at: function(t) { return { x: 0, y: 0, scale: 0.86, rotation: t * 360 }; } },
  { id: 'wobble', label: 'Wobble', at: function(t) { return { x: 0, y: 0, scale: 1, rotation: Math.sin(t * TAU) * 12 }; } },
  { id: 'float', label: 'Float', at: function(t) { return { x: Math.sin(t * TAU) * 6, y: Math.sin(t * TAU * 2) * 8, scale: 1, rotation: Math.sin(t * TAU) * 3 }; } }
];

function planFrames(motion, fps, seconds) {
  const n = Math.max(2, Math.min(30, Math.round(fps * seconds)));
  const out = [];
  for (let i = 0; i < n; i++) out.push(motion.at(i / n));
  return out;
}

// ---- encoding with a size budget --------------------------------------------------------------------
// frameUris: 512x512 PNG files. deps: { FileSystem, ImageManipulator }.
// Tries lower WebP quality until the animated file fits 500 KB (with a small safety margin); if even the lowest
// quality is too big it halves the frame rate (keeping the same duration) and tries again.
async function buildAnimatedSticker(frameUris, fps, deps, onProgress) {
  const FS = deps.FileSystem, IM = deps.ImageManipulator;
  const budget = LIMITS.ANIMATED_MAX_BYTES - 8 * 1024;
  let uris = frameUris.slice();
  let frameMs = 1000 / fps;
  const qualities = [0.6, 0.4, 0.25, 0.15];
  for (let attempt = 0; attempt < 2; attempt++) {
    for (let qi = 0; qi < qualities.length; qi++) {
      const encoded = [];
      for (let i = 0; i < uris.length; i++) {
        if (onProgress) onProgress('Encoding frame ' + (i + 1) + '/' + uris.length + (qi ? ' (smaller)' : ''));
        const r = await IM.manipulateAsync(uris[i], [], { compress: qualities[qi], format: IM.SaveFormat.WEBP });
        const b64 = await FS.readAsStringAsync(r.uri, { encoding: FS.EncodingType.Base64 });
        encoded.push({ bytes: W.base64ToBytes(b64), durationMs: frameMs });
        await FS.deleteAsync(r.uri, { idempotent: true }).catch(function() {});
      }
      const file = muxAnimatedWebP(encoded);
      if (file.length <= budget) {
        const dest = FS.cacheDirectory + 'anim_' + Date.now() + '.webp';
        await FS.writeAsStringAsync(dest, W.bytesToBase64(file), { encoding: FS.EncodingType.Base64 });
        const info = W.inspectWebP(file);
        const problems = W.validateSticker(info, file.length, { animated: true });
        if (problems.length) throw new Error(problems.join('; '));
        return { uri: dest, bytes: file.length, frames: encoded.length, frameMs: frameMs, totalMs: info.totalMs, quality: qualities[qi] };
      }
    }
    if (uris.length < 8) break;
    uris = uris.filter(function(_, i) { return i % 2 === 0; }); // drop every other frame, double the hold time
    frameMs *= 2;
  }
  throw new Error('Could not fit this animation under 500 KB. Try a shorter clip or a simpler image.');
}

module.exports = { muxAnimatedWebP: muxAnimatedWebP, MOTIONS: MOTIONS, planFrames: planFrames, buildAnimatedSticker: buildAnimatedSticker, imageChunks: imageChunks };
