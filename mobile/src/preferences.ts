import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

export async function readPreference(key: string) {
  try {
    return Platform.OS === 'web' ? globalThis.localStorage.getItem(key) : await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

// Keep native writes ordered when a guest changes a setting in quick succession.
let pending = Promise.resolve();
export function writePreference(key: string, value: string) {
  pending = pending.then(async () => {
    if (Platform.OS === 'web') globalThis.localStorage.setItem(key, value);
    else await SecureStore.setItemAsync(key, value);
  }).catch(() => undefined);
  return pending;
}

/**
 * Remove one stored key.
 *
 * Signing out used to write an empty string over the previous account's cached
 * list, which leaves a row behind for whoever reads that key next. Deleting it is
 * the honest answer: the row is gone, not blank. It goes through the same queue as
 * the writes, so a delete cannot overtake a write that is still in flight, and it
 * only ever touches the key it was given — the device-guest namespace is a
 * different key and is never in the list.
 */
export function deletePreference(key: string) {
  pending = pending.then(async () => {
    if (Platform.OS === 'web') globalThis.localStorage.removeItem(key);
    else await SecureStore.deleteItemAsync(key);
  }).catch(() => undefined);
  return pending;
}
