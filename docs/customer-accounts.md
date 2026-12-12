# Verified account rollout

For an existing database, stop API and worker and apply
db/migrations/0001_customer_accounts.sql as the migration login with
psql -X -v ON_ERROR_STOP=1 or the ledger runner from #53 with
--role dinehub_migrator after baselining the existing legacy prefix.
Fresh schema installs include this change. Keep the same PII_KEY on all
instances. The index uses a domain-separated HMAC under that key. Rotation
requires coordinated re-encryption and digest rebuilding.

Set DINEHUB_ACCOUNTS=1 to link on a verified /sessions exchange. The provider
must return canonical E.164 numbers. Existing guest sessions retain their
local scope. Only new verified sessions can access account APIs. Refresh
tokens in this release belong only to staff and admins.

Legacy customers have no trustworthy verification timestamp. Leave verified_at
null unless independent provider evidence ties that exact phone to that
customer. Never infer it from a matching number or a legacy session. With
the API credentials and flag set, run python -m backend.accounts to process
attested rows for active tenants in transactions of 100. Restart after
interruption. Linked rows are excluded and unverified rows wait for sign-in.
Check counts per tenant under RLS. Never log decrypted numbers.

Favorites listing and addition require the directory implementation and
DINEHUB_DIRECTORY=1. Account deletion includes suspended restaurants, uses
existing cancellation and refund handling, and blocks during service.
It preserves anonymous customer IDs and accounting entries. The existing
phone ciphertext constraint permits null only on erased rows, whose unique
lookup bytes are randomized. Turn off the flag to roll back reads and links.
Keep all tables, verification markers and erasure records.
