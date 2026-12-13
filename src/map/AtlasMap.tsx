import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Loader2, LocateFixed, MapPin, Minus, Plus, Search, X } from 'lucide-react';
import { VehicleCategoryIcon } from '../components/VehicleIcons.tsx';
import { apiFetch, apiUrl } from '../lib/api.ts';
import { TileBackground } from './TileBackground.tsx';
import { useTileSettings } from './tiles.ts';
import {
  type LatLng,
  type Scene,
  MAX_ZOOM,
  MIN_ZOOM,
  fetchScene,
  formatScaleBar,
  haversineKmClient,
  latLngToWorldPx,
  paintScene,
  scaleBarForView,
  sceneRequestUrl,
  unprojectPoint,
  worldPxToLatLng,
} from './engine.ts';

export type { LatLng };
export { haversineKmClient, latLngToWorldPx, worldPxToLatLng };

export interface MapClickEvent {
  detail?: {
    latLng?: LatLng | null;
  };
}

export interface MarkerDragEndEvent {
  latLng: {
    lat: () => number;
    lng: () => number;
  } | null;
}

interface AtlasMapContextValue {
  center: LatLng;
  zoom: number;
  width: number;
  height: number;
  latLngToContainerPx: (ll: LatLng) => { x: number; y: number };
  containerPxToLatLng: (x: number, y: number) => LatLng;
  setView: (nextCenter: LatLng, nextZoom?: number) => void;
  fitBounds: (points: LatLng[]) => void;
}

const AtlasMapContext = createContext<AtlasMapContextValue | null>(null);

export const MapsProvider: React.FC<{ apiKey?: string; children: React.ReactNode }> = ({
  children,
}) => <>{children}</>;
export const AidhMapProvider = MapsProvider;

interface AtlasMapProps {
  defaultCenter: LatLng;
  defaultZoom?: number;
  onClick?: (ev: MapClickEvent) => void;
  /** Fired when the person pans or zooms, not when the map recenters itself. */
  onMove?: () => void;
  className?: string;
  children?: React.ReactNode;
  /** Kept for API compatibility with the previous provider. */
  showAttribution?: boolean;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export const AidhMap: React.FC<AtlasMapProps> = ({
  defaultCenter,
  defaultZoom = 14,
  onClick,
  onMove,
  className = 'w-full h-full',
  children,
  showAttribution = true,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ width: 800, height: 500 });
  const [center, setCenter] = useState<LatLng>(defaultCenter);
  const [zoom, setZoom] = useState<number>(defaultZoom);
  const [scene, setScene] = useState<Scene | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [tileUnavailable, setTileUnavailable] = useState(false);
  const initializedRef = useRef(false);
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const announcedMoveRef = useRef(false);
  const [pixelRatio, setPixelRatio] = useState(() =>
    typeof window === 'undefined' ? 1 : Math.min(2, window.devicePixelRatio || 1)
  );

