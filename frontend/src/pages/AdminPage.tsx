import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  Layers,
  Loader2,
  Plus,
  Save,
  Shield,
  Users,
  X,
} from 'lucide-react';
import {
  USER_ROLE_LABELS,
  type Front,
  type User,
  type UserRole,
} from '../types/domain';
import { useAuth } from '../hooks/useAuth';
import { ApiError, apiClient } from '../services/apiClient';

type AdminTab = 'fronts' | 'users';

export function AdminPage() {
  const { user, activeProject, refreshCatalog } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [activeTab, setActiveTab] = useState<AdminTab>('fronts');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Estado Frentes / Tramos
  const [allFronts, setAllFronts] = useState<Front[]>([]);
  const [loadingFronts, setLoadingFronts] = useState(false);
  const [newFrontCode, setNewFrontCode] = useState('');
  const [newFrontName, setNewFrontName] = useState('');
  const [newFrontOrder, setNewFrontOrder] = useState('10');
  const [creatingFront, setCreatingFront] = useState(false);

  const [editingFrontId, setEditingFrontId] = useState<string | null>(null);
  const [editFrontCode, setEditFrontCode] = useState('');
  const [editFrontName, setEditFrontName] = useState('');
  const [editFrontOrder, setEditFrontOrder] = useState('0');
  const [savingFrontEdit, setSavingFrontEdit] = useState(false);

  // Estado Usuarios (solo admin)
  const [usersList, setUsersList] = useState<User[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserFullName, setNewUserFullName] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('inspector');
  const [creatingUser, setCreatingUser] = useState(false);

  const loadFronts = useCallback(async () => {
    if (!activeProject) return;
    setLoadingFronts(true);
    try {
      const data = await apiClient.get<Front[]>(
        `/projects/${activeProject.id}/fronts`,
        { include_inactive: 'true' }
      );
      setAllFronts(data);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.detail : 'No se pudieron cargar los frentes.',
      });
    } finally {
      setLoadingFronts(false);
    }
  }, [activeProject]);

  const loadUsers = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingUsers(true);
    try {
      const data = await apiClient.get<User[]>('/users');
      setUsersList(data);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.detail : 'No se pudo cargar el listado de usuarios.',
      });
    } finally {
      setLoadingUsers(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadFronts();
  }, [loadFronts]);

  useEffect(() => {
    if (isAdmin && activeTab === 'users') {
      void loadUsers();
    }
  }, [isAdmin, activeTab, loadUsers]);

  const handleCreateFront = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeProject) return;
    setFeedback(null);

    if (!newFrontCode.trim() || !newFrontName.trim()) {
      setFeedback({ type: 'error', text: 'Indica código y nombre para el nuevo frente.' });
      return;
    }

    setCreatingFront(true);
    try {
      await apiClient.post<Front>(`/projects/${activeProject.id}/fronts`, {
        code: newFrontCode.trim().toUpperCase(),
        name: newFrontName.trim(),
        sort_order: Number.parseInt(newFrontOrder, 10) || 0,
        is_active: true,
      });
      setNewFrontCode('');
      setNewFrontName('');
      setNewFrontOrder(String((allFronts.length + 1) * 10));
      setFeedback({ type: 'success', text: 'Frente creado correctamente.' });
      await Promise.all([loadFronts(), refreshCatalog()]);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.detail : 'Error al crear el frente.',
      });
    } finally {
      setCreatingFront(false);
    }
  };

  const startEditFront = (front: Front) => {
    setEditingFrontId(front.id);
    setEditFrontCode(front.code);
    setEditFrontName(front.name);
    setEditFrontOrder(String(front.sort_order));
  };

  const handleSaveFrontEdit = async (frontId: string) => {
    if (!activeProject) return;
    setFeedback(null);
    setSavingFrontEdit(true);
    try {
      await apiClient.patch<Front>(`/projects/${activeProject.id}/fronts/${frontId}`, {
        code: editFrontCode.trim().toUpperCase(),
        name: editFrontName.trim(),
        sort_order: Number.parseInt(editFrontOrder, 10) || 0,
      });
      setEditingFrontId(null);
      setFeedback({ type: 'success', text: 'Frente actualizado correctamente.' });
      await Promise.all([loadFronts(), refreshCatalog()]);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.detail : 'Error al actualizar el frente.',
      });
    } finally {
      setSavingFrontEdit(false);
    }
  };

  const handleToggleFrontActive = async (front: Front) => {
    if (!activeProject) return;
    setFeedback(null);
    try {
      await apiClient.patch<Front>(`/projects/${activeProject.id}/fronts/${front.id}`, {
        is_active: !front.is_active,
      });
      setFeedback({
        type: 'success',
        text: front.is_active
          ? `Frente ${front.code} desactivado.`
          : `Frente ${front.code} activado de nuevo.`,
      });
      await Promise.all([loadFronts(), refreshCatalog()]);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.detail : 'No se pudo cambiar el estado del frente.',
      });
    }
  };

  const handleCreateUser = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFeedback(null);

    if (!newUserEmail.trim() || !newUserFullName.trim() || newUserPassword.length < 8) {
      setFeedback({
        type: 'error',
        text: 'Completa correo, nombre completo y una contraseña de al menos 8 caracteres.',
      });
      return;
    }

    setCreatingUser(true);
    try {
      await apiClient.post<User>('/users', {
        email: newUserEmail.trim().toLowerCase(),
        full_name: newUserFullName.trim(),
        password: newUserPassword,
        role: newUserRole,
        is_active: true,
      });
      setNewUserEmail('');
      setNewUserFullName('');
      setNewUserPassword('');
      setNewUserRole('inspector');
      setFeedback({ type: 'success', text: 'Usuario creado correctamente.' });
      await loadUsers();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.detail : 'Error al crear el usuario.',
      });
    } finally {
      setCreatingUser(false);
    }
  };

  const handleUpdateUserRole = async (targetUser: User, nextRole: UserRole) => {
    setFeedback(null);
    try {
      await apiClient.patch<User>(`/users/${targetUser.id}`, { role: nextRole });
      setFeedback({
        type: 'success',
        text: `Rol de ${targetUser.full_name} actualizado a ${USER_ROLE_LABELS[nextRole]}.`,
      });
      await loadUsers();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.detail : 'No se pudo actualizar el rol.',
      });
    }
  };

  const handleToggleUserActive = async (targetUser: User) => {
    setFeedback(null);
    try {
      await apiClient.patch<User>(`/users/${targetUser.id}`, {
        is_active: !targetUser.is_active,
      });
      setFeedback({
        type: 'success',
        text: targetUser.is_active
          ? `Usuario ${targetUser.full_name} desactivado.`
          : `Usuario ${targetUser.full_name} reactivado.`,
      });
      await loadUsers();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.detail : 'No se pudo cambiar el estado del usuario.',
      });
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold tracking-tight text-slate-900">
            Administración del proyecto
          </h1>
          <p className="text-sm text-slate-600">
            {activeProject
              ? `${activeProject.code} · ${activeProject.name} (EPSG:${activeProject.projected_srid})`
              : 'Sin proyecto seleccionado'}
          </p>
        </div>

        {/* Selector de pestañas */}
        <div role="tablist" className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'fronts'}
            onClick={() => {
              setActiveTab('fronts');
              setFeedback(null);
            }}
            className={`inline-flex min-h-[42px] items-center gap-2 rounded-lg px-4 py-2 text-sm font-bold transition ${
              activeTab === 'fronts'
                ? 'bg-slate-900 text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Layers className="h-4 w-4" aria-hidden="true" />
            Frentes / Tramos
          </button>

          {isAdmin && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'users'}
              onClick={() => {
                setActiveTab('users');
                setFeedback(null);
              }}
              className={`inline-flex min-h-[42px] items-center gap-2 rounded-lg px-4 py-2 text-sm font-bold transition ${
                activeTab === 'users'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Users className="h-4 w-4" aria-hidden="true" />
              Usuarios
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-sm font-semibold ${
            feedback.type === 'error'
              ? 'border-red-300 bg-red-50 text-red-900'
              : 'border-emerald-300 bg-emerald-50 text-emerald-900'
          }`}
        >
          {feedback.type === 'error' ? (
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* PESTAÑA 1: FRENTES / TRAMOS */}
      {activeTab === 'fronts' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          {/* Alta de frente */}
          <form
            onSubmit={(e) => void handleCreateFront(e)}
            className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-1"
          >
            <h2 className="text-base font-extrabold text-slate-900">
              Nuevo Frente / Tramo
            </h2>

            <div>
              <label htmlFor="front-code" className="mb-1 block text-xs font-bold uppercase text-slate-700">
                Código *
              </label>
              <input
                id="front-code"
                type="text"
                required
                maxLength={24}
                value={newFrontCode}
                onChange={(e) => setNewFrontCode(e.target.value)}
                placeholder="Ej. TR03, EST02, VIA01"
                className="block min-h-[46px] w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold uppercase"
              />
            </div>

            <div>
              <label htmlFor="front-name" className="mb-1 block text-xs font-bold uppercase text-slate-700">
                Nombre descriptivo *
              </label>
              <input
                id="front-name"
                type="text"
                required
                maxLength={120}
                value={newFrontName}
                onChange={(e) => setNewFrontName(e.target.value)}
                placeholder="Ej. Tramo 03 — Drenaje y obras de fábrica"
                className="block min-h-[46px] w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor="front-order" className="mb-1 block text-xs font-bold uppercase text-slate-700">
                Orden en desplegables
              </label>
              <input
                id="front-order"
                type="number"
                inputMode="numeric"
                value={newFrontOrder}
                onChange={(e) => setNewFrontOrder(e.target.value)}
                className="block min-h-[46px] w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={creatingFront || !activeProject}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-700 disabled:bg-slate-300"
            >
              {creatingFront ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Plus className="h-4 w-4" aria-hidden="true" />
              )}
              Crear frente
            </button>
          </form>

          {/* Listado y edición de frentes */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-extrabold text-slate-900">
                Frentes configurados ({allFronts.length})
              </h2>
              {loadingFronts && (
                <Loader2 className="h-4 w-4 animate-spin text-blue-600" aria-hidden="true" />
              )}
            </div>

            {allFronts.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">
                Todavía no hay frentes registrados para este proyecto.
              </p>
            ) : (
              <ul className="divide-y divide-slate-200">
                {allFronts.map((front) => {
                  const isEditing = editingFrontId === front.id;

                  return (
                    <li key={front.id} className="py-3.5 first:pt-0 last:pb-0">
                      {isEditing ? (
                        <div className="space-y-2.5 rounded-xl bg-slate-50 p-3">
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                            <input
                              type="text"
                              value={editFrontCode}
                              onChange={(e) => setEditFrontCode(e.target.value)}
                              aria-label="Código del frente"
                              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-bold uppercase"
                            />
                            <input
                              type="text"
                              value={editFrontName}
                              onChange={(e) => setEditFrontName(e.target.value)}
                              aria-label="Nombre del frente"
                              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm sm:col-span-2"
                            />
                            <input
                              type="number"
                              value={editFrontOrder}
                              onChange={(e) => setEditFrontOrder(e.target.value)}
                              aria-label="Orden del frente"
                              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
                            />
                          </div>
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingFrontId(null)}
                              className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700"
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                              Cancelar
                            </button>
                            <button
                              type="button"
                              disabled={savingFrontEdit}
                              onClick={() => void handleSaveFrontEdit(front.id)}
                              className="inline-flex min-h-[40px] items-center gap-1 rounded-lg bg-blue-600 px-3 text-xs font-bold text-white hover:bg-blue-700"
                            >
                              <Save className="h-3.5 w-3.5" aria-hidden="true" />
                              Guardar
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="rounded-md bg-slate-900 px-2 py-0.5 font-mono text-xs font-bold text-white">
                                {front.code}
                              </span>
                              <span className="truncate text-sm font-bold text-slate-900">
                                {front.name}
                              </span>
                              {!front.is_active && (
                                <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-bold text-slate-600">
                                  Inactivo
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-xs text-slate-500">
                              Slug: {front.slug} · Orden: {front.sort_order}
                            </p>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => startEditFront(front)}
                              className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
                            >
                              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                              Editar
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleFrontActive(front)}
                              className={`min-h-[40px] rounded-lg px-3 text-xs font-bold ${
                                front.is_active
                                  ? 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                                  : 'border border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                              }`}
                            >
                              {front.is_active ? 'Desactivar' : 'Activar'}
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* PESTAÑA 2: USUARIOS (SOLO ADMIN) */}
      {activeTab === 'users' && isAdmin && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          {/* Alta de usuario */}
          <form
            onSubmit={(e) => void handleCreateUser(e)}
            className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-1"
          >
            <div className="flex items-center gap-2">
              <Shield className="h-5 w-5 text-blue-600" aria-hidden="true" />
              <h2 className="text-base font-extrabold text-slate-900">Nuevo usuario</h2>
            </div>

            <div>
              <label htmlFor="user-name" className="mb-1 block text-xs font-bold uppercase text-slate-700">
                Nombre completo *
              </label>
              <input
                id="user-name"
                type="text"
                required
                value={newUserFullName}
                onChange={(e) => setNewUserFullName(e.target.value)}
                placeholder="Ej. Técnico de Obra"
                className="block min-h-[46px] w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor="user-email" className="mb-1 block text-xs font-bold uppercase text-slate-700">
                Correo electrónico *
              </label>
              <input
                id="user-email"
                type="email"
                required
                value={newUserEmail}
                onChange={(e) => setNewUserEmail(e.target.value)}
                placeholder="tecnico@empresa.es"
                className="block min-h-[46px] w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor="user-password" className="mb-1 block text-xs font-bold uppercase text-slate-700">
                Contraseña inicial *
              </label>
              <input
                id="user-password"
                type="password"
                required
                minLength={8}
                value={newUserPassword}
                onChange={(e) => setNewUserPassword(e.target.value)}
                placeholder="Mínimo 8 caracteres"
                className="block min-h-[46px] w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor="user-role" className="mb-1 block text-xs font-bold uppercase text-slate-700">
                Rol de permisos *
              </label>
              <select
                id="user-role"
                value={newUserRole}
                onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                className="block min-h-[46px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold"
              >
                <option value="inspector">{USER_ROLE_LABELS.inspector}</option>
                <option value="jefe_unidad">{USER_ROLE_LABELS.jefe_unidad}</option>
                <option value="admin">{USER_ROLE_LABELS.admin}</option>
              </select>
            </div>

            <button
              type="submit"
              disabled={creatingUser}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-700 disabled:bg-slate-300"
            >
              {creatingUser ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Plus className="h-4 w-4" aria-hidden="true" />
              )}
              Crear usuario
            </button>
          </form>

          {/* Listado de usuarios */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-extrabold text-slate-900">
                Usuarios registrados ({usersList.length})
              </h2>
              {loadingUsers && (
                <Loader2 className="h-4 w-4 animate-spin text-blue-600" aria-hidden="true" />
              )}
            </div>

            {usersList.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">
                No se encontraron usuarios.
              </p>
            ) : (
              <ul className="divide-y divide-slate-200">
                {usersList.map((u) => {
                  const isSelf = u.id === user?.id;
                  return (
                    <li
                      key={u.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-bold text-slate-900">
                            {u.full_name}
                          </span>
                          {isSelf && (
                            <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-bold text-blue-800">
                              Tú
                            </span>
                          )}
                          {!u.is_active && (
                            <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-800">
                              Desactivado
                            </span>
                          )}
                        </div>
                        <p className="truncate text-xs text-slate-500">{u.email}</p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label={`Rol de ${u.full_name}`}
                          value={u.role}
                          disabled={isSelf}
                          onChange={(e) =>
                            void handleUpdateUserRole(u, e.target.value as UserRole)
                          }
                          className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-800 disabled:bg-slate-100 disabled:text-slate-500"
                        >
                          <option value="inspector">{USER_ROLE_LABELS.inspector}</option>
                          <option value="jefe_unidad">{USER_ROLE_LABELS.jefe_unidad}</option>
                          <option value="admin">{USER_ROLE_LABELS.admin}</option>
                        </select>

                        <button
                          type="button"
                          disabled={isSelf}
                          onClick={() => void handleToggleUserActive(u)}
                          className={`min-h-[40px] rounded-lg px-3 text-xs font-bold disabled:opacity-40 ${
                            u.is_active
                              ? 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                              : 'border border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                          }`}
                        >
                          {u.is_active ? 'Desactivar' : 'Activar'}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
