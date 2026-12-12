BEGIN;

-- Three tenants ship with the demo data so multi-tenant behaviour is visible: the
-- restaurant that existed before Stage 10, a second, differently themed one, and
-- Golden Jewel, which is the tenant a bare host name opens on.
INSERT INTO tenants (id, slug, name, status)
VALUES ('10000000-0000-4000-8000-000000000001', 'nile-table', 'Nile Table', 'active'),
       ('10000000-0000-4000-8000-000000000002', 'cedar-grill', 'Cedar Grill', 'active'),
       ('10000000-0000-4000-8000-000000000003', 'golden-jewel', 'Golden Jewel', 'active')
ON CONFLICT (id) DO NOTHING;

INSERT INTO tenant_theme (tenant_id, logo_url, "primary", secondary, accent, bg, surface, text,
                          bg_dark, surface_dark, text_dark, font_ar, font_en, radius)
VALUES ('10000000-0000-4000-8000-000000000001', '/nile-table.svg', '#245344', '#0b6754', '#c9a227',
        '#f8f3ea', '#fffcf6', '#212a24',
        '#0f1613', '#17211c', '#f2ede2', 'Noto Sans Arabic', 'Noto Sans', 18),
       ('10000000-0000-4000-8000-000000000002', '/cedar-grill.svg', '#7a2f2a', '#4c1f1c', '#e0a458',
        '#fbf6f0', '#ffffff', '#241a18',
        '#1a1211', '#241a18', '#f6efe8', 'Cairo', 'Inter', 10)
ON CONFLICT (tenant_id) DO NOTHING;

-- Golden Jewel's palette is a row of its own, not the built-in default: dark green,
-- gold and cream, in Cairo and Inter, with the dark trio the guest app switches to.
-- The logo is stored as the path the API publishes absolute, because the guest app,
-- the staff dashboard and the API are served from three different origins.
INSERT INTO tenant_theme (tenant_id, logo_url, "primary", secondary, accent, bg, surface, text,
                          bg_dark, surface_dark, text_dark, font_ar, font_en, radius)
VALUES ('10000000-0000-4000-8000-000000000003', '/assets/golden-jewel.svg', '#0b3d2e', '#0a2f23',
        '#c9a227', '#f5f1e8', '#fbf8f1', '#1c2b25',
        '#0a1410', '#12211b', '#f4efe4', 'Cairo', 'Inter', 16)
ON CONFLICT (tenant_id) DO NOTHING;

INSERT INTO restaurants (id, tenant_id, name)
VALUES ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Nile Table'),
       ('11000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002', 'Cedar Grill')
ON CONFLICT (id) DO NOTHING;

INSERT INTO branches (id, tenant_id, restaurant_id, name, address, deposit_piastres)
VALUES ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
        '10000000-0000-4000-8000-000000000001', 'Zamalek', 'Zamalek, Cairo, Egypt', 5000),
       ('21000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002',
        '11000000-0000-4000-8000-000000000002', 'Achrafieh', 'Achrafieh, Beirut, Lebanon', 7500)
ON CONFLICT (id) DO NOTHING;

-- Where each tenant receives a transfer deposit. The two tenants deliberately differ
-- in both the methods they accept and the account behind them, so a request served
-- under the wrong tenant is visible in the API response and in the tests.
INSERT INTO deposit_methods (tenant_id, method, account_label, account_number, instapay_address, qr_image_url)
VALUES ('10000000-0000-4000-8000-000000000001', 'instapay', 'Nile Table InstaPay',
        '01001234567', 'nile-table@instapay', '/qr/nile-table-instapay.svg'),
       ('10000000-0000-4000-8000-000000000001', 'vodafone_cash', 'Nile Table Vodafone Cash',
        '01001234567', NULL, '/qr/nile-table-vodafone-cash.svg'),
       ('10000000-0000-4000-8000-000000000002', 'instapay', 'Cedar Grill InstaPay',
        '01009876543', 'cedar-grill@instapay', '/qr/cedar-grill-instapay.svg'),
       ('10000000-0000-4000-8000-000000000002', 'orange_cash', 'Cedar Grill Orange Cash',
        '01009876543', NULL, '/qr/cedar-grill-orange-cash.svg')
ON CONFLICT (tenant_id, method) DO NOTHING;

