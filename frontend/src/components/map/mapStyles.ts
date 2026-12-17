import type { Map as MapLibreMap, StyleSpecification } from 'maplibre-gl';
import type { InspectionStatus } from '../../types/domain';

export type BaseMapId = 'pnoa' | 'osm' | 'hybrid';

export interface BaseMapOption {
  id: BaseMapId;
  label: string;
  shortLabel: string;
  description: string;
  attribution: string;
}

export const BASE_MAP_OPTIONS: BaseMapOption[] = [
  {
    id: 'pnoa',
    label: 'Ortofoto PNOA (IGN)',
    shortLabel: 'PNOA',
    description: 'Ortofotografía aérea oficial de máxima actualidad (IGN España).',
    attribution: '© Instituto Geográfico Nacional (PNOA)',
  },
  {
    id: 'osm',
    label: 'Callejero (OSM)',
    shortLabel: 'Callejero',
    description: 'Cartografía base de red viaria, parcelas y toponimia.',
    attribution: '© OpenStreetMap contributors',
  },
  {
    id: 'hybrid',
    label: 'Híbrido (PNOA + Etiquetas)',
    shortLabel: 'Híbrido',
    description: 'Ortofoto PNOA con superposición de red viaria y toponimia oficial.',
    attribution: '© Instituto Geográfico Nacional (PNOA / IGN Base)',
  },
];

export const PNOA_WMTS_TILE_URL =
  'https://www.ign.es/wmts/pnoa-ma?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=OI.OrthoimageCoverage&STYLE=default&TILEMATRIXSET=GoogleMapsCompatible&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/jpeg';

export const IGN_BASE_ORTO_OVERLAY_URL =
  'https://www.ign.es/wmts/ign-base?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=IGNBaseOrto&STYLE=default&TILEMATRIXSET=GoogleMapsCompatible&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/png';

export const OSM_RASTER_TILE_URL =
  'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

export const BASE_LAYER_IDS = {
  pnoa: 'basemap-pnoa-layer',
  osm: 'basemap-osm-layer',
  ignLabels: 'basemap-ign-labels-layer',
} as const;

export const DEFAULT_MAP_CENTER: [number, number] = [-1.1307, 37.9922];
export const DEFAULT_MAP_ZOOM = 13;

export const STATUS_COLORS: Record<InspectionStatus, string> = {
  incidencia: '#dc2626',
  avance: '#16a34a',
  control_calidad: '#2563eb',
  pendiente: '#d97706',
};

export const REFERENCE_LAYER_PALETTE = [
  '#0284c7',
  '#7c3aed',
  '#0d9488',
  '#ea580c',
  '#db2777',
  '#4f46e5',
];

/**
 * Construye el estilo inicial de MapLibre GL JS con los tres mapas base
 * precargados como capas conmutables por visibilidad. De este modo el cambio
 * entre PNOA, Callejero e Híbrido es instantáneo y no destruye las capas
 * dinámicas de inspecciones ni las capas de referencia.
 */
export function buildBaseMapStyle(initialBaseMap: BaseMapId = 'pnoa'): StyleSpecification {
  const showPnoa = initialBaseMap === 'pnoa' || initialBaseMap === 'hybrid';
  const showOsm = initialBaseMap === 'osm';
  const showLabels = initialBaseMap === 'hybrid';

  return {
    version: 8,
    name: 'Seguimiento de Obra GIS',
    glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
    sources: {
      'basemap-pnoa': {
        type: 'raster',
        tiles: [PNOA_WMTS_TILE_URL],
        tileSize: 256,
        maxzoom: 20,
        attribution: '© Instituto Geográfico Nacional (PNOA)',
      },
      'basemap-osm': {
        type: 'raster',
        tiles: [OSM_RASTER_TILE_URL],
        tileSize: 256,
        maxzoom: 19,
        attribution: '© OpenStreetMap contributors',
      },
      'basemap-ign-labels': {
        type: 'raster',
        tiles: [IGN_BASE_ORTO_OVERLAY_URL],
        tileSize: 256,
        maxzoom: 20,
        attribution: '© Instituto Geográfico Nacional (IGN Base)',
      },
    },
    layers: [
      {
        id: 'background-canvas',
        type: 'background',
        paint: {
          'background-color': '#e2e8f0',
        },
      },
      {
        id: BASE_LAYER_IDS.pnoa,
        type: 'raster',
        source: 'basemap-pnoa',
        layout: {
          visibility: showPnoa ? 'visible' : 'none',
        },
      },
      {
        id: BASE_LAYER_IDS.osm,
        type: 'raster',
        source: 'basemap-osm',
        layout: {
          visibility: showOsm ? 'visible' : 'none',
        },
      },
      {
        id: BASE_LAYER_IDS.ignLabels,
        type: 'raster',
        source: 'basemap-ign-labels',
        layout: {
          visibility: showLabels ? 'visible' : 'none',
        },
        paint: {
          'raster-opacity': 0.92,
        },
      },
    ],
  };
}

