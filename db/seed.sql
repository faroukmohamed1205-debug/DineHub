BEGIN;

INSERT INTO restaurants (id, name)
VALUES ('10000000-0000-4000-8000-000000000001', 'Nile Table')
ON CONFLICT (id) DO NOTHING;

INSERT INTO branches (id, restaurant_id, name, address, deposit_piastres)
VALUES (
    '20000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',
    'Zamalek', 'Zamalek, Cairo, Egypt', 5000
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO tables (id, branch_id, label, capacity, mood)
SELECT ('30000000-0000-4000-8000-' || lpad(number::text, 12, '0'))::uuid,
       '20000000-0000-4000-8000-000000000001', 'T' || lpad(number::text, 2, '0'),
       capacity, mood::table_mood
FROM (VALUES
    (1, 2, 'quiet'), (2, 4, 'quiet'),
    (3, 4, 'family'), (4, 8, 'family'),
    (5, 4, 'friends'), (6, 6, 'friends'),
    (7, 2, 'window'), (8, 4, 'window'),
    (9, 2, 'study'), (10, 4, 'study')
) AS fixture(number, capacity, mood)
ON CONFLICT (id) DO NOTHING;

INSERT INTO menu_items (id, branch_id, name, description, price_piastres)
SELECT ('40000000-0000-4000-8000-' || lpad(number::text, 12, '0'))::uuid,
       '20000000-0000-4000-8000-000000000001', name, description, price
FROM (VALUES
    (1, 'Koshari', 'Lentils, rice, pasta and tomato sauce', 9500),
    (2, 'Taameya', 'Egyptian fava bean fritters', 5500),
    (3, 'Ful medames', 'Slow-cooked fava beans with lemon', 6000),
    (4, 'Baba ghanoush', 'Smoky aubergine with tahini', 6500),
    (5, 'Lentil soup', 'Red lentils with cumin and lemon', 7500),
    (6, 'Molokhia', 'Jute leaf stew with rice', 10500),
    (7, 'Grilled kofta', 'Grilled beef kofta with rice and tahini', 21000),
    (8, 'Shish tawook', 'Marinated chicken skewers', 18500),
    (9, 'Stuffed vine leaves', 'Vine leaves with herbed rice', 9000),
    (10, 'Hawawshi', 'Spiced minced beef in baladi bread', 13000),
    (11, 'Baladi salad', 'Tomato, cucumber and fresh herbs', 5000),
    (12, 'Om Ali', 'Warm pastry pudding with milk and nuts', 8500),
    (13, 'Basbousa', 'Semolina cake in syrup', 6500),
    (14, 'Hibiscus', 'Chilled karkade', 4500),
    (15, 'Mint tea', 'Black tea with fresh mint', 3500)
) AS fixture(number, name, description, price)
ON CONFLICT (id) DO NOTHING;

COMMIT;
