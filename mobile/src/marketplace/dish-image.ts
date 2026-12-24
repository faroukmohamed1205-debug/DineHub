// Illustrative photos only. A venue-provided photo always takes priority.
const samples = new Map([
  ['Oriental Mixed Grill', '1781332146555-5507a0fc9bc9'],
  ['Lebanese Grill', '1781332146555-5507a0fc9bc9'],
  ['Grilled Shish Taouk & Koffta', '1755438538504-97119f066871'],
  ['Turkish Coffee', '1657549456486-0f2c3ddffdab'],
]);

function categoryPhoto(name: string) {
  if (/pizza/i.test(name)) return '1559183533-ee5f4826d3db';
  if (/burger/i.test(name)) return '1576488445525-4b6d70c53fb7';
  if (/ice cream/i.test(name)) return '1674991773078-12a3eab409b2';
  if (/soup/i.test(name)) return '1652088079703-38f4a8d6b981';
  if (/cappuccino|french coffee|nescafe/i.test(name)) return '1545582037-684568ded252';
  if (/fish|bouri|boulti|barbouni/i.test(name)) return '1783469567371-f1a384ea2edd';
  if (/^(?!.*fruit).*salad/i.test(name)) return '1762631882502-c16fa08c9e14';
  if (/chocolate fudge/i.test(name)) return '1554907253-5f1d721e3586';
  if (/mint tea|tea with mint/i.test(name)) return '1762341122368-08fb38c6fbb6';
  if (/orange juice/i.test(name)) return '1757955787582-1b1ea531e1b5';
  return undefined;
}

export function dishImage(name: string, url?: string | null) {
  if (url && !url.startsWith('/menu/')) return { uri: url, sample: false };
  const id = samples.get(name) ?? categoryPhoto(name);
  return id ? { uri: 'https://images.unsplash.com/photo-' + id + '?auto=format&fit=crop&w=888&h=480&q=78', sample: true }
    : { uri: url, sample: false };
}

