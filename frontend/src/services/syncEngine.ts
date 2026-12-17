import type { Inspection, PendingCapture } from '../types/domain';
import { ApiError, apiClient } from './apiClient';
import {
  deletePendingCapture,
  getAllPendingCaptures,
  getLastSyncTimestamp,
  offlineDb,
  setLastSyncTimestamp,
} from './offlineDb';

export interface SyncEngineSnapshot {
  isSyncing: boolean;
  pendingCount: number;
  errorCount: number;
  authPausedCount: number;
  activeClientUuid: string | null;
  lastSyncedAt: number | null;
  lastMessage: string | null;
}

type SyncListener = (snapshot: SyncEngineSnapshot) => void;

const BASE_BACKOFF_MS = 5000;
const MAX_BACKOFF_MS = 300000; // 5 min

class SyncEngine {
  private isRunning = false;
  private activeClientUuid: string | null = null;
  private retryTimer: number | null = null;
  private listeners = new Set<SyncListener>();
  private initialized = false;
  private lastMessage: string | null = null;
  private lastSyncedAt: number | null = null;

  public init(): void {
    if (this.initialized || typeof window === 'undefined') {
      return;
    }
    this.initialized = true;

    void getLastSyncTimestamp().then((ts) => {
      this.lastSyncedAt = ts;
      void this.emit();
    });

    window.addEventListener('online', this.handleOnline);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    // Intento inicial al arrancar la PWA por si quedaron capturas pendientes en iOS/Android
    if (navigator.onLine) {
      window.setTimeout(() => {
        void this.syncNow(false);
      }, 1200);
    }
  }

  public dispose(): void {
    if (!this.initialized || typeof window === 'undefined') {
      return;
    }
    window.removeEventListener('online', this.handleOnline);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.initialized = false;
  }

  private handleOnline = (): void => {
    this.lastMessage = 'Conexión recuperada. Iniciando sincronización...';
    void this.syncNow(true);
  };

  private handleVisibilityChange = (): void => {
    // Clave en iOS Safari PWA: reanudar cola al volver a primer plano
    if (document.visibilityState === 'visible' && navigator.onLine) {
      void this.syncNow(false);
    }
  };

