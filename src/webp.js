// Minimal WebP (RIFF) inspector + WhatsApp sticker-spec validator.
// Pure JS, no dependencies, so it runs in Hermes and under plain Node (see tests/).

// WhatsApp sticker limits (https://github.com/WhatsApp/stickers).
var LIMITS = {
  STICKER_SIZE: 512,
  STATIC_MAX_BYTES: 100 * 1024,
  ANIMATED_MAX_BYTES: 500 * 1024,
  ANIMATED_MIN_FRAME_MS: 8,
  ANIMATED_MAX_TOTAL_MS: 10000,
  TRAY_SIZE: 96,
  TRAY_MAX_BYTES: 50 * 1024,
  MIN_STICKERS: 3,
  MAX_STICKERS: 30,
  MAX_EMOJIS: 3,
  MAX_NAME_LENGTH: 128,
  MAX_IDENTIFIER_LENGTH: 128
};

var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64ToBytes(b64) {
  var clean = String(b64).replace(/[^A-Za-z0-9+/]/g, '');
  var out = new Uint8Array(Math.floor(clean.length * 3 / 4));
  var o = 0;
  for (var i = 0; i < clean.length; i += 4) {
    var a = B64.indexOf(clean[i]);
    var b = B64.indexOf(clean[i + 1]);
    var c = i + 2 < clean.length ? B64.indexOf(clean[i + 2]) : -1;
    var d = i + 3 < clean.length ? B64.indexOf(clean[i + 3]) : -1;
    out[o++] = (a << 2) | (b >> 4);
    if (c >= 0) out[o++] = ((b & 15) << 4) | (c >> 2);
    if (d >= 0) out[o++] = ((c & 3) << 6) | d;
  }
  return out.subarray(0, o);
}

function bytesToBase64(bytes) {
  const parts = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    parts.push(B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)] + (i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : "=") + (i + 2 < bytes.length ? B64[c & 63] : "="));
  }
  return parts.join("");
}

function u16(b, o) { return b[o] | (b[o + 1] << 8); }
function u24(b, o) { return b[o] | (b[o + 1] << 8) | (b[o + 2] << 16); }
function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }
function tag(b, o) { return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]); }

// Returns { ok, error?, width, height, animated, hasAlpha, frameCount, durations[], totalMs }
function inspectWebP(bytes) {
  if (!bytes || bytes.length < 20) return { ok: false, error: 'File too small to be a WebP' };
  if (tag(bytes, 0) !== 'RIFF' || tag(bytes, 8) !== 'WEBP') return { ok: false, error: 'Not a WebP file' };

  var info = { ok: true, width: 0, height: 0, animated: false, hasAlpha: false, frameCount: 0, durations: [], totalMs: 0 };
  var pos = 12;
  var end = Math.min(bytes.length, 8 + u32(bytes, 4));
  while (pos + 8 <= end) {
    var id = tag(bytes, pos);
    var size = u32(bytes, pos + 4);
    var body = pos + 8;
    if (body + size > bytes.length) return { ok: false, error: 'Truncated WebP chunk ' + id };

    if (id === 'VP8X') {
      var flags = bytes[body];
      info.animated = (flags & 0x02) !== 0;
      info.hasAlpha = (flags & 0x10) !== 0;
      info.width = u24(bytes, body + 4) + 1;
      info.height = u24(bytes, body + 7) + 1;
    } else if (id === 'ANMF') {
      var dur = u24(bytes, body + 12);
      info.frameCount++;
      info.durations.push(dur);
      info.totalMs += dur;
    } else if (id === 'VP8 ' && !info.width) {
      // key frame: 3 byte tag, start code 9d 01 2a, then 14-bit w/h
      if (bytes[body + 3] === 0x9d && bytes[body + 4] === 0x01 && bytes[body + 5] === 0x2a) {
        info.width = u16(bytes, body + 6) & 0x3fff;
        info.height = u16(bytes, body + 8) & 0x3fff;
      }
    } else if (id === 'VP8L' && !info.width) {
      if (bytes[body] === 0x2f) {
        var bits = u32(bytes, body + 1);
        info.width = (bits & 0x3fff) + 1;
        info.height = ((bits >>> 14) & 0x3fff) + 1;
        info.hasAlpha = ((bits >>> 28) & 1) === 1;
      }
    } else if (id === 'ALPH') {
      info.hasAlpha = true;
    }
    pos = body + size + (size & 1); // chunks are padded to even size
  }
  if (!info.width || !info.height) return { ok: false, error: 'Could not read WebP dimensions' };
  if (info.animated && info.frameCount === 0) return { ok: false, error: 'Animated WebP has no frames' };
  return info;
}

