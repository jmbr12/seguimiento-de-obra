import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Filter,
  Layers,
  MapPin,
  RefreshCw,
} from 'lucide-react';
import type {
  Inspection,
  InspectionFilters,
  InspectionGeoJSONCollection,
  InspectionListResponse,
  ReferenceLayer,
  User,
} from '../types/domain';
import { apiClient } from '../services/apiClient';
import { useAuth } from '../hooks/useAuth';
import {
  BASE_MAP_OPTIONS,
  DEFAULT_MAP_CENTER,
  DEFAULT_MAP_ZOOM,
  type BaseMapId,
} from '../components/map/mapStyles';
import { GisViewer } from '../components/map/GisViewer';
import {
  FilterPanel,
  type InspectorOption,
} from '../components/map/FilterPanel';
import { LayerManager } from '../components/map/LayerManager';
import { InspectionDetailModal } from '../components/map/InspectionDetailModal';

const BASEMAP_STORAGE_KEY = 'obra_gis_basemap';

function readStoredBaseMap(): BaseMapId {
  try {
    const saved = window.localStorage.getItem(BASEMAP_STORAGE_KEY);
    if (saved === 'pnoa' || saved === 'osm' || saved === 'hybrid') {
      return saved;
    }
  } catch {
    // Ignorar si localStorage no está disponible
  }
  return 'pnoa';
}

