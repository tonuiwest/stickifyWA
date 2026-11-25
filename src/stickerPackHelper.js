// Builds, stores and validates WhatsApp sticker packs on device.
//
// Layout (inside the app's document directory, which on Android is Context.filesDir —
// the native StickerContentProvider reads exactly this tree):
//
//   sticker_packs/contents.json          index of every pack (see below)
//   sticker_packs/<identifier>/tray.png  96x96 PNG, <= 50 KB
//   sticker_packs/<identifier>/<n>.webp  512x512 WebP, static <= 100 KB / animated <= 500 KB
//
// All device APIs are injected so the logic can be unit tested under Node (tests/).

const W = require('./webp');
const LIMITS = W.LIMITS;

const ROOT_NAME = 'sticker_packs/';
const INDEX_NAME = 'contents.json';

function defaultDeps() {
  let FileSystem = null;
  let ImageManipulator = null;
  let Native = null;
  let Sharing = null;
  try { Sharing = require('expo-sharing'); } catch (e) {}
  try { FileSystem = require('expo-file-system/legacy'); } catch (e) {}
  try { ImageManipulator = require('expo-image-manipulator'); } catch (e) {}
  try { Native = require('../modules/wa-stickers'); } catch (e) {}
  return { FileSystem: FileSystem, ImageManipulator: ImageManipulator, Native: Native, Sharing: Sharing };
}

