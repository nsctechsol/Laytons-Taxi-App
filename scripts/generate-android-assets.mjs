/**
 * Generates the Android launcher icons and splash screens from a single logo.
 *
 *   node scripts/generate-android-assets.mjs                 # uses public/icon.svg
 *   node scripts/generate-android-assets.mjs public/my.png   # use your own logo
 *   node scripts/generate-android-assets.mjs public/my.png "#0F172A" "LAYTONS TAXI"
 *
 * The Admin Console `app_logo` setting changes the logo used *inside* the web
 * app. Native launcher/splash bitmaps are baked into the APK, so re-run this
 * script and rebuild the app whenever you want to change them.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const root = path.resolve(import.meta.dirname, '..');
const resDir = path.join(root, 'android', 'app', 'src', 'main', 'res');

const logoPath = path.resolve(root, process.argv[2] || 'public/icon.svg');
const bg = process.argv[3] || '#0F172A';
const wordmark = process.argv[4] || 'LAYTONS TAXI';
const accent = '#F59E0B';

if (!fs.existsSync(resDir)) {
  console.error('android/ project not found — run `npx cap add android` first.');
  process.exit(1);
}
if (!fs.existsSync(logoPath)) {
  console.error(`Logo not found: ${logoPath}`);
  process.exit(1);
}

const logo = await loadImage(logoPath);

const DENSITIES = [
  ['mdpi', 1],
  ['hdpi', 1.5],
  ['xhdpi', 2],
  ['xxhdpi', 3],
  ['xxxhdpi', 4],
];

function roundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawLogo(ctx, cx, cy, size) {
  ctx.drawImage(logo, cx - size / 2, cy - size / 2, size, size);
}

/** Square launcher icon: brand plate + logo. */
function launcherIcon(size, shape) {
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bg;
  if (shape === 'circle') {
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    roundedRect(ctx, 0, 0, size, size, size * 0.22);
    ctx.fill();
  }
  drawLogo(ctx, size / 2, size / 2, size * 0.66);
  return canvas.encode('png');
}

/** Adaptive-icon foreground (108dp canvas, artwork inside the 66dp safe zone). */
function adaptiveForeground(size) {
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  drawLogo(ctx, size / 2, size / 2, size * 0.56);
  return canvas.encode('png');
}

/** Splash screen: flat brand plate, centred logo, wordmark underneath. */
function splash(width, height) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');

  // Keep it flat: a gradient plate produces multi-hundred-KB PNGs for every
  // density bucket, and the React splash takes over within a second anyway.
  ctx.fillStyle = '#0b1220';
  ctx.fillRect(0, 0, width, height);

  const logoSize = Math.min(width, height) * 0.34;
  drawLogo(ctx, width / 2, height * 0.42, logoSize);

  const textSize = Math.max(11, Math.round(Math.min(width, height) * 0.045));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = `600 ${textSize}px sans-serif`;
  ctx.fillText(wordmark.split('').join('\u200a'), width / 2, height * 0.42 + logoSize * 0.72);

  const barW = textSize * 2.6;
  ctx.fillStyle = accent;
  ctx.fillRect(
    width / 2 - barW / 2,
    height * 0.42 + logoSize * 0.72 + textSize * 1.15,
    barW,
    Math.max(1, textSize * 0.09)
  );

  return canvas.encode('png');
}

const written = [];
function write(file, buffer) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buffer);
  written.push(path.relative(root, file));
}

for (const [density, factor] of DENSITIES) {
  const dir = path.join(resDir, `mipmap-${density}`);
  const icon = Math.round(48 * factor);
  write(path.join(dir, 'ic_launcher.png'), await launcherIcon(icon, 'rounded'));
  write(path.join(dir, 'ic_launcher_round.png'), await launcherIcon(icon, 'circle'));
  write(path.join(dir, 'ic_launcher_foreground.png'), await adaptiveForeground(Math.round(108 * factor)));
}

// The launch drawable is scaled CENTER_CROP, so half-resolution artwork keeps
// the APK small without a visible difference on any device.
const SPLASHES = {
  'drawable-port-mdpi': [240, 360],
  'drawable-port-hdpi': [360, 540],
  'drawable-port-xhdpi': [480, 720],
  'drawable-port-xxhdpi': [720, 1080],
  'drawable-port-xxxhdpi': [960, 1440],
  'drawable-land-mdpi': [360, 240],
  'drawable-land-hdpi': [540, 360],
  'drawable-land-xhdpi': [720, 480],
  'drawable-land-xxhdpi': [1080, 720],
  'drawable-land-xxxhdpi': [1440, 960],
};

for (const [dir, [w, h]] of Object.entries(SPLASHES)) {
  write(path.join(resDir, dir, 'splash.png'), await splash(w, h));
}
write(path.join(resDir, 'drawable', 'splash.png'), await splash(960, 960));

console.log(`Generated ${written.length} Android assets from ${path.relative(root, logoPath)}`);
for (const file of written.slice(0, 6)) console.log('  •', file);
console.log('  …');
