// JS facade over the native "WaStickers" module. Degrades to a no-op in Expo Go / on web,
// where the native code isn't compiled in (then `isAvailable` is false).
let native = null;
try {
  native = require('expo').requireNativeModule('WaStickers');
} catch (e) {
  native = null;
}

// A cancellable native job that reports events: -> { promise, cancel }.
function runJob(eventName, onEvent, start) {
  const job = Date.now() + '-' + Math.random().toString(36).slice(2);
  const sub = onEvent ? native.addListener(eventName, function(e) { if (e.job === job) onEvent(e); }) : null;
  return {
    promise: start(job).finally(function() { if (sub) sub.remove(); }),
    cancel: function() { native.cancelCutout(job); }
  };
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

  // Android: fetch the segmentation model early so the first cut-out does not have to wait for it.
  prepareBackgroundRemoval: async function() {
    return native && native.prepareBackgroundRemoval ? native.prepareBackgroundRemoval() : false;
  },

  // Android: a video clip as background-free transparent 512x512 PNGs. Waits for the model, smooths the cut-out
  // between frames and fills the sticker with the subject. `onProgress(stage, done, total)`, stage 'download'|'cutout'.
  // Returns { promise, cancel }; a cancelled job rejects with code E_CANCELLED.
  canCutoutVideo: !!(native && native.cutoutVideoFrames),
  cutoutVideoFrames: function(uri, startMs, durationMs, fps, onProgress) {
    if (!native || !native.cutoutVideoFrames) {
      return { promise: Promise.reject(new Error('Video background removal needs the installed app (development build).')), cancel: function() {} };
    }
    return runJob('onCutoutProgress', onProgress && function(e) { onProgress(e.stage, e.done, e.total); }, function(job) {
      return native.cutoutVideoFrames(uri, startMs, durationMs, fps, job);
    });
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

  // Android: system video picker that hands back the original's content:// URI (no copy), or null if cancelled.
  canPickVideo: !!(native && native.pickVideo),
  pickVideo: async function() {
    return native.pickVideo();
  },

  // Android: small thumbnails across the whole video for a trim strip -> { durationMs, thumbs[] }.
  getVideoThumbnails: async function(uri, count, heightPx) {
    if (!native || !native.getVideoThumbnails) throw new Error("Video import is only available in the Android app for now.");
    return native.getVideoThumbnails(uri, count || 10, heightPx || 112);
  },

  // Android: small preview frames of part of a video. `onFrame(index, total, uri)` fires as each one is ready.
  // Returns { promise (all frame URIs in order), cancel }.
  canPreviewVideoFrames: !!(native && native.getVideoPreviewFrames),
  getVideoPreviewFrames: function(uri, startMs, durationMs, fps, size, onFrame) {
    if (!native || !native.getVideoPreviewFrames) {
      return { promise: Promise.reject(new Error('Video preview needs the installed app (development build).')), cancel: function() {} };
    }
    return runJob('onPreviewFrame', onFrame && function(e) { onFrame(e.index, e.total, e.uri); }, function(job) {
      return native.getVideoPreviewFrames(uri, startMs, durationMs, fps, size || 200, job);
    });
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

  // Android (Play installs only): show Play's update screen when a newer version is out.
  // Resolves "started" | "none" | "unavailable"; never rejects.
  checkForAppUpdate: async function() {
    try { return native && native.checkForAppUpdate ? await native.checkForAppUpdate() : 'unavailable'; }
    catch (e) { return 'unavailable'; }
  },

  // Android (Play installs only): Google's in-app star rating sheet. Resolves "done" when the flow finished or
  // "unavailable"; never rejects. Google never reports whether the sheet appeared or a rating was left.
  requestInAppReview: async function() {
    try { return native && native.requestInAppReview ? await native.requestInAppReview() : 'unavailable'; }
    catch (e) { return 'unavailable'; }
  },

  // Hand a pack stored under `<rootDir>/<identifier>/` (index at `<rootDir>/contents.json`) to WhatsApp.
  // Android: launches WhatsApp's "add sticker pack" screen; WhatsApp then reads the pack from our ContentProvider.
  // iOS: puts the pack on the pasteboard and opens whatsapp://stickerPack.
  addStickerPack: async function(identifier, name, rootDir) {
    if (!native) throw new Error('Native WaStickers module is not available in this build');
    return native.addStickerPack(identifier, name, rootDir);
  }
};
