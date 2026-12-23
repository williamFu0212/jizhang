// 安裝到主畫面、離線狀態與版本更新。
export const install = {
  installed: matchMedia('(display-mode: standalone)').matches || navigator.standalone === true,
  prompt: null,
  ready: false, // 新版本已下載，等使用者按更新
  status: '正在準備離線使用…',
  update: () => {},
  async ask() {
    const p = install.prompt;
    if (!p) return;
    install.prompt = null;
    try { await p.prompt(); } finally { changed(); }
  },
};
let changed = () => {};

addEventListener('beforeinstallprompt', e => { e.preventDefault(); install.prompt = e; changed(); });
addEventListener('appinstalled', () => { install.installed = true; install.prompt = null; changed(); });

export async function startInstall(onChange) {
  changed = onChange;
  const set = status => { install.status = status; changed(); };
  if (!('serviceWorker' in navigator)) return set('這個瀏覽器不支援離線使用。');
  try {
    let controlled = !!navigator.serviceWorker.controller, reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading) return location.reload();
      // 另一個分頁已經更新，這一頁重新載入就會換成新版。第一次安裝不算。
      if (controlled) { install.ready = true; install.update = () => location.reload(); changed(); }
      controlled = true;
    });
    const reg = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
    const offer = worker => {
      install.update = () => { reloading = true; worker.postMessage('activate'); };
      install.ready = true;
      changed();
    };
    const watch = worker => worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed' && reg.active) offer(worker);
      if (worker.state === 'redundant' && !reg.active) set('還不能離線使用，請連網後重新開啟。');
    });
    if (reg.waiting && reg.active) offer(reg.waiting);
    watch(reg.installing);
    reg.addEventListener('updatefound', () => watch(reg.installing));
    // 開啟時和從背景回來時檢查新版本。
    const check = () => reg.update().catch(() => {}); // 沒有網路時略過，下次再檢查
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    await navigator.serviceWorker.ready;
    set('可以離線使用。');
    if (controlled) check();
  } catch (err) {
    console.error(err);
    set('還不能離線使用，請連網後重新開啟。');
  }
}