INSERT INTO tables (id, tenant_id, branch_id, label, capacity, mood)
SELECT ('30000000-0000-4000-8000-' || lpad(number::text, 12, '0'))::uuid,
       '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
       'T' || lpad(number::text, 2, '0'), capacity, mood::table_mood
FROM (VALUES
    (1, 2, 'quiet'), (2, 4, 'quiet'),
    (3, 4, 'family'), (4, 8, 'family'),
    (5, 4, 'friends'), (6, 6, 'friends'),
    (7, 2, 'window'), (8, 4, 'window'),
    (9, 2, 'study'), (10, 4, 'study')
) AS fixture(number, capacity, mood)
ON CONFLICT (id) DO NOTHING;

INSERT INTO tables (id, tenant_id, branch_id, label, capacity, mood)
SELECT ('31000000-0000-4000-8000-' || lpad(number::text, 12, '0'))::uuid,
       '10000000-0000-4000-8000-000000000002', '21000000-0000-4000-8000-000000000002',
       'C' || lpad(number::text, 2, '0'), capacity, mood::table_mood
FROM (VALUES
    (1, 2, 'window'), (2, 4, 'quiet'),
    (3, 6, 'family'), (4, 4, 'friends'),
    (5, 2, 'study'), (6, 8, 'family')
) AS fixture(number, capacity, mood)
ON CONFLICT (id) DO NOTHING;

-- Nile Table's and Cedar Grill's sections, in the order their menus are read. They
-- have no printed PDF, so `pdf_page` stays null; the slugs are the ones the guest
-- app's navigation uses, and each dish below names the one it belongs to.
INSERT INTO menu_categories (tenant_id, branch_id, slug, name_ar, name_en, section, sort_order)
VALUES ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
        'appetizers', 'المقبلات', 'Appetizers', 'food', 0),
       ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
        'salads', 'السلطات', 'Salads', 'food', 1),
       ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
        'soups', 'الشوربة', 'Soups', 'food', 2),
       ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
        'main', 'الأطباق الرئيسية', 'Main Course', 'food', 3),
       ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
        'sandwiches', 'ساندوتشات', 'Sandwiches', 'food', 4),
       ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
        'desserts', 'الحلويات', 'Desserts', 'dessert', 5),
       ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
        'soft', 'مشروبات غازية وغير كحولية', 'Soft & Non-alcoholic', 'drinks', 6),
       ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
        'hot', 'مشروبات ساخنة', 'Hot Drinks', 'drinks', 7),
       ('10000000-0000-4000-8000-000000000002', '21000000-0000-4000-8000-000000000002',
        'appetizers', 'المقبلات', 'Appetizers', 'food', 0),
       ('10000000-0000-4000-8000-000000000002', '21000000-0000-4000-8000-000000000002',
        'salads', 'السلطات', 'Salads', 'food', 1),
       ('10000000-0000-4000-8000-000000000002', '21000000-0000-4000-8000-000000000002',
        'sandwiches', 'ساندوتشات', 'Sandwiches', 'food', 2),
       ('10000000-0000-4000-8000-000000000002', '21000000-0000-4000-8000-000000000002',
        'main', 'الأطباق الرئيسية', 'Main Course', 'food', 3),
       ('10000000-0000-4000-8000-000000000002', '21000000-0000-4000-8000-000000000002',
        'desserts', 'الحلويات', 'Desserts', 'dessert', 4)
ON CONFLICT (tenant_id, branch_id, slug) DO NOTHING;

-- Nile Table keeps its original dishes and prices; the guest card now carries a
-- bilingual tagline, a short story, a picture, the moods the dish suits and the
-- section it is printed under.
INSERT INTO menu_items (id, tenant_id, branch_id, name, description,
                        tagline_ar, tagline_en, story_ar, story_en,
                        image_url, mood_tags, price_piastres, category_slug)
SELECT ('40000000-0000-4000-8000-' || lpad(number::text, 12, '0'))::uuid,
       '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
       name, description, tagline_ar, tagline_en, story_ar, story_en,
       image_url, moods::table_mood[], price, category_slug
