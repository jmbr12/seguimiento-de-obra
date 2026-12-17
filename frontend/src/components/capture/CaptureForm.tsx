import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Compass,
  Image as ImageIcon,
  Loader2,
  MapPin,
  RefreshCw,
  Save,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  LOCATION_SOURCE_META,
  STATUS_META,
  type InspectionStatus,
  type LocationSource,
  type PendingCapture,
} from '../../types/domain';
import { useAuth } from '../../hooks/useAuth';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';
import {
  formatBytes,
  processCaptureImage,
  type ProcessedImageResult,
} from '../../services/imageProcessor';
import {
  requestBrowserGeolocation,
  resolveCaptureLocation,
  type ResolvedLocation,
} from '../../services/locationResolver';
import { savePendingCapture } from '../../services/offlineDb';
import { syncEngine } from '../../services/syncEngine';
import { MiniMapPicker } from './MiniMapPicker';

const STATUS_OPTIONS: InspectionStatus[] = [
  'incidencia',
  'avance',
  'control_calidad',
  'pendiente',
];

const QUALITY_PREF_KEY = 'seguimiento_obra_original_quality_v1';

function getLastFrontKey(projectId: string): string {
  return `seguimiento_obra_last_front_${projectId}`;
}

function generateClientUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Fallback RFC 4122 v4 para entornos HTTP de prueba local
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

interface CaptureFormProps {
  onSaved?: (capture: PendingCapture) => void;
}

