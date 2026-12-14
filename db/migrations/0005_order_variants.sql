BEGIN;
SET LOCAL ROLE dinehub_migrator;
ALTER TABLE menu_items ADD COLUMN sold_out_until timestamptz;
ALTER TABLE order_items
    ADD COLUMN line_id uuid NOT NULL DEFAULT gen_random_uuid(),
    ADD COLUMN item_name_ar text,
    ADD COLUMN selected_options jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(selected_options)='array'),
    ADD COLUMN additional_piastres piastres NOT NULL DEFAULT 0,
    ADD COLUMN notes text CHECK(length(notes)<=500),
    DROP CONSTRAINT order_items_pkey,
    ADD PRIMARY KEY(order_id,line_id);
CREATE INDEX order_item_lookup ON order_items(tenant_id,order_id,menu_item_id);

CREATE FUNCTION preserve_line_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF ROW(NEW.tenant_id,NEW.order_id,NEW.line_id,NEW.menu_item_id,NEW.item_name,NEW.item_name_ar,
           NEW.quantity,NEW.unit_price_piastres,NEW.additional_piastres,NEW.selected_options,NEW.notes,NEW.prep_minutes)
       IS DISTINCT FROM
       ROW(OLD.tenant_id,OLD.order_id,OLD.line_id,OLD.menu_item_id,OLD.item_name,OLD.item_name_ar,
           OLD.quantity,OLD.unit_price_piastres,OLD.additional_piastres,OLD.selected_options,OLD.notes,OLD.prep_minutes)
    THEN
        RAISE EXCEPTION 'Order snapshots are immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER immutable_line BEFORE UPDATE ON order_items FOR EACH ROW EXECUTE FUNCTION preserve_line_snapshot();
COMMIT;