FROM (VALUES
    (1, 'Koshari', 'Lentils, rice, pasta and tomato sauce',
     'طبق الشارع', 'The street dish',
     'أرز وعدس ومكرونة تحت صلصة طماطم حارة وبصل مقرمش.',
     'Rice, lentils and pasta under a spiced tomato sauce with crisp onions.',
     '/menu/koshari.svg', '{quiet,friends}', 9500, 'main'),
    (2, 'Taameya', 'Egyptian fava bean fritters',
     'فطار مصري', 'Egyptian breakfast',
     'أقراص فول مدشوش بالكزبرة الخضراء، تُقلى طازجة كل صباح.',
     'Fava bean fritters green with coriander, fried fresh each morning.',
     '/menu/taameya.svg', '{quiet,study}', 5500, 'appetizers'),
    (3, 'Ful medames', 'Slow-cooked fava beans with lemon',
     'فول مدمس', 'Slow-cooked fava',
     'فول يُطهى على نار هادئة طوال الليل مع الكمون والليمون.',
     'Fava beans cooked slowly overnight with cumin and lemon.',
     '/menu/ful.svg', '{quiet,study}', 6000, 'appetizers'),
    (4, 'Baba ghanoush', 'Smoky aubergine with tahini',
     'باذنجان مشوي', 'Smoke and tahini',
     'باذنجان مشوي على الفحم مخلوط بالطحينة والليمون.',
     'Charcoal-roasted aubergine folded into tahini and lemon.',
     '/menu/baba-ghanoush.svg', '{friends,window}', 6500, 'salads'),
    (5, 'Lentil soup', 'Red lentils with cumin and lemon',
     'شوربة عدس', 'A warm start',
     'عدس أحمر ناعم بالكمون، يُقدَّم مع قطع ليمون.',
     'Silky red lentils with cumin, served with lemon wedges.',
     '/menu/lentil-soup.svg', '{quiet,study}', 7500, 'soups'),
    (6, 'Molokhia', 'Jute leaf stew with rice',
     'ملوخية', 'The green stew',
     'ملوخية مفرومة ناعم على مرقة دجاج، تُقدَّم مع الأرز.',
     'Finely chopped jute leaves in chicken broth, served over rice.',
     '/menu/molokhia.svg', '{family}', 10500, 'main'),
    (7, 'Grilled kofta', 'Grilled beef kofta with rice and tahini',
     'كفتة مشوية', 'Off the grill',
     'لحم بقري مفروم بالبقدونس على الفحم، مع أرز وطحينة.',
     'Charcoal-grilled beef with parsley, rice and tahini.',
     '/menu/kofta.svg', '{family,friends}', 21000, 'main'),
    (8, 'Shish tawook', 'Marinated chicken skewers',
     'شيش طاووق', 'Chicken skewers',
     'دجاج متبَّل بالزبادي والليمون، يُشوى حتى يكتسب لوناً ذهبياً.',
     'Yoghurt-and-lemon chicken skewers grilled until golden.',
     '/menu/tawook.svg', '{friends,family}', 18500, 'main'),
    (9, 'Stuffed vine leaves', 'Vine leaves with herbed rice',
     'ورق عنب', 'Rolled by hand',
     'ورق عنب محشو بالأرز والأعشاب، يُلف يدوياً كل صباح.',
     'Vine leaves rolled by hand each morning around herbed rice.',
     '/menu/vine-leaves.svg', '{quiet,family}', 9000, 'appetizers'),
    (10, 'Hawawshi', 'Spiced minced beef in baladi bread',
     'حواوشي', 'Bread and beef',
     'لحم مفروم متبَّل داخل خبز بلدي، يُخبز حتى يصبح مقرمشاً.',
     'Spiced minced beef baked inside baladi bread until crisp.',
     '/menu/hawawshi.svg', '{friends}', 13000, 'sandwiches'),
    (11, 'Baladi salad', 'Tomato, cucumber and fresh herbs',
     'سلطة بلدي', 'Cut fresh',
     'طماطم وخيار وبقدونس مقطعة باليد مع زيت وليمون.',
     'Hand-cut tomato, cucumber and parsley with oil and lemon.',
     '/menu/baladi-salad.svg', '{quiet,window,study}', 5000, 'salads'),
    (12, 'Om Ali', 'Warm pastry pudding with milk and nuts',
     'أم علي', 'The warm ending',
     'عجين مقرمش باللبن والمكسرات، يُخبز ويُقدَّم ساخناً.',
     'Crisp pastry baked in milk with nuts, served warm.',
     '/menu/om-ali.svg', '{family,friends}', 8500, 'desserts'),
    (13, 'Basbousa', 'Semolina cake in syrup',
     'بسبوسة', 'Sweet and simple',
     'كيك سميد مسقي بالشربات مع جوز الهند.',
     'Semolina cake soaked in syrup with coconut.',
     '/menu/basbousa.svg', '{quiet,family}', 6500, 'desserts'),
    (14, 'Hibiscus', 'Chilled karkade',
     'كركديه', 'Deep red and cold',
     'كركديه بارد منقوع ببطء، حلو قليلاً.',
     'Cold hibiscus steeped slowly, barely sweet.',
     '/menu/hibiscus.svg', '{window,friends}', 4500, 'soft'),
    (15, 'Mint tea', 'Black tea with fresh mint',
     'شاي بالنعناع', 'Always a good idea',
     'شاي أسود قوي مع نعناع طازج في كوب صغير.',
     'Strong black tea with fresh mint in a small glass.',
     '/menu/mint-tea.svg', '{quiet,study,window}', 3500, 'hot')
) AS fixture(number, name, description, tagline_ar, tagline_en, story_ar, story_en, image_url, moods, price, category_slug)
ON CONFLICT (id) DO NOTHING;

