-- Stop the API and worker. Run as dinehub_migration with ON_ERROR_STOP.
--
-- The printed menu needs more than one name and one price per item, so this
-- migration adds what the transcription of Golden Jewel's 21-page menu actually
-- carries: a section per item, the Arabic text beside the English, the choice
-- groups the kitchen offers, a second price for the drinks the hotel prices by
-- size, and the flag for the few items the transcription could not read with
-- certainty.
--
-- Order matters here, and it follows db/schema.sql: the new table and its rows are
-- written by the invoking role before the role switch, so menu_categories is owned
-- by the same role as every other table and its rows are inserted before its forced
-- policy exists. The DDL on menu_items then runs as dinehub_migrator, the way
-- branch-service-occupancy.sql does. The backfill publishes app.tenant_id per
-- tenant, because menu_items carries a forced policy and a migration that named no
-- tenant would otherwise match no row.
BEGIN;

CREATE TABLE IF NOT EXISTS public.menu_categories (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL DEFAULT current_tenant() REFERENCES tenants,
    branch_id uuid NOT NULL,
    slug text NOT NULL CHECK (slug ~ '^[a-z][a-z0-9-]*$'),
    name_ar text NOT NULL,
    name_en text NOT NULL,
    section text NOT NULL CHECK (section IN ('food', 'drinks', 'dessert')),
    sort_order smallint NOT NULL DEFAULT 0,
    pdf_page smallint CHECK (pdf_page IS NULL OR pdf_page > 0),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, branch_id, slug),
    FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS menu_categories_by_branch ON public.menu_categories (tenant_id, branch_id);

-- The sections the three shipped branches already need. Nile Table and Cedar Grill
-- have no printed page numbers, so theirs stay null; Golden Jewel's are the pages
-- of its own menu.
INSERT INTO public.menu_categories (tenant_id, branch_id, slug, name_ar, name_en, section, sort_order, pdf_page)
VALUES
    ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
     'appetizers', 'المقبلات', 'Appetizers', 'food', 0, NULL),
    ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
     'salads', 'السلطات', 'Salads', 'food', 1, NULL),
    ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
     'soups', 'الشوربة', 'Soups', 'food', 2, NULL),
    ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
     'main', 'الأطباق الرئيسية', 'Main Course', 'food', 3, NULL),
    ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
     'sandwiches', 'ساندوتشات', 'Sandwiches', 'food', 4, NULL),
    ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
     'desserts', 'الحلويات', 'Desserts', 'dessert', 5, NULL),
    ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
     'soft', 'مشروبات غازية وغير كحولية', 'Soft & Non-alcoholic', 'drinks', 6, NULL),
    ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
     'hot', 'مشروبات ساخنة', 'Hot Drinks', 'drinks', 7, NULL),
    ('10000000-0000-4000-8000-000000000002', '21000000-0000-4000-8000-000000000002',
     'appetizers', 'المقبلات', 'Appetizers', 'food', 0, NULL),
    ('10000000-0000-4000-8000-000000000002', '21000000-0000-4000-8000-000000000002',
     'salads', 'السلطات', 'Salads', 'food', 1, NULL),
    ('10000000-0000-4000-8000-000000000002', '21000000-0000-4000-8000-000000000002',
     'sandwiches', 'ساندوتشات', 'Sandwiches', 'food', 2, NULL),
    ('10000000-0000-4000-8000-000000000002', '21000000-0000-4000-8000-000000000002',
     'main', 'الأطباق الرئيسية', 'Main Course', 'food', 3, NULL),
    ('10000000-0000-4000-8000-000000000002', '21000000-0000-4000-8000-000000000002',
     'desserts', 'الحلويات', 'Desserts', 'dessert', 4, NULL),
    ('10000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000003',
     'appetizers', 'المقبلات', 'Appetizers', 'food', 0, 3),
    ('10000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000003',
     'salads', 'السلطات', 'Salads', 'food', 1, 3),
    ('10000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000003',
     'soups', 'الشوربة', 'Soups', 'food', 2, 5),
    ('10000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000003',
     'pizza', 'البيتزا', 'Pizza', 'food', 3, 7),
    ('10000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000003',
     'sandwiches', 'ساندوتشات', 'Sandwiches', 'food', 4, 9),
    ('10000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000003',
     'main', 'الأطباق الرئيسية', 'Main Course', 'food', 5, 11),
    ('10000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000003',
     'fish', 'الأسماك', 'Fish Meals', 'food', 6, 13),
    ('10000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000003',
     'pasta', 'المعجنات', 'Pasta', 'food', 7, 15),
    ('10000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000003',
     'sides', 'الأرز والأطباق الجانبية', 'Rice & Sides', 'food', 8, 15),
    ('10000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000003',
     'soft', 'مشروبات غازية وغير كحولية', 'Soft & Non-alcoholic', 'drinks', 9, 17),
    ('10000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000003',
     'water', 'المياه المعدنية', 'Mineral Water', 'drinks', 10, 17),
    ('10000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000003',
     'hot', 'مشروبات ساخنة', 'Hot Drinks', 'drinks', 11, 17),
    ('10000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000003',
     'fresh-juice', 'عصائر فريش', 'Fresh Juice', 'drinks', 12, 19),
    ('10000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000003',
     'mocktails', 'كوكتيلات فريش', 'Fresh Mocktails', 'drinks', 13, 19),
    ('10000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000003',
     'milkshakes', 'ميلك تشيك', 'Milk Shakes', 'drinks', 14, 19),
    ('10000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000003',
     'iced', 'مشروبات مثلجة', 'Iced Drinks', 'drinks', 15, 19),
    ('10000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000003',
     'desserts', 'الحلويات', 'Desserts', 'dessert', 16, 21)
