// 浏览量脚标，看板共用，由 board.py sync 放到页面旁边，不要在看板里直接改。
// 页面里写 <span class="views" data-views="/看板路径" hidden></span>，在 </body> 前加 <script defer src="views.js"></script>。
// 计数用 blog 的 GoatCounter 站点；goatcounter.js 是它的官方脚本 v2.7.0，原样没改（ISC 许可）。
(() => {
  const el = document.querySelector('[data-views]'), here = document.currentScript.src;
  if (!el) return;
  const site = 'https://bibi45.goatcounter.com', path = el.dataset.views;
  // 路径写死：不带 ?lang=，两种语言算同一页
  window.goatcounter = { path, endpoint: site + '/count' };
  const s = document.createElement('script');
  s.src = new URL('goatcounter.js', here).href;
  document.head.append(s);
  // 没被看过的路径返回 404 和 "0"。读失败、格式不对、还是 0（公开数字最多晚 4 小时）都不显示
  fetch(`${site}/counter/${encodeURIComponent(path)}.json`)
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      const n = Number(String(j?.count ?? '').replace(/[^0-9]/g, ''));
      if (!n) return;
      const en = document.documentElement.lang === 'en', v = `<b>${n.toLocaleString('en-US')}</b>`;
      el.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>' + (en ? `${v} ${n === 1 ? 'view' : 'views'}` : `浏览 ${v}`);
      el.title = en ? 'Counted since this mark was added; up to 4 hours behind' : '从加上这个脚标起计数，最多晚 4 小时';
      el.hidden = false;
    })
    .catch(() => {});
})();
