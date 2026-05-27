const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

const src = path.join(__dirname, '..', 'assets', 'source.png');
const outDir = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'assets');

if (!fs.existsSync(src)) {
  console.error('Source image not found at', src);
  process.exit(1);
}

if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

(async () => {
  try {
    // Create three identical 512x512 WebP stickers
    for (let i = 1; i <= 3; i++) {
      const out = path.join(outDir, String(i).padStart(2, '0') + '.webp');
      await sharp(src)
        .resize(512, 512, { fit: 'cover', position: 'centre' })
        .webp({ quality: 85 })
        .toFile(out);
      console.log('Wrote', out);
    }

    // Create 96x96 PNG tray icon
    const trayOut = path.join(outDir, 'tray_icon.png');
    await sharp(src)
      .resize(96, 96, { fit: 'cover', position: 'centre' })
      .png()
      .toFile(trayOut);
    console.log('Wrote', trayOut);

    console.log('All assets generated successfully.');
  } catch (err) {
    console.error('Error generating assets:', err);
    process.exit(1);
  }
})();
