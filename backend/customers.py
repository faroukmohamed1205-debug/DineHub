"""Customer records with field-level PII encryption.

A customer's phone, name and e-mail are stored as pgcrypto ciphertext under the
key in ``app.pii_key`` (from the ``PII_KEY`` environment variable). ``phone_hash``
is a tenant-scoped HMAC-SHA-256 blind index so a returning guest can be found without decrypting
every row, and the plaintext is never written to disk.
"""

# Encrypt every field in one statement so no caller can accidentally store plaintext.
ENSURE = """
INSERT INTO customers(phone_hash, phone_enc, name_enc, email_enc)
VALUES (phone_lookup($1, current_tenant()),
        pgp_sym_encrypt($1, current_setting('app.pii_key')),
        CASE WHEN $2::text IS NULL THEN NULL ELSE pgp_sym_encrypt($2, current_setting('app.pii_key')) END,
        CASE WHEN $3::text IS NULL THEN NULL ELSE pgp_sym_encrypt($3, current_setting('app.pii_key')) END)
ON CONFLICT (tenant_id, phone_hash) DO UPDATE
    SET name_enc = COALESCE(customers.name_enc, EXCLUDED.name_enc),
        email_enc = COALESCE(customers.email_enc, EXCLUDED.email_enc)
RETURNING id
"""

READ = """
SELECT id, decrypt_pii(phone_enc) AS phone, decrypt_pii(name_enc) AS name,
       decrypt_pii(email_enc) AS email
FROM customers WHERE tenant_id = $1 AND id = $2
"""


def ensure(db, phone, name=None, email=None):
    """The customer row for this phone inside the current tenant, created if new."""
    return db.fetchval(ENSURE, phone, name, email)


def read(db, tenant_id, customer_id):
    """The decrypted identity of one customer."""
    return db.fetchrow(READ, tenant_id, customer_id)
