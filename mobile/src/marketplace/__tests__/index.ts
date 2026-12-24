/**
 * Entry point for the marketplace suites.
 *
 * `npm run typecheck` compiles every case (so a broken test fails CI), and
 * `npm run test:marketplace` runs this file through the TypeScript compiler that
 * the app already installs, with the native renderer stood in for.
 */
import './branch-time.test';
import './dining.test';
import './asset-url.test';
import './dish-image.test';
import './favorites-store.test';
import './cart.test';
import './reservations.test';
import './strings.test';
import './flags.test';
import './directory.test';
import './legacy-flows.test';
import './menu.test';
import './menu-route.test';
import './menu-cart.test';
import './menu-cart-edit.test';
import './order-lines.test';
import './order-tracking.test';
import './orders.test';
import './order-flow.test';
import './favorites-ownership.test';
import './isolation.test';
import './restaurant-switch.test';
import './storefront.test';
import './money-format.test';
import './flags-matrix.test';
import './appearance.test';
import './nav-stack.test';
import './session-recovery.test';
import './order-retry.test';
import { run } from './harness';

void run();