/**
 * Conmuta la visibilidad de las capas base sin recargar el estilo del mapa.
 */
export function applyBaseMapVisibility(map: MapLibreMap, baseMap: BaseMapId): void {
  const showPnoa = baseMap === 'pnoa' || baseMap === 'hybrid';
  const showOsm = baseMap === 'osm';
  const showLabels = baseMap === 'hybrid';

  if (map.getLayer(BASE_LAYER_IDS.pnoa)) {
    map.setLayoutProperty(BASE_LAYER_IDS.pnoa, 'visibility', showPnoa ? 'visible' : 'none');
  }
  if (map.getLayer(BASE_LAYER_IDS.osm)) {
    map.setLayoutProperty(BASE_LAYER_IDS.osm, 'visibility', showOsm ? 'visible' : 'none');
  }
  if (map.getLayer(BASE_LAYER_IDS.ignLabels)) {
    map.setLayoutProperty(BASE_LAYER_IDS.ignLabels, 'visibility', showLabels ? 'visible' : 'none');
  }
}

const WMS_CONTROLLED_PARAMS = new Set([
  'service',
  'request',
  'version',
  'srs',
  'crs',
  'styles',
  'format',
  'transparent',
  'width',
  'height',
  'bbox',
]);

/**
 * Normaliza una URL de servicio WMS para que funcione como fuente raster de
 * MapLibre GL JS con proyección Web Mercator (`{bbox-epsg-3857}`), limpiando
 * parámetros WMS previos (p. ej. `REQUEST=GetCapabilities`) para evitar duplicados.
 */
export function buildWmsTileUrl(sourceUrl: string, wmsLayers?: string | null): string {
  const trimmed = sourceUrl.trim();
  if (!trimmed) return '';

  // Si el usuario ya introdujo el marcador de plantilla MapLibre, se respeta.
  if (trimmed.includes('{bbox-epsg-3857}')) {
    return trimmed;
  }

  const explicitLayers = wmsLayers?.trim() ?? '';

  try {
    const parsed = new URL(trimmed);
    const preserved = new URLSearchParams();
    let existingLayers = '';

    parsed.searchParams.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (lower === 'layers') {
        if (!explicitLayers && value.trim()) {
          existingLayers = value.trim();
        }
        return;
      }
      if (!WMS_CONTROLLED_PARAMS.has(lower)) {
        preserved.append(key, value);
      }
    });

    preserved.set('SERVICE', 'WMS');
    preserved.set('REQUEST', 'GetMap');
    preserved.set('VERSION', '1.1.1');
    preserved.set('SRS', 'EPSG:3857');
    preserved.set('STYLES', '');
    preserved.set('FORMAT', 'image/png');
    preserved.set('TRANSPARENT', 'true');
    preserved.set('WIDTH', '256');
    preserved.set('HEIGHT', '256');

    const finalLayers = explicitLayers || existingLayers;
    if (finalLayers) {
      preserved.set('LAYERS', finalLayers);
    }

    // Se concatena BBOX sin codificar llaves para que MapLibre resuelva la plantilla
    const baseWithoutQuery = `${parsed.origin}${parsed.pathname}`;
    return `${baseWithoutQuery}?${preserved.toString()}&BBOX={bbox-epsg-3857}`;
  } catch {
    const separator = trimmed.includes('?') ? '&' : '?';
    const params = new URLSearchParams({
      SERVICE: 'WMS',
      REQUEST: 'GetMap',
      VERSION: '1.1.1',
      SRS: 'EPSG:3857',
      STYLES: '',
      FORMAT: 'image/png',
      TRANSPARENT: 'true',
      WIDTH: '256',
      HEIGHT: '256',
    });

    if (explicitLayers) {
      params.set('LAYERS', explicitLayers);
    }

    return `${trimmed}${separator}${params.toString()}&BBOX={bbox-epsg-3857}`;
  }
}
