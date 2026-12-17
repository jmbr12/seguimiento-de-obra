import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import maplibregl, {
  type GeoJSONSource,
  type GeoJSONSourceSpecification,
  type Map as MapLibreMap,
  type MapLayerMouseEvent,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { AlertTriangle, ChevronDown, ChevronUp, Crosshair, Loader2 } from 'lucide-react';
import {
  STATUS_META,
  type InspectionGeoJSONCollection,
  type InspectionStatus,
  type ReferenceLayer,
} from '../../types/domain';
import {
  applyBaseMapVisibility,
  buildBaseMapStyle,
  buildWmsTileUrl,
  DEFAULT_MAP_CENTER,
  DEFAULT_MAP_ZOOM,
  REFERENCE_LAYER_PALETTE,
  STATUS_COLORS,
  type BaseMapId,
} from './mapStyles';

export interface GisViewerProps {
  data: InspectionGeoJSONCollection | null;
  referenceLayers: ReferenceLayer[];
  visibleLayerIds: Record<string, boolean>;
  baseMap: BaseMapId;
  initialCenter?: [number, number];
  initialZoom?: number;
  selectedInspectionId?: string | null;
  onSelectInspection: (inspectionId: string) => void;
  fitBoundsSignal?: number;
  isLoading?: boolean;
}

const INSPECTIONS_SOURCE_ID = 'inspections-source';
const CLUSTERS_LAYER_ID = 'inspections-clusters';
const CLUSTER_COUNT_LAYER_ID = 'inspections-cluster-count';
const SELECTED_RING_LAYER_ID = 'inspections-selected-ring';
const UNCLUSTERED_LAYER_ID = 'inspections-unclustered';

const EMPTY_COLLECTION: InspectionGeoJSONCollection = {
  type: 'FeatureCollection',
  features: [],
};

const STATUS_ORDER: InspectionStatus[] = [
  'incidencia',
  'avance',
  'control_calidad',
  'pendiente',
];

function getRefSourceId(layerId: string): string {
  return `ref-src-${layerId}`;
}

function getRefSublayerIds(layer: ReferenceLayer): string[] {
  if (layer.layer_type === 'wms') {
    return [`ref-lyr-${layer.id}-wms`];
  }
  return [
    `ref-lyr-${layer.id}-fill`,
    `ref-lyr-${layer.id}-outline`,
    `ref-lyr-${layer.id}-line`,
    `ref-lyr-${layer.id}-point`,
    `ref-lyr-${layer.id}-label`,
  ];
}

function readStyleString(
  config: Record<string, unknown> | undefined,
  key: string,
  fallback: string,
): string {
  const val = config?.[key];
  return typeof val === 'string' && val.trim().length > 0 ? val : fallback;
}

function readStyleNumber(
  config: Record<string, unknown> | undefined,
  key: string,
  fallback: number,
): number {
  const val = config?.[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

/**
 * Crea el nodo DOM seguro para el tooltip al pasar el ratón por un punto.
 * Evita innerHTML para prevenir cualquier inyección de HTML en notas o PK.
 */
function buildHoverPopupNode(props: Record<string, unknown>): HTMLElement {
  const root = document.createElement('div');
  root.className = 'text-xs leading-snug text-slate-800 max-w-[220px]';

  const header = document.createElement('div');
  header.className = 'flex items-center justify-between gap-2 mb-1';

  const statusKey = String(props.status ?? 'pendiente') as InspectionStatus;
  const meta = STATUS_META[statusKey] ?? STATUS_META.pendiente;

  const badge = document.createElement('span');
  badge.className = 'inline-flex items-center gap-1 font-semibold';
  const dot = document.createElement('span');
  dot.className = 'inline-block w-2 h-2 rounded-full';
  dot.style.backgroundColor = meta.color;
  badge.appendChild(dot);
  badge.appendChild(document.createTextNode(meta.label));
  header.appendChild(badge);

  if (props.short_code) {
    const code = document.createElement('span');
    code.className = 'font-mono text-[11px] text-slate-500';
    code.textContent = String(props.short_code);
    header.appendChild(code);
  }
  root.appendChild(header);

  const frontLine = document.createElement('div');
  frontLine.className = 'font-medium text-slate-900 truncate';
  const frontLabel = [props.front_code, props.front_name].filter(Boolean).join(' · ');
  frontLine.textContent = frontLabel || 'Sin frente asignado';
  root.appendChild(frontLine);

  if (props.pk_raw) {
    const pkLine = document.createElement('div');
    pkLine.className = 'text-slate-600 mt-0.5';
    pkLine.textContent = `PK: ${String(props.pk_raw)}`;
    root.appendChild(pkLine);
  }

  if (props.note) {
    const noteText = String(props.note).trim();
    if (noteText) {
      const noteEl = document.createElement('p');
      noteEl.className = 'text-slate-600 mt-1 line-clamp-2';
      noteEl.textContent = noteText.length > 90 ? `${noteText.slice(0, 87)}…` : noteText;
      root.appendChild(noteEl);
    }
  }

  return root;
}

export function GisViewer({
  data,
  referenceLayers,
  visibleLayerIds,
  baseMap,
  initialCenter,
  initialZoom,
  selectedInspectionId,
  onSelectInspection,
  fitBoundsSignal,
  isLoading = false,
}: GisViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const managedRefIdsRef = useRef<Map<string, { sourceId: string; layerIds: string[] }>>(
    new Map(),
  );
  const onSelectRef = useRef(onSelectInspection);
  const latestDataRef = useRef<InspectionGeoJSONCollection>(data ?? EMPTY_COLLECTION);
  const lastHandledFitSignalRef = useRef(0);

  const [mapReady, setMapReady] = useState(false);
  const [mapInitError, setMapInitError] = useState<string | null>(null);
  const [legendExpanded, setLegendExpanded] = useState(true);

  latestDataRef.current = data ?? EMPTY_COLLECTION;

  useEffect(() => {
    onSelectRef.current = onSelectInspection;
  }, [onSelectInspection]);

  const statusCounts = useMemo(() => {
    const counts: Record<InspectionStatus, number> = {
      incidencia: 0,
      avance: 0,
      control_calidad: 0,
      pendiente: 0,
    };
    if (!data?.features) return counts;
    for (const feature of data.features) {
      const st = feature.properties?.status;
      if (st && st in counts) {
        counts[st] += 1;
      }
    }
    return counts;
  }, [data]);

  const featureCount = data?.features?.length ?? 0;

  const fitToFeatures = useCallback((collection?: InspectionGeoJSONCollection | null) => {
    const map = mapRef.current;
    const sourceData = collection ?? latestDataRef.current;
    if (!map || !sourceData || sourceData.features.length === 0) return;

    if (sourceData.features.length === 1) {
      const coords = sourceData.features[0].geometry?.coordinates;
      if (coords && coords.length >= 2) {
        map.easeTo({
          center: [coords[0], coords[1]],
          zoom: Math.max(map.getZoom(), 16),
          duration: 600,
        });
      }
      return;
    }

    const bounds = new maplibregl.LngLatBounds();
    let validCount = 0;
    for (const feature of sourceData.features) {
      const coords = feature.geometry?.coordinates;
      if (
        coords &&
        coords.length >= 2 &&
        Number.isFinite(coords[0]) &&
        Number.isFinite(coords[1])
      ) {
        bounds.extend([coords[0], coords[1]]);
        validCount += 1;
      }
    }

    if (validCount > 0) {
      map.fitBounds(bounds, {
        padding: { top: 64, right: 64, bottom: 96, left: 64 },
        maxZoom: 17,
        duration: 650,
      });
    }
  }, []);

  // Inicialización del mapa MapLibre GL JS
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    setMapInitError(null);
    let map: MapLibreMap;
    try {
      map = new maplibregl.Map({
        container,
        style: buildBaseMapStyle(baseMap),
        center: initialCenter ?? DEFAULT_MAP_CENTER,
        zoom: initialZoom ?? DEFAULT_MAP_ZOOM,
        attributionControl: false,
        maxPitch: 0,
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'El navegador no soporta WebGL o no se pudo inicializar el motor cartográfico.';
      setMapInitError(msg);
      return;
    }

    map.addControl(
      new maplibregl.AttributionControl({ compact: true }),
      'bottom-left',
    );
    map.addControl(
      new maplibregl.NavigationControl({ showCompass: true, showZoom: true }),
      'top-right',
    );
    map.addControl(
      new maplibregl.GeolocateControl({
        positionOptions: { enableHighAccuracy: true },
        trackUserLocation: false,
        showUserLocation: true,
      }),
      'top-right',
    );
    map.addControl(
      new maplibregl.ScaleControl({ maxWidth: 120, unit: 'metric' }),
      'bottom-left',
    );

    const hoverPopup = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 14,
      maxWidth: '250px',
    });

    mapRef.current = map;

    map.on('error', (event) => {
      // Registrar incidencias de red/tiles/glyphs en consola sin bloquear la interfaz
      if (event?.error) {
        console.warn('[Visor GIS]', event.error);
      }
    });

    let dynamicLayersInitialized = false;
    const setupDynamicLayers = () => {
      if (dynamicLayersInitialized) return;
      dynamicLayersInitialized = true;

      // Fuente GeoJSON de inspecciones con clústeres y conteo por estado
      if (!map.getSource(INSPECTIONS_SOURCE_ID)) {
        map.addSource(INSPECTIONS_SOURCE_ID, {
          type: 'geojson',
          data: latestDataRef.current as unknown as GeoJSONSourceSpecification['data'],
          cluster: true,
          clusterMaxZoom: 15,
          clusterRadius: 48,
          clusterProperties: {
            incidencia: ['+', ['case', ['==', ['get', 'status'], 'incidencia'], 1, 0]],
            avance: ['+', ['case', ['==', ['get', 'status'], 'avance'], 1, 0]],
            control_calidad: ['+', ['case', ['==', ['get', 'status'], 'control_calidad'], 1, 0]],
            pendiente: ['+', ['case', ['==', ['get', 'status'], 'pendiente'], 1, 0]],
          },
        });
      }

      // Capa de clústeres: prioriza visualmente el color de alerta si existen incidencias
      if (!map.getLayer(CLUSTERS_LAYER_ID)) {
        map.addLayer({
          id: CLUSTERS_LAYER_ID,
          type: 'circle',
          source: INSPECTIONS_SOURCE_ID,
          filter: ['has', 'point_count'],
          paint: {
            'circle-color': [
              'case',
              ['>', ['get', 'incidencia'], 0],
              STATUS_COLORS.incidencia,
              ['>', ['get', 'pendiente'], 0],
              STATUS_COLORS.pendiente,
              ['>', ['get', 'control_calidad'], 0],
              STATUS_COLORS.control_calidad,
              STATUS_COLORS.avance,
            ],
            'circle-radius': ['step', ['get', 'point_count'], 18, 10, 23, 50, 28, 100, 34],
            'circle-stroke-width': ['case', ['>', ['get', 'incidencia'], 0], 3.5, 2.5],
            'circle-stroke-color': '#ffffff',
            'circle-opacity': 0.94,
          },
        });
      }

      // Etiqueta numérica del clúster (fuente Noto Sans Regular disponible en demotiles.maplibre.org)
      if (!map.getLayer(CLUSTER_COUNT_LAYER_ID)) {
        map.addLayer({
          id: CLUSTER_COUNT_LAYER_ID,
          type: 'symbol',
          source: INSPECTIONS_SOURCE_ID,
          filter: ['has', 'point_count'],
          layout: {
            'text-field': ['get', 'point_count_abbreviated'],
            'text-font': ['Noto Sans Regular'],
            'text-size': 13,
            'text-allow-overlap': true,
          },
          paint: {
            'text-color': '#ffffff',
          },
        });
      }

      // Anillo de selección activa sobre el marcador elegido
      if (!map.getLayer(SELECTED_RING_LAYER_ID)) {
        map.addLayer({
          id: SELECTED_RING_LAYER_ID,
          type: 'circle',
          source: INSPECTIONS_SOURCE_ID,
          filter: ['all', ['!', ['has', 'point_count']], ['==', ['get', 'id'], '']],
          paint: {
            'circle-radius': 15,
            'circle-color': 'rgba(15, 23, 42, 0.16)',
            'circle-stroke-width': 3,
            'circle-stroke-color': '#0f172a',
          },
        });
      }

      // Puntos individuales diferenciados por estado con halo blanco de contraste
      if (!map.getLayer(UNCLUSTERED_LAYER_ID)) {
        map.addLayer({
          id: UNCLUSTERED_LAYER_ID,
          type: 'circle',
          source: INSPECTIONS_SOURCE_ID,
          filter: ['!', ['has', 'point_count']],
          paint: {
            'circle-color': [
              'match',
              ['get', 'status'],
              'incidencia',
              STATUS_COLORS.incidencia,
              'avance',
              STATUS_COLORS.avance,
              'control_calidad',
              STATUS_COLORS.control_calidad,
              'pendiente',
              STATUS_COLORS.pendiente,
              '#475569',
            ],
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 6.5, 14, 8.5, 17, 10.5],
            'circle-stroke-width': 2.5,
            'circle-stroke-color': '#ffffff',
            'circle-opacity': 0.98,
          },
        });
      }

      // Expansión suave al pulsar un clúster
      map.on('click', CLUSTERS_LAYER_ID, async (event: MapLayerMouseEvent) => {
        const features = map.queryRenderedFeatures(event.point, {
          layers: [CLUSTERS_LAYER_ID],
        });
        const clusterFeature = features[0];
        if (!clusterFeature) return;

        const clusterId = clusterFeature.properties?.cluster_id;
        const source = map.getSource(INSPECTIONS_SOURCE_ID) as GeoJSONSource | undefined;
        if (!source || clusterId === undefined) return;

        try {
          const zoom = await source.getClusterExpansionZoom(Number(clusterId));
          const geom = clusterFeature.geometry;
          if (geom.type === 'Point') {
            map.easeTo({
              center: [geom.coordinates[0], geom.coordinates[1]],
              zoom: Math.min(zoom + 0.5, 19),
              duration: 500,
            });
          }
        } catch {
          // Ignorar si el clúster dejó de existir durante el zoom
        }
      });

      // Apertura de ficha al pulsar un punto individual
      map.on('click', UNCLUSTERED_LAYER_ID, (event: MapLayerMouseEvent) => {
        const feature = event.features?.[0];
        const inspectionId = feature?.properties?.id;
        if (typeof inspectionId === 'string' && inspectionId.length > 0) {
          hoverPopup.remove();
          onSelectRef.current(inspectionId);
        }
      });

      // Cursor y vista previa rápida al pasar sobre marcadores
      map.on('mouseenter', CLUSTERS_LAYER_ID, () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', CLUSTERS_LAYER_ID, () => {
        map.getCanvas().style.cursor = '';
      });

      map.on('mouseenter', UNCLUSTERED_LAYER_ID, (event: MapLayerMouseEvent) => {
        map.getCanvas().style.cursor = 'pointer';
        const feature = event.features?.[0];
        if (!feature || feature.geometry.type !== 'Point') return;
        const coords = feature.geometry.coordinates as [number, number];
        const props = (feature.properties ?? {}) as Record<string, unknown>;
        hoverPopup.setLngLat(coords).setDOMContent(buildHoverPopupNode(props)).addTo(map);
      });

      map.on('mouseleave', UNCLUSTERED_LAYER_ID, () => {
        map.getCanvas().style.cursor = '';
        hoverPopup.remove();
      });

      map.resize();
      setMapReady(true);
    };

    if (map.isStyleLoaded()) {
      setupDynamicLayers();
    } else {
      map.once('style.load', setupDynamicLayers);
    }

    map.on('load', () => {
      setupDynamicLayers();
      map.resize();
    });

    const rafId = window.requestAnimationFrame(() => map.resize());
    const resizeTimerId = window.setTimeout(() => map.resize(), 180);

    const resizeObserver = new ResizeObserver(() => {
      map.resize();
    });
    resizeObserver.observe(container);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(resizeTimerId);
      resizeObserver.disconnect();
      hoverPopup.remove();
      managedRefIdsRef.current.clear();
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
    // Solo se crea una instancia de mapa al montar; centro/estilo se actualizan por efectos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Recentrarse al cambiar de proyecto activo (si no hay encuadre inmediato)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !initialCenter) return;
    map.easeTo({
      center: initialCenter,
      zoom: initialZoom ?? DEFAULT_MAP_ZOOM,
      duration: 500,
    });
  }, [initialCenter?.[0], initialCenter?.[1], initialZoom, mapReady]);

  // Cambio instantáneo de mapa base (PNOA / Callejero / Híbrido)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    applyBaseMapVisibility(map, baseMap);
  }, [baseMap, mapReady]);

  // Actualización de la fuente GeoJSON de inspecciones
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const source = map.getSource(INSPECTIONS_SOURCE_ID) as GeoJSONSource | undefined;
    if (source) {
      source.setData(
        (data ?? EMPTY_COLLECTION) as unknown as GeoJSONSourceSpecification['data'],
      );
    }
  }, [data, mapReady]);

  // Resaltado visual del punto seleccionado
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !map.getLayer(SELECTED_RING_LAYER_ID)) return;
    map.setFilter(SELECTED_RING_LAYER_ID, [
      'all',
      ['!', ['has', 'point_count']],
      ['==', ['get', 'id'], selectedInspectionId ?? ''],
    ]);
  }, [selectedInspectionId, mapReady]);

  // Encuadre externo disparado únicamente cuando cambia explícitamente la señal
  useEffect(() => {
    if (!mapReady || !fitBoundsSignal) return;
    if (fitBoundsSignal <= lastHandledFitSignalRef.current) return;
    lastHandledFitSignalRef.current = fitBoundsSignal;
    fitToFeatures(latestDataRef.current);
  }, [fitBoundsSignal, mapReady, fitToFeatures]);

  // Sincronización de capas de referencia dinámicas (GeoJSON y WMS)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const currentIds = new Set(referenceLayers.map((layer) => layer.id));

    // 1. Eliminar capas de referencia que ya no existen en el proyecto
    for (const [layerId, entry] of managedRefIdsRef.current.entries()) {
      if (!currentIds.has(layerId)) {
        for (const subLayerId of entry.layerIds) {
          if (map.getLayer(subLayerId)) {
            map.removeLayer(subLayerId);
          }
        }
        if (map.getSource(entry.sourceId)) {
          map.removeSource(entry.sourceId);
        }
        managedRefIdsRef.current.delete(layerId);
      }
    }

    // 2. Añadir capas nuevas y actualizar visibilidad (siempre por debajo de los puntos)
    referenceLayers.forEach((layer, idx) => {
      const sourceId = getRefSourceId(layer.id);
      const subLayerIds = getRefSublayerIds(layer);
      const isVisible =
        layer.id in visibleLayerIds ? visibleLayerIds[layer.id] : layer.visible_default;
      const visibility: 'visible' | 'none' = isVisible ? 'visible' : 'none';
      const defaultColor = REFERENCE_LAYER_PALETTE[idx % REFERENCE_LAYER_PALETTE.length];
      const styleCfg = (layer.style_config ?? {}) as Record<string, unknown>;

      if (!managedRefIdsRef.current.has(layer.id)) {
        if (layer.layer_type === 'wms' && layer.source_url) {
          const tileUrl = buildWmsTileUrl(layer.source_url, layer.wms_layers);
          if (tileUrl) {
            const opacity = readStyleNumber(styleCfg, 'opacity', 0.78);
            map.addSource(sourceId, {
              type: 'raster',
              tiles: [tileUrl],
              tileSize: 256,
            });
            map.addLayer(
              {
                id: subLayerIds[0],
                type: 'raster',
                source: sourceId,
                layout: { visibility },
                paint: { 'raster-opacity': opacity },
              },
              CLUSTERS_LAYER_ID,
            );
            managedRefIdsRef.current.set(layer.id, { sourceId, layerIds: subLayerIds });
          }
        } else if (layer.layer_type === 'geojson' && layer.geojson_payload) {
          const strokeColor = readStyleString(styleCfg, 'color', defaultColor);
          const fillColor = readStyleString(styleCfg, 'fillColor', strokeColor);
          const fillOpacity = readStyleNumber(styleCfg, 'fillOpacity', 0.18);
          const lineWidth = readStyleNumber(styleCfg, 'lineWidth', 3);
          const pointRadius = readStyleNumber(styleCfg, 'pointRadius', 5.5);

          map.addSource(sourceId, {
            type: 'geojson',
            data: layer.geojson_payload as unknown as GeoJSONSourceSpecification['data'],
          });

          // Polígonos / ámbitos
          map.addLayer(
            {
              id: subLayerIds[0],
              type: 'fill',
              source: sourceId,
              filter: ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]],
              layout: { visibility },
              paint: {
                'fill-color': fillColor,
                'fill-opacity': fillOpacity,
              },
            },
            CLUSTERS_LAYER_ID,
          );

          map.addLayer(
            {
              id: subLayerIds[1],
              type: 'line',
              source: sourceId,
              filter: ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]],
              layout: { visibility },
              paint: {
                'line-color': strokeColor,
                'line-width': 2,
              },
            },
            CLUSTERS_LAYER_ID,
          );

          // Líneas / ejes de trazado
          map.addLayer(
            {
              id: subLayerIds[2],
              type: 'line',
              source: sourceId,
              filter: ['in', ['geometry-type'], ['literal', ['LineString', 'MultiLineString']]],
              layout: {
                visibility,
                'line-cap': 'round',
                'line-join': 'round',
              },
              paint: {
                'line-color': strokeColor,
                'line-width': lineWidth,
                'line-opacity': 0.92,
              },
            },
            CLUSTERS_LAYER_ID,
          );

          // Puntos / hitos PK
          map.addLayer(
            {
              id: subLayerIds[3],
              type: 'circle',
              source: sourceId,
              filter: ['in', ['geometry-type'], ['literal', ['Point', 'MultiPoint']]],
              layout: { visibility },
              paint: {
                'circle-color': strokeColor,
                'circle-radius': pointRadius,
                'circle-stroke-width': 2,
                'circle-stroke-color': '#ffffff',
              },
            },
            CLUSTERS_LAYER_ID,
          );

          // Etiqueta de PK o nombre sobre hitos puntuales
          map.addLayer(
            {
              id: subLayerIds[4],
              type: 'symbol',
              source: sourceId,
              filter: ['in', ['geometry-type'], ['literal', ['Point', 'MultiPoint']]],
              layout: {
                visibility,
                'text-field': [
                  'coalesce',
                  ['get', 'pk'],
                  ['get', 'PK'],
                  ['get', 'name'],
                  ['get', 'nombre'],
                  '',
                ],
                'text-font': ['Noto Sans Regular'],
                'text-size': 11,
                'text-offset': [0, -1.25],
                'text-anchor': 'bottom',
              },
              paint: {
                'text-color': '#0f172a',
                'text-halo-color': '#ffffff',
                'text-halo-width': 1.8,
              },
            },
            CLUSTERS_LAYER_ID,
          );

          managedRefIdsRef.current.set(layer.id, { sourceId, layerIds: subLayerIds });
        }
      } else {
        // Actualizar visibilidad de las subcapas ya registradas
        const existing = managedRefIdsRef.current.get(layer.id);
        if (existing) {
          for (const subLayerId of existing.layerIds) {
            if (map.getLayer(subLayerId)) {
              map.setLayoutProperty(subLayerId, 'visibility', visibility);
            }
          }
        }
      }
    });
  }, [referenceLayers, visibleLayerIds, mapReady]);

  return (
    <div className="relative w-full h-full min-h-[320px] bg-slate-200 overflow-hidden select-none">
      <div
        ref={containerRef}
        className="absolute inset-0 w-full h-full"
        role="region"
        aria-label="Visor cartográfico interactivo de inspecciones de obra"
      />

      {mapInitError && (
        <div
          role="alert"
          className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-slate-100/95 p-6 text-center text-slate-800"
        >
          <AlertTriangle className="w-8 h-8 text-amber-600" aria-hidden="true" />
          <p className="text-sm font-semibold">
            No se pudo inicializar el motor cartográfico WebGL
          </p>
          <p className="max-w-md text-xs text-slate-600">{mapInitError}</p>
        </div>
      )}

      {/* Indicador de carga no intrusivo */}
      {isLoading && (
        <div
          className="absolute top-3 left-1/2 -translate-x-1/2 z-10 inline-flex items-center gap-2 rounded-full bg-white/95 px-3.5 py-1.5 text-xs font-medium text-slate-700 shadow-md ring-1 ring-slate-200"
          role="status"
          aria-live="polite"
        >
          <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" />
          Actualizando cartografía…
        </div>
      )}

      {/* Botón flotante para encuadrar los puntos visibles */}
      <div className="absolute top-3 left-3 z-10 flex flex-col gap-2">
        <button
          type="button"
          onClick={() => fitToFeatures(data)}
          disabled={featureCount === 0}
          title="Ajustar encuadre del mapa a las inspecciones visibles"
          className="inline-flex items-center gap-1.5 rounded-lg bg-white/95 px-3 py-2 text-xs font-semibold text-slate-800 shadow-md ring-1 ring-slate-200 hover:bg-slate-50 active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed transition"
        >
          <Crosshair className="w-4 h-4 text-sky-700" />
          <span>Encuadrar puntos</span>
          {featureCount > 0 && (
            <span className="ml-0.5 rounded-full bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold text-slate-700">
              {featureCount}
            </span>
          )}
        </button>
      </div>

      {/* Leyenda flotante compacta con conteo por estado */}
      <aside
        aria-label="Leyenda de estados de inspección"
        className="absolute bottom-8 right-3 z-10 w-52 max-w-[calc(100vw-1.5rem)] rounded-xl bg-white/95 shadow-lg ring-1 ring-slate-200/90 backdrop-blur-sm text-slate-800"
      >
        <button
          type="button"
          onClick={() => setLegendExpanded((prev) => !prev)}
          aria-expanded={legendExpanded}
          className="w-full flex items-center justify-between px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50/80 rounded-xl"
        >
          <span>Leyenda ({featureCount})</span>
          {legendExpanded ? (
            <ChevronDown className="w-4 h-4 text-slate-500" />
          ) : (
            <ChevronUp className="w-4 h-4 text-slate-500" />
          )}
        </button>

        {legendExpanded && (
          <ul className="px-3 pb-2.5 pt-0.5 space-y-1.5 border-t border-slate-100">
            {STATUS_ORDER.map((status) => {
              const meta = STATUS_META[status];
              return (
                <li
                  key={status}
                  className="flex items-center justify-between text-xs text-slate-700"
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <span
                      className="w-3 h-3 rounded-full shrink-0 ring-2 ring-white shadow-sm"
                      style={{ backgroundColor: meta.color }}
                      aria-hidden="true"
                    />
                    <span className="truncate">{meta.label}</span>
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-slate-600 tabular-nums">
                    {statusCounts[status]}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </aside>
    </div>
  );
}
