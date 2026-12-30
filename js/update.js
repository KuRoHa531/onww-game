/**
 * update.js — サイトの更新お知らせ＋開いたときの版数チェック
 * ------------------------------------------------------------
 * ページを開いている間に GitHub Pages 側が更新されたら、右上に
 * 「🔄 更新があります」ボタンを出す。ただし試合中は出さない
 * （検知だけしておき、ロビーに戻ったら出す）。
 * ボタンを押すと再読み込みするが、部屋にいる場合は再読み込みの
 * 直前に部屋の控えを作り、戻ってきたら自動で同じ部屋へ戻る
 * （ホスト: 端末保存のスナップショットから部屋ごと復元する。
 *   ゲスト: 既存の再入室の仕組みで同じ席に戻る）。
 *
 * それとは別に、開いたとき・アプリに戻ってきたときには
 * version.json を取り直して自分の版と照合し、サーバーの方が
 * 新しければ自動で1回だけ再読み込みする（アプリ版で古い
 * index.html がキャッシュから開かれて旧版のままになる事故対策。
 * 再読み込みはボタンと同じ「控えを作ってから戻る」経路を使う）。
 * ------------------------------------------------------------
 */
(function () {
  "use strict";
  const VER_RE = /\?v=(\d{8}-\d+)/;
  const FLAG_KEY = "onw.updReturn.v1";     // sessionStorage: 再読み込み後に部屋へ戻る合図
  const HOST_KEY = "onw.updHostSnap.v1";   // localStorage: ホスト復元用スナップショットの控え
  const GUEST_KEY = "onw.updGuest.v1";     // localStorage: ゲスト再入室用の控え（ログイン記録が無い人用）
  const GAME_SNAP_KEY = "onw.hostSnap.v1"; // js/net.js の LOCAL_SNAP と同じキー
  const AUTO_KEY = "onw.verAuto.v1";       // sessionStorage: このセッションで自動再読み込み済みの行き先の版
  const AUTO_LS_KEY = "onw.verAutoLs.v1";  // localStorage: セッションをまたいだ短時間の連続自動再読み込み止め
  const POLL_MS = 45000;

  const btn = document.getElementById("upd-btn");
  if (!btn) return;

  // いま動いている版（このページが読み込んだファイルの ?v=）
  const myVer = (() => {
    const el = document.querySelector('script[src*="?v="], link[href*="?v="]');
    const m = el && (el.src || el.href || "").match(VER_RE);
    return m ? m[1] : null;
  })();
  if (!myVer) return;

  let updateFound = false;
  const game = () => ONW.game || null;

  /** 試合中か（観戦で試合を見ている間も含む）。この間は更新ボタンを出さない */
  function inMatch() {
    const g = game();
    if (!g) return false;
    const P = ONW.PHASE || {}, p = g.phase;
    // ロビー・タイトルでは必ず出す（試合後に戻った参加者側で inGame が残っていても、
    // スマホのロビーで更新ボタンが出ない、という形にならないようにする）
    if (p === P.LOBBY || p === P.TITLE) return false;
    if (g.inGame) return true;
    if ([P.ONLINE_ROLE, P.ONLINE_NIGHT, P.ONLINE_MORNING, P.ONLINE_DAY, P.ONLINE_VOTE, P.ONLINE_RESULT].includes(p)) return true;
    if (p === P.ONLINE_SPECTATE) { const s = g.specPhase; if (s && s !== P.LOBBY && s !== P.TITLE) return true; }
    return false;
  }
  function syncBtn() { btn.hidden = !(updateFound && !inMatch()); }
  setInterval(syncBtn, 1000);

  const basePath = () => (location.pathname.endsWith("/") ? location.pathname : location.pathname.replace(/[^/]*$/, ""));

  // "20261125-242" のような版を [日付, 通し番号] で数値比較する
  const verParts = (v) => { const m = /^(\d{8})-(\d+)$/.exec(v || ""); return m ? [Number(m[1]), Number(m[2])] : null; };
  function verNewer(a, b) {
    const x = verParts(a), y = verParts(b);
    if (!x || !y) return a !== b;
    return x[0] !== y[0] ? x[0] > y[0] : x[1] > y[1];
  }

  /** サーバー側の版を取り直して、版が変わっていないか見る。
   *  index.html だけを見ると、スマホ（ホーム画面アプリ＋Service Worker）では
   *  古い index.html がキャッシュから返って検知できないことがあるため、
   *  キャッシュを迂回する version.json を先に見る。取れないときだけ index.html に落とす */
  async function check() {
    if (updateFound) { syncBtn(); return; }
    try {
      const res = await fetch(basePath() + "version.json?__v=" + Date.now(), { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        const serverVer = data && typeof data.v === "string" ? data.v : null;
        if (serverVer && verNewer(serverVer, myVer)) {
          const g = game(), net = ONW.net;
          const typing = document.activeElement && (document.activeElement.tagName === "INPUT" || document.activeElement.tagName === "TEXTAREA");
          if (g && ONW.PHASE && g.phase === ONW.PHASE.TITLE && !typing && !(net && (net.peer || net.rec || net.connecting))) { checkFresh(); return; }   // 部屋を抜けてタイトルにいるなら、古い版のまま作成・入室を試させず新版へ寄せる
          updateFound = true; syncBtn(); return;
        }
        if (serverVer) return;   // 版が取れて同じ／古いなら、index.html を見に行く必要はない
      }
    } catch (e) { /* version.json が取れなければ index.html で見る */ }
    try {
      const res = await fetch(basePath() + "index.html?__upd=" + Date.now(), { cache: "no-store" });
      if (!res.ok) return;
      const m = (await res.text()).match(VER_RE);
      if (m && m[1] !== myVer && !updateFound) { updateFound = true; syncBtn(); }
    } catch (e) { /* 通信できないときは黙って次回に回す */ }
  }
  setInterval(check, POLL_MS);
  setTimeout(check, 8000);

  // ---- 部屋の控えを作ってから再読み込み（更新ボタンと自動チェックで共用） ----
  function reloadWithBackup(serverVer) {
    try {
      sessionStorage.removeItem(FLAG_KEY);
      const net = ONW.net;
      const inRoom = !!(net && net.code && net.peer);
      if (inRoom && net.isHost && net.makeSnapshot) {
        localStorage.setItem(HOST_KEY, JSON.stringify({ code: net.code, seat: net.selfSeat, key: net.myKey, name: net.myName, at: Date.now(), snap: net.makeSnapshot() }));
        sessionStorage.setItem(FLAG_KEY, JSON.stringify({ at: Date.now(), host: true, code: net.code }));
      } else if (inRoom) {
        localStorage.setItem(GUEST_KEY, JSON.stringify({ code: net.code, seat: net.selfSeat, key: net.myKey, at: Date.now() }));
        sessionStorage.setItem(FLAG_KEY, JSON.stringify({ at: Date.now(), host: false, code: net.code }));
      }
    } catch (e) { /* 控えが作れなくても、再読み込み自体は行う */ }
    const net2 = ONW.net;
    if (!(net2 && net2.code && net2.peer)) { location.replace(basePath() + "?__v=" + encodeURIComponent(serverVer || Date.now())); return; }   // 部屋にいないときはHTTPキャッシュを迂回するURLで取り直す
    location.reload();
  }
  btn.addEventListener("click", reloadWithBackup);

  // ---- 開いたとき・戻ってきたときの版数チェック（version.json と照合） ----
  async function checkFresh() {
    let serverVer = null;
    try {
      const res = await fetch(basePath() + "version.json?__v=" + Date.now(), { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      serverVer = data && typeof data.v === "string" ? data.v : null;
    } catch (e) { return; }  // 取れなければ（オフライン等）何もしない
    if (!serverVer || !verNewer(serverVer, myVer)) return;  // 同じか、サーバ側が古い（反映途中）なら何もしない
    // サーバーの方が新しい。ただし同じ行き先への自動再読み込みは繰り返さない
    // （再読み込みしても直らないケースでループさせない。代わりに更新ボタンを出す）
    let guard = null, lsGuard = null;
    try { guard = JSON.parse(sessionStorage.getItem(AUTO_KEY) || "null"); } catch (e) {}
    try { lsGuard = JSON.parse(localStorage.getItem(AUTO_LS_KEY) || "null"); } catch (e) {}
    const tried = (guard && guard.to === serverVer) || (lsGuard && lsGuard.to === serverVer && Date.now() - lsGuard.at < 10 * 60 * 1000);
    if (tried) { if (!updateFound) { updateFound = true; syncBtn(); } return; }
    try { sessionStorage.setItem(AUTO_KEY, JSON.stringify({ to: serverVer, at: Date.now() })); } catch (e) {}
    try { localStorage.setItem(AUTO_LS_KEY, JSON.stringify({ to: serverVer, at: Date.now() })); } catch (e) {}
    reloadWithBackup(serverVer);
  }
  ONW.updateCheckFresh = checkFresh;
  checkFresh();  // 起動時
  window.addEventListener("pageshow", (e) => { if (e && e.persisted) checkFresh(); });  // メモリ復元（アプリ版で開き直したとき）
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { check(); checkFresh(); } });

  // ---- 再読み込み直後: 合図があれば、ゲートを抜けたあと自動で部屋へ戻る ----
  let flag = null;
  try { flag = JSON.parse(sessionStorage.getItem(FLAG_KEY) || "null"); } catch (e) {}
  if (!flag || Date.now() - flag.at > 5 * 60 * 1000) return;

  const startedAt = Date.now();
  let readyAt = null;   // 帰還の準備が整った時刻（30秒の予算はここから数える。ゲートで時間をかけても、そのせいで帰還を諦めない）
  const timer = setInterval(() => {
    const net = ONW.net;
    const elapsed = Date.now() - startedAt;
    const giveUp = () => { clearInterval(timer); try { sessionStorage.removeItem(FLAG_KEY); } catch (e) {} };
    if (!net || !ONW.main) { if (elapsed > 30000) giveUp(); return; }
    if (net.peer || net.rec || net.connecting) { giveUp(); return; }  // 既にどこかの部屋へ入っている
    const gate = document.getElementById("start-gate");
    if (gate && !gate.classList.contains("gate-done")) { if (elapsed > 120000) giveUp(); return; }  // 「ゲームを始める」を押すまでは待つ
    if (readyAt === null) readyAt = Date.now();
    if (Date.now() - readyAt > 30000) { giveUp(); return; }

    if (flag.host) {
      let rec = null;
      try { rec = JSON.parse(localStorage.getItem(HOST_KEY) || "null"); } catch (e) {}
      if (rec && rec.snap && rec.code === flag.code) {
        clearInterval(timer);
        try {
          sessionStorage.removeItem(FLAG_KEY);
          localStorage.removeItem(HOST_KEY);
          localStorage.setItem(GAME_SNAP_KEY, JSON.stringify(rec));  // net.resumeHost が読む場所へ戻す
        } catch (e) {}
        ONW.main.resumeHost();
      } else giveUp();
      return;
    }
    // ゲスト: まず通常の再入室情報（ログイン中のサーバー記録）を使う
    if (net.rejoinInfo) {
      clearInterval(timer);
      try { sessionStorage.removeItem(FLAG_KEY); } catch (e) {}
      ONW.main.rejoin();
      return;
    }
    if (Date.now() - readyAt > 12000) {
      // 記録が出てこない場合は、押す前に控えた情報で同じ席に戻る
      clearInterval(timer);
      try { sessionStorage.removeItem(FLAG_KEY); } catch (e) {}
      let rec = null;
      try { rec = JSON.parse(localStorage.getItem(GUEST_KEY) || "null"); } catch (e) {}
      try { localStorage.removeItem(GUEST_KEY); } catch (e) {}
      if (rec && rec.code === flag.code && rec.seat && rec.key) {
        net.rejoinInfo = { code: rec.code, seat: rec.seat, key: rec.key };
        ONW.main.rejoin();
      }
    }
  }, 400);
})();
