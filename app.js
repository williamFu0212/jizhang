import * as L from './ledger.js';
import * as db from './db.js';
import { install, startInstall } from './install.js';

/* ---------- 小工具 ---------- */

// 一律用文字節點放入使用者內容，備註或備份檔裡的 HTML 不會被執行。
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false));
  return el;
}

const $ = id => document.getElementById(id);
const fmt = n => (n < 0 ? '−' : '') + Math.abs(n).toLocaleString('en-US');
const signed = t => (t.type === 'income' ? '+' : '−') + fmt(t.amount);
const word = type => type === 'income' ? '收入' : '支出';
const WEEK = '日一二三四五六';

function dayLabel(key) {
  const [y, m, d] = key.split('-').map(Number);
  const text = `${m}月${d}日 週${WEEK[new Date(y, m - 1, d).getDay()]}`;
  const today = L.toDateKey();
  if (key === today) return `今天 ${text}`;
  if (key === L.shiftDay(today, -1)) return `昨天 ${text}`;
  return text;
}
const slash = key => key.split('-').map(Number).join('/');
const percent = s => s > 0 && s < 0.01 ? '不到 1%' : `${Math.round(s * 100)}%`;

// 數字很長時縮小字級，避免折行。
const fit = n => { const len = fmt(n).length; return len <= 7 ? 'fit-l' : len <= 9 ? 'fit-m' : len <= 11 ? 'fit-s' : 'fit-xs'; };
const coin = emoji => h('span', { class: 'coin', 'aria-hidden': 'true' }, emoji);

const ICONS = {
  list: 'M5 6h14M5 12h14M5 18h9', stats: 'M6 19v-7M12 19V5M18 19v-10', plus: 'M12 5v14M5 12h14',
  prev: 'M14.5 6 8.5 12l6 6', next: 'm9.5 6 6 6-6 6', up: 'm6 14.5 6-6 6 6', down: 'm6 9.5 6 6 6-6', close: 'm6 6 12 12M18 6 6 18',
  back: 'M9 6h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-6-6zM11.500 9.500l5 5M16.500 9.500l-5 5',
  gear: 'M4 8h9M17 8h3M4 16h3M11 16h9M15 5.800a2.200 2.200 0 1 0 0 4.400 2.200 2.200 0 0 0 0-4.400M9 13.800a2.200 2.200 0 1 0 0 4.400 2.200 2.200 0 0 0 0-4.400',
};
function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', ICONS[name]);
  svg.append(p);
  return svg;
}

/* ---------- 狀態 ---------- */

const state = {
  txs: [], cats: [], lastBackupAt: 0, changedAt: 0, theme: 'light', palette: 'jade',
  tab: 'list', month: L.toDateKey().slice(0, 7), months: 1, type: 'expense', today: L.toDateKey(),
};
const catOf = id => state.cats.find(c => c.id === id) ?? { id, name: '未知類別', emoji: '❔', archived: true };
const activeCats = type => state.cats.filter(c => c.type === type && !c.archived)
  .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));

// 先寫進資料庫，成功後才更新畫面。寫入失敗時回傳 false，輸入內容會留在原處。
let revision = 0;
async function save(change) {
  const meta = change.meta ?? { changedAt: Date.now() };
  try { await db.write({ ...change, meta }); } catch (err) {
    console.error(err);
    toast(err?.name === 'QuotaExceededError' ? '沒有存成功，手機空間不足。' : '沒有存成功，請關閉 App 重開後再試。');
    return false;
  }
  revision++;
  apply(state.txs, change.putTx, change.delTx);
  apply(state.cats, change.putCat);
  Object.assign(state, meta);
  render();
  return true;
}
function apply(list, put = [], del = []) {
  const incoming = new Map(put.map(x => [x.id, x]));
  const gone = new Set(del);
  const rest = list.filter(x => !gone.has(x.id) && !incoming.has(x.id));
  list.length = 0;
  for (const x of rest) list.push(x);
  for (const x of incoming.values()) list.push(x);
}

/* ---------- 提示訊息 ---------- */

let toastTimer;
function toast(text, action, run) {
  clearTimeout(toastTimer);
  const box = $('toast');
  const hide = () => { box.replaceChildren(); if (box.matches(':popover-open')) box.hidePopover(); };
  box.replaceChildren(h('span', {}, text), action
    ? h('button', { type: 'button', onclick: () => { hide(); run(); } }, action) : '');
  placeToast();
  toastTimer = setTimeout(hide, action ? 7000 : 4500);
}