  useEffect(() => {
    if (!initializedRef.current && defaultCenter) {
      initializedRef.current = true;
      setCenter(defaultCenter);
    }
  }, [defaultCenter.lat, defaultCenter.lng]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: rect.width, height: rect.height });
      }
      setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const view = useMemo(
    () => ({ center, zoom, width: size.width, height: size.height }),
    [center.lat, center.lng, zoom, size.width, size.height]
  );

  /* -------------------------------------------------------- scene loading */
  const tileSettings = useTileSettings();
  // If the tile server refuses us (blocked hotlinking, offline phone, wrong URL),
  // fall back to the built-in ATLAS map instead of leaving a blank canvas.
  const raster = Boolean(tileSettings) && !tileUnavailable;

  useEffect(() => {
    setTileUnavailable(false);
  }, [tileSettings?.url, tileSettings?.maxZoom]);

  useEffect(() => {
    if (raster) {
      setLoading(false);
      setFailed(false);
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const url = sceneRequestUrl(view);
      setLoading(true);
      fetchScene(url, controller.signal)
        .then((next) => {
          if (cancelled) return;
          setScene(next);
          setFailed(false);
          setLoading(false);
        })
        .catch((error) => {
          if (cancelled || (error instanceof DOMException && error.name === 'AbortError')) return;
          setLoading(false);
          setFailed(true);
        });
    }, 160);

    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [raster, view.center.lat, view.center.lng, view.zoom, view.width, view.height]);

  /* ---------------------------------------------------------------- paint */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || raster) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const frame = window.requestAnimationFrame(() => {
      paintScene(context, scene, view, { pixelRatio, loading });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [scene, view, pixelRatio, loading, raster]);

  const latLngToContainerPx = useCallback(
    (ll: LatLng) => {
      const world = latLngToWorldPx(ll.lat, ll.lng, zoom);
      const centerWorld = latLngToWorldPx(center.lat, center.lng, zoom);
      return {
        x: size.width / 2 + (world.x - centerWorld.x),
        y: size.height / 2 + (world.y - centerWorld.y),
      };
    },
    [zoom, size.width, size.height, center.lat, center.lng]
  );

  const containerPxToLatLng = useCallback(
    (x: number, y: number) => unprojectPoint(x, y, view),
    [view]
  );

  const setView = useCallback((nextCenter: LatLng, nextZoom?: number) => {
    setCenter({
      lat: clamp(nextCenter.lat, -85.05112878, 85.05112878),
      lng: ((((nextCenter.lng + 180) % 360) + 360) % 360) - 180,
    });
    if (typeof nextZoom === 'number') {
      setZoom(clamp(nextZoom, MIN_ZOOM, MAX_ZOOM));
    }
  }, []);

  const fitBounds = useCallback(
    (points: LatLng[]) => {
      if (!points.length) return;
      if (points.length === 1) {
        setView(points[0], 15);
        return;
      }
      let minLat = 90;
      let maxLat = -90;
      let minLng = 180;
      let maxLng = -180;
      for (const point of points) {
        minLat = Math.min(minLat, point.lat);
        maxLat = Math.max(maxLat, point.lat);
        minLng = Math.min(minLng, point.lng);
        maxLng = Math.max(maxLng, point.lng);
      }
      const mid = { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 };
      const padW = Math.max(160, size.width - 140);
      const padH = Math.max(140, size.height - 140);
      let chosen = 15;
      for (let z = 16; z >= MIN_ZOOM; z -= 1) {
        const nw = latLngToWorldPx(maxLat, minLng, z);
        const se = latLngToWorldPx(minLat, maxLng, z);
        if (Math.abs(se.x - nw.x) <= padW && Math.abs(se.y - nw.y) <= padH) {
          chosen = z;
          break;
        }
      }
      setView(mid, chosen);
    },
    [size.width, size.height, setView]
  );

  /* --------------------------------------------------------- interactions */
  const gestureRef = useRef<{
    mode: 'drag' | 'pinch' | null;
    startX: number;
    startY: number;
    startCenter: LatLng;
    startZoom: number;
    pinchDistance: number;
    pinchCenter: { x: number; y: number };
    moved: boolean;
    pointerId: number;
  }>({
    mode: null,
    startX: 0,
    startY: 0,
    startCenter: center,
    startZoom: zoom,
    pinchDistance: 0,
    pinchCenter: { x: 0, y: 0 },
    moved: false,
    pointerId: -1,
  });
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());

  const zoomAround = useCallback(
    (nextZoomRaw: number, anchor: { x: number; y: number }) => {
      const nextZoom = clamp(nextZoomRaw, MIN_ZOOM, MAX_ZOOM);
      const geo = unprojectPoint(anchor.x, anchor.y, { center, zoom, width: size.width, height: size.height });
      const world = latLngToWorldPx(geo.lat, geo.lng, nextZoom);
      const nextCenter = worldPxToLatLng(
        world.x - (anchor.x - size.width / 2),
        world.y - (anchor.y - size.height / 2),
        nextZoom
      );
      setZoom(nextZoom);
      setCenter(nextCenter);
    },
    [center.lat, center.lng, zoom, size.width, size.height]
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      onMoveRef.current?.();
      const rect = el.getBoundingClientRect();
      const anchor = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      const direction = event.deltaY < 0 ? 1 : -1;
      const step = event.ctrlKey ? 0.5 : 0.35;
      zoomAround(zoom + direction * step, anchor);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom, zoomAround]);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    pointersRef.current.set(event.pointerId, {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    });
    event.currentTarget.setPointerCapture(event.pointerId);

    announcedMoveRef.current = false;
    if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      gestureRef.current.mode = 'pinch';
      onMoveRef.current?.();
      gestureRef.current.startZoom = zoom;
      gestureRef.current.pinchDistance = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      gestureRef.current.pinchCenter = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      gestureRef.current.moved = true;
      return;
    }

    gestureRef.current = {
      mode: 'drag',
      startX: event.clientX,
      startY: event.clientY,
      startCenter: center,
      startZoom: zoom,
      pinchDistance: 0,
      pinchCenter: { x: 0, y: 0 },
      moved: false,
      pointerId: event.pointerId,
    };
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (pointersRef.current.has(event.pointerId)) {
      pointersRef.current.set(event.pointerId, {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });
    }
    const gesture = gestureRef.current;

    if (gesture.mode === 'pinch' && pointersRef.current.size >= 2) {
      const [a, b] = [...pointersRef.current.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const factor = distance / gesture.pinchDistance;
      const nextZoom = clamp(gesture.startZoom + Math.log2(factor), MIN_ZOOM, MAX_ZOOM);
      zoomAround(nextZoom, gesture.pinchCenter);
      return;
    }

    if (gesture.mode !== 'drag') return;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (Math.hypot(dx, dy) > 4) gesture.moved = true;
    if (!gesture.moved) return;
    if (!announcedMoveRef.current) {
      announcedMoveRef.current = true;
      onMoveRef.current?.();
    }

    const startWorld = latLngToWorldPx(gesture.startCenter.lat, gesture.startCenter.lng, gesture.startZoom);
    const nextCenter = worldPxToLatLng(startWorld.x - dx, startWorld.y - dy, gesture.startZoom);
    setCenter(nextCenter);
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    pointersRef.current.delete(event.pointerId);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }

    if (gesture.mode === 'pinch') {
      if (pointersRef.current.size === 0) gesture.mode = null;
      return;
    }

    if (gesture.mode === 'drag' && !gesture.moved && onClick && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const latLng = unprojectPoint(event.clientX - rect.left, event.clientY - rect.top, view);
      onClick({ detail: { latLng } });
    }
    gesture.mode = null;
  };

  const ctxValue = useMemo<AtlasMapContextValue>(
    () => ({
      center,
      zoom,
      width: size.width,
      height: size.height,
      latLngToContainerPx,
      containerPxToLatLng,
      setView,
      fitBounds,
    }),
    [center, zoom, size.width, size.height, latLngToContainerPx, containerPxToLatLng, setView, fitBounds]
  );

  const scale = scaleBarForView(view);

  return (
    <AtlasMapContext.Provider value={ctxValue}>
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={(event) => {
          onMoveRef.current?.();
          const rect = event.currentTarget.getBoundingClientRect();
          zoomAround(zoom + 1, { x: event.clientX - rect.left, y: event.clientY - rect.top });
        }}
        className={`relative overflow-hidden select-none touch-none bg-[#c7dfea] cursor-grab active:cursor-grabbing ${className}`}
      >
        {raster && tileSettings ? (
          <TileBackground
            center={center}
            zoom={zoom}
            width={size.width}
            height={size.height}
            pixelRatio={pixelRatio}
            settings={tileSettings}
            onUnavailable={tileUnavailable ? undefined : () => setTileUnavailable(true)}
          />
        ) : (
          <canvas
            ref={canvasRef}
            className="absolute inset-0 w-full h-full"
            width={Math.max(1, Math.round(size.width * pixelRatio))}
            height={Math.max(1, Math.round(size.height * pixelRatio))}
            style={{ width: `${size.width}px`, height: `${size.height}px` }}
          />
        )}

        {children}

        {/* Own-map zoom controls */}
        <div
          className="absolute bottom-9 right-3 z-20 flex flex-col bg-white/95 backdrop-blur-sm border border-slate-200 rounded-xl shadow-md overflow-hidden"
          onPointerDown={(event) => event.stopPropagation()}
          onPointerUp={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              onMoveRef.current?.();
              zoomAround(zoom + 1, { x: size.width / 2, y: size.height / 2 });
            }}
            className="flex h-11 w-11 items-center justify-center border-b border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
            aria-label="Zoom in"
            title="Zoom in"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              onMoveRef.current?.();
              zoomAround(zoom - 1, { x: size.width / 2, y: size.height / 2 });
            }}
            className="flex h-11 w-11 items-center justify-center border-b border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
            aria-label="Zoom out"
            title="Zoom out"
          >
            <Minus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setView(defaultCenter, defaultZoom)}
            className="flex h-11 w-11 items-center justify-center text-slate-700 hover:bg-slate-100 cursor-pointer"
            aria-label="Recenter map"
            title="Recenter map"
          >
            <LocateFixed className="w-4 h-4" />
          </button>
        </div>

        {/* Scale bar */}
        <div className="absolute bottom-3 left-3 z-10 flex items-center gap-2 pointer-events-none">
          <div className="flex flex-col items-start gap-0.5">
            <div className="h-1.5 border-x border-b border-slate-700/70" style={{ width: `${Math.max(28, scale.px)}px` }} />
            <span className="text-[9px] font-semibold text-slate-700/90 bg-white/70 rounded px-1">
              {formatScaleBar(scale.meters)}
            </span>
          </div>
        </div>

        {showAttribution && (
          <div className="absolute bottom-1 right-2 z-10 bg-white/80 backdrop-blur-sm px-1.5 py-0.5 rounded text-[9px] text-slate-600 border border-slate-200/70 pointer-events-none">
            {raster && tileSettings
              ? `${tileSettings.attribution || 'Map tiles'} · z${zoom.toFixed(1)}`
              : `ATLAS · © Natural Earth / GeoNames · z${zoom.toFixed(1)}`}
          </div>
        )}

        {tileSettings && tileUnavailable && (
          <div className="absolute top-2.5 right-2.5 z-20 max-w-[230px] rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[10px] font-semibold text-amber-800">
            Street tiles unavailable — showing the built-in map. Check the phone&apos;s internet, or
            set another Tile URL in Admin → Settings → Map.
          </div>
        )}

        {loading && (
          <div className="absolute top-2.5 left-2.5 z-20 flex items-center gap-1.5 rounded-full bg-white/90 backdrop-blur px-2 py-1 text-[10px] font-semibold text-slate-600 border border-slate-200 shadow-sm pointer-events-none">
            <Loader2 className="w-3 h-3 animate-spin" />
            Map
          </div>
        )}

        {failed && (
          <div className="absolute top-2.5 right-2.5 z-20 rounded-lg bg-rose-50 border border-rose-200 px-2.5 py-1.5 text-[10px] font-semibold text-rose-700">
            Map data unavailable
          </div>
        )}

      </div>
    </AtlasMapContext.Provider>
  );
};

