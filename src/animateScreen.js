// Animated sticker maker: motion effects on a still sticker, or a trimmed video clip -> looping animated WebP.
// Live preview while editing, and a looping preview of the final encoded result before anything is added.

const React = require('react');
const { useState, useEffect, useRef } = React;
const { View, Text, ScrollView, TouchableOpacity, Modal, ActivityIndicator, Image, PanResponder, Pressable } = require('react-native');
// Import the one icon set directly: the package index would bundle every icon font (~4 MB).
const MaterialIcons = require('@expo/vector-icons/MaterialIcons').default;
const { useSafeAreaInsets } = require('react-native-safe-area-context');
const { useCamera } = require('./platform-hooks');
const Packs = require('./stickerPackHelper');
const Animator = require('./animator');
const Trim = require('./trim');
const W = require('./webp');

let captureRef = null;
try { captureRef = require('react-native-view-shot').captureRef; } catch (e) { captureRef = null; }
let FileSystem = null, ImageManipulator = null, Sharing = null, Wa = null;
try { FileSystem = require('expo-file-system/legacy'); } catch (e) {}
try { ImageManipulator = require('expo-image-manipulator'); } catch (e) {}
try { Sharing = require('expo-sharing'); } catch (e) {}
try { Wa = require('../modules/wa-stickers'); } catch (e) {}

const h = React.createElement;
const CANVAS = 260;
const PREVIEW_FPS = 5; // enough to judge the clip, and quick to decode
const IDLE = { x: 0, y: 0, scale: 1, rotation: 0 };
const sleep = function(ms) { return new Promise(function(r) { setTimeout(r, ms); }); };

