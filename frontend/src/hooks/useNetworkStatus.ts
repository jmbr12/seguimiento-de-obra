import { useEffect, useState } from 'react';

export interface NetworkStatus {
  isOnline: boolean;
  lastChangedAt: number;
}

export function useNetworkStatus(): NetworkStatus {
  const [status, setStatus] = useState<NetworkStatus>(() => ({
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
    lastChangedAt: Date.now(),
  }));

  useEffect(() => {
    const handleOnline = () => {
      setStatus({ isOnline: true, lastChangedAt: Date.now() });
    };
    const handleOffline = () => {
      setStatus({ isOnline: false, lastChangedAt: Date.now() });
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return status;
}
