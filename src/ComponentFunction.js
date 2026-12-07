const React = require('react');
const { useState, useEffect, useContext, useMemo, useCallback, useRef } = React;
const { View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput, Modal, Alert, Platform, StatusBar, ActivityIndicator, FlatList, Dimensions, Image, KeyboardAvoidingView } = require('react-native');
// Import the one icon set directly: the package index would bundle every icon font (~4 MB).
const MaterialIcons = require('@expo/vector-icons/MaterialIcons').default;
const { createBottomTabNavigator } = require('@react-navigation/bottom-tabs');
const { createStackNavigator } = require('@react-navigation/stack');
const { useSafeAreaInsets } = require('react-native-safe-area-context');
const { useQuery, useMutation, useCamera, useShare, useFilePicker } = require('./platform-hooks');
let captureRef = null;
try { captureRef = require('react-native-view-shot').captureRef; } catch (e) { captureRef = null; }
// Ads (banner, native, interstitial, app-open, rewarded ad-free time) live in ./ads; policy in ./adPolicy.
const Ads = require('./ads');

// Reference to app icon in assets
let APP_ICON;
try { APP_ICON = require('../assets/icon-small.png'); } catch (e) { APP_ICON = null; }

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

  // One theme object shared by every screen file.
  var tTheme = {
    primary: primaryColor, card: cardColor, background: backgroundColor, textPrimary: textPrimary,
    textSecondary: textSecondary, purple: purpleAccent, green: greenAccent, pink: pinkAccent,
    border: "#262642", icon: APP_ICON, Ads: Ads
  };
  var adTheme = tTheme;
  var screens = require("./screens")(tTheme);
  var home = require("./homeScreens")(tTheme);
  var AnimateScreen = require("./animateScreen")(tTheme, screens.ui).AnimateScreen;
  var StudioScreen = screens.StudioScreen;
  var PacksScreen = screens.PacksScreen;

  var StickerDetailModal = function(props) {
    var visible = props.visible; var sticker = props.sticker; var onClose = props.onClose; var onDelete = props.onDelete;
    var shareHook = useShare();
    var share = shareHook.share;
    var handleShare = function() {
      share({ message: 'Check my sticker!' });
    };
    if (!sticker) return null;
    return React.createElement(Modal, { visible: visible, transparent: true, onRequestClose: onClose }, React.createElement(View, { style: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.8)' } }, React.createElement(View, { style: { backgroundColor: cardColor, padding: 20, borderRadius: 12, width: SCREEN_WIDTH - 48 } }, React.createElement(StickerCanvas, { uri: sticker.uri, size: 220 }), React.createElement(View, { style: { flexDirection: 'row', marginTop: 12 } }, React.createElement(TouchableOpacity, { onPress: handleShare, style: { backgroundColor: primaryColor, padding: 12, borderRadius: 10, flex: 1, marginRight: 8 } }, React.createElement(Text, { style: { color: '#FFF', textAlign: 'center' } }, 'Share')), React.createElement(TouchableOpacity, { onPress: onDelete, style: { backgroundColor: '#2D2D4E', padding: 12, borderRadius: 10 } }, React.createElement(Text, { style: { color: textSecondary } }, 'Delete')) ), React.createElement(TouchableOpacity, { onPress: onClose, style: { marginTop: 12, alignItems: 'center' } }, React.createElement(Text, { style: { color: textSecondary } }, 'Close')) )) );
  };

  var HomeScreen = home.HomeScreen;
  var LibraryScreen = home.LibraryScreen;
  var SettingsScreen = home.SettingsScreen;

  var TAB_ICONS = { Home: "home", Library: "photo-library", Packs: "collections-bookmark", Settings: "settings" };
  var TabNavigator = function() {
    return React.createElement(Tab.Navigator, {
      screenOptions: function(o) {
        return {
          headerShown: false,
          tabBarActiveTintColor: primaryColor,
          tabBarInactiveTintColor: "#6B6B8A",
          tabBarStyle: { backgroundColor: "#12121F", borderTopColor: "#262642" },
          tabBarLabelStyle: { fontSize: 11, fontWeight: "700" },
          tabBarIcon: function(p) { return React.createElement(MaterialIcons, { name: TAB_ICONS[o.route.name], size: 24, color: p.color }); }
        };
      }
    },
      React.createElement(Tab.Screen, { name: "Home", component: HomeScreen }),
      React.createElement(Tab.Screen, { name: "Library", component: LibraryScreen }),
      React.createElement(Tab.Screen, { name: "Packs", component: PacksScreen }),
      React.createElement(Tab.Screen, { name: "Settings", component: SettingsScreen }));
  };

  var MainNavigator = function() {
    return React.createElement(Stack.Navigator, { screenOptions: { headerShown: false } }, React.createElement(Stack.Screen, { name: 'Main', component: TabNavigator }), React.createElement(Stack.Screen, { name: 'Studio', component: StudioScreen }), React.createElement(Stack.Screen, { name: 'Animate', component: AnimateScreen }));
  };

  const styles = StyleSheet.create({});

  return React.createElement(ThemeProvider, null, React.createElement(View, { style: { flex: 1 } }, React.createElement(StatusBar, { barStyle: 'light-content', translucent: true }), React.createElement(MainNavigator)));
};

module.exports = ComponentFunction;
