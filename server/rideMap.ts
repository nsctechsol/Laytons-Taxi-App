import { createCanvas, loadImage } from '@napi-rs/canvas';
import { mapRoute } from './map/index.ts';

const TILE = 256;
const WIDTH = 640;
const HEIGHT = 360;
const tileCache = new Map<string, Buffer>();

export interface MapPoint {
  lat: number;
  lng: number;
}

function worldX(lng: number, zoom: number): number {
  return ((lng + 180) / 360) * TILE * 2 ** zoom;
}

function worldY(lat: number, zoom: number): number {
  const clamped = Math.max(-85, Math.min(85, lat));
  const rad = (clamped * Math.PI) / 180;
  const merc = Math.log(Math.tan(Math.PI / 4 + rad / 2));
  return ((1 - merc / Math.PI) / 2) * TILE * 2 ** zoom;
}

function chooseZoom(pickup: MapPoint, dropoff: MapPoint): number {
  for (let zoom = 16; zoom >= 12; zoom -= 1) {
    const dx = Math.abs(worldX(pickup.lng, zoom) - worldX(dropoff.lng, zoom));
    const dy = Math.abs(worldY(pickup.lat, zoom) - worldY(dropoff.lat, zoom));
    if (dx < WIDTH - 120 && dy < HEIGHT - 120) return zoom;
  }
  return 12;
}

async function tilePng(zoom: number, x: number, y: number): Promise<Buffer | null> {
  const n = 2 ** zoom;
  const wrappedX = ((x % n) + n) % n;
  if (y < 0 || y >= n) return null;
  const key = `${zoom}/${wrappedX}/${y}`;
  const cached = tileCache.get(key);
  if (cached) return cached;
  try {
    const response = await fetch(`https://tile.openstreetmap.org/${key}.png`, {
      headers: { 'User-Agent': 'LaytonsTaxi/1.0 (https://laytonstaxi.ca; ride receipt map)' },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    tileCache.set(key, buffer);
    if (tileCache.size > 240) {
      const oldest = tileCache.keys().next().value;
      if (oldest) tileCache.delete(oldest);
    }
    return buffer;
  } catch {
    return null;
  }
}

function drawPin(
  ctx: ReturnType<ReturnType<typeof createCanvas>['getContext']>,
  x: number,
  y: number,
  fill: string,
  letter: string
): void {
  ctx.beginPath();
  ctx.arc(x, y, 13, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, 10, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 12px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(letter, x, y + 0.5);
}

/** A street-map picture of the pickup, the drop-off, and the path between them. */
export async function renderRideMap(input: {
  pickup: MapPoint;
  dropoff: MapPoint;
  path?: MapPoint[];
}): Promise<Buffer | null> {
  try {
    const zoom = chooseZoom(input.pickup, input.dropoff);
    const centerX = (worldX(input.pickup.lng, zoom) + worldX(input.dropoff.lng, zoom)) / 2;
    const centerY = (worldY(input.pickup.lat, zoom) + worldY(input.dropoff.lat, zoom)) / 2;
    const originX = centerX - WIDTH / 2;
    const originY = centerY - HEIGHT / 2;
    const canvas = createCanvas(WIDTH, HEIGHT);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#dbe7ef';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    const x0 = Math.floor(originX / TILE);
    const y0 = Math.floor(originY / TILE);
    const x1 = Math.floor((originX + WIDTH) / TILE);
    const y1 = Math.floor((originY + HEIGHT) / TILE);
    for (let tileX = x0; tileX <= x1; tileX += 1) {
      for (let tileY = y0; tileY <= y1; tileY += 1) {
        const png = await tilePng(zoom, tileX, tileY);
        if (!png) continue;
        const image = await loadImage(png);
        ctx.drawImage(image, tileX * TILE - originX, tileY * TILE - originY, TILE, TILE);
      }
    }

    const project = (point: MapPoint) => ({
      x: worldX(point.lng, zoom) - originX,
      y: worldY(point.lat, zoom) - originY,
    });
    const route = input.path && input.path.length > 1 ? input.path : routeBetween(input.pickup, input.dropoff);
    if (route.length > 1) {
      const stroke = (width: number, color: string) => {
        ctx.beginPath();
        route.forEach((point, index) => {
          const pixel = project(point);
          if (index === 0) ctx.moveTo(pixel.x, pixel.y);
          else ctx.lineTo(pixel.x, pixel.y);
        });
        ctx.lineWidth = width;
        ctx.strokeStyle = color;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();
      };
      stroke(8, '#ffffff');
      stroke(4, '#0f172a');
    }

    const pickupPx = project(input.pickup);
    const dropPx = project(input.dropoff);
    drawPin(ctx, pickupPx.x, pickupPx.y, '#16a34a', 'A');
    drawPin(ctx, dropPx.x, dropPx.y, '#d97706', 'B');

    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.fillRect(WIDTH - 148, HEIGHT - 22, 140, 16);
    ctx.fillStyle = '#475569';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText('© OpenStreetMap', WIDTH - 12, HEIGHT - 14);

    return canvas.toBuffer('image/png');
  } catch (err) {
    console.error('Ride map image failed:', err instanceof Error ? err.message : err);
    return null;
  }
}

function routeBetween(pickup: MapPoint, dropoff: MapPoint): MapPoint[] {
  try {
    const route = mapRoute(pickup.lat, pickup.lng, dropoff.lat, dropoff.lng);
    return route.path.map(([lng, lat]) => ({ lat, lng }));
  } catch {
    return [pickup, dropoff];
  }
}