const sections = new Map<string,string>([["Kobbebah","appetizers"],["Cheese Sambousek","appetizers"],["Meat Sambousek","appetizers"],["Wine Leaves","appetizers"],["Marinated Shrimps","appetizers"],["Oriental Salad","salads"],["Tahina","salads"],["Babaganoush","salads"],["Beetroot","salads"],["Hommos with Tahina","salads"],["Yogurt","salads"],["Mixed Garden Salad","salads"],["Greek Salad","salads"],["Greek Potatoes Salad","salads"],["Traditional Lebanese Mezzah","salads"],["Chicken Caesar Salad","salads"],["Egyptian Lentil Soup","soups"],["Tomato Cream Soup","soups"],["Minestrone Soup","soups"],["Cream of Mushroom Soup","soups"],["Seafood Creamy Soup","soups"],["Soup of the Day","soups"],["Pizza Vegetarian","pizza"],["Pizza Margherita","pizza"],["Pizza Quattro Formaggi","pizza"],["Pizza Marinara Seafood","pizza"],["Tuna Pizza","pizza"],["B.B.Q Pizza","pizza"],["Pepperoni Pizza","pizza"],["Melted Cheese Sandwich","sandwiches"],["Club Sandwich","sandwiches"],["Grilled Koffta Sandwich","sandwiches"],["Tornido Double Chicken Burgers","sandwiches"],["Cheesy Chicken Roll Sandwich","sandwiches"],["Steak & Burger Sandwich","sandwiches"],["Volcano Royal Double Burgers","sandwiches"],["Shish Taouk Sandwich","sandwiches"],["Super Crunchy Chicken Sandwich","sandwiches"],["Super Migga Seafood Sandwich","sandwiches"],["Seafood Tagine","main"],["Creamy Cheese Seafood","main"],["Grilled or Fried Shrimps","main"],["Fried or Grilled Fresh Calamari","main"],["Seafood Cacciatore","main"],["Grilled Beef Steak","main"],["Veal Escalope Milanese","main"],["Piccata Al Limone","main"],["Oriental Mixed Grill","main"],["Grilled Shish Taouk & Koffta","main"],["Chicken Cordon Bleu","main"],["Mexican Chicken Fajitas","main"],["Baked Cheesy Chicken","main"],["Grilled Chicken","main"],["Lebanese Grill","main"],["Paneer Chicken","main"],["Fish Fillet (2 pcs) – grilled or fried","fish"],["2 Fish (Bouri & Boulti) – grilled or fried","fish"],["Boulti Fish + Calamari","fish"],["Denis Fish – grilled or fried","fish"],["Bouri Fish + Calamari","fish"],["Grilled Mullet Fillet & Fried Calamari Grenobloise","fish"],["2 Barbouni Fish – fried","fish"],["Baked Lasagna","pasta"],["Napolitana","pasta"],["Bolognese","pasta"],["Carbonara","pasta"],["Alfredo","pasta"],["Marinara Seafood Spaghetti","pasta"],["Shrimps Florentine","pasta"],["Vegetables Tagine","pasta"],["White Rice / Vermicelli Rice","sides"],["Khalta Rice","sides"],["Bolognese Rice","sides"],["Jewel Seafood Rice","sides"],["French Fries","sides"],["Mixed Sautéed Vegetables","sides"],["Brielle","soft"],["Diet Sprite","soft"],["Sprite","soft"],["Fanta","soft"],["Coca-Cola (can)","soft"],["Cola Zero","soft"],["Schweppes Mandarin","soft"],["Schweppes Gold Pineapple","soft"],["Schweppes Gold Apple","soft"],["Red Bull","soft"],["Mineral Water (small)","water"],["Mineral Water (large)","water"],["Sparkling Water","water"],["Turkish Coffee","hot"],["French Coffee","hot"],["Lipton Tea","hot"],["Espresso Coffee","hot"],["Cappuccino","hot"],["Mint","hot"],["Anise (packet)","hot"],["Green Tea","hot"],["Hot Cider","hot"],["Hibiscus","hot"],["Flavored Tea","hot"],["Hot Chocolate","hot"],["Nescafe with Milk","hot"],["Black Coffee","hot"],["Cinnamon & Ginger","hot"],["Fresh Orange Juice","fresh-juice"],["Fresh Guava Juice","fresh-juice"],["Fresh Strawberry Juice","fresh-juice"],["Fresh Mango Juice","fresh-juice"],["Fresh Lemon Juice","fresh-juice"],["Fresh Lemon with Mint Juice","fresh-juice"],["Seasonal Fresh Juice","fresh-juice"],["Apple Mint","mocktails"],["Virgin Piña Colada","mocktails"],["Banana Orange","mocktails"],["Guava Cocktail","mocktails"],["Florida Cocktail","mocktails"],["Milk Shake Chocolate","milkshakes"],["Milk Shake Banana","milkshakes"],["Milk Shake Strawberry","milkshakes"],["Milk Shake Vanilla","milkshakes"],["Milk Shake Mango","milkshakes"],["Smoothie","milkshakes"],["Sun Shin","iced"],["Virgin Mojito","iced"],["Ice Tea","iced"],["Ice Coffee","iced"],["Ice Mocha","iced"],["Frapetchino","iced"],["Chocolate Glacé","iced"],["Om Ali","desserts"],["Oriental Rice Pudding with Nuts","desserts"],["Chocolate Fudge Cake","desserts"],["Cream Caramel","desserts"],["Cheesecake","desserts"],["Crêpe","desserts"],["Sliced Fresh Fruit Platter","desserts"],["Seasonal Fresh Fruit Salad","desserts"],["Coupe Jacke","desserts"],["Ice Cream (1 scoop)","desserts"]]);

export function foodSection(name: string) {
  return sections.get(name) ?? (/tea|coffee|mint/i.test(name) ? 'hot' :
    /lemon|juice/i.test(name) ? 'fresh-juice' : /salad|tabbouleh/i.test(name) ? 'salads' :
    /knafeh|cake/i.test(name) ? 'desserts' : /sandwich|arayes/i.test(name) ? 'sandwiches' : 'main');
}

