import React, { useEffect, useMemo } from "react";
import { AppState, View, Text, TouchableOpacity } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { NavigationContainer, DarkTheme, createNavigationContainerRef } from "@react-navigation/native";
const ComponentFunction = require("./src/ComponentFunction");
const Ads = require("./src/ads");
const Rate = require("./src/rate");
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

// Last line of defence: in a release build an uncaught render error closes the app ("keeps stopping").
// Catch it, show a recovery screen, and let the user try again instead.
class CrashGuard extends React.Component {
  constructor(props) { super(props); this.state = { failed: false }; }
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error) { try { console.error("Stickify UI error", error); } catch (e) {} }
  render() {
    if (!this.state.failed) return this.props.children;
    const self = this;
    return React.createElement(View, { style: { flex: 1, backgroundColor: "#0D0D1A", alignItems: "center", justifyContent: "center", padding: 32 } },
      React.createElement(Text, { style: { color: "#FFFFFF", fontSize: 20, fontWeight: "800", textAlign: "center" } }, "Something went wrong"),
      React.createElement(Text, { style: { color: "#9CA3AF", marginTop: 8, textAlign: "center" } }, "Your stickers and packs are safe."),
      React.createElement(TouchableOpacity, { onPress: function() { self.setState({ failed: false }); }, style: { marginTop: 20, backgroundColor: "#FF6B35", borderRadius: 14, paddingVertical: 13, paddingHorizontal: 26 } },
        React.createElement(Text, { style: { color: "#FFFFFF", fontWeight: "800" } }, "Try again")));
  }
}

export default function App() {
  return React.createElement(CrashGuard, null, React.createElement(AppContent));
}

function AppContent() {
  // Consent (EU/UK) -> SDK init -> preload. Never blocks rendering; the app works without ads.
  useEffect(() => { Ads.initAds().catch(() => {}); }, []);
  // Count this visit for the rating reminder.
  useEffect(() => { Rate.recordLaunch(); }, []);
  // Fetch the background-removal model early so the first cut-out works straight away.
  useEffect(() => { Wa.prepareBackgroundRemoval().catch(() => {}); }, []);
  // Play in-app update: on launch, and when coming back to the app (resumes an update left half-way).
  // Skipped in development builds, which are not installed from Play.
  // Wait until the first screen is up so the update check can never interfere with app start.
  useEffect(() => {
    if (__DEV__) return;
    const t = setTimeout(() => { Wa.checkForAppUpdate().catch(() => {}); }, 4000);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    let lastCheck = Date.now();
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active" || __DEV__) return;
      if (Date.now() - lastCheck < 30 * 60 * 1000) return; // at most every 30 min
      lastCheck = Date.now();
      Wa.checkForAppUpdate().catch(() => {});
    });
    return () => sub.remove();
  }, []);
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
