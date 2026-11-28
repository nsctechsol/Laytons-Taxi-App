/**
 * Compatibility layer.
 *
 * The original implementation rendered third-party raster tiles. The app now
 * ships its own ATLAS map engine (canvas renderer + self-hosted vector scenes),
 * so every portal keeps importing the same components and simply gets the
 * owned map underneath.
 */
export * from '../map/AtlasMap.tsx';
