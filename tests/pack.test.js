const test = require('node:test');
const assert = require('node:assert');
const Helper = require('../src/stickerPackHelper');

const le = (n, b) => { const a = []; for (let i = 0; i < b; i++) a.push((n >>> (8 * i)) & 255); return a; };
const chunk = (id, body) => [...Buffer.from(id), ...le(body.length, 4), ...body, ...(body.length & 1 ? [0] : [])];
function webp({ total, animated = false, dim = 512, durations = [100, 100] }) {
  const vp8x = chunk('VP8X', [animated ? 0x12 : 0x10, 0, 0, 0, ...le(dim - 1, 3), ...le(dim - 1, 3)]);
  const frames = animated ? durations.flatMap((d) => chunk('ANMF', [0, 0, 0, 0, 0, 0, ...le(dim - 1, 3), ...le(dim - 1, 3), ...le(d, 3), 0])) : [];
  const head = [...Buffer.from('WEBP'), ...vp8x, ...frames];
  const padLen = Math.max(0, total - head.length - 16);
  const body = [...head, ...chunk('JUNK', new Array(padLen & ~1).fill(0))];
  return Buffer.from([...Buffer.from('RIFF'), ...le(body.length, 4), ...body]);
}

function makeEnv({ sizeForQuality }) {
  const files = new Map(); // uri -> Buffer
  const dirs = new Set();
  let counter = 0;
  const FS = {
    documentDirectory: 'file:///data/files/',
    EncodingType: { Base64: 'base64', UTF8: 'utf8' },
    async getInfoAsync(uri) { const f = files.get(uri); return f ? { exists: true, size: f.length, isDirectory: false } : { exists: dirs.has(uri), isDirectory: dirs.has(uri) }; },
    async readAsStringAsync(uri, o) { const f = files.get(uri); if (!f) throw new Error('ENOENT ' + uri); return o && o.encoding === 'base64' ? f.toString('base64') : f.toString('utf8'); },
    async writeAsStringAsync(uri, s, o) { files.set(uri, Buffer.from(s, o && o.encoding === 'base64' ? 'base64' : 'utf8')); },
    async makeDirectoryAsync(uri) { dirs.add(uri); },
    async moveAsync({ from, to }) { files.set(to, files.get(from)); files.delete(from); },
    async copyAsync({ from, to }) { files.set(to, Buffer.from(files.get(from))); },
    async deleteAsync(uri) { for (const k of [...files.keys()]) if (k === uri || k.startsWith(uri.endsWith('/') ? uri : uri + '/')) files.delete(k); },
  };
  const IM = {
    SaveFormat: { WEBP: 'webp', PNG: 'png' },
    calls: [],
    async manipulateAsync(uri, actions, o) {
      this.calls.push(o);
      const out = 'file:///cache/m' + (counter++) + '.' + o.format;
      files.set(out, o.format === 'png' ? Buffer.alloc(3000, 1) : webp({ total: sizeForQuality(o.compress) }));
      return { uri: out };
    },
  };
  return { FS, IM, files };
}

const mk = (env, extra = {}) => Helper.create({ FileSystem: env.FS, ImageManipulator: env.IM, Native: extra.Native, Sharing: extra.Sharing });

test('static pack: compresses down the quality ladder, builds index, tray and validates', async () => {
  const env = makeEnv({ sizeForQuality: (q) => (q > 0.55 ? 160 * 1024 : 60 * 1024) });
  const h = mk(env);
  const pack = await h.createPack({ name: 'Cats', publisher: 'Me' });
  env.files.set('file:///src.png', Buffer.alloc(100, 9));
  for (let i = 0; i < 3; i++) await h.addSticker(pack.identifier, { sourceUri: 'file:///src.png', emojiText: 'hi 😺', name: 'cat ' + i });
  const got = await h.getPack(pack.identifier);
  assert.strictEqual(got.stickers.length, 3);
  assert.deepStrictEqual(got.stickers[0].emojis, ['😺']);
  assert.strictEqual(got.stickers[0].image_file, '001.webp');
  assert.strictEqual(got.animated_sticker_pack, false);
  assert.ok(Number(got.image_data_version) > 3, 'version bumps on every edit');
  assert.ok(env.IM.calls.some((c) => c.compress <= 0.5), 'went down the ladder');
  assert.deepStrictEqual(await h.validate(got), []);
  const idx = JSON.parse(env.files.get('file:///data/files/sticker_packs/contents.json').toString());
  assert.strictEqual(idx.sticker_packs[0].tray_image_file, 'tray.png');
  assert.ok(env.files.has('file:///data/files/sticker_packs/' + pack.identifier + '/tray.png'));
});

