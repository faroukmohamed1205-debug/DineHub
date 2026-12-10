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

-- Golden Jewel: the tenant the demo opens on. Dark green and gold, Cairo and Inter,
-- one grills house on the Ismailia corniche. Its dishes and prices are the
-- operator's own Golden Jewel menu, in piastres like every other price here.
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

INSERT INTO menu_items (id, tenant_id, branch_id, name, description,
                        tagline_ar, tagline_en, story_ar, story_en,
                        image_url, mood_tags, price_piastres)
SELECT ('42000000-0000-4000-8000-' || lpad(number::text, 12, '0'))::uuid,
       '10000000-0000-4000-8000-000000000003', '22000000-0000-4000-8000-000000000003',
       name, description, tagline_ar, tagline_en, story_ar, story_en,
       image_url, moods::table_mood[], price
FROM (VALUES
    (1, 'Oriental mixed grill', 'Kofta, shish tawook and kebab over charcoal',
     'مشاوي مشكلة', 'The mixed grill',
     'كفتة وشيش طاووق وكباب على الفحم، تُقدَّم مع أرز خلطة وخضار مشوية.',
     'Kofta, shish tawook and kebab over charcoal with khalta rice and grilled vegetables.',
     '/menu/golden-jewel-mixed-grill.svg', '{family,friends}', 38000),
    (2, 'Grilled shish taouk and kofta', 'Chicken skewers and beef kofta with tahina',
     'شيش طاووق وكفتة', 'Chicken and kofta',
     'دجاج متبَّل بالزبادي والليمون بجانب كفتة لحم بقري طازجة، مع طحينة.',
     'Yoghurt-and-lemon chicken beside fresh beef kofta, served with tahina.',
     '/menu/golden-jewel-taouk-kofta.svg', '{friends,family}', 30500),
    (3, 'Grilled chicken', 'Half a charcoal chicken with garlic sauce',
     'فراخ مشوية', 'Off the charcoal',
     'نصف فرخة متبَّلة تُشوى على الفحم ببطء، مع صوص توم وخبز بلدي.',
     'Half a chicken marinated and grilled slowly over charcoal, with garlic sauce and baladi bread.',
     '/menu/golden-jewel-grilled-chicken.svg', '{family,quiet}', 30700),
    (4, 'Lebanese grill', 'A tray of Lebanese-style grills for sharing',
     'مشاوي لبناني', 'For the table',
     'صينية مشاوي لبناني بالكفتة والشيش والكباب، تكفي شخصين.',
     'A Lebanese grill tray of kofta, shish and kebab, enough for two.',
     '/menu/golden-jewel-lebanese-grill.svg', '{family,friends}', 46000),
    (5, 'Grilled beef steak', 'Charcoal steak with pepper sauce',
     'ستيك مشوي', 'Charcoal steak',
     'ستيك بقري سميك على الفحم مع صوص فلفل وبطاطس مشوية.',
     'A thick beef steak over charcoal with pepper sauce and grilled potatoes.',
     '/menu/golden-jewel-steak.svg', '{friends,window}', 36500),
    (6, 'Grilled kofta sandwich', 'Kofta in baladi bread with tahina',
     'ساندوتش كفتة', 'Kofta in bread',
     'كفتة مشوية داخل خبز بلدي مع طحينة وسلطة وليمون.',
     'Charcoal kofta in baladi bread with tahina, salad and lemon.',
     '/menu/golden-jewel-kofta-sandwich.svg', '{friends}', 16500),
    (7, 'Shish taouk sandwich', 'Chicken skewer in baladi bread',
     'ساندوتش شيش طاووق', 'Chicken in bread',
     'شيش طاووق متبَّل داخل خبز بلدي مع صوص توم ومخلل.',
     'Marinated chicken skewer in baladi bread with garlic sauce and pickles.',
     '/menu/golden-jewel-taouk-sandwich.svg', '{friends,quiet}', 16500),
    (8, 'Kobbebah', 'Fried bulgur shells filled with beef',
     'كبة مقلية', 'Crisp and filled',
     'أقراص برغل محشوة باللحم المفروم والصنوبر، تُقلى طازجة عند الطلب.',
     'Bulgur shells filled with minced beef and pine nuts, fried to order.',
     '/menu/golden-jewel-kobbebah.svg', '{family,friends}', 11000),
    (9, 'Wine leaves', 'Vine leaves rolled with herbed rice',
     'ورق عنب', 'Rolled by hand',
     'ورق عنب يُلف يدوياً حول أرز بالأعشاب وزيت زيتون.',
     'Vine leaves rolled by hand around herbed rice and olive oil.',
     '/menu/golden-jewel-wine-leaves.svg', '{quiet,family}', 8000),
    (10, 'Oriental salad', 'Tomato, cucumber, onion and parsley',
     'سلطة شرقية', 'Cut fresh',
     'طماطم وخيار وبصل وبقدونس مقطعة باليد مع زيت وليمون.',
     'Hand-cut tomato, cucumber, onion and parsley with oil and lemon.',
     '/menu/golden-jewel-oriental-salad.svg', '{quiet,window,study}', 3000),
    (11, 'Tahina', 'Sesame dip with lemon and parsley',
     'طحينة', 'Sesame and lemon',
     'طحينة مخفوقة بالليمون والبقدونس، تُقدَّم مع الخبز.',
     'Sesame paste whipped with lemon and parsley, served with bread.',
     '/menu/golden-jewel-tahina.svg', '{quiet,study}', 3000),
    (12, 'Babaganoush', 'Smoked aubergine with tahina',
     'بابا غنوج', 'Smoke and sesame',
     'باذنجان مشوي على الفحم مخلوط بالطحينة والليمون.',
     'Charcoal-roasted aubergine folded into tahina and lemon.',
     '/menu/golden-jewel-babaganoush.svg', '{friends,window}', 3000),
    (13, 'Hommos with tahina', 'Chickpea dip with cumin',
     'حمص بالطحينة', 'Creamy chickpeas',
     'حمص مخفوق بالطحينة والكمون وزيت زيتون.',
     'Chickpeas whipped with tahina, cumin and olive oil.',
     '/menu/golden-jewel-hommos.svg', '{quiet,study}', 3000),
    (14, 'Khalta rice', 'Rice with vermicelli and toasted nuts',
     'أرز خلطة', 'The house rice',
     'أرز بالشعرية والمكسرات المحمصة، يُقدَّم مع المشاوي.',
     'Rice with vermicelli and toasted nuts, served beside the grills.',
     '/menu/golden-jewel-khalta-rice.svg', '{family,quiet}', 6500),
    (15, 'Mixed sautéed vegetables', 'Seasonal vegetables in olive oil',
     'خضار سوتيه', 'Light and green',
     'خضار الموسم سوتيه في زيت زيتون مع ثوم وليمون.',
     'Seasonal vegetables sautéed in olive oil with garlic and lemon.',
     '/menu/golden-jewel-sauteed-vegetables.svg', '{quiet,study,window}', 5000),
    (16, 'Om Ali', 'Warm pastry pudding with milk and nuts',
     'أم علي', 'The warm ending',
     'عجين مقرمش باللبن والمكسرات، يُخبز ويُقدَّم ساخناً.',
     'Crisp pastry baked in milk with nuts, served warm.',
     '/menu/golden-jewel-om-ali.svg', '{family,friends}', 8500),
    (17, 'Cheesecake', 'Baked cheesecake with berry sauce',
     'تشيز كيك', 'Baked and cold',
     'تشيز كيك مخبوز مع صوص التوت الطازج.',
     'Baked cheesecake with fresh berry sauce.',
     '/menu/golden-jewel-cheesecake.svg', '{quiet,window}', 11000),
    (18, 'Fresh mango juice', 'Pressed mango with no added sugar',
     'عصير مانجو', 'Pressed to order',
     'مانجو طازجة تُعصر عند الطلب بدون سكر مضاف.',
     'Fresh mango pressed to order, with no added sugar.',
     '/menu/golden-jewel-mango-juice.svg', '{friends,window}', 8000),
    (19, 'Mint', 'Black tea with fresh mint',
     'شاي بالنعناع', 'Always a good idea',
     'شاي أسود قوي مع نعناع طازج في كوب صغير.',
     'Strong black tea with fresh mint in a small glass.',
     '/menu/golden-jewel-mint.svg', '{quiet,study,window}', 2500)
) AS fixture(number, name, description, tagline_ar, tagline_en, story_ar, story_en, image_url, moods, price)
ON CONFLICT (id) DO NOTHING;

COMMIT;
