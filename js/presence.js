/**
 * presence.js — Discord Rich Presence 連携: PC常駐ランチャー（exe）へ自分の状態を送る
 * ・部屋にいる間、状態（ロビー / 試合中）と人数の内訳を http://127.0.0.1:53199/state へ POST する。
 *   送る内容: { state, humans（人間のプレイヤー数）, cpu（CPUの数）, max（定員）, debug（デバッグモード中か） }。
 *   exe が受け取って、Discord のプロフィール表示（プレイ中・ロビー/試合中・人数）に反映する。
 * ・送るのは状態が変わったときだけ（同じ内容の連続送信は抑える。内訳や debug だけの変化でも送る）。周期送信はしない。
 * ・exe が起動していないのが普通なので、失敗はすべて握りつぶす（ゲームには一切影響させない）。
 *   ただし送信に失敗した内容は「送ったこと」にしない: exe を後から起動したときや、タブに戻ってきたときに
 *   次の sync で同じ状態を送り直せるようにする（送り損ねたままだと、状態が変わるまで Discord に反映されない）。
 * ・タブが表に戻った / ウィンドウにフォーカスが戻ったときも sync する（契機はイベントのみ。周期送信はしない）。
 * ・送信先はこの localhost だけで、他の外部送信はしない。
 */
window.ONW = window.ONW || {};
(function (ONW) {
  const URL = "http://127.0.0.1:53199/state";
  const GAME_PHASES = ["online_role", "online_night", "online_morning", "online_day", "online_vote", "online_result", "online_spectate"];
  let last = "";   // 最後に送った内容（JSON文字列）。同じなら送らない

  /** デバッグモード中か（部屋の設定。トグル・同期のたびに g.debugOn が更新される） */
  function debugOf() {
    try { return !!(ONW.game && ONW.game.debugOn); } catch (e) { return false; }
  }

  function post(state, split, max, keepalive) {
    const body = { state };
    if (state !== "idle") {
      if (split) { body.humans = split.humans; body.cpu = split.cpu; }
      if (Number.isFinite(max)) body.max = max;
    }
    body.debug = debugOf();
    let s;
    try { s = JSON.stringify(body); } catch (e) { return; }
    if (s === last) return;
    last = s;
    // 送信できなかったら記録を取り消す（まだ同じ内容が最新のときだけ）。次に sync が呼ばれる契機で送り直す
    const undo = () => { if (last === s) last = ""; };
    try {
      const p = fetch(URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: s, keepalive: !!keepalive });
      if (p && p.catch) p.catch(undo);
    } catch (e) { undo(); }
  }

  /** 参加者数（観戦者を除く。人間＋CPU）: 画面が今持っている情報から数える */
  function countOf(g) {
    if (g.phase === "lobby") {
      if (Array.isArray(g.lobbyPlayers)) return g.lobbyPlayers.filter((p) => !p.spec).length + (g.cpuCount || 0);
      return (g.players || []).filter((p) => !p.isCpu && !p.spectate).length + (g.cpuCount || 0);
    }
    if (Number.isFinite(g.playerCount) && g.playerCount > 0) return g.playerCount;
    if (Array.isArray(g.others)) return g.others.length + 1;   // 参加者として配役を受けた画面では、自分＋others が参加者全員
    if (g.wwView && Array.isArray(g.wwView.players)) return g.wwView.players.length;
    if (Array.isArray(g.players) && g.players.length) return g.players.filter((p) => !p.spectate).length;
    return null;
  }

  /** 参加者数の内訳 { humans, cpu }（観戦者を除く）。数えられなければ null */
  function splitOf(g) {
    if (g.phase === "lobby") {
      if (Array.isArray(g.lobbyPlayers)) return { humans: g.lobbyPlayers.filter((p) => !p.spec).length, cpu: g.cpuCount || 0 };
      return { humans: (g.players || []).filter((p) => !p.isCpu && !p.spectate).length, cpu: g.cpuCount || 0 };
    }
    // 試合中: 参加者一覧が手元にあれば CPU フラグで分ける（ホスト・引き継ぎ後の画面）
    if (Array.isArray(g.players) && g.players.length) {
      const ps = g.players.filter((p) => !p.spectate);
      if (ps.length) return { humans: ps.filter((p) => !p.isCpu).length, cpu: ps.filter((p) => p.isCpu).length };
    }
    if (g.wwView && Array.isArray(g.wwView.players) && g.wwView.players.length) {
      const ps = g.wwView.players;
      return { humans: ps.filter((p) => !p.cpu).length, cpu: ps.filter((p) => p.cpu).length };
    }
    // 合計しか分からない画面（配役を受けたゲスト等）は、合計から CPU の設定数を引く（配役時点の構成）
    const total = countOf(g);
    if (total == null) return null;
    const cpu = Math.max(0, Math.min(g.cpuCount || 0, total));
    return { humans: total - cpu, cpu };
  }

  /** 今の状態を判定して、変わっていたら送る（net.js の節目から呼ばれる） */
  function sync() {
    try {
      const net = ONW.net, g = ONW.game;
      if (!net || !net.code || !g || !g.phase || g.phase === "title") { post("idle"); return; }
      if (g.phase === "lobby") { post("lobby", splitOf(g), g.villageSize); return; }
      if (GAME_PHASES.includes(g.phase)) post("game", splitOf(g), g.villageSize);
    } catch (e) {}
  }

  /** 部屋を出た / ページを閉じる: idle を送る */
  function idle(keepalive) { post("idle", null, null, keepalive); }

  ONW.presence = { sync, idle };

  // ページを閉じる・離れるときも idle を試みる（keepalive で送信を間に合わせる）
  try {
    window.addEventListener("pagehide", () => idle(true));
    window.addEventListener("beforeunload", () => idle(true));
  } catch (e) {}

  // タブが表に戻った / フォーカスが戻った / bfcache から復帰したときは、今の状態を送り直す契機にする。
  // 送信済みと同じ内容なら post 側で抑えられるので、実際に送るのは「状態が変わった」ときと
  // 「前に送り損ねた（exe 未起動だった）」ときだけ。
  try {
    document.addEventListener("visibilitychange", () => { if (!document.hidden) sync(); });
    window.addEventListener("pageshow", () => sync());
    window.addEventListener("focus", () => sync());
  } catch (e) {}
})(window.ONW);
