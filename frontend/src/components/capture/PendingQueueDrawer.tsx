import { useEffect, useRef, useState, type MouseEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  MapPin,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  LOCATION_SOURCE_META,
  STATUS_META,
  type PendingCapture,
} from '../../types/domain';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';
import { useSyncQueue } from '../../hooks/useSyncQueue';
import { formatBytes } from '../../services/imageProcessor';

interface PendingQueueDrawerProps {
  open: boolean;
  onClose: () => void;
}

function PendingThumbnail({ blob, alt }: { blob: Blob; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [blob]);

  if (!url) {
    return <div className="h-16 w-16 shrink-0 rounded-lg bg-slate-200" />;
  }

  return (
    <img
      src={url}
      alt={alt}
      className="h-16 w-16 shrink-0 rounded-lg border border-slate-200 object-cover"
    />
  );
}

function formatLocalDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function renderSyncBadge(item: PendingCapture) {
  switch (item.sync_status) {
    case 'syncing':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-semibold text-blue-800">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          Subiendo...
        </span>
      );
    case 'error':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-800">
          <AlertCircle className="h-3 w-3" aria-hidden="true" />
          Error de envío
        </span>
      );
    case 'auth_paused':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
          <Lock className="h-3 w-3" aria-hidden="true" />
          Requiere sesión
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-semibold text-slate-800">
          <Clock className="h-3 w-3" aria-hidden="true" />
          Pendiente{item.retry_count > 0 ? ` (reintento ${item.retry_count})` : ''}
        </span>
      );
  }
}

export function PendingQueueDrawer({ open, onClose }: PendingQueueDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const { isOnline } = useNetworkStatus();
  const { items, snapshot, storageBytes, syncNow, retryItem, removeItem } = useSyncQueue();
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleBackdropClick = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target === dialogRef.current) {
      onClose();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onClick={handleBackdropClick}
      aria-labelledby="queue-drawer-title"
      className="app-dialog m-0 ml-auto h-[100dvh] w-full max-w-lg"
    >
      <div className="flex h-full w-full flex-col bg-white shadow-2xl">
        {/* Cabecera */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 px-4 py-3.5 text-white">
          <div>
            <h2 id="queue-drawer-title" className="text-base font-bold">
              Cola offline de capturas ({items.length})
            </h2>
            <p className="text-xs text-slate-300">
              Espacio local reservado: {formatBytes(storageBytes)}
              {snapshot.lastSyncedAt
                ? ` · Última subida: ${new Intl.DateTimeFormat('es-ES', {
                    hour: '2-digit',
                    minute: '2-digit',
                  }).format(snapshot.lastSyncedAt)}`
                : ''}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar cola offline"
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-slate-800 text-slate-200 hover:bg-slate-700 hover:text-white"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Barra de acción */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
          <span className="text-xs font-medium text-slate-600">
            {isOnline
              ? 'Conexión disponible para envío secuencial.'
              : 'Sin conexión. Se enviarán automáticamente al recuperar cobertura.'}
          </span>
          <button
            type="button"
            onClick={() => void syncNow(true)}
            disabled={!isOnline || snapshot.isSyncing || items.length === 0}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
          >
            <RefreshCw
              className={`h-4 w-4 ${snapshot.isSyncing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Sincronizar ahora
          </button>
        </div>

        {/* Lista de pendientes */}
        <div className="flex-1 overflow-y-auto p-4">
          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 py-14 text-center">
              <CheckCircle2 className="h-12 w-12 text-emerald-600" aria-hidden="true" />
              <div>
                <p className="text-base font-bold text-slate-900">
                  Todo sincronizado
                </p>
                <p className="mt-1 text-sm text-slate-600">
                  No quedan fotografías pendientes de subir en este dispositivo.
                </p>
              </div>
            </div>
          ) : (
            <ul className="space-y-3">
              {items.map((item) => {
                const statusMeta = STATUS_META[item.status];
                const locMeta = LOCATION_SOURCE_META[item.location_source];
                const isConfirmingDelete = confirmDeleteId === item.client_uuid;

                return (
                  <li
                    key={item.client_uuid}
                    className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"
                  >
                    <div className="flex gap-3">
                      <PendingThumbnail
                        blob={item.photo_blob}
                        alt={`Captura ${item.front_code} ${item.pk_raw ?? ''}`}
                      />

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-bold ${statusMeta.bgClass} ${statusMeta.textClass}`}
                          >
                            {statusMeta.label}
                          </span>
                          {renderSyncBadge(item)}
                        </div>

                        <p className="mt-1.5 truncate text-sm font-bold text-slate-900">
                          {item.front_code} — {item.front_name}
                          {item.pk_raw ? ` · PK ${item.pk_raw}` : ''}
                        </p>

                        <p className="mt-0.5 text-xs text-slate-600">
                          {formatLocalDateTime(item.captured_at)} ·{' '}
                          {formatBytes(item.compressed_size_bytes)}
                          {item.original_quality ? ' (Original)' : ' (Optimizada)'}
                        </p>

                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-semibold ${locMeta.badgeClass}`}
                          >
                            <MapPin className="h-3 w-3" aria-hidden="true" />
                            {locMeta.shortLabel}
                            {item.gps_accuracy_m !== null
                              ? ` (±${Math.round(item.gps_accuracy_m)} m)`
                              : ''}
                          </span>
                        </div>

                        {item.note && (
                          <p className="mt-1.5 line-clamp-2 text-xs text-slate-700">
                            {item.note}
                          </p>
                        )}

                        {item.last_error && (
                          <p className="mt-2 rounded-lg bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-800">
                            {item.last_error}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-end gap-2 border-t border-slate-100 pt-2.5">
                      {isConfirmingDelete ? (
                        <>
                          <span className="mr-auto text-xs font-semibold text-red-700">
                            ¿Eliminar captura local?
                          </span>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[40px] rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              void removeItem(item.client_uuid);
                            }}
                            className="min-h-[40px] rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-700"
                          >
                            Sí, eliminar
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => void retryItem(item.client_uuid)}
                            disabled={!isOnline || item.sync_status === 'syncing'}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-800 hover:bg-blue-100 disabled:opacity-50"
                          >
                            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                            Reintentar
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(item.client_uuid)}
                            disabled={item.sync_status === 'syncing'}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Descartar
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </dialog>
  );
}
