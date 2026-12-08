// Home, Library and Settings screens + the shared look (cards, pills, headers).
const React = require('react');
const { View, Text, ScrollView, TouchableOpacity, Image, Dimensions, Alert } = require('react-native');
// Import the one icon set directly: the package index would bundle every icon font (~4 MB).
const MaterialIcons = require('@expo/vector-icons/MaterialIcons').default;
const { useSafeAreaInsets } = require('react-native-safe-area-context');
const { usePacks, useFilePicker } = require('./platform-hooks');
const Packs = require('./stickerPackHelper');
const Rate = require('./rate');

// Shown in Settings; read from the app config so it never drifts from the real release.
let APP_VERSION = '';
try { APP_VERSION = require('../app.json').expo.version || ''; } catch (e) { APP_VERSION = ''; }

const h = React.createElement;

module.exports = function createHomeScreens(t) {
  const border = t.border || '#262642';

  const go = function(navigation, params) {
    const parent = navigation && navigation.getParent ? navigation.getParent() : null;
    (parent || navigation).navigate('Studio', params || {});
  };
  const goTab = function(navigation, name) { navigation.navigate(name); };

  const iconBubble = function(name, color, size) {
    const s = size || 40;
    return h(View, { style: { width: s, height: s, borderRadius: s / 2, backgroundColor: color + '26', alignItems: 'center', justifyContent: 'center' } },
      h(MaterialIcons, { name: name, size: s * 0.55, color: color }));
  };

  const sectionTitle = function(title, action, onAction) {
    return h(View, { style: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 26, marginBottom: 12 } },
      h(Text, { style: { color: t.textPrimary, fontSize: 18, fontWeight: '800' } }, title),
      action ? h(TouchableOpacity, { onPress: onAction, hitSlop: { top: 10, bottom: 10, left: 10, right: 10 } }, h(Text, { style: { color: t.primary, fontWeight: '700' } }, action)) : null);
  };

  const thumbUri = function(pack, sticker) { return Packs.get()._paths.packDir(pack.identifier) + sticker.image_file; };

  // ---- Home (a single page: hero, shortcuts, packs, ad area) -------------------------------
  const HomeScreen = function(props) {
    const nav = props.navigation;
    const insets = useSafeAreaInsets();
    const state = usePacks(nav);
    const packs = state.packs;

    const tile = function(icon, color, label, onPress) {
      return h(TouchableOpacity, { activeOpacity: 0.8, onPress: onPress, style: { flex: 1, backgroundColor: t.card, borderRadius: 18, borderWidth: 1, borderColor: border, paddingVertical: 14, alignItems: 'center' } },
        iconBubble(icon, color, 38),
        h(Text, { style: { color: t.textPrimary, fontWeight: '700', marginTop: 7, fontSize: 13 } }, label));
    };

    // flexGrow keeps it one page on normal phones; it only scrolls if a very small screen needs it.
    return h(ScrollView, { style: { backgroundColor: t.background }, bounces: false, overScrollMode: 'never', showsVerticalScrollIndicator: false, contentContainerStyle: { flexGrow: 1, paddingTop: insets.top + 14, paddingHorizontal: 20, paddingBottom: 10 } },
      h(View, { style: { flexDirection: 'row', alignItems: 'center' } },
        t.icon ? h(Image, { source: t.icon, style: { width: 38, height: 38, borderRadius: 11, marginRight: 10 } }) : null,
        h(Text, { style: { color: t.textPrimary, fontSize: 22, fontWeight: '900' } }, h(Text, { style: { color: t.primary } }, 'Stick'), 'ify')),

      // Hero
      h(View, { style: { marginTop: 22, backgroundColor: '#2B1850', borderRadius: 26, padding: 20, overflow: 'hidden' } },
        h(View, { style: { position: 'absolute', width: 170, height: 170, borderRadius: 85, backgroundColor: t.primary, opacity: 0.2, top: -55, right: -45 } }),
        h(View, { style: { position: 'absolute', width: 110, height: 110, borderRadius: 55, backgroundColor: t.pink || '#EC4899', opacity: 0.18, bottom: -40, left: -30 } }),
        h(Text, { style: { color: '#FFF', fontSize: 25, fontWeight: '900' } }, 'Make a sticker'),
        h(Text, { style: { color: 'rgba(255,255,255,0.75)', marginTop: 4 } }, 'Cut out, style and send it to WhatsApp.'),
        h(TouchableOpacity, { activeOpacity: 0.85, accessibilityLabel: 'Create New Sticker', onPress: function() { go(nav); }, style: { marginTop: 16, backgroundColor: t.primary, borderRadius: 16, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' } },
          h(MaterialIcons, { name: 'auto-fix-high', size: 20, color: '#FFF' }),
          h(Text, { style: { color: '#FFF', fontWeight: '900', fontSize: 16, marginLeft: 8 } }, 'Create New Sticker'))),

      // Shortcuts
      h(View, { style: { flexDirection: 'row', marginTop: 14 } },
        tile('add-photo-alternate', t.purple, 'Photo', function() { go(nav, { action: 'pick', ts: Date.now() }); }),
        h(View, { style: { width: 10 } }),
        tile('photo-camera', t.pink || '#EC4899', 'Camera', function() { go(nav, { action: 'camera', ts: Date.now() }); }),
        h(View, { style: { width: 10 } }),
        tile('videocam', '#38BDF8', 'Video', function() { (nav.getParent ? nav.getParent() : nav).navigate('Animate', { tab: 'video', action: 'pickVideo', ts: Date.now() }); }),
        h(View, { style: { width: 10 } }),
        tile('movie-creation', t.green, 'Motion', function() { (nav.getParent ? nav.getParent() : nav).navigate('Animate', { tab: 'motion', ts: Date.now() }); })),

      // Rating reminder: from the 2nd visit, or as soon as they have made something. Hidden once rated.
      h(Rate.RateCard, { theme: t, madeSomething: packs.length > 0 }),

      // Packs (only when there is something to show)
      packs.length === 0 ? null : h(View, null,
        h(View, { style: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 22, marginBottom: 10 } },
          h(Text, { style: { color: t.textPrimary, fontSize: 16, fontWeight: '800' } }, 'Your packs'),
          h(TouchableOpacity, { onPress: function() { goTab(nav, 'Packs'); }, hitSlop: { top: 10, bottom: 10, left: 10, right: 10 } }, h(Text, { style: { color: t.primary, fontWeight: '700' } }, 'See all'))),
        h(ScrollView, { horizontal: true, showsHorizontalScrollIndicator: false },
          packs.map(function(p) {
            const ready = p.stickers.length >= 3;
            return h(TouchableOpacity, { key: p.identifier, activeOpacity: 0.85, onPress: function() { goTab(nav, 'Packs'); }, style: { width: 112, marginRight: 10, backgroundColor: t.card, borderRadius: 16, borderWidth: 1, borderColor: border, padding: 10 } },
              h(View, { style: { height: 68, borderRadius: 10, backgroundColor: '#2A2A40', alignItems: 'center', justifyContent: 'center' } },
                p.stickers[0] ? h(Image, { source: { uri: thumbUri(p, p.stickers[0]) }, style: { width: 58, height: 58 }, resizeMode: 'contain' }) : h(MaterialIcons, { name: 'image', size: 24, color: '#555' })),
              h(Text, { numberOfLines: 1, style: { color: t.textPrimary, fontWeight: '700', marginTop: 8, fontSize: 13 } }, p.name),
              h(View, { style: { flexDirection: 'row', alignItems: 'center', marginTop: 3 } },
                h(View, { style: { width: 6, height: 6, borderRadius: 3, backgroundColor: ready ? t.green : '#FBBF24', marginRight: 5 } }),
                h(Text, { style: { color: t.textSecondary, fontSize: 11 } }, p.stickers.length + '/30')));
          }))),

      // Pushes the ad area to the bottom of the page
      h(View, { style: { flex: 1, minHeight: 12 } }),
      t.Ads ? h(View, null, h(t.Ads.AdBanner), h(t.Ads.AdFreeCard, { theme: t, compact: true })) : null);
  };

  // ---- Library ---------------------------------------------------------------------------
  const LibraryScreen = function(props) {
    const nav = props.navigation;
    const insets = useSafeAreaInsets();
    const state = usePacks(nav);
    const all = [];
    state.packs.forEach(function(p) { p.stickers.forEach(function(s) { all.push({ pack: p, sticker: s }); }); });
    const gap = 10;
    const cell = Math.floor((Dimensions.get('window').width - 40 - gap * 2) / 3);

    return h(View, { style: { flex: 1, backgroundColor: t.background } }, h(ScrollView, { style: { flex: 1 }, contentContainerStyle: { paddingTop: insets.top + 14, paddingHorizontal: 20, paddingBottom: 28 } },
      h(Text, { style: { color: t.textPrimary, fontSize: 24, fontWeight: '900' } }, 'Library'),
      h(Text, { style: { color: t.textSecondary, marginTop: 2 } }, all.length + (all.length === 1 ? ' sticker' : ' stickers') + ' across ' + state.packs.length + (state.packs.length === 1 ? ' pack' : ' packs')),
      all.length === 0
        ? h(View, { style: { alignItems: 'center', marginTop: 60 } },
            iconBubble('photo-library', t.purple, 72),
            h(Text, { style: { color: t.textPrimary, fontSize: 18, fontWeight: '800', marginTop: 16 } }, 'No stickers yet'),
            h(Text, { style: { color: t.textSecondary, textAlign: 'center', marginTop: 6, marginHorizontal: 30 } }, 'Everything you make shows up here.'),
            h(TouchableOpacity, { onPress: function() { go(nav); }, style: { marginTop: 18, backgroundColor: t.primary, borderRadius: 14, paddingVertical: 13, paddingHorizontal: 22 } }, h(Text, { style: { color: '#FFF', fontWeight: '800' } }, 'Create a sticker')))
        : h(View, { style: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 18, marginRight: -gap } },
            all.map(function(it, i) {
              return h(TouchableOpacity, { key: it.pack.identifier + it.sticker.image_file, activeOpacity: 0.85, onPress: function() { goTab(nav, 'Packs'); }, style: { width: cell, height: cell, marginRight: gap, marginBottom: gap, borderRadius: 16, backgroundColor: t.card, borderWidth: 1, borderColor: border, alignItems: 'center', justifyContent: 'center' } },
                h(Image, { source: { uri: thumbUri(it.pack, it.sticker) }, style: { width: cell - 16, height: cell - 16 }, resizeMode: 'contain' }),
                h(Text, { style: { position: 'absolute', right: 6, bottom: 2, fontSize: 13 } }, it.sticker.emojis[0]));
            }))),
      t.Ads ? h(t.Ads.AdBanner, { collapsible: true }) : null);
  };

  // ---- Settings --------------------------------------------------------------------------
  const SettingsScreen = function(props) {
    const insets = useSafeAreaInsets();
    const filePicker = useFilePicker();
    const say = function(title, msg) { Alert.alert(title, msg); };
    const backupAll = async function() {
      try { await Packs.get().shareArchive(null); } catch (e) { say('Could not back up', e.message); }
    };
    const restore = async function() {
      try {
        const f = await filePicker.pickDocument({ type: '*/*' });
        if (f.cancelled) return;
        const made = await Packs.get().importArchive(f.uri);
        say('Restored', made.length + (made.length === 1 ? ' pack was' : ' packs were') + ' added. Find them in Packs.');
      } catch (e) { say('Could not restore', e.message); }
    };
    const action = function(icon, color, title, sub, onPress) {
      return h(TouchableOpacity, { onPress: onPress, activeOpacity: 0.8, style: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 } },
        iconBubble(icon, color, 38),
        h(View, { style: { flex: 1, marginLeft: 12 } }, h(Text, { style: { color: t.textPrimary, fontWeight: '700' } }, title), h(Text, { style: { color: t.textSecondary, fontSize: 12, marginTop: 2 } }, sub)),
        h(MaterialIcons, { name: 'chevron-right', size: 22, color: '#6B6B8A' }));
    };
    const row = function(icon, color, title, sub) {
      return h(View, { style: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 } },
        iconBubble(icon, color, 38),
        h(View, { style: { flex: 1, marginLeft: 12 } }, h(Text, { style: { color: t.textPrimary, fontWeight: '700' } }, title), h(Text, { style: { color: t.textSecondary, fontSize: 12, marginTop: 2 } }, sub)));
    };
    return h(View, { style: { flex: 1, backgroundColor: t.background } }, h(ScrollView, { style: { flex: 1 }, contentContainerStyle: { paddingTop: insets.top + 14, paddingHorizontal: 20, paddingBottom: 28 } },
      h(Text, { style: { color: t.textPrimary, fontSize: 24, fontWeight: '900', marginBottom: 16 } }, 'Settings'),
      t.Ads ? h(t.Ads.AdFreeCard, { theme: t }) : null,
      sectionTitle('Tips'),
      h(View, { style: { backgroundColor: t.card, borderRadius: 18, borderWidth: 1, borderColor: border, padding: 6 } },
        [['content-cut', t.purple, 'Remove background', 'One tap, on your phone. Photos never leave the device.'],
         ['border-style', t.primary, 'Add a sticker outline', 'A white edge makes cut-outs pop in any chat.'],
         ['movie-creation', t.green, 'Make it move', 'Open Animated for bounce, shake and spin, or turn a short video into a sticker.'],
         ['chat', '#25D366', 'Add to WhatsApp', 'Single stickers work too. They are added as a pack of 3.']].map(function(r, i) {
          return h(View, { key: i, style: { flexDirection: 'row', alignItems: 'center', padding: 12 } },
            iconBubble(r[0], r[1], 38),
            h(View, { style: { flex: 1, marginLeft: 12 } },
              h(Text, { style: { color: t.textPrimary, fontWeight: '700' } }, r[2]),
              h(Text, { style: { color: t.textSecondary, fontSize: 12, marginTop: 2 } }, r[3])));
        })),
      Rate.supported ? h(View, { style: { backgroundColor: t.card, borderRadius: 18, borderWidth: 1, borderColor: border, paddingHorizontal: 14, marginTop: 14 } },
        action('star', '#FBBF24', 'Rate Stickify', 'Enjoying it? A rating on Google Play helps a lot.', function() { Rate.rateOnStore(); })) : null,
      sectionTitle('Backup'),
      h(View, { style: { backgroundColor: t.card, borderRadius: 18, borderWidth: 1, borderColor: border, paddingHorizontal: 14 } },
        action('backup', t.primary, 'Back up all packs', 'Saves one .wastickers file. Send it to Drive or yourself.', backupAll),
        h(View, { style: { height: 1, backgroundColor: border } }),
        action('file-download', t.green, 'Restore from backup', 'Pick a .wastickers file. Packs are added, never overwritten.', restore)),
      sectionTitle('About'),
      h(View, { style: { backgroundColor: t.card, borderRadius: 18, borderWidth: 1, borderColor: border, paddingHorizontal: 14 } },
        row('chat', t.green, 'WhatsApp requirements', 'Stickers are 512×512 WebP under 100 KB. Packs need 3–30 stickers.'),
        h(View, { style: { height: 1, backgroundColor: border } }),
        row('face-retouching-natural', t.purple, 'Private by design', 'Background removal runs on your device.'),
        h(View, { style: { height: 1, backgroundColor: border } }),
        row('info-outline', t.textSecondary, 'Stickify' + (APP_VERSION ? ' ' + APP_VERSION : ''), 'Not affiliated with WhatsApp.'))),
      t.Ads ? h(t.Ads.AdBanner, { pinned: true }) : null);
  };

  return { HomeScreen: HomeScreen, LibraryScreen: LibraryScreen, SettingsScreen: SettingsScreen, iconBubble: iconBubble, border: border };
};