ON CONFLICT (tenant_id, branch_id, slug) DO NOTHING;

-- The new table is tenant-owned like every other: forced policy, and the application
-- role's grant, because ALTER DEFAULT PRIVILEGES in db/schema.sql only covers tables
-- created by the role that ran it.
ALTER TABLE public.menu_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_categories FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.menu_categories;
CREATE POLICY tenant_isolation ON public.menu_categories
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.menu_categories TO dinehub_app;

SET LOCAL ROLE dinehub_migrator;
LOCK TABLE public.menu_items IN ACCESS EXCLUSIVE MODE;

ALTER TABLE public.menu_items
    ADD COLUMN IF NOT EXISTS name_ar text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS description_ar text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS category_slug text NOT NULL DEFAULT 'other'
        CHECK (category_slug ~ '^[a-z][a-z0-9-]*$'),
    ADD COLUMN IF NOT EXISTS price_max_piastres piastres
        CHECK (price_max_piastres IS NULL OR price_max_piastres >= price_piastres),
    ADD COLUMN IF NOT EXISTS choice_groups jsonb NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(choice_groups) = 'array'),
    ADD COLUMN IF NOT EXISTS needs_review boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS review_note text,
    ADD COLUMN IF NOT EXISTS pdf_page smallint CHECK (pdf_page IS NULL OR pdf_page > 0);
CREATE INDEX IF NOT EXISTS menu_items_by_category
    ON public.menu_items (tenant_id, branch_id, category_slug);

-- The two-column rule cannot be expressed on ADD COLUMN, so it is added on its own
-- and only when it is not already there.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'menu_items_review_note_required'
          AND conrelid = 'public.menu_items'::regclass
    ) THEN
        ALTER TABLE public.menu_items
            ADD CONSTRAINT menu_items_review_note_required
            CHECK (NOT needs_review OR review_note IS NOT NULL);
    END IF;
END $$;

