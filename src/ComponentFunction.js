const React = require('react');
const { useState, useEffect, useContext, useMemo, useCallback, useRef } = React;
const { View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput, Modal, Alert, Platform, StatusBar, ActivityIndicator, FlatList, Dimensions, Image, KeyboardAvoidingView } = require('react-native');
const { MaterialIcons, MaterialCommunityIcons, Ionicons, FontAwesome } = require('@expo/vector-icons');
const { createBottomTabNavigator } = require('@react-navigation/bottom-tabs');
const { createStackNavigator } = require('@react-navigation/stack');
const { useSafeAreaInsets } = require('react-native-safe-area-context');
const { useQuery, useMutation, useCamera, useShare, useFilePicker } = require('./platform-hooks');
let captureRef = null;
try { captureRef = require('react-native-view-shot').captureRef; } catch (e) { captureRef = null; }
// Safe require for Google Mobile Ads with sensible fallbacks to avoid render crashes when module is missing
let GoogleMobileAds = null;
try { GoogleMobileAds = require('react-native-google-mobile-ads'); } catch (e) { GoogleMobileAds = null; }
const BannerAd = GoogleMobileAds && GoogleMobileAds.BannerAd ? GoogleMobileAds.BannerAd : function NoopBanner() { return null; };
const BannerAdSize = (GoogleMobileAds && GoogleMobileAds.BannerAdSize) ? GoogleMobileAds.BannerAdSize : { ANCHORED_ADAPTIVE_BANNER: 'SMART_BANNER' };
const TestIds = (GoogleMobileAds && GoogleMobileAds.TestIds) ? GoogleMobileAds.TestIds : { BANNER: 'ca-app-pub-3940256099942544/6300978111', REWARDED: 'ca-app-pub-3940256099942544/5224354917' };
const MobileAds = (GoogleMobileAds && GoogleMobileAds.MobileAds) ? GoogleMobileAds.MobileAds : function() { return { setRequestConfiguration: function() {}, initialize: function() { return Promise.resolve(); } }; };
const InterstitialAd = GoogleMobileAds && GoogleMobileAds.InterstitialAd ? GoogleMobileAds.InterstitialAd : null;
const RewardedAd = GoogleMobileAds && GoogleMobileAds.RewardedAd ? GoogleMobileAds.RewardedAd : null;
const AdEventType = (GoogleMobileAds && GoogleMobileAds.AdEventType) ? GoogleMobileAds.AdEventType : { LOADED: 'loaded' };

// MobileAds initialized in App.js
// Safe require for WhatsApp stickers native module — provide graceful fallback when missing
let RNWhatsAppStickers = null;
try { RNWhatsAppStickers = require('react-native-whatsapp-stickers'); } catch (e) {
  RNWhatsAppStickers = {
    isWhatsAppAvailable: function() { return Promise.resolve(false); },
    send: function() { return Promise.reject(new Error('react-native-whatsapp-stickers not installed')); }
  };
}

// AdMob unit IDs (from user request)
const ADMOB_APP_ID = 'ca-app-pub-7561161015961675~5014464620';
const ADMOB_BANNER_ID = 'ca-app-pub-7561161015961675/2388301289';
const ADMOB_INTERSTITIAL_ID = 'ca-app-pub-7561161015961675/6144090769';
const ADMOB_REWARD_ID = 'ca-app-pub-7561161015961675/4934950874';

// Reference to app icon in assets
let APP_ICON;
try { APP_ICON = require('../assets/icon.png'); } catch (e) { APP_ICON = null; }