// Validate a sticker image against the WhatsApp spec. Returns an array of human-readable problems.
// `byteLength` is the file size; `opts.animated` is the type the pack requires (packs cannot mix).
function validateSticker(info, byteLength, opts) {
  var problems = [];
  opts = opts || {};
  if (!info || !info.ok) return [info && info.error ? info.error : 'Unreadable image'];
  if (info.width !== LIMITS.STICKER_SIZE || info.height !== LIMITS.STICKER_SIZE) {
    problems.push('Must be ' + LIMITS.STICKER_SIZE + 'x' + LIMITS.STICKER_SIZE + ' px (got ' + info.width + 'x' + info.height + ')');
  }
  if (typeof opts.animated === 'boolean' && opts.animated !== info.animated) {
    problems.push(opts.animated ? 'Pack is animated; this sticker is static' : 'Pack is static; this sticker is animated');
  }
  if (info.animated) {
    if (byteLength > LIMITS.ANIMATED_MAX_BYTES) problems.push('Animated sticker is ' + Math.round(byteLength / 1024) + ' KB (max 500 KB)');
    if (info.totalMs > LIMITS.ANIMATED_MAX_TOTAL_MS) problems.push('Animation is ' + (info.totalMs / 1000).toFixed(1) + ' s long (max 10 s)');
    var tooFast = info.durations.some(function(d) { return d < LIMITS.ANIMATED_MIN_FRAME_MS; });
    if (tooFast) problems.push('A frame lasts under ' + LIMITS.ANIMATED_MIN_FRAME_MS + ' ms');
    if (info.frameCount < 2) problems.push('Animated sticker needs at least 2 frames');
  } else if (byteLength > LIMITS.STATIC_MAX_BYTES) {
    problems.push('Static sticker is ' + Math.round(byteLength / 1024) + ' KB (max 100 KB)');
  }
  return problems;
}

// Validate a whole pack description (as produced by stickerStore). Returns problems[].
function validatePack(pack) {
  var problems = [];
  if (!pack.name || !String(pack.name).trim()) problems.push('Pack needs a name');
  if (pack.name && pack.name.length > LIMITS.MAX_NAME_LENGTH) problems.push('Pack name is longer than 128 characters');
  if (!pack.publisher || !String(pack.publisher).trim()) problems.push('Pack needs a publisher');
  if (!/^[A-Za-z0-9_-]+$/.test(pack.identifier || '') || pack.identifier.length > LIMITS.MAX_IDENTIFIER_LENGTH) {
    problems.push('Pack identifier may only use letters, digits, "_" and "-" (max 128)');
  }
  var n = (pack.stickers || []).length;
  if (n < LIMITS.MIN_STICKERS) problems.push('Add at least ' + LIMITS.MIN_STICKERS + ' stickers (has ' + n + ')');
  if (n > LIMITS.MAX_STICKERS) problems.push('A pack can hold at most ' + LIMITS.MAX_STICKERS + ' stickers (has ' + n + ')');
  (pack.stickers || []).forEach(function(s, i) {
    var e = s.emojis || [];
    if (e.length < 1) problems.push('Sticker ' + (i + 1) + ' needs at least 1 emoji');
    if (e.length > LIMITS.MAX_EMOJIS) problems.push('Sticker ' + (i + 1) + ' has more than 3 emojis');
    if (typeof s.animated === 'boolean' && s.animated !== !!pack.animated_sticker_pack) {
      problems.push('Sticker ' + (i + 1) + ' mixes animated and static (a pack must be one or the other)');
    }
  });
  return problems;
}

// Split free text like "😀 😎" into at most 3 emoji clusters.
function parseEmojis(text) {
  var out = [];
  var Seg = typeof Intl !== 'undefined' && Intl.Segmenter ? Intl.Segmenter : null;
  var parts;
  if (Seg) {
    parts = Array.from(new Seg(undefined, { granularity: 'grapheme' }).segment(String(text || ''))).map(function(s) { return s.segment; });
  } else {
    // Fallback (older Hermes): keep ZWJ sequences / variation selectors / skin tones joined to their base.
    parts = [];
    var cps = Array.from(String(text || ''));
    for (var i = 0; i < cps.length; i++) {
      var cp = cps[i].codePointAt(0);
      var joiner = cp === 0x200d || cp === 0xfe0f || (cp >= 0x1f3fb && cp <= 0x1f3ff) || cp === 0x20e3;
      if (parts.length && (joiner || parts[parts.length - 1].slice(-1) === '‍')) parts[parts.length - 1] += cps[i];
      else parts.push(cps[i]);
    }
  }
  parts.forEach(function(p) {
    if (/\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]️?⃣/u.test(p) && out.indexOf(p) < 0) out.push(p);
  });
  return out.slice(0, LIMITS.MAX_EMOJIS);
}

module.exports = {
  LIMITS: LIMITS,
  base64ToBytes: base64ToBytes,
  bytesToBase64: bytesToBase64,
  inspectWebP: inspectWebP,
  validateSticker: validateSticker,
  validatePack: validatePack,
  parseEmojis: parseEmojis
};