-- Every menu row already stored gets the section it belongs to, so nothing is left
-- blank. The forced policy on menu_items needs the tenant published: each statement
-- names one tenant and the policy narrows it to that tenant's rows. Rows that already
-- carry a real section are left alone, so re-running cannot overwrite the import.
SET LOCAL app.tenant_id = '10000000-0000-4000-8000-000000000001';
UPDATE public.menu_items AS m
   SET category_slug = known.slug
  FROM (VALUES
        ('40000000-0000-4000-8000-000000000001'::uuid, 'main'),
        ('40000000-0000-4000-8000-000000000002'::uuid, 'appetizers'),
        ('40000000-0000-4000-8000-000000000003'::uuid, 'appetizers'),
        ('40000000-0000-4000-8000-000000000004'::uuid, 'salads'),
        ('40000000-0000-4000-8000-000000000005'::uuid, 'soups'),
        ('40000000-0000-4000-8000-000000000006'::uuid, 'main'),
        ('40000000-0000-4000-8000-000000000007'::uuid, 'main'),
        ('40000000-0000-4000-8000-000000000008'::uuid, 'main'),
        ('40000000-0000-4000-8000-000000000009'::uuid, 'appetizers'),
        ('40000000-0000-4000-8000-000000000010'::uuid, 'sandwiches'),
        ('40000000-0000-4000-8000-000000000011'::uuid, 'salads'),
        ('40000000-0000-4000-8000-000000000012'::uuid, 'desserts'),
        ('40000000-0000-4000-8000-000000000013'::uuid, 'desserts'),
        ('40000000-0000-4000-8000-000000000014'::uuid, 'soft'),
        ('40000000-0000-4000-8000-000000000015'::uuid, 'hot')
  ) AS known(id, slug)
 WHERE m.id = known.id AND m.category_slug = 'other';

SET LOCAL app.tenant_id = '10000000-0000-4000-8000-000000000002';
UPDATE public.menu_items AS m
   SET category_slug = known.slug
  FROM (VALUES
        ('41000000-0000-4000-8000-000000000001'::uuid, 'appetizers'),
        ('41000000-0000-4000-8000-000000000002'::uuid, 'appetizers'),
        ('41000000-0000-4000-8000-000000000003'::uuid, 'salads'),
        ('41000000-0000-4000-8000-000000000004'::uuid, 'salads'),
        ('41000000-0000-4000-8000-000000000005'::uuid, 'sandwiches'),
        ('41000000-0000-4000-8000-000000000006'::uuid, 'appetizers'),
        ('41000000-0000-4000-8000-000000000007'::uuid, 'main'),
        ('41000000-0000-4000-8000-000000000008'::uuid, 'main'),
        ('41000000-0000-4000-8000-000000000009'::uuid, 'appetizers'),
        ('41000000-0000-4000-8000-000000000010'::uuid, 'desserts')
  ) AS known(id, slug)
 WHERE m.id = known.id AND m.category_slug = 'other';

SET LOCAL app.tenant_id = '10000000-0000-4000-8000-000000000003';
UPDATE public.menu_items AS m
   SET category_slug = known.slug
  FROM (VALUES
        ('42000000-0000-4000-8000-000000000001'::uuid, 'main'),
        ('42000000-0000-4000-8000-000000000002'::uuid, 'main'),
        ('42000000-0000-4000-8000-000000000003'::uuid, 'main'),
        ('42000000-0000-4000-8000-000000000004'::uuid, 'main'),
        ('42000000-0000-4000-8000-000000000005'::uuid, 'main'),
        ('42000000-0000-4000-8000-000000000006'::uuid, 'sandwiches'),
        ('42000000-0000-4000-8000-000000000007'::uuid, 'sandwiches'),
        ('42000000-0000-4000-8000-000000000008'::uuid, 'appetizers'),
        ('42000000-0000-4000-8000-000000000009'::uuid, 'appetizers'),
        ('42000000-0000-4000-8000-000000000010'::uuid, 'salads'),
        ('42000000-0000-4000-8000-000000000011'::uuid, 'salads'),
        ('42000000-0000-4000-8000-000000000012'::uuid, 'salads'),
        ('42000000-0000-4000-8000-000000000013'::uuid, 'salads'),
        ('42000000-0000-4000-8000-000000000014'::uuid, 'sides'),
        ('42000000-0000-4000-8000-000000000015'::uuid, 'sides'),
        ('42000000-0000-4000-8000-000000000016'::uuid, 'desserts'),
        ('42000000-0000-4000-8000-000000000017'::uuid, 'desserts'),
        ('42000000-0000-4000-8000-000000000018'::uuid, 'fresh-juice'),
        ('42000000-0000-4000-8000-000000000019'::uuid, 'hot')
  ) AS known(id, slug)
 WHERE m.id = known.id AND m.category_slug = 'other';

COMMIT;
