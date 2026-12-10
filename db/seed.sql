BEGIN;

-- Two tenants ship with the demo data so multi-tenant behaviour is visible: the
-- restaurant that existed before Stage 10 and a second, differently themed one.
INSERT INTO tenants (id, slug, name, status)
VALUES ('10000000-0000-4000-8000-000000000001', 'nile-table', 'Nile Table', 'active'),
       ('10000000-0000-4000-8000-000000000002', 'cedar-grill', 'Cedar Grill', 'active')
ON CONFLICT (id) DO NOTHING;

INSERT INTO tenant_theme (tenant_id, logo_url, "primary", secondary, accent, bg, surface, text, font_ar, font_en, radius)
VALUES ('10000000-0000-4000-8000-000000000001', '/nile-table.svg', '#245344', '#0b6754', '#c9a227',
        '#f8f3ea', '#fffcf6', '#212a24', 'Noto Sans Arabic', 'Noto Sans', 18),
       ('10000000-0000-4000-8000-000000000002', '/cedar-grill.svg', '#7a2f2a', '#4c1f1c', '#e0a458',
        '#fbf6f0', '#ffffff', '#241a18', 'Cairo', 'Inter', 10)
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

-- Nile Table keeps its original dishes and prices; the guest card now carries a
-- bilingual tagline, a short story, a picture and the moods the dish suits.
INSERT INTO menu_items (id, tenant_id, branch_id, name, description,
                        tagline_ar, tagline_en, story_ar, story_en,
                        image_url, mood_tags, price_piastres)
SELECT ('40000000-0000-4000-8000-' || lpad(number::text, 12, '0'))::uuid,
       '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
       name, description, tagline_ar, tagline_en, story_ar, story_en,
       image_url, moods::table_mood[], price
FROM (VALUES
    (1, 'Koshari', 'Lentils, rice, pasta and tomato sauce',
     'طبق الشارع', 'The street dish',
     'أرز وعدس ومكرونة تحت صلصة طماطم حارة وبصل مقرمش.',
     'Rice, lentils and pasta under a spiced tomato sauce with crisp onions.',
     '/menu/koshari.svg', '{quiet,friends}', 9500),
    (2, 'Taameya', 'Egyptian fava bean fritters',
     'فطار مصري', 'Egyptian breakfast',
     'أقراص فول مدشوش بالكزبرة الخضراء، تُقلى طازجة كل صباح.',
     'Fava bean fritters green with coriander, fried fresh each morning.',
     '/menu/taameya.svg', '{quiet,study}', 5500),
    (3, 'Ful medames', 'Slow-cooked fava beans with lemon',
     'فول مدمس', 'Slow-cooked fava',
     'فول يُطهى على نار هادئة طوال الليل مع الكمون والليمون.',
     'Fava beans cooked slowly overnight with cumin and lemon.',
     '/menu/ful.svg', '{quiet,study}', 6000),
    (4, 'Baba ghanoush', 'Smoky aubergine with tahini',
     'باذنجان مشوي', 'Smoke and tahini',
     'باذنجان مشوي على الفحم مخلوط بالطحينة والليمون.',
     'Charcoal-roasted aubergine folded into tahini and lemon.',
     '/menu/baba-ghanoush.svg', '{friends,window}', 6500),
    (5, 'Lentil soup', 'Red lentils with cumin and lemon',
     'شوربة عدس', 'A warm start',
     'عدس أحمر ناعم بالكمون، يُقدَّم مع قطع ليمون.',
     'Silky red lentils with cumin, served with lemon wedges.',
     '/menu/lentil-soup.svg', '{quiet,study}', 7500),
    (6, 'Molokhia', 'Jute leaf stew with rice',
     'ملوخية', 'The green stew',
     'ملوخية مفرومة ناعم على مرقة دجاج، تُقدَّم مع الأرز.',
     'Finely chopped jute leaves in chicken broth, served over rice.',
     '/menu/molokhia.svg', '{family}', 10500),
    (7, 'Grilled kofta', 'Grilled beef kofta with rice and tahini',
     'كفتة مشوية', 'Off the grill',
     'لحم بقري مفروم بالبقدونس على الفحم، مع أرز وطحينة.',
     'Charcoal-grilled beef with parsley, rice and tahini.',
     '/menu/kofta.svg', '{family,friends}', 21000),
    (8, 'Shish tawook', 'Marinated chicken skewers',
     'شيش طاووق', 'Chicken skewers',
     'دجاج متبَّل بالزبادي والليمون، يُشوى حتى يكتسب لوناً ذهبياً.',
     'Yoghurt-and-lemon chicken skewers grilled until golden.',
     '/menu/tawook.svg', '{friends,family}', 18500),
    (9, 'Stuffed vine leaves', 'Vine leaves with herbed rice',
     'ورق عنب', 'Rolled by hand',
     'ورق عنب محشو بالأرز والأعشاب، يُلف يدوياً كل صباح.',
     'Vine leaves rolled by hand each morning around herbed rice.',
     '/menu/vine-leaves.svg', '{quiet,family}', 9000),
    (10, 'Hawawshi', 'Spiced minced beef in baladi bread',
     'حواوشي', 'Bread and beef',
     'لحم مفروم متبَّل داخل خبز بلدي، يُخبز حتى يصبح مقرمشاً.',
     'Spiced minced beef baked inside baladi bread until crisp.',
     '/menu/hawawshi.svg', '{friends}', 13000),
    (11, 'Baladi salad', 'Tomato, cucumber and fresh herbs',
     'سلطة بلدي', 'Cut fresh',
     'طماطم وخيار وبقدونس مقطعة باليد مع زيت وليمون.',
     'Hand-cut tomato, cucumber and parsley with oil and lemon.',
     '/menu/baladi-salad.svg', '{quiet,window,study}', 5000),
    (12, 'Om Ali', 'Warm pastry pudding with milk and nuts',
     'أم علي', 'The warm ending',
     'عجين مقرمش باللبن والمكسرات، يُخبز ويُقدَّم ساخناً.',
     'Crisp pastry baked in milk with nuts, served warm.',
     '/menu/om-ali.svg', '{family,friends}', 8500),
    (13, 'Basbousa', 'Semolina cake in syrup',
     'بسبوسة', 'Sweet and simple',
     'كيك سميد مسقي بالشربات مع جوز الهند.',
     'Semolina cake soaked in syrup with coconut.',
     '/menu/basbousa.svg', '{quiet,family}', 6500),
    (14, 'Hibiscus', 'Chilled karkade',
     'كركديه', 'Deep red and cold',
     'كركديه بارد منقوع ببطء، حلو قليلاً.',
     'Cold hibiscus steeped slowly, barely sweet.',
     '/menu/hibiscus.svg', '{window,friends}', 4500),
    (15, 'Mint tea', 'Black tea with fresh mint',
     'شاي بالنعناع', 'Always a good idea',
     'شاي أسود قوي مع نعناع طازج في كوب صغير.',
     'Strong black tea with fresh mint in a small glass.',
     '/menu/mint-tea.svg', '{quiet,study,window}', 3500)
) AS fixture(number, name, description, tagline_ar, tagline_en, story_ar, story_en, image_url, moods, price)
ON CONFLICT (id) DO NOTHING;

