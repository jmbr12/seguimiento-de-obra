import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, CloudOff, HardHat, Loader2, LogIn } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { ApiError } from '../services/apiClient';

export function LoginPage() {
  const { user, sessionExpired, isOfflineSession, login } = useAuth();
  const { isOnline } = useNetworkStatus();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fromPath =
    (location.state as { from?: { pathname?: string } } | null)?.from?.pathname || '/';

  if (user && !sessionExpired && !isOfflineSession) {
    return <Navigate to={fromPath} replace />;
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    if (!email.trim() || !password) {
      setError('Introduce tu correo electrónico y contraseña.');
      return;
    }

    setSubmitting(true);
    try {
      await login(email, password);
      navigate(fromPath === '/login' ? '/' : fromPath, { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401 || err.status === 400) {
          setError('Credenciales incorrectas o usuario desactivado.');
        } else {
          setError(err.detail || 'No se pudo iniciar sesión en el servidor.');
        }
      } else {
        setError('No hay conexión con el servidor. Verifica tu red e inténtalo de nuevo.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-slate-950 px-4 py-8">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl sm:p-8">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-md">
            <HardHat className="h-8 w-8" aria-hidden="true" />
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
            Seguimiento de Obra
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Captura fotográfica georreferenciada y visor GIS técnico
          </p>
        </div>

        {!isOnline && (
          <div
            role="status"
            className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
          >
            <CloudOff className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
            <p>
              El dispositivo está sin conexión. Necesitas cobertura para autenticar la sesión por primera vez o renovarla.
            </p>
          </div>
        )}

        {(sessionExpired || isOfflineSession) && (
          <div
            role="status"
            className="mb-4 flex items-start gap-2.5 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900"
          >
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-blue-700" aria-hidden="true" />
            <p>
              {sessionExpired
                ? 'Tu sesión ha caducado. Tus capturas locales en cola siguen intactas y se sincronizarán al iniciar sesión.'
                : 'Inicia sesión para reconectar con el servidor y sincronizar tus capturas guardadas localmente.'}
            </p>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mb-4 flex items-start gap-2.5 rounded-xl border border-red-300 bg-red-50 p-3 text-sm font-medium text-red-900"
          >
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
            <p>{error}</p>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
          <div>
            <label
              htmlFor="login-email"
              className="mb-1.5 block text-sm font-bold text-slate-800"
            >
              Correo electrónico
            </label>
            <input
              id="login-email"
              type="email"
              autoComplete="username"
              inputMode="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="inspector@empresa.es"
              className="block min-h-[48px] w-full rounded-xl border-2 border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="mb-1.5 block text-sm font-bold text-slate-800"
            >
              Contraseña
            </label>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              className="block min-h-[48px] w-full rounded-xl border-2 border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || !isOnline}
            className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-base font-bold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
          >
            {submitting ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                Iniciando sesión...
              </>
            ) : (
              <>
                <LogIn className="h-5 w-5" aria-hidden="true" />
                Acceder a la obra
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
