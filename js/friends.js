/**
 * friends.js — フレンド / オンライン状態(Presence) / ルーム招待
 * ------------------------------------------------------------
 * ・通常モードでログイン中だけ動く（ゲストモード中はオンライン表示・招待受信を止める。account.js が start()/stop() を呼ぶ）。
 * ・フレンド申請・招待の受信は Realtime(Postgres Changes)。RLS が効くので自分宛てしか届かない。
 *   （DELETE は RLS で絞れず全員に飛んでしまうので購読しない。削除は画面を開いた時に反映）
 * ・オンライン状態は Presence。キーは自分のuid、中身は空に近い（個人情報を載せない）。
 * ・部屋コードは invites テーブルに10分だけ入る。招待を受けた本人にしか見えない。
 */
window.ONW = window.ONW || {};
(function (ONW) {
  const esc = (s) => ONW.utils.esc(s);
  const INVITE_TTL_MS = 10 * 60 * 1000;
  const sb = () => ONW.account.sb;
  const me = () => (ONW.account.activeUser ? ONW.account.activeUser() : ONW.account.user);   // ゲストモード中は未ログイン扱い

  const f = {
    friends: [],     // 成立済み [{ fid, uid, user_id, display_name, avatar_updated_at }]
    incoming: [],    // 受けた申請 [{ fid, ...profile }]
    outgoing: [],    // 送った申請 [{ fid, ...profile }]
    online: new Set(),
    invites: [],     // 届いている招待 [{ id, from, name, code, at }]
    sent: new Set(), // 送った招待 `${code}:${uid}`
    sending: new Set(), // 送信中の相手uid（その行だけ押せなくする）
    sendingAll: false,
    inviteQuery: "",
    inviteMsg: "",
    inviteMsgOk: false,
    msg: "",
    chPresence: null,
    chDb: null,
    timers: {},
    refreshTimer: null,
  };
  ONW.friends = f;

  // ---------------------------------------------------------
  // 開始 / 停止
  // ---------------------------------------------------------
  f.start = async function () {
    f.stop(true);
    if (!ONW.account.enabled || !me()) return;
    const uid = me().id;
    ensureToastBox();

    // オンライン状態: 全員が同じチャンネルに入り、自分のuidをキーに登録するだけ
    f.chPresence = sb().channel("onw-online", { config: { presence: { key: uid } } });
    f.chPresence.on("presence", { event: "sync" }, () => {
      f.online = new Set(Object.keys(f.chPresence.presenceState()));
      f.refreshViews();
    });
    f.chPresence.subscribe((status) => {
      if (status === "SUBSCRIBED") f.chPresence.track({ on: 1 });   // track は一度だけ（頻繁に呼ぶと制限にかかる）
    });

    // 自分宛ての申請・承認・招待
    f.chDb = sb().channel("onw-db-" + uid)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "friendships" }, () => f.scheduleRefresh())
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "friendships" }, () => f.scheduleRefresh())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "invites", filter: `to_user=eq.${uid}` }, (p) => onInvite(p.new))
      .subscribe();

    await f.refresh();
    loadPendingInvites();
  };

  f.stop = function (keepToasts) {
    try { if (f.chPresence) sb().removeChannel(f.chPresence); } catch (e) { /* 無視 */ }
    try { if (f.chDb) sb().removeChannel(f.chDb); } catch (e) { /* 無視 */ }
    f.chPresence = f.chDb = null;
    Object.assign(f, { friends: [], incoming: [], outgoing: [], online: new Set(), sent: new Set(), sending: new Set(), sendingAll: false, inviteQuery: "", inviteMsg: "", inviteMsgOk: false, msg: "" });
    Object.values(f.timers).forEach(clearTimeout); f.timers = {};
    if (!keepToasts) { f.invites = []; renderToasts(); }
  };

  f.scheduleRefresh = function () {
    clearTimeout(f.refreshTimer);
    f.refreshTimer = setTimeout(() => f.refresh(), 300);
  };

  // ---------------------------------------------------------
  // 一覧の取得
  // ---------------------------------------------------------
  f.refresh = async function () {
    if (!me()) return;
    const myId = me().id;
    const { data: rows, error } = await sb().from("friendships").select("id,requester,addressee,status");
    if (error) return;
    const ids = [...new Set(rows.map((r) => (r.requester === myId ? r.addressee : r.requester)))];
    let profs = {};
    if (ids.length) {
      const { data } = await sb().from("profiles").select("id,user_id,display_name,avatar_updated_at").in("id", ids);
      (data || []).forEach((p) => { profs[p.id] = p; });
    }
    const mk = (r) => { const pid = r.requester === myId ? r.addressee : r.requester; const p = profs[pid]; return p ? { fid: r.id, uid: pid, ...p } : null; };
    const byName = (a, b) => a.display_name.localeCompare(b.display_name, "ja");
    f.friends = rows.filter((r) => r.status === "accepted").map(mk).filter(Boolean).sort(byName);
    f.incoming = rows.filter((r) => r.status === "pending" && r.addressee === myId).map(mk).filter(Boolean);
    f.outgoing = rows.filter((r) => r.status === "pending" && r.requester === myId).map(mk).filter(Boolean);
    f.refreshViews();
    ONW.accountUi && ONW.accountUi.updateBadge();
  };

  // ---------------------------------------------------------
  // フレンド申請・承認・拒否・削除
  // ---------------------------------------------------------
  f.sendRequest = async function (rawId) {
    if (!me()) return say("ゲストモード中はフレンド申請できません。");
    const id = String(rawId || "").trim().toLowerCase();
    if (!ONW.account.validateId(id)) return say("IDは半角英数字と _ の3〜16文字です。");
    if (id === me().user_id) return say("自分自身には申請できません。");
    const { data: target, error } = await sb().from("profiles").select("id,user_id,display_name").eq("user_id", id).maybeSingle();
    if (error) return say("検索に失敗しました。");
    if (!target) return say("そのIDのユーザーは見つかりません。");
    const r = await f.requestTo(target);
    say(r.msg, r.ok);
  };

  /** 相手(profiles の行: id, display_name)にフレンド申請する。相手から申請が来ていれば承認になる。{ ok, msg } を返す */
  f.requestTo = async function (target) {
    if (!me() || !target || !target.id) return { ok: false, msg: "申請できませんでした。" };
    if (target.id === me().id) return { ok: false, msg: "自分自身には申請できません。" };
    if (f.friends.some((x) => x.uid === target.id)) return { ok: false, msg: "すでにフレンドです。" };
    if (f.outgoing.some((x) => x.uid === target.id)) return { ok: false, msg: "すでに申請済みです。" };
    const rev = f.incoming.find((x) => x.uid === target.id);
    if (rev) { await f.accept(rev.fid); return { ok: true, msg: `${target.display_name} さんからの申請を承認しました。` }; }
    const ins = await sb().from("friendships").insert({ requester: me().id, addressee: target.id, status: "pending" });
    if (ins.error) return { ok: false, msg: ins.error.code === "23505" ? "すでに申請済み、または相手から申請が届いています。" : "申請できませんでした。" };
    await f.refresh();
    return { ok: true, msg: `${target.display_name} さんに申請しました。` };
  };

  /** 相手との関係: "self" | "friend" | "sent"(申請中) | "incoming"(相手から届いている) | "none" */
  f.relation = function (uid) {
    if (me() && me().id === uid) return "self";
    if (f.friends.some((x) => x.uid === uid)) return "friend";
    if (f.outgoing.some((x) => x.uid === uid)) return "sent";
    if (f.incoming.some((x) => x.uid === uid)) return "incoming";
    return "none";
  };

  f.accept = async function (fid) {
    const { error } = await sb().from("friendships").update({ status: "accepted" }).eq("id", fid);
    if (error) return say("承認できませんでした。");
    await f.refresh();
  };
  /** 拒否 / 申請の取消 / フレンド削除はどれも「行を消す」 */
  f.remove = async function (fid, ask) {
    if (ask && !window.confirm(ask)) return;
    const { error } = await sb().from("friendships").delete().eq("id", fid);
    if (error) return say("操作できませんでした。");
    await f.refresh();
  };

  f.removeFriend = function (fid) {
    const p = f.friends.find((x) => x.fid === fid);
    return f.remove(fid, `${p ? p.display_name : "この人"} さんをフレンドから削除しますか？`);
  };

  function say(text, ok) {
    f.msg = text;
    const el = document.getElementById("fr-msg");
    if (el) { el.textContent = text; el.className = "acct-msg" + (ok ? " ok" : ""); }
  }

  // ---------------------------------------------------------
  // 招待を送る（ロビーの参加者）
  // ---------------------------------------------------------
  /** 今この部屋にいる人のuid集合（観戦も含む。招待しても意味がないので「参加中」にする） */
  f.inRoomUids = function () {
    const ps = (ONW.game && ONW.game.lobbyPlayers) || [];
    return new Set(ps.map((p) => p && p.uid).filter(Boolean));
  };
  /** 招待シートを開いたまま誰かが入退室したら「参加中」をその場で付け替える（ロビー再描画のたびに呼ばれる） */
  f.refreshInviteIfRoomChanged = function () {
    if (!document.getElementById("inv-list")) return;
    const key = [...f.inRoomUids()].sort().join(",");
    if (key === f._inviteRoomKey) return;
    f._inviteRoomKey = key;
    f.refreshViews();
  };
  f.resetInviteView = function () { f.inviteQuery = ""; f.inviteMsg = ""; f.inviteMsgOk = false; };
  f.setInviteQuery = function (q) {
    f.inviteQuery = String(q || "");
    const b = document.getElementById("inv-list");
    if (b) { b.innerHTML = f.inviteListHtml(); b.scrollTop = 0; }   // 検索し直したら先頭から。入力欄自体は差し替えないのでフォーカスは残る
  };
  function inviteSay(text, ok) { f.inviteMsg = text; f.inviteMsgOk = !!ok; f.refreshViews(); }
  f.invite = async function (uid, quiet) {
    const code = ONW.net.code;
    if (!me() || !code || f.sending.has(uid) || f.inRoomUids().has(uid)) return false;
    const key = `${code}:${uid}`;
    const p = f.friends.find((x) => x.uid === uid);
    f.sending.add(uid); f.refreshViews();   // 送信中はその行だけ押せなくする（連打・二重送信防止）
    let error = null;
    try {
      ({ error } = await sb().from("invites").insert({ from_user: me().id, to_user: uid, room_code: code }));
    } catch (e) { error = e; }
    f.sending.delete(uid);
    if (error) { if (!quiet) inviteSay("招待できませんでした（連続で送りすぎかもしれません）。", false); else f.refreshViews(); return false; }
    f.sent.add(key);
    if (!quiet) inviteSay(`${p ? p.display_name : ""}さんに招待を送りました（10分間有効）。`, true); else f.refreshViews();
    return true;
  };
  /** オンラインで、まだ参加しておらず、未招待のフレンド全員へ送る */
  f.inviteOnlineAll = async function () {
    if (f.sendingAll) return;
    const code = ONW.net.code, inRoom = f.inRoomUids();
    const targets = f.friends.filter((p) => f.online.has(p.uid) && !inRoom.has(p.uid) && !f.sent.has(`${code}:${p.uid}`) && !f.sending.has(p.uid));
    if (!targets.length) return inviteSay("招待できるオンラインのフレンドがいません。", false);
    f.sendingAll = true; f.refreshViews();
    let ok = 0;
    for (const p of targets) { if (await f.invite(p.uid, true)) ok++; }   // 連続送信の制限に当たらないよう1人ずつ
    f.sendingAll = false;
    inviteSay(ok ? `${ok}人に招待を送りました（10分間有効）。` : "招待できませんでした（連続で送りすぎかもしれません）。", !!ok);
  };
  f.inviteOnlineCount = () => f.friends.filter((p) => f.online.has(p.uid)).length;
  f.inviteAllTargets = function () {
    const code = ONW.net.code, inRoom = f.inRoomUids();
    return f.friends.filter((p) => f.online.has(p.uid) && !inRoom.has(p.uid) && !f.sent.has(`${code}:${p.uid}`)).length;
  };

  // ---------------------------------------------------------
  // 招待を受ける
  // ---------------------------------------------------------
  async function loadPendingInvites() {
    const { data } = await sb().from("invites").select("id,from_user,room_code,created_at").eq("to_user", me().id);
    (data || []).forEach((r) => onInvite(r));
  }

  async function onInvite(r) {
    if (!r || f.invites.some((x) => x.id === r.id)) return;
    const age = Date.now() - new Date(r.created_at).getTime();
    if (age > INVITE_TTL_MS) return;
    let name = (f.friends.find((x) => x.uid === r.from_user) || {}).display_name;
    if (!name) {
      const { data } = await sb().from("profiles").select("display_name").eq("id", r.from_user).maybeSingle();
      name = data ? data.display_name : "誰か";
    }
    f.invites.push({ id: r.id, from: r.from_user, name, code: r.room_code, at: r.created_at });
    f.timers[r.id] = setTimeout(() => dropInvite(r.id), Math.max(5000, INVITE_TTL_MS - Math.max(0, age)));
    renderToasts();
  }

  function dropInvite(id) {
    f.invites = f.invites.filter((x) => x.id !== id);
    clearTimeout(f.timers[id]); delete f.timers[id];
    renderToasts();
  }

  f.ignoreInvite = async function (id) {
    dropInvite(id);
    try { await sb().from("invites").delete().eq("id", id); } catch (e) { /* 10分で消えるので無視 */ }
  };

  f.acceptInvite = async function (id) {
    if (!me()) return;   // ゲストモード中は招待を受けない（表示名で参加してしまうのを防ぐ）
    const inv = f.invites.find((x) => x.id === id);
    if (!inv) return;
    const g = ONW.game;
    if (g.phase !== ONW.PHASE.TITLE && !window.confirm("今の部屋を退出して、招待された部屋に参加しますか？")) return;
    dropInvite(id);
    try { sb().from("invites").delete().eq("id", id).then(() => {}); } catch (e) { /* 無視 */ }
    // 退出 → 参加画面に部屋コードと表示名を入れて、そのまま参加する
    ONW.main.goToTitle();
    Object.assign(ONW.game, { draft: { name: ONW.account.displayName, code: inv.code }, titleStep: "join", error: "" });
    ONW.ui.render(ONW.game);
    ONW.main.joinRoom();
  };

  // ---------------------------------------------------------
  // 画面パーツ
  // ---------------------------------------------------------
  function ensureToastBox() {
    if (document.getElementById("onw-toasts")) return;
    const d = document.createElement("div");
    d.id = "onw-toasts";
    d.setAttribute("aria-live", "polite");
    document.body.appendChild(d);
  }
  function renderToasts() {
    const box = document.getElementById("onw-toasts");
    if (!box) return;
    box.innerHTML = f.invites.map((i) => `
      <div class="toast">
        <div class="toast__text"><strong>${esc(i.name)}</strong> さんから招待が届きました</div>
        <div class="toast__btns">
          <button class="btn btn--primary" onclick="ONW.friends.acceptInvite('${esc(i.id)}')">参加</button>
          <button class="btn" onclick="ONW.friends.ignoreInvite('${esc(i.id)}')">無視</button>
        </div>
        <button class="toast__x" aria-label="閉じる" onclick="ONW.friends.ignoreInvite('${esc(i.id)}')">×</button>
      </div>`).join("");
  }

  const dot = (on) => `<span class="dot ${on ? "dot--on" : ""}" title="${on ? "オンライン" : "オフライン"}"></span>`;
  const who = (p) => ONW.profile.link(p.uid, p.display_name, `${ONW.account.avatarHtml(p.display_name, { uid: p.uid, v: ONW.account.avatarVersion(p) }, "av--sm")}
    <span class="fr-name">${esc(p.display_name)}<small>@${esc(p.user_id)}</small></span>`);

  /** フレンド画面の中身（申請 / 一覧） */
  f.friendsHtml = function () {
    const inc = f.incoming.map((p) => `
      <div class="fr-row">${who(p)}
        <span class="fr-btns"><button class="btn btn--primary" onclick="ONW.friends.accept('${esc(p.fid)}')">承認</button>
        <button class="btn" onclick="ONW.friends.remove('${esc(p.fid)}')">拒否</button></span></div>`).join("");
    const out = f.outgoing.map((p) => `
      <div class="fr-row">${who(p)}
        <span class="fr-btns"><span class="st st-wait">申請中</span>
        <button class="btn" onclick="ONW.friends.remove('${esc(p.fid)}')">取消</button></span></div>`).join("");
    const list = f.friends.map((p) => `
      <div class="fr-row">${dot(f.online.has(p.uid))}${who(p)}
        <span class="fr-btns"><button class="btn tf-chip" onclick="ONW.friends.removeFriend('${esc(p.fid)}')">削除</button></span></div>`).join("");
    return `
      ${inc ? `<h2>届いた申請</h2>${inc}` : ""}
      <h2>フレンド ${f.friends.length}人 <small class="rs-dim">（オンライン ${f.friends.filter((p) => f.online.has(p.uid)).length}）</small></h2>
      ${list || `<p class="night-step__hint">まだフレンドがいません。上の欄にIDを入れて申請しましょう。</p>`}
      ${out ? `<h2>送った申請</h2>${out}` : ""}`;
  };

  /** 招待画面の行: 名前を押すとプロフィールが招待画面の上に開く */
  const whoInvite = (p, status) => ONW.profile.link(p.uid, p.display_name, `${ONW.account.avatarHtml(p.display_name, { uid: p.uid, v: ONW.account.avatarVersion(p) }, "av--sm")}
    <span class="fr-name">${esc(p.display_name)}<small>@${esc(p.user_id)} <span class="inv-st inv-st--${status.cls}">${status.text}</span></small></span>`);

  /** ロビーの「フレンドを招待」リスト */
  f.inviteListHtml = function () {
    const code = ONW.net.code;
    if (!f.friends.length) return `<p class="night-step__hint">フレンドがいません。タイトル画面の「アカウント」から追加できます。</p>`;
    const q = f.inviteQuery.trim().toLowerCase(), inRoom = f.inRoomUids();
    f._inviteRoomKey = [...inRoom].sort().join(",");
    const rank = (p) => inRoom.has(p.uid) ? 0 : f.online.has(p.uid) ? 1 : 2;
    const list = f.friends
      .filter((p) => !q || p.display_name.toLowerCase().includes(q) || String(p.user_id || "").toLowerCase().includes(q))
      .sort((a, b) => rank(a) - rank(b) || a.display_name.localeCompare(b.display_name, "ja"));
    if (!list.length) return `<p class="night-step__hint">「${esc(f.inviteQuery.trim())}」に合うフレンドがいません。</p>`;
    return list.map((p) => {
      const on = f.online.has(p.uid), joined = inRoom.has(p.uid), sent = f.sent.has(`${code}:${p.uid}`), sending = f.sending.has(p.uid);
      const status = joined ? { cls: "in", text: "参加中" } : on ? { cls: "on", text: "オンライン" } : { cls: "off", text: "オフライン" };
      const btn = joined
        ? `<button class="btn inv-btn inv-btn--in" disabled>参加中</button>`
        : sending
          ? `<button class="btn inv-btn" disabled>送信中…</button>`
          : sent
            ? `<button class="btn inv-btn inv-btn--sent" title="もう一度招待する" aria-label="${esc(p.display_name)}さんにもう一度招待する" onclick="ONW.friends.invite('${esc(p.uid)}')">招待済み ✓</button>`
            : `<button class="btn btn--primary inv-btn${on ? "" : " inv-btn--off"}" onclick="ONW.friends.invite('${esc(p.uid)}')">招待</button>`;
      return `<div class="fr-row inv-row${on || joined ? "" : " inv-row--off"}">${dot(on || joined)}${whoInvite(p, status)}${btn}</div>`;
    }).join("");
  };

  /** 表示中の一覧だけを差し替える（入力欄を壊さない） */
  f.refreshViews = function () {
    const a = document.getElementById("friends-body");
    if (a) a.innerHTML = f.friendsHtml();
    const b = document.getElementById("inv-list");
    if (b) {
      f._inviteRoomKey = [...f.inRoomUids()].sort().join(",");
      const top = b.scrollTop;   // オンライン状態の変化で作り直しても、スクロール位置を戻さない
      b.innerHTML = f.inviteListHtml();
      b.scrollTop = top;
    }
    const t = document.getElementById("inv-title");
    if (t) t.textContent = `フレンドを招待（オンライン${f.inviteOnlineCount()}人）`;
    const all = document.getElementById("inv-all");
    if (all) all.disabled = f.sendingAll || !f.inviteAllTargets();
    const m = document.getElementById("inv-msg");
    if (m) { m.textContent = f.inviteMsg; m.className = "acct-msg inv-msg" + (f.inviteMsgOk ? " ok" : ""); }
  };

  // 画面を開くたびに最新化したいとき用
  f.reload = () => f.refresh();
})(window.ONW);
