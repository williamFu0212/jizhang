// 記帳規則：金額、日期、統計、備份。不碰畫面與儲存，可直接用 Node 測試。

export const MAX_AMOUNT = 999_999_999;
export const MAX_NOTE = 100;
export const MAX_NAME = 8;
export const BACKUP_VERSION = 1;
export const REMIND_AFTER_DAYS = 7;
const DAY = 86_400_000;

const seed = (type, rows) => rows.map(([id, emoji, name], order) =>
  ({ id, type, name, emoji, order, archived: false, updatedAt: 0 }));

// 預設類別用固定編號，換手機還原時才不會出現兩個「午餐」。
export const DEFAULT_CATEGORIES = [
  ...seed('expense', [
    ['breakfast', '🍳', '早餐'], ['lunch', '🍱', '午餐'], ['dinner', '🍲', '晚餐'], ['drinks', '🧋', '飲料點心'],
    ['transport', '🚌', '交通'], ['daily', '🧻', '日用品'], ['shopping', '🛍️', '購物'], ['fun', '🎬', '娛樂'],
    ['home', '🏠', '居家房租'], ['health', '💊', '醫療'], ['study', '📚', '學習'], ['other-out', '📦', '其他'],
  ]),
  ...seed('income', [
    ['salary', '💼', '薪水'], ['allowance', '👛', '零用錢'], ['bonus', '🧧', '獎金紅包'], ['other-in', '📦', '其他'],
  ]),
];

/* ---------- 日期 ---------- */

const pad = n => String(n).padStart(2, '0');

