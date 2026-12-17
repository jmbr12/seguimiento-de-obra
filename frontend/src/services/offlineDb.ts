import Dexie, { type Table } from 'dexie';
import type { Front, PendingCapture, Project, User } from '../types/domain';

export interface AppMetaRecord {
  key: string;
  value: unknown;
  updated_at: number;
}

class SeguimientoOfflineDB extends Dexie {
  pending_captures!: Table<PendingCapture, string>;
  cached_projects!: Table<Project, string>;
  cached_fronts!: Table<Front, string>;
  app_meta!: Table<AppMetaRecord, string>;

  constructor() {
    super('seguimiento_obra_db');
    this.version(1).stores({
      pending_captures:
        'client_uuid, sync_status, next_retry_at, created_at_local, project_id, front_id',
      cached_projects: 'id, code, slug',
      cached_fronts: 'id, project_id, sort_order',
      app_meta: 'key',
    });
  }
}

export const offlineDb = new SeguimientoOfflineDB();

const META_CACHED_USER = 'cached_user';
const META_ACTIVE_PROJECT_ID = 'active_project_id';
const META_LAST_SYNC_AT = 'last_sync_at';

export async function cacheUserProfile(user: User | null): Promise<void> {
  if (!user) {
    await offlineDb.app_meta.delete(META_CACHED_USER);
    return;
  }
  await offlineDb.app_meta.put({
    key: META_CACHED_USER,
    value: user,
    updated_at: Date.now(),
  });
}

export async function getCachedUserProfile(): Promise<User | null> {
  const record = await offlineDb.app_meta.get(META_CACHED_USER);
  return (record?.value as User | undefined) ?? null;
}

export async function cacheProjects(projects: Project[]): Promise<void> {
  await offlineDb.transaction('rw', offlineDb.cached_projects, async () => {
    await offlineDb.cached_projects.clear();
    if (projects.length > 0) {
      await offlineDb.cached_projects.bulkPut(projects);
    }
  });
}

export async function getCachedProjects(): Promise<Project[]> {
  return offlineDb.cached_projects.toArray();
}

export async function cacheFrontsForProject(
  projectId: string,
  fronts: Front[]
): Promise<void> {
  await offlineDb.transaction('rw', offlineDb.cached_fronts, async () => {
    await offlineDb.cached_fronts.where('project_id').equals(projectId).delete();
    if (fronts.length > 0) {
      await offlineDb.cached_fronts.bulkPut(fronts);
    }
  });
}

export async function getCachedFrontsForProject(projectId: string): Promise<Front[]> {
  const rows = await offlineDb.cached_fronts
    .where('project_id')
    .equals(projectId)
    .toArray();
  return rows.sort((a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code));
}

export async function setStoredActiveProjectId(projectId: string | null): Promise<void> {
  if (!projectId) {
    await offlineDb.app_meta.delete(META_ACTIVE_PROJECT_ID);
    return;
  }
  await offlineDb.app_meta.put({
    key: META_ACTIVE_PROJECT_ID,
    value: projectId,
    updated_at: Date.now(),
  });
}

export async function getStoredActiveProjectId(): Promise<string | null> {
  const record = await offlineDb.app_meta.get(META_ACTIVE_PROJECT_ID);
  return typeof record?.value === 'string' ? record.value : null;
}

export async function setLastSyncTimestamp(timestampMs: number): Promise<void> {
  await offlineDb.app_meta.put({
    key: META_LAST_SYNC_AT,
    value: timestampMs,
    updated_at: timestampMs,
  });
}

export async function getLastSyncTimestamp(): Promise<number | null> {
  const record = await offlineDb.app_meta.get(META_LAST_SYNC_AT);
  return typeof record?.value === 'number' ? record.value : null;
}

export async function savePendingCapture(capture: PendingCapture): Promise<void> {
  await offlineDb.pending_captures.put(capture);
}

export async function getAllPendingCaptures(): Promise<PendingCapture[]> {
  return offlineDb.pending_captures.orderBy('created_at_local').toArray();
}

export async function deletePendingCapture(clientUuid: string): Promise<void> {
  await offlineDb.pending_captures.delete(clientUuid);
}

export async function getPendingStorageEstimateBytes(): Promise<number> {
  const items = await offlineDb.pending_captures.toArray();
  return items.reduce((acc, item) => acc + (item.photo_blob?.size || item.compressed_size_bytes || 0), 0);
}
