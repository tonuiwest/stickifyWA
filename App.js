import React from 'react';
import { MobileAds } from 'react-native-google-mobile-ads';
import { NavigationContainer } from '@react-navigation/native';
const ComponentFunction = require('./src/ComponentFunction');

export default function App() {
  try { MobileAds().initialize(); } catch (e) {}
  const AppComponent = ComponentFunction();
  return (
    React.createElement(NavigationContainer, null, AppComponent)
  );
}
