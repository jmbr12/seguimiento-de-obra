import { useCallback, useEffect, useState } from 'react';
import type { PendingCapture } from '../types/domain';
import {
  getAllPendingCaptures,
  getPendingStorageEstimateBytes,
} from '../services/offlineDb';
import { syncEngine, type SyncEngineSnapshot } from '../services/syncEngine';

export interface UseSyncQueueResult {
  items: PendingCapture[];
  snapshot: SyncEngineSnapshot;
  storageBytes: number;
  syncNow: (forceAll?: boolean) => Promise<void>;
  retryItem: (clientUuid: string) => Promise<void>;
  removeItem: (clientUuid: string) => Promise<void>;
  refresh: () => Promise<void>;
}

const INITIAL_SNAPSHOT: SyncEngineSnapshot = {
  isSyncing: false,
  pendingCount: 0,
  errorCount: 0,
  authPausedCount: 0,
  activeClientUuid: null,
  lastSyncedAt: null,
  lastMessage: null,
};

export function useSyncQueue(): UseSyncQueueResult {
  const [items, setItems] = useState<PendingCapture[]>([]);
  const [snapshot, setSnapshot] = useState<SyncEngineSnapshot>(INITIAL_SNAPSHOT);
  const [storageBytes, setStorageBytes] = useState(0);

  const loadQueue = useCallback(async () => {
    const [pending, bytes] = await Promise.all([
      getAllPendingCaptures(),
      getPendingStorageEstimateBytes(),
    ]);
    setItems(pending);
    setStorageBytes(bytes);
  }, []);

  useEffect(() => {
    void loadQueue();
    const unsubscribe = syncEngine.subscribe((nextSnap) => {
      setSnapshot(nextSnap);
      void loadQueue();
    });
    return () => {
      unsubscribe();
    };
  }, [loadQueue]);

  const syncNow = useCallback(async (forceAll = true) => {
    await syncEngine.syncNow(forceAll);
  }, []);

  const retryItem = useCallback(async (clientUuid: string) => {
    await syncEngine.retrySingle(clientUuid);
  }, []);

  const removeItem = useCallback(async (clientUuid: string) => {
    await syncEngine.removePending(clientUuid);
  }, []);

  return {
    items,
    snapshot,
    storageBytes,
    syncNow,
    retryItem,
    removeItem,
    refresh: loadQueue,
  };
}
