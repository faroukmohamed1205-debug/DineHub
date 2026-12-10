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
