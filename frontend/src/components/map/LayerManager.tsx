import {
  useEffect,
  useId,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  Check,
  Eye,
  EyeOff,
  FileJson,
  Globe,
  Layers,
  Loader2,
  Map as MapIcon,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { ReferenceLayer, UserRole } from '../../types/domain';
import { apiClient } from '../../services/apiClient';
import {
  BASE_MAP_OPTIONS,
  REFERENCE_LAYER_PALETTE,
  type BaseMapId,
} from './mapStyles';

export interface LayerManagerProps {
  projectId: string | null;
  userRole?: UserRole;
  baseMap: BaseMapId;
  onChangeBaseMap: (baseMap: BaseMapId) => void;
  layers: ReferenceLayer[];
  visibleLayerIds: Record<string, boolean>;
  onToggleLayer: (layerId: string) => void;
  onLayerCreated: (layer: ReferenceLayer) => void;
  onLayerDeleted: (layerId: string) => void;
  isOpen: boolean;
  onClose: () => void;
}

const VALID_GEOJSON_TYPES = new Set([
  'FeatureCollection',
  'Feature',
  'Point',
  'MultiPoint',
  'LineString',
  'MultiLineString',
  'Polygon',
  'MultiPolygon',
  'GeometryCollection',
]);

const MAX_GEOJSON_BYTES = 10 * 1024 * 1024; // 10 MB

function getLayerColor(layer: ReferenceLayer, index: number): string {
  const cfgColor = layer.style_config?.color;
  if (typeof cfgColor === 'string' && cfgColor.trim().length > 0) {
    return cfgColor;
  }
  return REFERENCE_LAYER_PALETTE[index % REFERENCE_LAYER_PALETTE.length];
}

export function LayerManager({
  projectId,
  userRole,
  baseMap,
  onChangeBaseMap,
  layers,
  visibleLayerIds,
  onToggleLayer,
  onLayerCreated,
  onLayerDeleted,
  isOpen,
  onClose,
}: LayerManagerProps) {
  const layerNameId = useId();
  const geoFileId = useId();
  const geoColorId = useId();
  const wmsUrlId = useId();
  const wmsLayersId = useId();
  const wmsOpacityId = useId();
  const visibleDefaultId = useId();

  const [showAddForm, setShowAddForm] = useState(false);
  const [addMode, setAddMode] = useState<'geojson' | 'wms'>('geojson');
  const [name, setName] = useState('');
  const [visibleDefault, setVisibleDefault] = useState(true);

  // Estado GeoJSON local
  const [geojsonPayload, setGeojsonPayload] = useState<Record<string, unknown> | null>(
    null,
  );
  const [geojsonSummary, setGeojsonSummary] = useState<string | null>(null);
  const [geojsonColor, setGeojsonColor] = useState('#0284c7');

  // Estado WMS externo
  const [wmsUrl, setWmsUrl] = useState('');
  const [wmsLayers, setWmsLayers] = useState('');
  const [wmsOpacity, setWmsOpacity] = useState(0.8);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deletingLayerId, setDeletingLayerId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const canManageLayers = userRole === 'jefe_unidad' || userRole === 'admin';

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const resetForm = () => {
    setName('');
    setVisibleDefault(true);
    setGeojsonPayload(null);
    setGeojsonSummary(null);
    setGeojsonColor('#0284c7');
    setWmsUrl('');
    setWmsLayers('');
    setWmsOpacity(0.8);
    setFormError(null);
  };

  const handleGeojsonFileChange = async (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    setFormError(null);
    setGeojsonPayload(null);
    setGeojsonSummary(null);

    const file = event.target.files?.[0];
    // Limpiar el valor del input para permitir re-seleccionar el mismo archivo tras editarlo
    event.target.value = '';
    if (!file) return;

    if (file.size > MAX_GEOJSON_BYTES) {
      setFormError('El archivo GeoJSON supera el límite de 10 MB.');
      return;
    }

    try {
      const rawText = await file.text();
      const parsed: unknown = JSON.parse(rawText);
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed) ||
        !('type' in parsed) ||
        typeof (parsed as { type: unknown }).type !== 'string' ||
        !VALID_GEOJSON_TYPES.has((parsed as { type: string }).type)
      ) {
        setFormError(
          'El archivo no contiene una estructura GeoJSON válida (FeatureCollection, Feature o Geometry).',
        );
        return;
      }

      const geoObj = parsed as Record<string, unknown>;
      setGeojsonPayload(geoObj);

      if (geoObj.type === 'FeatureCollection' && Array.isArray(geoObj.features)) {
        setGeojsonSummary(`${file.name} (${geoObj.features.length} entidades)`);
      } else {
        setGeojsonSummary(`${file.name} (${String(geoObj.type)})`);
      }

      if (!name.trim()) {
        const cleanBaseName = file.name.replace(/\.(geo)?json$/i, '').trim();
        if (cleanBaseName.length >= 2) {
          setName(cleanBaseName.slice(0, 120));
        }
      }
    } catch {
      setFormError('No se pudo analizar el archivo como JSON/GeoJSON válido.');
    }
  };

  const handleSubmitLayer = async (event: FormEvent) => {
    event.preventDefault();
    if (!projectId) {
      setFormError('Seleccione un proyecto activo antes de registrar una capa.');
      return;
    }

    const trimmedName = name.trim();
    if (trimmedName.length < 2) {
      setFormError('El nombre de la capa debe tener al menos 2 caracteres.');
      return;
    }

    setFormError(null);

    let body: Record<string, unknown>;
    if (addMode === 'geojson') {
      if (!geojsonPayload) {
        setFormError('Seleccione un archivo .geojson válido.');
        return;
      }
      body = {
        name: trimmedName,
        layer_type: 'geojson',
        geojson_payload: geojsonPayload,
        style_config: {
          color: geojsonColor,
          fillColor: geojsonColor,
          fillOpacity: 0.18,
          lineWidth: 3,
        },
        visible_default: visibleDefault,
      };
    } else {
      const trimmedUrl = wmsUrl.trim();
      if (!/^https?:\/\/.+/i.test(trimmedUrl)) {
        setFormError('Introduzca una URL WMS válida que comience por http:// o https://.');
        return;
      }
      body = {
        name: trimmedName,
        layer_type: 'wms',
        source_url: trimmedUrl,
        wms_layers: wmsLayers.trim() || null,
        style_config: {
          opacity: wmsOpacity,
        },
        visible_default: visibleDefault,
      };
    }

    setSubmitting(true);
    try {
      const created = await apiClient.post<ReferenceLayer>(
        `/projects/${projectId}/layers`,
        body,
      );
      onLayerCreated(created);
      resetForm();
      setShowAddForm(false);
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'No se pudo registrar la capa de referencia.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteLayer = async (layerId: string) => {
    if (!projectId) return;
    setDeletingLayerId(layerId);
    setFormError(null);
    try {
      await apiClient.delete(`/projects/${projectId}/layers/${layerId}`);
      onLayerDeleted(layerId);
      setConfirmDeleteId(null);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'No se pudo eliminar la capa.',
      );
    } finally {
      setDeletingLayerId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Gestor de mapa base y capas de referencia"
    >
      <div
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside className="relative z-10 w-[min(24rem,92vw)] h-full bg-white shadow-2xl border-l border-slate-200 flex flex-col text-slate-800">
        {/* Cabecera */}
        <header className="flex items-center justify-between px-4 py-3 border-b border-slate-200 shrink-0">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-sky-700" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-900">
              Mapa base y capas
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar gestor de capas"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        {/* Cuerpo desplazable */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
          {/* Selector de mapa base */}
          <section aria-label="Selector de mapa base">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2.5">
              <MapIcon className="w-3.5 h-3.5" aria-hidden="true" />
              Cartografía base
            </h3>
            <div className="space-y-2" role="radiogroup" aria-label="Cartografía base">
              {BASE_MAP_OPTIONS.map((option) => {
                const selected = baseMap === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => onChangeBaseMap(option.id)}
                    className={`w-full text-left rounded-xl border p-3 transition ${
                      selected
                        ? 'border-sky-600 bg-sky-50/70 ring-1 ring-sky-600/30'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">
                        {option.label}
                      </span>
                      {selected && (
                        <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-sky-700 text-white">
                          <Check className="w-3 h-3" />
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] text-slate-600 leading-snug">
                      {option.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Lista de capas de referencia */}
          <section aria-label="Capas de referencia del proyecto" className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Capas de referencia ({layers.length})
              </h3>
              {canManageLayers && projectId && (
                <button
                  type="button"
                  onClick={() => {
                    setShowAddForm((prev) => !prev);
                    setFormError(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-sky-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-sky-800 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{showAddForm ? 'Ocultar' : 'Añadir capa'}</span>
                </button>
              )}
            </div>

            {layers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3.5 py-5 text-center text-xs text-slate-500">
                No hay capas de referencia cargadas en este proyecto (ejes, ámbitos,
                hitos PK o servicios WMS).
              </div>
            ) : (
              <ul className="space-y-2">
                {layers.map((layer, idx) => {
                  const isVisible =
                    layer.id in visibleLayerIds
                      ? visibleLayerIds[layer.id]
                      : layer.visible_default;
                  const layerColor = getLayerColor(layer, idx);
                  const isConfirming = confirmDeleteId === layer.id;

                  return (
                    <li
                      key={layer.id}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onToggleLayer(layer.id)}
                          aria-pressed={isVisible}
                          className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                        >
                          <span
                            className={`inline-flex items-center justify-center w-7 h-7 rounded-lg shrink-0 transition ${
                              isVisible
                                ? 'bg-sky-100 text-sky-800'
                                : 'bg-slate-100 text-slate-400'
                            }`}
                          >
                            {isVisible ? (
                              <Eye className="w-4 h-4" />
                            ) : (
                              <EyeOff className="w-4 h-4" />
                            )}
                          </span>

                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-slate-900 truncate">
                              {layer.name}
                            </p>
                            <div className="mt-0.5 flex items-center gap-1.5">
                              {layer.layer_type === 'geojson' ? (
                                <span
                                  className="inline-block w-2.5 h-2.5 rounded-full ring-1 ring-slate-300"
                                  style={{ backgroundColor: layerColor }}
                                  aria-hidden="true"
                                />
                              ) : (
                                <Globe
                                  className="w-3 h-3 text-slate-400"
                                  aria-hidden="true"
                                />
                              )}
                              <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                                {layer.layer_type === 'geojson' ? 'GeoJSON' : 'WMS'}
                              </span>
                            </div>
                          </div>
                        </button>

                        {canManageLayers && !isConfirming && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(layer.id)}
                            aria-label={`Eliminar capa ${layer.name}`}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 transition shrink-0"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      {isConfirming && (
                        <div className="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-red-700 font-medium">
                            ¿Eliminar esta capa?
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              disabled={deletingLayerId === layer.id}
                              className="rounded-md border border-slate-300 px-2 py-1 font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              No
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteLayer(layer.id)}
                              disabled={deletingLayerId === layer.id}
                              className="inline-flex items-center gap-1 rounded-md bg-red-600 px-2 py-1 font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                            >
                              {deletingLayerId === layer.id && (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              )}
                              <span>Sí</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {/* Formulario de alta de capa (GeoJSON o WMS) */}
            {canManageLayers && showAddForm && (
              <form
                onSubmit={handleSubmitLayer}
                className="rounded-xl border border-sky-200 bg-sky-50/50 p-3.5 space-y-3"
              >
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-white p-1 border border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setAddMode('geojson');
                      setFormError(null);
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-semibold transition ${
                      addMode === 'geojson'
                        ? 'bg-sky-700 text-white'
                        : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <FileJson className="w-3.5 h-3.5" />
                    <span>GeoJSON local</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddMode('wms');
                      setFormError(null);
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-semibold transition ${
                      addMode === 'wms'
                        ? 'bg-sky-700 text-white'
                        : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>Servicio WMS</span>
                  </button>
                </div>

                <div>
                  <label
                    htmlFor={layerNameId}
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Nombre de la capa
                  </label>
                  <input
                    id={layerNameId}
                    type="text"
                    required
                    minLength={2}
                    maxLength={200}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={
                      addMode === 'geojson'
                        ? 'Ej. Eje de trazado / Hitos PK'
                        : 'Ej. Catastro / Cartografía oficial'
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                  />
                </div>

                {addMode === 'geojson' ? (
                  <>
                    <div>
                      <label
                        htmlFor={geoFileId}
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        Archivo GeoJSON (WGS84 / EPSG:4326)
                      </label>
                      <label
                        htmlFor={geoFileId}
                        className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-white px-3 py-3 text-xs font-medium text-slate-700 hover:border-sky-500 hover:bg-sky-50/40 cursor-pointer transition"
                      >
                        <Upload className="w-4 h-4 text-sky-700" />
                        <span className="truncate">
                          {geojsonSummary ?? 'Seleccionar archivo .geojson'}
                        </span>
                      </label>
                      <input
                        id={geoFileId}
                        type="file"
                        accept=".geojson,.json,application/geo+json,application/json"
                        onChange={handleGeojsonFileChange}
                        className="sr-only"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <label
                        htmlFor={geoColorId}
                        className="text-xs font-semibold text-slate-700"
                      >
                        Color de representación
                      </label>
                      <input
                        id={geoColorId}
                        type="color"
                        value={geojsonColor}
                        onChange={(e) => setGeojsonColor(e.target.value)}
                        className="h-8 w-12 rounded border border-slate-300 bg-white p-0.5 cursor-pointer"
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label
                        htmlFor={wmsUrlId}
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        URL del servicio WMS
                      </label>
                      <input
                        id={wmsUrlId}
                        type="url"
                        required
                        value={wmsUrl}
                        onChange={(e) => setWmsUrl(e.target.value)}
                        placeholder="https://ovc.catastro.meh.es/Cartografia/WMS/ServidorWMS.aspx"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor={wmsLayersId}
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        Capa(s) WMS (<code className="font-mono">LAYERS</code>)
                      </label>
                      <input
                        id={wmsLayersId}
                        type="text"
                        value={wmsLayers}
                        onChange={(e) => setWmsLayers(e.target.value)}
                        placeholder="Ej. Catastro"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-xs mb-1">
                        <label
                          htmlFor={wmsOpacityId}
                          className="font-semibold text-slate-700"
                        >
                          Opacidad
                        </label>
                        <span className="font-mono text-slate-600">
                          {Math.round(wmsOpacity * 100)} %
                        </span>
                      </div>
                      <input
                        id={wmsOpacityId}
                        type="range"
                        min={0.2}
                        max={1}
                        step={0.05}
                        value={wmsOpacity}
                        onChange={(e) => setWmsOpacity(Number(e.target.value))}
                        className="w-full accent-sky-700"
                      />
                    </div>
                  </>
                )}

                <label
                  htmlFor={visibleDefaultId}
                  className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                >
                  <input
                    id={visibleDefaultId}
                    type="checkbox"
                    checked={visibleDefault}
                    onChange={(e) => setVisibleDefault(e.target.checked)}
                    className="rounded border-slate-300 text-sky-700 focus:ring-sky-600"
                  />
                  <span>Activar capa por defecto al abrir el visor</span>
                </label>

                {formError && (
                  <p
                    role="alert"
                    className="rounded-lg bg-red-50 border border-red-200 px-2.5 py-2 text-[11px] text-red-700"
                  >
                    {formError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      resetForm();
                      setShowAddForm(false);
                    }}
                    disabled={submitting}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-60 transition"
                  >
                    {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Guardar capa</span>
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
}
