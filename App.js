import React, { useEffect, useMemo } from "react";
import { AppState } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { NavigationContainer, DarkTheme, createNavigationContainerRef } from "@react-navigation/native";
const ComponentFunction = require("./src/ComponentFunction");
const Ads = require("./src/ads");
const Wa = require("./modules/wa-stickers");

// Dark navigation theme so screen transitions never flash white.
const navTheme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: "#0D0D1A", card: "#12121F", border: "#262642", primary: "#FF6B35", text: "#FFFFFF" }
};

const navRef = createNavigationContainerRef();

// A photo sent to Stickify from another app's share sheet (Android) opens straight in the Studio.
// Only asked for once navigation is ready, so a cold start cannot consume and drop the image.
async function openSharedImage() {
  try {
    if (!navRef.isReady()) return;
    const uri = await Wa.getSharedImage();
    if (uri) navRef.navigate("Studio", { imageUri: uri, ts: Date.now() });
  } catch (e) { /* no shared image */ }
}

export default function App() {
  // Consent (EU/UK) -> SDK init -> preload. Never blocks rendering; the app works without ads.
  useEffect(() => { Ads.initAds().catch(() => {}); }, []);
  // Fetch the background-removal model early so the first cut-out works straight away.
  useEffect(() => { Wa.prepareBackgroundRemoval().catch(() => {}); }, []);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") openSharedImage(); });
    return () => sub.remove();
  }, []);
  // ComponentFunction builds the screen components; build them once so state is not reset on re-render.
  const AppComponent = useMemo(() => ComponentFunction(), []);
  return React.createElement(GestureHandlerRootView, { style: { flex: 1, backgroundColor: "#0D0D1A" } },
    React.createElement(SafeAreaProvider, null,
      React.createElement(NavigationContainer, { theme: navTheme, ref: navRef, onReady: openSharedImage }, AppComponent)));
}
