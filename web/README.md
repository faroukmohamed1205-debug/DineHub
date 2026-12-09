# DineHub staff web

Arabic RTL reception dashboard and kitchen display built with Next.js, TypeScript and Tailwind. The DineHub API is the source of truth for sessions, reservations, table availability and kitchen orders.

## Run locally

Requires Node.js 20.9 or later and access to an existing DineHub API. See [backend setup](../backend/README.md) for the Compose stack and identity provider configuration. Use a staff identity associated with an enabled membership in the selected branch.

From `web/`:

```sh
cp .env.example .env.local
npm ci
npm run dev -- --port 3100
```

Open http://localhost:3100. If the API is on a different host or port, set `DINEHUB_API_ORIGIN` in `.env.local`. Select a restaurant and branch and enter a staff identity token issued by the configured provider. The app exchanges it for a DineHub session. Refreshing or closing the page clears the web session from memory.

For a production build:

```sh
npm run typecheck
npm run build
npm run start -- --hostname 0.0.0.0 --port 3100
```

Set the API origin before building and starting the server. Use HTTPS and allow WebSocket upgrades on `/live` at the edge. Next.js forwards the app's same-origin HTTPS requests and WebSocket upgrades to the configured API. The browser subscribes to branch topics using `dinehub.v1`, then loads REST snapshots and refreshes them on invalidations and reconnect. There is no polling.

## Staff workflows

| API role | Access |
| --- | --- |
| `manager` (owner / manager) | Reception and kitchen, including marking a ready order served once its reservation is seated |
| `reception` | Table availability and today's reservations, with cash-deposit confirmation, cancellation and seating |
| `kitchen` | Released orders and order-level preparing and ready actions |

The API enforces role and branch permissions. The kitchen view requests kitchen orders only, and the web server projects order responses to omit prices and payment fields. The reception dashboard formats API-supplied deposit piastres as EGP. Cash confirmation records receipt of money and requires explicit acknowledgment. The kitchen sound can be enabled from the display to satisfy browser audio permissions.

## Frozen API coverage

- The table grid combines the near-current availability response with active reservations. The contract supplies neither a complete table inventory nor floor coordinates. For an occupied table whose label has yet to appear in an availability response, the grid displays a short table ID. The reservation list uses the branch time zone.
- There is no API operation for walk-in seating, table moves or recording a no-show. There is no separate no-show state in the table grid. Confirmation follows the API's payment workflow, and declining a reservation uses its cancellation transition.
- The API tracks whole-order status. The kitchen view displays that status alongside each item. The API provides a release time, which the screen labels as the time sent to the kitchen. It has no preparation ETA. Recent served orders are shown when the display observes their transition out of the active queue.