function create(deps) {
  deps = deps || defaultDeps();
  const FS = deps.FileSystem;
  const IM = deps.ImageManipulator;
  const Native = deps.Native;
  const Sharing = deps.Sharing;

  function need() {
    if (!FS || !IM) throw new Error('expo-file-system and expo-image-manipulator are required');
  }
  const rootDir = () => FS.documentDirectory + ROOT_NAME;
  const packDir = (id) => rootDir() + id + '/';
  const stripScheme = (u) => String(u).replace(/^file:\/\//, '');

  async function exists(uri) {
    try { return (await FS.getInfoAsync(uri)).exists; } catch (e) { return false; }
  }
  async function sizeOf(uri) {
    const info = await FS.getInfoAsync(uri, { size: true });
    if (!info.exists) throw new Error('File not found: ' + uri);
    return info.size;
  }
  async function readBytes(uri) {
    const b64 = await FS.readAsStringAsync(uri, { encoding: FS.EncodingType.Base64 });
    return W.base64ToBytes(b64);
  }

  // ---- index (contents.json) -------------------------------------------------

  async function readIndex() {
    const f = rootDir() + INDEX_NAME;
    if (!(await exists(f))) return { android_play_store_link: '', ios_app_store_link: '', sticker_packs: [] };
    try {
      const idx = JSON.parse(await FS.readAsStringAsync(f));
      if (!Array.isArray(idx.sticker_packs)) idx.sticker_packs = [];
      return idx;
    } catch (e) {
      // Corrupt index: don't lose the user's work silently, keep a copy and start fresh.
      try { await FS.moveAsync({ from: f, to: rootDir() + 'contents.corrupt.' + Date.now() + '.json' }); } catch (er) {}
      return { android_play_store_link: '', ios_app_store_link: '', sticker_packs: [] };
    }
  }

  async function writeIndex(idx) {
    await FS.makeDirectoryAsync(rootDir(), { intermediates: true }).catch(function() {});
    const f = rootDir() + INDEX_NAME;
    const tmp = f + '.tmp';
    await FS.writeAsStringAsync(tmp, JSON.stringify(idx));
    await FS.deleteAsync(f, { idempotent: true });
    await FS.moveAsync({ from: tmp, to: f });
  }

  async function mutatePack(id, fn) {
    const idx = await readIndex();
    const pack = idx.sticker_packs.find(function(p) { return p.identifier === id; });
    if (!pack) throw new Error('Pack not found: ' + id);
    await fn(pack, idx);
    // WhatsApp caches pack art by version; bump so edits show up.
    pack.image_data_version = String((parseInt(pack.image_data_version, 10) || 1) + 1);
    await writeIndex(idx);
    return pack;
  }

  // ---- encoding ------------------------------------------------------------------

  // Re-encode any image as a 512x512 WebP that fits the 100 KB static budget.
  // Callers should pass an already square image (Studio captures the canvas at 512x512);
  // anything else is stretched by resize, so we only resize when needed.
  async function encodeStaticSticker(srcUri, destUri) {
    need();
    const actions = [{ resize: { width: LIMITS.STICKER_SIZE, height: LIMITS.STICKER_SIZE } }];
    let lastSize = 0;
    // Step quality down until under budget. 0.05 steps would take too long; this ladder is plenty.
    const ladder = [0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1];
    for (let i = 0; i < ladder.length; i++) {
      const out = await IM.manipulateAsync(srcUri, actions, { compress: ladder[i], format: IM.SaveFormat.WEBP });
      lastSize = await sizeOf(out.uri);
      if (lastSize <= LIMITS.STATIC_MAX_BYTES) {
        await FS.deleteAsync(destUri, { idempotent: true });
        await FS.moveAsync({ from: out.uri, to: destUri });
        return { bytes: lastSize, quality: ladder[i] };
      }
      await FS.deleteAsync(out.uri, { idempotent: true }).catch(function() {});
    }
    throw new Error('Could not compress sticker under 100 KB (best was ' + Math.round(lastSize / 1024) + ' KB). Try a simpler image.');
  }

  async function encodeTray(srcUri, destUri) {
    need();
    const out = await IM.manipulateAsync(srcUri, [{ resize: { width: LIMITS.TRAY_SIZE, height: LIMITS.TRAY_SIZE } }], { compress: 1, format: IM.SaveFormat.PNG });
    const size = await sizeOf(out.uri);
    if (size > LIMITS.TRAY_MAX_BYTES) throw new Error('Tray icon is ' + Math.round(size / 1024) + ' KB (max 50 KB)');
    await FS.deleteAsync(destUri, { idempotent: true });
    await FS.moveAsync({ from: out.uri, to: destUri });
    return size;
  }

  // ---- public API -------------------------------------------------------------------

  async function listPacks() {
    need();
    return (await readIndex()).sticker_packs;
  }

  async function getPack(id) {
    const packs = await listPacks();
    return packs.find(function(p) { return p.identifier === id; }) || null;
  }

  function newIdentifier() {
    return 'pack_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  async function createPack(opts) {
    need();
    const name = String(opts.name || '').trim().slice(0, LIMITS.MAX_NAME_LENGTH);
    const publisher = String(opts.publisher || '').trim().slice(0, LIMITS.MAX_NAME_LENGTH);
    if (!name) throw new Error('Pack name is required');
    if (!publisher) throw new Error('Publisher is required');
    const id = opts.identifier || newIdentifier();
    const idx = await readIndex();
    if (idx.sticker_packs.some(function(p) { return p.identifier === id; })) throw new Error('Pack already exists');
    await FS.makeDirectoryAsync(packDir(id), { intermediates: true });
    const pack = {
      identifier: id,
      name: name,
      publisher: publisher,
      tray_image_file: 'tray.png',
      image_data_version: '1',
      avoid_cache: false,
      animated_sticker_pack: !!opts.animated,
      publisher_email: opts.publisherEmail || '',
      publisher_website: opts.publisherWebsite || '',
      privacy_policy_website: opts.privacyPolicyWebsite || '',
      license_agreement_website: opts.licenseAgreementWebsite || '',
      stickers: []
    };
    idx.sticker_packs.push(pack);
    await writeIndex(idx);
    return pack;
  }

  async function deletePack(id) {
    need();
    const idx = await readIndex();
    idx.sticker_packs = idx.sticker_packs.filter(function(p) { return p.identifier !== id; });
    await writeIndex(idx);
    await FS.deleteAsync(packDir(id), { idempotent: true });
  }

  // Add one sticker. `opts.animated` => `srcUri` must already be a spec-compliant animated WebP
  // (it is validated, never re-encoded, because re-encoding would flatten the animation).
  async function addSticker(packId, opts) {
    need();
    const emojis = (opts.emojis && opts.emojis.length ? opts.emojis : W.parseEmojis(opts.emojiText || '')).slice(0, LIMITS.MAX_EMOJIS);
    if (!emojis.length) throw new Error('Pick at least one emoji for this sticker');
    return mutatePack(packId, async function(pack) {
      if (pack.stickers.length >= LIMITS.MAX_STICKERS) throw new Error('A pack can hold at most 30 stickers');
      const animated = !!opts.animated;
      if (pack.stickers.length > 0 && animated !== !!pack.animated_sticker_pack) {
        throw new Error(pack.animated_sticker_pack ? 'This pack is animated; add an animated WebP' : 'This pack is static; animated stickers need their own pack');
      }
      const needTray = !(await exists(packDir(packId) + pack.tray_image_file));
      if (needTray && animated && !opts.trayUri) throw new Error('Choose a tray icon (PNG) for an animated pack first');
      // Monotonic file numbers: a deleted sticker's name is never reused, so image caches can't show stale art.
      let n = pack.next_sticker_index || 1;
      pack.stickers.forEach(function(s) { const m = /^(\d+)\./.exec(s.image_file); if (m) n = Math.max(n, parseInt(m[1], 10) + 1); });
      pack.next_sticker_index = n + 1;
      const file = String(n).padStart(3, '0') + '.webp';
      const dest = packDir(packId) + file;

      if (animated) {
        const bytes = await readBytes(opts.sourceUri);
        const size = await sizeOf(opts.sourceUri);
        const problems = W.validateSticker(W.inspectWebP(bytes), size, { animated: true });
        if (problems.length) throw new Error(problems.join('; '));
        await FS.copyAsync({ from: opts.sourceUri, to: dest });
      } else {
        await encodeStaticSticker(opts.sourceUri, dest);
        const info = W.inspectWebP(await readBytes(dest));
        const problems = W.validateSticker(info, await sizeOf(dest), { animated: false });
        if (problems.length) { await FS.deleteAsync(dest, { idempotent: true }); throw new Error(problems.join('; ')); }
      }
      pack.animated_sticker_pack = animated;
      pack.stickers.push({ image_file: file, emojis: emojis, accessibility_text: String(opts.accessibilityText || opts.name || '').slice(0, 125), animated: animated });
      if (needTray) {
        // A static pack's first sticker doubles as the tray icon until the user picks another.
        await encodeTray(opts.trayUri || opts.sourceUri, packDir(packId) + pack.tray_image_file);
      }
    });
  }

  async function setTrayIcon(packId, srcUri) {
    need();
    return mutatePack(packId, async function(pack) { await encodeTray(srcUri, packDir(packId) + pack.tray_image_file); });
  }

  async function setEmojis(packId, file, emojis) {
    const list = (emojis || []).slice(0, LIMITS.MAX_EMOJIS);
    if (!list.length) throw new Error('At least one emoji is required');
    return mutatePack(packId, async function(pack) {
      const s = pack.stickers.find(function(x) { return x.image_file === file; });
      if (!s) throw new Error('Sticker not found');
      s.emojis = list;
    });
  }

  async function removeSticker(packId, file) {
    return mutatePack(packId, async function(pack) {
      pack.stickers = pack.stickers.filter(function(s) { return s.image_file !== file; });
      await FS.deleteAsync(packDir(packId) + file, { idempotent: true });
    });
  }

  async function moveSticker(packId, file, delta) {
    return mutatePack(packId, async function(pack) {
      const i = pack.stickers.findIndex(function(x) { return x.image_file === file; });
      const j = i + delta;
      if (i < 0 || j < 0 || j >= pack.stickers.length) return;
      const tmp = pack.stickers[i]; pack.stickers[i] = pack.stickers[j]; pack.stickers[j] = tmp;
    });
  }

  // Use an existing sticker as the pack's tray icon (re-encoded to 96x96 PNG).
  async function setTrayFromSticker(packId, file) {
    return mutatePack(packId, async function(pack) {
      if (!pack.stickers.some(function(x) { return x.image_file === file; })) throw new Error('Sticker not found');
      await encodeTray(packDir(packId) + file, packDir(packId) + pack.tray_image_file);
    });
  }

  async function renamePack(packId, fields) {
    const name = String(fields.name || '').trim().slice(0, LIMITS.MAX_NAME_LENGTH);
    const publisher = String(fields.publisher || '').trim().slice(0, LIMITS.MAX_NAME_LENGTH);
    if (!name || !publisher) throw new Error('Name and publisher are required');
    return mutatePack(packId, async function(pack) { pack.name = name; pack.publisher = publisher; });
  }

  // ---- backup / restore (.wastickers = one JSON file with base64 images) ---------------------------

  async function exportArchive(packIds) {
    need();
    const idx = await readIndex();
    const chosen = idx.sticker_packs.filter(function(p) { return !packIds || packIds.indexOf(p.identifier) >= 0; });
    if (!chosen.length) throw new Error('Nothing to back up');
    const b64 = async function(uri) { return FS.readAsStringAsync(uri, { encoding: FS.EncodingType.Base64 }); };
    const archive = { format: 'wastickers', version: 1, created: Date.now(), packs: [] };
    for (let i = 0; i < chosen.length; i++) {
      const p = chosen[i];
      const entry = {
        name: p.name, publisher: p.publisher, animated_sticker_pack: !!p.animated_sticker_pack,
        publisher_email: p.publisher_email || '', publisher_website: p.publisher_website || '',
        privacy_policy_website: p.privacy_policy_website || '', license_agreement_website: p.license_agreement_website || '',
        tray: await b64(packDir(p.identifier) + p.tray_image_file), stickers: []
      };
      for (let k = 0; k < p.stickers.length; k++) {
        const st = p.stickers[k];
        entry.stickers.push({ emojis: st.emojis, accessibility_text: st.accessibility_text || '', animated: !!st.animated, data: await b64(packDir(p.identifier) + st.image_file) });
      }
      archive.packs.push(entry);
    }
    const label = chosen.length === 1 ? chosen[0].name.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 40) : 'Stickify-backup';
    const dest = FS.cacheDirectory + label + '.wastickers';
    await FS.writeAsStringAsync(dest, JSON.stringify(archive));
    return dest;
  }

  async function shareArchive(packIds) {
    if (!Sharing || !(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
    const dest = await exportArchive(packIds);
    await Sharing.shareAsync(dest, { mimeType: 'application/octet-stream', dialogTitle: 'Back up sticker packs', UTI: 'public.data' });
    return dest;
  }

  // Imports every pack in the archive as a NEW pack (never overwrites). Every image is re-validated.
  async function importArchive(uri) {
    need();
    const raw = await FS.readAsStringAsync(uri);
    if (raw.length > 60 * 1024 * 1024) throw new Error('This file is too large to be a sticker backup');
    let archive;
    try { archive = JSON.parse(raw); } catch (e) { throw new Error('This is not a Stickify backup file'); }
    if (!archive || archive.format !== 'wastickers' || !Array.isArray(archive.packs)) throw new Error('This is not a Stickify backup file');
    if (archive.version !== 1) throw new Error('This backup was made by a newer version of Stickify');
    const idx = await readIndex();
    const created = [];
    for (let i = 0; i < archive.packs.length; i++) {
      const e = archive.packs[i];
      if (!Array.isArray(e.stickers) || e.stickers.length > LIMITS.MAX_STICKERS) throw new Error('Backup contains an invalid pack');
      const id = newIdentifier();
      const pack = {
        identifier: id, name: String(e.name || 'Imported pack').slice(0, LIMITS.MAX_NAME_LENGTH), publisher: String(e.publisher || 'Stickify').slice(0, LIMITS.MAX_NAME_LENGTH),
        tray_image_file: 'tray.png', image_data_version: '1', avoid_cache: false, animated_sticker_pack: !!e.animated_sticker_pack,
        publisher_email: String(e.publisher_email || ''), publisher_website: String(e.publisher_website || ''),
        privacy_policy_website: String(e.privacy_policy_website || ''), license_agreement_website: String(e.license_agreement_website || ''),
        next_sticker_index: e.stickers.length + 1, stickers: []
      };
      await FS.makeDirectoryAsync(packDir(id), { intermediates: true });
      try {
        await FS.writeAsStringAsync(packDir(id) + 'tray.png', String(e.tray || ''), { encoding: FS.EncodingType.Base64 });
        for (let k = 0; k < e.stickers.length; k++) {
          const st = e.stickers[k];
          const file = String(k + 1).padStart(3, '0') + '.webp';
          const dest = packDir(id) + file;
          await FS.writeAsStringAsync(dest, String(st.data || ''), { encoding: FS.EncodingType.Base64 });
          const problems = W.validateSticker(W.inspectWebP(await readBytes(dest)), await sizeOf(dest), { animated: !!pack.animated_sticker_pack });
          if (problems.length) throw new Error('Sticker ' + (k + 1) + ': ' + problems[0]);
          pack.stickers.push({ image_file: file, emojis: (st.emojis || []).slice(0, LIMITS.MAX_EMOJIS), accessibility_text: String(st.accessibility_text || '').slice(0, 125), animated: !!st.animated });
        }
      } catch (err) {
        await FS.deleteAsync(packDir(id), { idempotent: true }).catch(function() {});
        throw err;
      }
      idx.sticker_packs.push(pack);
      created.push(pack);
    }
    await writeIndex(idx);
    return created;
  }

  // Full verification, including the files on disk. Returns problems[] (empty = ready to add).
  async function validate(pack) {
    need();
    const problems = W.validatePack(pack);
    if (!(await exists(packDir(pack.identifier) + pack.tray_image_file))) problems.push('Missing tray icon');
    for (let i = 0; i < pack.stickers.length; i++) {
      const s = pack.stickers[i];
      const uri = packDir(pack.identifier) + s.image_file;
      if (!(await exists(uri))) { problems.push('Sticker ' + (i + 1) + ' file is missing'); continue; }
      const sp = W.validateSticker(W.inspectWebP(await readBytes(uri)), await sizeOf(uri), { animated: !!pack.animated_sticker_pack });
      sp.forEach(function(p) { problems.push('Sticker ' + (i + 1) + ': ' + p); });
    }
    return problems;
  }

  // WhatsApp refuses packs with fewer than 3 stickers, so a "single sticker" becomes a pack holding three
  // copies of it. Rolled back completely if any step fails.
  async function createQuickPack(opts) {
    need();
    const pack = await createPack({ name: opts.name || 'My Sticker', publisher: opts.publisher || 'Stickify', animated: !!opts.animated });
    try {
      for (let i = 0; i < LIMITS.MIN_STICKERS; i++) {
        await addSticker(pack.identifier, { sourceUri: opts.sourceUri, emojis: opts.emojis, emojiText: opts.emojiText, name: opts.name, animated: !!opts.animated, trayUri: opts.trayUri });
      }
    } catch (e) {
      await deletePack(pack.identifier).catch(function() {});
      throw e;
    }
    return getPack(pack.identifier);
  }

  // Encode one sticker to a standalone spec-compliant WebP in the cache and open the system share sheet,
  // so it can be sent straight into a WhatsApp chat without making a pack.
  async function shareSticker(srcUri) {
    need();
    if (!Sharing || !(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
    const dest = FS.cacheDirectory + 'sticker_' + Date.now() + '.webp';
    await encodeStaticSticker(srcUri, dest);
    const problems = W.validateSticker(W.inspectWebP(await readBytes(dest)), await sizeOf(dest), { animated: false });
    if (problems.length) throw new Error(problems.join('; '));
    await Sharing.shareAsync(dest, { mimeType: 'image/webp', dialogTitle: 'Send sticker', UTI: 'org.webmproject.webp' });
    return dest;
  }

  // Add an animated sticker to the first animated pack that has room, creating "My animated stickers" if needed.
  async function addToAnimatedPack(opts) {
    need();
    const packs = await listPacks();
    let pack = packs.find(function(p) { return p.animated_sticker_pack && p.stickers.length < LIMITS.MAX_STICKERS; });
    if (!pack) pack = await createPack({ name: 'My animated stickers', publisher: opts.publisher || 'Stickify', animated: true });
    await addSticker(pack.identifier, { sourceUri: opts.sourceUri, animated: true, emojis: opts.emojis, emojiText: opts.emojiText, name: opts.name, trayUri: opts.trayUri });
    return getPack(pack.identifier);
  }

  async function addToWhatsApp(packId) {
    need();
    const pack = await getPack(packId);
    if (!pack) throw new Error('Pack not found');
    const problems = await validate(pack);
    if (problems.length) { const err = new Error(problems[0]); err.problems = problems; throw err; }
    if (!Native || !Native.isAvailable) throw new Error('WhatsApp support needs a development build (it is not available in Expo Go).');
    if (!(await Native.isWhatsAppInstalled())) throw new Error('WhatsApp is not installed on this device.');
    return Native.addStickerPack(pack.identifier, pack.name, stripScheme(rootDir()));
  }

  return {
    listPacks: listPacks, getPack: getPack, createPack: createPack, deletePack: deletePack,
    addSticker: addSticker, removeSticker: removeSticker, setEmojis: setEmojis, setTrayIcon: setTrayIcon,
    validate: validate, addToWhatsApp: addToWhatsApp, createQuickPack: createQuickPack, addToAnimatedPack: addToAnimatedPack, shareSticker: shareSticker,
    moveSticker: moveSticker, setTrayFromSticker: setTrayFromSticker, renamePack: renamePack,
    exportArchive: exportArchive, shareArchive: shareArchive, importArchive: importArchive, encodeStaticSticker: encodeStaticSticker,
    _paths: { rootDir: rootDir, packDir: packDir }
  };
}

const defaultInstance = (function() {
  let inst = null;
  // Lazy so merely importing this file never throws when native modules are absent.
  return function() { if (!inst) inst = create(); return inst; };
})();

module.exports = { create: create, get: defaultInstance, LIMITS: LIMITS };