test('fails clearly when a sticker cannot fit 100 KB, and leaves the pack untouched', async () => {
  const env = makeEnv({ sizeForQuality: () => 300 * 1024 });
  const h = mk(env);
  const pack = await h.createPack({ name: 'Big', publisher: 'Me' });
  env.files.set('file:///src.png', Buffer.alloc(100, 9));
  await assert.rejects(h.addSticker(pack.identifier, { sourceUri: 'file:///src.png', emojis: ['😀'] }), /under 100 KB/);
  assert.strictEqual((await h.getPack(pack.identifier)).stickers.length, 0);
});

test('requires an emoji, enforces 30 max and rejects mixing animated/static', async () => {
  const env = makeEnv({ sizeForQuality: () => 50 * 1024 });
  const h = mk(env);
  const pack = await h.createPack({ name: 'P', publisher: 'Me' });
  env.files.set('file:///src.png', Buffer.alloc(10));
  await assert.rejects(h.addSticker(pack.identifier, { sourceUri: 'file:///src.png', emojiText: 'no emoji' }), /emoji/);
  for (let i = 0; i < 30; i++) await h.addSticker(pack.identifier, { sourceUri: 'file:///src.png', emojis: ['😀'] });
  await assert.rejects(h.addSticker(pack.identifier, { sourceUri: 'file:///src.png', emojis: ['😀'] }), /at most 30/);
  const other = await h.createPack({ name: 'Q', publisher: 'Me' });
  await h.addSticker(other.identifier, { sourceUri: 'file:///src.png', emojis: ['😀'] });
  env.files.set('file:///anim.webp', webp({ total: 20000, animated: true }));
  await assert.rejects(h.addSticker(other.identifier, { sourceUri: 'file:///anim.webp', animated: true, emojis: ['😀'] }), /static/);
});

test('animated pack: validates and copies without re-encoding; rejects bad files', async () => {
  const env = makeEnv({ sizeForQuality: () => 50 * 1024 });
  const h = mk(env);
  const pack = await h.createPack({ name: 'Anim', publisher: 'Me', animated: true });
  env.files.set('file:///anim.webp', webp({ total: 40000, animated: true }));
  env.files.set('file:///tray.png', Buffer.alloc(100));
  await assert.rejects(h.addSticker(pack.identifier, { sourceUri: 'file:///anim.webp', animated: true, emojis: ['🎉'] }), /tray icon/);
  const before = env.IM.calls.length;
  for (let i = 0; i < 3; i++) await h.addSticker(pack.identifier, { sourceUri: 'file:///anim.webp', animated: true, emojis: ['🎉'], trayUri: 'file:///tray.png' });
  const got = await h.getPack(pack.identifier);
  assert.strictEqual(got.animated_sticker_pack, true);
  assert.strictEqual(env.IM.calls.length - before, 1, 'only the tray was re-encoded');
  assert.deepStrictEqual(await h.validate(got), []);
  env.files.set('file:///toofast.webp', webp({ total: 40000, animated: true, durations: [2, 2] }));
  await assert.rejects(h.addSticker(pack.identifier, { sourceUri: 'file:///toofast.webp', animated: true, emojis: ['🎉'] }), /8 ms/);
});

test('validate reports packs below the 3-sticker minimum; setEmojis/removeSticker/deletePack work', async () => {
  const env = makeEnv({ sizeForQuality: () => 50 * 1024 });
  const h = mk(env);
  const pack = await h.createPack({ name: 'P', publisher: 'Me' });
  env.files.set('file:///src.png', Buffer.alloc(10));
  await h.addSticker(pack.identifier, { sourceUri: 'file:///src.png', emojis: ['😀'] });
  assert.match((await h.validate(await h.getPack(pack.identifier))).join(), /at least 3/);
  await h.setEmojis(pack.identifier, '001.webp', ['😎', '🔥']);
  assert.deepStrictEqual((await h.getPack(pack.identifier)).stickers[0].emojis, ['😎', '🔥']);
  await assert.rejects(h.setEmojis(pack.identifier, '001.webp', []), /emoji/);
  await h.removeSticker(pack.identifier, '001.webp');
  assert.strictEqual((await h.getPack(pack.identifier)).stickers.length, 0);
  await h.deletePack(pack.identifier);
  assert.strictEqual((await h.listPacks()).length, 0);
});

