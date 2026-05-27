const React = require('react');
const { useState, useEffect } = React;

exports.useQuery = function(key) {
  var state = useState({ data: [], loading: false });
  var data = state[0].data;
  var setState = state[1];
  useEffect(function() {
    // no-op: consumer can override by populating a mock local DB
  }, []);
  return { data: data, loading: false, refetch: function() {} };
};

exports.useMutation = function() {
  return { mutate: function(payload) { return Promise.resolve(payload); } };
};

exports.useCamera = function() {
  var photoState = useState(null);
  var errorState = useState(null);

  var tryImagePicker = function() {
    try {
      return require('expo-image-picker');
    } catch (e) {
      return null;
    }
  };

  var ImagePicker = tryImagePicker();

  // Avoid requiring the optional native crop-picker at runtime to prevent bundler/runtime errors
  var tryImageCropPicker = function() {
    // If you need react-native-image-crop-picker, install it and remove this guard.
    return null;
  };

  var ImageCropPicker = null; // tryImageCropPicker();

  var pickImageImpl = function(options) {
    if (!ImagePicker) {
      return Promise.reject(new Error('expo-image-picker not installed'));
    }
    return (async function() {
      try {
        // If react-native-image-crop-picker is available and a shape is requested, use it for richer cropping
        if (ImageCropPicker && options && options.cropShape) {
          var cropOpts = { width: 512, height: 512, cropping: true };
          if (options.cropShape === 'circle') cropOpts.cropperCircleOverlay = true;
          // rounded/oval shapes are supported via UI overlay only; most libraries return rectangular bitmap
          var cropRes = await ImageCropPicker.openPicker(Object.assign(cropOpts, options || {}));
          if (!cropRes) return { cancelled: true };
          var uri = cropRes.path || cropRes.uri || null;
          if (!uri) return { cancelled: true };
          photoState[1](uri);
          return { cancelled: false, uri: uri };
        }

        var perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (perm && perm.status !== 'granted') {
          throw new Error('Permission denied');
        }
        var result = await ImagePicker.launchImageLibraryAsync(Object.assign({ allowsEditing: !!(options && options.allowsEditing), quality: 0.9, base64: false }, options || {}));
        // support both legacy and new result shapes
        if (!result) return { cancelled: true };
        if (result.cancelled === true) return { cancelled: true };
        var uri = result.uri || (result.assets && result.assets[0] && result.assets[0].uri) || null;
        if (!uri) return { cancelled: true };
        photoState[1](uri);
        return { cancelled: false, uri: uri };
      } catch (e) {
        errorState[1](e);
        return { cancelled: true, error: e };
      }
    })();
  };

  var takePhotoImpl = function(options) {
    if (!ImagePicker) {
      return Promise.reject(new Error('expo-image-picker not installed'));
    }
    return (async function() {
      try {
        // Prefer native cropper for camera if available and cropShape requested
        if (ImageCropPicker && options && options.cropShape) {
          var camOpts = { width: 512, height: 512, cropping: true };
          if (options.cropShape === 'circle') camOpts.cropperCircleOverlay = true;
          var camRes = await ImageCropPicker.openCamera(Object.assign(camOpts, options || {}));
          if (!camRes) return { cancelled: true };
          var uri = camRes.path || camRes.uri || null;
          if (!uri) return { cancelled: true };
          photoState[1](uri);
          return { cancelled: false, uri: uri };
        }

        var perm = await ImagePicker.requestCameraPermissionsAsync();
        if (perm && perm.status !== 'granted') {
          throw new Error('Camera permission denied');
        }
        var result = await ImagePicker.launchCameraAsync(Object.assign({ allowsEditing: !!(options && options.allowsEditing), quality: 0.9 }, options || {}));
        if (!result) return { cancelled: true };
        if (result.cancelled === true) return { cancelled: true };
        var uri = result.uri || (result.assets && result.assets[0] && result.assets[0].uri) || null;
        if (!uri) return { cancelled: true };
        photoState[1](uri);
        return { cancelled: false, uri: uri };
      } catch (e) {
        errorState[1](e);
        return { cancelled: true, error: e };
      }
    })();
  };

  return {
    takePhoto: takePhotoImpl,
    pickImage: pickImageImpl,
    photo: photoState[0],
    error: errorState[0]
  };
};

exports.useShare = function() {
  return {
    share: function(opts) { return Promise.resolve({}); },
    shareImage: function(uri, message) { return Promise.resolve({}); }
  };
};

exports.useFilePicker = function() {
  var fileState = useState(null);
  return {
    pickDocument: function() { return Promise.resolve({ cancelled: true }); },
    lastFile: fileState[0],
    isLoading: false,
    error: null
  };
};
