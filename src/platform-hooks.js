const React = require('react');
const { useState, useEffect, useCallback } = React;

exports.useQuery = function(key) {
  // Sticker packs are read through stickerPackHelper (see usePacks below); other keys have no backing store.
  return { data: [], loading: false, refetch: function() {} };
};

exports.useMutation = function() {
  return { mutate: function(payload) { return Promise.resolve(payload); } };
};

// Live list of sticker packs; refreshes whenever `navigation` screen gains focus.
exports.usePacks = function(navigation) {
  const helper = require('./stickerPackHelper').get();
  const dataState = useState([]);
  const loadingState = useState(true);
  const errorState = useState(null);
  const refresh = useCallback(function() {
    return helper.listPacks().then(function(p) {
      dataState[1](p); errorState[1](null); loadingState[1](false);
      return p;
    }).catch(function(e) { errorState[1](e); loadingState[1](false); return []; });
  }, []);
  useEffect(function() {
    refresh();
    if (navigation && navigation.addListener) return navigation.addListener('focus', refresh);
  }, [navigation]);
  return { packs: dataState[0], loading: loadingState[0], error: errorState[0], refresh: refresh };
};

exports.useCamera = function() {
  const photoState = useState(null);
  const errorState = useState(null);
  let ImagePicker = null;
  try { ImagePicker = require('expo-image-picker'); } catch (e) { ImagePicker = null; }

  function firstUri(result) {
    if (!result || result.canceled === true || result.cancelled === true) return null;
    return result.uri || (result.assets && result.assets[0] && result.assets[0].uri) || null;
  }

  const pickImage = async function(options) {
    if (!ImagePicker) throw new Error('expo-image-picker not installed');
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (perm && perm.status !== 'granted') throw new Error('Photo library permission denied');
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: !!(options && options.allowsEditing),
        aspect: [1, 1],
        quality: 1
      });
      const uri = firstUri(result);
      if (!uri) return { cancelled: true };
      photoState[1](uri);
      return { cancelled: false, uri: uri };
    } catch (e) {
      errorState[1](e);
      return { cancelled: true, error: e };
    }
  };

  // Several photos at once (batch pack creation). Returns { cancelled, uris[] }.
  const pickImages = async function(limit) {
    if (!ImagePicker) throw new Error("expo-image-picker not installed");
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (perm && perm.status !== "granted") throw new Error("Photo library permission denied");
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images, allowsMultipleSelection: true, selectionLimit: limit || 15, quality: 1
      });
      if (!result || result.canceled || !result.assets || !result.assets.length) return { cancelled: true, uris: [] };
      return { cancelled: false, uris: result.assets.map(function(x) { return x.uri; }) };
    } catch (e) {
      errorState[1](e);
      return { cancelled: true, uris: [], error: e };
    }
  };

  // A short video for the animated sticker maker. Returns { cancelled, uri, durationMs }.
  const pickVideo = async function() {
    if (!ImagePicker) throw new Error("expo-image-picker not installed");
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (perm && perm.status !== "granted") throw new Error("Photo library permission denied");
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Videos, allowsEditing: false, quality: 1 });
      if (!result || result.canceled || !result.assets || !result.assets[0]) return { cancelled: true };
      const a = result.assets[0];
      return { cancelled: false, uri: a.uri, durationMs: a.duration || 0 };
    } catch (e) {
      errorState[1](e);
      return { cancelled: true, error: e };
    }
  };

  const takePhoto = async function(options) {
    if (!ImagePicker) throw new Error('expo-image-picker not installed');
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (perm && perm.status !== 'granted') throw new Error('Camera permission denied');
      const result = await ImagePicker.launchCameraAsync({ allowsEditing: !!(options && options.allowsEditing), aspect: [1, 1], quality: 1 });
      const uri = firstUri(result);
      if (!uri) return { cancelled: true };
      photoState[1](uri);
      return { cancelled: false, uri: uri };
    } catch (e) {
      errorState[1](e);
      return { cancelled: true, error: e };
    }
  };

  return { takePhoto: takePhoto, pickImage: pickImage, pickImages: pickImages, pickVideo: pickVideo, photo: photoState[0], error: errorState[0] };
};

exports.useShare = function() {
  return {
    share: function(opts) { return Promise.resolve({}); },
    shareImage: function(uri, message) { return Promise.resolve({}); }
  };
};

// Document picker, used to import ready-made animated WebP stickers.
exports.useFilePicker = function() {
  const fileState = useState(null);
  const loadingState = useState(false);
  const errorState = useState(null);
  const pickDocument = async function(options) {
    let DocumentPicker = null;
    try { DocumentPicker = require('expo-document-picker'); } catch (e) { DocumentPicker = null; }
    if (!DocumentPicker) throw new Error('expo-document-picker not installed');
    loadingState[1](true);
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: (options && options.type) || '*/*',
        copyToCacheDirectory: true,
        multiple: false
      });
      if (!res || res.canceled || !res.assets || !res.assets[0]) return { cancelled: true };
      fileState[1](res.assets[0]);
      return { cancelled: false, uri: res.assets[0].uri, name: res.assets[0].name, mimeType: res.assets[0].mimeType };
    } catch (e) {
      errorState[1](e);
      throw e;
    } finally {
      loadingState[1](false);
    }
  };
  return { pickDocument: pickDocument, lastFile: fileState[0], isLoading: loadingState[0], error: errorState[0] };
};
