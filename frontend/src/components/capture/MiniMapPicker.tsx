import { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { Check, Crosshair, Layers, LocateFixed, X } from 'lucide-react';
import {
  getLastKnownCoordinate,
  requestBrowserGeolocation,
  saveLastKnownCoordinate,
} from '../../services/locationResolver';

interface MiniMapPickerProps {
  open: boolean;
  initialLon: number | null;
  initialLat: number | null;
  projectCenterLon?: number | null;
  projectCenterLat?: number | null;
  projectZoom?: number;
  onConfirm: (lon: number, lat: number) => void;
  onClose: () => void;
}

type BasemapMode = 'pnoa' | 'osm';

function createBasemapStyle(mode: BasemapMode): maplibregl.StyleSpecification {
  if (mode === 'pnoa') {
    return {
      version: 8,
      sources: {
        basemap: {
          type: 'raster',
          tiles: [
            'https://www.ign.es/wmts/pnoa-ma?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=OI.OrthoimageCoverage&STYLE=default&TILEMATRIXSET=GoogleMapsCompatible&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/jpeg',
          ],
          tileSize: 256,
          attribution: '© Instituto Geográfico Nacional (PNOA)',
        },
      },
      layers: [
        {
          id: 'basemap-layer',
          type: 'raster',
          source: 'basemap',
        },
      ],
    };
  }

  return {
    version: 8,
    sources: {
      basemap: {
        type: 'raster',
        tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
        attribution: '© OpenStreetMap contributors',
      },
    },
    layers: [
      {
        id: 'basemap-layer',
        type: 'raster',
        source: 'basemap',
      },
    ],
  };
}

export function MiniMapPicker({
  open,
  initialLon,
  initialLat,
  projectCenterLon,
  projectCenterLat,
  projectZoom = 15,
  onConfirm,
  onClose,
}: MiniMapPickerProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<maplibregl.Map | null>(null);

  const [basemap, setBasemap] = useState<BasemapMode>('pnoa');
  const [locating, setLocating] = useState(false);
  const [centerCoords, setCenterCoords] = useState<{ lon: number; lat: number }>(() => {
    const last = getLastKnownCoordinate();
    return {
      lon: initialLon ?? last?.lon ?? projectCenterLon ?? -3.7038,
      lat: initialLat ?? last?.lat ?? projectCenterLat ?? 40.4168,
    };
  });

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open || !mapContainerRef.current) {
      return;
    }

    const last = getLastKnownCoordinate();
    const startLon = initialLon ?? last?.lon ?? projectCenterLon ?? -3.7038;
    const startLat = initialLat ?? last?.lat ?? projectCenterLat ?? 40.4168;
    const startZoom =
      initialLon !== null && initialLat !== null ? 17 : Math.max(projectZoom, 14);

    setCenterCoords({ lon: Number(startLon.toFixed(6)), lat: Number(startLat.toFixed(6)) });

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: createBasemapStyle(basemap),
      center: [startLon, startLat],
      zoom: startZoom,
      attributionControl: false,
    });

    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

    const updateFromCenter = () => {
      const c = map.getCenter();
      setCenterCoords({
        lon: Number(c.lng.toFixed(6)),
        lat: Number(c.lat.toFixed(6)),
      });
    };

    map.on('move', updateFromCenter);
    map.on('click', (e) => {
      map.easeTo({ center: [e.lngLat.lng, e.lngLat.lat], duration: 250 });
    });

    mapInstanceRef.current = map;

    const resizeTimer = window.setTimeout(() => {
      map.resize();
    }, 120);

    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapInstanceRef.current = null;
    };
    // Inicializar al abrir el selector
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    map.setStyle(createBasemapStyle(basemap));
  }, [basemap]);

  const handleUseGps = async () => {
    setLocating(true);
    try {
      const result = await requestBrowserGeolocation(6000);
      if (result.lon_wgs84 !== null && result.lat_wgs84 !== null && mapInstanceRef.current) {
        mapInstanceRef.current.flyTo({
          center: [result.lon_wgs84, result.lat_wgs84],
          zoom: 17,
          duration: 500,
        });
      }
    } finally {
      setLocating(false);
    }
  };

  const handleConfirm = () => {
    saveLastKnownCoordinate(centerCoords.lon, centerCoords.lat);
    onConfirm(centerCoords.lon, centerCoords.lat);
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      aria-labelledby="minimap-picker-title"
      className="app-dialog m-auto h-[92dvh] w-[96vw] max-w-2xl"
    >
      <div className="flex h-full w-full flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        {/* Cabecera */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 px-4 py-3 text-white">
          <div>
            <h2 id="minimap-picker-title" className="text-base font-bold">
              Marcar ubicación en mapa
            </h2>
            <p className="text-xs text-slate-300">
              Desplaza el mapa o pulsa sobre el punto exacto bajo la cruceta
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar selector de mapa"
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-slate-800 text-slate-200 hover:bg-slate-700"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Contenedor del mapa + cruceta central */}
        <div className="relative flex-1 bg-slate-200">
          <div ref={mapContainerRef} className="h-full w-full" />

          {/* Cruceta fija al centro */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center"
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-white bg-blue-600/20 shadow-lg">
              <Crosshair className="h-7 w-7 text-blue-700 drop-shadow" strokeWidth={2.5} />
            </div>
          </div>

          {/* Controles flotantes: mapa base y GPS */}
          <div className="absolute left-3 top-3 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => setBasemap((prev) => (prev === 'pnoa' ? 'osm' : 'pnoa'))}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white/95 px-3 py-2 text-xs font-bold text-slate-900 shadow-md hover:bg-white"
            >
              <Layers className="h-4 w-4 text-blue-600" aria-hidden="true" />
              {basemap === 'pnoa' ? 'Ortofoto PNOA' : 'Callejero OSM'}
            </button>

            <button
              type="button"
              onClick={() => void handleUseGps()}
              disabled={locating}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white/95 px-3 py-2 text-xs font-bold text-slate-900 shadow-md hover:bg-white disabled:opacity-60"
            >
              <LocateFixed className="h-4 w-4 text-blue-600" aria-hidden="true" />
              {locating ? 'Buscando GPS...' : 'Centrar en mi GPS'}
            </button>
          </div>
        </div>

        {/* Pie con coordenadas y confirmación */}
        <div className="border-t border-slate-200 bg-white px-4 py-3">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-100 px-3 py-2 text-xs font-mono text-slate-800">
            <span>
              <strong>Lat (WGS84):</strong> {centerCoords.lat.toFixed(6)}°
            </span>
            <span>
              <strong>Lon (WGS84):</strong> {centerCoords.lon.toFixed(6)}°
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[48px] rounded-xl border-2 border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-800 hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-blue-700"
            >
              <Check className="h-5 w-5" aria-hidden="true" />
              Confirmar punto
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
