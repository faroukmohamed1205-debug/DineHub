// Illustrative photos only. A venue-provided photo always takes priority.
const samples = new Map([
  ['Oriental Mixed Grill', '1781332146555-5507a0fc9bc9'],
  ['Lebanese Grill', '1781332146555-5507a0fc9bc9'],
  ['Grilled Shish Taouk & Koffta', '1755438538504-97119f066871'],
  ['Turkish Coffee', '1657549456486-0f2c3ddffdab'],
]);

export function dishImage(name: string, url?: string | null) {
  if (url && !url.startsWith('/menu/')) return { uri: url, sample: false };
  const id = samples.get(name);
  return id ? { uri: 'https://images.unsplash.com/photo-' + id + '?auto=format&fit=crop&w=888&h=480&q=78', sample: true }
    : { uri: url, sample: false };
}
