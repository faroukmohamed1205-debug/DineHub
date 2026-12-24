import { test, equal } from './harness';
import { dishImage } from '../dish-image';
test('use labeled samples only for matching dishes without a real photo', () => {
  equal(dishImage('Turkish Coffee').sample, true, 'coffee');
  equal(dishImage('Turkish Coffee', 'https://example.org/own.jpg').sample, false, 'venue wins');
  equal(dishImage('Tea').uri, undefined, 'no unrelated photo');
});

import { illustration, foodSection } from '../dish-image';
import { brandLogo, switchScheme } from '../brand';
import { assetUrl } from '../asset-url';

test('all 139 Golden Jewel menu entries render an offline illustration', () => {
  const names = ["Kobbebah","Cheese Sambousek","Meat Sambousek","Wine Leaves","Marinated Shrimps","Oriental Salad","Tahina","Babaganoush","Beetroot","Hommos with Tahina","Yogurt","Mixed Garden Salad","Greek Salad","Greek Potatoes Salad","Traditional Lebanese Mezzah","Chicken Caesar Salad","Egyptian Lentil Soup","Tomato Cream Soup","Minestrone Soup","Cream of Mushroom Soup","Seafood Creamy Soup","Soup of the Day","Pizza Vegetarian","Pizza Margherita","Pizza Quattro Formaggi","Pizza Marinara Seafood","Tuna Pizza","B.B.Q Pizza","Pepperoni Pizza","Melted Cheese Sandwich","Club Sandwich","Grilled Koffta Sandwich","Tornido Double Chicken Burgers","Cheesy Chicken Roll Sandwich","Steak & Burger Sandwich","Volcano Royal Double Burgers","Shish Taouk Sandwich","Super Crunchy Chicken Sandwich","Super Migga Seafood Sandwich","Seafood Tagine","Creamy Cheese Seafood","Grilled or Fried Shrimps","Fried or Grilled Fresh Calamari","Seafood Cacciatore","Grilled Beef Steak","Veal Escalope Milanese","Piccata Al Limone","Oriental Mixed Grill","Grilled Shish Taouk & Koffta","Chicken Cordon Bleu","Mexican Chicken Fajitas","Baked Cheesy Chicken","Grilled Chicken","Lebanese Grill","Paneer Chicken","Fish Fillet (2 pcs) – grilled or fried","2 Fish (Bouri & Boulti) – grilled or fried","Boulti Fish + Calamari","Denis Fish – grilled or fried","Bouri Fish + Calamari","Grilled Mullet Fillet & Fried Calamari Grenobloise","2 Barbouni Fish – fried","Baked Lasagna","Napolitana","Bolognese","Carbonara","Alfredo","Marinara Seafood Spaghetti","Shrimps Florentine","Vegetables Tagine","White Rice / Vermicelli Rice","Khalta Rice","Bolognese Rice","Jewel Seafood Rice","French Fries","Mixed Sautéed Vegetables","Brielle","Diet Sprite","Sprite","Fanta","Coca-Cola (can)","Cola Zero","Schweppes Mandarin","Schweppes Gold Pineapple","Schweppes Gold Apple","Red Bull","Mineral Water (small)","Mineral Water (large)","Sparkling Water","Turkish Coffee","French Coffee","Lipton Tea","Espresso Coffee","Cappuccino","Mint","Anise (packet)","Green Tea","Hot Cider","Hibiscus","Flavored Tea","Hot Chocolate","Nescafe with Milk","Black Coffee","Cinnamon & Ginger","Fresh Orange Juice","Fresh Guava Juice","Fresh Strawberry Juice","Fresh Mango Juice","Fresh Lemon Juice","Fresh Lemon with Mint Juice","Seasonal Fresh Juice","Apple Mint","Virgin Piña Colada","Banana Orange","Guava Cocktail","Florida Cocktail","Milk Shake Chocolate","Milk Shake Banana","Milk Shake Strawberry","Milk Shake Vanilla","Milk Shake Mango","Smoothie","Sun Shin","Virgin Mojito","Ice Tea","Ice Coffee","Ice Mocha","Frapetchino","Chocolate Glacé","Om Ali","Oriental Rice Pudding with Nuts","Chocolate Fudge Cake","Cream Caramel","Cheesecake","Crêpe","Sliced Fresh Fruit Platter","Seasonal Fresh Fruit Salad","Coupe Jacke","Ice Cream (1 scoop)"];
  equal(names.length, 139, 'catalog size');
  equal(new Set(names.map(foodSection)).size, 17, 'all categories');
  for (const name of [...names, 'Mint tea', 'New special']) {
    equal(/[()']/.test(illustration(name)), false, 'CSS-safe image');
    equal(decodeURIComponent(illustration(name)).includes('width="460" height="250"'), true, 'intrinsic size');
    equal(decodeURIComponent(illustration(name)).endsWith('</svg>'), true, name);
  }
});
test('demo logos resolve, custom branding wins, and dark mode is reversible', () => {
  const marks = ['golden-jewel','canal-cafe','cedar-grill','nile-table'].map(slug =>
    assetUrl(brandLogo(slug,'https://demo.invalid/logo') ?? '', 'https://example.org'));
  equal(marks.every(path => path?.startsWith('/brands/')), true, 'bundled logos');
  equal(brandLogo('golden-jewel', 'http://api:3000/assets/golden-jewel.svg'), marks[0], 'internal host');
  equal(marks.every(Boolean), true, 'valid paths');
  equal(new Set(marks).size, 4, 'distinct logos');
  equal(brandLogo('canal-cafe','https://example.org/real.jpg'),'https://example.org/real.jpg','real logo');
  equal(switchScheme(false), 'dark','night');
  equal(switchScheme(true), 'light','day');
});
