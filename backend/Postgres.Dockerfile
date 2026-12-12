FROM postgres:16
COPY --chmod=644 db/schema.sql /docker-entrypoint-initdb.d/01-schema.sql
COPY --chmod=644 db/seed.sql /docker-entrypoint-initdb.d/02-seed.sql
# db/seed.sql includes its long sections with psql's \ir, which resolves relative to
# the script's own directory. The Golden Jewel catalogue lives in db/seed/ so the
# demo data stays readable, so it is copied to the same place beside the script.
COPY --chmod=644 db/seed /docker-entrypoint-initdb.d/seed
