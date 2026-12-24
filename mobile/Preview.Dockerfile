FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ARG PREVIEW_HOST
ENV CI=1 EXPO_OFFLINE=1 EXPO_NO_DOTENV=1 EXPO_PUBLIC_DEV_AUTH=0
RUN test -n "$PREVIEW_HOST" && npm run icons && \
    if [ "$PREVIEW_HOST" = "same-origin" ]; then export EXPO_PUBLIC_API_ORIGIN=same-origin; else export EXPO_PUBLIC_API_ORIGIN="https://$PREVIEW_HOST"; fi && \
    npx --no-install expo export --platform web --output-dir /site

FROM caddy:2
COPY --from=build /site /srv
COPY Preview.Caddyfile /etc/caddy/Caddyfile
