import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { Front, Project, User } from '../types/domain';
import { ApiError, apiClient } from '../services/apiClient';
import {
  cacheFrontsForProject,
  cacheProjects,
  cacheUserProfile,
  getCachedFrontsForProject,
  getCachedProjects,
  getCachedUserProfile,
  getStoredActiveProjectId,
  setStoredActiveProjectId,
} from '../services/offlineDb';
import { syncEngine } from '../services/syncEngine';

interface LoginResponse {
  access_token: string;
  token_type?: string;
  user?: User;
}

export interface AuthContextValue {
  user: User | null;
  isLoading: boolean;
  isOfflineSession: boolean;
  sessionExpired: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  projects: Project[];
  activeProject: Project | null;
  setActiveProject: (project: Project) => void;
  fronts: Front[];
  refreshCatalog: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isOfflineSession, setIsOfflineSession] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProject, setActiveProjectState] = useState<Project | null>(null);
  const [fronts, setFronts] = useState<Front[]>([]);

  const loadFrontsForProject = useCallback(async (projectId: string) => {
    try {
      const remoteFronts = await apiClient.get<Front[]>(`/projects/${projectId}/fronts`);
      const sorted = [...remoteFronts].sort(
        (a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code)
      );
      setFronts(sorted);
      await cacheFrontsForProject(projectId, sorted);
    } catch {
      const cached = await getCachedFrontsForProject(projectId);
      setFronts(cached);
    }
  }, []);

  const loadCatalog = useCallback(
    async (preferredProjectId?: string | null) => {
      let projectList: Project[] = [];
      try {
        projectList = await apiClient.get<Project[]>('/projects');
        await cacheProjects(projectList);
      } catch {
        projectList = await getCachedProjects();
      }

      setProjects(projectList);

      if (projectList.length === 0) {
        setActiveProjectState(null);
        setFronts([]);
        return;
      }

      const storedId = preferredProjectId ?? (await getStoredActiveProjectId());
      const chosen =
        projectList.find((item) => item.id === storedId) ?? projectList[0];

      setActiveProjectState(chosen);
      await setStoredActiveProjectId(chosen.id);
      await loadFrontsForProject(chosen.id);
    },
    [loadFrontsForProject]
  );

  const setActiveProject = useCallback(
    (project: Project) => {
      setActiveProjectState(project);
      void setStoredActiveProjectId(project.id);
      void loadFrontsForProject(project.id);
    },
    [loadFrontsForProject]
  );

  const refreshCatalog = useCallback(async () => {
    await loadCatalog(activeProject?.id ?? null);
  }, [activeProject?.id, loadCatalog]);

  const login = useCallback(
    async (email: string, password: string) => {
      const data = await apiClient.post<LoginResponse>('/auth/login', {
        email: email.trim().toLowerCase(),
        password,
      });

      apiClient.setAccessToken(data.access_token);
      const profile = data.user ?? (await apiClient.get<User>('/auth/me'));

      setUser(profile);
      setIsOfflineSession(false);
      setSessionExpired(false);
      await cacheUserProfile(profile);
      await loadCatalog();
      void syncEngine.resumeAfterAuth();
    },
    [loadCatalog]
  );

  const logout = useCallback(async () => {
    try {
      await apiClient.post('/auth/logout');
    } catch {
      // Continuar cierre de sesión local aunque no haya red
    } finally {
      apiClient.setAccessToken(null);
      setUser(null);
      setProjects([]);
      setActiveProjectState(null);
      setFronts([]);
      setIsOfflineSession(false);
      setSessionExpired(false);
      await cacheUserProfile(null);
    }
  }, []);

  useEffect(() => {
    syncEngine.init();
    const unsubscribeAuthFail = apiClient.onAuthFailure(() => {
      setSessionExpired(true);
    });
    return () => {
      unsubscribeAuthFail();
    };
  }, []);

  useEffect(() => {
    let active = true;

    async function bootstrapSession() {
      setIsLoading(true);
      try {
        const refreshedToken = await apiClient.refreshAccessToken();
        if (refreshedToken) {
          const me = await apiClient.get<User>('/auth/me');
          if (!active) return;
          setUser(me);
          setIsOfflineSession(false);
          setSessionExpired(false);
          await cacheUserProfile(me);
          await loadCatalog();
          return;
        }

        // Si estamos offline, permitir operar en campo con el perfil y catálogo cacheados
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          const cachedUser = await getCachedUserProfile();
          if (cachedUser && active) {
            setUser(cachedUser);
            setIsOfflineSession(true);
            await loadCatalog();
            return;
          }
        }

        if (active) {
          setUser(null);
        }
      } catch (err) {
        const isAuthError = err instanceof ApiError && err.status === 401;
        if (!isAuthError) {
          const cachedUser = await getCachedUserProfile();
          if (cachedUser && active) {
            setUser(cachedUser);
            setIsOfflineSession(true);
            await loadCatalog();
            return;
          }
        }
        if (active) {
          setUser(null);
        }
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }

    void bootstrapSession();
    return () => {
      active = false;
    };
  }, [loadCatalog]);

  // Al recuperar conectividad tras un arranque offline, intentar renovar sesión silenciosamente
  useEffect(() => {
    if (!isOfflineSession) {
      return;
    }

    let cancelled = false;
    let inFlight = false;

    const tryReconnectSession = async () => {
      if (inFlight || cancelled || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        return;
      }
      inFlight = true;
      try {
        const token = await apiClient.refreshAccessToken();
        if (cancelled) return;

        if (token) {
          const me = await apiClient.get<User>('/auth/me');
          if (cancelled) return;
          setUser(me);
          setIsOfflineSession(false);
          setSessionExpired(false);
          await cacheUserProfile(me);
          await loadCatalog(activeProject?.id ?? null);
          void syncEngine.resumeAfterAuth();
        } else {
          setSessionExpired(true);
        }
      } catch (err) {
        if (!cancelled && err instanceof ApiError && err.status === 401) {
          setSessionExpired(true);
        }
      } finally {
        inFlight = false;
      }
    };

    if (typeof navigator !== 'undefined' && navigator.onLine) {
      void tryReconnectSession();
    }

    const handleOnline = () => {
      void tryReconnectSession();
    };

    window.addEventListener('online', handleOnline);
    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
    };
  }, [isOfflineSession, loadCatalog, activeProject?.id]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isLoading,
      isOfflineSession,
      sessionExpired,
      login,
      logout,
      projects,
      activeProject,
      setActiveProject,
      fronts,
      refreshCatalog,
    }),
    [
      user,
      isLoading,
      isOfflineSession,
      sessionExpired,
      login,
      logout,
      projects,
      activeProject,
      setActiveProject,
      fronts,
      refreshCatalog,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth debe utilizarse dentro de AuthProvider.');
  }
  return ctx;
}
