FROM postgres:16
COPY --chmod=644 db/schema.sql /docker-entrypoint-initdb.d/01-schema.sql
COPY --chmod=644 db/seed.sql /docker-entrypoint-initdb.d/02-seed.sql
# db/seed.sql includes its long sections with psql's \ir, which resolves relative to
# the script's own directory. The Golden Jewel catalogue lives in db/seed/ so the
# demo data stays readable, so it is copied to the same place beside the script.
#
# The directory is copied without --chmod and then given 755 explicitly: COPY
# --chmod applies its mode to the directory itself too, and a directory without the
# execute bit cannot be entered, so psql answered the include with "Permission
# denied" and the container's first boot stopped before Golden Jewel had a menu.
COPY db/seed /docker-entrypoint-initdb.d/seed
RUN chmod 755 /docker-entrypoint-initdb.d/seed && chmod 644 /docker-entrypoint-initdb.d/seed/*.sql
