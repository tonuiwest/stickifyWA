// Turns on Fresco's animated-WebP decoder in the generated Android project (expo.webp.animated=true),
// so animated stickers play inside the app instead of showing only their first frame.
const { withGradleProperties } = require('expo/config-plugins');

module.exports = function withAnimatedWebp(config) {
  return withGradleProperties(config, function(c) {
    const items = c.modResults;
    const i = items.findIndex(function(x) { return x.type === 'property' && x.key === 'expo.webp.animated'; });
    if (i >= 0) items[i].value = 'true';
    else items.push({ type: 'property', key: 'expo.webp.animated', value: 'true' });
    return c;
  });
};
