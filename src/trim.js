// Pure maths for the video trim strip, so drag behaviour is unit tested (tests/trim.test.js).
// All times are seconds. A selection is { start, len } inside a video of `dur` seconds, with 1-3 s length
// (WhatsApp animated stickers allow at most 10 s; we keep clips short so the file stays under 500 KB).

const MIN_LEN = 1;
const MAX_LEN = 3;

function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
function round1(x) { return Math.round(x * 10) / 10; }

// Round to 0.1 s without ever letting the window run past the end of the video or drop below the minimum length.
function fit(start, len, dur) {
  const L = limits(dur);
  let s = round1(Math.max(0, start)), l = round1(len);
  if (s + l > dur + 1e-9) {
    l = Math.floor((dur - s) * 10 + 1e-9) / 10;
    if (l < L.minLen - 1e-9) { l = L.minLen; s = Math.max(0, Math.floor((dur - l) * 10 + 1e-9) / 10); if (s + l > dur + 1e-9) l = Math.round(dur * 1000) / 1000 - s; }
  }
  return { start: s, len: l };
}

function limits(dur) { return { minLen: Math.min(MIN_LEN, dur), maxLen: Math.min(MAX_LEN, dur) }; }

// Initial selection for a freshly picked video.
function initialSelection(dur) { return fit(0, Math.min(2, dur), dur); }

// While resizing, one second never takes less than this much finger travel, so long videos stay easy to fine-tune.
const RESIZE_MIN_PX_PER_SEC = 45;

// Which part of the window a finger landing at x px grabs: 'left' | 'right' | 'move', or 'jump' (outside it).
// The handles are slim, but their touch zones reach well outside the window; a narrow window keeps a middle third.
function pickTarget(x, sel, width, dur) {
  if (!width || !dur) return 'move';
  const left = (sel.start / dur) * width, right = ((sel.start + sel.len) / dur) * width;
  const outer = 28, inner = Math.min(18, (right - left) / 3);
  if (x >= left - outer && x < left + inner) return 'left';
  if (x > right - inner && x <= right + outer) return 'right';
  return x >= left && x <= right ? 'move' : 'jump';
}

// Apply a drag of `dx` pixels on a strip `width` px wide covering `dur` seconds.
// kind: 'move' (slide the window), 'left' (change the start), 'right' (change the end). Stretching a handle past the
// maximum length pulls the other end along, so a handle never feels stuck.
function applyDrag(kind, grab, dx, width, dur) {
  if (!width || !dur) return { start: grab.start, len: grab.len };
  const L = limits(dur);
  const w = kind === 'move' ? width : Math.max(width, dur * RESIZE_MIN_PX_PER_SEC);
  const ds = (dx / w) * dur;
  let s = grab.start, l = grab.len;
  if (kind === 'move') {
    s = clamp(s + ds, 0, dur - l);
  } else if (kind === 'left') {
    const end = grab.start + grab.len;
    s = clamp(s + ds, 0, end - L.minLen);
    l = Math.min(L.maxLen, end - s);
  } else { // right
    const end = clamp(grab.start + grab.len + ds, grab.start + L.minLen, dur);
    l = Math.min(L.maxLen, end - grab.start);
    s = end - l;
  }
  return fit(s, l, dur);
}

// Tap on the strip at x px: centre the window there (keeping its length).
function applyTap(x, sel, width, dur) {
  if (!width || !dur) return sel;
  const t = (x / width) * dur;
  return fit(clamp(t - sel.len / 2, 0, dur - sel.len), sel.len, dur);
}

module.exports = { MIN_LEN: MIN_LEN, MAX_LEN: MAX_LEN, limits: limits, initialSelection: initialSelection, pickTarget: pickTarget, applyDrag: applyDrag, applyTap: applyTap };