export function CaptureForm({ onSaved }: CaptureFormProps) {
  const { activeProject, fronts } = useAuth();
  const { isOnline } = useNetworkStatus();

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const pkInputRef = useRef<HTMLInputElement | null>(null);
  const photoJobSeqRef = useRef(0);

  const activeFronts = fronts.filter((item) => item.is_active);

  const [selectedFrontId, setSelectedFrontId] = useState<string>('');
  const [pkRaw, setPkRaw] = useState<string>('');
  const [status, setStatus] = useState<InspectionStatus>('avance');
  const [note, setNote] = useState<string>('');

  const [showQuickSettings, setShowQuickSettings] = useState(false);
  const [originalQuality, setOriginalQuality] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(QUALITY_PREF_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const [rawFile, setRawFile] = useState<File | null>(null);
  const [processedImage, setProcessedImage] = useState<ProcessedImageResult | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [processingPhoto, setProcessingPhoto] = useState(false);

  const [location, setLocation] = useState<ResolvedLocation>({
    lon_wgs84: null,
    lat_wgs84: null,
    altitude_m: null,
    gps_accuracy_m: null,
    location_source: 'none',
  });
  const [resolvingLocation, setResolvingLocation] = useState(false);
  const [mapPickerOpen, setMapPickerOpen] = useState(false);

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [successFeedback, setSuccessFeedback] = useState<string | null>(null);

  // Recordar último frente/tramo usado por proyecto
  useEffect(() => {
    if (!activeProject || activeFronts.length === 0) {
      setSelectedFrontId('');
      return;
    }

    let remembered: string | null = null;
    try {
      remembered = window.localStorage.getItem(getLastFrontKey(activeProject.id));
    } catch {
      remembered = null;
    }

    const exists = activeFronts.some((f) => f.id === remembered);
    if (exists && remembered) {
      setSelectedFrontId(remembered);
    } else if (!activeFronts.some((f) => f.id === selectedFrontId)) {
      setSelectedFrontId(activeFronts[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProject?.id, fronts]);

  // Limpiar ObjectURL al cambiar de foto o desmontar
  useEffect(() => {
    if (!processedImage) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(processedImage.blob);
    setPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [processedImage]);

  // Actualizar ubicación a `pk_only` automáticamente si no hay coordenadas pero sí PK
  useEffect(() => {
    if (location.lon_wgs84 !== null && location.lat_wgs84 !== null) {
      return;
    }
    const nextSource: LocationSource = pkRaw.trim().length > 0 ? 'pk_only' : 'none';
    if (location.location_source !== nextSource) {
      setLocation((prev) => ({
        ...prev,
        location_source: nextSource,
      }));
    }
  }, [pkRaw, location.lon_wgs84, location.lat_wgs84, location.location_source]);

  const handleFrontChange = (frontId: string) => {
    setSelectedFrontId(frontId);
    if (activeProject) {
      try {
        window.localStorage.setItem(getLastFrontKey(activeProject.id), frontId);
      } catch {
        // Ignorar en modo privado
      }
    }
  };

  const handleToggleOriginalQuality = async (checked: boolean) => {
    setOriginalQuality(checked);
    try {
      window.localStorage.setItem(QUALITY_PREF_KEY, String(checked));
    } catch {
      // Ignorar
    }

    if (rawFile) {
      const currentJobId = photoJobSeqRef.current;
      setProcessingPhoto(true);
      try {
        const reprocessed = await processCaptureImage(rawFile, {
          originalQuality: checked,
        });
        if (photoJobSeqRef.current !== currentJobId) return;
        setProcessedImage(reprocessed);
      } finally {
        if (photoJobSeqRef.current === currentJobId) {
          setProcessingPhoto(false);
        }
      }
    }
  };

  const handleFileSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Permitir seleccionar de nuevo la misma foto o disparar cámara consecutivamente
    event.target.value = '';
    if (!file) return;

    const jobId = ++photoJobSeqRef.current;
    setFormError(null);
    setSuccessFeedback(null);
    setRawFile(file);
    setProcessingPhoto(true);

    try {
      const processed = await processCaptureImage(file, { originalQuality });
      if (photoJobSeqRef.current !== jobId) return;
      setProcessedImage(processed);
      setProcessingPhoto(false);

      // Resolver ubicación en 3 niveles (EXIF GPS -> Geolocation API -> manual/PK)
      setResolvingLocation(true);
      const resolved = await resolveCaptureLocation(processed.exif, {
        pkRaw,
        timeoutMs: 5000,
      });
      if (photoJobSeqRef.current !== jobId) return;
      setLocation(resolved);
    } catch (err) {
      if (photoJobSeqRef.current !== jobId) return;
      setFormError(
        err instanceof Error
          ? err.message
          : 'No se pudo procesar la fotografía seleccionada.'
      );
    } finally {
      if (photoJobSeqRef.current === jobId) {
        setProcessingPhoto(false);
        setResolvingLocation(false);
      }
    }
  };

  const handleRetryBrowserGps = async () => {
    const jobId = ++photoJobSeqRef.current;
    setResolvingLocation(true);
    try {
      const browserGeo = await requestBrowserGeolocation(5000);
      if (photoJobSeqRef.current !== jobId) return;
      if (browserGeo.lon_wgs84 !== null && browserGeo.lat_wgs84 !== null) {
        setLocation(browserGeo);
      } else {
        setLocation((prev) => ({
          ...prev,
          location_source:
            prev.lon_wgs84 !== null
              ? prev.location_source
              : pkRaw.trim()
                ? 'pk_only'
                : 'none',
          warning: browserGeo.warning,
        }));
      }
    } finally {
      if (photoJobSeqRef.current === jobId) {
        setResolvingLocation(false);
      }
    }
  };

  const handleManualLocationConfirmed = (lon: number, lat: number) => {
    photoJobSeqRef.current += 1;
    setResolvingLocation(false);
    setLocation({
      lon_wgs84: lon,
      lat_wgs84: lat,
      altitude_m: null,
      gps_accuracy_m: null,
      location_source: 'manual_map',
    });
  };

  const handleClearPhoto = () => {
    photoJobSeqRef.current += 1;
    setProcessingPhoto(false);
    setResolvingLocation(false);
    setRawFile(null);
    setProcessedImage(null);
    setLocation({
      lon_wgs84: null,
      lat_wgs84: null,
      altitude_m: null,
      gps_accuracy_m: null,
      location_source: pkRaw.trim() ? 'pk_only' : 'none',
    });
  };

  const handleInsertPlusInPk = () => {
    setPkRaw((prev) => (prev.includes('+') ? prev : `${prev}+`));
    pkInputRef.current?.focus();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    setSuccessFeedback(null);

    if (!activeProject) {
      setFormError('No hay ningún proyecto activo cargado.');
      return;
    }
    if (!processedImage) {
      setFormError('Debes hacer o adjuntar una fotografía antes de guardar el registro.');
      return;
    }
    if (!selectedFrontId) {
      setFormError('Selecciona el Frente / Tramo de obra.');
      return;
    }

    const front = activeFronts.find((f) => f.id === selectedFrontId);
    if (!front) {
      setFormError('El Frente / Tramo seleccionado no está disponible.');
      return;
    }

    const trimmedPk = pkRaw.trim() || null;
    const effectiveLocationSource: LocationSource =
      location.lon_wgs84 !== null && location.lat_wgs84 !== null
        ? location.location_source
        : trimmedPk
          ? 'pk_only'
          : 'none';

    const capture: PendingCapture = {
      client_uuid: generateClientUuid(),
      project_id: activeProject.id,
      front_id: front.id,
      front_name: front.name,
      front_code: front.code,
      pk_raw: trimmedPk,
      status,
      note: note.trim(),
      captured_at: processedImage.exif.captured_at || new Date().toISOString(),
      lon_wgs84: location.lon_wgs84,
      lat_wgs84: location.lat_wgs84,
      altitude_m: location.altitude_m,
      gps_accuracy_m: location.gps_accuracy_m,
      location_source: effectiveLocationSource,
      photo_blob: processedImage.blob,
      photo_filename: processedImage.filename,
      photo_mime: processedImage.mimeType,
      original_size_bytes: processedImage.originalSizeBytes,
      compressed_size_bytes: processedImage.compressedSizeBytes,
      width_px: processedImage.widthPx,
      height_px: processedImage.heightPx,
      original_quality: processedImage.originalQuality,
      client_exif: processedImage.exif.raw,
      sync_status: 'pending',
      retry_count: 0,
      next_retry_at: 0,
      last_error: null,
      created_at_local: Date.now(),
    };

    setSaving(true);
    try {
      // Guardar SIEMPRE primero en IndexedDB para tolerancia total a cortes de cobertura
      await savePendingCapture(capture);
      await syncEngine.notifyQueueChanged();

      if (isOnline) {
        void syncEngine.syncNow(false);
      }

      onSaved?.(capture);

      // Reiniciar campos de la captura actual manteniendo Frente/Tramo y preferencia de calidad
      photoJobSeqRef.current += 1;
      setProcessingPhoto(false);
      setResolvingLocation(false);
      setRawFile(null);
      setProcessedImage(null);
      setPkRaw('');
      setNote('');
      setLocation({
        lon_wgs84: null,
        lat_wgs84: null,
        altitude_m: null,
        gps_accuracy_m: null,
        location_source: 'none',
      });

      setSuccessFeedback(
        isOnline
          ? `Registro guardado (${front.code}${trimmedPk ? ` · PK ${trimmedPk}` : ''}) y enviado a sincronización.`
          : `Registro guardado en cola offline (${front.code}${trimmedPk ? ` · PK ${trimmedPk}` : ''}). Se subirá al recuperar cobertura.`
      );
    } catch (err) {
      setFormError(
        err instanceof Error
          ? `No se pudo guardar en el almacenamiento local: ${err.message}`
          : 'Error al guardar la captura en el dispositivo.'
      );
    } finally {
      setSaving(false);
    }
  };

  const locMeta = LOCATION_SOURCE_META[location.location_source];

  return (
    <>
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6"
        noValidate
      >
        {/* Cabecera + Ajustes rápidos */}
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-extrabold tracking-tight text-slate-900 sm:text-xl">
              Nueva captura de obra
            </h1>
            <p className="text-xs font-medium text-slate-600">
              Flujo rápido en campo · Guardado local inmediato
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowQuickSettings((prev) => !prev)}
            aria-expanded={showQuickSettings}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
              showQuickSettings || originalQuality
                ? 'border-blue-600 bg-blue-50 text-blue-800'
                : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            <span>{originalQuality ? 'Calidad: Original' : 'Ajustes'}</span>
          </button>
        </div>

        {/* Panel desplegable de ajustes rápidos */}
        {showQuickSettings && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3">
              <div>
                <span className="block text-sm font-bold text-slate-900">
                  Subir en resolución original
                </span>
                <span className="block text-xs text-slate-600">
                  Desactivado por defecto: optimiza a máx. 2048 px (JPEG 82%) conservando GPS EXIF para subir rápido con 3G/4G.
                </span>
              </div>
              <input
                type="checkbox"
                checked={originalQuality}
                onChange={(e) => void handleToggleOriginalQuality(e.target.checked)}
                className="h-6 w-6 shrink-0 rounded border-slate-400 text-blue-600 focus:ring-blue-600"
              />
            </label>
          </div>
        )}

        {/* Feedback de éxito / error */}
        {successFeedback && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-start gap-2.5 rounded-xl border-2 border-emerald-400 bg-emerald-50 p-3 text-sm font-bold text-emerald-950"
          >
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
            <span>{successFeedback}</span>
          </div>
        )}

        {formError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border-2 border-red-400 bg-red-50 p-3 text-sm font-bold text-red-950"
          >
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
            <span>{formError}</span>
          </div>
        )}

        {/* CAMPO 1: FOTOGRAFÍA */}
        <section aria-labelledby="capture-photo-heading" className="space-y-2.5">
          <div className="flex items-center justify-between">
            <label
              id="capture-photo-heading"
              className="text-sm font-extrabold uppercase tracking-wide text-slate-800"
            >
              1. Fotografía *
            </label>
            {processedImage && (
              <span className="text-xs font-semibold text-slate-600">
                {formatBytes(processedImage.compressedSizeBytes)}
                {!processedImage.originalQuality &&
                processedImage.originalSizeBytes > processedImage.compressedSizeBytes
                  ? ` (antes ${formatBytes(processedImage.originalSizeBytes)})`
                  : ''}
              </span>
            )}
          </div>

          {/* Inputs de archivo ocultos */}
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => void handleFileSelected(e)}
            className="sr-only"
            aria-label="Hacer fotografía con la cámara"
          />
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            onChange={(e) => void handleFileSelected(e)}
            className="sr-only"
            aria-label="Seleccionar fotografía de la galería"
          />

          {!processedImage ? (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                disabled={processingPhoto}
                className="inline-flex min-h-[64px] items-center justify-center gap-3 rounded-2xl bg-slate-900 px-5 py-4 text-base font-extrabold text-white shadow-md transition active:scale-[0.99] hover:bg-slate-800 disabled:opacity-60 sm:col-span-2"
              >
                {processingPhoto ? (
                  <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
                ) : (
                  <Camera className="h-6 w-6 text-amber-400" aria-hidden="true" />
                )}
                <span>{processingPhoto ? 'Procesando imagen...' : 'Hacer foto'}</span>
              </button>

              <button
                type="button"
                onClick={() => galleryInputRef.current?.click()}
                disabled={processingPhoto}
                className="inline-flex min-h-[56px] items-center justify-center gap-2 rounded-2xl border-2 border-slate-300 bg-slate-50 px-4 py-3 text-sm font-extrabold text-slate-900 transition hover:bg-slate-100 disabled:opacity-60"
              >
                <ImageIcon className="h-5 w-5 text-blue-700" aria-hidden="true" />
                <span>Galería</span>
              </button>
            </div>
          ) : (
            <div className="relative overflow-hidden rounded-2xl border-2 border-slate-300 bg-slate-900">
              {previewUrl && (
                <img
                  src={previewUrl}
                  alt="Vista previa de la fotografía de inspección"
                  className="max-h-72 w-full object-contain bg-slate-950"
                />
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/95 px-3 py-2 text-xs text-slate-200">
                <span>
                  {processedImage.widthPx && processedImage.heightPx
                    ? `${processedImage.widthPx} × ${processedImage.heightPx} px`
                    : 'Imagen lista'}
                  {processedImage.originalQuality ? ' · Original' : ' · Optimizada'}
                </span>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-lg bg-slate-700 px-2.5 py-1 text-xs font-bold text-white hover:bg-slate-600"
                  >
                    <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                    Repetir
                  </button>
                  <button
                    type="button"
                    onClick={handleClearPhoto}
                    aria-label="Quitar fotografía"
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-lg bg-red-600/90 px-2.5 py-1 text-xs font-bold text-white hover:bg-red-600"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Quitar
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Bloque de resolución de ubicación (3 niveles) */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-extrabold ${locMeta.badgeClass}`}
                >
                  {resolvingLocation ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {resolvingLocation ? 'Obteniendo GPS...' : locMeta.label}
                </span>

                {location.gps_accuracy_m !== null && (
                  <span className="rounded-md bg-white px-2 py-1 text-xs font-bold text-slate-700 ring-1 ring-slate-200">
                    Precisión ±{Math.round(location.gps_accuracy_m)} m
                  </span>
                )}
              </div>

              {location.lon_wgs84 !== null && location.lat_wgs84 !== null && (
                <span className="font-mono text-xs font-semibold text-slate-700">
                  {location.lat_wgs84.toFixed(6)}°, {location.lon_wgs84.toFixed(6)}°
                  {location.altitude_m !== null ? ` · Z ${location.altitude_m} m` : ''}
                </span>
              )}
            </div>

            {location.warning && location.lon_wgs84 === null && (
              <p className="mt-1.5 text-xs font-medium text-amber-800">
                {location.warning} Puedes marcar el punto en el mapa o guardar solo con PK.
              </p>
            )}

            <div className="mt-2.5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void handleRetryBrowserGps()}
                disabled={resolvingLocation}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100 disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-4 w-4 text-blue-700 ${resolvingLocation ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                {location.lon_wgs84 !== null ? 'Actualizar GPS' : 'Obtener GPS'}
              </button>

              <button
                type="button"
                onClick={() => setMapPickerOpen(true)}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-blue-300 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-900 hover:bg-blue-100"
              >
                <Compass className="h-4 w-4 text-blue-700" aria-hidden="true" />
                Marcar en mapa
              </button>
            </div>
          </div>
        </section>

        {/* CAMPO 2: FRENTE / TRAMO + PK */}
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="capture-front"
              className="mb-1.5 block text-sm font-extrabold uppercase tracking-wide text-slate-800"
            >
              2. Frente / Tramo *
            </label>
            <select
              id="capture-front"
              value={selectedFrontId}
              onChange={(e) => handleFrontChange(e.target.value)}
              required
              className="block min-h-[50px] w-full rounded-xl border-2 border-slate-300 bg-white px-3.5 py-2.5 text-base font-bold text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              {activeFronts.length === 0 ? (
                <option value="">Sin frentes disponibles</option>
              ) : (
                activeFronts.map((front) => (
                  <option key={front.id} value={front.id}>
                    {front.code} — {front.name}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label
              htmlFor="capture-pk"
              className="mb-1.5 block text-sm font-extrabold uppercase tracking-wide text-slate-800"
            >
              PK / Referencia
            </label>
            <div className="flex gap-1.5">
              <input
                ref={pkInputRef}
                id="capture-pk"
                type="text"
                inputMode="text"
                enterKeyHint="next"
                value={pkRaw}
                onChange={(e) => setPkRaw(e.target.value)}
                placeholder="Ej. 12+450 o Pila P3"
                maxLength={40}
                className="block min-h-[50px] min-w-0 flex-1 rounded-xl border-2 border-slate-300 bg-white px-3.5 py-2.5 text-base font-semibold text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleInsertPlusInPk}
                title="Insertar símbolo + de PK"
                aria-label="Insertar símbolo más en el PK"
                className="inline-flex min-h-[50px] min-w-[48px] shrink-0 items-center justify-center rounded-xl border-2 border-slate-300 bg-slate-100 text-lg font-extrabold text-slate-900 hover:bg-slate-200"
              >
                +
              </button>
            </div>
          </div>
        </section>

        {/* CAMPO 3: ESTADO / TIPO (4 CHIPS TÁCTILES DE UN TOQUE) */}
        <section aria-labelledby="capture-status-heading">
          <span
            id="capture-status-heading"
            className="mb-2 block text-sm font-extrabold uppercase tracking-wide text-slate-800"
          >
            3. Estado / Tipo *
          </span>
          <div
            role="radiogroup"
            aria-labelledby="capture-status-heading"
            className="grid grid-cols-2 gap-2.5 sm:grid-cols-4"
          >
            {STATUS_OPTIONS.map((option) => {
              const meta = STATUS_META[option];
              const isSelected = status === option;

              return (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => setStatus(option)}
                  className={`flex min-h-[52px] items-center justify-center gap-2 rounded-xl border-2 px-3 py-2.5 text-sm font-extrabold transition ${
                    isSelected
                      ? 'border-slate-900 bg-slate-900 text-white shadow-md'
                      : 'border-slate-300 bg-white text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="h-3.5 w-3.5 shrink-0 rounded-full ring-2 ring-white/80"
                    style={{ backgroundColor: meta.color }}
                  />
                  <span className="truncate">{meta.label}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* CAMPO 4: NOTA DE OBSERVACIÓN (COMPATIBLE CON DICTADO POR VOZ MÓVIL) */}
        <section>
          <label
            htmlFor="capture-note"
            className="mb-1.5 block text-sm font-extrabold uppercase tracking-wide text-slate-800"
          >
            4. Nota de observación
          </label>
          <textarea
            id="capture-note"
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Describe el estado, incidencia o control ejecutado (admite dictado por voz del teclado móvil)..."
            className="block w-full rounded-xl border-2 border-slate-300 bg-white px-3.5 py-3 text-base text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
          />
        </section>

        {/* BOTÓN PRINCIPAL DE GUARDADO */}
        <div className="pt-1">
          <button
            type="submit"
            disabled={saving || processingPhoto || !processedImage || activeFronts.length === 0}
            className="inline-flex min-h-[58px] w-full items-center justify-center gap-2.5 rounded-2xl bg-blue-600 px-6 py-4 text-base font-extrabold text-white shadow-lg transition active:scale-[0.99] hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 disabled:shadow-none"
          >
            {saving ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                Guardando registro...
              </>
            ) : (
              <>
                <Save className="h-5 w-5" aria-hidden="true" />
                {isOnline ? 'Guardar y sincronizar' : 'Guardar en cola offline'}
              </>
            )}
          </button>
        </div>
      </form>

      {/* Selector manual ligero sobre MapLibre */}
      <MiniMapPicker
        open={mapPickerOpen}
        initialLon={location.lon_wgs84}
        initialLat={location.lat_wgs84}
        projectCenterLon={activeProject?.default_center_lon}
        projectCenterLat={activeProject?.default_center_lat}
        projectZoom={activeProject?.default_zoom}
        onConfirm={handleManualLocationConfirmed}
        onClose={() => setMapPickerOpen(false)}
      />
    </>
  );
}
