/**
 * replay.js — 試合データ（リザルト＋昼チャット）の保存とお気に入りの試合
 * ------------------------------------------------------------
 * ・試合終了時、ログイン中の参加者が「試合ごとに1件だけ」保存する（setup.sql「15.」）。
 *   参加者ごとに複製しない。同じ試合を複数人が保存しようとしたら参加者だけ合流する
 *   （save_match_replay RPC。最初の保存の payload を正とする）
 * ・payload はリザルト表示・チャット表示・PNG生成に必要な分だけ。
 *   個人の夜情報（res.info = 全員の情報確認）・実績申告・デバッグ用シナジー情報は入れない。
 *   チャットは全体に見えていた昼チャットだけ（霊界・囁き・テレパシー・本人だけの通知は入れない）
 * ・お気に入りは1人20件まで（DBトリガーでも強制）。解除もできる。
 *   タイトルはお気に入りした人ごとに付けられる（任意・30文字まで。match_favorites.title）。
 *   解除は仮解除（deleted_at）で、次の試合が始まるまではキャンセルして戻せる（タイトルも復元）。
 *   次の試合開始で仮解除分を実際に消す。仮解除中も行が残るので試合データは掃除されない
 *   お気に入りじゃない試合データは、参加者全員の直近30戦から外れたら掃除RPCが消す
 * ・setup.sql「15.」未実行のDBでは、保存も読み込みも黙って失敗し、ゲームと戦績は止まらない
 */
