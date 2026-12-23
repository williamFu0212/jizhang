// 帳目存在這支手機瀏覽器的 IndexedDB。每次寫入都是單一交易，不是全部成功就是完全沒動。
import { DEFAULT_CATEGORIES } from './ledger.js';

let db;

const request = req => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

export function open(onLost) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('jizhang', 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('tx', { keyPath: 'id' });
      d.createObjectStore('meta');
      const cats = d.createObjectStore('cat', { keyPath: 'id' });
      for (const c of DEFAULT_CATEGORIES) cats.add(c);
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      db = req.result;
      db.onversionchange = () => { db.close(); onLost(); };
      db.onclose = onLost;
      resolve();
    };
  });
}

export async function loadAll() {
  const t = db.transaction(['tx', 'cat', 'meta']);
  const [txs, cats, lastBackupAt, changedAt, theme, palette] = await Promise.all([
    request(t.objectStore('tx').getAll()),
    request(t.objectStore('cat').getAll()),
    request(t.objectStore('meta').get('lastBackupAt')),
    request(t.objectStore('meta').get('changedAt')),
    request(t.objectStore('meta').get('theme')),
    request(t.objectStore('meta').get('palette')),
  ]);
  return { txs, cats, lastBackupAt: lastBackupAt ?? 0, changedAt: changedAt ?? 0, theme: theme ?? 'light', palette: palette ?? 'jade' };
}

export function write({ putTx = [], delTx = [], putCat = [], meta = {} }) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(['tx', 'cat', 'meta'], 'readwrite', { durability: 'strict' });
    t.oncomplete = () => resolve();
    t.onabort = () => reject(t.error ?? new Error('寫入中斷'));
    for (const c of putCat) t.objectStore('cat').put(c);
    for (const x of putTx) t.objectStore('tx').put(x);
    for (const id of delTx) t.objectStore('tx').delete(id);
    for (const [k, v] of Object.entries(meta)) t.objectStore('meta').put(v, k);
  });
}
