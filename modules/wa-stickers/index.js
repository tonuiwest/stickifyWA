// JS facade over the native "WaStickers" module. Degrades to a no-op in Expo Go / on web,
// where the native code isn't compiled in (then `isAvailable` is false).
let native = null;
try {
  native = require('expo-modules-core').requireNativeModule('WaStickers');
} catch (e) {
  native = null;
}

module.exports = {
  isAvailable: !!native,

  // Is WhatsApp (or WhatsApp Business on Android) installed?
  isWhatsAppInstalled: async function() {
    return native ? !!(await native.isWhatsAppInstalled()) : false;
  },

  // On-device background removal. Resolves to a file:// URI of a transparent PNG; rejects with
  // code E_NO_SUBJECT when nothing was found, or E_UNSUPPORTED on iOS < 17.
  canRemoveBackground: !!(native && native.removeBackground),
  removeBackground: async function(uri) {
    if (!native || !native.removeBackground) throw new Error("Background removal needs the development build (not Expo Go).");
    return native.removeBackground(uri);
  },

  // Each separate subject in the photo as its own transparent PNG: [{ uri, width, height, x, y }].
  findSubjects: async function(uri) {
    if (!native || !native.findSubjects) throw new Error("Subject detection needs the development build (not Expo Go).");
    return native.findSubjects(uri);
  },

  // Save a PNG into the gallery (Pictures/Stickify on Android; Photos on iOS). No broad storage permission needed.
  saveImageToGallery: async function(uri, displayName) {
    if (!native || !native.saveImageToGallery) throw new Error("Saving to the gallery needs the installed app (development build).");
    return native.saveImageToGallery(uri, displayName || ("Stickify-" + Date.now() + ".png"));
  },

  // Android: small thumbnails across the whole video for a trim strip -> { durationMs, thumbs[] }.
  getVideoThumbnails: async function(uri, count, heightPx) {
    if (!native || !native.getVideoThumbnails) throw new Error("Video import is only available in the Android app for now.");
    return native.getVideoThumbnails(uri, count || 10, heightPx || 112);
  },

  // Android: evenly spaced frames of a video as transparent 512x512 PNGs (file:// URIs).
  canExtractVideoFrames: !!(native && native.extractVideoFrames),
  extractVideoFrames: async function(uri, startMs, durationMs, fps) {
    if (!native || !native.extractVideoFrames) throw new Error("Video import is only available in the Android app for now.");
    return native.extractVideoFrames(uri, startMs, durationMs, fps);
  },

  // Android: an image the user sent to Stickify from the system share sheet (file:// URI) or null.
  getSharedImage: async function() {
    return native && native.getSharedImage ? native.getSharedImage() : null;
  },

  // Hand a pack stored under `<rootDir>/<identifier>/` (index at `<rootDir>/contents.json`) to WhatsApp.
  // Android: launches WhatsApp's "add sticker pack" screen; WhatsApp then reads the pack from our ContentProvider.
  // iOS: puts the pack on the pasteboard and opens whatsapp://stickerPack.
  addStickerPack: async function(identifier, name, rootDir) {
    if (!native) throw new Error('Native WaStickers module is not available in this build');
    return native.addStickerPack(identifier, name, rootDir);
  }
};
