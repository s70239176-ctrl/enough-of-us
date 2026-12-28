import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Address, Hex } from 'viem';
import type { Backend } from './backend/types';

export interface AppContextValue {
  backend: Backend;
  practice: boolean;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp outside AppContext');
  return value;
}

/** Re-renders whenever the backend changes its own state (practice mode). */
export function useBackendVersion(backend: Backend): number {
  const version = useRef(0);
  const subscribe = useCallback(
    (onChange: () => void) =>
      backend.subscribe(() => {
        version.current += 1;
        onChange();
      }),
    [backend],
  );
  return useSyncExternalStore(subscribe, () => version.current);
}

/** The backend's clock (practice time can run ahead), ticking every `ms`. */
export function useNow(backend: Backend, ms = 1000): number {
  const [now, setNow] = useState(() => backend.now());
  const version = useBackendVersion(backend);
  useEffect(() => {
    setNow(backend.now());
    const id = window.setInterval(() => setNow(backend.now()), ms);
    return () => window.clearInterval(id);
  }, [backend, ms, version]);
  return now;
}

export interface AsyncState<T> {
  data: T | undefined;
  error: Error | undefined;
  loading: boolean;
  reload: () => void;
}

/** Runs `load` when `deps` change (and on reload), keeping the last good data while refreshing. */
export function useAsync<T>(load: () => Promise<T>, deps: readonly unknown[]): AsyncState<T> {
  const [state, setState] = useState<{ data?: T; error?: Error; loading: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true }));
    load().then(
      (data) => !cancelled && setState({ data, loading: false }),
      (error: unknown) =>
        !cancelled && setState((s) => ({ ...s, error: error instanceof Error ? error : new Error(String(error)), loading: false })),
    );
    return () => {
      cancelled = true;
    };
    // `load` is a fresh closure every render; `deps` says when it really changes.
  }, [...deps, tick]);
  return { data: state.data, error: state.error, loading: state.loading, reload: () => setTick((t) => t + 1) };
}

/** Calls `fn` every `ms` while `active`, and once immediately. */
export function useInterval(fn: () => void, ms: number, active: boolean) {
  const saved = useRef(fn);
  saved.current = fn;
  useEffect(() => {
    if (!active) return;
    saved.current();
    const id = window.setInterval(() => saved.current(), ms);
    return () => window.clearInterval(id);
  }, [ms, active]);
}

/** Pays out a fund that met its goal. Anyone may: the relayer pays the gas, and the contract can only pay the payee. */
export function useRelease(backend: Backend, address: Address, onReleased: () => void) {
  const [releasing, setReleasing] = useState(false);
  const [result, setResult] = useState<{ hash: Hex | null } | { error: string }>();
  async function release() {
    setReleasing(true);
    setResult(undefined);
    try {
      setResult({ hash: await backend.release(address) });
      onReleased();
    } catch (error) {
      setResult({ error: friendlyError(error) });
    } finally {
      setReleasing(false);
    }
  }
  return { release, releasing, result };
}

/** Turns any thrown value into a sentence fit for the page. */
export function friendlyError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (/user rejected|user denied|rejected the request/i.test(raw)) return 'You cancelled the request in your wallet.';
  if (/insufficient funds/i.test(raw)) return 'The wallet does not have enough to pay for this.';
  if (/failed to fetch|network|timeout|timed out/i.test(raw)) return 'The network did not answer. Check your connection and try again.';
  const firstLine = raw.split('\n')[0] ?? raw;
  return firstLine.length > 220 ? `${firstLine.slice(0, 220)}…` : firstLine;
}
