import { useCallback, useEffect, useRef, useState } from 'react';
import type { SseOrderEvent } from '@starsglu/contracts';
import type { CashierSseStatus } from '../../shared/shells';

export interface UseOrderStreamResult {
  status: CashierSseStatus;
  reconnect: () => void;
}

export function useOrderStream(
  onEvent: (event: SseOrderEvent) => void,
  onResync: () => void,
): UseOrderStreamResult {
  const [status, setStatus] = useState<CashierSseStatus>('reconnecting');
  const [attemptKey, setAttemptKey] = useState(0);

  const onEventRef = useRef(onEvent);
  const onResyncRef = useRef(onResync);
  const hadDisconnectRef = useRef(false);

  useEffect(() => {
    onEventRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    onResyncRef.current = onResync;
  }, [onResync]);

  const reconnect = useCallback(() => {
    hadDisconnectRef.current = true;
    setStatus('reconnecting');
    setAttemptKey((prev) => prev + 1);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
      setStatus('disconnected');
      return;
    }

    let closed = false;
    let retryTimer: number | null = null;
    const source = new EventSource('/api/v1/cashier/orders/stream', { withCredentials: true });

    source.onopen = () => {
      if (closed) return;
      setStatus('connected');
      if (hadDisconnectRef.current) {
        hadDisconnectRef.current = false;
        onResyncRef.current();
      }
    };

    source.onmessage = (messageEvent) => {
      if (closed || !messageEvent.data) return;
      try {
        const parsed = JSON.parse(messageEvent.data) as SseOrderEvent;
        onEventRef.current(parsed);
      } catch {
        // Ignore malformed SSE comment/ping frames
      }
    };

    source.onerror = () => {
      if (closed) return;
      hadDisconnectRef.current = true;
      setStatus('reconnecting');

      if (source.readyState === EventSource.CLOSED && retryTimer === null) {
        retryTimer = window.setTimeout(() => {
          if (!closed) {
            setAttemptKey((prev) => prev + 1);
          }
        }, 800);
      }
    };

    const handleOffline = () => {
      if (closed) return;
      hadDisconnectRef.current = true;
      setStatus('reconnecting');
    };

    const handleOnline = () => {
      if (closed) return;
      hadDisconnectRef.current = true;
      setStatus('reconnecting');
      setAttemptKey((prev) => prev + 1);
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    return () => {
      closed = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      source.close();
    };
  }, [attemptKey]);

  return { status, reconnect };
}
