// Run against the isolated --marketplace demo on a local CI runner with Chrome.
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
const origin = 'http://localhost:3100';
async function get(path, init) {
  const r = await fetch(origin + '/api/dinehub/' + path, init);
  assert.equal(r.status < 300, true, path + ' HTTP ' + r.status);
  return r.json();
}
const {items} = await get('directory/restaurants?pageSize=100&page=1');
assert.deepEqual(items.map(v => v.slug).sort(), ['canal-cafe','cedar-grill','golden-jewel','nile-table']);
for (const {slug, restaurantId, branchId} of items) {
  const prefix = 'r/' + slug + '/';
  const branches = await get(prefix + 'restaurants/' + restaurantId + '/branches');
  assert(branches.items.some(b => b.id === branchId), slug);
  const session = await get(prefix + 'dev/sessions', {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({branchId,role:'manager'})
  });
  assert.equal(session.principal.branchId, branchId);
  const logo = await fetch(origin + '/brands/' + slug + '.svg');
  assert.match(logo.headers.get('content-type') ?? '', /image\/svg/);
  console.log('Verified branch, staff session and logo for', slug);
}
const tabs = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const socket = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
await new Promise((resolve,reject) => {socket.onopen = resolve; socket.onerror = reject;});
let seq = 0;
function send(method, params) {
  return new Promise((resolve,reject) => {
    const id = ++seq;
    const timer = setTimeout(() => reject(Error(method + ' timed out')), 15000);
    socket.onmessage = e => {
      const msg = JSON.parse(e.data);
      if (msg.id !== id) return;
      clearTimeout(timer);
      if (msg.error) reject(Error(msg.error.message));
      else resolve(msg.result);
    };
    socket.send(JSON.stringify({method, params, id}));
  });
}
async function until(expression) {
  for (let i=0; i<120; i++) {
    await sleep(500);
    const out = await send('Runtime.evaluate', {expression,returnByValue:true});
    if (out.result?.value) return;
  }
  const diag = await send('Runtime.evaluate', {expression:`JSON.stringify({path:location.pathname,title:document.title,
    counts:[...document.querySelectorAll('select')].map(s=>s.options.length),
    menu:document.querySelectorAll('img.menu-photo').length,
    loaded:[...document.querySelectorAll('img.menu-photo')].filter(i=>i.naturalWidth>0).length,
    api:performance.getEntriesByType('resource').filter(r=>r.name.includes('/api/dinehub/')).map(r=>[new URL(r.name).pathname,r.responseStatus])})`, returnByValue:true});
  console.error(diag.result?.value);
  throw Error('Timed out waiting for ' + expression);
}
try {
  await send('Page.enable',{});
  await send('Page.bringToFront',{});
  await send('Page.navigate', {url:origin+'/staff'});
  await until("document.querySelector('form select')?.options.length === 4");
  await send('Runtime.evaluate', {expression:"{const s = document.querySelector('form select'); s.value='venue:canal-cafe'; s.dispatchEvent(new Event('change',{bubbles:true}));}"});
  await until("location.pathname === '/r/canal-cafe/staff' && document.querySelectorAll('form select')[1]?.value === '23000000-0000-4000-8000-000000000004' && document.querySelector('main img')?.naturalWidth > 0");
  await send('Network.enable',{});
  await send('Network.setBlockedURLs',{urls:['*images.unsplash.com*','*/menu/*.svg']});
  await send('Page.navigate',{url:origin+'/'});
  await until("document.querySelectorAll('li img.menu-photo').length === 139 && [...document.querySelectorAll('li img.menu-photo')].every(i => i.naturalWidth > 0 && i.offsetHeight > 0)");
  console.log('Chrome verified restaurant switch and 139 offline menu illustrations');
} finally { socket.close(); }