test('addToWhatsApp: blocks invalid packs, checks WhatsApp, passes the pack to native', async () => {
  const env = makeEnv({ sizeForQuality: () => 50 * 1024 });
  let sent = null, installed = true;
  const Native = { isAvailable: true, isWhatsAppInstalled: async () => installed, addStickerPack: async (...a) => { sent = a; return 'ok'; } };
  const h = mk(env, { Native });
  const pack = await h.createPack({ name: 'P', publisher: 'Me' });
  env.files.set('file:///src.png', Buffer.alloc(10));
  await assert.rejects(h.addToWhatsApp(pack.identifier), /at least 3/);
  for (let i = 0; i < 3; i++) await h.addSticker(pack.identifier, { sourceUri: 'file:///src.png', emojis: ['😀'] });
  installed = false;
  await assert.rejects(h.addToWhatsApp(pack.identifier), /not installed/);
  installed = true;
  assert.strictEqual(await h.addToWhatsApp(pack.identifier), 'ok');
  assert.deepStrictEqual(sent, [pack.identifier, 'P', '/data/files/sticker_packs/']);
});

test('corrupt index is quarantined rather than crashing', async () => {
  const env = makeEnv({ sizeForQuality: () => 1 });
  env.files.set('file:///data/files/sticker_packs/contents.json', Buffer.from('{oops'));
  const h = mk(env);
  assert.deepStrictEqual(await h.listPacks(), []);
  assert.ok([...env.files.keys()].some((k) => k.includes('contents.corrupt.')));
});

test('quick sticker: one image becomes a valid 3-sticker pack that can be added to WhatsApp', async () => {
  const env = makeEnv({ sizeForQuality: () => 50 * 1024 });
  let sent = null;
  const Native = { isAvailable: true, isWhatsAppInstalled: async () => true, addStickerPack: async (...a) => { sent = a; return 'ok'; } };
  const h = mk(env, { Native });
  env.files.set('file:///src.png', Buffer.alloc(10));
  const pack = await h.createQuickPack({ sourceUri: 'file:///src.png', emojiText: '😎', name: 'Me' });
  assert.strictEqual(pack.stickers.length, 3);
  assert.deepStrictEqual(await h.validate(pack), []);
  await h.addToWhatsApp(pack.identifier);
  assert.strictEqual(sent[0], pack.identifier);
});

test('quick sticker rolls back the pack if encoding fails', async () => {
  const env = makeEnv({ sizeForQuality: () => 900 * 1024 });
  const h = mk(env);
  env.files.set('file:///src.png', Buffer.alloc(10));
  await assert.rejects(h.createQuickPack({ sourceUri: 'file:///src.png', emojis: ['😎'] }), /100 KB/);
  assert.strictEqual((await h.listPacks()).length, 0);
});

test('shareSticker encodes a compliant WebP and opens the share sheet', async () => {
  const env = makeEnv({ sizeForQuality: () => 40 * 1024 });
  env.FS.cacheDirectory = 'file:///cache/';
  let shared = null;
  const Sharing = { isAvailableAsync: async () => true, shareAsync: async (u, o) => { shared = { u, o }; } };
  const h = Helper.create({ FileSystem: env.FS, ImageManipulator: env.IM, Sharing });
  env.files.set('file:///src.png', Buffer.alloc(10));
  await h.shareSticker('file:///src.png');
  assert.match(shared.u, /sticker_\d+\.webp$/);
  assert.strictEqual(shared.o.mimeType, 'image/webp');
});

async function threeStickerPack(h, env, name) {
  env.files.set('file:///src.png', Buffer.alloc(10));
  const pack = await h.createPack({ name: name || 'P', publisher: 'Me' });
  for (const e of ['😀', '😎', '🔥']) await h.addSticker(pack.identifier, { sourceUri: 'file:///src.png', emojis: [e] });
  return h.getPack(pack.identifier);
}

test('reorder stickers, set tray from a sticker, rename pack', async () => {
  const env = makeEnv({ sizeForQuality: () => 50 * 1024 });
  const h = mk(env);
  const pack = await threeStickerPack(h, env);
  const first = pack.stickers.map((x) => x.image_file);
  await h.moveSticker(pack.identifier, first[0], 1);
  assert.deepStrictEqual((await h.getPack(pack.identifier)).stickers.map((x) => x.image_file), [first[1], first[0], first[2]]);
  await h.moveSticker(pack.identifier, first[2], 1); // already last: no-op, no throw
  assert.deepStrictEqual((await h.getPack(pack.identifier)).stickers.map((x) => x.image_file), [first[1], first[0], first[2]]);
  const calls = env.IM.calls.length;
  await h.setTrayFromSticker(pack.identifier, first[1]);
  assert.strictEqual(env.IM.calls.length - calls, 1);
  await assert.rejects(h.setTrayFromSticker(pack.identifier, 'nope.webp'), /not found/);
  await h.renamePack(pack.identifier, { name: '  New name ', publisher: 'Pub' });
  const got = await h.getPack(pack.identifier);
  assert.deepStrictEqual([got.name, got.publisher], ['New name', 'Pub']);
  await assert.rejects(h.renamePack(pack.identifier, { name: '', publisher: 'x' }), /required/);
});