-- Cedar Grill: a second tenant with its own palette, tables and a different menu.
INSERT INTO menu_items (id, tenant_id, branch_id, name, description,
                        tagline_ar, tagline_en, story_ar, story_en,
                        image_url, mood_tags, price_piastres, category_slug)
SELECT ('41000000-0000-4000-8000-' || lpad(number::text, 12, '0'))::uuid,
       '10000000-0000-4000-8000-000000000002', '21000000-0000-4000-8000-000000000002',
       name, description, tagline_ar, tagline_en, story_ar, story_en,
       image_url, moods::table_mood[], price, category_slug
FROM (VALUES
    (1, 'Hummus beiruti', 'Chickpea dip with cumin and chilli',
     'حمص بيروتي', 'Beiruti hummus',
     'حمص مخفوق بالطحينة والكمون والفلفل الحار.',
     'Chickpeas whipped with tahini, cumin and chilli.',
     '/menu/hummus.svg', '{quiet,friends}', 6000, 'appetizers'),
    (2, 'Muhammara', 'Roasted pepper and walnut dip',
     'محمّرة', 'Pepper and walnut',
     'فلفل أحمر مشوي مع جوز ودبس رمان.',
     'Roasted red pepper with walnuts and pomegranate molasses.',
     '/menu/muhammara.svg', '{friends,window}', 7000, 'appetizers'),
    (3, 'Fattoush', 'Mixed salad with crisp bread',
     'فتوش', 'Crisp and green',
     'خضار مقطعة مع خبز مقرمش ودبس رمان.',
     'Chopped greens with crisp bread and pomegranate molasses.',
     '/menu/fattoush.svg', '{quiet,window,study}', 6500, 'salads'),
    (4, 'Tabbouleh', 'Parsley, bulgur and lemon',
     'تبولة', 'Mostly parsley',
     'بقدونس مفروم ناعم مع برغل وليمون.',
     'Finely chopped parsley with bulgur and lemon.',
     '/menu/tabbouleh.svg', '{quiet,study}', 6000, 'salads'),
    (5, 'Arayes', 'Grilled pita filled with spiced meat',
     'عرايس', 'Grilled pita',
     'خبز محشو باللحم المفروم، يُشوى حتى يقرمش.',
     'Pita stuffed with spiced meat and grilled until crisp.',
     '/menu/arayes.svg', '{friends,family}', 12000, 'sandwiches'),
    (6, 'Kibbeh', 'Bulgur shells filled with minced beef',
     'كبة', 'Hand-shaped',
     'أقراص برغل محشوة باللحم والصنوبر، تُقلى طازجة.',
     'Bulgur shells filled with beef and pine nuts, fried to order.',
     '/menu/kibbeh.svg', '{family,friends}', 14000, 'appetizers'),
    (7, 'Cedar mixed grill', 'Kofta, chicken and lamb on charcoal',
     'مشاوي الأرز', 'The mixed grill',
     'كفتة ودجاج ولحم غنم على الفحم مع خضار مشوية.',
     'Kofta, chicken and lamb over charcoal with grilled vegetables.',
     '/menu/mixed-grill.svg', '{family,friends}', 26000, 'main'),
    (8, 'Shish taouk', 'Yoghurt-marinated chicken skewers',
     'شيش طاووق', 'Chicken skewers',
     'دجاج متبَّل بالزبادي والليمون على الفحم.',
     'Yoghurt-and-lemon chicken skewers over charcoal.',
     '/menu/shish-taouk.svg', '{friends,family}', 19000, 'main'),
    (9, 'Grilled halloumi', 'Halloumi with lemon and mint',
     'جبنة حلوم مشوية', 'Salty and warm',
     'حلوم مشوي مع ليمون ونعناع طازج.',
     'Grilled halloumi with lemon and fresh mint.',
     '/menu/halloumi.svg', '{quiet,window}', 8000, 'appetizers'),
    (10, 'Knafeh', 'Warm cheese pastry with syrup',
     'كنافة', 'Warm and sweet',
     'كنافة بالجبنة مسقية بالشربات، تُقدَّم ساخنة.',
     'Cheese knafeh soaked in syrup, served hot.',
     '/menu/knafeh.svg', '{family,friends,quiet}', 9000, 'desserts')
) AS fixture(number, name, description, tagline_ar, tagline_en, story_ar, story_en, image_url, moods, price, category_slug)
ON CONFLICT (id) DO NOTHING;

