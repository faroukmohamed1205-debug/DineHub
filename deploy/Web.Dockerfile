FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV DINEHUB_API_ORIGIN=http://api:3000 DINEHUB_STANDALONE=1 NEXT_TELEMETRY_DISABLED=1
COPY package*.json ./
COPY app ./app
COPY lib ./lib
COPY next.config.ts postcss.config.mjs tsconfig.json ./
RUN npm ci --no-audit --no-fund && npm run build && rm -rf node_modules .next/cache /root/.npm

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production DINEHUB_API_ORIGIN=http://api:3000 HOSTNAME=0.0.0.0 PORT=3100
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
USER node
CMD ["node", "server.js"]
