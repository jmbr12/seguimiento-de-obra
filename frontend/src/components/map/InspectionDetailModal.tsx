import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
  type SyntheticEvent,
} from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  Compass,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  ImageOff,
  Loader2,
  MapPin,
  Maximize2,
  Save,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  STATUS_META,
  type Inspection,
  type InspectionStatus,
  type LocationSource,
  type UserRole,
} from '../../types/domain';
import { apiClient } from '../../services/apiClient';

export interface InspectionDetailModalProps {
  inspectionId: string | null;
  userRole?: UserRole;
  onClose: () => void;
  onUpdated: (updated: Inspection) => void;
  onDeleted: (deletedId: string) => void;
}

const LOCATION_SOURCE_LABELS: Record<LocationSource, string> = {
  exif_gps: 'EXIF GPS de fotografía',
  browser_gps: 'GPS del dispositivo',
  manual_map: 'Marcado manual en mapa',
  pk_only: 'Solo referencia PK',
  none: 'Sin ubicación',
};

const STATUS_OPTIONS: InspectionStatus[] = [
  'incidencia',
  'avance',
  'control_calidad',
  'pendiente',
];

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat('es-ES', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function formatCaptureDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return DATE_TIME_FORMATTER.format(parsed);
}

function formatFileSize(bytes: number | null | undefined): string | null {
  if (bytes == null || !Number.isFinite(bytes)) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function normalizePhotoPath(inspection: Inspection): string {
  const raw = inspection.photo_url?.trim();
  if (raw) {
    // Si el backend devuelve `/api/v1/inspections/...`, se normaliza a ruta relativa al apiClient
    if (raw.startsWith('/api/v1/')) {
      return raw.slice('/api/v1'.length);
    }
    return raw;
  }
  return `/inspections/${inspection.id}/photo`;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Continuar al fallback clásico
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function InspectionDetailModal({
  inspectionId,
  userRole,
  onClose,
  onUpdated,
  onDeleted,
}: InspectionDetailModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const statusSelectId = useId();
  const noteTextareaId = useId();

  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [photoBlobUrl, setPhotoBlobUrl] = useState<string | null>(null);
  const [photoLoading, setPhotoLoading] = useState(false);
  const [photoError, setPhotoError] = useState(false);
  const [photoZoomOpen, setPhotoZoomOpen] = useState(false);

  const [copiedField, setCopiedField] = useState<'wgs84' | 'utm' | null>(null);
  const [downloading, setDownloading] = useState(false);

  // Edición y borrado lógico (jefe_unidad / admin)
  const [isEditing, setIsEditing] = useState(false);
  const [editStatus, setEditStatus] = useState<InspectionStatus>('pendiente');
  const [editNote, setEditNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const canManage = userRole === 'jefe_unidad' || userRole === 'admin';

  // Sincronización con elemento nativo <dialog> (top-layer, foco y tecla Escape)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (inspectionId) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [inspectionId]);

  // Carga del detalle completo de la inspección
  useEffect(() => {
    if (!inspectionId) {
      setInspection(null);
      setError(null);
      setIsEditing(false);
      setConfirmDelete(false);
      setPhotoZoomOpen(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setActionError(null);
    setIsEditing(false);
    setConfirmDelete(false);
    setPhotoZoomOpen(false);

    apiClient
      .get<Inspection>(`/inspections/${inspectionId}`)
      .then((detail) => {
        if (cancelled) return;
        setInspection(detail);
        setEditStatus(detail.status);
        setEditNote(detail.note ?? '');
      })
      .catch((err) => {
        if (cancelled) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'No se pudo cargar el detalle de la inspección.';
        setError(msg);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [inspectionId]);

  // Carga de fotografía autenticada como Blob URL y revocación segura al desmontar
  useEffect(() => {
    if (!inspection) {
      setPhotoBlobUrl(null);
      setPhotoError(false);
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;
    setPhotoLoading(true);
    setPhotoError(false);

    const photoPath = normalizePhotoPath(inspection);
    apiClient
      .fetchProtectedBlobUrl(photoPath)
      .then((blobUrl) => {
        if (cancelled) {
          URL.revokeObjectURL(blobUrl);
          return;
        }
        createdUrl = blobUrl;
        setPhotoBlobUrl(blobUrl);
      })
      .catch(() => {
        if (!cancelled) {
          setPhotoBlobUrl(null);
          setPhotoError(true);
        }
      })
      .finally(() => {
        if (!cancelled) setPhotoLoading(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [inspection?.id, inspection?.photo_url]);

  // Cierre del visor de zoom con Escape sin cerrar primero el modal padre
  const handleDialogCancel = useCallback(
    (event: SyntheticEvent<HTMLDialogElement>) => {
      if (photoZoomOpen) {
        event.preventDefault();
        setPhotoZoomOpen(false);
        return;
      }
      event.preventDefault();
      onClose();
    },
    [photoZoomOpen, onClose],
  );

  const handleBackdropClick = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target === dialogRef.current) {
      if (photoZoomOpen) {
        setPhotoZoomOpen(false);
      } else {
        onClose();
      }
    }
  };

  const handleCopy = async (field: 'wgs84' | 'utm', value: string) => {
    const ok = await copyTextToClipboard(value);
    if (ok) {
      setCopiedField(field);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 2000);
    }
  };

  const handleDownloadOriginal = async () => {
    if (!inspection) return;
    setDownloading(true);
    setActionError(null);
    try {
      const photoPath = normalizePhotoPath(inspection);
      const safeFront = (inspection.front_code || 'FR').replace(/[^a-zA-Z0-9_-]/g, '');
      const filename = `${inspection.short_code || inspection.id}_${safeFront}.jpg`;
      await apiClient.downloadProtectedFile(photoPath, filename);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'No se pudo descargar la imagen original.',
      );
    } finally {
      setDownloading(false);
    }
  };

  const handleSaveEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!inspection) return;
    setSaving(true);
    setActionError(null);
    try {
      const updated = await apiClient.patch<Inspection>(`/inspections/${inspection.id}`, {
        status: editStatus,
        note: editNote,
      });
      setInspection(updated);
      setIsEditing(false);
      onUpdated(updated);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'No se pudieron guardar los cambios.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!inspection) return;
    setDeleting(true);
    setActionError(null);
    try {
      await apiClient.delete(`/inspections/${inspection.id}`);
      const deletedId = inspection.id;
      setConfirmDelete(false);
      onDeleted(deletedId);
      onClose();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'No se pudo eliminar la inspección.',
      );
    } finally {
      setDeleting(false);
    }
  };

  const hasWgs84 =
    inspection?.lat_wgs84 != null &&
    inspection?.lon_wgs84 != null &&
    Number.isFinite(inspection.lat_wgs84) &&
    Number.isFinite(inspection.lon_wgs84);

  const hasUtm =
    inspection?.x_utm != null &&
    inspection?.y_utm != null &&
    Number.isFinite(inspection.x_utm) &&
    Number.isFinite(inspection.y_utm);

  const wgs84Text = hasWgs84
    ? `${inspection!.lat_wgs84!.toFixed(6)}°, ${inspection!.lon_wgs84!.toFixed(6)}°`
    : '';

  const utmText = hasUtm
    ? `X: ${inspection!.x_utm!.toFixed(2)} m, Y: ${inspection!.y_utm!.toFixed(2)} m`
    : '';

  const googleMapsUrl = hasWgs84
    ? `https://www.google.com/maps?q=${inspection!.lat_wgs84!.toFixed(6)},${inspection!.lon_wgs84!.toFixed(6)}`
    : null;

  const statusMeta = inspection
    ? STATUS_META[inspection.status] ?? STATUS_META.pendiente
    : null;

  const sridLabel =
    inspection?.projected_srid === 25830 || !inspection?.projected_srid
      ? 'ETRS89 / UTM 30N (EPSG:25830)'
      : `Proyectadas (EPSG:${inspection.projected_srid})`;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={handleDialogCancel}
      onClick={handleBackdropClick}
      className="m-auto w-[min(56rem,calc(100vw-1rem))] max-h-[calc(100dvh-1.5rem)] rounded-2xl bg-white p-0 text-slate-900 shadow-2xl ring-1 ring-slate-200 backdrop:bg-slate-950/65 backdrop:backdrop-blur-[2px] overflow-hidden open:flex open:flex-col"
    >
      {/* Cabecera */}
      <header className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50/90 shrink-0">
        <div className="min-w-0 flex items-center gap-2.5 flex-wrap">
          <h2 id={titleId} className="text-base font-bold text-slate-900 truncate">
            {inspection
              ? `Inspección ${inspection.short_code}`
              : 'Detalle de inspección'}
          </h2>
          {statusMeta && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusMeta.bgClass} ${statusMeta.textClass}`}
            >
              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: statusMeta.color }}
                aria-hidden="true"
              />
              {statusMeta.label}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar detalle de inspección"
          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 transition"
        >
          <X className="w-5 h-5" />
        </button>
      </header>

      {/* Cuerpo desplazable */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5">
        {loading && (
          <div className="flex flex-col items-center justify-center py-16 gap-3 text-slate-500">
            <Loader2 className="w-7 h-7 animate-spin text-sky-700" />
            <p className="text-sm font-medium">Cargando ficha técnica…</p>
          </div>
        )}

        {!loading && error && (
          <div
            role="alert"
            className="rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-800 flex items-start gap-2.5"
          >
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-red-600" />
            <div>
              <p className="font-semibold">Error al cargar la inspección</p>
              <p className="mt-0.5 text-xs text-red-700">{error}</p>
            </div>
          </div>
        )}

        {!loading && !error && inspection && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Columna fotografía */}
            <div className="lg:col-span-6 flex flex-col gap-2.5">
              <div className="relative aspect-[4/3] w-full rounded-xl bg-slate-900/95 overflow-hidden flex items-center justify-center ring-1 ring-slate-200">
                {photoLoading && (
                  <div className="flex flex-col items-center gap-2 text-slate-300 text-xs">
                    <Loader2 className="w-6 h-6 animate-spin" />
                    <span>Cargando fotografía…</span>
                  </div>
                )}

                {!photoLoading && photoError && (
                  <div className="flex flex-col items-center gap-2 text-slate-400 text-xs px-4 text-center">
                    <ImageOff className="w-8 h-8" />
                    <span>No fue posible recuperar la fotografía protegida.</span>
                  </div>
                )}

                {!photoLoading && !photoError && photoBlobUrl && (
                  <>
                    <img
                      src={photoBlobUrl}
                      alt={`Fotografía de inspección ${inspection.short_code} en ${inspection.front_name}`}
                      onClick={() => setPhotoZoomOpen(true)}
                      className="w-full h-full object-contain cursor-zoom-in"
                    />
                    <button
                      type="button"
                      onClick={() => setPhotoZoomOpen(true)}
                      title="Ver fotografía a pantalla completa"
                      className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1.5 rounded-lg bg-slate-950/75 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-950 transition"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                      <span>Ampliar</span>
                    </button>
                  </>
                )}
              </div>

              {/* Pie técnico de imagen y acciones rápidas */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                <span>
                  {inspection.width_px && inspection.height_px
                    ? `${inspection.width_px} × ${inspection.height_px} px`
                    : 'Resolución original'}
                  {formatFileSize(inspection.file_size_bytes)
                    ? ` · ${formatFileSize(inspection.file_size_bytes)}`
                    : ''}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadOriginal}
                    disabled={downloading}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition"
                  >
                    {downloading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>Descargar original</span>
                  </button>
                  {googleMapsUrl && (
                    <a
                      href={googleMapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-100 transition"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Google Maps</span>
                    </a>
                  )}
                </div>
              </div>
            </div>

            {/* Columna metadatos técnicos y coordenadas */}
            <div className="lg:col-span-6 space-y-4">
              {/* Rejilla de metadatos */}
              <dl className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 text-xs">
                <div className="col-span-2 sm:col-span-1">
                  <dt className="text-slate-500 font-medium">Frente / Tramo</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900">
                    {inspection.front_code
                      ? `${inspection.front_code} — ${inspection.front_name}`
                      : inspection.front_name || '—'}
                  </dd>
                </div>

                <div className="col-span-2 sm:col-span-1">
                  <dt className="text-slate-500 font-medium">PK / Referencia</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900 font-mono">
                    {inspection.pk_raw || 'Sin PK'}
                    {inspection.pk_meters != null && (
                      <span className="ml-1.5 font-normal text-[11px] text-slate-500">
                        ({Number(inspection.pk_meters).toFixed(2)} m)
                      </span>
                    )}
                  </dd>
                </div>

                <div>
                  <dt className="text-slate-500 font-medium inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
                    Captura
                  </dt>
                  <dd className="mt-0.5 font-medium text-slate-900">
                    {formatCaptureDate(inspection.captured_at)}
                  </dd>
                </div>

                <div>
                  <dt className="text-slate-500 font-medium inline-flex items-center gap-1">
                    <UserIcon className="w-3.5 h-3.5" aria-hidden="true" />
                    Inspector
                  </dt>
                  <dd className="mt-0.5 font-medium text-slate-900 truncate">
                    {inspection.inspector_name || '—'}
                  </dd>
                </div>

                <div>
                  <dt className="text-slate-500 font-medium inline-flex items-center gap-1">
                    <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                    Fuente ubicación
                  </dt>
                  <dd className="mt-0.5 font-medium text-slate-900">
                    {LOCATION_SOURCE_LABELS[inspection.location_source] ??
                      inspection.location_source}
                  </dd>
                </div>

                <div>
                  <dt className="text-slate-500 font-medium inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                    Precisión / Cota
                  </dt>
                  <dd className="mt-0.5 font-mono font-medium text-slate-900">
                    {inspection.gps_accuracy_m != null
                      ? `± ${Number(inspection.gps_accuracy_m).toFixed(1)} m`
                      : '—'}
                    {inspection.altitude_m != null
                      ? ` · Z ${Number(inspection.altitude_m).toFixed(1)} m`
                      : ''}
                  </dd>
                </div>
              </dl>

              {/* Bloque explícito de coordenadas duales */}
              <section
                aria-label="Coordenadas geográficas y proyectadas"
                className="rounded-xl border border-slate-200 divide-y divide-slate-200 bg-white"
              >
                {/* WGS84 EPSG:4326 */}
                <div className="p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      WGS84 (EPSG:4326)
                    </p>
                    {hasWgs84 ? (
                      <p className="mt-0.5 font-mono text-xs sm:text-sm font-semibold text-slate-900 tabular-nums">
                        Lat: {inspection.lat_wgs84!.toFixed(6)}° · Lon:{' '}
                        {inspection.lon_wgs84!.toFixed(6)}°
                      </p>
                    ) : (
                      <p className="mt-0.5 text-xs text-slate-500">
                        Sin coordenadas geográficas
                      </p>
                    )}
                  </div>
                  {hasWgs84 && (
                    <button
                      type="button"
                      onClick={() => handleCopy('wgs84', wgs84Text)}
                      className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
                    >
                      {copiedField === 'wgs84' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span className="text-emerald-700">Copiado</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copiar</span>
                        </>
                      )}
                    </button>
                  )}
                </div>

                {/* ETRS89 / UTM 30N EPSG:25830 */}
                <div className="p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      {sridLabel}
                    </p>
                    {hasUtm ? (
                      <p className="mt-0.5 font-mono text-xs sm:text-sm font-semibold text-slate-900 tabular-nums">
                        X (Este): {inspection.x_utm!.toFixed(2)} m · Y (Norte):{' '}
                        {inspection.y_utm!.toFixed(2)} m
                      </p>
                    ) : (
                      <p className="mt-0.5 text-xs text-slate-500">
                        Sin coordenadas proyectadas
                      </p>
                    )}
                  </div>
                  {hasUtm && (
                    <button
                      type="button"
                      onClick={() => handleCopy('utm', utmText)}
                      className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
                    >
                      {copiedField === 'utm' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span className="text-emerald-700">Copiado</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copiar</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </section>

              {/* Nota de observación o formulario de edición */}
              {!isEditing ? (
                <section aria-label="Nota de observación">
                  <h3 className="text-xs font-semibold text-slate-700 mb-1.5">
                    Nota de observación
                  </h3>
                  <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 text-sm text-slate-800 whitespace-pre-wrap min-h-[4.5rem]">
                    {inspection.note?.trim()
                      ? inspection.note
                      : 'Sin observaciones registradas.'}
                  </div>
                </section>
              ) : (
                <form
                  onSubmit={handleSaveEdit}
                  className="rounded-xl border border-sky-200 bg-sky-50/40 p-3.5 space-y-3"
                >
                  <div>
                    <label
                      htmlFor={statusSelectId}
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Estado de la inspección
                    </label>
                    <select
                      id={statusSelectId}
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value as InspectionStatus)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                    >
                      {STATUS_OPTIONS.map((st) => (
                        <option key={st} value={st}>
                          {STATUS_META[st].label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor={noteTextareaId}
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Nota de observación
                    </label>
                    <textarea
                      id={noteTextareaId}
                      rows={4}
                      value={editNote}
                      onChange={(e) => setEditNote(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setIsEditing(false);
                        setEditStatus(inspection.status);
                        setEditNote(inspection.note ?? '');
                        setActionError(null);
                      }}
                      disabled={saving}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-60"
                    >
                      {saving ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      <span>Guardar cambios</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Mensaje de error de acciones */}
              {actionError && (
                <p
                  role="alert"
                  className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700"
                >
                  {actionError}
                </p>
              )}

              {/* Panel de confirmación de borrado lógico */}
              {confirmDelete && (
                <div
                  role="alertdialog"
                  aria-label="Confirmar eliminación de inspección"
                  className="rounded-xl border border-red-300 bg-red-50 p-3.5 space-y-2.5"
                >
                  <p className="text-xs font-semibold text-red-900">
                    ¿Confirmar eliminación lógica de la inspección {inspection.short_code}?
                  </p>
                  <p className="text-[11px] text-red-800">
                    Dejará de mostrarse en el visor y en las exportaciones; la acción
                    quedará registrada en el historial de auditoría.
                  </p>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      disabled={deleting}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmDelete}
                      disabled={deleting}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                    >
                      {deleting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      <span>Eliminar definitivamente</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Acciones de gestión (jefe_unidad / admin) */}
              {canManage && !isEditing && !confirmDelete && (
                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setEditStatus(inspection.status);
                      setEditNote(inspection.note ?? '');
                      setIsEditing(true);
                      setActionError(null);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Editar estado / nota</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDelete(true);
                      setActionError(null);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Eliminar</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Visor de fotografía a pantalla completa dentro del top-layer del diálogo */}
      {photoZoomOpen && photoBlobUrl && inspection && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/95 flex flex-col items-center justify-center p-4"
          onClick={() => setPhotoZoomOpen(false)}
          role="presentation"
        >
          <div className="w-full max-w-6xl flex items-center justify-between text-white mb-3">
            <span className="text-xs sm:text-sm font-semibold">
              {inspection.short_code} · {inspection.front_name}
              {inspection.pk_raw ? ` · PK ${inspection.pk_raw}` : ''}
            </span>
            <button
              type="button"
              onClick={() => setPhotoZoomOpen(false)}
              aria-label="Cerrar vista ampliada"
              className="rounded-lg bg-white/10 p-2 text-white hover:bg-white/20 transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <img
            src={photoBlobUrl}
            alt={`Vista ampliada de inspección ${inspection.short_code}`}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85dvh] max-w-full object-contain rounded-lg shadow-2xl"
          />
        </div>
      )}
    </dialog>
  );
}
