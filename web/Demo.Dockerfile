FROM node:22-bookworm-slim
WORKDIR /app
COPY . .
RUN --mount=type=secret,id=npm_ca \
    if [ -f /run/secrets/npm_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/npm_ca; fi; \
    npm ci --no-audit --no-fund && npm cache clean --force
CMD ["npm", "run", "dev", "--", "--hostname", "0.0.0.0", "--port", "3100"]
