import { useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Camera,
  CloudOff,
  HardHat,
  LogOut,
  Map as MapIcon,
  Settings,
  UploadCloud,
  Wifi,
} from 'lucide-react';
import { USER_ROLE_LABELS } from '../../types/domain';
import { useAuth } from '../../hooks/useAuth';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';
import { useSyncQueue } from '../../hooks/useSyncQueue';
import { SyncStatusBanner } from './SyncStatusBanner';
import { PendingQueueDrawer } from '../capture/PendingQueueDrawer';

export function AppShell() {
  const location = useLocation();
  const { user, logout, projects, activeProject, setActiveProject } = useAuth();
  const { isOnline } = useNetworkStatus();
  const { snapshot } = useSyncQueue();
  const [queueDrawerOpen, setQueueDrawerOpen] = useState(false);

  const canManage = user?.role === 'jefe_unidad' || user?.role === 'admin';
  const isMapRoute = location.pathname.startsWith('/visor');

  const handleProjectChange = (projectId: string) => {
    const selected = projects.find((item) => item.id === projectId);
    if (selected) {
      setActiveProject(selected);
    }
  };

  return (
    <div className="flex min-h-[100dvh] flex-col bg-slate-50 text-slate-900">
      {/* Barra superior */}
      <header className="safe-area-top sticky top-0 z-30 border-b border-slate-800 bg-slate-900 text-white shadow-sm">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-3 sm:px-4">
          {/* Marca y selector de proyecto */}
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-inner">
              <HardHat className="h-5 w-5" aria-hidden="true" />
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-extrabold tracking-tight sm:text-base">
                  Seguimiento de Obra
                </span>
                <span
                  title={isOnline ? 'Conectado' : 'Sin conexión'}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                    isOnline
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-amber-500/25 text-amber-300'
                  }`}
                >
                  {isOnline ? (
                    <Wifi className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <CloudOff className="h-3 w-3" aria-hidden="true" />
                  )}
                  <span className="hidden sm:inline">
                    {isOnline ? 'En línea' : 'Offline'}
                  </span>
                </span>
              </div>

              {projects.length > 1 ? (
                <select
                  aria-label="Proyecto activo"
                  value={activeProject?.id ?? ''}
                  onChange={(e) => handleProjectChange(e.target.value)}
                  className="mt-0.5 max-w-[200px] truncate rounded bg-slate-800 px-1.5 py-0.5 text-xs font-medium text-slate-200 focus:bg-slate-700"
                >
                  {projects.map((proj) => (
                    <option key={proj.id} value={proj.id}>
                      {proj.code} · {proj.name}
                    </option>
                  ))}
                </select>
              ) : (
                activeProject && (
                  <p className="truncate text-xs text-slate-300">
                    {activeProject.code} · {activeProject.name}
                  </p>
                )
              )}
            </div>
          </div>

          {/* Navegación escritorio */}
          <nav aria-label="Navegación principal" className="hidden items-center gap-1 md:flex">
            <NavLink
              to="/"
              end
              className={({ isActive }) =>
                `inline-flex min-h-[40px] items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
                  isActive
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-200 hover:bg-slate-800 hover:text-white'
                }`
              }
            >
              <Camera className="h-4 w-4" aria-hidden="true" />
              Captura
            </NavLink>

            <NavLink
              to="/visor"
              className={({ isActive }) =>
                `inline-flex min-h-[40px] items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
                  isActive
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-200 hover:bg-slate-800 hover:text-white'
                }`
              }
            >
              <MapIcon className="h-4 w-4" aria-hidden="true" />
              Visor GIS
            </NavLink>

            {canManage && (
              <NavLink
                to="/admin"
                className={({ isActive }) =>
                  `inline-flex min-h-[40px] items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
                    isActive
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-200 hover:bg-slate-800 hover:text-white'
                  }`
                }
              >
                <Settings className="h-4 w-4" aria-hidden="true" />
                Administración
              </NavLink>
            )}
          </nav>

          {/* Acciones derecha: Cola + Usuario + Salir */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setQueueDrawerOpen(true)}
              aria-label={`Abrir cola offline (${snapshot.pendingCount} pendientes)`}
              className={`relative inline-flex h-10 items-center gap-1.5 rounded-lg px-2.5 text-xs font-bold transition ${
                snapshot.pendingCount > 0
                  ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                  : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <UploadCloud className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Cola</span>
              <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-black/20 px-1.5 py-0.5 text-[11px] font-extrabold">
                {snapshot.pendingCount}
              </span>
            </button>

            {user && (
              <div className="hidden text-right lg:block">
                <p className="max-w-[160px] truncate text-xs font-bold leading-tight text-white">
                  {user.full_name}
                </p>
                <p className="text-[11px] leading-tight text-slate-400">
                  {USER_ROLE_LABELS[user.role]}
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={() => void logout()}
              title="Cerrar sesión"
              aria-label="Cerrar sesión"
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* Banner de conectividad / sincronización */}
      <SyncStatusBanner onOpenQueue={() => setQueueDrawerOpen(true)} />

      {/* Contenido principal */}
      <main
        className={
          isMapRoute
            ? 'flex min-h-0 flex-1 flex-col pb-16 md:pb-0'
            : 'mx-auto flex w-full max-w-5xl flex-1 flex-col px-3 pb-24 pt-4 sm:px-6 md:pb-8'
        }
      >
        <Outlet />
      </main>

      {/* Navegación inferior móvil (táctil >= 56px, una mano) */}
      <nav
        aria-label="Navegación móvil"
        className="safe-area-bottom fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur md:hidden"
      >
        <div
          className={`grid ${canManage ? 'grid-cols-4' : 'grid-cols-3'} mx-auto max-w-lg`}
        >
          <NavLink
            to="/"
            end
            className={({ isActive }) =>
              `flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-bold ${
                isActive ? 'text-blue-700' : 'text-slate-600'
              }`
            }
          >
            <Camera className="h-5 w-5" aria-hidden="true" />
            Captura
          </NavLink>

          <NavLink
            to="/visor"
            className={({ isActive }) =>
              `flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-bold ${
                isActive ? 'text-blue-700' : 'text-slate-600'
              }`
            }
          >
            <MapIcon className="h-5 w-5" aria-hidden="true" />
            Visor GIS
          </NavLink>

          <button
            type="button"
            onClick={() => setQueueDrawerOpen(true)}
            className="relative flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-bold text-slate-600"
          >
            <span className="relative">
              <UploadCloud className="h-5 w-5" aria-hidden="true" />
              {snapshot.pendingCount > 0 && (
                <span className="absolute -right-2.5 -top-1.5 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-extrabold text-slate-950">
                  {snapshot.pendingCount}
                </span>
              )}
            </span>
            Cola
          </button>

          {canManage && (
            <NavLink
              to="/admin"
              className={({ isActive }) =>
                `flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-bold ${
                  isActive ? 'text-blue-700' : 'text-slate-600'
                }`
              }
            >
              <Settings className="h-5 w-5" aria-hidden="true" />
              Admin
            </NavLink>
          )}
        </div>
      </nav>

      {/* Cajón de cola offline */}
      <PendingQueueDrawer
        open={queueDrawerOpen}
        onClose={() => setQueueDrawerOpen(false)}
      />
    </div>
  );
}