-- Cedar Grill: a second tenant with its own palette, tables and a different menu.
INSERT INTO menu_items (id, tenant_id, branch_id, name, description,
                        tagline_ar, tagline_en, story_ar, story_en,
                        image_url, mood_tags, price_piastres)
SELECT ('41000000-0000-4000-8000-' || lpad(number::text, 12, '0'))::uuid,
       '10000000-0000-4000-8000-000000000002', '21000000-0000-4000-8000-000000000002',
       name, description, tagline_ar, tagline_en, story_ar, story_en,
       image_url, moods::table_mood[], price
FROM (VALUES
    (1, 'Hummus beiruti', 'Chickpea dip with cumin and chilli',
     'حمص بيروتي', 'Beiruti hummus',
     'حمص مخفوق بالطحينة والكمون والفلفل الحار.',
     'Chickpeas whipped with tahini, cumin and chilli.',
     '/menu/hummus.svg', '{quiet,friends}', 6000),
    (2, 'Muhammara', 'Roasted pepper and walnut dip',
     'محمّرة', 'Pepper and walnut',
     'فلفل أحمر مشوي مع جوز ودبس رمان.',
     'Roasted red pepper with walnuts and pomegranate molasses.',
     '/menu/muhammara.svg', '{friends,window}', 7000),
    (3, 'Fattoush', 'Mixed salad with crisp bread',
     'فتوش', 'Crisp and green',
     'خضار مقطعة مع خبز مقرمش ودبس رمان.',
     'Chopped greens with crisp bread and pomegranate molasses.',
     '/menu/fattoush.svg', '{quiet,window,study}', 6500),
    (4, 'Tabbouleh', 'Parsley, bulgur and lemon',
     'تبولة', 'Mostly parsley',
     'بقدونس مفروم ناعم مع برغل وليمون.',
     'Finely chopped parsley with bulgur and lemon.',
     '/menu/tabbouleh.svg', '{quiet,study}', 6000),
    (5, 'Arayes', 'Grilled pita filled with spiced meat',
     'عرايس', 'Grilled pita',
     'خبز محشو باللحم المفروم، يُشوى حتى يقرمش.',
     'Pita stuffed with spiced meat and grilled until crisp.',
     '/menu/arayes.svg', '{friends,family}', 12000),
    (6, 'Kibbeh', 'Bulgur shells filled with minced beef',
     'كبة', 'Hand-shaped',
     'أقراص برغل محشوة باللحم والصنوبر، تُقلى طازجة.',
     'Bulgur shells filled with beef and pine nuts, fried to order.',
     '/menu/kibbeh.svg', '{family,friends}', 14000),
    (7, 'Cedar mixed grill', 'Kofta, chicken and lamb on charcoal',
     'مشاوي الأرز', 'The mixed grill',
     'كفتة ودجاج ولحم غنم على الفحم مع خضار مشوية.',
     'Kofta, chicken and lamb over charcoal with grilled vegetables.',
     '/menu/mixed-grill.svg', '{family,friends}', 26000),
    (8, 'Shish taouk', 'Yoghurt-marinated chicken skewers',
     'شيش طاووق', 'Chicken skewers',
     'دجاج متبَّل بالزبادي والليمون على الفحم.',
     'Yoghurt-and-lemon chicken skewers over charcoal.',
     '/menu/shish-taouk.svg', '{friends,family}', 19000),
    (9, 'Grilled halloumi', 'Halloumi with lemon and mint',
     'جبنة حلوم مشوية', 'Salty and warm',
     'حلوم مشوي مع ليمون ونعناع طازج.',
     'Grilled halloumi with lemon and fresh mint.',
     '/menu/halloumi.svg', '{quiet,window}', 8000),
    (10, 'Knafeh', 'Warm cheese pastry with syrup',
     'كنافة', 'Warm and sweet',
     'كنافة بالجبنة مسقية بالشربات، تُقدَّم ساخنة.',
     'Cheese knafeh soaked in syrup, served hot.',
     '/menu/knafeh.svg', '{family,friends,quiet}', 9000)
) AS fixture(number, name, description, tagline_ar, tagline_en, story_ar, story_en, image_url, moods, price)
ON CONFLICT (id) DO NOTHING;

COMMIT;
