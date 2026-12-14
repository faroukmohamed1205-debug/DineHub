import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { ApiError, message } from './api';

export function useRead<T>(load: (signal: AbortSignal) => Promise<T>, interval?: number) {
  const [result, setResult] = useState<{ load: typeof load; data?: T; error?: string; code?: string }>();
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    let controller: AbortController | undefined;
    const read = (replace = false) => {
      if (controller && !replace) return;
      controller?.abort();
      const current = new AbortController();
      controller = current;
      load(current.signal).then(data => {
        if (!current.signal.aborted) setResult({ load, data });
      }).catch(error => {
        // The code travels with the message so a screen can show the offline
        // state for NETWORK and the error state for anything else.
        if (!current.signal.aborted) setResult({ load, error: message(error), code: error instanceof ApiError ? error.code : undefined });
      }).finally(() => {
        if (controller === current) controller = undefined;
      });
    };
    read();
    const timer = interval && setInterval(() => {
      if (AppState.currentState === 'active' || AppState.currentState === null) read();
    }, interval);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') read(true);
    });
    return () => {
      controller?.abort();
      if (timer) clearInterval(timer);
      subscription.remove();
    };
  }, [load, revision, interval]);
  return { ...(result?.load === load ? result : undefined), refresh };
}
