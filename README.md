# Stickify – WhatsApp sticker maker

Expo (SDK 51) app that turns photos into WhatsApp sticker packs and adds them to WhatsApp.

## WhatsApp sticker spec it enforces

| Item | Rule | Where |
| --- | --- | --- |
| Static sticker | 512×512 WebP, ≤ 100 KB (quality is stepped down automatically) | `src/stickerPackHelper.js` |
| Animated sticker | 512×512 animated WebP, ≤ 500 KB, ≥ 8 ms/frame, ≤ 10 s, ≥ 2 frames (validated, never re-encoded) | `src/webp.js` |
| Tray icon | 96×96 PNG, ≤ 50 KB | `src/stickerPackHelper.js` |
| Pack size | 3–30 stickers; a pack is all-static or all-animated | `src/webp.js` `validatePack` |
| Emojis | 1–3 per sticker (editable per sticker in the Packs tab) | Studio / Packs |
| Metadata | name, publisher, `image_data_version` (bumped on every edit), `animated_sticker_pack`, accessibility text, optional email/website/privacy/license links | `contents.json` |
| Transparency | Studio renders a transparent 512×512 canvas (shapes, optional caption) | `src/screens.js` |

"Add to WhatsApp" is disabled-looking until the pack validates, and the reasons are listed on the pack card.

## How packs reach WhatsApp

Packs are created at runtime, so the usual bundled-assets libraries don't apply. `modules/wa-stickers` is a small
local Expo native module:

- **Android**: a `ContentProvider` (WhatsApp's fixed contract) serves `<filesDir>/sticker_packs/`; the add-pack
  intent `com.whatsapp.intent.action.ENABLE_STICKER_PACK` launches WhatsApp (also WhatsApp Business).
- **iOS**: the pack is placed on the pasteboard (`net.whatsapp.third-party.sticker-pack`) and `whatsapp://stickerPack` is opened.

It needs a development build (it does not run in Expo Go):

```bash
npm install
npx expo prebuild
npm run android      # or: npm run ios
```

## Scripts

```bash
npm test             # spec validator + pack builder tests (Node, no device needed)
```

## Animated stickers
No animated-WebP encoder exists on Android/Expo, so each frame is encoded as a normal WebP and muxed into an animated WebP
container by `src/animator.js` (verified against real libwebp). Motion presets (bounce, shake, pulse, spin, wobble, float)
or a trimmed video clip (Android) -> looping sticker, auto-shrunk under 500 KB, with a live preview.

## Editor features
Cut-out (tap-to-choose when a photo holds several objects), outline / shadow / neon glow, backgrounds, shapes, draggable
captions (fonts, pill, outline), emoji layers, 16 px safe-margin guide, batch packs, PNG-to-gallery, `.wastickers`
backup / restore, pack reorder / tray icon / rename, and receiving photos from the Android share sheet.

## Not built (and why)
- **Text-to-sticker, style transfer**: need a paid image-generation backend; an API key must never ship inside an app.
- **Community feed, QR / link sharing**: need a server. `.wastickers` files cover sharing for now.
- **GIF import / GIPHY**: needs an API key and a GIF decoder; video import covers short clips.
- **Brush eraser with loupe, heart / star crops, curved text**: need a pixel canvas (Skia) or SVG masking.
- **iMessage extension, Telegram export, cloud sync**: need an Xcode extension target, a second content provider, OAuth.

## Known limits

- Video import is Android-only for now; iOS gets motion effects and ready-made animated WebP import.
- `com.yourcompany.stickify` in `app.json` is a placeholder. Set your real application id before publishing
  (the provider authority is derived from it).
- iOS pasteboard flow follows WhatsApp's published interoperability format but has not been run on a device from this repo.