module.exports = function createAnimate(t, ui) {
  const border = t.border || '#262642';

  // Filmstrip of the whole video with a draggable window (1-3 s). One gesture handler covers the whole strip and picks
  // what the finger grabbed: either end (slim handles, wide touch zones), the middle to slide, or anywhere else to
  // bring the window there and keep dragging.
  // The thumbnails never change while dragging, so they are memoised: moving the window must not redraw them.
  const ThumbRow = React.memo(function(props) {
    const n = props.thumbs.length || 1;
    return h(View, { style: { flexDirection: 'row' } },
      props.thumbs.map(function(u, i) { return h(Image, { key: i, source: { uri: u }, style: { width: props.width ? props.width / n : 0, height: props.height }, resizeMode: 'cover' }); }));
  });

  // While a finger is down only THIS component re-renders (local state). The rest of the screen hears about the new
  // selection once, on release (onCommit) - re-rendering the whole screen on every touch move is what made it laggy.
  const TrimStrip = function(props) {
    const widthS = useState(0);
    const selS = useState({ start: props.start, len: props.len });
    const activeS = useState(null); // 'left' | 'right' | 'move' while dragging
    const dur = props.durationMs / 1000;
    const sel = selS[0];
    const dragging = useRef(false);
    const latest = useRef(sel);
    latest.current = sel;
    const live = useRef(null);
    live.current = { width: widthS[0], dur: dur, props: props };
    const grab = useRef(null);
    const H = 48, PAD = 16, HANDLE = 8;

    // Follow the parent when it changes the selection (new video picked), but never while dragging.
    useEffect(function() { if (!dragging.current) selS[1]({ start: props.start, len: props.len }); }, [props.start, props.len]);

    const update = function(r) {
      const c = latest.current;
      if (r.start !== c.start || r.len !== c.len) { latest.current = r; selS[1](r); } // skip no-op updates
    };
    const finish = function() {
      if (!grab.current) return;
      grab.current = null; dragging.current = false; activeS[1](null);
      if (live.current.props.onLock) live.current.props.onLock(false);
      if (live.current.props.onCommit) live.current.props.onCommit(latest.current.start, latest.current.len);
    };
    const pan = useRef(null);
    if (!pan.current) {
      pan.current = PanResponder.create({
        // Claim the touch (and keep it): the page's ScrollView must never steal a drag from the strip.
        onStartShouldSetPanResponder: function() { return true; },
        onStartShouldSetPanResponderCapture: function() { return true; },
        onMoveShouldSetPanResponder: function() { return true; },
        onMoveShouldSetPanResponderCapture: function() { return true; },
        onPanResponderTerminationRequest: function() { return false; },
        onPanResponderGrant: function(e) {
          const L = live.current;
          const x = e.nativeEvent.locationX - PAD;
          let kind = Trim.pickTarget(x, latest.current, L.width, L.dur);
          dragging.current = true;
          if (L.props.onLock) L.props.onLock(true);
          if (kind === 'jump') { update(Trim.applyTap(x, latest.current, L.width, L.dur)); kind = 'move'; }
          grab.current = { kind: kind, start: latest.current.start, len: latest.current.len };
          activeS[1](kind);
        },
        onPanResponderMove: function(e, g) {
          const gr = grab.current; if (!gr) return;
          update(Trim.applyDrag(gr.kind, gr, g.dx, live.current.width, live.current.dur));
        },
        onPanResponderRelease: finish,
        onPanResponderTerminate: finish
      });
    }

    const W0 = widthS[0];
    const left = W0 ? (sel.start / dur) * W0 : 0;
    const wdt = W0 ? (sel.len / dur) * W0 : 0;
    const dim = 'rgba(0,0,0,0.6)';
    // A slim bar just OUTSIDE the window, so it never covers the frames you are choosing.
    const handle = function(kind, x) {
      const on = activeS[0] === kind;
      const w = on ? HANDLE + 4 : HANDLE;
      return h(View, { style: { position: 'absolute', left: PAD + x - (kind === 'left' ? w : 0), top: on ? 2 : 6, width: w, height: H + (on ? 12 : 4), borderRadius: 5, backgroundColor: t.primary, alignItems: 'center', justifyContent: 'center' } },
        h(View, { style: { width: 2, height: 16, borderRadius: 1, backgroundColor: '#FFF' } }));
    };
    const time = function(txt, on) { return h(Text, { style: { color: on ? t.primary : t.textSecondary, fontSize: 12, fontWeight: on ? '800' : '400' } }, txt); };
    return h(View, null,
      h(View, Object.assign({ style: { paddingHorizontal: PAD, paddingVertical: 8 } }, pan.current.panHandlers),
        // No touches on the contents, so locationX is always measured from the responder view itself.
        h(View, { pointerEvents: 'none', onLayout: function(e) { widthS[1](e.nativeEvent.layout.width); }, style: { height: H, borderRadius: 6, overflow: 'hidden', backgroundColor: '#2A2A40' } },
          h(ThumbRow, { thumbs: props.thumbs, width: W0, height: H }),
          h(View, { style: { position: 'absolute', left: 0, top: 0, bottom: 0, width: left, backgroundColor: dim } }),
          h(View, { style: { position: 'absolute', left: left + wdt, top: 0, bottom: 0, right: 0, backgroundColor: dim } })),
        W0 ? h(View, { pointerEvents: 'none', style: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 } },
          h(View, { style: { position: 'absolute', left: PAD + left, width: wdt, top: 8, height: H, borderTopWidth: 2, borderBottomWidth: 2, borderColor: t.primary } }),
          handle('left', left),
          handle('right', left + wdt)) : null),
      h(View, { style: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4, paddingHorizontal: PAD } },
        time('Start ' + sel.start.toFixed(1) + ' s', activeS[0] === 'left'),
        h(Text, { style: { color: t.primary, fontSize: 12, fontWeight: '800' } }, sel.len.toFixed(1) + ' s selected'),
        time('End ' + (sel.start + sel.len).toFixed(1) + ' s', activeS[0] === 'right')));
  };

  // Loops the encoded frames at the real frame rate (works the same on every device).
  const FramePlayer = function(props) {
    const idxS = useState(0);
    useEffect(function() {
      const iv = setInterval(function() { idxS[1](function(i) { return (i + 1) % props.frames.length; }); }, props.frameMs);
      return function() { clearInterval(iv); };
    }, [props.frames, props.frameMs]);
    return h(View, { style: { width: props.size || 220, height: props.size || 220, borderRadius: 20, backgroundColor: '#2A2A40', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' } },
      h(Image, { source: { uri: props.frames[idxS[0] % props.frames.length] }, style: { width: props.size || 220, height: props.size || 220 }, resizeMode: 'contain' }));
  };

  const AnimateScreen = function(props) {
    const nav = props.navigation;
    const route = props.route;
    const insets = useSafeAreaInsets();
    const camera = useCamera();
    const canvasRef = useRef(null);
    const srcS = useState((route && route.params && route.params.stickerUri) || null);
    const tabS = useState((route && route.params && route.params.tab) || 'motion');
    const motionS = useState(Animator.MOTIONS[0].id);
    const secsS = useState(1.5);
    const fxS = useState(IDLE);
    const videoS = useState(null);   // { uri, durationMs }
    const startS = useState(0);      // seconds
    const lenS = useState(2);        // seconds (1-3, set by the trim strip)
    const fpsS = useState(10);
    const cutBgS = useState(false);   // remove the background from every video frame
    const thumbsS = useState([]);     // filmstrip thumbnails of the picked video
    const scrollS = useState(true);
    const loopS = useState({ frames: [], loading: false, failed: false, note: '' }); // looping preview of the selected range
    const loopToken = useRef(0);
    const retryS = useState(0);
    const previewJob = useRef(null); // running background-removal preview, so it can be cancelled
    const picking = useRef(false);   // one video picker at a time
    const busyS = useState('');
    const resultS = useState(null);  // { uri, bytes, frames[], frameMs, totalMs, quality }
    const emojiS = useState('😊');
    const nameS = useState('My animated sticker');
    const busy = !!busyS[0];
    const motion = Animator.MOTIONS.find(function(m) { return m.id === motionS[0]; });
    const emojis = W.parseEmojis(emojiS[0]);
    const playing = tabS[0] === 'motion' && !!srcS[0] && !busy && !resultS[0];

    // Live preview of the chosen motion right on the canvas.
    useEffect(function() {
      if (!playing) { fxS[1](IDLE); return; }
      const period = secsS[0] * 1000;
      const iv = setInterval(function() { fxS[1](motion.at((Date.now() % period) / period)); }, 50);
      return function() { clearInterval(iv); };
    }, [playing, motionS[0], secsS[0]]);

    const pickImage = function() {
      camera.pickImage({ allowsEditing: false }).then(function(r) {
        if (r && r.error) ui.notify('Image picker', r.error.message);
        else if (r && !r.cancelled && r.uri) srcS[1](r.uri);
      });
    };
    const pickVideo = async function() {
      if (!Wa || !Wa.canExtractVideoFrames) return ui.notify('Not available yet', 'Video import is only available in the Android app for now. Motion effects work everywhere.');
      if (picking.current) return;
      picking.current = true;
      busyS[1]('Opening gallery…'); // also disables the buttons until the video is ready
      try {
        const r = await camera.pickVideo();
        if (r.error) { ui.notify('Video picker', r.error.message); return; }
        if (r.cancelled) return;
        busyS[1]('Loading video…');
        let info = { thumbs: [], durationMs: r.durationMs || 0 };
        try { info = await Wa.getVideoThumbnails(r.uri, 10, 112); } catch (e) { /* strip shows without thumbnails; the controls still work */ }
        const dur = info.durationMs || r.durationMs || 0;
        if (!dur) throw new Error('Could not read the length of this video.');
        thumbsS[1](info.thumbs || []);
        videoS[1]({ uri: r.uri, durationMs: dur });
        const init = Trim.initialSelection(dur / 1000);
        startS[1](init.start); lenS[1](init.len); loopS[1]({ frames: [], loading: false, failed: false, note: '' });
      } catch (e) { ui.notify('Could not open video', e.message); }
      finally { picking.current = false; busyS[1](''); }
    };

    // Looping preview of exactly the selected range, shown BEFORE anything is created. Rebuilt a moment after the
    // selection changes (a new video, or a handle let go - never while dragging). With "Remove background" on, the
    // plain frames show at once and are then replaced by the real cut-out. Stale results are ignored.
    const cutText = function(stage, done, total) {
      if (stage === 'download') return 'Getting the background remover ready (first time only)…';
      return (stage === 'read' ? 'Reading video ' : 'Removing background ') + done + '/' + total + '…';
    };
    useEffect(function() {
      const v = videoS[0]; if (!v || !Wa || !Wa.canExtractVideoFrames) return;
      const tok = ++loopToken.current;
      const current = function() { return tok === loopToken.current; };
      const timer = setTimeout(async function() {
        loopS[1](function(p) { return { frames: p.frames, loading: true, failed: false, note: '' }; });
        const startMs = startS[0] * 1000, lenMs = lenS[0] * 1000;
        let plain = [];
        try {
          if (Wa.canPreviewVideoFrames) {
            const got = []; // frames appear on screen as they are decoded
            const read = Wa.getVideoPreviewFrames(v.uri, startMs, lenMs, PREVIEW_FPS, 200, function(index, total, uri) {
              if (!current()) return;
              got[index] = uri;
              plain = got.filter(Boolean);
              loopS[1]({ frames: plain, loading: true, failed: false, note: 'Loading preview ' + plain.length + '/' + total + '…' });
            });
            previewJob.current = read;
            plain = await read.promise;
          } else {
            plain = await Wa.extractVideoFrames(v.uri, startMs, lenMs, PREVIEW_FPS);
          }
          if (!current()) return;
          previewJob.current = null;
          if (!cutBgS[0]) { loopS[1]({ frames: plain, loading: false, failed: false, note: '' }); return; }
          loopS[1]({ frames: plain, loading: true, failed: false, note: 'Removing background…' });
          const job = Wa.cutoutVideoFrames(v.uri, startMs, lenMs, PREVIEW_FPS, function(stage, done, total) {
            if (current()) loopS[1](function(p) { return Object.assign({}, p, { note: cutText(stage, done, total) }); });
          });
          previewJob.current = job;
          const cut = await job.promise;
          if (!current()) return;
          previewJob.current = null;
          loopS[1]({ frames: cut, loading: false, failed: false, note: '' });
        } catch (e) {
          if (!current()) return;
          previewJob.current = null;
          // Cancelled here means "Create animation" took over: say so, as the frames shown still have their background.
          const note = e && e.code === 'E_CANCELLED' ? 'Preview stopped' : (e && e.message) || 'Preview unavailable';
          loopS[1]({ frames: plain, loading: false, failed: true, note: note });
        }
      }, 350);
      return function() {
        clearTimeout(timer); loopToken.current++;
        if (previewJob.current) { previewJob.current.cancel(); previewJob.current = null; }
      };
    }, [videoS[0], startS[0], lenS[0], cutBgS[0], retryS[0]]);

    // Home's Video shortcut opens this screen already on the video tab and straight into the picker.
    const prm = (route && route.params) || {};
    useEffect(function() {
      if (prm.tab) tabS[1](prm.tab);
      if (prm.action === 'pickVideo') pickVideo();
    }, [prm.ts]);

    const finish = async function(frameUris, fps) {
      busyS[1]('Encoding…');
      const res = await Animator.buildAnimatedSticker(frameUris, fps, { FileSystem: FileSystem, ImageManipulator: ImageManipulator }, busyS[1]);
      // Preview with the frames that were actually encoded (thinning may have dropped some).
      const kept = res.frames === frameUris.length ? frameUris : frameUris.filter(function(_, i) { return i % 2 === 0; }).slice(0, res.frames);
      resultS[1](Object.assign({}, res, { frameUris: kept }));
    };

    const makeMotion = async function() {
      if (!srcS[0]) return ui.notify('No image', 'Pick an image first.');
      if (!captureRef) return ui.notify('Missing dependency', 'react-native-view-shot is required.');
      busyS[1]('Rendering frames…');
      try {
        const fps = 10;
        const plan = Animator.planFrames(motion, fps, secsS[0]);
        const frames = [];
        for (let i = 0; i < plan.length; i++) {
          fxS[1](plan[i]);
          await sleep(130); // let the transform commit and draw before capturing
          busyS[1]('Rendering frame ' + (i + 1) + '/' + plan.length);
          frames.push(await captureRef(canvasRef.current, { format: 'png', quality: 1, result: 'tmpfile', width: W.LIMITS.STICKER_SIZE, height: W.LIMITS.STICKER_SIZE }));
        }
        fxS[1](IDLE);
        await finish(frames, fps);
      } catch (e) { ui.notify('Could not create animation', e.message); }
      busyS[1]('');
    };

    const makeVideo = async function() {
      const v = videoS[0];
      if (!v) return ui.notify('No video', 'Pick a video first.');
      busyS[1]('Reading video…');
      if (previewJob.current) { previewJob.current.cancel(); previewJob.current = null; }
      try {
        const startMs = startS[0] * 1000, lenMs = lenS[0] * 1000;
        // With background removal every frame is cut out, or the whole thing fails with a reason - a frame is never
        // silently left with its background.
        const frames = cutBgS[0]
          ? await Wa.cutoutVideoFrames(v.uri, startMs, lenMs, fpsS[0], function(stage, done, total) { busyS[1](cutText(stage, done, total)); }).promise
          : await Wa.extractVideoFrames(v.uri, startMs, lenMs, fpsS[0]);
        if (frames.length < 2) throw new Error('Could not read enough frames from this video.');
        await finish(frames, frames.length / lenS[0]);
      } catch (e) { ui.notify('Could not create animation', e.message); }
      busyS[1]('');
    };

    const needEmoji = function() { if (!emojis.length) { ui.notify('Emoji needed', 'WhatsApp requires 1-3 emojis for each sticker.'); return false; } return true; };

    const addToWhatsApp = async function() {
      if (!needEmoji()) return;
      busyS[1]('Preparing pack…');
      try {
        const r = resultS[0];
        const pack = await Packs.get().createQuickPack({ sourceUri: r.uri, animated: true, trayUri: r.frameUris[0], emojis: emojis, name: nameS[0] || 'My animated sticker' });
        busyS[1]('');
        await Packs.get().addToWhatsApp(pack.identifier);
      } catch (e) { ui.notify('Could not add to WhatsApp', e.problems ? e.problems.join('\n') : e.message); }
      busyS[1]('');
    };
    const saveToPack = async function() {
      if (!needEmoji()) return;
      busyS[1]('Saving…');
      try {
        const r = resultS[0];
        const pack = await Packs.get().addToAnimatedPack({ sourceUri: r.uri, emojis: emojis, trayUri: r.frameUris[0], name: nameS[0] });
        resultS[1](null);
        ui.notify('Saved', 'Added to "' + pack.name + '" (' + pack.stickers.length + '/30). Open the Packs tab to add it to WhatsApp.');
        if (t.Ads) t.Ads.afterSaveOrShare();
      } catch (e) { ui.notify('Could not save', e.message); }
      busyS[1]('');
    };
    const share = async function() {
      try {
        if (!Sharing || !(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
        await Sharing.shareAsync(resultS[0].uri, { mimeType: 'image/webp', dialogTitle: 'Send animated sticker', UTI: 'org.webmproject.webp' });
        if (t.Ads) t.Ads.afterSaveOrShare();
      } catch (e) { ui.notify('Could not share', e.message); }
    };

    const tool = function(txt, onPress, active, disabled) {
      return h(TouchableOpacity, { onPress: onPress, disabled: disabled || busy, style: { paddingVertical: 9, paddingHorizontal: 14, borderRadius: 20, marginRight: 8, marginBottom: 8, backgroundColor: active ? t.primary : '#12121F', borderWidth: 1, borderColor: active ? t.primary : border, opacity: disabled ? 0.4 : 1 } },
        h(Text, { style: { color: active ? '#FFF' : t.textPrimary, fontWeight: '600' } }, txt));
    };
    const label = function(txt) { return h(Text, { style: { color: t.textSecondary, marginTop: 14, marginBottom: 6, fontWeight: '700' } }, txt); };
    const r = resultS[0];
    const maxStart = videoS[0] ? Math.max(0, Math.floor(videoS[0].durationMs / 500) / 2 - lenS[0]) : 0;

    const canvas = h(View, { style: { width: CANVAS, height: CANVAS, borderRadius: 24, backgroundColor: '#2A2A40', alignItems: 'center', justifyContent: 'center' } },
      h(View, { collapsable: false, ref: canvasRef, style: { width: CANVAS, height: CANVAS, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' } },
        srcS[0]
          ? h(View, { style: { width: CANVAS, height: CANVAS, transform: [{ translateX: fxS[0].x }, { translateY: fxS[0].y }, { rotate: fxS[0].rotation + 'deg' }, { scale: fxS[0].scale }] } },
              h(Image, { source: { uri: srcS[0] }, style: { width: CANVAS, height: CANVAS }, resizeMode: 'contain' }))
          : null),
      !srcS[0] ? h(TouchableOpacity, { activeOpacity: 0.8, onPress: pickImage, style: { position: 'absolute', alignItems: 'center' } },
        h(MaterialIcons, { name: 'add-photo-alternate', size: 44, color: '#7C7C9C' }),
        h(Text, { style: { color: t.textSecondary, marginTop: 8, fontWeight: '600' } }, 'Tap to pick an image')) : null);

    return h(View, { style: { flex: 1, backgroundColor: t.background } },
      ui.header('Animated sticker', insets.top, function() { nav.goBack(); }, 'Preview live, then add to WhatsApp'),
      h(ScrollView, { scrollEnabled: scrollS[0], contentContainerStyle: { padding: 16, paddingTop: 4, alignItems: 'center' }, keyboardShouldPersistTaps: 'handled' },
        h(View, { style: { width: '100%', flexDirection: 'row', marginBottom: 4 } },
          tool('Motion effects', function() { tabS[1]('motion'); }, tabS[0] === 'motion'),
          tool('From video', function() { tabS[1]('video'); }, tabS[0] === 'video')),

        tabS[0] === 'motion'
          ? ui.card('Motion', 'auto-awesome', [
              h(View, { key: 'cv', style: { alignItems: 'center', marginTop: 10 } }, canvas,
                h(Text, { style: { color: t.textSecondary, fontSize: 12, marginTop: 8 } }, srcS[0] ? 'Live preview · loops forever' : 'Tip: use a transparent sticker made in the Studio')),
              label('Effect'),
              h(View, { key: 'ef', style: { flexDirection: 'row', flexWrap: 'wrap' } }, Animator.MOTIONS.map(function(m) { return h(View, { key: m.id }, tool(m.label, function() { motionS[1](m.id); }, motionS[0] === m.id)); })),
              label('Length of one loop'),
              h(View, { key: 'ln', style: { flexDirection: 'row', flexWrap: 'wrap' } }, [1, 1.5, 2, 3].map(function(s) { return h(View, { key: s }, tool(s + ' s', function() { secsS[1](s); }, secsS[0] === s)); })),
              h(View, { key: 'bt', style: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 } }, tool(srcS[0] ? 'Change image' : 'Pick image', pickImage)),
              ui.btn(busy ? 'Working…' : 'Create animation', makeMotion, t.primary, { disabled: busy || !srcS[0] }, 'movie-creation')])
          : ui.card('From video', 'movie', [
              h(View, { key: 'vp', style: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 10 } }, tool(videoS[0] ? 'Change video' : 'Pick a video', pickVideo)),
              !videoS[0] ? h(Text, { key: 'vh', style: { color: t.textSecondary } }, 'Pick a short clip, then drag the ends of the orange window to choose the 1–3 seconds you want. It is fitted to 512×512 and looped.') : null,
              videoS[0] ? h(View, { key: 'pvw', style: { alignItems: 'center', marginTop: 12 } },
                loopS[0].frames.length
                  ? h(FramePlayer, { frames: loopS[0].frames, frameMs: 1000 / PREVIEW_FPS, size: 200 })
                  : h(View, { style: { width: 200, height: 200, borderRadius: 20, backgroundColor: '#2A2A40', alignItems: 'center', justifyContent: 'center' } }, loopS[0].loading ? h(ActivityIndicator, { color: t.primary }) : h(Text, { style: { color: t.textSecondary, fontSize: 12 } }, loopS[0].failed ? 'Preview unavailable' : 'Preview loading…')),
                h(Text, { style: { color: loopS[0].failed ? '#FBBF24' : t.textSecondary, fontSize: 11, marginTop: 6, textAlign: 'center' } },
                  loopS[0].note || (loopS[0].loading && loopS[0].frames.length ? 'Updating preview…' : cutBgS[0] ? 'Background removed · loops' : 'Preview of the selected part · loops')),
                loopS[0].failed ? tool('Try again', function() { retryS[1](retryS[0] + 1); }) : null) : null,
              videoS[0] ? label('Choose the part') : null,
              videoS[0] ? h(View, { key: 'ts' }, h(TrimStrip, { thumbs: thumbsS[0], durationMs: videoS[0].durationMs, start: startS[0], len: lenS[0], onLock: function(l) { scrollS[1](!l); }, onCommit: function(s, l) { startS[1](s); lenS[1](l); } })) : null,
              videoS[0] ? h(Text, { key: 'th', style: { color: t.textSecondary, fontSize: 11, marginTop: 4 } }, 'Drag either end to trim, the middle to slide, or touch anywhere to jump there. 1–3 seconds.') : null,
              videoS[0] ? label('Background') : null,
              videoS[0] ? h(View, { key: 'bg', style: { flexDirection: 'row', flexWrap: 'wrap' } },
                tool('Keep background', function() { cutBgS[1](false); }, !cutBgS[0]),
                tool('✂ Remove background', function() { cutBgS[1](true); }, cutBgS[0])) : null,
              videoS[0] && cutBgS[0] ? h(Text, { key: 'pv', style: { color: t.textSecondary, fontSize: 11, marginTop: 4 } }, 'The preview above shows the result. Everything happens on your phone and takes a few seconds. Works best when one person or object stays in view.') : null,
              videoS[0] ? label('Smoothness') : null,
              videoS[0] ? h(View, { key: 'fp', style: { flexDirection: 'row' } }, [8, 10].map(function(f) { return h(View, { key: f }, tool(f + ' fps', function() { fpsS[1](f); }, fpsS[0] === f)); })) : null,
              ui.btn(busy ? 'Working…' : 'Create animation', makeVideo, t.primary, { disabled: busy || !videoS[0] }, 'movie-creation')]),

        busy ? h(View, { style: { flexDirection: 'row', alignItems: 'center', marginTop: 14 } }, h(ActivityIndicator, { color: t.primary }), h(Text, { style: { color: t.textSecondary, marginLeft: 8 } }, busyS[0])) : null,
        h(Text, { style: { color: t.textSecondary, fontSize: 11, textAlign: 'center', marginTop: 16, marginHorizontal: 12 } }, 'WhatsApp animated stickers: 512×512, up to 10 s, under 500 KB. We shrink the file automatically to fit.'),
        h(View, { style: { height: 40 + insets.bottom } })),

      // ---- result preview ----
      h(Modal, { visible: !!r, transparent: true, animationType: 'slide', onRequestClose: function() { resultS[1](null); } },
        h(View, { style: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.75)' } },
          r ? h(ScrollView, { style: { maxHeight: '92%' }, contentContainerStyle: { backgroundColor: t.card, padding: 20, paddingBottom: 20 + insets.bottom, borderTopLeftRadius: 24, borderTopRightRadius: 24, alignItems: 'center' } },
            h(Text, { style: { color: t.textPrimary, fontSize: 18, fontWeight: '800' } }, 'Your animated sticker'),
            h(View, { style: { marginTop: 14 } }, h(FramePlayer, { frames: r.frameUris, frameMs: r.frameMs })),
            h(View, { style: { flexDirection: 'row', alignItems: 'center', marginTop: 12 } },
              h(MaterialIcons, { name: 'check-circle', size: 18, color: t.green }),
              h(Text, { style: { color: t.green, marginLeft: 6, fontWeight: '700' } }, 'Ready for WhatsApp')),
            h(Text, { style: { color: t.textSecondary, marginTop: 4, fontSize: 12 } }, r.frames + ' frames · ' + (r.totalMs / 1000).toFixed(1) + ' s · ' + Math.round(r.bytes / 1024) + ' KB of 500 KB'),
            h(View, { style: { width: '100%', height: 6, borderRadius: 3, backgroundColor: '#2D2D4E', marginTop: 8 } }, h(View, { style: { width: Math.min(100, r.bytes / 5120) + '%', height: 6, borderRadius: 3, backgroundColor: r.bytes > 400 * 1024 ? '#FBBF24' : t.green } })),
            h(View, { style: { width: '100%' } },
              ui.input({ value: emojiS[0], onChangeText: emojiS[1], placeholder: 'Sticker emoji (1-3)', maxLength: 24 }),
              h(Text, { style: { color: emojis.length ? t.green : '#F87171', fontSize: 12, marginTop: 4 } }, emojis.length ? emojis.join(' ') : 'Type at least one emoji'),
              ui.btn(busy ? 'Working…' : 'Add to WhatsApp', addToWhatsApp, '#25D366', { disabled: busy }, 'chat'),
              h(Text, { style: { color: t.textSecondary, fontSize: 11, marginTop: 6 } }, 'Added as a pack of 3 copies, because WhatsApp needs 3 stickers per pack.'),
              ui.btn('Save to my animated pack', saveToPack, t.primary, { disabled: busy }, 'add-circle'),
              ui.btn('Send to a chat', share, t.purple, { disabled: busy }, 'send'),
              ui.btn('Back to editing', function() { resultS[1](null); }, '#2D2D4E', { disabled: busy }))) : null)));
  };

  return { AnimateScreen: AnimateScreen };
};
