# DineHub Stage 6

Deployment artifacts cover the staff web UI, API, PostgreSQL and Redis behind one HTTPS hostname. The Android customer app has an EAS profile for a directly installable APK. The stack has been verified on localhost with the seeded demo catalog. A public hostname and APK download link are pending deployment and build.

## Demo accounts

- Customer smoke identity uses `+201000000001` in the isolated demo database.
- Staff smoke identity is the seeded Nile Table / Zamalek test manager.
- The [deployment runbook](deploy/DEPLOY.md) provisions short-lived smoke sessions for these identities. Interactive phone and staff sign-in require test identities in the configured identity provider.

## Known gaps

- Real phone OTP provider integration is pending. Interactive Android sign-in requires a compatible provider.
- Real wallet payment provider integration is pending. The smoke test uses a simulated cash deposit.
- Photo uploads are unavailable.