window.ONW = window.ONW || {};
(function (ONW) {
  const rp = {};
  const done = new Set();
  rp.FAV_MAX = 20;
  rp.FAV_TITLE_MAX = 30;
  rp.RECENT_KEEP = 30;

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const sb = () => { const A = ONW.account; return A && A.enabled && A.sb ? A.sb : null; };
  const meUid = () => { const A = ONW.account; return A && A.activeUser && A.activeUser() ? A.user.id : null; };
  /** お気に入りのタイトルを整える（改行・連続空白を潰して30文字まで。空なら空文字） */
  rp.normTitle = function (t) {
    return [...String(t || "").replace(/\s+/g, " ").trim()].slice(0, rp.FAV_TITLE_MAX).join("");
  };
  const noTitleCol = (e) => e && (e.code === "PGRST204" || e.code === "42703");   // title/deleted_at列が無いDB（旧「15.」実行済み）

  /** 全体に見えていた昼チャットだけ残す。本人だけの通知（口封じ・コーヒー等）は at が無く、
   *  ホストが配る chatlog のエントリには必ず at があるので、それで分ける */
  rp.publicChat = function (chatLog) {
    return (Array.isArray(chatLog) ? chatLog : [])
      .filter((c) => c && typeof c.at === "number" && ["chat", "co", "sys", "death"].includes(c.kind || "chat"))
      .slice(-1000)
      .map((c) => ({
        name: c.name ? String(c.name).slice(0, 32) : null,
        text: String(c.text || "").slice(0, 500),
        kind: c.kind || "chat",
        at: c.at,
        ...(c.achv ? { achv: String(c.achv).slice(0, 64) } : {}),
      }));
  };

  /** 保存用 payload。リザルトは表示・PNG生成に使う分だけ（個人の夜情報は除く） */
  rp.buildPayload = function (result, chatLog) {
    const res = JSON.parse(JSON.stringify(result || {}));
    delete res.info;          // 全員の情報確認（個人の夜情報）。リザルト・PNGには要らない
    delete res.infoPub;
    delete res.achvReports;   // 実績の新規解除申告
    delete res.synergy;       // デバッグ用
    return { v: 1, result: res, chat: rp.publicChat(chatLog) };
  };

  /** この試合のログイン中参加者の uid 一覧（ロビー一覧＋自分）。観戦者は入れない */
  rp.participantUids = function () {
    const g = ONW.game || {}, out = new Set();
    const my = meUid(); if (my) out.add(my);
    (g.lobbyPlayers || []).forEach((p) => { if (p && !p.spec && p.uid && UUID_RE.test(p.uid)) out.add(p.uid); });
    // ホスト側は lobbyPlayers が無いことがある。その場合は参加者名とアイコン表（uid付き）で補う
    const names = new Set(((g.players || []).filter((p) => !p.isCpu && !p.spectate)).map((p) => p.name));
    const map = (ONW.account && ONW.account.avatarMap) || {};
    Object.entries(map).forEach(([name, i]) => { if (names.has(name) && i && i.uid && UUID_RE.test(i.uid)) out.add(i.uid); });
    return [...out].slice(0, 30);
  };

  /** 試合終了時に呼ぶ。statsPromise: 自分の戦績保存（終わってから掃除しないと、
   *  まだ直近30戦に入っていない今の試合を掃除が消してしまう） */
  rp.save = async function (result, key, statsPromise) {
    try {
      const g = ONW.game, db = sb(), uid = meUid();
      if (!db || !uid || !result || !Array.isArray(result.history) || done.has(key)) return;
      if (g && (g.debugOn || g.isSpectator)) return;
      if (!result.history.some((h) => h.id === ONW.net.myId())) return;   // 参加者でなければ保存しない
      done.add(key);
      const payload = rp.buildPayload(result, g && g.chatLog);
      const { error } = await db.rpc("save_match_replay", {
        p_key: String(key).slice(0, 64),
        p_title: String(result.title || "").slice(0, 64),
        p_payload: payload,
        p_participants: rp.participantUids(),
      });
      if (error) { done.delete(key); return; }   // setup.sql「15.」未実行など。黙って諦める
      if (statsPromise) { try { await statsPromise; } catch (e) {} }
      rp.cleanup();
    } catch (e) { /* 保存に失敗してもゲームは止めない */ }
  };

  /** 古い試合データの掃除（お気に入りが無く、参加者全員の直近30戦から外れた分を消す） */
  rp.cleanup = async function () {
    try { const db = sb(); if (db && meUid()) await db.rpc("cleanup_match_replays"); } catch (e) {}
  };

  /** 試合データ1件。無ければ null（過去の試合・掃除済み・未実行DB） */
  rp.get = async function (key) {
    const db = sb(); if (!db || !key) return null;
    try {
      const { data, error } = await db.from("match_replays")
        .select("match_key,title,played_at,payload").eq("match_key", key).maybeSingle();
      return error ? null : data;
    } catch (e) { return null; }
  };

  /** keys のうち試合データが保存されているもの（Set）。追加候補の選択可否に使う */
  rp.savedKeys = async function (keys) {
    const db = sb(), out = new Set();
    if (!db || !keys || !keys.length) return out;
    try {
      const { data, error } = await db.from("match_replays").select("match_key").in("match_key", keys);
      if (!error) (data || []).forEach((r) => out.add(r.match_key));
    } catch (e) {}
    return out;
  };

  /** 指定ユーザーのお気に入り一覧（新しい順）。テーブルが無いDBでは { error: true } */
  rp.listFavorites = async function (uid) {
    const db = sb(); if (!db || !uid) return { error: true, list: [], pending: [] };
    try {
      let { data, error } = await db.from("match_favorites")
        .select("match_key,created_at,title,deleted_at").eq("user_id", uid)
        .order("created_at", { ascending: false }).limit(rp.FAV_MAX + 20);
      if (noTitleCol(error)) {   // title/deleted_at列が無いDBではタイトル・仮解除なしで読む
        ({ data, error } = await db.from("match_favorites")
          .select("match_key,created_at").eq("user_id", uid)
          .order("created_at", { ascending: false }).limit(rp.FAV_MAX));
      }
      if (error) return { error: true, list: [], pending: [] };
      const all = data || [];
      const list = all.filter((f) => !f.deleted_at).slice(0, rp.FAV_MAX);
      // 仮解除中（次の試合開始までキャンセル可）は本人のときだけ返す
      const pending = uid === meUid() ? all.filter((f) => f.deleted_at) : [];
      const shown = [...list, ...pending];
      if (shown.length) {
        const { data: reps } = await db.from("match_replays")
          .select("match_key,title,played_at").in("match_key", shown.map((f) => f.match_key));
        const byKey = {}; (reps || []).forEach((r) => { byKey[r.match_key] = r; });
        shown.forEach((f) => { const r = byKey[f.match_key]; f.title = f.title || ""; if (r) { f.result_title = r.title; f.played_at = r.played_at; } });
      }
      return { list, pending };
    } catch (e) { return { error: true, list: [], pending: [] }; }
  };

  rp.addFavorite = async function (key, title) {
    const db = sb(), uid = meUid();
    if (!db || !uid || !key) return { ok: false, msg: "保存できませんでした。" };
    const t = rp.normTitle(title);
    try {
      let { error } = await db.from("match_favorites").insert({ user_id: uid, match_key: key, title: t });
      if (noTitleCol(error)) ({ error } = await db.from("match_favorites").insert({ user_id: uid, match_key: key }));   // title列が無いDBではタイトルなしで保存
      if (!error) return { ok: true, title: t };
      if (error.code === "23505") {   // 既にお気に入り（仮解除中なら復元）。タイトルが入っていたら付け替える
        await rp.cancelRemoveFavorite(key, t);
        return { ok: true, title: t };
      }
      if (String(error.message || "").includes("favorite limit")) return { ok: false, msg: `お気に入りは${rp.FAV_MAX}件までです。` };
      return { ok: false, msg: "保存できませんでした。" };
    } catch (e) { return { ok: false, msg: "保存できませんでした。" }; }
  };

  /** 自分のお気に入りのタイトルを変更する（空文字でタイトルなしに戻す） */
  rp.setFavoriteTitle = async function (key, title) {
    const db = sb(), uid = meUid();
    if (!db || !uid || !key) return { ok: false, msg: "保存できませんでした。" };
    const t = rp.normTitle(title);
    try {
      const { error } = await db.from("match_favorites").update({ title: t }).eq("user_id", uid).eq("match_key", key);
      if (!error) return { ok: true, title: t };
      if (noTitleCol(error)) return { ok: false, msg: "タイトルを保存できませんでした。（管理者向け: setup.sql の「15.」を再実行してください）" };
      return { ok: false, msg: "保存できませんでした。" };
    } catch (e) { return { ok: false, msg: "保存できませんでした。" }; }
  };

  /** 解除は仮解除。次の試合が始まるまでは cancelRemoveFavorite で戻せる */
  rp.removeFavorite = async function (key) {
    const db = sb(), uid = meUid();
    if (!db || !uid || !key) return { ok: false };
    try {
      let { error } = await db.from("match_favorites")
        .update({ deleted_at: new Date().toISOString() }).eq("user_id", uid).eq("match_key", key);
      if (noTitleCol(error)) {   // deleted_at列が無いDBでは従来どおり即解除（キャンセル不可）
        ({ error } = await db.from("match_favorites").delete().eq("user_id", uid).eq("match_key", key));
        if (!error) rp.cleanup();
        return { ok: !error, undoable: false };
      }
      if (error) return { ok: false };
      return { ok: true, undoable: true };   // 行が残るので試合データは掃除されない
    } catch (e) { return { ok: false }; }
  };

  /** 解除をキャンセルして元のお気に入りに戻す（タイトルもそのまま。title指定時は付け替え） */
  rp.cancelRemoveFavorite = async function (key, title) {
    const db = sb(), uid = meUid();
    if (!db || !uid || !key) return { ok: false, msg: "戻せませんでした。" };
    try {
      const patch = { deleted_at: null };
      if (title != null) patch.title = rp.normTitle(title);
      const { error } = await db.from("match_favorites").update(patch).eq("user_id", uid).eq("match_key", key);
      if (!error) return { ok: true };
      if (String(error.message || "").includes("favorite limit")) return { ok: false, msg: `お気に入りは${rp.FAV_MAX}件までです。` };
      return { ok: false, msg: "戻せませんでした。" };
    } catch (e) { return { ok: false, msg: "戻せませんでした。" }; }
  };

  /** 次の試合が始まったら仮解除を確定する（実際に消してから掃除） */
  rp.onMatchStart = async function (dealStart) {
    if (dealStart != null && rp._lastDealStart === dealStart) return;   // 同じ試合の再送・再入室では確定しない
    if (dealStart != null) rp._lastDealStart = dealStart;
    const db = sb(), uid = meUid();
    if (!db || !uid) return;
    try {
      const { error } = await db.from("match_favorites").delete()
        .eq("user_id", uid).not("deleted_at", "is", null);
      if (!error) rp.cleanup();
    } catch (e) {}
  };

  /** 自分の直近の試合（お気に入り追加の候補）。戦績の行そのまま */
  rp.recentMatches = async function (uid, limit) {
    const db = sb(); if (!db || !uid) return [];
    try {
      const { data, error } = await db.from("match_results")
        .select("match_key,initial_role,final_role,won,played_at,players").eq("user_id", uid)
        .order("played_at", { ascending: false }).limit(limit || rp.RECENT_KEEP);
      return error ? [] : (data || []);
    } catch (e) { return []; }
  };

  ONW.replay = rp;
})(window.ONW);
