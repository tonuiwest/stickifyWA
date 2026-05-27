let FileSystem = null;
let ImageManipulator = null;
try { FileSystem = require('expo-file-system'); } catch (e) { FileSystem = null; }
try { ImageManipulator = require('expo-image-manipulator'); } catch (e) { ImageManipulator = null; }

exports.createStickerPack = async function(packId, packName, stickerUris, trayIconUri) {
  if (!FileSystem || !ImageManipulator) {
    throw new Error('expo-file-system or expo-image-manipulator not installed');
  }
  var baseDir = FileSystem.documentDirectory + 'sticker_packs/' + packId + '/';
  var stickersDir = baseDir + 'stickers/';
  try {
    await FileSystem.makeDirectoryAsync(stickersDir, { intermediates: true });
  } catch (e) {}

  var stickerFiles = [];
  for (var i = 0; i < stickerUris.length; i++) {
    var uri = stickerUris[i];
    try {
      var resized = await ImageManipulator.manipulateAsync(uri, [{ resize: { width: 512, height: 512 } }], { compress: 1, format: ImageManipulator.SaveFormat.PNG });
      var filename = 'sticker_' + (i + 1) + '.png';
      var dest = stickersDir + filename;
      try {
        await FileSystem.copyAsync({ from: resized.uri, to: dest });
      } catch (e) {
        // fallback: move
        try { await FileSystem.moveAsync({ from: resized.uri, to: dest }); } catch (er) {}
      }
      stickerFiles.push(filename);
    } catch (e) {
      // skip
    }
  }

  // tray icon
  var trayFile = 'tray.png';
  try {
    var trayResized = await ImageManipulator.manipulateAsync(trayIconUri || stickerUris[0], [{ resize: { width: 96, height: 96 } }], { compress: 1, format: ImageManipulator.SaveFormat.PNG });
    var trayDest = baseDir + trayFile;
    try { await FileSystem.copyAsync({ from: trayResized.uri, to: trayDest }); } catch (e) { try { await FileSystem.moveAsync({ from: trayResized.uri, to: trayDest }); } catch (er) {} }
  } catch (e) {}

  var contents = {
    identifier: packId,
    name: packName || 'My Pack',
    publisher: 'Stickify',
    tray_image_file: trayFile,
    android_play_store_link: '',
    ios_app_store_link: '',
    stickers: stickerFiles.map(function(f) { return { image_file: 'stickers/' + f, emojis: ['😊'] }; })
  };

  try {
    await FileSystem.writeAsStringAsync(baseDir + 'contents.json', JSON.stringify(contents), { encoding: FileSystem.EncodingType.UTF8 });
  } catch (e) {
    throw e;
  }

  return baseDir;
};