export const GoogleMap = AidhMap;

/* ------------------------------------------------------------------ pin */

interface PinProps {
  background?: string;
  borderColor?: string;
  glyphColor?: string;
}

export const Pin: React.FC<PinProps> = ({
  background = '#0f172a',
  borderColor = '#ffffff',
  glyphColor = '#ffffff',
}) => (
  <div className="relative flex flex-col items-center -translate-y-1/2 drop-shadow-md">
    <div
      className="w-7 h-7 rounded-full flex items-center justify-center border-2"
      style={{ backgroundColor: background, borderColor }}
    >
      <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: glyphColor }} />
    </div>
    <div
      className="w-2 h-2 rotate-45 -mt-1.5 border-r-2 border-b-2"
      style={{ backgroundColor: background, borderColor }}
    />
  </div>
);

interface MarkerProps {
  position: LatLng;
  draggable?: boolean;
  onDragEnd?: (ev: MarkerDragEndEvent) => void;
  onClick?: () => void;
  title?: string;
  children?: React.ReactNode;
}

export const AdvancedMarker: React.FC<MarkerProps> = ({
  position,
  draggable = false,
  onDragEnd,
  onClick,
  title,
  children,
}) => {
  const ctx = useContext(AtlasMapContext);
  const [dragPos, setDragPos] = useState<LatLng | null>(null);
  const dragRef = useRef<{ active: boolean; pointerId: number } | null>(null);

  if (!ctx) return null;
  const active = dragPos || position;
  const { x, y } = ctx.latLngToContainerPx(active);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (!draggable) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { active: true, pointerId: event.pointerId };
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!draggable || !dragRef.current?.active) return;
    event.stopPropagation();
    const parent = event.currentTarget.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    setDragPos(ctx.containerPxToLatLng(event.clientX - rect.left, event.clientY - rect.top));
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (draggable && dragRef.current?.active) {
      dragRef.current = null;
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // ignore
      }
      const final = dragPos || position;
      setDragPos(null);
      onDragEnd?.({ latLng: { lat: () => final.lat, lng: () => final.lng } });
    } else if (onClick) {
      onClick();
    }
  };

  return (
    <div
      title={title}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      style={{ position: 'absolute', left: `${x}px`, top: `${y}px`, transform: 'translate(-50%, -50%)' }}
      className={`z-10 ${draggable ? 'cursor-grab active:cursor-grabbing' : onClick ? 'cursor-pointer' : ''}`}
    >
      {children}
    </div>
  );
};

