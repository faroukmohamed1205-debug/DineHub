FROM postgres:16
COPY --chmod=644 db/schema.sql /docker-entrypoint-initdb.d/01-schema.sql
COPY --chmod=644 db/seed.sql /docker-entrypoint-initdb.d/02-seed.sql
