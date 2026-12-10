/**
 * Draws the startup animation: a taxi rolls in, then the slogan appears.
 *
 *   node scripts/generate-startup-animation.mjs
 *
 * Writes public/startup.png (animated, plays once) and public/startup-poster.png.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';

const root = path.resolve(import.meta.dirname, '..');
const width = 960;
const height = 640;
const frames = 24;
const fps = 12;

GlobalFonts.registerFromPath('/usr/share/fonts/truetype/macos/Inter-Bold.ttf', 'Inter Bold');
GlobalFonts.registerFromPath('/usr/share/fonts/truetype/macos/Inter-SemiBold.ttf', 'Inter Semi');

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function easeOut(t) {
  return 1 - (1 - t) ** 3;
}

function drawWheel(ctx, x, y, angle) {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.arc(0, 0, 28, 0, Math.PI * 2);
  ctx.fillStyle = '#0b1220';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, 16, 0, Math.PI * 2);
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.strokeStyle = '#0b1220';
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (let spoke = 0; spoke < 3; spoke += 1) {
    const theta = angle + (spoke * Math.PI * 2) / 3;
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(theta) * 13, Math.sin(theta) * 13);
  }
  ctx.stroke();
  ctx.restore();
}

function drawTaxi(ctx, cx, ground, wheel) {
  ctx.save();
  ctx.translate(cx, ground);

  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.beginPath();
  ctx.ellipse(8, 10, 168, 16, 0, 0, Math.PI * 2);
  ctx.fill();

  roundRect(ctx, -168, -86, 336, 70, 18);
  ctx.fillStyle = '#f5b400';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(-78, -86);
  ctx.lineTo(-42, -132);
  ctx.quadraticCurveTo(-18, -146, 16, -146);
  ctx.lineTo(78, -146);
  ctx.lineTo(122, -86);
  ctx.closePath();
  ctx.fillStyle = '#ffd56a';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(-30, -96);
  ctx.lineTo(-6, -136);
  ctx.lineTo(68, -136);
  ctx.lineTo(104, -96);
  ctx.closePath();
  ctx.fillStyle = '#142033';
  ctx.fill();

  ctx.strokeStyle = '#ffd56a';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(32, -136);
  ctx.lineTo(42, -96);
  ctx.stroke();

  ctx.save();
  roundRect(ctx, -156, -40, 300, 12, 2);
  ctx.clip();
  for (let i = 0; i < 14; i += 1) {
    ctx.fillStyle = i % 2 === 0 ? '#0f172a' : '#f8fafc';
    ctx.fillRect(-156 + i * 22, -40, 22, 12);
  }
  ctx.restore();

  ctx.strokeStyle = 'rgba(120, 72, 0, 0.45)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(8, -78);
  ctx.lineTo(8, -28);
  ctx.stroke();

  roundRect(ctx, -28, -178, 78, 30, 7);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.fillStyle = '#0b1220';
  ctx.font = '700 15px "Inter Bold"';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('TAXI', 11, -163);

  ctx.fillStyle = '#fff6d0';
  ctx.beginPath();
  ctx.ellipse(164, -52, 9, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  const beam = ctx.createLinearGradient(166, -52, 280, -52);
  beam.addColorStop(0, 'rgba(255, 236, 170, 0.5)');
  beam.addColorStop(1, 'rgba(255, 236, 170, 0)');
  ctx.fillStyle = beam;
  ctx.beginPath();
  ctx.moveTo(168, -62);
  ctx.lineTo(286, -92);
  ctx.lineTo(286, -12);
  ctx.lineTo(168, -42);
  ctx.closePath();
  ctx.fill();

  roundRect(ctx, -174, -58, 10, 14, 3);
  ctx.fillStyle = '#ef4444';
  ctx.fill();

  drawWheel(ctx, -100, 0, wheel);
  drawWheel(ctx, 108, 0, wheel);
  ctx.restore();
}

function drawFrame(progress) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0b1220';
  ctx.fillRect(0, 0, width, height);

  const glow = ctx.createRadialGradient(width / 2, 300, 20, width / 2, 320, 380);
  glow.addColorStop(0, 'rgba(245, 158, 11, 0.22)');
  glow.addColorStop(1, 'rgba(245, 158, 11, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#152033';
  const skyline = [40, 90, 70, 120, 60, 150, 80, 50, 110, 70, 130, 60, 90, 40, 120, 70];
  skyline.forEach((rise, index) => {
    const x = 16 + index * 60;
    ctx.fillRect(x, 400 - rise, 46, rise);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.35)';
    for (let row = 0; row < 3; row += 1) {
      ctx.fillRect(x + 8, 400 - rise + 12 + row * 18, 8, 5);
      ctx.fillRect(x + 24, 400 - rise + 12 + row * 18, 8, 5);
    }
    ctx.fillStyle = '#152033';
  });

  ctx.fillStyle = '#10192b';
  ctx.fillRect(0, 410, width, height - 410);
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.14)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(0, 410);
  ctx.lineTo(width, 410);
  ctx.stroke();

  const travel = easeOut(Math.min(1, progress / 0.62));
  const carX = -240 + travel * (width / 2 + 240);
  const dashOffset = travel * 280;
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
  ctx.lineWidth = 6;
  ctx.setLineDash([28, 22]);
  ctx.lineDashOffset = -dashOffset;
  ctx.beginPath();
  ctx.moveTo(0, 530);
  ctx.lineTo(width, 530);
  ctx.stroke();
  ctx.setLineDash([]);

  const bob = progress < 0.7 ? Math.sin(progress * 28) * 2.2 : 0;
  drawTaxi(ctx, carX, 468 + bob, travel * 14);

  return canvas.toBuffer('image/png');
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laytons-startup-'));
for (let index = 0; index < frames; index += 1) {
  const png = drawFrame(index / (frames - 1));
  fs.writeFileSync(path.join(dir, `frame-${String(index).padStart(3, '0')}.png`), png);
}

const startupPath = path.join(root, 'public', 'startup.png');
const posterPath = path.join(root, 'public', 'startup-poster.png');
fs.copyFileSync(path.join(dir, `frame-${String(frames - 1).padStart(3, '0')}.png`), posterPath);

const encoded = spawnSync(
  'ffmpeg',
  [
    '-y',
    '-framerate',
    String(fps),
    '-i',
    path.join(dir, 'frame-%03d.png'),
    '-plays',
    '1',
    '-f',
    'apng',
    startupPath,
  ],
  { stdio: 'inherit' }
);
if (encoded.status !== 0) process.exit(encoded.status || 1);

const startupSize = fs.statSync(startupPath).size;
console.log(`Wrote ${startupPath} (${startupSize} bytes) and ${posterPath}`);