// 對話框開著時，外面的東西都按不到，所以提示要放進最上層的對話框裡。
function placeToast() {
  const box = $('toast');
  if (!box.hasChildNodes()) return;
  box.popover = 'manual';
  ([...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body).append(box);
  if (!box.matches(':popover-open')) box.showPopover();
}

/* ---------- 對話框（Android 返回鍵會關閉最上層） ---------- */

const openDialogs = [];
function dialog(label, className, build) {
  const el = h('dialog', { class: className, 'aria-label': label });
  const close = () => el.close();
  const refresh = build(el, close);
  const entry = { refresh };
  el.addEventListener('close', () => {
    openDialogs.splice(openDialogs.indexOf(entry), 1);
    if (el.contains($('toast'))) { document.body.append($('toast')); placeToast(); }
    el.remove();
  });
  el.addEventListener('click', e => { // 只有點到面板外面才關閉
    if (e.target === el && e.clientY < el.getBoundingClientRect().top) close();
  });
  document.body.append(el);
  openDialogs.push(entry);
  el.showModal();
  placeToast();
  return close;
}
const dialogHead = (title, close) => h('header', { class: 'sheet-head' },
  h('h2', {}, title), h('button', { type: 'button', class: 'icon-btn', 'aria-label': '關閉', onclick: close }, icon('close')));

function segment(label, options, current, onpick) {
  return h('div', { class: 'segment', role: 'group', 'aria-label': label }, options.map(([value, text]) =>
    h('button', { type: 'button', 'aria-pressed': String(value === current), onclick: () => onpick(value) }, text)));
}
const TYPE_OPTIONS = [['expense', '支出'], ['income', '收入']];

/* ---------- 記一筆 / 編輯 ---------- */

function openEntry(tx) {
  const editing = !!tx;
  const draft = tx ? { ...tx, text: String(tx.amount) }
    : { type: 'expense', text: '', categoryId: null, date: L.toDateKey(), note: '' };
  let autoDate = !editing; // 沒選過日期就一直跟著今天，跨過午夜也對
  let busy = false;
  // 儲存、刪除、再記一筆共用一把鎖，連點只會執行一次。
  const once = run => async () => {
    if (busy) return;
    if (editing && state.txs.find(t => t.id === tx.id)?.updatedAt !== tx.updatedAt) return toast('這筆帳已在別處改過，請關閉後重新打開。');
    busy = true;
    try { await run(); } finally { busy = false; }
  };

  dialog(editing ? '編輯這筆帳' : '記一筆', 'sheet entry', (el, close) => {
    const top = h('header', { class: 'sheet-head' });
    const amount = h('output', { class: 'amount', 'aria-live': 'polite' });
    const dates = h('div', { class: 'dates' });
    const hint = h('p', { class: 'hint' });
    const grid = h('div', { class: 'cats' });
    const note = h('input', {
      type: 'text', class: 'note', placeholder: '備註（可不填）', 'aria-label': '備註', maxlength: L.MAX_NOTE,
      enterkeyhint: 'done', autocomplete: 'off', value: draft.note,
      oninput: () => { draft.note = note.value; },
      onkeydown: e => { if (e.key === 'Enter') note.blur(); },
    });

    const drawTop = () => top.replaceChildren(
      segment('收支類型', TYPE_OPTIONS, draft.type, type => {
        if (type === draft.type) return;
        draft.type = type;
        draft.categoryId = null;
        drawTop(); drawAmount(); drawCats();
      }),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': '關閉', onclick: close }, icon('close')));

    const drawAmount = () => {
      amount.replaceChildren(h('small', {}, `新台幣${word(draft.type)}`), h('b', { class: 'fig' }, h('i', {}, '$'), fmt(Number(draft.text || 0))));
      amount.classList.toggle('empty', !draft.text);
    };

    const drawDates = () => {
      const day = back => L.shiftDay(L.toDateKey(), -back);
      if (autoDate) draft.date = day(0);
      const chip = (back, text) => h('button', {
        type: 'button', 'aria-pressed': String(draft.date === day(back)),
        onclick: () => { draft.date = day(back); autoDate = back === 0; drawDates(); },
      }, text);
      const pick = h('input', {
        type: 'date', 'aria-label': '選擇日期', value: draft.date, min: '1900-01-01', max: '9999-12-31', required: true,
        onchange: () => { if (L.isDateKey(pick.value)) { draft.date = pick.value; autoDate = false; } drawDates(); },
      });
      dates.replaceChildren(chip(0, '今天'), chip(1, '昨天'), pick);
    };

    const drawCats = () => {
      const list = activeCats(draft.type);
      const current = draft.categoryId && catOf(draft.categoryId);
      if (current?.archived) list.unshift(current); // 舊帳用的類別已刪除時，仍可原樣保留。
      hint.textContent = editing ? '類別' : '輸入金額後，點類別就會存好';
      grid.replaceChildren(...list.map(c => h('button', {
        type: 'button', 'aria-pressed': editing ? String(c.id === draft.categoryId) : undefined,
        onclick: () => { draft.categoryId = c.id; editing ? drawCats() : commit(); },
      }, h('span', { class: 'emoji', 'aria-hidden': 'true' }, c.emoji), h('span', {}, c.name))),
      h('button', { type: 'button', class: 'add', onclick: () => openCategory(null, draft.type) }, icon('plus'), h('span', {}, '新增類別')));
    };

    const press = key => { draft.text = L.pressKey(draft.text, key); drawAmount(); };
    const complain = text => {
      amount.classList.remove('nudge');
      void amount.offsetWidth;
      amount.classList.add('nudge');
      toast(text);
    };

    const commit = once(async () => {
      if (!Number(draft.text)) return complain('請先輸入金額。');
      if (!draft.categoryId) return toast('請選擇類別。');
      if (autoDate) draft.date = L.toDateKey();
      const now = Date.now();
      const next = {
        id: tx?.id ?? crypto.randomUUID(), type: draft.type, amount: Number(draft.text), categoryId: draft.categoryId,
        date: draft.date, note: L.cleanText(draft.note, L.MAX_NOTE), createdAt: tx?.createdAt ?? now, updatedAt: now,
      };
      state.month = next.date.slice(0, 7);
      if (!await save({ putTx: [next] })) return;
      close();
      if (editing) return toast('已儲存變更。', '復原', () => save({ putTx: [{ ...tx, updatedAt: Date.now() }] }));
      const when = next.date === L.toDateKey() ? '' : `${slash(next.date.slice(5))} `;
      toast(`已記下 ${when}${catOf(next.categoryId).name} $${fmt(next.amount)}`, '復原', () => save({ delTx: [next.id] }));
    });

    const key = (value, text, label) => h('button', { type: 'button', 'aria-label': label, onclick: () => press(value) }, text);
    const pad = h('div', { class: 'pad', role: 'group', 'aria-label': '數字鍵盤' },
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0'].map(k => key(k, k)), key('back', icon('back'), '刪除一個數字'));

    const actions = editing && h('footer', { class: 'actions' },
      h('button', { type: 'button', class: 'danger', onclick: once(async () => {
        if (await save({ delTx: [tx.id] })) {
          close();
          toast(`已刪除 ${catOf(tx.categoryId).name} $${fmt(tx.amount)}`, '復原', () => save({ putTx: [tx] }));
        }
      }) }, '刪除'),
      h('button', { type: 'button', onclick: once(async () => {
        const now = Date.now();
        const copy = { ...tx, id: crypto.randomUUID(), date: L.toDateKey(), createdAt: now, updatedAt: now };
        if (catOf(copy.categoryId).archived) return toast('這個類別已刪除，請先到設定恢復。');
        state.month = copy.date.slice(0, 7);
        if (await save({ putTx: [copy] })) {
          close();
          toast(`今天再記一筆 ${catOf(copy.categoryId).name} $${fmt(copy.amount)}`, '復原', () => save({ delTx: [copy.id] }));
        }
      }) }, '今天再記一筆'),
      h('button', { type: 'button', class: 'primary', onclick: commit }, '儲存'));

    el.addEventListener('keydown', e => {
      if (e.target.matches('input') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('back');
    });
    drawTop(); drawAmount(); drawDates(); drawCats();
    el.append(top, amount, h('div', { class: 'meta' }, dates, note), hint, grid, pad, actions || '');
    return () => { drawDates(); drawCats(); };
  });
}

/* ---------- 類別編輯 ---------- */

const EMOJIS = [...new Intl.Segmenter('zh', { granularity: 'grapheme' }).segment(
  '🍳🍱🍲🍜🍚🍕🥗🍎🧋☕🍺🍰🚌🚗🛵🚲🚄✈️⛽🅿️🧻🧴👕👟🛍️💄💇🎁🎬🎮🎤📷🎟️⚽🏋️🏕️🏠💡💧📱🌐🛠️💊🦷📚🎓🖊️💻👶🐱🐶🪴🙏💳🧾📦💼👛🧧💰📈'
)].map(s => s.segment);

function openCategory(cat, type) {
  const draft = { emoji: cat?.emoji ?? '🧾' };
  let busy = false;
  const once = run => async () => {
    if (busy) return;
    busy = true;
    try { await run(); } finally { busy = false; }
  };
  dialog(cat ? '編輯類別' : '新增類別', 'sheet', (el, close) => {
    const name = h('input', {
      type: 'text', value: cat?.name ?? '', placeholder: '例如：寵物', 'aria-label': '類別名稱', maxlength: 20,
      autocomplete: 'off', enterkeyhint: 'done', onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } },
    });
    const face = h('span', { class: 'face', 'aria-hidden': 'true' });
    const picks = h('div', { class: 'emojis', role: 'group', 'aria-label': '圖示' });
    const draw = () => {
      face.textContent = draft.emoji;
      picks.replaceChildren(...EMOJIS.map(e => h('button', {
        type: 'button', 'aria-pressed': String(e === draft.emoji), onclick: () => { draft.emoji = e; draw(); },
      }, e)));
    };
    const submit = once(async () => {
      const text = L.cleanText(name.value, 99);
      if (!text) { name.focus(); return toast('請輸入類別名稱。'); }
      if ([...text].length > L.MAX_NAME) return toast(`類別名稱最多 ${L.MAX_NAME} 個字。`);
      const twin = state.cats.find(c => c.type === type && c.name === text && c.id !== cat?.id);
      if (twin) return toast(twin.archived ? `「${text}」在已刪除的類別裡，可到設定恢復。` : `已經有「${text}」這個類別。`);
      const order = Math.max(-1, ...state.cats.filter(c => c.type === type).map(c => c.order)) + 1;
      const next = { id: crypto.randomUUID(), type, order, archived: false, ...cat, name: text, emoji: draft.emoji, updatedAt: Date.now() };
      if (await save({ putCat: [next] })) { close(); toast(cat ? '已儲存類別。' : `已新增「${text}」。`); }
    });
    draw();
    el.append(dialogHead(cat ? '編輯類別' : `新增${word(type)}類別`, close),
      h('div', { class: 'name-row' }, face, name), picks,
      h('footer', { class: 'actions' },
        cat && h('button', { type: 'button', class: 'danger', onclick: once(async () => {
          if (activeCats(type).length === 1) return toast('至少要保留一個類別。');
          if (await save({ putCat: [{ ...cat, archived: true, updatedAt: Date.now() }] })) {
            close();
            toast(`已刪除「${cat.name}」，舊帳仍會保留。`, '復原', () => save({ putCat: [{ ...cat, updatedAt: Date.now() }] }));
          }
        }) }, '刪除'),
        h('button', { type: 'button', class: 'primary', onclick: submit }, cat ? '儲存' : '新增類別')));
    return () => {};
  });
}

async function moveUp(cat) {
  const list = activeCats(cat.type);
  const i = list.indexOf(cat);
  if (i < 1) return;
  [list[i - 1], list[i]] = [list[i], list[i - 1]];
  const now = Date.now();
  await save({ putCat: list.map((c, order) => ({ ...c, order, updatedAt: now })).filter((c, n) => c.order !== list[n].order) });
}

/* ---------- 明細 ---------- */

const row = t => {
  const c = catOf(t.categoryId);
  return h('li', {}, h('button', { type: 'button', class: 'tx', onclick: () => openEntry(t) },
    coin(c.emoji),
    h('span', { class: 'what' }, h('b', {}, c.name), t.note && h('span', { class: 'memo' }, t.note)),
    h('span', { class: `fig ${t.type}` }, signed(t))));
};
// 像日曆一樣，左邊是日期，右邊是當天的帳。跨月的清單會多寫月份。
const dayList = (txs, withMonth = false) => L.groupByDay(txs).map(({ date, items }) => {
  const { income, expense } = L.totals(items);
  const [y, m, d] = date.split('-').map(Number);
  const near = dayLabel(date).slice(0, 2);
  const sub = near === '今天' || near === '昨天' ? near : `週${WEEK[new Date(y, m - 1, d).getDay()]}`;
  return h('section', { class: 'day' },
    h('h3', { class: near === '今天' ? 'today' : undefined, 'aria-label': dayLabel(date) },
      h('span', { class: 'fig' }, String(d)), h('span', {}, withMonth ? `${m}月` : sub)),
    h('div', { class: 'card' }, h('ul', {}, items.map(row)),
      items.length > 1 && h('p', { class: 'subtotal' }, '小計', expense > 0 && h('span', {}, '支出 ', h('b', { class: 'fig' }, fmt(expense))),
        income > 0 && h('span', {}, '收入 ', h('b', { class: 'fig' }, fmt(income))))));
});

function banner() {
  if (install.ready) {
    return h('aside', { class: 'banner' }, h('p', {}, '有新版本可以使用，帳目不會受影響。'),
      h('button', { type: 'button', onclick: () => install.update() }, '更新'));
  }
  if (L.needsBackup(state.txs, state)) {
    return h('aside', { class: 'banner' }, h('p', {}, state.lastBackupAt ? '超過 7 天沒有備份了。' : '還沒有備份過帳目。'),
      h('button', { type: 'button', onclick: () => backup() }, '現在備份'));
  }
  if (!install.installed && install.prompt) {
    return h('aside', { class: 'banner' }, h('p', {}, '裝到主畫面，像 App 一樣打開。'),
      h('button', { type: 'button', onclick: () => install.ask() }, '安裝'));
  }
  return null;
}

// 直接選年月。年份從最早有帳的那年列到明年，至少列出最近五年。
function openMonthPicker() {
  const used = new Set(state.txs.map(t => t.date.slice(0, 7)));
  const thisYear = Number(state.today.slice(0, 4));
  let year = Number(state.month.slice(0, 4));
  const known = [year, thisYear - 4, thisYear + 1, ...[...used].map(k => Number(k.slice(0, 4)))];
  const first = known.reduce((a, b) => Math.min(a, b)), last = known.reduce((a, b) => Math.max(a, b));
  const chips = Array.from({ length: last - first + 1 }, (_, i) => first + i).map(y =>
    h('button', { type: 'button', class: 'fig', 'aria-label': `${y}年`, onclick: () => { year = y; draw(); } }, String(y)));
  const years = h('div', { class: 'years', role: 'group', 'aria-label': '年份' }, chips);
  const months = h('div', { class: 'months', role: 'group', 'aria-label': '月份' });
  let close;
  const draw = () => {
    chips.forEach((b, i) => b.setAttribute('aria-pressed', String(first + i === year)));
    months.replaceChildren(...Array.from({ length: 12 }, (_, i) => {
      const key = `${year}-${String(i + 1).padStart(2, '0')}`;
      return h('button', {
        type: 'button', 'aria-pressed': String(key === state.month), 'aria-label': `${year}年${i + 1}月${used.has(key) ? '，有帳' : ''}`,
        class: [key === state.today.slice(0, 7) && 'now', used.has(key) && 'used'].filter(Boolean).join(' '),
        onclick: () => { state.month = key; close(); render(); scrollTo(0, 0); },
      }, h('b', { class: 'fig' }, String(i + 1)), '月');
    }));
  };
  close = dialog('選擇年月', 'sheet', (el, shut) => {
    draw();
    el.append(dialogHead('選擇年月', shut), years, months, h('p', { class: 'hint' }, '有圓點的月份記過帳'));
    return draw;
  });
  const now = chips[year - first];
  years.scrollLeft = now.offsetLeft - (years.clientWidth - now.offsetWidth) / 2;
}

function listPage() {
  const [y, m] = state.month.split('-').map(Number);
  const txs = L.between(state.txs, L.monthRange(state.month));
  const sum = L.totals(txs);
  const go = n => () => { state.month = L.shiftMonth(state.month, n); render(); scrollTo(0, 0); };
  const isNow = state.month === state.today.slice(0, 7);
  return [
    h('header', { class: 'cover with-book' },
      h('div', { class: 'bar' },
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': '上個月', onclick: go(-1) }, icon('prev')),
        h('h1', {}, h('button', { type: 'button', class: 'month', 'aria-haspopup': 'dialog', 'aria-label': `${y}年${m}月，點一下選擇年月`, onclick: openMonthPicker },
          h('small', {}, `${y}年`), h('span', {}, h('b', { class: 'fig' }, String(m)), '月', icon('down')))),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': '下個月', onclick: go(1) }, icon('next')),
        !isNow && h('button', { type: 'button', class: 'pill', onclick: () => { state.month = state.today.slice(0, 7); render(); } }, '回本月'),
        h('button', { type: 'button', class: 'icon-btn end', 'aria-label': '設定', onclick: () => show('settings') }, icon('gear'))),
      h('dl', { class: 'book' },
        [['支出', sum.expense], ['收入', sum.income], ['結餘', sum.balance]].map(([k, n]) =>
          h('div', {}, h('dt', {}, k), h('dd', { class: `fig ${fit(n)}` }, fmt(n)))))),
    banner(),
    txs.length ? dayList(txs) : h('p', { class: 'empty-note' }, state.txs.length ? '這個月還沒有帳。' : '還沒有帳。按下面的「記一筆」，輸入金額再點類別就好。'),
  ];
}

/* ---------- 統計 ---------- */

const PERIODS = [[1, '這個月'], [3, '三個月'], [6, '半年'], [12, '一年']];

function statsPage() {
  const range = L.periodRange(state.months, state.today);
  const txs = L.between(state.txs, range);
  const rows = L.byCategory(txs, state.type);
  const total = L.totals(txs)[state.type];
  const max = rows[0]?.amount ?? 1;
  return [
    h('header', { class: 'cover' },
      h('div', { class: 'bar' }, h('h1', { class: 'start' }, '統計'),
        h('button', { type: 'button', class: 'icon-btn end', 'aria-label': '設定', onclick: () => show('settings') }, icon('gear'))),
      segment('統計期間', PERIODS, state.months, v => { state.months = v; render(); }),
      h('div', { class: 'total' }, h('span', {}, `${word(state.type)}總額`), h('b', { class: 'fig' }, fmt(total)),
        h('span', { class: 'range' }, `${slash(range.from)} 到 ${slash(range.to)}`))),
    h('div', { class: 'filter' }, segment('收支類型', TYPE_OPTIONS, state.type, v => { state.type = v; render(); })),
    rows.length ? h('ol', { class: 'rank card' }, rows.map(r => {
      const c = catOf(r.categoryId);
      const fill = h('span', { class: 'fill' });
      fill.style.width = `${Math.max(r.amount / max * 100, 0.5)}%`;
      return h('li', {}, h('button', { type: 'button', onclick: () => openCategoryDetail(r.categoryId) },
        coin(c.emoji),
        h('span', { class: 'name' }, c.name),
        h('span', { class: 'fig' }, fmt(r.amount)),
        h('span', { class: 'track', 'aria-hidden': 'true' }, fill),
        h('span', { class: 'share' }, `${percent(r.share)}，${r.count} 筆`)));
    })) : h('p', { class: 'empty-note' }, `這段期間沒有${word(state.type)}。`),
  ];
}

function openCategoryDetail(id) {
  const c = catOf(id);
  dialog(`${c.name}明細`, 'sheet tall', (el, close) => {
    const body = h('div', { class: 'scroll' });
    const draw = () => {
      const range = L.periodRange(state.months, state.today);
      const txs = L.between(state.txs, range).filter(t => t.categoryId === id);
      const sum = txs.reduce((n, t) => n + t.amount, 0);
      body.replaceChildren(h('p', { class: 'detail-sum' }, `${slash(range.from)} 到 ${slash(range.to)}，共 ${txs.length} 筆，合計 $${fmt(sum)}`),
        ...(txs.length ? dayList(txs, true) : [h('p', { class: 'empty-note' }, '這段期間沒有這個類別的帳。')]));
    };
    draw();
    el.append(dialogHead(`${c.emoji} ${c.name}`, close), body);
    return draw;
  });
}

/* ---------- 備份與還原 ---------- */

async function backup(forceDownload = false) {
  if (!state.txs.length) return toast('還沒有帳可以備份。');
  const at = Date.now();
  const text = L.buildBackup(state.txs, state.cats, at);
  const name = `記帳備份-${L.toDateKey().replaceAll('-', '')}`;
  // 有些瀏覽器不允許分享 .json，改用內容相同的 .txt。
  const files = [new File([text], `${name}.json`, { type: 'application/json' }), new File([text], `${name}.txt`, { type: 'text/plain' })];
  const shareable = !forceDownload && files.find(f => navigator.canShare?.({ files: [f] }));
  if (shareable) {
    try { await navigator.share({ files: [shareable] }); } catch (err) {
      if (err.name === 'AbortError') return toast('已取消，這次沒有備份。');
      console.error(err);
      return toast('分享沒有成功，請到設定改用「下載備份檔」。');
    }
    return confirmBackup(at, '請確認雲端硬碟或你選的 App 裡看得到備份檔。');
  }
  const url = URL.createObjectURL(files[0]);
  const a = h('a', { href: url, download: files[0].name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  confirmBackup(at, '請確認檔案已下載完成，並再存一份到雲端硬碟。');
}

// App 無法得知檔案最後有沒有存好，由使用者確認後才停止提醒。
function confirmBackup(at, text) {
  dialog('確認備份', 'sheet', (el, close) => {
    el.append(dialogHead('備份檔存好了嗎？', close), h('p', {}, text),
      h('footer', { class: 'actions' }, h('button', { type: 'button', onclick: close }, '還沒'),
        h('button', { type: 'button', class: 'primary', onclick: async () => {
          if (await save({ meta: { lastBackupAt: at } })) { close(); toast('已記下這次備份。'); }
        } }, '存好了')));
    return () => {};
  });
}

async function restore(file) {
  if (!file) return;
  let plan, data;
  try {
    if (file.size > 30_000_000) throw new Error('檔案太大，這不是記帳備份檔。');
    data = L.parseBackup(await file.text());
    plan = L.planMerge(state, data);
  } catch (err) { return toast(err.message); }
  const lines = [['新增', plan.added], ['更新成較新的內容', plan.updated], ['相同，不變動', plan.unchanged], ['手機上的較新，保留', plan.kept]];
  const nothing = !plan.putTx.length && !plan.putCat.length;
  dialog('還原備份', 'sheet', (el, close) => {
    el.append(dialogHead('還原備份', close),
      h('p', {}, `備份檔裡有 ${data.txs.length} 筆帳。手機上原有的帳不會被刪除。`),
      h('dl', { class: 'plan' }, lines.filter(([, n]) => n).map(([k, n]) => h('div', {}, h('dt', {}, k), h('dd', {}, `${fmt(n)} 筆`)))),
      nothing && h('p', {}, '內容都已經在手機上，不需要還原。'),
      h('footer', { class: 'actions' }, nothing
        ? h('button', { type: 'button', class: 'primary', onclick: close }, '關閉')
        : [h('button', { type: 'button', onclick: close }, '取消'),
          h('button', { type: 'button', class: 'primary', onclick: async () => {
            // 對話框開著時帳目可能又變動，寫入前重新比對。
            const fresh = L.planMerge(state, data);
            if (await save({ putTx: fresh.putTx, putCat: fresh.putCat })) { close(); toast(`已還原，目前共有 ${fmt(state.txs.length)} 筆帳。`); }
          } }, '還原')]));
    return () => {};
  });
}

/* ---------- 設定 ---------- */

const THEMES = [['light', '淺色'], ['dark', '深色'], ['auto', '跟隨手機']];
const PALETTES = [['jade', '翡翠綠'], ['porcelain', '青花'], ['grape', '葡萄紫'], ['cinnabar', '朱紅'],
  ['noir', '墨金'], ['hojicha', '焙茶'], ['sakura', '櫻花'], ['ember', '橘黑']];
const phoneDark = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const dark = state.theme === 'dark' || (state.theme === 'auto' && phoneDark.matches);
  const root = document.documentElement;
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.palette = PALETTES.some(([id]) => id === state.palette) ? state.palette : 'jade';
  // 手機最上方的狀態列跟著封面的顏色
  document.querySelector('meta[name=theme-color]').content = getComputedStyle(root).getPropertyValue('--cover-2').trim();
}
phoneDark.addEventListener('change', applyTheme);

// 固定放在頁面外層。選檔時 App 會進入背景再回來重畫，欄位若在頁面裡會被換掉而收不到檔案。
const filePicker = h('input', { type: 'file', accept: '.json,.txt,application/json,text/plain', hidden: true,
  onchange: () => { restore(filePicker.files[0]); filePicker.value = ''; } });
document.body.append(filePicker);

// 色塊自己帶 data-palette，所以每格都用該配色的顏色畫。
const palettePicker = () => h('div', { class: 'palettes', role: 'group', 'aria-label': '配色' }, PALETTES.map(([id, name]) =>
  h('button', { type: 'button', 'aria-pressed': String(id === document.documentElement.dataset.palette), onclick: () => save({ meta: { palette: id } }) },
    h('span', { class: 'swatch-ring' }, h('span', { class: 'swatch', 'data-palette': id })), name)));

function settingsPage() {
  const last = state.lastBackupAt ? `上次備份：${slash(L.toDateKey(new Date(state.lastBackupAt)))}` : '還沒有備份過';
  const gone = state.cats.filter(c => c.archived);
  const catList = type => h('section', { class: 'block' }, h('h2', {}, `${word(type)}類別`),
    h('ul', { class: 'cat-list' }, activeCats(type).map((c, i) => h('li', {},
      h('button', { type: 'button', class: 'cat', onclick: () => openCategory(c, type) }, coin(c.emoji), c.name),
      i > 0 && h('button', { type: 'button', class: 'icon-btn', 'aria-label': `把${c.name}往前移`, onclick: () => moveUp(c) }, icon('up'))))),
    h('button', { type: 'button', class: 'wide', onclick: () => openCategory(null, type) }, `新增${word(type)}類別`));
  return [
    h('header', { class: 'cover plain' }, h('div', { class: 'bar' }, h('h1', { class: 'start' }, '設定'))),
    h('section', { class: 'block' }, h('h2', {}, '備份'),
      h('p', {}, `帳目只存在這支手機。清除 Chrome 的網站資料或遺失手機，帳目就會消失，請定期把備份檔存到雲端硬碟。`),
      h('p', { class: 'fact' }, `${last}，目前共有 ${fmt(state.txs.length)} 筆帳。`),
      h('div', { class: 'stack' },
        h('button', { type: 'button', class: 'primary', onclick: () => backup() }, '備份帳目'),
        h('button', { type: 'button', onclick: () => backup(true) }, '下載備份檔'),
        h('button', { type: 'button', onclick: () => filePicker.click() }, '從備份檔還原'))),
    h('section', { class: 'block' }, h('h2', {}, '配色'), palettePicker()),
    h('section', { class: 'block' }, h('h2', {}, '外觀'),
      segment('外觀', THEMES, state.theme, theme => save({ meta: { theme } }))),
    catList('expense'), catList('income'),
    gone.length > 0 && h('section', { class: 'block' }, h('h2', {}, '已刪除的類別'),
      h('ul', { class: 'cat-list' }, gone.map(c => h('li', {}, h('span', { class: 'cat' }, coin(c.emoji), `${c.name}（${word(c.type)}）`),
        h('button', { type: 'button', class: 'pill', onclick: () => save({ putCat: [{ ...c, archived: false, updatedAt: Date.now() }] }) }, '恢復'))))),
    h('section', { class: 'block' }, h('h2', {}, '安裝與離線'),
      h('p', { class: 'fact' }, install.status),
      install.installed ? h('p', {}, '已安裝到這支手機。')
        : install.prompt ? h('button', { type: 'button', class: 'wide', onclick: () => install.ask() }, '安裝到主畫面')
          : h('p', {}, '用手機的 Chrome 開啟，點右上角選單，選「加到主畫面」，再點「安裝」。')),
  ];
}

/* ---------- 主畫面 ---------- */

const PAGES = { list: listPage, stats: statsPage, settings: settingsPage };

// 跨過午夜時更新「今天」，原本停在本月就跟著換月。
function syncToday() {
  const today = L.toDateKey();
  if (today === state.today) return;
  if (state.month === state.today.slice(0, 7)) state.month = today.slice(0, 7);
  state.today = today;
}

function render() {
  syncToday();
  applyTheme();
  $('page').replaceChildren(...PAGES[state.tab]().flat(Infinity).filter(Boolean));
  const tab = (id, text, name) => h('button', { type: 'button', 'aria-current': state.tab === id ? 'page' : undefined, onclick: () => show(id) }, icon(name), h('span', {}, text));
  $('tabs').replaceChildren(tab('list', '明細', 'list'),
    h('button', { type: 'button', class: 'new', onclick: () => openEntry() }, icon('plus'), h('span', {}, '記一筆')),
    tab('stats', '統計', 'stats'));
  for (const d of openDialogs) d.refresh();
}
// 離開明細時多記一步，手機的返回鍵就會回到明細，而不是關掉 App。
let leaving = false; // 連點「明細」只退一步，免得退出 App
function show(tab) {
  if (leaving) return;
  if (tab === 'list' && state.tab !== 'list') { leaving = true; return history.back(); }
  if (tab !== 'list' && state.tab === 'list') history.pushState(null, '');
  goTo(tab);
}
addEventListener('popstate', () => { leaving = false; if (!$('tabs').hidden) goTo('list'); });
function goTo(tab) {
  state.tab = tab;
  if (tab === 'list') state.month = state.today.slice(0, 7);
  render();
  scrollTo(0, 0);
}

async function reload() {
  let data, seen;
  do { seen = revision; data = await db.loadAll(); } while (seen !== revision); // 讀取途中又存了新帳就重讀
  Object.assign(state, data);
  render();
}

function fatal(text) {
  for (const d of document.querySelectorAll('dialog')) d.close();
  $('tabs').hidden = true;
  $('page').replaceChildren(h('section', { class: 'block fatal' }, h('h1', {}, '帳本打不開'), h('p', {}, text),
    h('button', { type: 'button', class: 'primary', onclick: () => location.reload() }, '重新開啟')));
}

// 從背景回來時重新載入，另一個分頁記的帳也會出現。
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || $('tabs').hidden) return;
  try { await reload(); } catch (err) { console.error(err); fatal('請重新開啟。如果一直出現這個畫面，請先不要清除網站資料。'); }
});

try {
  await db.open(() => fatal('帳本已在別處更新或被瀏覽器關閉，請重新開啟。'));
  await reload();
  $('tabs').hidden = false;
  startInstall(render);
  navigator.storage?.persist?.().catch(() => {});
} catch (err) {
  console.error(err);
  fatal('瀏覽器不允許儲存資料。請離開無痕模式，或確認手機還有空間後再試。');
}