  public subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    void this.getSnapshot().then((snap) => listener(snap));
    return () => {
      this.listeners.delete(listener);
    };
  }

  public async getSnapshot(): Promise<SyncEngineSnapshot> {
    const items = await getAllPendingCaptures();
    let errorCount = 0;
    let authPausedCount = 0;

    for (const item of items) {
      if (item.sync_status === 'error') {
        errorCount += 1;
      } else if (item.sync_status === 'auth_paused') {
        authPausedCount += 1;
      }
    }

    return {
      isSyncing: this.isRunning,
      pendingCount: items.length,
      errorCount,
      authPausedCount,
      activeClientUuid: this.activeClientUuid,
      lastSyncedAt: this.lastSyncedAt,
      lastMessage: this.lastMessage,
    };
  }

  private async emit(): Promise<void> {
    const snapshot = await this.getSnapshot();
    this.listeners.forEach((listener) => {
      try {
        listener(snapshot);
      } catch {
        // Ignorar errores de suscriptores
      }
    });
  }

  public async notifyQueueChanged(): Promise<void> {
    await this.emit();
  }

  public async resumeAfterAuth(): Promise<void> {
    const paused = await offlineDb.pending_captures
      .where('sync_status')
      .equals('auth_paused')
      .toArray();

    if (paused.length > 0) {
      await offlineDb.transaction('rw', offlineDb.pending_captures, async () => {
        for (const item of paused) {
          await offlineDb.pending_captures.update(item.client_uuid, {
            sync_status: 'pending',
            next_retry_at: 0,
            last_error: null,
          });
        }
      });
    }
    this.lastMessage = null;
    await this.emit();
    await this.syncNow(true);
  }

  public async retrySingle(clientUuid: string): Promise<void> {
    await offlineDb.pending_captures.update(clientUuid, {
      sync_status: 'pending',
      next_retry_at: 0,
      last_error: null,
    });
    await this.emit();
    await this.syncNow(true);
  }

  public async removePending(clientUuid: string): Promise<void> {
    if (this.activeClientUuid === clientUuid) {
      return;
    }
    await deletePendingCapture(clientUuid);
    await this.emit();
  }

  private scheduleNextWakeup(items: PendingCapture[]): void {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }

    const now = Date.now();
    const nextRetryTimes = items
      .filter((item) => item.sync_status === 'pending' && item.next_retry_at > now)
      .map((item) => item.next_retry_at);

    if (nextRetryTimes.length === 0) {
      return;
    }

    const earliest = Math.min(...nextRetryTimes);
    const delayMs = Math.max(1500, Math.min(earliest - now + 250, MAX_BACKOFF_MS));
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null;
      if (navigator.onLine) {
        void this.syncNow(false);
      }
    }, delayMs);
  }

  /**
   * Ejecuta la sincronización secuencial (concurrencia = 1) contra POST /api/v1/inspections.
   */
  public async syncNow(forceAll = false): Promise<void> {
    if (this.isRunning) {
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await this.emit();
      return;
    }

    if (forceAll) {
      const items = await getAllPendingCaptures();
      await offlineDb.transaction('rw', offlineDb.pending_captures, async () => {
        for (const item of items) {
          if (item.sync_status === 'error' || item.sync_status === 'pending') {
            await offlineDb.pending_captures.update(item.client_uuid, {
              sync_status: 'pending',
              next_retry_at: 0,
            });
          }
        }
      });
    }

    const allItems = await getAllPendingCaptures();
    const now = Date.now();
    const readyItems = allItems.filter(
      (item) =>
        (item.sync_status === 'pending' || item.sync_status === 'syncing') &&
        (forceAll || item.next_retry_at <= now)
    );

    if (readyItems.length === 0) {
      this.scheduleNextWakeup(allItems);
      await this.emit();
      return;
    }

    this.isRunning = true;
    await this.emit();

    let syncedInBatch = 0;

    try {
      for (const item of readyItems) {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          this.lastMessage = 'Sincronización en pausa: sin conexión.';
          break;
        }

        this.activeClientUuid = item.client_uuid;
        await offlineDb.pending_captures.update(item.client_uuid, {
          sync_status: 'syncing',
          last_error: null,
        });
        await this.emit();

        try {
          await this.uploadCapture(item);
          // 200/201 -> eliminar Blob y registro de IndexedDB inmediatamente
          await deletePendingCapture(item.client_uuid);
          syncedInBatch += 1;
          const ts = Date.now();
          this.lastSyncedAt = ts;
          await setLastSyncTimestamp(ts);
          this.lastMessage =
            syncedInBatch === 1
              ? '1 registro sincronizado correctamente.'
              : `${syncedInBatch} registros sincronizados correctamente.`;
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) {
            // Pausa segura sin perder capturas ni blobs
            await offlineDb.pending_captures.update(item.client_uuid, {
              sync_status: 'auth_paused',
              last_error: 'Sesión caducada. Inicia sesión de nuevo para reanudar la subida.',
            });
            this.lastMessage = 'Sesión caducada: cola pausada de forma segura.';
            break;
          }

          if (
            err instanceof ApiError &&
            err.status >= 400 &&
            err.status < 500 &&
            err.status !== 408 &&
            err.status !== 429
          ) {
            await offlineDb.pending_captures.update(item.client_uuid, {
              sync_status: 'error',
              last_error: err.detail || `Error de validación (${err.status})`,
            });
            continue;
          }

          // Error de red o 5xx -> backoff exponencial
          const nextRetryCount = item.retry_count + 1;
          const backoffMs = Math.min(
            BASE_BACKOFF_MS * Math.pow(2, nextRetryCount - 1),
            MAX_BACKOFF_MS
          );
          const jitterMs = Math.round(Math.random() * 1000);
          const message =
            err instanceof ApiError
              ? `Servidor no disponible (${err.status}). Reintento automático programado.`
              : 'Error de red temporal. Reintento automático programado.';

          await offlineDb.pending_captures.update(item.client_uuid, {
            sync_status: 'pending',
            retry_count: nextRetryCount,
            next_retry_at: Date.now() + backoffMs + jitterMs,
            last_error: message,
          });
          this.lastMessage = message;
        }
      }
    } finally {
      this.activeClientUuid = null;
      this.isRunning = false;
      const remaining = await getAllPendingCaptures();
      this.scheduleNextWakeup(remaining);
      await this.emit();
    }
  }

  private async uploadCapture(item: PendingCapture): Promise<Inspection> {
    const formData = new FormData();
    const photoFile = new File([item.photo_blob], item.photo_filename, {
      type: item.photo_mime || item.photo_blob.type || 'image/jpeg',
    });

    const metadataPayload = {
      client_uuid: item.client_uuid,
      project_id: item.project_id,
      front_id: item.front_id,
      pk_raw: item.pk_raw,
      status: item.status,
      note: item.note,
      captured_at: item.captured_at,
      lon_wgs84: item.lon_wgs84,
      lat_wgs84: item.lat_wgs84,
      altitude_m: item.altitude_m,
      gps_accuracy_m: item.gps_accuracy_m,
      location_source: item.location_source,
      client_exif: item.client_exif,
    };

    formData.append('photo', photoFile);
    formData.append('metadata', JSON.stringify(metadataPayload));

    return apiClient.postForm<Inspection>('/inspections', formData);
  }
}

export const syncEngine = new SyncEngine();
