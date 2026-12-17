import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Clock, Map as MapIcon } from 'lucide-react';
import { STATUS_META, type PendingCapture } from '../types/domain';
import { useSyncQueue } from '../hooks/useSyncQueue';
import { CaptureForm } from '../components/capture/CaptureForm';

interface SessionCaptureSummary {
  client_uuid: string;
  front_code: string;
  pk_raw: string | null;
  status: PendingCapture['status'];
  captured_at: string;
}

export function CapturePage() {
  const { snapshot } = useSyncQueue();
  const [sessionCaptures, setSessionCaptures] = useState<SessionCaptureSummary[]>([]);

  const handleSaved = (capture: PendingCapture) => {
    setSessionCaptures((prev) => [
      {
        client_uuid: capture.client_uuid,
        front_code: capture.front_code,
        pk_raw: capture.pk_raw,
        status: capture.status,
        captured_at: capture.captured_at,
      },
      ...prev.slice(0, 4),
    ]);
  };

  return (
    <div className="mx-auto w-full max-w-2xl space-y-5">
      <CaptureForm onSaved={handleSaved} />

      {/* Resumen rápido de actividad de la sesión + acceso directo al Visor GIS */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-extrabold text-slate-900">
              Actividad reciente en este dispositivo
            </h2>
            <p className="text-xs text-slate-600">
              {snapshot.pendingCount > 0
                ? `${snapshot.pendingCount} captura(s) en cola local esperando subida.`
                : 'Cola local al día · Sin capturas pendientes.'}
            </p>
          </div>

          <Link
            to="/visor"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-extrabold text-slate-900 hover:bg-slate-100"
          >
            <MapIcon className="h-4 w-4 text-blue-600" aria-hidden="true" />
            Abrir Visor GIS
          </Link>
        </div>

        {sessionCaptures.length > 0 && (
          <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100 pt-2">
            {sessionCaptures.map((item) => {
              const meta = STATUS_META[item.status];
              return (
                <li
                  key={item.client_uuid}
                  className="flex items-center justify-between gap-2 py-2 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <CheckCircle2
                      className="h-4 w-4 shrink-0 text-emerald-600"
                      aria-hidden="true"
                    />
                    <span className="truncate font-bold text-slate-900">
                      {item.front_code}
                      {item.pk_raw ? ` · PK ${item.pk_raw}` : ''}
                    </span>
                    <span
                      className={`inline-flex shrink-0 rounded border px-1.5 py-0.5 text-[11px] font-bold ${meta.bgClass} ${meta.textClass}`}
                    >
                      {meta.label}
                    </span>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 text-slate-500">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    {new Intl.DateTimeFormat('es-ES', {
                      hour: '2-digit',
                      minute: '2-digit',
                    }).format(new Date(item.captured_at))}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
