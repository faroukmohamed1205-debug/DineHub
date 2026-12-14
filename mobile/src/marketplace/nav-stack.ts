/**
 * The app's own screen history, as pure functions.
 *
 * The shell keeps `history: Screen[]` with the current screen last, and every
 * navigation is one of these transitions. They live here rather than inline in
 * App.tsx so the rules — back refuses at the root, a tab is a reset and not a
 * push, the sign-in screen never stays in the stack, a placed booking replaces
 * the table picker and the detail screen — can be tested without a renderer.
 */

export type BackResult<S> = { history: S[]; handled: boolean };

/** A new screen on top of the stack. */
export function pushScreen<S>(history: S[], next: S): S[] {
  return [...history, next];
}

/**
 * One step back. At the root there is nothing to go back to, so the stack is
 * returned unchanged and `handled` is false: the hardware back button then falls
 * through to the platform instead of closing the app on a screen that has a tab.
 */
export function backScreen<S>(history: S[]): BackResult<S> {
  if (history.length < 2) return { history, handled: false };
  return { history: history.slice(0, -1), handled: true };
}

/** Whether the header may offer a back action at all. */
export function canGoBack<S>(history: S[]): boolean {
  return history.length > 1;
}

/** A tab switch, or a link that replaces the stack: one screen, no way back to it. */
export function resetTo<S>(next: S): S[] {
  return [next];
}

/**
 * The stack after a successful sign-in.
 *
 * The login screen was pushed with the screen that needed it, so it is removed
 * rather than left behind: signing in returns the customer to exactly what they
 * were doing, and one back press from there does not land on a login form they
 * have already completed.
 */
export function afterSignIn<S>(history: S[], next: S | undefined, home: S): S[] {
  if (next === undefined || history.length < 2) return [home];
  const waiting = history[history.length - 2];
  if (waiting === next) return history.slice(0, -1);
  return [...history.slice(0, -1), next];
}

/**
 * The stack after a reservation is placed.
 *
 * The detail screen and the table picker it came from are replaced by the table
 * picker and the booking, so back from the booking returns to the tables of the
 * same branch instead of a detail screen holding a table that is already taken.
 * An answer that arrives after the customer moved on leaves the stack untouched.
 */
export function afterBooking<S>(history: S[], detail: S, tables: S, placed: S): S[] {
  if (history[history.length - 1] !== detail) return history;
  return [...history.slice(0, -2), tables, placed];
}
