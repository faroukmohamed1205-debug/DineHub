import type { Selections } from './menu';
import {
  addVariant,
  editVariant,
  emptyVariantCart,
  removeVariant,
  setVariantQuantity,
  switchVariantRestaurant,
  type VariantCart,
} from './menu-cart';

/**
 * The cart the menu screen edits.
 *
 * One order belongs to one restaurant, so the state carries the branch it was
 * started for: adding from another branch is refused (`rejected`) instead of
 * merged, and switching restaurant drops the previous lines. `rejected` is part
 * of the state so the screen can say why an item did not land in the cart.
 */
export type CartAction =
  | { type: 'add'; branchId: string; menuItemId: string; selections: Selections; notes: string; quantity: number }
  | { type: 'setQuantity'; key: string; quantity: number }
  | { type: 'edit'; key: string; menuItemId: string; selections: Selections; notes: string; quantity?: number }
  | { type: 'remove'; key: string }
  | { type: 'switchRestaurant'; branchId: string }
  | { type: 'clear' };

export type CartState = { cart: VariantCart; rejected: boolean };

export const initialCartState: CartState = { cart: emptyVariantCart, rejected: false };

export function cartReducer(state: CartState, action: CartAction): CartState {
  switch (action.type) {
    case 'add': {
      const result = addVariant(
        state.cart,
        action.branchId,
        action.menuItemId,
        action.selections,
        action.notes,
        action.quantity,
      );
      return { cart: result.cart, rejected: result.rejected };
    }
    case 'setQuantity':
      return { cart: setVariantQuantity(state.cart, action.key, action.quantity), rejected: false };
    case 'edit': {
      const result = editVariant(
        state.cart,
        action.key,
        action.menuItemId,
        action.selections,
        action.notes,
        action.quantity,
      );
      return { cart: result.cart, rejected: result.rejected };
    }
    case 'remove':
      return { cart: removeVariant(state.cart, action.key), rejected: false };
    case 'switchRestaurant':
      return { cart: switchVariantRestaurant(state.cart, action.branchId), rejected: false };
    case 'clear':
      return initialCartState;
    default:
      return state;
  }
}
