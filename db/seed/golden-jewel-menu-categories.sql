-- Golden Jewel's menu sections, in the order the hotel prints them.
--
-- The source (Jewel_Menu.pdf, 21 pages, transcribed by the operator) gives every
-- section an Arabic name, an English name, the part of the menu it belongs to
-- (food, drinks, dessert) and the page it came from. All three are kept: the guest
-- app needs the order and the section to build its tabs, and the page is what
-- someone checking a price against the PDF wants first.
--
-- Sections are upserted on (tenant_id, branch_id, slug) so re-running the seed
-- renames or reorders a section instead of failing on the unique key.
INSERT INTO menu_categories (tenant_id, branch_id, slug, name_ar, name_en, section, sort_order, pdf_page)
VALUES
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
ON CONFLICT (tenant_id, branch_id, slug) DO UPDATE SET
    name_ar = EXCLUDED.name_ar,
    name_en = EXCLUDED.name_en,
    section = EXCLUDED.section,
    sort_order = EXCLUDED.sort_order,
    pdf_page = EXCLUDED.pdf_page;
