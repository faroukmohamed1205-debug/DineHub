import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Profile } from '../api';
import { readProfile } from './accounts';
import {
  featuresFrom,
  probeAccounts,
  probeDirectory,
  unknownFeatures,
  type AccountsState,
  type DirectoryState,
  type Features,
} from './flags';

type CapabilityValue = {
  directory: DirectoryState;
  accounts: AccountsState;
  features: Features;
  /** The signed-in customer, when the server serves GET /v1/me for this session. */
  account: Profile | null;
  accountError?: unknown;
  /** True while the first answer for this session is still on its way. */
  checking: boolean;
  refresh: () => void;
};

const CapabilityContext = createContext<CapabilityValue | undefined>(undefined);

/**
 * Asks the server what it actually serves, once per session, and publishes the
 * answer. Nothing here is hardcoded: a route that answers 404 after authorization
 * is reported as not enabled, and a route that cannot be reached stays unknown
 * so the screens say they could not check instead of denying the feature.
 */
export function CapabilitiesProvider({ token, children }: { token?: string; children: ReactNode }) {
  const [directory, setDirectory] = useState<DirectoryState>('unknown');
  const [accounts, setAccounts] = useState<AccountsState>('unknown');
  const [account, setAccount] = useState<Profile | null>(null);
  const [accountError, setAccountError] = useState<unknown>(undefined);
  const [checking, setChecking] = useState(true);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setChecking(true);
    setAccountError(undefined);
    Promise.all([
      probeDirectory(controller.signal),
      probeAccounts(token, controller.signal),
    ])
      .then(async ([directoryState, accountsState]) => {
        if (cancelled) return;
        setDirectory(directoryState);
        setAccounts(accountsState);
        if (accountsState === 'available' && token) {
          try {
            const profile = await readProfile(token, controller.signal);
            if (!cancelled) setAccount(profile);
          } catch (cause) {
            if (!cancelled) setAccountError(cause);
          }
        } else {
          setAccount(null);
        }
        if (!cancelled) setChecking(false);
      })
      .catch(() => { if (!cancelled) setChecking(false); });
    return () => { cancelled = true; controller.abort(); };
  }, [token, version]);

  const refresh = useCallback(() => setVersion(value => value + 1), []);

  const value = useMemo<CapabilityValue>(() => ({
    directory,
    accounts,
    features: directory === 'unknown' && accounts === 'unknown'
      ? unknownFeatures()
      : featuresFrom(directory, accounts),
    account,
    accountError,
    checking,
    refresh,
  }), [account, accountError, accounts, checking, directory, refresh]);

  return <CapabilityContext.Provider value={value}>{children}</CapabilityContext.Provider>;
}

export function useCapabilities(): CapabilityValue {
  const value = useContext(CapabilityContext);
  if (!value) throw new Error('useCapabilities must be used inside CapabilitiesProvider');
  return value;
}