export function toDateKey(d = new Date()) {
  return `${String(d.getFullYear()).padStart(4, '0')}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function isDateKey(s) {
  if (typeof s !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m || +m[1] < 1900) return false;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return toDateKey(d) === s;
}

export function shiftDay(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  return toDateKey(new Date(y, m - 1, d + n));
}

export function shiftMonth(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  return toDateKey(new Date(y, m - 1 + n, 1)).slice(0, 7);
}

export function monthRange(ym) {
  const [y, m] = ym.split('-').map(Number);
  return { from: `${ym}-01`, to: toDateKey(new Date(y, m, 0)) };
}

// 整月計算，包含這個月。12 月選 3 個月就是 10/1 到 12/31。
export function periodRange(months, today) {
  const now = today.slice(0, 7);
  return { from: monthRange(shiftMonth(now, 1 - months)).from, to: monthRange(now).to };
}

/* ---------- 統計 ---------- */

export const between = (txs, { from, to }) => txs.filter(t => t.date >= from && t.date <= to);

export function totals(txs) {
  let income = 0, expense = 0;
  for (const t of txs) t.type === 'income' ? income += t.amount : expense += t.amount;
  return { income, expense, balance: income - expense };
}

export function byCategory(txs, type) {
  const rows = new Map();
  let total = 0;
  for (const t of txs) {
    if (t.type !== type) continue;
    const row = rows.get(t.categoryId) ?? { categoryId: t.categoryId, amount: 0, count: 0 };
    row.amount += t.amount;
    row.count += 1;
    total += t.amount;
    rows.set(t.categoryId, row);
  }
  return [...rows.values()]
    .map(r => ({ ...r, share: r.amount / total }))
    .sort((a, b) => b.amount - a.amount || (a.categoryId < b.categoryId ? -1 : 1));
}

const newestFirst = (a, b) =>
  a.date !== b.date ? (a.date < b.date ? 1 : -1) : b.createdAt - a.createdAt;

export function groupByDay(txs) {
  const days = [];
  for (const t of [...txs].sort(newestFirst)) {
    if (days.at(-1)?.date !== t.date) days.push({ date: t.date, items: [] });
    days.at(-1).items.push(t);
  }
  return days;
}

/* ---------- 輸入 ---------- */

export function pressKey(text, key) {
  if (key === 'back') return text.slice(0, -1);
  if (key === 'clear') return '';
  const next = (text + key).replace(/^0+/, '');
  return Number(next) > MAX_AMOUNT ? text : next;
}

export const cleanText = (s, max) => [...String(s).replace(/\s+/g, ' ').trim()].slice(0, max).join('');

/* ---------- 備份 ---------- */

const isInt = (n, min, max = Number.MAX_SAFE_INTEGER) => Number.isInteger(n) && n >= min && n <= max;
const isText = (s, min, max) => typeof s === 'string' && [...s].length >= min && [...s].length <= max;
const isType = t => t === 'expense' || t === 'income';

const validCategory = c => c && typeof c === 'object' && isText(c.id, 1, 64) && isType(c.type) &&
  isText(c.name, 1, MAX_NAME) && isText(c.emoji, 1, 16) && isInt(c.order, 0) &&
  typeof c.archived === 'boolean' && isInt(c.updatedAt, 0);

const validTx = t => t && typeof t === 'object' && isText(t.id, 1, 64) && isType(t.type) &&
  isInt(t.amount, 1, MAX_AMOUNT) && isText(t.categoryId, 1, 64) && isDateKey(t.date) &&
  isText(t.note, 0, MAX_NOTE) && isInt(t.createdAt, 0) && isInt(t.updatedAt, 0);

const pick = (o, keys) => Object.fromEntries(keys.map(k => [k, o[k]]));
const CATEGORY_KEYS = ['id', 'type', 'name', 'emoji', 'order', 'archived', 'updatedAt'];
const TX_KEYS = ['id', 'type', 'amount', 'categoryId', 'date', 'note', 'createdAt', 'updatedAt'];

export function buildBackup(txs, cats, now = Date.now()) {
  return JSON.stringify({
    app: 'jizhang', version: BACKUP_VERSION, exportedAt: new Date(now).toISOString(),
    categories: cats.map(c => pick(c, CATEGORY_KEYS)),
    transactions: txs.map(t => pick(t, TX_KEYS)),
  }, null, 1);
}

// 任何一筆有問題就整份拒絕，不留下匯入一半的帳。
export function parseBackup(text, now = Date.now()) {
  let data;
  try { data = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw new Error('這不是記帳備份檔，或檔案不完整。'); }
  if (data?.app !== 'jizhang' || !Array.isArray(data.categories) || !Array.isArray(data.transactions)) {
    throw new Error('這不是記帳備份檔。');
  }
  if (data.version !== BACKUP_VERSION) throw new Error('這份備份來自其他版本，請先更新 App 再還原。');
  // 修改時間若在未來（手機時鐘錯過或檔案被改過），以現在為準，免得永遠蓋過之後的修改。
  const past = o => ({ ...o, updatedAt: Math.min(o.updatedAt, now), ...('createdAt' in o && { createdAt: Math.min(o.createdAt, now) }) });
  const cats = new Map();
  data.categories.forEach((c, i) => {
    if (!validCategory(c) || cats.has(c.id)) throw new Error(`備份檔的第 ${i + 1} 個類別有問題，沒有匯入任何資料。`);
    cats.set(c.id, past(pick(c, CATEGORY_KEYS)));
  });
  const txs = new Map();
  data.transactions.forEach((t, i) => {
    if (!validTx(t) || txs.has(t.id) || cats.get(t.categoryId)?.type !== t.type) {
      throw new Error(`備份檔的第 ${i + 1} 筆帳有問題，沒有匯入任何資料。`);
    }
    txs.set(t.id, past(pick(t, TX_KEYS)));
  });
  return { cats: [...cats.values()], txs: [...txs.values()], exportedAt: data.exportedAt };
}

const same = (a, b, keys) => keys.every(k => a[k] === b[k]);

// 用編號合併。內容不同時保留最後修改的版本，不刪除手機上的任何帳。
export function planMerge(current, backup) {
  const plan = { putCat: [], putTx: [], added: 0, updated: 0, unchanged: 0, kept: 0 };
  const cats = new Map(current.cats.map(c => [c.id, c]));
  for (const c of backup.cats) {
    const mine = cats.get(c.id);
    if (mine && mine.type !== c.type) throw new Error(`類別「${c.name}」和手機上的收支類型不同，沒有匯入任何資料。`);
    if (!mine || c.updatedAt > mine.updatedAt) plan.putCat.push(c);
  }
  const txs = new Map(current.txs.map(t => [t.id, t]));
  for (const t of backup.txs) {
    const mine = txs.get(t.id);
    if (!mine) { plan.added++; plan.putTx.push(t); }
    else if (same(mine, t, TX_KEYS)) plan.unchanged++;
    else if (t.updatedAt > mine.updatedAt) { plan.updated++; plan.putTx.push(t); }
    else plan.kept++;
  }
  return plan;
}

// 有新的變動，而且距離上次備份（或第一筆帳）滿 7 天才提醒。
export function needsBackup(txs, { lastBackupAt = 0, changedAt = 0 }, now = Date.now()) {
  if (!txs.length) return false;
  const since = lastBackupAt || Math.min(...txs.map(t => t.createdAt));
  return changedAt > lastBackupAt && now - since >= REMIND_AFTER_DAYS * DAY;
}
