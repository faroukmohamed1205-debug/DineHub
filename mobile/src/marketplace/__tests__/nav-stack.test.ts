import { afterBooking, afterSignIn, backScreen, canGoBack, pushScreen, resetTo } from '../nav-stack';
import { deepEqual, equal, test } from './harness';

/**
 * Back navigation.
 *
 * The shell keeps the screens in an array with the current one last, and the rules
 * below are what the header's back action and the hardware back button actually do.
 * They are pure functions so they can be asserted without a renderer: the root
 * refuses to go back, a push pops one, a tab resets, the sign-in screen never stays
 * behind, and a placed booking replaces the picker and the detail screen it came
 * from. The screens here are stand-ins with the same identity semantics the app's
 * own Screen objects have.
 */

type Screen = { name: string; next?: Screen };

const HOME: Screen = { name: 'home' };
const DETAIL: Screen = { name: 'detail' };
const TABLES: Screen = { name: 'tables' };
const BOOKING: Screen = { name: 'booking' };

const login = (next?: Screen): Screen => (next === undefined ? { name: 'login' } : { name: 'login', next });

test('back: the root refuses and leaves the stack exactly as it was', () => {
  const root = [HOME];
  const refused = backScreen(root);
  equal(refused.handled, false, 'there is nothing behind the first screen');
  equal(refused.history, root, 'the same stack is returned, not a copy that lost the screen');
  equal(canGoBack(root), false, 'so no back action is offered');
});

test('back: one push, one pop', () => {
  const stack = pushScreen(pushScreen([HOME], DETAIL), TABLES);
  equal(stack.length, 3, 'each push adds exactly one screen');
  equal(canGoBack(stack), true, 'a pushed screen can go back');
  const popped = backScreen(stack);
  equal(popped.handled, true, 'the back action is handled');
  deepEqual(popped.history, [HOME, DETAIL], 'exactly one screen is popped');
  equal(popped.history.length, stack.length - 1, 'and only one');
  deepEqual(backScreen(popped.history).history, [HOME], 'popping again reaches the first screen');
  equal(backScreen(popped.history).handled, true, 'that step is handled too');
});

test('back: a tab is a reset, so there is nothing to go back to', () => {
  const stack = pushScreen(pushScreen([HOME], DETAIL), TABLES);
  const tab = resetTo(BOOKING);
  equal(tab.length, 1, 'a tab switch leaves one screen');
  deepEqual(tab, [BOOKING], 'the screen the tab names');
  equal(canGoBack(tab), false, 'a tab is not reachable by back');
  equal(backScreen(tab).handled, false, 'and back refuses on it');
  equal(stack.length, 3, 'the stack it replaced is not mutated');
});

test('back: signing in returns to the screen that asked for it and removes the login screen', () => {
  const stack = pushScreen([HOME, DETAIL], login(DETAIL));
  deepEqual(afterSignIn(stack, DETAIL, HOME), [HOME, DETAIL], 'the login screen is gone, the detail screen is back');

  const target: Screen = { name: 'booking' };
  const replaced = afterSignIn([HOME, login(target)], target, HOME);
  deepEqual(replaced, [HOME, target], 'a screen the stack did not hold replaces the login screen');

  deepEqual(afterSignIn([HOME, login()], undefined, HOME), [HOME], 'with nothing waiting, signing in lands on the first tab');
  deepEqual(afterSignIn([HOME], DETAIL, HOME), [HOME], 'and a stack with no login screen is not rewritten');
});

test('back: a placed booking replaces the picker and the detail screen it came from', () => {
  const stack = [HOME, TABLES, DETAIL];
  const placed = afterBooking(stack, DETAIL, TABLES, BOOKING);
  deepEqual(placed, [HOME, TABLES, BOOKING], 'the detail screen is replaced by the booking');
  deepEqual(backScreen(placed).history, [HOME, TABLES], 'back from the booking returns to the tables');
  equal(placed.length, stack.length, 'no screen is added on top of the booking');
});

test('back: an answer that arrives after the customer moved on is ignored', () => {
  const moved = pushScreen([HOME, DETAIL, TABLES], { name: 'restaurant' });
  const unchanged = afterBooking(moved, DETAIL, TABLES, BOOKING);
  equal(unchanged, moved, 'the stack is returned untouched, not rebuilt');
  deepEqual(unchanged, moved, 'and it still holds every screen the customer visited');
});
