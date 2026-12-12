# Directory publication

On a pre-existing database apply db/migrations/0002_directory_profiles.sql
offline as the migration login. A fresh schema includes it. This migration
is independent of accounts. When installing both migrations with #53,
apply 0001 before 0002. Enable DINEHUB_DIRECTORY=1 for reads. Disable it
for rollback. No seed changes and no automatic publication.

Use the migration role in a transaction scoped to the reviewed tenant via
app.tenant_id. The runtime role can only read directory_profiles. Select one
representative branch per tenant. Store the reviewed name, description,
city, area, cuisine, priceRange, logoUrl, coverUrl and optional coordinates
in profile using the shape in docs/api/marketplace-v1.md (#58). Use public
HTTPS images and consistent bilingual labels for each tag slug. Review the
venue's branch address, hours, actual menu, tables and deposit destination.
Set published only after review. Set accepting_reservations independently.
Publication is separate from the onboarding drafts in #47 and #51.

Directory reads recheck status, publication and completeness under forced
RLS. A nonzero deposit needs an active payment destination. Unconfigured
hours, no service days, no seating, or no available menu item hides the
listing. Ratings remain null pending a verified visit source. No addresses,
payment credentials or drafts are projected. The API aggregates active
tenants in-process for this pilot. Load test that cost before broad rollout.