/* ------------------------------------------------------ place autocomplete */

interface PlaceAutocompleteProps {
  value: string;
  onChange: (val: string) => void;
  onPlaceSelected: (place: { address: string; lat: number; lng: number }) => void;
  placeholder?: string;
  biasCenter?: LatLng | null;
}

interface SuggestionMenuBox {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  /** The field has left the scrollport, so the list leaves with it. */
  hidden: boolean;
}

/** True when the field is fully outside the viewport or a scrolling ancestor. */
function fieldScrolledOut(node: HTMLElement, rect: DOMRect): boolean {
  if (rect.height <= 0) return false;
  let limitTop = 0;
  let limitBottom = window.innerHeight;
  let el: HTMLElement | null = node.parentElement;
  while (el) {
    const overflowY = window.getComputedStyle(el).overflowY;
    if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'hidden') {
      const bounds = el.getBoundingClientRect();
      if (bounds.height > 1) {
        limitTop = Math.max(limitTop, bounds.top);
        limitBottom = Math.min(limitBottom, bounds.bottom);
      }
    }
    el = el.parentElement;
  }
  return rect.bottom <= limitTop + 1 || rect.top >= limitBottom - 1;
}

/** Place the suggestion list on the input. Downward lists sit on the field's bottom edge. */
function readSuggestionMenuBox(node: HTMLElement, menu: HTMLElement | null): SuggestionMenuBox | null {
  const rect = node.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const bottomGap = window.innerWidth < 1024 ? 88 : 12;
  const spaceBelow = window.innerHeight - rect.bottom - bottomGap;
  const spaceAbove = rect.top - 12;
  const openUp = spaceBelow < 160 && spaceAbove > spaceBelow;
  const maxHeight = Math.round(Math.max(96, Math.min(256, openUp ? spaceAbove : spaceBelow)));
  let top = rect.bottom + 4;
  if (openUp) {
    // A short list is only as tall as its rows. Sit that box on the field, not the max height.
    if (menu) menu.style.maxHeight = `${maxHeight}px`;
    const height = menu && menu.offsetHeight > 0 ? menu.offsetHeight : maxHeight;
    top = rect.top - height - 4;
  }
  return {
    // 4px gap matches the field edge. No viewport clamp: the list leaves with the field.
    top: Math.round(top),
    left: Math.round(rect.left),
    width: Math.round(rect.width),
    maxHeight,
    hidden: fieldScrolledOut(node, rect),
  };
}

