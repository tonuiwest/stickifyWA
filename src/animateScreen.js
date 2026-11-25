// Animated sticker maker: motion effects on a still sticker, or a trimmed video clip -> looping animated WebP.
// Live preview while editing, and a looping preview of the final encoded result before anything is added.

const React = require('react');
const { useState, useEffect, useRef } = React;
const { View, Text, ScrollView, TouchableOpacity, Modal, ActivityIndicator, Image, PanResponder } = require('react-native');
const { MaterialIcons } = require('@expo/vector-icons');
const { useSafeAreaInsets } = require('react-native-safe-area-context');
const { useCamera } = require('./platform-hooks');
const Packs = require('./stickerPackHelper');
const Animator = require('./animator');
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
const IDLE = { x: 0, y: 0, scale: 1, rotation: 0 };
const sleep = function(ms) { return new Promise(function(r) { setTimeout(r, ms); }); };

module.exports = function createAnimate(t, ui) {
  const border = t.border || '#262642';

  // Filmstrip of the whole video with a draggable window: drag the left/right handle to set start and end, or the
  // middle to slide the window. Length is limited to 1-3 s (WhatsApp animated stickers).
  const MIN_LEN = 1, MAX_LEN = 3;
  const clamp = function(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); };
  const round1 = function(x) { return Math.round(x * 10) / 10; };

  const TrimStrip = function(props) {
    const widthS = useState(0);
    const dur = props.durationMs / 1000;
    const minLen = Math.min(MIN_LEN, dur);
    const maxLen = Math.min(MAX_LEN, dur);
    const live = useRef(null);
    live.current = { start: props.start, len: props.len, width: widthS[0], dur: dur, minLen: minLen, maxLen: maxLen, props: props };
    const grab = useRef(null);

    const make = function(kind) {
      return PanResponder.create({
        onStartShouldSetPanResponder: function() { return true; },
        onMoveShouldSetPanResponder: function() { return true; },
        onPanResponderTerminationRequest: function() { return false; },
        onPanResponderGrant: function() {
          grab.current = { start: live.current.start, len: live.current.len };
          if (live.current.props.onLock) live.current.props.onLock(true);
        },
        onPanResponderMove: function(e, g) {
          const L = live.current; if (!L.width || !grab.current) return;
          const ds = (g.dx / L.width) * L.dur;
          let s = grab.current.start, l = grab.current.len;
          if (kind === 'move') s = clamp(s + ds, 0, L.dur - l);
          else if (kind === 'left') { const end = s + l; s = clamp(s + ds, Math.max(0, end - L.maxLen), end - L.minLen); l = end - s; }
          else l = clamp(l + ds, L.minLen, Math.min(L.maxLen, L.dur - s));
          L.props.onChange(round1(s), round1(l));
        },
        onPanResponderRelease: function() { grab.current = null; if (live.current.props.onLock) live.current.props.onLock(false); if (live.current.props.onRelease) live.current.props.onRelease(); },
        onPanResponderTerminate: function() { grab.current = null; if (live.current.props.onLock) live.current.props.onLock(false); }
      });
    };
    const pans = useRef({ move: make('move'), left: make('left'), right: make('right') }).current;

    const W0 = widthS[0];
    const left = W0 ? (props.start / dur) * W0 : 0;
    const wdt = W0 ? (props.len / dur) * W0 : 0;
    const HANDLE = 16, H = 58;
    const n = props.thumbs.length || 1;
    return h(View, null,
      h(View, { onLayout: function(e) { widthS[1](e.nativeEvent.layout.width); }, style: { height: H, borderRadius: 10, overflow: 'hidden', backgroundColor: '#2A2A40', flexDirection: 'row', borderWidth: 1, borderColor: border } },
        props.thumbs.map(function(u, i) { return h(Image, { key: i, source: { uri: u }, style: { width: W0 ? W0 / n : 0, height: H }, resizeMode: 'cover' }); }),
        // dim everything outside the chosen window
        h(View, { pointerEvents: 'none', style: { position: 'absolute', left: 0, top: 0, bottom: 0, width: left, backgroundColor: 'rgba(0,0,0,0.65)' } }),
        h(View, { pointerEvents: 'none', style: { position: 'absolute', left: left + wdt, top: 0, bottom: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.65)' } })),
      // window + handles (outside the clipped strip so the handles can be grabbed at the very edges)
      W0 ? h(View, { style: { position: 'absolute', left: left - HANDLE / 2, top: -3, width: wdt + HANDLE, height: H + 6 } },
        h(View, Object.assign({ style: { position: 'absolute', left: HANDLE / 2, right: HANDLE / 2, top: 0, bottom: 0, borderTopWidth: 3, borderBottomWidth: 3, borderColor: t.primary } }, pans.move.panHandlers)),
        h(View, Object.assign({ style: { position: 'absolute', left: 0, width: HANDLE, top: 0, bottom: 0, backgroundColor: t.primary, borderTopLeftRadius: 8, borderBottomLeftRadius: 8, alignItems: 'center', justifyContent: 'center' } }, pans.left.panHandlers), h(View, { style: { width: 3, height: 22, borderRadius: 2, backgroundColor: '#FFF' } })),
        h(View, Object.assign({ style: { position: 'absolute', right: 0, width: HANDLE, top: 0, bottom: 0, backgroundColor: t.primary, borderTopRightRadius: 8, borderBottomRightRadius: 8, alignItems: 'center', justifyContent: 'center' } }, pans.right.panHandlers), h(View, { style: { width: 3, height: 22, borderRadius: 2, backgroundColor: '#FFF' } }))) : null,
      h(View, { style: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 } },
        h(Text, { style: { color: t.textSecondary, fontSize: 12 } }, 'Start ' + props.start.toFixed(1) + ' s'),
        h(Text, { style: { color: t.primary, fontSize: 12, fontWeight: '800' } }, props.len.toFixed(1) + ' s selected'),
        h(Text, { style: { color: t.textSecondary, fontSize: 12 } }, 'End ' + (props.start + props.len).toFixed(1) + ' s')));
  };

  // Loops the encoded frames at the real frame rate (works the same on every device).
  const FramePlayer = function(props) {
    const idxS = useState(0);
    useEffect(function() {
      const iv = setInterval(function() { idxS[1](function(i) { return (i + 1) % props.frames.length; }); }, props.frameMs);
      return function() { clearInterval(iv); };
    }, [props.frames, props.frameMs]);
    return h(View, { style: { width: 220, height: 220, borderRadius: 20, backgroundColor: '#2A2A40', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' } },
      h(Image, { source: { uri: props.frames[idxS[0]] }, style: { width: 220, height: 220 }, resizeMode: 'contain' }));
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
    const previewS = useState({ uri: null, loading: false }); // cut-out preview of the first selected frame
    const scrollS = useState(true);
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
      const r = await camera.pickVideo();
      if (r.error) return ui.notify('Video picker', r.error.message);
      if (r.cancelled) return;
      busyS[1]('Loading video…');
      try {
        let info = { thumbs: [], durationMs: r.durationMs || 0 };
        try { info = await Wa.getVideoThumbnails(r.uri, 10, 112); } catch (e) { /* strip shows without thumbnails; the controls still work */ }
        const dur = info.durationMs || r.durationMs || 0;
        if (!dur) throw new Error('Could not read the length of this video.');
        thumbsS[1](info.thumbs || []);
        videoS[1]({ uri: r.uri, durationMs: dur });
        startS[1](0); lenS[1](Math.min(2, dur / 1000)); previewS[1]({ uri: null, loading: false });
      } catch (e) { ui.notify('Could not open video', e.message); }
      busyS[1]('');
    };

    // Fine-tune buttons: move the start by dStart seconds and/or change the length by dLen, within 1-3 s and the video.
    const nudge = function(dStart, dLen) {
      const v = videoS[0]; if (!v) return;
      const dur = v.durationMs / 1000;
      const minLen = Math.min(1, dur), maxLen = Math.min(3, dur);
      let l = Math.max(minLen, Math.min(maxLen, lenS[0] + dLen));
      let st = Math.max(0, Math.min(dur - l, startS[0] + dStart));
      l = Math.min(l, dur - st);
      startS[1](Math.round(st * 10) / 10); lenS[1](Math.round(l * 10) / 10);
      if (cutBgS[0]) previewCut();
    };

    // Shows what the background removal will do to the first selected frame.
    const previewCut = async function() {
      const v = videoS[0]; if (!v) return;
      previewS[1]({ uri: null, loading: true });
      try {
        const frames = await Wa.extractVideoFrames(v.uri, startS[0] * 1000, 1000, 2);
        previewS[1]({ uri: await Wa.removeBackground(frames[0]), loading: false });
      } catch (e) { previewS[1]({ uri: null, loading: false }); ui.notify('Preview failed', e.message); }
    };
    const setBackground = function(remove) {
      cutBgS[1](remove);
      if (remove) previewCut(); else previewS[1]({ uri: null, loading: false });
    };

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
      try {
        let frames = await Wa.extractVideoFrames(v.uri, startS[0] * 1000, lenS[0] * 1000, fpsS[0]);
        if (cutBgS[0]) {
          // On-device cut-out of every frame. A frame where no subject is found keeps its original background.
          const cut = [];
          for (let i = 0; i < frames.length; i++) {
            busyS[1]('Removing background ' + (i + 1) + '/' + frames.length);
            try { cut.push(await Wa.removeBackground(frames[i])); } catch (e) { cut.push(frames[i]); }
          }
          frames = cut;
        }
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
        if (t.Ads) t.Ads.afterStickerSaved();
      } catch (e) { ui.notify('Could not save', e.message); }
      busyS[1]('');
    };
    const share = async function() {
      try {
        if (!Sharing || !(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
        await Sharing.shareAsync(resultS[0].uri, { mimeType: 'image/webp', dialogTitle: 'Send animated sticker', UTI: 'org.webmproject.webp' });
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
              !videoS[0] ? h(Text, { key: 'vh', style: { color: t.textSecondary } }, 'Pick a short clip, then drag the orange handles to choose the 1–3 seconds you want. It is fitted to 512×512 and looped.') : null,
              videoS[0] ? label('Choose the part to use') : null,
              videoS[0] ? h(View, { key: 'ts' }, h(TrimStrip, { thumbs: thumbsS[0], durationMs: videoS[0].durationMs, start: startS[0], len: lenS[0], onLock: function(l) { scrollS[1](!l); }, onChange: function(s, l) { startS[1](s); lenS[1](l); }, onRelease: function() { if (cutBgS[0]) previewCut(); } })) : null,
              videoS[0] ? h(View, { key: 'ts2', style: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 10 } },
                tool('Start −', function() { nudge(-0.1, 0); }, false, startS[0] <= 0),
                tool('Start +', function() { nudge(0.1, 0); }, false, startS[0] + lenS[0] >= videoS[0].durationMs / 1000),
                tool('Shorter', function() { nudge(0, -0.5); }, false, lenS[0] <= Math.min(1, videoS[0].durationMs / 1000)),
                tool('Longer', function() { nudge(0, 0.5); }, false, lenS[0] >= Math.min(3, videoS[0].durationMs / 1000 - startS[0]))) : null,
              videoS[0] ? h(Text, { key: 'th', style: { color: t.textSecondary, fontSize: 11 } }, 'Drag the orange handles on the strip, or use the buttons for fine tuning. 1–3 seconds.') : null,
              videoS[0] ? label('Background') : null,
              videoS[0] ? h(View, { key: 'bg', style: { flexDirection: 'row', flexWrap: 'wrap' } },
                tool('Keep background', function() { setBackground(false); }, !cutBgS[0]),
                tool('✂ Remove background', function() { setBackground(true); }, cutBgS[0])) : null,
              videoS[0] && cutBgS[0] ? h(View, { key: 'pv', style: { flexDirection: 'row', alignItems: 'center', marginTop: 4 } },
                h(TouchableOpacity, { onPress: previewCut, disabled: previewS[0].loading || busy, style: { width: 110, height: 110, borderRadius: 16, backgroundColor: '#2A2A40', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' } },
                  previewS[0].loading ? h(ActivityIndicator, { color: t.primary }) : previewS[0].uri ? h(Image, { source: { uri: previewS[0].uri }, style: { width: 110, height: 110 }, resizeMode: 'contain' }) : h(Text, { style: { color: t.textSecondary, fontSize: 12, textAlign: 'center' } }, 'Tap to preview')),
                h(Text, { style: { color: t.textSecondary, fontSize: 11, flex: 1, marginLeft: 12 } }, 'Preview of the first frame with the background removed. Every frame is cut out on your phone, which takes a few extra seconds. Works best when one person or object stays in view.')) : null,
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