const ComponentFunction = function() {
  // theme and constants (kept as in original)
  const primaryColor = '#FF6B35';
  const accentColor = '#FFD166';
  const backgroundColor = '#0D0D1A';
  const cardColor = '#1A1A2E';
  const cardColorAlt = '#16213E';
  const textPrimary = '#FFFFFF';
  const textSecondary = '#9CA3AF';
  const purpleAccent = '#7C3AED';
  const pinkAccent = '#EC4899';
  const greenAccent = '#10B981';
  var TAB_MENU_HEIGHT = Platform.OS === 'web' ? 56 : 49;
  var SCROLL_EXTRA_PADDING = 16;
  var WEB_TAB_MENU_PADDING = 90;
  var FAB_SPACING = 16;
  var HEADER_HEIGHT = 60;
  var { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

  // navigation
  var Tab = createBottomTabNavigator();
  var Stack = createStackNavigator();

  const ThemeContext = React.createContext({ theme: {} });
  var ThemeProvider = function(props) { return React.createElement(ThemeContext.Provider, { value: { theme: {} } }, props.children); };
  var useTheme = function() { return useContext(ThemeContext); };

  var EFFECTS = [
    { id: 'none', label: 'Original', color: null, opacity: 0, icon: 'image' },
    { id: 'vivid', label: 'Vivid', color: '#FF6B35', opacity: 0.18, icon: 'wb-sunny' }
  ];
  var BG_OPTIONS = [ { id: 'transparent', label: 'None', color: 'transparent', border: '#444' }, { id: 'white', label: 'White', color: '#FFFFFF', border: '#DDD' } ];
  var FRAMES = [ { id: 'none', label: 'No Frame', borderColor: null, borderWidth: 0 } ];
  var TEXT_COLORS = ['#FFFFFF', '#000000', '#FF6B35'];

  // StickerCanvas (simplified)
  var StickerCanvas = function(props) {
    var uri = props.uri;
    var size = props.size || 180;
    return React.createElement(View, { style: { width: size, height: size, alignItems: 'center', justifyContent: 'center', backgroundColor: '#222', borderRadius: 12 } },
      uri ? React.createElement(Image, { source: { uri: uri }, style: { width: size - 8, height: size - 8, borderRadius: 10 } }) : React.createElement(View, { style: { alignItems: 'center' } }, React.createElement(MaterialIcons, { name: 'image', size: 36, color: '#666' }), React.createElement(Text, { style: { color: textSecondary, marginTop: 6 } }, 'No image'))
    );
  };

  // Hooks & state
  var useStudioState = function(route) {
    var params = route && route.params ? route.params : {};
    var imageState = useState(null);
    var image = imageState[0];
    var setImage = imageState[1];
    var effectState = useState(EFFECTS[0]);
    var selectedEffect = effectState[0];
    var setSelectedEffect = effectState[1];
    var bgState = useState(BG_OPTIONS[0]);
    var selectedBg = bgState[0];
    var setSelectedBg = bgState[1];
    var frameState = useState(FRAMES[0]);
    var selectedFrame = frameState[0];
    var setSelectedFrame = frameState[1];
    var textState = useState('');
    var stickerText = textState[0];
    var setStickerText = textState[1];
    var textColorState = useState('#FFFFFF');
    var textColor = textColorState[0];
    var setTextColor = textColorState[1];
    var activeTabState = useState('effects');
    var activeTab = activeTabState[0];
    var setActiveTab = activeTabState[1];
    var savingState = useState(false);
    var saving = savingState[0];
    var setSaving = savingState[1];
    var showSaveModalState = useState(false);
    var showSaveModal = showSaveModalState[0];
    var setShowSaveModal = showSaveModalState[1];
    var stickerNameState = useState('My Sticker');
    var stickerName = stickerNameState[0];
    var setStickerName = stickerNameState[1];
    var selectedPackIdState = useState(params.packId || null);
    var selectedPackId = selectedPackIdState[0];
    var setSelectedPackId = selectedPackIdState[1];
    var cropShapeState = useState('rect');
    var cropShape = cropShapeState[0];
    var setCropShape = cropShapeState[1];
    return {
      image, setImage, selectedEffect, setSelectedEffect,
      selectedBg, setSelectedBg, selectedFrame, setSelectedFrame,
      stickerText, setStickerText, textColor, setTextColor,
      activeTab, setActiveTab, saving, setSaving,
      showSaveModal, setShowSaveModal, stickerName, setStickerName,
      selectedPackId, setSelectedPackId
      , cropShape, setCropShape
    };
  };

  var SaveStickerModal = function(props) {
    var visible = props.visible; var onClose = props.onClose; var onSave = props.onSave; var stickerName = props.stickerName; var setStickerName = props.setStickerName; var packs = props.packs || []; var selectedPackId = props.selectedPackId; var setSelectedPackId = props.setSelectedPackId; var saving = props.saving;
    return React.createElement(Modal, { visible: visible, animationType: 'slide', transparent: true, onRequestClose: onClose },
      React.createElement(View, { style: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.7)' } },
        React.createElement(View, { style: { backgroundColor: cardColor, padding: 24 } },
          React.createElement(Text, { style: { color: textPrimary, fontSize: 20 } }, 'Save Sticker'),
          React.createElement(TextInput, { value: stickerName, onChangeText: setStickerName, placeholder: 'Sticker name', placeholderTextColor: '#666', style: { backgroundColor: backgroundColor, color: textPrimary, padding: 12, borderRadius: 10 } }),
          React.createElement(TouchableOpacity, { onPress: onSave, style: { marginTop: 12, backgroundColor: primaryColor, padding: 12, borderRadius: 10 }, disabled: saving }, saving ? React.createElement(ActivityIndicator, { color: '#FFF' }) : React.createElement(Text, { style: { color: '#FFF', textAlign: 'center' } }, 'Save'))
        )
      )
    );
  };

  var StudioScreen = function(props) {
    var navigation = props.navigation; var route = props.route;
    var insets = { top: 24, bottom: 12 };
    var state = useStudioState(route);
    var cameraHook = useCamera();
    var pickImage = cameraHook.pickImage;
    var canvasRef = useRef(null);
    var filePickerHook = useFilePicker();
    var pickDocument = filePickerHook.pickDocument;
    var insertSticker = useMutation('stickers');
    var insertMutate = insertSticker.mutate;

      useEffect(function() {
        // configure test device IDs for google-mobile-ads
        try { MobileAds().setRequestConfiguration({ testDeviceIdentifiers: ['EMULATOR'] }); } catch (e) {}
      }, []);

    var handlePickGallery = function() {
      pickImage({ allowsEditing: true, cropShape: state.cropShape }).then(function(res) {
        try {
          if (res && res.cancelled !== true) {
            var uri = res.uri || (res.assets && res.assets[0] && res.assets[0].uri) || null;
            if (uri) state.setImage(uri);
          }
        } catch (e) { }
      }).catch(function(err) {
        try {
          var msg = err && err.message ? err.message : String(err);
          Platform.OS === 'web' ? window.alert('Image picker error: ' + msg) : Alert.alert('Image Picker Error', msg);
        } catch (e) {}
      });
    };
    var packsQuery = useQuery('sticker_packs');
    var handleSaveSticker = async function() {
      if (!state.image) {
        Platform.OS === 'web' ? window.alert('Please add a photo first') : Alert.alert('No Photo', 'Please add a photo first');
        return;
      }
      state.setSaving(true);
      
      // First save to your DB
      var newSticker = {
        id: 'sticker-' + Date.now(),
        name: state.stickerName || 'My Sticker',
        uri: state.image,
        pack_id: state.selectedPackId || '1',
        effect_id: state.selectedEffect.id,
        effect_color: state.selectedEffect.color || '',
        effect_opacity: String(state.selectedEffect.opacity || 0),
        bg_color: state.selectedBg.color,
        bg_id: state.selectedBg.id,
        frame_id: state.selectedFrame.id,
        frame_color: state.selectedFrame.borderColor || '',
        frame_width: String(state.selectedFrame.borderWidth || 0),
        text_overlay: state.stickerText || '',
        text_color: state.textColor,
        created_at: Date.now()
      };
      
      // if a non-rect crop is requested, try to capture the masked view to produce a PNG with transparent background
      if (state.cropShape && state.cropShape !== 'rect' && captureRef && canvasRef && canvasRef.current) {
        try {
          var shot = await captureRef(canvasRef.current, { format: 'png', quality: 1, result: 'tmpfile' });
          if (shot) newSticker.uri = shot;
        } catch (e) { /* ignore capture failure and use original image */ }
      }

      insertMutate(newSticker).then(function() {
        // After saving to DB, let the user choose whether to save locally or add to WhatsApp
        var packId = state.selectedPackId || ('pack-' + Date.now());

        var saveLocally = function() {
          try {
            var FileSystem = null;
            try { FileSystem = require('expo-file-system'); } catch (e) { FileSystem = null; }
            if (!FileSystem) {
              state.setSaving(false);
              var msg = 'Saving locally requires expo-file-system. Install it to enable local saves.';
              Platform.OS === 'web' ? window.alert(msg) : Alert.alert('Missing Dependency', msg);
              return;
            }
            (async function() {
              try {
                var baseDir = FileSystem.documentDirectory + 'stickify_saved/';
                try { await FileSystem.makeDirectoryAsync(baseDir, { intermediates: true }); } catch (e) {}
                var dest = baseDir + 'sticker_' + Date.now() + '.png';
                try {
                  await FileSystem.copyAsync({ from: state.image, to: dest });
                } catch (e) {
                  // fallback: try download
                  try { await FileSystem.downloadAsync(state.image, dest); } catch (er) { throw er; }
                }
                state.setSaving(false);
                state.setShowSaveModal(false);
                Platform.OS === 'web' ? window.alert('Saved locally: ' + dest) : Alert.alert('Saved', 'Sticker saved locally');
              } catch (e) {
                state.setSaving(false);
                Platform.OS === 'web' ? window.alert('Failed saving locally: ' + (e && e.message ? e.message : e)) : Alert.alert('Error', 'Failed saving locally');
              }
            })();
          } catch (e) {
            state.setSaving(false);
            Platform.OS === 'web' ? window.alert('Failed saving locally') : Alert.alert('Error', 'Failed saving locally');
          }
        };

        var shareImage = function() {
          try {
            var RNShare = require('react-native').Share;
            (async function() {
              try {
                if (!state.image) throw new Error('No image to share');
                // Share the image URI
                await RNShare.share({ url: state.image, message: state.stickerName || 'My sticker' });
                state.setSaving(false);
                state.setShowSaveModal(false);
              } catch (e) {
                state.setSaving(false);
                var m = e && e.message ? e.message : 'Failed to share image';
                Platform.OS === 'web' ? window.alert(m) : Alert.alert('Error', m);
              }
            })();
          } catch (e) {
            state.setSaving(false);
            Platform.OS === 'web' ? window.alert('Sharing not available') : Alert.alert('Error', 'Sharing not available');
          }
        };

        // Prompt user for action
        try {
          var buttons = [
            { text: 'Save Locally', onPress: saveLocally },
            { text: 'Share', onPress: shareImage },
            { text: 'Cancel', style: 'cancel', onPress: function() { state.setSaving(false); } }
          ];
          Platform.OS === 'web' ? (function(){ if (confirm('Save locally? OK = Save locally, Cancel = Share')) { saveLocally(); } else { shareImage(); } })() : Alert.alert('Save Sticker', 'Choose how to save your sticker', buttons, { cancelable: true });
        } catch (e) {
          state.setSaving(false);
        }
      }).catch(function(err) {
        state.setSaving(false);
        Platform.OS === 'web' ? window.alert('Error saving: ' + (err && err.message ? err.message : err)) : Alert.alert('Error', err && err.message ? err.message : 'Save failed');
      });
    };

    return React.createElement(View, { style: { flex: 1, backgroundColor: backgroundColor } },
      React.createElement(View, { style: { height: HEADER_HEIGHT, backgroundColor: cardColor, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 } },
        APP_ICON ? React.createElement(Image, { source: APP_ICON, style: { width: 36, height: 36, borderRadius: 8, marginRight: 8 } }) : null,
        React.createElement(Text, { style: { color: textPrimary, fontSize: 18, fontWeight: 'bold' } }, 'Sticker Studio')
      ),
      React.createElement(ScrollView, { contentContainerStyle: { padding: 16, alignItems: 'center' } },
        React.createElement(View, { style: { alignItems: 'center', justifyContent: 'center' } },
          React.createElement(View, { collapsable: false, ref: canvasRef, style: { width: 220, height: 220, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', backgroundColor: state.selectedBg && state.selectedBg.color ? state.selectedBg.color : 'transparent', borderRadius: state.cropShape === 'circle' ? 110 : state.cropShape === 'rounded' ? 24 : state.cropShape === 'oval' ? 110 : 0 } },
            state.image ? React.createElement(Image, { source: { uri: state.image }, style: { width: 220, height: 220 } }) : React.createElement(View, { style: { alignItems: 'center' } }, React.createElement(MaterialIcons, { name: 'image', size: 36, color: '#666' }), React.createElement(Text, { style: { color: textSecondary, marginTop: 6 } }, 'No image'))
          )
        ),
        React.createElement(View, { style: { marginTop: 12 } },
          React.createElement(View, { style: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 } },
            React.createElement(Text, { style: { color: textSecondary, marginRight: 8 } }, 'Crop:'),
            ['rect','circle','rounded','oval'].map(function(s) {
              return React.createElement(TouchableOpacity, { key: s, onPress: function() { state.setCropShape(s); }, style: { padding: 8, borderRadius: 8, marginRight: 8, backgroundColor: state.cropShape === s ? primaryColor : cardColor } }, React.createElement(Text, { style: { color: state.cropShape === s ? '#FFF' : textSecondary } }, s));
            })
          ),
          React.createElement(View, { style: { flexDirection: 'row', marginTop: 8 } },
            React.createElement(TouchableOpacity, { onPress: function() { state.setSelectedBg(BG_OPTIONS[0]); }, style: { padding: 8, borderRadius: 8, marginRight: 8, backgroundColor: state.selectedBg && state.selectedBg.id === 'transparent' ? primaryColor : cardColor } }, React.createElement(Text, { style: { color: state.selectedBg && state.selectedBg.id === 'transparent' ? '#FFF' : textSecondary } }, 'Transparent BG')),
            React.createElement(TouchableOpacity, { onPress: function() { state.setSelectedBg(BG_OPTIONS[1]); }, style: { padding: 8, borderRadius: 8, marginRight: 8, backgroundColor: state.selectedBg && state.selectedBg.id === 'white' ? primaryColor : cardColor } }, React.createElement(Text, { style: { color: state.selectedBg && state.selectedBg.id === 'white' ? '#FFF' : textSecondary } }, 'White BG'))
          ),
          state.image ? React.createElement(View, { style: { flexDirection: 'row' } },
            React.createElement(TouchableOpacity, { onPress: function() { state.setImage(null); }, style: { backgroundColor: '#2D2D4E', padding: 12, borderRadius: 10 } }, React.createElement(Text, { style: { color: textSecondary } }, 'Replace Image')),
            React.createElement(TouchableOpacity, { onPress: function() { state.setShowSaveModal(true); }, style: { backgroundColor: purpleAccent, padding: 12, borderRadius: 10, marginLeft: 8 } }, React.createElement(Text, { style: { color: '#FFF' } }, 'Save'))
          ) : React.createElement(View, { style: { flexDirection: 'row' } }, React.createElement(TouchableOpacity, { onPress: function() { handlePickGallery(); }, style: { backgroundColor: primaryColor, padding: 12, borderRadius: 10 } }, React.createElement(Text, { style: { color: '#FFF' } }, 'Pick Image')))
        ),
      ),
      React.createElement(SaveStickerModal, { visible: state.showSaveModal, onClose: function() { state.setShowSaveModal(false); }, onSave: handleSaveSticker, stickerName: state.stickerName, setStickerName: state.setStickerName, saving: state.saving })
    );
  };

  var StickerDetailModal = function(props) {
    var visible = props.visible; var sticker = props.sticker; var onClose = props.onClose; var onDelete = props.onDelete;
    var shareHook = useShare();
    var share = shareHook.share;
    var handleShare = function() {
      try {
        var rewarded = RewardedAd.createForAdRequest(__DEV__ ? TestIds.REWARDED : ADMOB_REWARD_ID);
        rewarded.load();
        var unsubscribe = rewarded.addAdEventListener(AdEventType.LOADED, function() { try { rewarded.show(); } catch (e) {} if (unsubscribe) unsubscribe(); });
      } catch (e) {}
      share({ message: 'Check my sticker!' });
    };
    if (!sticker) return null;
    return React.createElement(Modal, { visible: visible, transparent: true, onRequestClose: onClose }, React.createElement(View, { style: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.8)' } }, React.createElement(View, { style: { backgroundColor: cardColor, padding: 20, borderRadius: 12, width: SCREEN_WIDTH - 48 } }, React.createElement(StickerCanvas, { uri: sticker.uri, size: 220 }), React.createElement(View, { style: { flexDirection: 'row', marginTop: 12 } }, React.createElement(TouchableOpacity, { onPress: handleShare, style: { backgroundColor: primaryColor, padding: 12, borderRadius: 10, flex: 1, marginRight: 8 } }, React.createElement(Text, { style: { color: '#FFF', textAlign: 'center' } }, 'Share')), React.createElement(TouchableOpacity, { onPress: onDelete, style: { backgroundColor: '#2D2D4E', padding: 12, borderRadius: 10 } }, React.createElement(Text, { style: { color: textSecondary } }, 'Delete')) ), React.createElement(TouchableOpacity, { onPress: onClose, style: { marginTop: 12, alignItems: 'center' } }, React.createElement(Text, { style: { color: textSecondary } }, 'Close')) )) );
  };

  var HomeScreen = function(props) {
    var navigation = props.navigation;
    var packsQuery = useQuery('sticker_packs');
    var packs = (packsQuery.data && packsQuery.data.length > 0) ? packsQuery.data : [];
    return React.createElement(ScrollView, { contentContainerStyle: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 20 }, keyboardShouldPersistTaps: 'always', style: { backgroundColor: backgroundColor } },
      React.createElement(View, { style: { width: '100%', maxWidth: 720, backgroundColor: cardColor, padding: 20, borderRadius: 12, alignItems: 'center' } },
        APP_ICON ? React.createElement(Image, { source: APP_ICON, style: { width: 56, height: 56, borderRadius: 12, marginBottom: 8 } }) : null,
        React.createElement(Text, { style: { color: textSecondary } }, 'Welcome to'),
        React.createElement(Text, { style: { color: textPrimary, fontSize: 30, fontWeight: '900', textAlign: 'center' } }, React.createElement(Text, { style: { color: primaryColor } }, 'Stick'), 'ify'),
        React.createElement(TouchableOpacity, { accessible: true, accessibilityLabel: 'Create New Sticker', onPress: function() { try { var parentNav = navigation && navigation.getParent ? navigation.getParent() : null; if (parentNav && parentNav.navigate) { parentNav.navigate('Studio'); } else if (navigation && navigation.navigate) { navigation.navigate('Studio'); } } catch (e) { try { navigation.navigate('Studio'); } catch (er) {} } }, style: { marginTop: 20, backgroundColor: primaryColor, padding: 16, borderRadius: 16, width: '100%' } }, React.createElement(Text, { style: { color: '#FFF', textAlign: 'center', fontWeight: '900' } }, 'Create New Sticker'))
      ),
      React.createElement(View, { style: { height: 60, marginTop: 12, alignItems: 'center', justifyContent: 'center', width: '100%' } }, React.createElement(BannerAd, { unitId: (__DEV__ ? TestIds.BANNER : ADMOB_BANNER_ID), size: BannerAdSize.ANCHORED_ADAPTIVE_BANNER, onAdFailedToLoad: function(err) { console.log('Ad error', err); } }))
    );
  };

  var LibraryScreen = function(props) { return React.createElement(View, { style: { flex: 1, backgroundColor: backgroundColor } }, React.createElement(Text, null, 'Library')); };
  var PacksScreen = function(props) { return React.createElement(View, { style: { flex: 1, backgroundColor: backgroundColor, padding: 16 } }, React.createElement(Text, { style: { color: textPrimary, fontSize: 18, fontWeight: '800' } }, 'Packs'), React.createElement(BannerAd, { unitId: (__DEV__ ? TestIds.BANNER : ADMOB_BANNER_ID), size: BannerAdSize.ANCHORED_ADAPTIVE_BANNER, onAdFailedToLoad: function(err) { console.log('Ad error', err); } })); };
  var SettingsScreen = function(props) { return React.createElement(View, { style: { flex: 1, backgroundColor: backgroundColor } }, React.createElement(Text, { style: { color: textPrimary } }, 'Settings')); };

  var TabNavigator = function() {
    var insets = { top: 20, bottom: 12 };
    return React.createElement(View, { style: { flex: 1 } }, React.createElement(Tab.Navigator, { screenOptions: { headerShown: false } }, React.createElement(Tab.Screen, { name: 'Home', component: HomeScreen }), React.createElement(Tab.Screen, { name: 'Library', component: LibraryScreen }), React.createElement(Tab.Screen, { name: 'Packs', component: PacksScreen }), React.createElement(Tab.Screen, { name: 'Settings', component: SettingsScreen })));
  };

  var MainNavigator = function() {
    return React.createElement(Stack.Navigator, { screenOptions: { headerShown: false } }, React.createElement(Stack.Screen, { name: 'Main', component: TabNavigator }), React.createElement(Stack.Screen, { name: 'Studio', component: StudioScreen }));
  };

  const styles = StyleSheet.create({});

  return React.createElement(ThemeProvider, null, React.createElement(View, { style: { flex: 1 } }, React.createElement(StatusBar, { barStyle: 'light-content', backgroundColor: backgroundColor }), React.createElement(MainNavigator)));
};

module.exports = ComponentFunction;
