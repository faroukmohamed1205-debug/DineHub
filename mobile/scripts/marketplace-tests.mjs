#!/usr/bin/env node
/**
 * Runs the marketplace regression suites with what mobile/ already installs.
 *
 * The app has no test runner and CI only typechecks, so this script uses the
 * TypeScript compiler that is already in devDependencies to build the suites,
 * then runs them in node with a minimal stand-in for the native renderer. The
 * suites are unit tests of pure logic: nothing is drawn and no socket is opened
 * (the transport tests replace `fetch` themselves).
 */
import { spawnSync } from 'node:child_process';
import Module, { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const mobileRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const outDir = path.join(mobileRoot, 'node_modules', '.cache', 'dinehub-mobile-tests');

// 1. Compile the entry point and everything it imports.
const compiled = spawnSync(
  process.execPath,
  [require.resolve('typescript/bin/tsc'), '-p', path.join(mobileRoot, 'tsconfig.tests.json')],
  { cwd: mobileRoot, stdio: 'inherit' },
);
if (compiled.status !== 0) {
  console.error('tsc could not compile the marketplace suites.');
  process.exit(compiled.status ?? 1);
}

// 2. Stand in for the native renderer and the expo modules it pulls in. The
//    suites never render, so only the few values read at import time matter.
const native = (id) => new Proxy(() => undefined, {
  get: (target, property) => {
    if (property === '__esModule') return true;
    if (property === 'Platform') {
      return {
        OS: 'web',
        select: (options) => (options && 'web' in options ? options.web : options && options.default),
      };
    }
    if (property === 'getLocales') return () => [{ languageCode: 'ar', languageTag: 'ar-EG' }];
    if (property === 'default') return {};
    return () => undefined;
  },
  apply: () => undefined,
});

const load = Module._load;
Module._load = function patched(request, parent, isMain) {
  if (request === 'react-native' || request === 'react-native-web' || request === 'expo' || request.startsWith('expo-')) {
    return native(request);
  }
  return load.apply(this, arguments);
};

// 3. api.ts reads its origin once, at import time.
process.env.EXPO_PUBLIC_API_ORIGIN = process.env.EXPO_PUBLIC_API_ORIGIN ?? 'https://api.dinehub.test';

await import(pathToFileURL(path.join(outDir, 'marketplace', '__tests__', 'index.js')).href);