test('.wastickers backup round-trips into a NEW valid pack and never overwrites', async () => {
  const env = makeEnv({ sizeForQuality: () => 50 * 1024 });
  env.FS.cacheDirectory = 'file:///cache/';
  const h = mk(env);
  const pack = await threeStickerPack(h, env, 'My Cats!');
  const file = await h.exportArchive([pack.identifier]);
  assert.match(file, /My_Cats_.wastickers$/);
  const created = await h.importArchive(file);
  assert.strictEqual(created.length, 1);
  assert.notStrictEqual(created[0].identifier, pack.identifier);
  assert.strictEqual((await h.listPacks()).length, 2);
  assert.deepStrictEqual(created[0].stickers.map((x) => x.emojis), pack.stickers.map((x) => x.emojis));
  assert.deepStrictEqual(await h.validate(created[0]), []);
});

test('import rejects non-backups, newer versions, bad images and oversize packs without leaving files', async () => {
  const env = makeEnv({ sizeForQuality: () => 50 * 1024 });
  const h = mk(env);
  const put = (obj) => env.files.set('file:///in.wastickers', Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj)));
  put('not json');                                   await assert.rejects(h.importArchive('file:///in.wastickers'), /not a Stickify backup/);
  put({ format: 'other', packs: [] });              await assert.rejects(h.importArchive('file:///in.wastickers'), /not a Stickify backup/);
  put({ format: 'wastickers', version: 9, packs: [] }); await assert.rejects(h.importArchive('file:///in.wastickers'), /newer version/);
  const good = webp({ total: 20000 }).toString('base64');
  const wrongSize = webp({ total: 20000, dim: 256 }).toString('base64');
  put({ format: 'wastickers', version: 1, packs: [{ name: 'x', publisher: 'y', tray: 'AAAA', stickers: [{ emojis: ['😀'], data: wrongSize }] }] });
  await assert.rejects(h.importArchive('file:///in.wastickers'), /512x512/);
  put({ format: 'wastickers', version: 1, packs: [{ name: 'x', publisher: 'y', tray: 'AAAA', stickers: Array(31).fill({ emojis: ['😀'], data: good }) }] });
  await assert.rejects(h.importArchive('file:///in.wastickers'), /invalid pack/);
  assert.strictEqual((await h.listPacks()).length, 0, 'nothing was added');
  assert.ok(![...env.files.keys()].some((k) => k.includes('/sticker_packs/pack_')), 'no leftover files from the rejected import');
});

test('animated quick pack: 3 copies of one animated sticker, tray from the first frame, valid and addable', async () => {
  const env = makeEnv({ sizeForQuality: () => 40 * 1024 });
  let sent = null;
  const Native = { isAvailable: true, isWhatsAppInstalled: async () => true, addStickerPack: async (...a) => { sent = a; return 'ok'; } };
  const h = mk(env, { Native });
  env.files.set('file:///anim.webp', webp({ total: 60000, animated: true }));
  env.files.set('file:///frame0.png', Buffer.alloc(100));
  const pack = await h.createQuickPack({ sourceUri: 'file:///anim.webp', animated: true, trayUri: 'file:///frame0.png', emojis: ['🎉'], name: 'Party' });
  assert.strictEqual(pack.animated_sticker_pack, true);
  assert.strictEqual(pack.stickers.length, 3);
  assert.deepStrictEqual(await h.validate(pack), []);
  await h.addToWhatsApp(pack.identifier);
  assert.strictEqual(sent[0], pack.identifier);
});

test('addToAnimatedPack reuses an animated pack, creates one when none has room, never touches static packs', async () => {
  const env = makeEnv({ sizeForQuality: () => 40 * 1024 });
  const h = mk(env);
  env.files.set('file:///anim.webp', webp({ total: 60000, animated: true }));
  env.files.set('file:///frame0.png', Buffer.alloc(100));
  env.files.set('file:///src.png', Buffer.alloc(10));
  await h.createPack({ name: 'Static', publisher: 'Me' }); // must be ignored
  const a = await h.addToAnimatedPack({ sourceUri: 'file:///anim.webp', emojis: ['🎉'], trayUri: 'file:///frame0.png' });
  assert.strictEqual(a.name, 'My animated stickers');
  const b = await h.addToAnimatedPack({ sourceUri: 'file:///anim.webp', emojis: ['🎉'], trayUri: 'file:///frame0.png' });
  assert.strictEqual(b.identifier, a.identifier);
  assert.strictEqual(b.stickers.length, 2);
  assert.strictEqual((await h.listPacks()).length, 2);
});
