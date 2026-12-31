// 浏览量脚标，看板共用，由 board.py sync 放到页面旁边，不要在看板里直接改。
// 页面里写 <span class="views" data-views="/看板路径" hidden></span>，在 </body> 前加 <script defer src="views.js"></script>。
// 计数用 blog 的 GoatCounter 站点；goatcounter.js 是它的官方脚本 v2.7.0，原样没改（ISC 许可）。
(() => {
  const el = document.querySelector('[data-views]'), here = document.currentScript.src;
  if (!el) return;
  const site = 'https://bibi45.goatcounter.com', path = el.dataset.views;
  // 只在正式网址上计数：路径是写死的，本机预览、测试地址和别人 fork 的站点都会记到同一个数里。
  if (['juiceless.cn', 'papertrade-monitor.papertrade-monitor.workers.dev'].includes(location.hostname)) {
    // 不带 ?lang=，两种语言算同一页。不让官方脚本自动计数，由这里调用：它会直接读 localStorage，浏览器禁止存储时会报错，那就不计这一次
    window.goatcounter = { path, endpoint: site + '/count', no_onload: true };
    const s = document.createElement('script');
    s.src = new URL('goatcounter.js', here).href;
    // 切到前台才算看过；只算一次
    const hit = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', hit);
      try { window.goatcounter.count(); } catch {}
    };
    s.onload = () => { document.addEventListener('visibilitychange', hit); hit(); };
    document.head.append(s);
  }
  // 没被看过的路径返回 404 和 "0"。读失败、格式不对、还是 0（公开数字最多晚 4 小时）都不显示
  fetch(`${site}/counter/${encodeURIComponent(path)}.json`)
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      const t = String(j?.count ?? ''), n = /^\d{1,3}([\s,.]?\d{3})*$/.test(t) ? Number(t.replace(/\D/g, '')) : 0; // 接口给的是带千位分隔的字
      if (!n) return;
      const en = document.documentElement.lang === 'en', v = `<b>${n.toLocaleString('en-US')}</b>`;
      el.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>' + (en ? `${v} ${n === 1 ? 'view' : 'views'}` : `浏览 ${v}`);
      el.title = en ? 'Counted since this mark was added; up to 4 hours behind' : '从加上这个脚标起计数，最多晚 4 小时';
      el.hidden = false;
    })
    .catch(() => {});
})();
