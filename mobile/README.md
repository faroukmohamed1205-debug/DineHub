# DineHub customer app

Expo SDK 54, React Native and TypeScript. The app uses the deployed DineHub API v1 for restaurants, availability, reservations, wallet payments and pre-orders.

## Run

From the repository root with Node.js 20.19.4 or newer and npm:

```sh
cd mobile
npm ci
cp .env.example .env
# Fill in the public deployment values below.
npm start
```

For browser startup, run `npm run web` and open `http://localhost:3000`. The frontend opens without configuration. Discovery and authentication require the deployed services. For native testing, run `npx expo run:android` or `npx expo run:ios` with the platform tooling installed. Use a native build for OTP so the app owns its registered callback scheme. Restart Expo after editing the environment file.

```sh
npm run typecheck
npx expo export --platform all
```

## Deployment configuration

| Public variable | Value |
| --- | --- |
| `EXPO_PUBLIC_API_ORIGIN` | HTTPS origin of the deployed DineHub API, without `/v1`. |
| `EXPO_PUBLIC_OIDC_CLIENT_ID` | Public client ID registered with the external phone OTP provider. |
| `EXPO_PUBLIC_OIDC_AUTHORIZATION_URL` | Provider's HTTPS OIDC authorization endpoint. |
| `EXPO_PUBLIC_OIDC_TOKEN_URL` | Provider's HTTPS OIDC token endpoint. |

Configure the provider's hosted phone SMS OTP flow in Egyptian Arabic. The app supplies the E.164 number as `login_hint` and requests Egyptian Arabic via `ui_locales`. Register authorization code with PKCE (S256) for a public client and the exact Expo redirect URIs. Native builds use `dinehub://auth`. For web, register the matching app origin with `/auth` (for example `http://localhost:3000/auth`). Serve the single-page app on that path and allow the web origin through the provider token endpoint and DineHub API CORS policies.

The provider must issue the RS256 ID token configured for the deployed API, with the expected issuer, audience, `kind: "customer"`, `phone_number` and `phone_number_verified: true`. DineHub exchanges that token for the customer session. Keep client secrets out of `EXPO_PUBLIC_*` variables. Native sessions use Expo SecureStore and web sessions stay in memory.

## Holds and prices

The countdown uses the earlier of the API's `expiresAt` and ten minutes after its `createdAt`. At zero, the app blocks checkout, re-reads the reservation and requests cancellation if the API still reports it as pending. It retries temporary failures and checks holds when the app returns to the foreground. The current contract allows a concurrent wallet confirmation between that read and the cancellation, so the server decides the final state. At exactly ten minutes, release depends on the app being able to reach the API. If the app is closed, suspended or offline, the API's own expiry still applies.

Displayed menu prices, deposits and order totals come from API responses. The app formats API piastres for display and submits selections and quantities. Availability is advisory until the API accepts the hold.

## Android APK release

Use Node.js 22 and an Expo account with access to the EAS project. From the repository root:

```bash
cd mobile
npm ci
npx eas-cli@latest login
npx eas-cli@latest init
```

Link the intended project when prompted. In that EAS project's **production** environment, configure `EXPO_PUBLIC_API_ORIGIN` to the HTTPS origin without `/v1`. To enable sign-in, also set `EXPO_PUBLIC_OIDC_CLIENT_ID`, `EXPO_PUBLIC_OIDC_AUTHORIZATION_URL` and `EXPO_PUBLIC_OIDC_TOKEN_URL` to the public OIDC client settings. These values are embedded in the APK.

```bash
npx eas-cli@latest build --platform android --profile production-apk
```

Use the project's existing Android signing credentials or let EAS generate a keystore for the first build. Share the completed APK download link privately with Farouk. On Android, open the downloaded APK and allow installation from that source if prompted.

### Build locally without EAS

Install Node.js 22, JDK 17 and the Android SDK. Set `ANDROID_HOME` and create `mobile/.env` from `.env.example` with the public deployment values listed above. From `mobile/`:

```bash
npm ci
npx expo prebuild --platform android
cd android
./gradlew assembleRelease
```

The default output is `android/app/build/outputs/apk/release/app-release.apk` relative to `mobile/`. The generated Gradle project normally uses debug signing for its release build. For ongoing distribution, configure release signing with a private keystore kept outside the repository. Android updates require the same signing key as the installed APK.

This path requires no EAS account. A fully offline build requires the npm, Gradle and Android SDK dependencies to be installed or cached first. With those caches populated, pass `--offline` to Gradle. The installed app still needs network access to reach DineHub.
