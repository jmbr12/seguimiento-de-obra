import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CloudOff,
  Loader2,
  Lock,
  RefreshCw,
  UploadCloud,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';
import { useSyncQueue } from '../../hooks/useSyncQueue';

interface SyncStatusBannerProps {
  onOpenQueue: () => void;
}

export function SyncStatusBanner({ onOpenQueue }: SyncStatusBannerProps) {
  const navigate = useNavigate();
  const { sessionExpired, isOfflineSession } = useAuth();
  const { isOnline } = useNetworkStatus();
  const { snapshot, syncNow } = useSyncQueue();

  const needsReauth = sessionExpired || snapshot.authPausedCount > 0;
  const showLoginButton = needsReauth || (isOfflineSession && isOnline);
  const hasPending = snapshot.pendingCount > 0;
  const hasErrors = snapshot.errorCount > 0;

  if (isOnline && !needsReauth && !hasPending && !isOfflineSession) {
    return null;
  }

  let containerClass = 'bg-slate-800 text-white border-slate-700';
  let icon = <UploadCloud className="h-5 w-5 shrink-0" aria-hidden="true" />;
  let message = '';

  if (needsReauth) {
    containerClass = 'bg-amber-950 text-amber-50 border-amber-800';
    icon = <Lock className="h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" />;
    message =
      snapshot.pendingCount > 0
        ? `Sesión caducada. ${snapshot.pendingCount} captura(s) protegida(s) en cola local hasta volver a iniciar sesión.`
        : 'Sesión caducada. Inicia sesión de nuevo para continuar sincronizando.';
  } else if (!isOnline) {
    containerClass = 'bg-slate-900 text-amber-200 border-slate-700';
    icon = <CloudOff className="h-5 w-5 shrink-0 text-amber-400" aria-hidden="true" />;
    message =
      snapshot.pendingCount > 0
        ? `Modo sin conexión · ${snapshot.pendingCount} captura(s) guardada(s) en dispositivo`
        : 'Modo sin conexión · Las capturas se guardarán en el dispositivo automáticamente';
  } else if (snapshot.isSyncing) {
    containerClass = 'bg-blue-900 text-blue-50 border-blue-800';
    icon = <Loader2 className="h-5 w-5 shrink-0 animate-spin text-blue-200" aria-hidden="true" />;
    message = `Sincronizando cola offline (${snapshot.pendingCount} pendiente${snapshot.pendingCount === 1 ? '' : 's'})...`;
  } else if (hasErrors) {
    containerClass = 'bg-red-900 text-red-50 border-red-800';
    icon = <AlertTriangle className="h-5 w-5 shrink-0 text-red-200" aria-hidden="true" />;
    message = `${snapshot.pendingCount} captura(s) pendiente(s) (${snapshot.errorCount} con error de envío)`;
  } else if (hasPending) {
    containerClass = 'bg-blue-950 text-blue-50 border-blue-800';
    icon = <UploadCloud className="h-5 w-5 shrink-0 text-blue-300" aria-hidden="true" />;
    message = `${snapshot.pendingCount} captura(s) pendiente(s) de subir al servidor`;
  } else if (isOfflineSession) {
    containerClass = 'bg-amber-900 text-amber-50 border-amber-800';
    icon = <AlertTriangle className="h-5 w-5 shrink-0 text-amber-200" aria-hidden="true" />;
    message = 'Sesión iniciada con caché local. Vuelve a iniciar sesión para sincronizar.';
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`border-b px-3 py-2 text-sm font-medium ${containerClass}`}
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {icon}
          <span className="truncate sm:whitespace-normal">{message}</span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {showLoginButton && (
            <button
              type="button"
              onClick={() => navigate('/login')}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-300"
            >
              Iniciar sesión
            </button>
          )}

          {hasPending && isOnline && !needsReauth && (
            <button
              type="button"
              onClick={() => void syncNow(true)}
              disabled={snapshot.isSyncing}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${snapshot.isSyncing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Sincronizar
            </button>
          )}

          {hasPending && (
            <button
              type="button"
              onClick={onOpenQueue}
              className="inline-flex min-h-[38px] items-center rounded-lg border border-white/25 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/15"
            >
              Ver cola ({snapshot.pendingCount})
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