-- Golden Jewel: the tenant the demo opens on. Dark green and gold, Cairo and Inter,
-- one grills house on the Ismailia corniche.
INSERT INTO restaurants (id, tenant_id, name)
VALUES ('11000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000003', 'Golden Jewel')
ON CONFLICT (id) DO NOTHING;

INSERT INTO branches (id, tenant_id, restaurant_id, name, address, deposit_piastres)
VALUES ('22000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000003',
        '11000000-0000-4000-8000-000000000003', 'Ismailia Corniche',
        'Golden Jewel Hotel, Corniche El Nil, Ismailia, Egypt', 10000)
ON CONFLICT (id) DO NOTHING;

-- Egyptian accounts: InstaPay and Vodafone Cash, the two a guest here can actually
-- transfer to.
INSERT INTO deposit_methods (tenant_id, method, account_label, account_number, instapay_address, qr_image_url)
VALUES ('10000000-0000-4000-8000-000000000003', 'instapay', 'Golden Jewel InstaPay',
        '01005551234', 'golden-jewel@instapay', '/qr/golden-jewel-instapay.svg'),
       ('10000000-0000-4000-8000-000000000003', 'vodafone_cash', 'Golden Jewel Vodafone Cash',
        '01005551234', NULL, '/qr/golden-jewel-vodafone-cash.svg')
ON CONFLICT (tenant_id, method) DO NOTHING;

INSERT INTO tables (id, tenant_id, branch_id, label, capacity, mood)
SELECT ('32000000-0000-4000-8000-' || lpad(number::text, 12, '0'))::uuid,
       '10000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000003',
       'G' || lpad(number::text, 2, '0'), capacity, mood::table_mood
FROM (VALUES
    (1, 2, 'window'), (2, 4, 'quiet'),
    (3, 6, 'family'), (4, 8, 'family'),
    (5, 4, 'friends'), (6, 4, 'window'),
    (7, 2, 'study'), (8, 6, 'friends')
) AS fixture(number, capacity, mood)
ON CONFLICT (id) DO NOTHING;

-- Golden Jewel's menu is the operator's own transcription of the hotel's 21-page
-- menu: 139 dishes and drinks in 17 categories, each with its Arabic and English
-- name and description, the choice groups the kitchen actually offers (how a fish
-- is cooked, which sauce, which size) and the second price some drinks carry.
--
-- The rows live in db/seed/ because a catalogue that long drowns the rest of the
-- demo data. `\ir` is psql's include relative to this script, so the seed still
-- loads from any working directory, and db/seed is copied beside it in the
-- Postgres image for the Docker demo (see backend/Postgres.Dockerfile).
--
-- The import upserts on the item id rather than DO NOTHING: a laptop that already
-- holds the 19-dish sample is corrected in place instead of keeping the sample
-- rows next to the full catalogue.
\ir seed/golden-jewel-menu-categories.sql
\ir seed/golden-jewel-menu-1.sql
\ir seed/golden-jewel-menu-2.sql

COMMIT;
