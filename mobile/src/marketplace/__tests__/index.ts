/**
 * Entry point for the marketplace suites.
 *
 * `npm run typecheck` compiles every case (so a broken test fails CI), and
 * `npm run test:marketplace` runs this file through the TypeScript compiler that
 * the app already installs, with the native renderer stood in for.
 */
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
import './order-lines.test';
import './orders.test';
import './order-flow.test';
import './favorites-ownership.test';
import { run } from './harness';

void run();
