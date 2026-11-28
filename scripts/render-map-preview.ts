/**
 * Renders ATLAS scenes to PNG with a headless canvas so the map styling can be
 * reviewed without a browser. Usage:
 *   npx tsx scripts/render-map-preview.ts [lat] [lng] [zoom] [width] [height]
 */
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { buildScene } from '../server/map/index.ts';
import { paintScene } from '../src/map/engine.ts';

const lat = Number(process.argv[2] ?? 25.2854);
const lng = Number(process.argv[3] ?? 51.531);
const zoom = Number(process.argv[4] ?? 15);
const width = Number(process.argv[5] ?? 1000);
const height = Number(process.argv[6] ?? 640);
const outFile = process.argv[7] ?? `/tmp/atlas-${zoom}.png`;

const scale = 256 * Math.pow(2, zoom);
const worldX = ((lng + 180) / 360) * scale;
const sinLat = Math.sin((lat * Math.PI) / 180);
const worldY = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;

const worldPxToLngLat = (x: number, y: number) => {
  const s = 256 * Math.pow(2, zoom);
  const lng2 = (x / s) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / s;
  const lat2 = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat: lat2, lng: lng2 };
};

const tl = worldPxToLngLat(worldX - width / 2, worldY - height / 2);
const br = worldPxToLngLat(worldX + width / 2, worldY + height / 2);
const padLng = Math.abs(br.lng - tl.lng) * 0.28;
const padLat = Math.abs(br.lat - tl.lat) * 0.28;
const box = {
  w: Math.min(tl.lng, br.lng) - padLng,
  s: Math.min(tl.lat, br.lat) - padLat,
  e: Math.max(tl.lng, br.lng) + padLng,
  n: Math.max(tl.lat, br.lat) + padLat,
};

const started = Date.now();
const scene = buildScene(box, zoom);
const buildMs = Date.now() - started;

const canvas = createCanvas(width, height);
const ctx = canvas.getContext('2d');
paintScene(
  ctx as unknown as CanvasRenderingContext2D,
  scene as never,
  { center: { lat, lng }, zoom, width, height } as never,
  { pixelRatio: 1 }
);

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, canvas.toBuffer('image/png'));
console.log(
  JSON.stringify(
    {
      outFile,
      zoom,
      buildMs,
      land: scene.land.length,
      urban: scene.urban.length,
      roads: scene.roads.length,
      blocks: scene.blocks.length,
      buildings: scene.buildings.length,
      labels: scene.labels.length,
      water: scene.water.length,
      rivers: scene.rivers.length,
      bytes: fs.statSync(outFile).size,
    },
    null,
    2
  )
);
