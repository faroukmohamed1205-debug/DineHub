-- Local demo only. Fixed IDs prevent unrelated tenants from being published.
INSERT INTO tenants(id,slug,name) VALUES
 ('10000000-0000-4000-8000-000000000004','canal-cafe','Canal Cafe')
ON CONFLICT (id) DO NOTHING;
INSERT INTO restaurants(id,tenant_id,name) VALUES
 ('11000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000004','Canal Cafe')
ON CONFLICT (id) DO NOTHING;
INSERT INTO branches(id,tenant_id,restaurant_id,name,address) VALUES
 ('23000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000004',
  '11000000-0000-4000-8000-000000000004','Canal Cafe','Demo, Ismailia')
ON CONFLICT (id) DO NOTHING;
INSERT INTO tables(tenant_id,branch_id,label,capacity,mood)
SELECT tenant_id,id,'C1',4,'quiet' FROM branches WHERE id='23000000-0000-4000-8000-000000000004'
ON CONFLICT (tenant_id,branch_id,label) DO NOTHING;
INSERT INTO menu_categories(tenant_id,branch_id,slug,name_ar,name_en,section)
SELECT tenant_id,id,'drinks','مشروبات','Drinks','drinks' FROM branches WHERE id='23000000-0000-4000-8000-000000000004'
ON CONFLICT (tenant_id,branch_id,slug) DO NOTHING;
INSERT INTO menu_items(id,tenant_id,branch_id,name,name_ar,category_slug,price_piastres)
SELECT '33000000-0000-4000-8000-000000000004',tenant_id,id,'Mint tea','شاي بالنعناع','drinks',3000
FROM branches WHERE id='23000000-0000-4000-8000-000000000004'
ON CONFLICT (id) DO NOTHING;

WITH fixtures(branch,slug,ar,city_ar,city,area,area_ar,area_en,cuisine,cuisine_ar,cuisine_en) AS (
 VALUES
 ('20000000-0000-4000-8000-000000000001','nile-table','نايل تيبل','القاهرة','Cairo','zamalek','الزمالك','Zamalek','egyptian','مصري','Egyptian'),
 ('21000000-0000-4000-8000-000000000002','cedar-grill','سيدر جريل','بيروت','Beirut','achrafieh','الأشرفية','Achrafieh','grill','مشويات','Grill'),
 ('22000000-0000-4000-8000-000000000003','golden-jewel','جولدن جويل','الإسماعيلية','Ismailia','corniche','الكورنيش','Corniche','grill','مشويات','Grill'),
 ('23000000-0000-4000-8000-000000000004','canal-cafe','كافيه القناة','الإسماعيلية','Ismailia','canal','القناة','Canal','cafe','كافيه','Cafe')
), added AS (
 INSERT INTO directory_profiles(tenant_id,branch_id,published,accepting_reservations,profile)
 SELECT t.id,b.id,true,true,jsonb_build_object(
    'name',jsonb_build_object('ar',f.ar,'en',t.name),
    'description',jsonb_build_object('ar','بيانات للتجربة فقط','en','Local demo only'),
    'city',jsonb_build_object('ar',f.city_ar,'en',f.city),
    'area',jsonb_build_object('slug',f.area,'ar',f.area_ar,'en',f.area_en),
    'cuisine',jsonb_build_object('slug',f.cuisine,'ar',f.cuisine_ar,'en',f.cuisine_en),
    'priceRange',2,'logoUrl','https://demo.invalid/logo','coverUrl','https://demo.invalid/cover')
 FROM fixtures f JOIN branches b ON b.id=f.branch::uuid
 JOIN tenants t ON t.id=b.tenant_id AND t.slug=f.slug
 ON CONFLICT (tenant_id) DO NOTHING RETURNING branch_id
)
UPDATE branches SET service_hours=(
 SELECT jsonb_agg(jsonb_build_object('opensAt','06:00','closesAt','06:00')) FROM generate_series(1,7)
) WHERE id IN (SELECT branch_id FROM added) AND service_hours IS NULL;

-- Explicit marker for the dedicated local volume. No customer data or credentials.
CREATE TABLE IF NOT EXISTS public.dinehub_preview_marker (id integer PRIMARY KEY);
