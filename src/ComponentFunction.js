const React = require('react');
const { View, StatusBar } = require('react-native');
// Import the one icon set directly: the package index would bundle every icon font (~4 MB).
const MaterialIcons = require('@expo/vector-icons/MaterialIcons').default;
const { createBottomTabNavigator } = require('@react-navigation/bottom-tabs');
const { createStackNavigator } = require('@react-navigation/stack');
// Ads (banner, native, interstitial, app-open, rewarded ad-free time) live in ./ads; policy in ./adPolicy.
const Ads = require('./ads');

const h = React.createElement;

let APP_ICON;
try { APP_ICON = require('../assets/icon-small.png'); } catch (e) { APP_ICON = null; }

const PRIMARY = '#FF6B35';
const TAB_ICONS = { Home: 'home', Library: 'photo-library', Packs: 'collections-bookmark', Settings: 'settings' };

// Builds the navigation tree. Called once (App memoises it) so screen state is not reset on re-render.
const ComponentFunction = function() {
  const Tab = createBottomTabNavigator();
  const Stack = createStackNavigator();

  // One theme object shared by every screen file.
  const theme = {
    primary: PRIMARY, card: '#1A1A2E', background: '#0D0D1A', textPrimary: '#FFFFFF',
    textSecondary: '#9CA3AF', purple: '#7C3AED', green: '#10B981', pink: '#EC4899',
    border: '#262642', icon: APP_ICON, Ads: Ads
  };
  const screens = require('./screens')(theme);
  const home = require('./homeScreens')(theme);
  const AnimateScreen = require('./animateScreen')(theme, screens.ui).AnimateScreen;

  const TabNavigator = function() {
    return h(Tab.Navigator, {
      screenOptions: function(o) {
        return {
          headerShown: false,
          tabBarActiveTintColor: PRIMARY,
          tabBarInactiveTintColor: '#6B6B8A',
          tabBarStyle: { backgroundColor: '#12121F', borderTopColor: '#262642' },
          tabBarLabelStyle: { fontSize: 11, fontWeight: '700' },
          tabBarIcon: function(p) { return h(MaterialIcons, { name: TAB_ICONS[o.route.name], size: 24, color: p.color }); }
        };
      }
    },
      h(Tab.Screen, { name: 'Home', component: home.HomeScreen }),
      h(Tab.Screen, { name: 'Library', component: home.LibraryScreen }),
      h(Tab.Screen, { name: 'Packs', component: screens.PacksScreen }),
      h(Tab.Screen, { name: 'Settings', component: home.SettingsScreen }));
  };

  const MainNavigator = function() {
    return h(Stack.Navigator, { screenOptions: { headerShown: false } },
      h(Stack.Screen, { name: 'Main', component: TabNavigator }),
      h(Stack.Screen, { name: 'Studio', component: screens.StudioScreen }),
      h(Stack.Screen, { name: 'Animate', component: AnimateScreen }));
  };

  return h(View, { style: { flex: 1 } }, h(StatusBar, { barStyle: 'light-content', translucent: true }), h(MainNavigator));
};

module.exports = ComponentFunction;
