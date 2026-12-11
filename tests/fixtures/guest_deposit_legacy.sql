-- Recreate the three legacy fields on an empty freshly initialized test copy.
ALTER TABLE sessions DROP COLUMN customer_id,
    ADD COLUMN customer_phone phone_e164,
    ADD CHECK (num_nonnulls(customer_phone, staff_id, platform_admin_id) = 1);
ALTER TABLE deposit_transfers
    DROP COLUMN receipt_url_enc, DROP COLUMN receipt_image_enc,
    DROP COLUMN receipt_closed_at, DROP COLUMN transfer_reference_enc,
    ADD COLUMN receipt_image_url text CHECK (receipt_image_url IS NULL OR receipt_image_url ~ '^(https?://|/)'),
    ADD COLUMN receipt_image bytea CHECK (receipt_image IS NULL OR octet_length(receipt_image) BETWEEN 1 AND 2097152),
    ADD COLUMN transfer_reference text NOT NULL CHECK (length(btrim(transfer_reference)) BETWEEN 4 AND 64),
    ADD CHECK (receipt_image_url IS NOT NULL OR receipt_image IS NOT NULL),
    ADD CHECK (receipt_content_type IS NULL OR receipt_image IS NOT NULL);
DROP FUNCTION phone_lookup(text, uuid);
