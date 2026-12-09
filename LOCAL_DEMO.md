# DineHub local demo on Windows

Start Docker Desktop in Linux containers mode. Open Git Bash in the DineHub checkout and run:

```bash
bash scripts/demo.sh
```

The first run downloads container images and installs the locked frontend dependencies. Once the command prints the URLs, open the Expo web and staff web links in your browser.

| Service | URL |
| --- | --- |
| API health | http://localhost:8000/health |
| Staff web | http://localhost:3100 |
| Expo customer web | http://localhost:8080 |

Use `localhost` in the browser so the customer requests match the demo CORS allowlist. The demo stack has its own Compose project and database. You can start it without creating a `.env` file.

1. In Expo web, select **ادخل بحساب العرض المحلي** to sign in as the demo customer. Open Nile Table → Zamalek, choose a mood and a time, and hold a table.
2. In staff web, select the **الاستقبال** (reception) account for Zamalek. Find the pending reservation and confirm that you received the cash deposit. The manager account can also record the deposit.
3. Back in Expo web, open the confirmed reservation and place a pre-order from the menu.
4. In staff web, sign out and select **المطبخ** (kitchen) to see the order. For a pre-order, the kitchen sees it 15 minutes before the booking begins. For a walkthrough, choose a start within that window. The **المدير** (manager) account can switch between reception and kitchen.

You can run the same flow from Git Bash:

```bash
bash scripts/demo-smoke.sh
```

The smoke command creates a real reservation in the demo database. To repeat it after the demo account or quiet tables run out of availability, cancel previous demo reservations or reset the stack.

## Reset the demo

From the repository root, run this in Git Bash. It removes the demo containers and their database volume.

```bash
(
  export COMPOSE_FILE='docker-compose.yml;docker-compose.demo.yml'
  export COMPOSE_PATH_SEPARATOR=';'
  export COMPOSE_ENV_FILES=scripts/demo.env
  export COMPOSE_PROJECT_NAME=dinehub-demo
  docker compose down -v
)
bash scripts/demo.sh
```

The demo uses a fixed customer phone and the seeded manager, reception and kitchen memberships. Demo sign-in is enabled by `DEV_AUTH=1`, defaults to off, and prevents API startup with `DINEHUB_ENV=production`.
