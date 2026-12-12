/**
 * A test harness with no dependency of its own.
 *
 * The app installs only TypeScript, and CI typechecks rather than runs a suite,
 * so these cases are written as ordinary TypeScript: `npm run typecheck`
 * compiles them (a broken case fails CI) and `npm run test:marketplace` runs
 * them through the compiler that is already installed.
 */

export type Result = { name: string; error?: string };
type Case = { name: string; run: () => void | Promise<void> };

const cases: Case[] = [];

/** Register one case. Suites are imported by __tests__/index.ts. */
export function test(name: string, run: () => void | Promise<void>): void {
  cases.push({ name, run });
}

export function fail(message: string): never {
  throw new Error(message);
}

const render = (value: unknown): string => {
  if (typeof value === 'string') return JSON.stringify(value);
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value) ?? String(value);
    } catch {
      return '[unserialisable]';
    }
  }
  return String(value);
};

export function assert(condition: unknown, message: string): void {
  if (!condition) fail(message);
}

export function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    fail(message + ' — expected ' + render(expected) + ' but got ' + render(actual));
  }
}

function same(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left === null || right === null || left === undefined || right === undefined) return false;
  if (typeof left !== typeof right) return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((item, index) => same(item, right[index]));
  }
  if (typeof left === 'object') {
    const a = left as Record<string, unknown>;
    const b = right as Record<string, unknown>;
    const aKeys = Object.keys(a).sort();
    const bKeys = Object.keys(b).sort();
    if (aKeys.length !== bKeys.length) return false;
    if (!aKeys.every((key, index) => key === bKeys[index])) return false;
    return aKeys.every(key => same(a[key], b[key]));
  }
  return false;
}

export function deepEqual(actual: unknown, expected: unknown, message: string): void {
  if (!same(actual, expected)) {
    fail(message + ' — expected ' + render(expected) + ' but got ' + render(actual));
  }
}

/** Run something that must fail, and hand back the error it raised. */
export async function failure(run: () => Promise<unknown>, message: string): Promise<Error> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
  return fail(message + ' — the call resolved instead of failing');
}

/**
 * Run every registered case in order and report.
 *
 * A failed run rejects instead of setting an exit code: `mobile/` has no Node
 * types, so `process` is only known through the Expo env vars, and reaching for
 * `process.exitCode` here would not typecheck. Rejecting gives node the same
 * non-zero exit through its unhandled rejection, which is what
 * `npm run test:marketplace` reports.
 */
export async function run(): Promise<Result[]> {
  const results: Result[] = [];
  for (const item of cases) {
    try {
      await item.run();
      results.push({ name: item.name });
    } catch (error) {
      results.push({ name: item.name, error: error instanceof Error ? error.message : String(error) });
    }
  }
  const failed = results.filter(result => result.error !== undefined);
  for (const result of results) {
    if (result.error === undefined) console.log('ok — ' + result.name);
    else console.error('not ok — ' + result.name + '\n    ' + result.error);
  }
  console.log('');
  console.log((results.length - failed.length) + '/' + results.length + ' passed');
  if (failed.length > 0) {
    throw new Error(failed.length + ' of ' + results.length + ' marketplace cases failed');
  }
  return results;
}