export default function MapPage() {
  const { user, activeProject, projects, setActiveProject, fronts } = useAuth();

  const [baseMap, setBaseMapState] = useState<BaseMapId>(() => readStoredBaseMap());
  const [filters, setFilters] = useState<InspectionFilters>({});
  const [debouncedQuery, setDebouncedQuery] = useState('');

  const [geoData, setGeoData] = useState<InspectionGeoJSONCollection | null>(null);
  const [totalCount, setTotalCount] = useState(0);
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const [layers, setLayers] = useState<ReferenceLayer[]>([]);
  const [visibleLayerIds, setVisibleLayerIds] = useState<Record<string, boolean>>({});

  const [adminUsers, setAdminUsers] = useState<User[]>([]);
  const [knownInspectors, setKnownInspectors] = useState<Record<string, string>>({});

  const [selectedInspectionId, setSelectedInspectionId] = useState<string | null>(null);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [layerManagerOpen, setLayerManagerOpen] = useState(false);
  const [fitBoundsSignal, setFitBoundsSignal] = useState(0);
  const [refreshTick, setRefreshTick] = useState(0);

  const hasAutoFittedProjectRef = useRef<string | null>(null);

  const handleChangeBaseMap = useCallback((next: BaseMapId) => {
    setBaseMapState(next);
    try {
      window.localStorage.setItem(BASEMAP_STORAGE_KEY, next);
    } catch {
      // Ignorar fallo de almacenamiento local
    }
  }, []);

  // Debounce de búsqueda rápida por texto/PK
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery((filters.q ?? '').trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [filters.q]);

  // Al cambiar de proyecto activo, reiniciar filtros específicos de frente
  useEffect(() => {
    setFilters((prev) => ({
      ...prev,
      project_id: activeProject?.id,
      front_id: undefined,
    }));
    setSelectedInspectionId(null);
    hasAutoFittedProjectRef.current = null;
  }, [activeProject?.id]);

  // Carga del catálogo de usuarios si el rol es admin (GET /users es exclusivo de admin)
  useEffect(() => {
    if (user?.role !== 'admin') {
      setAdminUsers([]);
      return;
    }
    let cancelled = false;
    apiClient
      .get<User[]>('/users')
      .then((list) => {
        if (!cancelled && Array.isArray(list)) {
          setAdminUsers(list);
        }
      })
      .catch(() => {
        // Si falla, se conserva la derivación automática desde los puntos cargados
      });
    return () => {
      cancelled = true;
    };
  }, [user?.role]);

  // Carga de capas de referencia del proyecto activo
  useEffect(() => {
    if (!activeProject?.id) {
      setLayers([]);
      setVisibleLayerIds({});
      return;
    }

    let cancelled = false;
    apiClient
      .get<ReferenceLayer[]>(`/projects/${activeProject.id}/layers`)
      .then((list) => {
        if (cancelled) return;
        const safeList = Array.isArray(list) ? list : [];
        setLayers(safeList);
        setVisibleLayerIds((prev) => {
          const next: Record<string, boolean> = {};
          for (const layer of safeList) {
            next[layer.id] =
              layer.id in prev ? prev[layer.id] : layer.visible_default;
          }
          return next;
        });
      })
      .catch(() => {
        if (!cancelled) {
          setLayers([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeProject?.id, refreshTick]);

  // Carga de puntos georreferenciados (/inspections/geojson) y conteo total (/inspections)
  useEffect(() => {
    if (!activeProject?.id) {
      setGeoData(null);
      setTotalCount(0);
      return;
    }

    let cancelled = false;
    setLoadingData(true);
    setDataError(null);

    const queryParams: Record<string, string | number | undefined> = {
      project_id: activeProject.id,
      front_id: filters.front_id || undefined,
      status: filters.status || undefined,
      user_id: filters.user_id || undefined,
      date_from: filters.date_from || undefined,
      date_to: filters.date_to || undefined,
      q: debouncedQuery || undefined,
    };

    Promise.all([
      apiClient.get<InspectionGeoJSONCollection>('/inspections/geojson', queryParams),
      apiClient
        .get<InspectionListResponse>('/inspections', { ...queryParams, limit: 1, offset: 0 })
        .catch(() => null),
    ])
      .then(([collection, listResp]) => {
        if (cancelled) return;
        const safeCollection: InspectionGeoJSONCollection = {
          type: 'FeatureCollection',
          features: Array.isArray(collection?.features) ? collection.features : [],
        };
        setGeoData(safeCollection);
        setTotalCount(
          typeof listResp?.total === 'number'
            ? listResp.total
            : safeCollection.features.length,
        );

        // Acumular catálogo de inspectores detectados en el proyecto
        if (safeCollection.features.length > 0) {
          setKnownInspectors((prev) => {
            const merged = { ...prev };
            for (const feature of safeCollection.features) {
              const uid = feature.properties?.user_id;
              const uname = feature.properties?.inspector_name;
              if (uid && uname) {
                merged[uid] = uname;
              }
            }
            return merged;
          });
        }

        // Encuadre automático la primera vez que se cargan puntos del proyecto
        if (
          safeCollection.features.length > 0 &&
          hasAutoFittedProjectRef.current !== activeProject.id
        ) {
          hasAutoFittedProjectRef.current = activeProject.id;
          setFitBoundsSignal((sig) => sig + 1);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'No se pudieron cargar las inspecciones del visor.';
        setDataError(msg);
      })
      .finally(() => {
        if (!cancelled) setLoadingData(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeProject?.id,
    filters.front_id,
    filters.status,
    filters.user_id,
    filters.date_from,
    filters.date_to,
    debouncedQuery,
    refreshTick,
  ]);

  // Lista unificada de inspectores (admin users + inspectores detectados en los datos)
  const inspectorOptions = useMemo<InspectorOption[]>(() => {
    const map = new Map<string, string>();
    for (const u of adminUsers) {
      map.set(u.id, u.full_name);
    }
    for (const [id, name] of Object.entries(knownInspectors)) {
      if (!map.has(id)) {
        map.set(id, name);
      }
    }
    if (user && !map.has(user.id)) {
      map.set(user.id, user.full_name);
    }
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [adminUsers, knownInspectors, user]);

  const effectiveFilters = useMemo<InspectionFilters>(
    () => ({
      ...filters,
      project_id: activeProject?.id,
    }),
    [filters, activeProject?.id],
  );

  const activeFilterCount = [
    filters.front_id,
    filters.status,
    filters.user_id,
    filters.date_from,
    filters.date_to,
    filters.q?.trim(),
  ].filter(Boolean).length;

  const activeReferenceLayerCount = useMemo(
    () =>
      layers.filter((layer) =>
        layer.id in visibleLayerIds ? visibleLayerIds[layer.id] : layer.visible_default,
      ).length,
    [layers, visibleLayerIds],
  );

  const georefCount = geoData?.features.length ?? 0;

  const projectCenter = useMemo<[number, number]>(() => {
    if (
      activeProject?.default_center_lon != null &&
      activeProject?.default_center_lat != null &&
      Number.isFinite(activeProject.default_center_lon) &&
      Number.isFinite(activeProject.default_center_lat)
    ) {
      return [activeProject.default_center_lon, activeProject.default_center_lat];
    }
    return DEFAULT_MAP_CENTER;
  }, [activeProject?.default_center_lon, activeProject?.default_center_lat]);

  const projectZoom = activeProject?.default_zoom ?? DEFAULT_MAP_ZOOM;

  const handleResetFilters = useCallback(() => {
    setFilters({ project_id: activeProject?.id });
    setDebouncedQuery('');
  }, [activeProject?.id]);

  const handleToggleLayer = useCallback((layerId: string) => {
    setVisibleLayerIds((prev) => ({
      ...prev,
      [layerId]: !prev[layerId],
    }));
  }, []);

  const handleLayerCreated = useCallback((created: ReferenceLayer) => {
    setLayers((prev) => [...prev, created]);
    setVisibleLayerIds((prev) => ({
      ...prev,
      [created.id]: created.visible_default,
    }));
  }, []);

  const handleLayerDeleted = useCallback((layerId: string) => {
    setLayers((prev) => prev.filter((item) => item.id !== layerId));
    setVisibleLayerIds((prev) => {
      const next = { ...prev };
      delete next[layerId];
      return next;
    });
  }, []);

  const handleInspectionUpdated = useCallback((updated: Inspection) => {
    setGeoData((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        features: prev.features.map((feat) =>
          feat.properties.id === updated.id
            ? {
                ...feat,
                properties: {
                  ...feat.properties,
                  status: updated.status,
                  note: updated.note,
                  pk_raw: updated.pk_raw,
                  pk_meters: updated.pk_meters,
                },
              }
            : feat,
        ),
      };
    });
    setRefreshTick((t) => t + 1);
  }, []);

  const handleInspectionDeleted = useCallback((deletedId: string) => {
    setGeoData((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        features: prev.features.filter((feat) => feat.properties.id !== deletedId),
      };
    });
    setTotalCount((prev) => Math.max(0, prev - 1));
    setSelectedInspectionId(null);
  }, []);

  return (
    <div className="flex w-full shrink-0 flex-col h-[calc(100dvh-7.5rem)] md:h-[calc(100dvh-3.5rem)] min-h-[420px] bg-slate-100 overflow-hidden">
      {/* Barra superior del Visor GIS */}
      <div className="shrink-0 bg-white border-b border-slate-200 px-3 sm:px-4 py-2 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          {/* Botón abrir filtros en móvil/tablet */}
          <button
            type="button"
            onClick={() => setMobileFiltersOpen(true)}
            className="lg:hidden inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition"
          >
            <Filter className="w-4 h-4 text-sky-700" aria-hidden="true" />
            <span>Filtros</span>
            {activeFilterCount > 0 && (
              <span className="inline-flex items-center justify-center rounded-full bg-sky-700 px-1.5 py-0.5 text-[10px] font-bold text-white">
                {activeFilterCount}
              </span>
            )}
          </button>

          {/* Selector de proyecto cuando existen varios */}
          {projects.length > 1 && (
            <select
              aria-label="Seleccionar proyecto en visor GIS"
              value={activeProject?.id ?? ''}
              onChange={(e) => {
                const found = projects.find((p) => p.id === e.target.value);
                if (found) setActiveProject(found);
              }}
              className="hidden sm:block max-w-[220px] truncate rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:border-sky-600 focus:outline-none"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {p.name}
                </option>
              ))}
            </select>
          )}

          {/* Contador resumido de inspecciones */}
          <div className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs text-slate-700">
            <MapPin className="w-3.5 h-3.5 text-sky-700 shrink-0" aria-hidden="true" />
            <span className="font-mono font-bold text-slate-900 tabular-nums">
              {georefCount}
            </span>
            <span className="hidden sm:inline text-slate-600">en mapa</span>
            <span className="text-slate-400" aria-hidden="true">
              /
            </span>
            <span className="font-mono font-semibold text-slate-700 tabular-nums">
              {totalCount}
            </span>
            <span className="hidden md:inline text-slate-500">totales</span>
          </div>
        </div>

        {/* Controles rápidos derecha */}
        <div className="flex items-center gap-2">
          {/* Conmutador rápido de mapa base en escritorio */}
          <div
            className="hidden md:inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5"
            role="group"
            aria-label="Selector rápido de mapa base"
          >
            {BASE_MAP_OPTIONS.map((opt) => {
              const active = baseMap === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleChangeBaseMap(opt.id)}
                  aria-pressed={active}
                  title={opt.label}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                    active
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.shortLabel}
                </button>
              );
            })}
          </div>

          {/* Botón gestor de capas */}
          <button
            type="button"
            onClick={() => setLayerManagerOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition"
          >
            <Layers className="w-4 h-4 text-sky-700" aria-hidden="true" />
            <span>Capas</span>
            {activeReferenceLayerCount > 0 && (
              <span className="inline-flex items-center justify-center rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800">
                {activeReferenceLayerCount}
              </span>
            )}
          </button>

          {/* Botón recarga manual */}
          <button
            type="button"
            onClick={() => setRefreshTick((t) => t + 1)}
            disabled={loadingData}
            title="Recargar inspecciones y capas"
            aria-label="Recargar inspecciones y capas"
            className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
          >
            <RefreshCw
              className={`w-4 h-4 ${loadingData ? 'animate-spin text-sky-700' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {/* Aviso de error de carga si existe */}
      {dataError && (
        <div
          role="alert"
          className="shrink-0 bg-red-50 border-b border-red-200 px-4 py-2 text-xs text-red-800 flex items-center justify-between gap-2"
        >
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
            {dataError}
          </span>
          <button
            type="button"
            onClick={() => setRefreshTick((t) => t + 1)}
            className="font-semibold underline hover:text-red-950"
          >
            Reintentar
          </button>
        </div>
      )}

      {/* Área principal: barra lateral de filtros + lienzo del mapa */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        <FilterPanel
          filters={effectiveFilters}
          onChange={setFilters}
          onReset={handleResetFilters}
          fronts={fronts}
          inspectors={inspectorOptions}
          userRole={user?.role}
          totalCount={totalCount}
          georefCount={georefCount}
          isMobileOpen={mobileFiltersOpen}
          onCloseMobile={() => setMobileFiltersOpen(false)}
        />

        <div className="relative flex-1 min-w-0 min-h-[320px] self-stretch">
          {!activeProject ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-slate-600">
              <MapPin className="w-8 h-8 text-slate-400" />
              <p className="text-sm font-semibold text-slate-800">
                No hay ningún proyecto activo seleccionado
              </p>
              <p className="text-xs text-slate-500 max-w-sm">
                Seleccione un proyecto desde la barra superior para consultar su
                cartografía e inspecciones georreferenciadas.
              </p>
            </div>
          ) : (
            <div className="absolute inset-0">
              <GisViewer
                data={geoData}
                referenceLayers={layers}
                visibleLayerIds={visibleLayerIds}
                baseMap={baseMap}
                initialCenter={projectCenter}
                initialZoom={projectZoom}
                selectedInspectionId={selectedInspectionId}
                onSelectInspection={setSelectedInspectionId}
                fitBoundsSignal={fitBoundsSignal}
                isLoading={loadingData}
              />
            </div>
          )}
        </div>
      </div>

      {/* Gestor deslizable de mapa base y capas de referencia */}
      <LayerManager
        projectId={activeProject?.id ?? null}
        userRole={user?.role}
        baseMap={baseMap}
        onChangeBaseMap={handleChangeBaseMap}
        layers={layers}
        visibleLayerIds={visibleLayerIds}
        onToggleLayer={handleToggleLayer}
        onLayerCreated={handleLayerCreated}
        onLayerDeleted={handleLayerDeleted}
        isOpen={layerManagerOpen}
        onClose={() => setLayerManagerOpen(false)}
      />

      {/* Modal accesible con ficha técnica, foto protegida y coordenadas duales */}
      <InspectionDetailModal
        inspectionId={selectedInspectionId}
        userRole={user?.role}
        onClose={() => setSelectedInspectionId(null)}
        onUpdated={handleInspectionUpdated}
        onDeleted={handleInspectionDeleted}
      />
    </div>
  );
}
