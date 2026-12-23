'use strict';
// build.js 會依檔案內容填入版本號和清單。這裡只快取程式檔案，帳目存在 IndexedDB，不經過這裡。
const PREFIX = 'jizhang-';
const CACHE = PREFIX + '34ec41aca8be';
const root = new URL('./', self.registration.scope).href;
const files = new Set(["./","style.css","app.js","ledger.js","db.js","install.js","app.webmanifest","rosette.svg","waves.svg","numerals.woff2","icons/icon-180.png","icons/icon-192.png","icons/icon-512.png","icons/icon-maskable.png"].map(f => new URL(f, root).href));

async function store(cache, url) {
  // 公用 Wi-Fi 的登入頁或錯誤頁不能存成 App。
  const res = await fetch(url, { credentials: 'same-origin', cache: 'no-cache' });
  const html = (res.headers.get('Content-Type') || '').includes('text/html');
  if (!res.ok || res.redirected || res.type !== 'basic' || html !== (url === root)) throw new Error('無法儲存 ' + url);
  if (url === root && !(await res.clone().text()).includes('id="page"')) throw new Error('取得的不是記帳 App');
  await cache.put(url, res);
}

self.addEventListener('install', e => e.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await Promise.all([...files].map(url => store(cache, url)));
})()));

self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));

self.addEventListener('message', e => { if (e.data === 'activate') self.skipWaiting(); });

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  url.hash = '';
  const key = url.href === root + 'index.html' ? root : url.href;
  if (!files.has(key)) return;
  e.respondWith((async () => (await (await caches.open(CACHE)).match(key, { ignoreVary: true })) || fetch(e.request))());
});
