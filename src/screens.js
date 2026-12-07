// Studio (create stickers) and Packs (manage + add to WhatsApp) screens.
// Built with createElement like the rest of the app; theme values are injected by ComponentFunction.

const React = require('react');
const { useState, useEffect, useRef, useCallback } = React;
const RN = require('react-native');
const { View, Text, ScrollView, TouchableOpacity, TextInput, Modal, Alert, Platform, ActivityIndicator, Image } = RN;
// Import the one icon set directly: the package index would bundle every icon font (~4 MB).
const MaterialIcons = require('@expo/vector-icons/MaterialIcons').default;
const { useSafeAreaInsets } = require('react-native-safe-area-context');
const { useCamera, useFilePicker, usePacks } = require('./platform-hooks');
const Packs = require('./stickerPackHelper');
const W = require('./webp');

let captureRef = null;
try { captureRef = require('react-native-view-shot').captureRef; } catch (e) { captureRef = null; }

const h = React.createElement;

function notify(title, msg) {
  if (Platform.OS === 'web') window.alert(title + (msg ? '\n' + msg : ''));
  else Alert.alert(title, msg);
}

module.exports = function createScreens(t) {
  // t: { primary, card, background, textPrimary, textSecondary, purple, green, BannerAd, bannerProps }
  const border = t.border || '#262642';
  const chip = function(label, active, onPress, key) {
    return h(TouchableOpacity, { key: key || label, onPress: onPress, activeOpacity: 0.8, style: { paddingVertical: 9, paddingHorizontal: 14, borderRadius: 20, marginRight: 8, marginBottom: 8, backgroundColor: active ? t.primary : '#12121F', borderWidth: 1, borderColor: active ? t.primary : border } },
      h(Text, { style: { color: active ? '#FFF' : t.textSecondary, fontWeight: '600' } }, label));
  };
  const input = function(props) {
    return h(TextInput, Object.assign({ placeholderTextColor: '#666', style: { backgroundColor: '#12121F', color: t.textPrimary, padding: 13, borderRadius: 12, marginTop: 8, width: '100%', borderWidth: 1, borderColor: border } }, props));
  };
  const btn = function(label, onPress, bg, extra, icon) {
    const off = extra && extra.disabled;
    return h(TouchableOpacity, Object.assign({ onPress: onPress, activeOpacity: 0.85, style: { backgroundColor: bg || t.primary, paddingVertical: 14, paddingHorizontal: 16, borderRadius: 14, marginTop: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', opacity: off ? 0.5 : 1 } }, extra || {}),
      icon ? h(MaterialIcons, { name: icon, size: 20, color: '#FFF', style: { marginRight: 8 } }) : null,
      h(Text, { style: { color: '#FFF', fontWeight: '800', fontSize: 15 } }, label));
  };
  // Titled section card: card('Style', 'palette', [children...])
  const card = function(title, icon, kids) {
    const head = title ? h(View, { style: { flexDirection: 'row', alignItems: 'center', marginBottom: 2 } },
      icon ? h(MaterialIcons, { name: icon, size: 18, color: t.primary, style: { marginRight: 8 } }) : null,
      h(Text, { style: { color: t.textPrimary, fontSize: 16, fontWeight: '800' } }, title)) : null;
    return h.apply(null, [View, { style: { width: '100%', backgroundColor: t.card, borderRadius: 20, borderWidth: 1, borderColor: border, padding: 16, marginTop: 14 } }, head].concat(kids));
  };
  const header = function(title, top, onBack, subtitle) {
    return h(View, { style: { flexDirection: 'row', alignItems: 'center', paddingTop: top + 8, paddingBottom: 10, paddingHorizontal: 12 } },
      onBack ? h(TouchableOpacity, { onPress: onBack, hitSlop: { top: 10, bottom: 10, left: 10, right: 10 }, style: { width: 40, height: 40, borderRadius: 20, backgroundColor: t.card, alignItems: 'center', justifyContent: 'center', marginRight: 10 } }, h(MaterialIcons, { name: 'arrow-back', size: 22, color: t.textPrimary })) : null,
      h(View, null, h(Text, { style: { color: t.textPrimary, fontSize: 20, fontWeight: '900' } }, title), subtitle ? h(Text, { style: { color: t.textSecondary, fontSize: 12 } }, subtitle) : null));
  };

  // ---- New pack dialog -----------------------------------------------------------
  const NewPackModal = function(props) {
    const sheetInsets = useSafeAreaInsets();
    const nameS = useState('');
    const pubS = useState('Stickify');
    const animS = useState(false);
    const busyS = useState(false);
    const create = async function() {
      busyS[1](true);
      try {
        const pack = await Packs.get().createPack({ name: nameS[0], publisher: pubS[0], animated: animS[0] });
        nameS[1]('');
        props.onCreated(pack);
      } catch (e) { notify('Could not create pack', e.message); }
      busyS[1](false);
    };
    return h(Modal, { visible: props.visible, transparent: true, animationType: 'slide', onRequestClose: props.onClose },
      h(View, { style: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.7)' } },
        h(View, { style: { backgroundColor: t.card, padding: 24, paddingBottom: 24 + sheetInsets.bottom } },
          h(Text, { style: { color: t.textPrimary, fontSize: 20 } }, 'New sticker pack'),
          input({ value: nameS[0], onChangeText: nameS[1], placeholder: 'Pack name', maxLength: 128 }),
          input({ value: pubS[0], onChangeText: pubS[1], placeholder: 'Publisher', maxLength: 128 }),
          h(View, { style: { flexDirection: 'row', marginTop: 12 } },
            chip('Static', !animS[0], function() { animS[1](false); }),
            chip('Animated', animS[0], function() { animS[1](true); })),
          h(Text, { style: { color: t.textSecondary, fontSize: 12 } }, 'A pack is all static or all animated. WhatsApp needs 3-30 stickers per pack.'),
          btn(busyS[0] ? 'Creating…' : 'Create pack', create, t.primary, { disabled: busyS[0] }),
          btn('Cancel', props.onClose, '#2D2D4E')
        )));
  };

  // ---- Studio ---------------------------------------------------------------------
  const CANVAS = 260; // on-screen size; it is captured at 512x512
  const EMOJI_PALETTE = ['😀', '😍', '😂', '🔥', '❤️', '✨', '👍', '🎉', '😎', '💯', '🥳', '😭'];
  const BG_SWATCHES = ['transparent', '#FFFFFF', '#000000', '#FFD166', '#7C3AED', '#10B981'];
  const START = { x: 0, y: 0, scale: 0.9, rotation: 0 }; // WhatsApp wants ~16 px of transparent margin at 512 px
  const SAFE = Math.round(16 / 512 * CANVAS);
  const NEON = ['#39FF14', '#FF2EC4', '#00E5FF', '#FFD166'];
  const OUTLINE_COLORS = ['#FFFFFF', '#000000', '#FFD166', '#FF2EC4', '#00E5FF'];
  const FONTS = [{ label: 'Bold', family: 'sans-serif' }, { label: 'Condensed', family: 'sans-serif-condensed' }, { label: 'Serif', family: 'serif' }, { label: 'Casual', family: 'casual' }, { label: 'Mono', family: 'monospace' }];
  const OUTLINES = [{ label: 'None', px: 0 }, { label: 'Thin', px: 3 }, { label: 'Medium', px: 6 }, { label: 'Thick', px: 10 }];
  let IM = null; try { IM = require('expo-image-manipulator'); } catch (e) {}
  let NativeWa = null; try { NativeWa = require('../modules/wa-stickers'); } catch (e) {}
  const { Transformable, IDENTITY } = require('./Transformable');

  const StudioScreen = function(props) {
    const navigation = props.navigation;
    const route = props.route;
    const originalS = useState(null);   // the photo as picked
    const imageS = useState(null);      // what is shown: original or its cutout
    const cutS = useState(false);
    const imgTS = useState(START);
    const overlaysS = useState([]);     // [{ id, emoji, t }]
    const cropS = useState('rect');
    const bgS = useState('transparent');
    const outlineS = useState(0);
    const outlineColorS = useState('#FFFFFF');
    const textS = useState('');
    const textColorS = useState('#FFFFFF');
    const fontS = useState(FONTS[0].family);
    const pillS = useState(false);
    const strokeS = useState(false);
    const capTS = useState(IDENTITY);
    const shadowS = useState(false);
    const glowS = useState(null);
    const photoOnTopS = useState(false);
    const subjectsS = useState(null);     // { source, list } while the user picks which object to keep
    const loadWait = useRef(null);
    const nameS = useState('My Sticker');
    const emojiS = useState('😊');
    const packIdS = useState(route && route.params && route.params.packId || null);
    const busyS = useState('');         // non-empty = a task is running; the text is the status
    const savedS = useState('');
    const showNewS = useState(false);
    const scrollS = useState(true);
    const canvasRef = useRef(null);
    const camera = useCamera();
    const filePicker = useFilePicker();
    const packsState = usePacks(navigation);
    const packs = packsState.packs;
    const selectedPack = packs.find(function(p) { return p.identifier === packIdS[0]; }) || packs[0] || null;
    const emojis = W.parseEmojis(emojiS[0]);
    const busy = !!busyS[0];
    const insets = useSafeAreaInsets();

    const setPicked = function(uri) {
      originalS[1](uri); imageS[1](uri); cutS[1](false); imgTS[1](START);
    };
    const pick = function() {
      camera.pickImage({ allowsEditing: true }).then(function(res) {
        if (res && res.error) notify('Image picker', res.error.message);
        else if (res && !res.cancelled && res.uri) setPicked(res.uri);
      });
    };
    const shoot = function() {
      camera.takePhoto({ allowsEditing: true }).then(function(res) {
        if (res && res.error) notify('Camera', res.error.message);
        else if (res && !res.cancelled && res.uri) setPicked(res.uri);
      });
    };

    const applyCut = function(uri) {
      imageS[1](uri); cutS[1](true); imgTS[1](START);
      if (outlineS[0] === 0) outlineS[1](6); // the classic white sticker edge looks right on a cut-out
    };
    // On-device cut-out. The photo is normalised first (EXIF rotation baked in, capped at 1024 px). If the photo holds
    // several separate subjects the user taps the one to keep; otherwise it is a one-tap cut-out.
    const removeBackground = async function() {
      if (!originalS[0]) return notify('No photo', 'Pick or take a photo first.');
      if (cutS[0]) { imageS[1](originalS[0]); cutS[1](false); imgTS[1](START); return; } // toggle back
      if (!NativeWa || !NativeWa.canRemoveBackground) return notify('Not available', 'Background removal needs the installed app (development build), not Expo Go.');
      busyS[1]('Finding subjects…');
      try {
        const small = IM ? await IM.manipulateAsync(originalS[0], [{ resize: { width: 1024 } }], { format: IM.SaveFormat.PNG }) : { uri: originalS[0] };
        let subjects = null;
        try { subjects = await NativeWa.findSubjects(small.uri); } catch (e) { subjects = null; } // older OS: fall back below
        if (subjects && subjects.length > 1) { subjectsS[1]({ source: small.uri, list: subjects }); }
        else if (subjects && subjects.length === 1) { applyCut(subjects[0].uri); }
        else { applyCut(await NativeWa.removeBackground(small.uri)); }
      } catch (e) {
        const none = e && (e.code === 'E_NO_SUBJECT' || /subject/i.test(e.message || ''));
        notify(none ? 'No subject found' : 'Background removal failed', none ? 'Try a photo with a clearer main subject.' : (e && e.message) || 'Unknown error');
      }
      busyS[1]('');
    };
    const keepEverything = async function() {
      const src = subjectsS[0] && subjectsS[0].source; subjectsS[1](null);
      if (!src) return;
      busyS[1]('Removing background…');
      try { applyCut(await NativeWa.removeBackground(src)); } catch (e) { notify('Background removal failed', e.message); }
      busyS[1]('');
    };

    const addEmoji = function(e) {
      if (overlaysS[0].length >= 8) return notify('Too many', 'Remove one before adding more.');
      overlaysS[1](overlaysS[0].concat([{ id: Date.now() + Math.random(), emoji: e, t: IDENTITY }]));
    };
    const setOverlayT = function(id, t) { overlaysS[1](function(list) { return list.map(function(o) { return o.id === id ? Object.assign({}, o, { t: t }) : o; }); }); };

    // Render the canvas to a transparent 512x512 PNG. Everything below (WebP, 100 KB budget) happens in the helper.
    const render = async function() {
      if (!imageS[0]) throw new Error('Pick or take a photo first.');
      if (!captureRef) throw new Error('react-native-view-shot is required to render the sticker.');
      return captureRef(canvasRef.current, { format: 'png', quality: 1, result: 'tmpfile', width: W.LIMITS.STICKER_SIZE, height: W.LIMITS.STICKER_SIZE });
    };
    const flash = function(msg) { savedS[1](msg); setTimeout(function() { savedS[1](''); }, 4000); };
    const requireEmoji = function() { if (!emojis.length) { notify('Emoji needed', 'WhatsApp requires 1-3 emojis for each sticker.'); return false; } return true; };

    // Hand the finished (static) sticker to the animated sticker maker.
    const animate = async function() {
      busyS[1]('Preparing…');
      try { const shot = await render(); navigation.navigate('Animate', { stickerUri: shot, ts: Date.now() }); }
      catch (e) { notify('Could not continue', e.message); }
      busyS[1]('');
    };

    const saveToGallery = async function() {
      busyS[1]('Saving…');
      try {
        // MediaStore / Photos add-only: no read access to the user's gallery is ever requested.
        await NativeWa.saveImageToGallery(await render(), 'Stickify-' + Date.now() + '.png');
        flash('Saved a transparent PNG to your gallery');
        if (t.Ads) t.Ads.afterSaveOrShare();
      } catch (e) { notify('Could not save', e.message); }
      busyS[1]('');
    };

    // Show a photo on the canvas and wait until it has actually rendered (so the capture is not blank).
    const showOnCanvas = function(uri, cut) {
      return new Promise(function(resolve) {
        const timer = setTimeout(function() { loadWait.current = null; resolve(); }, 5000);
        loadWait.current = function() { clearTimeout(timer); setTimeout(resolve, 350); };
        imageS[1](uri); cutS[1](cut); imgTS[1](START);
      });
    };

    // Batch: many photos -> cut out + same style -> straight into the selected pack.
    const batchAdd = async function() {
      const pack = selectedPack;
      if (!pack) { showNewS[1](true); return; }
      if (pack.animated_sticker_pack && pack.stickers.length > 0) return notify('Animated pack', 'Pick or create a static pack.');
      if (!requireEmoji()) return;
      const room = W.LIMITS.MAX_STICKERS - pack.stickers.length;
      if (room <= 0) return notify('Pack is full', 'A pack holds at most 30 stickers.');
      const res = await camera.pickImages(Math.min(15, room));
      if (res.error) return notify('Photo picker', res.error.message);
      if (res.cancelled) return;
      if (outlineS[0] === 0) outlineS[1](6);
      let ok = 0, failed = 0;
      for (let i = 0; i < res.uris.length; i++) {
        busyS[1]('Sticker ' + (i + 1) + ' of ' + res.uris.length + '…');
        try {
          const small = IM ? await IM.manipulateAsync(res.uris[i], [{ resize: { width: 1024 } }], { format: IM.SaveFormat.PNG }) : { uri: res.uris[i] };
          let uri = small.uri, cut = false;
          if (NativeWa && NativeWa.canRemoveBackground) { try { uri = await NativeWa.removeBackground(uri); cut = true; } catch (e) { /* keep the plain photo */ } }
          await showOnCanvas(uri, cut);
          const shot = await render();
          await Packs.get().addSticker(pack.identifier, { sourceUri: shot, emojis: emojis, name: (nameS[0] || 'Sticker') + ' ' + (i + 1) });
          ok++;
        } catch (e) { failed++; }
      }
      imageS[1](null); originalS[1](null); cutS[1](false);
      await packsState.refresh();
      busyS[1]('');
      flash(ok + ' sticker' + (ok === 1 ? '' : 's') + ' added to "' + pack.name + '"' + (failed ? ' (' + failed + ' failed)' : ''));
      if (ok && t.Ads) t.Ads.afterSaveOrShare(); // once for the whole batch
    };

    // One sticker straight into WhatsApp. WhatsApp needs >= 3 stickers per pack, so this makes a pack of 3 copies.
    const quickAdd = async function() {
      if (!requireEmoji()) return;
      busyS[1]('Preparing sticker…');
      try {
        const shot = await render();
        const pack = await Packs.get().createQuickPack({ sourceUri: shot, emojis: emojis, name: nameS[0] || 'My Sticker' });
        busyS[1]('');
        await Packs.get().addToWhatsApp(pack.identifier);
        packsState.refresh();
      } catch (e) { notify('Could not add to WhatsApp', e.problems ? e.problems.join('\n') : e.message); }
      busyS[1]('');
    };

    const sendToChat = async function() {
      busyS[1]('Preparing sticker…');
      try { await Packs.get().shareSticker(await render()); if (t.Ads) t.Ads.afterSaveOrShare(); }
      catch (e) { notify('Could not share', e.message); }
      busyS[1]('');
    };

    const saveToPack = async function() {
      const pack = selectedPack;
      if (!pack) { showNewS[1](true); return; }
      if (pack.animated_sticker_pack && pack.stickers.length > 0) return notify('Animated pack', 'This pack holds animated stickers. Pick or create a static pack.');
      if (!requireEmoji()) return;
      busyS[1]('Saving…');
      try {
        const shot = await render();
        await Packs.get().addSticker(pack.identifier, { sourceUri: shot, emojis: emojis, name: nameS[0] || textS[0] || 'Sticker' });
        await packsState.refresh();
        flash('Saved to "' + pack.name + '" (' + (pack.stickers.length + 1) + '/30)');
        if (t.Ads) t.Ads.afterSaveOrShare(); // natural break; the policy decides whether an ad shows
      } catch (e) { notify('Could not save sticker', e.message); }
      busyS[1]('');
    };

    const importAnimated = async function() {
      const pack = selectedPack;
      if (!pack) { showNewS[1](true); return; }
      if (!pack.animated_sticker_pack && pack.stickers.length > 0) return notify('Static pack', 'Animated stickers need their own animated pack.');
      if (!requireEmoji()) return;
      busyS[1]('Importing…');
      try {
        const file = await filePicker.pickDocument({ type: 'image/webp' });
        if (file.cancelled) { busyS[1](''); return; }
        let trayUri = null;
        if (pack.stickers.length === 0) {
          notify('Tray icon', 'Next, choose an image for the pack\'s tray icon (shown in WhatsApp\'s sticker list).');
          const tray = await camera.pickImage({ allowsEditing: true });
          if (!tray || tray.cancelled) { busyS[1](''); return; }
          trayUri = tray.uri;
        }
        await Packs.get().addSticker(pack.identifier, { sourceUri: file.uri, animated: true, emojis: emojis, name: nameS[0], trayUri: trayUri });
        await packsState.refresh();
        flash('Animated sticker added to "' + pack.name + '"');
        if (t.Ads) t.Ads.afterSaveOrShare();
      } catch (e) { notify('Could not import', e.message); }
      busyS[1]('');
    };

    const radius = cropS[0] === 'circle' || cropS[0] === 'oval' ? CANVAS / 2 : cropS[0] === 'rounded' ? 30 : 0;
    const imgStyle = { width: CANVAS, height: CANVAS };
    const ANGLES = 12;
    const outlineLayers = [];
    if (imageS[0] && shadowS[0]) {
      outlineLayers.push(h(Image, { key: 'sh', source: { uri: imageS[0] }, resizeMode: 'contain', blurRadius: 6, style: [imgStyle, { position: 'absolute', left: 4, top: 7, tintColor: '#000000', opacity: 0.5 }] }));
    }
    if (imageS[0] && glowS[0]) {
      [14, 6].forEach(function(b, i) {
        outlineLayers.push(h(Image, { key: 'gl' + i, source: { uri: imageS[0] }, resizeMode: 'contain', blurRadius: b, style: [imgStyle, { position: 'absolute', tintColor: glowS[0], opacity: 0.95 }] }));
      });
    }
    if (imageS[0] && outlineS[0] > 0) {
      for (let i = 0; i < ANGLES; i++) {
        const a = (i / ANGLES) * Math.PI * 2;
        outlineLayers.push(h(Image, { key: 'o' + i, source: { uri: imageS[0] }, resizeMode: 'contain', style: [imgStyle, { position: 'absolute', left: Math.cos(a) * outlineS[0], top: Math.sin(a) * outlineS[0], tintColor: outlineColorS[0] }] }));
      }
    }
    const label = function(txt, extra) { return h(Text, { style: Object.assign({ color: t.textSecondary, marginTop: 14, marginBottom: 6, fontWeight: '700' }, extra || {}) }, txt); };
    const small = { paddingVertical: 9, paddingHorizontal: 14, borderRadius: 20, marginRight: 8, marginBottom: 8 };
    const tool = function(txt, onPress, active, disabled) {
      return h(TouchableOpacity, { onPress: onPress, disabled: disabled || busy, style: Object.assign({ backgroundColor: active ? t.primary : '#12121F', borderWidth: 1, borderColor: active ? t.primary : border, opacity: disabled ? 0.4 : 1 }, small) }, h(Text, { style: { color: active ? '#FFF' : t.textPrimary, fontWeight: '600' } }, txt));
    };
    const swatch = function(color, selected, onPress, key) {
      return h(TouchableOpacity, { key: key, onPress: onPress, style: { width: 30, height: 30, borderRadius: 15, marginRight: 10, backgroundColor: color === 'transparent' ? '#2A2A40' : color, borderWidth: selected ? 3 : 1, borderColor: selected ? t.primary : '#666', alignItems: 'center', justifyContent: 'center' } },
        color === 'transparent' ? h(Text, { style: { color: '#999', fontSize: 14 } }, '∅') : null);
    };

    // Home's Photo / Camera shortcuts open the Studio straight into the picker.
    const pr = (route && route.params) || {};
    useEffect(function() {
      if (pr.imageUri) setPicked(pr.imageUri);          // photo sent from another app's share sheet
      else if (pr.action === 'pick') pick();
      else if (pr.action === 'camera') shoot();
    }, [pr.ts, pr.action, pr.imageUri]);

    const lock = { onGestureStart: function() { scrollS[1](false); }, onGestureEnd: function() { scrollS[1](true); } };
    const photoEl = imageS[0]
      ? h(Transformable, Object.assign({ key: 'photo', value: imgTS[0], onChange: imgTS[1], style: { left: 0, top: 0, width: CANVAS, height: CANVAS } }, lock),
          outlineLayers,
          h(Image, { source: { uri: imageS[0] }, style: imgStyle, resizeMode: 'contain', onLoadEnd: function() { if (loadWait.current) { loadWait.current(); loadWait.current = null; } } }))
      : h(TouchableOpacity, { key: 'empty', activeOpacity: 0.8, onPress: pick, style: { flex: 1, alignItems: 'center', justifyContent: 'center' } },
          h(MaterialIcons, { name: 'add-photo-alternate', size: 44, color: '#7C7C9C' }),
          h(Text, { style: { color: t.textSecondary, marginTop: 8, fontWeight: '600' } }, 'Tap to pick a photo'));
    const overlayEls = overlaysS[0].map(function(o) {
      return h(Transformable, Object.assign({ key: o.id, value: o.t, onChange: function(nt) { setOverlayT(o.id, nt); }, style: { left: CANVAS / 2 - 40, top: CANVAS / 2 - 40, width: 80, height: 80, alignItems: 'center', justifyContent: 'center' } }, lock),
        h(Text, { style: { fontSize: 56, textAlign: 'center' } }, o.emoji));
    });
    // Caption: draggable/pinchable, with font, background pill and outline options.
    const capBase = { fontSize: 30, fontWeight: '900', fontFamily: fontS[0], textAlign: 'center', color: textColorS[0] };
    const strokeColor = textColorS[0] === '#000000' ? '#FFFFFF' : '#000000';
    let captionEl = null;
    if (textS[0]) {
      const strokeLayers = [];
      if (strokeS[0]) {
        [[-2, 0], [2, 0], [0, -2], [0, 2], [-1.5, -1.5], [1.5, 1.5], [-1.5, 1.5], [1.5, -1.5]].forEach(function(o, i) {
          strokeLayers.push(h(Text, { key: 's' + i, style: [capBase, { position: 'absolute', left: o[0], top: o[1], width: '100%', color: strokeColor }] }, textS[0]));
        });
      }
      const pill = pillS[0] ? { backgroundColor: textColorS[0] === '#000000' ? 'rgba(255,255,255,0.88)' : 'rgba(0,0,0,0.62)', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 4 } : {};
      captionEl = h(Transformable, Object.assign({ key: 'caption', value: capTS[0], onChange: capTS[1], style: { left: 8, top: CANVAS - 74, width: CANVAS - 16, alignItems: 'center' } }, lock),
        h(View, { style: Object.assign({ alignItems: 'center' }, pill) },
          h(View, null, strokeLayers,
            h(Text, { style: [capBase, strokeS[0] ? null : { textShadowColor: strokeColor, textShadowRadius: 4, textShadowOffset: { width: 0, height: 0 } }] }, textS[0]))));
    }
    const kids = photoOnTopS[0] ? overlayEls.concat([photoEl]) : [photoEl].concat(overlayEls);
    if (captionEl) kids.push(captionEl);

    // Oval = a circle squashed horizontally. React Native has no elliptical corner radius, so the clip is a scaled
    // circle and the content inside is counter-scaled to stay undistorted.
    const OVAL_X = 0.76;
    const isOval = cropS[0] === 'oval';
    const innerKids = h.apply(null, [View, { style: { width: CANVAS, height: CANVAS, transform: isOval ? [{ scaleX: 1 / OVAL_X }] : [] } }].concat(kids));
    const shapeClip = h(View, { style: { width: CANVAS, height: CANVAS, overflow: 'hidden', backgroundColor: bgS[0] === 'transparent' ? 'transparent' : bgS[0], borderRadius: radius, transform: isOval ? [{ scaleX: OVAL_X }] : [] } }, innerKids);
    // Safe-margin guide (not part of the captured image).
    const guide = imageS[0] ? h(View, { pointerEvents: 'none', style: { position: 'absolute', left: SAFE, top: SAFE, right: SAFE, bottom: SAFE, borderWidth: 1, borderStyle: 'dashed', borderColor: 'rgba(255,255,255,0.22)', borderRadius: Math.max(0, radius - SAFE), transform: isOval ? [{ scaleX: OVAL_X }] : [] } }) : null;
    const canvas = h(View, { style: { width: CANVAS, height: CANVAS, backgroundColor: '#2A2A40', borderRadius: 24 } },
      h(View, { collapsable: false, ref: canvasRef, style: { width: CANVAS, height: CANVAS } }, shapeClip),
      guide);

    return h(View, { style: { flex: 1, backgroundColor: t.background } },
      header('Sticker Studio', insets.top, function() { navigation.goBack(); }, 'Drag, pinch and rotate to arrange'),
      h(ScrollView, { scrollEnabled: scrollS[0], contentContainerStyle: { padding: 16, paddingTop: 4, alignItems: 'center' }, keyboardShouldPersistTaps: 'handled' },
        h(View, { style: { width: '100%', backgroundColor: t.card, borderRadius: 24, borderWidth: 1, borderColor: border, paddingVertical: 18, alignItems: 'center' } },
          canvas,
          h(View, { style: { height: 22, marginTop: 10, flexDirection: 'row', alignItems: 'center' } },
            busy ? h(ActivityIndicator, { color: t.primary, size: 'small' }) : null,
            h(Text, { style: { color: t.textSecondary, fontSize: 12, marginLeft: busy ? 8 : 0 } }, busy ? busyS[0] : (imageS[0] ? 'Drag to move · pinch to resize and rotate' : '')))),

        card('Photo', 'add-photo-alternate', [
          h(View, { key: 'p', style: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 10 } },
            tool(imageS[0] ? 'Replace photo' : 'Pick photo', pick),
            tool('Camera', shoot),
            tool(cutS[0] ? '↩ Restore background' : '✂ Remove background', removeBackground, cutS[0], !originalS[0]))]),

        card('Style', 'palette', [
          label('Shape', { marginTop: 8 }),
          h(View, { key: 's', style: { flexDirection: 'row', flexWrap: 'wrap' } }, ['rect', 'rounded', 'circle', 'oval'].map(function(s) { return h(View, { key: s }, tool(s, function() { cropS[1](s); }, cropS[0] === s)); })),
          label('Background'),
          h(View, { key: 'b', style: { flexDirection: 'row', flexWrap: 'wrap' } }, BG_SWATCHES.map(function(c) { return swatch(c, bgS[0] === c, function() { bgS[1](c); }, c); })),
          label('Sticker outline'),
          h(View, { key: 'o', style: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' } },
            OUTLINES.map(function(o) { return h(View, { key: o.label }, tool(o.label, function() { outlineS[1](o.px); }, outlineS[0] === o.px)); }),
            OUTLINE_COLORS.map(function(c) { return swatch(c, outlineColorS[0] === c, function() { outlineColorS[1](c); }, 'oc' + c); })),
          label('Shadow & glow'),
          h(View, { key: 'fx', style: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' } },
            tool('Shadow', function() { shadowS[1](!shadowS[0]); }, shadowS[0]),
            tool('No glow', function() { glowS[1](null); }, !glowS[0]),
            NEON.map(function(c) { return swatch(c, glowS[0] === c, function() { glowS[1](c); }, 'gl' + c); })),
          label('Layers'),
          h(View, { key: 'ly', style: { flexDirection: 'row', flexWrap: 'wrap' } },
            tool('Emoji in front', function() { photoOnTopS[1](false); }, !photoOnTopS[0]),
            tool('Photo in front', function() { photoOnTopS[1](true); }, photoOnTopS[0]))]),

        card('Text & emoji', 'text-fields', [
          input({ key: 'c', value: textS[0], onChangeText: textS[1], placeholder: 'Caption on the sticker (optional)', maxLength: 30 }),
          h(View, { key: 'cc', style: { flexDirection: 'row', alignItems: 'center', marginTop: 10 } },
            ['#FFFFFF', '#000000', t.primary, '#FFD166'].map(function(c) { return swatch(c, textColorS[0] === c, function() { textColorS[1](c); }, 'tc' + c); }),
            tool('Pill', function() { pillS[1](!pillS[0]); }, pillS[0]),
            tool('Outline', function() { strokeS[1](!strokeS[0]); }, strokeS[0])),
          h(View, { key: 'ff', style: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 10 } }, FONTS.map(function(f) { return h(View, { key: f.family }, tool(f.label, function() { fontS[1](f.family); }, fontS[0] === f.family)); })),
          textS[0] ? h(Text, { key: 'dh', style: { color: t.textSecondary, fontSize: 11, marginTop: 2 } }, 'Drag the caption to move it, pinch to resize.') : null,
          label('Decorate with emoji'),
          h(View, { key: 'ep', style: { flexDirection: 'row', flexWrap: 'wrap' } },
            EMOJI_PALETTE.map(function(e) { return h(TouchableOpacity, { key: e, onPress: function() { addEmoji(e); }, style: { padding: 6 } }, h(Text, { style: { fontSize: 26 } }, e)); })),
          overlaysS[0].length ? h(View, { key: 'eu', style: { flexDirection: 'row' } }, tool('Undo last', function() { overlaysS[1](overlaysS[0].slice(0, -1)); }), tool('Clear all', function() { overlaysS[1]([]); })) : null,
          label('Sticker emoji (WhatsApp needs 1–3)'),
          input({ key: 'em', value: emojiS[0], onChangeText: emojiS[1], placeholder: '😊', maxLength: 24 }),
          h(Text, { key: 'ec', style: { color: emojis.length ? t.green : '#F87171', fontSize: 12, marginTop: 4 } }, emojis.length ? emojis.join(' ') + '  (' + emojis.length + '/3)' : 'Type at least one emoji'),
          label('Name'),
          input({ key: 'n', value: nameS[0], onChangeText: nameS[1], placeholder: 'Sticker name', maxLength: 40 })]),

        card('Use this sticker', 'chat', [
          btn(busy ? 'Working…' : 'Add to WhatsApp', quickAdd, '#25D366', { disabled: busy || !imageS[0] }, 'chat'),
          h(Text, { key: 'h1', style: { color: t.textSecondary, fontSize: 11, marginTop: 6 } }, 'WhatsApp needs 3 stickers per pack, so a single sticker is added as a pack of 3 copies. Delete it any time in Packs.'),
          btn('Send to a chat', sendToChat, t.purple, { disabled: busy || !imageS[0] }, 'send'),
          btn('Animate this sticker', animate, '#2D2D4E', { disabled: busy || !imageS[0] }, 'movie-creation'),
          btn('Save PNG to gallery', saveToGallery, '#2D2D4E', { disabled: busy || !imageS[0] }, 'save-alt'),
          h(Text, { key: 'h2', style: { color: t.textSecondary, fontSize: 11, marginTop: 6 } }, 'Opens the share sheet. Pick WhatsApp, then a chat.')]),

        card('Build a pack', 'collections-bookmark', [
          h(View, { key: 'pk', style: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 10 } },
            packs.map(function(p) { return chip(p.name + (p.animated_sticker_pack ? ' ✨' : '') + ' ' + p.stickers.length + '/30', selectedPack && selectedPack.identifier === p.identifier, function() { packIdS[1](p.identifier); }, p.identifier); }),
            chip('+ New pack', false, function() { showNewS[1](true); }, 'new')),
          btn('Add to pack', saveToPack, t.primary, { disabled: busy || !imageS[0] }, 'add-circle'),
          btn('Batch: add many photos', batchAdd, '#2D2D4E', { disabled: busy }, 'photo-library'),
          btn('Import animated WebP…', importAnimated, '#2D2D4E', { disabled: busy }, 'auto-awesome'),
          savedS[0] ? h(Text, { key: 'sv', style: { color: t.green, marginTop: 10, textAlign: 'center', fontWeight: '700' } }, '✓ ' + savedS[0]) : null]),
        h(View, { style: { height: 40 + insets.bottom } })),
      h(Modal, { visible: !!subjectsS[0], transparent: true, animationType: 'slide', onRequestClose: function() { subjectsS[1](null); } },
        h(View, { style: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.7)' } },
          h(View, { style: { backgroundColor: t.card, padding: 20, paddingBottom: 20 + insets.bottom, borderTopLeftRadius: 24, borderTopRightRadius: 24 } },
            h(Text, { style: { color: t.textPrimary, fontSize: 18, fontWeight: '800' } }, 'Choose what to keep'),
            h(Text, { style: { color: t.textSecondary, marginTop: 2, marginBottom: 12 } }, 'We found ' + (subjectsS[0] ? subjectsS[0].list.length : 0) + ' objects. Tap the one you want as a sticker.'),
            h(ScrollView, { horizontal: true, showsHorizontalScrollIndicator: false },
              (subjectsS[0] ? subjectsS[0].list : []).map(function(sub, i) {
                return h(TouchableOpacity, { key: sub.uri, activeOpacity: 0.85, onPress: function() { subjectsS[1](null); applyCut(sub.uri); }, style: { width: 112, height: 112, marginRight: 10, borderRadius: 16, backgroundColor: '#2A2A40', borderWidth: 1, borderColor: border, alignItems: 'center', justifyContent: 'center' } },
                  h(Image, { source: { uri: sub.uri }, style: { width: 100, height: 100 }, resizeMode: 'contain' }));
              })),
            btn('Keep everything together', keepEverything, t.primary, null, 'content-cut'),
            btn('Cancel', function() { subjectsS[1](null); }, '#2D2D4E')))),
      h(NewPackModal, { visible: showNewS[0], onClose: function() { showNewS[1](false); }, onCreated: function(p) { showNewS[1](false); packIdS[1](p.identifier); packsState.refresh(); } }));
  };

  // ---- Packs ----------------------------------------------------------------------
  const PackCard = function(props) {
    const pack = props.pack;
    const problemsS = useState(null);
    const busyS = useState(false);
    const editS = useState(null); // sticker being edited
    const editEmojiS = useState('');
    const dir = Packs.get()._paths.packDir(pack.identifier);
    const version = pack.image_data_version;

    useEffect(function() {
      let live = true;
      Packs.get().validate(pack).then(function(p) { if (live) problemsS[1](p); }).catch(function(e) { if (live) problemsS[1]([e.message]); });
      return function() { live = false; };
    }, [version, pack.stickers.length]);

    const addToWhatsApp = async function() {
      busyS[1](true);
      try { await Packs.get().addToWhatsApp(pack.identifier); }
      catch (e) { notify('Cannot add to WhatsApp', e.problems ? e.problems.join('\n') : e.message); }
      busyS[1](false);
    };
    const del = function() {
      const go = function() { Packs.get().deletePack(pack.identifier).then(props.onChanged); };
      Platform.OS === 'web' ? (window.confirm('Delete pack?') && go()) : Alert.alert('Delete pack', 'Delete "' + pack.name + '" and all its stickers?', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: go }]);
    };
    const saveEmoji = async function() {
      try { await Packs.get().setEmojis(pack.identifier, editS[0].image_file, W.parseEmojis(editEmojiS[0])); editS[1](null); props.onChanged(); }
      catch (e) { notify('Emoji', e.message); }
    };
    const removeSticker = async function() {
      await Packs.get().removeSticker(pack.identifier, editS[0].image_file); editS[1](null); props.onChanged();
    };

    const renameS = useState(false);
    const rnameS = useState(pack.name);
    const rpubS = useState(pack.publisher);
    const move = async function(d) {
      try { await Packs.get().moveSticker(pack.identifier, editS[0].image_file, d); editS[1](null); props.onChanged(); } catch (e) { notify('Could not move', e.message); }
    };
    const makeTray = async function() {
      try { await Packs.get().setTrayFromSticker(pack.identifier, editS[0].image_file); editS[1](null); props.onChanged(); notify('Tray icon updated', 'This sticker is now the pack icon WhatsApp shows.'); } catch (e) { notify('Could not set tray icon', e.message); }
    };
    const exportPack = async function() {
      try { await Packs.get().shareArchive([pack.identifier]); if (t.Ads) t.Ads.afterSaveOrShare(); } catch (e) { notify('Could not export', e.message); }
    };
    const saveRename = async function() {
      try { await Packs.get().renamePack(pack.identifier, { name: rnameS[0], publisher: rpubS[0] }); renameS[1](false); props.onChanged(); } catch (e) { notify('Could not rename', e.message); }
    };
    const iconBtn = function(name, onPress, label) {
      return h(TouchableOpacity, { onPress: onPress, accessibilityLabel: label, style: { marginTop: 10, marginRight: 8, width: 48, height: 48, borderRadius: 14, backgroundColor: '#2D2D4E', alignItems: 'center', justifyContent: 'center' } }, h(MaterialIcons, { name: name, size: 22, color: '#C0C0D8' }));
    };
    const ready = problemsS[0] && problemsS[0].length === 0;
    const pill = function(color, text) { return h(View, { style: { backgroundColor: color + '26', borderRadius: 12, paddingHorizontal: 9, paddingVertical: 4 } }, h(Text, { style: { color: color, fontSize: 11, fontWeight: '800' } }, text)); };
    return h(View, { style: { backgroundColor: t.card, borderRadius: 20, borderWidth: 1, borderColor: border, padding: 16, marginBottom: 14 } },
      h(View, { style: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' } },
        h(View, { style: { flex: 1, marginRight: 8 } },
          h(Text, { numberOfLines: 1, style: { color: t.textPrimary, fontSize: 17, fontWeight: '800' } }, pack.name),
          h(Text, { style: { color: t.textSecondary, marginTop: 2, fontSize: 12 } }, pack.publisher + ' · ' + pack.stickers.length + '/30' + (pack.animated_sticker_pack ? ' · animated ✨' : ''))),
        problemsS[0] === null ? null : ready ? pill(t.green, 'READY') : pill('#FBBF24', 'NEEDS ATTENTION')),
      h(ScrollView, { horizontal: true, showsHorizontalScrollIndicator: false, style: { marginTop: 12 } },
        pack.stickers.map(function(s) {
          return h(TouchableOpacity, { key: s.image_file, activeOpacity: 0.85, onPress: function() { editS[1](s); editEmojiS[1](s.emojis.join(' ')); } },
            h(View, { style: { width: 68, height: 68, marginRight: 8, borderRadius: 14, backgroundColor: '#2A2A40', alignItems: 'center', justifyContent: 'center' } },
              h(Image, { source: { uri: dir + s.image_file }, style: { width: 60, height: 60 }, resizeMode: 'contain' }),
              h(Text, { style: { position: 'absolute', right: 3, bottom: 1, fontSize: 12 } }, s.emojis[0])));
        })),
      problemsS[0] && problemsS[0].length ? h(View, { style: { marginTop: 10 } }, problemsS[0].slice(0, 4).map(function(p, i) { return h(Text, { key: i, style: { color: '#FBBF24', fontSize: 12, marginTop: 2 } }, '• ' + p); })) : null,
      h(View, { style: { flexDirection: 'row', alignItems: 'center' } },
        h(View, { style: { flex: 1, marginRight: 8 } }, btn(busyS[0] ? 'Opening…' : 'Add to WhatsApp', addToWhatsApp, ready ? '#25D366' : '#3F3F5A', { disabled: busyS[0] }, 'chat')),
        iconBtn('edit', function() { rnameS[1](pack.name); rpubS[1](pack.publisher); renameS[1](true); }, 'Rename pack'),
        iconBtn('backup', exportPack, 'Back up pack'),
        h(TouchableOpacity, { onPress: del, accessibilityLabel: 'Delete pack', style: { marginTop: 10, width: 48, height: 48, borderRadius: 14, backgroundColor: '#2D2D4E', alignItems: 'center', justifyContent: 'center' } }, h(MaterialIcons, { name: 'delete-outline', size: 22, color: '#C0C0D8' }))),
      h(Modal, { visible: !!editS[0], transparent: true, animationType: 'fade', onRequestClose: function() { editS[1](null); } },
        h(View, { style: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: 'rgba(0,0,0,0.8)' } },
          h(View, { style: { backgroundColor: t.card, borderRadius: 22, padding: 20, alignItems: 'center', borderWidth: 1, borderColor: border } },
            h(View, { style: { width: 180, height: 180, borderRadius: 18, backgroundColor: '#2A2A40', alignItems: 'center', justifyContent: 'center' } },
              editS[0] ? h(Image, { source: { uri: dir + editS[0].image_file }, style: { width: 164, height: 164 }, resizeMode: 'contain' }) : null),
            input({ value: editEmojiS[0], onChangeText: editEmojiS[1], placeholder: 'Emojis (1-3)', maxLength: 24 }),
            h(View, { style: { width: '100%' } },
              btn('Save emojis', saveEmoji, t.primary),
              h(View, { style: { flexDirection: 'row' } },
                h(View, { style: { flex: 1, marginRight: 6 } }, btn('Earlier', function() { move(-1); }, '#2D2D4E', null, 'chevron-left')),
                h(View, { style: { flex: 1, marginLeft: 6 } }, btn('Later', function() { move(1); }, '#2D2D4E', null, 'chevron-right'))),
              btn('Use as pack icon', makeTray, '#2D2D4E', null, 'image'),
              btn('Remove sticker', removeSticker, '#7F1D1D'),
              btn('Close', function() { editS[1](null); }, '#2D2D4E'))))),
      h(Modal, { visible: renameS[0], transparent: true, animationType: 'fade', onRequestClose: function() { renameS[1](false); } },
        h(View, { style: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: 'rgba(0,0,0,0.8)' } },
          h(View, { style: { backgroundColor: t.card, borderRadius: 22, padding: 20, borderWidth: 1, borderColor: border } },
            h(Text, { style: { color: t.textPrimary, fontSize: 18, fontWeight: '800' } }, 'Edit pack'),
            input({ value: rnameS[0], onChangeText: rnameS[1], placeholder: 'Pack name', maxLength: 128 }),
            input({ value: rpubS[0], onChangeText: rpubS[1], placeholder: 'Publisher', maxLength: 128 }),
            btn('Save', saveRename, t.primary),
            btn('Cancel', function() { renameS[1](false); }, '#2D2D4E')))));
  };

  const PacksScreen = function(props) {
    const insets = useSafeAreaInsets();
    const packsState = usePacks(props.navigation);
    const showNewS = useState(false);
    const filePicker = useFilePicker();
    const n = packsState.packs.length;
    const importBackup = async function() {
      try {
        const f = await filePicker.pickDocument({ type: '*/*' });
        if (f.cancelled) return;
        const made = await Packs.get().importArchive(f.uri);
        await packsState.refresh();
        notify('Restored', made.length + (made.length === 1 ? ' pack was' : ' packs were') + ' added.');
      } catch (e) { notify('Could not restore', e.message); }
    };
    return h(View, { style: { flex: 1, backgroundColor: t.background } },
      h(ScrollView, { contentContainerStyle: { paddingHorizontal: 16, paddingBottom: 28 } },
        h(View, { style: { paddingTop: insets.top + 14, marginBottom: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' } },
          h(View, null, h(Text, { style: { color: t.textPrimary, fontSize: 24, fontWeight: '900' } }, 'Packs'), h(Text, { style: { color: t.textSecondary, marginTop: 2 } }, n + (n === 1 ? ' pack' : ' packs'))),
          h(View, { style: { flexDirection: 'row' } },
            h(TouchableOpacity, { onPress: importBackup, accessibilityLabel: 'Restore from backup', style: { width: 40, height: 40, borderRadius: 20, backgroundColor: t.card, borderWidth: 1, borderColor: border, alignItems: 'center', justifyContent: 'center', marginRight: 8 } }, h(MaterialIcons, { name: 'file-download', size: 20, color: t.textPrimary })),
            h(TouchableOpacity, { onPress: function() { showNewS[1](true); }, style: { flexDirection: 'row', alignItems: 'center', backgroundColor: t.primary, borderRadius: 20, paddingVertical: 9, paddingHorizontal: 14 } }, h(MaterialIcons, { name: 'add', size: 18, color: '#FFF' }), h(Text, { style: { color: '#FFF', fontWeight: '800', marginLeft: 4 } }, 'New')))),
        packsState.loading ? h(ActivityIndicator, { color: t.primary }) : null,
        !packsState.loading && n === 0
          ? h(View, { style: { alignItems: 'center', marginTop: 50 } },
              h(View, { style: { width: 84, height: 84, borderRadius: 42, backgroundColor: t.green + '26', alignItems: 'center', justifyContent: 'center' } }, h(MaterialIcons, { name: 'collections-bookmark', size: 38, color: t.green })),
              h(Text, { style: { color: t.textPrimary, fontSize: 18, fontWeight: '800', marginTop: 16 } }, 'No packs yet'),
              h(Text, { style: { color: t.textSecondary, textAlign: 'center', marginTop: 6, marginHorizontal: 28, lineHeight: 19 } }, 'A pack holds 3–30 stickers. Make a sticker in the Studio and it is added to WhatsApp for you.'),
              btn('Create a pack', function() { showNewS[1](true); }, t.primary, { style: { backgroundColor: t.primary, paddingVertical: 13, paddingHorizontal: 22, borderRadius: 14, marginTop: 18, flexDirection: 'row', alignItems: 'center' } }))
          : null,
        // One compact, labelled native ad: after the 2nd pack (where it is actually seen), or after the list if shorter.
        // Never between a pack and its own actions, and no banner on this screen so it stays calm.
        packsState.packs.slice(0, 2).map(function(p) { return h(PackCard, { key: p.identifier, pack: p, onChanged: packsState.refresh }); }),
        t.Ads && n > 0 ? h(t.Ads.NativeAdCard, { theme: t }) : null,
        packsState.packs.slice(2).map(function(p) { return h(PackCard, { key: p.identifier, pack: p, onChanged: packsState.refresh }); })),
      h(NewPackModal, { visible: showNewS[0], onClose: function() { showNewS[1](false); }, onCreated: function() { showNewS[1](false); packsState.refresh(); } }));
  };

  return { StudioScreen: StudioScreen, PacksScreen: PacksScreen, ui: { chip: chip, input: input, btn: btn, card: card, header: header, notify: notify } };
};