function paintSuggestionMenu(menu: HTMLElement, box: SuggestionMenuBox) {
  menu.style.top = `${box.top}px`;
  menu.style.left = `${box.left}px`;
  menu.style.width = `${box.width}px`;
  menu.style.maxHeight = `${box.maxHeight}px`;
  menu.style.visibility = box.hidden ? 'hidden' : 'visible';
}

export const PlaceAutocompleteInput: React.FC<PlaceAutocompleteProps> = ({
  value,
  onChange,
  onPlaceSelected,
  placeholder = 'Search destination address',
  biasCenter,
}) => {
  const [suggestions, setSuggestions] = useState<Array<{ address: string; lat: number; lng: number }>>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const [menuBox, setMenuBox] = useState<SuggestionMenuBox | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLUListElement | null>(null);
  const pickedRef = useRef(false);

  const measure = useCallback(() => {
    const node = inputRef.current;
    if (!node) return;
    const next = readSuggestionMenuBox(node, menuRef.current);
    if (!next) return;
    if (menuRef.current) paintSuggestionMenu(menuRef.current, next);
    setMenuBox((prev) =>
      prev &&
      prev.top === next.top &&
      prev.left === next.left &&
      prev.width === next.width &&
      prev.maxHeight === next.maxHeight &&
      prev.hidden === next.hidden
        ? prev
        : next
    );
  }, []);

  useEffect(() => {
    const query = value.trim();
    if (query.length < 2) {
      setSuggestions([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ q: query });
        if (biasCenter) {
          params.set('lat', String(biasCenter.lat));
          params.set('lng', String(biasCenter.lng));
        }
        const data = await apiFetch<{ suggestions?: Array<{ address: string; lat: number; lng: number }> }>(
          null,
          `/api/places/autocomplete?${params.toString()}`
        );
        if (!cancelled) {
          setSuggestions(data.suggestions || []);
          setActive(0);
          measure();
        }
      } catch {
        if (!cancelled) setSuggestions([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [value, biasCenter?.lat, biasCenter?.lng, measure]);

  // Re-apply after every commit so a render cannot leave the portaled list behind the field.
  useLayoutEffect(() => {
    if (open) measure();
  });

  useEffect(() => {
    const onDocDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (wrapRef.current?.contains(target)) return;
      // The list is portaled to document.body. A press on a suggestion must
      // not close the menu before the click selects it.
      if (target instanceof Element && target.closest('[role="listbox"]')) return;
      setOpen(false);
    };
    // Scroll does not bubble. Capture on document includes the booking panel,
    // which is its own overflow box; a window listener never sees that scroll.
    const onReposition = () => measure();
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('scroll', onReposition, true);
    window.addEventListener('scroll', onReposition, true);
    window.addEventListener('resize', onReposition);
    const viewport = window.visualViewport;
    viewport?.addEventListener('resize', onReposition);
    viewport?.addEventListener('scroll', onReposition);
    // Follow the field on every frame while the list is open, including scrolls
    // that do not deliver an event until they end.
    let frame = 0;
    const track = () => {
      if (open) measure();
      frame = window.requestAnimationFrame(track);
    };
    if (open) frame = window.requestAnimationFrame(track);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('scroll', onReposition, true);
      window.removeEventListener('scroll', onReposition, true);
      window.removeEventListener('resize', onReposition);
      viewport?.removeEventListener('resize', onReposition);
      viewport?.removeEventListener('scroll', onReposition);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [measure, open]);

  const select = (item: { address: string; lat: number; lng: number }) => {
    pickedRef.current = true;
    onChange(item.address);
    onPlaceSelected(item);
    setSuggestions([]);
    setOpen(false);
  };

  const showMenu = open && value.trim().length >= 2;

  return (
    <div ref={wrapRef} className="relative z-40">
      <div className="relative flex items-center">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          value={value}
          autoComplete="off"
          role="combobox"
          aria-expanded={showMenu}
          aria-autocomplete="list"
          onChange={(event) => {
            pickedRef.current = false;
            onChange(event.target.value);
            setOpen(true);
            measure();
          }}
          onFocus={() => {
            if (pickedRef.current) {
              pickedRef.current = false;
              return;
            }
            if (value.trim().length >= 2) setOpen(true);
            measure();
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setOpen(false);
              return;
            }
            if (!open || suggestions.length === 0) return;
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setActive((index) => (index + 1) % suggestions.length);
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActive((index) => (index - 1 + suggestions.length) % suggestions.length);
            } else if (event.key === 'Enter') {
              event.preventDefault();
              select(suggestions[active] || suggestions[0]);
            }
          }}
          placeholder={placeholder}
          className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-8 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
        />
        {(value || loading) && (
          <button
            type="button"
            onClick={() => {
              onChange('');
              setSuggestions([]);
              setOpen(false);
            }}
            className="absolute right-2.5 text-slate-400 hover:text-slate-700 cursor-pointer"
            aria-label="Clear address"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <X className="w-4 h-4" />}
          </button>
        )}
      </div>

      {showMenu &&
        menuBox &&
        createPortal(
          <ul
            ref={menuRef}
            role="listbox"
            onMouseDown={(event) => event.stopPropagation()}
            className="fixed z-[200] max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl divide-y divide-slate-100"
            style={{
              top: menuBox.top,
              left: menuBox.left,
              width: menuBox.width,
              maxHeight: menuBox.maxHeight,
              visibility: menuBox.hidden ? 'hidden' : 'visible',
            }}
          >
            {loading && suggestions.length === 0 ? (
              <li className="px-3 py-3 text-sm text-slate-500">Searching Truro addresses…</li>
            ) : suggestions.length === 0 ? (
              <li className="px-3 py-3 text-sm text-slate-500">No matching addresses. Try a street name in Truro.</li>
            ) : (
              suggestions.map((item, index) => (
                <li key={`${item.address}-${index}`} role="option" aria-selected={index === active}>
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => select(item)}
                    className={`flex min-h-11 w-full items-start gap-2 px-3 py-2.5 text-left text-sm cursor-pointer ${
                      index === active ? 'bg-amber-50 text-slate-950' : 'text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    <span>{item.address}</span>
                  </button>
                </li>
              ))
            )}
          </ul>,
          document.body
        )}
    </div>
  );
};

/* ---------------------------------------------------------------- routing */

/** The router answers with [lng, lat] tuples; every other layer uses objects. */
type RawPoint = LatLng | [number, number] | [string, string];

function toLatLng(point: RawPoint | null | undefined): LatLng | null {
  if (!point) return null;
  if (Array.isArray(point)) {
    const lng = Number(point[0]);
    const lat = Number(point[1]);
    return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
  }
  const lat = Number(point.lat);
  const lng = Number(point.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

interface RouteLayerProps {
  origin: LatLng | null;
  destination: LatLng | null;
  strokeColor?: string;
  onRouteComputed?: (metrics: {
    distanceKm: number;
    durationMin: number;
    source: string;
  }) => void;
}

export const RouteLayer: React.FC<RouteLayerProps> = ({
  origin,
  destination,
  strokeColor = '#0f172a',
  onRouteComputed,
}) => {
  const ctx = useContext(AtlasMapContext);
  const [path, setPath] = useState<LatLng[]>([]);
  const callbackRef = useRef(onRouteComputed);
  callbackRef.current = onRouteComputed;

  const start = toLatLng(origin);
  const end = toLatLng(destination);

  useEffect(() => {
    // A ride without coordinates (or one that is still loading) must not reach
    // the polyline: "NaN,NaN" points break the whole SVG layer.
    if (!start || !end) {
      setPath([]);
      return;
    }
    let cancelled = false;

    const origin = start as LatLng;
    const destination = end as LatLng;

    async function compute() {
      try {
        const params = new URLSearchParams({
          originLat: String(origin.lat),
          originLng: String(origin.lng),
          destLat: String(destination.lat),
          destLng: String(destination.lng),
        });
        const response = await fetch(apiUrl(`/api/route?${params.toString()}`));
        if (!response.ok) throw new Error('Route failed');
        const data = (await response.json()) as {
          path?: LatLng[];
          distanceKm?: number;
          durationMin?: number;
          source?: string;
        };
        if (cancelled) return;
        const served = (data.path || [])
          .map((point) => toLatLng(point as unknown as RawPoint))
          .filter((point): point is LatLng => point !== null);
        const points = served.length >= 2 ? served : [origin, destination];
        setPath(points);
        ctx?.fitBounds(points);
        callbackRef.current?.({
          distanceKm: data.distanceKm || haversineKmClient(origin, destination),
          durationMin: data.durationMin || 5,
          source: data.source || 'atlas',
        });
      } catch {
        if (cancelled) return;
        setPath([origin, destination]);
        ctx?.fitBounds([origin, destination]);
        const straight = haversineKmClient(origin, destination);
        const km = Math.max(0.4, Number((straight * 1.2).toFixed(2)));
        callbackRef.current?.({ distanceKm: km, durationMin: Math.max(3, Math.round((km / 30) * 60)), source: 'atlas-direct' });
      }
    }

    void compute();
    return () => {
      cancelled = true;
    };
  }, [start?.lat, start?.lng, end?.lat, end?.lng]);

  if (!ctx || path.length < 2) return null;

  const projected = path
    .map((point) => toLatLng(point))
    .filter((point): point is LatLng => point !== null)
    .map((point) => ctx.latLngToContainerPx(point))
    .filter((px) => Number.isFinite(px.x) && Number.isFinite(px.y));

  if (projected.length < 2) return null;

  const points = projected.map((px) => `${px.x.toFixed(1)},${px.y.toFixed(1)}`).join(' ');

  return (
    <svg width={ctx.width} height={ctx.height} className="absolute inset-0 pointer-events-none z-[5]">
      <polyline points={points} fill="none" stroke="#ffffff" strokeWidth={9} strokeLinecap="round" strokeLinejoin="round" strokeOpacity={0.95} />
      <polyline points={points} fill="none" stroke={strokeColor} strokeWidth={4.5} strokeLinecap="round" strokeLinejoin="round" strokeOpacity={0.95} />
    </svg>
  );
};

export const SelfLocationMarker: React.FC<{ position: LatLng; accuracyMeters?: number | null }> = ({
  position,
  accuracyMeters,
}) => {
  const ctx = useContext(AtlasMapContext);
  if (!ctx) return null;
  const { x, y } = ctx.latLngToContainerPx(position);
  const metersPerPixel = (156543.03392 * Math.cos((position.lat * Math.PI) / 180)) / 2 ** ctx.zoom;
  const raw =
    accuracyMeters != null && Number.isFinite(accuracyMeters) && accuracyMeters > 0 && metersPerPixel > 0
      ? accuracyMeters / metersPerPixel
      : 0;
  // A multi-kilometre reading would paint the whole map. Keep a large ring so
  // the fix still looks coarse, without covering every street.
  const cap = Math.max(36, Math.min(ctx.width, ctx.height) * 0.42);
  const radius = Math.min(raw, cap);
  return (
    <div
      data-you-are-here="true"
      data-lat={position.lat}
      data-lng={position.lng}
      title="You are here"
      aria-label="You are here"
      className="pointer-events-none absolute z-[15]"
      style={{ left: `${x}px`, top: `${y}px` }}
    >
      {radius > 4 && (
        <div
          className="absolute rounded-full border border-sky-600/40 bg-sky-500/20"
          style={{
            width: radius * 2,
            height: radius * 2,
            left: -radius,
            top: -radius,
          }}
        />
      )}
      <div className="absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-sky-600 shadow-md" />
    </div>
  );
};

export const MapRecenterController: React.FC<{ center: LatLng | null; zoom?: number }> = ({
  center,
  zoom,
}) => {
  const ctx = useContext(AtlasMapContext);
  const previousRef = useRef('');

  useEffect(() => {
    if (!ctx || !center) return;
    const key = `${center.lat.toFixed(5)},${center.lng.toFixed(5)}`;
    if (key !== previousRef.current) {
      previousRef.current = key;
      ctx.setView(center, zoom);
    }
  }, [ctx, center?.lat, center?.lng, zoom]);

  return null;
};

/* --------------------------------------------------------------- vehicles */

export interface MapMarkerVehicle {
  id: number | string;
  lat: number;
  lng: number;
  title: string;
  subtitle?: string;
  iconKey?: string;
  isBusy?: boolean;
}

export const VehicleMarkerWithPopup: React.FC<{ marker: MapMarkerVehicle }> = ({ marker }) => {
  const [open, setOpen] = useState(false);
  return (
    <AdvancedMarker
      position={{ lat: marker.lat, lng: marker.lng }}
      onClick={() => setOpen((value) => !value)}
      title={marker.title}
    >
      <div className="relative">
        <div
          className={`flex items-center justify-center w-9 h-9 rounded-full shadow-md border-2 ${
            marker.isBusy ? 'bg-amber-500 border-white' : 'bg-white border-slate-900'
          }`}
        >
          <VehicleCategoryIcon
            iconKey={marker.iconKey}
            className="w-5 h-5"
            color={marker.isBusy ? '#ffffff' : '#0f172a'}
          />
        </div>
        {open && (
          <div
            onPointerDown={(event) => event.stopPropagation()}
            className="absolute bottom-11 left-1/2 -translate-x-1/2 z-30 w-48 rounded-lg border border-slate-200 bg-white p-2.5 shadow-xl text-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <p className="font-semibold text-slate-900 leading-tight">{marker.title}</p>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  setOpen(false);
                }}
                className="text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {marker.subtitle && <p className="text-slate-600 mt-1 leading-snug">{marker.subtitle}</p>}
          </div>
        )}
      </div>
    </AdvancedMarker>
  );
};
