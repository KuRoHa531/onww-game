/* ホーム画面にインストールできるようにするための Service Worker。
   基本はネットワーク優先（更新がすぐ届く）。通信が失敗したときだけキャッシュを使う。
   index.html と version.json は HTTP キャッシュも迂回して必ずネットから取り直す
   （GitHub Pages の max-age で古い index.html が返ると、古い ?v= の JS/CSS が読まれて
     アプリ版で旧バージョンのまま開いてしまうため）。 */
const CACHE = "onww-cache-v4";
self.addEventListener("install", () => { self.skipWaiting(); });
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  const url = new URL(req.url);
  const isVersion = url.pathname.endsWith("/version.json");
  const isPage = req.mode === "navigate" || url.pathname.endsWith("/index.html") || url.pathname.endsWith("/");
  const isCode = /\.(?:js|css)$/.test(url.pathname);   // 版付きJS/CSSもHTTPキャッシュに古い中身が残っていたら迂回する
  const fresh = async () => {
    try { return await fetch(req, { cache: "no-store" }); }
    catch (err) { return await fetch(req); }  // no-store が使えない環境では通常取得に落とす（ネット不通ならここも失敗してキャッシュへ）
  };
  e.respondWith((async () => {
    try {
      const res = (isVersion || isPage || isCode) ? await fresh() : await fetch(req);
      if (res && res.ok && !isVersion) { const c = await caches.open(CACHE); c.put(req, res.clone()); }
      return res;
    } catch (err) {
      const hit = await caches.match(req);
      if (hit) return hit;
      if (req.mode === "navigate") { const idx = await caches.match("./index.html"); if (idx) return idx; }
      throw err;
    }
  })());
});
