import { Suspense, lazy, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from './hooks/useAuth';
import { AppShell } from './components/layout/AppShell';
import { LoginPage } from './pages/LoginPage';
import { CapturePage } from './pages/CapturePage';
import { AdminPage } from './pages/AdminPage';

const MapPage = lazy(() => import('./pages/MapPage'));

function FullScreenLoader({ label = 'Cargando aplicación...' }: { label?: string }) {
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-3 bg-slate-50 px-6 text-slate-700">
      <Loader2 className="h-9 w-9 animate-spin text-blue-600" aria-hidden="true" />
      <p className="text-base font-medium">{label}</p>
    </div>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <FullScreenLoader label="Verificando sesión..." />;
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <>{children}</>;
}

function RequireManagerRole({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (!user || (user.role !== 'jefe_unidad' && user.role !== 'admin')) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />

      <Route
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route path="/" element={<CapturePage />} />
        <Route path="/captura" element={<Navigate to="/" replace />} />
        <Route
          path="/visor"
          element={
            <Suspense
              fallback={
                <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-slate-700">
                  <Loader2 className="h-8 w-8 animate-spin text-blue-600" aria-hidden="true" />
                  <p className="text-sm font-medium">Cargando Visor GIS...</p>
                </div>
              }
            >
              <MapPage />
            </Suspense>
          }
        />
        <Route
          path="/admin"
          element={
            <RequireManagerRole>
              <AdminPage />
            </RequireManagerRole>
          }
        />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