// Local illustration for a missing or offline photo. No user text enters SVG.
export function illustration(name: string) {
  const section = foodSection(name);
  const seed = Array.from(name).reduce((a,b) => (a*31+b.charCodeAt(0)) >>> 0, 7);
  const colors = ['#163d36','#224556','#573b39','#483450','#735333','#233956'];
  const bg = colors[seed%colors.length];
  const accent = ['#cd4d31','#f3a32f','#6b963b','#b93656'][seed%4];
  const circle = (x:number,y:number,r:number,c:string) => '<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+c+'"/>';
  const repeat = (n:number, draw:(i:number)=>string) => Array.from({length:n},(_,i)=>draw(i)).join('');
  let art = circle(0,6,98,'#0004')+circle(0,0,98,'#fff5da')+circle(0,0,85,'#e7d8b3');
  if (['hot','iced','soft','water','milkshakes','fresh-juice','mocktails'].includes(section)) {
    const liquid = /water/i.test(name) ? '#80c9d3' : /coffee|chocolate|cola|espresso|mocha/i.test(name) ? '#643522' :
      /mango|orange|fanta/i.test(name) ? '#ffad1d' : /mint|lemon|apple/i.test(name) ? '#aed658' :
      /strawberry|hibiscus/i.test(name) ? '#e65268' : accent;
    art = section === 'hot' ? circle(0,0,89,'#ffffff36')+circle(0,0,82,'#efdabb')+
      '<rect x="44" y="-14" width="42" height="28" rx="13" fill="none" stroke="#fff5dd" stroke-width="10"/>'+
      circle(0,0,61,'#fff5dd')+circle(0,0,51,liquid)+
      '<path d="M0 27Q-54 -5 -24 -20Q-8 -25 0 -10Q12 -26 24 -20Q54 -5 0 27" fill="#fff2d3"/>' :
      '<ellipse cy="85" rx="78" ry="10" fill="#0003"/><path d="M-55 -63H55L40 81H-40Z" fill="#ddf3ff" stroke="white" stroke-width="4"/><path d="M-48 -40H48L36 75H-36Z" fill="'+liquid+'"/><path d="M-19 34L29 -91L63 -100" stroke="#fff0c9" stroke-width="7" fill="none"/>'+
      repeat(4,i=>'<rect x="'+(-35+i%2*36)+'" y="'+(-37+Math.floor(i/2)*37)+'" width="29" height="29" rx="6" fill="#fff6"/>')+
      circle(-47,-59,27,'#f8ca45')+circle(-47,-59,21,'#fff2a5');
  } else if (section==='pizza') {
    art += circle(0,0,81,'#ce7531')+circle(0,0,72,'#bc3923')+circle(0,0,67,'#ffce69')+
      repeat(9,i=>'<g transform="rotate('+i*40+')">'+circle(i%2?14:0,i%2?30:51,12,accent)+circle(-12,55,5,'#446d2a')+'</g>');
  } else if (section==='soups') {
    art+=circle(0,0,76,/tomato/i.test(name)?'#c64220':'#e5a653')+'<path d="M-51 12C-66 -54 40 -58 43 -3S-38 36 -24 -4Q-15 -26 9 -7" stroke="#fff1bd" stroke-width="6" fill="none"/>';
  } else if (section==='fish') {
    art+='<path d="M-78 -31L-42 -12Q30 -56 78 0Q30 56 -42 12L-78 31Z" fill="#b76a31"/><path d="M-26 -16l12 32M-5 -22l12 44M16 -19l12 38" stroke="#733c23" stroke-width="6"/>'+circle(51,-4,5,bg)+circle(-8,-54,19,'#ffe266');
  } else if (section==='sandwiches') {
    art+='<rect x="-62" y="14" width="124" height="34" rx="17" fill="#e89b42"/><rect x="-70" y="-8" width="140" height="30" rx="13" fill="#66361f"/><path d="M-68 -15H68L22 8Z" fill="#ffce41"/><path d="M-66 -14Q-55 -87 31 -58Q63 -50 66 -14Z" fill="#f5aa4d"/>'+repeat(5,i=>circle(-37+i*18,-37-i%2*9,3,'#ffedbc'));
  } else if (section==='desserts') {
    art+=repeat(4,i=>'<rect x="-48" y="'+(-34+i*19)+'" width="96" height="18" fill="'+(i%2?'#784330':'#fff9e4')+'"/>')+circle(0,-46,17,'#bf233d')+circle(15,-56,7,'#639547');
  } else if (section==='salads'||section==='sides'||section==='pasta'||section==='appetizers') {
    art+=repeat(32,i=>'<g transform="rotate('+((seed%90)+i*137)+')">'+circle(0,Math.sqrt(i)*11,15,[section==='salads'?'#628136':'#e2ac48','#fffad9',accent,'#99aa43'][i%4])+'</g>');
  } else {
    art+=repeat(3,i=>'<g transform="translate('+(-32+i*32)+' 0)"><path d="M0 -72V77" stroke="#844821" stroke-width="5"/>'+repeat(5,j=>'<rect x="-14" y="'+(-60+j*25)+'" width="28" height="23" rx="6" fill="'+(j===2?accent:i%2?'#854021':'#ca732f')+'"/><path d="M-8 '+(-56+j*25)+'l15 11" stroke="#60321b" stroke-width="3"/>')+'</g>');
  }
  return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="460" height="250" viewBox="0 0 460 250"><rect width="460" height="250" fill="'+bg+'"/><path d="M0 0L124 250H0ZM460 250L345 0H460Z" fill="#fff" opacity=".05"/><g transform="translate(230 125) rotate('+(seed%15-7)+')">'+art+'</g><g fill="#f4c45f"><circle cx="62" cy="60" r="12"/><circle cx="80" cy="78" r="6"/><circle cx="391" cy="185" r="11"/></g></svg>').replace(/['()]/g, c => '%' + c.charCodeAt(0).toString(16));
}
