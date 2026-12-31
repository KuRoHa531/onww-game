/**
 * net.js — オンライン通信とゲーム進行（PeerJS / WebRTC）
 * ルーム作成者のブラウザが「親(ホスト)」として全ての判定を行い、
 * 参加者には本人に見せてよい情報だけを送る。
 * ルールはマイクラ版本編に準拠（占い師=プレイヤー1人 or 墓地2枚 / 怪盗=他人と交換 /
 * 人狼=仲間を確認 / 狂人=能力なし）。
 */
window.ONW = window.ONW || {};
(function (ONW) {
  // meta: 参加者のアイコン情報 { 席ID: {uid, av} }（表示専用）
  // 席ID(seat): 参加者の「席」を表す変わらないID。最初に入ったときの peer.id（ルーム作成者だけ "host"）。再接続や、ホストが別の人に代わっても同じ席IDを使い続ける。
  // hostSeat: いまホスト権限を持っている席ID / selfSeat: この端末の席ID / keys: 席ごとの再入室キー（ホスト側だけが持つ）
  const net = { peer: null, conns: {}, hostConn: null, isHost: false, code: "", meta: {}, hostSeat: "host", selfSeat: "", keys: {}, origHost: null, order: [], gen: 0, myKey: "", myName: "", rec: null, xfer: null, frozen: false, snapStr: "", snapPlanned: false, rejoinInfo: null, connecting: false };
  const CH = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const genCode = () => Array.from({ length: 4 }, () => CH[Math.floor(Math.random() * CH.length)]).join("");
  const PREFIX = "onww-";
  // WebRTCの接続設定: 直接接続できない相手同士は中継(TURN)経由で繋ぐ。中継はルーム設定で切り替える（g.turnRelay: "cf"=Cloudflare / "metered"=Metered）
  // Cloudflare の資格情報は最長48時間で失効するので埋め込みできず、発行Workerから開くたびに受け取る。受け取れないときは Metered（固定）の導線に落ちる（作者指示 2026-12-08: Metered の導線は残す）
  const METERED_OPTS = { config: { iceServers: [
    { urls: "stun:stun.relay.metered.ca:80" },
    { urls: "turn:jp.relay.metered.ca:80", username: "2469236e08b0413665cc1a02", credential: "gbP7JdhFarsN7+54" },
    { urls: "turn:jp.relay.metered.ca:80?transport=tcp", username: "2469236e08b0413665cc1a02", credential: "gbP7JdhFarsN7+54" },
    { urls: "turn:jp.relay.metered.ca:443", username: "2469236e08b0413665cc1a02", credential: "gbP7JdhFarsN7+54" },
    { urls: "turns:jp.relay.metered.ca:443?transport=tcp", username: "2469236e08b0413665cc1a02", credential: "gbP7JdhFarsN7+54" },
  ] } };
  const TURN_ISSUER_URL = "https://onww.hurosutonokesin.workers.dev/";   // Cloudflare TURN 資格情報の発行WorkerのURL（2026-12-08 くろはさんがデプロイ）
  let cfIce = null;   // 発行Workerから受け取った Cloudflare の接続先 { servers, exp }（exp はミリ秒）
  let cfFetching = false;
  function refreshTurn() {
    if (!TURN_ISSUER_URL || cfFetching) return;
    if (cfIce && cfIce.exp - Date.now() > 3600000) return;   // まだ1時間以上残っているなら取り直さない
    cfFetching = true;
    const done = () => { cfFetching = false; };
    try {
      fetch(TURN_ISSUER_URL).then((r) => (r.ok ? r.json() : null)).then((j) => {
        const ice = j && j.iceServers;
        if (ice && ice.urls) {
          const urls = (Array.isArray(ice.urls) ? ice.urls : [ice.urls]).filter((u) => typeof u === "string" && !/:53($|\?)/.test(u));   // ポート53は Chrome/Firefox が塞ぐので除く
          if (urls.length) cfIce = { servers: [{ urls, username: ice.username, credential: ice.credential }], exp: Date.now() + 12 * 3600000 };
        }
        done();
      }).catch(done);
    } catch (e) { done(); }
  }
  /** いま使う接続設定。ルーム設定が Metered のときと、Cloudflare の資格情報が無い/期限切れのときは Metered */
  function peerOpts(kind) {
    const g = ONW.game;
    if (kind === "metered") return METERED_OPTS;
    if (kind === "cf" && cfIce && cfIce.exp > Date.now()) return { config: { iceServers: cfIce.servers } };
    if (!kind && g && g.turnRelay === "metered") return METERED_OPTS;
    if (cfIce && cfIce.exp > Date.now()) return { config: { iceServers: cfIce.servers } };
    refreshTurn();
    return METERED_OPTS;
  }
  net.__turn = { opts: peerOpts, refresh: refreshTurn, hasCf: () => !!(cfIce && cfIce.exp > Date.now()) };   // テスト用に公開
  refreshTurn();
  // 夜に自分で操作する役職・朝に使える役職は js/roles/ の各役職ファイル(night 定義)から決まる。ここには役職名を書かない
  const isActive = (r) => ONW.roleIsActive(r);   // 夜に自分で操作する役職か
  /** 夜が明けるときに実行する段階(起床順)。各役職ファイルの night.kind がこのどれかに対応する。段階を増やすときは cpu.js の runNight も同じ名前で合わせる */
  const NIGHT_STAGES = ["seal", "seer", "chesed", "relic", "doppel", "shuffler", "gremlin", "robber", "tm"];   // chesed: ケセド（占いの結果は初期役職で決まるので、占いの直後・入れ替え系より前）
  const G = () => ONW.game;
  const PH = () => ONW.PHASE;
  const byId = (x) => G().players.find((p) => p.id === x);   // 席IDから参加者を引く（broadcastLobbyTyping・abilityHlOf が使う。これが無くて「〇〇が入力中」が ReferenceError で一度も出なかった・作者報告 2026-11-27）
  const rerender = () => ONW.ui.render(G());
  const rn = (r) => ONW.roles.getInfo(r).name;
  /** 役職ファイル(js/roles/*.js)のフックへ渡すコンテキスト。役職ファイルは net.js の中身に直接触らず、ここにある道具だけを使う */
  const RC = () => ({
    g: G(), PH: PH(), hold, send, sendAll, sendSpec, sendSpecInfo, rn, isDead,
    nameOf: (x) => (G().players.find((p) => p.id === x) || {}).name || "?",
    byId: (x) => G().players.find((p) => p.id === x),
    gotInfo, soberInfoLines, soberPeek,
  });
  const TEAM = { village: "村人陣営", wolf: "人狼陣営", third: "第三陣営", dup: "重複役職" };

  net.myId = () => net.selfSeat || (net.peer && net.peer.id) || "";
  /** 実績: 自分が今回新規解除した実績IDをホストへ申告する（js/achievements.js の onResult から呼ばれる） */
  net.reportAchv = function (ids) {
    const msg = { t: "achvreport", ids: (ids || []).filter((x) => typeof x === "string").slice(0, 100) };
    if (!msg.ids.length) return;
    hostSend(msg);
  };
  /** 実績: 装備中の実績が変わったことをホストへ知らせる（ロビー・吹き出しへ即時反映するため。js/achievements.js の equip から呼ばれる） */
  net.reportAchvEquip = function (id) {
    const msg = { t: "achvequip", id: typeof id === "string" ? id : null };
    if (net.isHost) hostRecv(net.selfSeat, msg); else if (net.hostConn) net.hostConn.send(msg);
  };
  const HS = () => net.hostSeat;   // いまホスト権限を持っている席ID
  /** 夜の行動をまだ選んでいない（またはまだ足りない）人の数 */
  const selComplete = (role, sel) => {
    sel = sel || {}; const np = (sel.players || []).length, ng = (sel.graves || []).length;
    const d = ONW.roleDef(role);
    return d && d.night && d.night.complete ? !!d.night.complete(np, ng, sel) : true;   // 選択の条件は各役職ファイル(night.complete)
  };
  const effRole = (g, id) => ONW.mimic.actRole(g, id, g.initialRoles[id]);   // 夜に選べるのは配られた役職の能力だけ（墓荒らしの交換後の能力は朝に使う）
  /** 夜の操作画面に使う役職: 銀狼にハッキングされた人は、思い込んでいる偽の役職（ONW.hack.uiRole）。それ以外は effRole */
  const uiRole = (g, id) => (ONW.hack ? ONW.hack.uiRole(g, id, effRole(g, id)) : effRole(g, id));
  const actDone = (g, id) => selComplete(uiRole(g, id), (g.nightSels || {})[id]);
  // ケミカル: スロット（main=優先カード / sub=もう1枚）ごとの判定。sub は通常の席へ入れ替えて既存判定をそのまま使う
  const chemSlots = (g, id) => (ONW.chemical && ONW.chemical.is(g, id) ? ["main", "sub"] : ["main"]);
  const slotEff = (g, id, slot) => (slot === "sub" ? ONW.chemical.withSlot(g, id, "sub", () => effRole(g, id)) : effRole(g, id));
  const slotUi = (g, id, slot) => (slot === "sub" ? ONW.chemical.withSlot(g, id, "sub", () => uiRole(g, id)) : uiRole(g, id));
  // スロットの夜の選択。sub が通常の席へ出ている間（withSlot の中）は席と overlay の中身が入れ替わっているので読み分ける
  const slotSel = (g, id, slot) => { const swapped = ONW.chemical && ONW.chemical.inSubSlot && ONW.chemical.inSubSlot(g, id); const inSeat = swapped ? slot === "sub" : slot !== "sub"; return inSeat ? (g.nightSels || {})[id] : ((ONW.chemical.ov(g, id) || {}).state || {}).nightSels; };
  const actDoneSlot = (g, id, slot) => selComplete(slotUi(g, id, slot), slotSel(g, id, slot));
  const actDoneAll = (g, id) => chemSlots(g, id).every((s) => !isActive(slotUi(g, id, s)) || actDoneSlot(g, id, s));
  // ---- エージェント／クライアント（js/roles/beta/neutral/proxy_agent.js）----
  // クライアントの能力は「実行者はクライアント席のまま、選択と結果はエージェント」。
  const proxyOf = () => ONW.proxyAgent || null;
  const proxyAgentSeat = (g, client) => (proxyOf() ? proxyOf().agentOf(g, client) : null);   // クライアント→エージェント（孤児は null）
  const proxyClientSeat = (g, agent) => (proxyOf() && proxyOf().active(g, agent) ? proxyOf().clientOf(g, agent) : null);
  const isProxyClient = (g, id) => !!(proxyOf() && proxyOf().isClient(g, id));
  // エージェント本人が代行できない状態（酔い・記憶喪失・ハッキング思い込み）。封印は別に見る
  const proxyAgentBlocked = (g, agent) => ONW.drunkHidden(g, agent) || !!(ONW.amnesia && ONW.amnesia.is(g, agent) && !(ONW.hack && ONW.hack.isFakeUi(g, agent))) || !!(ONW.hack && ONW.hack.isFakeUi(g, agent));
  // 代行で選ぶ夜能力スロット（クライアントの main/sub）。使えるものだけ
  const proxyNightSlots = (g, agent) => { const client = proxyClientSeat(g, agent); if (!client || proxyAgentBlocked(g, agent)) return []; return chemSlots(g, client).filter((slot) => isActive(slotEff(g, client, slot))).map((slot) => ({ slot: "proxy:" + slot, client, cslot: slot, role: slotEff(g, client, slot) })); };
  // ケミカル: 盤面全体を見る自動・受動フックは、優先カードの盤面で1回、全員の「もう1枚」を出した盤面でもう1回走らせる。
  // これで非優先カードの女王・スター・フリーター・妖狐などの自動能力・公開・通知も、もう1枚分として発動する。
  // 2回目は「もう1枚側にその役職（実効役職または配布役職）があるフック」だけに絞り、ケミカルでない人の同じ役職を二重に発動させない。
  // ただし女王・狂った女王は非優先カードが女王でも知らされるため常に対象にする（閲覧資格自体は優先カードの陣営で決まる。作者決定 2026-12-11）。
  const chemSubRoles = (g) => {
    const roles = new Set();
    if (!ONW.chemical) return roles;
    ONW.chemical.holders(g).forEach((id) => {
      roles.add(ONW.chemical.effRoles(g, id)[1]);
      roles.add(ONW.chemical.actRoles(g, id)[1]);
      roles.add(ONW.chemical.roleAt(g, id, "sub"));
      roles.add(ONW.chemical.roleAt(g, id, "sub", true));
    });
    return roles;
  };
  const chemHookWanted = (g, hookId) => {
    if (!ONW.chemical || !ONW.chemical.holders(g).length) return false;
    if (hookId === "queen" || hookId === "mad_queen") return true;
    return chemSubRoles(g).has(hookId);
  };
  /** フック族 name を優先盤面→もう1枚盤面の順に実行する。runHook(h) の戻り値は数値なら合計する（dayAnnounce の待ち時間など） */
  function chemHooks(name, runHook) {
    const g = G();
    let total = 0;
    ONW.roleHooks(name).forEach((h) => { const r = runHook(h); if (typeof r === "number") total += r; });
    if (ONW.chemical && ONW.chemical.holders(g).length) {
      const wanted = ONW.roleHooks(name).filter((h) => chemHookWanted(g, h.id));
      if (wanted.length) ONW.chemical.withAllSub(g, () => { g._chemSubPass = true; try { wanted.forEach((h) => { const r = runHook(h); if (typeof r === "number") total += r; }); } finally { delete g._chemSubPass; } });
    }
    return total;
  }
  net.pendingCount = () => { const g = G(); return (g.players || []).filter((p) => {
    if (p.isCpu || (g.drunkOverlay && g.drunkOverlay[p.id]) || (ONW.amnesia && ONW.amnesia.is(g, p.id) && !(ONW.hack && ONW.hack.isFakeUi(g, p.id)))) return false;
    const own = isProxyClient(g, p.id) ? [] : chemSlots(g, p.id).filter((slot) => isActive(slotUi(g, p.id, slot)));   // クライアント自身は選ばない
    if (own.some((slot) => !actDoneSlot(g, p.id, slot))) return true;
    return proxyNightSlots(g, p.id).some((x) => !actDoneSlot(g, x.client, x.cslot));   // 代行の選択待ちはエージェントで数える
  }).length; };   // 記憶喪失の人は夜の選択待ちに数えない

  // ---- タイマー（ホストの端末が時計）----
  function stopTimer() { const g = G(); if (g.tickId) clearInterval(g.tickId); g.tickId = null; g.tickCb = null; g.tickParked = false; g.tickEndAt = null; }
  function startTimer(sec, onEnd, onTick) {
    const g = G();
    stopTimer();
    g.remain = sec;
    sendAll({ t: "tick", sec }); sendSpec({ t: "tick", sec });
    g.tickCb = { onEnd, onTick };   // 画面を離れて一時停止したあと、同じ終わり方で続きから動かすため
    if (hideHeld) { g.tickParked = true; return; }   // 別アプリで離れている間（ホストだけの試合）は時計を作らず駐車する。戻ってきたら resumeFromHide が駐車中の時計を動かす（離れている間にフェーズが進んで新しい時計が始まっても、裏では進まない）
    // 締切時刻で数える（1秒ごとに1減らす方式だと、ホストの画面が裏に回って setInterval が間引かれたとき、残り時間が実時間より遅れて「投票時間が終わっても進まない」になる。参加者側の表示だけ先に0になる）
    let endAt = Date.now() + sec * 1000, shown = sec;
    g.tickEndAt = endAt;
    const myTick = g.tickId = setInterval(() => {
      if (g.tickId !== myTick) { clearInterval(myTick); return; }   // 取り残された古い時計（ホスト復元などで置き換わったもの）は止める。二重に動くと残り時間が倍速で進み、フェーズ移行も二重に走る
      if (typeof g.remain === "number" && g.remain !== shown) endAt += (g.remain - shown) * 1000;   // 外から残り時間を書き換えられた分（ホクマーの10秒短縮など）は締切にも反映する
      g.tickEndAt = endAt;
      g.remain = Math.ceil((endAt - Date.now()) / 1000);
      shown = g.remain;
      sendAll({ t: "tick", sec: g.remain }); sendSpec({ t: "tick", sec: g.remain });
      // 作者要望（2026-11-26）: 議論の残り20秒からは秒針の音を1秒ごとに鳴らす（ホスト本人の分。参加者・観戦者は tick 受信側で鳴らす）
      try { if (ONW.sound && g.phase === PH().ONLINE_DAY && g.remain >= 1 && g.remain <= 20) ONW.sound.se("tick"); } catch (e) {}
      // 作者報告（2026-11-26）「議論時間から自動で投票時間に行かない」対策: 毎秒処理(onTick)の中の例外でフェーズ遷移(onEnd)が止まらないよう、onTick は例外を飲んでから遷移判定をする
      if (onTick) { try { onTick(g.remain); } catch (e) { if (typeof console !== "undefined" && console.error) console.error("[timer] onTick で例外（遷移は続行します）:", e); } }
      if (g.remain <= 0) { stopTimer(); try { onEnd(); } catch (e) { if (typeof console !== "undefined" && console.error) console.error("[timer] onEnd で例外:", e); if (onEnd === finishVoting && G() === g) forceFinalize("タイマー終了時の例外", e); } }   // 終わり方(onEnd)の中の例外でフェーズ遷移が黙って死なないようにする。投票の終わり方は、結果発表への強制確定フォールバックも効かせる
    }, 1000);
  }
  // ---- 行動完了ボタン（システム設定 actionDoneBtn。作者指示 2026-12-18）----
  // ONのとき夜・朝・夕(投票)はタイマーではなく、生きている人間全員が「行動完了」を押したら次へ進む。
  // CPUはすぐ完了扱い（数えない）。死亡した人・観戦者は押さなくてよい。誰が完了したかは本人以外へ送らない
  // （各人へ送るのは自分の完了状態だけ）。昼の議論・待機時間・役職配布の待ちは今までどおりタイマー（待機時間にボタンは付けない。作者訂正 2026-12-18）。
  let actWait = null;   // ホストだけが持つ待ち状態 { kind, done: {席ID:true}, onEnd }。引き継ぎ用に g.actWaitSnap {kind,done} へ写す
  const actRequiredIds = (g, kind) => kind === "cinderella" ? (g.players || []).filter((p) => !p.isCpu && !isDead(p.id) && g.cinderellaVote && p.id === g.cinderellaVote.picker).map((p) => p.id)   // シンデレラ投票: 靴を拾った人だけ（死亡していても投票できる）
    : (g.players || []).filter((p) => !p.isCpu && !isDead(p.id) && (kind !== "duke" || (g.dukeMeeting && g.dukeMeeting.ids.includes(p.id)))).map((p) => p.id);
  function actWaitMsgFor(id) {
    const g = G();
    if (!actWait) return { t: "actwait", on: false };
    return { t: "actwait", on: true, kind: actWait.kind, need: actRequiredIds(g, actWait.kind).includes(id), done: !!actWait.done[id] };
  }
  function sendActWait() { sendAll((p) => actWaitMsgFor(p.id)); sendSpec(actWait ? { t: "actwait", on: true, kind: actWait.kind, need: false, done: false } : { t: "actwait", on: false }); }
  function clearActWait(notify) {
    const g = G();
    actWait = null; g.actWaitSnap = null;
    if (notify) { sendAll({ t: "actwait", on: false }); sendSpec({ t: "actwait", on: false }); }
  }
  function checkActWait() {
    const g = G();
    if (!actWait || !net.isHost) return;
    if (!actRequiredIds(g, actWait.kind).every((id) => actWait.done[id])) return;
    const onEnd = actWait.onEnd;
    clearActWait(true);
    try { onEnd(); } catch (e) { if (typeof console !== "undefined" && console.error) console.error("[actwait] onEnd で例外:", e); if (onEnd === finishVoting && G() === g) forceFinalize("行動完了時の例外", e); }
  }
  /** 夜・朝・投票の進み方: 行動完了ボタンONなら無限時間で全員の完了を待ち、OFF（と人狼モード）なら今までどおりタイマー。
   *  待機時間（settle）はONでもタイマーのまま（ボタンなし）。
   *  keepDone: 朝の連鎖が終わって朝の待ちを仕掛け直すとき・ホスト引き継ぎのときは、押済みの人をそのままにする */
  function phaseTimer(kind, sec, onEnd, keepDone) {
    const g = G();
    if (ONW.matchLog) ONW.matchLog.record("phase.timer", { kind, sec, actionDoneBtn: !!g.actionDoneBtn });
    if (!g.actionDoneBtn || g.gameMode === "ww" || kind === "settle") { clearActWait(true); startTimer(sec, onEnd); return; }
    const done = keepDone && actWait && actWait.kind === kind ? actWait.done
      : keepDone && g.actWaitSnap && g.actWaitSnap.kind === kind ? { ...(g.actWaitSnap.done || {}) } : {};
    stopTimer();
    g.remain = null;
    actWait = { kind, done, onEnd };
    g.actWaitSnap = { kind, done };
    sendActWait();
    checkActWait();   // 押す人がいない（全員CPU・観戦ホスト等）ときは、そのまま次へ進む
  }
  /** 本人が「行動完了」を押した（画面のボタンから）。押したら取り消せないが、選択・投票先は全員が押すまで変更できる */
  net.actDone = function () {
    const g = G();
    if (!g.actWaitKind || g.actDoneMine || g.actWaitNeed === false) return;
    g.actDoneMine = true;
    rerender();
    hostSend({ t: "act", kind: "actdone", wk: g.actWaitKind });
  };
  net.__actWait = () => actWait;   // テスト用に公開
  function clearTimers() {
    const g = G();
    actWait = null;   // 待ち自体は解く。g.actWaitSnap は残す（ホスト譲渡の失敗時に resumeTimers が押済みを復元するため。次の phaseTimer が上書きする）
    stopTimer();
    if (g.pumpId) clearTimeout(g.pumpId);
    if (g.dayStartId) clearTimeout(g.dayStartId);
    g.dayBegin = null;
    g.pumpId = null; g.dayStartId = null; g.cpuQueue = [];
    Object.keys(cpuVoteWait).forEach((k) => { clearTimeout(cpuVoteWait[k]); delete cpuVoteWait[k]; });   // 考え中のCPUの票は、投票の場面が終わったら取り消す（終わらせるときは先に flushCpuVotes で入れておく）
  }
  function pushChat(name, text, kind) {
    const g = G();
    const entry = { name, text, kind, at: Date.now() };
    // 実績: 吹き出しチャットで名前の横に出す装備中実績（自分の発言は名前の左・他者は右。人間は参加時の自己申告、CPUは試合開始時にランダムで決めた分）
    const sp = (g.players || []).find((p) => p.name === name);
    if (sp) entry.achv = sp.isCpu ? (g.cpuAchv || {})[sp.id] || null : (net.meta[sp.id] || {}).achv || null;
    g.chatLog.push(entry);
    sendAll({ t: "chatlog", log: g.chatLog }); sendSpec({ t: "chatlog", log: g.chatLog });
  }
  /** ロビーチャット（アモアス式）: ホストが集めて全員へ配る。履歴は試合開始で消える（reset側で lobbyChat: [] に戻す） */
  function pushLobbyChat(name, text) {
    const g = G();
    const entry = { name, text, kind: "lobby", at: Date.now() };
    const sp = (g.players || []).find((p) => p.name === name);
    if (sp) entry.achv = sp.isCpu ? null : (net.meta[sp.id] || {}).achv || null;   // 吹き出しの実績印は昼チャットと同じ（メタから刻む）
    (g.lobbyChat = g.lobbyChat || []).push(entry);
    if (g.lobbyChat.length > 200) g.lobbyChat.splice(0, g.lobbyChat.length - 200);
    sendAll({ t: "lobbychatlog", log: g.lobbyChat }); sendSpec({ t: "lobbychatlog", log: g.lobbyChat });
    if (ONW.ui) { if (ONW.ui.updateLobbyChat) ONW.ui.updateLobbyChat(); if (ONW.ui.popChat) ONW.ui.popChat(entry); }   // ホスト自身の画面（ポップ吹き出し＋ログ）
  }
  /** 昼中の死亡の知らせ（呪殺・後追い・心中・王国滅亡・撃たれた）。チャットには流さず、全員の「情報確認」(公開された情報)にだけ載せる。
   *  妖狐か狐憑きか・執行か誤爆かなど、役職や理由が分かる言葉は入れない（名前と死に方だけ） */
  function deathNote(text) {
    const g = G();
    (g.deathNotes = g.deathNotes || []).push(text);
    sendAll({ t: "deathnote", lines: g.deathNotes }); sendSpec({ t: "deathnote", lines: g.deathNotes });
  }
  /** CPUの発言ゲート（作者要望 2026-11-25）: 「CPU AI議論(β版)」(g.cpuAi)がOFFのとき、CPUが話してよいのは次の4種だけ。
   *   1. COボタンでのCO …… it.co（js/cpu.js の cpu.plan が積む「〇〇CO」）
   *   2. 結果開示 …… it.result（COに続く結果の開示。連鎖結果・墓荒らしの結果・昼能力の使用報告(cpuSpeak系)も同じ形式）
   *   3. 情報開示 …… it.result のうち claim.kind が "employed"(フリーターに就職された) / "has_servant"(従者がいる) のもの（2と同じ形式なので一緒に通る）
   *   4. 残り20秒時点での投票先表明 …… it.vote（announceVotes が積む「〇〇に入れようと思います。」）
   *  それ以外（js/cpu-talk.js の議論発言=it.ai の返事・反応・定期発言、および印のない発言）はOFFのとき出さない。
   *  ONのときは従来どおり全部通す。判定は pump（全てのCPU発言が通る単一の出口）で行うので、昼の途中でON/OFFを切り替えても即座に効く */
  const cpuSpeechOk = (g, it) => !!g.cpuAi || !!(it.co || it.result || it.vote);
  net.cpuSpeechOk = cpuSpeechOk;   // 確認用（_wip/cpuQuietCheck.js が使う）
  // シンデレラの結果開示は気まぐれな占い師だけ（作者指示 2026-12-25）: CPUの墓守・魔法使い等が本当の結果として言ってしまう分も出口で止める（占い系claimでシンデレラが出るのは気まぐれだけ）
  const cpuCinderellaOk = (it) => !it.result || !/シンデレラ/.test(`${it.short || ""} ${it.text || ""}`) || it.co === "whimsical_seer" || ["seer", "seer-grave"].includes(it.claim && it.claim.kind);
  /** CPUの発言キュー。1人ずつ順番に話し、人間がCO→結果開示の途中なら待つ */
  function pump() {
    const g = G();
    g.pumpId = null;
    if (hideHeld) { g.pumpId = setTimeout(pump, 500); return; }   // 別アプリで離れている間（ホストだけの試合）はCPUの発言も進めない。戻ってきたら resumeFromHide のあと通常どおり再開する
    if (g.phase !== PH().ONLINE_DAY || !g.cpuQueue.length) return;
    if (Date.now() < (g.holdUntil || 0)) { g.pumpId = setTimeout(pump, 500); return; }
    const it = g.cpuQueue.shift();
    if (isDead(it.p.id)) { g.pumpId = setTimeout(pump, 50); return; }   // 死亡したCPUは発言しない
    if (ONW.muzzle && ONW.muzzle.isMuzzled(g, it.p.id)) { g.pumpId = setTimeout(pump, 50); return; }   // 口封じされたCPUは、発言もCOもしない
    if (ONW.agent && ONW.agent.isSilent(g, it.p.id)) { g.pumpId = setTimeout(pump, 50); return; }   // 代行者: 静観の指令のCPUは、発言もCOもしない（マイクラ版 cpuCanSpeakNow）
    if (ONW.chesed && ONW.chesed.isMuted(g, it.p.id)) {   // ケセド: コーヒータイム中のCPUは発言を後ろ倒しにする（マイクラ版 cpu.js の遅延。捨てずに、コーヒーが終わってから話す）
      if (g.cpuQueue.some((x) => x.p.id !== it.p.id && !isDead(x.p.id) && !(ONW.chesed && ONW.chesed.isMuted(g, x.p.id)))) { g.cpuQueue.push(it); g.pumpId = setTimeout(pump, 50); }
      else { g.cpuQueue.unshift(it); g.pumpId = setTimeout(pump, 1000); }
      return;
    }
    // 狂った狼の対象のCPUがCOボタンで役職COをすると狂人COになる（人間と同じ。続く結果開示は狂人の結果開示に差し替える）
    if (ONW.crazyWolf && ONW.crazyWolf.isTarget(g, it.p.id)) {
      g.crazyForcedCo = g.crazyForcedCo || {};
      if (it.co && it.co !== "madman") { it.co = "madman"; it.text = "狂人CO"; g.crazyForcedCo[it.p.id] = true; }
      else if (it.result && g.crazyForcedCo[it.p.id]) { it.text = "狂わされて狂人COさせられました。"; it.short = "狂わされて狂人CO"; it.claim = { kind: "madman_crazy" }; delete g.crazyForcedCo[it.p.id]; }
    }
    if (!cpuSpeechOk(g, it)) { g.pumpId = setTimeout(pump, 50); return; }   // CPU AI議論OFF: CO・結果/情報開示・投票先表明以外の発言は出さない（捨てて次へ）
    if (!cpuCinderellaOk(it)) { g.pumpId = setTimeout(pump, 50); return; }   // 気まぐれな占い師以外のシンデレラ結果開示は出さない（CO自体は前の発言で済んでいる）
    if (aiEligible(g, it)) { aiSpeak(g, it); return; }   // CPU AI議論(β版): 議論の発言だけ、AIが言い方を自然にしてから話す（js/cpu-ai.js。失敗・遅いときは決まった文のまま）
    speak(g, it);
  }
  /** 1人の発言を出す（チャットに流す・COボードに載せる・ほかのCPUの反応を呼ぶ）。次の発言を必ず予約する */
  function speak(g, it) {
    try {   // 1人の発言の処理で例外が出ても、次の発言を必ず予約する（予約しないと、残りのCPUが二度と話さず議論が止まる。墓荒らしCOの直後で止まった不具合の安全策）
      if (it.co || it.result) pushChat(null, `${it.p.name}: ${it.text}`, "co");   // 人間のCOボタンと同じ表示（「名前: 占い師CO」「名前: 〇〇を占って…」。名前と発言の区切りに「:」を付ける）
      else pushChat(it.p.name, it.text, "chat");
      if (it.co) { boardCo(it.p.id, it.co); sendBoard(); }
      if (it.result) { boardResult(it.p.id, it.short || it.text); sendBoard(); }
      if (it.claim) g.cpuClaims.push({ from: it.p.id, _seg: boardSegId(it.p.id), ...it.claim });   // _seg: そのCOを取り消したら申告も一緒に消すための印
      if (ONW.cpuTalk) { if (it.co) ONW.cpuTalk.onCo(g, it.p.id); if (it.result && it.claim) ONW.cpuTalk.onResult(g, it.p.id, it.claim); }   // CPUのCO・結果開示を見て、ほかのCPUが反応する（js/cpu-talk.js）
      if (it.after) it.after();
    } catch (e) { if (typeof console !== "undefined" && console.error) console.error("[pump] CPUの発言の処理で例外（キューは続行します）:", e); }
    g.pumpId = setTimeout(pump, it.gap || 2000);
  }
  // ---- CPU AI議論(β版): 発言の言い換え（3of4-b） ----
  // AIを通すのは、js/cpu-talk.js が積んだ議論の発言(it.ai)だけ。COボタンのCO・結果開示(it.co / it.result)・投票予告は、決まった文のまま（中身をAIに触らせない）。
  const AI_WAIT = -1;   // AIの言い換えを待っている間の pumpId の印（enqueue が二重に pump を始めないようにする）
  const aiEligible = (g, it) => !!(it.ai && !it.co && !it.result && g.cpuAi && net.isHost && ONW.cpuAi && ONW.cpuAi.usable && ONW.cpuAi.usable());
  function aiCtx(g, p) {
    const roleNames = (ONW.ROLE_ORDER || []).map((id) => { try { return ONW.roles.getInfo(id).name; } catch (e) { return null; } }).filter(Boolean);
    return { name: p.name, names: g.players.map((q) => q.name), roleNames };
  }
  function aiSpeak(g, it) {
    const q = g.cpuQueue;
    g.pumpId = AI_WAIT;
    let pr;
    try { pr = ONW.cpuAi.rephrase(it.text, aiCtx(g, it.p)); } catch (e) { pr = Promise.resolve({ ok: false, reason: "例外" }); }
    Promise.resolve(pr).then((r) => r, () => ({ ok: false, reason: "例外" })).then((r) => {
      if (g.cpuQueue !== q || g.phase !== PH().ONLINE_DAY) return;   // 待っている間に昼が終わった・やり直された・引き継ぎで作り直された: この発言は捨てる
      if (g.pumpId !== AI_WAIT) { g.cpuQueue.unshift(it); return; }   // 待っている間に止められた(別アプリ中の一時停止など): 戻すだけ。再開のときに順番どおり話す
      g.pumpId = null;
      if (isDead(it.p.id) || (ONW.muzzle && ONW.muzzle.isMuzzled(g, it.p.id)) || (ONW.agent && ONW.agent.isSilent(g, it.p.id))) { g.pumpId = setTimeout(pump, 50); return; }
      if (ONW.chesed && ONW.chesed.isMuted(g, it.p.id)) { g.cpuQueue.unshift(it); g.pumpId = setTimeout(pump, 1000); return; }   // ケセド: 言い換えを待っている間にコーヒータイムが続いていたら、発言を戻して後ろ倒しにする
      if (!cpuSpeechOk(g, it)) { g.pumpId = setTimeout(pump, 50); return; }   // 言い換えを待っている間にCPU AI議論がOFFにされたら、議論の発言は出さない（発言ゲート）
      if (r && r.ok && r.text) { it.text = r.text; ONW.cpuAi.lastRephrased = { from: it.p.name, at: Date.now() }; }   // 失敗・遅い・不合格のときは、決まった文のまま
      it.ai = false;   // もう言い換えた(または諦めた)。待たされて戻ってきても、二度は通さない
      if (Date.now() < (g.holdUntil || 0)) { g.cpuQueue.unshift(it); g.pumpId = setTimeout(pump, 500); return; }   // AIを待っている間に人間がCO→結果開示を始めた: 待ってから話す
      speak(g, it);
    });
  }
  function enqueue(items) {
    const g = G();
    if (g.dbg && g.dbg.cpuTalkOff) return;   // デバッグ: CPU議論発言OFF
    g.cpuQueue.push(...items);
    if (!g.pumpId) pump();                     // 最初の発言はラグなしで即座に
  }
  net.cpuEnqueue = (items) => enqueue(items);   // js/cpu-talk.js（CPUの会話）が、返事・反応の発言をこのキューに積むための入口
  function announceVotes() {
    const g = G();
    if (g.announced) return;
    g.announced = true;
    enqueue(g.players.filter((p) => p.isCpu).map((p) => {
      const a = ONW.cpu.announceVote(g, p);
      return { p, text: a.text, vote: true, gap: 1500 };   // vote: 残り20秒の投票先表明の印（CPU AI議論OFFでも出す。発言ゲート cpuSpeechOk が見る）
    }));
  }

  // ---- 送信 ----
  // 最終結果の「情報確認」用: 昼のうちに本人へ届く通知（再入室の作り直しには含まれないもの）をホストが席ごとに覚えておく
  const INFO_DAY = new Set(["observeday", "poetday", "insomday", "jobcut", "servantday", "carmenday", "jobday", "mindday", "senseday", "queenup", "crownup", "muzzle", "sealday", "sheriffdone", "blackfoxdone", "thiefdone", "fairydone", "icarusdone", "icarusnote", "goranshindone", "exchdone", "libradone", "predsaved", "revday", "lawyerday", "yomidone", "yomitold", "hokmadone", "agentdone", "wagererdone", "hackday", "vanityaware", "cinderellaaware", "beggarnews", "magiciannews", "mgdarknews", "chesednews", "photoday", "hotarunews", "ratdone", "sheepdone", "mediumdone", "counseldone", "counseltold", "rendone", "psydone", "bellnews", "donutnews", "screwnews", "oraclenews", "trapday", "mpnews", "hakamoriday", "hakamorinews", "agentnews", "sealnews"]);   // hakamoriday: 墓守への昼の荒らされ通知（墓守本人だけ。情報確認に載せる）   // trapday: 罠師の罠を踏んだ通知（踏んだ本人だけ。情報確認に載せる）   // photoday: 三月なのかの写真（情報確認で見返せる）   // hotarunews: ホタルの開拓者通知・銀狼へのサム通知（酔い覚めで届く分。情報確認に載せる）   // 保安官・盗賊・交換者が昼に使った能力も、結果画面の情報確認に載せる
  // 「昼に / 夕に」で一気に飛ぶとき: 朝の開示・待機時間の演出・口封じの演出は出さない（昼になってから出て開きっぱなしになるため）。中身は quiet で届き、情報確認には載る
  const JUMP_QUIET = new Set(["morning", "settle", "muzzle"]);
  function send(id, msg) {
    if (net.isHost && net._proxyReply && msg && id === net._proxyReply.client && (/(ok|done)$/.test(msg.t || "") || msg.t === "ack" || msg.t === "sealday" || msg.t === "predsaved" || msg.t === "photoday" || msg.t === "hotarunews" || msg.t === "mindday" || msg.t === "senseday" || msg.t === "jobday" || msg.t === "trapday" || msg.t === "vanityaware" || (msg.t === "blackfoxfx" && !msg.forTarget))) { id = net._proxyReply.agent; msg = { ...msg, proxy: true }; }   // エージェント代行: クライアント宛の能力の返事はエージェントへ（結果はエージェントだけが知る）
    if (net.isHost && net._jump && msg && JUMP_QUIET.has(msg.t) && !msg.quiet) msg = { ...msg, quiet: true };
    if (net.isHost && msg && INFO_DAY.has(msg.t) && G().inGame) { const g = G(); g.infoDay = g.infoDay || {}; (g.infoDay[id] = g.infoDay[id] || []).push(msg); if (msg.t === "predsaved") g.infoDay[id] = g.infoDay[id].filter((x) => x.t !== "predsaved" || x === msg); }
    if (net.isHost && ONW.matchLog) ONW.matchLog.outbound(id, msg);
    if (net.isHost && id === net.selfSeat) { try { return onMsg(msg); } catch (e) { if (typeof console !== "undefined" && console.error) console.error("[send] 自席の処理で例外（進行は止めません）:", e); } return; }   // 自分（ホスト）の席は通信せずに直接届ける。例外で進行全体が止まらないよう隔離する（2026-11-29 夜→朝が止まる事故対策）
    const c = net.conns[id];
    if (c && c.open) { try { c.send(msg); } catch (e) {} }   // 閉じかけの接続への送信で例外が出ても、他の人への送信・進行は止めない
  }
  function sendAll(fn) {
    const g = G(), list = g.hostSpec && g.inGame ? [...g.players, { id: net.selfSeat, name: "", isCpu: false }] : g.players;   // 観戦中のホストにも進行を流す
    list.forEach((p) => send(p.id, typeof fn === "function" ? fn(p) : fn));
    if (typeof fn !== "function" && fn && fn.t === "tick") return;
    scheduleSnap();   // 後継者へ進行状態を送る（まとめて少し後に）
  }

  // ---- 受信（ホスト・参加者共通：自分の画面を更新する）----
  net.onMsg = (d, quiet) => onMsg(d, quiet);   // テスト用に公開

  // 設定変更通知（アモアス式・2026-12-25）: ロビー同期の前後で設定を比べ、変わった分だけ参加者へ短く知らせる
  let pendingPresetNotice = null;   // プリセット読み込みの通知（次のロビー配布に1回だけ乗せる。保存・削除・名前変更は通知しない）
  function setSnap(g) {
    return JSON.parse(JSON.stringify({ counts: g.roleCounts || {}, vsize: g.villageSize, cpu: g.cpuCount, grave: g.graveCount, sgrave: g.seerGraveCount, fsgrave: g.fakeSeerGraveCount ?? g.seerGraveCount, msgrave: g.madSeerGraveCount ?? g.seerGraveCount, timers: g.timers || {}, drunk: g.drunkCount || 0, drunkp: g.drunkChance ?? 100, drunkps: g.drunkChances || [], lover: g.loverCount || 0, loverp: g.loverChance ?? 100, loverps: g.loverChances || [], amnesia: g.amnesiaCount || 0, amnesiap: g.amnesiaChance ?? 100, amnesiaps: g.amnesiaChances || [], chemical: g.chemicalCount || 0, chemicalp: g.chemicalChance ?? 100, chemicalps: g.chemicalChances || [], tfw: g.transformWeights || {}, tfwo: g.transformWeightsOld || {}, tfmode: g.transformWeightMode === "old" ? "old" : "new", tfm: g.transformMax || {}, off: g.transformOff || [], adn: g.addonsOn || [], reveal: g.revealTransforms !== false, revm: !!g.revealManualRoles, wlf: g.winLadderFx !== false, cand: g.transformCandidates !== false, fake: !!g.fakeWolfWhenNoWolf, acd: g.actionDoneBtn === true, bub: g.bubbleChat === true, smkA: !!g.smokeHideAbility, smkV: !!g.smokeHideVote, mvote: g.mayorVoteCount ?? 2, mmvote: g.madMayorVoteCount ?? 2, asg: g.assignOn === true, asgRange: g.assignRange || {}, asgChance: g.assignChance || {}, dbg: !!g.debugOn, turn: g.turnRelay === "metered" ? "metered" : "cf", mode: g.gameMode === "ww" ? "ww" : "onw", cpuNames: g.cpuNames || [], ww: { comm: g.wwComm !== false, selfBite: g.wwSelfBite === true, noBite: g.wwNoBite !== false, firstDivine: g.wwFirstDivine || "random", repeatGuard: g.wwRepeatGuard === true, runoff: g.wwRunoff !== false, runoffSpeech: g.wwRunoffSpeech === true, defenseStyle: g.wwDefenseStyle === "all" ? "all" : "solo", tieLimit: g.wwTieLimit || 2, tieAction: g.wwTieAction === "random" ? "random" : "none", voteReveal: g.wwVoteReveal !== false, voteStyle: g.wwVoteStyle || "simul", voteReason: g.wwVoteReason === true } }));
  }
  function setDiffLines(a, b) {
    const lines = [], rn = (id) => (ONW.roles && ONW.roles.getInfo(id) ? ONW.roles.getInfo(id).name : id);
    const CIRC = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩"];
    const keys = new Set([...Object.keys(a.counts), ...Object.keys(b.counts)]);
    keys.forEach((k) => { const x = a.counts[k] || 0, y = b.counts[k] || 0; if (x !== y) lines.push([`role:${k}`, `配役: ${rn(k)} ${y}枚`]); });
    const num = (key, label, unit) => { if (a[key] !== b[key]) lines.push([key, `${label}: ${b[key]}${unit}`]); };
    num("vsize", "村の人数", "人"); num("cpu", "CPU", "人"); num("grave", "墓地", "枚"); num("sgrave", "占い師の墓地占い", "枚"); num("fsgrave", "偽占い師の墓地占い", "枚"); num("msgrave", "狂った占い師の墓地占い", "枚");
    num("drunk", "酔っ払い", "人"); num("lover", "恋人", "組"); num("amnesia", "記憶喪失", "人"); num("chemical", "ケミカル", "人");
    num("mvote", "メイヤーの票数", "票"); num("mmvote", "狂ったメイヤーの票数", "票");
    // 重複役職の枠ごとの確率（書いていない枠は全体の確率。それも無ければ100%）
    [["drunk", "酔っ払い", "酔う確率"], ["lover", "恋人", "恋人になる確率"], ["amnesia", "記憶喪失", "記憶喪失になる確率"], ["chemical", "ケミカル", "ケミカルになる確率"]].forEach(([kind, name, label]) => {
      const baseA = a[kind + "p"] ?? 100, baseB = b[kind + "p"] ?? 100;
      const arrA = a[kind + "ps"] || [], arrB = b[kind + "ps"] || [], n = Math.max(arrA.length, arrB.length, a[kind] || 0, b[kind] || 0);
      const slotLines = [];
      for (let k = 0; k < n; k++) { const x = arrA[k] ?? baseA, y = arrB[k] ?? baseB; if (x !== y) slotLines.push([`dup:${kind}:${k}`, `${name} ${CIRC[k] || k + 1}${label}: ${y}%`]); }
      if (slotLines.length) lines.push(...slotLines); else if (baseA !== baseB) lines.push([kind + "p", `${name}確率: ${baseB}%`]);
    });
    const tlabel = { deal: "役職配布時間", night: "夜時間", morning: "朝時間", settle: "待機時間", day: "昼・議論時間", vote: "夕方・投票時間" };
    Object.keys(tlabel).forEach((k) => { if (a.timers[k] !== b.timers[k]) lines.push([`timer:${k}`, `${tlabel[k]}: ${b.timers[k]}秒`]); });
    if (a.tfmode !== b.tfmode) lines.push(["tfmode", `変化率: ${b.tfmode === "old" ? "旧方式" : "新方式"}`]);
    const tfKeys = new Set([...Object.keys(a.tfw), ...Object.keys(b.tfw)]);
    tfKeys.forEach((k) => { const x = a.tfw[k] ?? 8, y = b.tfw[k] ?? 8; if (x !== y) { const [base, t] = k.split(":"); lines.push([`tfw:${k}`, `${rn(base)}の候補 ${rn(t)}: ${y * 10}%`]); } });
    const tfOldKeys = new Set([...Object.keys(a.tfwo || {}), ...Object.keys(b.tfwo || {})]);
    tfOldKeys.forEach((k) => { const x = (a.tfwo || {})[k] ?? 0, y = (b.tfwo || {})[k] ?? 0; if (x !== y) { const [base, t] = k.split(":"); lines.push([`tfwo:${k}`, `${rn(base)}の候補 ${rn(t)}: ${y > 0 ? "+" : ""}${y}`]); } });
    const tmKeys = new Set([...Object.keys(a.tfm), ...Object.keys(b.tfm)]);
    tmKeys.forEach((k) => { const x = a.tfm[k], y = b.tfm[k]; if (x !== y) { const [base, t] = k.split(":"); lines.push([`tfm:${k}`, `${rn(base)}の候補 ${rn(t)}: 最大${y === 0 || y == null ? "∞" : y}人`]); } });
    const offA = new Set(a.off), offB = new Set(b.off);
    offB.forEach((k) => { if (!offA.has(k)) { const [base, t] = k.split(":"); lines.push([`off:${k}`, `${rn(base)}の候補 ${rn(t)}: ${b.tfmode === "old" ? "OFF" : "0%"}`]); } });
    offA.forEach((k) => { if (!offB.has(k)) { const [base, t] = k.split(":"); lines.push([`off:${k}`, `${rn(base)}の候補 ${rn(t)}: ON`]); } });
    const adnName = (id) => { const d = ONW.addons && ONW.addons.byId(id); return d ? ONW.addons.label(d) : id; };
    const adnA = new Set(a.adn), adnB = new Set(b.adn);
    adnB.forEach((id) => { if (!adnA.has(id)) lines.push([`adn:${id}`, `ベータ役職 ${adnName(id)}: ON`]); });
    adnA.forEach((id) => { if (!adnB.has(id)) lines.push([`adn:${id}`, `ベータ役職 ${adnName(id)}: OFF`]); });
    const bool = (key, label) => { if (a[key] !== b[key]) lines.push([key, `${label}: ${b[key] ? "ON" : "OFF"}`]); };
    bool("reveal", "変化公開"); bool("revm", "手動配役を変化公開に表示"); bool("wlf", "勝利の乗っ取り演出"); bool("cand", "変化候補表示"); bool("fake", "狂人昇格"); bool("acd", "行動完了ボタン"); bool("bub", "吹き出しチャット"); bool("smkA", "煙幕で能力対象を隠す"); bool("smkV", "煙幕で投票対象を隠す"); bool("asg", "アサイン設定"); bool("dbg", "デバッグモード");
    if (a.mode !== b.mode) lines.push(["mode", `ゲームモード: ${b.mode === "ww" ? "人狼モード" : "ワンナイト人狼"}`]);
    // アサイン設定: 陣営ごとの最少・最大人数と、役職の札ごとの出る確率
    [["village", "村人陣営"], ["wolf", "人狼陣営"], ["third", "第三陣営"]].forEach(([t, name]) => {
      const ra = (a.asgRange || {})[t] || [0, 0], rb = (b.asgRange || {})[t] || [0, 0];
      if (ra[0] !== rb[0]) lines.push([`asgRange:${t}:0`, `アサイン ${name}の最少人数: ${rb[0]}人`]);
      if (ra[1] !== rb[1]) lines.push([`asgRange:${t}:1`, `アサイン ${name}の最大人数: ${rb[1]}人`]);
    });
    const chKeys = new Set([...Object.keys(a.asgChance || {}), ...Object.keys(b.asgChance || {})]);
    chKeys.forEach((r) => { const arrA = (a.asgChance || {})[r] || [], arrB = (b.asgChance || {})[r] || [], n = Math.max(arrA.length, arrB.length); for (let k = 0; k < n; k++) { const x = arrA[k] ?? 100, y = arrB[k] ?? 100; if (x !== y) lines.push([`asgChance:${r}:${k}`, `アサイン ${rn(r)} ${CIRC[k] || k + 1}出る確率: ${y}%`]); } });
    // CPUの名前（空に戻したら初期名）。CPU人数が変わったときは、名前の詰まり直しを名前変更として知らせず、CPU人数の通知だけにする
    if (a.cpu === b.cpu) {
      const cnN = Math.max((a.cpuNames || []).length, (b.cpuNames || []).length);
      for (let i = 0; i < cnN; i++) { const x = (a.cpuNames || [])[i] || "", y = (b.cpuNames || [])[i] || ""; if (x !== y) lines.push([`cpuName:${i}`, `CPU${i + 1}の名前: ${y || `CPU${i + 1}`}`]); }
    }
    // 人狼モードのルール設定
    const wwBool = [["comm", "内通"], ["selfBite", "自襲撃"], ["noBite", "噛みなし"], ["repeatGuard", "連続護衛"], ["runoff", "決選投票"], ["runoffSpeech", "決選弁明"], ["voteReason", "投票理由タイム"], ["voteReveal", "投票先開示"]];
    wwBool.forEach(([k, label]) => { if (a.ww[k] !== b.ww[k]) lines.push([`ww:${k}`, `${label}: ${b.ww[k] ? "ON" : "OFF"}`]); });
    const wwSel = [["firstDivine", "初日占い", { none: "なし", normal: "あり", random: "ラン白" }], ["defenseStyle", "決選弁明の方式", { solo: "一人ずつ", all: "全員同時" }], ["tieAction", "同数リミット到達時", { none: "追放なし", random: "ランダムで1人追放" }], ["voteStyle", "投票方式", { simul: "一斉投票", handFree: "挙手制自由投票", handOrder: "挙手制順番投票", maxTournament: "最大トーナメントルール" }]];
    wwSel.forEach(([k, label, map]) => { if (a.ww[k] !== b.ww[k]) lines.push([`ww:${k}`, `${label}: ${map[b.ww[k]] || b.ww[k]}`]); });
    if (a.ww.tieLimit !== b.ww.tieLimit) lines.push(["ww:tieLimit", `同数リミット: ${b.ww.tieLimit}回`]);
    return lines;
  }
  function onMsg(d, quiet) {
    const g = G();
    if (d.t === "batch") { (d.msgs || []).forEach((m) => onMsg(m, true)); rerender(); return; }
    if (d.proxy) { g.proxyDay = true; g.proxyDayOpen = true; } else if (d.t && /ok$/.test(d.t)) g.proxyDayOpen = false;   // 代行の昼能力画面: 見出しに（代行）を付ける（ui.abHead）
    if (d.t === "night" && d.proxy) g.proxyDay = true;
    if (d.t === "abhl") g.proxyDay = !!d.p;
    if (d.t === "proxyday") { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); }   // 再入室: 複数のメッセージをまとめて反映（途中の画面を出さない）
    if (d.t && d.t.indexOf("ww") === 0 && ONW.ww && ONW.ww.onMsg) { if (ONW.ww.onMsg(g, d)) return; }   // 人狼モード: 専用メッセージは js/ww/werewolf.js が処理する
    if (d.t === "spectate") { if (d.phase === PH().ONLINE_ROLE) g.dealStart = Date.now(); Object.assign(g, { tfShown: true, tfIntro: false, isSpectator: true, myShoe: false, shoeVisibleId: null, cinderellaVotePicker: null, isDead: false, specInfo: null, ghostLog: d.ghost || [], chatTab: "main", debugOn: !!d.dbg, specPhase: d.phase, chatLog: d.log || [], boardView: d.board || [], tfView: d.tf || null, remain: d.remain, phase: PH().ONLINE_SPECTATE }); }
    if (d.t === "spectate" && ONW.presence) ONW.presence.sync();   // Discord連携: 観戦でも試合開始を送る（js/presence.js）
    if (d.t === "spectate" && d.phase === PH().ONLINE_ROLE && ONW.replay) ONW.replay.onMatchStart(g.dealStart);   // 観戦で次の試合が始まっても仮解除を確定する
    if (d.t === "specphase") { if (g.phase === PH().ONLINE_RESULT) return; g.specPhase = d.phase; g.remain = null; g.phase = PH().ONLINE_SPECTATE; }
    // CPU AI議論(β版)は作者指示（2026-11-26）で廃止: 下のロビー受信では d.cai を読まず、g.cpuAi を常に false にする（ONを持ち込ませない）
    const setPrev = (d.t === "lobby" && !net.isHost && g.phase === PH().LOBBY && g.roleCounts) ? setSnap(g) : null;
    if (d.t === "lobby" && !(net.isHost && g.inGame && g.phase !== PH().ONLINE_RESULT)) { g.deckCnt = null; g.smokeOn = false; g.dukeIds = null; g.myShoe = false; g.shoeVisibleId = null; g.cinderellaVotePicker = null; g.isSpectator = false; g.isDead = false; g.specInfo = null; g.chatTab = "main"; g.lobbyPlayers = ONW.account.sanitizePlayers(d.players); g.lobbyChat = d.lchat || []; if (ONW.ui && ONW.ui.lobbyChatSeen) ONW.ui.lobbyChatSeen(); ONW.account.setAvatarMap(g.lobbyPlayers); g.meIndex = d.me; g.roleCounts = d.counts; g.fakeWolfWhenNoWolf = d.fake; g.turnRelay = d.turn === "metered" ? "metered" : "cf"; g.gameMode = d.mode === "ww" && !ONW.WW_LOCKED ? "ww" : "onw"; if (d.ww) { g.wwComm = d.ww.comm !== false; g.wwSelfBite = d.ww.selfBite === true; g.wwNoBite = d.ww.noBite !== false; g.wwFirstDivine = ["none", "normal", "random"].includes(d.ww.firstDivine) ? d.ww.firstDivine : "random"; g.wwRepeatGuard = d.ww.repeatGuard === true; g.wwRunoff = d.ww.runoff !== false; g.wwRunoffSpeech = d.ww.runoffSpeech === true; g.wwDefenseStyle = d.ww.defenseStyle === "all" ? "all" : "solo"; g.wwTieLimit = Math.max(1, Math.min(5, d.ww.tieLimit || 2)); g.wwTieAction = d.ww.tieAction === "random" ? "random" : "none"; g.wwVoteReveal = d.ww.voteReveal !== false; g.wwVoteStyle = ["simul", "handFree", "handOrder", "maxTournament"].includes(d.ww.voteStyle) ? d.ww.voteStyle : "simul"; g.wwVoteReason = d.ww.voteReason === true; } g.wwView = null; g.wwWolfLog = []; g.wwChannel = "main"; g.villageSize = d.vsize || 4; g.cpuCount = d.cpu; g.graveCount = d.grave; g.seerGraveCount = d.sgrave; g.fakeSeerGraveCount = d.fsgrave ?? d.sgrave; g.madSeerGraveCount = d.msgrave ?? d.sgrave; g.mayorVoteCount = d.mvote ?? 2; g.madMayorVoteCount = d.mmvote ?? 2; g.drunkCount = d.drunk || 0; g.drunkChance = d.drunkp ?? 100; g.drunkChances = ONW.assign.sanitizeDup(d.drunkps, "drunk"); g.loverCount = d.lover || 0; g.loverChance = d.loverp ?? 100; g.loverChances = ONW.assign.sanitizeDup(d.loverps, "lover"); g.amnesiaCount = d.amnesia || 0; g.amnesiaChance = d.amnesiap ?? 100; g.amnesiaChances = ONW.assign.sanitizeDup(d.amnesiaps, "amnesia"); g.chemicalCount = d.chemical || 0; g.chemicalChance = d.chemicalp ?? 100; g.chemicalChances = ONW.assign.sanitizeDup(d.chemicalps, "chemical"); g.timers = { deal: 5, settle: 5, ...d.timers }; g.revealTransforms = d.reveal; g.revealManualRoles = !!d.revm; g.winLadderFx = d.wlf !== false; g.bubbleChat = d.bub === true; g.actionDoneBtn = d.acd === true; g.cpuAi = false; g.smokeHideAbility = !!(d.smk && d.smk[0]); g.smokeHideVote = !!(d.smk && d.smk[1]); g.transformCandidates = d.cand; g.transformOff = d.off || []; g.transformWeights = ONW.roles && ONW.roles.sanitizeTfWeights ? ONW.roles.sanitizeTfWeights(d.tfw) : {}; g.transformWeightsOld = ONW.roles && ONW.roles.sanitizeTfWeightsOld ? ONW.roles.sanitizeTfWeightsOld(d.tfwo) : {}; g.transformWeightMode = d.tfmode === "old" ? "old" : "new"; g.transformMax = ONW.roles && ONW.roles.sanitizeTfMax ? ONW.roles.sanitizeTfMax(d.tfm) : {}; g.addonsOn = Array.isArray(d.adn) ? d.adn.filter((id) => ONW.addons && ONW.addons.byId(id)) : []; g.cpuNames = d.cpuNames || []; g.cpuLobbyAchv = (Array.isArray(d.cpuAchv) ? d.cpuAchv : []).slice(0, 14).map((id) => (typeof id === "string" && ONW.achievements && ONW.achievements.def(id) ? id : null)); ONW.assign.unpack(g, d.asg); g.debugOn = !!d.dbg; const keepRes = g.phase === PH().ONLINE_RESULT && net.rejoinedAt && Date.now() - net.rejoinedAt < 8000 && ONW.ui.hasLastResult(g); g.phase = PH().LOBBY; g.remain = null; g.actWaitKind = null; g.actDoneMine = false; if (keepRes) g.viewResult = true; }
    if (setPrev && ONW.ui && ONW.ui.settingsNotice) { const ls = setDiffLines(setPrev, setSnap(g)); if (typeof d.preset === "string" && d.preset) ls.push(["preset", `プリセットを「${d.preset.slice(0, 20)}」に変更`]); if (ls.length) ONW.ui.settingsNotice(ls); }
    if (d.t === "lobby" && ONW.presence) ONW.presence.sync();   // Discord連携: ロビー到着・人数変化を送る（js/presence.js）   // 結果画面のまま切れて、戻ったらもうロビーだった: 結果画面を開いたままにする（「ロビーに戻る」を押すまで）
    if (d.t === "actwait") { g.actWaitKind = d.on ? d.kind : null; g.actDoneMine = !!d.done; g.actWaitNeed = d.need !== false; if (d.on) g.remain = null; }   // 行動完了ボタン: 自分の完了状態だけが届く（誰が完了したかは見えない）
    if (d.t === "noop") return;   // 何も出さない人へ送る空のメッセージ（ハッキングされた人にだけ出す公開演出で、その人の目線では何もないとき）
    if (d.t === "tfskip") { ONW.stage.skipPaper(); return; }   // ホストが変化公開をスキップした → 全員の紙を飛ばす
    if (d.t === "resskip") { if (!net.isHost && ONW.stage) ONW.stage.skipResult(); return; }   // ホストが結果発表をスキップした → 全員ぶん飛ばす（ホスト自身は net.skipResult で直接飛ばす）
    if (d.t === "tick") { g.remain = d.sec; tkAuth = d.sec; tkAt = Date.now(); tkOff = 0; ONW.ui.updateTimer(); try { if (ONW.sound && (g.phase === PH().ONLINE_DAY || (g.phase === PH().ONLINE_SPECTATE && g.specPhase === PH().ONLINE_DAY)) && d.sec >= 1 && d.sec <= 20) ONW.sound.se("tick"); } catch (e) {}   // 作者要望（2026-11-26）: 議論の残り20秒からは秒針の音を1秒ごとに鳴らす
      if (d.sec <= 3 && g.phase === PH().ONLINE_MORNING && !g.settling && ONW.stage.morningChemEnd) ONW.stage.morningChemEnd();   // 朝の残り3秒: ケミカル占いの2枚は、同時に裏に戻して1枚に戻るセットを先に始める
      if (d.sec <= 1 && g.phase === PH().ONLINE_MORNING && !g.settling && ONW.stage.morningEnd) ONW.stage.morningEnd(); return; }   // 朝の残り1秒: 朝にめくれた面を裏に戻す（待機時間の演出と重ならないように）
    if (d.t === "coboard") { g.boardView = d.board || []; g.tfView = d.tf || null; ONW.ui.updateBoard(); ONW.stage.sync(g); return; }
    if (d.t === "comyco") { g.myCo = d.myCo || null; g.myViaRole = null; return; }   // CO取り消しのあと、自分の最終COをホストの盤面に合わせる
    if (d.t === "specinfo") { g.specInfo = d.info || null; g.myShoe = false; g.shoeVisibleId = (d.info && d.info.shoe) || null;   /* 観戦者: ガラスの靴はシンデレラ投票が始まってからだけ拾い主の下に見える。前の試合の表示は残さない */ g.mimicView = (d.info && d.info.mimicMap) || {}; g.cloneView = (d.info && d.info.cloneMap) || {}; g.personaView = (d.info && d.info.personaMap) || {}; if (ONW.ui.isSpecDeal(g)) ONW.ui.render(g); ONW.ui.updateSpecInfo(); ONW.stage.sync(g); return; }   // 観戦者: 全員の役職・夜の行動・投票
    if (d.t === "ghostlog") { g.ghostLog = d.log || []; ONW.ui.updateChat(); return; }                              // 霊界チャット
    if (d.t === "dead") { g.isDead = !!d.v; if (d.v) { g.chatTab = "ghost"; g.ghostLog = d.log || g.ghostLog || []; } else if (g.chatTab === "ghost") g.chatTab = "main"; }   // v:false = スティーブの復活（霊界チャットから村のチャットに戻る）
    if (d.t === "steverevive") { if (ONW.stage && ONW.stage.steveRevive) ONW.stage.steveRevive(d); }   // 不死のトーテムの演出（3of4 で stage に足す。ここは受け口だけ）   // 昼中に死亡した（霊界チャットに入る）
    if (d.t === "chatlog") { g.chatLog = d.log; ONW.ui.updateChat(); return; }
    if (d.t === "lobbychatlog") { g.lobbyChat = d.log || []; if (ONW.ui) { if (ONW.ui.updateLobbyChat) ONW.ui.updateLobbyChat(); const last = g.lobbyChat[g.lobbyChat.length - 1]; if (last && ONW.ui.popChat) ONW.ui.popChat(last); } return; }
    if (d.t === "lobbychatack") { if (net._lobbyAck) net._lobbyAck(d.cid); return; }   // ロビーチャット: ホストの受信確認（送信側が入力欄を消してよい合図）
    if (d.t === "lobbytyping") { g.lobbyTypingNames = d.names || []; g.lobbyTypingAt = Date.now(); if (ONW.ui && ONW.ui.updateLobbyTyping) ONW.ui.updateLobbyTyping(); return; }
    if (d.t === "tpchatlog") { g.tpLogView = d.log || []; ONW.ui.updateChat(); return; }
    if (d.t === "whisperchatlog") { g.whisperLogView = d.log || []; ONW.ui.updateChat(); return; }   // 囁き: 見える人にだけ届く（ホストが宛先ごとに絞って送る。送信者名は入っていない）
    if (d.t === "whisperset") { g.myWhisper = !!d.can; if (!g.myWhisper) g.whisperMode = false; if (ONW.ui && ONW.ui.render) ONW.ui.render(g); return; }   // 囁き: 自分が送信できるかどうか（昼のカード移動・酔い覚めで変わる）
    if (d.t === "whisperchatnote") { g.chatLog = [...(g.chatLog || []), { name: null, text: d.text || "囁きは届きませんでした。", kind: "co" }]; if (ONW.ui && ONW.ui.render) ONW.ui.render(g); return; }   // テレパシー: 成分のメンバーと観戦者にだけ届く（ホストが宛先ごとに絞って送る）
    if (d.t === "telepathyset") { const wasTp = !!(g.myTelepathy && g.myTelepathy.length > 1); g.myTelepathy = d.members || null; if (!g.myTelepathy) { g.tpMode = false; if (wasTp && !g.isDead) g.chatLog = [...(g.chatLog || []), { name: null, text: "テレパシーが切れました。", kind: "co" }]; } if (ONW.ui && ONW.ui.render) ONW.ui.render(g); return; }   // テレパシー: 自分の成分が分かった（昼のカード移動・酔い覚め・相手の死亡で切れた場合も含む。切れたら通常チャットに戻し、繋がっていた人には知らせる）
    if (d.t === "tpchatnote") { g.chatLog = [...(g.chatLog || []), { name: null, text: d.text || "テレパシーは届きませんでした。", kind: "co" }]; if (ONW.ui && ONW.ui.render) ONW.ui.render(g); return; }   // テレパシー: 届かなかったことを本人にだけ知らせる（口封じ通知と同じ形）
    if (d.t === "deathnote") { g.deathNotes = d.lines || []; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); return; }   // 昼中の死亡の知らせ: チャットには出さず、情報確認の「公開された情報」にだけ載せる
    if (d.t === "role") {
      g.deckCnt = d.dcnt || null;   // アサイン設定ON: 試合中のガイド「現在の配役」は、抽選後の枚数で出す（候補全部を出すと欠けが分かってしまう）
      Object.assign(g, { emVotes: null, result: null, viewResult: false, isDead: false, specInfo: null, ghostLog: [], tpLogView: [], myTelepathy: null, tpMode: false, whisperLogView: [], myWhisper: false, whisperMode: false, chatTab: "main", tfShown: false, tfIntro: false, tfAppeared: false, voteSel: null, myVote: null, voteClosed: false, resultStage: null, resultCap: "", debugOn: !!d.dbg, deck: d.deck, myFrom: d.from, myLover: !!d.lover, myName: d.me || "", dealStart: d.ds || Date.now(), myCo: null, co: null, myViaRole: null, coPath: null, coCid: 0, myRatHide: null, myShoe: false, shoeVisibleId: null, cinderellaVotePicker: null, boardView: [], tfView: null, resultChatOpen: false, nightInfoClosed: false, deathNotes: [], chatLog: [], lobbyChat: [], myRole: d.role, myChem: d.chem || null, chemReveal: null, chemSlot: "main", chainSlot: null, chemDaySlot: null, chemSels: {}, chemSlots: null, myAmn: d.amn || null, amnReveal: null, amnSoberReveal: null, candBtn: d.cbtn || null, myCocktail: !!d.ck, myMimic: d.mimic || null, mimicView: d.mimic ? { ["p:" + ONW.net.myId()]: d.mimic } : {}, cloneView: {}, myPersona: d.persona || null, personaView: d.persona ? { ["p:" + ONW.net.myId()]: d.persona } : {}, myMp: d.mp || null, others: d.others, mySeat: d.seat, graveCount: d.graveCount, seerGraveCount: d.seerGraveCount, fakeSeerGraveCount: d.fakeSeerGraveCount ?? d.seerGraveCount, madSeerGraveCount: d.madSeerGraveCount ?? d.seerGraveCount, nightLogs: [], smokeLogs: [], soberRole: null, blackFoxOpen: false, blackFoxDone: false, blackFoxFlash: null, settleBf: [], dayBfFox: [], soberLines: [], dayLines: [], abilityOpen: false, dictOpen: false, rejobOpen: false, mindOpen: false, dictDeclared: false, abilityMsg: "", nightDone: false, hlDay: false, hlNight: false, abSwitch: null, morningChain: null, morningChainDone: false, morningChainReady: false, settleInsom: null, settleShown: false, settleStars: [], starNames: [], breadN: 0, breadPending: false, hokmaPubSec: 0, mapoDone: false, hiyayakkoDone: false, pranksterDone: false, prankPending: false, prankForce: false, muzzled: false, agentSilent: false, settleMuzzled: [], settleMuzzledShown: false, exposeRows: [], exposePending: false, exposeSkip: false, exposeForce: false, mapoPending: false, mapoSkip: false, mapoForce: false, hiyayakkoPending: false, hiyayakkoSkip: false, hiyayakkoForce: false, newsLines: null, newsPending: false, newsSkip: false, newsForce: false, settleStarShown: false, morningReveal: null, morningShown: false, logHold: 0, phase: PH().ONLINE_ROLE });
      // 呪殺・妖狸の呪殺・後追い・発狂・妖狐投票の追放といった「死因の面表示」の受け手側の状態は、前の試合の分が残っていると次の試合の盤面で再生されてしまう（消費は stage.sync のついでに行われるため、盤面が無い・例外などで消費されないまま試合が終わる経路がある）。反転で自分のカードが回る状態（revShown 等）も同じで、朝のメッセージでしか空にしていなかったため、次の試合の夜まで回ったままになっていた（2026-12-21 作者報告）。新しい試合の role メッセージで必ず空にする（再入室のときは、このあとに届く朝・待機時間の再送メッセージが今の試合の分を入れ直す）
      Object.assign(g, { settleFox: [], settleFoxChain: [], settleFoxShown: false, settleFoxQuiet: false, settleKw: [], settleKwShown: false, settleKwQuiet: false, settleBf: [], settleTanuki: [], settleTanukiChain: [], settleTanukiShown: false, settleTanukiQuiet: false, settleMad: [], settleMadShown: false, settleMadQuiet: false, dayFox: [], dayFoxChain: [], dayFoxDelay: 0, dayKwFox: [], dayBfFox: [], dayTanuki: [], dayTanukiChain: [], dayTanukiDelay: 0, dayFollow: [], dayFollowDelay: 0, foxVoteFlash: null, foxVoteFx: null, revShown: 0, revCount: 0, revPending: 0, revRes: {}, settleRevs: [], settleRevShown: false, luckyPubLines: [], luckyPubFlash: null, settleLucky: [], settleLuckyShown: false, luckyPending: 0, kingNames: [], smokeOn: false, actWaitKind: null, actDoneMine: false, actWaitNeed: true, agentOpen: false, agentPick: null, asnHold: null, bigReveal: null, breadShowN: 0, breadWaitUntil: 0, chainSlot: null, chemDayPick: null, coffeeUntil: null, cosAnim: null, cosplayCards: null, counselDone: false, counselFlash: null, counselOpen: false, crownFlash: null, cultReveal: null, detWait: false, dukeIds: null, exchDone: null, exchOpen: false, exchRole: null, exposeLate: false, exposeRevealed: false, exposeShow: false, exposeWaitUntil: 0, fairyDone: false, fairyOpen: false, foxReveal: null, foxVoteOn: false, foxVoteView: null, foxVoteWait: false, ghostWait: false, godReveal: null, goranshinDone: false, goranshinOpen: false, hakamoriFlash: null, hiyayakkoForce: false, hiyayakkoLate: false, hiyayakkoWaitUntil: 0, hokmaCount: 0, hokmaOpen: false, hotaruFlash: null, icarusGiven: [], icarusMax: 0, icarusOpen: false, jobFlash: null, kingFlash: null, lawyerReveal: null, lawyerPending: null, libraAgain: false, libraDone: null, libraFlashing: false, libraFoxNote: false, libraIds: null, libraOpen: false, libraRole: null, loveReveal: null, madQueenFlash: null, magicianFlash: null, mapoForce: false, mapoLate: false, mapoWaitUntil: 0, masonReveal: null, masterReveal: null, mediumDone: false, mediumOpen: false, mediumTargets: null, mgDarkFlash: null, mindDone: false, mindFlash: null, mindOpen: false, mindRole: null, monkeyFlash: null, morningInsom: null, morningUp: null, muzzleReveal: null, newsForce: false, nightAck: [], nightNotes: [], nightSel: { players: [], graves: [] }, nezumiReveal: null, photoFlash: null, predDone: null, predLogText: null, predOpen: false, predRole: null, prankForce: false, prankWaitUntil: 0, pranksterDone: false, proxyDay: false, proxyDayOpen: false, psyDone: false, psyFlash: null, psyOpen: false, psyRemain: 0, queenFlash: null, ratDone: false, ratOpen: false, rejobOpen: false, renDone: false, renFlash: null, renOpen: false, renRemain: 0, senseFlash: null, settling: false, sheepDone: false, sheepOpen: false, sheriffDone: false, sheriffOpen: false, soberBase: 0, soberFlash: null, soberPeek: null, starFlash: null, starNames: [], strawFlipped: [], strawHide: false, strawKind: null, strawPick: null, strawShake: [], strawShow: {}, strawWait: null, thiefDone: false, thiefOpen: false, twinReveal: null, twinRevealRole: null, vanityFlash: null, voted: false, wagererCur: null, wagererFake: null, wagererOpen: false, wagererOptions: null, yomiDone: false, yomiFx: null, yomiOpen: false, smokeHideAbility: false, smokeHideVote: false }); Object.keys(g).forEach((k) => { if (/^settle/.test(k)) g[k] = /Shown$|Quiet$/.test(k) ? false : Array.isArray(g[k]) ? [] : null; });   // 試合ごとリセット漏れ調査（2026-12-30）: 前の試合の昼能力の開閉・済み・演出・待機時間の面表示が次の試合の配役・夜に残らないよう空にする   // ラッキーブロックの公開文も同じ: 朝のメッセージでしか空にしていなかったため、次の試合の配役・夜まで情報確認に残っていた（2026-12-21 作者報告）。人狼王の名前（kingNames）も朝・待機時間でしか空にしておらず、ロビーを経ても次の試合の配役・夜の情報確認に「人狼王: ○○」が残っていた。煙幕（smokeOn）もロビー・朝でしか消しておらず、ロビーを受け取れないまま次の配役が届くと煙幕通知が残るため、ここで消す（再入室で煙幕中なら、このあとの再送メッセージが入れ直す）
      if (ONW.roleBook) ONW.roleBook.init(g);   // 役職確認ボタン(📖): 自認の流れを「変化前 → 配られた役職」から作り直す（js/rolebook.js）
    }
    if (d.t === "role" && ONW.presence) ONW.presence.sync();   // Discord連携: 試合開始を送る（js/presence.js）
    if (d.t === "role" && ONW.replay) ONW.replay.onMatchStart(d.ds || g.dealStart);   // お気に入りの仮解除を確定する（次の試合開始までキャンセル可）
    if (d.t === "night") { g.nightLogs = [d.text, d.text2, d.loveText, ...(d.lines || [])].filter(Boolean); g.nightNotes = [].concat(d.note || []).filter(Boolean);   /* note = 夜の画面にだけ出す説明（情報確認には載せない） */ g.loveReveal = d.love || null; g.masterReveal = d.master || null; g.muzzleReveal = d.muzzle ? { id: d.muzzle } : null; g.hackReveal = d.hack || null; g.godReveal = d.godPeek || null; g.nightAck = []; g.nightDone = !d.act; g.chemSlots = d.chemSlots || null; g.chemSels = {}; if (g.chemSlots) { g.chemSlots.forEach((c) => { if (c.sel) g.chemSels[c.slot] = { players: [...(c.sel.players || [])], graves: [...(c.sel.graves || [])], pick: Number.isInteger(c.sel.pick) ? c.sel.pick : null }; }); const first = g.chemSlots.find((c) => c.act) || g.chemSlots[0]; g.chemSlot = first.slot; g.actRole = first.actRole; g.cosplayCards = first.cosplay ? first.cosplay.cards : null; } else g.actRole = d.act ? (d.actRole || g.myRole) : null; g.cosplayCards = d.cosplay ? d.cosplay.cards : (g.chemSlots ? g.cosplayCards : null); g.nightSel = d.sel ? { players: [...(d.sel.players || [])], graves: [...(d.sel.graves || [])], pick: Number.isInteger(d.sel.pick) ? d.sel.pick : null } : { players: [], graves: [] }; if (g.chemSlots) g.nightSel = g.chemSels[g.chemSlot] || { players: [], graves: [] }; g.bigReveal = d.bigGraves || null; g.cultReveal = d.cultWolves || null; g.chemReveal = d.chemMates || null; g.cmdReveal = d.cmdReveal || null;   /* cmdReveal = 統率の人狼の統率情報（役職名でめくれる） */ g.foxReveal = d.foxMates || null; g.nezumiReveal = d.nezumiMates || null; g.masonReveal = d.masonMates || null; g.twinReveal = d.twinMates || null; g.twinRevealRole = d.twinRole || null; g.princessReveal = d.princessMates || null; g.lawyerReveal = d.lawyerClient || null; g.amnReveal = d.amnReveal || null; ONW.ui.releaseLogs(g); if ((g.lawyerReveal) || (g.loveReveal || g.masterReveal || g.muzzleReveal || g.godReveal || g.bigReveal || g.cultReveal || g.cmdReveal || g.foxReveal || g.nezumiReveal || g.masonReveal || g.twinReveal || g.princessReveal || g.hackReveal || g.amnReveal) && !g.isSpectator) ONW.ui.holdLogs(g, g.hackReveal && g.hackReveal.mate ? 5600 : g.amnReveal ? 3900 + (g.amnReveal.chem ? 800 : 0) + ((g.amnReveal.known || []).some((x) => x.chem) ? 1700 : 0) : 3900);   // 夜の始まりにカードがめくれる人は、めくれ終わってから文章を出す
 g.phase = PH().ONLINE_NIGHT; }
    if (ONW.smoke && ONW.smoke.hiding(g) && ONW.smoke.HIDDEN_DAY.has(d.t)) {   // 煙幕: 他者から届く昼の通知はバナー・演出・情報確認のどれにも出さない（従者・弁護士・カルメン・就職/訪問/恋人マーク・反転・女王/姫君・口封じ・鈴・ドーナツ・多重人格・スクリューガム・ケセド受け取り・イカロス公開）。結果の情報確認はホスト側 infoDay から戻る
      const txs = [...(d.logs || []), ...(d.text ? [d.text] : [])];
      g.smokeLogs = [...new Set([...(g.smokeLogs || []), ...txs])];
      if (d.t === "blackbirdfailpub") { if (!d.quiet && ONW.ui.showBlackBirdFail) ONW.ui.showBlackBirdFail(); return; }   // 黒鳥の狂人: 昼中に付与相手が第三陣営になって失敗した全体通知（全員にバナー。チャットにも同じ文が流れる）
    if (d.t === "muzzle") { g.muzzled = !!d.on; if (d.on) g.co = null; if (ONW.ui && ONW.ui.render) ONW.ui.render(g); }
      if (ONW.ui && ONW.ui.refreshInfo) ONW.ui.refreshInfo();
      return;
    }
    if (d.t === "observeday") {   // 昼の入れ替えで観測の人狼になった: 自分のカードがめくれて、観測結果が飛び出す。煙幕中は自分の役職だけ出し、観測結果は出さない（2026-12-22煙幕監査）
      const tx = ["【観測通知】", ...((d.lines && d.lines.length) ? d.lines : ["観測できる夜能力はありませんでした。"])];
      const smk = ONW.smoke && ONW.smoke.hiding(g);
      if (smk) g.smokeLogs = [...new Set([...(g.smokeLogs || []), ...tx])]; else { ONW.ui.holdLogs(g, 3200); g.nightLogs = [...(g.nightLogs || []), ...tx]; g.dayLines = [...(g.dayLines || []), ...tx]; }
      g.soberFlash = d.role;
      if (g.soberRole) g.soberRole = d.role;
      if (ONW.roleBook) ONW.roleBook.addSelf(g, d.role);   // 役職確認(📖): 昼の入れ替えで変わった自分の役職（後覚者・観測の人狼・詩人）を自認の流れへ
      ONW.stage.sync(g);
      if (!smk && !g.isSpectator && ONW.stage.observe) setTimeout(() => ONW.stage.observe(d.lines || []), 1400);
    }
    if (d.t === "poetday") {   // 昼の入れ替えで詩人になった: 自分のカードがめくれて、詩人通知が飛び出す。煙幕中は自分の役職だけ出し、詩人通知は出さない（2026-12-22煙幕監査）
      const tx = ["【詩人通知】", ...((d.lines && d.lines.length) ? d.lines : ["対象を選ぶ夜能力は使われていませんでした。"])];
      const smk = ONW.smoke && ONW.smoke.hiding(g);
      if (smk) g.smokeLogs = [...new Set([...(g.smokeLogs || []), ...tx])]; else { ONW.ui.holdLogs(g, 3200); g.nightLogs = [...(g.nightLogs || []), ...tx]; g.dayLines = [...(g.dayLines || []), ...tx]; }
      g.soberFlash = d.role;
      if (g.soberRole) g.soberRole = d.role;
      if (ONW.roleBook) ONW.roleBook.addSelf(g, d.role);   // 役職確認(📖): 昼の入れ替えで変わった自分の役職（後覚者・観測の人狼・詩人）を自認の流れへ
      ONW.stage.sync(g);
      if (!smk && !g.isSpectator && ONW.stage.observe) setTimeout(() => ONW.stage.observe(d.lines || [], { title: "🪶 詩人通知" }), 1400);
    }
    if (d.t === "insomday") {   // 昼の入れ替えで後覚者の能力が発動した
      ONW.ui.holdLogs(g, 1500);   // 自分のカードがめくれてから文章を出す
      g.nightLogs = [...(g.nightLogs || []), d.text]; g.dayLines = [...(g.dayLines || []), d.text]; g.soberFlash = d.role;
      if (g.soberRole) g.soberRole = d.role;
      if (ONW.roleBook) ONW.roleBook.addSelf(g, d.role);   // 役職確認(📖): 昼の入れ替えで変わった自分の役職（後覚者・観測の人狼・詩人）を自認の流れへ
      ONW.stage.sync(g);
    }
    if (d.t === "jobcut") {   // フリーター: 就職先が昼中に死亡した。昼能力で再就職できる。画面（チャットの上）には「再就職できます」の文章を出さない（情報確認用の記録はホスト側 INFO_DAY に残る）
      ONW.stage.sync(g);
    }
    if (d.t === "servantday") {   // 昼に、ご主人へ従者通知（酔いが覚めた / 墓荒らしが従者を引いた など）。誰が従者かは教えないので、カードの演出はしない
      if (ONW.roleBook) ONW.roleBook.skip(g, [d.text]);   // 役職確認(📖): 全員向けの知らせなので、能力結果の役職には数えない
      g.nightLogs = [...(g.nightLogs || []), d.text]; g.dayLines = [...(g.dayLines || []), d.text];
      if (!g.isSpectator && ONW.ui.showServant) ONW.ui.showServant();   // 昼の通知にも同じバナー
      ONW.stage.sync(g);
    }
    if (d.t === "lawyerday") {   // 昼に、依頼人に弁護士がついた（酔いが覚めた弁護士など）: 従者通知と同じバナー。誰が弁護士かは教えない
      if (ONW.roleBook) ONW.roleBook.skip(g, [d.text]);   // 役職確認(📖): 全員向けの知らせなので、能力結果の役職には数えない
      g.nightLogs = [...(g.nightLogs || []), d.text]; g.dayLines = [...(g.dayLines || []), d.text];
      if (!g.isSpectator && ONW.ui.showLawyer) ONW.ui.showLawyer();
    }
    if (d.t === "revday") {   // 昼に、反転された（酔い覚めの反転者が付与した）: 情報確認に残り、自分のカードが裏面のまま180度回転する（stage.js の paint が g.revShown を見る）
      if (ONW.roleBook) ONW.roleBook.skip(g, [d.text]);   // 役職確認(📖): 全員向けの知らせなので、能力結果の役職には数えない
      g.nightLogs = [...(g.nightLogs || []), d.text]; g.dayLines = [...(g.dayLines || []), d.text];
      g.revShown = d.rev || 0;
      ONW.stage.sync(g);
    }
    if (d.t === "carmenact") {   // カルメンに囁かれた夜能力の人: 昼に夜能力をもう1回使える（昼のはじめ・ホストが開けたとき）。酔い覚めの連鎖と同じ状態にする
      g.soberRole = g.soberRole || d.role; g.morningChain = d.chain; if (d.chainSlot) { g.chainSlot = d.chainSlot; g.chemSlot = d.chainSlot; } g.morningChainDone = false; g.morningChainReady = true; g.abilityOpen = false; g.nightSel = { players: [], graves: [] };
      if (d.draw) g.cosplayCards = d.draw;
      ONW.stage.sync(g);
    }
    if (d.t === "carmenday") {   // 昼に、村人陣営として囁かれた人へ（酔いが覚めた / 昼に使われた など）。誰が囁いたかは教えないので、カードの演出はしない（人外として囁かれた人は jobday でカルメンのカードがめくれる）
      if (ONW.roleBook) ONW.roleBook.skip(g, [d.text]);
      g.nightLogs = [...(g.nightLogs || []), d.text]; g.dayLines = [...(g.dayLines || []), d.text];
      if (!g.isSpectator && ONW.ui.showCarmen) ONW.ui.showCarmen(d.text);
      ONW.stage.sync(g);
    }
    if (d.t === "jobday" || d.t === "mindday" || d.t === "senseday") {   // senseday: 感覚の占い師が感じ取った（カードの演出は senseFlash。sense_seer.js の stageFlash）
        // 昼に、誰かが自分のところに就職した(jobday): フリーターのカードが数秒だけ表になる / 心眼の人狼が見抜いた(mindday): 見抜いた相手のカードが占い師のようにめくれて最終役職が出る（専用の mindFlash。mind_wolf.js の stageFlash）
      ONW.ui.holdLogs(g, 1800);   // カードが表になってから文章を出す（心眼の人狼・感覚の占い師も同じ。senseday は senseFlash のカードがめくれてから）
      if (d.t === "jobday" && ONW.roleBook) ONW.roleBook.skip(g, [d.text]);   // 役職確認(📖): 就職先に届く知らせは能力結果ではない
      g.nightLogs = [...(g.nightLogs || []), d.text];
      if (d.mimic && d.id) { g.mimicView = g.mimicView || {}; g.mimicView[`p:${d.id}`] = d.mimic; }   // 調和開拓者の囁き: 開拓者のカードに運命の枠
      const items = d.items && d.items.length ? d.items : [{ id: d.id, role: d.role, key: d.key }];   // 悪女: 本命❤・キープ♡を同時に出すときは items
      if (d.t === "mindday") g.mindFlash = items; else if (d.t === "senseday") g.senseFlash = items; else g.jobFlash = items;
      ONW.stage.sync(g);
    }
    if (d.t === "photoday") {   // 三月なのかの写真撮影: 自分の席に 📷→📸、相手のカードが現像されて気配が出る（演出は mitsuki_nanoka の stageFlash / g.photoFlash）。文（写真）は情報確認に残る
      ONW.ui.holdLogs(g, 2400);   // 現像されてから文章を出す
      g.nightLogs = [...(g.nightLogs || []), d.text];
      g.photoFlash = [{ id: d.by, target: d.id, key: d.key }];
      ONW.stage.sync(g);
    }
    if (d.t === "foxcurse") {   // 妖狐: 昼のうちの呪殺（酔い覚め・昼の役職移動・昼の占い）。全員の画面で🦊に裏返って灰色になる
      g.dayFox = d.ids || []; g.dayFoxChain = d.chain || []; g.dayFoxDelay = d.delay || 0; g.dayKwFox = d.kw || []; g.dayBfFox = d.bf || [];   // 黒狐として呪殺される席（黒狐の面でめくれる）   // 狐狼として呪殺される席（狐狼の面でめくれる）
      ONW.stage.sync(g);
      return;
    }
    if (d.t === "tanukicurse") {   // 妖狸: 昼のうちの呪殺（酔い覚め・昼の役職移動・昼の占い）。全員の画面でたぬきマークに裏返って灰色になる（作者指定。🦊ではない）
      g.dayTanuki = d.ids || []; g.dayTanukiChain = d.chain || []; g.dayTanukiDelay = d.delay || 0;
      ONW.stage.sync(g);
      return;
    }
    if (d.t === "fanfollow") {   // 背徳者: 昼のうちの後追い（酔い覚め・昼の入れ替わり）。全員の画面で「後追い」の面に裏返って灰色になる
      g.dayFollow = d.chain || []; g.dayFollowDelay = d.delay || 0;
      ONW.stage.sync(g);
      return;
    }
    if (d.t === "starup") {   // 昼に酔いが覚めたスター: 全員の画面でカードが表になって裏に戻る。情報確認にも載る
      g.starNames = d.names || g.starNames;
      if (g.smokeOn) { if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); return; }   // 煙幕: カードは表にならない（情報確認には載る）
      g.starFlash = d.ids || [];
      ONW.stage.sync(g);
      return;
    }
    if (d.t === "kingup") {   // 昼に、新しく人狼王になった人（酔いが覚めた・役職が動いた など）: 全員の画面で人狼王のカードが表になって裏に戻る
      if (d.names) g.kingNames = d.names;   // 情報確認の「公開された情報」に残す
      if (g.smokeOn) { if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); return; }   // 煙幕: カードは表にならない（情報確認には載る）
      g.kingFlash = d.ids || [];
      ONW.stage.sync(g);
      return;
    }
    if (d.t === "libraflash") { if (ONW.sound) ONW.sound.se("libra"); if (ONW.ui && ONW.ui.libraFlash) ONW.ui.libraFlash(); return; }   // 天秤が発動: 大きな⚖️のあとに投票が始まる。SE は⚖️が出るこの瞬間に鳴らす（vote_start は LIBRA_FLASH_MS≒2.3秒後に届くため、そこで鳴らすと発動表示から遅れて聞こえる）
    if (d.t === "monkeyfx") { g.monkeyFlash = [{ id: d.actor }]; ONW.stage.sync(g); return; }   // 猿の狂人: 猿凸（能力を使った人のカードが全員の画面で🐵でめくれて裏に戻る。stageFlash "monkeyFlash"）
    if (d.t === "crownup") {   // 姫君が女王に即位した（昼中に女王が死んだ）: 全員の画面で、姫君のカードが「女王」としてめくれて裏に戻る（女王を知らされる村人陣営の人は queenup 側でめくれるので ids は空）。ログにも残る（princess.js）
      if (g.smokeOn) { g.nightLogs = [...(g.nightLogs || []), ...(d.logs || [])]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); return; }   // 煙幕: カードは表にならない（文章は情報確認に載る）
      ONW.ui.holdLogs(g, 1800);
      if (ONW.roleBook) ONW.roleBook.skip(g, d.logs || []);   // 役職確認(📖): 全員向けの知らせ
      g.nightLogs = [...(g.nightLogs || []), ...(d.logs || [])]; g.crownFlash = d.ids || [];
      ONW.stage.sync(g);
      return;
    }
    if (d.t === "queenup") {   // 昼に、新しく女王が分かった（酔いが覚めた・役職が動いた など）: 村人陣営の人の画面で、女王のカードが表になって裏に戻る。ログにも残る
      if (g.smokeOn) { g.nightLogs = [...(g.nightLogs || []), ...(d.logs || [])]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); return; }   // 煙幕: カードは表にならない（文章は情報確認に載る）
      ONW.ui.holdLogs(g, 1800);   // 女王のカードが表になってから文章を出す
      if (ONW.roleBook) ONW.roleBook.skip(g, d.logs || []);   // 役職確認(📖): 全員向けの知らせ
      g.nightLogs = [...(g.nightLogs || []), ...(d.logs || [])]; g.queenFlash = d.ids || []; g.madQueenFlash = d.madIds || [];
      ONW.stage.sync(g);
      return;
    }
    if (d.t === "chemdaypick") {
      const slots = (d.slots || []).filter((c) => c && c.usable);
      if (d.auto) { g.chemSlot = d.auto; g.chemDaySlot = d.auto; }   // 片方だけ使える場合: ホストがその側を自動選択し、通常の昼能力UIを開く
      if (slots.length >= 2) g.chemDayPick = slots;
      else {
        g.chemDayPick = null;
        if (slots.length === 1) { g.chemSlot = slots[0].slot; g.chemDaySlot = slots[0].slot; net.dictOpen(slots[0].slot); }   // 古い候補形式でも、1件ならボタンなしで直接開く
      }
      rerender(); return;
    }
    if (d.t === "abhl") { g.hlDay = !!d.d; g.hlNight = !!d.n; g.abSwitch = d.sw || null; if (ONW.ui && ONW.ui.applyAbilityHl) ONW.ui.applyAbilityHl(g); return; }   // 昼能力・夜能力ボタンのハイライト（ホストが毎秒判定して、変わったときだけ届く）
    if (d.t === "sober") {   // 酔いが覚めた（昼）
      g.cosplayCards = d.draw || null;   // 最終役職がコスプレイヤー: 山札から3枚めくれる（昼能力を開くと選べる）: その時点の最終役職と、役職の情報。能力があれば昼のうちに1回使える
      if (d.mimic) g.mimicView = { ...(g.mimicView || {}), ["p:" + ONW.net.myId()]: d.mimic };   // 酔いが覚めて模倣の人狼になった: 模倣先の枠
      { const pm = d.persona || ((d.chem || []).find((x) => x && x.persona) || {}).persona || null; if (pm) { g.myPersona = pm; g.personaView = { ...(g.personaView || {}), ["p:" + ONW.net.myId()]: pm }; } }   // 酔いが覚めてペルソナだった: 自分のカードに仮面を出す（ケミカルは各枚の persona から。煙幕中も自分の役職・仮面は例外。作者報告 2026-12-23）
      if (d.shoe && !g.isSpectator) { g.myShoe = true; if (!d.quiet && ONW.ui.showShoe) setTimeout(() => ONW.ui.showShoe(), 1600); }   /* ガラスの靴: 酔っていた拾い主は、酔いが覚めてから靴が見えてバナーで知らされる（作者指示 2026-12-31） */
      g.soberRole = d.role; if (d.chem) g.myChem = d.chem; if (g.myRole === "amnesia" && d.role && d.role !== "amnesia") { g.myRole = d.role; g.myAmn = null; }   // 黄泉で記憶が戻った: 配られた役職の表示を最終役職に戻す
      if (d.role === "amnesia") g.myRole = "amnesia";   // 酔っぱらい＋記憶喪失: 酔いが覚めたあとは記憶喪失として自認する（「？？？」）
      if (d.chainSlot) { g.chainSlot = d.chainSlot; g.chemSlot = d.chainSlot; } g.soberLines = d.lines || []; g.soberBase = (d.lines || []).length; g.abilityOpen = false;
      if (!d.quiet) { ONW.ui.holdLogs(g, d.amnReveal ? 3900 + (d.amnReveal.chem ? 800 : 0) + ((d.amnReveal.known || []).some((x) => x.chem) ? 1700 : 0) : d.peek && d.peek.love ? 3600 : 1500); g.amnSoberReveal = d.amnReveal || null; g.soberFlash = d.amnReveal ? null : d.chem && d.chem.length > 1 ? d.chem.map((x) => x.role) : d.role; g.soberPeek = d.peek ? { ...d.peek } : null; if (g.soberPeek && ONW.smoke && ONW.smoke.hiding(g)) { delete g.soberPeek.queens; delete g.soberPeek.madQueens; delete g.soberPeek.pureBy; delete g.soberPeek.evilBy; delete g.soberPeek.evilKeepBy; delete g.soberPeek.cupidBy; delete g.soberPeek.rev; }   /* 煙幕: 選ばれた側・反転された側のめくれも出さない（2026-12-22煙幕監査） */ g.nightLogs = [...(g.nightLogs || []), ...(d.lines || [])]; g.morningChain = d.chain || null; g.morningChainDone = false; g.morningChainReady = !!d.chain; g.nightSel = { players: [], graves: [] }; }
      else if (d.chain) { g.morningChain = d.chain; g.morningChainDone = false; g.morningChainReady = true; g.nightSel = { players: [], graves: [] }; }   // 再入室・ホスト復帰: まだ使っていない酔い覚めの能力を使えるように戻す（演出なし）
      if (ONW.roleBook) { if (d.chem && d.chem.length > 1) ONW.roleBook.addChemSelf(g, d.chem); else ONW.roleBook.addSelf(g, d.role); }   // 役職確認(📕): 酔いが覚めて知った最終役職を自認の流れへ（ケミカルは2枚の組で）
    }
    if (d.t === "ack") {   // 朝に使った能力の結果（即座に返る）
      if (d.role && !g.soberRole) g.soberRole = d.role;   // 黒狐の黒魔術で手にした連鎖能力（酔っ払いでなくても昼の夜能力欄を開けるように。カルメンの carmenact と同じ）
      g.cosplayCards = d.draw || null;   // 続けて使える能力がコスプレイヤーなら、自動でめくれた山札の3枚
      if (d.reveal && d.reveal.mimic) g.mimicView = { ...(g.mimicView || {}), ["p:" + ONW.net.myId()]: d.reveal.mimic };   // 墓荒らし・ドッペル・怪盗で手にした模倣の人狼: 自分のカードに模倣先の枠を出す
      if (d.reveal && d.reveal.persona) { g.myPersona = d.reveal.persona; g.personaView = { ...(g.personaView || {}), ["p:" + ONW.net.myId()]: d.reveal.persona }; }   // ドッペル・墓荒らしで手にしたペルソナ: 自分のカードに仮面を出す
      if (d.reveal && ONW.stage.ackDelay) ONW.ui.holdLogs(g, ONW.stage.ackDelay(d.reveal) + 300);   // 交換・コピーなどの演出が終わってから「〇〇をしました」を出す
      if (ONW.roleBook && d.reveal) ONW.roleBook.onReveal(g, d.reveal);   // 役職確認(📖): 墓荒らし・ドッペルの連鎖で手にした役職も自認の流れへ
      if (g.phase === PH().ONLINE_DAY) { g.abilityOpen = false; g.soberLines = [...(g.soberLines || []), ...(d.lines || [])]; if (d.chain) { g.morningChain = d.chain; g.chainSlot = d.chainSlot || g.chainSlot || null; g.chemSlot = d.chainSlot || g.chemSlot || "main"; g.morningChainReady = true; g.nightSel = { players: [], graves: [] }; } }
      if (g.phase === PH().ONLINE_MORNING || g.phase === PH().ONLINE_DAY) {
      g.nightLogs = [...(g.nightLogs || []), ...(d.lines || [])];
      g.morningChainDone = !d.chain;   // 取った役職にも使える能力があるとき（墓荒らし・ドッペルゲンガーの連鎖）は、「使用済み」にせず、続けて使えるようにする
      if (d.chain && g.phase === PH().ONLINE_MORNING) { g.morningChain = d.chain; g.chainSlot = d.chainSlot || g.chainSlot || null; g.chemSlot = d.chainSlot || g.chemSlot || "main"; g.morningChainReady = false; g.nightSel = { players: [], graves: [] }; }   // 朝: 演出が終わってから使える（stage.onAck が ready にする）
    }
      ONW.stage.onAck(d);
      if (d.peek) {   // 昼にコピーしたドッペルゲンガー: コピーの演出（選んだ人のカードが表→裏に戻る）が終わってから、相方のカードを同時にめくる
        const go = () => { g.soberPeek = d.peek; ONW.stage.sync(g); }, dl = d.reveal && ONW.stage.ackDelay ? ONW.stage.ackDelay(d.reveal) : 0;
        if (dl > 0) setTimeout(go, dl); else go();
      }
    }
    if (d.t === "morning") { g.smokeOn = false; g.cosAnim = null; g.cosplayCards = d.draw || null; g.nightLogs = [...(g.nightLogs || []), ...(d.logs || [])]; g.morningReveal = d.reveal || null; if (d.reveal && d.reveal.dup) g.myRole = d.reveal.dup;   /* ドッペルが酔っ払い・記憶喪失の双子をコピーした: 酔っ払い／記憶喪失として自認する（作者決定 2026-12-19） */ if (d.reveal && d.reveal.mimic) g.mimicView = { ...(g.mimicView || {}), ["p:" + ONW.net.myId()]: d.reveal.mimic }; if (d.reveal && d.reveal.persona) { g.myPersona = d.reveal.persona; g.personaView = { ...(g.personaView || {}), ["p:" + ONW.net.myId()]: d.reveal.persona }; } g.morningInsom = d.insom || null; g.morningShown = !!d.quiet; g.morningChain = d.chain || null; g.chainSlot = d.chainSlot || g.chainSlot || null; g.chemSlot = d.chainSlot || g.chemSlot || "main"; g.settleInsom = null; g.settleShown = false; g.settleStars = []; g.starNames = []; g.settleMgDark = []; g.settleMgDarkShown = false; g.settleDaughter = []; g.settleDaughterShown = false; g.settleCoffee = []; g.settleCoffeeShown = false; g.settleCoffeeTarget = null; g.coffeeUntil = null; g.settleFreeters = []; g.settleFreeterShown = false; g.settlePure = []; g.settlePureShown = false; g.settleAvenger = []; g.settleAvengerShown = false; g.settleJesterGhost = []; g.settleJesterGhostShown = false; g.settleTelepathy = []; g.settleTelepathyShown = false; g.settleEvil = []; g.settleCupid = []; g.settleCupidShown = false; g.settleFox = []; g.settleFoxChain = []; g.settleFoxShown = false; g.settleFoxQuiet = false; g.settleKw = []; g.settleKwShown = false; g.settleKwQuiet = false; g.settleBf = []; g.settleTanuki = []; g.settleTanukiChain = []; g.settleTanukiShown = false; g.settleTanukiQuiet = false; g.settleMad = []; g.settleMadShown = false; g.settleMadQuiet = false; g.settleTwins = []; g.settleTwinsShown = false; g.settleBreaker = []; g.settleBreakerShown = false; g.settleShuffled = []; g.settleShuffledShown = false; g.settleEvilShown = false; g.settleVisitors = []; g.settleVisitorShown = false; g.settleRevs = []; g.settleRevShown = false; g.settleLawyer = []; g.settleLawyerShown = false; g.lawyerPending = 0; g.revShown = 0; g.revCount = 0; g.revPending = 0; g.revRes = {}; g.settleObserve = []; g.settleObserveShown = false; g.settlePoet = []; g.settlePoetShown = false; g.settleAgent = []; g.settleAgentShown = false; g.settleHotaruTb = []; g.settleHotaruTbShown = false; g.settleHotaruSam = []; g.settleHotaruSamShown = false; g.settleLookoutDance = []; g.settleLookoutDanceShown = false; g.settleLookoutNote = []; g.settleLookoutNoteShown = false; g.settleHakamori = []; g.settleHakamoriShown = false; g.settleLucky = []; g.settleLuckyShown = false; g.luckyPubLines = []; g.luckyPending = 0; g.settleBellRing = []; g.settleBellRingShown = false; g.settleDonut = []; g.settleDonutKind = null; g.settleDonutShown = false; g.settleScrewSilver = []; g.settleScrewShown = false; g.settleOracle = []; g.settleOracleShown = false; g.settleErase = []; g.settleEraseShown = false; g.settleSeal = []; g.settleSealShown = false; g.settleSealElf = []; g.settleSealElfShown = false; g.settleQueens = []; g.settleQueenShown = false; g.settleMadQueens = []; g.settleMadQueenShown = false; g.settleKings = []; g.kingNames = []; g.settleKingShown = false; g.breadN = 0; g.settleStarShown = false; g.morningChainDone = !!d.chainDone; g.morningChainReady = !!d.quiet; g.nightSel = { players: [], graves: [] }; g.remain = null; g.settling = false; g.logHold = 0; if (!d.quiet && (d.reveal || d.insom) && ONW.ui && ONW.ui.holdLogs) ONW.ui.holdLogs(g, 30000);   // カードがめくれ終わるまで結果の文章は出さない（めくれる長さは stage.sync が決め直す）
      if (ONW.roleBook && d.reveal) ONW.roleBook.onReveal(g, d.reveal);   // 役職確認(📖): 朝のうちに怪盗・墓荒らしなどで手にした役職を自認の流れへ
 g.phase = PH().ONLINE_MORNING; }
    if (d.t === "settle") { if (d.shoe && !g.isSpectator) { g.myShoe = true; if (!d.quiet && !g.isSpectator && ONW.ui.showShoe) ONW.ui.showShoe(); } if (d.blackBirdFail && !d.quiet && !g.isSpectator && ONW.ui.showBlackBirdFail) ONW.ui.showBlackBirdFail(); if (d.boarBanner && !d.quiet && !g.isSpectator && ONW.ui.showBoar) ONW.ui.showBoar(d.boarBanner); if (d.servant && !d.quiet && !g.isSpectator && ONW.ui.showServant) ONW.ui.showServant(); g.settling = true; g.nightLogs = [...(g.nightLogs || []), ...(d.logs || [])]; g.settleInsom = d.insomList && d.insomList.length ? d.insomList : d.insom || null; if (ONW.roleBook && d.insom) ONW.roleBook.addSelf(g, ONW.shownRole(d.insom));   /* 役職確認(📖): 後覚者で知った最終役職（忘却の占い師などは自認の役職で載せる） */ g.settleShown = !!d.quiet; g.settleStars = d.stars || []; g.starNames = d.starNames || []; g.settleStarShown = !!d.quiet; g.settleMgDark = d.mgDark || []; g.settleMgDarkShown = !!d.quiet; g.settleDaughter = d.daughterFlip || []; g.settleDaughterShown = !!d.quiet; g.settleCoffee = d.coffee || []; g.settleCoffeeShown = !!d.quiet; g.settleCoffeeSecs = d.coffeeSecs || 0; g.settleCoffeeTarget = d.coffeeTarget || null; if (d.coffeeUntil != null) g.coffeeUntil = d.coffeeUntil; g.settleFreeters = d.fids || []; g.settleFreeterShown = !!d.quiet; g.settlePure = d.pure || []; g.settlePureShown = !!d.quiet; g.settleAvenger = d.avenger || []; g.settleAvengerShown = !!d.quiet; g.settleJesterGhost = d.jesterGhost || []; g.settleJesterGhostShown = !!d.quiet; g.settleTelepathy = d.telepathy || []; g.settleTelepathyShown = !!d.quiet; if (d.telepathyWith) g.myTelepathy = d.telepathyWith; if (d.whisperCan != null) { g.myWhisper = !!d.whisperCan; if (!g.myWhisper) g.whisperMode = false; } g.settleEvil = d.evil || []; g.settleEvilShown = !!d.quiet; g.settleCupid = d.cupid || []; g.settleCupidShown = !!d.quiet; if (d.carmenBanner && !d.quiet && !g.isSpectator && ONW.ui.showCarmen) ONW.ui.showCarmen(d.carmenBanner); g.settleCarmen = d.carmen || []; g.settleCarmenShown = !!d.quiet; g.settleFox = d.fox || []; g.settleFoxChain = d.foxChain || []; g.settleFoxShown = !!d.quiet; g.settleFoxQuiet = !!d.quiet && !!(d.fox || []).length; g.settleKw = d.kwFox || []; g.settleKwShown = !!d.quiet; g.settleKwQuiet = !!d.quiet && !!(d.kwFox || []).length; g.settleBf = d.bfFox || []; g.settleTanuki = d.tanukiCurse || []; g.settleTanukiChain = d.tanukiChain || []; g.settleTanukiShown = !!d.quiet; g.settleTanukiQuiet = !!d.quiet && !!(d.tanukiCurse || []).length; g.settleBreaker = d.breaker || []; g.settleBreakerShown = !!d.quiet; g.settleShuffled = d.shuffled || []; g.settleShuffledShown = !!d.quiet; g.settleVisitors = d.vids || []; g.settleVisitorShown = !!d.quiet; g.settleRevs = d.rev ? [d.rev] : []; g.settleLawyer = d.lawyerFlip && !d.quiet ? [d.lawyerFlip] : []; g.settleLawyerShown = false; if (d.lawyer && !d.quiet && !g.isSpectator && ONW.ui.showLawyer) ONW.ui.showLawyer(); g.settleRevShown = !!d.quiet; if (d.rev && d.quiet) g.revShown = d.rev; if (d.rev) g.revCount = d.rev; g.settleObserve = d.observe ? (d.observe.lines && d.observe.lines.length ? d.observe.lines : ["観測できる夜能力はありませんでした。"]) : []; g.settleObserveShown = !!d.quiet; g.settlePoet = d.poet && d.poet.lines ? d.poet.lines : []; g.settlePoetShown = !!d.quiet; g.settleAgent = d.agent && d.agent.lines ? d.agent.lines : []; g.settleAgentShown = !!d.quiet; g.settleMagician = d.magician || []; g.settleMagicianShown = !!d.quiet; g.settleHotaruTb = d.hotaruTb || []; g.settleHotaruTbShown = !!d.quiet; g.settleHotaruSam = d.hotaruSam || []; g.settleHotaruSamShown = !!d.quiet; g.settleLookoutDance = d.lookoutDance || []; g.settleLookoutDanceShown = !!d.quiet; g.settleLookoutNote = d.lookoutNote || []; g.settleLookoutNoteShown = !!d.quiet; g.settleHakamori = (ONW.smoke && ONW.smoke.hiding(g)) ? [] : d.hakamori || [];   /* 煙幕中は墓守の演出を出さない（本人にも届かない） */ g.settleHakamoriShown = !!d.quiet; g.settleLucky = d.luckyFlip && !d.quiet ? [d.luckyFlip] : []; g.settleLuckyShown = !!d.quiet; if (d.luckyFlip && d.luckyFlip.mimic) g.mimicView = { ...(g.mimicView || {}), ["p:" + ONW.net.myId()]: d.luckyFlip.mimic }; if (d.smokeLogs) g.smokeLogs = [...new Set([...(g.smokeLogs || []), ...d.smokeLogs])]; if (d.luckyPub) g.luckyPubLines = (ONW.smoke && ONW.smoke.hiding(g)) ? [] : d.luckyPub.map((e) => e.text);   /* 煙幕中は記録しないだけでなく、前の分も残さない */ if (d.luckyPub && !d.quiet && !(ONW.smoke && ONW.smoke.hiding(g))) d.luckyPub.forEach((e) => g.settleLucky.push({ pub: e })); g.settleBellRing = d.bellRing || []; g.settleBellRingShown = !!d.quiet; g.settleDonut = d.donut || []; g.settleDonutKind = d.donutKind || null; g.settleDonutShown = !!d.quiet; g.settleScrewSilver = d.screwSilver != null ? [d.screwSilver] : []; g.settleScrewShown = !!d.quiet; g.settleOracle = d.oracle || []; g.settleOracleShown = !!d.quiet; if (d.mpFace !== undefined) g.myMp = d.mpFace; g.settleMp = d.mpSettle ? [d.mpSettle] : []; g.settleMpShown = !!d.quiet; g.settleErase = d.erase || []; g.settleEraseShown = !!d.quiet; g.settleSeal = d.sealMark || []; g.settleSealShown = !!d.quiet; g.settleSealElf = d.sealMarkElf || []; g.settleSealElfShown = !!d.quiet; g.settleQueens = d.queens || []; g.settleQueenShown = !!d.quiet; g.settleMadQueens = d.madQueens || []; g.settleMadQueenShown = !!d.quiet; g.settleKings = d.kings || []; g.kingNames = d.kingNames || []; g.settleKingShown = !!d.quiet; g.muzzled = !!d.muzzled; g.agentSilent = !!d.agentSilent; g.settleMuzzled = d.muzzled ? [1] : []; g.settleMuzzledShown = !!d.quiet; g.settleMad = d.mad || []; g.settleMadShown = !!d.quiet; g.settleTwins = d.twinSettle || []; g.settleTwinsShown = !!d.quiet; g.settleMadQuiet = !!d.quiet && !!(d.mad || []).length; g.morningChainReady = !!d.quiet; }
    if (d.t === "settle" && d.amnWake) {   // 記憶喪失・未覚醒の酔っ払いのまま抹消された: 抹消後の役職（村人など）として目覚める。直後に自分のカードがその役職でめくれる（作者決定 2026-12-11）
      const w = d.amnWake;
      g.soberRole = w.role; if (w.chem) g.myChem = w.chem;
      if (g.myRole === "amnesia" && w.role) { g.myRole = w.role; g.myAmn = null; }
      if (!d.quiet && !g.isSpectator) { if (ONW.ui.holdLogs) ONW.ui.holdLogs(g, 1500); g.soberFlash = w.chem && w.chem.length > 1 ? w.chem.map((x) => x.role) : w.role; }
      if (ONW.roleBook) { if (w.chem && w.chem.length > 1) ONW.roleBook.addChemSelf(g, w.chem); else ONW.roleBook.addSelf(g, w.role); }
    }
    if (d.t === "muzzle") { if (ONW.roleBook) ONW.roleBook.skip(g, [d.text]); g.muzzled = !!d.on; if (d.on) g.co = null; if (d.on && !d.quiet && !g.isSpectator && ONW.stage && ONW.stage.muzzled) ONW.stage.muzzled(); if (d.text) g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui && ONW.ui.render) ONW.ui.render(g); return; }   // 口封じの狂人: 昼のうちに口封じされた/解かれた
    if (d.t === "muzzlenote") { g.chatLog = [...(g.chatLog || []), { name: null, text: "あなたは口封じされているため送信できませんでした。", kind: "co" }]; if (ONW.ui && ONW.ui.render) ONW.ui.render(g); return; }
    if (d.t === "coffeenote") { g.chatLog = [...(g.chatLog || []), { name: null, text: "あなたはコーヒータイム中のため、まだCOと発言ができません。", kind: "co" }]; if (ONW.ui && ONW.ui.render) ONW.ui.render(g); return; }   // ケセド: コーヒータイム中は発言・COができない（文言はマイクラ版どおり）
    if (d.t === "agentsilent") { g.agentSilent = !!d.on; if (ONW.ui && ONW.ui.render) ONW.ui.render(g); return; }   /* 代行者: 静観指令の🤐マーク同期（封印が解けた等） */
    if (d.t === "agentnote") { g.chatLog = [...(g.chatLog || []), { name: null, text: "あなたは指令により静観しているため、COと発言ができません。", kind: "co" }]; if (ONW.ui && ONW.ui.render) ONW.ui.render(g); return; }   // 代行者: 静観の指令の人は発言・COができない（文言はマイクラ版どおり）
    if (d.t === "coffeestart") { if (d.coffeeUntil != null) g.coffeeUntil = d.coffeeUntil; if (ONW.stage && ONW.stage.coffeeTick) ONW.stage.coffeeTick(); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); return; }   // ケセド: 昼に使われたコーヒータイムの開始（本人だけ。自分のカードに☕とカウントダウン）
    if (d.t === "coffeeend") { g.coffeeUntil = null; g.chatLog = [...(g.chatLog || []), { name: null, text: "コーヒータイム終了！", kind: "co" }]; if (ONW.stage && ONW.stage.coffeeTick) ONW.stage.coffeeTick(); if (ONW.ui && ONW.ui.render) ONW.ui.render(g); return; }   // ケセド: コーヒータイム終了の知らせ（本人だけ）
    if (d.t === "smoke") { g.smokeOn = !!d.on; if (d.on && !quiet && ONW.sound) ONW.sound.se("smoke");   /* SE: 煙幕が焚かれた */ if (Array.isArray(d.hide)) { g.smokeHideAbility = !!d.hide[0]; g.smokeHideVote = !!d.hide[1]; } if (ONW.stage && ONW.stage.smoke) ONW.stage.smoke(g, d); if (ONW.ui && ONW.ui.refreshInfo) ONW.ui.refreshInfo(); return; }   // 煙幕の狂人: 煙幕が焚かれた（見た目は stage.smoke = 3of4）。情報確認に「煙幕通知」が載る
    if (d.t === "news") { g.newsLines = d.lines || []; if (!(d.quiet || quiet || g.smokeOn) && !g.isSpectator && ONW.stage && ONW.stage.news) ONW.stage.news(g.newsLines, !!d.late); return; }   // 新聞配達員: 変化公開の紙のあとに新聞の紙が出る。「情報確認」からも見返せる
    if (d.t === "gunmanscope") { if (!quiet && !g.isSpectator && ONW.stage && ONW.stage.gunmanScope) ONW.stage.gunmanScope(d.target); return; }   // ガンマン: 朝の狙撃演出（自身だけ）
    if (d.t === "gunmanreveal") { if (!quiet && !g.smokeOn && !g.isSpectator && ONW.stage && ONW.stage.gunmanReveal) ONW.stage.gunmanReveal(d); return; }   // ガンマン: 0.5秒だけの開示（情報欄に残らない。煙幕中は見えない）
    if (d.t === "expose") { const rows = d.rows || []; g.exposeRows = d.quiet ? rows.slice() : [...(g.exposeRows || []), ...rows]; if (!(d.quiet || quiet || g.smokeOn) && !g.isSpectator && rows.length && ONW.stage && ONW.stage.expose) ONW.stage.expose(rows, !!d.late); return; }   // 暴露狂人: 新聞のあと・麻婆豆腐の前に「暴露された人の最終役職」の紙が出る。「情報確認」からも見返せる
    if (d.t === "prankster") { g.pranksterDone = true; if (!(d.quiet || quiet || g.smokeOn) && !g.isSpectator && ONW.stage && ONW.stage.prankster) ONW.stage.prankster(!!d.late); return; }   // 愉快犯: 暴露のあと・麻婆豆腐の前に「愉快な笑い声が聞こえました。」のバナーが出る。「情報確認」からも見返せる
    if (d.t === "mapo") { g.mapoDone = true; if (!(d.quiet || quiet || g.smokeOn) && !g.isSpectator && ONW.stage && ONW.stage.mapo) ONW.stage.mapo(!!d.late); return; }   // 麻婆の人狼: 麻婆豆腐の完成（情報確認に載せ、演出は新聞のあとに出す）
    if (d.t === "hiyayakko") { g.hiyayakkoDone = true; if (!(d.quiet || quiet || g.smokeOn) && !g.isSpectator && ONW.stage && ONW.stage.hiyayakko) ONW.stage.hiyayakko(!!d.late); return; }   // 葱の人狼: 冷奴の完成（情報確認に載せ、演出は麻婆豆腐のあとに出す）
    if (d.t === "bread") { g.breadN = d.n || 1; if (!d.quiet && !g.smokeOn) { if (!d.banner && !g.isSpectator && ONW.stage && ONW.stage.bread) ONW.stage.bread(d.n || 1); else if (ONW.ui.showBread) ONW.ui.showBread(d.banner || d.n || 1); } return; }   // パン屋: 昼のタイマー開始時のバナー
    if (d.t === "hokmapub") { g.hokmaPubSec = d.sec || 0; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); return; }   // ホクマー: 公開情報の累計秒数（情報確認の「公開された情報」に出す）
    if (d.t === "day") { if (!d.resync) { g.hlDay = false; g.hlNight = false; } g.yomiOpen = false; g.dictOpen = false; g.rejobOpen = false; g.mindOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.libraOpen = false; g.predOpen = false; if (!d.resync) { g.exchDone = null; g.libraDone = null; g.predDone = null; g.predLogText = null; g.libraIds = null; g.libraFoxNote = false; g.sheriffDone = false; g.blackFoxDone = false; g.thiefDone = false; g.fairyDone = false; g.yomiDone = false; g.icarusGiven = []; g.goranshinDone = false; g.mindDone = false; } g.dictDeclared = false; if (!d.resync) { g.foxVoteView = null; g.foxVoteOn = false; g.foxVoteWait = false; } g.chatLog = d.resync ? g.chatLog : []; g.co = null; if (d.resync) { g.myCo = d.myCo || null; g.tfShown = true; g.tfIntro = false; g.tfAppeared = true; } if (d.jump) { Object.keys(g).forEach((k) => { if (/^settle.*Shown$/.test(k)) g[k] = true; }); g.morningShown = true; g.tfShown = true; g.tfIntro = false; g.tfAppeared = true; g.newsSkip = true; g.mapoSkip = true; g.hiyayakkoSkip = true; g.exposeSkip = true; if (ONW.stage && ONW.stage.skipPaper) ONW.stage.skipPaper(); } g.phase = PH().ONLINE_DAY; }   // 再入室・ホスト復帰(resync): 昼以降で戻ったときは、変化公開の紙をもう一度出さない（role の受信で tfShown が false に戻るため、coboard の到着で紙が出てしまっていた）
    if (d.t === "detwait") { g.detWait = !!d.on; if (ONW.sound) { if (d.on) ONW.sound.hold("detective"); else ONW.sound.release(); } ONW.stage.sync(g); }   // 全員: 名探偵が推理している間の「待ち」表示（誰が名探偵かは出さない）。BGM: 推理中は名探偵の曲に固定
    if (d.t === "detask") { if (d.close) { if (ONW.detective.closeAsk) ONW.detective.closeAsk(); if (ONW.sound) ONW.sound.release(); } else if (ONW.detective.openAsk) { ONW.detective.openAsk(d); if (ONW.sound) ONW.sound.hold("detective"); } }   // 名探偵本人だけ: 推理の画面を開く / 閉じる。BGM: 推理中は名探偵の曲に固定
    if (d.t === "ghostwait") { g.ghostWait = !!d.on; ONW.stage.sync(g); }   // 全員: 探偵の亡霊が推理している間の「待ち」表示（誰が探偵の亡霊かは出さない。名探偵の待ちと同じ表示）
    if (d.t === "ghostask") { if (d.close) { if (ONW.detectiveGhost && ONW.detectiveGhost.closeAsk) ONW.detectiveGhost.closeAsk(); } else if (ONW.detectiveGhost && ONW.detectiveGhost.openAsk) ONW.detectiveGhost.openAsk(d); }   // 探偵の亡霊本人だけ: 推理の画面（相手を選んで役職名を入力）を開く / 閉じる
    if (d.t === "strawask") { g.strawPick = d.cands && d.cands.length ? d.cands : null; g.strawKind = d.kind || "straw"; g.strawFlipped = d.flipped || []; ONW.stage.sync(g); }   // わら人形: 道連れ先を選ぶ（空 = 時間切れ）
    if (d.t === "dukecount") {   // 魔界公爵追放会議の開始の帯の前: 3秒カウントダウン
      document.querySelectorAll(".dk-count").forEach((e) => e.remove());
      let n = d.n || 3; const b = document.createElement("div"); b.className = "dk-banner dk-count";
      const draw = () => { b.innerHTML = `<small>魔界公爵追放会議まで</small><span>${n}</span>`; };
      draw(); document.body.appendChild(b);
      const iv = setInterval(() => { n--; if (n <= 0 || !b.isConnected) { clearInterval(iv); b.remove(); } else draw(); }, 1000);
    }
    if (d.t === "strawwait") { g.strawWait = d.on ? "wait" : null; g.strawHide = !!(d.on && d.hide); if (d.on && d.flipped) g.strawFlipped = d.flipped; g.strawShow = d.on ? d.show || {} : {}; g.strawShake = d.on ? (d.ids || []) : []; if (!d.on) g.strawPick = null; ONW.stage.sync(g); }   // 全員: 誰かが道連れ・暗殺を選んでいる間の「待ち」表示（誰が選んでいるかは出さない）
    if (d.t === "foxvote") { g.foxVoteView = d.view || null; g.foxVoteWait = !d.quiet; if (d.fx && !d.quiet) g.foxVoteFx = d.fx; if (d.flash || (d.fx && !d.quiet)) { if (d.flash) g.foxVoteFlash = d.flash; ONW.stage.sync(g); } }   // 妖狐投票の結果(得票数・追放された人)。本投票の画面にも残す
    if (d.t === "emvotes") { g.emVotes = d.votes || null; if (ONW.stage && ONW.stage.emDraw) ONW.stage.emDraw(g); return; }   // 選挙管理委員: 投票の矢印（状態だけ。チャット・情報確認には載せない）
    if (d.t === "horselock") { if (d.keep !== undefined) g.voteSel = d.keep; if (d.boarBanner && ONW.ui.showBoar) ONW.ui.showBoar(d.boarBanner); g.abilityMsg = d.text || ""; ONW.stage.sync(g); ONW.ui.render(g); setTimeout(() => { if (g.abilityMsg === d.text) { g.abilityMsg = ""; ONW.ui.render(g); } }, 4000); return; }   // 馬の狂人（暴れ馬状態）: 投票先は変えられない。選択表示を元の票に戻して理由を出す（本人だけ）
    if (d.t === "horserun") { if (ONW.stage && ONW.stage.horseRun) (d.froms || []).forEach((f, i) => setTimeout(() => ONW.stage.horseRun(f, ONW.net.myId()), i * 260)); return; }   // 馬の狂人: 自分が投票した瞬間、馬の狂人のカードから自分のカードへ🐎が走る（自分の画面だけ）
    if (d.t === "vote_start") { if (g.phase === PH().ONLINE_RESULT && g.result) return; g.hlDay = false; g.hlNight = false;   /* この試合の結果が既に確定して表示中なら、巻き戻った投票開始は受けない（確定結果を守る。2026-12-09 実例 E6V4）。行コメントにすると同じ行の後続（foxVoteOn・dukeIds・libraIds・voted 等の同期）が全部コメントアウトされるのでブロックコメントにする */ g.voteStartN = (g.voteStartN || 0) + 1; g.emVotes = null; g.yomiOpen = false; g.hokmaOpen = false; g.agentOpen = false; g.wagererOpen = false; g.ratOpen = false; g.sheepOpen = false; g.mediumOpen = false; g.dictOpen = false; g.rejobOpen = false; g.mindOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.libraOpen = false; g.predOpen = false; g.dictDeclared = !!d.dictator; g.libraAgain = !!d.libraAgain; g.libraIds = d.libra || null; g.libraFoxNote = !!d.libraFox; g.dukeIds = d.duke || null; g.cinderellaVotePicker = d.cinderella || null; g.voteClosed = false; g.shoeVisibleId = d.cinderella || null;   /* ガラスの靴の全員表示はシンデレラ投票のときだけ。通常投票では前の試合の表示を消す */ g.foxVoteOn = !!d.fox; g.foxVoteWait = false; if (d.fox) g.foxVoteView = null; g.asnHold = null; g.detWait = false; g.strawPick = null; g.strawWait = null; g.strawShake = []; g.voted = !!d.forced || !!d.dictator; g.voteSel = d.my || null; g.myVote = d.my || null; if (Array.isArray(d.dead) && d.dead.includes(net.myId())) { g.isDead = true; if (d.cinderella !== net.myId()) { g.voteSel = null; g.myVote = null; } g.chatTab = "ghost"; }   // シンデレラ投票の拾い主は死亡していても投票できる   // 妖狐投票などで死んだ人: 通常投票で選択すらできない（死亡通知が届かなかった場合の保険も兼ねる） g.tfShown = true; g.tfIntro = false; if (ONW.ui && ONW.ui.closeChat) ONW.ui.closeChat(); if (ONW.sound && d.dictator) ONW.sound.se("dictator");   // SE: 独裁の宣言（専用の先行演出メッセージが無く、vote_start の受信＝宣言が画面に出る瞬間なのでここで鳴らす。天秤は先行する libraflash の受信時に鳴らすのでここでは鳴らさない）
    if (ONW.stage && ONW.stage.skipPaper && document.querySelector(".tfp-wrap, .nwp-wrap, .exp-wrap, .mpo-wrap")) ONW.stage.skipPaper(); g.phase = PH().ONLINE_VOTE; }
    if (d.t === "rejobok") { g.yomiOpen = false; g.rejobOpen = !!d.on; g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.libraOpen = false; g.predOpen = false; g.mindOpen = false; g.dictOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.libraOpen = false; g.predOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); }   // フリーター: 昼能力(再就職)を使える（再就職先のカードを選ぶ画面を開く）
    if (d.t === "rejobdone") { g.rejobOpen = false; g.mindOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 再就職を受け付けた（画面を閉じる。就職先の演出・通知はステップ3）
    if (d.t === "dictok") { g.yomiOpen = false; g.dictOpen = !!d.on; g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.libraOpen = false; g.predOpen = false; g.mindOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.libraOpen = false; g.predOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); }   // 独裁者: 昼能力を使える（カードを選ぶ画面を開く）
    if (d.t === "trapday") { if (d.text && !(g.nightLogs || []).includes(d.text)) g.nightLogs = [...(g.nightLogs || []), d.text]; g.yomiOpen = false; g.dictOpen = false; g.mindOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.libraOpen = false; g.predOpen = false; g.rejobOpen = false; g.ratOpen = false; g.sheepOpen = false; g.mediumOpen = false; g.counselOpen = false; g.renOpen = false; g.nightSel = { players: [], graves: [] }; g.abilityMsg = d.text || ""; if (!d.quiet && !g.isSpectator && d.target) g.trapFlash = [{ id: d.target }]; ONW.stage.sync(g); ONW.ui.render(g); setTimeout(() => { if (g.abilityMsg === d.text) { g.abilityMsg = ""; ONW.ui.render(g); } }, 4000); }   // 罠師の罠を踏んだ: 昼能力は失敗して消費され、投票権を失う（本人だけに届く）。開いている昼の選択画面を全部閉じ、罠を張られた人のカードが閉じたトラバサミの面でめくれる（stageFlash "trapFlash"）。情報確認にも載る
    if (d.t === "sealday") { if (ONW.roleBook) ONW.roleBook.skip(g, [d.text]); g.yomiOpen = false; if (d.text && !(g.nightLogs || []).includes(d.text)) g.nightLogs = [...(g.nightLogs || []), d.text]; g.dictOpen = false; g.mindOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.libraOpen = false; g.predOpen = false; g.rejobOpen = false; g.nightSel = { players: [], graves: [] }; g.abilityMsg = d.text || ""; ONW.stage.sync(g); ONW.ui.render(g); setTimeout(() => { if (g.abilityMsg === d.text) { g.abilityMsg = ""; ONW.ui.render(g); } }, 4000); }   // 封印の狂人に封印されている: 昼能力ボタンを押しても選択画面は開かず、使えない旨を出す（2of4）
    if (d.t === "mindok") { g.yomiOpen = false; g.mindOpen = !!d.on; g.mindRole = d.role || "mind_wolf"; g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.libraOpen = false; g.predOpen = false; g.dictOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.libraOpen = false; g.predOpen = false; g.rejobOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); }   // 心眼の人狼: 昼能力を使える（最終役職を見抜く相手のカードを選ぶ画面を開く）
    if (d.t === "minddone") { g.mindOpen = false; g.mindDone = true; if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); }   /* 再入室(resync)のとき、使った結果の文を情報確認へ戻す（カードの演出は出さない） */ g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 見抜いたことを受け付けた（画面を閉じる。結果は mindday で届く）
    if (d.t === "exchok") { g.yomiOpen = false; g.exchRole = d.role || "exchanger"; g.exchOpen = !!d.on; g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.libraOpen = false; g.predOpen = false; g.dictOpen = false; g.rejobOpen = false; g.mindOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.libraOpen = false; g.predOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); }   // 交換者: 昼能力を使える（入れ替える2人のカードを選ぶ画面を開く）
    if (d.t === "exchdone") { g.exchOpen = false; g.exchDone = d.a && d.b ? { a: d.a, b: d.b } : g.exchDone; if (d.a && d.b) { const tx = `${d.a} と ${d.b} の票数を入れ替えます。`; if (!(g.nightLogs || []).includes(tx)) { g.nightLogs = [...(g.nightLogs || []), tx]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } }   /* 何をしたかは情報確認に載せる */ g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 交換を受け付けた（画面を閉じて「交換しました」を出す。本人だけに届く）
    if (d.t === "libraagain") { g.libraAgain = true; if (d.slot) { g.chemSlot = d.slot; g.chemDaySlot = d.slot; } ONW.stage.sync(g); if (ONW.ui) ONW.ui.render(g); }   // カルメン天秤: 投票中にもう一度選び直せる（本人だけ）
    if (d.t === "libraok") { g.yomiOpen = false; g.libraRole = d.role || "libra"; g.libraOpen = !!d.on; g.predOpen = false; g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.dictOpen = false; g.rejobOpen = false; g.mindOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); }   // 天秤: 昼能力を使える（投票対象にする2人のカードを選ぶ画面を開く）
    if (d.t === "libradone") { g.libraOpen = false; g.predOpen = false; g.libraDone = d.a && d.b ? { a: d.a, b: d.b } : g.libraDone; if (d.a && d.b) { const tx = ONW.libra.doneText(d.a, d.b); if (!(g.nightLogs || []).includes(tx)) { g.nightLogs = [...(g.nightLogs || []), tx]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } } g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 天秤を受け付けた（画面を閉じる。このあとすぐ vote_start が届いて投票に移る。本人だけに届く）
    if (d.t === "predok") { g.yomiOpen = false; g.predRole = "predictor"; g.predOpen = !!d.on; g.dictOpen = false; g.rejobOpen = false; g.mindOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.libraOpen = false; g.nightSel = { players: d.sel || [], graves: [] }; ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 予想屋: 昼能力を使える（死ぬと思う人のカードを選ぶ画面を開く。いま記録されている予想を選択済みで開く。死亡した人も選べる・外せる）
    if (d.t === "predsaved") { g.predDone = { names: d.names || [] }; if (d.text) { g.nightLogs = [...(g.nightLogs || []).filter((x) => x !== g.predLogText), d.text]; g.predLogText = d.text; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } if (d.close) { g.predOpen = false; g.nightSel = { players: [], graves: [] }; } ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 予想屋: 予想が保存された（本人だけに届く）。情報確認の「あなたは〇〇が死亡すると予想しました。」は常に最新の1行だけにする。close のとき画面を閉じる
    if (d.t === "sheriffok") { g.yomiOpen = false; g.sheriffOpen = !!d.on; g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.libraOpen = false; g.predOpen = false; g.dictOpen = false; g.exchOpen = false; g.rejobOpen = false; g.mindOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); }   // 保安官: 昼能力を使える（撃つ相手のカードを選ぶ画面を開く）
    if (d.t === "sheriffdone") { g.sheriffOpen = false; g.blackFoxOpen = false; g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.libraOpen = false; g.predOpen = false; g.sheriffDone = true; if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); }   /* 何をしたかは情報確認に載せる（議論タイムの画面・チャットの上には出さない） */ g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); if (d.knight && ONW.knight && ONW.knight.playShield) ONW.knight.playShield(d.knight); }
    if (d.t === "blackfoxok") { g.yomiOpen = false; g.blackFoxOpen = !!d.on; g.sheriffOpen = false; g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.libraOpen = false; g.predOpen = false; g.dictOpen = false; g.exchOpen = false; g.rejobOpen = false; g.mindOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); }   // 黒狐: 昼能力「黒魔術」を使える（対象のカードを選ぶ画面を開く）
    if (d.t === "blackfoxdone") { g.blackFoxOpen = false; g.sheriffOpen = false; g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.libraOpen = false; g.predOpen = false; g.blackFoxDone = true; if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); }   /* 結果は情報確認に載せる（議論タイムの画面・チャットの上には出さない） */ g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 黒魔術を使ったことを受け付けた（本人だけに届く）
    if (d.t === "blackfoxfx") { if (!g.isSpectator) { g.blackFoxFlash = d.list || []; ONW.stage.sync(g); } }   // 黒狐: 黒魔術・暴走の狐火演出（使った本人の画面だけ。観戦者には出さない）   // 撃ったことを受け付けた（画面を閉じて「使用済み」を出す。執行か誤爆かは本人にも伝えない。本人だけに届く）
    if (d.t === "vanityaware") { g.vanityAware = true; g.myRole = "vanity"; if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } if (ONW.roleBook) ONW.roleBook.addSelf(g, "vanity"); if (!d.quiet && !g.isSpectator) { g.vanityFlash = [{ id: ONW.net.myId(), role: "vanity" }]; ONW.stage.sync(g); } if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // ヴァニティ: 村人陣営を撃って自分の正体に気づいた（本人だけに届く）。自分のカードがヴァニティとしてめくれて数秒後に裏に戻る（stageFlash "vanityFlash"）。情報確認と役職確認（📕）にも載る。再入室（quiet）では演出は出さない
    if (d.t === "cinderellaaware") { if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } if (ONW.roleBook) ONW.roleBook.addSelf(g, "cinderella"); if (!d.quiet && !g.isSpectator) { g.cinderellaFlash = [{ id: ONW.net.myId(), role: "cinderella" }]; ONW.stage.sync(g); } if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // シンデレラ: 現世に魔法使いがいて自認できた（本人だけに届く）
    if (d.t === "beggarnews") { if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } if (d.role && ONW.roleBook) ONW.roleBook.addSelf(g, d.role); if (!d.quiet && !g.isSpectator && d.target && d.role) { g.beggarFlash = [{ id: d.target, role: d.role, by: ONW.net.myId() }]; ONW.stage.sync(g); } if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 乞食: 死者の役職を盗んだ（または失敗した）通知（本人だけに届く）。成功時は死亡者のカードが取った役職でめくれて自分の席に置かれる演出（stageFlash "beggarFlash"）。情報確認と役職確認（📕）にも載る。再入室（quiet）では演出は出さない
    if (d.t === "magiciannews") { if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } if (d.role && ONW.roleBook) ONW.roleBook.addSelf(g, d.role); if (!d.quiet && !g.isSpectator && d.role) { g.magicianFlash = [{ role: d.role, from: d.from || null }]; ONW.stage.sync(g); } if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 魔法使い: 昼の変化で役職を盗んだ通知（本人だけに届く）。即時に魔法陣の演出（stageFlash "magicianFlash"）。情報確認と役職確認（📕）にも載る。再入室（quiet）では演出は出さない
    if (d.t === "bellnews") { if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } if (!d.quiet && !g.isSpectator && ONW.ui.showBell) ONW.ui.showBell(d.count || 1); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 鈴の巫女: 昼に能力を使われた／酔いが覚めて届いた鈴の通知（本人だけに届く）。鈴のバナーが回数ぶん出て、SEが回数ぶん鳴る。情報確認にも載る。再入室（quiet）では演出は出さない
    if (d.t === "donutnews") { if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } if (d.kind && !d.quiet && !g.isSpectator && ONW.ui.showDonut) ONW.ui.showDonut(d.kind); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // ドーナツ屋: 酔い覚め・封印解除などで遅れて届いたドーナツ（または失敗）の通知（本人だけに届く）。🍩バナーが出て、情報確認にも載る。再入室（quiet）では演出は出さない
    if (d.t === "screwnews") { if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } if (!d.quiet && !g.isSpectator && ONW.ui.showScrewSilver) ONW.ui.showScrewSilver(d.has === 1); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // スクリューガム: 酔いが覚めて届いた銀狼の気配通知（本人だけに届く）。🐺バナーが出て、情報確認にも載る。再入室（quiet）では演出は出さない
    if (d.t === "oraclenews") { if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } if (!d.quiet && !g.isSpectator && ONW.stage && ONW.stage.observe) ONW.stage.observe([d.text], { title: "✨ 天啓" }); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 天啓者: 酔い覚め・昼に届いた天啓（本人だけに届く）。バナーが出て、情報確認にも載る。再入室（quiet）では演出は出さない
    if (d.t === "mpnews") { if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } if (!d.quiet && !g.isSpectator && ONW.stage) { const go = () => { if (d.face) { g.myMp = d.face; if (ONW.stage.mpFlip) ONW.stage.mpFlip(d.face); } if (d.became) { g.myMp = d.became; if (ONW.stage.mpBecame) ONW.stage.mpBecame(d.became); } if (d.away) { g.myMp = null; if (ONW.stage.mpAway) ONW.stage.mpAway(d.away); } }; if (d.delay) setTimeout(go, d.delay); else go(); } if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 多重人格: 昼のリアルタイム反転・後からなった通知・別の役職になった通知（本人だけに届く）。自分のカードが人格の面で裏返る。情報確認にも載る。delay は墓地交換等の演出のあとに出す分
    if (d.t === "mgdarknews") { if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } if (!d.quiet && !g.isSpectator) { g.mgDarkFlash = [{ id: ONW.net.myId() }]; ONW.stage.sync(g); } if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 魔法少女: 酔い覚めで闇堕ちした（本人だけに届く）。自分のカードが黒い背景に赤い「闇落ち」の文字でめくれて裏に戻る（stageFlash "mgDarkFlash"）。情報確認にも載る
    if (d.t === "chesednews") { if (d.coffeeUntil != null) g.coffeeUntil = d.coffeeUntil; if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } if (!d.quiet && !g.isSpectator && d.target) { g.chesedFlash = [{ id: d.target, role: d.role }]; ONW.stage.sync(g); } if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // ケセド: 酔い覚めで届いた占い結果（本人だけに届く）。占い先のカードが結果の役職でめくれて裏に戻る（stageFlash "chesedFlash"）。情報確認にも載る
    if (d.t === "hotarunews") { if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } if (!d.quiet && !g.isSpectator && ((d.tb || []).length || (d.sam || []).length)) { g.hotaruFlash = [...(d.tb || []).map((id) => ({ id, role: "trailblazer" })), ...(d.sam || []).map((id) => ({ id, role: "sam" }))]; ONW.stage.sync(g); } if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // ホタル: 酔い覚めで届いた開拓者通知（本人だけに届く）。開拓者のカードが開拓者の面でめくれて裏に戻る（stageFlash "hotaruFlash"）。銀狼へのサム通知は、サムのカードもサムの面でめくれる（作者決定 2026-11-26）。情報確認にも載る
    if (d.t === "agentnews") { const smk = ONW.smoke && ONW.smoke.hiding(g); const vis = (d.lines || []).filter((x) => !(smk && ONW.smoke.hiddenLog(x))); if (smk) g.smokeLogs = [...new Set([...(g.smokeLogs || []), ...(d.lines || []).filter((x) => ONW.smoke.hiddenLog(x))])]; vis.forEach((x) => { if (x && !(g.nightLogs || []).includes(x)) g.nightLogs = [...(g.nightLogs || []), x]; }); if (d.agentSilent != null) g.agentSilent = !!d.agentSilent; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); if (!d.quiet && !g.isSpectator && ONW.stage && ONW.stage.observe && vis.length) ONW.stage.observe(vis, { title: "📜 指令通知" }); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 代行者: 酔い覚めで下された指令（本人だけに届く）。守れ対象への通知も同じ。情報確認にも載る
    if (d.t === "sealnews") { if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } if (!d.quiet && !g.isSpectator) { g.sealFlash = [{ mark: d.mark || "seal_madman" }]; ONW.stage.sync(g); } if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 封印: 昼連鎖で封印された／酔い覚めで気づいた通知（本人だけに届く）。自分のカードに封印マークが貼られる（stageFlash "sealFlash"）。情報確認にも載る
    if (d.t === "thiefok") { g.yomiOpen = false; g.thiefOpen = !!d.on; g.libraOpen = false; g.predOpen = false; g.dictOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.rejobOpen = false; g.mindOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); }   // 盗賊: 昼能力を使える（票を盗む相手のカードを選ぶ画面を開く）
    if (d.t === "fairyok") { g.goranshinOpen = false; g.fairyOpen = !!d.on; g.icarusOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; g.dictOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.rejobOpen = false; g.mindOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); }   // 妖精さん: 昼能力を使える（バリアを付与する相手のカードを選ぶ画面を開く）
    if (d.t === "fairydone") { g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; g.fairyDone = true; if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); }   /* 何をしたかは情報確認に載せる（議論タイムの画面・チャットの上には出さない） */ g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // バリアを付与したことを受け付けた（画面を閉じて「使用済み」にする。本人だけに届く）
    if (d.t === "ratok") { g.ratOpen = !!d.on; g.sheepOpen = false; g.mediumOpen = false; g.fairyOpen = false; g.counselOpen = false; g.renOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; g.dictOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.rejobOpen = false; g.mindOpen = false; g.yomiOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); }   // 鼠の狂人: 昼能力を使える（逃げ込む相手のカードを選ぶ画面を開く）
    if (d.t === "ratdone") { g.myRatHide = d.target || null; g.ratOpen = false; g.sheepOpen = false; g.mediumOpen = false; g.fairyOpen = false; g.counselOpen = false; g.renOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; g.ratDone = true; if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); }   /* 何をしたかは情報確認に載せる */ g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); if (d.target && ONW.ratMadman && ONW.ratMadman.play) ONW.ratMadman.play(d.target, !!d.quiet); }   // 逃げ込んだことを受け付けた（画面を閉じて「使用済み」にする。本人だけに届く）。逃げた瞬間に、本人の画面だけで逃げる演出（自分のカードがめくれて逃げ先の裏へ。自分の席は空白のカードになる。再入室は quiet = 空白だけ戻す）
    if (d.t === "sheepok") { g.sheepOpen = !!d.on; g.ratOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; g.dictOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.rejobOpen = false; g.mindOpen = false; g.yomiOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); }   // 羊の狂人: 昼能力を使える（迷える子羊にする相手のカードを選ぶ画面を開く）
    if (d.t === "sheepdone") { g.sheepOpen = false; g.mediumOpen = false; g.ratOpen = false; g.counselOpen = false; g.renOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; g.sheepDone = true; if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); }   /* 何をしたかは情報確認に載せる */ g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 迷える子羊にしたことを受け付けた（画面を閉じて「使用済み」にする。本人だけに届く）
    if (d.t === "mediumok") { g.mediumOpen = !!d.on; g.counselOpen = false; g.renOpen = false; g.mediumTargets = d.targets || []; g.ratOpen = false; g.sheepOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; g.dictOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.rejobOpen = false; g.mindOpen = false; g.yomiOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); }   // 霊媒師: 昼能力を使える（霊媒する死亡者のカードを選ぶ画面を開く。選べるのは mediumTargets の死亡者だけ）
    if (d.t === "mediumdone") { g.mediumOpen = false; g.ratOpen = false; g.counselOpen = false; g.renOpen = false; g.sheepOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; g.mediumDone = true; if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); }   /* 結果は情報確認に載せる */ g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); if (d.target && d.role && ONW.medium && ONW.medium.play) ONW.medium.play(d.target, d.role, !!d.quiet); }   // 霊媒したことを受け付けた（画面を閉じて「使用済み」にする。本人だけに届く）。死んだ人のカードから幽霊が木の札を持って現れる演出（本人の画面だけ。再入室は quiet = 演出なし）
    if (d.t === "counselok") { g.counselOpen = !!d.on; g.ratOpen = false; g.sheepOpen = false; g.mediumOpen = false; g.fairyOpen = false; g.renOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; g.dictOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.rejobOpen = false; g.mindOpen = false; g.yomiOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); }   // カウンセラー: 昼能力を使える（更生させる相手のカードを選ぶ画面を開く）
    if (d.t === "counseldone") { g.counselOpen = false; g.renOpen = false; g.ratOpen = false; g.sheepOpen = false; g.mediumOpen = false; g.fairyOpen = false; g.counselOpen = false; g.renOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; g.counselDone = true; [d.text, d.text2].forEach((tx) => { if (tx && !(g.nightLogs || []).includes(tx)) g.nightLogs = [...(g.nightLogs || []), tx]; }); if ((d.text || d.text2) && ONW.ui.refreshInfo) ONW.ui.refreshInfo();   /* 試みと結果は情報確認に載せる */ g.nightSel = { players: [], graves: [] }; if (!d.quiet && !g.isSpectator && d.target && typeof d.ok === "boolean") g.counselFlash = [{ id: d.target, ok: d.ok }]; ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 更生させたことを受け付けた（画面を閉じて「使用済み」にする。本人だけに届く）。対象のカードが「更生」/「失敗」の面でめくれる（本人の画面だけ。再入室は quiet = 演出なし）。ロックで静かに失敗したときは ok が無く、試みの文だけが情報確認に載る
    if (d.t === "counseltold") { if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } if (ONW.roleBook) ONW.roleBook.addSelf(g, "villager"); if (!d.quiet && !g.isSpectator) { g.counselFlash = [{ id: ONW.net.myId(), ok: true }]; ONW.stage.sync(g); } if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // カウンセラーに更生された（本人だけに届く）。自分のカードが「更生」の面でめくれて裏に戻る（stageFlash "counselFlash"）。情報確認と役職確認（📕）にも載る。再入室（quiet）では演出は出さない
    if (d.t === "renok") { g.renOpen = !!d.on; g.renRemain = typeof d.remain === "number" ? d.remain : null; g.ratOpen = false; g.sheepOpen = false; g.mediumOpen = false; g.fairyOpen = false; g.counselOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; g.dictOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.rejobOpen = false; g.mindOpen = false; g.yomiOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); }   // レン: 昼能力を使える（変化を調べる相手のカードを選ぶ画面を開く。残り回数つき）
    if (d.t === "rendone") { g.renOpen = false; g.ratOpen = false; g.sheepOpen = false; g.mediumOpen = false; g.fairyOpen = false; g.counselOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; if (typeof d.remain === "number") g.renRemain = d.remain; if (d.last) g.renDone = true; [d.text, d.text2].forEach((tx) => { if (tx && !(g.nightLogs || []).includes(tx)) g.nightLogs = [...(g.nightLogs || []), tx]; }); if ((d.text || d.text2) && ONW.ui.refreshInfo) ONW.ui.refreshInfo(); g.nightSel = { players: [], graves: [] }; if (!d.quiet && !g.isSpectator && d.target && typeof d.changed === "boolean") g.renFlash = [{ id: d.target, changed: d.changed, moses: !!d.moses }]; ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 調べたことを受け付けた（本人だけに届く）。対象のカードが「⭕」/「❌」の面でめくれる（本人の画面だけ。モーゼスのときは印の下に「モーゼス」。再入室は quiet = 演出なし）
    if (d.t === "psyok") { g.psyOpen = !!d.on; g.psyRemain = typeof d.remain === "number" ? d.remain : null; g.ratOpen = false; g.sheepOpen = false; g.mediumOpen = false; g.fairyOpen = false; g.counselOpen = false; g.renOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; g.dictOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.rejobOpen = false; g.mindOpen = false; g.yomiOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); }   // 心理士: 昼能力を使える（検査する2人のカードを選ぶ画面を開く。残り回数つき）
    if (d.t === "psydone") { g.psyOpen = false; g.ratOpen = false; g.sheepOpen = false; g.mediumOpen = false; g.fairyOpen = false; g.counselOpen = false; g.renOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; if (typeof d.remain === "number") g.psyRemain = d.remain; if (d.last) g.psyDone = true; [d.text, d.text2].forEach((tx) => { if (tx && !(g.nightLogs || []).includes(tx)) g.nightLogs = [...(g.nightLogs || []), tx]; }); if ((d.text || d.text2) && ONW.ui.refreshInfo) ONW.ui.refreshInfo();   /* 試みと結果は情報確認に載せる */ g.nightSel = { players: [], graves: [] }; if (!d.quiet && !g.isSpectator && d.a && d.b && typeof d.matched === "boolean") g.psyFlash = [{ id: d.a, matched: d.matched }, { id: d.b, matched: d.matched }]; ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 検査したことを受け付けた（本人だけに届く）。選んだ2人のカードが「適合」/「未適合」の面でめくれる（本人の画面だけ。再入室は quiet = 演出なし）
    if (d.t === "icarusfx") { if (ONW.stage && ONW.stage.icarusFx) ONW.stage.icarusFx(d); }   // イカロスが票を分け与えた: 全員の画面に「太陽に翼が飛び上がる」演出（だれが・だれにかは載せない。死亡者・観戦者にも届く）
    if (d.t === "hokmafx") { if (ONW.hokma && ONW.hokma.playFx) ONW.hokma.playFx(); }   // ホクマーが昼時間を短縮した: 全員の画面に「時計が薄く浮き出て針が進む」演出（だれが使ったかは載せない。死亡者・観戦者にも届く）
    if (d.t === "hackday") { g.yomiOpen = g.dictOpen = g.rejobOpen = g.mindOpen = g.exchOpen = g.sheriffOpen = g.blackFoxOpen = g.thiefOpen = g.fairyOpen = g.icarusOpen = g.goranshinOpen = g.libraOpen = false; g.wagererOpen = false; g.nightSel = { players: [], graves: [] }; if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui && ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 銀狼にハッキングされた人の偽の昼能力の結果（本物と同じ画面を閉じて、情報確認に偽の結果の文を載せる。docs/silver-wolf.md）
    if (d.t === "icarusnote") { if (ONW.roleBook) ONW.roleBook.skip(g, [d.text]); if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui && ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } }   // イカロスが票を分け与えた全員向けの通知: 情報確認にだけ載せる（画面・チャットの上には出さない。演出の字幕は icarusfx）
    if (d.t === "hakamoriday") { if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui && ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } if (!d.quiet && !g.isSpectator && ONW.stage && ONW.stage.observe) ONW.stage.observe([d.text], { title: "🪦 墓守通知" }); }   // 墓守: 昼に墓地が荒らされた瞬間の通知（墓守本人だけ。情報確認にも載る。再入室は quiet = 演出なし）
    if (d.t === "luckypub") { if (d.text && !(ONW.smoke && ONW.smoke.hiding(g))) { g.luckyPubLines = [...(g.luckyPubLines || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); if (!d.quiet && !g.isSpectator) { g.luckyPubFlash = [{ text: d.text, flip: d.flip || null }]; ONW.stage.sync(g); } } }   // ラッキーブロック: 酔い覚めと同時に公開された分（🎲バナー＋"who" のめくれ。公開された情報側にだけ記録する）
    if (d.t === "hakamorinews") { const hiding = ONW.smoke && ONW.smoke.hiding(g); if (hiding) g.smokeLogs = [...new Set([...(g.smokeLogs || []), ...(d.lines || [])])]; else (d.lines || []).forEach((t) => { if (t && !(g.nightLogs || []).includes(t)) g.nightLogs = [...(g.nightLogs || []), t]; }); if (ONW.ui && ONW.ui.refreshInfo) ONW.ui.refreshInfo(); if (!hiding && !d.quiet && (d.events || []).length) { g.hakamoriFlash = d.events; if (ONW.stage && ONW.stage.sync) ONW.stage.sync(g); } }   // 墓守: 酔い覚めの知らせ（本人のめくれ・荒らされ通知と、本人以外への全体公開。演出は hakamori.js の stageFlash）。煙幕は待機時間と昼の情報を隠すので、墓守本人にも届かない（2026-12-22作者訂正）
    if (d.t === "yomiok") { g.yomiOpen = !!d.on; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; g.dictOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.rejobOpen = false; g.mindOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); }   // 黄泉: 昼能力を使える（状態を断ち切る相手のカードを選ぶ画面を開く。自分も選べる）
    if (d.t === "yomidone") { g.yomiOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; g.yomiDone = true; if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } g.nightSel = { players: [], graves: [] }; if (d.fx) g.yomiFx = { role: "user", target: d.target, tag: d.fxTag || null }; ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 状態を断ち切ったことを受け付けた（画面を閉じて「使用済み」にする。本人だけに届く）。d.fx のとき、刀の演出(3of4)を出す印 g.yomiFx を立てる
    if (d.t === "hokmaok") { g.hokmaOpen = !!d.on; g.agentOpen = false; g.wagererOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; g.dictOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.rejobOpen = false; g.mindOpen = false; g.yomiOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); }   // ホクマー: 昼能力を使える（対象を選ばない操作欄を開く。何度でも使える）
    if (d.t === "agentok") { g.agentOpen = !!d.on; g.agentPick = !!d.pick; g.hokmaOpen = false; g.wagererOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; g.dictOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.rejobOpen = false; g.mindOpen = false; g.yomiOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); }   // 代行者: 昼能力を使える（本物は確認だけ・思い込みは対象を選ぶ）
    if (d.t === "hokmadone") { g.hokmaOpen = false; if (typeof d.count === "number") g.hokmaCount = d.count; if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 昼時間を短縮したことを受け付けた（画面を閉じて、使った回数を覚える。本人だけに届く）
    if (d.t === "agentdone") { g.agentOpen = false; if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 代行者: 指令対象を確認した（画面を閉じる。本人だけに届く）
    if (d.t === "wagererok") { g.wagererOpen = !!d.on; g.wagererFake = !!d.fake; g.wagererOptions = d.options || []; g.wagererCur = d.cur || null; g.hokmaOpen = false; g.agentOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; g.dictOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.rejobOpen = false; g.mindOpen = false; g.yomiOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); }   // 勝負師: 昼能力を使える（勝利する陣営の選択肢を開く。何度でも選び直せる。fake = 銀狼にハッキングされた思い込みの偽UI）
    if (d.t === "wagererdone") { g.wagererOpen = false; if (d.key) g.wagererCur = d.key; if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 勝負師: 予想を決めた（画面を閉じて、選んだ予想を覚える。本人だけに届く）
    if (d.t === "yomitold") { if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); } if (d.fx) g.yomiFx = { role: "target", tag: d.fxTag || null }; ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 黄泉に状態を断ち切られたと分かる状況（封印の解除・酔いが覚める）: 使われた人にだけ届く。刀の演出(3of4)を出す印 g.yomiFx
    if (d.t === "icarusok") { g.icarusMax = Number(d.max) || 1; g.yomiOpen = false; g.icarusOpen = !!d.on; g.fairyOpen = false; g.goranshinOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; g.dictOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.rejobOpen = false; g.mindOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // イカロス: 昼能力を使える（票を分け与える相手のカードを選ぶ画面を開く）
    if (d.t === "icarusdone") { g.icarusOpen = false; g.fairyOpen = false; g.goranshinOpen = false; g.thiefOpen = false; g.libraOpen = false; g.predOpen = false; if (Array.isArray(d.given)) g.icarusGiven = d.given.slice(); else if (d.target) g.icarusGiven = [...(g.icarusGiven || []), d.target]; if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); }   /* 何をしたかは情報確認に載せる（議論タイムの画面・チャットの上には出さない） */ g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 票を分け与えたことを受け付けた（画面を閉じる。使い切るまで昼能力ボタンからまた開ける。本人だけに届く）
    if (d.t === "goranshinok") { g.yomiOpen = false; g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = !!d.on; g.sheepOpen = false; g.mediumOpen = false; g.libraOpen = false; g.predOpen = false; g.dictOpen = false; g.exchOpen = false; g.sheriffOpen = false; g.blackFoxOpen = false; g.rejobOpen = false; g.mindOpen = false; g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); }   // 御乱心: 昼能力を使える（投票先を変える相手のカードを選ぶ画面を開く）
    if (d.t === "goranshindone") { g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.libraOpen = false; g.predOpen = false; g.goranshinDone = true; if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); }   /* 何をしたかは情報確認に載せる */ g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); }   // 御乱心を使ったことを受け付けた（画面を閉じて「使用済み」にする。本人だけに届く）
    if (d.t === "thiefdone") { g.thiefOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.libraOpen = false; g.predOpen = false; g.thiefDone = true; if (d.text && !(g.nightLogs || []).includes(d.text)) { g.nightLogs = [...(g.nightLogs || []), d.text]; if (ONW.ui.refreshInfo) ONW.ui.refreshInfo(); }   /* 何をしたか（盗めた/失敗）は情報確認に載せる（議論タイムの画面・チャットの上には出さない） */ g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); if (ONW.ui && g.phase === PH().ONLINE_DAY) ONW.ui.render(g); if (d.target && ONW.thief && ONW.thief.play) ONW.thief.play(d.target, !!d.ok); }   // 盗んだことを受け付けた（画面を閉じて「使用済み」を出す。本人だけに届く）。盗んだその瞬間に、本人の画面だけで盗む演出（再入室で戻すときは target なし＝演出しない）
    if (d.t === "voteclosed") { g.voteClosed = true; ONW.stage.sync(g); if (ONW.ui) ONW.ui.render(g); return; }   // 投票締め切り: 選択フェーズ中はカードを押しても票先が動かない
    if (d.t === "forcevote") { g.voted = !!d.v; }   // デバッグ: ホストが投票先を指定した/解除した
    if (d.t === "result" && !(g.phase === PH().ONLINE_RESULT && g.result)) { g.dukeIds = null; g.cinderellaVotePicker = null;   // 既にこの試合の結果を受け取り済みなら二重配布（再接続時の再送）は無視する: resultStage を "exec" に戻すと、開始済みの演出（stage の seq）が二度と始まらず固まってしまう
      g.strawPick = null; g.strawWait = null; g.detWait = false; if (ONW.detective && ONW.detective.closeAsk) ONW.detective.closeAsk(); g.strawShake = []; g.result = d.result; g.mimicView = { ...(g.mimicView || {}), ...((d.result && d.result.mimic) || {}) }; g.cloneView = { ...(g.cloneView || {}), ...((d.result && d.result.clone) || {}) }; g.personaView = { ...(g.personaView || {}), ...((d.result && d.result.persona) || {}) };   // クローン: 結果発表でめくれるカードに、思い込んでいる役職の枠を出す / ペルソナ: 仮面を被せる
      if (d.ghost) g.ghostLog = d.ghost; g.resultStage = d.result && d.result.abandoned ? "sheet" : "exec"; g.resultCap = ""; g.phase = PH().ONLINE_RESULT;   // 廃村は演出なしで最終結果（シート）へ飛ぶ
      if (!g.isSpectator && !g.debugOn && !(d.result && d.result.abandoned)) {   // 自分の戦績と試合データ（リザルト＋昼チャット）を保存（ログイン中のみ・デバッグ/観戦/廃村は保存しない）
        const mkey = `${net.code || ""}:${g.dealStart || 0}`;
        const sp = ONW.stats ? ONW.stats.record(d.result, mkey) : null;
        if (ONW.replay) ONW.replay.save(d.result, mkey, sp);
      }
      g.achvReports = (d.result && d.result.achvReports) || {};   // 実績: 今回新規解除した人の申告（CPU分はホストが載せ済み。人間分は achvupdate で届く）
      if (ONW.achievements && !g.isSpectator && !g.debugOn && !(d.result && d.result.abandoned)) ONW.achievements.onResult(d.result, `${net.code || ""}:${g.dealStart || 0}`);   // 実績: 自分の新規解除を保存してホストへ申告する
    }
    if (d.t === "achvupdate") { g.achvReports = d.reports || {}; }   // 実績: 新規解除の申告が集まった（結果シートの下の欄を更新する）
    if (!quiet) rerender();
  }

  // ---- COボード（プレイヤー一覧 + 誰が何をCOしたか）----
  function boardView() {
    const g = G();
    return g.players.map((p) => ({ id: p.id, name: p.name, cpu: !!p.isCpu, dead: isDead(p.id), shot: isDead(p.id) && (g.deadKind || {})[p.id] === "shot", step: isDead(p.id) ? ((g.deadStep || {})[p.id] || 0) : 0, fox: (g.foxCursed || []).includes(p.id), kwfox: (g.kwCursed || []).includes(p.id), bffox: (g.bfCursed || []).includes(p.id), tanuki: (g.tanukiCursed || []).includes(p.id), fx: isDead(p.id) && (g.deadKind || {})[p.id] === "foxvote" ? ONW.foxVote.labelOf(g, p.id) : null, mark: isDead(p.id) && !(g.foxCursed || []).includes(p.id) && !(g.tanukiCursed || []).includes(p.id) && (g.deadKind || {})[p.id] !== "shot" ? ONW.deathMarkOf((g.deadKind || {})[p.id], g, p.id) : null, co: boardEntry(p.id).co, cos: boardEntry(p.id).cos, segIds: boardEntry(p.id).segs.filter((x) => x.co).map((x) => x.id), results: boardEntry(p.id).results }));
  }
  /** プレイヤー一覧の下に出す「変化公開」: 公開ON→変化前→変化後 / OFFで候補あり→変化先の候補 / それ以外→なし */
  function tfView() {
    const g = G(), deck = g.deckPaper || null;   // deck: 「手動配役を変化公開に表示」OFFのときの「今回の配役」の紙（陣営ごとの配役。変化役だけの配役では null で前と同じ）
    if (g.revealTransforms) return (g.tfLines && g.tfLines.length) || deck ? { mode: g.tfLines && g.tfLines.length ? "reveal" : "deck", lines: g.tfLines || [], pairs: g.tfPairs || [], deck } : null;   // pairs: ガイドの「現在の配役」を変化後で数え直すための { b: 変化前, a: 変化後 }
    const lines = (g.coDeck || []).filter((x) => x.cand).map((x) => rn(x.r));
    return lines.length || deck ? { mode: lines.length ? "cand" : "deck", lines, deck } : null;
  }
  function sendBoard() { const m = { t: "coboard", board: boardView(), tf: tfView() }; sendAll(m); sendSpec(m); }
  /** CO盤面の1人ぶん。COごとに「そのCO＋そのあとの結果開示・情報開示」を1つのまとまり(segs)で持ち、
   *  CO取り消しでそのまとまりごと消せるようにする（作者指示 2026-12-15）。co/cos/results は segs から作り直す派生値 */
  function boardEntry(id) {
    const g = G();
    const e = (g.coBoard[id] = g.coBoard[id] || { co: null, cos: [], results: [], segs: [], segSeq: 0 });
    if (!Array.isArray(e.segs)) {   // 旧形式（引き継ぎ直後など）: 結果は最後のCOのものとして移す
      const cos = e.cos && e.cos.length ? e.cos : (e.co ? [e.co] : []);
      e.segs = cos.map((co, i) => ({ id: i + 1, co, results: i === cos.length - 1 ? (e.results || []) : [] }));
      if (!cos.length && (e.results || []).length) e.segs = [{ id: 1, co: null, results: e.results }];
      e.segSeq = e.segs.length;
    }
    return boardSync(e);
  }
  function boardSync(e) {
    const coSegs = (e.segs || []).filter((x) => x.co);
    e.co = coSegs.length ? coSegs[coSegs.length - 1].co : null;
    e.cos = coSegs.map((x) => x.co);
    e.results = (e.segs || []).flatMap((x) => x.results || []);
    return e;
  }
  function boardCo(id, co) { const e = boardEntry(id); e.segSeq = (e.segSeq || 0) + 1; e.segs.push({ id: e.segSeq, co, results: [] }); return boardSync(e); }
  function boardResult(id, result) {
    const e = boardEntry(id);
    let seg = e.segs[e.segs.length - 1];
    if (!seg) { e.segSeq = (e.segSeq || 0) + 1; seg = { id: e.segSeq, co: null, results: [] }; e.segs.push(seg); }
    seg.results.push(result);
    return boardSync(e);
  }
  function boardSegId(id) { const e = boardEntry(id), seg = e.segs[e.segs.length - 1]; return seg ? seg.id : 0; }

  /** 観戦者へも流す（個人の役職などは送らない） */
  function sendSpec(msg) { G().spectators.forEach((id) => send(id, msg)); }
  /** テレパシーの発言を、成分のメンバーと観戦者にだけ届ける。宛先ごとに、その人が見られる分だけに絞る（未覚醒の酔っ払いには届けない） */
  function deliverTelepathy() {
    const g = G(), log = g.telepathyLog || [];
    g.players.forEach((p) => {
      if (p.isCpu || ONW.hiddenDrunk(g, p.id)) return;
      const mine = log.filter((e) => (e.members || []).includes(p.id));
      if (mine.length) send(p.id, { t: "tpchatlog", log: mine });
    });
    if (log.length) sendSpec({ t: "tpchatlog", log });
  }
  /** 囁きの発言を、送信時点で見える人と観戦者にだけ届ける。宛先ごとに、その人が見られる分だけに絞る（未覚醒の酔っ払いには届けない） */
  function deliverWhisper() {
    const g = G(), log = g.whisperLog || [];
    g.players.forEach((p) => {
      if (p.isCpu || ONW.hiddenDrunk(g, p.id)) return;
      const mine = log.filter((e) => (e.members || []).includes(p.id));
      if (mine.length) send(p.id, { t: "whisperchatlog", log: mine });
    });
    if (log.length) sendSpec({ t: "whisperchatlog", log });
  }
  /** 死亡でテレパシーの成分が変わったあと、接続に関わる生存者へ最新の成分を送り直す（killPlayer の連鎖が終わった直後に呼ぶ）。
   *  これをしないと、相手が死んだ人の画面に「〇〇にだけ届きます」が残り、送った秘密がホストで無言に捨てられる */
  function refreshTelepathyAfterDeath() {
    const g = G();
    if (!ONW.telepathist || !g.inGame || !ONW.telepathist.picks) return;
    const involved = new Set();
    ONW.telepathist.picks(g).forEach(([h, t]) => { involved.add(h); involved.add(t); });
    involved.forEach((pid) => {
      const p = g.players.find((q) => q.id === pid);
      if (!p || p.isCpu || isDead(pid)) return;
      const comp = ONW.telepathist.component(g, pid);
      send(pid, { t: "telepathyset", members: comp && comp.length > 1 ? comp : null });
    });
  }


  // ---- 死亡者 / 霊界チャット / 観戦者向けの全員情報 ----
  const isDead = (id) => (G().deadIds || []).includes(id);
  /** 霊界チャットに参加できる人: 観戦者・観戦中のホスト・昼中に死亡した人 */
  net.canGhost = function () { const g = G(); return !!(g.isSpectator || g.isDead || (g.hostSpec && net.isHost && g.inGame)); };
  function ghostRecipients() {
    const g = G(), ids = [...g.spectators, ...(g.deadIds || []).filter((id) => { const p = g.players.find((q) => q.id === id); return p && !p.isCpu; })];
    if (g.hostSpec && g.inGame) ids.push(net.selfSeat);
    return [...new Set(ids)];
  }
  function sendGhost() { const g = G(), m = { t: "ghostlog", log: g.ghostLog }; ghostRecipients().forEach((id) => send(id, m)); }
  function ghostNameOf(id) {
    const g = G(), p = g.players.find((q) => q.id === id);
    if (p) return p.name;
    if (id === HS()) return ((g.specRoster || []).find((x) => x.id === HS()) || {}).name || "ホスト";
    return g.specNames[id] || "観戦者";
  }
  /** 観戦者に見せる「全員の役職・夜の行動・投票」。参加者には送らない */
  function specInfoMsg() {
    const g = G();
    if (!g.inGame || !g.initialRoles || !g.players.length || !Object.keys(g.initialRoles).length) return { t: "specinfo", info: null };
    const res = !!g.nightResolved, nm = (id) => (g.players.find((q) => q.id === id) || {}).name || "?";
    const players = g.players.map((p) => ({ id: p.id, name: p.name, cpu: !!p.isCpu, dead: isDead(p.id), from: g.transformFrom[p.id] || null, lover: ONW.isLover(g, p.id), client: !!(ONW.proxyAgent && ONW.proxyAgent.isClient(g, p.id)), ini: g.initialRoles[p.id], cur: res ? g.currentRoles[p.id] : null, chem: (ONW.chemical && ONW.chemical.is(g, p.id)) ? { ini: ONW.chemical.roleAt(g, p.id, "sub", true), from: (ONW.chemical.ov(g, p.id) || {}).from || null, cur: res ? ONW.chemical.roleAt(g, p.id, "sub", false) : null } : null }));
    const center = (g.center0 || g.center || []).map((r, i) => ({ ini: r, from: (g.centerTransformFrom || {})[i] || null, cur: res ? g.center[i] : null }));
    let sels = [];
    if (g.phase === PH().ONLINE_NIGHT) {
      sels = g.players.filter((p) => !p.isCpu && !(g.drunkOverlay && g.drunkOverlay[p.id]) && !(ONW.amnesia && ONW.amnesia.is(g, p.id))).flatMap((p) => chemSlots(g, p.id).filter((slot) => isActive(slotUi(g, p.id, slot))).map((slot) => {
        const er = slotUi(g, p.id, slot), sel = slotSel(g, p.id, slot) || { players: [], graves: [] };
        const picks = [...(sel.players || []).map(nm), ...(sel.graves || []).map((i) => `墓地${i + 1}`), ...(Number.isInteger(sel.pick) ? [`山札の${sel.pick + 1}枚目`] : [])];
        const text = picks.length ? `選択中: ${picks.join("、")}` : "未選択";
        return { name: p.name, role: er, text };
      }));
    }
    const votes = g.phase === PH().ONLINE_VOTE ? g.players.map((p) => ({ from: p.name, to: g.votes[p.id] ? nm(g.votes[p.id]) : null, w: ONW.vote.weightOf(g, p.id), x: isDead(p.id) })) : [];
    return { t: "specinfo", info: { shoe: (ONW.cinderella && ONW.cinderella.state(g) && ONW.cinderella.state(g).started) ? ONW.cinderella.state(g).picker : null, dcnt: g.deckCnt || null, mimicMap: ONW.mimic.pubMap(g, res), cloneMap: ONW.clone ? ONW.clone.pubMap(g, res) : {}, personaMap: ONW.persona ? ONW.persona.pubMap(g, res) : {}, players, center, log: g.nightLogsAll || [], mimicInfo: (g.mimicInfo || []).map((x) => ({ by: x.by, role: (ONW.ROLE_INFO[x.role] || {}).name || x.role, grave: !!x.grave })), cloneInfo: (g.cloneInfo || []).map((x) => ({ by: x.by, role: (ONW.ROLE_INFO[x.role] || {}).name || x.role, grave: !!x.grave })), personaInfo: ONW.persona ? ONW.persona.infoLines(g).map((x) => ({ by: x.by, role: x.role ? ((ONW.ROLE_INFO[x.role] || {}).name || x.role) : "" })) : [], trailInfo: (g.trailInfo || []).map((x) => ({ by: x.by, name: ONW.trailblazer.fateName(x.fate) })), sels, votes, libra: ONW.libra.specLine(g, nm), predict: ONW.predictor.specLines(g, nm), wagerer: ONW.wagerer ? ONW.wagerer.specLines(g, nm) : [], dict: g.dictator ? { by: nm(g.dictator.by), target: (g.dictator.chosenList || [g.dictator.chosen || g.dictator.target]).map(nm).join("・"), coup: !!g.dictator.coup, rebels: (g.dictator.rebels || []).map(nm) } : null, mind: ONW.mindWolf.specLines(g, nm), sense: ONW.senseSeer.specLines(g, nm), photo: ONW.nanoka ? ONW.nanoka.photoSpecLines(g, nm) : [], eraser: ONW.eraserWolf.specLines(g, nm), major: ONW.major.specLines(g, nm), finger: ONW.fingerReader.specLines(g, nm), seal: ONW.seal.specLines(g, nm), night: g.phase === PH().ONLINE_NIGHT, vote: g.phase === PH().ONLINE_VOTE } };
  }
  /**
   * 選挙管理委員（js/roles/village/election_manager.js）: 見られる人（人間）にだけ、いまの全員の投票先 { 投票者: 投票先 } を送る（ホストのみ）。
   * 票が変わるたび・投票の始まり/締め切り・酔い覚めなどで呼ぶ（sendSpecInfo の中からも呼ばれる）。同じ内容は再送しない。見えなくなった人には null を送って矢印を消す。
   * 受けた画面は g.emVotes に入れて矢印にするだけ（チャット・情報確認には何も載せない）。
   */
  function emSync() {
    const g = G(), EM = ONW.electionManager;
    if (!net.isHost || !g.inGame || !EM) return;
    try { EM.track(g); } catch (e) { if (typeof console !== "undefined" && console.error) console.error("[emSync] track", e); }
    g.emSent = g.emSent || {};
    const obs = new Set(EM.observers(g)), view = EM.view(g);
    const specs = new Set((g.spectators || []).concat(g.hostSpec && HS() ? [HS()] : []));   // 観戦者（ホストが観戦中ならホストも）は、選管と同じく矢印が見える。死亡したプレイヤーは対象外
    const ids = new Set(g.players.filter((p) => !p.isCpu).map((p) => p.id)); specs.forEach((id) => ids.add(id));
    ids.forEach((id) => {
      const msg = view && (obs.has(id) || specs.has(id)) ? JSON.stringify(view) : null;
      if (msg === (g.emSent[id] || null)) return;
      if (msg) g.emSent[id] = msg; else delete g.emSent[id];
      send(id, { t: "emvotes", votes: msg ? view : null });
    });
  }
  function sendSpecInfo() {
    const g = G(), m = specInfoMsg();
    sendSpec(m);
    if (g.hostSpec && g.inGame && net.isHost) send(net.selfSeat, m);
    emSync();   // 票が変わったとき・酔いが覚めたときなど、観戦者へ送るタイミングで選挙管理委員の矢印も更新する
  }

  let killNest = 0;
  let beggarBatch = null;   // 乞食の即時交換用: いま処理中の killPlayer の入れ子の中で死んだ人のID（最も外側の死亡処理が終わった時点でまとめて ONW.beggar.resolveDay に渡す）
  /**
   * 昼の復活（スティーブ・保安官の執行。2of4）: 撃たれて死んだスティーブを、その場で1度だけ不死のトーテムで生き返らせる（ホストのみ。hostSheriff が victims を killPlayer で死なせた直後に呼ぶ）。
   *   判定と状態の巻き戻しは ONW.steve.reviveDay（g.deadIds / deadKind / deadBy / deadStep を消す・g.steveUsed を立てる・g.steveLog に記録）。ここは通信だけ:
   *     ・本人の霊界を解除（{ t: "dead", v: false }）/ 全員の情報確認に「〇〇 は不死のトーテムにより復活しました。」（チャットには流さない）/ 盤面・観戦者・霊界の再送
   *     ・{ t: "steverevive", id, name, when: "day", reason: "shot" } を全員に送る（3of4 の不死のトーテムの演出が受ける。昼は全員の画面に出す）
   *   戻らないもの: 撃たれた瞬間に起きた連鎖（心中・後追い・王国滅亡・姫君の昇格）と、撃たれたときに消えた投票。戻り値: 復活したら true
   */
  function steveReviveDay(id) {
    const g = G(), p = g.players.find((q) => q.id === id);
    if (!net.isHost || !g.inGame || !p || !ONW.steve || !ONW.steve.reviveDay(g, id)) return false;
    const line = `${p.name} は不死のトーテムにより復活しました。`;
    deathNote(line);   // 情報確認にだけ載せる（チャットには流さない。OJv26_11_14-5）
    (g.dayLogsAll = g.dayLogsAll || []).push(`${ONW.roles.getInfo(ONW.ROLE.STEVE).name} ${p.name} は不死のトーテムにより復活しました。`);   // 結果発表の「昼行動結果」
    if (!p.isCpu) send(id, { t: "dead", v: false });
    const m = { t: "steverevive", id, name: p.name, when: "day", reason: "shot" };
    sendAll(m); sendSpec(m);
    sendBoard(); sendSpecInfo(); sendGhost();
    refreshTelepathyAfterDeath();   // 復活でテレパシーの成分が戻ることもあるので送り直す
    rerender();
    return true;
  }
  net.steveReviveDay = steveReviveDay;
  /** 乞食の交換結果を本人だけに知らせる（成功・失敗とも。CPUの乞食には送らない） */
  function hostBeggarNotify(g, entries) {
    (entries || []).forEach((e) => {
      const p = g.players.find((q) => q.id === e.by);
      if (!p || p.isCpu) return;
      const text = ONW.beggar.noticeText(g, e, (x) => nameOf(x));
      if (text) send(e.by, { t: "beggarnews", text, target: e.target || null, role: e.role || null });
    });
  }
  /** 昼中の死亡（killPlayer の最も外側の連鎖）が終わったところで、乞食の即時交換を解決する */
  function hostBeggarDay() {
    const g = G(), batch = beggarBatch; beggarBatch = null;
    if (!batch || !batch.length || !ONW.beggar || !net.isHost || !g.inGame) return;
    const before = ONW.mimic.snap(g);   // 交換前の盤面（後覚者の通知判定用）
    const es = ONW.beggar.resolveDay(g, batch.filter((id) => (g.deadIds || []).includes(id)));
    if (es.length) { hostBeggarNotify(g, es); sendBoard(); sendSpecInfo(); }
    if (g.phase === PH().ONLINE_DAY) dayShift(before);   // 乞食の交換で後覚者が絡んだら、その場で後覚者の能力（交換関係者だけ。作者指示 2026-12-07）
    hostMagicianDay();   // 乞食の交換で魔法使いの盗みが起きていたら、即時に知らせる
    hostBellDay();   // 鈴の巫女: 昼の死亡連鎖の中で能力が届いていたら、鈴を知らせる
  }
  /** 魔法使いの昼の盗み（昼の変化で起きた分）を本人だけに知らせる（即時の魔法陣演出つき。CPUの魔法使いには送らない） */
  function hostMagicianDay() {
    const g = G();
    if (!ONW.magician || !net.isHost || !g.inGame) return;
    (g.magicianStealLog || []).filter((e) => e.when === "day" && !e.dayTold).forEach((e) => {
      e.dayTold = true;
      (e.magicians || []).forEach((m) => {
        const p = g.players.find((q) => q.id === m);
        if (!p || p.isCpu) return;
        send(m, { t: "magiciannews", text: ONW.magician.noticeText(g, e, m), role: e.role, from: e.target });
      });
    });
  }
  /** 鈴の巫女の昼の鈴: 昼に能力を使われた鈴の巫女へ、未配信の鈴を bellnews で知らせる（バナー＋SEが回数ぶん。本人だけ。CPUには送らない） */
  function hostBellDay() {
    const g = G();
    if (!ONW.bellMiko || !net.isHost || !g.inGame) return;
    ONW.bellMiko.deliverAll(g, (id, n) => {
      const p = g.players.find((q) => q.id === id);
      if (!p || p.isCpu) return;
      send(id, { t: "bellnews", count: n, text: ONW.bellMiko.ringText(n) });
    });
  }
  /** 黒鳥の狂人の昼の付与確認: 対象の役職が変わっていたら付与を切り替え（通知なし）、第三陣営になっていたらその時点で失敗通知を全体へ出す（作者指定 2026-12-28） */
  function hostBlackBirdDay() {
    const g = G();
    if (!ONW.blackBird || !net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    const failed = ONW.blackBird.refreshAll(g);
    if (!failed.length) return;
    failed.forEach(() => {
      pushChat(null, "黒鳥は失敗しました。", "sys");   // 全体通知: チャットに残し、全員（観戦者含む）にバナーも出す
      const m = { t: "blackbirdfailpub" };
      sendAll(m); sendSpec(m);
      if (ONW.ui.showBlackBirdFail) ONW.ui.showBlackBirdFail();   // ホスト本人
    });
    rerender();
  }
  /** 墓守の昼の荒らされ通知: 昼の連鎖で墓地が荒らされた分（g.hakamoriDayPending）を、いまの墓守へ即時に知らせる（本人だけ。CPUには送らないが、配信記録は hakamori.js 側に残る） */
  function hostHakamoriDay() {
    const g = G();
    if (!ONW.hakamori || !net.isHost || !g.inGame) return;
    ONW.hakamori.drainDay(g).forEach((d) => {
      const p = g.players.find((q) => q.id === d.to);
      if (!p || p.isCpu) return;
      send(d.to, { t: "hakamoriday", text: d.text });
    });
  }
  /** 多重人格: 昼のリアルタイム演出キュー（mpLive）を本人へ送る。反転は自分のカードが人格の面で裏返る（mpnews） */
  function flushMpLive(delayId, delayMs) {
    const g = G();
    if (!ONW.multiPersona || !g.mpLive || !g.mpLive.length) return;
    const q = g.mpLive.splice(0);
    q.forEach((ev) => {
      const p = g.players.find((x) => x.id === ev.id);
      if (!p || p.isCpu) return;
      const delay = delayMs && ev.id === delayId && ev.kind !== "flip" ? delayMs : 0;   // 墓地交換等の演出が終わってから「なった」めくりを出す（パッチ→墓地→多重人格→初期人格）
      if (ev.kind === "flip") send(ev.id, { t: "mpnews", text: g.smokeOn ? null : ev.text, face: ev.face });
      else if (ev.kind === "became") { if (!g.smokeOn) send(ev.id, { t: "mpnews", text: ev.text, became: ev.face, delay }); }   // 煙幕中は「なったこと」も分からない（マイクラ版）
      else if (ev.kind === "away") { if (!g.smokeOn) send(ev.id, { t: "mpnews", text: ev.text, away: ev.face, delay }); }
    });
  }
  /** 多重人格: 昼能力が1つ使われた（反転トリガー＋リアルタイム演出）。各 host 関数の検証後・ゲート前に呼ぶ（マイクラ版はゲート失敗でも dayActionDone が立つ） */
  function mpDay(id, role) {
    const g = G();
    if (ONW.multiPersona) { ONW.multiPersona.onAbility(g, id, role, "day"); flushMpLive(); }
  }
  /** 昼中に死亡させる（ホストのみ）。死亡した人は投票・発言ができなくなり、霊界チャットに入る */
  net.killPlayer = function (id, byMate, kind, opts) {
    const g = G(), p = g.players.find((q) => q.id === id);
    if (!net.isHost || !g.inGame || !p || ![PH().ONLINE_DAY, PH().ONLINE_VOTE].includes(g.phase)) return;
    g.deadIds = g.deadIds || [];
    if (g.deadIds.includes(id)) return;
    if (ONW.matchLog) ONW.matchLog.record("player.kill", { id, name: p.name, byMate: byMate || null, kind: kind || null, opts: opts || null });
    if (!killNest) beggarBatch = [];
    killNest++;   // 入れ子の深さ（心中・後追いの連鎖・保安官の撃つ処理の中では、全員死亡スキップの判定を最後まで待つ。スティーブの復活で全員死亡でなくなることがあるため）
    try {
    g.deadIds.push(id);
    if (g.phase === PH().ONLINE_DAY) { (g.dayDeathIds = g.dayDeathIds || []); if (!g.dayDeathIds.includes(id)) g.dayDeathIds.push(id); }   // 霊媒師の対象判定用: 昼議論中に死んだ人（マイクラ版 preVoteDeadIds 相当。昼のはじめの呪殺も ONLINE_DAY に起きる。投票フェーズの死は入れない）
    if (g.coffeeMute) delete g.coffeeMute[id];   // ケセド: 死亡した人のコーヒータイムは解除される（マイクラ版 clearCoffeeMuteForDeadPlayers。相手側は継続）
    if (beggarBatch) beggarBatch.push(id);
    (g.deadKind = g.deadKind || {})[id] = kind || (byMate ? "follow" : "dead"); (g.deadBy = g.deadBy || {})[id] = byMate || null;
    // 連鎖の段（保安官の連鎖化）: opts.step = この死の段（撃たれた人 0 → 道連れ・心中・後追い・王国滅亡 1 → その先 2 …）。画面は段ごとに時間差で出す（stage.js）。step を渡さない死に方（呪殺など）は今までどおり（段なし）
    const stepped = !!(opts && typeof opts.step === "number");
    if (stepped) (g.deadStep = g.deadStep || {})[id] = opts.step;   // 結果発表・戦績で「呪殺 / 後追い / 死亡」を出し分ける
    delete g.votes[id];
    Object.keys(g.votes).forEach((v) => { if (g.votes[v] === id) delete g.votes[v]; });
    emSync();   // 選挙管理委員: 死んだ人の票・死んだ人への票は矢印から消える
    // 情報確認だけに出す死亡の知らせ（チャットには出さない）。呪殺は妖狐と狐憑きで言葉を変えない。撃たれた(kind "shot" = 保安官)は執行と誤爆で言葉を変えない
    const NOTE = { fox: `${p.name} が呪殺されました。`, cupid: `${p.name} が後追いしました。`, fanatic: `${p.name} が後追いしました。`, follow: `${p.name} が後追いしました。`, lovers: `${p.name} が心中しました。`, queen: `${p.name} が王国滅亡で死亡しました。`, mad: `${p.name}は狂い死にました。`, shot: `${p.name} が撃たれました。`, tomo: `${p.name} が道連れになりました。`, blackfox: `${p.name} が黒魔術で死亡しました。`, blackfox_kill: `${p.name} が呪殺されました。`, blackfox_runaway: `${p.name} は黒魔術が暴走して死亡しました。`, thread: `${p.name} はペアの後を追いました。` };
    if (NOTE[kind]) deathNote(NOTE[kind]);
    else if (kind === "foxvote") pushChat(null, (ONW.foxVote.labelOf(g, id) === "身代わり" ? `${nameOf((((g.foxVote && g.foxVote.subs) || []).find((x) => x.servant === id) || {}).master) || "ご主人"} が妖狐投票で追放されそうになり、従者の ${p.name} が身代わりになって追放されました。` : (() => { const foxRoles = ["fox", "fox_marked", "kogitsune", "black_fox", "kitsune_wolf"]; const cards = ONW.chemical && ONW.chemical.rolesOf ? ONW.chemical.rolesOf(g, id) : [g.currentRoles[id]]; const fr = foxRoles.includes(g.currentRoles[id]) ? g.currentRoles[id] : cards.find((r) => foxRoles.includes(r)); const rn2 = fr ? (ONW.ROLE_INFO[fr] || {}).name : "妖狐"; return ONW.foxVote.labelOf(g, id) === "狩猟" ? `${rn2} ${p.name} がキツネ狩りに狩られて追放されました。` : `${rn2} ${p.name} が妖狐投票で追放されました。`; })()), "death");
    else if (byMate) deathNote(`${p.name} が心中しました。`);
    else pushChat(null, `${p.name} が死亡しました。`, "death");
    if (!p.isCpu) send(id, { t: "dead", v: true, log: g.ghostLog });
    // 姫君: 女王が死んだとき、生きている姫君がいれば、その場で女王に昇格する（死因は問わない。王国滅亡は起きない。js/roles/village/princess.js）。恋人の心中・後追いの連鎖より先に行う
    if (ONW.princess) ONW.princess.onDayDeath(RC(), id);
    if (ONW.cinderella) ONW.cinderella.onDeath(g, id);   // シンデレラ: 靴を拾った人かシンデレラ本人が死亡したらシンデレラは村人になる（ロック時はならない）
    // 恋人: 昼中の死因が何であっても（今後増える死因も、この関数を通すかぎり）、死んだ瞬間に相方も心中で死亡する
    // 妖狐: 死んだ妖狐のあとを背徳者が追う（後追い）。連鎖の順は ONW.deathFollowers（恋人の心中 → キューピッドの後追い → 背徳者の後追い）
    if (!(opts && opts.noChain)) ONW.deathFollowers(g, id, g.deadKind[id]).forEach((f) => { if (!g.deadIds.includes(f.id)) { if (f.kind === "thread" && ONW.threadSpinner) ONW.threadSpinner.noteEvent(g, f); if (f.telepathist && ONW.telepathist) ONW.telepathist.noteFollow(g, f.id, id); net.killPlayer(f.id, p.name, f.kind, stepped ? { step: opts.step + 1 } : undefined); } });
    chemHooks("dayDeath", (h) => h.fn(RC(), id));   // 昼中の死亡の通知（フリーター: 就職先が死亡したら再就職できると知らせる）。連鎖で死ぬ人が出そろってから呼ぶ
    sendBoard(); sendSpecInfo(); sendGhost();
    rerender();
    } finally { killNest--; }
    if (!killNest) { hostBeggarDay(); skipIfAllDead(); checkActWait(); if (ONW.multiPersona) ONW.multiPersona.freezeDead(g); refreshTelepathyAfterDeath(); }   // 乞食の即時交換（今回の連鎖で死んだ人が対象。スティーブの復活で戻った人は deadIds から外れているので対象にならない）。そのあと全員死亡スキップの判定。多重人格: 昼に死んだら人格を凍結。テレパシー: 死で成分が変わったら送り直す
  };
  function runAllDeadSkip(g) {   // 全員死亡スキップの実行本体（一時停止で止めていた場合の仕掛け直しでも同じものを使う）
    const cur = ONW.game;
    g.allDeadSkip = null;
    if (!cur || cur !== g || ![PH().ONLINE_DAY, PH().ONLINE_VOTE].includes(g.phase)) return;
    g.foxVote = null; g.votes = {}; g.phase = PH().ONLINE_VOTE;   // 投票はしない（全員が死んでいるので未投票のまま）。結果の計算は通常の投票終了と同じ
    finishVoting();
  }
  /** 昼（議論・投票）の途中で全員が死んだら、残りの議論時間と投票時間を飛ばして、すぐ結果発表にする（死亡の演出が見える分だけ待つ）。何度呼んでも1回だけ */
  function skipIfAllDead() {
    const g = G();
    if (!net.isHost || !g.inGame || g.allDeadSkip || ![PH().ONLINE_DAY, PH().ONLINE_VOTE].includes(g.phase)) return false;
    if (!g.players.length || !g.players.every((p) => isDead(p.id))) return false;
    clearTimers(); haltClock();
    if (g.dayStartId) { clearTimeout(g.dayStartId); g.dayStartId = null; g.dayBegin = null; }
    g.cpuQueue = [];
    g.allDeadSkip = setTimeout(() => runAllDeadSkip(g), ALL_DEAD_WAIT_MS);
    return true;
  }
  const ALL_DEAD_WAIT_MS = 2800;

  /** ロビーのCPU行の装備実績（表示専用）: ホストがCPUの席ごとに1回だけランダムに割り当てて全員へ配る。
   * 描画のたびに抽選し直すとルーム設定を開くたびに変わってしまうため、割り当ては g.cpuLobbyAchv に固定する。
   * CPUが増えた席だけ新規抽選、減った席は切り捨てる（増やし直したら新しいCPUとして抽選し直し）。
   * 試合中の装備実績（g.cpuAchv、試合開始時にランダム）は従来どおり別物 */
  function ensureCpuLobbyAchv(g) {
    const n = Math.max(0, Math.min(14, g.cpuCount || 0));
    const arr = Array.isArray(g.cpuLobbyAchv) ? g.cpuLobbyAchv.slice(0, n) : [];
    while (arr.length < n) arr.push(ONW.achievements ? ONW.achievements.randomId() : null);
    for (let i = 0; i < arr.length; i++) if (arr[i] && ONW.achievements && !ONW.achievements.def(arr[i])) arr[i] = ONW.achievements.randomId();
    g.cpuLobbyAchv = arr;
    return arr;
  }
  function lobbyMsg(forId) {
    const g = G(), humans = g.players.filter((p) => !p.isCpu);
    if (net.isHost) ensureCpuLobbyAchv(g);
    if (g.lobbyOrder) { const rank = new Map(g.lobbyOrder.map((id, i) => [id, i])); humans.sort((a, b) => (rank.has(a.id) ? rank.get(a.id) : 1e9) - (rank.has(b.id) ? rank.get(b.id) : 1e9)); }   // ロビーの並びは入室順のまま（試合の席順シャッフルに引きずられない）
    if (net.isHost && ONW.cpuAi) ONW.cpuAi.sanitize(g);   // CPU AI議論(β版)は廃止（常にOFF）: 配る前に必ずOFFに戻す
    return {
      t: "lobby", code: net.code, me: humans.findIndex((p) => p.id === forId),
      players: humans.map((p) => { const m = net.meta[p.id] || {}; return { name: p.name, status: p.id === HS() ? "host" : p.off ? "offline" : p.status, spec: !!p.spectate, uid: m.uid || null, av: m.av || 0, achv: m.achv || null }; }),
      lchat: g.lobbyChat || [], counts: g.roleCounts, fake: g.fakeWolfWhenNoWolf, turn: g.turnRelay === "metered" ? "metered" : "cf", mode: g.gameMode === "ww" ? "ww" : "onw", ww: { comm: g.wwComm !== false, selfBite: g.wwSelfBite === true, noBite: g.wwNoBite !== false, firstDivine: ["none", "normal", "random"].includes(g.wwFirstDivine) ? g.wwFirstDivine : "random", repeatGuard: g.wwRepeatGuard === true, runoff: g.wwRunoff !== false, runoffSpeech: g.wwRunoffSpeech === true, defenseStyle: g.wwDefenseStyle === "all" ? "all" : "solo", tieLimit: Math.max(1, Math.min(5, g.wwTieLimit || 2)), tieAction: g.wwTieAction === "random" ? "random" : "none", voteReveal: g.wwVoteReveal !== false, voteStyle: ["simul", "handFree", "handOrder", "maxTournament"].includes(g.wwVoteStyle) ? g.wwVoteStyle : "simul", voteReason: g.wwVoteReason === true }, vsize: g.villageSize, cpu: g.cpuCount, grave: g.graveCount, sgrave: g.seerGraveCount, fsgrave: g.fakeSeerGraveCount ?? g.seerGraveCount, msgrave: g.madSeerGraveCount ?? g.seerGraveCount, mvote: g.mayorVoteCount ?? 2, mmvote: g.madMayorVoteCount ?? 2, drunk: g.drunkCount || 0, drunkp: g.drunkChance ?? 100, drunkps: g.drunkChances || [], lover: g.loverCount || 0, loverp: g.loverChance ?? 100, loverps: g.loverChances || [], amnesia: g.amnesiaCount || 0, amnesiap: g.amnesiaChance ?? 100, amnesiaps: g.amnesiaChances || [], chemical: g.chemicalCount || 0, chemicalp: g.chemicalChance ?? 100, chemicalps: g.chemicalChances || [], timers: g.timers, reveal: g.revealTransforms, revm: !!g.revealManualRoles, wlf: g.winLadderFx !== false, bub: g.bubbleChat === true, acd: g.actionDoneBtn === true, cai: g.cpuAi === true, smk: [g.smokeHideAbility ? 1 : 0, g.smokeHideVote ? 1 : 0], cand: g.transformCandidates, off: g.transformOff || [], tfw: g.transformWeights || {}, tfwo: g.transformWeightsOld || {}, tfmode: g.transformWeightMode === "old" ? "old" : "new", tfm: g.transformMax || {}, adn: ONW.addons ? ONW.addons.enabledIds(g) : [], cpuNames: g.cpuNames || [], cpuAchv: g.cpuLobbyAchv || [], asg: ONW.assign.pack(g), dbg: !!g.debugOn, preset: pendingPresetNotice,
    };
  }
  /** ロビーを見ている人（結果確認中の人を除く）へ送る */
  function broadcastLobby() {
    // 試合の進行中にロビー配布はしない: 配ると、受けた側（ホスト自身の自席処理を含む）の画面状態がロビーに倒れて、
    // 進行中の試合が「ロビー画面のまま inGame」の屍になり、その状態で保存された記録からも試合に戻れなくなる。
    // ロビーへ戻す遷移（returnToRoom 等）は inGame を落としてから配るのが作法で、結果フェーズの「ルームに戻る」配布は従来どおり通す
    if (G().inGame && G().phase !== PH().ONLINE_RESULT) return;
    G().players.filter((p) => !p.isCpu && p.status !== "result").forEach((p) => send(p.id, lobbyMsg(p.id)));
    pendingPresetNotice = null;   // プリセット通知は読み込み直後の配布だけ（後から入った人には出さない）
    scheduleSnap();
    if (ONW.presence) ONW.presence.sync();   // Discord連携: ロビーの状態・人数を送る（js/presence.js）
  }
  const persist = () => ONW.settings.save(G());

  /** 村の埋まり具合: 参加者(観戦ONでない人間)＋CPU。CPUも定員に含む */
  const occupied = (g) => g.players.filter((p) => !p.isCpu && !p.spectate).length + (g.cpuCount || 0);
  net.occupied = occupied;
  /** 定員（何人村）を超えているとき、CPUを減らし、それでも超えるなら後から入った人から観戦側へ移す */
  function fitVillage() {
    const g = G();
    g.loverCount = Math.min(g.loverCount || 0, Math.floor((g.villageSize || 4) / 2));   // 恋人は2人1組なので、村の人数の半分まで
    while (occupied(g) > g.villageSize && g.cpuCount > 0) g.cpuCount--;
    while (occupied(g) > g.villageSize) {
      const last = [...g.players].reverse().find((p) => !p.isCpu && !p.spectate && p.id !== HS());
      if (!last) break;
      last.spectate = true; last.status = "waiting";
    }
  }

  // =====================================================================
  // 接続まわり: ルーム作成 / 参加 / 自動再接続 / ホストの譲渡・一時委譲
  // ---------------------------------------------------------------------
  //  ・席ID(seat)は変わらない。ホストが代わっても、再接続しても同じ席IDで進行状態を引き継ぐ。
  //  ・参加者は最初に自分で作った「再入室キー」を持ち、ホストは席ごとにそのキーを覚える。
  //    再接続のときはキーが合う人だけが元の席に戻れる（他人が席を奪えない）。
  //  ・ホストは「ホストの次に参加した人（接続中）」へ、進行状態のスナップショットを送り続ける。
  //    ホストが落ちたら、その人が同じルームコード(onww-XXXX)を取り直して新しいホストになる。
  //  ・元のホスト（ルームを作った人 / 譲渡された人）が同じ席で戻ってきたら、自動でホストを返す。
  // =====================================================================
  const HB_MS = 1000, HB_DEAD_MS = 3000, REC_MAX_MS = 120000, REC_EXTEND_MS = 180000, LOBBY_GRACE_MS = 30000, RESULT_GRACE_MS = 120000, GONE_GIVEUP_MS = 30000;   /* 作者指示 2026-12-30: ホスト移行は即座に行う。短い接続切れで移行しても、元のホストがすぐ戻れば返却されるので問題ない。そのため生存確認は1秒ごと、3秒無応答で切れたものとして扱う */ /* RESULT_GRACE_MS: 結果画面で切れていた人を、ロビーに戻ったあとも席に残しておく時間 / REC_EXTEND_MS: 引き継げる人の復帰予算の延長分（落ちたホストの古い登録が合図サーバーに残っている間は時間切れ失敗が続くため、その兆候がある間だけ REC_MAX_MS に足す） */
  const randKey = () => {
    try { const a = new Uint8Array(18); crypto.getRandomValues(a); return Array.from(a, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 32); }
    catch (e) { return Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2) + Date.now().toString(36); }
  };
  /** ホストだけが持つ「進行状態」。これをスナップショットにして後継者へ送る */
  const AUTH_KEYS = [
    "roleCounts", "villageSize", "graveCount", "seerGraveCount", "fakeSeerGraveCount", "madSeerGraveCount", "mayorVoteCount", "madMayorVoteCount", "cpuCount", "timers", "fakeWolfWhenNoWolf", "turnRelay", "gameMode", "wwComm", "wwSelfBite", "wwNoBite", "wwFirstDivine", "wwRepeatGuard", "wwRunoff", "wwRunoffSpeech", "wwDefenseStyle", "wwTieLimit", "wwTieAction", "wwVoteReveal", "wwVoteStyle", "wwVoteReason", "revealTransforms", "revealManualRoles", "winLadderFx", "bubbleChat", "actionDoneBtn", "actWaitSnap", "cpuAi", "smokeHideAbility", "smokeHideVote", "transformCandidates", "transformOff", "transformWeights", "transformWeightsOld", "transformWeightMode", "transformMax", "addonsOn", "cpuNames", "cpuLobbyAchv", "assignOn", "assignRange", "assignChance", "missingRoles", "deckCnt", "debugOn", "dbg", "dbgWarn",
    "players", "wwState", "inGame", "matchStartHumans", "spectators", "specNames", "specRoster", "hostSpec", "playerCount", "selectedRoles",
    "initialRoles", "knownRoleNotice", "currentRoles", "center", "center0", "transformFrom", "centerTransformFrom", "coDeck", "votes", "voteClosed", "nightSels", "morningReveals", "deadIds", "ghostLog", "nightResolved", "dbgVotes", "dbgFoxVotes", "dbgDukeVotes", "nightResults",
    "coBoard", "tfLines", "tfPairs", "deckPaper", "chatLog", "deathNotes", "coState", "nightLogsAll", "mimicInfo", "trailInfo", "eraserWolfTarget", "mirageInspections", "eraserWolfResults", "eraserWolfFailed", "dayLogsAll", "infoDay", "cpuClaims", "tmQueue", "roleTrail", "centerTrail", "cards", "morningAct", "morningDone", "morningAck", "loveTargets", "freeterTargets", "freeterHist", "freeterCutSeen", "mindWolfTarget", "mindWolfSeen", "mindWolfLog", "senseSeerTarget", "senseSeerSeen", "senseSeerLog", "mimicRole", "mimicTrailFate", "mediumPack", "synLottery", "cloneThoughtRole", "initialCloneThoughtRole", "cloneInfo", "personaMaskRole", "personaFakeMask", "visitorTargets", "majorTargets", "majorResults", "majorFailed", "fingerReaderTargets", "fingerReaderResults", "carmenTarget", "carmenVillage", "carmenOutsider", "carmenFx", "carmenPending", "carmenSettle", "carmenNight", "carmenNightOpen", "gamblerWeights", "pureLoverTargets", "akujoHonmei", "akujoKeep", "cupidPair", "breakerTargets", "keyTargets", "avengerTargets", "avengerSeen", "avengerSettle", "jesterGhostTarget", "jesterGhostSeen", "jesterGhostSettle", "jesterGhostSuccess", "jesterGhostKills", "jesterGhostFiltered", "telepathistTarget", "copylistTarget", "copylistDraw", "telepathistSeen", "telepathistTold", "telepathistDisconnected", "telepathistFollows", "pranksterPicks", "watchdogOwners", "dogMadmanOwners", "dogMadmanSaved", "boarMadmanTarget", "boarMadmanAuto", "keyLocks", "sealIntent", "sealedBy", "sealTargets", "sealFails", "sealByRole", "elfrindeTarget", "elfrindeTargetTeam", "elfrindeCorrupted", "elfrindeCutByYomi", "elfrindeVoteShift", "keyActs", "keyLog", "keyFails", "brokenKeys", "breakerShow", "breakerSuccess", "breakerSeen", "breakerBelief", "breakerApplied", "breakerSettle", "cosplayDraw", "shufflerMarks", "shufflerStamp", "reverserHist", "shufflerSettle", "shufflerTold", "loveLostD", "cupidSeen", "cupidTold", "cupidSettle", "akujoSeen", "akujoTold", "evilSettle", "fanaticConv", "fanaticLocked", "blasphemerLog", "blackBirdGrants", "crazyWolfPicks", "blasphemerFailed", "blasphemerMad", "blasphemerJudged", "blasphemerMadLate", "blasphemerFollowPending", "madPending", "madSettleIds", "madChainSettle", "madLate", "fanFollowPending", "kogiFollowPending", "foxVote", "foxInspected", "foxInspectedKogi", "foxCursed", "foxPending", "foxSettleIds", "foxTrueSeen", "kwCursed", "kwSettleIds", "bfCursed", "bfSettleIds", "blackFoxLog", "blackFoxRunaway", "kitsuneHunterHunt", "tanukiCursed", "tanukiPending", "tanukiSettleIds", "tanukiChainSettle", "deadKind", "deadBy", "deadStep", "pureLoverPairs", "pureLoverSeen", "pureLoverSettle", "pureLoverTold", "pureLoverNo", "pureLoverNoU", "pureLoverGen", "loveHist", "loveLast", "executed", "chainIds", "chainBy", "chainKind", "dogBites", "bombs", "bomberResult", "chainSub", "chainLate", "mentalIds", "shockIds", "kogitsuneVoteIds", "negiCollapseIds", "negiNoWinIds", "curseWolfKills", "curseKillIds", "snakeMadmanKills", "poisonKillIds", "chickenReverse", "chickenRoosterReverseSide", "balancerFx", "detectiveGuesses", "detectiveSuccess", "detectiveDone", "detAsk", "detectiveGhostTarget", "detectiveGhostGuessText", "detectiveGhostSuccess", "ghostAsk", "catPicks", "tigerPicks", "catSources", "catBitePick", "catInfo", "cursedWolfIds", "strawTargets", "strawAsk", "hunterTargets", "hunterChain", "assassinTargets", "assassinList", "assassinResult", "bountyTargets", "bountyList", "bountyResult", "toughBounces", "toughBlocks", "kingGuards", "knightUsed", "knightLog", "knightGuards", "mercenaryTarget", "mercenaryProtected", "mercenaryProtectionLog", "mercenaryLog", "mercenaryGuards", "threadPair", "threadPairNo", "threadPairNext", "threadRolls", "threadRemovedOwners", "threadFollowDeaths", "threadEvents", "threadSeen", "magicianStolenRole", "magicianStolenFrom", "magicianStealLog", "ratHideTarget", "ratHideLog", "ratProtected", "ratFollowPending", "ratWasExecuted", "rabbitHiddenTarget", "rabbitNoticeDone", "rabbitDayFails", "dragonTouchedLog", "dragonTok", "monkeyRedirects", "oxMarks", "oxClash", "oxFlipCache", "sheriffShots", "vanityShots", "vanityAware", "cinderellaState", "cinderellaAware", "cinderellaVote", "beggarResults", "beggarUsedIds", "beggarUsedTargets", "mgDarkFallen", "matthiasDaughters", "matthiasSubs", "matthiasFailed", "chesedTarget", "chesedRecipient", "chesedResultRole", "coffeeMute", "chesedTold", "chesedDayPending", "bartenderTarget", "cocktailDrunk", "nanokaMode", "nanokaLongNightTarget", "nanokaLoveTarget", "nanokaPhotoTarget", "nanokaPhotoSeen", "nanokaPhotoLog", "hotaruChoice", "hotaruTbTold", "hotaruSamTold", "hokmaUseCount", "agentCommand", "agentProtectTarget", "agentProtectTold", "agentDayUsed", "agentDayLog", "thiefSteals", "fairyBarriers", "icarusGrants", "emSnap", "emClosed", "emObserved", "emOwnChange", "emSawChange", "goranshins", "goranshinRandom", "sheepTarget", "sheepLog", "sheepRandom", "mediumTarget", "mediumResult", "mediumLog", "dayDeathIds", "steveUsed", "steveResult", "steveLog", "sheriffCatFix", "sheriffCatTeam", "dictator", "dictatorPending", "dukeMeeting", "dukeResult", "dukeJudged", "dukeDead", "mainVotes",
    "masterPick", "masterCard", "cpuVotePlan", "cpuRealVote", "cpuInfo", "announced", "holdUntil", "remain", "settling", "smokeOn", "smokeLate", "promotedWolfIds", "queenSeen", "madQueenSeen", "princessUp", "formerQueens", "formerGen", "crownShield", "crownPending", "kingdomIds", "queenFallen", "eliminated", "winners", "winnerIds", "winBaseIds", "winLadder", "winTitle", "winDetail", "winTeams", "dealStart", "resultObj", "drunkCount", "drunkChance", "drunkChances", "drunkOverlay", "drunkRevealed", "drunkSober", "drunkHist", "soberLines", "loverCount", "loverChance", "loverChances", "loverOf", "amnesiaCount", "amnesiaChance", "amnesiaChances", "amnesiaOverlay", "amnesiaInfo", "amnesiaFakeInfo", "chemicalCount", "chemicalChance", "chemicalChances", "chemicalOverlay", "chemicalMissing", "servantMasters", "servantSubs", "servantNotified", "execTargets", "gremlinPicks", "newsRoles", "newsLines", "newsAnnounced", "mapoAnnounced", "hiyayakkoAnnounced", "pranksterAnnounced", "pranksterAppliedId", "pranksterResult", "pranksterFx", "observeLog", "actSel", "observerSeen", "poetSeen", "exposeTargets", "exposeAnnounced", "exposeLines", "gunmanShots", "muzzleTargets", "muzzleNotified", "hackRole", "hackSource", "hackTarget", "hackFailed", "hackFrom", "hackView", "hackChain", "hackDayUsed", "hackPred", "hackWagerer", "hackIcarus", "hackCos", "hackCopy", "hackSub", "hackDepth", "hackCut", "hackCutRole", "hackDayLog", "hackExpose", "hackExposeShown", "exposeBy", "hackPub", "hackScrewFail", "newsReal", "exchanges", "libra", "predictorGuesses", "wagererPrediction", "whimsicalSeerFailed", "apprenticeSeerData", "watcherTouched", "mosesBonus", "mosesTok", "lookoutTarget", "lookoutBy", "lookoutNotified", "hakamoriPeeks", "hakamoriAnnounced", "oracleSeen", "oracleAnnounced", "hakamoriDayPending", "hakamoriDayLog", "luckyDraw", "luckyResult", "luckyDayGiven", "agitatorTarget", "bellNightCount", "bellNightActors", "bellDayCount", "bellUnnotified", "bellDayRung", "bellSeeded", "donutState", "donutDelivered", "donutKind", "donutBySender", "donutStatus", "donutNoticeSent", "donutPending", "donutFailed", "donutFailTold", "donutLog", "hayatochiriOutcome", "necromancerWraithIds", "necromancerWraithIsMimic", "necromancerWraithFrom", "counselorTarget", "counselorLog", "counselorConverted", "counselorForced", "counselorMisplaced", "psychologistResult", "psychologistLog", "renUseCount", "renActionLog", "renUsedOnMoses", "trapMasterTarget", "trapMasterIsMimic", "trapMasterTriggered", "trapMasterTriggerBy", "trapNoVote", "trapDayFails", "robberTarget", "robberSeen", "relicSeen", "relicTargetIndex", "doppelCopy", "patchStolenRole", "patchGraveIdx", "patchHadPartner", "patchFailReason", "mpFlips", "mpRecord", "mpSeen", "mpShown", "mpFrozen", "mpAwayTold", "mpPending", "mpFakeSeq", "mpFakeFace", "mpFinal", "parityVote", "parityRejectIds", "proxyClientOf", "proxyAgentOf", "proxyLog", "proxyTell", "twinGroup", "twinMax", "twinTold", "twinPending", "twinLoverExtra", "twinReverserExtra", "twinKeepExtra", "twinThreadExtra", "twinLoverTold", "twinMadGroup", "whisperLog",
  ];
  /** 参加者としての画面にも同じ意味で入っている項目。ホストを引き継ぐ人は、自分が見ていた最新の値を優先する */
  const SHARED_KEYS = ["chatLog", "deathNotes", "remain", "settling", "dealStart", "debugOn", "roleCounts", "villageSize", "cpuCount", "graveCount", "seerGraveCount", "fakeSeerGraveCount", "madSeerGraveCount", "mayorVoteCount", "madMayorVoteCount", "timers", "fakeWolfWhenNoWolf", "turnRelay", "gameMode", "wwComm", "wwSelfBite", "wwNoBite", "wwFirstDivine", "wwRepeatGuard", "wwRunoff", "wwRunoffSpeech", "wwDefenseStyle", "wwTieLimit", "wwTieAction", "wwVoteReveal", "wwVoteStyle", "wwVoteReason", "revealTransforms", "revealManualRoles", "winLadderFx", "bubbleChat", "actionDoneBtn", "cpuAi", "smokeHideAbility", "smokeHideVote", "transformCandidates", "transformOff", "transformWeights", "transformWeightsOld", "transformWeightMode", "transformMax", "addonsOn", "cpuNames", "cpuLobbyAchv", "assignOn", "assignRange", "assignChance"];
  /** ホストをやめて参加者に戻るとき、消す項目（参加者の画面では使わないもの） */
  const HOST_ONLY_KEYS = [
    "players", "wwState", "inGame", "matchStartHumans", "spectators", "specNames", "specRoster", "hostSpec", "initialRoles", "knownRoleNotice", "currentRoles", "hackRole", "hackSource", "hackTarget", "hackFailed", "hackScrewFail", "hackFrom", "hackView", "hackChain", "hackDayUsed", "hackPred", "hackWagerer", "hackIcarus", "hackCos", "hackCopy", "hackSub", "hackDepth", "center", "center0", "transformFrom", "centerTransformFrom", "coDeck", "votes", "nightSels", "morningReveals", "deadIds", "actWaitSnap",
    "nightResolved", "dbgVotes", "dbgFoxVotes", "nightResults", "coBoard", "tfLines", "tfPairs", "deckPaper", "coState", "nightLogsAll", "mimicInfo", "trailInfo", "eraserWolfTarget", "mirageInspections", "eraserWolfResults", "eraserWolfFailed", "dayLogsAll", "infoDay", "cpuClaims", "tmQueue", "roleTrail", "centerTrail", "cards", "morningAct", "morningDone", "morningAck", "loveTargets", "freeterTargets", "freeterHist", "mindWolfTarget", "mindWolfSeen", "mindWolfLog", "senseSeerTarget", "senseSeerSeen", "senseSeerLog", "mimicRole", "mimicTrailFate", "mediumPack", "synLottery", "cloneThoughtRole", "initialCloneThoughtRole", "cloneInfo", "personaMaskRole", "personaFakeMask", "freeterCutSeen", "visitorTargets", "majorTargets", "majorResults", "majorFailed", "fingerReaderTargets", "fingerReaderResults", "carmenTarget", "carmenVillage", "carmenOutsider", "carmenFx", "carmenPending", "carmenSettle", "carmenNight", "carmenNightOpen", "gamblerWeights", "pureLoverTargets", "akujoHonmei", "akujoKeep", "cupidPair", "breakerTargets", "keyTargets", "avengerTargets", "avengerSeen", "avengerSettle", "jesterGhostTarget", "jesterGhostSeen", "jesterGhostSettle", "jesterGhostSuccess", "jesterGhostKills", "jesterGhostFiltered", "telepathistTarget", "copylistTarget", "copylistDraw", "telepathistSeen", "telepathistTold", "telepathistDisconnected", "telepathistFollows", "pranksterPicks", "watchdogOwners", "dogMadmanOwners", "dogMadmanSaved", "boarMadmanTarget", "boarMadmanAuto", "keyLocks", "sealIntent", "sealedBy", "sealTargets", "sealFails", "sealByRole", "elfrindeTarget", "elfrindeTargetTeam", "elfrindeCorrupted", "elfrindeCutByYomi", "elfrindeVoteShift", "keyActs", "keyLog", "keyFails", "brokenKeys", "breakerShow", "breakerSuccess", "breakerSeen", "breakerBelief", "breakerApplied", "breakerSettle", "cosplayDraw", "shufflerMarks", "shufflerStamp", "reverserHist", "shufflerSettle", "shufflerTold", "loveLostD", "cupidSeen", "cupidTold", "cupidSettle", "akujoSeen", "akujoTold", "evilSettle", "fanaticConv", "fanaticLocked", "blasphemerLog", "blackBirdGrants", "crazyWolfPicks", "blasphemerFailed", "blasphemerMad", "blasphemerJudged", "blasphemerMadLate", "blasphemerFollowPending", "madPending", "madSettleIds", "madChainSettle", "madLate", "fanFollowPending", "kogiFollowPending", "foxVote", "foxInspected", "foxInspectedKogi", "foxCursed", "foxPending", "foxSettleIds", "foxTrueSeen", "kwCursed", "kwSettleIds", "bfCursed", "bfSettleIds", "blackFoxLog", "blackFoxRunaway", "kitsuneHunterHunt", "tanukiCursed", "tanukiPending", "tanukiSettleIds", "tanukiChainSettle", "deadKind", "deadBy", "deadStep", "pureLoverPairs", "pureLoverSeen", "pureLoverSettle", "pureLoverTold", "pureLoverNo", "pureLoverNoU", "pureLoverGen", "loveHist", "loveLast",
    "executed", "chainIds", "chainBy", "chainKind", "dogBites", "bombs", "bomberResult", "chainSub", "chainLate", "mentalIds", "shockIds", "kogitsuneVoteIds", "negiCollapseIds", "negiNoWinIds", "curseWolfKills", "curseKillIds", "snakeMadmanKills", "poisonKillIds", "chickenReverse", "chickenRoosterReverseSide", "balancerFx", "detectiveGuesses", "detectiveSuccess", "detectiveDone", "detAsk", "detectiveGhostTarget", "detectiveGhostGuessText", "detectiveGhostSuccess", "ghostAsk", "catPicks", "tigerPicks", "catSources", "catBitePick", "catInfo", "cursedWolfIds", "strawTargets", "strawAsk", "hunterTargets", "hunterChain", "assassinTargets", "assassinList", "assassinResult", "bountyTargets", "bountyList", "bountyResult", "toughBounces", "toughBlocks", "kingGuards", "knightUsed", "knightLog", "knightGuards", "mercenaryTarget", "mercenaryProtected", "mercenaryProtectionLog", "mercenaryLog", "mercenaryGuards", "threadPair", "threadPairNo", "threadPairNext", "threadRolls", "threadRemovedOwners", "threadFollowDeaths", "threadEvents", "threadSeen", "magicianStolenRole", "magicianStolenFrom", "magicianStealLog", "ratHideTarget", "ratHideLog", "ratProtected", "ratFollowPending", "ratWasExecuted", "rabbitHiddenTarget", "rabbitNoticeDone", "rabbitDayFails", "dragonTouchedLog", "dragonTok", "monkeyRedirects", "oxMarks", "oxClash", "oxFlipCache", "sheriffShots", "vanityShots", "vanityAware", "cinderellaState", "cinderellaAware", "cinderellaVote", "beggarResults", "beggarUsedIds", "beggarUsedTargets", "mgDarkFallen", "matthiasDaughters", "matthiasSubs", "matthiasFailed", "chesedTarget", "chesedRecipient", "chesedResultRole", "coffeeMute", "chesedTold", "chesedDayPending", "bartenderTarget", "cocktailDrunk", "nanokaMode", "nanokaLongNightTarget", "nanokaLoveTarget", "nanokaPhotoTarget", "nanokaPhotoSeen", "nanokaPhotoLog", "hotaruChoice", "hotaruTbTold", "hotaruSamTold", "hokmaUseCount", "agentCommand", "agentProtectTarget", "agentProtectTold", "agentDayUsed", "agentDayLog", "thiefSteals", "fairyBarriers", "icarusGrants", "emSnap", "emClosed", "emObserved", "emOwnChange", "emSawChange", "goranshins", "goranshinRandom", "sheepTarget", "sheepLog", "sheepRandom", "mediumTarget", "mediumResult", "mediumLog", "dayDeathIds", "steveUsed", "steveResult", "steveLog", "sheriffCatFix", "sheriffCatTeam", "dictator", "dictatorPending", "masterPick", "masterCard", "cpuVotePlan", "cpuRealVote", "cpuInfo", "announced", "holdUntil", "promotedWolfIds", "queenSeen", "madQueenSeen", "princessUp", "formerQueens", "formerGen", "crownShield", "crownPending", "kingdomIds", "queenFallen", "eliminated", "winners", "winnerIds", "winBaseIds", "winLadder", "winTitle", "winDetail", "winTeams", "resultObj", "dbg", "dbgWarn", "loverOf", "amnesiaOverlay", "amnesiaInfo", "amnesiaFakeInfo", "chemicalOverlay", "chemicalMissing", "servantMasters", "servantSubs", "servantNotified", "execTargets", "gremlinPicks", "newsRoles", "newsLines", "newsAnnounced", "mapoAnnounced", "hiyayakkoAnnounced", "pranksterAnnounced", "pranksterAppliedId", "pranksterResult", "pranksterFx", "observeLog", "actSel", "observerSeen", "poetSeen", "exposeTargets", "exposeAnnounced", "exposeLines", "exchanges", "libra", "predictorGuesses", "wagererPrediction", "whimsicalSeerFailed", "apprenticeSeerData", "watcherTouched", "mosesBonus", "mosesTok", "lookoutTarget", "lookoutBy", "lookoutNotified", "hakamoriPeeks", "hakamoriAnnounced", "oracleSeen", "oracleAnnounced", "hakamoriDayPending", "hakamoriDayLog", "luckyDraw", "luckyResult", "luckyDayGiven", "agitatorTarget", "bellNightCount", "bellNightActors", "bellDayCount", "bellUnnotified", "bellDayRung", "bellSeeded", "donutState", "donutDelivered", "donutKind", "donutBySender", "donutStatus", "donutNoticeSent", "donutPending", "donutFailed", "donutFailTold", "donutLog", "hayatochiriOutcome", "necromancerWraithIds", "necromancerWraithIsMimic", "necromancerWraithFrom", "necromancerApplied", "counselorTarget", "counselorLog", "counselorConverted", "counselorForced", "counselorMisplaced", "psychologistResult", "psychologistLog", "renUseCount", "renActionLog", "renUsedOnMoses", "trapMasterTarget", "trapMasterIsMimic", "trapMasterTriggered", "trapMasterTriggerBy", "trapNoVote", "trapDayFails", "robberTarget", "robberSeen", "relicSeen", "relicTargetIndex", "doppelCopy", "patchStolenRole", "patchGraveIdx", "patchHadPartner", "patchFailReason", "mpFlips", "mpRecord", "mpSeen", "mpShown", "mpFrozen", "mpAwayTold", "mpPending", "mpFakeSeq", "mpFakeFace", "mpFinal", "parityVote", "parityRejectIds", "proxyClientOf", "proxyAgentOf", "proxyLog", "proxyTell", "twinGroup", "twinMax", "twinTold", "twinPending", "twinLoverExtra", "twinReverserExtra", "twinKeepExtra", "twinThreadExtra", "twinLoverTold", "twinMadGroup", "whisperLog", "dukeMeeting", "dukeResult", "dukeJudged", "dukeDead", "mainVotes",
  ];

  // ---- 画面上部の通知（再接続中・ホスト交代中など）----
  let bannerEl = null;
  function banner(msg, opt) {
    if (!msg) { if (bannerEl) { bannerEl.remove(); bannerEl = null; } return; }
    if (!bannerEl) { bannerEl = document.createElement("div"); bannerEl.id = "net-banner"; document.body.appendChild(bannerEl); }
    bannerEl.innerHTML = `<span>${ONW.utils.esc(msg)}</span>${opt && opt.cancel ? `<button class="btn" onclick="ONW.net.cancelRecovery()">あきらめる</button>` : ""}`;
  }
  net.banner = banner;

  // ---- 参加者側のタイマー: ホストの「残り〇秒」が途切れても、画面側で1秒ずつ数え続ける ----
  //  ・ホストからの連絡が1.8秒以上途切れて、直前まで時計が動いていたときだけ、見た目の残り時間を1秒ずつ減らす（ゲームの進行には関わらない）
  //  ・次の連絡（tick）が届いたらホストの値に合わせ直す。時計とは別の連絡だけが届いたときは、減らした分を元に戻す
  //  ・3秒（時計が動いていないときは6.5秒）何も届かなければ、画面上部に「ホストの応答を確認しています…」を出す（再接続の判定は HB_DEAD_MS）
  let tkAuth = null, tkAt = 0, tkOff = 0, ltId = null, stallShown = false;
  function localTick() {
    if (net.isHost || !net.hostConn) return;
    const g = G(), now = Date.now(), silent = now - (net.lastRx || now), flowing = now - tkAt < 4000;
    if (flowing && silent > 1800 && Number.isFinite(g.remain) && g.remain > 0 && g.phase !== PH().ONLINE_RESULT) {
      g.remain -= 1; tkOff++;
      ONW.ui.updateTimer();
    }
    if (!stallShown && !net.rec && !bannerEl && silent > (flowing ? 2000 : 3500)) { stallShown = true; banner("ホストの応答を確認しています…"); }
  }
  function onHostData(d) {   // ホストから何か届いたとき（接続ごとの data 受信の先頭で呼ぶ）
    if (stallShown) { stallShown = false; banner(null); }
    if (tkOff > 0 && !(d && d.t === "tick")) { const g = G(); if (tkAuth != null) g.remain = tkAuth; tkOff = 0; ONW.ui.updateTimer(); }
  }
  net.__localTick = { start() { clearInterval(ltId); ltId = setInterval(localTick, 1000); }, stop() { clearInterval(ltId); ltId = null; }, step: localTick, recv: onHostData };   // テスト用に公開

  const connSeat = new Map();   // ホスト側: DataConnection → 席ID
  let hbId = null, snapTimer = null, snapPeriodic = null, watchId = null, touchId = null, backTimer = null, backTries = 0, lastOrder = "", dropTimers = {};
  const kickBlock = new Map();   // キックした相手のキー → ブロック期限（自動再接続で新規参加として戻ってくるのを防ぐ）
  net.rx = {};   // ホスト側: 席ごとの最後に受信した時刻
  let checkSeq = 0, probePeer = null, probeConn = null, probeTimer = null, rejoinWatchId = null;   // 再入室確認の世代と確認用Peer・接続（部屋を作る・入る操作が始まったら古い確認は捨てる）
  const pendingPeerDestroy = new Set();   // 退出直後に遅らせて壊す旧Peer（bye・引き継ぎ送信を流すため）
  function destroyPendingPeers() { pendingPeerDestroy.forEach((old) => { try { old.destroy(); } catch (e) {} }); pendingPeerDestroy.clear(); }
  function stopRoomProbe() { clearInterval(probeTimer); probeTimer = null; if (probeConn) { try { probeConn.close(); } catch (e) {} probeConn = null; } if (probePeer) { try { probePeer.destroy(); } catch (e) {} probePeer = null; } }
  function cancelRoomCheck() { checkSeq++; clearTimeout(rejoinWatchId); rejoinWatchId = null; net.rejoinCandidate = null; stopRoomProbe(); }

  net.leave = function (opt) {
    if (ONW.presence) ONW.presence.idle();   // Discord連携: 部屋を出たら idle を送る（js/presence.js）
    cancelRoomCheck();   // 進行中の再入室確認・確認用Peerが、次の部屋作成・入室と競合しないようにする
    net.gen++;
    const peer = net.peer, conn = net.hostConn, wasHost = net.isHost, wasInGame = !!(G() && G().inGame);   /* 部屋を残すのは試合中だけ（作者指示 2026-12-30） */
    try { if (wasHost) flushSnap(); } catch (e) {}           // 抜けるホストは、最後にもう一度後継者へ状態を渡す
    try { clearTimers(); } catch (e) {}
    if (wasHost && ONW.cpuAi) { try { ONW.cpuAi.unload(); } catch (e) {} }   // 部屋を出るホストは、AI(GPUのメモリ)を手放す
    clearInterval(hbId); clearInterval(snapPeriodic); clearTimeout(snapTimer); clearInterval(touchId); clearTimeout(backTimer); stopClientWatch();
    hbId = snapPeriodic = snapTimer = touchId = backTimer = null; lastOrder = "";
    Object.values(dropTimers).forEach(clearTimeout); dropTimers = {};
    if (net.xfer && net.xfer.timer) clearTimeout(net.xfer.timer);
    const sendBye = !!(conn && conn.open);
    if (sendBye) { try { conn.send({ t: "bye" }); } catch (e) {} }
    const hasHumanConn = wasHost && Object.values(net.conns).some((c) => c && c.open);   // 接続中の人間がいる場合だけ、引き継ぎ送信を流すため少し待つ
    if (peer && (sendBye || hasHumanConn)) { pendingPeerDestroy.add(peer); setTimeout(() => { pendingPeerDestroy.delete(peer); try { peer.destroy(); } catch (e) {} }, 150); }
    else if (peer) { try { peer.destroy(); } catch (e) {} }   // CPUを除くプレイヤーが0人なら、部屋は待たずに即座に消す（作者指示 2026-12-30）
    connSeat.clear();
    banner(null);
    { const g0 = G(); if (g0) { g0.result = null; g0.viewResult = false; } }   // 部屋を出たら前回の結果も消す（別の部屋に「前回の結果を見る」が残らないように）
    const soloMatchHost = !!(opt && opt.voluntary && wasHost && wasInGame && !hasHumanConn && matchStartHumanCount(G()) <= 1);   /* 試合開始時プレイヤー1人・ほかCPUのときだけ、0人になっても端末の記録から戻れる（作者指示 2026-12-30） */
    if (opt && opt.voluntary && net.code && net.selfSeat && net.myKey && !soloMatchHost) saveLocalRejoin(net.code, net.selfSeat, net.myKey, net.myName);   // 自分で抜けても、部屋が残っていれば再参加できるよう記録は残す（作者指示 2026-12-30）
    if (soloMatchHost) { clearLocalRejoin(net.code, net.selfSeat, net.myKey); if (ONW.account && ONW.account.roomClear) net.forgetP = ONW.account.roomClear(net.code, net.selfSeat, net.myKey); }   /* 再参加ではなく「前回のルームを再開」で試合へ戻す */
    if (opt && opt.voluntary) net.rejoinDelayUntil = Date.now() + 700;   // 退出直後の旧Peerが消える前に「部屋がある」と誤認して一瞬出さない
    if (opt && (opt.forget || (opt.voluntary && !wasInGame))) clearLocalSnap();   /* ロビーで抜けた部屋は作り直さない。試合中だけ記録を残して戻れる（作者指示 2026-12-30） */
    if (opt && opt.forget) { clearLocalRejoin(net.code, net.selfSeat, net.myKey); if (ONW.account && ONW.account.roomClear) net.forgetP = ONW.account.roomClear(net.code, net.selfSeat, net.myKey); }
    if (opt && (opt.forget || opt.voluntary)) { net.rejoinInfo = null; net.hostResume = null; }   // 部屋があると確かめるまでは再参加も出さない
    stallShown = false; tkOff = 0;
    Object.assign(net, { peer: null, connecting: false, conns: {}, hostConn: null, isHost: false, code: "", meta: {}, hostSeat: "host", selfSeat: "", keys: {}, origHost: null, order: [], myKey: "", myName: "", rec: null, xfer: null, frozen: false, snapStr: "", snapPlanned: false, snapAt: 0, snapReqAt: 0, pendingActs: [], origSeat: null, rx: {}, onFail: null });
  };

  // ---------------------------------------------------------------------
  // 進行状態のスナップショット（ホスト → 後継者）
  // ---------------------------------------------------------------------
  const SNAP_MAX = 200000;   // スナップショットの上限（文字数）。ブラウザの DataChannel の1メッセージ上限（256KB級）を超えると送信自体が例外になって、後継者がずっと受け取れなくなる（候補2対策 2026-12-08）
  function makeSnapshot() {
    const g = G();
    const s = { v: 1, code: net.code, hostSeat: HS(), origHost: net.origHost, keys: net.keys, meta: net.meta, g: {}, gphase: g.phase, dayWaiting: !!g.dayStartId, at: Date.now() };
    // フェーズ内の段階（待機時間の前半/演出中・昼の開始待ち/開始後）。gphase が壊れた記録からの復元で、待機時間を飛ばさず正確な位置に戻すために使う
    s.mstage = g.phase === PH().ONLINE_MORNING ? (g.settling ? "settle" : "morning") : g.phase === PH().ONLINE_DAY ? (g.dayStartId ? "daywait" : "day") : null;
    AUTH_KEYS.forEach((k) => { if (g[k] !== undefined && typeof g[k] !== "function") s.g[k] = g[k]; });
    let str = JSON.stringify(s);
    // 大きくなり続けるのはログ類だけ: 上限を超えたら、進行に要らない古いログから切り詰める（実物の g は触らず、スナップショット側のコピーだけを短くする）
    const trim = (keep) => { [["chatLog", keep], ["ghostLog", keep], ["nightLogsAll", keep * 2], ["dayLogsAll", keep * 2], ["deathNotes", keep]].forEach(([k, n]) => { if (Array.isArray(s.g[k]) && s.g[k].length > n) s.g[k] = s.g[k].slice(-n); }); };
    if (str.length > SNAP_MAX) { trim(80); str = JSON.stringify(s); }
    if (str.length > SNAP_MAX) { trim(25); str = JSON.stringify(s); }
    return str;
  }
  function scheduleSnap() {
    if (!net.isHost || snapTimer) return;
    snapTimer = setTimeout(() => { snapTimer = null; flushSnap(); }, 300);
  }
  // ホスト端末の中にも進行状態を保存しておく（一人でCPUとデバッグしているときなど、後継者がいなくて接続が切れても / ページを開き直しても、CPUの情報・固定役・進行を引き継げる）
  const LOCAL_SNAP = "onw.hostSnap.v1", LOCAL_SNAP_MAX_MS = 30 * 60 * 1000, LOCAL_REJOIN_MAX_MS = 12 * 3600 * 1000;   /* 1人開始の試合記録は30分以内に戻らなければ自動で消える（作者指示 2026-12-30） */
  let snapExpireTimer = null;
  const matchStartHumanCount = (g) => {
    if (!g) return 0;
    if (Number.isFinite(g.matchStartHumans)) return g.matchStartHumans;
    const players = Array.isArray(g.players) ? g.players.filter((q) => !q.isCpu).length : 0;   /* 記録が無い古い試合は席の人間数で代用（試合中の席は残るので開始人数と一致する） */
    const specs = Array.isArray(g.specRoster) ? g.specRoster.length : 0;
    return players + specs;
  };
  function saveLocalSnap() {
    if (!net.isHost || net.frozen || !net.code) return;
    if (!G().inGame || matchStartHumanCount(G()) > 1) { clearLocalSnap(); return; }   /* 端末に残すのは試合開始時プレイヤー1人・ほかCPUの試合だけ。2人以上で始まった試合は0人になったら即座に消える（作者指示 2026-12-30） */
    try {
      const snap = makeSnapshot();
      // 壊れた記録で正常な記録を潰さない: 「試合中なのにフェーズが試合のものではない」記録が来たら、
      // 端末に残っている同じルームの正常な記録を守る（その記録からなら試合に復帰できる）
      let parsed = null; try { parsed = JSON.parse(snap); } catch (e) {}
      if (parsed && parsed.g && parsed.g.inGame) {
        const P = PH(), okPh = [P.ONLINE_ROLE, P.ONLINE_NIGHT, P.ONLINE_MORNING, P.ONLINE_DAY, P.ONLINE_VOTE, P.ONLINE_RESULT, P.ONLINE_SPECTATE].includes(parsed.gphase);
        if (!okPh) { const cur = loadLocalSnap(); if (cur && cur.code === net.code) return; }
      }
      localStorage.setItem(LOCAL_SNAP, JSON.stringify({ code: net.code, seat: net.selfSeat, key: net.myKey, name: net.myName, at: Date.now(), snap }));
    } catch (e) {}
  }
  const clearLocalSnap = () => { try { localStorage.removeItem(LOCAL_SNAP); } catch (e) {} };
  const loadLocalSnap = () => { try { const r = JSON.parse(localStorage.getItem(LOCAL_SNAP)); if (!r || !r.snap || !r.code || !r.seat || !r.key) return null; if (!(Date.now() - r.at < LOCAL_SNAP_MAX_MS)) { clearLocalSnap(); return null; } return r; } catch (e) { return null; } };   /* 30分を過ぎた記録は読み込み時に消す */
  const snapParsed = (r) => { try { return r ? JSON.parse(r.snap) : null; } catch (e) { return null; } };
  const snapInGame = (r) => { const s = snapParsed(r); return !!(s && s.g && s.g.inGame); };   /* 部屋を残すのは試合中だけ（作者指示 2026-12-30） */
  const snapHumanCount = (r) => { const s = snapParsed(r); return s && s.g ? matchStartHumanCount(s.g) : 0; };
  const snapResumable = (r) => !!(r && snapInGame(r) && snapHumanCount(r) <= 1);   /* 復帰できるのは試合開始時プレイヤー1人・ほかCPUの試合だけ */
  /* 再参加の記録（端末内）: ログインしていなくても・自分で抜けても、部屋が残っていれば同じ席へ戻れる。
     表示は checkRejoin が部屋の生存を確かめたときだけ（部屋が無ければ絶対に出さない。作者指示 2026-12-30） */
  const LOCAL_REJOIN = "onw.rejoin.v1";
  const guestModeNow = () => !!(ONW.account && ONW.account.isGuestMode && ONW.account.isGuestMode());
  function saveLocalRejoin(code, seat, key, name) {
    if (!code || !seat || !key) return;
    try { localStorage.setItem(LOCAL_REJOIN, JSON.stringify({ code: String(code).toUpperCase(), seat: String(seat), key: String(key), name: String(name || ""), guest: guestModeNow(), at: Date.now() })); } catch (e) {}
  }
  function loadLocalRejoin() {
    try {
      const r = JSON.parse(localStorage.getItem(LOCAL_REJOIN));
      if (!r || !r.code || !r.seat || !r.key || Date.now() - r.at >= LOCAL_REJOIN_MAX_MS) return null;
      if (!!r.guest !== guestModeNow()) return null;   // ゲストモードと通常モードの記録は混ぜない
      return r;
    } catch (e) { return null; }
  }
  function clearLocalRejoin(code, seat, key) {
    try {
      if (code || seat || key) {
        const r = JSON.parse(localStorage.getItem(LOCAL_REJOIN));
        if (r && ((code && r.code !== String(code).toUpperCase()) || (seat && r.seat !== String(seat)) || (key && r.key !== String(key)))) return;   // 別の部屋の新しい記録は消さない
      }
      localStorage.removeItem(LOCAL_REJOIN);
    } catch (e) {}
  }
  function rememberRoom() {   // 部屋にいる記録を端末内とアカウントの両方へ（自分で抜けたあとの再参加用）
    if (!net.code || !net.selfSeat || !net.myKey) return;
    saveLocalRejoin(net.code, net.selfSeat, net.myKey, net.myName);
    if (ONW.account && ONW.account.roomSave) ONW.account.roomSave(net.code, net.selfSeat, net.myKey);
  }
  /** 1人へスナップショットを送る。送れたら true（送信例外は握り潰さず、呼び出し側が再送を予約できるよう失敗を返す） */
  function sendSnap(to, s) {
    const c = net.conns[to];
    if (!c || !c.open) return true;   // 接続が無い人は送りようがない（並びが更新されれば対象から外れる）ので失敗扱いにしない
    try { c.send({ t: "snap", s }); return true; } catch (e) { return false; }
  }
  function flushSnap() {
    if (!net.isHost || net.frozen) return;
    saveLocalSnap();
    const s = makeSnapshot();
    let failed = false;
    net.order.forEach((to) => { if (!sendSnap(to, s)) failed = true; });   // 参加者全員へ配る（作者指示 2026-11-29「参加者全員が入った時点で保管しあえば部屋は消えない」: 誰が残っても、その人がホストを引き継いで部屋を続けられる。引き継ぎの順番は succ の order でずらす）
    if (failed) scheduleSnap();   // 送れなかった人がいたら、少し置いて送り直す（従来は失敗が握り潰されて、届いていないことに誰も気づけなかった）
  }
  net.__snap = { make: makeSnapshot, flush: flushSnap };   // テスト用に公開
  /** 後継者の並び: ホスト以外の接続中の人間を、参加した順に */
  function computeOrder() {
    const g = G();
    return g.players.filter((p) => !p.isCpu && p.id !== HS() && !p.off && net.conns[p.id] && net.conns[p.id].open).map((p) => p.id);
  }
  function pushOrder() {
    if (!net.isHost) return;
    const o = computeOrder(), str = o.join(",");
    net.order = o;
    if (str === lastOrder) return;
    lastOrder = str;
    Object.values(net.conns).forEach((c) => { if (c && c.open) { try { c.send({ t: "succ", order: o, hostSeat: HS(), orig: net.origHost ? net.origHost.seat : null }); } catch (e) {} } });
    scheduleSnap();
  }
  const welcomeMsg = (seat) => ({ t: "welcome", seat, hostSeat: HS(), order: net.order, code: net.code, orig: net.origHost ? net.origHost.seat : null });   // orig: 最初のホストの席（取り戻しボタンの判定用）

  // ---------------------------------------------------------------------
  // ホスト側: 接続の受け付け
  // ---------------------------------------------------------------------
  const hostedConns = new WeakSet();
  function startHosting(peer) {
    peer.on("connection", (conn) => {
      if (hostedConns.has(conn)) return;   // 同じ接続に受信処理を二重に付けない（付くとすべての操作が2回処理される）
      hostedConns.add(conn);
      conn.on("data", (d) => {
        if (!d || typeof d !== "object") return;
        if (d.t === "roomprobe") { try { conn.send({ t: "roomprobe-ack" }); } catch (e) {} return; }   // タイトルの「ルームに戻る」表示用: 部屋が今あるかだけ答える（席は作らない）
        if (d.t === "join") return onJoin(conn, d);
        const seat = connSeat.get(conn);
        if (!seat || net.conns[seat] !== conn) return;
        net.rx[seat] = Date.now();
        if (d.t === "hb") return;
        if (d.t === "bye") return onBye(seat, conn);
        if (d.t === "xfer-ack") return onXferAck(seat);
        if (d.t === "snapreq") { sendSnap(seat, makeSnapshot()); return; }   // スナップショットが届いていない参加者からの再送要求（候補2対策: 届いていない側が自分で気づいて取り戻せる）
        if (d.t === "wantback") { if (net.origHost && net.origHost.seat === seat) { backTries = 0; maybeHandBack(seat); } return; }   // 最初のホスト本人からの「ホストを取り戻す」: 返却をやり直す
        if (net.frozen) return;   // ホスト交代の準備中は操作を受け付けない
        hostRecv(seat, d);
        scheduleSnap();
      });
      conn.on("close", () => onClientClose(conn));
    });
    peer.on("disconnected", () => {   // 合図用サーバーとの接続だけ切れた場合は、つなぎ直す（参加者とのP2P接続は生きている）
      let escalated = false;
      const again = (n) => {
        if (net.peer !== peer || !net.isHost || !peer.disconnected || peer.destroyed) return;
        try { peer.reconnect(); } catch (e) {}
        // つなぎ直しが長引く（約30秒）ときは、同じルームコードを取り直してホストを立て直す。
        // reconnect だけだと、合図サーバー側の登録が落ちた場合に二度と戻れず、画面だけ生きた屍の部屋に取り残される。
        // reviveHost の peer 差し替え経路は状態・時計に触れないので、試合はそのまま続けられる
        if (n >= 10 && !escalated) { escalated = true; reviveHost(makeSnapshot(), net.gen, 0); return; }
        if (n < 40) setTimeout(() => again(n + 1), 3000);
      };
      again(0);
    });
    peer.on("close", () => {   // 合図用サーバーとの接続が完全に閉じた（つなぎ直しも効かない）: 同じ状態のまま、同じルームコードを取り直して続ける
      if (net.peer !== peer || !net.isHost) return;
      reviveHost(makeSnapshot(), net.gen, 0);
    });
    peer.on("error", (e) => {
      if (net.peer !== peer || !net.isHost) return;
      if (e.type === "unavailable-id") {
        // 切れている間に別の人がルームを引き継いだ → 参加者として戻る。
        // ただし、他に人間の参加者がいない（一人でCPUとデバッグしているなど）なら引き継ぐ人はいない。
        // 参加者として戻ると初期状態（ロビー・CPUなし）に戻されてしまうので、状態を保ったまま同じコードを取り直す
        const others = G().players.some((p) => !p.isCpu && p.id !== net.selfSeat && net.conns[p.id] && net.conns[p.id].open && Date.now() - (net.rx[p.id] || 0) < HB_DEAD_MS);   // 接続が生きている人間だけ数える（離席したままの席・古い order で1人+CPUのホストを参加者に降ろすと、タイマーだけ動いて進行ボタンが使えない壊れた部屋になる。作者報告 2026-12-12）
        if (others) demoteToClient();
        else { net.peer = null; try { peer.destroy(); } catch (x) {} reviveHost(makeSnapshot(), net.gen, 0); }
      }
    });
    clearInterval(hbId); hbId = setInterval(hostTick, HB_MS);
    clearInterval(snapPeriodic); snapPeriodic = setInterval(flushSnap, 5000);
    startTouch();
  }
  function hostTick() {
    if (!net.isHost) return;
    const now = Date.now();
    Object.keys(net.conns).forEach((seat) => {
      const c = net.conns[seat];
      if (!c || !c.open) return;
      try { c.send({ t: "hb" }); } catch (e) {}
      if (now - (net.rx[seat] || now) > HB_DEAD_MS) { try { c.close(); } catch (e) {} }   // 返事が無い → 切れたものとして扱う
    });
    /* ロビーでもホスト返還を行う（作者指示 2026-12-30）。再入室の瞬間だけに頼ると、返還のきっかけを取りこぼしたときに
       元のホストが接続中なのに参加者のまま固定される。生存確認の周期で、元のホストが接続中なら返還を始める */
    const o = net.origHost;
    if (o && o.seat !== net.selfSeat && !net.xfer && !net.frozen) {
      const c = net.conns[o.seat];
      if (c && c.open && now - (net.rx[o.seat] || 0) < HB_DEAD_MS) maybeHandBack(o.seat);
    }
  }

  /** ロビーで接続切れのまま残っている同名の旧席（作者指示 2026-12-30: 全く同じ名前で参加したら接続切れのほうは即座に自動で消す） */
  function offlineSameNameSeats(g, pname, seat) {
    if (g.inGame) return [];   // 試合中の席は試合の参加者なので消さない（途中参加は観戦になる）
    return g.players.filter((p) => !p.isCpu && p.id !== seat && p.id !== HS() && p.off && p.name === pname && !(net.conns[p.id] && net.conns[p.id].open)).map((p) => p.id);
  }
  function dropOfflineSameName(g, ids) {
    if (!ids.length) return;
    const drop = new Set(ids);
    g.players = g.players.filter((p) => !drop.has(p.id));
    if (Array.isArray(g.lobbyOrder)) g.lobbyOrder = g.lobbyOrder.filter((id) => !drop.has(id));
    ids.forEach((id) => { clearTimeout(dropTimers[id]); delete dropTimers[id]; delete net.conns[id]; delete net.meta[id]; delete net.keys[id]; delete net.rx[id]; if (g.specNames) delete g.specNames[id]; if (Array.isArray(g.spectators)) g.spectators = g.spectators.filter((x) => x !== id); if (Array.isArray(g.specRoster)) g.specRoster = g.specRoster.filter((x) => x.id !== id); });
  }
  /** 接続切れの枠は時間で消す（作者指示 2026-12-30: 消す形）。消すときは席キー・観戦側記録も一緒に消し、古い再入室記録で拒否され続けないようにする */
  function scheduleDrop(seat, ms) {
    clearTimeout(dropTimers[seat]);
    dropTimers[seat] = setTimeout(() => {
      delete dropTimers[seat];
      const g = G(), p = g.players.find((q) => q.id === seat);
      if (!net.isHost || g.inGame || !p || !p.off || (net.conns[seat] && net.conns[seat].open)) return;
      removeSeat(seat);
    }, ms);
  }
  net.__join = { onJoin: (conn, d) => onJoin(conn, d), onBye: (seat, conn) => onBye(seat, conn), offlineSameNameSeats, scheduleDrop, removeSeat: (seat) => removeSeat(seat) };   // テスト用に公開

  function onJoin(conn, d) {
    const g = G();
    const key = typeof d.key === "string" && d.key.length >= 16 && d.key.length <= 64 ? d.key : "";
    if (!key) { conn.send({ t: "deny", why: "key" }); return; }
    if (net.frozen) { conn.send({ t: "deny", why: "busy" }); return; }
    const kb = kickBlock.get(key);
    if (kb && kb > Date.now()) { try { conn.send({ t: "kicked" }); } catch (e) {} setTimeout(() => { try { conn.close(); } catch (e) {} }, 400); return; }   // キック直後の自動再接続: 「キックされた」を送り直してトップへ戻す
    if (kb) kickBlock.delete(key);
    const pname = String(d.name || "名無し").slice(0, 12);
    const want = typeof d.resume === "string" ? d.resume.slice(0, 80) : "";
    const isOrig = !!(net.origHost && want && net.origHost.seat === want && net.origHost.key === key);   // 元のホストの席
    let seat = conn.peer, resumed = false;
    if (want) {
      if (want === net.selfSeat) { conn.send({ t: "deny", why: "key" }); return; }
      const known = g.players.some((p) => !p.isCpu && p.id === want) || g.spectators.includes(want) || (g.specRoster || []).some((x) => x.id === want) || Object.prototype.hasOwnProperty.call(g.specNames || {}, want);
      if (known && net.keys[want]) {
        if (net.keys[want] !== key && !isOrig) { conn.send({ t: "deny", why: "key" }); return; }
        seat = want; resumed = true;
      } else if (isOrig) { seat = want; resumed = true; }
      // 席の記録だけ残ってキーが消えている場合（接続切れ枠が消えたあとのアカウント再入室など）は、拒否し続けず新しい参加者として入れる（作者報告 2026-12-30: 別アカウントでは開けたのに本アカウントで入れなかった）
      // 知らない席番号なら、新しい参加者として扱う
    }
    const dupOff = offlineSameNameSeats(g, pname, seat);
    const isPlayerSeat = g.players.some((p) => !p.isCpu && p.id === seat);
    if (!g.inGame && !isPlayerSeat && g.players.filter((p) => !p.isCpu).length - dupOff.length >= 20) { conn.send({ t: "full" }); return; }
    dropOfflineSameName(g, dupOff);   // 同名で入り直した: 接続切れの旧席は待たずに消す（定員・観戦判定も消した後の人数で決まる）
    // 同じ席の古い接続は閉じる
    const old = net.conns[seat];
    if (old && old !== conn) { connSeat.delete(old); try { old.close(); } catch (e) {} }
    net.conns[seat] = conn; connSeat.set(conn, seat); net.keys[seat] = key; net.rx[seat] = Date.now();
    net.meta[seat] = ONW.account.cleanMeta(d);               // アイコン情報（表示専用。UUID/数値の形だけ確認）
    clearTimeout(dropTimers[seat]); delete dropTimers[seat];

    if (g.inGame) {
      if (isPlayerSeat) {                                     // 試合中に落ちた参加者が戻ってきた → 画面を作り直して送る
        const p = g.players.find((q) => q.id === seat); delete p.off;
        conn.send(welcomeMsg(seat));
        conn.send({ t: "batch", msgs: resyncMsgs(seat) });
      } else {                                                // 試合中の途中参加 / 観戦席の再入室 → 観戦
        if (!g.spectators.includes(seat)) g.spectators.push(seat);
        g.specNames[seat] = (resumed && g.specNames[seat]) || pname;
        conn.send(welcomeMsg(seat));
        conn.send({ t: "spectate", phase: g.phase, log: g.chatLog, ghost: g.ghostLog || [], remain: g.remain, board: boardView(), tf: tfView(), dbg: !!g.debugOn });
        conn.send(specInfoMsg());
      }
    } else {
      let p = g.players.find((q) => !q.isCpu && q.id === seat);
      if (p) delete p.off;
      else { p = { id: seat, name: pname, isCpu: false, status: "waiting", spectate: occupied(g) >= g.villageSize }; g.players.push(p); if (Array.isArray(g.lobbyOrder) && !g.lobbyOrder.includes(seat)) g.lobbyOrder.push(seat); }   // 定員（何人村。CPU含む）に達していたら観戦で入る
      conn.send(welcomeMsg(seat));
      broadcastLobby();
    }
    pushOrder(); scheduleSnap();
    maybeHandBack(seat);
  }

  function onClientClose(conn) {
    const seat = connSeat.get(conn);
    connSeat.delete(conn);
    if (!seat || net.conns[seat] !== conn) return;   // 席をすでに別の接続に引き継いだ古い接続
    const g = G();
    delete net.conns[seat];
    g.spectators = g.spectators.filter((id) => id !== seat);
    if (g.inGame && g.phase === PH().ONLINE_VOTE && g.strawAsk && g.strawAsk[seat]) { clearTimeout(askDrop[seat]); askDrop[seat] = setTimeout(() => { try { autoAsk(seat); } catch (e) { forceFinalize("切断時の自動選択で例外", e); } }, ASK_GRACE_MS); }
    if (g.inGame && g.phase === PH().ONLINE_VOTE && g.detAsk && g.detAsk[seat] && !g.detAsk[seat].cpu) { clearTimeout(askDrop[seat]); askDrop[seat] = setTimeout(() => { try { detAuto(seat); } catch (e) { forceFinalize("切断時の自動推理で例外", e); } }, ASK_GRACE_MS); }
    if (g.inGame && g.phase === PH().ONLINE_VOTE && g.ghostAsk && g.ghostAsk[seat] && !g.ghostAsk[seat].cpu) { clearTimeout(askDrop[seat]); askDrop[seat] = setTimeout(() => { try { ghostAuto(seat); } catch (e) { forceFinalize("切断時の自動推理で例外", e); } }, ASK_GRACE_MS); }   // 探偵の亡霊が推理している最中に切れた: 少し待って、戻らなければ自動   // 推理している最中に切れた: 少し待って、戻らなければ自動   // 選んでいる最中に切れた: 少し待って、戻らなければ自動
    if (!g.inGame) {                                  // ロビー: 少しの間は席を残して、戻ってきたら同じ席に戻す
      const p = g.players.find((q) => q.id === seat);
      if (p && !net.xfer) { p.off = true; scheduleDrop(seat, 30000); }   // ロビーの接続切れ枠は30秒で消す（同名で入り直したら即座に消す）
      broadcastLobby();
    }                                                 // 試合中は残し、戻る時に整理する
    pushOrder(); scheduleSnap();
  }
  function removeSeat(seat) {
    const g = G();
    clearTimeout(dropTimers[seat]); delete dropTimers[seat];
    if (g.inGame || !net.isHost) return;
    g.players = g.players.filter((p) => p.id !== seat);
    if (Array.isArray(g.lobbyOrder)) g.lobbyOrder = g.lobbyOrder.filter((id) => id !== seat);
    if (g.specNames) delete g.specNames[seat];
    if (Array.isArray(g.spectators)) g.spectators = g.spectators.filter((id) => id !== seat);
    if (Array.isArray(g.specRoster)) g.specRoster = g.specRoster.filter((x) => x.id !== seat);
    delete net.conns[seat]; delete net.meta[seat]; delete net.keys[seat]; delete net.rx[seat];
    broadcastLobby(); pushOrder(); scheduleSnap();
  }
  /** 参加者が自分から退出した。ロビーでは席を即座に消すが、試合中の席はキーごと残し、部屋がある間は同じ席へ再参加できる（作者指示 2026-12-30） */
  function onBye(seat, conn) {
    const g = G();
    connSeat.delete(conn); delete net.conns[seat];
    g.spectators = g.spectators.filter((id) => id !== seat);
    if (g.inGame && g.strawAsk && g.strawAsk[seat]) autoAsk(seat);   // 選んでいる最中に退出: その場で自動
    if (!g.inGame) removeSeat(seat);
    else { const p = g.players.find((q) => q.id === seat); if (p) p.off = true; pushOrder(); scheduleSnap(); }
  }

  // ---------------------------------------------------------------------
  // 再入室した人へ、いまの画面を作り直すためのメッセージ（試合中）
  // ---------------------------------------------------------------------
  function resyncMsgs(seat, phOverride) {
    const g = G(), P = PH(), p = g.players.find((q) => q.id === seat), ph = phOverride || g.phase, m = [];   // phOverride: 結果画面の「情報確認」用に、結果発表の時点の内容を作る
    if (!p) return m;
    if (g.gameMode === "ww" && g.wwState && ONW.wwHost) {   // 人狼モード: 専用ビューを作り直す（ONWの role/night メッセージは使わない）
      m.push({ t: "wwview", view: ONW.wwHost.buildView(g, seat) });
      if (isDead(seat)) m.push({ t: "dead", v: true, log: g.ghostLog || [] });
      if ([P.ONLINE_DAY, P.ONLINE_VOTE, P.ONLINE_RESULT].includes(g.phase)) m.push({ t: "chatlog", log: g.chatLog || [] });
      if (Number.isFinite(g.remain)) m.push({ t: "tick", sec: g.remain });
      return m;
    }
    m.push(roleMsg(p));
    if (ph !== P.ONLINE_ROLE) m.push({ ...nightMsg(p), sel: (g.nightSels || {})[seat] || null });
    if ([P.ONLINE_MORNING, P.ONLINE_DAY, P.ONLINE_VOTE, P.ONLINE_RESULT].includes(ph)) {
      const inMorning = ph === P.ONLINE_MORNING;
      { const ch = chainOf(g, seat); m.push({ t: "morning", logs: [...((g.nightResults || {})[seat] || []), ...(((g.morningAck || {})[seat]) || [])], reveal: inMorning ? ((g.morningReveals || {})[seat] || null) : null, insom: null, chain: ch ? ch.role : null, chainSlot: ch ? ch.slot : null, chainDone: !ch, draw: ch ? (ch.slot === "sub" || ch.slot === "proxy:sub" ? ONW.chemical.withSlot(g, ch.proxy || seat, "sub", () => chainDraw(ch.proxy || seat, ch.role)) : chainDraw(ch.proxy || seat, ch.role)) : null, quiet: !inMorning }); }
      if (g.smokeOn && (g.settling || !inMorning)) m.push(ONW.smoke.msg(g, { quiet: true }));   // 再入室: 煙幕は演出なしで戻す（見た目は stage.sync が g.smokeOn で決める）
      if (g.settling || !inMorning) m.push({ ...settleMsg(Object.assign(RC(), { tmp: {} }), p, "resync", ph === P.ONLINE_RESULT), quiet: !inMorning || !!g.smokeOn, ...(g.smokeOn ? { smoke: true } : {}) });
      if ([P.ONLINE_DAY, P.ONLINE_VOTE, P.ONLINE_RESULT].includes(ph)) ONW.roleHooks("resyncDay").forEach((h) => m.push(...(h.fn(RC(), seat) || [])));   // 再入室: パン屋・新聞は、バナー/紙は出さず情報確認にだけ反映
    }
    if ([P.ONLINE_DAY, P.ONLINE_VOTE, P.ONLINE_RESULT].includes(ph)) m.push({ t: "day", resync: true, myCo: (g.coState || {})[seat] || null });
    if (ph === P.ONLINE_DAY) { const hl = abilityHlOf(seat); m.push({ t: "abhl", d: hl.d, n: hl.n, sw: hl.sw || null, p: !!proxyClientSeat(g, seat) }); }   // 再入室・ホスト復帰: 能力ボタンのハイライトを戻す
    if ([P.ONLINE_DAY, P.ONLINE_VOTE].includes(ph) && ONW.hack) (ONW.hack.dayLogOf(g, seat) || []).forEach((tx) => m.push({ t: "hackday", text: tx }));   // 銀狼にハッキングされた人: 偽の昼能力の結果の文を戻す
    // 再入室の昼能力結果の席: エージェントは自分の席＋クライアント席、クライアント本人は無し（代行の結果はエージェントだけ。作者指示 2026-12-13）
    const dseats = (isProxyClient(g, seat) && proxyAgentSeat(g, seat)) ? [] : [seat, proxyClientSeat(g, seat)].filter((x, ix, a) => x && a.indexOf(x) === ix);
    // 乞食: 交換した（失敗した）本人には beggarnews（quiet: 演出なし・情報確認だけ）を戻す
    if ([P.ONLINE_DAY, P.ONLINE_VOTE, P.ONLINE_RESULT].includes(ph) && ONW.beggar) (g.beggarResults || []).filter((e) => dseats.includes(e.by)).forEach((e) => { const tx = ONW.beggar.noticeText(g, e, (x) => nameOf(x)); if (tx) m.push({ t: "beggarnews", text: tx, target: e.target || null, role: e.role || null, quiet: true }); });
    // 魔法使い: 昼に盗んだ本人には magiciannews（quiet: 演出なし・情報確認だけ）を戻す
    if ([P.ONLINE_DAY, P.ONLINE_VOTE, P.ONLINE_RESULT].includes(ph) && ONW.magician) (g.magicianStealLog || []).filter((e) => e.when === "day" && (e.magicians || []).some((x) => dseats.includes(x))).forEach((e) => { m.push({ t: "magiciannews", text: ONW.magician.noticeText(g, e, (e.magicians || []).find((x) => dseats.includes(x))), role: e.role || null, from: e.target || null, quiet: true }); });
    // 墓守: 昼に荒らされた通知を本人へ戻す（quiet: 演出なし・情報確認だけ）
    if ([P.ONLINE_DAY, P.ONLINE_VOTE, P.ONLINE_RESULT].includes(ph) && ONW.hakamori) dseats.forEach((ds) => (ONW.hakamori.dayMsgsFor(g, g.players.find((q) => q.id === ds) || p) || []).forEach((mm) => m.push(mm)));
    // ヴァニティ: 撃った本人には sheriffdone（保安官と同じ文）で戻し、正体に気づいていれば vanityaware（quiet: 演出なし）も戻す
    // 再入室の昼能力結果: エージェントにはクライアント席の記録から戻し、クライアント本人には戻さない（代行の結果はエージェントだけ。作者指示 2026-12-13）
    if ([P.ONLINE_DAY, P.ONLINE_VOTE].includes(ph)) dseats.forEach((ds) => {     const ex = (g.exchanges || []).find((e) => e.by === ds); if (ex) m.push({ t: "exchdone", a: nameOf(ex.a), b: nameOf(ex.b) }); if (g.libra && g.libra.by === ds) m.push({ t: "libradone", a: nameOf(g.libra.a), b: nameOf(g.libra.b) }); { const pg = ONW.predictor.roleOf(g, ds) ? ONW.predictor.guessOf(g, ds) : null; if (pg) m.push(predSavedMsg(g, ds, false)); } ((g.infoDay || {})[ds] || []).filter((x) => x.t === "blackfoxdone").forEach((x) => m.push({ t: "blackfoxdone", text: x.text })); { const sh = (g.sheriffShots || []).find((e) => e.by === ds); if (sh) m.push({ t: "sheriffdone", text: ONW.sheriff.doneText(sh, nameOf(sh.target)) }); } { const vs = (g.vanityShots || []).find((e) => e.by === ds); if (vs) m.push({ t: "sheriffdone", text: ONW.vanity.doneText(vs, nameOf(vs.target)) }); if (ONW.vanity && ONW.vanity.aware(g, ds)) m.push({ t: "vanityaware", text: ONW.vanity.awareText(), quiet: true }); if (ONW.cinderella && (g.cinderellaAware || {})[ds]) m.push({ t: "cinderellaaware", text: ONW.cinderella.awareText(), quiet: true }); } { const th = (g.thiefSteals || []).find((e) => e.by === ds); if (th) m.push({ t: "thiefdone", text: ONW.thief.doneText(nameOf(th.target), th.ok) }); } { const fb = (g.fairyBarriers || []).find((e) => e.by === ds); if (fb) m.push({ t: "fairydone", text: ONW.fairy.doneText(nameOf(fb.target)) }); } { const yc = (g.yomiCuts || []).find((e) => e.by === ds); if (yc) m.push({ t: "yomidone", text: ONW.yomi.doneText(nameOf(yc.target)) }); } { const hc = ONW.hokma ? ONW.hokma.useCountOf(g, ds) : 0; if (hc) m.push({ t: "hokmadone", text: ONW.hokma.doneText(), count: hc }); } { const at = ONW.agent ? ONW.agent.doneOf(g, ds) : null; if (at) m.push({ t: "agentdone", text: at }); } { const wk = ONW.wagerer ? ONW.wagerer.predictionOf(g, ds) : null; if (wk) m.push({ t: "wagererdone", text: ONW.wagerer.noticeText(wk), key: wk }); } { const ics = ONW.icarus.usesOf(g, ds), seen = {}; ics.forEach((ic, k) => { seen[ic.target] = (seen[ic.target] || 0) + 1; m.push({ t: "icarusdone", text: ONW.icarus.doneText(nameOf(ic.target), seen[ic.target]), target: ic.target, given: ics.slice(0, k + 1).map((x) => x.target) }); }); } { const gb = (g.goranshins || []).find((e) => e.by === ds); if (gb) m.push({ t: "goranshindone", text: ONW.goranshin.doneText(nameOf(gb.target)) }); } { const st = ONW.sheepMadman ? ONW.sheepMadman.targetOf(g, ds) : null; if (st) m.push({ t: "sheepdone", text: ONW.sheepMadman.doneText(nameOf(st)) }); } { const mdt = ONW.medium ? ONW.medium.targetOf(g, ds) : null, mdr = ONW.medium ? ONW.medium.resultOf(g, ds) : null; if (mdt && mdr) m.push({ t: "mediumdone", text: ONW.medium.doneText(nameOf(mdt), mdr), target: mdt, role: mdr, quiet: true }); } { const ce = ONW.counselor ? (g.counselorLog || []).filter((e) => e.by === ds).pop() : null; if (ce) m.push({ t: "counseldone", text: ONW.counselor.attemptText(nameOf(ce.target)), text2: ce.locked ? null : ONW.counselor.resultText(nameOf(ce.target), ce.ok), target: ce.target, ok: ce.locked ? undefined : ce.ok, quiet: true }); } { if (ds === seat && ONW.counselor && (g.counselorConverted || {})[ds]) m.push({ t: "counseltold", text: ONW.counselor.toldText(), quiet: true }); } { const rl = ONW.ren ? ((g.renActionLog || {})[ds] || []) : []; rl.forEach((e, ix) => m.push({ t: "rendone", text: ONW.ren.resultText(nameOf(e.target), e.changed), text2: e.isMoses ? ONW.ren.mosesText(nameOf(e.target)) : null, target: e.target, changed: e.changed, moses: e.isMoses, remain: ONW.ren.remainOf(g, ds), last: ix === rl.length - 1 && ONW.ren.remainOf(g, ds) <= 0, quiet: true })); } { const pl = ONW.psychologist ? (g.psychologistLog || []).filter((e) => e.by === ds) : []; pl.forEach((e, ix) => m.push({ t: "psydone", text: ONW.psychologist.attemptText(g, e.firstId, e.secondId), text2: ONW.psychologist.resultText(e.matched), a: e.firstId, b: e.secondId, matched: e.matched, remain: ONW.psychologist.limit(g, ds) - ONW.psychologist.usedCount(g, ds), last: ix === pl.length - 1 && ONW.psychologist.usedCount(g, ds) >= ONW.psychologist.limit(g, ds), quiet: true })); } { const rh = ONW.ratMadman ? ONW.ratMadman.hideTargetOf(g, ds) : null; if (rh) m.push({ t: "ratdone", text: ONW.ratMadman.doneText(nameOf(rh)), target: rh, quiet: true }); } { const mt = ONW.mindWolf.doneText(g, ds, nameOf, rn); if (mt) m.push({ t: "minddone", text: mt }); } { const st = ONW.senseSeer.doneText(g, ds, nameOf); if (st) m.push({ t: "minddone", text: st }); } { const nt = ONW.nanoka ? ONW.nanoka.photoDoneText(g, ds) : null; if (nt) m.push({ t: "minddone", text: nt }); }});   // 再入室: 交換者本人に「交換しました」を戻す / 心眼の人狼本人に「使用済み」と結果の文を戻す（選択画面 mindOpen は戻さない。dictopen と同じで、押し直せば使える人にだけ開く）/ 三月なのか本人に写真の文を戻す
    if ([P.ONLINE_DAY, P.ONLINE_VOTE, P.ONLINE_RESULT].includes(ph) && ((g.drunkRevealed && g.drunkRevealed[seat]) || (g.carmenNightOpen && g.carmenNightOpen[seat]))) { const cho = ph === P.ONLINE_DAY ? chainOf(g, seat) : null, ch = cho ? cho.role : null;
      m.push({ t: "sober", shoe: !!(ONW.cinderella && ONW.cinderella.state(g) && ONW.cinderella.state(g).picker === seat && g.drunkRevealed && g.drunkRevealed[seat]), role: ONW.shownRole(g.currentRoles[seat]), persona: soberMask(g, seat, (ONW.hack && ONW.hack.isFakeUi(g, seat)) ? (g.hackRole || {})[seat] : (ONW.amnesia && ONW.amnesia.is(g, seat)) ? null : g.currentRoles[seat]), chem: (ONW.chemical && ONW.chemical.is(g, seat) && !(ONW.amnesia && ONW.amnesia.is(g, seat)) && !(ONW.hack && ONW.hack.isFakeUi(g, seat))) ? ONW.chemical.displayChem(g, seat, false, ["main", "sub"].map((slot) => ({ slot, role: ONW.shownRole(ONW.chemical.roleAt(g, seat, slot, false)), persona: soberMask(g, seat, ONW.chemical.roleAt(g, seat, slot, false), slot) }))) : null, lines: (g.soberLines || {})[seat] || [], quiet: true, chain: ch, chainSlot: cho ? cho.slot : null, draw: ch ? (cho.slot === "sub" ? ONW.chemical.withSlot(g, seat, "sub", () => chainDraw(seat, ch)) : cho.slot === "proxy:sub" ? ONW.chemical.withSlot(g, cho.proxy, "sub", () => chainDraw(cho.proxy, ch)) : chainDraw(cho.proxy || seat, ch)) : null }); }   // 再入室: 酔いが覚めたあとの状態を戻す
    if (isDead(seat)) m.push({ t: "dead", v: true, log: g.ghostLog });
    if (ph === P.ONLINE_VOTE) m.push({ t: "vote_start", my: (g.votes || {})[seat] || null, forced: !!(g[dbgKey(g)] || {})[seat], fox: !!(g.foxVote && g.foxVote.active), dictator: !!g.dictator, libraAgain: !!(g.libra && ONW.libra.canReselect && (ONW.libra.canReselect(g, seat) || (proxyClientSeat(g, seat) === g.libra.by && ONW.libra.canReselect(g, g.libra.by)))), libra: libraIds(g), libraFox: !!(g.foxVote && g.foxVote.active && g.libra), duke: g.dukeMeeting && g.dukeMeeting.active ? g.dukeMeeting.ids : null, cinderella: g.cinderellaVote && g.cinderellaVote.active ? g.cinderellaVote.picker : null, dead: (g.deadIds || []).slice() });   // dictator: 独裁処刑の結果待ち（再入室しても投票画面にしない）
    if (ph === P.ONLINE_VOTE && g.voteClosed && !(g.dukeMeeting && g.dukeMeeting.active) && !(g.cinderellaVote && g.cinderellaVote.active)) m.push({ t: "voteclosed" });   // 再入室: 締め切り後の選択フェーズ・会議カウントダウン中は票先を変えられない
    if (ph === P.ONLINE_VOTE) { const ev = ONW.electionManager.viewFor(g, seat) || ((g.spectators || []).includes(seat) || (g.hostSpec && seat === HS()) ? ONW.electionManager.view(g) : null); if (ev) m.push({ t: "emvotes", votes: ev }); }   // 再入室: 選挙管理委員の矢印を戻す
    if (ph === P.ONLINE_VOTE && g.foxVote && g.foxVote.view) m.push({ t: "foxvote", view: g.foxVote.view, quiet: !g.foxVote.wait });   // 再入室: 妖狐投票の結果（発表中なら発表中のまま）
    if (ph === P.ONLINE_RESULT && g.resultObj) m.push({ t: "result", result: g.resultObj, ghost: g.ghostLog || [] });
    if ([P.ONLINE_DAY, P.ONLINE_VOTE, P.ONLINE_RESULT].includes(ph) && (g.deathNotes || []).length) m.push({ t: "deathnote", lines: g.deathNotes });   // 再入室: 死亡の知らせを情報確認へ戻す
    if ([P.ONLINE_DAY, P.ONLINE_VOTE, P.ONLINE_RESULT].includes(ph)) m.push({ t: "chatlog", log: g.chatLog || [] });
    if ([P.ONLINE_DAY, P.ONLINE_VOTE, P.ONLINE_RESULT].includes(ph) && ONW.whisperMadman) { const mine = (g.whisperLog || []).filter((e) => (e.members || []).includes(seat)); if (mine.length) m.push({ t: "whisperchatlog", log: mine }); m.push({ t: "whisperset", can: ONW.whisperMadman.canSend(g, seat) }); }   // 再入室: 自分に見える囁きと送信可否を戻す
    m.push({ t: "coboard", board: boardView(), tf: tfView() });   // プレイヤー一覧はフェーズを問わず作り直す（朝・夜で入り直すと boardView が空/古いまま残り、昼になってもCPUが一覧に出ないことがあった）
    if (ph === P.ONLINE_VOTE && chainAsking()) {   // 道連れ・暗殺を選んでいる最中: 本人には選択を出し直し、全員に待ち表示を送る
      if (g.strawAsk[seat]) { m.push(askMsg(seat)); if (!g.strawAsk[seat].cpu) armAskDrop(seat, autoAsk, ASK_HUMAN_MS); }   // 選択画面を出し直したら、無回答のまま止まらないための保険タイマーも仕掛け直す（以前は clearTimeout だけで保険が消えていた）
      m.push(askWaitMsg(seat));
    }
    if (ph === P.ONLINE_VOTE && detAsking()) {   // 再入室: 名探偵には推理の画面を出し直し、全員に待ち表示を送る
      if (g.detAsk[seat] && !g.detAsk[seat].cpu) { m.push(detAskMsg(seat)); armAskDrop(seat, detAuto, ASK_HUMAN_MS); }   // 推理画面を出し直したら、保険タイマーも仕掛け直す
      m.push({ t: "detwait", on: true });
    }
    if (ph === P.ONLINE_VOTE && ghostAsking()) {   // 再入室: 探偵の亡霊には推理の画面を出し直し、全員に待ち表示を送る
      if (g.ghostAsk[seat] && !g.ghostAsk[seat].cpu) { m.push(ghostAskMsg(seat)); armAskDrop(seat, ghostAuto, ASK_HUMAN_MS); }   // 推理画面を出し直したら、保険タイマーも仕掛け直す
      m.push({ t: "ghostwait", on: true });
    }
    if (actWait && ph !== P.ONLINE_RESULT) m.push(actWaitMsgFor(seat));   // 再入室: 行動完了ボタンの自分の状態（押済みかどうか）を戻す
    if (ph !== P.ONLINE_RESULT && Number.isFinite(g.remain)) m.push({ t: "tick", sec: g.remain });
    if (isProxyClient(g, seat)) return m.filter((x) => !/(ok|done)$/.test(x.t || ""));   // クライアントには能力の結果を戻さない
    return m;
  }

  // ---------------------------------------------------------------------
  // ホストを引き継ぐ / 手放す
  // ---------------------------------------------------------------------
  /** スナップショットを受け取って、この端末が新しいホストになる（peer は onww-XXXX を取れた状態） */
  function becomeHost(peer, snapStr, restore, planned) {
    const g = G();
    let s;
    try { s = JSON.parse(snapStr); } catch (e) { return false; }
    if (!s || !s.g || s.code !== net.code || !net.selfSeat) return false;
    // この端末が既に受け取っている「この試合の確定した結果」（Object.assign で埋もれる前に控える。引き継ぎ時の巻き戻し防止に使う）
    const localFinal = (g.inGame && g.phase === PH().ONLINE_RESULT && (g.resultObj || g.result)) ? (g.resultObj || g.result) : null;
    const localDeal = g.dealStart;
    const own = {};
    if (!restore) SHARED_KEYS.forEach((k) => { if (g[k] !== undefined && g[k] !== null) own[k] = g[k]; });   // 復元のときは、保存しておいた値をそのまま使う（開き直した直後の初期値で上書きしない）
    Object.assign(g, s.g, own);
    if (ONW.WW_LOCKED && g.gameMode === "ww") {   // 人狼モードへの切替を隠している間は、引き継ぎ・復元のデータが ww でも ONW として扱う（作者指示 2026-12-08）
      g.gameMode = "onw";
      if (g.wwState) { g.wwState = null; g.wwView = null; g.inGame = false; }   // 人狼モードの試合は ONW では続けられないので、ロビーから始める
    }
    if (ONW.cpuAi) ONW.cpuAi.sanitize(g);   // CPU AI議論(β版)は廃止（常にOFF）: 引き継ぎ・開き直しでONが持ち込まれても、OFFに戻して配り直す
    // 他の人間が待っている部屋では、引き継ぎにかかった時間の分だけ残り時間を進める（ホストが落ちても時が止まらないように。引き継ぎ直後に即終わりにならないよう最低10秒は残す。2026-12-08 作者要望。一人+CPUだけの部屋は待つ人がいないので止まったまま）
    if (g.inGame && !s.dayWaiting && s.at && Number.isFinite(g.remain) && g.remain > 0 && matchStartHumanCount(g) > 1 && g.players.some((p) => !p.isCpu && p.id !== net.selfSeat)) {   /* 1人開始の試合は0人の間、時間は止まったまま */
      const elapsedSec = Math.max(0, Math.floor((Date.now() - s.at) / 1000));
      if (elapsedSec > 0) g.remain = Math.max(10, g.remain - elapsedSec);
    }
    net.peer = peer; net.isHost = true; net.hostConn = null; net.hostSeat = net.selfSeat; net.code = s.code;
    net.conns = {}; net.rx = {}; net.keys = s.keys || {}; net.meta = s.meta || {}; net.origHost = s.origHost || null;
    net.rec = null; net.xfer = null; net.frozen = false; net.snapStr = ""; net.snapPlanned = false; net.order = []; lastOrder = "";
    connSeat.clear();
    net.keys[net.selfSeat] = net.myKey; net.meta[net.selfSeat] = ONW.account.me();
    const oldHost = s.hostSeat;
    g.hostSpec = (restore || planned) ? !!s.g.hostSpec : false;    // 無計画な引き継ぎでは参加者。計画された返却（xfer）では受け取る人の席（参加者／観戦席）に合わせた hostSpec をスナップショット側で指定する。同じ席で復元するときは、観戦ホストならそのまま
    g.players.forEach((p) => {
      if (p.isCpu) return;
      if (p.id === net.selfSeat) p.status = "host";
      else if (p.id === oldHost && p.status === "host") p.status = g.inGame ? "playing" : "waiting";
    });
    if (g.inGame) {   // 古い時計・CPU発言・昼の開始待ちを、null にするだけでなく実際に止める（残すと二重に動く）
      try { clearTimers(); } catch (e) {}
      const P = PH(), okPh = [P.ONLINE_ROLE, P.ONLINE_NIGHT, P.ONLINE_MORNING, P.ONLINE_DAY, P.ONLINE_VOTE, P.ONLINE_RESULT, P.ONLINE_SPECTATE].includes(s.gphase);
      if (okPh) g.phase = s.gphase;
      else {
        // フェーズの記録が壊れている（試合中なのにロビー等を指している）: そのまま戻すと画面だけロビーで進行が止まった屍になる。
        // 進行マーカーから、正しいフェーズを導いて試合に戻す（結果が確定済みなら結果を正とする）。
        // 夜の解決済み（nightResolved）だけでは昼にしない: nightResolved は待機時間（朝）の開始時点で立つので、
        // それだけで昼に飛ばすと待機時間の解決演出が丸ごと消える（2026-12-10 作者報告「待機時間開始に進むはずなのに昼前に飛ぶ」）。
        // 待機時間の開始位置に戻し、演出は resync / toSettle の通常経路で再生させる
        const sg = s.g || {};
        let ph = P.ONLINE_ROLE;
        if (sg.resultObj) ph = P.ONLINE_RESULT;
        else if (sg.votes && Object.keys(sg.votes).length) ph = P.ONLINE_VOTE;
        else if (s.mstage === "day" || s.mstage === "daywait" || s.dayWaiting) ph = P.ONLINE_DAY;   // 段階の記録があればそれが正確
        else if (s.mstage === "morning" || s.mstage === "settle") ph = P.ONLINE_MORNING;
        else if (sg.nightResolved) {
          if (!sg.settling) ph = P.ONLINE_MORNING;   // 演出（toSettle）はまだ: 待機時間の前半で確定（昼は必ず toSettle を経由する）
          else {
            // 演出中か昼開始後かは曖昧: 昼が始まった痕跡（変化公開・CO・発言・昼能力・CPUの投票計画・待機時間より長い残り時間）があるときだけ昼とする。
            // 痕跡が無ければ待機時間の演出中に戻す（演出は再生され、そのまま昼へ進むので自己回復する）
            const t = sg.timers || {};
            const dayMarks = (sg.tfLines && sg.tfLines.length) || (sg.tfPairs && sg.tfPairs.length) ||
              (sg.coBoard && Object.keys(sg.coBoard).length) || (sg.chatLog && sg.chatLog.length) ||
              (sg.dayLogsAll && sg.dayLogsAll.length) || (sg.cpuVotePlan && Object.keys(sg.cpuVotePlan).length) ||
              (Number.isFinite(sg.remain) && Number.isFinite(t.settle) && sg.remain > t.settle);
            ph = dayMarks ? P.ONLINE_DAY : P.ONLINE_MORNING;
          }
        }
        else if (sg.currentRoles && Object.keys(sg.currentRoles).length) ph = P.ONLINE_NIGHT;
        g.phase = ph;
        if (!Number.isFinite(g.remain)) { const t = g.timers || {}; g.remain = ph === P.ONLINE_RESULT ? null : Math.max(1, (ph === P.ONLINE_NIGHT ? t.night : ph === P.ONLINE_MORNING ? (g.settling ? (t.settle ?? 5) : t.morning) : ph === P.ONLINE_DAY ? t.day : ph === P.ONLINE_VOTE ? t.vote : t.deal) || 30); }
      }
    }
    else {                                            // ロビー: みんなが戻ってくるまで待ち、戻らなかった席は少ししたら外す
      g.phase = PH().LOBBY;
      g.players.forEach((p) => { if (!p.isCpu && p.id !== net.selfSeat) { p.off = true; scheduleDrop(p.id, 30000); } });   // 引き継ぎ直後の接続切れ枠も30秒で消す
    }
    // 結果が確定済みの試合は巻き戻さない: 手元のスナップショットが確定前（投票フェーズ等）のものでも、
    // この端末が既に見た確定結果（同じ試合＝dealStart が一致）があるなら、そちらを正として結果画面に固定する。
    // 投票タイマーは resumeTimers が結果フェーズでは再開せず、投票もフェーズ判定で受け付けないので、再投票・結果の再計算は起きない
    // （2026-12-09 実例 E6V4: 終了済み試合への入り直しで投票が再同期され、確定した結果が別の結果に書き換わった）
    if (localFinal && g.inGame && g.gameMode !== "ww" && !(s.g.resultObj || s.gphase === PH().ONLINE_RESULT) && (localDeal == null || s.g.dealStart == null || localDeal === s.g.dealStart)) {
      g.resultObj = localFinal;
      g.phase = PH().ONLINE_RESULT;
      g.remain = null;
    }
    banner(null);
    startHosting(peer);
    if (ONW.matchLog) ONW.matchLog.ensure(g, restore ? "host-restored" : "host-takeover");
    rememberRoom();
    resumeTimers(s);
    if (!g.inGame) broadcastLobby();
    else {
      // 復元（開き直し）はもちろん、引き継ぎでも自分の画面が古い/欠けているときは作り直す。
      // 引き継ぎ前は参加者画面が正しい前提だったが、入り直した直後にホストが落ちる等で
      // boardView（プレイヤー一覧）・others・myName が欠けたまま引き継ぐと、一覧に自分しか出ず
      // チャットの自分の発言も他人扱いになる（作者報告 2026-12-13）
      const meP = g.players.find((p) => p.id === net.selfSeat);
      const viewStale = !g.hostSpec && !!meP && !meP.isCpu &&
        ((g.boardView || []).length !== g.players.length ||
         (g.others || []).length !== g.players.length - 1 ||
         g.myName !== meP.name);
      if (restore || viewStale) resyncSelf();
      rerender();
    }
    // 自分が参加者だった間に溜まっていた操作（再接続中のCO・投票など）は、新しいホストである自分自身へそのまま届ける
    const myQ = net.pendingActs || []; net.pendingActs = [];
    myQ.forEach((m) => { try { hostRecv(net.selfSeat, m); } catch (e) {} });
    return true;
  }
  /** ホスト自身の画面を作り直す（ページを開き直して同じ席のホストに戻ったとき）。
   *  進行状態(AUTH_KEYS)は復元されても、自分の画面用の状態（CPUを含む投票先の一覧 others・自分の役職・夜の記録・投票画面・結果など）は
   *  開き直した直後は空のまま。参加者が再入室したときと同じ resyncMsgs を、自分の席にも届けて作り直す */
  function resyncSelf() {
    const g = G(), seat = net.selfSeat;
    if (!net.isHost || !g.inGame || !seat) return;
    let msgs = [];
    if (g.gameMode === "ww" && g.wwState && ONW.wwHost) msgs = [{ t: "wwview", view: ONW.wwHost.buildView(g, g.hostSpec ? null : seat) }];   // 人狼モード: 観戦ホストは観戦用ビュー、参加ホストは自分のビュー
    else if (g.hostSpec) msgs = [{ t: "spectate", phase: g.phase, log: g.chatLog, ghost: g.ghostLog || [], remain: g.remain, board: boardView(), tf: tfView(), dbg: !!g.debugOn }, specInfoMsg()];   // 観戦ホスト: 観戦席が再入室したときと同じ
    else if (g.players.some((p) => !p.isCpu && p.id === seat)) msgs = resyncMsgs(seat);
    if (msgs.length) onMsg({ t: "batch", msgs });
  }
  net.resyncSelf = resyncSelf;   // テスト用に公開
  net.resumeTimers = resumeTimers;   // テスト用に公開
  net._ww = { G, PH, send, sendAll, sendSpec, startTimer, stopTimer, clearTimers, phaseTimer, hostSend, hostRecv, nameOf: (id) => nameOf(id), rerender, broadcastLobby, persist, scheduleSnap, pushChat, sendGhost, HS };   // 人狼モード（js/ww/werewolf.js）が使う内部ハンドル
  net.makeSnapshot = makeSnapshot; net.becomeHost = becomeHost;   // テスト用に公開（再接続・復元の検証で、保存→復元を直接動かす）
  /** ホストを引き継いだ直後 / 引き継ぎをやめた直後に、止まっていた時計を続きから動かす */
  function resumeTimers(s) {
    const g = G(), P = PH();
    if (!g.inGame) return;
    const ph = g.phase, remain = Math.max(1, Math.round(Number.isFinite(g.remain) ? g.remain : 1));
    g.cpuQueue = []; g.pumpId = null;                 // CPUの発言予定は引き継げないので、引き継ぎ後は新しい発言だけになる
    if (g.gameMode === "ww" && g.wwState && ONW.wwHost) { ONW.wwHost.resume(g, remain); return; }   // 人狼モード: 専用エンジンが時計を引き継ぐ
    if (ph === P.ONLINE_ROLE) startTimer(remain, toNight);
    else if (ph === P.ONLINE_NIGHT) phaseTimer("night", remain, toMorning, true);
    else if (ph === P.ONLINE_MORNING) phaseTimer(g.settling ? "settle" : "morning", remain, g.settling ? toDay : toSettle, true);
    else if (ph === P.ONLINE_DAY) {
      if (s && s.dayWaiting) beginDay();
      else { startTimer(remain, toVote, dayTick); if (remain <= 20) announceVotes(); cpuSheriff(); cpuVanity(); cpuBlackFox(); cpuMind(); cpuLibra(); cpuPredict(); cpuWagerer(); cpuProxyDay(); resumeCpuTalk(); }   // CPUの保安官の「撃つ」予約は古いホストのメモリにあったので、引き継いだ側で取り直す（使用済み・死亡は canUse が見る。撃つ予約は二重にならない: hostSheriff が1日1回を見る）
    }
    else if (ph === P.ONLINE_VOTE) {
      if (chainAsking()) Object.keys(g.strawAsk).forEach((id) => { if (id !== net.selfSeat) { clearTimeout(askDrop[id]); askDrop[id] = setTimeout(() => autoAsk(id), g.strawAsk[id].cpu ? CPU_THINK_MS : ASK_GRACE_MS); } });   // 選んでいる最中の引き継ぎ（CPUは2秒で選ぶ）: 選んでいた人が戻ってくるのを待つ（タイマーは動かさない）
      else if (detAsking()) Object.keys(g.detAsk).forEach((id) => { if (id !== net.selfSeat) armAskDrop(id, detAuto, g.detAsk[id].cpu ? CPU_THINK_MS : ASK_GRACE_MS); });   // 名探偵の推理中の引き継ぎ: 待ちを再開する（投票タイマーを回すと finishVoting が推理待ちで即returnしてタイマーだけ消費され、二度と進まなくなる。タイマーは動かさない）
      else if (ghostAsking()) Object.keys(g.ghostAsk).forEach((id) => { if (id !== net.selfSeat) armAskDrop(id, ghostAuto, g.ghostAsk[id].cpu ? CPU_THINK_MS : ASK_GRACE_MS); });   // 探偵の亡霊の推理中の引き継ぎ: 同上
      else if (g.foxVote && g.foxVote.wait) {   // 妖狐投票の発表中の引き継ぎ: 発表後に本投票へ進める setTimeout は前のホストと一緒に消えている。演出は終わったものとして、追放を実行して本投票から再開する（このまま投票タイマーを回すと finishVoting が発表待ちで即returnして止まる）
        const fv = g.foxVote, pl = (fv.executedIds || []).length ? ONW.foxVote.plan(g, { counts: fv.counts || {}, topIds: fv.topIds || [], executed: fv.executedIds, subs: fv.subs || [] }) : null;
        if (pl) ONW.foxVote.execute(g, pl);
        fv.wait = false; fv.completed = true;
        beginVote(true);
      }
      else { castMissingCpuVotes(); phaseTimer(g.dukeMeeting && g.dukeMeeting.active ? "duke" : g.cinderellaVote && g.cinderellaVote.active ? "cinderella" : g.foxVote && g.foxVote.active ? "foxvote" : "vote", remain, finishVoting, true); }   // 考え中だったCPUの票は、引き継いだ時点で入れる
    }
  }

  /** 昼の途中で引き継いだ・復元したとき: CPUの発言予定(cpuQueue)は引き継げないので、まだ一度も発言していない生きているCPUの分だけ作り直す（残り時間ずっと黙ったままにならないように） */
  function resumeCpuTalk() {
    const g = G();
    if (!net.isHost || g.phase !== PH().ONLINE_DAY || g.allDeadSkip) return;
    const log = g.chatLog || [];
    const ids = g.players.filter((p) => p.isCpu && !isDead(p.id) && !log.some((c) => c.name === p.name || (typeof c.text === "string" && c.text.startsWith(p.name + ":")))).map((p) => p.id);
    if (ids.length) enqueue(ONW.cpu.plan(g, ids));
  }
  /** ホスト自身の接続が閉じたとき: 今の状態を保ったまま、同じコードで取り直してホストを続ける（CPU・固定役・進行はそのまま） */
  function reviveHost(snapStr, gen, n) {
    if (gen !== net.gen || !net.selfSeat) return;
    banner("接続が切れました。ルームを復元しています…", { cancel: false });
    tryRegister(net.code, (peer) => {
      if (gen !== net.gen) { if (peer) { try { peer.destroy(); } catch (e) {} } return; }
      if (peer && net.isHost) {
        // この端末はまだホストのまま（スマホで別アプリに切り替えて、合図用サーバーとの接続だけ落ちた場合など）:
        // ゲームの状態・時計・CPUの発言予定には触れず、接続の受け付けだけ新しい peer に載せ替える
        const old = net.peer;
        net.peer = peer;
        try { if (old && old !== peer) old.destroy(); } catch (e) {}
        banner(null);
        startHosting(peer);
        rememberRoom();
        pushOrder();
        const g = G();
        if (!g.inGame) broadcastLobby(); else rerender();
        return;
      }
      if (peer && becomeHost(peer, snapStr, true)) return;
      if (peer) { try { peer.destroy(); } catch (e) {} }
      if (n >= 20) { banner("ルームを復元できませんでした。タイトルの「前回のルームを再開」から戻れます。", { cancel: true }); return; }
      setTimeout(() => reviveHost(snapStr, gen, n + 1), 2000);
    });
  }
  /** タイトル画面の「前回のルームを再開」: この端末に保存しておいた状態で、同じコードのホストとして戻る */
  net.resumeHost = function (onError) {
    const r = loadLocalSnap();
    if (!snapResumable(r) || net.peer || net.rec || net.connecting) { if (r && !snapResumable(r)) clearLocalSnap(); return; }   /* 再開できるのは1人開始の試合だけ */
    net.leave();
    net.onFail = onError; net.myName = r.name || "名無し"; net.myKey = r.key; net.selfSeat = r.seat; net.code = r.code;
    const gen = net.gen;
    const fail = () => { net.leave(); onError("ルームを復元できませんでした。しばらくしてからもう一度お試しください。"); };
    let n = 0;
    const go = () => {
      if (gen !== net.gen) return;
      banner(`ルーム ${r.code} を復元しています…`, { cancel: true });
      tryRegister(r.code, (peer, why) => {
        if (gen !== net.gen) { if (peer) { try { peer.destroy(); } catch (e) {} } return; }
        if (peer && becomeHost(peer, r.snap, true)) { net.hostResume = null; return; }
        if (peer) { try { peer.destroy(); } catch (e) {} }
        // 古い登録が合図用サーバーに残っている間は取れないので、少し待って取り直す。
        // unavailable-id（＝登録が残っている兆候）の間は、登録が消えるまで長めに粘る（引き継ぎ側の予算延長と同じ考え方）
        if (++n >= (why === "unavailable-id" ? 45 : 15)) return fail();
        setTimeout(go, 2000);
      });
    };
    go();
  };
  net.checkLocalHost = function () {
    /* 部屋を残すのは試合中だけ（作者指示 2026-12-30）: 試合中の記録だけ「前回のルームを再開」を出す。
       ロビーの記録は残さず消す（ロビーでCPUを除くプレイヤーが0人なら部屋は即座に消える） */
    clearTimeout(snapExpireTimer); snapExpireTimer = null;
    let r = net.peer || net.rec || net.connecting ? null : loadLocalSnap();
    if (r && !snapResumable(r)) { clearLocalSnap(); r = null; }
    net.hostResume = r ? { code: r.code, at: r.at } : null;
    if (r) snapExpireTimer = setTimeout(() => { snapExpireTimer = null; net.checkLocalHost(); if (G().phase === PH().TITLE) rerender(); }, Math.max(0, r.at + LOCAL_SNAP_MAX_MS - Date.now()) + 50);   /* 30分過ぎたら表示も記録も自動で消す */
  };

  /** この端末のホスト権限を手放して、参加者として同じ席に戻る */
  function demoteToClient(newHost) {
    if (!net.isHost) return;
    const g = G(), mySeat = net.selfSeat, code = net.code, name = net.myName, onFail = net.onFail, peer = net.peer;
    try { clearTimers(); } catch (e) {}
    clearInterval(hbId); clearInterval(snapPeriodic); clearTimeout(snapTimer); clearTimeout(backTimer);
    hbId = snapPeriodic = snapTimer = backTimer = null; lastOrder = "";
    Object.values(dropTimers).forEach(clearTimeout); dropTimers = {};
    if (net.xfer && net.xfer.timer) clearTimeout(net.xfer.timer);
    net.gen++;
    connSeat.clear();
    Object.assign(net, { isHost: false, hostSeat: newHost || "", conns: {}, keys: {}, rx: {}, xfer: null, frozen: false, order: newHost ? [newHost] : [], peer: null, hostConn: null, snapStr: "", snapPlanned: false });
    try { peer && peer.destroy(); } catch (e) {}
    const init = ONW.createInitialState();
    HOST_ONLY_KEYS.forEach((k) => { if (k in init) g[k] = init[k]; else delete g[k]; });
    g.inGame = false;
    banner(newHost ? "ホストを交代しています…" : "ホストとの接続が切れました。再接続しています…", { cancel: true });
    clientStart({ code, name, resume: mySeat, retry: true, maxMs: REC_MAX_MS, onFail: (why) => { const snap = loadLocalSnap(); if (snapResumable(snap) && snap.code === code) { net.leave(); net.hostResume = { code: snap.code, at: snap.at }; net.resumeHost(onFail); return; } recoveryFailed(why, onFail); } });   // この端末がホストだった記録があれば、ロビーに戻さず試合へ復帰する
    rerender();
  }

  /** ホストを別の人に渡す（ロビーの「ホスト譲渡」/ 元のホストが戻ったときの返却）。permanent=true なら、その人が「元のホスト」になる */
  net.handoffTo = function (seat, permanent) {
    const g = G();
    if (!net.isHost || net.xfer || net.frozen) return false;
    const c = net.conns[seat], p = g.players.find((q) => !q.isCpu && q.id === seat);
    const isSpec = !p && ((g.spectators || []).includes(seat) || (g.specRoster || []).some((x) => x.id === seat));
    if (!c || !c.open || (!p && !isSpec) || seat === net.selfSeat) return false;   /* 試合中に観戦席へ戻った元のホストにも即座に返還する（作者指示 2026-12-30） */
    net.xfer = { to: seat, permanent: !!permanent, prevOrig: net.origHost, timer: null, snap: "" };
    net.frozen = true;
    if (permanent) net.origHost = { seat, key: net.keys[seat] };
    net.xfer.snap = makeSnapshot();                   // 時計を止める前に作る
    try { const so = JSON.parse(net.xfer.snap); so.g.hostSpec = isSpec; net.xfer.snap = JSON.stringify(so); } catch (e) {}   // 受け取る人が観戦席なら観戦ホストとして、参加者なら参加ホストとして引き継ぐ
    clearTimers();
    banner(permanent ? "ホストを譲渡しています…" : "ホストを元の人に返しています…");
    try { c.send({ t: "xfer", s: net.xfer.snap }); } catch (e) { abortHandoff(); return false; }
    net.xfer.timer = setTimeout(abortHandoff, 3000);   /* 応答が無ければ早めにやり直す（即座に返還。作者指示 2026-12-30） */
    return true;
  };
  function onXferAck(seat) {
    const x = net.xfer;
    if (!x || x.to !== seat) return;
    backTries = 0;
    clearTimeout(x.timer);
    Object.values(net.conns).forEach((c) => { if (c && c.open) { try { c.send({ t: "newhost", seat: x.to }); } catch (e) {} } });
    setTimeout(() => demoteToClient(x.to), 100);   /* newhost を流したらすぐ降りて、元のホストが同じコードを取れるようにする */
  }
  function abortHandoff() {
    const x = net.xfer;
    if (!x) return;
    clearTimeout(x.timer);
    net.origHost = x.prevOrig; net.xfer = null; net.frozen = false;
    banner(null);
    let s = null; try { s = JSON.parse(x.snap); } catch (e) {}
    resumeTimers(s);
    if (!x.permanent && net.origHost && net.origHost.seat === x.to && backTries < 10) { backTries++; maybeHandBack(x.to); }   // 元のホストへの返却が応答なしで終わった: 少し置いて返却をやり直す（1回失敗しただけで諦めると、元のホストが参加者のまま固定されてタイマーのスキップ等が二度と押せなくなる）
  }
  /** 「ホストを取り戻す」ボタンを出してよいか（最初のホストだった人が、いまホストでないとき） */
  net.canTakeBack = function () { return !net.isHost && !!net.hostConn && !!net.selfSeat && (net.origSeat === net.selfSeat || !!(net.origHost && net.origHost.seat === net.selfSeat)); };
  /** 取り戻しをお願いする（いまのホストが返却処理をやり直す） */
  net.takeBack = function () { if (!net.canTakeBack()) return false; try { net.hostConn.send({ t: "wantback" }); return true; } catch (e) { return false; } };
  /** 元のホストが戻ってきたら、ホストを返す（試合中もロビーも即座に。試合中に観戦席へ戻った場合も試合終了を待たず即座に。作者指示 2026-12-30） */
  function maybeHandBack(seat, delay) {
    const o = net.origHost;
    if (!net.isHost || !o || o.seat !== seat || seat === net.selfSeat || backTimer) return;
    backTimer = setTimeout(() => {
      backTimer = null;
      if (!net.isHost || !net.origHost || net.origHost.seat !== seat || net.xfer) return;
      if (net.handoffTo(seat, false)) return;   // 送れたら引き継ぎの応答待ち（失敗したら abortHandoff 側でやり直す）
      if (backTries < 10) { backTries++; maybeHandBack(seat, 300); }   // 戻った直後は接続が不安定で送れないことがある: 諦めずに少し置いてやり直す
    }, delay || 0);   /* 最初の返却は待たずに即座に。送れなかったときの再試行だけ少し置く */
  }
  /** ロビー表示順（lobbyMsg の players と同じ並び）の人間一覧。transferHost/setSpectateOf/kickPlayer の idx はこの順で解決する（g.players は試合開始時に席順シャッフルされるので、直接引くと1試合目以降は別の人を指してしまう。2026-11-29 作者報告「キックがたまにできない」の根本原因） */
  function lobbyHumans() {
    const g = G(), humans = g.players.filter((p) => !p.isCpu);
    if (g.lobbyOrder) { const rank = new Map(g.lobbyOrder.map((id, i) => [id, i])); humans.sort((a, b) => (rank.has(a.id) ? rank.get(a.id) : 1e9) - (rank.has(b.id) ? rank.get(b.id) : 1e9)); }
    return humans;
  }
  /** ロビーのホスト譲渡ボタンから。idx はロビーの人間の並び（lobbyMsg の players と同じ順） */
  net.transferHost = function (idx) {
    const g = G();
    if (!net.isHost || g.inGame || g.phase !== PH().LOBBY) return;
    const p = lobbyHumans()[idx];
    if (!p || p.id === net.selfSeat || p.off) return;
    net.handoffTo(p.id, true);
  };

  // ---------------------------------------------------------------------
  // 参加者側: 接続・再接続・（後継者なら）ホストの引き継ぎ
  // ---------------------------------------------------------------------
  function tryRegister(code, cb, ms) {
    const p = new Peer(PREFIX + code, peerOpts());
    let done = false;
    const fin = (ok, why) => { if (done) return; done = true; clearTimeout(to); if (!ok) { try { p.destroy(); } catch (e) {} } cb(ok ? p : null, why); };
    const to = setTimeout(() => fin(false, "timeout"), ms || 2500);   /* 引き継ぎ登録の待ちも短く（作者指示 2026-12-30: 即座にホスト移行） */
    p.on("open", () => fin(true));
    p.on("error", (e) => fin(false, e.type));
  }
  // PeerJSのエラー種別を、表示・引き継ぎ判断用の失敗理由に振り分ける（2026-12-07 接続失敗の切り分け表示）
  // "signal" = 仲介サーバー（シグナリング）に届いていない / "ice" = 部屋は見つかったが WebRTC の経路（中継含む）が確立しなかった
  const SIGNAL_ERRS = ["network", "server-error", "socket-error", "socket-closed", "ssl-unavailable", "invalid-id", "invalid-key"];
  const whyOfPeerError = (t) => (t === "peer-unavailable" ? "peer-unavailable" : t === "webrtc" ? "ice" : SIGNAL_ERRS.includes(t) ? "signal" : t || "unknown");
  function dial(o, cb) {
    const peer = new Peer(peerOpts(o.iceKind));
    let done = false, conn = null, sigOk = false;
    const fin = (ok, why) => { if (done) return; done = true; clearTimeout(to); if (!ok) { try { peer.destroy(); } catch (e) {} } cb(ok ? { peer, conn } : null, why); };
    const to = setTimeout(() => fin(false, sigOk ? "ice" : "signal"), o.dialMs || 10000);   // 仲介に届いていないなら signal、届いたのに繋がらないなら経路（ice）側。再接続中は o.dialMs で短くし、試行回数を稼ぐ（候補1対策）
    peer.on("error", (e) => fin(false, whyOfPeerError(e && e.type)));
    peer.on("open", () => {
      sigOk = true;
      conn = peer.connect(PREFIX + o.code, { reliable: true });
      conn.on("error", () => fin(false, "ice"));
      const pc = conn.peerConnection;   // 経路の状態を直接見る: failed になったら中継・経路側の失敗として即座に切り分ける（disconnected のまま回復しない場合は上のタイムアウトが ice になる）
      if (pc) {
        const onIce = () => { if (pc.iceConnectionState === "failed" || pc.connectionState === "failed") fin(false, "ice"); };
        pc.addEventListener("iceconnectionstatechange", onIce);
        pc.addEventListener("connectionstatechange", onIce);
      }
      conn.on("open", () => {
        conn.send({ t: "join", name: o.name, key: net.myKey, resume: o.resume || "", ...ONW.account.me() });
        fin(true);
      });
    });
  }
  /** 接続を始める。retry=true なら、つながるまで（maxMs まで）繰り返す。後継者に選ばれている人は、必要ならここでホストを引き継ぐ */
  function clientStart(o) {
    const gen = net.gen, t0 = Date.now();
    net.rec = o.retry ? { t0 } : null;
    refreshTurn();   // 再接続で新しい接続を張る前に、Cloudflare の資格情報が古ければ取り直しておく
    if (o.retry && !o.dialMs) o.dialMs = 2500;   // 再接続中は接続試行を短く打ち切る: 生きているホストなら数秒で開く。落ちたホストの古い登録が残っている間は毎回フルに待たされ、引き継ぎ試行の回数が予算に負ける（候補1対策 2026-12-08）
    const hosted = (peer, planned) => {
      if (gen !== net.gen) { try { peer.destroy(); } catch (e) {} return; }
      if (!becomeHost(peer, net.snapStr, false, planned)) { try { peer.destroy(); } catch (e) {} setTimeout(loop, 300); }
    };
    let goneSince = 0;   // 「ルームが無い」と返され続けている時間の起点（通信できない・時間切れのときは数えない）
    let failSince = 0;   // 理由を問わず接続に失敗し続けている時間の起点（昇格の判断用）
    let lastWhy = "";   // 直近の接続失敗の理由（予算延長の判定用）
    const loop = () => {
      if (gen !== net.gen) return;
      const el = Date.now() - t0;
      const rank = net.order.indexOf(net.selfSeat), hasSnap = !!net.snapStr, planned = hasSnap && net.snapPlanned;
      // 引き継げる人（スナップショット持ちで順番内）が「応答なしの時間切れ（ice/timeout）」で失敗し続けている間は、落ちたホストの古い登録が残っている可能性が高い: 登録が消えるまで予算を延ばして粘る（候補1対策 2026-12-08）
      const maxMs = o.maxMs + ((lastWhy === "ice" || lastWhy === "timeout") && hasSnap && rank >= 0 ? REC_EXTEND_MS : 0);
      if (o.retry && el > maxMs) return o.onFail("gone");
      if (planned) return tryRegister(o.code, (peer) => (peer ? hosted(peer, true) : setTimeout(loop, 300)), 1000);   // ホスト交代を頼まれた: すぐに新しいホストになる（登録の待ちも短くして試行回数を稼ぐ）
      /* 作者指示 2026-12-30: ホスト移行は即座に行う。後継者は再接続を試して失敗を待ってからではなく、先に同じルームコードの登録を試す。
         元のホストが生きていれば登録は失敗して、そのまま再接続へ進む（短い接続切れで移行しても、すぐ戻れば返却されるので問題ない）。
         後継者同士の競合は登録が取れた1人だけがホストになり、取れなかった人は新しいホストへ再接続する */
      if (o.retry && hasSnap && rank >= 0) {
        return tryRegister(o.code, (peer) => {
          if (gen !== net.gen) { if (peer) { try { peer.destroy(); } catch (e) {} } return; }
          if (peer) return hosted(peer);
          dialHost();
        });
      }
      dialHost();
      function dialHost() { dial(o, (res, why) => {
        if (gen !== net.gen) { if (res) { try { res.peer.destroy(); } catch (e) {} } return; }
        if (res) return adopt(res, o, gen);
        if (!o.retry) return o.onFail(why);
        if (!failSince) failSince = Date.now();
        lastWhy = why || "";
        if (why === "peer-unavailable") { if (!goneSince) goneSince = Date.now(); } else goneSince = 0;
        if (goneSince && Date.now() - goneSince > GONE_GIVEUP_MS && !(hasSnap && rank >= 0)) return o.onFail("gone");   // ホストを引き継げない人は、ルームが無いまま長く「再接続しています…」を出し続けない
        setTimeout(loop, 300);   /* 次の周回ですぐ登録（引き継ぎ）を試し直す */
      }); }
    };
    { const rank0 = net.order.indexOf(net.selfSeat); setTimeout(loop, Math.max(o.delay || 0, o.retry && net.snapStr && rank0 > 0 ? rank0 * 300 : 0)); }   /* 後継者は参加順に300msずつずらして即座に引き継ぐ（全員同時の登録競合を避ける） */
  }
  function adopt(res, o, gen) {
    const { peer, conn } = res;
    try { if (net.peer && net.peer !== peer) net.peer.destroy(); } catch (e) {}
    { const wasHost0 = net.isHost; net.peer = peer; net.hostConn = conn; net.code = o.code; net.isHost = false; net.lastRx = Date.now(); if (wasHost0 && ONW.cpuAi) { try { ONW.cpuAi.unload(); } catch (e) {} } }   // 元ホストが参加者に戻った: AIを手放す（AIが動くのはホストだけ）
    peer.on("error", () => {});
    startClientWatch();
    conn.on("data", (d) => { if (net.hostConn !== conn) return; net.lastRx = Date.now(); onHostData(d); clientRecv(d, o, gen); });   // 古い接続（つなぎ直したあとに残った接続）から届いたものは処理しない
    conn.on("close", () => { if (gen !== net.gen || net.hostConn !== conn) return; onHostLost(); });
  }
  function clientRecv(d, o, gen) {
    if (!d || typeof d !== "object") return;
    if (d.t === "hb") return;
    if (d.t === "welcome") {
      net.rejoinedAt = net.rec ? Date.now() : 0;   // 再接続で戻れた時刻（直後に来るロビーで結果画面を残すため）
      G().error = ""; net.selfSeat = d.seat; net.hostSeat = d.hostSeat; net.order = d.order || []; net.origSeat = d.orig || null; net.rec = null; net.connecting = false;
      banner(null);
      flushActs();   // 再接続中に溜まっていた自分の操作（CO・投票・能力など）を、新しいホストへ送り直す
      rememberRoom();
      startTouch();
      return;
    }
    if (d.t === "succ") { net.order = d.order || []; net.hostSeat = d.hostSeat; if (d.orig) net.origSeat = d.orig; return; }
    if (d.t === "snap") { net.snapStr = d.s; net.snapPlanned = false; net.snapAt = Date.now(); return; }
    if (d.t === "xfer") { net.snapStr = d.s; net.snapPlanned = true; net.snapAt = Date.now(); try { net.hostConn.send({ t: "xfer-ack" }); } catch (e) {} banner("ホストを引き継いでいます…"); return; }
    if (d.t === "newhost") {
      net.order = [d.seat]; banner("ホストを交代しています…", { cancel: true });
      /* 自分への返却が確定した合図: 旧ホストとの接続が切れる検知（最大3秒）を待たず、その場で引き継ぎ登録を始める（試合中も即座に返還。作者指示 2026-12-30） */
      if (d.seat === net.selfSeat && net.snapPlanned && net.hostConn) { const c = net.hostConn; onHostLost(); try { c.close(); } catch (e) {} }
      return;
    }
    if (d.t === "full") { o.onFail("full"); return; }
    if (d.t === "abandon") { banner("ホストが廃村にしました。ルームに戻ります。"); setTimeout(() => banner(null), 3500); return; }
    if (d.t === "kicked") {   // ホストにキックされた: 席の記録も消してトップ画面へ戻る
      const f = net.onFail;
      net.leave({ forget: true });
      if (f) f("ホストによってルームから退出させられました。");
      return;
    }
    if (d.t === "deny") {
      if (d.why === "busy" && o.retry) { try { net.hostConn.close(); } catch (e) {} return; }   // ホスト交代の最中: 少し待ってつなぎ直す
      o.onFail(d.why === "busy" ? "busy" : "deny"); return;
    }
    onMsg(d);
  }
  function onHostLost() {
    const onFail = net.onFail;
    net.hostConn = null;
    stopClientWatch();
    banner("ホストとの接続が切れました。再接続しています…", { cancel: true });
    clientStart({ code: net.code, name: net.myName, resume: net.selfSeat, retry: true, maxMs: REC_MAX_MS, delay: 0, onFail: (why) => recoveryFailed(why, onFail) });
  }
  function recoveryFailed(why, onFail) {
    const f = onFail || net.onFail;
    if (why === "deny") { clearLocalRejoin(net.code, net.selfSeat, net.myKey); if (ONW.account && ONW.account.roomClear) ONW.account.roomClear(net.code, net.selfSeat, net.myKey); }   // 席に戻れない記録は消す
    net.leave();   // 再入室の情報は残す（トップ画面の「ルームに戻る」で再入室できる）
    if (f) f((why === "gone" ? "ルームが見つかりませんでした。すでに終了している可能性があります。" : "ルームとの接続が切れました。") + "部屋が残っていれば、トップ画面の「ルームに戻る」から再参加できます。");
  }
  net.cancelRecovery = function () {
    const f = net.onFail;
    net.leave();
    if (f) f("再接続を中断しました。");
  };
  function startClientWatch() {
    stopClientWatch();
    tkAuth = null; tkAt = 0; tkOff = 0; stallShown = false;
    ltId = setInterval(localTick, 1000);
    watchId = setInterval(() => {
      const c = net.hostConn;
      if (!c || net.isHost) return;
      if (c.open) { try { c.send({ t: "hb" }); } catch (e) {} }
      // スナップショットが20秒以上届いていなければ、ホストへ再送を頼む（引き継ぎの材料が無いままホストが落ちると部屋が守れない。要求は15秒に1回まで）
      if (c.open && Date.now() - (net.snapAt || 0) > 20000 && Date.now() - (net.snapReqAt || 0) > 15000) { net.snapReqAt = Date.now(); try { c.send({ t: "snapreq" }); } catch (e) {} }
      if (Date.now() - (net.lastRx || 0) > HB_DEAD_MS) { try { c.close(); } catch (e) {} }   // ホストから何も届かない → 切れたものとして即座に再接続・引き継ぎへ
    }, 500);
  }
  function stopClientWatch() { clearInterval(watchId); watchId = null; clearInterval(ltId); ltId = null; if (stallShown) { stallShown = false; banner(null); } }
  net.__mig = { clientStart, onHostLost, hostTick, clientRecv, hb: () => ({ HB_MS, HB_DEAD_MS }) };   // テスト用に公開（ホスト移行の即時性の検証）
  /** 再入室の記録（ログイン中のみ）を、ルームにいる間は5分ごとに更新する */
  function startTouch() {
    clearInterval(touchId);
    touchId = setInterval(() => { rememberRoom(); }, 5 * 60 * 1000);
  }

  const failText = (why) => (why === "peer-unavailable" ? "ルームが見つかりません。コードを確認してください。"
    : why === "full" ? "このルームには参加できません（満員または開始済み）。"
    : why === "busy" ? "ホストを交代しているところです。少し待ってからやり直してください。"
    : why === "ice" ? "部屋は見つかりましたが、接続を確立できませんでした。中継サーバーの不調や利用枠切れの可能性があります。時間をおいて、もう一度試してください。"
    : why === "signal" ? "接続サーバーに接続できませんでした。通信環境を確認して、もう一度試してください。"
    : why === "timeout" || why === "conn" ? "ルームに接続できませんでした。"
    : "接続に失敗しました: " + why);

  async function readyForNewRoom(gen) {
    // 接続切れ枠・旧Peer・再入室記録の削除が残っていても、新しい部屋は立てられる（作者指示 2026-12-30）。
    // 記録削除は退出した部屋・席・キーだけに絞ってあるので、遅れて届いても新しい部屋の記録は消さない。
    // 旧Peerの破棄も待たず、bye送信のための遅延破棄に任せる（新しい部屋は別コードなので競合しない）。
    return gen === net.gen;
  }
  net.createRoom = function (name, onError, attempt) {
    if (typeof Peer === "undefined") { onError("接続ライブラリを読み込めませんでした。ページを再読み込みしてください。"); return; }
    attempt = attempt || 0;
    if (!attempt) { net.leave(); net.rejoinInfo = null; net.hostResume = null; }   // 前の接続試行・接続切れ枠が残っていても、新しい部屋作成を止めない
    net.connecting = true;
    net.onFail = onError; net.myName = name; net.myKey = randKey();
    const gen = net.gen;
    readyForNewRoom(gen).then((ok) => {
      if (!ok) return;
      const code = genCode();
      let peer = null, done = false;
      const retryOrFail = (why) => {
        if (done || gen !== net.gen) return;
        done = true; clearTimeout(to);
        try { if (peer) peer.destroy(); } catch (e) {}
        if (attempt < 2) { setTimeout(() => { if (gen === net.gen) net.createRoom(name, onError, attempt + 1); }, 600); return; }
        net.connecting = false; onError(failText(why));
      };
      const to = setTimeout(() => retryOrFail("signal"), 9000);   // 合図サーバーから開通もエラーも返らないまま止まらない
      try { peer = new Peer(PREFIX + code, peerOpts(attempt === 1 ? "metered" : attempt === 2 ? "cf" : undefined)); } catch (e) { retryOrFail("signal"); return; }
      peer.on("open", () => {
        if (done) return;
        if (gen !== net.gen) { done = true; clearTimeout(to); try { peer.destroy(); } catch (e) {} return; }
        done = true; clearTimeout(to); net.connecting = false;
        net.peer = peer; net.isHost = true; net.code = code; net.hostSeat = "host"; net.selfSeat = "host";
        net.keys = { host: net.myKey }; net.meta = { host: ONW.account.me() }; net.origHost = { seat: "host", key: net.myKey };
        const g = G(), saved = ONW.settings.load(); g.error = "";
        if (saved) ONW.settings.apply(g, saved);            // 前回のルールを復元
        try { g.debugOn = localStorage.getItem("onw.debugOn.v1") === "1" && !!(ONW.debug && ONW.debug.allowed()); } catch (e) {}   // デバッグモードのON/OFFも前回のまま
        try { g.bubbleChat = localStorage.getItem("onw.bubbleChat.v1") !== "0"; } catch (e) {}   // 吹き出しチャット: 保存済みのON/OFFはそのまま尊重し、未保存ならデフォルトON
        Object.assign(g, { players: [{ id: "host", name, isCpu: false, status: "host" }], inGame: false, spectators: [], specNames: {}, phase: PH().LOBBY });
        fitVillage();
        startHosting(peer);
        rememberRoom();
        broadcastLobby(); pushOrder();
      });
      peer.on("error", (e) => {
        if (net.peer === peer) return;                      // 開いたあとのエラーは startHosting 側で扱う
        retryOrFail(e && e.type === "unavailable-id" ? "unavailable-id" : whyOfPeerError(e && e.type));
      });
    });
  };
  net.joinRoom = function (code, name, onError) {
    if (net.connecting) return;
    if (typeof Peer === "undefined") { onError("接続ライブラリを読み込めませんでした。ページを再読み込みしてください。"); return; }
    net.leave();
    code = code.trim().toUpperCase();
    net.connecting = true;
    net.onFail = onError; net.myName = name; net.myKey = randKey(); net.code = code;
    const gen = net.gen;
    readyForNewRoom(gen).then((ok) => {
      if (!ok) return;
      const watchdog = setTimeout(() => {   // 接続は開いたのに welcome が返らないまま止まらない
        if (gen !== net.gen || !net.connecting) return;
        net.leave(); onError(failText("timeout"));
      }, 45000);
      const clearWatchdog = () => clearTimeout(watchdog);
      const joinFail = (why) => {
        clearWatchdog();
        const snap = loadLocalSnap();   // この端末がそのルームのホストだった記録が残っていれば、参加ではなくホスト復元へ案内する（作者報告 2026-11-29「部屋コードを打っても見つからない・戻るボタンも出ない」対策）
        net.leave();
        if (why === "peer-unavailable" && snapResumable(snap) && snap.code === code) { net.hostResume = { code: snap.code, at: snap.at }; onError("ルームが見つかりませんでした。この端末にはこのルームのホスト記録が残っています。下の「前回のルームを再開」から、ホストとして復帰できます。"); return; }   // ホスト記録の案内は「部屋が無い」場合だけ（経路・接続サーバー側の失敗では部屋はあるので出さない。2026-12-07）
        onError(failText(why));
      };
      let joinAttempt = 0;
      const tryJoin = () => {
        if (gen !== net.gen || !net.connecting) return;
        const iceKind = joinAttempt === 1 ? "metered" : joinAttempt === 2 ? "cf" : undefined;
        clientStart({ code, name, resume: "", retry: false, iceKind, onFail: (why) => {
          // パソコンだけ経路・中継で失敗する形があるので、入室は中継を替えて最大3回まで試す（部屋が無い・満員・拒否は繰り返さない）
          if ((why === "signal" || why === "ice" || why === "timeout" || why === "conn") && joinAttempt < 2 && gen === net.gen && net.connecting) {
            joinAttempt++;
            setTimeout(tryJoin, 700);
            return;
          }
          joinFail(why);
        } });
      };
      tryJoin();
      const iv = setInterval(() => { if (gen !== net.gen || !net.connecting) { clearInterval(iv); clearWatchdog(); } }, 500);
    });
  };
  /** トップ画面の「ルームに戻る」: 記録しておいた席とキーで同じ席に再参加する（自分で抜けた場合も含む） */
  net.rejoin = function (onError) {
    const row = net.rejoinInfo;
    if (!row || net.peer || net.rec || net.connecting) return;
    net.leave();
    const name = row.name || (ONW.account && ONW.account.displayName) || "名無し";
    net.onFail = onError; net.myName = name; net.myKey = row.key; net.selfSeat = row.seat; net.code = row.code;
    banner(`ルーム ${row.code} に再入室しています…`, { cancel: true });
    clientStart({ code: row.code, name, resume: row.seat, retry: true, maxMs: 30000, onFail: () => {
      const snap = loadLocalSnap();   // 1人開始の試合で自分がホストだった部屋なら、参加者として入れなくてもホスト復元で試合へ戻る（ロビーに戻さない）
      if (snapResumable(snap) && snap.code === row.code) { net.rejoinInfo = null; net.leave(); net.hostResume = { code: snap.code, at: snap.at }; net.resumeHost(onError); return; }
      clearLocalRejoin(row.code, row.seat, row.key);
      if (ONW.account && ONW.account.roomClear) ONW.account.roomClear(row.code, row.seat, row.key);
      net.rejoinInfo = null; net.leave();
      onError("ルームが見つかりませんでした。すでに終了している可能性があります。");
    } });
  };
  /* タイトル画面の再参加表示は、部屋が今あると確かめられたときだけ出す（作者指示 2026-12-30:
     自分で抜けた時も部屋がある場合は再参加。ただしそのコードの部屋が無い場合は絶対に出さず、リアルタイムで認識する。
     「ルームに戻る」が出ている間に部屋がなくなった場合も、押す前に即座に消す）。
     確認用の接続を張ったままホストへ短い間隔で問い合わせ、応答が途切れた・接続が切れた瞬間に表示を消す。
     ホスト交代の最中（一時的にコードが無い）でも表示は消し、部屋が戻ってきたらまた出す。
     表示が変わったときだけ再描画する（名前・コード入力を消さないため） */
  function setRejoinShown(row) {
    const cur = net.rejoinInfo;
    const same = (!cur && !row) || (cur && row && cur.code === row.code && cur.seat === row.seat && cur.key === row.key);
    net.rejoinInfo = row;
    if (!same && G().phase === PH().TITLE) rerender();
  }
  net.checkRejoin = async function () {
    const seq = ++checkSeq;
    clearTimeout(rejoinWatchId); rejoinWatchId = null;
    stopRoomProbe();
    net.checkLocalHost();   // ログインしていなくても、この端末で自分がホストだったルームがあれば「再開」を出す
    const A = ONW.account;
    const stale = () => seq !== checkSeq || net.peer || net.rec || net.connecting;
    if (stale()) return;
    setRejoinShown(null);   // 調べ終わるまでは出さない（前回調べた結果を残さない）
    try { if (net.forgetP) await net.forgetP; } catch (e) {}
    if (stale()) return;
    net.forgetP = null;
    // 候補は端末内の記録とアカウントの記録のうち新しい方（ゲスト・自分で抜けた場合は端末内だけにある）
    let cand = loadLocalRejoin();
    if (A && A.activeUser && A.activeUser() && A.roomLoad) {
      let row = null;
      try { row = await A.roomLoad(); } catch (e) {}
      if (stale()) return;
      if (row) {
        const accAt = new Date(row.updated_at).getTime() || 0;
        if (!cand || accAt >= (cand.at || 0)) cand = { code: row.room_code, seat: row.seat_id, key: row.resume_key, name: (A.displayName || ""), at: accAt };
      }
    }
    if (stale()) return;
    net.rejoinCandidate = cand;   // 確認中はホスト再開の表示も止める（部屋があるのに作り直し案内が出ないように）
    if (!cand) { if (G().phase === PH().TITLE) rerender(); return; }
    let goneSince = 0;
    const schedule = (ms) => {
      if (stale() || G().phase !== PH().TITLE) return;
      clearTimeout(rejoinWatchId);
      rejoinWatchId = setTimeout(connectProbe, ms);
    };
    const connectProbe = () => {
      const delayMs = (net.rejoinDelayUntil || 0) - Date.now();
      if (delayMs > 0) { schedule(delayMs); return; }
      if (stale() || G().phase !== PH().TITLE) return;
      stopRoomProbe();
      let peer = null, conn = null, timer = null, opened = false, ackSeen = false, lastAck = 0, done = false;
      const cleanup = () => {
        clearTimeout(openTo);
        clearInterval(timer); if (probeTimer === timer) probeTimer = null;
        if (probeConn === conn) probeConn = null;
        if (probePeer === peer) probePeer = null;
        try { if (conn) conn.close(); } catch (e) {}
        try { if (peer) peer.destroy(); } catch (e) {}
      };
      const finish = async (kind) => {
        if (done) return; done = true;
        cleanup();
        if (stale() || G().phase !== PH().TITLE) return;
        setRejoinShown(null);   // 部屋が無い・確かめられない間は絶対に出さない（出ていた場合もその場で消す）
        if (kind === "gone") {
          const snap0 = loadLocalSnap();   /* 一人（CPUのみ）の試合中ホストは引き継ぐ人がいないので、猶予を待たず「前回のルームを再開」へ切り替える */
          if (snapResumable(snap0) && snap0.code === cand.code) {
            clearLocalRejoin(cand.code, cand.seat, cand.key);
            if (A && A.roomClear) { try { await A.roomClear(cand.code, cand.seat, cand.key); } catch (e) {} }
            if (stale()) return;
            net.rejoinCandidate = null;
            net.checkLocalHost();
            if (G().phase === PH().TITLE) rerender();
            return;
          }
          if (!goneSince) goneSince = Date.now();
          if (Date.now() - goneSince >= 6000) {   // ホスト交代の猶予を過ぎても無ければ、記録ごと消す
            clearLocalRejoin(cand.code, cand.seat, cand.key);
            if (A && A.roomClear) { try { await A.roomClear(cand.code, cand.seat, cand.key); } catch (e) {} }
            if (stale()) return;
            net.rejoinCandidate = null;
            net.checkLocalHost();
            if (G().phase === PH().TITLE) rerender();
            return;
          }
          schedule(300);
        } else {
          goneSince = 0;
          schedule(opened ? 300 : 1000);
        }
      };
      const openTo = setTimeout(() => finish("unknown"), 4000);   // 接続が開かなければ出さずにやり直す
      try {
        peer = new Peer(peerOpts()); probePeer = peer;
        peer.on("error", (e) => finish(e && e.type === "peer-unavailable" ? "gone" : "unknown"));
        peer.on("disconnected", () => { if (!opened) finish("unknown"); });   // 接続済みなら応答の有無で判断する
        peer.on("close", () => finish("unknown"));
        peer.on("open", () => {
          if (done) return;
          if (stale() || G().phase !== PH().TITLE) { done = true; cleanup(); return; }
          conn = peer.connect(PREFIX + cand.code, { reliable: true }); probeConn = conn;
          conn.on("data", (d) => {
            if (!d || d.t !== "roomprobe-ack" || done) return;
            ackSeen = true; lastAck = Date.now(); goneSince = 0;
            if (stale() || G().phase !== PH().TITLE) return;
            saveLocalRejoin(cand.code, cand.seat, cand.key, cand.name);
            setRejoinShown(cand);
          });
          conn.on("open", () => {
            if (done) return;
            opened = true; lastAck = Date.now(); goneSince = 0;
            clearTimeout(openTo);
            saveLocalRejoin(cand.code, cand.seat, cand.key, cand.name);   // 生存を確認できた記録は端末内にも残す
            setRejoinShown(cand);
            const ping = () => { try { conn.send({ t: "roomprobe" }); } catch (e) { finish("unknown"); } };
            ping();
            timer = probeTimer = setInterval(() => {
              if (done) return;
              if (stale() || G().phase !== PH().TITLE) { done = true; cleanup(); return; }
              if (ackSeen && Date.now() - lastAck > 1000) { finish("unknown"); return; }   // ホストの応答が途切れたら即座に消す
              ping();
            }, 250);
          });
          conn.on("close", () => finish("unknown"));   // 部屋側の接続が切れたら即座に消す
          conn.on("error", () => finish("unknown"));
        });
      } catch (e) { finish("unknown"); }
    };
    connectProbe();
  };
  if (ONW.account && ONW.account.onChange) ONW.account.onChange(() => net.checkRejoin());
  // 画面に戻ってきた瞬間も部屋の有無を確かめ直す（古い表示のまま「ルームに戻る」を出さない）
  const recheckOnShow = () => { if (!document.hidden && G().phase === PH().TITLE && !net.peer && !net.rec && !net.connecting) net.checkRejoin(); };
  document.addEventListener("visibilitychange", recheckOnShow);
  window.addEventListener("focus", recheckOnShow);


  net.changeRole = function (role, delta) {
    if (!net.isHost) return;
    const c = G().roleCounts;
    c[role] = Math.max(0, Math.min(role === "proxy_agent" ? 1 : 10, (c[role] || 0) + delta));   // エージェントは1人まで（作者指示 2026-12-12）
    persist(); broadcastLobby();
  };

  /** アサイン設定（ホストのみ。js/assign.js）: ON/OFF・陣営の最少/最大人数（which 0=最少 1=最大）・役職のk枚目(0始まり)の出る確率 */
  net.toggleAssign = function () {
    if (!net.isHost) return;
    G().assignOn = !G().assignOn;
    persist(); broadcastLobby();
  };
  net.changeAssign = function (team, which, delta) {
    if (!net.isHost) return;
    ONW.assign.step(G(), team, which, delta);
    persist(); broadcastLobby();
  };
  /** 重複役職（酔っ払い・恋人）の、k枠目(①②…)の確率を動かす（ホストのみ。アサイン設定のON/OFFに関係なく使える） */
  net.changeDupChance = function (kind, k, delta) {
    if (!net.isHost) return;
    const g = G(), n = kind === "drunk" ? g.drunkCount : kind === "lover" ? g.loverCount : kind === "amnesia" ? g.amnesiaCount : kind === "chemical" ? g.chemicalCount : 0;
    if (!((n || 0) > k)) return;
    ONW.assign.stepDupChance(g, kind, k, delta);
    persist(); broadcastLobby();
  };
  net.changeAssignChance = function (role, k, delta) {
    if (!net.isHost || !((G().roleCounts[role] || 0) > k)) return;
    ONW.assign.stepChance(G(), role, k, delta);
    persist(); broadcastLobby();
  };

  /** 墓地枚数・CPU人数の増減（ホストのみ） */
  net.changeSetting = function (key, delta) {
    if (!net.isHost || !["graveCount", "seerGraveCount", "fakeSeerGraveCount", "madSeerGraveCount", "mayorVoteCount", "madMayorVoteCount", "cpuCount", "villageSize", "drunkCount", "drunkChance", "loverCount", "loverChance", "amnesiaCount", "amnesiaChance", "chemicalCount", "chemicalChance"].includes(key)) return;
    const g = G();
    if (key === "villageSize") { if (g.gameMode === "ww") g.villageSize = Math.max(5, Math.min(15, (g.villageSize ?? 9) + delta)); else g.villageSize = Math.max(3, Math.min(10, (g.villageSize ?? 4) + delta)); fitVillage(); }
    else if (key === "cpuCount") { if (delta > 0 && occupied(g) >= g.villageSize) return; g.cpuCount = Math.max(0, Math.min(g.gameMode === "ww" ? 14 : 10, (g.cpuCount ?? 0) + delta)); }
    else if (key === "mayorVoteCount") g.mayorVoteCount = Math.max(2, Math.min(10, (g.mayorVoteCount ?? 2) + delta));   // メイヤーの投票数: 本家と同じ2〜10票
    else if (key === "madMayorVoteCount") g.madMayorVoteCount = Math.max(2, Math.min(10, (g.madMayorVoteCount ?? 2) + delta));   // 狂ったメイヤーの投票数: 本家と同じ2〜10票（メイヤーとは別の設定）
    else if (key === "drunkChance") g.drunkChance = Math.max(0, Math.min(100, (g.drunkChance ?? 100) + delta));
    else if (key === "drunkCount") g.drunkCount = Math.max(0, Math.min(g.villageSize || 10, (g.drunkCount || 0) + delta));
    else if (key === "loverChance") g.loverChance = Math.max(0, Math.min(100, (g.loverChance ?? 100) + delta));
    else if (key === "loverCount") g.loverCount = Math.max(0, Math.min(5, Math.floor((g.villageSize || 4) / 2), (g.loverCount || 0) + delta));   // 2人1組なので、村の人数の半分まで（最大5組）
    else if (key === "amnesiaChance") g.amnesiaChance = Math.max(0, Math.min(100, (g.amnesiaChance ?? 100) + delta));
    else if (key === "amnesiaCount") g.amnesiaCount = Math.max(0, Math.min(g.villageSize || 10, (g.amnesiaCount || 0) + delta));
    else if (key === "chemicalChance") g.chemicalChance = Math.max(0, Math.min(100, (g.chemicalChance ?? 100) + delta));
    else if (key === "chemicalCount") g.chemicalCount = Math.max(0, Math.min(g.villageSize || 10, (g.chemicalCount || 0) + delta));
    else g[key] = Math.max(0, Math.min(10, (g[key] ?? 2) + delta));
    persist(); broadcastLobby();
  };

  const TIMER_LIMITS = { deal: [0, 600], settle: [1, 60] };   // タイマー設定の下限・上限(秒)
  net.changeTimer = function (key, delta) {
    if (!net.isHost || G().timers[key] === undefined) return;
    const t = G().timers, lim = TIMER_LIMITS[key] || [5, 600];   // 役職配布は0秒まで・待機時間は1〜60秒（ほかは5〜600秒）
    t[key] = Math.max(lim[0], Math.min(lim[1], t[key] + delta));
    persist(); broadcastLobby();
  };

  // ---- マイルール（プリセット）----
  net.savePreset = function () {
    const g = G();
    if (!net.isHost) return;
    const name = (g.presetName || "").trim().slice(0, 20) || `マイルール${ONW.settings.listPresets().length + 1}`;
    ONW.settings.addPreset(name, g);
    g.presetName = "";
    rerender();
  };
  net.loadPreset = function (i) {
    const p = ONW.settings.listPresets()[i];
    if (!net.isHost || !p) return;
    ONW.settings.apply(G(), p.rules);
    pendingPresetNotice = String(p.name || "").slice(0, 20);
    persist(); broadcastLobby();
  };
  /** 保存済みルールを、今のルールで更新する */
  net.updatePreset = function (i) {
    const g = G(), p = ONW.settings.listPresets()[i];
    if (!net.isHost || !p) return;
    if (!confirm(`「${p.name}」を今のルールで上書きしますか？`)) return;
    ONW.settings.updatePreset(i, g);
    g.codeMsg = `「${p.name}」を今のルールで更新しました。`;
    rerender();
  };
  /** 名前変更: 入力欄を開く／確定／やめる */
  net.startRename = function (i) {
    const g = G(), p = ONW.settings.listPresets()[i];
    if (!net.isHost || !p) return;
    g.renameIdx = i; g.renameText = p.name; rerender();
  };
  net.cancelRename = function () { const g = G(); g.renameIdx = null; g.renameText = ""; rerender(); };
  net.commitRename = function () {
    const g = G(), i = g.renameIdx;
    if (!net.isHost || i == null) return;
    const ok = ONW.settings.renamePreset(i, g.renameText);
    g.codeMsg = ok ? "名前を変更しました。" : "名前を変更できませんでした（空、または同じ名前があります）。";
    if (ok) { g.renameIdx = null; g.renameText = ""; }
    rerender();
  };
  /** 保存済みルールのルールコードを、そのままクリップボードへコピーする */
  net.copyPresetCode = function (i) {
    const g = G(), p = ONW.settings.listPresets()[i];
    if (!p) return;
    const code = ONW.settings.encode(p.rules);
    const fail = () => { g.codeText = code; g.codeMsg = "コピーできませんでした。下の欄を長押ししてコピーしてください。"; rerender(); };
    const ok = () => { g.codeMsg = `「${p.name}」のルールコードをコピーしました。`; rerender(); };
    try { navigator.clipboard.writeText(code).then(ok, fail); } catch (e) { fail(); }
  };
  // ---- ルールコード ----
  net.showCode = function (i) {
    const g = G();
    const rules = i == null ? ONW.settings.snapshot(g) : (ONW.settings.listPresets()[i] || {}).rules;
    if (!rules) return;
    g.codeText = ONW.settings.encode(rules); g.codeMsg = "";
    rerender();
  };
  net.copyCode = function () {
    const g = G();
    const done = (m) => { g.codeMsg = m; rerender(); };
    try { navigator.clipboard.writeText(g.codeText).then(() => done("コピーしました。"), () => done("コピーできませんでした。入力欄を長押ししてコピーしてください。")); }
    catch (e) { done("コピーできませんでした。入力欄を長押ししてコピーしてください。"); }
  };
  net.importCode = function () {
    const g = G();
    if (!net.isHost) return;
    const rules = ONW.settings.decode(g.importText);
    if (!rules) { g.codeMsg = "ルールコードが正しくありません。"; rerender(); return; }
    ONW.settings.apply(g, rules);
    persist();
    g.importText = ""; g.codeMsg = "ルールコードを読み込みました。";
    broadcastLobby();
  };
  net.deletePreset = function (i) { if (net.isHost) { ONW.settings.removePreset(i); rerender(); } };

  // ---- 準備完了 / ルームに戻る ----
  net.setReady = function (v) { if (!net.isHost && net.hostConn) net.hostConn.send({ t: "ready", v }); };
  net.returnToRoom = function () {
    const g = G();
    if (net.isHost && ONW.matchLog) ONW.matchLog.record("match.returnToRoom", { phase: g.phase, abandoned: !!g.abandoned, resultAbandoned: !!(g.resultObj && g.resultObj.abandoned) });
    g.abandoned = false;
    if (!net.isHost) { net.hostConn && net.hostConn.send({ t: "return" }); return; }
    clearTimers();
    g.inGame = false;
    const here = (p) => p.id === HS() || !!(net.conns[p.id] && net.conns[p.id].open);
    g.players = g.players.filter((p) => {
      if (p.isCpu) return false;
      if (here(p)) return true;
      // 結果画面のあいだに接続が切れた人（別アプリを開いている・電波が弱いなど）: すぐには消さず、少し待つ。戻ってきたら元の席のままロビーに入れる。
      // 自分から抜けた人は席のキーが消えているので、これまでどおり外す
      if (!net.keys[p.id]) return false;
      p.off = true; scheduleDrop(p.id, 120000);   // 結果画面で切れた人の枠は120秒で消す
      return true;
    });
    g.players.forEach((p) => { if (p.id === HS()) p.status = "host"; if (here(p)) delete p.off; });
    const hs = (g.specRoster || []).find((x) => x.id === HS());
    if (hs && !g.players.some((p) => p.id === HS())) g.players.unshift({ id: HS(), name: hs.name, isCpu: false, status: "host", spectate: true });   // 観戦していたホストをルームへ戻す
    // 観戦していた人は、試合が終わっても観戦のまま戻す（結果を見終わるまでは「結果確認中」）。ロビーで観戦ONだった人だけでなく、試合の途中から観戦に入った人も同じ（作者指示 2026-12-06: 試合終わったら観戦解除されるのはやめる）。前は specRoster（開始時の観戦者）だけが対象で、途中参加の観戦者は観戦が外れてプレイヤーとしてロビーに入ってしまっていた
    [...(g.spectators || [])].filter((id) => id !== HS()).forEach((id) => {
      if (g.players.some((p) => p.id === id)) { g.spectators = g.spectators.filter((x) => x !== id); return; }
      const name = ((g.specRoster || []).find((x) => x.id === id) || {}).name || g.specNames[id] || "名無し";
      const open = !!(net.conns[id] && net.conns[id].open);
      if (!open && !net.keys[id]) { g.spectators = g.spectators.filter((x) => x !== id); return; }   // 自分から抜けた観戦者は戻さない（プレイヤー側と同じ扱い）
      g.spectators = g.spectators.filter((x) => x !== id);
      const np = { id, name, isCpu: false, status: "result", spectate: true };
      if (!open) { np.off = true; scheduleDrop(id, 120000); }   // 結果画面のあいだに切れた観戦者の枠も120秒で消す
      g.players.push(np);
    });
    g.hostSpec = false;
    g.phase = PH().LOBBY; g.remain = null;
    broadcastLobby(); pushOrder();
    if (net.origHost) maybeHandBack(net.origHost.seat);   // 試合が終わった: 元のホストが戻っていれば、ホストを返す
  };

  /** 廃村（ホストのみ）: 試合を打ち切り、ロビーへは戻さず、「廃村」の最終結果へ直接飛ぶ（勝者も敗者もいない・戦績は残さない）。
   *  投票なし（追放なし）の結果を作り、finalizeResult が「廃村」に書き換える（g.abandoned）。うまく作れなかったときだけ、従来どおりルームへ戻す */
  net.abandonGame = function () {
    const g = G();
    if (g.gameMode === "ww") { net.abandonToLobby(); return; }   // 人狼モードの廃村は、結果を作らずロビーへ戻す
    if (!net.isHost || net.frozen || net.xfer || !g.inGame || g.phase === PH().ONLINE_RESULT || g.phase === PH().LOBBY) return;
    if (ONW.matchLog) ONW.matchLog.record("match.abandon", { phase: g.phase });
    try {
      clearTimers(); stopTimer(); g.remain = null;
      Object.keys(askDrop).forEach((k) => { clearTimeout(askDrop[k]); delete askDrop[k]; });
      sendAll({ t: "strawwait", on: false });
      g.abandoned = true;
      g.votes = {}; g.strawAsk = {}; g.detAsk = {}; g.ghostAsk = {}; sendAll({ t: "detwait", on: false }); sendAll({ t: "ghostwait", on: false });
      ONW.vote.resolveElimination(g);   // 誰にも投票していない → 誰も追放されない
      g.catPicks = {}; g.tigerPicks = {}; g.catSources = {}; g.catBitePick = {}; g.catInfo = {}; g.cursedWolfIds = []; g.strawTargets = {}; g.hunterTargets = {}; g.hunterChain = {}; g.necromancerWraithIds = []; g.necromancerWraithIsMimic = {}; g.necromancerWraithFrom = {}; g.necromancerApplied = false; g.counselorTarget = {}; g.counselorLog = []; g.counselorConverted = {}; g.counselorForced = []; g.counselorMisplaced = []; g.psychologistResult = {}; g.psychologistLog = []; g.renUseCount = {}; g.renActionLog = {}; g.renUsedOnMoses = {}; g.assassinTargets = {}; g.assassinList = []; g.bountyTargets = {}; g.bountyList = [];
      for (let i = 0; i < 10; i++) { const need = ONW.vote.strawNeed(g); if (!need) break; need.forEach((n) => autoPick(n.kind, n.id, n.cands)); }   // 選択待ちが出たら、待たずに自動で決める
      g.strawAsk = {};
      finalizeResult();
    } catch (e) {
      if (ONW.matchLog) ONW.matchLog.record("match.abandon.error", { error: e });
      g.abandoned = false;
      const m = { t: "abandon" };
      sendAll(m); sendSpec(m);
      g.players.forEach((p) => { if (!p.isCpu && p.id !== HS()) p.status = "waiting"; });   // 「試合中」のままロビーに戻らないように
      net.returnToRoom();
    }
  };

  /** ロビーに戻る（ホストのみ）: 試合を打ち切り、結果発表を出さずに全員をすぐロビーへ戻す（勝者も敗者もなし・戦績は残さない） */
  net.abandonToLobby = function () {
    const g = G();
    if (!net.isHost || net.frozen || net.xfer || !g.inGame || g.phase === PH().ONLINE_RESULT || g.phase === PH().LOBBY) return;
    if (ONW.matchLog) ONW.matchLog.record("match.abandonToLobby", { phase: g.phase });
    clearTimers(); stopTimer(); g.remain = null;
    Object.keys(askDrop).forEach((k) => { clearTimeout(askDrop[k]); delete askDrop[k]; });
    sendAll({ t: "strawwait", on: false });
    g.strawAsk = {}; g.detAsk = {}; g.ghostAsk = {}; g.strawWait = null; g.detWait = false; g.ghostWait = false; sendAll({ t: "detwait", on: false }); sendAll({ t: "ghostwait", on: false });
    if (ONW.detective && ONW.detective.closeAsk) ONW.detective.closeAsk();
    if (ONW.detectiveGhost && ONW.detectiveGhost.closeAsk) ONW.detectiveGhost.closeAsk();
    g.abandoned = false;
    const m = { t: "abandon" };
    sendAll(m); sendSpec(m);
    g.players.forEach((p) => { if (!p.isCpu && p.id !== HS()) p.status = "waiting"; });   // 「試合中」のままロビーに戻らないように
    net.returnToRoom();
  };

  /** ゲームモードの切り替え（ルーム設定）: "onw"=ワンナイト人狼 / "ww"=人狼モード。人数設定・タイマー設定はモードごとに保存されるので、今のモードの値をしまってから、切り替え先のモードで最後に使った値を復元する */
  net.toggleGameMode = function () {
    if (!net.isHost) return;
    if (ONW.WW_LOCKED) return;   // 人狼モードへの切替を隠している間は切り替えない（設定メニューにも出していない）
    const g = G();
    ONW.settings.stashMode(g);
    g.gameMode = g.gameMode === "ww" ? "onw" : "ww";
    ONW.settings.restoreMode(g);
    persist(); broadcastLobby();
  };
  /** 人狼モードの ON/OFF 設定（ルーム設定） */
  net.toggleWw = function (key) {
    if (!net.isHost || !["wwComm", "wwSelfBite", "wwNoBite", "wwRepeatGuard", "wwRunoff", "wwRunoffSpeech", "wwVoteReveal", "wwVoteReason"].includes(key)) return;
    G()[key] = !G()[key];
    persist(); broadcastLobby();
  };
  /** 人狼モードの択一設定を順送りで切り替える（初日占い・弁明方式・同数リミット到達時の処理） */
  net.cycleWw = function (key) {
    if (!net.isHost) return;
    const g = G(), cycles = { wwFirstDivine: ["none", "normal", "random"], wwDefenseStyle: ["solo", "all"], wwTieAction: ["none", "random"], wwVoteStyle: ["simul", "handFree", "handOrder", "maxTournament"] };
    const list = cycles[key]; if (!list) return;
    g[key] = list[(list.indexOf(g[key]) + 1) % list.length];
    persist(); broadcastLobby();
  };
  /** 人狼モードの同数リミット（1〜5回） */
  net.changeWwTieLimit = function (delta) {
    if (!net.isHost) return;
    const g = G();
    g.wwTieLimit = Math.max(1, Math.min(5, (g.wwTieLimit || 2) + delta));
    persist(); broadcastLobby();
  };

  /** 中継サーバーの切り替え（ルーム設定）: "cf"=Cloudflare（推奨） / "metered"=Metered。切り替えは、新しく張る接続と再接続から効く（つながっている接続はそのまま） */
  net.toggleTurnRelay = function () {
    if (!net.isHost) return;
    const g = G();
    g.turnRelay = g.turnRelay === "metered" ? "cf" : "metered";
    if (g.turnRelay === "cf") refreshTurn();
    persist(); broadcastLobby();
  };

  /** 変化公開・配役した役職の変化公開表示・勝利の乗っ取り演出・煙幕の狂人の詳細設定（能力対象名隠し / 投票対象名隠し）の ON・OFF */
  net.toggleOpt = function (key) {
    if (!net.isHost || !["revealTransforms", "revealManualRoles", "winLadderFx", "bubbleChat", "actionDoneBtn", "smokeHideAbility", "smokeHideVote"].includes(key)) return;
    G()[key] = !G()[key];
    if (key === "bubbleChat") { try { localStorage.setItem("onw.bubbleChat.v1", G()[key] ? "1" : "0"); } catch (e) {} }   // 吹き出しチャット: ホストの端末に覚えておき、次にルームを作ったときも前回のまま
    persist(); broadcastLobby();
  };

  /**
   * CPU AI議論(β版)は作者指示（2026-11-26）で設定から廃止し、設定UIの項目も削除済み（js/ui.js）。
   * 内部実装（js/cpu-ai.js・発言ゲート）は残すが、ON にはできない: この切替も OFF に戻すだけにし、
   * 読み込み経路（ロビー受信の d.cai / ONW.cpuAi.sanitize）でも常に OFF へ強制する。
   */
  net.toggleCpuAi = async function () {
    if (!net.isHost) return;
    const g = G();
    if (g.cpuAi) { g.cpuAi = false; persist(); broadcastLobby(); rerender(); }
  };
  net.cancelCpuAi = function () { if (net.isHost && ONW.cpuAi) ONW.cpuAi.cancel(); };

  /** 変化先の有無設定: 「変化役:変化先」ごとの ON・OFF */
  net.toggleTarget = function (base, target) {
    if (!net.isHost) return;
    const okTarget = (ONW.TRANSFORM_GROUPS[base] || []).includes(target) || (base === "lucky_block" && ONW.luckyBlock && ONW.luckyBlock.candidates().includes(target));   // ラッキーブロック候補は独自プール
    if (!okTarget) return;
    const g = G(), key = `${base}:${target}`, off = g.transformOff || [];
    g.transformOff = off.includes(key) ? off.filter((k) => k !== key) : [...off, key];
    persist(); broadcastLobby();
  };

  /** 変化率の方式切替: 新方式（%）／旧方式（-9〜+9の重み）。設定値は方式ごとに別々に残る（作者指示 2026-12-27） */
  net.setTfWeightMode = function (mode) {
    if (!net.isHost || (mode !== "new" && mode !== "old")) return;
    const g = G();
    if (g.transformWeightMode === mode) return;
    g.transformWeightMode = mode;
    persist(); broadcastLobby(); if (ONW.ui) { ONW.ui.refreshRoleMenu(); ONW.ui.refreshRoleSet(); }   // 一覧・詳細設定の表示もその場で切り替える
  };

  /** 変化率をデフォルトに戻す: 新方式・旧方式の確率調整を両方消す（内部に残った旧方式の値も消える。ON/OFFと最大人数はそのまま。作者指示 2026-12-27） */
  net.resetTfWeights = function () {
    if (!net.isHost) return;
    const g = G();
    if (!Object.keys(g.transformWeights || {}).length && !Object.keys(g.transformWeightsOld || {}).length) return;
    if (!confirm("変化候補の確率をデフォルトに戻しますか？\n新方式・旧方式の調整が両方消えます（ON/OFFと最大人数はそのままです）。")) return;
    g.transformWeights = {}; g.transformWeightsOld = {};
    persist(); broadcastLobby(); if (ONW.ui) { ONW.ui.refreshRoleMenu(); ONW.ui.refreshRoleSet(); }
  };

  /** 変化先の確率調整（光の使徒・闇の化身・銀色の影だけ）: 今の方式の調整値を ±1（新方式0〜10＝0〜100%・既定8／旧方式-9〜+9・既定0。既定に戻ったら差分から消す） */
  net.changeTfWeight = function (base, target, delta) {
    if (!net.isHost || !ONW.roles || !ONW.roles.TF_WEIGHT_BASES.includes(base)) return;
    if (!(ONW.TRANSFORM_GROUPS[base] || []).includes(target)) return;
    const g = G(), key = `${base}:${target}`, step = delta < 0 ? -1 : 1;
    if (ONW.roles.tfMode(g) === "old") {
      const next = Math.max(-9, Math.min(9, ONW.roles.tfOldAdj(g, base, target) + step));
      g.transformWeightsOld = { ...(g.transformWeightsOld || {}) };
      if (next === 0) delete g.transformWeightsOld[key]; else g.transformWeightsOld[key] = next;
    } else {
      const next = Math.max(0, Math.min(10, ONW.roles.tfAdj(g, base, target) + step));
      g.transformWeights = { ...(g.transformWeights || {}) };
      if (next === ONW.roles.TF_DEFAULT_ADJ) delete g.transformWeights[key]; else g.transformWeights[key] = next;
    }
    persist(); broadcastLobby();
  };

  /** 変化候補ごとの最大人数（光の使徒・闇の化身・銀色の影だけ）: x1〜x10〜x∞（上限なし）を行き来する。既定（x1、名探偵・双子・共有者はx2）に戻ったら差分から消し、明示した上限なしは0で持つ */
  net.changeTfMax = function (base, target, delta) {
    if (!net.isHost || !ONW.roles || !ONW.roles.TF_WEIGHT_BASES.includes(base)) return;
    if (!(ONW.TRANSFORM_GROUPS[base] || []).includes(target)) return;
    const g = G(), key = `${base}:${target}`, steps = ONW.roles.TF_MAX_STEPS;
    const cur = steps.indexOf(ONW.roles.tfMax(g, base, target));
    const next = steps[Math.max(0, Math.min(steps.length - 1, cur + (delta < 0 ? -1 : 1)))];
    g.transformMax = { ...(g.transformMax || {}) };
    if (next === ONW.roles.tfDefaultMax(target)) delete g.transformMax[key]; else g.transformMax[key] = next === Infinity ? 0 : next;
    persist(); broadcastLobby();
  };

  /** アドオン設定: アドオンIDの ON/OFF（js/addons.js）。ベータ役職を OFF にしたら、その役職は配役からも外す */
  net.toggleAddon = function (id) {
    if (!net.isHost || !ONW.addons || !ONW.addons.byId(id)) return;
    const g = G(), on = g.addonsOn || (g.addonsOn = []);
    const i = on.indexOf(id);
    if (i >= 0) { on.splice(i, 1); const d = ONW.addons.byId(id); if (d && d.role && g.roleCounts) g.roleCounts[d.role] = 0; }
    else on.push(id);
    persist(); broadcastLobby();
  };

  /** アドオン設定: カテゴリ内の項目を一斉に ON/OFF（ベータ役職の一覧の一斉ボタン）。
   *  OFF にしたベータ役職は、個別トグルと同じく配役からも外す */
  net.setAllAddons = function (catId, on) {
    if (!net.isHost || !ONW.addons || !ONW.addons.catById(catId)) return;
    const g = G(), list = g.addonsOn || (g.addonsOn = []);
    ONW.addons.defsIn(catId).forEach((d) => {
      const i = list.indexOf(d.id);
      if (on && i < 0) list.push(d.id);
      if (!on && i >= 0) { list.splice(i, 1); if (d.role && g.roleCounts) g.roleCounts[d.role] = 0; }
    });
    persist(); broadcastLobby();
  };

  /** 観戦ON/OFF（ロビー中のみ）。ONだと参加者から外れて観戦者の欄に移る */
  net.setSpectate = function (v) {
    const g = G();
    if (net.isHost) { spectateOf(net.selfSeat, v); return; }
    if (net.hostConn) net.hostConn.send({ t: "spec", v: !!v });
  };
  /** ホストが他の人の観戦ON/OFFを切り替える（ロビーの名前メニューから。idx は lobbyMsg の players と同じ並び） */
  net.setSpectateOf = function (idx, v) {
    const g = G();
    if (!net.isHost || net.frozen || g.inGame || g.phase !== PH().LOBBY) return;
    const p = lobbyHumans()[idx];
    if (!p || p.id === net.selfSeat) return;
    spectateOf(p.id, v);
  };
  /** ホストが参加者をルームから外す（ロビーの名前メニューから）。外された人はトップ画面に戻る */
  net.kickPlayer = function (idx) {
    const g = G();
    if (!net.isHost || net.frozen || g.inGame || g.phase !== PH().LOBBY) return;
    const p = lobbyHumans()[idx];
    if (!p || p.id === net.selfSeat) return;
    if (net.keys[p.id]) kickBlock.set(net.keys[p.id], Date.now() + 10 * 60 * 1000);   // 「キックされた」通知が届かず切断扱いで自動再接続してきても、しばらくは新規参加として戻ってこられないようにする
    const c = net.conns[p.id];
    if (c && c.open) {
      try { c.send({ t: "kicked" }); } catch (e) {}
      connSeat.delete(c);                                  // 閉じたときの「接続切れ」扱いにならないよう、先に席との結びつきを外す
      setTimeout(() => { try { c.close(); } catch (e) {} }, 400);
    }
    removeSeat(p.id);
  };
  function spectateOf(id, v) {
    const g = G(), p = g.players.find((q) => q.id === id && !q.isCpu);
    if (!p || g.inGame || g.phase !== PH().LOBBY) return;
    v = !!v;
    if (!v && occupied(g) >= g.villageSize) return;   // 定員（何人村。CPU含む）まで
    p.spectate = v;
    if (id !== HS()) p.status = "waiting";
    broadcastLobby();
  }

  /** CPUの名前をホストが自由に変更（空にすると初期名に戻る） */
  net.renameCpu = function (i) {
    const g = G();
    if (!net.isHost || g.inGame) return;
    const cur = cpuName(g, i);
    const input = window.prompt(`CPU${i + 1} の名前（12文字まで。空にすると初期名に戻ります）`, cur);
    if (input === null) return;
    const name = input.trim().slice(0, 12);
    const used = [...g.players.filter((p) => !p.isCpu).map((p) => p.name), ...Array.from({ length: g.cpuCount }, (_, k) => k).filter((k) => k !== i).map((k) => cpuName(g, k))];
    if (name && used.includes(name)) { window.alert("その名前は他の参加者が使っています。"); return; }
    const arr = [...(g.cpuNames || [])];
    arr[i] = name;
    g.cpuNames = arr;
    persist(); broadcastLobby();
  };
  const cpuName = (g, i) => (g.cpuNames && g.cpuNames[i]) || `CPU${i + 1}`;
  /** CPUを1人外す（ホストだけ。CPU人数が自動で減り、名前・装備実績もその席の分だけ詰める） */
  net.removeCpu = function (i) {
    const g = G();
    if (!net.isHost || g.inGame || !(i >= 0 && i < (g.cpuCount || 0))) return;
    const names = [...(g.cpuNames || [])]; if (i < names.length) names.splice(i, 1); g.cpuNames = names;
    const achv = [...(g.cpuLobbyAchv || [])]; if (i < achv.length) achv.splice(i, 1); g.cpuLobbyAchv = achv;
    g.cpuCount = Math.max(0, (g.cpuCount || 0) - 1);
    persist(); broadcastLobby();
  };

  net.toggleFake = function () {
    if (!net.isHost) return;
    G().fakeWolfWhenNoWolf = !G().fakeWolfWhenNoWolf;
    persist(); broadcastLobby();
  };

  // ---- ホストの進行 ----
  net.startGame = function () {
    const g = G();
    const lobbyHumans = g.players.filter((p) => !p.isCpu);
    const humans = lobbyHumans.filter((p) => !p.spectate);
    const specs = lobbyHumans.filter((p) => p.spectate);                 // 観戦ONの人は参加者に入れない
    const cpus = Array.from({ length: g.cpuCount }, (_, i) => ({ id: `cpu_${i + 1}`, name: cpuName(g, i), isCpu: true }));
    const n = humans.length + cpus.length;
    g.matchStartHumans = lobbyHumans.length;   /* 試合開始時の人間数（観戦含む）: 1人開始だけ0人でも30分残し、2人以上開始は0人で即座に消す（作者指示 2026-12-30） */
    if (g.gameMode === "ww") {   // 人狼モード: 進行は専用エンジン（js/ww/werewolf.js）。ONWの配役・シナジー・実績は使わない
      if (!ONW.wwHost || n < 5 || n > 15 || n !== g.villageSize) return;
      if (humans.some((p) => p.id !== HS() && p.status !== "ready")) return;
      g.lobbyOrder = lobbyHumans.map((p) => p.id);
      g.specRoster = specs.map((p) => ({ id: p.id, name: p.name }));
      g.hostSpec = specs.some((p) => p.id === HS());
      g.spectators = []; g.specNames = {};
      specs.filter((p) => p.id !== HS()).forEach((p) => { g.spectators.push(p.id); g.specNames[p.id] = p.name; });
      humans.forEach((p) => { p.status = p.id === HS() ? "host" : "playing"; delete p.off; });
      const ps = [...humans, ...cpus];
      ONW.utils.shuffle(ps);   // 席順（プレイヤー番号）は試合ごとにランダム
      ONW.wwHost.start(g, { players: ps });
      if (ONW.replay) ONW.replay.onMatchStart(Date.now());   // お気に入りの仮解除を確定する
      if (ONW.presence) ONW.presence.sync();   // Discord連携: 試合開始を送る（js/presence.js）
      return;
    }
    let roles = Object.entries(g.roleCounts).filter(([role]) => !["daughter", "mitsuki_nanoka", "long_night_moon", "rasetsu", "sam", "wraith"].includes(role) && !/^twins\d+$/.test(role) && (!ONW.addons || (ONW.addons.roleEnabled(g, role) && ONW.addons.betaGroupOf(role) !== "dup"))).flatMap(([role, c]) => Array(c).fill(role));   // 娘ちゃん・なのかの形態3種・サムは内部専用役職（マティアスに選ばれた人・なのかが変化した人・ホタルが変身した人だけがなる）: 枚数が入っていても直接配役しない。OFFのベータ役職も配役しない（js/addons.js）
    // アサイン設定OFF: 配役設定の枚数が配役数(何人村+墓地)とぴったり / ON: 配役設定の枚数は候補なので、配役数以上あればよい（抽選は下の g.selectedRoles を決める直前）
    if (n < 3 || n !== g.villageSize || (g.assignOn ? roles.length + (roles.filter((r) => r === "twins").length % 2) < ONW.assign.need(g) : roles.length + (roles.filter((r) => r === "twins").length % 2) !== ONW.assign.need(g))) return;   // 双子は1枚設定でも相方1枚が必ず入る   // 定員ぴったり（何人村）で開始
    if (humans.some((p) => p.id !== HS() && p.status !== "ready")) return;   // 全員の準備完了が必要
    g.players = [...humans, ...cpus];
    g.lobbyOrder = lobbyHumans.map((p) => p.id);   // ロビーの並び（入室順）は試合で変えない。ロビー表示は lobbyMsg がこの順で出す
    ONW.utils.shuffle(g.players);   // 席順（盤面のカードの並び）は試合ごとにランダムにする（作者要望 2026-11-27。試合中は変わらない。今後追加する役職の前提）
    g.cpuAchv = {};   // 実績: CPUの装備中実績（表示専用。マイクラ版どおり試合開始時にランダムで1個。保存はしない）
    if (ONW.achievements) cpus.forEach((p) => { g.cpuAchv[p.id] = ONW.achievements.randomId(); });
    g.achvReports = {};
    g.inGame = true; g.spectators = []; g.specNames = {};
    if (ONW.proxyAgent) ONW.proxyAgent.reset(g);   // エージェント: 前の試合のクライアント関係を消す
    g.specRoster = specs.map((p) => ({ id: p.id, name: p.name }));
    g.hostSpec = specs.some((p) => p.id === HS());
    specs.filter((p) => p.id !== HS()).forEach((p) => { g.spectators.push(p.id); g.specNames[p.id] = p.name; });
    humans.forEach((p) => { p.status = p.id === HS() ? "host" : "playing"; delete p.off; });
    g.playerCount = n;
    g.dealStart = Date.now();   // 観戦ホストの配布演出用
    g.missingRoles = []; g.deckCnt = null;   // アサイン設定: 選ばれなかった候補（欠け）。OFFのときは空 / deckCnt = 試合中のガイド「現在の配役」に出す、抽選後の枚数（OFFのときは配役設定の枚数と同じなので null）
    if (g.assignOn) { const d = ONW.assign.draw(g, ONW.assign.need(g)); roles = d.roles; g.missingRoles = d.missing; g.deckCnt = {}; roles.forEach((r) => { g.deckCnt[r] = (g.deckCnt[r] || 0) + 1; }); }   // アサイン設定ON: 候補から配役数ぴったりを抽選（js/assign.js）
    if (!g.assignOn && roles.filter((r) => r === "twins").length % 2 === 1) roles.push("twins");   // 双子: 奇数枚設定なら不足する1枚を双子として追加する（1枚設定で相方が必ず入る）
    g.selectedRoles = roles;
    // 重複役職: 恋人（配役の枚数には数えず、2人1組でランダムな参加者(CPU含む)に重なる。酔っ払いと同じ人に重なることもある）
    // 組ごとに「恋人になる確率」で当たる。夜に相方のカードが❤️でめくれて、お互いが分かる
    g.loverOf = {};
    {
      // デバッグ: 指定した組を先に作る（確率は無視）。残りの組は、指定した人を除いたランダムな参加者から
      const maxPairs = Math.max(0, Math.min(g.loverCount || 0, 5, Math.floor(g.players.length / 2)));
      const fixedPairs = (ONW.debug ? ONW.debug.loverPairs(g) : []).filter((pr, i, all) => all.slice(0, i).every((q) => !q.includes(pr[0]) && !q.includes(pr[1]))).slice(0, 5);   // 指定した組は、恋人の組数の設定に関係なく全部できる
      fixedPairs.forEach(([a, b]) => { g.loverOf[a] = b; g.loverOf[b] = a; });
      const order = ONW.utils.shuffle(g.players.map((p) => p.id).filter((id) => !g.loverOf[id])), pairs = Math.max(0, maxPairs - fixedPairs.length);
      for (let i = 0; i < pairs; i++) {
        const a = order[i * 2], b = order[i * 2 + 1];
        if (!a || !b || !(Math.random() * 100 < ONW.assign.dupChance(g, "lover", fixedPairs.length + i))) continue;   // 組ごと(①②…)の確率。デバッグで先に作った組は、前の枠を使ったものとして数える
        g.loverOf[a] = b; g.loverOf[b] = a;
      }
    }
    ONW.roles.dealRoles(g);   // 恋人を先に決める（闇鍋の破局師シナジーが「恋人がいるか」を見るため）
    if (ONW.twins) ONW.twins.fixDeck(g);   // 双子が変化で1枚だけ出たら相方を保証する
    if (ONW.proxyAgent && ONW.proxyAgent.capDeck) ONW.proxyAgent.capDeck(g);   // エージェントが変化等で2人出たら1人にする
    // 重複役職: 記憶喪失 → ケミカルの順（ケミカル＋記憶喪失では、2枚とも記憶喪失にならない役職を含まないよう2枚目を選ぶ）
    if (ONW.amnesia) ONW.amnesia.assign(g, ONW.debug && ONW.debug.amnesiaIds ? ONW.debug.amnesiaIds(g) : []);
    if (ONW.chemical) ONW.chemical.assign(g, ONW.debug && ONW.debug.chemicalIds ? ONW.debug.chemicalIds(g) : []);
    g.center0 = [...g.center];   // 配役直後の墓地（占い・大狼が見るのはこちら。墓荒らしの交換は g.center に反映）
    // COの役職一覧: 配役に入っている役職 + 変化公開ONなら変化後の役職 / OFFで候補ONなら変化先の候補
    const deck = [...new Set(g.selectedRoles)].map((r) => ({ r }));
    const addDeck = (r, cand) => { if (!deck.some((d) => d.r === r)) deck.push({ r, cand }); };
    if (g.revealTransforms) {
      Object.keys(g.transformFrom).forEach((id) => addDeck(g.initialRoles[id]));
      if (ONW.chemical) ONW.chemical.holders(g).forEach((id) => { const o = ONW.chemical.ov(g, id); if (o && o.from) addDeck(o.initial); });   // ケミカル2枚目の変化先もCO候補に出す
      Object.keys(g.centerTransformFrom).forEach((i) => addDeck(g.center[i]));
      (g.chemicalMissing || []).forEach((m) => addDeck(m.role));   // ケミカル欠けの札: 実盤面には無いが、変化公開に乗るのでCO候補にも出す
    } else {
      [...new Set(g.selectedRoles)].forEach((b) => ONW.roles.enabledTargets(g, b).forEach((t) => addDeck(t, true)));
    }
    g.coDeck = deck.filter((d) => !ONW.TRANSFORM_GROUPS[d.r]);   // マーリンも入れる（本人COは co.js deckList と下の受付で禁止。ほかの役の結果開示では選べる。2026-12-21作者指示）
    // 結果開示の「シャッフル候補」「コスプレ候補」ボタンを出す条件（作者決定）: その役職が配役にいるか、光の使徒・銀色の影から変化して出たときだけ
    { const viaLS = (role) => g.players.some((p) => g.initialRoles[p.id] === role && (g.transformFrom[p.id] === "light_apostle" || g.transformFrom[p.id] === "silver_shadow")) || (ONW.chemical && ONW.chemical.holders(g).some((id) => { const o = ONW.chemical.ov(g, id); return o && o.initial === role && (o.from === "light_apostle" || o.from === "silver_shadow"); })) || g.center.some((r, i) => r === role && (g.centerTransformFrom[i] === "light_apostle" || g.centerTransformFrom[i] === "silver_shadow")) || (g.chemicalMissing || []).some((m) => m.role === role && (m.from === "light_apostle" || m.from === "silver_shadow"));
      g.candBtn = { sh: g.selectedRoles.includes("shuffler") || viaLS("shuffler"), co: g.selectedRoles.includes("cosplayer") || viaLS("cosplayer"), lb: g.selectedRoles.includes("lucky_block") || viaLS("lucky_block") }; }   // lb: ラッキーブロック候補（作者指示 2026-12-17。シャッフル候補の中にも入れる）   // 光の使徒・闇の化身・銀色の影は試合開始時に別の役職へ変化するので、COの候補には出さない
    // ヴァニティが配役・変化先（候補）にいるときは、CO候補に保安官も出す（マイクラ版 availableCoRoles: ヴァニティはCOでは保安官に置き換わる。ヴァニティ自体は役職COのボタンに出さない＝co.js の deckList が roleCo のときだけ除く。結果役職の一覧には出す）
    { const vd = g.coDeck.find((d) => d.r === "vanity"); if (vd && !g.coDeck.some((d) => d.r === "sheriff")) g.coDeck.push(vd.cand ? { r: "sheriff", cand: true } : { r: "sheriff" }); }
    { const cd = g.coDeck.find((d) => d.r === "cinderella"); if (cd && !g.coDeck.some((d) => d.r === "villager")) g.coDeck.push(cd.cand ? { r: "villager", cand: true } : { r: "villager" }); }   // シンデレラ: 自認村人なので村人COできるようにする（固定配役対策）
    // 重複役職: 酔っ払い（配役の枚数には数えず、ランダムな参加者(CPU含む)に重なる）
    g.drunkOverlay = {}; g.drunkRevealed = {}; g.drunkSober = false; g.soberLines = {}; g.knownRoleNotice = {};
    // 人数ぶんの枠それぞれが、酔う確率（%）で当たる（1人ごとの抽選）
    {
      const dn = Math.max(0, Math.min(g.drunkCount || 0, g.players.length));
      const forced = ONW.debug ? ONW.debug.drunkIds(g) : [];   // デバッグ: 酔っ払いにする人の指定（確率・人数の設定は無視して、指定した人は全員なる）
      forced.forEach((id) => { g.drunkOverlay[id] = true; });   // エージェントも酔っ払う（作者仕様 2026-12-13。酔い覚め後に代行する）
      // 酔っ払いの順番: 直近2回(酔っ払いが出た試合だけ数える)に酔った人は後回しにする。2連続で同じ人にならず、候補が足りなければ古い順に戻す（docs/drunk-order.md）
      const hist = Array.isArray(g.drunkHist) ? g.drunkHist : (g.drunkHist = []);
      const recency = (id) => { let r = 0; hist.forEach((ids, k) => { if (ids.includes(id)) r = k + 1; }); return r; };   // 0=直近2回に酔っていない / 1=2回前 / 2=前回
      const pool = g.players.map((p) => p.id).filter((id) => !forced.includes(id));   // エージェントも酔っ払う（作者仕様 2026-12-13）
      const ordered = [0, 1, 2].flatMap((r) => ONW.utils.shuffle(pool.filter((id) => recency(id) === r)));
      const rolled = [];
      ordered.slice(0, Math.max(0, dn - forced.length)).forEach((id, i) => { if (Math.random() * 100 < ONW.assign.dupChance(g, "drunk", forced.length + i)) {   // 枠ごと(①②…)の確率。デバッグで指定した人は、前の枠を使ったものとして数える
         g.drunkOverlay[id] = true; rolled.push(id); } });
      if (rolled.length) { hist.push(rolled); while (hist.length > 2) hist.shift(); }   // 酔っ払いが出なかった試合は記録しない（デバッグの指定ぶんも記録しない）
    }
    // 酔っ払いCO: 実際に酔った人がいる試合はもちろん、配役設定で1枠でも1%以上あれば（出なかった試合でも）出せる。バーテンダーがいる可能性がある試合もカクテルで酔うことがあるので出す（2026-11-29 作者指示。前は実際に酔った人がいる試合だけだった）
    if (Object.keys(g.drunkOverlay).length || (g.drunkCount || 0) >= 1 && Array.from({ length: g.drunkCount }, (_, i) => ONW.assign.dupChance(g, "drunk", i)).some((c) => c >= 1) || g.coDeck.some((d) => d.r === "bartender")) g.coDeck.push({ r: "drunk" });
    if (Object.keys(g.loverOf).length) g.coDeck.push({ r: "lover" });
    // ケミカルCO: 配役してる時（枠が1つ以上。アドオンON＋人数1以上、デバッグ強制含む）だけ。確率は問わない（0%でも、抽選で付かなかった試合でもCOできる。作者指示 2026-12-18）
    if (ONW.chemical && ONW.chemical.slots(g) > 0) g.coDeck.push({ r: "chemical" });
    // 記憶喪失: 本人COは禁止だが、ほかの役の結果開示では選べる（2026-12-21作者指示）。配役してる時（アドオンON＋人数1以上、デバッグ強制含む）だけ一覧に入れる。確率は問わない（ケミカルと同じ）
    if (ONW.amnesia && ONW.amnesia.enabled(g) && ((g.amnesiaCount || 0) >= 1 || ONW.amnesia.holders(g).length)) g.coDeck.push({ r: "amnesia" });
    g.votes = {};
    g.nightSels = {}; g.morningReveals = {};
    if (g.allDeadSkip) clearTimeout(g.allDeadSkip);
    Object.assign(g, { emSnap: {}, emSent: {}, emClosed: false, emObserved: {}, emOwnChange: {}, emSawChange: {}, smokeOn: false, smokeLate: false, cosplayDraw: {}, detectiveGuesses: {}, predictorGuesses: {}, wagererPrediction: {}, whimsicalSeerFailed: {}, apprenticeSeerData: {}, lookoutTarget: {}, lookoutBy: {}, lookoutNotified: {}, hakamoriPeeks: {}, hakamoriAnnounced: {}, oracleSeen: {}, oracleAnnounced: {}, hakamoriDayPending: [], hakamoriDayLog: [], luckyDraw: {}, luckyResult: {}, luckyDayGiven: {}, agitatorTarget: {}, bellNightCount: {}, bellNightActors: {}, bellDayCount: {}, bellUnnotified: {}, bellDayRung: {}, bellSeeded: {}, donutState: { resolved: false, pool: [] }, donutDelivered: {}, donutKind: {}, donutBySender: {}, donutStatus: {}, donutNoticeSent: {}, donutPending: [], donutFailed: {}, donutFailTold: {}, donutLog: [], hayatochiriOutcome: {}, necromancerWraithIds: [], necromancerWraithIsMimic: {}, necromancerWraithFrom: {}, necromancerApplied: false, counselorTarget: {}, counselorLog: [], counselorConverted: {}, counselorForced: [], counselorMisplaced: [], psychologistResult: {}, psychologistLog: [], renUseCount: {}, renActionLog: {}, renUsedOnMoses: {}, trapMasterTarget: {}, trapMasterIsMimic: {}, trapMasterTriggered: {}, trapMasterTriggerBy: {}, trapNoVote: {}, trapDayFails: [], robberTarget: {}, robberSeen: {}, relicSeen: {}, relicTargetIndex: {}, doppelCopy: {}, patchStolenRole: {}, patchGraveIdx: {}, patchHadPartner: {}, patchFailReason: {}, mpFlips: 0, mpRecord: {}, mpSeen: {}, mpShown: {}, mpFrozen: {}, mpAwayTold: {}, mpPending: {}, mpFakeSeq: {}, mpFakeFace: {}, mpFinal: null, mpLive: [], mpSuppress: {}, parityVote: {}, parityRejectIds: [], proxyClientOf: {}, proxyAgentOf: {}, proxyLog: [], proxyTell: [], twinGroup: [], twinMax: 0, twinTold: {}, twinPending: {}, twinLoverExtra: [], twinReverserExtra: [], twinKeepExtra: [], twinThreadExtra: [], twinLoverTold: {}, watcherTouched: {}, mosesBonus: {}, mosesTok: [], yomiCuts: [], detectiveSuccess: {}, detectiveDone: false, detAsk: {}, detectiveGhostTarget: {}, detectiveGhostGuessText: {}, detectiveGhostSuccess: {}, ghostAsk: {}, allDeadSkip: null, dictator: null, dictatorPending: null, exchanges: [], libra: null, mindWolfTarget: {}, mindWolfSeen: {}, mindWolfLog: [], senseSeerTarget: {}, senseSeerSeen: {}, senseSeerLog: [], eraserWolfTarget: {}, mirageInspections: {}, madQueenSeen: {}, princessUp: {}, formerQueens: {}, formerGen: 0, crownShield: {}, crownPending: {}, eraserWolfResults: [], eraserWolfFailed: {}, mimicRole: {}, mimicTrailFate: {}, mediumPack: null, synLottery: null, mimicInfo: [], cloneThoughtRole: {}, initialCloneThoughtRole: {}, cloneInfo: [], personaMaskRole: {}, personaFakeMask: {}, hackRole: {}, hackSource: {}, hackTarget: {}, hackFailed: {}, hackScrewFail: {}, hackView: {}, hackCos: {}, hackCopy: {}, hackSub: {}, hackDepth: {}, hackExpose: {}, hackExposeShown: {}, exposeBy: [], hackPub: {}, newsReal: null, trailInfo: [], sheriffShots: [], vanityShots: [], blackFoxLog: [], blackFoxRunaway: [], bfCursed: [], bfSettleIds: [], kitsuneHunterHunt: null, vanityAware: {}, cinderellaState: null, cinderellaAware: {}, cinderellaVote: null, myShoe: false, shoeVisibleId: null, cinderellaVotePicker: null, beggarResults: [], beggarUsedIds: [], beggarUsedTargets: [], mgDarkFallen: [], matthiasDaughters: {}, matthiasSubs: [], matthiasFailed: {}, chesedTarget: {}, chesedRecipient: {}, chesedResultRole: {}, coffeeMute: {}, chesedTold: {}, chesedDayPending: [], bartenderTarget: {}, cocktailDrunk: {}, nanokaMode: {}, nanokaLongNightTarget: {}, nanokaLoveTarget: {}, nanokaPhotoTarget: {}, nanokaPhotoSeen: {}, nanokaPhotoLog: [], hotaruChoice: {}, hotaruTbTold: {}, hotaruSamTold: {}, insomDayRole: {}, actSel: {}, hokmaUseCount: {}, agentCommand: {}, agentSilentTold: {}, agentProtectTarget: {}, agentProtectTold: {}, agentDayUsed: {}, agentDayLog: [], thiefSteals: [], fairyBarriers: [], icarusGrants: [], goranshins: [], goranshinRandom: {}, sheepTarget: {}, sheepLog: [], sheepRandom: {}, mediumTarget: {}, mediumResult: {}, mediumLog: [], dayDeathIds: [], steveUsed: {}, steveResult: {}, steveLog: [], sheriffCatFix: {}, sheriffCatTeam: {}, deadStep: {}, toughBounces: [], toughBlocks: [], kingGuards: [], knightUsed: {}, knightLog: [], knightGuards: [], mercenaryTarget: {}, mercenaryProtected: {}, mercenaryProtectionLog: {}, mercenaryLog: [], mercenaryGuards: [], threadPair: {}, threadPairNo: {}, threadPairNext: 1, threadRolls: {}, threadRemovedOwners: [], threadFollowDeaths: [], threadEvents: [], threadSeen: {}, magicianStolenRole: {}, magicianStolenFrom: {}, magicianStealLog: [], ratHideTarget: {}, ratHideLog: [], ratProtected: [], ratFollowPending: [], ratWasExecuted: [], rabbitHiddenTarget: null, rabbitNoticeDone: {}, rabbitDayFails: [], dragonTouchedLog: [], dragonTok: [], monkeyRedirects: [], oxMarks: {}, oxClash: null, oxFlipCache: null, strawAsk: {}, hunterTargets: {}, hunterChain: {}, deadIds: [], ghostLog: [], fanaticConv: {}, fanaticLocked: {}, blasphemerLog: [], blasphemerFailed: [], blasphemerMad: [], blasphemerJudged: [], blasphemerMadLate: [], blasphemerFollowPending: [], madPending: [], madSettleIds: [], madChainSettle: [], madLate: [], fanFollowPending: [], foxVote: null, dukeMeeting: null, dukeResult: null, dukeJudged: [], dukeDead: [], mainVotes: null, foxInspected: {}, foxInspectedKogi: {}, kogiFollowPending: [], foxCursed: [], foxPending: [], foxSettleIds: [], foxTrueSeen: {}, kwCursed: [], kwSettleIds: [], tanukiCursed: [], tanukiPending: [], tanukiSettleIds: [], tanukiChainSettle: [], deadKind: {}, deadBy: {}, deathNotes: [], nightResolved: false, dbgVotes: {}, dbgFoxVotes: {}, dbgDukeVotes: {}, nightResults: {}, coBoard: {}, tfLines: [], tfPairs: [], deckPaper: null, chatLog: [], lobbyChat: [], coState: {}, nightLogsAll: [], dayLogsAll: [], infoDay: {}, newsRoles: [], newsLines: null, newsAnnounced: false, mapoAnnounced: false, hiyayakkoAnnounced: false, negiCollapseIds: [], negiNoWinIds: [], pranksterAnnounced: false, pranksterAppliedId: null, chickenRoosterReverseSide: null, pranksterResult: null, pranksterFx: null, bombs: [], bomberResult: null, observeLog: [], observerSeen: {}, poetSeen: {}, exposeTargets: {}, exposeAnnounced: {}, exposeLines: [], gunmanShots: [], blackBirdGrants: [], crazyWolfPicks: [], crazyForcedCo: {}, muzzleTargets: {}, muzzleNotified: {}, cpuClaims: [], tmQueue: [], roleTrail: {}, centerTrail: {}, cards: null, morningAct: {}, morningDone: {}, loveTargets: {}, freeterTargets: {}, freeterHist: {}, freeterCutSeen: {}, visitorTargets: {}, majorTargets: {}, majorResults: [], majorFailed: {}, fingerReaderTargets: {}, fingerReaderResults: {}, carmenTarget: {}, carmenVillage: {}, carmenOutsider: {}, carmenFx: [], carmenPending: {}, carmenSettle: {}, carmenNight: {}, carmenNightOpen: {}, pureLoverTargets: {}, akujoHonmei: {}, akujoKeep: {}, cupidPair: {}, breakerTargets: {}, keyTargets: {}, avengerTargets: {}, avengerSeen: {}, avengerSettle: {}, jesterGhostTarget: {}, jesterGhostSeen: {}, jesterGhostSettle: {}, jesterGhostSuccess: {}, jesterGhostKills: [], jesterGhostFiltered: [], telepathistTarget: {}, copylistTarget: {}, copylistDraw: {}, telepathistSeen: {}, telepathistTold: {}, telepathistSettle: {}, telepathistDisconnected: {}, telepathistFollows: [], telepathyLog: [], pranksterPicks: {}, watchdogOwners: {}, dogMadmanOwners: {}, dogMadmanSaved: [], boarMadmanTarget: {}, boarMadmanAuto: {}, keyLocks: {}, sealIntent: {}, sealedBy: {}, sealTargets: {}, sealFails: {}, sealByRole: {}, elfrindeTarget: {}, elfrindeTargetTeam: {}, elfrindeCorrupted: {}, elfrindeCutByYomi: {}, elfrindeVoteShift: {}, keyActs: {}, keyLog: [], keyFails: {}, brokenKeys: {}, breakerShow: {}, breakerSuccess: {}, breakerSeen: {}, breakerBelief: {}, breakerApplied: {}, breakerSettle: {}, shufflerMarks: {}, shufflerStamp: {}, reverserHist: {}, shufflerSettle: {}, shufflerTold: {}, loveLostD: {}, cupidSeen: {}, cupidTold: {}, cupidSettle: {}, akujoSeen: {}, akujoTold: {}, evilSettle: {}, pureLoverPairs: [], pureLoverSeen: {}, pureLoverSettle: {}, pureLoverTold: {}, pureLoverNo: {}, pureLoverNoU: {}, pureLoverGen: {}, loveHist: {}, loveLast: {}, executed: [], servantSubs: [], chainIds: [], kingdomIds: [], queenFallen: [], queenSeen: {}, masterPick: null, masterCard: null, cpuQueue: [], cpuVotePlan: {}, cpuRealVote: {}, announced: false, holdUntil: 0, remain: null, morningAck: {}, actWaitSnap: null, amnesiaFakeInfo: {}, amnesiaInfo: {}, assassinList: [], assassinResult: null, assassinTargets: {}, balancerFx: null, bountyList: [], bountyResult: null, bountyTargets: {}, catBitePick: {}, catInfo: {}, catPicks: {}, catSources: {}, chainBy: {}, chainKind: {}, chainLate: {}, chainSub: {}, chickenForce: false, chickenReverse: null, cpuInfo: {}, curseKillIds: [], curseWolfKills: {}, cursedWolfIds: [], dogBites: [], eliminated: [], godBlown: false, godIds: [], godMode: null, gremlinCopiedRole: null, gremlinPicks: {}, gremlinSourceTarget: null, gremlinSuccess: null, hackChain: {}, hackCut: {}, hackCutRole: {}, hackDayLog: [], hackDayUsed: {}, hackFrom: {}, hackIcarus: {}, hackPred: {}, hackWagerer: {}, jesterMadmanWin: false, keyBlockedActors: {}, keyDoppelBlocked: {}, keyShufflerSelfBlocked: {}, kogitsuneVoteIds: [], ladderBlock: null, ladderHit: null, lawyerConv: {}, lawyerHad: {}, lawyerLockFail: {}, lawyerNotified: {}, lawyerPending: null, lawyerTake: null, madPriestIds: [], majorSacrificed: [], mentalIds: [], poisonKillIds: [], priestBaseIds: [], priestIds: [], priestMode: null, promotedWolfIds: [], reversalAddIds: [], reversalWinIds: [], sealDayPending: [], sealNewsTold: {}, agentProtectNewsTold: {}, shockIds: [], shufflerBan: null, shufflerBase: null, shufflerTake: null, snakeMadmanKills: {}, strawPending: null, strawTargets: {}, tanukiTake: null, tenaciousCut: null, tigerPicks: {}, troubleChoice: {}, troubleRolePairs: [], twinFormerGroups: [], twinMadGroup: [], voteClosed: false, wagererBase: null, wagererTake: null, whisperLog: [], winBaseIds: [], winDetail: "", winLadder: null, winLadderFx: null, winTeams: [], winTitle: "", winTitleStage: null, winnerIds: [], winners: [], foxTake: null, resultObj: null });   // 試合ごとリセット漏れ調査（2026-12-30）: 前の試合の囁きログ・アサシン/賞金稼ぎの選択・封印通知待ち等が次の試合に残らないよう、ここで空にする
    if (ONW.gambler) ONW.gambler.reset(g);   // ギャンブラー: 参加者全員ぶんの票数(0〜3)を試合開始時に引く（人につく。マイクラ版 roles.js と同じ確率）
    if (ONW.amnesia) ONW.amnesia.holders(g).forEach((id) => g.nightLogsAll.push(`${(g.players.find((q) => q.id === id) || {}).name} は記憶喪失になりました。`));
    if (ONW.chemical) ONW.chemical.holders(g).forEach((id) => g.nightLogsAll.push(`${(g.players.find((q) => q.id === id) || {}).name} はケミカル（${ONW.chemical.rolesOf(g, id, true).map((r) => ONW.chemical.shortName(r)).join("＆")}）になりました。`));
    ONW.loverPairs(g).forEach(([a, b]) => g.nightLogsAll.push(`${(g.players.find((q) => q.id === a) || {}).name} と ${(g.players.find((q) => q.id === b) || {}).name} が恋人になりました。`));
    ONW.servantPairs(g).forEach(([a, b]) => g.nightLogsAll.push(`従者 ${(g.players.find((q) => q.id === a) || {}).name} のご主人は ${(g.players.find((q) => q.id === b) || {}).name} でした。`));   // 従者のご主人は、配布(ONW.roles.assignServants)のときに決まっている
    ONW.execPairs(g).forEach(([a, b]) => g.nightLogsAll.push(`処刑人 ${(g.players.find((q) => q.id === a) || {}).name} のターゲットは ${(g.players.find((q) => q.id === b) || {}).name} でした。`));   // 処刑人のターゲットも配布(ONW.roles.assignExecutioners)のときに決まっている
    ONW.mimic.assignAll(g);
    if (ONW.monkeyMadman) ONW.monkeyMadman.applyTrailblazerSynergy(g);   // 猿の狂人: 保安官・天秤・独裁者がいない盤面では開拓者の運命を「壊滅」に寄せる（マイクラ版 configureMonkeyMadmanTrailblazerSynergy。運命が決まったあと）
    if (ONW.medium && ONW.medium.applyPackFix) ONW.medium.applyPackFix(g);   // 霊媒師シナジーのパック: 開拓者の運命「壊滅」と模倣先を固定する（マイクラ版 configureMediumDeathPack。運命・模倣先が決まったあと）
    if (ONW.clone) ONW.clone.assignAll(g);   // クローン: 思い込み役職の割り当て（模倣のあと・ハッキングとバーテンダーより前。docs/clone.md）
    if (ONW.persona) ONW.persona.assignAll(g);   // ペルソナ: 仮面役職の割り当て（クローンのあと・ハッキングより前。マイクラ版 assignPersonaMasks。docs/persona.md）
    if (ONW.multiPersona) ONW.multiPersona.assignAll(g);   // 多重人格: 初期人格の登録（ランダム。変身で確定した人も含む。docs/multiple-personality.md）
    if (ONW.rabbitMadman) ONW.rabbitMadman.assignAll(g);   // 兎の狂人: 草むらに隠れる人を決める（ハッキング・バーテンダーの候補除外が効くよう、どちらよりも前。docs/rabbit-madman.md）
    if (ONW.luckyBlock) ONW.luckyBlock.assignAll(g);
    if (ONW.chemical) ONW.chemical.assignSubDerived(g);   // ケミカルの2枚目（模倣先・仮面・思い込み・抽選）の割り当て   // ラッキーブロック（ベータ役職）: 抽選を配役時にカード単位で決めておく（明かされるのは待機時間。docs/lucky-block.md）
    if (ONW.hack) ONW.hack.assignAll(g);   // 銀狼のハッキング（模倣の割り当てのあと。docs/silver-wolf.md）   // 模倣の人狼: 配役直後の盤面と墓地から、模倣する役職を決める（夜のログに「模倣情報」を積む）
    if (ONW.bartender) ONW.bartender.assignAll(g);   // バーテンダー: ハッキングが決まったあとにカクテルを渡す（思い込みの人は酔わない・対象を持たない。docs/bartender.md）
    if (ONW.proxyAgent) { ONW.proxyAgent.fix(g); g.proxyTell = [];   // エージェント: クライアントを付ける（知らせは夜画面の文で出す）
      (g.proxyLog || []).forEach((e) => g.nightLogsAll.push(`エージェント ${(g.players.find((q) => q.id === e.agent) || {}).name} のクライアントは ${(g.players.find((q) => q.id === e.client) || {}).name} になりました。`)); }
    if (ONW.twins) { ONW.twins.setup(g);   // 双子: 現世/墓地への寄せ・グループ初期化・酔い/記憶喪失/ケミカル/恋人の同期
      if (g.twinGroup && g.twinGroup.length >= 2) g.nightLogsAll.push(`${ONW.twins.nameFor(g.twinGroup.length)}は ${g.twinGroup.map((id) => (g.players.find((q) => q.id === id) || {}).name).join(" と ")} でした。`); }
    if (ONW.proxyAgent && ONW.proxyAgent.capAgents) ONW.proxyAgent.capAgents(g);   // エージェントは1人まで（ケミカル複製等の安全網）
    if (ONW.godDupSnapshot) g.initialDup = ONW.godDupSnapshot(g);   // 神に見える初期の重複役職（酔っ払い・ケミカル・記憶喪失・恋人）の控え（作者決定 2026-12-20）
    clearTimers();
    if (ONW.matchLog) { if (!ONW.matchLog.start(g, "match-start")) ONW.matchLog.clear(); }
    g.spectators.forEach((id) => send(id, { t: "spectate", phase: PH().ONLINE_ROLE, log: [], ghost: [], remain: null, board: boardView(), tf: tfView(), dbg: !!g.debugOn }));
    startTimer(ONW.ui.dealDuration(g.center.length, g.players.length, ONW.loverPairs(g).length > 0) + (g.timers.deal ?? 5), toNight);   // 演出が終わって(タイマー設定「役職配布」の秒数・初期値5秒)後に自動で夜へ
    sendAll(roleMsg);
    sendSpecInfo();   // 観戦者・観戦ホストへ全員の役職を送る（roleメッセージのあとに送る）
  };

  /** 配役メッセージ（試合開始時と、再入室したときの両方で使う） */
  function roleMsg(p) {
    const g = G(), dr = !!(g.drunkOverlay && g.drunkOverlay[p.id]);   // 酔っ払い: 自分の役職は分からない（配られたカードは「酔っ払い」と表示される）
    const am = !dr && ONW.amnesia && ONW.amnesia.is(g, p.id) && !(ONW.hack && ONW.hack.isFakeUi(g, p.id));   // 記憶喪失: 自分の役職は分からない（カードは「？？？」。ハッキングと重なっても記憶喪失として自認し、知っている2人の結果だけランダムになる。酔っ払いと重なったら酔いが優先）
    let seen = dr ? "drunk" : am ? "amnesia" : ONW.shownRole(ONW.hack ? ONW.hack.seenRole(g, p.id, g.initialRoles[p.id]) : g.initialRoles[p.id]);
    if (!dr && !am && ONW.vanity && ONW.vanity.aware(g, p.id) && (g.initialRoles[p.id] === "vanity" || (g.currentRoles || {})[p.id] === "vanity")) seen = "vanity";   // ヴァニティ: 正体に気づいたあとは、自分のカードもヴァニティとして見える（気づく前は shownRole で保安官）
    if (!dr && !am && seen === "clone" && ONW.clone) seen = ONW.clone.ensure(g, p.id);   // クローン（銀狼にクローンと思い込まされた人も）: 本人には思い込んでいる役職のカードが見える（docs/clone.md）
    if (ONW.chemical && ONW.chemical.is(g, p.id)) ONW.chemical.normalize(g, p.id);   // スロット一覧を作る前に優先カードを確定する
    let chem = (ONW.chemical && ONW.chemical.is(g, p.id)) ? ["main", "sub"].map((slot) => {
      const build = () => {
        let role = dr ? "drunk" : am ? "amnesia" : ONW.shownRole(ONW.hack ? ONW.hack.seenRole(g, p.id, g.initialRoles[p.id]) : g.initialRoles[p.id]);
        if (!dr && !am && ONW.vanity && ONW.vanity.aware(g, p.id) && (g.initialRoles[p.id] === "vanity" || (g.currentRoles || {})[p.id] === "vanity")) role = "vanity";
        if (!dr && !am && role === "clone" && ONW.clone) role = ONW.clone.ensure(g, p.id);
        return { slot, role,
          from: dr || am ? null : (ONW.hack && ONW.hack.isFakeUi(g, p.id)) ? ONW.hack.fromOf(g, p.id) : ONW.roles.shownFrom(g, g.transformFrom[p.id], g.initialRoles[p.id]),
          mimic: dr || am ? null : (ONW.hack && ONW.hack.isFakeUi(g, p.id)) ? ONW.hack.cardMimic(g, p.id) : ONW.mimic.view(g, p.id, g.initialRoles[p.id]),
          persona: dr || am ? null : (ONW.hack && ONW.hack.isFakeUi(g, p.id)) ? ((g.hackRole || {})[p.id] === "persona" && ONW.persona ? ONW.persona.fakeMask(g, p.id) : null) : (ONW.persona && g.initialRoles[p.id] === "persona" ? ONW.persona.maskOf(g, p.id) : null),
          mp: dr || am ? null : (ONW.hack && ONW.hack.isFakeUi(g, p.id)) ? ((g.hackRole || {})[p.id] === "multi_personality" && ONW.multiPersona ? ONW.multiPersona.faceForFake(g, p.id) : null) : (ONW.multiPersona ? ONW.multiPersona.faceFor(g, p.id) : null) };
      };
      return slot === "sub" ? ONW.chemical.withSlot(g, p.id, "sub", build) : build();
    }) : null;
    if (chem) chem = ONW.chemical.displayChem(g, p.id, true, chem);   // 本人向け表示では常時、優先タグ・並びで優先を漏らさない
    return {
      t: "role", me: p.name, dcnt: g.deckCnt || null, dbg: !!g.debugOn, role: seen, ck: dr && ONW.bartender ? ONW.bartender.isCocktailDrunk(g, p.id) : false, cbtn: g.candBtn || null, graveCount: g.center.length, seerGraveCount: g.seerGraveCount, fakeSeerGraveCount: g.fakeSeerGraveCount ?? g.seerGraveCount, madSeerGraveCount: g.madSeerGraveCount ?? g.seerGraveCount, deck: g.coDeck, amn: null,   // 記憶喪失の知っている2人は配布時には送らない（夜のめくれで初めて分かる） from: dr || am ? null : (ONW.hack && ONW.hack.isFakeUi(g, p.id)) ? ONW.hack.fromOf(g, p.id) : ONW.roles.shownFrom(g, g.transformFrom[p.id], g.initialRoles[p.id]), mimic: dr || am ? null : (ONW.hack && ONW.hack.isFakeUi(g, p.id)) ? ONW.hack.cardMimic(g, p.id) : ONW.mimic.view(g, p.id, g.initialRoles[p.id]),   // 模倣の人狼は模倣先 / 開拓者は "fate:<運命>"（自分のカードの下の枠）
      persona: dr || am ? null : (ONW.hack && ONW.hack.isFakeUi(g, p.id)) ? ((g.hackRole || {})[p.id] === "persona" && ONW.persona ? ONW.persona.fakeMask(g, p.id) : null) : (ONW.persona && g.initialRoles[p.id] === "persona" ? ONW.persona.maskOf(g, p.id) : null),   // ペルソナ: 仮面役職（配布カードの仮面の演出用。ハッキングでペルソナと思い込んだ人には偽の仮面）
      mp: dr || am ? null : (ONW.hack && ONW.hack.isFakeUi(g, p.id)) ? ((g.hackRole || {})[p.id] === "multi_personality" && ONW.multiPersona ? ONW.multiPersona.faceForFake(g, p.id) : null) : (ONW.multiPersona ? ONW.multiPersona.faceFor(g, p.id) : null),   // 多重人格: 現在の人格の面（"villager" / "madman"。自分のカードが人格の面で常に見える。思い込みの人には推測の人格）
      chem, lover: !dr && !(ONW.amnesia && ONW.amnesia.is(g, p.id)) && !!ONW.loverMate(g, p.id), ds: g.dealStart,   // 記憶喪失: 配布時点で素の恋人だった場合は認識できない（心中自体はする）
      others: g.players.filter((q) => q.id !== p.id).map((q) => ({ id: q.id, name: q.name })),
      seat: g.players.findIndex((q) => q.id === p.id),   // 席順の中の自分の位置（夜以降の盤面は、この順のまま出す）
    };
  }

  // ---- フェーズ進行（タイマーで自動。ホストの「スキップ」でも進める）----
  /** 夜の始まりに本人へ送る内容（夜の画面の説明・仲間の表示など）。再入室でも同じものを作り直す */
  /** 恋人: 夜の情報に「〇〇と恋人です」を足し、夜の始まりに相方のカードが❤️でめくれる演出の指示(love)を付ける。
   *  相方のカードが他の演出ですでに開く場合: 人狼の🐺なら🐺と❤️を上下に(mode: "wolf")、共有者・神の役職カードなら右上に丸いハート(mode: "badge")、それ以外は❤️だけ(mode: "solo") */
  /** エージェント／クライアントの夜画面: クライアントは選べず、エージェントが代行スロットで選ぶ */
  function proxyNightAdjust(m, p) {
    const g = G(), P = proxyOf();
    if (!P || !m) return m;
    const drunk = !!(g.drunkOverlay && g.drunkOverlay[p.id]);
    const amn = !!(ONW.amnesia && ONW.amnesia.is(g, p.id));
    const hack = !!(ONW.hack && ONW.hack.isFakeUi(g, p.id));
    if (isProxyClient(g, p.id) && !drunk && !amn && !hack) {
      m.act = false; m.actRole = null;
      if (Array.isArray(m.chemSlots)) m.chemSlots.forEach((c) => { if (!String(c.slot).startsWith("proxy")) { c.act = false; c.actRole = null; } });
      m.lines = [...(m.lines || []), P.CLIENT_LINE];
    }
    const client = proxyClientSeat(g, p.id);
    if (client && !proxyAgentBlocked(g, p.id)) {
      m.proxy = true;
      const line = P.agentLine(g, p.id);
      if (line) m.lines = [...(m.lines || []), line];
      const cp = g.players.find((q) => q.id === client);
      const proxyCards = (x) => {   // テーブルに出たカードから選ぶ役職（コスプレイヤー・なのか・ホタル・コピリスト）: クライアント本人の夜画面と同じカードを代行スロットにも出す（これが無いとエージェントが選べない。作者報告 2026-12-12）
        const d = ONW.roleDef(x.role);
        if (!d || !((d.stagePick || {}).cosplay)) return null;
        const build = () => { const m2 = (d.nightMsgAct || d.nightMsg) ? (d.nightMsgAct || d.nightMsg)(RC(), cp, x.role) : null; return m2 && m2.cosplay ? m2.cosplay : null; };
        return x.cslot === "sub" && ONW.chemical && ONW.chemical.is(g, client) ? ONW.chemical.withSlot(g, client, "sub", build) : build();
      };
      const slots = proxyNightSlots(g, p.id).map((x) => ({ slot: x.slot, role: x.role, label: `${rn(x.role)}（代行）`, actRole: x.role, act: true, sel: slotSel(g, client, x.cslot) || null, cosplay: proxyCards(x) }));
      if (slots.length) {
        const own = Array.isArray(m.chemSlots) ? m.chemSlots : [{ slot: "main", role: g.initialRoles[p.id], actRole: m.act ? (m.actRole || effRole(g, p.id)) : null, act: !!m.act, sel: (g.nightSels || {})[p.id] || null, cosplay: m.cosplay || null }];
        m.chemSlots = [...own, ...slots];
        m.act = true;
        m.actRole = (m.chemSlots.find((c) => c.act) || {}).actRole || null;
      }
    }
    return m;
  }
  function nightMsg(p) {
    const g = G(), m0 = proxyNightAdjust(nightMsgBase(p), p), mate = ONW.loverMate(g, p.id);
    // 相方演出でケミカル保持者に (+ケミカル) バッジを出すための対象（ハッキングの偽表示では本物のケミカル保持者が漏れるので付けない）
    const chemIds = (ONW.hack && ONW.hack.isFakeUi(g, p.id)) ? [] : [...new Set([...(m0.cultWolves || []), ...(m0.masonMates || []), ...(m0.twinMates || []), ...(m0.foxMates || []), ...((m0.nezumiMates || []).map((x) => x.id)), ...(m0.princessMates || []), ...((m0.cmdReveal || []).map((r) => r.id)), ...(m0.master ? [m0.master.id] : []), ...(m0.lawyerClient ? [m0.lawyerClient.id] : [])])].filter((x) => x && x !== p.id && ONW.chemical && ONW.chemical.is(g, x));
    const m = chemIds.length ? { ...m0, chemMates: chemIds } : m0;
    if (!mate || ONW.hiddenDrunk(g, p.id)) return m;   // 酔っ払い（未覚醒）は恋人も分からない（覚めたときに分かる）。記憶喪失も配布時の恋人は認識できない
    const mp = g.players.find((q) => q.id === mate);
    // 相方のカードが他の演出ですでに開く場合は、❤️だけ右上の丸いハートにする（従者のご主人と恋人の相方が同じ人のときも同じ）
    const mode = (m.cultWolves || []).includes(mate) ? "wolf" : ((m.masonMates || []).includes(mate) || (m.twinMates || []).includes(mate) || (m.princessMates || []).includes(mate) || (m.lawyerClient && m.lawyerClient.id === mate) || (m.foxMates || []).includes(mate) || (m.nezumiMates || []).some((x) => x.id === mate) || m.godPeek || (m.cmdReveal || []).some((x) => x.id === mate) || (m.master && m.master.id === mate)) ? "badge" : "solo";
    return { ...m, loveText: `あなたは ${mp ? (ONW.chemical && ONW.chemical.tagName ? ONW.chemical.tagName(g, mate, mp.name) : mp.name) : "?"} と恋人です。`, love: { id: mate, mode } };
  }
  function nightMsgBase(p) {
    const g = G();
    if (ONW.chemical && ONW.chemical.is(g, p.id) && !(g.drunkOverlay && g.drunkOverlay[p.id]) && !(ONW.amnesia && ONW.amnesia.is(g, p.id) && !(ONW.hack && ONW.hack.isFakeUi(g, p.id)))) {
      ONW.chemical.normalize(g, p.id);   // スロット一覧を作る前に優先カードを確定する（作ったあとに入れ替わると slot と役職がずれる）
      const parts = ONW.chemical.displayChem(g, p.id, true, ["main", "sub"].map((slot) => {
        const build = () => {
          const m = nightMsgBaseSingle(p);
          const seen = ONW.shownRole(ONW.hack && ONW.hack.isFakeUi(g, p.id) ? g.hackRole[p.id] : g.initialRoles[p.id]);
          const cli = ONW.hack && ONW.hack.isFakeUi(g, p.id) && g.hackRole[p.id] === "proxy_agent" && ONW.hack.proxyClientOf ? ONW.hack.proxyClientOf(g, p.id) : null;
          return { slot, role: seen, label: cli ? `${rn(ONW.shownRole(cli.role))}（代行）` : undefined, actRole: m.act ? (m.actRole || slotUi(g, p.id, slot)) : null, act: !!m.act, sel: slotSel(g, p.id, slot) || null, cosplay: m.cosplay || null, msg: m };   // エージェント思い込み: 夜の切り替えボタンも「クライアント役職（代行）」
        };
        return slot === "sub" ? ONW.chemical.withSlot(g, p.id, "sub", build) : build();
      }));
      const out = { t: "night", text: "", text2: "", note: [], lines: [], act: parts.some((x) => x.act), actRole: (parts.find((x) => x.act) || {}).actRole || null, chemSlots: parts.map(({ msg, ...rest }) => rest) };
      parts.forEach(({ msg: m }) => {
        [m.text, m.text2, ...(m.lines || [])].filter(Boolean).forEach((x) => out.lines.push(x));
        out.note.push(...[].concat(m.note || []).filter(Boolean));
        ["godPeek", "bigGraves", "cultWolves", "cmdReveal", "masonMates", "twinMates", "twinRole", "princessMates", "lawyerClient", "master", "foxMates", "nezumiMates", "muzzle", "hack", "cosplay"].forEach((k) => {
          if (m[k] == null) return;
          if (Array.isArray(m[k]) && Array.isArray(out[k])) out[k] = [...new Set([...out[k], ...m[k]])];
          else if (out[k] == null) out[k] = m[k];
          else if (JSON.stringify(out[k]) !== JSON.stringify(m[k])) out[k] = Array.isArray(out[k]) ? [...out[k], m[k]] : [out[k], m[k]];   // 従者＋従者・弁護士＋弁護士など、同じ種類の知識が2つある場合
        });
      });
      if (!out.note.length) out.note = null;
      return out;
    }
    return nightMsgBaseSingle(p);
  }
  function nightMsgBaseSingle(p) {
    const g = G();
    if (g.drunkOverlay && g.drunkOverlay[p.id]) {   // 酔っ払い: 夜の情報も能力もない（昼の議論時間の半分が過ぎると覚める）
      return { t: "night", text: "", text2: "", note: ["あなたは酔っ払っています。自分の役職も、夜の情報も、能力も分かりません。", "議論時間の半分が過ぎて酔いが覚めると、その時点の最終的な役職が分かり、能力のある役職なら昼のうちに使えます。", ...(ONW.bartender && ONW.bartender.isCocktailDrunk(g, p.id) ? ["バーテンダーからカクテルが来ました。"] : [])], lines: [], act: false };   // バーテンダー: カクテルで酔った人には通知（マイクラ版の酔っぱらい通知）
    }
    if (ONW.hack && ONW.hack.isFakeUi(g, p.id)) return ONW.hack.nightView(RC(), p);   // 銀狼にハッキングされた人: 思い込んでいる役職の夜の表示（本当の情報は出さない。記憶喪失と重なった人はここに来ない（記憶喪失として自認する））
    if (ONW.amnesia && ONW.amnesia.is(g, p.id)) {   // 記憶喪失: 夜の情報も能力もない（相方も分からない）。知っているのはランダムな2人の役職だけ
      return { t: "night", text: "", text2: "", note: null, lines: ONW.amnesia.selfLines(g, p.id), act: false, amnReveal: ONW.amnesia.reveal(g, p.id) };   // 夜の始まりに自分の「？？？」→知っている2人のカードがめくれる
    }
    // 役職ごとの夜の表示(仲間・墓地・ご主人など)は js/roles/<役職>.js の nightMsg が作る。役職に表示がなければ空の表示
    const r = g.initialRoles[p.id], d = ONW.roleDef(r);
    const msg = { t: "night", text: "", text2: "", note: null, lines: null, godPeek: null, bigGraves: null, cultWolves: null, cmdReveal: null, masonMates: null, twinMates: null, twinRole: null, princessMates: null, lawyerClient: null, master: null, act: isActive(effRole(g, p.id)), actRole: (ONW.mimic.isMimic(g, p.id, r) || (r === "clone" && ONW.clone && ONW.clone.thoughtOf(g, p.id))) ? effRole(g, p.id) : null };   // actRole: 模倣の人狼が夜に使う模倣先の役職 / クローンが使う思い込み役職（夜の画面・カードを押す操作が、この役職のものになる）
    if (d && d.nightMsg) Object.assign(msg, d.nightMsg(RC(), p, r));
    const ar2 = effRole(g, p.id);   // 模倣の人狼が模倣先として使う役職の夜の表示（コスプレイヤーの3枚など）
    if (ar2 !== r) { const d2 = ONW.roleDef(ar2); if (d2 && d2.nightMsgAct) Object.assign(msg, d2.nightMsgAct(RC(), p, ar2)); }
    return msg;
  }
  /** 朝の連鎖・酔い覚めの昼能力が始まる役職が「自動で引く」もの（コスプレイヤー: 山札から3枚）。本人に送る内容（なければ null） */
  function chainDraw(id, role) { if (ONW.hack && ONW.hack.isFakeChain(G(), id)) return ONW.hack.chainDraw(G(), id, role); const d = ONW.roleDef(role); return d && d.chainDraw ? d.chainDraw(RC(), id) : null; }   // 銀狼にハッキングされた人の偽の連鎖: コスプレイヤーなら偽の3枚
  function toNight() {
    const g = G();
    chemHooks("nightStart", (h) => h.fn(RC()));   // 夜の始まりに自動で起きる能力（口封じの狂人の対象決めなど）。夜の画面を送る前に済ませる
    ONW.vote.certainPromotion(g);   // 昇格する狂人（のカード）を夜の始まり＝配布直後の役職で決めておく
    sendAll(nightMsg);
    sendSpec({ t: "specphase", phase: PH().ONLINE_NIGHT });
    sendSpecInfo();
    phaseTimer("night", g.timers.night, toMorning);
  }

  /** 夜の終わり: いたずらっ子の入れ替えを起床順(怪盗・墓荒らしのあと)に反映し、後覚者に最終役職を伝える */
  function applyTroublemakers(g) {
    (g.tmQueue || []).forEach((q) => ONW.swapPlayers(g, q.a, q.b));
    g.tmQueue = [];
  }
  /** 墓荒らし・ドッペルゲンガーが「手にした役職」に応じて、朝に分かる夜の情報（夜の始まりに見えるはずの内容）を hold / rev に積む。
   *  opts.skipGrave: 交換した墓地の番号（その墓地は見えない。ドッペルゲンガーは墓地を動かさないので null）
   *  opts.both: 自分の役職カードと、交換した墓地のカードを同時に表にする（墓荒らし）。 opts.skipKey: 演出で重ねて開かないカード（いまは使っていない。ドッペルゲンガーが選んだ人も、裏に戻ったあと相方として改めてめくれる）
   *  opts.via: 従者のログに出す「どこから手にしたか」 */
  function gotInfo(g, p, got, rev, opts) {
    if (ONW.noteKnownRole) ONW.noteKnownRole(g, p.id, got);   // 知って手に入れた役職（本人通知の宛先判定 knowsOwnRole 用）
    const d = ONW.roleDef(got);
    if (d && d.got) d.got(RC(), p, got, rev, opts);   // 手にした役職ごとの情報は js/roles/<役職>.js の got。何も見えない役職は定義なし
  }
  /** 夜の終わり（1段階分）: 人間の夜の能力の実行計画を作り、朝に見せる演出データ(morningReveals)を用意する。
   *  戻り値: [{ roles, order, idx, actors: [人間...], exec(p) }]（night.order の順。実行は runNightStage がCPUと一緒に行う） */
  function humanNightPlan(g, kind) {   // kind: NIGHT_STAGES のどれか（起床順に1段階ずつ呼ぶ）
    const humans = (() => {
      const out = [], seen = new Set();
      const push = (actor) => { const k = actor.id + "|" + actor._slot; if (!seen.has(k)) { seen.add(k); out.push(actor); } };
      g.players.forEach((p) => {
        if (!p.isCpu && !(g.drunkOverlay && g.drunkOverlay[p.id]) && !(ONW.amnesia && ONW.amnesia.is(g, p.id)) && !(ONW.hack && ONW.hack.isFakeUi(g, p.id)) && !isProxyClient(g, p.id)) {
          chemSlots(g, p.id).filter((slot) => isActive(slotEff(g, p.id, slot))).forEach((slot) => push({ ...p, _slot: slot }));
        }
        // エージェント代行: 選択者は人間エージェント、実行者はクライアント席（クライアントがCPU・酔い・記憶喪失でも代行する）
        if (!p.isCpu && !proxyAgentBlocked(g, p.id)) {
          proxyNightSlots(g, p.id).forEach((x) => { const cp = g.players.find((q) => q.id === x.client); if (cp) push({ ...cp, _slot: x.cslot, _proxy: p.id }); });
        }
      });
      return out;
    })();   // ケミカルは両スロット分。記憶喪失の人は夜能力を使えない。ハッキングされた人の本当の能力は裏で自動（cpu.js）
    const rev = g.morningReveals = g.morningReveals || {};
    if (kind === "seer" && ONW.hack) ONW.hack.resolveFake(g, { hold, rev, done: (id, slot) => actDoneSlot(g, id, slot || "main") });
    if (kind === "seer") { const seen = new Set(); humans.forEach((p) => { const run = () => { if (!actDone(g, p.id) && !ONW.seal.is(g, p._proxy || p.id) && !seen.has(p.id)) { seen.add(p.id); hold(p._proxy || p.id, "夜の行動をしませんでした。"); } }; if (p._slot === "sub") ONW.chemical.withSlot(g, p.id, "sub", run); else run(); }); }   // 封印されている人は、その段階で「封印されていたため失敗」が出る
    const c = Object.assign(RC(), { rev, selOf: (p) => g.nightSels[p.id] || { players: [], graves: [] }, eff: (p) => effRole(g, p.id) });
    // 各役職の夜の能力は js/roles/<役職>.js の night.resolve（同じ段階の中は night.order の順）
    return ONW.roleNightSteps(kind).map((st) => ({ roles: st.roles, order: st.order, idx: st.idx, actors: humans.filter((p) => st.roles.includes(slotEff(g, p.id, p._slot || "main"))), exec: (actor) => { const p = g.players.find((q) => q.id === actor.id) || actor; const runExec = () => {
      const mm = ONW.mimic.isMimic(g, p.id, g.initialRoles[p.id]) ? g.initialRoles[p.id] : (g.initialRoles[p.id] === "clone" ? "clone" : false);   // 能力を借りているカードの役職（模倣の人狼 / 開拓者 / クローン: 夜ログの名乗りはカード側にする）
      const mpUsedRole = effRole(g, p.id);   // 使った役職は実行前に固定する（怪盗・墓荒らしなど自分の役職が変わる役職でも、使った役職で判定する。マイクラ版 manualNightActionRole）
      const mpBefore = ONW.multiPersona ? ONW.multiPersona.beforeAbility(g) : null;   // 多重人格: その能力で新しくなった人はその能力では反転しない（開始前の保持者だけ）
      const mpFlip = () => { if (ONW.multiPersona) ONW.multiPersona.onAbility(g, p.id, mpUsedRole, "night", mpBefore); };   // 多重人格: 能力が完了したら反転（封印・草むらで失敗してもマイクラ版は actionDone が立ち反転する）
      const sealSeat = actor._proxy || p.id;   // 代行: クライアントが封印されても使え、エージェントが封印されたら使えない
      if (kind !== "seal" && ONW.seal.failIfSealed(g, sealSeat, effRole(g, p.id), { hold, mimic: mm, owner: p.id, attempted: !!((c.selOf(p).players || []).length || (c.selOf(p).graves || []).length || Number.isInteger(c.selOf(p).pick)) })) {   // 封印されている人の夜の能力は失敗（封印の狂人自身は seal 段階の決着で扱う）
        if (ONW.seal.noticeable(g, sealSeat)) rev[sealSeat] = ONW.seal.revealFail(sealSeat, ONW.seal.byRole(g, sealSeat));   // 封印の演出は、夜能力を選ばなかったときも朝に出す（作者仕様 2026-12-30。エルフリンデの封印は鎖と魔法陣の面）
        mpFlip();
        return;
      }
      { const sel0 = c.selOf(p); if ((sel0.players || []).length || (sel0.graves || []).length || Number.isInteger(sel0.pick)) (g.actSel = g.actSel || {})[p.id] = true; }   // 見張り番用: 夜の終わりにカードを選んでいた記録（最終的な選択だけ。途中で選んで最後に外した人は入らない）。この先ロック・草むらで失敗しても「動いていた」になる（作者指示 2026-12-06）。封印の人は上の分岐で先に返るので入らない
      if (ONW.rabbitMadman && ONW.rabbitMadman.failIfHidden(g, p.id, (c.selOf(p).players || []), mm ? rn(g.initialRoles[p.id]) : rn(effRole(g, p.id)))) {   // 兎の狂人: 草むらに隠れた人を対象にしていたら能力は失敗（封印の段階も含む。複数対象は1人でも含まれれば全体が失敗。マイクラ版 failRabbitHiddenNightTarget）
        hold(p.id, ONW.rabbitMadman.FAIL_TEXT);   // 使った本人にだけ「対象は草むらに隠れていたため失敗しました。」
        const rv = ONW.rabbitMadman.reveal(g, "fail"); if (rv) rev[p.id] = rv;   // 朝に、対象のカードが草むらの面でめくれて揺れる（使った人の画面だけ）
        mpFlip();
        return;
      }
      if (mm) ONW.mimic.quiet(g, () => st.fn(c, p), p.id, mm); else st.fn(c, p);   // 模倣の人狼・開拓者が使った能力は、夜ログの名乗りと新聞をカード側の名前（模倣の人狼 / 開拓者）にする
      mpFlip();
      }; if (actor._slot === "sub") ONW.chemical.withSlot(g, p.id, "sub", runExec); else runExec();
    } }));
  }
  /** 夜の終わり（1段階分）: 人間もCPUも、役職の処理順（night.order）に1役職ずつ進める。
   *  同じ役職の能力を使う人（人間もCPUも）の順番は毎回ランダム（2026-10-16 ユーザー指定。全役職共通。座席順・人間が先・CPUが後などの決まりはない）。 */
  function runNightStage(g, kind) {
    const plan = humanNightPlan(g, kind), cpuPlan = [];
    ONW.cpu.runNight(g, kind, null, cpuPlan);   // 第4引数に配列を渡すと、CPUの行動を実行せずに計画だけ積む
    const units = [];
    plan.concat(cpuPlan).forEach((u) => {
      const key = u.roles.slice().sort().join("|");   // 人間側とCPU側で同じ役職の組は1つにまとめる（同じ役職の人間とCPUが混ざって順番を決める）
      let x = units.find((y) => y.key === key);
      if (!x) units.push((x = { key, order: u.order, idx: u.idx, acts: [] }));
      u.actors.forEach((p) => x.acts.push([p, u.exec]));
    });
    units.sort((a, b) => a.order - b.order || a.idx - b.idx);
    units.forEach((x) => ONW.utils.shuffle(x.acts).forEach(([p, exec]) => exec(p)));
  }

  function toMorning() {
    // 夜の解決のどこかで例外が出ても、フェーズが ONLINE_NIGHT のまま黙って止まらないようにする（2026-11-29 作者報告「夜から朝に進まなかった」。投票終了時の finishVoting と同じ考え方）
    try { toMorningInner(); }
    catch (e) {
      if (typeof console !== "undefined" && console.error) console.error("[toMorning] 夜の解決で例外（朝への強制前進を試みます）:", e);
      const g = G();
      if (!g || g.phase !== PH().ONLINE_NIGHT) return;
      try {
        g.nightResolved = true;
        g.phase = PH().ONLINE_MORNING;
        sendSpec({ t: "specphase", phase: PH().ONLINE_MORNING });
        phaseTimer("morning", g.timers && g.timers.morning ? g.timers.morning : 30, toSettle);   // 朝の通知は届いていない人もいるが、待機時間→昼の通知で全員の画面は前に進む
      } catch (e2) { if (typeof console !== "undefined" && console.error) console.error("[toMorning] 強制前進にも失敗:", e2); }
    }
  }
  function toMorningInner() {
    const g = G();
    // 夜の選択を起床順（占い → 墓荒らし → ドッペルゲンガー → シャッフラー → グレムリン → 怪盗 → いたずらっ子）に実行。各段階の中は役職の処理順。同じ役職の人間とCPUの順番はランダム
    g.morningReveals = new Proxy({}, { set(t, k, v) { const old = t[k]; if (old && v && JSON.stringify(old) !== JSON.stringify(v)) { if (old.kind === "chemqueue") old.items.push(v); else t[k] = { kind: "chemqueue", items: [old, v] }; } else t[k] = v; return true; } }); g.morningAct = {}; g.morningDone = {}; g.morningAck = {}; g.settling = false;
    ONW.cpu.runNight(g, "init");
    NIGHT_STAGES.forEach((kind) => { runNightStage(g, kind); chemHooks("stageEnd", (h) => h.fn(RC(), kind)); });   // stageEnd: 人間もCPUも終わった段階の最後に呼ぶ（破局師の判定。処理順メモ参照）
    applyTroublemakers(g);
    // 墓荒らしが交換した後の役職の能力は、朝に使う。CPUはここで即座に使い、人間は朝の画面で選ぶ
    // エージェント: 人間クライアントの朝連鎖はCPUエージェントが実行する（morningAct → CPUの pendingChain へ渡す）
    Object.entries(g.proxyClientOf || {}).forEach(([agent, client]) => {
      const ap = g.players.find((q) => q.id === agent);
      if (ap && ap.isCpu && (g.morningAct || {})[client] && !(g.morningDone || {})[client]) {
        g.cpuInfo = g.cpuInfo || {}; const i = g.cpuInfo[client] = g.cpuInfo[client] || { known: {}, grave: [] };
        i.pendingChain = g.morningAct[client]; delete g.morningAct[client];
      }
    });
    ONW.cpu.runNight(g, "morning");
    // CPUクライアントの朝連鎖は人間エージェントが選ぶ（pendingChain → morningAct へ戻す）
    Object.entries(g.proxyClientOf || {}).forEach(([agent, client]) => {
      const ap = g.players.find((q) => q.id === agent);
      const i = (g.cpuInfo || {})[client];
      if (ap && !ap.isCpu && i && i.pendingChain) { g.morningAct[client] = i.pendingChain; g.morningDone[client] = false; i.pendingChain = null; }
    });
    applyTroublemakers(g);
    flushMpLive();   // 多重人格: 朝の連鎖で起きた反転はリアルタイムに裏返る（作者メモ）
    proxyTransferMorning(g);   // エージェント: クライアントの夜結果はエージェントだけへ
    sendAll((p) => { const ch = chainOf(g, p.id); return { t: "morning", logs: g.nightResults[p.id] || [], reveal: (g.morningReveals && g.morningReveals[p.id]) || null, insom: null, chain: ch ? ch.role : null, chainSlot: ch ? ch.slot : null, draw: ch ? (ch.slot === "sub" || ch.slot === "proxy:sub" ? ONW.chemical.withSlot(g, ch.proxy || p.id, "sub", () => chainDraw(ch.proxy || p.id, ch.role)) : chainDraw(ch.proxy || p.id, ch.role)) : null }; });
    if (ONW.gunman) ONW.gunman.sendScopes(RC());   // ガンマン: 朝の狙撃演出（自身だけ）   // ケミカルは残っている連鎖を1つずつ（再入室のときは resyncMsgs が同じ内容を作り直す）
    g.nightResolved = true;
    // 乞食: 夜の間に死んだ人（呪殺・後追いなど）からも即時交換する（マイクラ版の朝の開始処理での呼び出し位置に相当）
    if (ONW.beggar && (g.deadIds || []).length) { const es = ONW.beggar.resolveDay(g, [...g.deadIds]); if (es.length) hostBeggarNotify(g, es); }
    sendSpec({ t: "specphase", phase: PH().ONLINE_MORNING });
    sendSpecInfo();
    // 朝に能力を使う人がいる間は、夜と同じ長さの時間を取る
    phaseTimer("morning", chainPending(g) ? Math.max(g.timers.morning, g.timers.night) : g.timers.morning, toSettle);
  }
  /** 朝が終わってから昼になるまでの待機時間（秒）。この間に後覚者が最終的な役職を知る */
  const SETTLE_SEC = 5;   // 待機時間の初期値(秒)。実際の秒数はタイマー設定 g.timers.settle
  // 待機時間・昼の通知(訪問者・フリーター・従者・女王・スター・パン屋・新聞配達員・後覚者)の中身は js/roles/<役職>.js のフック
  /** 待機時間に1人へ送る settle メッセージを、各役職の settleMsg フックから組み立てる。mode: "settle"(通常) | "resync"(再入室) */
  function settleMsg(c, p, mode, forResult) {
    const g = G(), msg = { t: "settle", logs: [] };
    const seenLog = new Set();
    const smokeHide = !forResult && ONW.smoke && g.smokeOn;   // 煙幕: 待機時間の通知は情報確認にも載せない（smokeLogs に分けて送り、クライアントは試合中出さない。結果の情報確認 forResult では通常どおり）
    const merge = (r, hookId) => {
      (r.logs || []).forEach((t) => { if (!seenLog.has(t)) { seenLog.add(t); if (smokeHide && (ONW.smoke.HIDDEN_SETTLE.has(hookId) || ONW.smoke.hiddenLog(t))) (msg.smokeLogs = msg.smokeLogs || []).push(t); else msg.logs.push(t); } });
      Object.keys(r).forEach((k) => {
        if (k === "logs") return;
        if (smokeHide && hookId === "hakamori") return;   // 煙幕: 墓守のめくれ・公開・通知の演出データも送らない（本人にも届かない。2026-12-22作者訂正）
        const v = r[k];
        if (v == null) { if (msg[k] === undefined) msg[k] = v; return; }
        if (Array.isArray(v)) {
          const cur = Array.isArray(msg[k]) ? msg[k] : [];
          const keys = new Set(cur.map((x) => JSON.stringify(x)));
          v.forEach((x) => { const key = JSON.stringify(x); if (!keys.has(key)) { keys.add(key); cur.push(x); } });
          msg[k] = cur;
          return;
        }
        if (typeof v === "object") {
          if (msg[k] && typeof msg[k] === "object" && Array.isArray(v.lines) && Array.isArray(msg[k].lines)) {
            const lines = [...msg[k].lines];
            v.lines.forEach((t) => { if (!lines.includes(t)) lines.push(t); });
            msg[k] = { ...msg[k], ...v, lines };
          } else if (msg[k] === undefined || msg[k] == null) msg[k] = v;
          else if (JSON.stringify(msg[k]) !== JSON.stringify(v)) {
            const lk = k + "List";
            msg[lk] = msg[lk] || [msg[k]];
            if (!msg[lk].some((x) => JSON.stringify(x) === JSON.stringify(v))) msg[lk].push(v);
          }
          return;
        }
        if (msg[k] === undefined || msg[k] == null) msg[k] = v;
        else if (msg[k] !== v) {
          const lk = k + "List";
          msg[lk] = msg[lk] || [msg[k]];
          if (!msg[lk].includes(v)) msg[lk].push(v);
        }
      });
    };
    ONW.roleHooks("settleMsg").forEach((h) => merge(h.fn(c, p, mode) || {}, h.id));
    if (ONW.chemical && ONW.chemical.holders(g).length) {
      const wanted = ONW.roleHooks("settleMsg").filter((h) => chemHookWanted(g, h.id) || ONW.chemical.is(g, p.id));
      if (wanted.length) ONW.chemical.withAllSub(g, () => wanted.forEach((h) => merge(h.fn(c, p, mode) || {}, h.id)));
    }
    // スター名は stars の並びに合わせ直す（2回分を合流させたため）
    if (Array.isArray(msg.stars)) msg.starNames = msg.stars.map((id) => (g.players.find((q) => q.id === id) || {}).name);
    if (Array.isArray(msg.kings)) msg.kingNames = msg.kings.map((id) => (g.players.find((q) => q.id === id) || {}).name);
    return msg;
  }
  function toSettle() {
    // 待機時間の解決で例外が出ても、朝のまま黙って止まらないようにする（2026-12-27 作者報告「朝が終わらなかった」。
    // シンデレラ不在の試合で settlePre が例外を投げ、settling=true のままタイマーが張られず朝が終わらなかった）
    try { toSettleInner(); }
    catch (e) {
      if (typeof console !== "undefined" && console.error) console.error("[toSettle] 待機時間の解決で例外（昼への前進を試みます）:", e);
      const g = G();
      if (!g || g.phase !== PH().ONLINE_MORNING) return;
      try { g.settling = true; phaseTimer("settle", (g.timers && g.timers.settle) ?? SETTLE_SEC, toDay); }
      catch (e2) { if (typeof console !== "undefined" && console.error) console.error("[toSettle] 強制前進にも失敗:", e2); }
    }
  }
  function toSettleInner() {
    const g = G();
    if (g.settling) return;
    g.settling = true;
    const c = Object.assign(RC(), { tmp: {} });   // tmp: この待機時間の間だけ役職フック同士で受け渡す一時データ(g には入れない)
    chemHooks("settlePre", (h) => h.fn(c));    // 就職先・訪問先を決めきれなかった役職の補完、訪問されたCPUへの通知など
    ONW.mimic.ensureAll(g);                 // 9of9: 模倣の人狼を手にしたのに模倣先が決まっていない人がいれば、ここで決める（安全網）
    if (ONW.smoke) ONW.smoke.settle(g);     // 煙幕の判定を先に立てる（settlePost のCPU通知・従者通知などが煙幕中は学習/通知しないため。最終判定は settlePost order 110 が同じ盤面で再判定する）
    ONW.cpu.afterNight(g);                  // CPUの後覚者もここで最終役職を知る
    chemHooks("settlePost", (h) => h.fn(c));   // 従者通知・CPUの女王通知など
    // 煙幕の狂人: 焚かれると決まったら、待機時間の演出は出さない（settle を quiet で送る。通知の文章は smokeLogs に分けて情報確認にも載せない）。先に smoke を送って全員の g.smokeOn を立てる
    const smoke = ONW.smoke && ONW.smoke.on(g);
    if (smoke) { const sm = ONW.smoke.msg(g); sendAll(sm); sendSpec({ ...sm, quiet: true }); }
    sendAll((p) => (smoke ? { ...settleMsg(c, p, "settle"), quiet: true, smoke: true } : settleMsg(c, p, "settle")));
    sendSpecInfo();
    phaseTimer("settle", g.timers.settle ?? SETTLE_SEC, toDay);
  }
  const chainPending = (g) => (g.players || []).some((p) => chemSlots(g, p.id).some((slot) => { const get = () => !!(g.morningAct || {})[p.id] && !(g.morningDone || {})[p.id]; return slot === "sub" ? ONW.chemical.withSlot(g, p.id, "sub", get) : get(); }));
  const chainOfRaw = (g, id) => { for (const slot of chemSlots(g, id)) { const get = () => ((g.morningAct || {})[id] && !(g.morningDone || {})[id] ? { slot, role: g.morningAct[id] } : null); const r = slot === "sub" ? ONW.chemical.withSlot(g, id, "sub", get) : get(); if (r) return r; } return null; };
  const chainOf = (g, id) => {
    const client = proxyClientSeat(g, id);
    if (client && !proxyAgentBlocked(g, id)) { const r = chainOfRaw(g, client); if (r) return { ...r, slot: "proxy:" + r.slot, proxy: client }; }   // クライアントの朝連鎖・酔い覚め能力はエージェントが使う
    if (isProxyClient(g, id)) return null;   // クライアント自身は使えない（孤児も能力は戻らない）
    return chainOfRaw(g, id);
  };
  /** 夜の結果・朝のめくれをクライアントからエージェントへ移す（結果はエージェントだけが知る） */
  function proxyTransferMorning(g) {
    const P = proxyOf(); if (!P) return;
    (g.proxyTell || []).forEach((t) => {   // 夜の途中でエージェント／クライアントになった人への知らせ（酔い・記憶喪失・思い込みの人には出さない。酔い分は酔い覚め時に知らせ直す）
      if (ONW.hiddenDrunk(g, t.to) || (ONW.hack && ONW.hack.isFakeUi(g, t.to))) return;
      const line = t.kind === "agent" ? P.agentLine(g, t.to) : P.CLIENT_LINE;
      if (line) { g.nightResults = g.nightResults || {}; (g.nightResults[t.to] = g.nightResults[t.to] || []).push(line); }
    });
    g.proxyTell = [];
    Object.entries(g.proxyClientOf || {}).forEach(([agent, client]) => {
      if (!P.active(g, agent)) return;
      if ((g.nightResults || {})[client] && g.nightResults[client].length) { g.nightResults[agent] = [...(g.nightResults[agent] || []), ...g.nightResults[client]]; g.nightResults[client] = []; }
      if (g.morningReveals && g.morningReveals[client]) { const rv = g.morningReveals[client]; delete g.morningReveals[client]; const cur = g.morningReveals[agent]; if (!cur) g.morningReveals[agent] = rv; else if (cur.kind === "chemqueue") cur.items.push(rv); else g.morningReveals[agent] = { kind: "chemqueue", items: [cur, rv] }; }   // 変身結果のめくれもクライアント本人には届かず、エージェントだけが得る（作者仕様 2026-12-12）
      if ((g.morningAck || {})[client]) { g.morningAck[agent] = [...(g.morningAck[agent] || []), ...g.morningAck[client]]; delete g.morningAck[client]; }
    });
  }

  /** 変化公開: 昼の開始時に「変化前 → 変化後」を（プレイヤー名なしで）公開する */
  function announceTransforms() {
    const g = G();
    // 「今回の配役」の紙: 変化公開がOFFのとき、配役した役を陣営ごとにまとめて出す（作者指示 2026-12-14）。
    // 変化公開がONのときは、手動配役を変化公開に表示する設定のオンオフに関わらず変化公開で出す。
    // 変化役（光の使徒・闇の化身・銀色の影）しか配役されていない場合は出さず、前と同じ形（変化先の候補）にする
    g.deckPaper = null;
    if (!g.revealTransforms) {
      const counts = {};
      (g.selectedRoles || []).forEach((r) => { counts[r] = (counts[r] || 0) + 1; });
      if (Object.keys(counts).some((r) => !ONW.TRANSFORM_GROUPS[r])) {
        g.deckPaper = ["village", "wolf", "third"].map((team) => ({
          team,
          items: ONW.sortByRoleOrder(Object.keys(counts).filter((r) => ((ONW.ROLE_INFO[r] || {}).team || "third") === team)).map((r) => ({ r, n: counts[r] })),
        })).filter((gr) => gr.items.length);
        if (!g.deckPaper.length) g.deckPaper = null;
      }
    }
    if (!g.revealTransforms) { g.tfLines = []; g.tfPairs = []; return; }
    const order = { light_apostle: 0, dark_avatar: 1, silver_shadow: 2 };
    const list = [
      ...Object.keys(g.transformFrom).map((id) => ({ b: g.transformFrom[id], a: g.initialRoles[id], mk: id })),
      ...Object.keys(g.centerTransformFrom).map((i) => ({ b: g.centerTransformFrom[i], a: (g.center0 || g.center)[i], mk: "g:" + i })),   // 配役直後の墓地で見る（墓荒らしの交換後の g.center だと変化先が墓荒らしになってしまう）
      ...(ONW.chemical ? ONW.chemical.holders(g).map((id) => { const o = ONW.chemical.ov(g, id); return o && o.from ? { b: o.from, a: o.initial, mk: "chem-sub:" + id } : null; }).filter(Boolean) : []),   // ケミカル2枚目の変化（作者指摘 2026-12-11: 付いた場合に1行足りなかった）
      ...(g.chemicalMissing || []).filter((m) => m.from).map((m, i) => ({ b: m.from, a: m.role, mk: "chem-missing:" + i })),   // ケミカル欠けの札: 実盤面には無いが変化公開には乗せる（作者決定 2026-12-11）
    ].filter((e) => e.b !== e.a);
    // 配役した役職も変化公開に出す設定(マイクラ版 revealManualRolesAsTransforms): 変化していないカードも「陣営の変化役 → その役職」として並べ、どれが本当に変化したか分からなくする。
    // 配役設定の枚数(変化役を除く)ぶんだけ数える。ガイドの「現在の配役」(wikiview.js の deckCounts)は、昼の開始前は変化役にまとめ、開始後はこの tfPairs で数え直す
    if (g.revealManualRoles) {
      const BASE = { village: "light_apostle", wolf: "dark_avatar", third: "silver_shadow" };
      const left = {};
      (g.selectedRoles || []).forEach((r) => { if (!ONW.TRANSFORM_GROUPS[r]) left[r] = (left[r] || 0) + 1; });
      const addManual = (r, mk) => {
        if (!r || ONW.TRANSFORM_GROUPS[r] || !(left[r] > 0)) return;
        left[r] -= 1;
        list.push({ b: BASE[(ONW.ROLE_INFO[r] || {}).team] || BASE.village, a: r, mk });
      };
      g.players.forEach((p) => { if (!g.transformFrom[p.id]) addManual(g.initialRoles[p.id], p.id); });
      if (ONW.chemical) ONW.chemical.holders(g).forEach((id) => { const o = ONW.chemical.ov(g, id); if (o && !o.from) addManual(o.initial, "chem-sub:" + id); });   // ケミカル2枚目が手動配役の札でも公開行に乗せる
      (g.center0 || g.center || []).forEach((r, i) => { if (!(g.centerTransformFrom || {})[i]) addManual(r, "g:" + i); });
      (g.chemicalMissing || []).forEach((m, i) => { if (!m.from || m.from === m.role) addManual(m.role, "chem-missing:" + i); });   // 欠けた配役役職も公開行に乗せる（変化した札は上の変化行で出ている）
    }
    if (!list.length) { g.tfLines = []; g.tfPairs = []; return; }
    // 変化公開の並び: 変化役(光の使徒 → 闇の化身 → 銀色の影)の順 → 変化役の基準順 → 変化後の役職の基準順(js/roleorder.js)。乱数は使わない
    list.sort((x, y) => (order[x.b] ?? 9) - (order[y.b] ?? 9) || ONW.roleRank(x.b) - ONW.roleRank(y.b) || ONW.roleRank(x.a) - ONW.roleRank(y.a));
    g.tfLines = list.map((e) => `${rn(e.b)} → ${rn(e.a)}`);   // ペルソナの仮面は変化公開に出さない（何の仮面かは秘密。作者指示 2026-11-29。結果発表での開示は従来どおり）
    g.tfPairs = list.map((e) => ({ b: e.b, a: e.a }));   // tfLines と同じ並び
    // 変化公開はチャットには流さず、プレイヤー一覧の下の欄(tfLines)にだけ出す
  }

  net.__tf = { announce: announceTransforms };   // テスト用に公開
  net.__proxy = { nightAdjust: proxyNightAdjust, transferMorning: proxyTransferMorning };   // テスト用に公開

  /** 変化公開の演出が終わってから、昼のタイマーとCPUの発言を始める */
  function beginDay() {
    const g = G();
    g.dayStartId = null; g.dayBegin = null;
    if (g.phase !== PH().ONLINE_DAY || g.allDeadSkip) return;
    enqueue(ONW.cpu.plan(g));
    chemHooks("dayStart", (h) => h.fn(RC()));   // パン屋: 昼タイマーが動き出す瞬間に「パンが焼けました」
    startTimer(g.timers.day, toVote, dayTick);
    if (g.timers.day <= 20) announceVotes();
    cpuSheriff(); cpuBlackFox(); cpuMind(); cpuLibra(); cpuPredict(); cpuWagerer(); cpuProxyDay();
  }
  /** CPUの保安官が、昼の途中で撃つ（5of6a）。撃つ相手は保安官ファイルの cpuPick（デバッグの事前指定は廃止。いま撃たせたいときは、デバッグの「昼能力」タブでリアルタイムに発動する）（確実に人外と分かっている人がいるときだけ）。
   *  撃つ時刻は議論時間の前半〜中盤にばらける。使えない（保安官でない・酔い中・死亡・使用済み・独裁中・相手が死亡）ときは hostSheriff の検証で何も起きない。beginDay と酔い覚めから呼ばれる */
  net.cpuSheriff = cpuSheriff;   // テスト用に公開
  /** CPUエージェントの代行昼能力（CPUが通常使う範囲だけ。クライアント自身の自動使用は止めてある） */
  function cpuProxyDay() {
    const g = G();
    if (!net.isHost || !proxyOf()) return;
    const jobs = [
      ["sheriff", "shoot", (c) => ONW.sheriff.canUse(g, c), (c) => { const f = ONW.roleHook("sheriff", "cpuPick"); return f ? f(ONW.cpu.kit, g, c) : null; }, (t) => ({ target: t })],
      ["vanity", "shoot", (c) => ONW.vanity && ONW.vanity.canUse(g, c), (c) => { const f = ONW.roleHook("vanity", "cpuPick"); return f ? f(ONW.cpu.kit, g, c) : null; }, (t) => ({ target: t })],
      ["blackfox", "blackfox", (c) => ONW.blackFox && ONW.blackFox.canUse(g, c), (c) => ONW.blackFox.cpuPick(ONW.cpu.kit, g, c), (t) => ({ target: t })],
      ["mind", "mind", (c) => ONW.mindWolf.canUse(g, c) || ONW.senseSeer.canUse(g, c), (c) => { const M = ONW.senseSeer.canUse(g, c.id) ? "sense_seer" : "mind_wolf"; const f = ONW.roleHook(M, "cpuPick"); return f ? f(ONW.cpu.kit, g, c) : null; }, (t) => ({ target: t })],
      ["photo", "mind", (c) => !!(ONW.nanoka && ONW.nanoka.photoCanUse(g, c)), (c) => { const f = ONW.roleHook("mitsuki_nanoka", "cpuPick"); return f ? f(ONW.cpu.kit, g, c) : null; }, (t) => ({ target: t })],   // 三月なのかの写真撮影もCPUエージェントが代行する（漏れていた）
      ["libra", "libra", (c) => ONW.libra.canUse(g, c), (c) => { const f = ONW.roleHook("libra", "cpuPick"); return f ? f(ONW.cpu.kit, g, c) : null; }, (t) => ({ a: t[0], b: t[1] })],
      ["predictor", "predict", (c) => ONW.predictor.canUse(g, c) && !ONW.predictor.guessOf(g, c), (c) => { const f = ONW.roleHook("predictor", "cpuPick"); return f ? f(ONW.cpu.kit, g, c) : null; }, (t) => ({ ids: t, close: true })],
      ["wagerer", "wagerer", (c) => ONW.wagerer && ONW.wagerer.canUse(g, c) && !ONW.wagerer.predictionOf(g, c), (c) => { const f = ONW.roleHook("wagerer", "cpuPick"); return f ? f(ONW.cpu.kit, g, c) : null; }, (t) => ({ key: t })],
    ];
    g.players.filter((p) => p.isCpu && proxyClientSeat(g, p.id)).forEach((agent) => {
      const client = g.players.find((q) => q.id === proxyClientSeat(g, agent.id));
      if (!client) return;
      chemSlots(g, client.id).forEach((cslot) => jobs.forEach(([gate, kind, can, pick, mk]) => {   // クライアントがケミカルなら両スロット分（作者仕様 2026-12-13）
        if (!ONW.CPU_AUTO_DAY[gate]) return;
        let t = null;
        try { const run = () => { if (!proxyBypassClient(g, client.id, () => can(client.id))) return false; t = pick(client); return true; }; if (!(cslot === "sub" && ONW.chemical && ONW.chemical.is(g, client.id) ? ONW.chemical.withSlot(g, client.id, "sub", run) : run())) return; } catch (e) { return; }
        if (!t || t === agent.id || (Array.isArray(t) && t.includes(agent.id) && kind !== "predict")) return;
        const wait = CPU_THINK_MS + Math.floor(Math.random() * (g.timers.day || 60) * 500);
        holdableTimeout(() => {
          const cur = G();
          if (cur !== g || g.phase !== PH().ONLINE_DAY || g.dictator || isDead(agent.id)) return;
          proxyHostAct(agent.id, { t: "act", kind, slot: "proxy:" + cslot, ...mk(t) });
        }, wait);
      }));
    });
  }
  function cpuSheriff() {
    const g = G();
    if (!net.isHost || !ONW.CPU_AUTO_DAY.sheriff) return;   // 基本、CPUは昼能力を勝手に使わない（ONW.CPU_AUTO_DAY）
    const pickFn = ONW.roleHook("sheriff", "cpuPick");
    g.players.filter((p) => p.isCpu && !isProxyClient(g, p.id)).forEach((p) => {
      const decide = () => (pickFn ? pickFn(ONW.cpu.kit, g, p) : null);
      if (!ONW.sheriff.canUse(g, p.id) || !decide()) return;   // 撃てない・撃つ相手がいない CPU は予約しない
      const wait = CPU_THINK_MS + Math.floor(Math.random() * (g.timers.day || 60) * 500);   // 2秒〜 + 議論時間の半分までのどこか
      holdableTimeout(() => {
        const cur = G();
        if (cur !== g || g.phase !== PH().ONLINE_DAY || g.dictator || isDead(p.id)) return;
        const t = decide();
        if (t) hostSheriff(p.id, t);
      }, wait);
    });
  }
  /** CPUのヴァニティが、昼の途中で撃つ（cpuSheriff と同じ仕組み。ONW.CPU_AUTO_DAY.vanity が ON のときだけ。既定はOFFで、デバッグの「昼能力」タブからも発動できる）。
   *  撃つ相手はヴァニティファイルの cpuPick（自分を保安官だと思い込んでいるので、判断も保安官と同じ）。beginDay と酔い覚めから呼ばれる */
  function cpuVanity() {
    const g = G();
    if (!net.isHost || !ONW.vanity || !ONW.CPU_AUTO_DAY.vanity) return;
    const pickFn = ONW.roleHook("vanity", "cpuPick");
    g.players.filter((p) => p.isCpu && !isProxyClient(g, p.id)).forEach((p) => {
      const decide = () => (pickFn ? pickFn(ONW.cpu.kit, g, p) : null);
      if (!ONW.vanity.canUse(g, p.id) || !decide()) return;
      const wait = CPU_THINK_MS + Math.floor(Math.random() * (g.timers.day || 60) * 500);
      holdableTimeout(() => {
        const cur = G();
        if (cur !== g || g.phase !== PH().ONLINE_DAY || g.dictator || isDead(p.id)) return;
        const t = decide();
        if (t) hostVanity(p.id, t);
      }, wait);
    });
  }
  /** 昼のうちに役職が動いた（酔い覚めの能力・昼の入れ替え）とき: 心眼の人狼のカードを手放した人の「見抜く」選択画面を閉じ（使用済みの記録は人についているのでそのまま）、
   *  新しく手にしたCPUは cpuMind で予約する（ONW.CPU_AUTO_DAY.mind が ON のときだけ）。before = 動く前の g.currentRoles */
  function mindShift(before) {   // 心眼の人狼・感覚の占い師: カードを手放した（別のカードに替わった）ら選択画面を閉じる
    const g = G(); if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    g.players.forEach((p) => { if (!p.isCpu && before && [ONW.ROLE.MIND_WOLF, ONW.ROLE.MIMIC_WOLF, ONW.ROLE.TRAILBLAZER, ONW.ROLE.SENSE_SEER].includes(before[p.id]) && (before[p.id] !== g.currentRoles[p.id] || ![ONW.ROLE.MIND_WOLF, ONW.ROLE.SENSE_SEER].includes(ONW.mimic.actRole(g, p.id, g.currentRoles[p.id])))) send(p.id, { t: "mindok", on: false }); });
    g.players.forEach((p) => { if (!p.isCpu && before && [ONW.ROLE.LIBRA, ONW.ROLE.MIMIC_WOLF, ONW.ROLE.TRAILBLAZER].includes(before[p.id]) && (before[p.id] !== g.currentRoles[p.id] || ONW.mimic.actRole(g, p.id, g.currentRoles[p.id]) !== ONW.ROLE.LIBRA)) send(p.id, { t: "libraok", on: false }); });   // 天秤: カードを手放したら、2人を選ぶ画面を閉じる（使用済みは g.libra なので、使ったあとは昼が終わっている）
    g.players.forEach((p) => { if (!p.isCpu && before && before[p.id] === ONW.ROLE.PREDICTOR && g.currentRoles[p.id] !== ONW.ROLE.PREDICTOR) send(p.id, { t: "predok", on: false }); });   // 予想屋: カードを手放したら、選ぶ画面を閉じる（予想は人についているので記録は残るが、最終盤面で予想屋でなければ勝てない）
    cpuMind(); cpuLibra(); cpuPredict(); cpuWagerer();
  }
  /** CPUの天秤が、昼の途中で2人を選んで投票に移る（ONW.CPU_AUTO_DAY.libra が ON のときだけ。既定はOFFで、デバッグの「昼能力」タブから発動する）。選ぶ2人は libra.js の cpuPick。
   *  使う時刻は議論時間の前半〜中盤にばらける。使えない（酔い中・死亡・使用済み・独裁中・封印など）ときは hostLibra の検証で何も起きない。beginDay・酔い覚め・ホスト引き継ぎ・昼の入れ替えから呼ぶ */
  net.cpuLibra = cpuLibra;   // テスト用に公開
  function cpuLibra() {
    const g = G();
    if (!net.isHost || !ONW.CPU_AUTO_DAY.libra) return;   // 基本、CPUは昼能力を勝手に使わない（ONW.CPU_AUTO_DAY。libra=天秤）
    const pickFn = ONW.roleHook("libra", "cpuPick");
    g.players.filter((p) => p.isCpu && !isProxyClient(g, p.id)).forEach((p) => {
      if (!pickFn || !ONW.libra.canUse(g, p.id)) return;
      const decide = () => pickFn(ONW.cpu.kit, g, p);
      if (!decide()) return;   // 使えない・選べる人が足りない CPU は予約しない
      const plan = (g.cpuLibraPlan = g.cpuLibraPlan || {}); if (plan[p.id]) return; plan[p.id] = true;   // 何度呼ばれても、1人につき予約は1つ
      const wait = CPU_THINK_MS + Math.floor(Math.random() * (g.timers.day || 60) * 500);   // 2秒〜 + 議論時間の半分までのどこか
      holdableTimeout(() => {
        const cur = G(); delete plan[p.id];
        if (cur !== g || g.phase !== PH().ONLINE_DAY || g.dictator || g.libra || isDead(p.id)) return;
        const t = decide();
        if (t) hostLibra(p.id, t[0], t[1]);
      }, wait);
    });
  }
  /** CPUの予想屋が、昼の途中で「死亡すると思う人」を決める（ONW.CPU_AUTO_DAY.predictor が ON のときだけ。既定はOFFで、デバッグの「昼能力」タブから決める）。選ぶ人は predictor.js の cpuPick。
   *  使う時刻は議論時間の前半〜中盤にばらける。1回だけ決める（人間と違って選び直さない）。使えない（酔い中・死亡・封印・独裁中など）ときは canUse で何もしない。beginDay・酔い覚め・ホスト引き継ぎから呼ぶ */
  net.cpuPredict = cpuPredict;   // テスト用に公開
  function cpuPredict() {
    const g = G();
    if (!net.isHost || !ONW.CPU_AUTO_DAY.predictor) return;   // 基本、CPUは昼能力を勝手に使わない（ONW.CPU_AUTO_DAY。predictor=予想屋）
    const pickFn = ONW.roleHook("predictor", "cpuPick");
    g.players.filter((p) => p.isCpu && !isProxyClient(g, p.id)).forEach((p) => {
      if (!pickFn || !ONW.predictor.canUse(g, p.id) || ONW.predictor.guessOf(g, p.id)) return;   // 使えない・すでに決めたCPUは予約しない
      const plan = (g.cpuPredictPlan = g.cpuPredictPlan || {}); if (plan[p.id]) return; plan[p.id] = true;   // 何度呼ばれても、1人につき予約は1つ
      const wait = CPU_THINK_MS + Math.floor(Math.random() * (g.timers.day || 60) * 500);   // 2秒〜 + 議論時間の半分までのどこか
      holdableTimeout(() => {
        const cur = G(); delete plan[p.id];
        if (cur !== g || g.phase !== PH().ONLINE_DAY || g.dictator || isDead(p.id) || !ONW.predictor.canUse(g, p.id)) return;
        ONW.predictor.apply(g, p.id, pickFn(ONW.cpu.kit, g, p));
      }, wait);
    });
  }
  /** CPUの勝負師が、昼の途中で勝利する陣営を予想する（ONW.CPU_AUTO_DAY.wagerer が ON のときだけ。既定はOFFで、デバッグの「昼能力」タブからも決められる。
   *   マイクラ版のCPUは通常プレイでは予想を決めないので、Web版も既定OFF。選ぶ選択肢は wagerer.js の cpuPick。1回だけ決める（人間と違って選び直さない） */
  net.cpuWagerer = cpuWagerer;   // テスト用に公開
  function cpuWagerer() {
    const g = G();
    if (!net.isHost || !ONW.CPU_AUTO_DAY.wagerer) return;   // 基本、CPUは昼能力を勝手に使わない（ONW.CPU_AUTO_DAY。wagerer=勝負師）
    const pickFn = ONW.roleHook("wagerer", "cpuPick");
    g.players.filter((p) => p.isCpu && !isProxyClient(g, p.id)).forEach((p) => {
      if (!pickFn || !ONW.wagerer || !ONW.wagerer.canUse(g, p.id) || ONW.wagerer.predictionOf(g, p.id)) return;   // 使えない・すでに決めたCPUは予約しない
      const plan = (g.cpuWagererPlan = g.cpuWagererPlan || {}); if (plan[p.id]) return; plan[p.id] = true;   // 何度呼ばれても、1人につき予約は1つ
      const wait = CPU_THINK_MS + Math.floor(Math.random() * (g.timers.day || 60) * 500);   // 2秒〜 + 議論時間の半分までのどこか
      holdableTimeout(() => {
        const cur = G(); delete plan[p.id];
        if (cur !== g || g.phase !== PH().ONLINE_DAY || g.dictator || isDead(p.id) || !ONW.wagerer.canUse(g, p.id)) return;
        hostWagerer(p.id, pickFn(ONW.cpu.kit, g, p));
      }, wait);
    });
  }
  /** CPUの心眼の人狼が、昼の途中で見抜く（ONW.CPU_AUTO_DAY.mind が ON のときだけ。既定はOFFで、デバッグの「昼能力」タブから発動する）。見抜く相手は mind_wolf.js の cpuPick。
   *  使う時刻は議論時間の前半〜中盤にばらける。使えない（酔い中・死亡・使用済み・独裁中など）ときは hostMind の検証で何も起きない。beginDay・酔い覚め・ホスト引き継ぎから呼ぶ */
  net.cpuMind = cpuMind;   // テスト用に公開
  net.hostMind = hostMind; net.mindShift = mindShift; net.soberUp = soberUp; net.resyncMsgs = resyncMsgs; net.specInfoMsg = specInfoMsg;   // テスト用に公開（4of4）
  function cpuMind() {
    const g = G();
    if (!net.isHost || !(ONW.CPU_AUTO_DAY.mind || ONW.CPU_AUTO_DAY.sense || ONW.CPU_AUTO_DAY.photo)) return;   // 基本、CPUは昼能力を勝手に使わない（ONW.CPU_AUTO_DAY。mind=心眼の人狼 / sense=感覚の占い師 / photo=三月なのかの写真撮影）
    g.players.filter((p) => p.isCpu && !isProxyClient(g, p.id)).forEach((p) => {
      const M = ONW.CPU_AUTO_DAY.sense && ONW.senseSeer.canUse(g, p.id) ? "sense_seer" : ONW.CPU_AUTO_DAY.photo && ONW.nanoka && ONW.nanoka.photoCanUse(g, p.id) ? "mitsuki_nanoka" : ONW.CPU_AUTO_DAY.mind && ONW.mindWolf.canUse(g, p.id) ? "mind_wolf" : null;   // いま使える方（昼能力の入口は共用）
      if (!M) return;
      const pickFn = ONW.roleHook(M, "cpuPick");
      const decide = () => (pickFn ? pickFn(ONW.cpu.kit, g, p) : null);
      if (!decide()) return;   // 使えない・相手がいない CPU は予約しない
      const plan = (g.cpuMindPlan = g.cpuMindPlan || {}); if (plan[p.id]) return; plan[p.id] = true;   // 酔い覚め・昼の入れ替えなど何度呼ばれても、1人につき予約は1つ（予約が動いたら外す）
      const wait = CPU_THINK_MS + Math.floor(Math.random() * (g.timers.day || 60) * 500);   // 2秒〜 + 議論時間の半分までのどこか
      holdableTimeout(() => {
        const cur = G(); delete plan[p.id];
        if (cur !== g || g.phase !== PH().ONLINE_DAY || g.dictator || isDead(p.id)) return;
        const t = decide();
        if (t) hostMind(p.id, t);
      }, wait);
    });
  }
  /** CPUの黒狐が、昼の途中で黒魔術を使う（cpuSheriff と同じ予約。ONW.CPU_AUTO_DAY.blackfox が ON のときだけ。既定はOFFで、デバッグの「昼能力」タブからも発動できる）。
   *  対象は黒狐ファイルの cpuPick（恋人の相方以外からランダム）。beginDay・酔い覚め・ホスト引き継ぎから呼ばれる */
  function cpuBlackFox() {
    const g = G();
    if (!net.isHost || !ONW.blackFox || !ONW.CPU_AUTO_DAY.blackfox) return;
    g.players.filter((p) => p.isCpu && !isProxyClient(g, p.id)).forEach((p) => {
      const decide = () => ONW.blackFox.cpuPick(ONW.cpu.kit, g, p);
      if (!ONW.blackFox.canUse(g, p.id) || !decide()) return;
      const wait = CPU_THINK_MS + Math.floor(Math.random() * (g.timers.day || 60) * 500);
      holdableTimeout(() => {
        const cur = G();
        if (cur !== g || g.phase !== PH().ONLINE_DAY || g.dictator || isDead(p.id)) return;
        const t = decide();
        if (t) hostBlackFox(p.id, t);
      }, wait);
    });
  }
  /** 能力ボタンのハイライト（docs/ability-highlight.md）: 昼能力・夜能力ボタンを、いま使える人にだけ光らせる。
   *  ・昼能力: 昼能力ボタンで開く役職（独裁者・保安官・フリーターの再就職など）の canUse のどれかが true（酔っ払いでなくても同じ）。使い終わる・使えなくなると消える。
   *  ・夜能力: 酔いが覚めて議論中に1回使える能力（g.morningAct が残っていて g.morningDone が false）。
   *  ・あとから能力が復活（調和開拓者・カルメンなど）して canUse が true / morningDone が false に戻れば、毎秒の判定でまた光る（役職側に特別な処理は要らない）。 */
  function dayUsableOne(id, ignoreSeal) {
    const g = G();
    if (ONW.hack && ONW.hack.isFakeUi(g, id)) return (ignoreSeal || !ONW.seal.of(g, id)) && !!ONW.hack.dayOk(g, id);
    const check = () => !!(ONW.dictator.canUse(g, id) || ONW.exchanger.canUse(g, id) || ONW.sheriff.canUse(g, id) || (ONW.vanity && ONW.vanity.canUse(g, id)) || (ONW.blackFox && ONW.blackFox.canUse(g, id)) || ONW.thief.canUse(g, id) || ONW.fairy.canUse(g, id) || ONW.icarus.canUse(g, id) || ONW.goranshin.canUse(g, id) || ONW.freeter.canRejob(g, id) || ONW.mindWolf.canUse(g, id) || ONW.senseSeer.canUse(g, id) || (ONW.nanoka && ONW.nanoka.photoCanUse(g, id)) || ONW.libra.canUse(g, id) || ONW.predictor.canUse(g, id) || (ONW.hokma && ONW.hokma.canUse(g, id)) || (ONW.agent && ONW.agent.canUse(g, id)) || (ONW.ratMadman && ONW.ratMadman.canUse(g, id)) || (ONW.sheepMadman && ONW.sheepMadman.canUse(g, id)) || (ONW.medium && ONW.medium.canUse(g, id)) || (ONW.counselor && ONW.counselor.canUse(g, id)) || (ONW.ren && ONW.ren.canUse(g, id)) || (ONW.psychologist && ONW.psychologist.canUse(g, id)) || (ONW.wagerer && ONW.wagerer.canUse(g, id)) || ONW.yomi.canUse(g, id));
    return (ignoreSeal || !ONW.seal.is(g, id)) && (ignoreSeal ? ONW.seal.ignoringSeal(check) : check());
  }
  /** クライアント側の封印・酔い・記憶喪失・ハッキングを一時的に外して fn を実行する（代行はエージェントの状態で判定） */
  function proxyBypassClient(g, client, fn) {
    const saved = {};
    ["drunkOverlay", "amnesiaOverlay", "cocktailDrunk"].forEach((k) => { if (g[k] && g[k][client]) { saved[k] = g[k][client]; delete g[k][client]; } });
    ["hackRole", "hackSource", "hackTarget"].forEach((k) => { if (g[k] && g[k][client]) { saved[k] = g[k][client]; delete g[k][client]; } });
    try { return ONW.seal.ignoringSeal(fn); }
    finally { Object.entries(saved).forEach(([k, v]) => { (g[k] = g[k] || {})[client] = v; }); }
  }
  /** エージェントがクライアントの昼能力を代行できるか */
  function proxyDayUsable(agent, ignoreSeal, cslot) {
    const g = G(), client = proxyClientSeat(g, agent);
    if (!client || proxyAgentBlocked(g, agent) || isDead(agent)) return false;
    if (!ignoreSeal && ONW.seal.is(g, agent)) return false;
    try {
      const slots = cslot ? [cslot] : chemSlots(g, client);
      return proxyBypassClient(g, client, () => slots.some((slot) => slot === "sub" ? ONW.chemical.withSlot(g, client, "sub", () => dayUsableOne(client, true)) : dayUsableOne(client, true)));
    } catch (e) { return false; }
  }
  function abilityHlOf(id) {
    const g = G();
    if (g.phase !== PH().ONLINE_DAY || !byId(id) || isDead(id)) return { d: false, n: false };
    if (ONW.hiddenDrunk(g, id) && !(ONW.hack && ONW.hack.isFakeUi(g, id))) return { d: false, n: false };   // 酔っ払いは酔いが覚めるまで、記憶喪失はずっと光らない（ハッキングと重なっても記憶喪失として自認するので光らない）
    const n = !!chainOf(g, id);
    let d = false;
    try {
      d = (!isProxyClient(g, id) && chemSlots(g, id).some((slot) => slot === "sub" ? ONW.chemical.withSlot(g, id, "sub", () => dayUsableOne(id)) : dayUsableOne(id))) || proxyDayUsable(id);   // ケミカルはどちらか使えれば光る。クライアント自身は光らず、エージェントが代行で光る
    } catch (e) { if (typeof console !== "undefined" && console.error) console.error("[abilityHl] " + id + " の判定で例外:", e); }
    // 昼能力・夜能力ボタン自体は消さない（作者訂正 2026-12-13: 消すのは切り替えボタンのほうで、
    // 片方だけ能力がある場合に切り替えボタンを出さないのは従来どおり。ボタンは常時両方出し、光り方だけ判定する）
    return { d, n, sw: null };
  }
  /** 昼の毎秒: ボタンの光り方が変わった人にだけ abhl を送る（force: 全員に送り直す） */
  function pushAbilityHl(force) {
    const g = G();
    if (!g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (proxyOf() && (g.proxyTell || []).length) {   // 昼にエージェント／クライアントになった人への知らせ
      const tells = g.proxyTell; g.proxyTell = [];
      tells.forEach((t) => { if (ONW.hiddenDrunk(g, t.to) || (ONW.hack && ONW.hack.isFakeUi(g, t.to))) return; const line = t.kind === "agent" ? proxyOf().agentLine(g, t.to) : proxyOf().CLIENT_LINE; if (line) send(t.to, { t: "proxyday", text: line, proxy: t.kind === "agent" }); });
    }
    g.hlSent = g.hlSent || {};
    g.players.forEach((p) => {
      if (p.isCpu) return;
      const h = abilityHlOf(p.id), px = !!proxyClientSeat(g, p.id), k = (h.d ? 1 : 0) + (h.n ? 2 : 0) + (px ? 4 : 0) + ":" + (h.sw || "");
      if (!force && g.hlSent[p.id] === k) return;
      g.hlSent[p.id] = k;
      send(p.id, { t: "abhl", d: h.d, n: h.n, sw: h.sw || null, p: px });
    });
  }
  /** 昼の毎秒の処理: 投票の予告と、酔い覚め（議論時間の半分が過ぎたとき） */
  function dayTick(remain) {
    const g = G();
    if (g.coffeeMute) Object.keys(g.coffeeMute).forEach((id) => { if (remain <= g.coffeeMute[id]) { delete g.coffeeMute[id]; const p = g.players.find((q) => q.id === id); if (p && !p.isCpu && !isDead(id)) send(id, { t: "coffeeend" }); } });   // ケセド: コーヒータイム終了（本人にだけ知らせる。CPUは黙って解除）
    if (remain <= 20) announceVotes();
    try { if (ONW.cpuTalk) ONW.cpuTalk.tick(g, remain); } catch (e) { if (typeof console !== "undefined" && console.error) console.error("[cpuTalk] 定期の議論発言で例外（続行します）:", e); }   // 数秒おきにCPUが議論に加わる（js/cpu-talk.js）
    if (!g.drunkSober && remain <= Math.floor(g.timers.day / 2)) { soberUp(); cpuSheriff(); cpuVanity(); cpuBlackFox(); cpuMind(); cpuLibra(); cpuPredict(); cpuWagerer(); cpuProxyDay(); }
    if (ONW.chesed && ONW.chesed.flushDay) ONW.chesed.flushDay(RC());   // ケセド: 昼に使われた分の知らせ（取りこぼし防止。最大1秒以内）
    hostBellDay();   // 鈴の巫女: 昼能力で鈴が鳴っていたら、最大1秒以内に知らせる
    hostBlackBirdDay();   // 黒鳥の狂人: 付与相手の役職変化で切り替え・第三陣営化で全体失敗通知（最大1秒以内）
    hostHakamoriDay();   // 墓守: 昼に墓地が荒らされていたら、最大1秒以内に知らせる（CPUの昼連鎖ぶんの取りこぼし防止）
    if (ONW.gunman) ONW.gunman.tick(RC(), remain);   // ガンマン: ランダムな時刻に0.5秒だけ開示
    if (ONW.agent && ONW.agent.syncSilentMark) ONW.agent.syncSilentMark(RC());   /* 代行者が入れ替わったら静観の🤐マークも移す（最大1秒以内） */
    pushAbilityHl();   // 昼能力・夜能力ボタンのハイライト（使い終わると消える / 能力が復活するとまた光る）
  }

  /** 酔いが覚めた人が、最終的な役職に応じて受け取る情報（夜に仲間などを知る役職の分）。中身は js/roles/<役職>.js の soberLines */
  function soberInfoLines(g, id, fin, opts) {
    const d = ONW.roleDef(fin);
    return d && d.soberLines ? d.soberLines(RC(), id, fin, opts) : [];   // opts.via="chain": 朝の連鎖（ドッペル・墓荒らし）で手にした分（バーテンダーはカクテルを渡さない）
  }
  /** 酔い覚めでペルソナだった人の仮面役職（演出用。ハッキング思い込みは偽の仮面、ケミカルの2枚目はその枚の仮面。記憶喪失経路は呼び出し側で渡さない） */
  function soberMask(g, id, role, slot) {
    if (!ONW.persona || role !== "persona") return null;
    if (ONW.hack && ONW.hack.isFakeUi(g, id)) return ONW.persona.fakeMask(g, id);
    return slot === "sub" && ONW.chemical && ONW.chemical.is(g, id) ? ONW.chemical.withSlot(g, id, "sub", () => ONW.persona.maskOf(g, id)) : ONW.persona.maskOf(g, id);
  }
  /** 酔いが覚めた人に、夜の始まりと同じ「カードがめくれる」演出をさせるための情報（初期役職の時点で見える人・墓地）。文章は出さない。中身は js/roles/<役職>.js の soberPeek */
  function soberPeek(g, id, fin) {
    const d = ONW.roleDef(fin), pk = d && d.soberPeek ? d.soberPeek(RC(), id, fin) : null;
    return pk && Object.keys(pk).length ? pk : null;
  }
  // 昼のうちに役職が動いたときの通知(後覚者・女王・スター・新聞配達員・従者)。中身は js/roles/<役職>.js のフック
  const dayShift = (before) => { chemHooks("dayShift", (h) => { try { h.fn(RC(), before); } catch (e) { if (typeof console !== "undefined" && console.error) console.error("[dayShift] " + h.id + " で例外（他の役職の通知は続けます）:", e); } }); mindShift(before); pushAbilityHl(); };   // 役職が入れ替わったら、能力ボタンのハイライトもその場で判定し直す（酔い覚めCPUの能力など、act を通らない入れ替えも拾う）   // 昼に役職が入れ替わって後覚者が絡んだとき。1役職のフックの例外で後続の通知（後覚者など）が止まらないよう、フックごとに隔離する（作者報告 2026-12-08: 酔い覚めグレムリンのコピーで後覚通知が出なかった疑い）
  function dayCheck(before) {   // 昼のうちに新しくスター・女王が分かった人へ。before: 動く前の g.currentRoles
    const g = G();
    if (g.phase !== PH().ONLINE_DAY) return;
    chemHooks("dayCheck", (h) => { try { h.fn(RC(), before); } catch (e) { if (typeof console !== "undefined" && console.error) console.error("[dayCheck] " + h.id + " で例外（他の役職の通知は続けます）:", e); } });   // dayShift と同じく、1役職の例外で後続を止めない
  }
  const dayNews = () => chemHooks("dayNews", (h) => h.fn(RC()));       // 新聞配達員を手にした / 酔いが覚めたとき
  const dayNotice = () => chemHooks("dayNotice", (h) => h.fn(RC()));   // 新しく従者通知が出る人へ
  /** 昼の議論時間の半分が過ぎた: 酔っ払いが覚め、その時点の最終役職を知る（能力のある役職なら昼のうちに1回使える） */
  function soberUp(only, memory) {   // only: 指定した1人だけ今すぐ覚ます（デバッグ・黄泉）。memory: 黄泉で記憶喪失が断ち切られた人（酔っていなくても最終役職・相方・能力を酔い覚めと同じ形で知らせる。作者決定 2026-12-11）
    const g = G();
    if (!only) g.drunkSober = true;
    if (g.phase !== PH().ONLINE_DAY) return;
    const ids = memory && only ? (isDead(only) ? [] : [only]) : g.players.map((p) => p.id).filter((id) => g.drunkOverlay && g.drunkOverlay[id] && !(g.drunkRevealed && g.drunkRevealed[id]) && !isDead(id) && (!only || id === only));   // 通常の酔い覚めは酔っ払いだけ（記憶喪失は黄泉で断ち切られたときだけここに来る）
    if (only && ONW.twins && ONW.twins.isMember(g, only)) ONW.twins.mates(g, only).forEach((m) => { if (!ids.includes(m) && !isDead(m) && (memory || (g.drunkOverlay && g.drunkOverlay[m] && !(g.drunkRevealed && g.drunkRevealed[m])))) ids.push(m); });   // 双子: 酔い覚めは同時（黄泉・デバッグの単独覚醒でも相方も覚める）
    if (!ids.length) return;
    if (ids.some((id) => g.drunkOverlay && g.drunkOverlay[id] && !(g.drunkRevealed && g.drunkRevealed[id]))) pushChat(null, "誰かの酔いが覚めたようです。", "sys");
    const wakeHead = (id) => memory && g.drunkOverlay && g.drunkOverlay[id] && !(g.drunkRevealed && g.drunkRevealed[id]) ? "酔いが覚め、記憶も戻りました。" : memory ? "記憶が戻りました。" : "酔いが覚めました。";
    const chemPeek = (pk, id) => { const xs = [...(pk.wolves || []), ...(pk.masons || []), ...(pk.twins || []), ...(pk.foxes || []), ...(pk.princesses || []), ...((pk.cmd || []).map((r) => r.id)), ...(pk.lawyerClient ? [pk.lawyerClient.id] : []), ...(pk.love ? [pk.love] : [])]; const c = [...new Set(xs)].filter((x) => x && x !== id && ONW.chemical && ONW.chemical.is(g, x)); if (c.length) pk.chem = c; return pk; };   // 相方演出の (+ケミカル) バッジ対象
    chemHooks("soberJudge", (h) => h.fn(RC(), ids));   // 破局師: 覚める人の中に破局師のカードがあれば、その時点の盤面で破局を判定（覚めた本人への💔は下の soberExtra）
    const cpuIds = [];
    g.drunkRevealed = g.drunkRevealed || {}; g.morningAct = g.morningAct || {}; g.morningDone = g.morningDone || {}; g.soberLines = g.soberLines || {};   // ホスト復帰・引き継ぎのあとでも、酔い覚めの記録の入れ物が無くて例外になり、酔い覚めの能力が出ない・ほかの人の酔いが覚めない、を防ぐ
    ids.forEach((id) => { try {
      g.drunkRevealed[id] = true;
      const shoePicker = !!(ONW.cinderella && ONW.cinderella.state(g) && ONW.cinderella.state(g).picker === id && g.drunkOverlay && g.drunkOverlay[id]);   /* ガラスの靴を拾った人が酔っていた: 覚めたときに通知と演出を出す */
      const shoeLines = shoePicker ? [ONW.cinderella.shoeText()] : [];
      const p = g.players.find((q) => q.id === id), fin = g.currentRoles[id], shown0 = ONW.matthias ? ONW.matthias.selfRole(g, id) : fin, shown = shown0 === "clone" && ONW.clone ? (ONW.clone.thoughtOf(g, id) || ONW.shownRole(shown0)) : ONW.shownRole(shown0);   // クローン: 思い込んでいる役職 / 娘ちゃん: なる前の役職として見せる（本人に通知しない。作者指示 2027-01-01）: 酔いが覚めても、本人には思い込んでいる役職が見える（docs/clone.md）
      const fa = ONW.mimic.actRole(g, id, fin), chain = isActive(fa) && !(ONW.roleDef(fa) || {}).noDayChain && !isProxyClient(g, id) ? fa : null;   // クライアントの能力は夜に代行済み（酔い覚めで二重に使わない）   // 模倣の人狼が酔い覚めた: 模倣先の能力を使える   // 酔い覚めの最終役職がドッペルゲンガーでも、議論中に1回コピーできる
      if (ONW.noteKnownRole && !(ONW.amnesia && ONW.amnesia.is(g, id)) && !(ONW.hack && ONW.hack.isFakeUi(g, id))) {   // 酔い覚めで最終役職を知った記録（本人通知の宛先判定 knowsOwnRole 用。記憶喪失・ハッキング思い込みでは本当の役職を知らない）
        ONW.noteKnownRole(g, id, shown0); if (fin !== "daughter") ONW.noteKnownRole(g, id, fa);   // 娘ちゃんは本人が知らないので、知った役職として記録しない
        const ov = ONW.chemical && ONW.chemical.ov ? ONW.chemical.ov(g, id) : null;
        if (ov) { ONW.noteKnownRole(g, id, ov.current); ONW.noteKnownRole(g, id, ONW.mimic.actRole(g, id, ov.current)); }
      }
      if (p.isCpu) { cpuIds.push(id); return; }
      // エージェント／クライアントの酔い覚め（作者仕様 2026-12-13）:
      // クライアントは役とクライアントであることの演出、エージェントはクライアントの役職を知り、夜能力ならボタンから代行できる
      const proxyLines = []; let proxyChain = null;
      if (proxyOf() && !(ONW.amnesia && ONW.amnesia.is(g, id)) && !(ONW.hack && ONW.hack.isFakeUi(g, id))) {
        if (isProxyClient(g, id) && proxyAgentSeat(g, id)) proxyLines.push(proxyOf().CLIENT_LINE);
        const client = proxyClientSeat(g, id);
        if (client) {
          const line = proxyOf().agentLine(g, id); if (line) proxyLines.push(line);
          chemSlots(g, client).forEach((cslot) => { const prep = () => { const fa2 = ONW.mimic.actRole(g, client, g.currentRoles[client]); if (isActive(fa2) && !(ONW.roleDef(fa2) || {}).noDayChain && !((g.morningAct || {})[client] && !(g.morningDone || {})[client])) { g.morningAct[client] = fa2; g.morningDone[client] = false; } }; if (cslot === "sub" && ONW.chemical && ONW.chemical.is(g, client)) ONW.chemical.withSlot(g, client, "sub", prep); else prep(); });
          proxyChain = chainOf(g, id);
          if (proxyChain) proxyLines.push("クライアントの夜能力を、議論中に代行できます。");
        }
      }
      if (ONW.chemical && ONW.chemical.is(g, id) && !(ONW.amnesia && ONW.amnesia.is(g, id))) {   // ケミカル＋酔っ払い: 2枚とも公開し、両方の能力を使える（ハッキングなら偽の2枚）
        const mate0 = ONW.loverMate(g, id), mp0 = mate0 && g.players.find((q) => q.id === mate0);
        const parts = ONW.chemical.displayChem(g, id, false, ["main", "sub"].map((slot) => {
          const build = () => {
            if (ONW.hack && ONW.hack.isFakeUi(g, id)) { const sf = ONW.hack.soberFake(RC(), p); return { slot, role: sf.role, persona: soberMask(g, id, sf.role), lines: sf.lines, chain: sf.chain, mimic: ONW.hack.cardMimic(g, id), peek: sf.peek || {} }; }
            const f2 = g.currentRoles[id], sh20 = ONW.matthias ? ONW.matthias.selfRole(g, id) : f2, sh2 = sh20 === "clone" && ONW.clone ? (ONW.clone.thoughtOf(g, id) || ONW.shownRole(sh20)) : ONW.shownRole(sh20);   // 娘ちゃんの枚は、なる前の役職として見せる（本人に通知しない）
            const fa2 = ONW.mimic.actRole(g, id, f2), ch2 = isActive(fa2) && !(ONW.roleDef(fa2) || {}).noDayChain && !isProxyClient(g, id) ? fa2 : null;
            if (ch2) { g.morningAct[id] = ch2; g.morningDone[id] = false; }
            const extras2 = ONW.roleHooks("soberExtra").map((h) => h.fn(RC(), id, f2) || {});
            const pk2 = soberPeek(g, id, f2) || {}; extras2.forEach((x) => Object.assign(pk2, x.peek || {}));
            return { slot, role: sh2, persona: soberMask(g, id, f2, slot), lines: [`あなたの最終的な役職は「${rn(sh2)}」です。`, ...soberInfoLines(g, id, f2), ...extras2.flatMap((x) => x.lines || []), ...(ch2 ? ["この能力を、議論中に1回だけ使えます。"] : [])], chain: ch2, mimic: ONW.mimic.view(g, id, f2), peek: pk2 };
          };
          return slot === "sub" ? ONW.chemical.withSlot(g, id, "sub", build) : build();
        }));
        const lines = [wakeHead(id), ...parts.flatMap((x) => x.lines), ...shoeLines, ...proxyLines, ...(mp0 ? [`あなたは ${ONW.chemical && ONW.chemical.tagName ? ONW.chemical.tagName(g, mate0, mp0.name) : mp0.name} と恋人です。`] : [])];
        g.soberLines[id] = [...lines]; lines.forEach((t) => hold(id, t));
        const first = parts.find((x) => x.chain) || parts[0], pk = Object.assign({}, ...parts.map((x) => x.peek || {})); if (mp0) pk.love = mate0; chemPeek(pk, id);
        const effChain = first.chain || (proxyChain && proxyChain.role) || null, effSlot = first.chain ? first.slot : proxyChain ? proxyChain.slot : first.slot;
        send(id, { t: "sober", shoe: shoePicker, role: parts[0].role, persona: (parts.find((x) => x.persona) || {}).persona || null, chem: parts.map((x) => ({ slot: x.slot, role: x.role, persona: x.persona || null, priKnown: x.priKnown, mimic: x.mimic || null })), mimic: parts[0].mimic, lines, chain: effChain, chainSlot: effSlot, draw: effChain ? (effSlot === "sub" ? ONW.chemical.withSlot(g, id, "sub", () => chainDraw(id, effChain)) : effSlot === "proxy:sub" ? ONW.chemical.withSlot(g, proxyChain.proxy, "sub", () => chainDraw(proxyChain.proxy, effChain)) : chainDraw(proxyChain && !first.chain ? proxyChain.proxy : id, effChain)) : null, peek: Object.keys(pk).length ? pk : null });
        return;
      }
      if (ONW.hack && ONW.hack.isFakeUi(g, id)) {   // 銀狼にハッキングされた酔っ払い: 偽の役職・偽の情報・偽の連鎖（本当の能力・情報は出さない。恋人は本物のまま）
        const sf = ONW.hack.soberFake(RC(), p), m2 = ONW.amnesia && ONW.amnesia.is(g, id) ? null : ONW.loverMate(g, id), q2 = m2 && g.players.find((q) => q.id === m2);   // 記憶喪失: 配布時の恋人は酔いが覚めても認識できない
        const l2 = [...sf.lines, ...shoeLines, ...(q2 ? [`あなたは ${ONW.chemical && ONW.chemical.tagName ? ONW.chemical.tagName(g, m2, q2.name) : q2.name} と恋人です。`] : [])];
        g.soberLines[id] = [...l2]; l2.forEach((t) => hold(id, t));
        const pkf = { ...(sf.peek || {}) }; if (q2) pkf.love = m2;
        send(id, { t: "sober", shoe: shoePicker, role: sf.role, persona: soberMask(g, id, sf.role), mimic: ONW.hack.cardMimic(g, id), lines: l2, chain: sf.chain, draw: sf.chain ? chainDraw(id, sf.chain) : null, peek: Object.keys(pkf).length ? pkf : null });
        return;
      }
      if (ONW.amnesia && ONW.amnesia.is(g, id)) {   // 記憶喪失＋酔っ払い: 覚めても役職は明かされず「？？？」＋知っている2人のまま。能力も使えない
        const l3 = ["酔いが覚めました。", ...ONW.amnesia.selfLines(g, id), ...shoeLines];
        g.soberLines[id] = [...l3]; l3.forEach((t) => hold(id, t));
        send(id, { t: "sober", shoe: shoePicker, role: "amnesia", mimic: null, lines: l3, chain: null, draw: null, peek: null, amnReveal: ONW.amnesia.reveal(g, id) });   // 酔っぱらい＋記憶喪失: 酔いが覚めると「？？？」で目覚め、そのとき知っている2人がめくれる（作者仕様 2026-12-13）
        return;
      }
      const mate = ONW.loverMate(g, id), mp = mate && g.players.find((q) => q.id === mate);
      const extras = ONW.roleHooks("soberExtra").map((h) => h.fn(RC(), id, fin) || {});   // 女王: 酔いが覚めた瞬間に、最終役職が村人陣営の人だけ、女王が誰か分かる
      const lines = [`${wakeHead(id)}あなたの最終的な役職は「${rn(shown)}」です。`, ...soberInfoLines(g, id, fin), ...extras.flatMap((x) => x.lines || []), ...shoeLines, ...proxyLines, ...(mp ? [`あなたは ${ONW.chemical && ONW.chemical.tagName ? ONW.chemical.tagName(g, mate, mp.name) : mp.name} と恋人です。`] : [])];
      if (chain) { g.morningAct[id] = chain; g.morningDone[id] = false; lines.push(`この能力を、議論中に1回だけ使えます。`); }
      g.soberLines[id] = [...lines];
      lines.forEach((t) => hold(id, t));
      const pk = soberPeek(g, id, fin) || {}; if (mp) pk.love = mate; extras.forEach((x) => Object.assign(pk, x.peek || {})); chemPeek(pk, id);   // 女王: 酔い覚めの瞬間に、女王のカードが表になる   // 恋人: 自分と相方のカードがハートでめくれる
      const effChain = chain || (proxyChain && proxyChain.role) || null, effSlot = chain ? "main" : proxyChain ? proxyChain.slot : null;
      send(id, { t: "sober", shoe: shoePicker, role: shown, persona: soberMask(g, id, fin), mimic: ONW.mimic.view(g, id, fin), lines, chain: effChain, chainSlot: effSlot, draw: effChain ? (effSlot === "proxy:sub" ? ONW.chemical.withSlot(g, proxyChain.proxy, "sub", () => chainDraw(proxyChain.proxy, effChain)) : chainDraw(chain ? id : proxyChain.proxy, effChain)) : null, peek: Object.keys(pk).length ? pk : null });
    } catch (e) { if (typeof console !== "undefined" && console.error) console.error("[soberUp] " + id + " の酔い覚めで例外（ほかの人は続行します）:", e); } });   // 1人の処理で例外が出ても、ほかの人の酔い覚めと、そのあとの処理を止めない
    if (ONW.smoke) ONW.smoke.late(RC());   // 煙幕の狂人: 酔いが覚めた煙幕の狂人がいるなら、この時点から煙幕（このあとの酔い覚めの公開は演出なし）
    // スター・パン屋: 酔いが覚めた瞬間に全員へ公開（スターは全員の画面でカードがめくれて裏に戻る / パンは焼けた通知）
    chemHooks("soberReveal", (h) => h.fn(RC(), ids));
    chemHooks("daySober", (h) => h.fn(RC()));   // 酔いが覚めた村人陣営の人には女王が誰か、酔いが覚めた女王は村人陣営の全員に知らせる
    hostMagicianDay();   // 酔い覚めの変化（ラッキーブロック等）で魔法使いが盗んでいたら、即時に知らせる
    // 酔いが覚めたCPUは、2秒考えてから能力を使う（昼が終わって投票へ進むときは、待たずにその場で使う: flushCpuSober）
    if (cpuIds.length) {
      const runCpu = () => {
        const g = G();
        const before = ONW.mimic.snap(g);   // 酔い覚めの瞬間にスターを持っていた人は上で公開済み。ここから動いた分を下で公開する（snap: 模倣の人狼の模倣先も一緒に控える）
        const safe = (name, f) => { try { f(); } catch (e) { if (typeof console !== "undefined" && console.error) console.error("[soberUp] " + name + " で例外（続行します）:", e); } };   // どこかで例外が出ても、あとの処理（特に酔い覚めCPUの発言 enqueue）を止めない
        safe("cpu.sober", () => ONW.cpu.sober(g, cpuIds));
        safe("mpLive", () => flushMpLive());   // 多重人格: 酔い覚めCPUの連鎖で起きた反転をリアルタイムに送る
        safe("cpuLateVisits", () => chemHooks("cpuLateVisits", (h) => h.fn(RC())));   // 酔いが覚めたCPUの訪問者が昼に訪問した: 訪問された人へも通知
        safe("applyTroublemakers", () => applyTroublemakers(g));
        safe("dayShift", () => dayShift(before));
        safe("dayCheck", () => dayCheck(before));   // 酔い覚めCPUの能力でスター・女王が新しく分かった人
        safe("enqueue", () => enqueue(ONW.cpu.plan(g, cpuIds)));   // 酔い覚めCPUのCO・結果の発言
        safe("soberTail", () => soberTail());        // CPUの能力で新聞配達員を手にした / 従者通知が出せるようになった場合
      };
      const w = { g, run: runCpu, timer: null };
      const armSober = () => { w.timer = setTimeout(() => { if (hideHeld) { armSober(); return; } cpuSoberWait = cpuSoberWait.filter((x) => x !== w); if (G() === g) runCpu(); }, hideHeld ? 500 : CPU_THINK_MS); };   // 別アプリで離れている間（ホストだけの試合）は発火を後ろ倒しにする。一時停止でタイマーを止めた分は resumeFromHide が仕掛け直す
      armSober();
      cpuSoberWait.push(w);
    }
    soberTail();
  }
  /** 酔い覚めのあとの共通の通知（新聞配達員の酔いが覚めた / 保留していた従者通知 / 観戦者への状況） */
  function soberTail() {
    dayNews();     // 新聞配達員の酔いが覚めた（CPUの酔い覚め後の能力で手にした場合も含む）: その瞬間に新聞が出る
    dayNotice();   // 酔いが覚めて、保留していた従者通知が出せるようになった人へ
    sendSpecInfo();
    rerender();
  }
  let cpuSoberWait = [];   // 2秒考えている最中の、酔い覚めCPUの能力 [{ g, run, timer }]
  /** 考え中の酔い覚めCPUの能力を、待たずに今すぐ使う（昼が終わって投票へ進むとき） */
  function flushCpuSober() {
    const list = cpuSoberWait; cpuSoberWait = [];
    list.forEach((w) => { clearTimeout(w.timer); if (G() === w.g && w.g.phase === PH().ONLINE_DAY) w.run(); });
  }
  function toDay() {
    const g = G();
    clearActWait(true);   // 朝の行動完了待ちの名残を消す（待機時間と昼の議論はタイマー）
    // 前のフェーズのタイマーが動いたままだと（ホストの「次へ」のスキップなど）、変化公開を待っている間も残り時間が減り、
    // 昼が始まった瞬間に満タンへ戻ってしまう。昼のタイマーは beginDay で始めるまで必ず止めておく
    stopTimer();
    if (g.dayStartId) { clearTimeout(g.dayStartId); g.dayStartId = null; g.dayBegin = null; }
    g.announced = false; g.holdUntil = 0; g.cpuQueue = []; g.cpuTalk = null;   // g.cpuTalk: CPUの会話の記憶（返事した人・疑いスコア。昼ごとに作り直す）
    g.hlSent = {};   // 能力ボタンのハイライトは昼の開始で全員いったん消え、毎秒の判定で付け直す
    sendAll({ t: "day", jump: !!net._jump });   // 「昼に / 夕に」で飛ぶときは、変化公開・新聞などの紙を出さない
    chemHooks("dayCurse", (h) => h.fn(RC()));   // 妖狐: 昼になった瞬間に呪殺（昼中死亡・後追い心中）
    sendSpec({ t: "specphase", phase: PH().ONLINE_DAY });
    sendSpecInfo();
    announceTransforms();
    sendBoard();
    chemHooks("dayStart", (h) => h.fn(RC()));   // カルメン: 村人陣営として囁かれた夜能力の人は、夜能力を昼にもう1回使える
    if (g.allDeadSkip) return;   // 昼になった瞬間の呪殺・後追い・心中・王国滅亡で全員が死んだ: 議論も投票もせず結果発表へ（skipIfAllDead が予約済み）
    // 変化公開が出終わってから、昼のタイマーとCPUの発言を始める（その間、タイマーは満タンのまま止まる）
    // 新聞配達員: 変化公開の紙のあとに、新聞の紙で「昨夜動いた役職」を出す。両方が終わってから昼のタイマーを始める
    let newsWait = 0;
    const smokeDay = !!(ONW.smoke && ONW.smoke.on(g));   // 煙幕: 変化公開のあとの紙・バナー（新聞・暴露・愉快犯・麻婆豆腐・パン）は出さない。中身は届いて情報確認に載る（クライアントが g.smokeOn で演出だけ飛ばす）ので、待ち時間も取らない
    { const w = chemHooks("dayAnnounce", (h) => h.fn(RC()) || 0); if (!smokeDay) newsWait += w; }   // 新聞配達員: 新聞の紙を出し、出終わるまでの待ち時間を返す
    const wait = net._jump ? 0 : (ONW.stage ? (ONW.stage.deckPaperMs ? ONW.stage.deckPaperMs(g.deckPaper) : 0) + (g.revealTransforms && ONW.stage.paperMs ? ONW.stage.paperMs(g.tfLines) : 0) : 0) + newsWait;   // 飛んでいる最中は紙の待ち時間なし
    const begin = beginDay;
    if (wait > 0) {
      g.remain = g.timers.day; sendAll({ t: "tick", sec: g.remain }); sendSpec({ t: "tick", sec: g.remain });
      g.dayBegin = begin;
      g.dayStartId = setTimeout(begin, wait);
    } else begin();
  }

  function toVote() { const g = G(); if (g.dictatorPending && ONW.dictator.finalizePending(g)) { pushChat(null, `独裁者 ${nameOf(g.dictator.by)} が独裁を宣言しました。議論を打ち切り、${g.dictator.targets.map(nameOf).join("・")} を独裁処刑します。`, "sys"); clearTimers(); haltClock(); g.foxVote = null; g.phase = PH().ONLINE_VOTE; sendAll({ t: "vote_start", dictator: true }); sendSpec({ t: "specphase", phase: PH().ONLINE_VOTE }); sendSpecInfo(); finishVoting(); return; } hostBlackBirdDay(); if (ONW.gunman) ONW.gunman.flush(RC()); flushCpuSober(); if (ONW.boarMadman) ONW.boarMadman.ensureBeforeVote(g).forEach((n) => send(n.seat, { t: "sealday", text: n.text, boarBanner: n.text })); beginVote(false); }   // 猪の狂人: 酔っていて夜能力を使わなかった分は投票開始前にランダムで強制選択し、本人に知らせる（作者仕様 2026-12-30）   // ガンマン: 昼に使った分も投票前に必ず開示 / カルメン独裁の1人目だけでも昼終了で確定
  /** 天秤で投票が制限されているときだけ、選ばれた2人のID（皿に載せる2人）。制限がなければ null（妖狐投票のあいだも null） */
  function libraIds(g) { return ONW.libra.limit(g) ? [g.libra.a, g.libra.b] : null; }
  /** 投票を始める。second: 妖狐投票のあとの本投票（もう妖狐投票は行わない）。生きている妖狐がいれば、先に妖狐投票（本投票と同じやり方・追放されるのは最多得票の妖狐だけ） */
  function beginVote(second) {
    const g = G();
    if (g.allDeadSkip) return;   // 全員死亡で結果発表へ向かっている
    clearTimers();
    g.votes = {}; g.voteClosed = false; g.emClosed = false; g.emSnap = {}; g.emSent = {};   // 選挙管理委員: 新しい投票の矢印は空から
    if (!second) g.foxVote = ONW.foxVote.needed(g) ? { active: true, completed: false } : null;
    const fox = !!(g.foxVote && g.foxVote.active);
    // デバッグで投票先を指定されたCPUはすぐ入れる。指定されていないCPUは、2秒考えてから入れる
    g.players.filter((p) => p.isCpu && !isDead(p.id)).forEach((p) => { if (g.debugOn && (g[dbgKey(g)] || {})[p.id]) castCpuVote(p); else scheduleCpuVote(p); });
    const forced = applyDebugVotes();
    sendAll({ t: "vote_start", fox, libra: libraIds(g), libraFox: !!(fox && g.libra), dead: (g.deadIds || []).slice() });   // libraFox: 天秤発動中の妖狐投票では制限が効かない旨の注記を出す（制限自体は libraIds=null で無効）
    if (!fox && g.libra && ONW.libra.canReselect && ONW.libra.canReselect(g, g.libra.by)) { const agentSeat = g.players.find((q) => proxyClientSeat(g, q.id) === g.libra.by); const cslot = chemSlots(g, g.libra.by).find((slot) => slotEff(g, g.libra.by, slot) === "libra") || "main"; send(agentSeat ? agentSeat.id : g.libra.by, { t: "libraagain", slot: agentSeat ? "proxy:" + cslot : cslot }); }   // カルメン天秤の選び直し（代行ならエージェントへ）
    emSync();
    sendSpec({ t: "specphase", phase: PH().ONLINE_VOTE });
    sendSpecInfo();
    forced.forEach((id) => send(id, { t: "forcevote", v: true }));
    phaseTimer(fox ? "foxvote" : "vote", g.timers.vote, finishVoting);
    if (forced.length && Object.keys(g.votes).length === g.players.length) finishVoting();
  }

  // ---- CPUの投票: 指定がなければ2秒考えてから入れる ----
  const cpuVoteWait = {};   // 席ID → タイマー（考えている最中のCPU）
  /** CPUが今すぐ票を入れる（まだ入れていない・生きているときだけ） */
  function castCpuVote(p) {
    const g = G();
    if (g.dukeMeeting && g.dukeMeeting.active) { if (g.dukeMeeting.ids.includes(p.id) && !g.votes[p.id]) g.votes[p.id] = ONW.demonDuke.cpuTarget(g, p, g.dukeMeeting.ids); return; }
    if (g.cinderellaVote && g.cinderellaVote.active) {   // シンデレラ投票のCPU: 知っているシンデレラがいればその人、いなければ自分以外のランダム（死亡していても投票する）
      if (p.id !== g.cinderellaVote.picker || g.votes[p.id]) return;
      const known = (g.cpuInfo && g.cpuInfo[p.id] && g.cpuInfo[p.id].known) || {};
      const hit = g.players.map((q) => q.id).filter((id) => id !== p.id && known[id] === "cinderella");
      const cands = hit.length ? hit : g.players.map((q) => q.id).filter((id) => id !== p.id);
      if (cands.length) g.votes[p.id] = ONW.utils.randomChoice(cands);
      return;
    }
    if (g.voteClosed) return;   // 締め切り後（選択フェーズ・会議カウントダウン中）はCPUも票を入れない
    if (isDead(p.id) || g.votes[p.id]) return;
    const fox = !!(g.foxVote && g.foxVote.active);
    let t = fox ? ONW.foxVote.cpuTarget(g, p) : ONW.cpu.announceVote(g, p).target;
    if (!fox && !ONW.libra.ok(g, p.id, t)) { const c = ONW.libra.voteTargets(g, p.id); t = c.length ? c[Math.floor(Math.random() * c.length)] : null; }   // 天秤: 選ばれた2人のどちらかにしか入れられない（候補が決まらなければ、制限の中からランダム。入れられる人がいなければ未投票）
    if (t && !isDead(t)) g.votes[p.id] = t;
  }
  function scheduleCpuVote(p) {
    const g = G();
    if (hideHeld) { heldCpuVotes.add(p.id); return; }   // 別アプリで離れている間（ホストだけの試合）はCPUの票の予約もしない。戻ってきたら resumeFromHide が仕掛け直す
    clearTimeout(cpuVoteWait[p.id]);
    cpuVoteWait[p.id] = setTimeout(() => {
      delete cpuVoteWait[p.id];
      if (G() !== g || g.phase !== PH().ONLINE_VOTE) return;
      castCpuVote(p);
      sendSpecInfo(); rerender();
      if (g.debugOn && Object.keys(g[dbgKey(g)] || {}).length && Object.keys(g.votes).length === g.players.length) finishVoting();   // 指定した票がそろったらそのまま結果へ（デバッグの今までの動き）
    }, CPU_THINK_MS);
  }
  /** 考え中のCPUの票を、待たずに今すぐ入れる（投票を終わらせるとき） */
  function flushCpuVotes() {
    const g = G();
    Object.keys(cpuVoteWait).forEach((id) => { clearTimeout(cpuVoteWait[id]); delete cpuVoteWait[id]; const p = g.players.find((q) => q.id === id); if (p) castCpuVote(p); });
  }
  /** まだ票のない生きているCPUに、今すぐ入れる（ホスト交代で、考え中の票が消えたとき） */
  function castMissingCpuVotes() { const g = G(); g.players.forEach((p) => { if (p.isCpu && !g.votes[p.id]) castCpuVote(p); }); }

  // ---- デバッグ: 投票先の指定（ホストのみ・debug.js から呼ぶ）----
  /** 指定した票の入れ物。妖狐投票の最中は g.dbgFoxVotes、通常投票は g.dbgVotes（妖狐がいるときだけ、妖狐投票と通常投票で別々に指定できる。
   *  今後、魔界公爵追放会議など投票が増えたら、ここに入れ物を足す） */
  function dbgKey(g) { return g.foxVote && g.foxVote.active ? "dbgFoxVotes" : "dbgVotes"; }
  /** 投票開始時に、指定済みの票を入れる。戻り値: 指定された人間のID */
  function applyDebugVotes() {
    const g = G(), ids = [];
    if (!g.debugOn) return ids;
    Object.entries(g[dbgKey(g)] || {}).forEach(([vid, tid]) => {
      const v = g.players.find((p) => p.id === vid);
      if (!v || !g.players.some((p) => p.id === tid)) return;   // デバッグの指定は自投票もできる（自分に入れる指定もそのまま入る）
      if (isDead(vid) || isDead(tid)) return;   // 死んだ人は投票できず、投票先にもできない（妖狐投票で死んだあとの本投票に、事前の指定票が残らないように）
      if (!ONW.libra.ok(g, vid, tid)) return;   // 天秤で制限された投票には、制限の外を指定しても入れない
      g.votes[vid] = tid;
      if (!v.isCpu) ids.push(vid);
    });
    return ids;
  }
  /** デバッグモード: ホストが酔っ払いのカードをダブルタップしたとき、その人だけ即座に酔いが覚める */
  /** デバッグ: ガンマンの人のカードをダブルタップすると、その人の未発動の狙撃が即開示される */
  net.debugGunman = function (id) {
    const g = G();
    if (!net.isHost || !g.debugOn || g.phase !== PH().ONLINE_DAY || !ONW.gunman) return false;
    return ONW.gunman.debugFire(RC(), id);
  };
  net.debugSober = function (id) {
    const g = G();
    if (!net.isHost || !g.debugOn || g.phase !== PH().ONLINE_DAY || !(g.drunkOverlay && g.drunkOverlay[id] && !(g.drunkRevealed && g.drunkRevealed[id]))) return false;
    soberUp(id);
    return true;
  };
  /** kind: "f" = 妖狐投票 / "d" = 魔界公爵追放会議 / それ以外 = 通常投票（true は妖狐投票・false は通常投票として受ける）。いま行われている投票と同じ種類のときだけ、その場で票に反映する */
  const dbgKind = (k) => (k === true ? "f" : k === "f" || k === "d" ? k : "v");
  const dbgMapKey = (k) => ({ f: "dbgFoxVotes", d: "dbgDukeVotes", v: "dbgVotes" }[dbgKind(k)]);
  net.debugVote = function (vid, tid, kind) {
    const g = G();
    if (!net.isHost || !g.debugOn || ![PH().ONLINE_DAY, PH().ONLINE_VOTE].includes(g.phase)) return;
    const v = g.players.find((p) => p.id === vid);
    if (!v) return;
    kind = dbgKind(kind);
    const fox = kind === "f", duke = kind === "d", map = (g[dbgMapKey(kind)] = g[dbgMapKey(kind)] || {});
    const dm = g.dukeMeeting && g.dukeMeeting.active ? g.dukeMeeting : null;
    const foxNow = !!(g.foxVote && g.foxVote.active);
    const voting = g.phase === PH().ONLINE_VOTE && (duke ? !!dm : fox ? foxNow && !(g.foxVote && g.foxVote.wait) : !foxNow && !dm && !g.voteClosed), was = !!map[vid];
    const okTarget = tid && g.players.some((p) => p.id === tid) && !isDead(vid) && !isDead(tid) && (duke ? (!dm || (dm.ids.includes(vid) && dm.ids.includes(tid))) : (fox || ONW.libra.ok(g, vid, tid)));   // 自投票もできる。天秤で制限中の通常投票は、制限の外（自投票を含む）を指定できない / 追放会議は生存者だけ
    if (okTarget) {
      map[vid] = tid;
      if (voting) { clearTimeout(cpuVoteWait[vid]); delete cpuVoteWait[vid]; }   // 指定されたので、考え中の票は取り消す
      if (kind === "v" && v.isCpu) { g.cpuVotePlan = g.cpuVotePlan || {}; g.cpuVotePlan[vid] = tid; (g.cpuRealVote = g.cpuRealVote || {})[vid] = tid; }
      if (voting) { g.votes[vid] = tid; if (!v.isCpu) send(vid, { t: "forcevote", v: true }); }
    } else {
      delete map[vid];
      if (kind === "v" && v.isCpu) { if (g.cpuVotePlan) delete g.cpuVotePlan[vid]; if (g.cpuRealVote) delete g.cpuRealVote[vid]; }
      if (v.isCpu) { if (voting) { delete g.votes[vid]; if (!duke) scheduleCpuVote(v); } }
      else if (voting && was) { delete g.votes[vid]; send(vid, { t: "forcevote", v: false }); }
    }
    const need = duke && dm ? dm.ids.length : g.players.length;
    emSync();
    if (voting && Object.keys(g.votes).length === need) finishVoting(); else rerender();
  };
  net.debugVoteAll = function (tid, kind) { G().players.forEach((p) => net.debugVote(p.id, tid, kind)); };   // 指定した人にも入れる（その人は自投票になる）
  /** 「自投票」: 全員が自分に入れる */
  net.debugVoteSelf = function (kind) { G().players.map((p) => p.id).forEach((id) => net.debugVote(id, id, kind)); };
  /** 「2/2 自投票」: 席の順に2人ずつ組にして、組の1人目が自投票、2人目が1人目に入れる（2人が2票ずつ。人数が奇数なら最後の1人は自投票） */
  net.debugVoteTwoTwo = function (kind) {
    const ids = G().players.map((p) => p.id);
    for (let i = 0; i < ids.length; i += 2) { net.debugVote(ids[i], ids[i], kind); if (ids[i + 1]) net.debugVote(ids[i + 1], ids[i], kind); }
  };
  net.debugVoteClearAll = function (kind) { Object.keys(G()[dbgMapKey(kind)] || {}).forEach((id) => net.debugVote(id, null, kind)); };
  /** デバッグモードのON/OFFなど、ロビーの表示を全員に反映する */
  net.syncLobby = function () { if (net.isHost) { broadcastLobby(); rerender(); } };

  /** 変化公開のスキップ（ホストのダブルタップ）: 全員の紙を飛ばし、昼のタイマーも紙が収まったらすぐ始める */
  net.skipPaper = function () {
    const g = G();
    if (!net.isHost || (g.phase !== PH().ONLINE_DAY && g.phase !== PH().ONLINE_VOTE)) return;
    sendAll({ t: "tfskip" }); sendSpec({ t: "tfskip" });
    ONW.stage.skipPaper();
    if (g.dayStartId && g.dayBegin) {
      clearTimeout(g.dayStartId);
      const b = g.dayBegin;
      g.dayStartId = setTimeout(b, 1100);   // 紙が下の欄に収まるのを待ってから昼を始める
    }
  };

  /** 結果発表のスキップ（ホストのみ。作者指示 2026-12-18）: 全員ぶん最終形へ飛ばす（変化公開の紙のスキップと同じ形） */
  net.skipResult = function () {
    const g = G();
    if (!net.isHost || !g.result) return;
    if (g.phase !== PH().ONLINE_RESULT && !(g.phase === PH().ONLINE_SPECTATE && g.specPhase === PH().ONLINE_RESULT)) return;
    sendAll({ t: "resskip" }); sendSpec({ t: "resskip" });
    if (ONW.stage) ONW.stage.skipResult();
  };

  /** 画面ごとの「次へ」（ホストのみ。タイマーを待たずに進めるスキップ） */
  const effPhase = (g) => (g.phase === PH().ONLINE_SPECTATE && g.specPhase ? g.specPhase : g.phase);   // 観戦中のホストは画面用に phase が online_spectate へ化ける（実フェーズは specPhase）。進行系は実フェーズで見る
  net.hostNext = function () {
    const g = G(), ph = effPhase(g);
    if (!net.isHost) return;
    if (g.gameMode === "ww" && g.wwState && ONW.wwHost) { ONW.wwHost.next(g); return; }   // 人狼モード: 専用エンジンのスキップ
    if (ph === PH().ONLINE_ROLE) toNight();
    else if (ph === PH().ONLINE_NIGHT) toMorning();
    else if (ph === PH().ONLINE_MORNING) { if (g.settling) toDay(); else toSettle(); }
    else if (ph === PH().ONLINE_DAY) toVote();
    else if (ph === PH().ONLINE_VOTE) { if (ghostAsking()) Object.keys(g.ghostAsk).forEach(ghostAuto); else if (detAsking()) Object.keys(g.detAsk).forEach(detAuto); else if (chainAsking()) Object.keys(g.strawAsk).forEach(autoAsk); else finishVoting(); }   // 名探偵の推理・道連れ・暗殺を選んでいる最中のスキップ: 選んでいる人を自動で進める   // 道連れ・暗殺を選んでいる最中のスキップ: 選んでいる人をランダムで進める
    else if (ph === PH().ONLINE_RESULT) net.returnToRoom();
  };

  /** スキップメニューの「朝に / 昼前に / 昼に / 夕に」（ホストのみ・先へ進むだけ）。いまの進行位置: 0=役職配布 1=夜 2=朝 3=待機時間 4=昼の演出待ち(変化公開・新聞など) 5=昼の議論 6=投票 (それ以外は -1) */
  net.stageIdx = function () {
    const g = G(), P = PH(), ph = effPhase(g);
    if (ph === P.ONLINE_ROLE) return 0;
    if (ph === P.ONLINE_NIGHT) return 1;
    if (ph === P.ONLINE_MORNING) return g.settling ? 3 : 2;
    if (ph === P.ONLINE_DAY) return g.dayStartId && g.dayBegin ? 4 : 5;
    if (ph === P.ONLINE_VOTE) return 6;
    return -1;
  };
  net.JUMP_TARGET = { morning: 2, settle: 3, day: 5, vote: 6 };   // 朝=朝の開始 / 昼前=待機時間の開始 / 昼=演出のあとの議論の開始 / 夕=投票の開始
  net.jumpTo = function (key) {
    const g = G(), goal = net.JUMP_TARGET[key];
    if (!net.isHost || !goal || g.allDeadSkip || g.gameMode === "ww") return;   // 人狼モードではONWの飛び先は使わない
    net._jump = true;
    try { jumpLoop(goal); } finally { net._jump = false; }
  };
  function jumpLoop(goal) {
    for (let guard = 0; guard < 8; guard++) {
      const cur = net.stageIdx();
      if (cur < 0 || cur >= goal) return;
      if (cur === 0) toNight();
      else if (cur === 1) toMorning();
      else if (cur === 2) toSettle();
      else if (cur === 3) toDay();
      else if (cur === 4) { if (goal === 5) { net.skipPaper(); return; } toVote(); }   // 昼の演出を飛ばして議論へ（紙が収まってから始まる）/ 投票へ
      else if (cur === 5) toVote();
    }
  }

  // ---- 本人の操作 ----
  /** 本人の操作をホストへ送る。ホストが落ちて再接続中の間は捨てずに溜めておき、新しいホストにつながった瞬間に送り直す（ホストが落ちてもCO・投票・能力が消えないように。作者要望 2026-12-08） */
  net.chemSwitch = function (slot) {
    const g = G();
    if (!g.chemSlots || !g.chemSlots.some((c) => c.slot === slot)) return;
    g.chemSels = g.chemSels || {}; g.chemSels[g.chemSlot || "main"] = g.nightSel || { players: [], graves: [] };
    g.chemSlot = slot;
    const c = g.chemSlots.find((x) => x.slot === slot);
    g.actRole = c.actRole; g.nightDone = !g.chemSlots.some((x) => x.act);
    g.cosplayCards = c.cosplay ? c.cosplay.cards : null;
    g.nightSel = g.chemSels[slot] || { players: [], graves: [] };
    if (ONW.stage && ONW.stage.sync) ONW.stage.sync(g);
    rerender();
  };
  function hostSend(msg) {
    const gg = G();
    if (msg && msg.t === "act" && msg.kind !== "actdone" && msg.slot === undefined && gg && (gg.myChem || gg.chemSlots || gg.proxyDay)) {
      // スロットは能力の種類ごとに決める。chemdaypick（昼能力の候補確認）はスロットで包むと候補判定がずれるので付けない。
      // 夜の選択(sel)は夜画面で選んだ側、連鎖(mchain)は連鎖能力の側、昼能力は昼能力で選んだ側。
      // 全部 chemSlot 1つで刻印すると、夜に sub を選んだあと昼能力が開かない／昼と夜を切り替えると確定が反対側のスロットへ行く
      const DAY_KINDS = ["dictopen", "dictate", "exchange", "libra", "predict", "shoot", "blackfox", "steal", "barrier", "hide", "yomi", "icarus", "goranshin", "sheep", "medium", "counsel", "ren", "psy", "hokma", "agent", "wagerer", "rejob", "mind"];
      if (msg.kind === "chemdaypick") { /* スロットなし */ }
      else if (msg.kind === "mchain") msg.slot = gg.chainSlot || gg.chemSlot || "main";
      else if (DAY_KINDS.includes(msg.kind)) msg.slot = gg.chemDaySlot || gg.chemSlot || "main";
      else msg.slot = gg.chemSlot || "main";
    }
    if (net.isHost) { hostRecv(net.selfSeat, msg); return; }
    const c = net.hostConn;
    if (c && c.open) { try { c.send(msg); return; } catch (e) {} }
    // 送り先が無い: 部屋にいて再接続の途中なら溜める（部屋にいない状態の操作は溜めない）
    if (net.rec || (net.code && net.selfSeat)) {
      net.pendingActs = net.pendingActs || [];
      if (net.pendingActs.length < 50) net.pendingActs.push(msg);
    }
  }
  /** 溜まっていた操作を、新しいホストへまとめて送り直す（welcome のあとに呼ぶ） */
  function flushActs() {
    const q = net.pendingActs || [];
    if (!q.length) return;
    const c = net.hostConn;
    if (!c || !c.open) return;   // まだ送れない: 溜めたまま次を待つ
    net.pendingActs = [];
    q.forEach((m) => { try { c.send(m); } catch (e) {} });
  }
  net.__hostSend = { send: hostSend, flush: flushActs };   // テスト用に公開
  /** 朝に能力を使う（墓荒らしが交換した後の役職）。選んだ内容を送ると、その場で結果が返る */
  net.morningUse = function () {
    const g = G(), sel = g.nightSel || { players: [], graves: [] };
    if (!g.morningChain || g.morningChainDone || !selComplete(g.morningChain, sel)) return;
    if (g.phase === PH().ONLINE_MORNING && g.settling) return;   // 待機時間は受け付けられない（昼の議論中に使う）
    const msg = { t: "act", kind: "mchain", slot: g.chainSlot || g.chemSlot || "main", sel: { players: [...sel.players], graves: [...sel.graves], pick: Number.isInteger(sel.pick) ? sel.pick : null } };
    hostSend(msg);
  };
  /** 夜の選択を送る（朝まで何度でも変更できる）。sel: { players: [id...], graves: [index...] } */
  net.setSel = function (sel) {
    const g = G();
    // role: いま選んでいる能力の役職。ホスト側でスロット位置がずれていても、役職からスロットを決め直せるようにする
    const msg = { t: "act", kind: "sel", role: g.actRole || null, sel: { players: [...(sel.players || [])], graves: [...(sel.graves || [])], pick: Number.isInteger(sel.pick) ? sel.pick : null } };
    hostSend(msg);
  };

  /** 独裁者: 昼能力ボタンを押した（使える人だけ、ホストから dictok が返ってカード選択が開く） */
  net.dictOpen = function (slot) {
    const g = G();
    if (!slot && g.libraAgain && g.chemDaySlot) slot = g.chemDaySlot;
    else if (!slot && (g.myChem || g.proxyDay)) { hostSend({ t: "act", kind: "chemdaypick" }); return; }
    const msg = { t: "act", kind: "dictopen" };
    if (slot) msg.slot = slot;
    hostSend(msg);
  };
  /** 独裁者: 選んだ相手を独裁処刑にする（確定） */
  /** フリーター: 再就職先を選んで確定（昼能力） */
  net.rejob = function (target) {
    const msg = { t: "act", kind: "rejob", target };
    hostSend(msg);
  };
  /** 心眼の人狼: 最終役職を見抜く相手を選んで確定（昼能力） */
  net.mind = function (target) {
    const msg = { t: "act", kind: "mind", target };
    hostSend(msg);
  };
  /** 交換者: 選んだ2人の票数を入れ替える（確定） */
  net.exchange = function (a, b) {
    const msg = { t: "act", kind: "exchange", a, b };
    hostSend(msg);
  };
  /** 天秤: 選んだ2人に投票対象を制限する（確定。昼に1回だけ。取り消せない。議論を打ち切ってすぐ投票に移る） */
  net.libra = function (a, b) {
    const msg = { t: "act", kind: "libra", a, b };
    hostSend(msg);
  };
  /** 予想屋: 死ぬと思う人（ids。0人も可）を保存する。タップのたびに送る。close=true は「確定して閉じる」。投票が始まるまで何度でも送り直せる */
  net.predict = function (ids, close) {
    const msg = { t: "act", kind: "predict", ids: [...(ids || [])], close: !!close };
    hostSend(msg);
  };
  /** 保安官: 選んだ相手を撃つ（確定。昼に1回だけ。取り消せない） */
  net.shoot = function (target) {
    const msg = { t: "act", kind: "shoot", target };
    hostSend(msg);
  };
  /** 黒狐: 選んだ相手に黒魔術を使う（確定。昼に1回だけ。取り消せない） */
  net.blackFox = function (target) {
    const msg = { t: "act", kind: "blackfox", target };
    hostSend(msg);
  };
  /** 盗賊: 選んだ相手の票数を1票盗む（確定。昼に1回だけ。取り消せない） */
  net.steal = function (target) {
    const msg = { t: "act", kind: "steal", target };
    hostSend(msg);
  };
  /** 妖精さん: 選んだ相手にバリアを付与する（確定。昼に1回だけ。取り消せない） */
  net.barrier = function (target) {
    const msg = { t: "act", kind: "barrier", target };
    hostSend(msg);
  };
  /** 鼠の狂人: 選んだ相手のカードの裏に逃げ込む（確定。昼に1回だけ。取り消せない） */
  net.hide = function (target) {
    const msg = { t: "act", kind: "hide", target };
    hostSend(msg);
  };
  /** 黄泉: 選んだ相手(自分も可)の状態を断ち切る（確定。昼に1回だけ。取り消せない） */
  net.yomi = function (target) {
    const msg = { t: "act", kind: "yomi", target };
    hostSend(msg);
  };
  /** イカロス: 選んだ相手に票を分け与える（確定。使い切るまで何度でも別の人に使える。取り消せない） */
  net.icarus = function (target) {
    const msg = { t: "act", kind: "icarus", target };
    hostSend(msg);
  };
  net.goranshin = function (target) {   // 御乱心: 投票先を変える相手を選んで使う
    const msg = { t: "act", kind: "goranshin", target };
    hostSend(msg);
  };
  net.sheep = function (target) {   // 羊の狂人: 迷える子羊にする相手を選んで使う
    const msg = { t: "act", kind: "sheep", target };
    hostSend(msg);
  };
  net.medium = function (target) {   // 霊媒師: 霊媒する死亡者を選んで使う
    const msg = { t: "act", kind: "medium", target };
    hostSend(msg);
  };
  net.ren = function (target) {   // レン: 変化を調べる相手を選んで使う（複数回使える）
    const msg = { t: "act", kind: "ren", target };
    hostSend(msg);
  };
  net.counsel = function (target) {   // カウンセラー: 更生させる相手を選んで使う
    const msg = { t: "act", kind: "counsel", target };
    hostSend(msg);
  };
  net.psy = function (a, b) {   // 心理士: 検査する2人を選んで使う
    const msg = { t: "act", kind: "psy", a, b };
    hostSend(msg);
  };
  /** ホクマー: 議論時間を10秒短縮する（確定。対象なし。何度でも使える。取り消せない） */
  net.hokma = function () {
    const msg = { t: "act", kind: "hokma" };
    hostSend(msg);
  };
  /** 代行者: 指令対象を確認する（確定。対象なし。「対象を守れ」の指令のときだけ） */
  net.agent = function () {
    const msg = { t: "act", kind: "agent" };
    hostSend(msg);
  };
  /** 勝負師: 勝利すると思う陣営を選ぶ（key = 選択肢のキー。昼時間中なら何度でも選び直せる） */
  net.wagerer = function (key) {
    const msg = { t: "act", kind: "wagerer", key };
    hostSend(msg);
  };
  /** 代行者（思い込み）: 守る対象を選んで使う（偽の昼能力。効果なし） */
  net.agentFake = function (target) {
    const msg = { t: "act", kind: "agent", target };
    hostSend(msg);
  };
  net.dictate = function (target) {
    const msg = { t: "act", kind: "dictate", target };
    hostSend(msg);
  };

  net.sendChat = function (text) {
    text = String(text || "").trim();
    if (!text) return;
    { const gw = G();   // 人狼モード: 狼チャンネル選択中は狼チャットへ、それ以外は全体（死亡者・観戦者は霊界）
      if (gw.gameMode === "ww" && gw.inGame && (gw.wwView || gw.wwState)) {
        if (gw.wwChannel === "wolf" && gw.wwView && gw.wwView.canWolfChat) { hostSend({ t: "wwolfchat", text }); return; }
        hostSend({ t: net.canGhost() ? "ghost" : "chat", text });
        return;
      }
    }
    if (G().whisperMode && G().myWhisper && !G().isDead && !net.canGhost()) { hostSend({ t: "whisperchat", text }); return; }   // 囁き送信（議論中だけ。ホストでも判定する）
    if (G().tpMode && G().myTelepathy && G().myTelepathy.length > 1 && !G().isDead && !net.canGhost()) { const m = { t: "tpchat", text }; hostSend(m); return; }   // テレパシー送信（口封じ・コーヒー・代行者の沈黙は効かない。マイクラ版準拠）
    if (G().muzzled && !net.canGhost()) return;   // 口封じされている人は議論に発言できない（昼中に死亡した人・観戦者の霊界チャットは口封じと関係なく使える）
    if (!net.canGhost() && ONW.stage && ONW.stage.coffeeLeft && ONW.stage.coffeeLeft(G()) !== null) return;   // ケセド: コーヒータイム中は議論に発言できない（ホストからも coffeenote が届く）
    const msg = { t: net.canGhost() ? "ghost" : "chat", text };   // 観戦者・死亡者の発言は霊界チャットへ
    hostSend(msg);
  };

  /** ロビーチャット: 「〇〇が入力中」の表示用。ホストが入力中の人の名前を集めて全員へ配る。
   *  入力中の人がいる間は2.5秒ごとに同じ内容でも配り直す: 名前集合が変わらないと配り直さない作りだと、
   *  受け手の表示が「最終受信から5秒」で消えてしまい、打ち続けている間も表示が消えたまま戻らなかった（作者報告 2026-11-26「やっぱり出ない」の一因） */
  let lobbyTypingTimer = null;
  function broadcastLobbyTyping(force) {
    const g = G(), now = Date.now();
    const names = Object.entries(g.lobbyTyping || {}).filter(([, at]) => now - at < 4500).map(([id]) => { const p = byId(id); return p ? p.name : null; }).filter(Boolean);
    const key = names.slice().sort().join("\n");
    if (!force && key === g.lobbyTypingSent) { scheduleLobbyTypingRefresh(names); return; }
    g.lobbyTypingSent = key;
    sendAll({ t: "lobbytyping", names }); sendSpec({ t: "lobbytyping", names });
    if (ONW.ui && ONW.ui.updateLobbyTyping) { g.lobbyTypingNames = names; g.lobbyTypingAt = Date.now(); ONW.ui.updateLobbyTyping(); }   // ホスト自身の画面
    scheduleLobbyTypingRefresh(names);
  }
  function scheduleLobbyTypingRefresh(names) {
    if (lobbyTypingTimer) { clearTimeout(lobbyTypingTimer); lobbyTypingTimer = null; }
    if (names && names.length) lobbyTypingTimer = setTimeout(() => { lobbyTypingTimer = null; broadcastLobbyTyping(true); }, 2500);   // 入力中の人がいる間だけ、期限切れの掃除と表示の維持を兼ねて配り直す
  }
  /** ロビーチャットの受信確認待ち（cid → {done, timer}）。ホストの ack が来たら done(true)、約3秒来なければ done(false) */
  net._lobbyAckWaiters = {};
  net._lobbyAck = function (cid) {
    const w = cid && net._lobbyAckWaiters[cid];
    if (!w) return;
    delete net._lobbyAckWaiters[cid];
    clearTimeout(w.timer);
    w.done(true);
  };
  /** ロビーチャットを送る（ロビー画面の入力欄から）。onDone は「ホストに届いたか」の確定通知（true=届いた）。
   *  接続の open 表示だけでは死んだ接続への送信も成功扱いになり文章だけ消える（無言ロスト）ため、必ず ack で確定させる */
  net.sendLobbyChat = function (text, onDone) {
    text = String(text || "").trim();
    if (!text) return false;
    const cid = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const msg = { t: "lobbychat", text, cid };
    if (net.isHost) { hostRecv(net.selfSeat, msg); if (onDone) onDone(true); return true; }   // ホスト自身はその場で届いた扱い
    if (net.hostConn && net.hostConn.open) {
      if (onDone) net._lobbyAckWaiters[cid] = { done: onDone, timer: setTimeout(() => { delete net._lobbyAckWaiters[cid]; onDone(false); }, 3000) };
      net.hostConn.send(msg);
      return true;
    }
    return false;   // 接続が切れている/再接続中: 送れたことにしない（呼び出し側が文章を残して知らせる。onDone は呼ばれない）
  };
  /** ロビーチャット: 入力中かどうかをホストへ知らせる */
  net.sendLobbyTyping = function (on) {
    const msg = { t: "lobbytyping", on: !!on };
    if (net.isHost) hostRecv(net.selfSeat, msg); else if (net.hostConn && net.hostConn.open) net.hostConn.send(msg);
  };

  net.sendCo = function (text, claim, setRole, flag, short, ch) {
    if (G().muzzled) return;   // 口封じされている人はCO・結果開示ができない
    if (ONW.stage && ONW.stage.coffeeLeft && ONW.stage.coffeeLeft(G()) !== null) return;   // ケセド: コーヒータイム中はCO・結果開示ができない
    const msg = { t: "co", text, short: short ? String(short).slice(0, 80) : "", claim, setRole, hold: flag === "hold" || flag === "holddisclose", disclose: flag === "disclose" || flag === "holddisclose", info: flag === "info" };
    if (ch && Array.isArray(ch.path) && ch.path.length >= 2) { msg.chain = ch.path.slice(0, 6); msg.cid = ch.cid || 0; }   // 連鎖CO（墓荒らし→ドッペル→占い師など）: CO履歴で1件にまとめるための経路
    const dupKey = [msg.text, msg.short, msg.setRole || "", msg.hold ? 1 : 0, msg.disclose ? 1 : 0, JSON.stringify(msg.claim || null)].join("\u0001"), now = Date.now();
    if (net._lastCo && net._lastCo.key === dupKey && now - net._lastCo.at < 800) return;   // ボタンの二重タップ・二重発火で同じCOを続けて送らない
    net._lastCo = { key: dupKey, at: now };
    if (setRole) G().myCo = setRole;
    hostSend(msg);
  };

  net.releaseCoHold = function () {   // COボタンを途中で閉じた/戻った: CPUの発言を最大25秒止めていた待ちを解除する
    const msg = { t: "corelease" };
    hostSend(msg);
  };

  /** CO取り消し（作者指示 2026-12-15）: seg を指定したらそのCO、指定なしは直近のCOを取り消す。
   *  そのCOの結果開示も含めてCO状況から消え、「〇〇のCOを取り消しました。」がチャットに流れる */
  net.cancelCo = function (seg) {
    if (G().muzzled) return;   // 口封じされている人はCO取り消しもできない（発言できないため）
    if (ONW.stage && ONW.stage.coffeeLeft && ONW.stage.coffeeLeft(G()) !== null) return;   // ケセド: コーヒータイム中も同じ
    const now = Date.now();
    if (net._lastCoCancel && now - net._lastCoCancel < 800) return;   // 二重タップで次のCOまで消さない
    net._lastCoCancel = now;
    hostSend({ t: "cocancel", seg: typeof seg === "number" ? seg : null });
  };

  net.detGuess = function (picks) {   // 名探偵: 推理を確定して送る（picks = { 席のID: 役職ID }）
    const msg = { t: "detguess", picks };
    hostSend(msg);
  };

  net.ghostGuess = function (pick) {   // 探偵の亡霊: 推理を確定して送る（pick = { target: 席のID, text: 入力した役職名 }）
    const msg = { t: "ghostguess", target: pick && pick.target, text: pick && pick.text != null ? String(pick.text) : "" };
    hostSend(msg);
  };
  net.strawPick = function (target) {   // わら人形: 道連れにする相手を送る
    const g = G();
    if (!g.strawPick || !g.strawPick.some((c) => c.id === target)) return;
    g.strawPick = null;
    const msg = { t: "strawpick", target };
    hostSend(msg);
  };
  net.vote = function (target) {   // target: 投票先のID / null（未投票に戻す）。最終的な票はタイマー終了時に数える
    const g = G();
    if (g.voted) return;
    if (g.cinderellaVotePicker) { if (g.cinderellaVotePicker !== net.myId()) return; }   // シンデレラ投票は拾い主だけ（死亡していても可）
    else if (g.isDead) return;   // 死亡者は投票できない（妖狐投票で死んだあとの通常投票も）
    if (g.dukeIds && !g.dukeIds.includes(net.myId())) return;   // 魔界公爵追放会議は生存者だけ
    if (g.voteClosed && !g.dukeIds && !g.cinderellaVotePicker) return;   // 締め切り後の選択フェーズ中は票先を変えられない
    if (g.strawWait || g.detWait || g.ghostWait || g.foxVoteWait) return;           // デバッグでホストが固定した票は変えられない
    const msg = { t: "vote", target: target || null };
    hostSend(msg);
    rerender();
  };

  // ---- ホストが操作を判定 ----
  /** 夜の結果は朝まで預かる */
  function hold(id, text) { const g = G(); if (net._proxyReply && id === net._proxyReply.client) id = net._proxyReply.agent;   // 代行中: 結果文の記録もエージェント側へ（クライアントの情報確認に漏らさない）
    (g.nightResults[id] = g.nightResults[id] || []).push(text); }

  const coRecent = {}, CO_DUP_MS = 1500;   // 席ごとの直近のCO（二重受信の除去用）
  /** 誰かが能力を使った（act）直後に、全員の能力ボタンのハイライトを判定し直す。
   *  他の人の能力（交換・怪盗・酔い覚めの能力など）で自分が昼能力を使えるようになったとき、毎秒の判定を待たずその場で光る。 */
  const PROXY_DAY_KINDS = ["dictopen", "dictate", "exchange", "libra", "predict", "shoot", "blackfox", "steal", "barrier", "yomi", "icarus", "goranshin", "hokma", "agent", "rejob", "mind", "hide", "sheep", "medium", "counsel", "ren", "psy", "wagerer"];
  /** エージェント代行の操作をクライアント席で実行する（返事は send のリダイレクトでエージェントへ） */
  function proxyHostAct(agent, d) {
    const g = G(), client = proxyClientSeat(g, agent);
    if (!client || proxyAgentBlocked(g, agent) || isDead(agent)) return;
    const slot = String(d.slot || "proxy");
    let cslot = slot.startsWith("proxy:") ? slot.slice(6) : "main";
    // 夜の選択は、クライアント側のスロット位置がずれていても能力の役職から決め直す（ケミカル優先カードの入れ替え対策）
    if (d.kind === "sel" && d.role && ONW.chemical && ONW.chemical.is(g, client) && slotUi(g, client, cslot) !== d.role) {
      const other = cslot === "sub" ? "main" : "sub";
      if (slotUi(g, client, other) === d.role) cslot = other;
    }
    // 対象選択はエージェント目線: エージェント自身は選べない（黄泉・予想屋など自分を選べる能力は除く）。クライアントは選べる
    if (d.kind !== "yomi" && d.kind !== "predict" && (d.target === agent || d.a === agent || d.b === agent)) return;
    if (d.kind === "mchain" && d.sel && (d.sel.players || []).includes(agent) && !(((ONW.roleDef((g.morningAct || {})[client]) || {}).stagePick || {}).self)) return;
    const mods = ["sheriff", "vanity", "dictator", "exchanger", "thief", "fairy", "icarus", "goranshin", "freeter", "mindWolf", "senseSeer", "libra", "yomi", "ratMadman", "sheepMadman", "medium", "counselor", "ren", "psychologist", "blackFox"];
    const patched = [];
    mods.forEach((name) => {
      const mod = ONW[name];
      if (!mod || typeof mod.targets !== "function") return;
      const orig = mod.targets;
      mod.targets = function (gg, id, ...rest) {
        const r = orig.call(this, gg, id, ...rest);
        if (id !== client || !Array.isArray(r)) return r;
        const out = r.filter((x) => x !== agent);
        if (!isDead(client) && !out.includes(client)) out.push(client);
        return out;
      };
      patched.push([mod, orig]);
    });
    const prevReply = net._proxyReply, prevView = net._proxyView;
    net._proxyReply = { client, agent }; net._proxyView = agent;
    try {
      const run = () => hostRecvMain(client, { ...d, slot: cslot });
      proxyBypassClient(g, client, () => { if (cslot === "sub" && ONW.chemical && ONW.chemical.is(g, client)) ONW.chemical.withSlot(g, client, "sub", run); else run(); });
    } finally {
      net._proxyReply = prevReply; net._proxyView = prevView;
      patched.forEach(([mod, orig]) => { mod.targets = orig; });
      // 連鎖の結果記録はエージェント側へ移す（クライアントの再入室で漏れないように）
      if ((g.morningAck || {})[client]) { g.morningAck[agent] = [...(g.morningAck[agent] || []), ...g.morningAck[client]]; delete g.morningAck[client]; }
      if ((g.soberLines || {})[client] && d.kind === "mchain") { g.soberLines[agent] = [...(g.soberLines[agent] || []), ...g.soberLines[client]]; delete g.soberLines[client]; }
    }
  }
  function hostRecv(id, d) {
    const g = G();
    if (ONW.matchLog) ONW.matchLog.inbound(id, d);
    let recvError = null;
    try {
      if (d && d.t === "act" && d.kind === "actdone") hostRecvMain(id, d);   // 行動完了は本人の席の操作（ケミカルのスロット・代行に回さない）
      else if (d && d.t === "act" && typeof d.slot === "string" && d.slot.startsWith("proxy") && (d.kind === "sel" || d.kind === "mchain" || PROXY_DAY_KINDS.includes(d.kind))) proxyHostAct(id, d);   // エージェント代行
      else if (d && d.t === "act" && d.kind === "dictopen" && isProxyClient(g, id) && proxyClientSeat(g, id)) hostRecvMain(id, { t: "act", kind: "chemdaypick" });   // クライアント兼エージェント: 自分の能力ではなく代行の候補を開く
      else if (d && d.t === "act" && (d.kind === "sel" || d.kind === "mchain" || PROXY_DAY_KINDS.includes(d.kind)) && isProxyClient(g, id) && !(ONW.hack && ONW.hack.isFakeUi(g, id))) { /* クライアント自身は能力を使えない */ }
      else if (d && d.t === "act" && d.kind === "chemdaypick") hostRecvMain(id, d);   // 昼能力の候補確認は両スロットを見るので、sub で包まない
      else if (d && d.t === "act" && d.kind === "mchain" && ONW.chemical && ONW.chemical.is(g, id)) {
        // 連鎖能力のスロットはホスト側の記録で決め直す（優先カードの入れ替えでクライアントの chainSlot と
        // 実際のカードの位置がずれていると、確定が空のスロットへ行って使えない）
        const pend = (slot) => { const get = () => !!(g.morningAct || {})[id] && !(g.morningDone || {})[id]; return slot === "sub" ? ONW.chemical.withSlot(g, id, "sub", get) : get(); };
        const req = d.slot === "sub" ? "sub" : "main";   // 提示されたスロットを尊重する（表示順は優先秘匿で並べ替わるため main 固定だと提示と実行が食い違う。2026-12-13）
        const slot = pend(req) ? req : pend(req === "sub" ? "main" : "sub") ? (req === "sub" ? "main" : "sub") : req;
        if (slot === "sub") ONW.chemical.withSlot(g, id, "sub", () => hostRecvMain(id, { ...d, slot })); else hostRecvMain(id, { ...d, slot });
      }
      else if (d && d.t === "act" && d.kind === "sel" && ONW.chemical && ONW.chemical.is(g, id)) {
        // 夜の選択のスロットは、能力の役職から決め直す（優先カードの入れ替えでクライアントの chemSlot と
        // 実際のカードの位置がずれていると、選んだ対象が反対側の能力へ入って「選んだ判定にならない」）
        let slot = d.slot === "sub" ? "sub" : "main";
        if (d.role && slotUi(g, id, slot) !== d.role) {
          const other = slot === "sub" ? "main" : "sub";
          if (slotUi(g, id, other) === d.role) slot = other;
        }
        if (slot === "sub") ONW.chemical.withSlot(g, id, "sub", () => hostRecvMain(id, { ...d, slot })); else hostRecvMain(id, { ...d, slot });
      }
      else if (d && d.t === "act" && d.slot === "sub" && ONW.chemical && ONW.chemical.is(g, id)) ONW.chemical.withSlot(g, id, "sub", () => hostRecvMain(id, d));
      else hostRecvMain(id, d);
      if (ONW.chemical) ONW.chemical.normalizeAll(g);
    } catch (e) { recvError = e; throw e; } finally { if (ONW.matchLog) ONW.matchLog.inboundDone(id, d, recvError); if (d && d.t === "act") { try { pushAbilityHl(); } catch (e) { if (typeof console !== "undefined" && console.error) console.error("[abilityHl]", e); } } }
  }
  function hostRecvMain(id, d) {
    const g = G();
    const byId = (x) => g.players.find((p) => p.id === x);
    const role = g.initialRoles[id];
    if (g.gameMode === "ww" && g.wwState && ONW.wwHost && ["wwact", "wwvote", "wwhand", "wwturn", "wwolfchat", "wwco", "wwreveal", "chat", "ghost"].includes(d.t)) { ONW.wwHost.recv(g, id, d); return; }   // 人狼モード: 操作・チャットは専用エンジンが判定する（弁明・質問の発言制限も含む）

    if (d.t === "act" && d.kind === "actdone") {   // 行動完了ボタン: 生きている人間（会議中は参加者）だけ数える。返事は本人だけへ（他の人には誰が完了したか見せない）
      if (actWait && d.wk === actWait.kind && actRequiredIds(g, actWait.kind).includes(id)) {
        actWait.done[id] = true;
        g.actWaitSnap = { kind: actWait.kind, done: actWait.done };
        scheduleSnap();
        send(id, { t: "actwait", on: true, kind: actWait.kind, need: true, done: true });
        checkActWait();
      }
      return;
    }
    if (d.t === "act" && d.kind === "chemdaypick" && g.phase === PH().ONLINE_DAY && byId(id) && !isDead(id) && ((ONW.chemical && ONW.chemical.is(g, id)) || proxyClientSeat(g, id))) {
      if (ONW.amnesia && ONW.amnesia.is(g, id) && !(ONW.hack && ONW.hack.isFakeUi(g, id))) return;
      ONW.chemical.normalizeAll(g);   // 同優先度の2枚でも、候補の slot と実際のカードがずれないよう先に優先カードを確定する
      let slots = (ONW.chemical && ONW.chemical.is(g, id) ? ["main", "sub"] : ["main"]).map((slot) => {
        const build = () => { const hr = ONW.hack && ONW.hack.isFakeUi(g, id) ? g.hackRole[id] : null; const cli = hr === "proxy_agent" && ONW.hack.proxyClientOf ? ONW.hack.proxyClientOf(g, id) : null; return { slot, role: ONW.shownRole(cli ? cli.role : hr || g.currentRoles[id]), label: cli ? `${rn(ONW.shownRole(cli.role))}（代行）` : undefined, usable: !isProxyClient(g, id) && dayUsableOne(id), could: !isProxyClient(g, id) && dayUsableOne(id, true) }; };   // エージェント思い込みのスロットは「クライアント役職（代行）」と出す
        return slot === "sub" ? ONW.chemical.withSlot(g, id, "sub", build) : build();
      });
      if (ONW.chemical && ONW.chemical.is(g, id)) slots = ONW.chemical.displayChem(g, id, false, slots);   // 本人向け表示では常時、並びで優先を漏らさない
      { const client = proxyClientSeat(g, id);   // エージェント代行の昼能力も候補に入れる（「保安官（代行）」）。クライアントがケミカルなら両スロット分（作者仕様 2026-12-13: どっちも昼なら切り替えボタンあり、片方だけならなし）
        if (client) chemSlots(g, client).forEach((cslot) => {
          const crole = ONW.shownRole(ONW.chemical && ONW.chemical.is(g, client) ? ONW.chemical.roleAt(g, client, cslot) : g.currentRoles[client]);
          slots.push({ slot: "proxy:" + cslot, role: crole, label: `${rn(crole)}（代行）`, usable: proxyDayUsable(id, false, cslot), could: proxyDayUsable(id, true, cslot) });
        }); }
      const usable = slots.filter((c) => c.usable);
      if (usable.length >= 2) { send(id, { t: "chemdaypick", slots: usable }); return; }   // 両方使えるときだけ、どちらを使うか選ばせる
      // 片方だけ（昼能力がない・使用済み・奪われた側は候補にしない）: 選択ボタンは出さず、残った方の通常の昼能力UIをそのまま開く。
      // 封印で両方使えないときも、封印がなければ使えた側で通常の封印通知へ進める
      const auto = (usable[0] || slots.find((c) => c.could) || {}).slot || null;
      send(id, { t: "chemdaypick", slots: null, auto });
      if (auto) {
        if (String(auto).startsWith("proxy")) proxyHostAct(id, { t: "act", kind: "dictopen", slot: auto });
        else {
          const open = () => hostRecvMain(id, { t: "act", kind: "dictopen", slot: auto });
          if (auto === "sub") ONW.chemical.withSlot(g, id, "sub", open); else open();
        }
      }
      return;
    }
    // 独裁者の昼能力: 押したとき(dictopen)に本人だけ「使える」と返す（使えない人には何も返さない = 押しても何も起きない） / 確定したとき(dictate)に独裁処刑を宣言する
    if (d.t === "act" && d.kind === "dictopen" && g.phase === PH().ONLINE_DAY && byId(id) && !isDead(id) && ONW.hack && ONW.hack.isFakeUi(g, id)) { const fm = ONW.hack.dayOk(g, id); if (fm) send(id, ONW.seal.of(g, id) ? { t: "sealday", text: ONW.seal.dayText(g, id) } : fm); return; }   // 銀狼にハッキングされた人: 思い込んでいる役職の昼能力の画面だけ開く（本当の役職の昼能力は使えない。使えない役職なら何も返さない）
    if (d.t === "act" && d.kind === "dictopen") {   // 昼能力ボタン: 独裁者(dictok) / 再就職できるフリーター(rejobok) にだけ返す。どちらでもない人には何も返さない
      if (g.phase === PH().ONLINE_DAY && byId(id) && ONW.amnesia && ONW.amnesia.is(g, id)) return;   // 記憶喪失: 昼能力は使えない。何も返さない（返すと元の役職に昼能力があることが透ける）
      if (g.phase === PH().ONLINE_DAY && byId(id) && ONW.seal.is(g, id)) {   // 封印されている: 封印を無視すれば使えた人にだけ「使用できません」を返す（使えない人には何も返さない = 役職が透けない）
        const could = ONW.seal.ignoringSeal(() => ONW.dictator.canUse(g, id) || ONW.exchanger.canUse(g, id) || ONW.sheriff.canUse(g, id) || (ONW.vanity && ONW.vanity.canUse(g, id)) || (ONW.blackFox && ONW.blackFox.canUse(g, id)) || ONW.thief.canUse(g, id) || ONW.fairy.canUse(g, id) || ONW.icarus.canUse(g, id) || ONW.goranshin.canUse(g, id) || ONW.freeter.canRejob(g, id) || ONW.mindWolf.canUse(g, id) || ONW.senseSeer.canUse(g, id) || (ONW.nanoka && ONW.nanoka.photoCanUse(g, id)) || ONW.libra.canUse(g, id) || ONW.predictor.canUse(g, id) || (ONW.hokma && ONW.hokma.canUse(g, id)) || (ONW.agent && ONW.agent.canUse(g, id)) || (ONW.sheepMadman && ONW.sheepMadman.canUse(g, id)) || (ONW.medium && ONW.medium.canUse(g, id)) || (ONW.counselor && ONW.counselor.canUse(g, id)) || (ONW.ren && ONW.ren.canUse(g, id)) || (ONW.psychologist && ONW.psychologist.canUse(g, id)) || (ONW.wagerer && ONW.wagerer.canUse(g, id)) || ONW.yomi.canUse(g, id));
        if (could) send(id, { t: "sealday", text: ONW.seal.dayText(g, id) });
        return;
      }
      if (g.phase === PH().ONLINE_VOTE && byId(id) && ONW.libra.canReselect && ONW.libra.canReselect(g, id)) { send(id, { t: "libraok", on: true, role: ONW.libra.roleOf(g, id) }); return; }
      if (g.phase === PH().ONLINE_DAY && byId(id)) { if (ONW.dictator.canUse(g, id)) send(id, { t: "dictok", on: true }); else if (ONW.exchanger.canUse(g, id)) send(id, { t: "exchok", on: true, role: ONW.exchanger.roleOf(g, id) }); else if (ONW.sheriff.canUse(g, id)) send(id, { t: "sheriffok", on: true }); else if (ONW.vanity && ONW.vanity.canUse(g, id)) send(id, { t: "sheriffok", on: true }); else if (ONW.blackFox && ONW.blackFox.canUse(g, id)) send(id, { t: "blackfoxok", on: true }); else if (ONW.thief.canUse(g, id)) send(id, { t: "thiefok", on: true }); else if (ONW.fairy.canUse(g, id)) send(id, { t: "fairyok", on: true }); else if (ONW.icarus.canUse(g, id)) send(id, { t: "icarusok", on: true, max: ONW.icarus.maxPer(g, id) }); else if (ONW.goranshin.canUse(g, id)) send(id, { t: "goranshinok", on: true }); else if (ONW.freeter.canRejob(g, id)) send(id, { t: "rejobok", on: true }); else if (ONW.mindWolf.canUse(g, id)) send(id, { t: "mindok", on: true, role: "mind_wolf" }); else if (ONW.senseSeer.canUse(g, id)) send(id, { t: "mindok", on: true, role: "sense_seer" }); else if (ONW.nanoka && ONW.nanoka.photoCanUse(g, id)) send(id, { t: "mindok", on: true, role: "mitsuki_nanoka" }); else if (ONW.libra.canUse(g, id)) send(id, { t: "libraok", on: true, role: ONW.libra.roleOf(g, id) }); else if (ONW.predictor.canUse(g, id)) { const cur = ONW.predictor.guessOf(g, id) || []; send(id, { t: "predok", on: true, sel: cur }); } else if (ONW.yomi.canUse(g, id)) send(id, { t: "yomiok", on: true }); else if (ONW.hokma && ONW.hokma.canUse(g, id)) send(id, { t: "hokmaok", on: true }); else if (ONW.agent && ONW.agent.canUse(g, id)) send(id, { t: "agentok", on: true }); else if (ONW.ratMadman && ONW.ratMadman.canUse(g, id)) send(id, { t: "ratok", on: true }); else if (ONW.sheepMadman && ONW.sheepMadman.canUse(g, id)) send(id, { t: "sheepok", on: true }); else if (ONW.medium && ONW.medium.canUse(g, id)) send(id, { t: "mediumok", on: true, targets: ONW.medium.targets(g, id) }); else if (ONW.counselor && ONW.counselor.canUse(g, id)) send(id, { t: "counselok", on: true }); else if (ONW.ren && ONW.ren.canUse(g, id)) send(id, { t: "renok", on: true, remain: ONW.ren.remainOf(g, id) }); else if (ONW.psychologist && ONW.psychologist.canUse(g, id)) send(id, { t: "psyok", on: true, remain: ONW.psychologist.limit(g, id) - ONW.psychologist.usedCount(g, id) }); else if (ONW.wagerer && ONW.wagerer.canUse(g, id)) send(id, { t: "wagererok", on: true, options: ONW.wagerer.options(g), cur: ONW.wagerer.predictionOf(g, id) }); }
      return;
    }
    if (d.t === "act" && ONW.hack && ["dictate", "exchange", "libra", "predict", "shoot", "blackfox", "steal", "barrier", "yomi", "icarus", "goranshin", "hokma", "agent", "rejob", "mind", "hide", "sheep", "medium", "counsel", "ren", "psy", "wagerer"].includes(d.kind) && ONW.hack.isFakeUi(g, id)) { if (g.phase === PH().ONLINE_DAY && byId(id) && !isDead(id)) hostFakeDay(id, d); return; }   // 銀狼にハッキングされた人の昼能力: 本当の能力は使えず、思い込みの偽の昼能力だけ（効果なし）
    if (d.t === "act" && d.kind === "mind") { if (byId(id)) hostMind(id, d.target); return; }
    if (d.t === "act" && d.kind === "rejob") { if (byId(id)) hostRejob(id, d.target); return; }
    if (d.t === "act" && d.kind === "dictate") { if (byId(id)) hostDictate(id, d.target); return; }
    if (d.t === "act" && d.kind === "exchange") { if (byId(id)) hostExchange(id, d.a, d.b); return; }
    if (d.t === "act" && d.kind === "libra") { if (byId(id)) hostLibra(id, d.a, d.b); return; }
    if (d.t === "act" && d.kind === "predict") { if (byId(id)) hostPredict(id, d.ids, d.close); return; }   // 予想屋: 死ぬと思う人を選ぶ（タップのたびに保存。close=true は「確定して閉じる」）
    if (d.t === "act" && d.kind === "shoot") { if (byId(id)) { if (ONW.vanity && ONW.vanity.canUse(g, id)) hostVanity(id, d.target); else hostSheriff(id, d.target); } return; }   // ヴァニティも保安官と同じ「撃つ」操作（ホストが最終役職で振り分ける）
    if (d.t === "act" && d.kind === "blackfox") { if (byId(id)) hostBlackFox(id, d.target, d.slot); return; }   // 黒狐の昼能力「黒魔術」
    if (d.t === "act" && d.kind === "steal") { if (byId(id)) hostThief(id, d.target); return; }
    if (d.t === "act" && d.kind === "barrier") { if (byId(id)) hostFairy(id, d.target); return; }
    if (d.t === "act" && d.kind === "hide") { if (byId(id)) hostRat(id, d.target); return; }
    if (d.t === "act" && d.kind === "yomi") { if (byId(id)) hostYomi(id, d.target); return; }
    if (d.t === "act" && d.kind === "icarus") { if (byId(id)) hostIcarus(id, d.target); return; }
    if (d.t === "act" && d.kind === "goranshin") { if (byId(id)) hostGoranshin(id, d.target); return; }
    if (d.t === "act" && d.kind === "sheep") { if (byId(id)) hostSheep(id, d.target); return; }
    if (d.t === "act" && d.kind === "medium") { if (byId(id)) hostMedium(id, d.target); return; }
    if (d.t === "act" && d.kind === "counsel") { if (byId(id)) hostCounselor(id, d.target); return; }
    if (d.t === "act" && d.kind === "psy") { if (byId(id)) hostPsychologist(id, d.a, d.b); return; }
    if (d.t === "act" && d.kind === "ren") { if (byId(id)) hostRen(id, d.target); return; }
    if (d.t === "act" && d.kind === "hokma") { if (byId(id)) hostHokma(id); return; }
    if (d.t === "act" && d.kind === "agent") { if (byId(id)) hostAgent(id); return; }
    if (d.t === "act" && d.kind === "wagerer") { if (byId(id)) hostWagerer(id, d.key); return; }

    if (d.t === "act" && d.kind === "mchain" && ((g.phase === PH().ONLINE_MORNING && !g.settling) || g.phase === PH().ONLINE_DAY) && (g.morningAct || {})[id] && !(g.morningDone || {})[id] && byId(id) && !isDead(id)) {   // 死んだ人は能力を使えない
      if (ONW.hack && ONW.hack.isFakeChain(g, id)) { hostFakeChain(id, d); return; }
      if (ONW.amnesia && ONW.amnesia.is(g, id)) return;   // 記憶喪失: 朝の連鎖・酔い覚めの能力は使えない   // 銀狼にハッキングされた人の偽の連鎖: 本物の処理は通さず、偽の結果だけ（盤面は動かない）
      // 朝に使う能力（墓荒らしが交換した後の役職）: 選んだ瞬間に実行して結果を返す。朝の時点の実際のカードを見る・動かす
      const before = ONW.mimic.snap(g);   // 動く前の盤面（模倣の人狼の模倣先も一緒に控える）
      const mpBefore = ONW.multiPersona ? ONW.multiPersona.beforeAbility(g) : null;   // 多重人格: その能力で新しくなった人（パッチで拾った等）はその能力では反転しない
      const me = byId(id), ar = g.morningAct[id], sel = d.sel || {}, label = rn(ar);
      const selfOk = !!((ONW.roleDef(ar) || {}).stagePick || {}).self;   // シャッフラーは自分も選べる（stagePick.self）
      const okP = (x) => typeof x === "string" && (x !== id || selfOk) && !!byId(x) && !isDead(x);   // 昼に酔いが覚めて使う能力: すでに死んでいる人は選べない
      const okG = (x) => Number.isInteger(x) && x >= 0 && x < g.center.length;
      const players = [...new Set((sel.players || []).filter(okP))], graves = [...new Set((sel.graves || []).filter(okG))];
      // 能力の中身は js/roles/<役職>.js の morning.run（結果の文章・演出・次に使える能力を返す。選択が足りなければ null）
      const mc = (ONW.roleDef(ar) || {}).morning, c = Object.assign(RC(), { id, me, ar, sel, label, players, graves });
      const asMimic = ONW.mimic.isMimic(g, id, g.currentRoles[id]) && ONW.mimic.roleOf(g, id) === ar;   // 墓荒らし・ドッペルで手にした模倣の人狼・開拓者が、模倣先・運命の能力を使う
      const sealSeat = net._proxyReply && net._proxyReply.client === id ? net._proxyReply.agent : id;   // 代行: 封印判定はエージェント側
      const sealedFail = !!(mc && mc.run) && ONW.seal.failIfSealed(g, sealSeat, ar, { hold: () => {}, mimic: asMimic ? g.currentRoles[id] : false, owner: id, attempted: players.length > 0 || graves.length > 0 || Number.isInteger(sel.pick) });   // 封印されている人の朝の連鎖は失敗（結果文はこの返事で返す）
      const rabbitFail = !sealedFail && !!(mc && mc.run) && !!ONW.rabbitMadman && ONW.rabbitMadman.failIfHidden(g, id, players, label);   // 兎の狂人: 朝の連鎖でも、草むらに隠れた人を対象にしていたら失敗（マイクラ版 failRabbitHiddenNightTarget）
      const res = sealedFail ? { lines: [ONW.seal.failText(g, id)], reveal: ONW.seal.revealFail(sealSeat, ONW.seal.byRole(g, sealSeat)), nextChain: null, failed: true } : rabbitFail ? { lines: [ONW.rabbitMadman.FAIL_TEXT], reveal: ONW.rabbitMadman.reveal(g, "fail"), nextChain: null, failed: true } : mc && mc.run ? (asMimic ? ONW.mimic.quietLogs(g, () => mc.run(c), id, g.currentRoles[id]) : mc.run(c)) : null;   // 模倣した能力の夜ログは夜行動結果に残す（名乗りは模倣の人狼）
      if (!res || !res.lines) return;
      if (!res.failed && ONW.noteKnownRole) { ONW.noteKnownRole(g, id, g.currentRoles[id]); ONW.noteKnownRole(g, id, ONW.mimic.eff(g, id)); }   // 朝・昼の連鎖で知って手に入れた役職（本人通知の宛先判定 knowsOwnRole 用）
      if (ONW.multiPersona) ONW.multiPersona.onAbility(g, id, ar, "day", mpBefore);   // 多重人格: 朝の連鎖・昼の酔い覚めの能力も反転トリガー（リアルタイムで裏返る。封印・草むらで失敗してもマイクラ版は actionDone が立つ。通知は ack のあとに送る）
      if (g.phase === PH().ONLINE_MORNING && !res.failed) { ONW.newsNote(g, asMimic ? g.currentRoles[id] : ar); ONW.observeNote(g, id, players, graves, ar); }   // 模倣した能力は新聞に「模倣の人狼」が載る   // 鍵師のロックで失敗した能力は載らない   // 朝のうちに使った能力も新聞に載る（昼に酔いが覚めてからの能力は載らない）
      if (g.phase === PH().ONLINE_MORNING && !sealedFail && (players.length || graves.length || Number.isInteger(sel.pick))) (g.actSel = g.actSel || {})[id] = true;   // 見張り番用: 朝のうちにカードを選んだ記録（ロック・草むらで失敗しても「動いていた」。封印の人は入らない。作者指示 2026-12-06）
      if (g.phase === PH().ONLINE_DAY && !res.failed) ONW.watcher.touch(g, id, players);   // 昼に酔いが覚めて使った能力も、静観者の「能力を使われた」に数える（夜・朝のうちは observeNote が数える）
      g.morningDone[id] = true;
      if (mc.after && !res.failed) mc.after(c, res);   // 昼に墓地と交換した先の役職にも能力があれば、続けて1回使える（墓荒らし・ドッペルゲンガー）
      const lines = res.lines, reveal = res.reveal || null, nextChain = res.nextChain || (g.phase === PH().ONLINE_DAY ? ONW.carmen.nextNight(g, id) : null);   // カルメン: 追加の1回が残っていればもう一度開ける（1回目が草むら・ロック等で失敗しても追加分は残る。昼能力の失敗ゲートと同じ扱い）
      if (reveal && ONW.mimic.eff(g, id) === ONW.ROLE.MUZZLE_MADMAN && ONW.mimic.beforeEff(before, id) !== ONW.ROLE.MUZZLE_MADMAN && !ONW.hiddenDrunk(g, id)) reveal.muzzle = ONW.muzzle.assign(g, id);   // 朝のうちの連鎖(墓荒らし・ドッペル)で口封じの狂人を取ったとき: 取ったと分かったあと、ターゲットのカードがミュートマークでめくれる
      (g.morningAck = g.morningAck || {})[id] = lines;   // 再入室したときに朝の結果を復元するため
      if (g.phase === PH().ONLINE_DAY) { if (reveal) reveal.day = true; (g.soberLines[id] = g.soberLines[id] || []).push(...lines); }   // 昼に使った（酔いが覚めた人）: 演出なし、結果は文章だけ
      { let ackChain = nextChain, ackSlot = net._proxyReply && net._proxyReply.client === id ? "proxy:" + (d.slot || "main") : d.slot || "main";   // 代行: 追加の連鎖もエージェント画面では proxy スロットで開く
        if (!ackChain && net._proxyReply && net._proxyReply.client === id) { const other = chainOf(g, net._proxyReply.agent); if (other) { ackChain = other.role; ackSlot = other.slot; } }   // クライアントがケミカルで連鎖が2つある場合、もう片方もエージェントへ渡す
        else if (!ackChain && ONW.chemical && ONW.chemical.is(g, id)) { const other = chainOf(g, id); if (other) { ackChain = other.role; ackSlot = other.slot; } }
        send(id, { t: "ack", done: true, lines, text: lines.join(" "), reveal, chain: ackChain, chainSlot: ackSlot, draw: ackChain ? (ackSlot === "sub" && ackSlot !== (d.slot || "main") ? ONW.chemical.withSlot(g, id, "sub", () => chainDraw(id, ackChain)) : chainDraw(id, ackChain)) : null, peek: (g.phase === PH().ONLINE_DAY && mc.peek && !res.failed) ? mc.peek(c) : null }); }
      flushMpLive(id, reveal ? 1750 : 0);   // 多重人格: ack（墓地交換等）の演出のあとに「多重人格→初期人格」のめくりを出す
      if (g.phase === PH().ONLINE_DAY && mc.dayNotify) mc.dayNotify(c);   // 昼に就職・訪問: 相手の画面でも、その時点のカードが表になって、数秒後に閉じる（フリーター・訪問者）
      if (g.phase === PH().ONLINE_DAY) dayShift(before);   // 昼の入れ替えで後覚者が絡んだら、その場で後覚者の能力
      if (g.phase === PH().ONLINE_DAY) dayCheck(before);   // 昼の能力で新しくスター・女王が分かった人: カードが表になる
      if (g.phase === PH().ONLINE_DAY) dayNews();          // 昼の能力で新聞配達員を手にした: 新聞が出る
      if (g.phase === PH().ONLINE_DAY) dayNotice();        // 昼に墓荒らしが従者を引いた（新しいご主人が決まった）ときなど、ご主人へ従者通知
      if (g.phase === PH().ONLINE_DAY) hostMagicianDay();   // 魔法使い: 昼の連鎖（酔い覚めの変化など）で盗みが起きていたら、即時に知らせる
      if (g.phase === PH().ONLINE_DAY) hostBellDay();   // 鈴の巫女: 昼の連鎖で能力が届いていたら、鈴を知らせる
      if (g.phase === PH().ONLINE_DAY && !res.failed && graves.length && ONW.hakamori) ONW.hakamori.pendingDay(g, graves);   // 墓守: 昼の連鎖で墓地が荒らされた記録（待機時間より後なので観測ログには載らない）
      if (g.phase === PH().ONLINE_DAY) hostHakamoriDay();   // 墓守: 昼に墓地が荒らされたら、その瞬間に知らせる
      sendSpecInfo();
      if (g.phase === PH().ONLINE_MORNING && !chainPending(g)) phaseTimer("morning", g.timers.morning, toSettle, true);   // 全員が使い終わったら、通常の朝の長さに戻す
      pushAbilityHl();   // 酔い覚めの能力を使い終えたら、夜能力ボタンのハイライトをすぐ消す
      rerender();
    }
    if (d.t === "act" && d.kind === "sel" && g.phase === PH().ONLINE_NIGHT && isActive(uiRole(g, id)) && !(g.drunkOverlay && g.drunkOverlay[id]) && !(ONW.amnesia && ONW.amnesia.is(g, id) && !(ONW.hack && ONW.hack.isFakeUi(g, id))) && byId(id)) {   // 記憶喪失の夜の選択は受け付けない（ハッキングの思い込みの選択は受ける）
      // 夜の選択: 朝になるまで何度でも変更できる。確定・演出は夜の終わり(runNightStage)
      const sel = d.sel || {}, ar = uiRole(g, id);
      const selfOk = !!((ONW.roleDef(ar) || {}).stagePick || {}).self;   // シャッフラーは自分も選べる（stagePick.self）
      const viewId = net._proxyView || id;   // 代行: 対象選択はエージェント目線（怪盗代行はエージェント自身を選べず、シャッフラー代行は選べる）
      const okP = (x) => typeof x === "string" && (x !== viewId || selfOk) && !!byId(x);
      const okG = (x) => Number.isInteger(x) && x >= 0 && x < g.center.length;
      let players = [...new Set((sel.players || []).filter(okP))], graves = [...new Set((sel.graves || []).filter(okG))];
      const nz = ONW.roleDef(ar).night.normalize;   // 選べる人数・墓地の枚数は js/roles/<役職>.js の night.normalize
      let pick;   // コスプレイヤー: 山札から出た3枚のうち選んだ番号（0〜2 / null）
      if (ONW.hack && ONW.hack.isFakeUi(g, id) && ar === "cosplayer") { const n = ONW.hack.cosNormalize(g, id, sel); players = n.players; graves = n.graves; pick = n.pick; }   // 銀狼にハッキングされたコスプレイヤーの思い込み: 偽の3枚から選ぶ
      else if (ONW.hack && ONW.hack.isFakeUi(g, id) && ar === "copylist") { const n = ONW.hack.copyNormalize(g, id, sel); players = n.players; graves = n.graves; pick = n.pick; }   // コピリストの思い込み: 偽の候補カードから選ぶ（バツマークは選べない）
      else if (nz) { const n = nz(RC(), players, graves, sel, id, ar); players = n.players; graves = n.graves; pick = n.pick; }
      g.nightSels[id] = pick === undefined ? { players, graves } : { players, graves, pick };
      sendSpecInfo();
      rerender();
    }

    if (d.t === "ready") {
      const p = byId(id);
      if (p && !p.spectate && (p.status === "waiting" || p.status === "ready")) { p.status = d.v ? "ready" : "waiting"; broadcastLobby(); }
    }
    if (d.t === "achvreport") {   // 実績: 本人が今回新規解除した実績IDの自己申告。集めて全員へ配り直す（結果シートの下の欄用）。デバッグモード中は申告を受け付けない
      const p = byId(id);
      const ids = (d.ids || []).filter((x) => typeof x === "string" && (!ONW.achievements || ONW.achievements.def(x)));
      if (p && ids.length && !g.debugOn) {
        g.achvReports = g.achvReports || {};
        g.achvReports[id] = { name: p.name, ids };
        if (g.resultObj) g.resultObj.achvReports = g.achvReports;   // 再入室した人にも最新の申告を送る
        sendAll({ t: "achvupdate", reports: g.achvReports }); sendSpec({ t: "achvupdate", reports: g.achvReports });
      }
      return;
    }
    if (d.t === "achvequip") {   // 実績: 装備変更の即時反映。メタを差し替えてロビーを配り直す（吹き出しの印は送信時にメタから付くので自動で追随する）
      const p = byId(id);
      if (p) {
        const cleaned = ONW.account ? ONW.account.cleanMeta({ achv: typeof d.id === "string" ? d.id : null }).achv : null;
        net.meta[id] = { ...(net.meta[id] || {}), achv: cleaned };
        if (g.phase === PH().LOBBY) broadcastLobby();
      }
      return;
    }
    if (d.t === "spec") spectateOf(id, d.v);
    if (d.t === "return") {
      const p = byId(id);
      if (p && p.status === "result") { p.status = "waiting"; broadcastLobby(); }
      else if (g.spectators.includes(id) && g.players.filter((q) => !q.isCpu).length < 20) {   // 観戦者がルームに入る
        g.spectators = g.spectators.filter((x) => x !== id);
        g.players.push({ id, name: g.specNames[id] || "名無し", isCpu: false, status: "waiting", spectate: true });   // いま観戦している人がルームに入るときは観戦のまま（作者指示 2026-12-06）
        broadcastLobby();
      }
    }
    if (d.t === "lobbychat" && g.phase === PH().LOBBY) {   // ロビーチャット: ロビーにいる人（観戦含む）だけが書ける
      const text = String(d.text || "").replace(/\s+/g, " ").trim().slice(0, 300);
      const p = byId(id);
      if (text && p) {
        if ((g.lobbyTyping || {})[id]) { delete g.lobbyTyping[id]; broadcastLobbyTyping(); }   // 送信されたら入力中表示を消す
        pushLobbyChat(p.name, text);
        if (d.cid) send(id, { t: "lobbychatack", cid: d.cid });   // 受信確認: 送信側はこれが来るまで入力欄を消さない
      }
      return;
    }
    if (d.t === "lobbytyping" && g.phase === PH().LOBBY) {   // ロビーチャット: 入力中の申告（名前はホスト側の席から引くので偽装できない）
      const p = byId(id);
      if (p) {
        g.lobbyTyping = g.lobbyTyping || {};
        if (d.on) g.lobbyTyping[id] = Date.now(); else delete g.lobbyTyping[id];
        broadcastLobbyTyping();
      }
      return;
    }
    if (d.t === "chat" && g.phase === PH().ONLINE_DAY) {
      const text = String(d.text || "").trim().slice(0, 300);
      if (text && byId(id) && !isDead(id)) {
        if (ONW.muzzle && ONW.muzzle.isMuzzled(g, id)) { send(id, { t: "muzzlenote" }); return; }   // 口封じされている人は議論に書き込めない
        if (ONW.chesed && ONW.chesed.isMuted(g, id)) { send(id, { t: "coffeenote" }); return; }   // ケセド: コーヒータイム中の人は議論に書き込めない
        if (ONW.agent && ONW.agent.isSilent(g, id)) { send(id, { t: "agentnote" }); return; }   // 代行者: 静観の指令の人は議論に書き込めない
        pushChat(byId(id).name, text, "chat");
        try { if (ONW.cpuTalk) ONW.cpuTalk.onChat(g, id, text); } catch (e) { if (typeof console !== "undefined" && console.error) console.error("[cpuTalk] 人間のチャットへの返事で例外（続行します）:", e); }   // CPUが人間の発言に返事する（js/cpu-talk.js。マイクラ版 cpuReactToPlayerChat の移植）
      }   // 死亡者・観戦者は議論に書き込めない
    }
    if (d.t === "tpchat" && g.phase === PH().ONLINE_DAY) {   // テレパシー: 接続の連結成分どうしだけのチャット（マイクラ版 sendCustomChat のテレパシー分岐）。口封じ・コーヒー・代行者の沈黙は効かず、CPUの反応も起きない
      const text = String(d.text || "").replace(/\s+/g, " ").trim().slice(0, 300);
      if (text && byId(id) && !isDead(id) && ONW.telepathist) {
        const comp = ONW.telepathist.component(g, id);
        if (comp && comp.length > 1) {
          (g.telepathyLog = g.telepathyLog || []).push({ name: nameOf(id), text, kind: "tp", at: Date.now(), members: comp });
          if (g.telepathyLog.length > 200) g.telepathyLog.splice(0, g.telepathyLog.length - 200);
          deliverTelepathy();
        } else {   // 届く相手がいない（相手の死亡などで成分が消えている）: 無言で捨てず、本人にだけ知らせて成分も送り直す。全体チャットへは流さない（漏洩になる）
          send(id, { t: "tpchatnote", text: "テレパシーの相手がいないため、届きませんでした。" });
          send(id, { t: "telepathyset", members: null });
        }
      }
    }
    if (d.t === "whisperchat" && g.phase === PH().ONLINE_DAY) {   // 囁き: 議論中だけ。見える人にだけ匿名で届く。口封じ・コーヒー・代行者の沈黙は効かず、CPUの反応も起きない
      const text = String(d.text || "").replace(/\s+/g, " ").trim().slice(0, 300);
      if (text && byId(id) && !isDead(id) && ONW.whisperMadman) {
        if (ONW.whisperMadman.canSend(g, id)) {
          (g.whisperLog = g.whisperLog || []).push({ text, kind: "whisper", at: Date.now(), members: ONW.whisperMadman.recipients(g, id) });
          if (g.whisperLog.length > 200) g.whisperLog.splice(0, g.whisperLog.length - 200);
          deliverWhisper();
        } else {   // 送信できない状態（役職が動いた等）: 全体チャットへは流さず本人にだけ知らせる
          send(id, { t: "whisperchatnote", text: "囁きは届きませんでした。" });
          send(id, { t: "whisperset", can: false });
        }
      }
    }
    if (d.t === "ghost" && g.inGame && g.phase !== PH().ONLINE_RESULT) {   // 霊界チャット: 観戦者と昼中に死亡した人だけが読み書きできる
      const spec = g.spectators.includes(id) || (id === HS() && g.hostSpec);
      if (!spec && !isDead(id)) return;
      const text = String(d.text || "").trim().slice(0, 300);
      if (!text) return;
      g.ghostLog.push({ name: ghostNameOf(id), text, kind: "chat", at: Date.now() });
      sendGhost();
    }
    if (d.t === "corelease" && g.phase === PH().ONLINE_DAY) { g.holdUntil = 0; return; }   // COの途中でCOボタンを閉じた/戻った: CPUの発言を待たせるのをやめる
    if (d.t === "co" && g.phase === PH().ONLINE_DAY && byId(id) && !isDead(id)) {
      if (ONW.muzzle && ONW.muzzle.isMuzzled(g, id)) { send(id, { t: "muzzlenote" }); return; }   // 口封じされている人はCO・結果開示ができない
      if (ONW.chesed && ONW.chesed.isMuted(g, id)) { send(id, { t: "coffeenote" }); return; }   // ケセド: コーヒータイム中の人はCO・結果開示ができない
      if (ONW.agent && ONW.agent.isSilent(g, id)) { send(id, { t: "agentnote" }); return; }   // 代行者: 静観の指令の人はCO・結果開示ができない
      let text = String(d.text || "").trim().slice(0, 120);
      if (!text) return;
      // 狂った狼の対象がCOボタンで役職COをすると狂人COになる（作者指定 2026-12-28。口頭・チャット・情報開示・結果開示には影響しない）
      const crazyForced = !!(d.setRole && d.setRole !== "madman" && ONW.crazyWolf && ONW.crazyWolf.isTarget(g, id));
      if (crazyForced) { d.setRole = "madman"; text = "狂人CO"; }
      if (d.claim && d.claim.kind === "madman_crazy" && !(ONW.crazyWolf && ONW.crazyWolf.present(g))) { g.holdUntil = 0; return; }   // 「狂わされて狂人COさせられました。」は狂った狼がいる場合だけ
      { // 通常占いでその姿のまま見えない役職（狐狼・狼憑き・狐憑き・黒狐・黒子の狂人・白狼・姫君・狂った狼・ペルソナ・シンデレラ）の占い結果開示は、気まぐれな占い師の開示だけ受け付ける（作者確認 2026-12-27。クライアントの一覧でも消すが、古い画面・直接送信でも通らないようにする。怪盗・墓荒らし等の開示は本当の役職を言えるので対象外。忘却の人狼は占い結果がそのままなので受け付ける）
        const chain0 = Array.isArray(d.chain) ? d.chain.filter((r) => typeof r === "string") : [];
        const src0 = chain0.length ? chain0[chain0.length - 1] : (g.coState || {})[id];
        if (src0 !== "whimsical_seer") {
          const hidden = (r) => r === "persona" || r === "crazy_wolf" || !!(ONW.seerSees && r && ONW.seerSees(r) !== r);
          const claimRoles = d.claim && d.claim.kind === "seer" ? [d.claim.role, ...(Array.isArray(d.claim.roles) ? d.claim.roles : [])] : [];
          const graveNames = !d.claim && (d.disclose || d.hold) ? [...String(d.short || "").matchAll(/墓地\d+ →\s*([^、]+)/g)].map((m) => m[1].trim()) : [];
          const graveHidden = graveNames.some((n) => ONW.roleIds && ONW.roleIds().some((r) => hidden(r) && ONW.roles.getInfo(r).name === n && !(g.players || []).some((pl) => pl.name === n)));
          if (claimRoles.some(hidden) || graveHidden) { g.holdUntil = 0; return; }
        }
      }
      { // シンデレラの結果開示は気まぐれな占い師の開示だけ受け付ける（作者指示 2026-12-25。クライアントの一覧でも消すが、古い画面・直接送信でも通らないようにする）
        const chain = Array.isArray(d.chain) ? d.chain.filter((r) => typeof r === "string") : [];
        const claimHas = (v) => v === "cinderella" || (Array.isArray(v) && v.some(claimHas)) || (!!v && typeof v === "object" && Object.values(v).some(claimHas));
        const nameClash = (g.players || []).some((p) => p.name === "シンデレラ");   // 同名プレイヤーがいる試合では文面だけで判定しない（claim・連鎖の構造化情報だけ見る）
        const mentions = claimHas(d.claim) || chain.includes("cinderella") || ((d.disclose || d.info || d.hold) && !nameClash && /シンデレラ/.test(`${d.short || ""} ${text}`));
        if (mentions) {
          const src = chain.length ? chain[chain.length - 1] : (g.coState || {})[id];
          const kind = d.claim && d.claim.kind;
          const graveSeer = !d.claim && /墓地\d+ →[^、]*シンデレラ/.test(String(d.short || ""));
          if (!(src === "whimsical_seer" && (kind === "seer" || kind === "seer-grave" || graveSeer))) { g.holdUntil = 0; return; }
        }
      }
      { const key = [text, d.short || "", d.setRole || "", d.hold ? 1 : 0, d.disclose ? 1 : 0, JSON.stringify(d.claim || null)].join("\u0001"), now = Date.now(), last = coRecent[id];
        if (last && last.key === key && now - last.at < CO_DUP_MS) return;   // 同じ席から全く同じCOが一瞬のうちに2回届いた（二重送信・接続の引き継ぎ直後の重複受信）: 2回目は捨てる（チャットにも結果一覧にも出さない）
        coRecent[id] = { key, at: now }; }
      if (d.hold) g.holdUntil = Date.now() + 25000;      // CO→結果開示の途中はCPUの発言を待たせる
      if (d.disclose && !d.hold) g.holdUntil = 0;   // holddisclose(結果を残しつつ、次の結果開示へ続ける)のときは待たせ続ける
      { const cb = g.candBtn || {};   // 役職COの候補ボタン（シャッフル/コスプレ/ラッキーブロック候補）から選んだ役職も受け付ける。入れ子候補で届く範囲（シャッフル→ラッキー、ラッキー→コスプレ・シャッフル）も含む。CO禁止・ケミカル（配役時のみ）は候補経由でも受け付けない（2026-12-21作者指摘: シャッフラーがいる試合の長夜月等は候補からCOする）
        const poolOk = (on, pool) => on && pool && pool.includes(d.setRole);
        const candOk = !["merlin", "finger_reader", "vanity", "amnesia", "chemical", "cinderella"].includes(d.setRole) && (
          poolOk(cb.sh || cb.lb, ONW.shuffler && ONW.shuffler.pool()) ||
          poolOk(cb.co || cb.lb, ONW.cosplayer && ONW.cosplayer.pool()) ||
          poolOk(cb.lb || cb.sh, ONW.luckyBlock && ONW.luckyBlock.pool(g)));
        const derivOk = (["mitsuki_nanoka", "long_night_moon", "rasetsu"].includes(d.setRole) && g.coDeck.some((x) => x.r === "nanoka" && !x.cand)) ||
          (d.setRole === "daughter" && g.coDeck.some((x) => x.r === "matthias"));
        if (d.setRole && !["merlin", "finger_reader", "vanity", "amnesia", "cinderella"].includes(d.setRole) && (crazyForced || g.coDeck.some((x) => x.r === d.setRole) || candOk || derivOk || String(d.setRole).startsWith("team:"))) { g.coState[id] = d.setRole; boardCo(id, d.setRole); if (crazyForced) send(id, { t: "comyco", myCo: "madman" }); } }   // 狂人COに差し替えた分は本人の画面のCOも狂人に合わせる（結果開示が狂人の形になる）   // ケミカルCOも配役してる時だけ（coDeck に入るのはその時だけ。作者指示 2026-12-18）
      if (d.disclose || d.info) { const txt = String(d.short || text).slice(0, 80); const ch = Array.isArray(d.chain) && d.chain.length >= 2 ? d.chain.filter((r) => typeof r === "string").slice(0, 6) : null; boardResult(id, ch ? { t: txt, chain: ch, cid: d.cid || 0 } : txt); }   // 結果開示も情報開示もCOボードに載せる（今のCOのまとまりに入るので、取り消すと一緒に消える）。連鎖COは経路つきで積み、表示側で「A→B→C＋最後の結果」にまとめる
      const c = d.claim;
      if (c && ["seer", "robber", "doppel", "freeter", "servant", "sheriff", "mind", "sense", "seal_madman", "elfrinde"].includes(c.kind) && byId(c.target) && g.initialRoles[id] !== undefined) g.cpuClaims.push({ from: id, _seg: boardSegId(id), kind: c.kind, target: c.target, role: c.role, roles: Array.isArray(c.roles) ? c.roles.filter((r) => typeof r === "string").slice(0, 2) : undefined, chemical: !!c.chemical || undefined, key: c.key });   // roles/chemical: 気まぐれな占い師のケミカル2枚開示（作者指示 2026-12-17）   // フリーター・従者は、名指しされたCPUが騙りで話を合わせるために記録する / 保安官は、撃ったという申告をCPUの投票判断（保安官 cpuVoteSee）が見る
      if (c && c.kind === "poet" && g.initialRoles[id] !== undefined) g.cpuClaims.push({ from: id, _seg: boardSegId(id), kind: "poet", role: typeof c.role === "string" ? c.role : undefined, targets: (Array.isArray(c.targets) ? c.targets : []).filter((x) => byId(x)), none: !!c.none });   // 詩人の結果申告（使われていた役職と対象。CPUの投票判断が、配役にない役職を言った嘘を見る）
      if (c && c.kind === "sealed" && g.initialRoles[id] !== undefined) g.cpuClaims.push({ from: id, _seg: boardSegId(id), kind: "sealed", by: c.by || "seal_madman" });   // 「封印されていました」の申告（封印の狂人 4of4: CPUの投票判断が真偽を見る。by = 封印したと言っている側）
      pushChat(null, `${byId(id).name}: ${text}`, "co");
      sendBoard();
      try { if (ONW.cpuTalk) { if (d.setRole) ONW.cpuTalk.onCo(g, id); if (c) ONW.cpuTalk.onResult(g, id, c); } } catch (e) { if (typeof console !== "undefined" && console.error) console.error("[cpuTalk] COへの反応で例外（続行します）:", e); }   // 人間のCO・結果開示を見て、CPUが反応する（js/cpu-talk.js）
    }

    if (d.t === "cocancel" && g.phase === PH().ONLINE_DAY && byId(id) && !isDead(id)) {
      if (ONW.muzzle && ONW.muzzle.isMuzzled(g, id)) { send(id, { t: "muzzlenote" }); return; }   // 口封じされている人はCO取り消しもできない
      if (ONW.chesed && ONW.chesed.isMuted(g, id)) { send(id, { t: "coffeenote" }); return; }   // ケセド: コーヒータイム中も同じ
      if (ONW.agent && ONW.agent.isSilent(g, id)) { send(id, { t: "agentnote" }); return; }   // 代行者: 静観の指令の人も同じ
      const e = boardEntry(id);
      let idx = -1;   // 取り消すCO: 指定があればそのCO、なければ直近のCO（作者指示 2026-12-15: 複数COしてる場合は選べる）
      for (let i = e.segs.length - 1; i >= 0; i--) { if (e.segs[i].co && (d.seg == null || e.segs[i].id === d.seg)) { idx = i; break; } }
      if (idx < 0) return;   // 取り消せるCOがない（もう消えている等）: 何もしない
      const seg = e.segs[idx];
      e.segs.splice(idx, 1);   // そのCOの結果開示も含めてCO状況から消す
      boardSync(e);
      g.cpuClaims = (g.cpuClaims || []).filter((c) => !(c.from === id && c._seg === seg.id));   // 取り消した開示の申告はCPUの判断にも残さない
      if (e.co) g.coState[id] = e.co; else delete g.coState[id];
      g.holdUntil = 0;
      const label = String(seg.co).startsWith("team:") ? ({ village: "村人陣営", wolf: "人狼陣営", third: "第三陣営" }[seg.co.slice(5)] || "陣営") : rn(seg.co);
      pushChat(null, `${byId(id).name}: ${label}のCOを取り消しました。`, "co");
      send(id, { t: "comyco", myCo: e.co || null });
      sendBoard();
      return;
    }

    if (d.t === "detguess" && g.phase === PH().ONLINE_VOTE && g.detAsk && g.detAsk[id] && !g.detAsk[id].cpu) {   // 名探偵が推理を確定した（同時に推理している人たちのうちの1人）
      const norm = ONW.detective.normalize(g, id, d.picks);
      if (!norm) { send(id, detAskMsg(id)); return; }   // 不正な推理: 出し直す
      ONW.detective.record(g, id, norm);
      delete g.detAsk[id]; clearTimeout(askDrop[id]);
      send(id, { t: "detask", close: true });
      detAfter();
      return;
    }
    if (d.t === "ghostguess" && g.phase === PH().ONLINE_VOTE && g.ghostAsk && g.ghostAsk[id] && !g.ghostAsk[id].cpu) {   // 探偵の亡霊が推理を確定した（同時に推理している人たちのうちの1人）
      const cands = (g.players || []).map((p) => p.id).filter((x) => x !== id);
      if (!cands.includes(d.target)) { send(id, ghostAskMsg(id)); return; }   // 不正な対象: 出し直す
      ONW.detectiveGhost.record(g, id, d.target, d.text);
      delete g.ghostAsk[id]; clearTimeout(askDrop[id]);
      send(id, { t: "ghostask", close: true });
      ghostAfter();
      return;
    }
    if (d.t === "strawpick" && g.phase === PH().ONLINE_VOTE && g.strawAsk && g.strawAsk[id]) {   // わら人形・アサシンが選んだ（同時に選んでいる人たちのうちの1人）
      const a = g.strawAsk[id];
      if (!a.cands.includes(d.target)) return;
      { const map = a.kind === "assassin" ? g.assassinTargets : a.kind === "bounty" ? g.bountyTargets : a.kind === "hunter" ? g.hunterTargets : g.strawTargets;
        const cur = map[id] == null ? [] : Array.isArray(map[id]) ? map[id].slice() : [map[id]];
        if (!cur.includes(d.target)) cur.push(d.target);   // ケミカルで同じ反応役職2枚の2回目も記録する（1回目は単一ID、2回分で配列）
        map[id] = cur.length === 1 ? cur[0] : cur; }
      delete g.strawAsk[id]; clearTimeout(askDrop[id]);
      afterAsk();
      return;
    }
    if (d.t === "vote" && g.phase === PH().ONLINE_VOTE) {
      if (chainAsking() || detAsking() || ghostAsking()) return;             // 道連れ・暗殺・名探偵の推理・探偵の亡霊の推理の選択中は、票はもう確定している
      if (g.foxVote && g.foxVote.wait) return;              // 妖狐投票の結果を発表している間は、票を受け付けない
      const dm = g.dukeMeeting && g.dukeMeeting.active ? g.dukeMeeting : null;   // 魔界公爵追放会議: 生存者だけが投票でき、生存者だけが候補（天秤・デバッグ固定票は効かない）
      if (dm) { if (!dm.ids.includes(id) || (d.target != null && !dm.ids.includes(d.target))) return; if (d.target == null) delete g.votes[id]; else g.votes[id] = d.target; sendSpecInfo(); rerender(); return; }   // 追放会議は自分にも投票できる。未投票も可（票を入れなかった人は棄権）
      const cm = g.cinderellaVote && g.cinderellaVote.active ? g.cinderellaVote : null;   // シンデレラ投票: 拾い主だけが投票でき、自分以外なら死亡者も選べる
      if (cm) { if (id !== cm.picker) return; if (d.target == null) delete g.votes[id]; else if (d.target !== id && byId(d.target)) g.votes[id] = d.target; else return; sendSpecInfo(); rerender(); return; }
      if (g.voteClosed) return;   // 締め切り後（道連れ・暗殺・推理・会議カウントダウン等）は通常票を受け付けない。会議・シンデレラ投票は上の分岐で処理済み
      if (isDead(id) || isDead(d.target)) return;           // 死亡者は投票できず、投票先にもできない
      if (d.target != null && !ONW.libra.ok(g, id, d.target)) return;   // 天秤: 選ばれた2人のどちらかにしか投票できない（自分には入れられないのは今までどおり）
      if ((g[dbgKey(g)] || {})[id]) return;                   // デバッグ固定票は変えない（妖狐投票中は妖狐投票の指定、通常投票は通常の指定）
      const prevVote = g.votes[id] != null ? g.votes[id] : null, newVote = d.target || null;   // 馬の狂人: 変更の可否は票を書き換える前に見る
      if (ONW.horseMadman && prevVote !== newVote && (newVote === null || (id !== newVote && byId(newVote))) && !ONW.horseMadman.canChange(g, id, newVote)) { send(id, { t: "horselock", text: ONW.horseMadman.LOCK_TEXT, keep: prevVote }); return; }   // 馬の狂人（暴れ馬状態）: 一度投票した先からは変更できない（未投票に戻すのも不可）。本人にだけ理由と元の票を返す
      if (d.target == null) delete g.votes[id];             // 同じ人をもう一度押した = 未投票
      else if (id !== d.target && byId(d.target)) g.votes[id] = d.target;
      else return;
      if (!prevVote && newVote && ONW.horseMadman && !ONW.horseMadman.isHorse(g, id)) { const hs = ONW.horseMadman.activeHolders(g).filter((h) => h !== id); if (hs.length) send(id, { t: "horserun", froms: hs }); }   // 馬の狂人: 初めて票を入れた人の画面でだけ、発動中の馬の狂人のカードから投票者へ🐎が走る（作者メモ）
      sendSpecInfo();
      rerender();                                           // 数えるのはタイマー終了時（finishVoting）
    }
  }

  /**
   * 独裁者の独裁処刑（ホストのみ）。議論を打ち切って、投票を飛ばし、選ばれた人だけを処刑して結果発表へ（マイクラ版 main.js の独裁者 → showResult）。
   * 昼のタイマー・CPUの発言・考え中の酔い覚めCPUの能力は、ここで終わらせる。妖狐投票もしない。
   */
  /** フリーターの再就職（昼能力）。検証 → freeter.applyRejob（就職先・履歴の更新、本人に新就職先の最終役職、新就職先に通知、全体ログ）→ 本人の選択画面を閉じる */
  function hostRejob(id, target) {
    const g = G(), F = ONW.freeter;
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (!F.canRejob(g, id) || !F.targets(g, id).includes(target)) return;
    mpDay(id, "freeter");   // 多重人格: 反転トリガー
    const rbGate = ONW.rabbitMadman ? ONW.rabbitMadman.dayGate(g, id, [target]) : 0;   // 兎の狂人: 草むらに隠れた人が対象なら昼能力は失敗して消費される（マイクラ版 failRabbitHiddenDayTarget）
    if (rbGate) { if (rbGate === 2) send(id, { t: "sealday", text: ONW.rabbitMadman.FAIL_TEXT }); return; }
    const trGate = ONW.trapMaster ? ONW.trapMaster.dayGate(g, id, [target]) : 0;   // 罠師: 罠を張られた人が対象なら昼能力は失敗して消費され、使った人は投票権を失う（マイクラ版 checkAndTriggerTrapMaster）
    if (trGate) { if (trGate !== 1) send(id, { t: "trapday", text: ONW.trapMaster.TRAP_TEXT, target: trGate.target }); return; }
    F.applyRejob(RC(), id, target); ONW.watcher.touch(g, id, [target]);   // 就職先・履歴の更新 / 本人への初期役職 / 新しい就職先への通知 / 全体ログ
    send(id, { t: "rejobdone" });
    sendSpecInfo();   // 観戦者の盤面（就職先）も更新
  }
  /** 心眼の人狼の昼能力（ホストのみ）。検証（使える人・見抜ける相手）→ ONW.mindWolf.apply（記録・本人への結果・全体ログ）→ 本人の選択画面を閉じる。議論・投票はそのまま続く */
  function hostMind(id, target) {
    const g = G(), M = ONW.senseSeer.canUse(g, id) ? ONW.senseSeer : (ONW.nanoka && ONW.nanoka.photoCanUse(g, id)) ? ONW.nanoka.photo : ONW.mindWolf;   // 昼能力ボタンの入口は共用。いま使える方（感覚の占い師 / 三月なのかの写真撮影 / 心眼の人狼）を実行する
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (!M.canUse(g, id) || !M.targets(g, id).includes(target)) { send(id, { t: "mindok", on: false }); return; }
    mpDay(id, M === ONW.senseSeer ? "sense_seer" : (ONW.nanoka && M === ONW.nanoka.photo ? "nanoka" : "mind_wolf"));   // 多重人格: 反転トリガー   // 選んでいる間に酔い・役職移動・死亡・使用済みなどで使えなくなった: 開いている選択画面を閉じる（何も起きない）
    const rbGate = ONW.rabbitMadman ? ONW.rabbitMadman.dayGate(g, id, [target]) : 0;   // 兎の狂人: 草むらに隠れた人が対象なら昼能力は失敗して消費される（マイクラ版 failRabbitHiddenDayTarget）
    if (rbGate) { if (rbGate === 2) send(id, { t: "sealday", text: ONW.rabbitMadman.FAIL_TEXT }); return; }
    const trGate = ONW.trapMaster ? ONW.trapMaster.dayGate(g, id, [target]) : 0;   // 罠師: 罠を張られた人が対象なら昼能力は失敗して消費され、使った人は投票権を失う（マイクラ版 checkAndTriggerTrapMaster）
    if (trGate) { if (trGate !== 1) send(id, { t: "trapday", text: ONW.trapMaster.TRAP_TEXT, target: trGate.target }); return; }
    if (!M.apply(RC(), id, target)) { send(id, { t: "mindok", on: false }); return; }
    ONW.watcher.touch(g, id, [target]);   // 静観者: 能力を使われた
    send(id, { t: "minddone" });
    sendSpecInfo();
  }
  /**
   * 交換者の昼能力（ホストのみ）。検証 → exchanger.apply（g.exchanges に使った順で記録）→ 本人に「交換しました」。議論・投票はそのまま続く。
   * 使ったことは結果発表まで他の人にはわからない（チャットにも出さない）。結果発表の「昼行動結果」に文章が出る（dayLogsAll）。
   */
  function hostExchange(id, a, b) {
    const g = G();
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (!ONW.exchanger.canUse(g, id)) return;
    mpDay(id, (ONW.exchanger.roleOf && ONW.exchanger.roleOf(g, id)) || "exchanger");   // 多重人格: 反転トリガー
    const rbGate = ONW.rabbitMadman ? ONW.rabbitMadman.dayGate(g, id, [a, b]) : 0;   // 兎の狂人: 草むらに隠れた人が対象なら昼能力は失敗して消費される（マイクラ版 failRabbitHiddenDayTarget）
    if (rbGate) { if (rbGate === 2) send(id, { t: "sealday", text: ONW.rabbitMadman.FAIL_TEXT }); return; }
    const trGate = ONW.trapMaster ? ONW.trapMaster.dayGate(g, id, [a, b]) : 0;   // 罠師: 罠を張られた人が対象なら昼能力は失敗して消費され、使った人は投票権を失う（マイクラ版 checkAndTriggerTrapMaster）
    if (trGate) { if (trGate !== 1) send(id, { t: "trapday", text: ONW.trapMaster.TRAP_TEXT, target: trGate.target }); return; }
    const ex = ONW.exchanger.apply(g, id, a, b);
    if (!ex) return;
    ONW.watcher.touch(g, id, [a, b]);   // 静観者: 能力を使われた
    (g.dayLogsAll = g.dayLogsAll || []).push(`${rn(ONW.exchanger.roleOf(g, id) || "exchanger")} ${nameOf(id)} は ${nameOf(a)} と ${nameOf(b)} の票数を入れ替えていました。`);
    send(id, { t: "exchdone", a: nameOf(a), b: nameOf(b) });
    sendSpecInfo();
  }
  /** 猿の狂人の猿凸が起きたことを全員へ知らせる（能力を使った人のカードがめくれて🐵になる演出） */
  function monkeyFx(id) { sendAll({ t: "monkeyfx", actor: id }); sendSpec({ t: "monkeyfx", actor: id }); }
  /** 猿演出の間、昼能力の発動を待つ（作者指示 2026-12-22: 猿が出て裏に戻ったあとに発動）。
   *  猿凸が起きたときだけ monkeyfx を送り、カードが裏に戻り終わる頃（FX_MS）に apply を呼ぶ。
   *  その間、議論タイマーは止めて残り時間を保つ（演出中に投票へ進まない）。煙幕中は演出が
   *  隠れるので待たずに発動する。演出中の同じ人の再使用は monkeyBusy で弾く */
  let monkeyPending = {}, monkeyTimerPause = null;
  const monkeyBusy = (id) => !!monkeyPending[id];
  function monkeyGate(id, redirected, apply) {
    const g = G();
    if (!redirected || g.smokeOn) { apply(); return; }
    monkeyFx(id);
    monkeyPending[id] = (monkeyPending[id] || 0) + 1;
    if (!monkeyTimerPause && g.tickCb && typeof g.remain === "number") {
      monkeyTimerPause = { cb: g.tickCb, remain: g.remain };
      stopTimer(); g.remain = monkeyTimerPause.remain;
      sendAll({ t: "tick", sec: null }); sendSpec({ t: "tick", sec: null });
    }
    holdableTimeout(() => {
      monkeyPending[id]--; if (!monkeyPending[id]) delete monkeyPending[id];
      if (G() !== g || !net.isHost || !g.inGame) { monkeyTimerPause = null; return; }
      if (monkeyTimerPause && !Object.keys(monkeyPending).length) {
        const pause = monkeyTimerPause; monkeyTimerPause = null;
        if (g.phase === PH().ONLINE_DAY && !g.tickId) startTimer(Math.max(1, pause.remain), pause.cb.onEnd, pause.cb.onTick);
      }
      if (g.phase !== PH().ONLINE_DAY || isDead(id)) return;
      apply();
    }, (ONW.monkeyMadman && ONW.monkeyMadman.FX_MS) || 3400);
  }
  /**
   * 保安官の昼能力（ホストのみ）。検証（使える人・撃てる相手）→ ONW.sheriff.judge で結果を決める → record で記録 → 死ぬ人を killPlayer(..., "shot") で順に死なせる。
   *   ・執行・誤爆・従者の身代わり・ネコカボチャは、どれも死因 "shot" 1つ（区別できない）。心中・後追い・王国滅亡などの連鎖は killPlayer（ONW.deathFollowers）に任せる。
   *   ・ガード(人狼王)・シュレディンガーの猫: 何も起きない（撃ったことだけ記録する）。
   *   ・撃ったことは、本人にも「執行/誤爆」を伝えない（本人には画面を閉じて「使用済み」だけ）。議論・投票はそのまま続く。演出（銃痕・ひび）は 3of6、結果発表は 4of6。
   *   ・record を先に呼ぶ: 誤爆・ネコカボチャで死ぬ人の従者が後追いするかは、記録した followIds を state.js の deathFollowers が見て決めるため。
   */
  function hostSheriff(id, target) {
    const g = G();
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (monkeyBusy(id)) return;   // 猿演出の発動待ち中は同じ人の再使用を受け付けない
    if (!ONW.sheriff.canUse(g, id) || !ONW.sheriff.targets(g, id).includes(target)) return;
    mpDay(id, "sheriff");   // 多重人格: 反転トリガー（この発砲で死んだ多重人格は、判定後に巻き戻して凍結する）
    const rbGate = ONW.rabbitMadman ? ONW.rabbitMadman.dayGate(g, id, [target]) : 0;   // 兎の狂人: 草むらに隠れた人が対象なら昼能力は失敗して消費される（マイクラ版 failRabbitHiddenDayTarget）
    if (rbGate) { if (rbGate === 2) send(id, { t: "sealday", text: ONW.rabbitMadman.FAIL_TEXT }); return; }
    const trGate = ONW.trapMaster ? ONW.trapMaster.dayGate(g, id, [target]) : 0;   // 罠師: 罠を張られた人が対象なら昼能力は失敗して消費され、使った人は投票権を失う（マイクラ版 checkAndTriggerTrapMaster）
    if (trGate) { if (trGate !== 1) send(id, { t: "trapday", text: ONW.trapMaster.TRAP_TEXT, target: trGate.target }); return; }
    let mk = null; if (ONW.monkeyMadman) { mk = ONW.monkeyMadman.redirectSingle(g, id, target, "sheriff"); if (mk) target = mk; }   // 猿の狂人: 猿凸（対象がランダムに変わる。判定・記録・静観者/龍の記録は実際の対象で）
    monkeyGate(id, !!mk, () => hostSheriffApply(id, target));   // 猿が出て裏に戻ってから発動（猿凸なし・煙幕中は即時）
  }
  function hostSheriffApply(id, target) { const g = G();
    const plan = ONW.sheriff.judge(g, id, target);
    if (!ONW.sheriff.record(g, plan)) return;
    ONW.watcher.touch(g, id, [target]);   // 静観者: 能力を使われた
    (g.dayLogsAll = g.dayLogsAll || []).push(ONW.sheriff.actText(nameOf(id), nameOf(target)));   // 結果発表の「昼行動結果」（誰が誰を撃ったかだけ。執行か誤爆かは書かない）
    const mercGuarded = ONW.mercenary ? ONW.mercenary.guardShot(g, plan) : [];   // 傭兵: 護衛対象が死ぬはずの人なら、騎士より先に守る（マイクラ版 applyMercenaryProtection → applyKnightProtection の順）。plan から外れるので、下の killPlayer は呼ばれない。撃った人にだけ 🛡️ を知らせる
    const knightGuarded = ONW.knight ? ONW.knight.guardShot(g, plan) : [];   // 騎士: 死ぬはずの人（執行された人・誤爆の保安官・ネコカボチャの道連れ）を守る。plan から外れるので、下の killPlayer は呼ばれない。撃った人にだけ 🛡️ を知らせる（ほかの人には何も見えない・g.knightGuards にも入れない）
    send(id, { t: "sheriffdone", text: ONW.sheriff.doneText(plan, nameOf(target)), knight: (mercGuarded.length || knightGuarded.length) ? target : null });   // 本人の情報確認に「〇〇 を撃ちました。」（執行か誤爆かは書かない。傭兵に守られたときは「🛡️ 傭兵に守られました。」・騎士に守られたときは「🛡️ 騎士に守られました。」）。knight = 🛡️ を出す相手のカード（撃った人の画面だけ）
    killNest++;   // 全員死亡スキップの判定は、撃つ処理（死亡と復活）が終わってから1回だけ（撃たれたスティーブが最後の生存者でも、復活すれば昼は続く）
    try {
      plan.victims.forEach((v) => { if (isDead(v)) return; net.killPlayer(v, null, "shot", { step: 0 }); steveReviveDay(v); });   // 撃たれた人は段0。心中・後追い・王国滅亡は killPlayer の連鎖が段1以降で続ける。撃たれたスティーブ（執行のときだけ）は、その場で不死のトーテムで復活（連鎖は戻らない。誤爆・身代わり・道連れは復活しない）
      (plan.tomo || []).forEach((v) => { if (!isDead(v)) net.killPlayer(v, nameOf(plan.target), "tomo", { step: 1 }); });   // ネコカボチャを撃った保安官は、ネコカボチャの道連れ（段1）。同時ではなく連鎖
    } finally { killNest--; }
    if (plan.msub && isDead(plan.msub) && ONW.matthias) { ONW.matthias.noteSacrifice(g, plan.target, plan.msub, "shot"); deathNote(`娘ちゃん ${nameOf(plan.msub)} がマティアス ${nameOf(plan.target)} の執行の犠牲になりました。`); }   // マティアス: 娘ちゃんが犠牲になって執行を回避した（騎士に守られて死ななかったときは記録しない）
    if (!killNest) skipIfAllDead();
    if (ONW.multiPersona) { (plan.victims || []).forEach((v) => { if (isDead(v)) ONW.multiPersona.excludeJustFlip(g, v); }); ONW.multiPersona.freezeDead(g); }   // 多重人格: 直接撃たれて死んだ人は、この発砲で起きた反転を巻き戻してから凍結する（マイクラ版 excludeMultiPersonaFromJustFiredFlipAndFreeze）。道連れ・後追いで死んだ人は通常の凍結
    const sp = g.players.find((q) => q.id === id), speak = sp && sp.isCpu && !isDead(id) ? ONW.roleHook("sheriff", "cpuSpeak") : null;   // 撃ったのがCPUで生きていれば、「〇〇を撃ちました。」と言う（誤爆で死ぬときは言わない）
    if (speak) { const items = speak(ONW.cpu.kit, g, sp, plan); if (items.length) enqueue(items); }
    sendSpecInfo();
  }
  /**
   * 黒狐の昼能力「黒魔術」（ホストのみ。js/roles/beta/neutral/black_fox.js）。保安官の hostSheriff と同じゲート
   * （多重人格・兎の狂人・罠師・猿の狂人）→ ONW.blackFox.apply（能力発動・背徳者化は即時。昼行動結果と静観者の記録も apply 内）
   * → 本人だけへ狐火演出 blackfoxfx と blackfoxdone（結果の文は情報確認へ）、めくれ・連鎖があれば ack
   * → 死亡（対象死亡=死因「呪殺」・失敗=死因「暴走」）は演出が終わる頃（約2.6秒後）に killPlayer(..., plan.deaths の kind) → mchain と同じ後処理。
   * 人狼判定を殺したときの暴走は killPlayer 経由の dayDeath フック（黒狐ファイル側）が起こす。
   * ただし黒魔術で発動した昼能力（保安官の執行など）で殺した場合は、発動中は黒狐の席が
   * その役職に差し替わっていて dayDeath 時点では黒狐保持者として見えないため、
   * blackFoxDayAct が差し替えを戻した直後に暴走判定を再実行する。
   */
  /** 黒魔術で発動する昼能力の実行（黒狐の席を一時的にその役職にして既存 host 関数を呼ぶ。昼能力のみ・作者訂正 2026-12-12） */
  function blackFoxDayAct(id, act) {
    const g = G();
    if (!act || !act.role) return;
    const prev = g.currentRoles[id];
    g.currentRoles[id] = act.role;
    try {
      const t = act.target, b = act.second;
      if (act.role === "sheriff") hostSheriff(id, t);
      else if (act.role === "dictator") hostDictate(id, t);
      else if (act.role === "exchanger" || act.role === "mad_exchanger") hostExchange(id, t, b);
      else if (act.role === "thief") hostThief(id, t);
      else if (act.role === "fairy") hostFairy(id, t);
      else if (act.role === "icarus") hostIcarus(id, t);
      else if (act.role === "goranshin") hostGoranshin(id, t);
      else if (act.role === "sense_seer" || act.role === "mind_wolf") hostMind(id, t);
      else if (act.role === "libra") hostLibra(id, t, b);
      else if (act.role === "counselor") hostCounselor(id, t);
      else if (act.role === "ren") hostRen(id, t);
      else if (act.role === "psychologist") hostPsychologist(id, t, b);
      else if (act.role === "yomi") hostYomi(id, t);
      else if (act.role === "rat_madman") hostRat(id, t);
      else if (act.role === "sheep_madman") hostSheep(id, t);
    } finally { g.currentRoles[id] = prev; }
    // 発動した昼能力で人狼判定が死亡していたら暴走する（保安官の執行など）。
    // 発動中は席がその役職に差し替わっていて dayDeath フック時点では黒狐保持者に
    // 見えないため、戻した直後にここで判定し直す（二重発動は blackFoxRunaway で防ぐ）
    if (ONW.blackFox) ONW.blackFox.runawayCheck(RC());
    if (monkeyBusy(id)) { const gg = g; holdableTimeout(() => { if (G() === gg && ONW.blackFox) ONW.blackFox.runawayCheck(RC()); }, ((ONW.monkeyMadman && ONW.monkeyMadman.FX_MS) || 3400) + 300); }   // 猿演出で発動が遅れた昼能力（保安官等）の死亡でも暴走判定する
  }
  function hostBlackFox(id, target, slot, opts) {   // opts はデバッグ指定（結果・能力・2人目）のみ。通常経路では渡さない
    const g = G();
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY || !ONW.blackFox) return;
    if (monkeyBusy(id)) return;   // 猿演出の発動待ち中は同じ人の再使用を受け付けない
    if (!ONW.blackFox.canUse(g, id) || !ONW.blackFox.targets(g, id).includes(target)) return;
    mpDay(id, "black_fox");   // 多重人格: 反転トリガー
    const rbGate = ONW.rabbitMadman ? ONW.rabbitMadman.dayGate(g, id, [target]) : 0;   // 兎の狂人: 草むらに隠れた人が対象なら昼能力は失敗して消費される
    if (rbGate) { if (rbGate === 2) send(id, { t: "sealday", text: ONW.rabbitMadman.FAIL_TEXT }); return; }
    const trGate = ONW.trapMaster ? ONW.trapMaster.dayGate(g, id, [target]) : 0;   // 罠師: 罠を張られた人が対象なら昼能力は失敗して消費され、使った人は投票権を失う
    if (trGate) { if (trGate !== 1) send(id, { t: "trapday", text: ONW.trapMaster.TRAP_TEXT, target: trGate.target }); return; }
    let mk = null; if (ONW.monkeyMadman) { mk = ONW.monkeyMadman.redirectSingle(g, id, target, "black_fox"); if (mk) target = mk; }   // 猿の狂人: 猿凸（対象がランダムに変わる）
    monkeyGate(id, !!mk, () => hostBlackFoxApply(id, target, slot, opts));   // 猿が出て裏に戻ってから発動（猿凸なし・煙幕中は即時）
  }
  function hostBlackFoxApply(id, target, slot, opts) { const g = G();
    const before = ONW.mimic.snap(g);   // 能力で盤面が動く前の控え（dayShift / dayCheck 用）
    const plan = ONW.blackFox.apply(RC(), id, target, opts || undefined);
    if (!plan) return;
    const fx = { t: "blackfoxfx", list: [{ by: id, target, outcome: plan.outcome, hunter: plan.hunter }] };
    send(id, fx);   // 狐火の演出は使った本人の画面だけ（他のプレイヤー・観戦者には送らない。代行時は send がエージェントへ回す）
    if (plan.outcome === "kill" && target !== id) send(target, { ...fx, forTarget: true });   // 対象が死亡する結果だけ、使われた人の画面にも狐火を出す（作者指示 2026-12-21。代行中に対象がクライアントでも対象本人へ届ける）
    send(id, { t: "blackfoxdone", text: ONW.blackFox.doneText(plan) });   // 本人の情報確認に結果の文
    if (plan.reveal || plan.chain) {   // 能力でカードがめくれる・連鎖能力を手にしたときは、本人の画面にだけ ack で返す（mchain と同じ形）
      const reveal = plan.reveal || null;
      if (reveal) reveal.day = true;
      let ackChain = plan.chain || null, ackSlot = slot || "main";
      if (ackChain) { (g.morningAct = g.morningAct || {})[id] = ackChain; (g.morningDone = g.morningDone || {})[id] = false; }   // 連鎖能力は昼の mchain で使えるようにする
      if (!ackChain && ONW.chemical && ONW.chemical.is(g, id)) { const other = chainOf(g, id); if (other) { ackChain = other.role; ackSlot = other.slot; } }
      send(id, { t: "ack", done: true, lines: [], text: "", role: ONW.shownRole(g.currentRoles[id]), reveal, chain: ackChain, chainSlot: ackSlot, draw: ackChain ? chainDraw(id, ackChain) : null, peek: null });
    }
    (plan.deaths || []).forEach((d) => {   // 死亡は狐火の演出が終わる頃に（対象死亡・失敗の自身死亡）
      holdableTimeout(() => {
        const cur = G();
        if (cur !== g || ![PH().ONLINE_DAY, PH().ONLINE_VOTE].includes(g.phase) || isDead(d.id)) return;
        net.killPlayer(d.id, null, d.kind || "blackfox");   // 死因: 対象死亡=呪殺（blackfox_kill）/ 失敗=暴走（blackfox_runaway）
      }, 2600);
    });
    dayShift(before);   // 昼の入れ替えで後覚者が絡んだら、その場で後覚者の能力
    dayCheck(before);   // 昼の能力で新しくスター・女王が分かった人: カードが表になる
    dayNews();          // 昼の能力で新聞配達員を手にした: 新聞が出る
    dayNotice();        // 昼に墓荒らしが従者を引いた（新しいご主人が決まった）ときなど、ご主人へ従者通知
    hostMagicianDay();  // 魔法使い: 昼の連鎖で盗みが起きていたら、即時に知らせる
    hostBellDay();      // 鈴の巫女: 昼の連鎖で能力が届いていたら、鈴を知らせる
    hostHakamoriDay();  // 墓守: 昼に墓地が荒らされたら、その瞬間に知らせる
    if (plan.dayAct) blackFoxDayAct(id, plan.dayAct);   // 黒魔術の昼能力発動（既存 host 関数経由。独裁者・天秤は投票へ移る）
    const sp = g.players.find((q) => q.id === id);   // 使ったのがCPUで生きていれば、「〇〇に黒魔術を使いました。」と言う（失敗して死ぬときは言わない）
    if (sp && sp.isCpu && !isDead(id) && ONW.blackFox.cpuSpeak) { const items = ONW.blackFox.cpuSpeak(ONW.cpu.kit, g, sp, plan); if (items.length) enqueue(items); }
    pushAbilityHl();   // 昼能力を使い終えたら、ボタンのハイライトをすぐ消す
    sendSpecInfo();
    rerender();
  }
  /**
   * ヴァニティの昼能力（ホストのみ）。保安官の hostSheriff と同じ流れ（検証 → ONW.vanity.judge → record → killPlayer(..., "shot")）。
   *   ・違いは「村人陣営を撃ったとき」だけ: 対象が死に、ヴァニティは死なずに自分の正体に気づく（作者確認済みの仕様）。
   *     気づくのは、村人陣営を撃って実際に誰かが撃たれて死んだとき（騎士に守られて誰も死ななかったときは気づかない）。
   *     気づいた本人にだけ "vanityaware" を送る（自分のカードがヴァニティとしてめくれる演出・情報確認・役職確認はクライアント側）。
   *   ・撃った本人への "sheriffdone" は保安官と共用（本人は保安官だと思い込んでいるので、文言も画面も同じ）。
   */
  function hostVanity(id, target) {
    const g = G();
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (monkeyBusy(id)) return;   // 猿演出の発動待ち中は同じ人の再使用を受け付けない
    if (!ONW.vanity.canUse(g, id) || !ONW.vanity.targets(g, id).includes(target)) return;
    mpDay(id, "vanity");   // 多重人格: 反転トリガー（この発砲で死んだ多重人格は、判定後に巻き戻して凍結する）
    const rbGate = ONW.rabbitMadman ? ONW.rabbitMadman.dayGate(g, id, [target]) : 0;   // 兎の狂人: 草むらに隠れた人が対象なら昼能力は失敗して消費される（マイクラ版 failRabbitHiddenDayTarget）
    if (rbGate) { if (rbGate === 2) send(id, { t: "sealday", text: ONW.rabbitMadman.FAIL_TEXT }); return; }
    const trGate = ONW.trapMaster ? ONW.trapMaster.dayGate(g, id, [target]) : 0;   // 罠師: 罠を張られた人が対象なら昼能力は失敗して消費され、使った人は投票権を失う（マイクラ版 checkAndTriggerTrapMaster）
    if (trGate) { if (trGate !== 1) send(id, { t: "trapday", text: ONW.trapMaster.TRAP_TEXT, target: trGate.target }); return; }
    let mk = null; if (ONW.monkeyMadman) { mk = ONW.monkeyMadman.redirectSingle(g, id, target, "vanity"); if (mk) target = mk; }   // 猿の狂人: 猿凸（対象がランダムに変わる。保安官と同じ）
    monkeyGate(id, !!mk, () => hostVanityApply(id, target));   // 猿が出て裏に戻ってから発動（猿凸なし・煙幕中は即時）
  }
  function hostVanityApply(id, target) { const g = G();
    const plan = ONW.vanity.judge(g, id, target);
    if (!ONW.vanity.record(g, plan)) return;
    ONW.watcher.touch(g, id, [target]);   // 静観者: 能力を使われた
    (g.dayLogsAll = g.dayLogsAll || []).push(ONW.vanity.actText(nameOf(id), nameOf(target)));   // 結果発表の「昼行動結果」（誰が誰を撃ったかだけ）
    const mercGuarded = ONW.mercenary ? ONW.mercenary.guardShot(g, plan) : [];   // 傭兵: 護衛対象を騎士より先に守る（保安官と同じ。plan から外れる）
    const knightGuarded = ONW.knight ? ONW.knight.guardShot(g, plan) : [];   // 騎士: 死ぬはずの人を守る（保安官と同じ。plan から外れる）
    send(id, { t: "sheriffdone", text: ONW.vanity.doneText(plan, nameOf(target)), knight: (mercGuarded.length || knightGuarded.length) ? target : null });   // 本人の情報確認に「〇〇 を撃ちました。」（保安官と同じ文言・画面）
    killNest++;   // 全員死亡スキップの判定は、撃つ処理が終わってから1回だけ（保安官と同じ）
    try {
      plan.victims.forEach((v) => { if (isDead(v)) return; net.killPlayer(v, null, "shot", { step: 0 }); steveReviveDay(v); });   // 撃たれた人は段0。心中・後追い・王国滅亡は killPlayer の連鎖が続ける
      (plan.tomo || []).forEach((v) => { if (!isDead(v)) net.killPlayer(v, nameOf(plan.target), "tomo", { step: 1 }); });   // ネコカボチャを撃ったヴァニティは道連れ（段1）
    } finally { killNest--; }
    if (plan.msub && isDead(plan.msub) && ONW.matthias) { ONW.matthias.noteSacrifice(g, plan.target, plan.msub, "shot"); deathNote(`娘ちゃん ${nameOf(plan.msub)} がマティアス ${nameOf(plan.target)} の執行の犠牲になりました。`); }   // マティアス: 娘ちゃんが犠牲になって執行を回避した（保安官の hostSheriff と同じ）
    if (!killNest) skipIfAllDead();
    if (ONW.multiPersona) { (plan.victims || []).forEach((v) => { if (isDead(v)) ONW.multiPersona.excludeJustFlip(g, v); }); ONW.multiPersona.freezeDead(g); }   // 多重人格: 直接撃たれて死んだ人は、この発砲で起きた反転を巻き戻してから凍結する（マイクラ版 excludeMultiPersonaFromJustFiredFlipAndFreeze）。道連れ・後追いで死んだ人は通常の凍結
    // 正体に気づく（村人陣営を撃って、実際に誰かが死んだときだけ。模倣の人狼が模倣したヴァニティは対象外）
    if (plan.mode === "aware" && !plan.mimic && (plan.victims || []).length > 0) {
      ONW.vanity.becomeAware(g, id);
      const me = g.players.find((q) => q.id === id);
      if (me && !me.isCpu) send(id, { t: "vanityaware", text: ONW.vanity.awareText() });   // 本人だけに届く（自分のカードがヴァニティでめくれる演出つき）
    }
    const sp = g.players.find((q) => q.id === id), speak = sp && sp.isCpu && !isDead(id) ? ONW.roleHook("vanity", "cpuSpeak") : null;   // 撃ったのがCPUで生きていれば、保安官と同じく「〇〇を撃ちました。」と言う
    if (speak) { const items = speak(ONW.cpu.kit, g, sp, plan); if (items.length) enqueue(items); }
    sendSpecInfo();
  }
  /**
   * 盗賊の昼能力（ホストのみ）。検証（使える人・盗める相手）→ ONW.thief.apply で記録（相手が0票なら失敗＝それでも使用済み）→ 本人にだけ「盗みました」/「0票だったため失敗しました」。
   *   ・議論・投票はそのまま続く。盗んだ票数は vote.weightOf（ONW.thief.adjust）が投票数に反映する。盗む演出は、ここで本人にだけ送る "thiefdone"（target / ok つき）を受けた画面が、盗んだ瞬間に出す（結果発表では出さない）。昼行動結果（dayLogsAll）は 3of4で入れた。
   */
  function hostThief(id, target) {
    const g = G();
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (!ONW.thief.canUse(g, id) || !ONW.thief.targets(g, id).includes(target)) return;
    mpDay(id, "thief");   // 多重人格: 反転トリガー
    const rbGate = ONW.rabbitMadman ? ONW.rabbitMadman.dayGate(g, id, [target]) : 0;   // 兎の狂人: 草むらに隠れた人が対象なら昼能力は失敗して消費される（マイクラ版 failRabbitHiddenDayTarget）
    if (rbGate) { if (rbGate === 2) send(id, { t: "sealday", text: ONW.rabbitMadman.FAIL_TEXT }); return; }
    const trGate = ONW.trapMaster ? ONW.trapMaster.dayGate(g, id, [target]) : 0;   // 罠師: 罠を張られた人が対象なら昼能力は失敗して消費され、使った人は投票権を失う（マイクラ版 checkAndTriggerTrapMaster）
    if (trGate) { if (trGate !== 1) send(id, { t: "trapday", text: ONW.trapMaster.TRAP_TEXT, target: trGate.target }); return; }
    const e = ONW.thief.apply(g, id, target);
    if (!e) return;
    ONW.watcher.touch(g, id, [target]);   // 静観者: 能力を使われた（0票で失敗でも使ったことは数える）
    (g.dayLogsAll = g.dayLogsAll || []).push(ONW.thief.actText(rn, nameOf(id), nameOf(target)));   // 結果発表の「昼行動結果」（誰が誰の票数を盗もうとしたかだけ。成功か失敗か・0票だったかは書かない＝投票数が透けないように。成否は本人だけが知っている）
    send(id, { t: "thiefdone", text: ONW.thief.doneText(nameOf(target), e.ok), target, ok: e.ok });   // target / ok は盗む演出用（本人の画面だけ。盗んだ瞬間に出す）
    const sp = g.players.find((q) => q.id === id), speak = sp && sp.isCpu && !isDead(id) ? ONW.roleHook("thief", "cpuSpeak") : null;   // 盗んだのがCPUで生きていれば、「〇〇 の票数を盗みました。」と言う（失敗でも同じ文。マイクラ版 cpu.js と同じ）
    if (speak) { const items = speak(ONW.cpu.kit, g, sp, e); if (items.length) enqueue(items); }
    sendSpecInfo();
  }
  /**
   * 妖精さんの昼能力（ホストのみ）。検証（使える人・選べる相手）→ ONW.fairy.apply で記録 → 本人にだけ「バリアを付与しました」。
   *   ・議論・投票はそのまま続く。バリアは vote.tally が g.fairyBarriers を見て得票数を1減らす。誰に付与したかは本人以外には結果発表まで分からない（昼行動結果 dayLogsAll に書く）。
   *   ・使ったあとに妖精さんの役職が動いても（酔っ払い等）バリアは「人」についた記録のまま。
   */
  function hostFairy(id, target) {
    const g = G();
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (!ONW.fairy.canUse(g, id) || !ONW.fairy.targets(g, id).includes(target)) return;
    mpDay(id, "fairy");   // 多重人格: 反転トリガー
    const rbGate = ONW.rabbitMadman ? ONW.rabbitMadman.dayGate(g, id, [target]) : 0;   // 兎の狂人: 草むらに隠れた人が対象なら昼能力は失敗して消費される（マイクラ版 failRabbitHiddenDayTarget）
    if (rbGate) { if (rbGate === 2) send(id, { t: "sealday", text: ONW.rabbitMadman.FAIL_TEXT }); return; }
    const trGate = ONW.trapMaster ? ONW.trapMaster.dayGate(g, id, [target]) : 0;   // 罠師: 罠を張られた人が対象なら昼能力は失敗して消費され、使った人は投票権を失う（マイクラ版 checkAndTriggerTrapMaster）
    if (trGate) { if (trGate !== 1) send(id, { t: "trapday", text: ONW.trapMaster.TRAP_TEXT, target: trGate.target }); return; }
    const e = ONW.fairy.apply(g, id, target);
    if (!e) return;
    ONW.watcher.touch(g, id, [target]);   // 静観者: 能力を使われた
    (g.dayLogsAll = g.dayLogsAll || []).push(ONW.fairy.actText(rn, nameOf(id), nameOf(target)));   // 結果発表の「昼行動結果」（だれがだれにバリアを付与したかだけ。票を防げたかは書かない）
    send(id, { t: "fairydone", text: ONW.fairy.doneText(nameOf(target)), target });
    const sp = g.players.find((q) => q.id === id), speak = sp && sp.isCpu && !isDead(id) ? ONW.roleHook("fairy", "cpuSpeak") : null;   // CPU（4of4 で cpuSpeak を足す。無ければ何も言わない）
    if (speak) { const items = speak(ONW.cpu.kit, g, sp, e); if (items.length) enqueue(items); }
    sendSpecInfo();
  }
  /**
   * 鼠の狂人の昼能力（ホストのみ）。検証（使える人・選べる相手）→ ONW.ratMadman.apply で記録 → 本人にだけ「逃げ込みました」。
   *   ・議論・投票はそのまま続く。逃げたことは本人以外には結果発表まで分からない（結果発表の役職情報 lines に出る。昼行動結果 dayLogsAll には書かない）。
   *   ・保護と後追いは vote.js（resolveElimination の applyVoteProtection / resolveChain の followersOf・thirdFollowers）が g.ratHideTarget を見て処理する。
   *   ・演出は、本人の画面だけ（ratdone の target を受けた画面が ONW.ratMadman.play で出す: 自分のカードがめくれて逃げ先の裏へ・自分の席は空白のカード）。
   */
  function hostRat(id, target) {
    const g = G();
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (!ONW.ratMadman.canUse(g, id) || !ONW.ratMadman.targets(g, id).includes(target)) return;
    mpDay(id, "rat_madman");   // 多重人格: 反転トリガー
    const rbGate = ONW.rabbitMadman ? ONW.rabbitMadman.dayGate(g, id, [target]) : 0;   // 兎の狂人: 草むらに隠れた人が対象なら昼能力は失敗して消費される（マイクラ版 failRabbitHiddenDayTarget）
    if (rbGate) { if (rbGate === 2) send(id, { t: "sealday", text: ONW.rabbitMadman.FAIL_TEXT }); return; }
    const trGate = ONW.trapMaster ? ONW.trapMaster.dayGate(g, id, [target]) : 0;   // 罠師: 罠を張られた人が対象なら昼能力は失敗して消費され、使った人は投票権を失う（マイクラ版 checkAndTriggerTrapMaster）
    if (trGate) { if (trGate !== 1) send(id, { t: "trapday", text: ONW.trapMaster.TRAP_TEXT, target: trGate.target }); return; }
    const e = ONW.ratMadman.apply(g, id, target);
    if (!e) return;
    ONW.watcher.touch(g, id, [target]);   // 静観者: 能力を使われた
    send(id, { t: "ratdone", text: ONW.ratMadman.doneText(nameOf(target)), target });   // target は逃げる演出用（本人の画面だけ。逃げた瞬間に出す）
    const sp = g.players.find((q) => q.id === id), speak = sp && sp.isCpu && !isDead(id) ? ONW.roleHook("rat_madman", "cpuSpeak") : null;   // CPU（デバッグで逃げさせたときだけ。「〇〇 に逃げ込んでいました。」と言う）
    if (speak) { const items = speak(ONW.cpu.kit, g, sp, e); if (items.length) enqueue(items); }
    sendSpecInfo();
  }
  /**
   * 黄泉の昼能力（ホストのみ）。検証（使える人・選べる相手。自分も可）→ ONW.yomi.apply で状態を断ち切る → 本人にだけ「〇〇 に付与されていた状態を断ち切りました。」。
   *   ・使われた人に「断ち切られた」と分かる状況（封印の解除・酔いが覚める。e.told）のときだけ、使われた人にだけ yomitold（刀の演出は 3of4）。ほかの人には何も送らない。
   *   ・酔っ払いは、ここで実際に酔いを覚ます（soberUp(e.wake)）。
   *   ・静観者・モーゼス: 能力を使われた（ONW.watcher.touch）。昼行動結果（dayLogsAll）には、断ち切った状態があるときだけ書く（マイクラ版と同じ）。
   *   ・使ったあとに黄泉の役職が動いても（酔っ払い等）記録は「人」についたまま（g.yomiCuts）。
   */
  function hostYomi(id, target) {
    const g = G();
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (!ONW.yomi.canUse(g, id) || !ONW.yomi.targets(g, id).includes(target)) return;
    mpDay(id, "yomi");   // 多重人格: 反転トリガー
    const rbGate = ONW.rabbitMadman ? ONW.rabbitMadman.dayGate(g, id, [target]) : 0;   // 兎の狂人: 草むらに隠れた人が対象なら昼能力は失敗して消費される（マイクラ版 failRabbitHiddenDayTarget）
    if (rbGate) { if (rbGate === 2) send(id, { t: "sealday", text: ONW.rabbitMadman.FAIL_TEXT }); return; }
    const trGate = ONW.trapMaster ? ONW.trapMaster.dayGate(g, id, [target]) : 0;   // 罠師: 罠を張られた人が対象なら昼能力は失敗して消費され、使った人は投票権を失う（マイクラ版 checkAndTriggerTrapMaster）
    if (trGate) { if (trGate !== 1) send(id, { t: "trapday", text: ONW.trapMaster.TRAP_TEXT, target: trGate.target }); return; }
    const e = ONW.yomi.apply(g, id, target);
    if (!e) return;
    if (target !== id) ONW.watcher.touch(g, id, [target]);   // 静観者・モーゼス: 能力を使われた（自分に使ったときは数えない）
    const lt = ONW.yomi.actText(rn, nameOf(id), nameOf(target), e.cuts);
    if (lt) (g.dayLogsAll = g.dayLogsAll || []).push(lt);   // 結果発表の「昼行動結果」（何も断ち切れなかったときは「断ち切ろうとしましたが、何も起こりませんでした。」）
    send(id, { t: "yomidone", text: ONW.yomi.doneText(nameOf(target)), target, fx: true });   // 本人にだけ（刀の演出は 3of4）
    const fxSent = {};   // 使われた人に刀の演出（fx）を出すのは1回だけ
    (e.notes || []).forEach((n) => {   // 封印の解除（封印された人へ。封印した人を断ち切ったときも、封印されていた人へ）・思い出した/目が覚めた（本人へ）
      const p = g.players.find((q) => q.id === n.id);
      if (!p || p.isCpu) return;
      const fx = n.id === target && target !== id && !fxSent[n.id];
      if (fx) fxSent[n.id] = true;
      send(n.id, { t: "yomitold", text: n.text, fx });
    });
    if (e.told && target !== id && !fxSent[target]) {   // 酔いが覚める人: 酔い覚めの通知は soberUp が出す。ここでは刀の演出だけ（使われた人にだけ）
      const tp = g.players.find((q) => q.id === target);
      if (tp && !tp.isCpu) send(target, { t: "yomitold", text: null, fx: true });
    }
    if ((e.cuts || []).includes("hack")) { const hp = g.players.find((q) => q.id === target); if (hp && !hp.isCpu) send(target, roleMsg(hp)); }   // ハッキングが解けた: 配られるカードを本来の役職に戻す
    if (e.wake) soberUp(e.wake, e.memoryWake);   // 未覚醒の酔っ払い・記憶喪失: 覚ます／記憶を戻す（本人には最終役職などの通知が別に届く）
    sendSpecInfo();
  }
  /**
   * イカロスの昼能力（ホストのみ）。検証（使える人・選べる相手）→ ONW.icarus.apply で記録 → 本人にだけ「〇〇 に票を分け与えました。」。
   *   ・議論・投票はそのまま続く。増えた票は vote.weightOf が g.icarusGrants を見て足す。誰に分け与えたかは本人以外には結果発表まで分からない（昼行動結果 dayLogsAll に書く）。増えた票数は試合中は誰にも出さない（結果発表の昼行動結果にだけ「相手の役職と票数」を書く）。
   *   ・全員の画面に出す演出（太陽へ翼が飛び上がる）: icarusfx を sendAll / sendSpec する（3of4。中身は空）。
   *   ・使ったあとにイカロスの役職が動いても（酔っ払い等）票は「人」についた記録のまま。
   */
  function hostIcarus(id, target) {
    const g = G();
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (!ONW.icarus.canUse(g, id) || !ONW.icarus.targets(g, id).includes(target)) return;
    mpDay(id, "icarus");   // 多重人格: 反転トリガー（マイクラ版は使用回数が上限に達した回は suppress して二重に数えない）
    const rbGate = ONW.rabbitMadman ? ONW.rabbitMadman.dayGate(g, id, [target]) : 0;   // 兎の狂人: 草むらに隠れた人が対象なら昼能力は失敗して消費される（マイクラ版 failRabbitHiddenDayTarget）
    if (rbGate) { if (rbGate === 2) send(id, { t: "sealday", text: ONW.rabbitMadman.FAIL_TEXT }); return; }
    const trGate = ONW.trapMaster ? ONW.trapMaster.dayGate(g, id, [target], { multi: true }) : 0;   // 罠師: 罠を張られた人が対象なら昼能力は失敗して消費され、使った人は投票権を失う（マイクラ版 checkAndTriggerTrapMaster）。イカロスは複数回使えるので、その分け与えだけが失敗する（記録は付かない）
    if (trGate) { if (trGate !== 1) send(id, { t: "trapday", text: ONW.trapMaster.TRAP_TEXT, target: trGate.target }); return; }
    const e = ONW.icarus.apply(g, id, target);
    if (!e) return;
    ONW.watcher.touch(g, id, [target]);   // 静観者: 能力を使われた
    (g.dayLogsAll = g.dayLogsAll || []).push(ONW.icarus.actText(rn, nameOf(id), nameOf(target), g.currentRoles[target], e.bonus));   // 結果発表の「昼行動結果」（「イカロス A は 人狼 B に2票分け与えました。」＝相手の役職と増えた票数も書く。結果発表は試合のあとなので出してよい。試合中の通知（icarusnote・演出）には出さない）
    send(id, { t: "icarusdone", text: ONW.icarus.doneText(nameOf(target), ONW.icarus.countOf(g, id, target)), target, given: ONW.icarus.usesOf(g, id).map((x) => x.target) });   // given = これまでに分け与えた相手（使った順・同じ人は回数ぶん）。画面は丸ごと置き換える（再入室で送り直しても増えない）
    { const fx = { t: "icarusfx" }; sendAll(fx); sendSpec(fx); }   // 全員の画面に出す演出（中身は空。だれが・だれに・票数は載せない）
    sendAll({ t: "icarusnote", text: ONW.icarus.noticeText((g.icarusGrants || []).length) });   // 全員の情報確認に「イカロスが誰かに投票を分け与えたようです。」を載せる（マイクラ版の昼通知と同じ文。死亡者にも届く。結果画面の情報確認は INFO_DAY から作る）
    const sp = g.players.find((q) => q.id === id), speak = sp && sp.isCpu && !isDead(id) ? ONW.roleHook("icarus", "cpuSpeak") : null;   // CPU（デバッグで使わせたときだけ。「〇〇 に票を分け与えていました。」と言う。icarus.js の cpuSpeak）
    if (speak) { const items = speak(ONW.cpu.kit, g, sp, e); if (items.length) enqueue(items); }
    sendSpecInfo();
  }
  /**
   * 御乱心の昼能力（ホストのみ）。検証（使える人・選べる相手）→ ONW.goranshin.apply で記録 → 本人にだけ「〇〇の投票先をランダムにしました。」。
   *   ・議論・投票はそのまま続く。投票先のランダム化は vote.js の vote.goranshinRun が g.goranshins を見て行う（ランダムに決まった先は結果発表まで分からない。昼行動結果は3of4で結果発表のときに書く）。
   *   ・使ったあとに御乱心の役職が動いても（酔っ払い等）記録は「人」についたまま。
   */
  function hostGoranshin(id, target) {
    const g = G();
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (!ONW.goranshin.canUse(g, id) || !ONW.goranshin.targets(g, id).includes(target)) return;
    mpDay(id, "goranshin");   // 多重人格: 反転トリガー
    const rbGate = ONW.rabbitMadman ? ONW.rabbitMadman.dayGate(g, id, [target]) : 0;   // 兎の狂人: 草むらに隠れた人が対象なら昼能力は失敗して消費される（マイクラ版 failRabbitHiddenDayTarget）
    if (rbGate) { if (rbGate === 2) send(id, { t: "sealday", text: ONW.rabbitMadman.FAIL_TEXT }); return; }
    const trGate = ONW.trapMaster ? ONW.trapMaster.dayGate(g, id, [target]) : 0;   // 罠師: 罠を張られた人が対象なら昼能力は失敗して消費され、使った人は投票権を失う（マイクラ版 checkAndTriggerTrapMaster）
    if (trGate) { if (trGate !== 1) send(id, { t: "trapday", text: ONW.trapMaster.TRAP_TEXT, target: trGate.target }); return; }
    const e = ONW.goranshin.apply(g, id, target);
    if (!e) return;
    ONW.watcher.touch(g, id, [target]);   // 静観者: 能力を使われた
    send(id, { t: "goranshindone", text: ONW.goranshin.doneText(nameOf(target)), target });
    const sp = g.players.find((q) => q.id === id), speak = sp && sp.isCpu && !isDead(id) ? ONW.roleHook("goranshin", "cpuSpeak") : null;   // CPU（デバッグで使わせたときだけ。「〇〇 の投票先をランダムにしました。」と言う）
    if (speak) { const items = speak(ONW.cpu.kit, g, sp, e); if (items.length) enqueue(items); }
    sendSpecInfo();
  }
  /** 羊の狂人の昼能力（ホストのみ・js/roles/wolf/mad/sheep_madman.js）: 対象を迷える子羊状態にする → 本人にだけ通知（情報確認に載る）。投票先のランダム化は集計時（vote.js） */
  function hostSheep(id, target) {
    const g = G();
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (!ONW.sheepMadman || !ONW.sheepMadman.canUse(g, id) || !ONW.sheepMadman.targets(g, id).includes(target)) return;
    mpDay(id, "sheep_madman");   // 多重人格: 反転トリガー
    const rbGate = ONW.rabbitMadman ? ONW.rabbitMadman.dayGate(g, id, [target]) : 0;   // 兎の狂人: 草むらに隠れた人が対象なら昼能力は失敗して消費される
    if (rbGate) { if (rbGate === 2) send(id, { t: "sealday", text: ONW.rabbitMadman.FAIL_TEXT }); return; }
    const trGate = ONW.trapMaster ? ONW.trapMaster.dayGate(g, id, [target]) : 0;   // 罠師: 罠を張られた人が対象なら昼能力は失敗して消費され、使った人は投票権を失う（マイクラ版 checkAndTriggerTrapMaster）
    if (trGate) { if (trGate !== 1) send(id, { t: "trapday", text: ONW.trapMaster.TRAP_TEXT, target: trGate.target }); return; }
    const e = ONW.sheepMadman.apply(g, id, target);
    if (!e) return;
    ONW.watcher.touch(g, id, [target]);   // 静観者: 能力を使われた（龍の狂人の逆鱗の記録もこの共通入口から入る）
    send(id, { t: "sheepdone", text: ONW.sheepMadman.doneText(nameOf(target)), target });
    const sp = g.players.find((q) => q.id === id), speak = sp && sp.isCpu && !isDead(id) ? ONW.roleHook("sheep_madman", "cpuSpeak") : null;   // CPU（デバッグで使わせたときだけ。「〇〇を迷える子羊にしていました。」と言う）
    if (speak) { const items = speak(ONW.cpu.kit, g, sp, e); if (items.length) enqueue(items); }
    sendSpecInfo();
  }
  /** 霊媒師の昼能力（ホストのみ・js/roles/village/medium.js）: 昼議論中に死亡した1人（呪殺で死んだ人は除く）の最終役職を本人にだけ通知する（情報確認に載る）。結果は秘密情報なので、通知も幽霊の演出も本人だけ */
  function hostMedium(id, target) {
    const g = G();
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (!ONW.medium || !ONW.medium.canUse(g, id) || !ONW.medium.targets(g, id).includes(target)) return;
    mpDay(id, "medium");   // 多重人格: 反転トリガー
    const rbGate = ONW.rabbitMadman ? ONW.rabbitMadman.dayGate(g, id, [target]) : 0;   // 兎の狂人: 草むらに隠れた人（死亡していても）が対象なら昼能力は失敗して消費される（マイクラ版も霊媒は共通ゲートで失敗する）
    if (rbGate) { if (rbGate === 2) send(id, { t: "sealday", text: ONW.rabbitMadman.FAIL_TEXT }); return; }
    const trGate = ONW.trapMaster ? ONW.trapMaster.dayGate(g, id, [target]) : 0;   // 罠師: 罠を張られた人が対象なら昼能力は失敗して消費され、使った人は投票権を失う（マイクラ版 checkAndTriggerTrapMaster）
    if (trGate) { if (trGate !== 1) send(id, { t: "trapday", text: ONW.trapMaster.TRAP_TEXT, target: trGate.target }); return; }
    const e = ONW.medium.apply(g, id, target);
    if (!e) return;
    ONW.watcher.touch(g, id, [target]);   // 静観者: 能力を使われた（龍の狂人の逆鱗の記録もこの共通入口から入る）
    send(id, { t: "mediumdone", text: ONW.medium.doneText(nameOf(target), e.role), target, role: e.role });
    const sp = g.players.find((q) => q.id === id), speak = sp && sp.isCpu && !isDead(id) ? ONW.roleHook("medium", "cpuSpeak") : null;   // CPU（デバッグで使わせたときだけ。「〇〇の役職は△△でした。」と言う）
    if (speak) { const items = speak(ONW.cpu.kit, g, sp, e); if (items.length) enqueue(items); }
    sendSpecInfo();
  }
  /** 心理士の昼能力（ホストのみ・js/roles/village/psychologist.js）: 自分以外の生存者から2人を選び、2人の最終役職の陣営扱いが同じ（適合）か別（不適合）かを検査する。本人にだけ試みと結果を通知し、選んだ2人のカードが「適合」/「未適合」の面でめくれる（本人の画面だけ）。対象のどちらかが兎の狂人の草むらの人なら全体が失敗して消費され、罠師の罠が発動すれば失敗して消費され投票権を失う。猿凸の対象ではない */
  function hostPsychologist(id, a, b) {
    const g = G();
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (!ONW.psychologist.canUse(g, id)) return;
    const tg = ONW.psychologist.targets(g, id);
    if (!tg.includes(a) || !tg.includes(b) || a === b) return;
    mpDay(id, "psychologist");   // 多重人格: 反転トリガー
    const rbGate = ONW.rabbitMadman ? ONW.rabbitMadman.dayGate(g, id, [a, b]) : 0;   // 兎の狂人: 対象のどちらかが草むらに隠れた人なら昼能力は全体が失敗して消費される（マイクラ版 failRabbitHiddenDayTarget）
    if (rbGate) { if (rbGate === 2) send(id, { t: "sealday", text: ONW.rabbitMadman.FAIL_TEXT }); return; }
    const trGate = ONW.trapMaster ? ONW.trapMaster.dayGate(g, id, [a, b]) : 0;   // 罠師: 罠を張られた人が対象に含まれれば罠が発動して失敗・消費され、使った人は投票権を失う（マイクラ版 checkAndTriggerTrapMaster）
    if (trGate) { if (trGate !== 1) send(id, { t: "trapday", text: ONW.trapMaster.TRAP_TEXT, target: trGate.target }); return; }
    const matched = ONW.psychologist.apply(g, id, a, b);
    ONW.watcher.touch(g, id, [a, b]);   // 静観者・龍の狂人・鈴の巫女: 能力を使われた
    const remain = ONW.psychologist.limit(g, id) - ONW.psychologist.usedCount(g, id);
    send(id, { t: "psydone", text: ONW.psychologist.attemptText(g, a, b), text2: ONW.psychologist.resultText(matched), a, b, matched, remain, last: remain <= 0 });
    const sp = g.players.find((q) => q.id === id), speak = sp && sp.isCpu && !isDead(id) ? ONW.roleHook("psychologist", "cpuSpeak") : null;   // CPU（デバッグで使わせたときだけ。「〇〇と△△の検査結果は適合しました。」と言う）
    if (speak) { const items = speak(ONW.cpu.kit, g, sp, { by: id, firstId: a, secondId: b, matched }); if (items.length) enqueue(items); }
    sendSpecInfo();
  }
  /** カウンセラーの昼能力（ホストのみ・js/roles/village/counselor.js）: 対象の最終役職が狂人系なら村人に更生させる。本人には試みと結果（成功/失敗）を通知し、対象のカードが「更生」/「失敗」の面でめくれる（本人の画面だけ）。更生された本人には「貴方は更生しました。」が届き、自分のカードが「更生」と出る。対象が鍵師にロックされているときは静かに失敗し、試みの文だけが届く */
  function hostCounselor(id, target) {
    const g = G();
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (!ONW.counselor || !ONW.counselor.canUse(g, id) || !ONW.counselor.targets(g, id).includes(target)) return;
    const before = ONW.mimic.snap(g);   // 動く前の盤面（後覚者の通知判定用）
    mpDay(id, "counselor");   // 多重人格: 反転トリガー
    const rbGate = ONW.rabbitMadman ? ONW.rabbitMadman.dayGate(g, id, [target]) : 0;   // 兎の狂人: 草むらに隠れた人が対象なら昼能力は失敗して消費される
    if (rbGate) { if (rbGate === 2) send(id, { t: "sealday", text: ONW.rabbitMadman.FAIL_TEXT }); return; }
    const trGate = ONW.trapMaster ? ONW.trapMaster.dayGate(g, id, [target]) : 0;   // 罠師: 罠を張られた人が対象なら昼能力は失敗して消費され、使った人は投票権を失う（マイクラ版 checkAndTriggerTrapMaster）
    if (trGate) { if (trGate !== 1) send(id, { t: "trapday", text: ONW.trapMaster.TRAP_TEXT, target: trGate.target }); return; }
    const e = ONW.counselor.apply(g, id, target);
    if (!e) return;
    dayShift(before);   // 更生で役職が変わった人に後覚者が絡んだら、その場で後覚者の能力（交換関係者だけ。作者指示 2026-12-07）
    ONW.watcher.touch(g, id, [target]);   // 静観者: 能力を使われた（龍の狂人の逆鱗の記録もこの共通入口から入る）
    send(id, { t: "counseldone", text: ONW.counselor.attemptText(nameOf(target)), text2: e.locked ? null : ONW.counselor.resultText(nameOf(target), e.ok), target, ok: e.locked ? undefined : e.ok });
    if (e.ok) {
      const tp = g.players.find((q) => q.id === target);
      if (tp && !tp.isCpu) send(target, { t: "counseltold", text: ONW.counselor.toldText() });   // 更生された本人: 「貴方は更生しました。」＋自分のカードが「更生」と出る
      if (e.muzzleReleased) {   // 口封じの狂人の更生: 口封じが解除され、口封じされていた人に知らせる（マイクラ版「口封じが解除されました。」）
        const mp = g.players.find((q) => q.id === e.muzzleReleased);
        if (g.muzzleNotified) delete g.muzzleNotified[e.muzzleReleased];   // 口封じの dayNews が二重に解除を知らせないように
        if (mp && !mp.isCpu) send(e.muzzleReleased, { t: "muzzle", on: false, text: "【口封じ通知】口封じが解除されました。" });
      }
    }
    const sp = g.players.find((q) => q.id === id), speak = sp && sp.isCpu && !isDead(id) ? ONW.roleHook("counselor", "cpuSpeak") : null;   // CPU（デバッグで使わせたときだけ。「〇〇の更生に成功しました。」と言う）
    if (speak) { const items = speak(ONW.cpu.kit, g, sp, e); if (items.length) enqueue(items); }
    sendSpecInfo();
  }
  /** レンの昼能力（ホストのみ・js/roles/village/ren.js）: 対象の最終役職が初期役職から変化しているかどうかを調べる。合計3回（カルメンに囁かれると4回）まで使え、同じ対象を何度も調べられる。本人には結果の文が届き、対象のカードが「⭕」/「❌」の面でめくれる（本人の画面だけ。モーゼスのときは印の下に「モーゼス」） */
  function hostRen(id, target) {
    const g = G();
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (!ONW.ren || !ONW.ren.canUse(g, id) || !ONW.ren.targets(g, id).includes(target)) return;
    mpDay(id, "ren");   // 多重人格: 反転トリガー（マイクラ版はレンの使用ごとに triggerMultiPersonaFlip）
    const rbGate = ONW.rabbitMadman ? ONW.rabbitMadman.dayGate(g, id, [target]) : 0;   // 兎の狂人: 草むらに隠れた人が対象なら昼能力は失敗して消費される（マイクラ版 failRabbitHiddenDayTarget。他の昼能力と同じ共通ゲート）
    if (rbGate) { if (rbGate === 2) send(id, { t: "sealday", text: ONW.rabbitMadman.FAIL_TEXT }); return; }
    const trGate = ONW.trapMaster ? ONW.trapMaster.dayGate(g, id, [target], { multi: true }) : 0;   // 罠師: 罠を張られた人が対象なら昼能力は失敗して消費され、使った人は投票権を失う（マイクラ版 checkAndTriggerTrapMaster）。レンは複数回使えるので、その1回分だけ失敗する（使用回数を1回分消費する。マイクラ版は罠チェックより前に回数を増やす）
    if (trGate) { if (trGate !== 1) { (g.renUseCount = g.renUseCount || {})[id] = ONW.ren.useCountOf(g, id) + 1; send(id, { t: "trapday", text: ONW.trapMaster.TRAP_TEXT, target: trGate.target }); } return; }
    const e = ONW.ren.apply(g, id, target);
    if (!e) return;
    ONW.watcher.touch(g, id, [target]);   // 静観者: 能力を使われた（龍の狂人の逆鱗の記録もこの共通入口から入る）
    send(id, { t: "rendone", text: ONW.ren.resultText(nameOf(target), e.changed), text2: e.isMoses ? ONW.ren.mosesText(nameOf(target)) : null, target, changed: e.changed, moses: e.isMoses, remain: ONW.ren.remainOf(g, id), last: ONW.ren.remainOf(g, id) <= 0 });
    const sp = g.players.find((q) => q.id === id), speak = sp && sp.isCpu && !isDead(id) ? ONW.roleHook("ren", "cpuSpeak") : null;   // CPU（デバッグで使わせたときだけ。「〇〇の役職は変化しています。」と言う）
    if (speak) { const items = speak(ONW.cpu.kit, g, sp, e); if (items.length) enqueue(items); }
    sendSpecInfo();
  }
  /**
   * ホクマーの昼能力（ホストのみ・js/roles/village/hokma.js）。検証 → ONW.hokma.apply（回数+1・g.remain を10秒短縮）→ 本人にだけ「昼時間を10秒短縮しました。」。
   *   ・議論はそのまま続く。短縮した残り時間は tick を送り直して全員へ即時反映する（マイクラ版は毎秒処理で反映。等価）。残りが0になったら次の毎秒処理で昼が終わる。
   *   ・使うたびに全員の画面へ時計の演出（hokmafx。だれが使ったかは載せない）を出す。
   *   ・結果発表の「昼行動結果」には、結果を作るときに回数をまとめて書く（buildResultObj → ONW.hokma.resultLines）。
   */
  function hostHokma(id) {
    const g = G();
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (!ONW.hokma || !ONW.hokma.canUse(g, id)) return;
    const e = ONW.hokma.apply(g, id);
    if (!e) return;
    mpDay(id, "hokma");   // 多重人格: 反転トリガー（マイクラ版はホクマーの使用ごとに triggerMultiPersonaFlip）
    ONW.watcher.touch(g, id, []);   // 静観者・モーゼス: 能力を使った（対象はいない。マイクラ版 markWatcherTouchedByDayAbility(myId, []) と同じ）
    send(id, { t: "hokmadone", text: ONW.hokma.doneText(), count: e.count });   // 本人にだけ
    { const fx = { t: "hokmafx" }; sendAll(fx); sendSpec(fx); }   // 全員の画面に出す時計の演出（だれが使ったかは載せない）
    if (typeof g.remain === "number") { sendAll({ t: "tick", sec: g.remain }); sendSpec({ t: "tick", sec: g.remain }); }   // 短縮した残り時間をすぐ全員へ
    { const sec = 10 * Object.values(g.hokmaUseCount || {}).reduce((a, b) => a + (b || 0), 0); if (sec > 0) { const pm = { t: "hokmapub", sec }; sendAll(pm); sendSpec(pm); } }   // 公開情報用: 累計の短縮秒数を全員へ（使うたびに情報が増えるのではなく秒数だけ伸びる。2026-11-29 作者指示）
    const sp = g.players.find((q) => q.id === id), speak = sp && sp.isCpu && !isDead(id) ? ONW.roleHook("hokma", "cpuSpeak") : null;   // CPU（デバッグで使わせたときだけ。「昼時間を短縮していました。」と言う＝結果開示の分類。docs/cpu-speech.md）
    if (speak) { const items = speak(ONW.cpu.kit, g, sp, e); if (items.length) enqueue(items); }
    sendSpecInfo();
  }
  /**
   * 代行者の昼能力（ホストのみ・js/roles/neutral/agent.js）。検証（ONW.agent.canUse: 「対象を守れ」の指令のときだけ）→ 使用済みにして、本人にだけ「あなたの指令対象は○○です。」。
   *   ・対象の再確認だけなので、盤面・タイマー・演出には影響しない（マイクラ版 main.js の昼アクションと同じ）。
   *   ・静観者（watcher）の「能力を使われた」には数えない（マイクラ版の代行者の昼アクションは markWatcherTouchedByDayAbility を呼ばない）。
   */
  function hostAgent(id) {
    const g = G();
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (!ONW.agent || !ONW.agent.canUse(g, id)) return;
    const text = ONW.agent.doneText(g, id);
    g.agentDayUsed = g.agentDayUsed || {};
    g.agentDayUsed[id] = text;   // 再接続時はこの文を戻す
    (g.agentDayLog = g.agentDayLog || []).push(id);   // 再確認の使用記録（代行者は昼能力ではないのでカルメンでも1回だけ）
    send(id, { t: "agentdone", text });   // 本人にだけ
    sendSpecInfo();
  }
  /**
   * 勝負師の昼能力（ホストのみ・js/roles/neutral/wagerer.js）。検証（ONW.wagerer.canUse・key は選択肢のキー）→ ONW.wagerer.apply
   * （g.wagererPrediction に記録。昼時間中なら何度でも選び直せる）→ 本人にだけ「{選択肢}勝利を予想しました。」。
   *   ・盤面・タイマーには影響しない。誰が何を予想したかは他の人に一切わからない（送るのは本人だけ・チャットにも出さない）。
   *   ・結果発表の「勝負師情報」と紙の演出は、結果を作るときに g.wagererPrediction から作る（buildResultObj → ONW.wagerer.lines / paperData）。
   */
  function hostWagerer(id, key) {
    const g = G();
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (!ONW.wagerer || !ONW.wagerer.canUse(g, id)) return;
    const e = ONW.wagerer.apply(g, id, key);
    if (!e) return;
    ONW.watcher.touch(g, id, []);   // 静観者・モーゼス: 能力を使った（対象はいない。マイクラ版 markWatcherTouchedByDayAbility(myId, []) と同じ）
    send(id, { t: "wagererdone", text: ONW.wagerer.noticeText(e.key), key: e.key });   // 本人にだけ
    const sp = g.players.find((q) => q.id === id), speak = sp && sp.isCpu && !isDead(id) ? ONW.roleHook("wagerer", "cpuSpeak") : null;   // CPU（デバッグ・自動で使わせたときだけ。「{選択肢}勝利を予想していました。」と言う＝結果開示の分類。docs/cpu-speech.md）
    if (speak) { const items = speak(ONW.cpu.kit, g, sp, e); if (items.length) enqueue(items); }
    sendSpecInfo();
  }
  /**
   * デバッグ(ホストのみ): CPUの昼能力を「いま」発動する（リアルタイム指定。マイクラ版 applyDebugCpuDayAbility と同じ形: 対象を選んだ瞬間に使う）。
   * kind: "dictate"(独裁) / "exchange"(交換: a と b) / "sheriff"(撃つ) / "rejob"(再就職)。使えない（役職でない・酔い中・死亡・使用済み・対象が死亡）ときは各 host〇〇 の検証で何も起きない。
   * 戻り値: 発動を試みたら true（使えない状態なら false）
   */
  net.debugDayAbility = function (id, kind, a, b) {
    const g = G();
    if (!net.isHost || !g.debugOn || !g.inGame || g.phase !== PH().ONLINE_DAY) return false;
    const p = g.players.find((q) => q.id === id);
    if (!p || !p.isCpu || isDead(id)) return false;
    if (kind === "dictate") { if (!ONW.dictator.canUse(g, id)) return false; hostDictate(id, a); }
    else if (kind === "exchange") { if (!ONW.exchanger.canUse(g, id)) return false; hostExchange(id, a, b); }
    else if (kind === "sheriff") { if (ONW.vanity && ONW.vanity.canUse(g, id)) { hostVanity(id, a); } else { if (!ONW.sheriff.canUse(g, id)) return false; hostSheriff(id, a); } }   // ヴァニティのCPUも「保安官」の昼能力として発動する
    else if (kind === "blackfox") { if (!ONW.blackFox || !ONW.blackFox.canUse(g, id)) return false; hostBlackFox(id, a, null, b && typeof b === "object" ? b : undefined); }   // 黒狐のCPU: 黒魔術（b = デバッグ指定 { outcome, role, second }）
    else if (kind === "steal") { if (!ONW.thief.canUse(g, id)) return false; hostThief(id, a); }
    else if (kind === "barrier") { if (!ONW.fairy.canUse(g, id)) return false; hostFairy(id, a); }
    else if (kind === "hide") { if (!ONW.ratMadman || !ONW.ratMadman.canUse(g, id)) return false; hostRat(id, a); }
    else if (kind === "yomi") { if (!ONW.yomi.canUse(g, id)) return false; hostYomi(id, a); }
    else if (kind === "icarus") { if (!ONW.icarus.canUse(g, id)) return false; hostIcarus(id, a); }
    else if (kind === "goranshin") { if (!ONW.goranshin.canUse(g, id)) return false; hostGoranshin(id, a); }
    else if (kind === "sheep") { if (!ONW.sheepMadman || !ONW.sheepMadman.canUse(g, id)) return false; hostSheep(id, a); }
    else if (kind === "medium") { if (!ONW.medium || !ONW.medium.canUse(g, id)) return false; hostMedium(id, a); }
    else if (kind === "counsel") { if (!ONW.counselor || !ONW.counselor.canUse(g, id)) return false; hostCounselor(id, a); }
    else if (kind === "ren") { if (!ONW.ren || !ONW.ren.canUse(g, id)) return false; hostRen(id, a); }
    else if (kind === "psy") { if (!ONW.psychologist || !ONW.psychologist.canUse(g, id)) return false; hostPsychologist(id, a, b); }
    else if (kind === "hokma") { if (!ONW.hokma || !ONW.hokma.canUse(g, id)) return false; hostHokma(id); }
    else if (kind === "agent") { if (!ONW.agent || !ONW.agent.canUse(g, id)) return false; hostAgent(id); }
    else if (kind === "wagerer") { if (!ONW.wagerer || !ONW.wagerer.canUse(g, id)) return false; hostWagerer(id, a); }   // 勝負師のCPU: a = 予想の選択肢キー（デバッグの「昼能力」タブで選ぶ）
    else if (kind === "rejob") { if (!ONW.freeter.canRejob(g, id)) return false; hostRejob(id, a); }
    else if (kind === "mind") { if (!ONW.mindWolf.canUse(g, id)) return false; hostMind(id, a); }
    else if (kind === "sense") { if (!ONW.senseSeer.canUse(g, id)) return false; hostMind(id, a); }
    else if (kind === "photo") { if (!ONW.nanoka || !ONW.nanoka.photoCanUse(g, id)) return false; hostMind(id, a); }
    else if (kind === "libra") { if (!ONW.libra.canUse(g, id)) return false; hostLibra(id, a, b); }
    else if (kind === "predict") { if (!ONW.predictor.canUse(g, id) || !Array.isArray(a)) return false; ONW.predictor.apply(g, id, a); }   // 予想屋のCPU: 何人でも。使うたびに上書き（議論は打ち切らない）
    else return false;
    return true;
  };
  /**
   * 予想屋の昼能力（ホストのみ・js/roles/neutral/predictor.js）。検証（使える人・ids は人のIDの配列）→ ONW.predictor.apply（g.predictorGuesses に記録。
   * 死亡した人も含めて席にいる全員を選べる・重複なし）→ 本人に「予想が保存された」（predsaved）。投票が始まる（phase が昼でなくなる）までは何度でも選び直せる。
   * 天秤と違って議論は打ち切らない。誰が予想屋かは他の人に一切わからない（送るのは本人だけ・チャットにも出さない）。
   */
  function hostPredict(id, ids, close) {
    const g = G();
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (!Array.isArray(ids) || ids.length > 100 || !ONW.predictor.canUse(g, id)) return;
    const rbGate = ONW.rabbitMadman ? ONW.rabbitMadman.dayGate(g, id, ids) : 0;   // 兎の狂人: 草むらに隠れた人が対象なら昼能力は失敗して消費される（マイクラ版 failRabbitHiddenDayTarget）
    if (rbGate) { if (rbGate === 2) send(id, { t: "sealday", text: ONW.rabbitMadman.FAIL_TEXT }); return; }
    if (!ONW.predictor.apply(g, id, ids)) return;
    if (close) mpDay(id, "predictor");   // 多重人格: 反転トリガー（予想を確定したときだけ。選び直しでは反転しない）
    send(id, predSavedMsg(g, id, !!close));
  }
  function predSavedMsg(g, id, close) {
    const ids = ONW.predictor.guessOf(g, id) || [];
    return { t: "predsaved", names: ids.map(nameOf), text: ONW.predictor.doneText(g, ids, nameOf), close: !!close };
  }
  /**
   * 天秤の昼能力（ホストのみ）。検証（使える人・生きている別々の2人）→ ONW.libra.apply（g.libra に記録）→ 結果発表の昼行動結果（dayLogsAll）→ 本人に「制限しました」→
   * 選ばれた2人を全員のチャットに知らせる（天秤通知。誰が使ったかは書かない）→ 議論を打ち切ってすぐ投票へ（toVote。考え中のCPUの酔い覚めの能力は先に使わせる）。
   * 投票の制限は ONW.libra.limit / ok / voteTargets（ホストの票の検査・CPUの投票・vote_start の libra）。妖狐がいれば先に妖狐投票（制限なし）→ そのあとの本投票が制限される。
   */
  function hostLibra(id, a, b) {
    const g = G();
    if (!net.isHost || !g.inGame || (g.phase !== PH().ONLINE_DAY && g.phase !== PH().ONLINE_VOTE)) return;
    if (monkeyBusy(id)) return;   // 猿演出の発動待ち中は同じ人の再使用を受け付けない
    const reselect = g.phase === PH().ONLINE_VOTE;
    if (typeof a !== "string" || typeof b !== "string" || a === b || !(reselect ? ONW.libra.canReselect(g, id) : ONW.libra.canUse(g, id))) return;
    mpDay(id, "libra");   // 多重人格: 反転トリガー
    const rbGate = ONW.rabbitMadman ? ONW.rabbitMadman.dayGate(g, id, [a, b]) : 0;   // 兎の狂人: 草むらに隠れた人が対象なら昼能力は失敗して消費される（マイクラ版 failRabbitHiddenDayTarget）
    if (rbGate) { if (rbGate === 2) send(id, { t: "sealday", text: ONW.rabbitMadman.FAIL_TEXT }); return; }
    const trGate = ONW.trapMaster ? ONW.trapMaster.dayGate(g, id, [a, b]) : 0;   // 罠師: 罠を張られた人が対象なら昼能力は失敗して消費され、使った人は投票権を失う（マイクラ版 checkAndTriggerTrapMaster）
    if (trGate) { if (trGate !== 1) send(id, { t: "trapday", text: ONW.trapMaster.TRAP_TEXT, target: trGate.target }); return; }
    if (!reselect) flushCpuSober();                       // 考え中のCPUの酔い覚めの能力は、待たずに使う（昼が終わるとき）
    let mk = null; if (ONW.monkeyMadman) { mk = ONW.monkeyMadman.redirectPair(g, id, a, b, "libra"); if (mk) { a = mk[0]; b = mk[1]; } }   // 猿の狂人: 猿凸（2人ともランダムに変わる。酔い覚めの処理が終わってから差し替える）
    monkeyGate(id, !!mk, () => hostLibraApply(id, a, b, reselect));   // 猿が出て裏に戻ってから発動（猿凸なし・煙幕中は即時）
  }
  function hostLibraApply(id, a, b, reselect) { const g = G();
    const L = reselect ? ONW.libra.applyReselect(g, id, a, b) : ONW.libra.apply(g, id, a, b);
    if (!L) return;
    ONW.watcher.touch(g, id, [a, b]);   // 静観者: 能力を使われた
    (g.dayLogsAll = g.dayLogsAll || []).push(ONW.libra.actText(rn, nameOf(id), nameOf(a), nameOf(b), L.role));   // 結果発表の「昼行動結果」
    send(id, { t: "libradone", a: nameOf(a), b: nameOf(b) });   // 本人の情報確認に「A と B に投票対象を制限しました。」
    pushChat(null, ONW.libra.noticeText(nameOf(a), nameOf(b)), "sys");   // 全員のチャット・結果のチャット履歴に残る（マイクラ版の天秤通知）。誰が使ったかは出さない
    sendSpecInfo();
    if (reselect) { beginVote(true); return; }   // 選び直し: 票とタイマーをリセットして通常投票をやり直す
    // 天秤が発動したら、大きな⚖️が全員の画面に出てから投票スタート（その間、昼のタイマーは止める）
    clearTimers(); haltClock();
    g.libraFlashing = true;
    sendAll({ t: "libraflash" }); sendSpec({ t: "libraflash" });
    holdableTimeout(() => { const h = G(); if (!net.isHost || !h.inGame || h.phase !== PH().ONLINE_DAY || !h.libraFlashing) return; h.libraFlashing = false; toVote(); }, ONW.LIBRA_FLASH_MS || 2300);
  }
  /** 銀狼にハッキングされた人の偽の昼能力（ホストのみ）。ONW.hack.dayAct が検証して偽の結果の文を作る（盤面・票・死亡は何も動かない）→ 本人にだけ結果を返す */
  function hostFakeDay(id, d) {
    const g = G();
    const r = ONW.hack.dayAct(g, id, d);
    if (!r) return;
    if (r.predsaved) { send(id, { t: "predsaved", names: r.names, text: r.text, close: r.close }); return; }
    if (d.kind === "hokma") send(id, { t: "hokmafx" });   // ホクマーを思い込んだ人: 本物は使うと全員の画面に時計演出が出るので、偽でも本人だけには同じ時計演出を出す（タイマーは減らさない・他の人には見せない）
    if (r.mind) { send(id, { t: "mindday", id: r.mind.target, text: r.text, role: r.mind.role, items: [{ id: r.mind.target, role: r.mind.role }] }); send(id, { t: "minddone" }); return; }   // 心眼の人狼を思い込んだ人: 本物と同じく対象のカードがめくれる演出を本人だけに出す（文は mindday 側で情報確認に残る）
    if (r.sense) { send(id, { t: "senseday", id: r.sense.target, text: r.text, key: r.sense.key }); send(id, { t: "minddone" }); return; }   // 感覚の占い師を思い込んだ人: 同じくカードがめくれて気配が出る演出を本人だけに
    if (r.photo) { send(id, { t: "photoday", id: r.photo.target, by: id, key: r.photo.key, text: r.text }); send(id, { t: "minddone" }); return; }   // 三月なのか（代行クライアント等）: 📷→📸の演出を本人だけに（盤面の写真記録には残らない）
    send(id, { t: "hackday", text: r.text });
  }
  /** 銀狼にハッキングされた人の偽の連鎖（朝のうち・酔い覚め後の議論中に1回）。選択が足りなければ何もしない。使うと偽の結果の文（と偽の占いの演出）だけが出る */
  function hostFakeChain(id, d) {
    const g = G(), ar = (g.morningAct || {})[id], sel = d.sel || {}, byId = (x) => g.players.find((p) => p.id === x);
    const selfOk = !!((ONW.roleDef(ar) || {}).stagePick || {}).self;
    const okP = (x) => typeof x === "string" && (x !== id || selfOk) && !!byId(x) && !isDead(x);
    const okG = (x) => Number.isInteger(x) && x >= 0 && x < g.center.length;
    const players = [...new Set((sel.players || []).filter(okP))], graves = [...new Set((sel.graves || []).filter(okG))];
    const pk = ((ar === "cosplayer" && ONW.hack.cosValid(g, id, sel.pick)) || (ar === "copylist" && ONW.hack.copyValid(g, id, sel.pick)) || ((ar === "nanoka" || ar === "hotaru") && Number.isInteger(sel.pick))) ? sel.pick : undefined;   // コスプレイヤー・コピリスト: 偽の候補から選んだ番号 / なのか・ホタル: 形態・変身の選択番号（これが無いと偽の連鎖が完了条件を満たせず使えなかった）
    if (!selComplete(ar, pk === undefined ? { players, graves } : { players, graves, pick: pk })) return;
    const r = ONW.hack.result(g, id, ar, pk === undefined ? { players, graves } : { players, graves, pick: pk });
    ONW.hack.fakeExpose(g, id, ar, { players, graves });   // 偽の暴露狂人: 昼の始まりに本人の画面にだけ偽の暴露が出る
    if (ar === "gunman" && players[0] && ONW.gunman) { ONW.gunman.fakeRecord(g, id, players[0]); send(id, { t: "gunmanscope", target: players[0] }); }   // 偽のガンマン: 本人の画面にだけ偽の開示が出る
    const lines = r.text ? r.text.split("\n") : [];
    if (!lines.length) return;
    g.morningDone[id] = true;
    const nc = ONW.hack.fakeChain(g, id, ar, r.newRole, r.chainRole);   // 偽の墓荒らし・ドッペル・コスプレで、さらに能力のある偽の役職を手にしたら続けて1回（本物と同じ連鎖）
    if (nc) { g.morningDone[id] = false; lines.push(g.phase === PH().ONLINE_DAY ? "この役職の能力も、議論中に1回だけ使えます。" : "この役職の能力も、朝のうちに1回だけ使えます。"); }
    (g.morningAck = g.morningAck || {})[id] = lines;
    const day = g.phase === PH().ONLINE_DAY;
    if (day) (g.soberLines[id] = g.soberLines[id] || []).push(...lines);
    const rev = r.rev ? Object.assign({}, r.rev, day ? { day: true } : {}) : null;
    { let ackChain = nc, ackSlot = d.slot || "main";
      if (!ackChain && ONW.chemical && ONW.chemical.is(g, id)) { const other = chainOf(g, id); if (other) { ackChain = other.role; ackSlot = other.slot; } }
      send(id, { t: "ack", done: true, lines, text: lines.join(" "), reveal: rev, chain: ackChain, chainSlot: ackSlot, draw: ackChain ? (ackSlot === "sub" && ackSlot !== (d.slot || "main") ? ONW.chemical.withSlot(g, id, "sub", () => chainDraw(id, ackChain)) : chainDraw(id, ackChain)) : null, peek: null }); }
    sendSpecInfo();
    if (g.phase === PH().ONLINE_MORNING && !chainPending(g)) phaseTimer("morning", g.timers.morning, toSettle, true);
    pushAbilityHl();
    rerender();
  }
  function hostDictate(id, target) {
    const g = G();
    if (!net.isHost || !g.inGame || g.phase !== PH().ONLINE_DAY) return;
    if (monkeyBusy(id)) return;   // 猿演出の発動待ち中は同じ人の再使用を受け付けない
    if (!ONW.dictator.canUse(g, id) || !ONW.dictator.targets(g, id).includes(target)) return;
    mpDay(id, "dictator");   // 多重人格: 反転トリガー
    const rbGate = ONW.rabbitMadman ? ONW.rabbitMadman.dayGate(g, id, [target]) : 0;   // 兎の狂人: 草むらに隠れた人が対象なら昼能力は失敗して消費される（マイクラ版 failRabbitHiddenDayTarget）
    if (rbGate) { if (rbGate === 2) send(id, { t: "sealday", text: ONW.rabbitMadman.FAIL_TEXT }); return; }
    const trGate = ONW.trapMaster ? ONW.trapMaster.dayGate(g, id, [target]) : 0;   // 罠師: 罠を張られた人が対象なら昼能力は失敗して消費され、使った人は投票権を失う（マイクラ版 checkAndTriggerTrapMaster）
    if (trGate) { if (trGate !== 1) send(id, { t: "trapday", text: ONW.trapMaster.TRAP_TEXT, target: trGate.target }); return; }
    flushCpuSober();                       // 考え中のCPUの酔い覚めの能力は、待たずに使う（昼が終わるとき）
    let mk = null; if (ONW.monkeyMadman) { mk = ONW.monkeyMadman.redirectSingle(g, id, target, "dictator"); if (mk) target = mk; }   // 猿の狂人: 猿凸（処刑対象がランダムに変わる。酔い覚めの処理が終わってから差し替える）
    monkeyGate(id, !!mk, () => hostDictateApply(id, target));   // 猿が出て裏に戻ってから発動（猿凸なし・煙幕中は即時）
  }
  function hostDictateApply(id, target) { const g = G();
    const decl = ONW.dictator.declare(g, id, target); ONW.watcher.touch(g, id, [target]);   // 静観者: 能力を使われた
    if (decl && decl.pending) {   // カルメン独裁1人目: 議論は続け、本人にもう1人選べることを知らせる
      pushChat(null, `独裁者 ${nameOf(id)} が独裁を宣言しました。${nameOf(target)} を独裁処刑対象にしました。`, "sys");
      send(id, { t: "sealday", text: "もう一度独裁処刑を選べます。" });
      sendSpecInfo(); pushAbilityHl(); rerender(); return;
    }
    pushChat(null, `独裁者 ${nameOf(id)} が独裁を宣言しました。議論を打ち切り、${(g.dictator.targets || [target]).map(nameOf).join("・")} を独裁処刑します。`, "sys");   // 全員のチャット・結果のチャット履歴に残る
    clearTimers(); haltClock();
    g.foxVote = null; g.phase = PH().ONLINE_VOTE;
    sendAll({ t: "vote_start", dictator: true });   // 各自の画面: 昼の操作を閉じて「結果を待っています」にする（投票の選択は出さない）
    sendSpec({ t: "specphase", phase: PH().ONLINE_VOTE });
    sendSpecInfo();
    finishVoting();
  }

  /** 妖狐投票の終わり。得票数を全員に発表 → 最多得票の妖狐だけが追放される（従者の身代わりつき）→ 追放された人のカードだけがめくれる → 連鎖で死ぬ人（恋人の心中・キューピッドと背徳者の後追い）→ 票を空にして本投票へ。
   *  追放された人がいなければ、票数が出るだけでカードはめくれない（3秒の発表のあと本投票）。 */
  function finishFoxVote() {
    const g = G();
    g.voteClosed = true; sendAll({ t: "voteclosed" });   // 妖狐投票の締め切り（発表中は票先を変えられない。本投票開始で解除）
    clearTimers();
    Object.keys(g.votes || {}).forEach((v) => { if (isDead(v) || isDead(g.votes[v])) delete g.votes[v]; });   // 死んだ人の票・死んだ人への票は数えない
    g.voteKind = "fox";   // ギャンブラーの票数は妖狐投票用に別々に引いた分で数える（演出の票数計算も含む。本投票へ進む前に戻す）
    const r = ONW.foxVote.resolve(g), v = ONW.foxVote.view(g, r), pl = ONW.foxVote.plan(g, r);
    g.foxVote = { active: false, completed: false, wait: true, noVote: (g.deadIds || []).slice(), votes: { ...g.votes }, counts: r.counts, topIds: r.topIds, executedIds: r.executed, subs: r.subs, huntIds: r.huntIds || [], view: v };   // huntIds: キツネ狩りの1票で狩られた席（札「狩猟」・死亡チャット用）
    emSync();   // 選挙管理委員: 妖狐投票の結果を発表している間は矢印を消す
    const pn = (id) => (g.players.find((p) => p.id === id) || {}).name || "?";
    const pgv = ONW.penguin.view(g, pn);   // ペンギン: 妖狐投票でも、ペンギンに投票した人の票は滑る（vote.tally が滑ったあとの票で数える）。票数が出たあとにペンギンが滑る演出を、追放の演出より先に流す
    const pg = pgv.length ? { slides: pgv, steps: ONW.vote.penguinSteps(g).steps.map((st) => Object.entries(st).map(([id, c]) => ({ id, c }))) } : null;
    const exs = null;   // 交換者は通常投票のみ（妖狐投票では入れ替えも演出もない）
    const fa = ONW.fairy ? ONW.fairy.resultData(g, pn) : null;   // 妖精さん: 妖狐投票でも、バリアがついた人の票は1票防がれる（vote.tally が引いたあとの票で数える）。交換者のあとに🧚が来て票を1減らす演出を流す（本投票の結果発表と同じ ONW.fairy.run）
    const go = ONW.goranshin ? ONW.goranshin.resultData(g, pn) : null;   // 御乱心: 妖狐投票でも、使った人の投票先はランダムに変わる（vote.tally が書き換えたあとの票で数える）。票数が出たあと、ペンギンより先に票が動く演出を流す（本投票の結果発表と同じ ONW.goranshin.run2）
    const sh = ONW.sheepMadman ? ONW.sheepMadman.resultData(g, pn) : null;   // 羊の狂人: 妖狐投票でも、迷える子羊の投票先はランダムに変わる。御乱心のあとに 🐏 で票が動く演出を流す（本投票の結果発表と同じ ONW.sheepMadman.run2）
    const fx = go || sh || pg || exs || fa ? { first: go ? go.steps[0] : sh ? sh.steps[0] : pg ? pg.steps[0] : exs ? exs.steps[0] : fa.steps[0], go, sh, pg, ex: exs, fa } : null;
    if (fx) fx.ms = ONW.foxVote.countsMs(fx);
    g.foxVote.slides = pgv;   // 結果発表の役職情報用
    const m = { t: "foxvote", view: v };
    if (fx) m.fx = fx;
    if (pl) m.flash = { ids: pl.ids, subs: pl.subs, chain: pl.chain, huntIds: pl.huntIds || [] };   // 全員の画面で、追放された人のカードがめくれる演出
    sendAll(m); sendSpec(m);
    pushChat(null, v.counts.length ? `妖狐投票 得票数: ${v.counts.map((c) => `${c.name} ${c.n}票`).join("、")}` : "妖狐投票: 得票はありませんでした。", "sys");
    if (!pl) pushChat(null, "妖狐投票では誰も追放されませんでした。", "sys");
    if (go) go.list.filter((x) => x.ok).forEach((x) => pushChat(null, `妖狐投票 ${x.voter} の投票先が ${x.to} に変わりました。`, "sys"));   // 誰が使ったかは書かない（昼行動結果は結果発表で出る）。先が変わらなかった（元と同じ）ときは書かない
    if (sh) sh.list.filter((x) => x.ok).forEach((x) => pushChat(null, `妖狐投票 ${x.voter} の投票先が ${x.to} に変わりました。`, "sys"));   // 羊の狂人も同じ（誰が使ったかは書かない）
    pgv.forEach((x) => pushChat(null, `妖狐投票 ペンギン ${x.by} に投票した ${x.voters.join("・")} の${x.w}票は、${x.to} へ滑りました。`, "sys"));
    if (fa) fa.list.filter((x) => x.ok).forEach((x) => pushChat(null, `妖狐投票 ${x.target}は妖精のバリアによって守られました。`, "sys"));   // 誰が付与したかは書かない（昼行動結果は結果発表で出る）。票を防げなかった（0票）バリアは書かない
    g.voteKind = null;   // ここから先（本投票）は通常投票の票数
    const wait = (pl ? pl.ms : 3000) + (fx ? fx.ms : 0);   // ペンギン・交換者・妖精さんの演出のぶん、追放（と本投票）を遅らせる
    holdableTimeout(() => {
      try {
        const cur = ONW.game;
        if (!cur || cur !== g || g.phase !== PH().ONLINE_VOTE || !g.foxVote || !g.foxVote.wait) return;
        if (pl) ONW.foxVote.execute(g, pl);   // 演出が終わってから死亡にする（killPlayer が心中・後追いまで連鎖させる）
        g.foxVote.wait = false; g.foxVote.completed = true;
        beginVote(true);
      } catch (e) {   // 発表後の処理で例外が出ても、発表待ち(wait)のまま全員が止まらないようにする（以前は wait が戻らず、ホストの「次へ」でも finishVoting が即returnして詰んだ）
        if (typeof console !== "undefined" && console.error) console.error("[foxvote] 発表後の処理で例外（本投票へ進めます）:", e);
        if (ONW.game === g && g.phase === PH().ONLINE_VOTE && g.foxVote && g.foxVote.wait) { g.foxVote.wait = false; g.foxVote.completed = true; beginVote(true); }
      }
    }, wait);
  }

  /** 結果確定の途中で例外が出ても「結果を待っています…」のまま止まらないための保険:
   *  途中までの盤面のまま勝敗判定と結果の作成（finalizeResult）をやり直して、結果発表へ進める */
  function forceFinalize(why, e) {
    if (typeof console !== "undefined" && console.error) console.error("[vote] " + why + "（結果発表へ進めます）:", e);
    const g = G();
    if (!g || g.phase !== PH().ONLINE_VOTE || g.resultObj) return;
    try { finalizeResult(); } catch (e2) { if (typeof console !== "undefined" && console.error) console.error("[vote] 結果の作成にも失敗しました:", e2); }
  }

  /** 投票終了が「選択・推理・妖狐投票の発表待ち」で弾かれたときの見張り: 待ちが解けたら投票終了をやり直し、待ちの自動化タイマーが消えていたら仕掛け直す（タイマーはもう止まっているので、見張りが無いと二度と進まない） */
  let voteEndRetryId = null;
  function armVoteEndRetry(tries) {
    if (voteEndRetryId) return;
    const g = G(), n = tries || 0;
    voteEndRetryId = holdableTimeout(() => {
      voteEndRetryId = null;
      const cur = G();
      if (cur !== g || cur.phase !== PH().ONLINE_VOTE || cur.resultObj) return;
      const waiting = chainAsking() || detAsking() || ghostAsking() || (cur.foxVote && cur.foxVote.wait);
      if (waiting) {
        // 選択・推理の自動化タイマーが消えている席は仕掛け直す（CPUは2秒・人間は30秒猶予。残っている席には触らない）
        const rearm = (ask, fn) => Object.keys(ask || {}).forEach((id) => { if (!askDrop[id]) armAskDrop(id, fn, ask[id].cpu ? CPU_THINK_MS : ASK_GRACE_MS); });
        rearm(cur.strawAsk, autoAsk); rearm(cur.detAsk, detAuto); rearm(cur.ghostAsk, ghostAuto);
        if (cur.foxVote && cur.foxVote.wait && n >= 30) {   // 妖狐投票の発表待ちが30秒以上解けない: 発表後のタイマーが消えたものとして、本投票へ進める（resumeTimers と同じ復旧）
          const fv = cur.foxVote, pl = (fv.executedIds || []).length ? ONW.foxVote.plan(cur, { counts: fv.counts || {}, topIds: fv.topIds || [], executed: fv.executedIds, subs: fv.subs || [] }) : null;
          if (pl) ONW.foxVote.execute(cur, pl);
          fv.wait = false; fv.completed = true;
          beginVote(true);
          return;
        }
        armVoteEndRetry(n + 1);
        return;
      }
      if (cur.tickId || typeof cur.remain !== "number" || cur.remain > 0) return;   // まだ投票時間内（タイマーが終わらせる）か、選択待ちの後処理が進行中（残り時間表示なし）なら触らない
      try { finishVoting(); } catch (e) { forceFinalize("投票終了の見張りで例外", e); }
    }, 1000);
  }
  function finishVoting() {
    const g = G();
    if (g.phase !== PH().ONLINE_VOTE) return;
    if (chainAsking()) { armVoteEndRetry(); return; }   // わら人形・アサシンが選んでいる間は、勝手に終わらせない
    if (g.dukeMeeting && g.dukeMeeting.active) { finishDukeMeeting(); return; }   // 魔界公爵追放会議の投票が終わった
    if (g.cinderellaVote && g.cinderellaVote.active) { finishCinderellaVote(); return; }   // シンデレラ投票が終わった
    flushCpuVotes();             // 2秒考え中のCPUの票は、投票が終わる前に入れる（ホストの「次へ」など）
    if (g.foxVote && g.foxVote.wait) { armVoteEndRetry(); return; }   // 妖狐投票の結果を発表している間
    if (g.foxVote && g.foxVote.active) { finishFoxVote(); return; }   // 妖狐投票が終わった: 得票数を出して、本投票へ
    if (detAsking()) { armVoteEndRetry(); return; }     // 名探偵が推理している間は、勝手に終わらせない
    if (ghostAsking()) { armVoteEndRetry(); return; }   // 探偵の亡霊が推理している間も、勝手に終わらせない
    g.voteClosed = true; sendAll({ t: "voteclosed" });   // 本投票の締め切り。以後の選択フェーズ（名探偵・道連れ・暗殺・会議カウントダウン・亡霊）では通常票を変更できない
    Object.keys(g.votes || {}).forEach((v) => { if (isDead(v) || isDead(g.votes[v])) delete g.votes[v]; });   // 死んだ人の票・死んだ人への票は数えない（妖狐投票で死んだ人の票が残っていても無効）
    g.emClosed = true; emSync();   // 選挙管理委員: 投票が締め切られた → 矢印を消す
    clearActWait(true);   // デバッグの投票先固定で全員ぶん入って終わる場合も、ボタンを消す
    clearTimers();
    g.detectiveGuesses = {}; g.detectiveSuccess = {}; g.detectiveDone = false; g.detAsk = {};   // 名探偵の推理は投票のたびに作り直す
    try {
      ONW.vote.resolveElimination(g);
      g.catPicks = {}; g.tigerPicks = {}; g.catSources = {}; g.catBitePick = {}; g.catInfo = {}; g.cursedWolfIds = []; g.strawTargets = {}; g.hunterTargets = {}; g.hunterChain = {}; g.necromancerWraithIds = []; g.necromancerWraithIsMimic = {}; g.necromancerWraithFrom = {}; g.necromancerApplied = false; g.counselorTarget = {}; g.counselorLog = []; g.counselorConverted = {}; g.counselorForced = []; g.counselorMisplaced = []; g.psychologistResult = {}; g.psychologistLog = []; g.renUseCount = {}; g.renActionLog = {}; g.renUsedOnMoses = {}; g.assassinTargets = {}; g.assassinList = []; g.bountyTargets = {}; g.bountyList = []; g.strawAsk = {}; g.dukeResult = null; g.dukeJudged = []; g.dukeDead = []; g.dukeMeeting = null;   // 猫又・黒猫・わら人形・アサシン・賞金稼ぎの選択と、シュレディンガーの猫の参照先は、この結果ごとに決め直す
      startDetective();   // カードがめくれる前に、名探偵が推理する（終わったら proceedChain へ）
    } catch (e) { forceFinalize("結果確定の途中で例外", e); }   // 例外でタイマーも無いまま止まらないように、結果発表へ強制確定する
  }

  // ---- 名探偵の推理（投票のあと・カードがめくれる前。わら人形・アサシンの選択とは別の待ち。進行タイマーは無いが、無回答のまま止まらないための保険タイマーだけある）----
  //  待ち表示は全員同じ（「結果を待っています…」）で、誰が名探偵か・何人いるかは出さない。名探偵がいない試合は何も起きない
  const detAsking = () => { const a = G().detAsk; return !!a && Object.keys(a).length > 0; };
  const detAskMsg = (id) => { const g = G(); return { t: "detask", pool: ONW.detective.pool(g), slots: g.players.map((p) => ({ id: p.id, name: p.name, me: p.id === id })) }; };
  function startDetective() {
    const g = G();
    if (g.phase !== PH().ONLINE_VOTE) return;
    if (g.detectiveDone) { proceedChain(); return; }
    g.detectiveDone = true;
    const ids = ONW.detective.holders(g);
    if (!ids.length) { proceedChain(); return; }
    haltClock();
    g.detAsk = {};
    ids.forEach((id) => {
      const p = g.players.find((q) => q.id === id);
      if (p && p.isCpu) { g.detAsk[id] = { cpu: true }; clearTimeout(askDrop[id]); askDrop[id] = setTimeout(() => { if (G() === g) detAuto(id); }, CPU_THINK_MS); }   // CPUは2秒考えてから推理する
      else if (!p || (p.id !== net.selfSeat && !(net.conns[p.id] && net.conns[p.id].open))) ONW.detective.record(g, id, ONW.detective.autoPicks(g, id));   // 通信が切れている人はその場で自動
      else { g.detAsk[id] = {}; armAskDrop(id, detAuto, ASK_HUMAN_MS); }   // 接続が生きていても答えない人への保険: 制限時間（ASK_HUMAN_MS）を過ぎたら自動で推理する。切断したら30秒猶予のタイマーが上書きする
    });
    if (!detAsking()) { proceedChain(); return; }
    sendAll({ t: "detwait", on: true });
    Object.keys(g.detAsk).forEach((id) => { if (!g.detAsk[id].cpu) send(id, detAskMsg(id)); });
  }
  /** 1人が推理し終わった / 全員そろったら次へ */
  function detAfter() {
    const g = G();
    if (detAsking()) return;
    sendAll({ t: "detwait", on: false });
    try { proceedChain(); } catch (e) { forceFinalize("名探偵の推理の後処理で例外", e); }
  }
  /** 推理している人の代わりに自動で決める（CPU・通信が切れた人・ホストのスキップ） */
  function detAuto(id) {
    const g = G();
    if (!g.detAsk || !g.detAsk[id] || g.phase !== PH().ONLINE_VOTE) return;
    clearTimeout(askDrop[id]);
    ONW.detective.record(g, id, ONW.detective.autoPicks(g, id));
    const cpu = g.detAsk[id].cpu;
    delete g.detAsk[id];
    if (!cpu) send(id, { t: "detask", close: true });
    detAfter();
  }

  // ---- 探偵の亡霊の推理（連鎖と魔界公爵会議が終わったあと・勝敗判定の直前。名探偵の推理と同じ作り。進行タイマーは無いが、無回答の保険タイマーだけある）----
  //  死亡した探偵の亡霊だけが、相手を1人選んで最終役職をキーボードで入力する。待ち表示は全員同じ
  //  （「結果を待っています…」）で、誰が探偵の亡霊か・何人いるかは出さない。発動する亡霊がいない試合は何も起きない。
  //  入力が終わるまで結果発表は始まらない＝探偵の亡霊のカードは「はてな」のまま伏せられる（作者メモの演出）
  const ghostAsking = () => { const a = G().ghostAsk; return !!a && Object.keys(a).length > 0; };
  const ghostAskMsg = (id) => { const g = G(); return { t: "ghostask", cands: g.players.filter((p) => p.id !== id).map((p) => ({ id: p.id, name: p.name })) }; };
  function startGhostAsks() {
    const g = G();
    if (g.phase !== PH().ONLINE_VOTE || g.abandoned || !ONW.detectiveGhost) { finalizeResult(); return; }
    const ids = ONW.detectiveGhost.pending(g);
    if (!ids.length) { finalizeResult(); return; }
    haltClock();
    g.ghostAsk = {};
    ids.forEach((id) => {
      const p = g.players.find((q) => q.id === id);
      if (p && p.isCpu) { g.ghostAsk[id] = { cpu: true }; clearTimeout(askDrop[id]); askDrop[id] = setTimeout(() => { if (G() === g) ghostAuto(id); }, CPU_THINK_MS); }   // CPUは2秒考えてから推理する
      else if (!p || (p.id !== net.selfSeat && !(net.conns[p.id] && net.conns[p.id].open))) ONW.detectiveGhost.autoPick(g, id);   // 通信が切れている人はその場で自動
      else { g.ghostAsk[id] = {}; armAskDrop(id, ghostAuto, ASK_HUMAN_MS); }   // 接続が生きていても答えない人への保険: 制限時間（ASK_HUMAN_MS）を過ぎたら自動で推理する。切断したら30秒猶予のタイマーが上書きする
    });
    if (!ghostAsking()) { finalizeResult(); return; }
    sendAll({ t: "ghostwait", on: true });
    Object.keys(g.ghostAsk).forEach((id) => { if (!g.ghostAsk[id].cpu) send(id, ghostAskMsg(id)); });
  }
  /** 1人が推理し終わった / 全員そろったら結果発表へ */
  function ghostAfter() {
    const g = G();
    if (ghostAsking()) return;
    sendAll({ t: "ghostwait", on: false });
    try { finalizeResult(); } catch (e) { forceFinalize("探偵の亡霊の推理の後処理で例外", e); }
  }
  /** 推理している人の代わりに自動で決める（CPU・通信が切れた人・ホストのスキップ） */
  function ghostAuto(id) {
    const g = G();
    if (!g.ghostAsk || !g.ghostAsk[id] || g.phase !== PH().ONLINE_VOTE) return;
    clearTimeout(askDrop[id]);
    ONW.detectiveGhost.autoPick(g, id);
    const cpu = g.ghostAsk[id].cpu;
    delete g.ghostAsk[id];
    if (!cpu) send(id, { t: "ghostask", close: true });
    ghostAfter();
  }

  // ---- わら人形・アサシンの選択（タイマーなし。選び終わるまで待つ）----
  const CPU_THINK_MS = 2000;   // CPUが「考える」時間（わら人形・賞金稼ぎ・アサシンの選択 / 酔い覚め後の能力 / 投票）。この時間が過ぎてから使う
  const ASK_GRACE_MS = 30000;   // 通信が切れた人が戻ってくるのを待つ時間（戻らなければランダム）
  const ASK_HUMAN_MS = 120000;   // 接続が生きている人間が選択・推理に使える上限（過ぎたら自動）。進行タイマーとは別の「止まらないための保険」で、切断時は ASK_GRACE_MS のタイマーが上書きする
  const askDrop = {};
  /** 選択・推理待ちの自動化タイマーを仕掛け直す（席ごとに1本。自動化の中で例外が出ても、結果発表への強制確定フォールバックに繋げる） */
  function armAskDrop(id, fn, ms) { const g = G(); clearTimeout(askDrop[id]); if (g.actionDoneBtn && ms === ASK_HUMAN_MS) return; askDrop[id] = setTimeout(() => { if (G() !== g) return; try { fn(id); } catch (e) { forceFinalize("選択・推理の自動化で例外", e); } }, ms); }
  const chainAsking = () => { const a = G().strawAsk; return !!a && Object.keys(a).length > 0; };
  const nameOf = (id) => (G().players.find((p) => p.id === id) || {}).name || "?";
  /** 誰かが選んでいる間の「待ち」表示（誰が・何の役職が選んでいるかは全員に伏せる） */
  const askWaitMsg = (who) => {   // 選択待ちの表示（席ごとに中身が違う）。who: 席のID か { id }
    const g = G(), seat = who && typeof who === "object" ? who.id : who, R = ONW.ROLE, special = (r) => r === R.ASSASSIN || r === R.BOUNTY_HUNTER;
    const eff = (id) => ONW.mimic.eff(g, id);   // 模倣の人狼がアサシンを模倣していれば、アサシンとして扱う（受動効果は模倣先）
    const flipped = flippedNow(), mine = g.currentRoles ? eff(seat) : null;
    const show = {};   // めくれていても「？」にしないカード。アサシン・賞金稼ぎ以外の人の画面では、めくれたアサシン・賞金稼ぎだけは本当の役職で見える / アサシン・賞金稼ぎの画面では、自分のカード以外はすべて「？」（アサシンには賞金稼ぎも、賞金稼ぎにはアサシンも「？」に見える）
    flipped.forEach((id) => { const r = (g.currentRoles || {})[id]; if (!special(eff(id))) return; if (!special(mine) || id === seat) show[id] = r; });
    return { t: "strawwait", on: chainAsking(), ids: Object.keys(g.strawAsk || {}), hide: Object.keys(g.currentRoles || {}).some((id) => special(eff(id))), flipped, show };   // hide: アサシン・賞金稼ぎが現世にいる（死んでいても）なら、選んでいない人の画面でもめくれたカードを「？」にする
  };
  /** ここまでにめくれた人（追放 + 連鎖 + わら人形がすでに選んだ道連れ先） */
  const flippedNow = () => { const g = G(); const flat = (m) => Object.values(m || {}).flatMap((v) => Array.isArray(v) ? v : [v]); return [...new Set([...(g.eliminated || []), ...(g.chainIds || []), ...flat(g.strawTargets), ...flat(g.hunterTargets)])]; };
  const askMsg = (id) => { const a = G().strawAsk[id]; return { t: "strawask", cands: a.cands.map((c) => ({ id: c, name: nameOf(c) })), kind: a.kind, flipped: flippedNow() }; };   // flipped: アサシンの画面で全員同じ「？」にする人
  function autoPick(kind, id, cands) {   // CPU・通信が切れた人・ホストのスキップ: 仲間と分かっている人は避けて選ぶ（アサシン）/ ランダム（わら人形）
    const g = G();
    const map = kind === "assassin" ? g.assassinTargets : kind === "bounty" ? g.bountyTargets : kind === "hunter" ? g.hunterTargets : g.strawTargets;
    const cur = map[id] == null ? [] : Array.isArray(map[id]) ? map[id].slice() : [map[id]];
    const rest = cands.filter((x) => !cur.includes(x));   // ケミカルで同じ反応役職2枚の2回目は、1回目と違う相手を選ぶ
    if (!rest.length) return;
    let t;
    if (kind === "assassin") t = ONW.cpu.assassinPick(g, id, rest);
    else if (kind === "bounty") t = ONW.cpu.bountyPick(g, id, rest);
    else if (kind === "hunter") { const f = ONW.debug ? ONW.debug.randTarget(g, "hunter", id) : null; t = f && rest.includes(f) ? f : ONW.utils.randomChoice(rest); }   // ハンター: デバッグの道連れ先指定があればそれ、無ければランダム
    else { const f = ONW.debug ? ONW.debug.randTarget(g, "straw", id) : null; t = f && rest.includes(f) ? f : ONW.utils.randomChoice(rest); }   // デバッグ: 道連れ先の指定
    if (t == null || cur.includes(t)) return;
    cur.push(t);
    map[id] = cur.length === 1 ? cur[0] : cur;
  }
  /** 選んでいる人の代わりに自動で決める（退出・通信切れ・ホストのスキップ） */
  function autoAsk(seat) {
    const g = G(), a = g.strawAsk && g.strawAsk[seat];
    if (!a || g.phase !== PH().ONLINE_VOTE) return;
    clearTimeout(askDrop[seat]);
    autoPick(a.kind, seat, a.cands);
    delete g.strawAsk[seat];
    send(seat, { t: "strawask", cands: [] });   // 本人の画面の選択を閉じる
    afterAsk();
  }
  /** 1人が選び終わった: まだ選んでいる人がいれば待ち、全員終わったら次へ */
  function afterAsk() {
    if (chainAsking()) {
      sendAll(askWaitMsg);
      Object.keys(G().strawAsk).forEach((id) => { if (["assassin", "bounty"].includes(G().strawAsk[id].kind) && !G().strawAsk[id].cpu) send(id, askMsg(id)); });   // まだ選んでいるアサシン・賞金稼ぎの画面に、道連れで増えた「？」を反映
      return;
    }
    sendAll({ t: "strawwait", on: false });
    try { proceedChain(); } catch (e) { forceFinalize("道連れ・暗殺の選択の後処理で例外", e); }
  }
  /** タイマーの表示を消す（選び終わるまで止まっている） */
  function haltClock() {
    const g = G();
    stopTimer(); g.remain = null;
    sendAll({ t: "tick", sec: null }); sendSpec({ t: "tick", sec: null });
  }
  /** わら人形・アサシンがめくれたら、本人たちに（同時に）選んでもらう。全員ぶん選び終わったら次の波 / 結果へ */
  function proceedChain() {
    const g = G();
    if (g.phase !== PH().ONLINE_VOTE) return;
    const need = ONW.vote.strawNeed(g);
    if (!need) { g.strawAsk = {}; startDukeMeeting(); return; }
    haltClock();
    g.strawAsk = {};
    const humans = [], cpus = [];
    need.forEach((n) => {
      const p = g.players.find((q) => q.id === n.id);
      // CPU・通信が切れた人はその場で自動。人間は選び終わるまで待つ
      if (p && p.isCpu) cpus.push(n);   // CPUは2秒考えてから選ぶ（その間も「選んでいる最中」として待つ）
      else if (!p || (p.id !== net.selfSeat && !(net.conns[p.id] && net.conns[p.id].open))) autoPick(n.kind, n.id, n.cands);
      else humans.push(n);
    });
    if (!humans.length && !cpus.length) { proceedChain(); return; }
    humans.forEach((n) => { g.strawAsk[n.id] = { cands: n.cands, kind: n.kind }; armAskDrop(n.id, autoAsk, ASK_HUMAN_MS); });   // 接続が生きていても選ばない人への保険: 制限時間（ASK_HUMAN_MS）を過ぎたら自動で選ぶ。切断したら30秒猶予のタイマーが上書きする
    cpus.forEach((n) => { g.strawAsk[n.id] = { cands: n.cands, kind: n.kind, cpu: true }; clearTimeout(askDrop[n.id]); askDrop[n.id] = setTimeout(() => { if (G() === g) autoAsk(n.id); }, CPU_THINK_MS); });
    sendAll(askWaitMsg);
    humans.forEach((n) => send(n.id, askMsg(n.id)));
  }
  /** 最終結果の「情報確認」: CPUも含めた全員ぶん（役職・夜と昼に得た情報）。結果の表と一緒に全員へ送る */
  function buildInfo() {
    const g = G();
    return g.players.map((p) => {
      let msgs = [];
      try { msgs = [...resyncMsgs(p.id, PH().ONLINE_RESULT), ...((g.infoDay || {})[p.id] || [])]; } catch (e) {}
      const r = ONW.utils.infoFromMsgs(msgs);
      return { name: p.name, cpu: !!p.isCpu, role: r.role, from: r.from, chem: r.chem || null, soberRole: r.soberRole, soberChem: r.soberChem || null, logs: r.logs };
    });
  }
  function buildInfoPub() {
    const g = G();
    return { smoke: !!g.smokeOn, stars: g.starNames || [], kings: g.kingNames || [], expose: g.exposeRows || [], prankster: !!g.pranksterDone, mapo: !!g.mapoDone, hiyayakko: !!g.hiyayakkoDone, bread: g.breadN || 0, hokma: 10 * Object.values(g.hokmaUseCount || {}).reduce((a, b) => a + (b || 0), 0), lucky: ONW.luckyBlock && ONW.luckyBlock.pubLines ? ONW.luckyBlock.pubLines(g) : [], deaths: g.deathNotes || [], duke: ONW.demonDuke && g.dukeResult && g.dukeResult.kind !== "skip" ? ONW.demonDuke.lines(ONW.demonDuke.view(g, (id) => nameOf(id))) : [], news: Array.isArray(g.newsLines) ? g.newsLines : null };
  }
  /** 最終結果のデータ（res）を作る。勝敗(determineWinners)が決まったあとの g を渡す。finalizeResult と、デバッグの結果確認(previewResult)が使う */
  // リザルトの「夜行動結果」用の文形: 夜ログ（情報確認に出る原文は「しました／でした」形）とは別に作り、文末を「していました」形へ寄せる（作者決定: リザルト＝していました、情報確認・夜ログ＝しました／でした）
  function resLogForm(t) {
    return String(t).replace(/(せ|び|み|り|き|い|し)?ました。$/, (m, g1) => (
      g1 === "せ" ? "せていました。" :
      g1 === "び" || g1 === "み" ? "んでいました。" :
      g1 === "り" || g1 === "い" ? "っていました。" :
      g1 === "き" ? "いていました。" :
      g1 === "し" ? "していました。" : "ていました。"
    ));
  }
  function buildResultObj(g) {
    if (ONW.chemical) { ONW.chemical.normalizeAll(g); ONW.chemical.materialize(g); }
    const tally = ONW.vote.tally(g);
    const nm = (id) => (g.players.find((p) => p.id === id) || {}).name || "?";
    const teamOf = (role) => ONW.roles.getInfo(role).team;
    const winIds = g.winnerIds || [];   // 勝者は vote.determineWinners が決めた winnerIds だけを見る（以前の「勝利陣営の人は全員勝ち」フォールバックは、個人では全員敗北の試合で陣営だけ勝ち扱いになり、該当者が自分だけのときに自分のカードだけ飛ばなくなるため廃止。2026-11-29 作者報告）
    const gone = g.executed || g.eliminated;   // 追放された人（一目惚れしてるてるに巻き込まれた人を含む）
    const bntMiss = (id) => (g.eliminated || []).includes(id) && !(g.servantSubs || []).some((x) => x.servant === id) && !(g.toughBounces || []).some((t) => (t.to || []).includes(id)) && (g.bountyResult || []).some((b) => b.by === id && !b.hit);   // 賞金稼ぎが投票で追放され、人狼判定を外した（処刑人のターゲットなら、このときだけ処刑人が有効）
    const curseByOf = {}; Object.entries(g.curseWolfKills || {}).forEach(([a, t]) => { curseByOf[t] = a; });   // 呪術の人狼: 呪殺された人 → 呪殺した呪術の人狼
    const poisonByOf = {}; Object.entries(g.snakeMadmanKills || {}).forEach(([a, t]) => { poisonByOf[t] = a; });   // 蛇の狂人: 毒殺された人 → 毒殺した蛇の狂人
    const darkName = rn("dark_avatar");
    const noDarkSfx = (segs) => { segs.forEach((x) => { if (x.name === darkName) x.sfx = ""; }); return segs; };   // 闇の化身の表示には (+人狼) を付けない
    const history = g.players.map((p) => {
      const ini = g.initialRoles[p.id], fin = g.currentRoles[p.id];
      // 昇格した狂人のカード: 最終的に持っていた人のカードを追跡し、移動前に持っていた人の欄にも (+人狼) を付ける
      const promCards = new Set(g.promotedWolfIds.map((id) => ONW.cardAt(g, id)));
      const cardTrail = (g.cards && g.cards.trail[p.id]) || [];
      const sfxOf = (card, role) => (card && promCards.has(card) && (ONW.MAD_KIND || []).includes(role) ? "(+人狼)" : "");   // (+人狼) は昇格した狂人の段階だけ。同じカードが上書きで狂人系になった場合、前の段階（双子等）には付けない（作者指摘 2026-12-13）
      const sfx = g.promotedWolfIds.includes(p.id) ? "(+人狼)" : "";
      const from = g.transformFrom[p.id];
      // 変化した人は「闇の化身 → 人狼」のように矢印でつなぐ（カッコは使わない）
      const segs = [];
      if (from) segs.push({ name: rn(from), team: teamOf(from) });
      segs.push({ name: rn(ini), team: teamOf(ini), sfx: sfxOf("P:" + p.id, ini) });
      // 入れ替わるたびの役職を全部つなぐ（怪盗 → 怪盗 のように同じ役職に入れ替わった場合も出す）
      const trail = (g.roleTrail || {})[p.id] || [];
      const shufStamp = g.shufflerStamp || {};   // シャッフラーの印が付いた段階（置かれた段階と、そのカードが動いたあとの段階）
      trail.forEach((r, k) => segs.push({ name: rn(r), team: teamOf(r), sfx: sfxOf(cardTrail[k], r), shuf: !!shufStamp[p.id + "|" + k] }));
      if ((trail.length ? trail[trail.length - 1] : ini) !== fin) segs.push({ name: rn(fin), team: teamOf(fin) });
      segs[segs.length - 1].sfx = sfx;
      segs.forEach((sg, k) => { sg.stage = k - (from ? 1 : 0); if (sg.stage < 0) sg.preTf = true; });   // 反転の履歴用: その段階の roleTrail の長さ（変化前の役職は -1）。ONW.reverser.tagSegs が stage を読んで消すので、変化前の印 preTf はクライアント札用に別に残す（下で消す）
      noDarkSfx(segs);   // 闇の化身には (+人狼) を付けない
      // 本家どおり: 恋人は「(+恋人1)」（組の番号つき・ピンク）、酔っ払いは「(+酔っ払い)」（金色）を、最終の役職のあとに並べる
      // 配布時の恋人は「人」についているので、変化・交換の途中のカードすべてに付ける。
      // 純愛者の恋人は「成立していた間の段階」にだけ付ける（光の使徒→村人→村人(+恋人1)→村人）。番号は成立した順。純愛者が選んだ段階・組が変わった段階は、役職が同じでも1段階として足す（純愛者→純愛者(+恋人1)）
      ONW.pureLover.applyMarks(g, p.id, segs, !!from);
      ONW.shuffler.tagSegs(segs); ONW.reverser.tagSegs(segs, g, p.id);   // シャッフラーが置いたカードの段階には「(+シャッフラー)」（恋人の印のあとに並べる）   // 配布時の恋人は全段階に、純愛者の恋人は成立していた段階にだけ付ける
      if (g.drunkOverlay && g.drunkOverlay[p.id]) segs.forEach((sg) => { sg.tags = [{ t: "(+酔っ払い)", k: "drunk" }, ...(sg.tags || [])]; });   // 酔っ払いは「人」についているので、変化の途中のカードすべてに付ける: 闇の化身(+酔っ払い)→人狼(+酔っ払い)
      if (g.amnesiaOverlay && g.amnesiaOverlay[p.id]) segs.forEach((sg) => { sg.tags = [{ t: "(+記憶喪失)", k: "amnesia" }, ...(sg.tags || [])]; });   // 記憶喪失も「人」についているので全段階に付ける
      if (ONW.proxyAgent && ONW.proxyAgent.wasClient(g, p.id)) segs.forEach((sg) => { if (!sg.preTf) sg.tags = [{ t: "(+クライアント)", k: "client" }, ...(sg.tags || [])]; });   // クライアントは変化後の能力役職に対して付くので、変化前（闇の化身・光の使徒・銀色の影）には付けず、配られた役職以降の全段階に付ける（作者指摘 2026-12-12）
      segs.forEach((sg) => { delete sg.preTf; });
      // 銀狼にハッキングされて思い込んでいた役職: マイクラ版どおり「人狼(+メイヤー)」と、思い込んでいた役職名を陣営の色で付ける（段階が2つ以上あるときは、最初の段階には付けない）
      const hackedAs = (g.hackRole || {})[p.id];
      if (hackedAs && ONW.ROLE_INFO[hackedAs]) {
        const first = from ? 1 : 0, only = segs.length - first <= 1, ht = teamOf(hackedAs);
        // 変化した人(変化前の役職がある): 思い込んでいる役職の陣営の変化役から始まった扱い。本当は村人系でも人狼系と思い込んでいれば「光の使徒(+闇の化身)」と、変化前の段階に思い込んでいた陣営の変化役を付け、変化前を最初の段階として、そのあとの段階すべてに思い込んでいた役職を付ける
        if (from) { const bs = { village: "light_apostle", wolf: "dark_avatar", third: "silver_shadow" }[ht]; if (bs && bs !== from && ONW.ROLE_INFO[bs]) segs[0].tags = [...(segs[0].tags || []), { t: `(+${rn(bs)})`, k: `hack${ht}` }]; }
        segs.forEach((sg, k) => { if (k < first || (!from && !only && k === first)) return; sg.tags = [...(sg.tags || []), { t: `(+${rn(hackedAs)})`, k: `hack${ht}` }]; });
      }
      // シュレディンガーの猫: 最終役職の文字色が、参照先の陣営の色になる（村人=緑 / 人狼=赤 / 第三陣営の役職=灰色のまま「(+その役職名)」/ 無所属・堂々巡り・恋人=灰色）
      const catI = fin === ONW.ROLE.SCHRODINGER_CAT ? (g.catInfo || {})[p.id] : null;
      if (catI && (catI.votes >= 1 || catI.fixed) && catI.team !== "lover") {   // 本家と同じ: 1票以上入っていれば「シュレディンガーの猫(灰色) → シュレディンガーの猫(陣営の色)」と、もう一度裏返った分を続ける
        const last = segs[segs.length - 1];
        const nx = { name: last.name, team: catI.team === "village" || catI.team === "wolf" ? catI.team : "third", tags: [...(last.tags || [])] };
        if ((catI.team === "third" || catI.team === "vanity") && catI.final) nx.tags.push({ t: `(+${rn(g.currentRoles[catI.final])})`, k: "cat" });   // ヴァニティ陣営に固定された猫も、第三陣営の参照と同じく「(+ヴァニティ)」を付ける
        segs.push(nx);   // 保安官に撃たれた猫・噛み殺された猫も、ふつうの猫と同じく「シュレディンガーの猫(灰色) → シュレディンガーの猫(陣営の色)」の2段
      }
      // 呪われし者: 吊られて人狼陣営になった人は、役職履歴の最後に「呪われし者(赤) 」をもう一度続ける（マイクラ版 pushCursedOneWolfResultHistory。シュレディンガーの猫の2段目と同じ要領）
      if ((g.formerQueens || {})[p.id]) { segs.push({ name: "先代女王", team: "village" }); const fl = ONW.princess.formerLabel(g, p.id); if (fl && fl !== "先代女王") segs.push({ name: fl, team: "village" }); }   // 続けて継承されたときは、あとから 初代女王 / 二代目女王… に呼び名が変わる   // 姫君が昇格して女王でなくなった席: 役職の流れの最後に「先代女王」が続く（呪われし者の色替えと同じ、表示だけの変化。判定は変わらない）
      if ((g.cursedWolfIds || []).includes(p.id)) { const last = segs[segs.length - 1]; segs.push({ name: last.name, team: "wolf", tags: [...(last.tags || [])] }); }
      // 魔法少女: 最終の役職のあとに「(+人狼)」（闇堕ち・赤）/「(+村人)」（闇堕ちしていない・緑）の札を付ける（マイクラ版の結果履歴）
      if (fin === ONW.ROLE.MAGICAL_GIRL && ONW.magicalGirl) { const lastMg = segs[segs.length - 1], darkMg = ONW.magicalGirl.isDark(g, p.id); lastMg.tags = [...(lastMg.tags || []), { t: darkMg ? "(+人狼)" : "(+村人)", k: darkMg ? "mgdark" : "mgvillage" }]; }
      // 糸紡ぎ: ペアのメンバーの最終の役職のあとに「(+ペア)」の札を付ける（マイクラ版の結果履歴。game.js の (+ペア)）
      if (ONW.threadSpinner && ONW.threadSpinner.pairs(g).some((pr) => pr.members.includes(p.id))) { const lastTh = segs[segs.length - 1]; lastTh.tags = [...(lastTh.tags || []), { t: "(+ペア)", k: "thread" }]; }
      // ペルソナ: ペルソナの段階のあとに「(+仮面役職)」の札を仮面役職の陣営の色で付ける（マイクラ版 currentRoleStateLabel。作者指定の「ペルソナ（+役職名）」表示。初期の仮面は配られたカードを追跡して引く）
      if (ONW.persona && (ini === "persona" || fin === "persona")) {
        const ptag = (sg, mask) => { if (sg && mask) sg.tags = [...(sg.tags || []), { t: `(+${rn(mask)})`, k: "persona" + teamOf(mask) }]; };
        const lastSeg = segs[segs.length - 1];
        if (fin === "persona") ptag(lastSeg, ONW.persona.maskOf(g, p.id));
        if (ini === "persona") { const iseg = segs[from ? 1 : 0]; if (iseg !== lastSeg || fin !== "persona") { const h0 = (g.cards && g.cards.at) ? Object.keys(g.cards.at).find((h) => g.cards.at[h] === "P:" + p.id) : null; ptag(iseg, ONW.persona.maskOf(g, h0 || p.id)); } }
      }
      // クローン: クローンの段階のあとに「(+思い込み役職)」の札を思い込み役職の陣営の色で付ける（ペルソナと同じ感じ。作者指示 2026-12-08）
      if (ONW.clone && (ini === "clone" || fin === "clone")) {
        const ctag = (sg, thought) => { if (sg && thought) sg.tags = [...(sg.tags || []), { t: `(+${rn(thought)})`, k: "clone" + teamOf(thought) }]; };
        const lastSeg = segs[segs.length - 1];
        if (fin === "clone") ctag(lastSeg, ONW.clone.thoughtOf(g, p.id));
        if (ini === "clone") { const iseg = segs[from ? 1 : 0]; if (iseg !== lastSeg || fin !== "clone") ctag(iseg, (g.initialCloneThoughtRole || {})[p.id]); }
      }
      // 双子: 模倣・クローンで双子になった人は (+三つ子) 等の札（双子本人には付けない。作者仕様 2026-12-12）
      if (ONW.twins) {
        const twinN = Math.max((g.twinGroup || []).length, g.twinMax || 0);
        const twinTag = twinN >= 3 ? { t: `(+${ONW.twins.nameFor(twinN)})`, k: "twins" } : null;
        if (twinTag && (ini === "mimic_wolf" || fin === "mimic_wolf") && ONW.twins.isFamily((g.mimicRole || {})[p.id])) {
          const sg = segs[fin === "mimic_wolf" ? segs.length - 1 : (from ? 1 : 0)];
          if (sg && !(sg.tags || []).some((t) => t.k === "twins")) sg.tags = [...(sg.tags || []), twinTag];
        }
        if (twinTag && (ini === "clone" || fin === "clone")) segs.forEach((sg) => { (sg.tags || []).forEach((t) => { if (t.t === "(+双子)") t.t = twinTag.t; }); });
      }
      // コピリストが双子をコピーしたカオス（作者決定 2026-12-19）: 全員の三つ子以降の段階に (+コピリスト)
      // コピリスト→三つ子(+コピリスト) / 双子→三つ子(+コピリスト) / 双子→三つ子(+コピリスト)
      if (ONW.copylist && ONW.copylist.is(g, p.id) && ONW.twins && ONW.twins.isFamily((g.copylistTarget || {})[p.id])) {
        const famNames = new Set(["三つ子", "四つ子", "五つ子", "六つ子", "七つ子", "八つ子", "九つ子", "十つ子", "十一つ子", "十二つ子"]);
        segs.forEach((sg) => { if (famNames.has(sg.name) && !(sg.tags || []).some((t) => t.k === "copylist")) sg.tags = [...(sg.tags || []), { t: "(+コピリスト)", k: "copylist" }]; });
      }
      // 黒鳥の狂人: 付与は役職履歴に (+麻婆豆腐) / (+ペンギン) として付く（作者指定 2026-12-28:
      // 光の使徒→人狼→人狼(+麻婆豆腐) / 人狼(+麻婆豆腐)→占い師(+ペンギン) / 外れたら 人狼→人狼(+麻婆豆腐)→人狼）
      if (ONW.blackBird) ONW.blackBird.tagSegs(segs, g, p.id, rn, teamOf);
      // ケミカル: 最終段階を「優先役職＆もう1枚」の形にする（作者指示 2026-12-11。(+ケミカル:役職) 形式は使わない）
      if (g.chemicalOverlay && g.chemicalOverlay[p.id]) { const ov = g.chemicalOverlay[p.id], subRole = ov.current, lastChem = segs[segs.length - 1];
        lastChem.chem = { name: rn(subRole), team: teamOf(subRole) };
        // ハッキング中は各カードに (+思い込み役職) を付け、最後に (+ケミカル)（作者指定の形:
        // 人狼(+鍵師)＆妖狐(+狂人)(+ケミカル)。思い込みはスロットごとに hackRole / ov.state.hackRole）
        const hackTag = (r) => (r && ONW.ROLE_INFO[r] ? { t: `(+${rn(r)})`, k: "hack" + teamOf(r) } : null);
        const mainHack = hackTag((g.hackRole || {})[p.id]), subHack = hackTag(ov.state && ov.state.hackRole);
        if (mainHack) { lastChem.hack = mainHack; lastChem.tags = (lastChem.tags || []).filter((t) => !String(t.k).startsWith("hack")); }
        if (subHack) lastChem.chem.hack = subHack;
        if (mainHack || subHack) segs.forEach((sg) => { sg.tags = (sg.tags || []).filter((t) => !String(t.k).startsWith("hack")); });   // 変化前の段階に付く (+闇の化身) 等の汎用ハッキング札も、各カード表示に寄せて消す
        lastChem.tags = [...(lastChem.tags || []).filter((t) => t.k !== "chemical"), { t: "(+ケミカル)", k: "chemical" }];
        // 全ての段階に、その時点のもう1枚を付けて「2枚 → 2枚」の形にする（作者指摘 2026-12-12:
        // 黒狐＆後覚者 → チキン＆後覚者 / チキン＆狂った神官 → 黒狐＆狂った神官。
        // 片側だけ最終段階にしかもう1枚が付いていないと、交換した相手側の履歴が途切れて見える）。
        // 変化役2枚固定（光の使徒＆闇の化身 → 村人＆人狼 / 闇の化身＆銀色の影 → 人狼＆てるてる坊主）も
        // 最初の段階は変化前の2枚、変化後の段階は変化後の2枚。変化前の役職名も陣営色で出す
        const chemSeg = (r) => ({ name: rn(r), team: teamOf(r) });
        // 先に置く配られた時点の段階にも、配布時から付いている札（酔っ払い・記憶喪失・配布時の恋人・仮面/思い込み/双子の札）は付ける。
        // 酔っ払いは「人」につくので変化前から付く（作者指摘 2026-12-13）。純愛者の恋人・反転・シャッフラー等、あとから付く札は付けない
        const dealtLoveMax = ONW.dealtPairs ? ONW.dealtPairs(g).length : 0;
        const preTags = () => (segs[0].tags || []).filter((t) => t.k === "drunk" || t.k === "amnesia" || (t.k === "love" && (+((t.t.match(/\d+/) || [0])[0])) <= dealtLoveMax) || String(t.k).startsWith("persona") || String(t.k).startsWith("clone") || t.k === "twins").map((t) => ({ ...t }));
        if (ov.from && !from) segs.unshift({ name: rn(ini), team: teamOf(ini), chem: chemSeg(ov.from), tags: preTags() });   // もう1枚だけ変化役: 配られた時点の2枚を先に置く
        else if (!ov.from && ov.initial !== ov.current && segs.length === 1) segs.unshift({ name: rn(ini), team: teamOf(ini), chem: chemSeg(ov.initial), tags: preTags() });   // 優先カードは動かず、もう1枚だけ変わった
        segs.forEach((sg, k) => {
          if (sg.chem) return;
          if (k === segs.length - 1) { sg.chem = chemSeg(ov.current); return; }
          if (k === 0 && from && ov.from) { sg.chem = chemSeg(ov.from); return; }   // 変化前の2枚
          sg.chem = chemSeg(ov.initial);   // それ以外の段階は配られた時点のもう1枚（変わっていなければ最終と同じ）
        });
        // 2枚表記は変化役だけ省略形（光＆銀(+ケ)。変化後は (+ケミカル)。作者指示 2026-12-13）
        const shortN = ONW.chemical.shortOfName;
        segs.forEach((sg) => { sg.name = shortN(sg.name); if (sg.chem) sg.chem.name = shortN(sg.chem.name);
          const fixTag = (t) => { if (t && /^\(\+.+\)$/.test(t.t)) t.t = "(+" + shortN(t.t.slice(2, -1)) + ")"; };
          (sg.tags || []).forEach(fixTag); if (sg.hack) fixTag(sg.hack); if (sg.chem && sg.chem.hack) fixTag(sg.chem.hack); });
        // 変化前の段階だけ、重複札も省略形にする（銀＆光(+酔)(+恋1)(+記)(+ケ) → 魔法少女＆双子(+酔っ払い)(+恋人1)(+記憶喪失)(+ケミカル)。
        // 作者指示 2026-12-13。ケミカルのときだけ・変化前だけ。変化後はフル表記）
        if (segs.length > 1) { const f0 = segs[0]; if (["光", "闇", "銀"].includes(f0.name) || (f0.chem && ["光", "闇", "銀"].includes(f0.chem.name))) { (f0.tags || []).forEach((t) => { if (t.k === "drunk") t.t = "(+酔)"; else if (t.k === "amnesia") t.t = "(+記)"; else if (t.k === "love") t.t = t.t.replace("恋人", "恋"); }); f0.tags = [...(f0.tags || []).filter((t) => t.k !== "chemical"), { t: "(+ケ)", k: "chemical" }]; } }
      }
      // ネクロマンサー: 死霊の最終段階は、由来の陣営色で出す（通常のネクロマンサー = 村人色 / 模倣ネクロマンサー = 人狼色。マイクラ版 teamColorOfPlayerRole）
      if (fin === "wraith" && (g.necromancerWraithIds || []).includes(p.id)) { const lastWr = segs[segs.length - 1]; if (lastWr) lastWr.team = (g.necromancerWraithIsMimic || {})[p.id] ? "wolf" : "village"; }
      const poisonKill0 = (g.poisonKillIds || []).includes(p.id);
      // 蛇の狂人に毒殺された（死因: 毒殺）。呪術と蛇が同じ相手を狙った場合は、マイクラ版が参加者順に死因を上書きするのに合わせ、席順で後の行為者の死因を表示する
      const poisonKill = poisonKill0 && !(curseByOf[p.id] && poisonByOf[p.id] && g.players.findIndex((q) => q.id === curseByOf[p.id]) > g.players.findIndex((q) => q.id === poisonByOf[p.id]));
      const curseKill = (g.curseKillIds || []).includes(p.id) && !poisonKill;   // 毒殺の対象も貫通用に curseKillIds に載るため、表示上の呪殺からは毒殺を除く
      const reject = (g.parityRejectIds || []).includes(p.id) && (g.eliminated || []).includes(p.id);   // 奇数人・偶数人: パリティ判定の「拒絶」で追放された（死因: 拒絶。護衛・身代わりで救われた人は eliminated から外れているので false）
      const oxMark = (g.oxMarks || {})[p.id] || null;   // 牛の狂人: 競り合いの記録（"draw" = 引き分け / "push" = 押し切り / "mutual" = 相打ち）   // 呪術の人狼に呪殺された（死因: 呪殺。処刑人の勝利判定は vote.js 側で従来どおり＝呪殺でも処刑人は勝つが、表示は「処刑」ではなく「呪殺」）
      const execTg = !curseKill && !poisonKill && !(g.chainIds || []).includes(p.id) && (g.eliminated || []).includes(p.id) && !(g.servantSubs || []).some((x) => x.servant === p.id) && !(g.matthiasSubs || []).some((x) => x.d === p.id && x.when === "vote") && !(g.mentalIds || []).includes(p.id) && !(g.toughBounces || []).some((t) => (t.to || []).includes(p.id)) && ONW.execPairs(g).some(([e, t]) => t === p.id && e !== t && (g.currentRoles[t] !== ONW.ROLE.BOUNTY_HUNTER || bntMiss(t)));   // 処刑人のターゲットが投票で追放された（死因: 処刑。賞金稼ぎがターゲットなら、人狼判定を外したときだけ有効）。娘ちゃんの犠牲で追放になった娘は「処刑」には数えない
      const execLate = execTg && g.currentRoles[p.id] === ONW.ROLE.BOUNTY_HUNTER;   // 賞金稼ぎのターゲット: 追放でめくれたときは「追放」のまま、賞金稼ぎの外れが出たあとで処刑人の演出（ギロチン）に入る
      const bounce = !(g.chainIds || []).includes(p.id) && gone.includes(p.id) && !(g.mentalIds || []).includes(p.id) && !(g.shockIds || []).includes(p.id) && !(g.servantSubs || []).some((x) => x.servant === p.id) && (g.toughBounces || []).some((t) => (t.to || []).includes(p.id));   // タフガイのとばっちりで追放された（死因: とばっちり）
      const dict = !!g.dictator && (g.dictator.targets || [g.dictator.target]).includes(p.id) && gone.includes(p.id) && !(g.chainIds || []).includes(p.id) && !(g.mentalIds || []).includes(p.id) && !(g.shockIds || []).includes(p.id) && !(g.servantSubs || []).some((x) => x.servant === p.id) && !execTg && !bounce;   // 独裁処刑で追放された（死因: 独裁処刑。ショック死・処刑人のターゲットの「処刑」・とばっちりはそちらの表示を優先）
      const isChain = (g.chainIds || []).includes(p.id);   // 巻き込まれた人（死因: 無理心中 = 一目惚れしてるてる / 道連れ = わら人形・猫又・黒猫）
      const kind = isChain ? (g.chainKind || {})[p.id] || "love" : null;
      const by = isChain ? nm((g.chainBy || {})[p.id]) : null;
      const sub = isChain && (g.chainSub || {})[p.id] ? nm(g.chainSub[p.id]) : null;   // 道連れの身代わりになった従者: 守られたご主人の名前
      const label0 = (sub ? "身代わり" : kind === "sacrifice" ? "身代わり" : kind === "tomo" ? "道連れ" : kind === "bite" ? "噛殺" : kind === "bomb" ? "爆殺" : kind === "grudge" ? "恨殺" : kind === "lovers" ? "心中" : kind === "queen" ? "王国滅亡" : kind === "follow" || kind === "thread" ? "後追い" : "無理心中"); const label = (g.bombs || []).some((x) => x.bomber === p.id) ? `[${label0}]→[自爆]` : label0;
      const dayDead = !gone.includes(p.id) && (g.deadIds || []).includes(p.id);   // 昼中に死亡した人（呪殺・後追い・デバッグの死亡）。結果発表で、生存者より先にめくれる
      const dayKind = dayDead ? (g.deadKind || {})[p.id] || "dead" : null, dayBy = dayDead && (g.deadBy || {})[p.id] ? (g.deadBy || {})[p.id] : null;
      const became = []; [from, ini, ...trail, fin].forEach((r) => { if (r && !became.includes(r)) became.push(r); });   // 戦績用: この試合で「なった」役職すべて（マイクラ版 roleHistoryForStats と同じ考え方。重複は除く）
      const thEv = (g.threadEvents || []).find((e) => e.follower === p.id) || null;   // 糸紡ぎの後追いで死んだ人（結果発表の白い糸の演出用）
      const runawayDead = gone.includes(p.id) && !isChain && (g.blackFoxRunaway || []).includes(p.id);   // 投票で人狼判定が追放され、黒魔術の暴走で死亡した黒狐（死因は「暴走」。作者確認 2026-12-12）
      const dayLabel = dayKind === "fox" ? "呪殺" : dayKind === "foxvote" ? ONW.foxVote.labelOf(g, p.id) : ONW.deathMarkOf(dayKind, g, p.id) || "死亡";
      return { id: p.id, role: fin, ini, became, rev: ONW.reverser.count(g, p.id), xwin: ONW.vote.extraWinRoute ? ONW.vote.extraWinRoute(g, p.id) : null, day: dayDead, dayN: (g.deadIds || []).indexOf(p.id), dayKind, dayBy, dayLabel, foxTie: !!(g.foxVote && (g.foxVote.executedIds || []).includes(p.id) && (g.foxVote.topIds || []).length >= 2 && (g.foxVote.topIds || []).includes(p.id) && g.currentRoles[p.id] === ONW.ROLE.FOX), shuf: !!(segs[segs.length - 1].tags || []).some((t) => t.k === "shuffler"), keep: !!(segs[segs.length - 1].tags || []).some((t) => t.k === "keep"), prom: segs[segs.length - 1].sfx === "(+人狼)", drunk: !!(g.drunkOverlay && g.drunkOverlay[p.id]), amnesia: !!(g.amnesiaOverlay && g.amnesiaOverlay[p.id]), chemical: !!(g.chemicalOverlay && g.chemicalOverlay[p.id]), client: !!(ONW.proxyAgent && ONW.proxyAgent.wasClient(g, p.id)), chemRole: g.chemicalOverlay && g.chemicalOverlay[p.id] ? g.chemicalOverlay[p.id].current : null, hackRole: (g.hackRole || {})[p.id] || null, chemHackRole: g.chemicalOverlay && g.chemicalOverlay[p.id] && g.chemicalOverlay[p.id].state ? g.chemicalOverlay[p.id].state.hackRole || null : null, cocktail: !!(g.cocktailDrunk && g.cocktailDrunk[p.id]), win: winIds.includes(p.id), dead: gone.includes(p.id), name: p.name, segs, sub, cause: isChain ? "chain" : gone.includes(p.id) ? "exec" : null, mental: (g.mentalIds || []).includes(p.id), shock: (g.shockIds || []).includes(p.id), kogiVote: (g.kogitsuneVoteIds || []).includes(p.id), kind, by, byId: isChain ? (g.chainBy || {})[p.id] || null : null, bys: kind === "bite" ? (g.dogBites || []).filter((x) => x.target === p.id && !x.back).map((x) => nm(x.by)) : null, thread: thEv ? { a: thEv.a, b: thEv.b, no: thEv.no, dead: thEv.dead, deadName: nm(thEv.dead), member: !!thEv.member } : null, late: !!(g.chainLate || {})[p.id], lover: ONW.isLover(g, p.id), loverNos: ONW.loverPairs(g).filter(([a, b]) => a === p.id || b === p.id).map((q) => ONW.loverNo(g, q[0], q[1], q[2])).sort((x, y) => x - y), loverNo: (() => { const q = ONW.loverPairs(g).find(([a, b]) => a === p.id || b === p.id); return q ? ONW.loverNo(g, q[0], q[1], q[2]) : 0; })(), byRole: isChain ? (g.currentRoles[(g.chainBy || {})[p.id]] || null) : null, bounce, runaway: runawayDead, dict, coup: dict && !!g.dictator.coup && p.id === g.dictator.by, duke: (g.dukeJudged || []).includes(p.id), dukeDead: (g.dukeDead || []).includes(p.id), status: isChain ? `［${label}］` : (g.mentalIds || []).includes(p.id) ? "［メンタル崩壊］" : (g.kogitsuneVoteIds || []).includes(p.id) ? "［子狐の弱点］" : gone.includes(p.id) ? (runawayDead ? "［暴走］" : (g.dukeJudged || []).includes(p.id) ? "［魔界断罪］" : (g.servantSubs || []).some((x) => x.servant === p.id) ? "［身代わり］" : (g.matthiasSubs || []).some((x) => x.d === p.id && x.when === "vote") ? "［身代わり］" : reject ? "［拒絶］" : poisonKill ? "［毒殺］" : curseKill ? "［呪殺］" : oxMark === "push" ? "［押し切り］" : oxMark === "mutual" ? "［相打ち］" : execTg ? "［処刑］" : bounce ? "［とばっちり］" : dict ? (g.dictator.coup && p.id === g.dictator.by ? "［クーデター］" : "［独裁処刑］") : "［追放］") : dayDead ? `［${dayLabel}］` : oxMark === "draw" ? "［引き分け］" : "［生存］", execTg, execLate, curseKill, curseBy: curseKill ? nm(curseByOf[p.id]) : null, poisonKill, poisonBy: poisonKill ? nm(poisonByOf[p.id]) : null, oxMark, reject };
    });
    ONW.exchanger.cancelled(g, nm).forEach((c) => {   // 交換者・狂った交換者: 入れ替える2人のどちらかが使ったあとに死亡していたら、入れ替えはキャンセル（使用済みは変わらない）。結果発表の昼行動結果に1回だけ出す
      if (c.e.cancelLogged) return;
      c.e.cancelLogged = true;
      (g.dayLogsAll = g.dayLogsAll || []).push(`${rn(c.role)} ${nm(c.e.by)} の ${nm(c.e.a)} と ${nm(c.e.b)} の票数の入れ替えは、${c.deadNames.join("・")} が死亡したためキャンセルされました。`);
    });
    if ((g.goranshins || []).some((e) => !e.logged)) {   // 御乱心: 結果発表の昼行動結果に1回だけ出す（ランダムに決まった先が分かるのは、投票が終わったここから。マイクラ版の文）
      ONW.goranshin.actLines(g, nm, rn).forEach((line) => { (g.dayLogsAll = g.dayLogsAll || []).push(line); });
      if (ONW.hokma) ONW.hokma.resultLines(g, nm, rn).forEach((line) => { (g.dayLogsAll = g.dayLogsAll || []).push(line); });   // ホクマー: 「ホクマー ○○ はN回能力を使っていました。」（マイクラ版 buildDayActionResultLines と同じ）
      g.goranshins.forEach((e) => { e.logged = true; });
    }
    // スティーブの復活（3of4）: 復活した人の一覧 res.steve と、結果発表の死因表示［執行］［復活］。昼の復活は when "day"（昼にトーテムを出し済み。結果発表では［復活］の札だけ）/ 結果発表の復活は when "result"（stage が死因でめくれる→トーテム→復活の札）
    const STEVE_LABEL = { shot: "執行", bite: "噛殺", bomb: "爆殺", dictator: "独裁処刑" };
    const steveRev = (g.steveLog || []).map((e) => ({ id: e.id, name: nm(e.id), role: g.currentRoles[e.id] || null, reason: e.reason, when: e.when, label: STEVE_LABEL[e.reason] || "死亡", bys: (e.bys || []).map((x) => nm(x)) }));
    steveRev.forEach((e) => { const h = history.find((x) => x.id === e.id); if (!h) return; h.steve = e.when; h.steveLabel = e.label; h.steveReason = e.reason; h.steveBys = e.bys; h.statusParts = { death: `［${e.label}］`, revive: "［復活］", tail: h.status === "［生存］" ? "" : h.status }; h.status = `［${e.label}］［復活］${h.status === "［生存］" ? "" : h.status}`; });   // statusParts: 結果シート・画像用。死因（赤）→ 復活（生存の水色）で色分けして、間に矢印を出す（status の文字列は従来どおり）
    (g.steveLog || []).forEach((e) => { if (e.when === "result" && !e.logged) { e.logged = true; (g.dayLogsAll = g.dayLogsAll || []).push(`${ONW.roles.getInfo(ONW.ROLE.STEVE).name} ${nm(e.id)} は不死のトーテムにより復活しました。`); } });   // 結果発表の復活も昼行動結果に1回だけ（マイクラ版 addChainLog）
    // 乞食（投票で交換した分）: 結果発表の汎用めくりでは、関係する2席は「交換前の姿」でめくる（乞食の席 = 交換前の役職、取られた人の席 = 元の役職）。
    // 交換後の姿は乞食の専用演出（afterRest のカード移動）で初めて見せる（演出前に交換後が見えるネタバレの修正。2026-11-25 作者報告）。
    // 役職履歴（segs）は最終役職までの流れのままなので、結果シート・共有画像は従来どおり。スキップ時は beggar.js の stageResult.skip が最終形を出す。
    if (ONW.beggar) ONW.beggar.voteSwaps(g).forEach((s) => {
      const ht = history.find((x) => x.id === s.targetId); if (ht) ht.role = s.role;
      const hb = history.find((x) => x.id === s.byId); if (hb) hb.role = s.prevByRole || "beggar";
    });
    // 魔法使い（投票で乞食から盗んだ分）: 汎用めくりでは魔法使いの席は「盗む前の姿（魔法使い）」でめくる。
    // 盗んだ後の姿は魔法使いの専用演出（afterRest の魔法陣+カード移動。乞食の場面の直後）で初めて見せる。乞食の席は乞食の場面で取った役職になり、魔法使いの場面で村人になる
    if (ONW.magician) ONW.magician.voteSteals(g).forEach((s) => {
      const hm = history.find((x) => x.id === s.byId); if (hm) hm.role = "magician";
    });
    // ネクロマンサー: 死霊化した人は、汎用めくりでは「死霊化する前の役職」でめくれる。
    // 死霊の姿は専用演出（全員めくれたあと・吹っ飛ぶ前。necromancer.js の stageResult）で初めて見せる（乞食・魔法使いと同じネタバレ防止）。
    // 役職履歴（segs）は死霊までの流れのままなので、結果シート・共有画像は従来どおり。スキップ時は necromancer.js の stageResult.skip が死霊の面を出す
    (g.necromancerWraithIds || []).forEach((id) => {
      const hw = history.find((x) => x.id === id); if (hw) hw.role = (g.necromancerWraithFrom || {})[id] || hw.role;
    });
    // 鼠の狂人: 逃げ込んだ鼠の席は、汎用のめくりでは「空白のカード」（stage.js の BLANKCARD_MARK = "__blankcard"。通常のカードの面で役職名だけ無い）でめくれる（鼠のカードは逃げ先の裏にある）。
    // 後追いで死んだ鼠も空白のカードでめくれ、ねずみがバツの目で戻って文字が復活する（rat_madman.js の watchResult。作者指定）。
    // 隠れ切れた鼠は、afterRest の専用場面（ねずみが元の席に戻る）で初めて正体が見える（乞食のネタバレ修正と同じ考え方）
    if (ONW.ratMadman) ONW.ratMadman.resultData(g, nm).forEach((s) => {
      const h = history.find((x) => x.id === s.rat); if (!h) return;
      if (s.followed) h.ratFollow = { target: s.target, targetName: s.targetName, direct: s.direct };
      if (s.direct) h.role = "__blankcard";
    });
    const result = {
      achvMatch: !g.abandoned && !g.debugOn && ONW.achievements ? ONW.achievements.collect(g, winIds) : {},   // 実績: この試合で各プレイヤーが満たした実績ID（新規かどうかは各クライアントが自分の保存済みと比べて決める。js/achievements.js）。デバッグモード中は生成・配布しない
      title: g.winTitle,
      stageTitle: (!g.abandoned && !g.pranksterFx && g.winTitleStage && g.winTitle === g.winTitleStage.replace(/勝利$/, "＆道化の爆弾魔勝利") && winIds.some((id) => !(g.winBaseIds || []).includes(id))) ? g.winTitleStage : null,   // 勝利演出の字幕: 追加勝利の札（res.extraWin）が出るときは「村人陣営勝利」だけにして、「＆道化の爆弾魔勝利」は結果シート（title）だけに残す
      abandoned: !!g.abandoned,   // 廃村: 勝者・敗者なしで、演出なしに最終結果へ
      detail: g.winDetail,
      teams: ONW.vote.displayTeams ? ONW.vote.displayTeams(g) : g.winTeams,   // 勝利陣営の表示用（シャッフラーで追加勝利の第三陣営役職に変化させられた人しか勝っていない役職名は載せない。勝敗・game.winTeams 自体は変えない。js/vote.js の displayTeams）
      winners: winIds.map(nm),
      ladderOff: g.winLadderFx === false,   // 設定「勝利の乗っ取り演出」OFF: 結果発表で乗っ取りの貼り重ねを出さず、最終結果だけ出す（結果シートの「勝利の乗っ取り」行は残る）
      ladder: g.abandoned || g.pranksterFx || (g.winLadder || []).length < 2 ? [] : g.winLadder.map((st) => ({ kind: st.kind, title: st.title, teams: [...st.teams], extra: g.players.map((p) => p.id).filter((id) => st.ids.includes(id) && !st.base.includes(id)).map((id) => ({ id, name: nm(id), role: g.currentRoles[id] || null })) })),   // 勝利の乗っ取り（梯子。低い順。最後の段 = 最終結果）: 結果発表で、下の勝利から順に出て、上の勝利に乗っ取られていく（docs/win-ladder.md）
      extraWin: g.abandoned || g.pranksterFx ? [] : winIds.filter((id) => !(g.winBaseIds || []).includes(id)).map((id) => ({ id, name: nm(id), role: g.currentRoles[id] || null })),   // 追加勝利（陣営の勝者のほかに、追加で勝った人。席順）: 結果発表で、勝利陣営の字幕のあとに役職を貼り足していく演出に使う（docs/extra-win-fx.md）。愉快犯が結果を変えたときは出さない（勝者の元が変わるため）
      losers: g.abandoned ? [] : g.players.filter((p) => !winIds.includes(p.id)).map((p) => p.name),
      votes: g.players.map((p) => ({ from: p.name, to: g.votes[p.id] ? nm(g.votes[p.id]) : null, sw: ONW.vote.swappedTarget(g, p.id) ? nm(ONW.vote.swappedTarget(g, p.id)) : null, w: g.votes[p.id] ? ONW.vote.weightOf(g, p.id) : 0, x: (g.deadIds || []).includes(p.id) })),   // x: 投票できなかった（昼中に死亡していた）→ 「投票無効」。自分で投票しなかった人は「未投票」   // w: その人の投票が何票ぶんか（メイヤーは設定した票数）
      dictator: g.dictator ? { byId: g.dictator.by, by: nm(g.dictator.by), targetId: g.dictator.target, target: (g.dictator.targets || [g.dictator.target]).map(nm).join("・"), targetIds: (g.dictator.targets || [g.dictator.target]).slice(), targets: (g.dictator.targets || [g.dictator.target]).map(nm), role: g.currentRoles[g.dictator.by] || null, coup: !!g.dictator.coup, chosenId: g.dictator.chosen || g.dictator.target, chosen: (g.dictator.chosenList || [g.dictator.chosen || g.dictator.target]).map(nm).join("・"), chosenIds: (g.dictator.chosenList || [g.dictator.chosen || g.dictator.target]).slice(), rebelIds: (g.dictator.rebels || []).slice(), rebels: (g.dictator.rebels || []).map(nm) } : null,   // 独裁者（独裁処刑）: 宣言した人と、処刑対象に選んだ人。ある試合は「投票結果」の代わりに独裁処刑を出す
      foxVote: g.foxVote && g.foxVote.view ? {   // 妖狐投票（マイクラ版と同じ順で、本投票の結果より先に出す）: 誰が誰に投票したか / 得票数 / 追放された人（tie: 同数最多で追放 = 実績 fox_vote_tie_exile 用）
        votes: g.players.map((p) => { const t = (g.foxVote.votes || {})[p.id]; return { from: p.name, to: t ? nm(t) : null, w: t ? ONW.vote.weightOf(g, p.id, true) : 0, x: (g.foxVote.noVote || []).includes(p.id) }; }),   // x: 妖狐投票の時点で死亡していて投票できなかった
        counts: (g.foxVote.view.counts || []).map((c) => ({ id: c.id, name: c.name, c: c.n })),
        executed: (g.foxVote.view.executed || []).map((e) => ({ id: e.id, name: e.name, sub: !!e.sub })),
        tie: (g.foxVote.executedIds || []).length > 0 && (g.foxVote.topIds || []).length >= 2,
        slides: (g.foxVote.slides || []).map((x) => ({ by: x.by, to: x.to, w: x.w, voters: x.voters })),   // 妖狐投票でペンギンが滑らせた票（役職情報に出す）
      } : null,
      counts: Object.entries(tally).sort((a, b) => b[1] - a[1]).map(([id, c]) => ({ id, name: nm(id), c })),
      curseKills: (() => { const seat = (id) => g.players.findIndex((p) => p.id === id); const poison = g.snakeMadmanKills || {}; return Object.entries(g.curseWolfKills || {}).filter(([byId, targetId]) => { const pBy = Object.keys(poison).find((k) => poison[k] === targetId); return !pBy || seat(byId) > seat(pBy); }).map(([byId, targetId]) => ({ byId, targetId, by: nm(byId), target: nm(targetId) })); })(),   // 呪術の人狼（呪殺した順）: 結果発表の「役職情報」に、誰を呪殺したかを出す。蛇と同的の場合は札の表示（席順で後の行為者の死因）に合わせて片方だけ
      poisonKills: (() => { const seat = (id) => g.players.findIndex((p) => p.id === id); const curse = g.curseWolfKills || {}; return Object.entries(g.snakeMadmanKills || {}).filter(([byId, targetId]) => { const cBy = Object.keys(curse).find((k) => curse[k] === targetId); return !cBy || seat(byId) > seat(cBy); }).map(([byId, targetId]) => ({ byId, targetId, by: nm(byId), target: nm(targetId) })); })(),   // 蛇の狂人（毒殺した順）: 結果発表の「役職情報」に、誰を毒殺したかを出す（同的の重なりは呪殺側と同じ扱い）
      sheriffs: ONW.sheriff.lines(g, nm),
      blackFoxes: ONW.blackFox ? ONW.blackFox.lines(g, nm) : [],   // 役職情報（黒狐: 黒魔術の結果・暴走）
      proxyAgents: ONW.proxyAgent ? ONW.proxyAgent.lines(g, nm) : [],   // 役職情報（エージェントとクライアントの対応）
      kitsuneHunters: ONW.kitsuneHunter ? ONW.kitsuneHunter.lines(g, nm) : [],   // 役職情報（キツネ狩り: 狐系を当てた記録）   // 保安官（撃った順）: 結果発表の「役職情報」に、撃った結果の文（info）を出す
      vanities: ONW.vanity ? ONW.vanity.lines(g, nm) : [],   // ヴァニティ（撃った順）: 結果発表の「役職情報」に、撃った結果の文（info）を出す
      beggars: ONW.beggar ? ONW.beggar.lines(g, nm) : [],   // 乞食（交換した順）: 結果発表の「役職情報」に、誰の役職をいただいたかを出す
      beggarSwaps: ONW.beggar ? ONW.beggar.voteSwaps(g).map((s) => ({ ...s, by: nm(s.byId), target: nm(s.targetId) })) : [],   // 乞食: 投票で交換した分（結果発表でカードが乞食の席へ移動する演出用。名前つき）
      oxClash: ONW.oxMadman ? ONW.oxMadman.resultData(g, nm) : null,   // 牛の狂人: 競り合いが起きたときの { tied, survived, died, marks }（結果発表の「浮いて競り合う」演出用。名前つき）
      magicians: ONW.magician ? ONW.magician.lines(g, nm) : [],   // 魔法使い（盗んだ順）: 結果発表の「役職情報」に、誰の役職を奪ったかを出す
      magicianSteals: ONW.magician ? ONW.magician.voteSteals(g).map((s) => ({ ...s, by: nm(s.byId), target: nm(s.targetId) })) : [],   // 魔法使い: 投票で乞食から盗んだ分（結果発表で魔法陣+カードが魔法使いの席へ移動する演出用。名前つき）
      libra: ONW.libra.view(g, nm),   // 天秤（使われていれば）: 結果発表の天秤の演出（3of4）で、皿に載せる2人と使った人に使う
      exchanges: ONW.exchanger.view(g, nm),   // 交換者（使った順）: 結果発表で、得票数が出たあとに2人の票数が入れ替わる演出に使う
      goranshin: ONW.goranshin.resultData(g, nm),   // 御乱心（使われていれば）: 結果発表で、元の得票数が出たあと（ペンギンより先）に投票先がランダムに変わって票が動く演出（js/roles/village/goranshin.js の stageResult。3of4）。{ list, steps }
      sheep: ONW.sheepMadman ? ONW.sheepMadman.resultData(g, nm) : null,   // 羊の狂人（使われていれば）: 結果発表で、御乱心のあとに 🐏 で票が動く演出（js/roles/wolf/mad/sheep_madman.js の stageResult）。{ list, steps }
      boarCharges: ONW.boarMadman ? ONW.boarMadman.resultData(g, nm) : null,   // 猪の狂人（強制が働いていれば）: 結果発表で、票数が出る前に猪のカードから突進先へ 🐗 が突進する演出（js/roles/wolf/mad/boar_madman.js の stageResult）。{ list: [{ byId, by, toId, to }] }
      wagererPapers: ONW.wagerer ? ONW.wagerer.paperData(g, nm) : [],   // 勝負師: 全員がめくれたあと・勝利陣営が出る前に、予想した勝負師の紙が並んで文字が1文字ずつ出る演出（js/roles/neutral/wagerer.js の stageResult）。[{ id, name, key, label }]
      fairy: ONW.fairy.resultData(g, nm),   // 妖精さん（使われていれば）: 結果発表で、本来の得票数が出たあと（ペンギン・交換者のあと）に🧚が来て票を1減らす演出（js/roles/village/fairy.js の stageResult。3of4）。{ list, steps }
      countSteps: ONW.vote.tallySteps(g).map((st) => Object.entries(st).map(([id, c]) => ({ id, c }))),   // 入れ替え前 → 1つ目の入れ替え後 → … の得票数（交換者がいない試合は1つだけ）
      slides: ONW.penguin.view(g, nm),   // ペンギン（滑らせた順）: 結果発表で、得票数が出たあとにペンギンが票数のバッジを滑らせる演出に使う（交換者の演出より先）
      slideSteps: ONW.vote.penguinSteps(g).steps.map((st) => Object.entries(st).map(([id, c]) => ({ id, c }))),   // 滑る前 → 1匹目が滑らせた後 → … の得票数（ペンギンがいない試合は1つだけ。最後の要素は countSteps[0] と同じ）
      startCounts: ONW.vote.penguinSlides(g).length ? Object.entries(ONW.vote.tally(g, { pre: true })).filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1]).map(([id, c]) => ({ id, name: nm(id), c })) : null,   // 結果発表の最初に出す票数（ペンギンが滑らせる前。ペンギンがいない試合は null）
      promoted: g.promotedWolfIds.map(nm),
      synergy: g.debugOn && (g.synergyLog || []).length ? g.synergyLog : null,   // デバッグモード中だけ: 闇鍋シナジーの記録（結果画面の役職情報の下に「シナジー情報」を出す。roles.js の applySynergy が作る）
      nightLogs: (g.nightLogsAll || []).map(resLogForm),   // リザルト用に「していました」形へ変換した別版（原文の夜ログは情報確認用に「しました」形のまま）
      mimics: (g.mimicInfo || []).map((x) => ({ by: x.by, role: (ONW.ROLE_INFO[x.role] || {}).name || x.role, grave: !!x.grave })),   // 役職情報（模倣の人狼が何を模倣したか）
      clones: (g.cloneInfo || []).map((x) => ({ by: x.by, role: (ONW.ROLE_INFO[x.role] || {}).name || x.role, grave: !!x.grave })),   // 役職情報（クローンが何を思い込んでいたか）
      personas: ONW.persona ? ONW.persona.infoLines(g).map((x) => ({ by: x.by, role: x.role ? ((ONW.ROLE_INFO[x.role] || {}).name || x.role) : "" })) : [],   // 役職情報（ペルソナが何の仮面を被っていたか。マイクラ版 vote.js の情報行）
      trails: (g.trailInfo || []).map((x) => ({ by: x.by, name: ONW.trailblazer.fateName(x.fate) })),   // 役職情報（開拓者がどの運命を歩んでいたか。配役時に決まった運命。墓地から引いた開拓者は引いた人の運命として結果に出ない＝配られた人の分だけ）
      info: buildInfo(),   // 情報確認（全員ぶん）
      infoPub: buildInfoPub(),   // 全員に公開された情報
      dayLogs: g.dayLogsAll || [],   // 昼行動結果（昼に自分で選ぶ能力の結果: フリーターの再就職など。独裁者は res.dictator）
      history,
      steve: steveRev,   // スティーブの復活（復活した順。実績 steve_win / steve_loss は4of4）
      mimic: ONW.mimic.pubMap(g, true),   // 模倣の人狼のカード（席キー→模倣先）。結果発表でめくれたとき「模倣の人狼」の下に枠で出す
      clone: ONW.clone ? ONW.clone.pubMap(g, true) : {},   // クローンのカード（席キー→思い込み役職）。結果発表でめくれたとき「クローン」の下に枠で出す（作者メモ）
      persona: ONW.persona ? ONW.persona.pubMap(g, true) : {},   // ペルソナのカード（席キー→仮面役職）。結果発表でめくれたとき、役職名のところに仮面を被せる（作者メモ）
      chainOrder: [...(g.chainIds || [])],
      kingdom: { ids: [...(g.kingdomIds || [])], queens: (g.queenFallen || []).map(nm) },   // 王国滅亡: 一斉にめくれる村人陣営 / 倒れた女王
      lovers: ONW.loverPairs(g).map(([a, b]) => [nm(a), nm(b)]),
      pranksterFx: g.pranksterFx ? { ...g.pranksterFx, fromTeams: [...g.pranksterFx.fromTeams], toTeams: [...g.pranksterFx.toTeams] } : null,   // 愉快犯の勝ち方の演出用（愉快犯が影響する前の勝敗 → 影響したあとの勝敗。2of3で使う）
      bomber: g.bomberResult ? { bombers: g.bomberResult.bombers.map((x) => ({ ...x, ids: [...x.ids], names: [...x.names], killed: [...x.killed], killedNames: [...x.killedNames], subs: [...(x.subs || [])] })) } : null,   // 道化の爆弾魔情報（吊られた爆弾魔・爆発した人。結果発表の役職情報と爆発の演出 js/roles/neutral/jester_bomber.js が使う）
      prankster: g.pranksterResult ? { ...g.pranksterResult } : null,   // 愉快犯情報（適用された愉快犯・選んだ人・条件・成功/失敗）。結果発表の役職情報に出す
      gremlins: ONW.gremlinPairs(g).map(([gid, [a, b]]) => ({ gremlin: nm(gid), from: nm(a), to: nm(b) })),   // グレムリン情報（最終盤面のグレムリンの持ち主と、選んだ2人）
      reverse: g.chickenReverse ? { toWolf: !!g.chickenReverse.toWolf, fromTitle: g.chickenReverse.fromTitle, fromTeams: g.chickenReverse.fromTeams, ids: [...g.chickenReverse.ids], names: [...g.chickenReverse.names], roosterIds: [...(g.chickenReverse.roosterIds || [])] } : null,   // チキン・鶏の狂人の逆転演出（逆転前の勝敗を先に見せる。roosterIds は 🐓 マークで出す鶏の狂人）
      duke: ONW.demonDuke && g.dukeResult && g.dukeResult.kind !== "skip" ? ONW.demonDuke.view(g, nm) : null,   // 魔界公爵追放会議（票・最多得票・選ばれた人。3of4 の演出・結果欄が使う）
      detective: ONW.detective && !g.abandoned ? ONW.detective.view(g, nm) : null,   // 名探偵の盤面（js/roles/neutral/detective.js の stageResult.detective。全員がめくれ終わったあと・天秤の前に、推理した役職名の裏面を見せて列ごとにめくる）
      watcher: ONW.watcher && !g.abandoned ? ONW.watcher.view(g, nm) : null,   // 静観者情報（最終盤面の静観者のうち、能力を使われた・票を入れられた人。結果発表の役職情報に出す。js/roles/neutral/watcher.js の view）
      predictor: ONW.predictor && !g.abandoned ? ONW.predictor.view(g, nm) : null,   // 予想屋情報（最終盤面の予想屋ごと: 予想・的中か。結果発表の役職情報に出す。予想を決めていない予想屋は出さない）
      balancer: g.balancerFx && !g.abandoned ? { success: !!g.balancerFx.success, ids: [...g.balancerFx.ids], names: g.balancerFx.ids.map(nm), cards: g.balancerFx.cards.map((x) => ({ id: x.id, name: nm(x.id), c: x.c, role: g.currentRoles[x.id] })) } : null,   // バランサーの天秤の演出（js/roles/neutral/balancer.js の stageResult.balancer。全員がめくれ終わったあと・チキンの逆転の前）。cards: 1票以上入った人（票数の多い順）
      god: { mode: g.godMode || null, ids: [...(g.godIds || [])], blown: [...(g.godBlown || [])] },   // 神の演出（祝福 / 降臨）
      priest: g.priestMode ? { mode: g.priestMode, ids: [...(g.priestIds || [])], names: (g.priestIds || []).map(nm) } : null,   // 神官の演出（js/roles/village/priest.js の stageResult: "block" = 生存している神官が神降臨を無効にした / "help" = 死亡している神官のおかげで村人陣営も追加勝利）
      madPriest: g.priestMode && (g.madPriestIds || []).length ? { mode: g.priestMode, ids: [...(g.madPriestIds || [])], names: (g.madPriestIds || []).map(nm) } : null,   // 狂った神官の演出（js/roles/wolf/mad/mad_priest.js の stageResult: "block" = 生存している狂った神官が神降臨を無効にした / "help" = 死亡している狂った神官のおかげで人狼陣営も追加勝利。mode は神官（res.priest）と共通）
      execs: ONW.execPairs(g).filter(([a, b]) => g.currentRoles[b] !== ONW.ROLE.BOUNTY_HUNTER || bntMiss(b)).map(([a, b]) => ({ late: g.currentRoles[b] === ONW.ROLE.BOUNTY_HUNTER, execId: a, targetId: b, exec: nm(a), target: nm(b), win: (g.eliminated || []).includes(b) && !(g.servantSubs || []).some((x) => x.servant === b) && !(g.toughBounces || []).some((t) => (t.to || []).includes(b)), dead: (g.executed || []).includes(b) || (g.deadIds || []).includes(b) })),   // 処刑人情報（最終盤面の処刑人の持ち主とターゲット / ターゲットが追放されたか）
      watchdogs: [
        ...(ONW.watchdog ? ONW.watchdog.pairs(g).map(([a, b]) => ({ role: "watchdog", byId: a, by: nm(a), ownerId: b, owner: nm(b), votes: ONW.vote.tally(g, { unguarded: true })[b] || 0, hang: (() => { const u = ONW.vote.tally(g, { unguarded: true }), v = u[b] || 0; return v > 0 && v === Math.max(0, ...Object.values(u)); })(), bite: (g.dogBites || []).some((x) => x.by === a && x.target === b && !x.back), simul: (g.dogBites || []).some((x) => x.by === a && x.target === b && !x.back && x.simul), back: (g.dogBites || []).some((x) => x.by === b && x.target === a && x.back), steveBite: (g.steveLog || []).some((e) => e.when === "result" && e.reason === "bite" && e.id === b && (e.bys || []).includes(a)) })) : []),
        ...(ONW.dogMadman ? ONW.dogMadman.pairs(g).map(([a, b]) => ({ role: "dog_madman", byId: a, by: nm(a), ownerId: b, owner: nm(b), votes: ONW.vote.tally(g)[b] || 0, hang: (g.dogMadmanSaved || []).includes(b), bite: (g.dogBites || []).some((x) => x.by === a && x.target === b && !x.back), simul: (g.dogBites || []).some((x) => x.by === a && x.target === b && !x.back && x.simul), back: (g.dogBites || []).some((x) => x.by === b && x.target === a && x.back), steveBite: (g.steveLog || []).some((e) => e.when === "result" && e.reason === "bite" && e.id === b && (e.bys || []).includes(a)) })) : []),
      ],   // 役職情報（番犬・犬の狂人: 最終盤面の持ち主と飼い主。role で区別）。番犬: votes = 無効になった飼い主への票数 / hang = 守られていなければ追放されていた(最多得票だった)。犬の狂人: votes = 飼い主への通常の集計票数（無効化は無い） / hang = 吊られないように守った（dogMadmanSaved）。bite = 噛み殺した / back = ネコカボチャに噛み返された
      lawyers: ONW.lawyer ? ONW.lawyer.pairs(g).filter(([, c]) => c).map(([h, c]) => [nm(h), `${(ONW.roles.getInfo(g.currentRoles[c]) || {}).name || ""}の${nm(c)}`]) : [],   // 役職情報（弁護士）（最終盤面の弁護士と依頼人）
      hacks: ONW.hack ? ONW.hack.pairs(g).map(([a, b, f]) => ({ by: nm(a), target: nm(b), fake: f ? ((ONW.ROLE_INFO[f] || {}).name || "") : "", cut: !!(g.hackCut || {})[b] })) : [],   // 役職情報（銀狼: ハッキングした人と、思い込ませた役職）
      servants: ONW.servantPairs(g).map(([a, b]) => [nm(a), nm(b)]),   // 役職情報（従者）（最終盤面の従者の持ち主とご主人）
      muzzles: ONW.muzzle ? ONW.muzzle.pairs(g).map(([a, b]) => ({ by: nm(a), target: nm(b) })) : [],   // 役職情報（口封じの狂人: 最終盤面の持ち主と、口封じした人）
      chainSubs: Object.entries(g.chainSub || {}).map(([s, m]) => ({ servant: nm(s), master: nm(m) })),   // 道連れの身代わり
      servantSubs: (g.servantSubs || []).map((x) => ({ servantId: x.servant, masterId: x.master, servant: nm(x.servant), master: nm(x.master), duke: !!x.duke, major: !!x.major, target: nm(x.via || x.master) })),   // 身代わり（起きた順）
      matthiasSubs: (g.matthiasSubs || []).map((x) => ({ matthiasId: x.m, daughterId: x.d, matthias: nm(x.m), daughter: nm(x.d), when: x.when })),   // 娘ちゃんの犠牲（起きた順。when: "shot"=執行 / "vote"=投票・昼中死亡の救済 / "chain"=連鎖）
      matthiasPairs: ONW.matthias ? ONW.matthias.pairs(g).map(([m, d]) => [nm(m), nm(d)]) : [],   // 役職情報（マティアスと娘ちゃん）（最終盤面）
      cheseds: ONW.chesed ? ONW.chesed.pairs(g).map((x) => ({ by: nm(x.by), target: nm(x.target), recipient: nm(x.recipient), result: (ONW.roles.getInfo(x.role) || {}).name || "?" })) : [],   // 役職情報（ケセドの占いとコーヒー）
      agents: ONW.agent ? ONW.agent.lines(g, nm) : [],   // 役職情報（代行者の指令）
      elfrindes: ONW.elfrinde ? ONW.elfrinde.lines(g, nm) : [],   // 役職情報（エルフリンデの封印）
      nanokaLong: ONW.nanoka ? ONW.nanoka.pairs(g).longNight : [],   // 役職情報（長夜月の長夜）
      nanokaLove: ONW.nanoka ? ONW.nanoka.pairs(g).rasetsu : [],   // 役職情報（羅刹の愛する人）
      former: ONW.princess ? ONW.princess.formerView(g) : { direct: [], two: [], graves: [] },   // 先代女王（姫君が昇格して女王でなくなった席・墓地）。two = 結果発表で倒れて継承された女王（めくれる→裏へ戻る→先代女王）/ direct = 昼中・待機時間に決まっていたので最初から先代女王の面でめくれる
      cursed: (g.cursedWolfIds || []).map((id) => ({ id, name: nm(id) })),   // 呪われし者（吊られて人狼陣営になった人。3of4 の演出：めくれたあとにもう一度めくれて赤い名前）
      cats: Object.entries(g.catInfo || {}).map(([id, c]) => ({ id, name: nm(id), team: c.team, votes: c.votes, fixed: !!c.fixed, bitten: !!c.bitten, bitRandom: !!c.bitRandom, direct: c.direct ? nm(c.direct) : null, final: c.final ? nm(c.final) : null, finalRole: c.final ? g.currentRoles[c.final] : null, via: !!c.via, win: winIds.includes(id) })),   // シュレディンガーの猫（最終盤面の持ち主ごと）: team = village / wolf / third / vanity（ヴァニティ陣営に固定）/ none / loop / lover。votes = 得票数（1票以上で結果の演出でもう一度裏返る）
      knightInfo: ONW.knight ? ONW.knight.lines(g) : [],   // 騎士: 守った記録の文（結果発表の「役職情報」。ゲーム終了後の情報なので、守った騎士の名前も出す）
      knights: (g.knightGuards || []).map((b) => ({ id: b.id, name: nm(b.id), kind: b.kind || "exec", by: b.by || null, byName: b.by ? nm(b.by) : null, tb: !!b.tb })),   // 騎士: 死から守られた人（結果発表の 🛡️ 演出用。守った騎士は出さない = 演出中に誰が騎士か分からないようにする）。kind: exec(追放) / dictator(独裁処刑) / coup(クーデター) / sub(身代わりで追放される人) / chain(道連れ・by = 道連れした人)
      mercenaries: ONW.mercenary ? ONW.mercenary.lines(g, nm) : [],   // 役職情報（傭兵: 護衛対象と、守れたかどうか）
      bartenders: ONW.bartender ? ONW.bartender.lines(g, nm) : [],   // 役職情報（バーテンダー: カクテルを渡した相手）
      threadSpinners: ONW.threadSpinner ? ONW.threadSpinner.lines(g, nm) : [],   // 役職情報（糸紡ぎ: ペアと、1/2の確率で後追いしたか）
      ratMadmen: ONW.ratMadman ? ONW.ratMadman.lines(g, nm) : [],   // 役職情報（鼠の狂人: 誰の裏に逃げ込んでいたか）
      sheepMadmen: ONW.sheepMadman ? ONW.sheepMadman.lines(g, nm) : [],   // 役職情報（羊の狂人: 誰を迷える子羊にしていたか）
      boarMadmen: ONW.boarMadman ? ONW.boarMadman.lines(g, nm) : [],   // 役職情報（猪の狂人: 誰に突進していたか）
      lookouts: ONW.lookout ? ONW.lookout.lines(g, nm) : [],   // 役職情報（見張り番: 誰が行動していたと知っていたか）
      hakamoris: ONW.hakamori ? ONW.hakamori.lines(g, nm) : [],   // 役職情報（墓守: どの墓地が何だったか・荒らされていたか知っていたか）
      oracles: ONW.oracle ? ONW.oracle.lines(g, nm) : [],   // 役職情報（天啓者: 現世にどの陣営がいることを知っていたか）
      luckyBlocks: ONW.luckyBlock ? ONW.luckyBlock.lines(g, nm) : [],   // 役職情報（ラッキーブロック: 何に変化していたか・変化できず追加勝利が確定していたか）
      kitsuneWolves: ONW.kitsuneWolf ? ONW.kitsuneWolf.lines(g, nm) : [],   // 役職情報（狐狼: 誰が妖狐だと知っていたか）
      kogitsuneFoxes: ONW.kogitsune ? ONW.kogitsune.lines(g, nm) : [],   // 役職情報（妖狐: 誰が子狐だと知っていたか）
      hunters: ONW.hunter ? ONW.hunter.lines(g, nm) : [],   // 役職情報（ハンター: 誰を道連れにしたか）
      jesterGhosts: ONW.jesterGhost ? ONW.jesterGhost.lines(g, nm) : [],
      telepathists: ONW.telepathist ? ONW.telepathist.lines(g, nm) : [],
      copylists: ONW.copylist ? ONW.copylist.lines(g, nm) : [],
      detectiveGhosts: ONW.detectiveGhost ? ONW.detectiveGhost.lines(g, nm) : [],
      cinderellas: ONW.cinderella ? ONW.cinderella.lines(g, nm) : [],
      blackBirds: ONW.blackBird ? ONW.blackBird.lines(g, nm) : [],   // 役職情報（黒鳥の狂人: 誰に何を付与していたか・失敗）
      blackBirdFx: ONW.blackBird ? ONW.blackBird.fxView(g, nm) : [],   // 結果発表: 票数が出る前の付与演出（ペンギンが手を振る / 麻婆豆腐が現れる）
      crazyWolves: ONW.crazyWolf ? ONW.crazyWolf.lines(g, nm) : [],   // 役職情報（狂った狼: 誰を狂わせていたか）   // 役職情報（シンデレラ: 靴を拾った人と当否）   // 役職情報（探偵の亡霊: 誰の役職を何と推理して、成功/失敗したか。マイクラ版 buildDetectiveGhostResultLines）
      detectiveGhostPapers: ONW.detectiveGhost && !g.abandoned ? ONW.detectiveGhost.view(g, nm) : [],   // 探偵の亡霊: 血文字の紙の演出用（js/roles/neutral/detective_ghost.js の stageResult）   // 役職情報（コピリスト: 何をコピーしていたか。マイクラ版 vote.js の情報行）   // 役職情報（テレパシスト: 誰に接続していたか・後追い・切断）   // 役職情報（道化の怨霊: 誰を恨み殺したか・恨み対象が先に死んだか・恨殺で敗北した人）
      necromancers: ONW.necromancer ? ONW.necromancer.lines(g, nm) : [],   // 役職情報（ネクロマンサー: 誰が死霊になったか）
      counselors: ONW.counselor ? ONW.counselor.lines(g, nm) : [],   // 役職情報（カウンセラー: 誰を更生させたか/失敗したか）
      psychologists: ONW.psychologist ? ONW.psychologist.lines(g, nm) : [],   // 役職情報（心理士: 誰と誰を検査して適合だったか/不適合だったか）
      rens: ONW.ren ? ONW.ren.lines(g, nm) : [],   // 役職情報（レン: 誰の役職が変化していたかを知っていたか。模倣の人狼の分は出さない）
      traps: ONW.trapMaster ? ONW.trapMaster.lines(g, nm) : [],   // 役職情報（罠師: 誰に罠を仕掛けて、発動していたか。模倣の人狼の分は出さない）
      patches: ONW.patch ? ONW.patch.lines(g, nm) : [],   // 役職情報（パッチ: 相方がいたか / 墓地から何を奪っていたか / 失敗の理由。模倣の人狼の分は出さない）
      necromancerWraith: ONW.necromancer ? ONW.necromancer.stageData(g, nm) : [],   // ネクロマンサー: 死霊化した人（結果発表で、全員めくれたあと・吹っ飛ぶ前に死霊の面でめくれる専用演出用。名前・由来つき）
      bellMikos: ONW.bellMiko ? ONW.bellMiko.lines(g, nm) : [],   // 役職情報（鈴の巫女: 夜と昼に何回鈴を聞いていたか）
      donuts: ONW.donut ? ONW.donut.lines(g, nm) : [],   // 役職情報（ドーナツ屋: 誰に届けたか / 届けられなかったか）
      hayatochiris: ONW.hayatochiri ? ONW.hayatochiri.lines(g, nm) : [],   // 役職情報（早とちり: 誰を人狼／村人と決めつけていたか）
      screwGums: ONW.screwGum ? ONW.screwGum.lines(g, nm) : [],   // 役職情報（スクリューガム: 銀狼の気配を感じていたか）
      agitators: ONW.agitator ? ONW.agitator.lines(g, nm) : [],   // 役職情報（煽動者: 誰を煽っていたか）
      multiPersonas: ONW.multiPersona ? ONW.multiPersona.lines(g, nm) : [],   // 役職情報（多重人格: 初期人格と最終人格・入れ替わり回数）
      oddOnes: ONW.parityOne ? ONW.parityOne.linesFor(g, "odd_one", nm) : [],   // 役職情報（奇数人: 票パリティの判定結果）
      evenOnes: ONW.parityOne ? ONW.parityOne.linesFor(g, "even_one", nm) : [],   // 役職情報（偶数人: 票パリティの判定結果）
      rabbitMadmen: ONW.rabbitMadman ? ONW.rabbitMadman.lines(g, nm) : [],   // 役職情報（兎の狂人: 誰に警戒心を共有していたか）
      dragonMadmen: ONW.dragonMadman ? ONW.dragonMadman.lines(g, nm) : [],   // 役職情報（龍の狂人: 誰のどの役職が逆鱗に触れていたか）
      wagerers: ONW.wagerer ? ONW.wagerer.lines(g, nm) : [],   // 役職情報（勝負師: 誰が何の勝利を予想して、的中・乗っ取り・失敗・不参加のどれだったか）
      monkeyMadmen: ONW.monkeyMadman ? ONW.monkeyMadman.lines(g, nm) : [],   // 役職情報（猿の狂人: 猿凸で誰の能力先がどこからどこへ変わっていたか）
      ratHides: ONW.ratMadman ? ONW.ratMadman.resultData(g, nm) : [],   // 鼠の狂人: 逃げ込みの演出用（空白カード・後追いの場面・戻る場面。stage.js / rat_madman.js の stageResult が使う）
      mercGuards: (g.mercenaryGuards || []).map((b) => ({ id: b.id, name: nm(b.id), kind: b.kind || "exec" })),   // 傭兵: 死から守られた護衛対象（結果発表の 🛡️ 演出用。守った傭兵は出さない = 騎士と同じ）。kind: exec(追放) / dictator(独裁処刑) / coup(クーデター) / sub(身代わりで追放される人)
      kings: (g.kingGuards || []).map((b) => ({ id: b.id, name: nm(b.id), votes: b.votes, kind: b.kind || "exec", by: b.by || null, byName: b.by ? nm(b.by) : null })),   // 人狼王: 他に人狼判定の人がいて、追放されそうになってガードされた人狼王
      toughs: (g.toughBounces || []).map((b) => ({ id: b.id, name: nm(b.id), votes: b.votes, to: b.to.slice(), toNames: b.to.map(nm) })),   // タフガイ: はじき返した票と、とばっちりを受けた人
      toughBlocks: (g.toughBlocks || []).map((b) => ({ id: b.id, name: nm(b.id), by: b.by, byName: nm(b.by), kind: b.kind })),   // タフガイ: 空振りさせた道連れ・無理心中
      assassin: (g.assassinResult || []).map((a) => ({ by: nm(a.by), byId: a.by, target: nm(a.target), targetId: a.target, role: g.currentRoles[a.target], hit: a.hit })),
      bounty: (g.bountyResult || []).map((a) => ({ by: nm(a.by), byId: a.by, target: nm(a.target), targetId: a.target, role: g.currentRoles[a.target], hit: a.hit })),   // 賞金稼ぎ: 選んだ相手が人狼判定だったか（演出は 2of3）
      grave: g.center.map((r, i) => {
        const gSfx = (card, role) => (card && (ONW.MAD_KIND || []).includes(role) && g.promotedWolfIds.some((id) => ONW.cardAt(g, id) === card) ? "(+人狼)" : "");
        const f = g.centerTransformFrom[i], o = (g.center0 || g.center)[i];   // o: 配役直後 / r: 墓荒らしの交換後
        return { label: `墓地${i + 1}`, role: r, segs: noDarkSfx([...(f ? [{ name: rn(f), team: teamOf(f) }] : []), { name: rn(o), team: teamOf(o), sfx: gSfx("G:" + i, o) }, ...((g.centerTrail || {})[i] || []).map((x, k) => ({ name: rn(x), team: teamOf(x), sfx: gSfx(((g.cards && g.cards.trail["g:" + i]) || [])[k], x) })), ...((((g.centerTrail || {})[i] || []).slice(-1)[0] ?? o) !== r ? [{ name: rn(r), team: teamOf(r) }] : [])]) };
      }),
      missing: (g.missingRoles || []).map((r) => ({ name: rn(r), team: teamOf(r) })),   // 欠け（アサイン設定ON: 抽選で選ばれなかった候補。役職履歴の下に出す。OFFなら空）
    };
    return result;
  }

  /**
   * デバッグの「結果確認」: いまの状態で試合が終わったとしたときの最終結果（res）を作る。試合の状態は書き換えない（コピーの上で判定する）。
   *   投票が始まっていなければ票なし・追放なしで判定する。わら人形・アサシン・賞金稼ぎの選択と名探偵の推理は、まだ選んでいなければ自動（ランダム）。結果発表に入っていれば確定した結果をそのまま返す
   *   失敗したら null（呼び出し側は簡易表示に切り替える）
   */
  net.previewResult = function previewResult() {
    const real = G();
    if (!real || !real.inGame || !Object.keys(real.initialRoles || {}).length) return null;
    net.previewError = "";
    if (real.phase === PH().ONLINE_RESULT && (real.result || real.resultObj)) return real.result || real.resultObj;   // 結果発表中は確定した結果
    let c;
    try { c = typeof structuredClone === "function" ? structuredClone(real) : JSON.parse(JSON.stringify(real)); }
    catch (e1) { try { c = JSON.parse(JSON.stringify(real)); } catch (e2) { net.previewError = "試合の状態をコピーできませんでした: " + (e2 && e2.message || e2); return null; } }
    ONW.game = c;   // buildResultObj・各役職の処理は G() で試合を引くので、同期の間だけコピーに差し替える
    try {
      c.votes = c.votes || {};
      ONW.vote.resolveElimination(c);
      c.catPicks = {}; c.tigerPicks = {}; c.catSources = {}; c.catBitePick = {}; c.catInfo = {}; c.cursedWolfIds = []; c.strawTargets = {}; c.assassinTargets = {}; c.assassinList = []; c.bountyTargets = {}; c.bountyList = []; c.strawAsk = {};
      ONW.detective.holders(c).forEach((id) => { if (!(c.detectiveGuesses && c.detectiveGuesses[id])) ONW.detective.record(c, id, ONW.detective.autoPicks(c, id)); });
      for (let n = 0; n < 12; n++) { const need = ONW.vote.strawNeed(c); if (!need || !need.length) break; need.forEach((x) => autoPick(x.kind, x.id, x.cands)); }
      try {   // 魔界公爵追放会議も、結果確認の試算に入れる（票はランダム。名探偵の成功・アサシンの暗殺成功のときは行わない）
        if (ONW.demonDuke && !(ONW.detective.winIds(c).length) && !(c.assassinResult || []).some((a) => a.hit)) {
          const pl = ONW.demonDuke.plan(c);
          if (pl.run && pl.immediate) ONW.demonDuke.finishImmediate(c, pl);
          else if (pl.run) { const rv = {}; pl.aliveIds.forEach((id) => { rv[id] = ONW.demonDuke.cpuTarget(c, { id }, pl.aliveIds); }); ONW.demonDuke.resolve(c, rv, pl); }
          else if (pl.skipped) ONW.demonDuke.finishSkip(c);
        }
      } catch (e) {}
      ONW.vote.determineWinners(c);
      return buildResultObj(c);
    } catch (e) { net.previewError = (e && e.message) || String(e); return null; }
    finally { ONW.game = real; }
  };
  // ---- 魔界公爵追放会議（js/roles/neutral/demon_duke.js D.plan/D.resolve。マイクラ版 runDemonDukeMeetingIfNeeded）----
  //  わら人形・アサシン・名探偵が終わったあと、結果の勝敗判定の前。生存者だけが投票し、1人が選ばれる（同数はランダム）。本投票の票は mainVotes に退避して、終わったら戻す。
  //  名探偵の推理が成功している / アサシンの暗殺が成功しているときは行わない（マイクラ版と同じ。どちらも公爵より上の結果になる）
  function startDukeMeeting() {
    const g = G();
    if (g.phase !== PH().ONLINE_VOTE) return;
    if (!ONW.demonDuke || g.abandoned || g.dukeMeeting) { startCinderellaVote(); return; }
    let plan = { run: false };
    try {
      const detWin = ONW.detective && ONW.detective.winIds(g).length > 0;
      const asnWin = (g.assassinResult || []).some((a) => a.hit);
      if (!detWin && !asnWin) plan = ONW.demonDuke.plan(g);
    } catch (e) { plan = { run: false }; }
    if (!plan.run) { if (plan.skipped) ONW.demonDuke.finishSkip(g); startCinderellaVote(); return; }
    clearTimers(); haltClock();
    if (!plan.immediate) sendAll({ t: "dukecount", n: 3 });   // チャットには出さず、開始の帯の前に3秒カウントダウン（全員の画面）
    const wait = () => G() === g && g.phase === PH().ONLINE_VOTE;
    holdableTimeout(() => {
      if (!wait()) return;
      if (plan.immediate) { ONW.demonDuke.finishImmediate(g, plan); pushChat(null, "追放会議開始時の生存者が魔界公爵のみだったため、投票なしで魔界公爵が勝利します。", "sys"); startCinderellaVote(); return; }
      g.mainVotes = g.votes; g.votes = {};
      g.dukeMeeting = { active: true, ids: plan.aliveIds.slice(), plan };
      const forced = [];   // デバッグモード: 追放会議の票の指定（g.dbgDukeVotes）を先に入れる
      if (g.debugOn) Object.entries(g.dbgDukeVotes || {}).forEach(([vid, tid]) => { if (plan.aliveIds.includes(vid) && plan.aliveIds.includes(tid)) { g.votes[vid] = tid; const vp = g.players.find((p) => p.id === vid); if (vp && !vp.isCpu) forced.push(vid); } });
      g.players.filter((p) => p.isCpu && plan.aliveIds.includes(p.id) && !g.votes[p.id]).forEach((p) => scheduleCpuVote(p));
      sendAll({ t: "vote_start", duke: plan.aliveIds.slice() });
      g.emClosed = false; g.emSnap = {}; g.emSent = {}; emSync();   // 選挙管理委員: 追放会議の投票の矢印は空から
      forced.forEach((id) => send(id, { t: "forcevote", v: true }));
      sendSpec({ t: "specphase", phase: PH().ONLINE_VOTE });
      sendSpecInfo();
      phaseTimer("duke", g.timers.vote, finishVoting);
      if (g.debugOn && plan.aliveIds.every((id) => g.votes[id])) finishVoting();   // 全員分を指定済みならそのまま結果へ（通常投票・妖狐投票と同じ）
    }, 3000);
  }
  function finishDukeMeeting() {
    const g = G(), m = g.dukeMeeting;
    if (!m || !m.active) return;
    flushCpuVotes(); clearTimers();
    let r = null;
    try { r = ONW.demonDuke.resolve(g, { ...g.votes }, m.plan); } catch (e) { if (typeof console !== "undefined" && console.error) console.error("[duke] 追放会議の解決で例外（会議は無かったものとして結果発表へ進めます）:", e); r = { none: true }; }   // 例外で止まらないための保険
    g.votes = g.mainVotes || {}; g.mainVotes = null;
    g.emClosed = true; emSync();   // 選挙管理委員: 追放会議の投票が終わった → 矢印を消す
    m.active = false;
    pushChat(null, r.none ? "魔界公爵追放会議は誰も投票しなかったため、誰も選ばれませんでした。" : `魔界公爵追放会議で ${nameOf(r.pickedId)} が選ばれました。`, "sys");
    try { startCinderellaVote(); } catch (e) { forceFinalize("魔界公爵会議の後処理で例外", e); }   // シンデレラ投票（あれば）→探偵の亡霊の推理（あれば）を聞いてから結果発表へ
  }

  // ---- シンデレラ投票（js/roles/beta/neutral/cinderella.js。作者仕様 2026-12-25）----
  //  本投票（と魔界公爵追放会議）が終わったあと、靴を拾った人だけがシンデレラを当てる投票をする。
  //  開始時に全員の画面で拾い主の名前の下にガラスの靴が見えるようになる。拾い主は死亡していても投票できる。
  //  選ばれたシンデレラが現世にいなければスキップ（敗北なし）。終わったら探偵の亡霊の推理→結果発表。
  function startCinderellaVote() {
    const g = G();
    if (ONW.cinderella && ONW.cinderella.checkDeaths) ONW.cinderella.checkDeaths(g);   // 追放で死亡した場合も村人になる（拾い主・シンデレラ本人とも。ロック時はならず投票が起こる）
    if (ONW.cinderella && ONW.cinderella.checkSealed) ONW.cinderella.checkSealed(g);   // 昼に封印された場合も村人になり投票なし（ロック優先）
    if (g.phase !== PH().ONLINE_VOTE || g.abandoned || !ONW.cinderella || !ONW.cinderella.canVote(g)) {
      const s = ONW.cinderella && ONW.cinderella.state(g);
      if (s && !s.done) s.skipped = true;
      startGhostAsks();
      return;
    }
    const s = ONW.cinderella.state(g);
    s.started = true;
    clearTimers(); haltClock();
    g.mainVotes = g.votes; g.votes = {};
    g.cinderellaVote = { active: true, picker: s.picker };
    const picker = g.players.find((p) => p.id === s.picker);
    if (picker && picker.isCpu) scheduleCpuVote(picker);
    sendAll({ t: "vote_start", cinderella: s.picker, dead: (g.deadIds || []).slice() });
    pushChat(null, "シンデレラ投票が始まりました。ガラスの靴を拾った人は、シンデレラだと思う人を選んでください。", "sys");
    sendSpec({ t: "specphase", phase: PH().ONLINE_VOTE });
    sendSpecInfo();
    phaseTimer("cinderella", g.timers.vote, finishVoting);
  }
  function finishCinderellaVote() {
    const g = G(), m = g.cinderellaVote;
    if (!m || !m.active) return;
    flushCpuVotes(); clearTimers(); clearActWait(true);
    const guess = g.votes[m.picker] || null;
    g.votes = g.mainVotes || {}; g.mainVotes = null;
    m.active = false;
    if (ONW.cinderella) ONW.cinderella.finishVote(g, guess);
    try { startGhostAsks(); } catch (e) { forceFinalize("シンデレラ投票の後処理で例外", e); }
  }

  function finalizeResult() {
    const g = G();
    if (g.mainVotes) { g.votes = g.mainVotes; g.mainVotes = null; }   // 追放会議の途中で終わった（廃村など）: 本投票の票に戻す
    if (g.dukeMeeting) g.dukeMeeting.active = false;
    if (g.cinderellaVote) g.cinderellaVote.active = false;
    clearTimers();
    Object.keys(askDrop).forEach((k) => { clearTimeout(askDrop[k]); delete askDrop[k]; });
    sendAll({ t: "strawwait", on: false }); sendAll({ t: "detwait", on: false }); sendAll({ t: "ghostwait", on: false });
    ONW.vote.determineWinners(g);
    if (g.abandoned) { g.winTitle = "廃村"; g.winDetail = "ホストが廃村にしました。"; g.winTeams = []; g.winners = []; g.winnerIds = []; }   // 廃村: 勝利陣営も勝者も敗者もいない
    const result = buildResultObj(g);
    result.achvReports = {};   // 実績: 今回新規解除した人の自己申告（achvreport で集まる）だけを載せる。CPU分は載せない（作者指示 2026-12-07: CPUの実績解除はリザルトに出さない。人間の分だけ）
    g.achvReports = result.achvReports;
    g.players.forEach((p) => { if (!p.isCpu) p.status = "result"; });   // 戻るまで「結果確認中」
    g.resultObj = result;   // 再入室した人にも同じ結果を送るため
    if (ONW.matchLog) ONW.matchLog.record("match.result", { abandoned: !!g.abandoned, title: result.title || null, teams: result.teams || [], winners: result.winners || [], losers: result.losers || [] });
    sendAll({ t: "result", result, ghost: g.ghostLog || [] });   // 霊界チャットも結果画面では全員が読める
    sendSpec({ t: "result", result });
    try { flushSnap(); } catch (e) {}   // 確定した結果を含むスナップショットを、間を置かず後継者全員へ配る（結果表示の直後にホストが落ちても、後継者が投票フェーズの古いスナップショットしか持っていない状態を作らない。2026-12-09 実例 E6V4）
  }

  // ホスト端末: 画面を閉じる・隠す直前にも、進行状態を端末に保存する（スマホで別アプリに切り替えて接続が切れても、戻ってきたら再開できる）
  const saveNow = () => { try { if (net.isHost) saveLocalSnap(); } catch (e) {} };
  window.addEventListener("pagehide", saveNow);
  // ホスト（と CPU だけ）の試合: 別のアプリを開いている間は、時計・CPUの発言・昼の開始待ちを止めて、戻ってきたら続きから動かす
  // （他に人間の参加者がいるときは止めない。止めると全員の試合が止まってしまう）
  let hidePause = null;
  let hideHeld = false;             // 隠れている間の印: この間は新しく始まる時計・進行タイマー・CPUの行動も止める（時計は startTimer が駐車し、進行タイマーは holdableTimeout が発火を後ろ倒しにする）
  const heldCpuVotes = new Set();   // 隠れている間に投票の予約を止めた（または予約されなかった）CPUの席。戻ってきたら仕掛け直す
  let heldAsks = [];                // 隠れている間に止めた、選択・推理（道連れ/名探偵/亡霊）の自動化タイマー [{ id, kind, cpu }]
  let heldAllDead = false;          // 全員死亡スキップの待ちを止めている間は true（判定側の印 g.allDeadSkip には "held" を入れて、止めている間も「待ち中」のままにする）
  // 接続が「開いている」だけでなく、最近ホストに何か届いている席だけを「いる人」と数える（切れかけの接続が残っていると、時計が止まらないままになるため）
  const aliveSeat = (seat) => { const c = net.conns[seat]; return !!(c && c.open && Date.now() - (net.rx[seat] || 0) < HB_DEAD_MS); };
  const soloHost = () => net.isHost && G().inGame && G().gameMode !== "ww" && !net.frozen && !net.xfer && !Object.keys(net.conns).some(aliveSeat);
  /** 隠れている間は発火を後ろ倒しにする setTimeout（演出待ち・会議開始などの短い進行タイマー用。隠れていなければ通常の setTimeout と同じ） */
  function holdableTimeout(fn, ms) {
    return setTimeout(() => { if (hideHeld) { holdableTimeout(fn, 500); return; } fn(); }, ms);
  }
  function pauseForHide() {
    const g = G();
    if (hidePause || !soloHost()) return;
    const P = PH();
    if (g.phase === P.LOBBY || g.phase === P.ONLINE_RESULT) return;
    hideHeld = true;   // 先に印を立てて、止めたあとに始まる時計・進行も含めて全部止まるようにする（その時点で何も動いていなくても止める）
    const cb = g.tickCb, hadTick = !!g.tickId, hadPump = !!g.pumpId, hadDay = !!g.dayStartId && !!g.dayBegin;
    if (hadTick) stopTimer();
    if (hadPump) { clearTimeout(g.pumpId); g.pumpId = null; }
    if (hadDay) { clearTimeout(g.dayStartId); g.dayStartId = null; }   // IDを残したままだと resumeFromHide の「まだ仕掛けていない」判定と噛み合わず、昼が始まらなくなる
    // 考え中のCPUの票は止めて、席だけ覚えておく（戻ってきたら仕掛け直す）
    Object.keys(cpuVoteWait).forEach((id) => { clearTimeout(cpuVoteWait[id]); delete cpuVoteWait[id]; heldCpuVotes.add(id); });
    // 選択・推理の自動化タイマーも止める。種類（道連れ/名探偵/亡霊）は、選んでいる人の記録から引く
    heldAsks = [];
    Object.keys(askDrop).forEach((id) => {
      const kind = g.strawAsk && g.strawAsk[id] ? "straw" : g.detAsk && g.detAsk[id] ? "det" : g.ghostAsk && g.ghostAsk[id] ? "ghost" : null;
      if (!kind) return;
      clearTimeout(askDrop[id]); delete askDrop[id];
      const rec = kind === "straw" ? g.strawAsk[id] : kind === "det" ? g.detAsk[id] : g.ghostAsk[id];
      heldAsks.push({ id, kind, cpu: !!rec.cpu });
    });
    // 考え中の酔い覚めCPUの能力も止める（タイマーを消して、戻ってきたら仕掛け直す）
    cpuSoberWait.forEach((w) => { if (w.timer) { clearTimeout(w.timer); w.timer = null; } });
    // 全員死亡スキップの待ちも止める（判定側の印は "held" で保つ）
    if (g.allDeadSkip) { clearTimeout(g.allDeadSkip); g.allDeadSkip = "held"; heldAllDead = true; }
    hidePause = { cb: hadTick ? cb : null, pump: hadPump, day: hadDay ? g.dayBegin : null };
  }
  function resumeFromHide() {
    const g = G(), h = hidePause;
    hideHeld = false;   // 先に印を外す（このあとの startTimer などが通常どおり動くように）
    hidePause = null;
    if (!net.isHost || !g.inGame) { heldCpuVotes.clear(); heldAsks = []; heldAllDead = false; return; }
    const P = PH();
    if (g.phase !== P.LOBBY && g.phase !== P.ONLINE_RESULT) {
      // 隠れている間に始まって駐車していた時計があればそれを、無ければ止めた時計を、止めた残り時間から続きを数える
      if (g.tickParked && g.tickCb && Number.isFinite(g.remain)) { const cb2 = g.tickCb; startTimer(Math.max(1, g.remain), cb2.onEnd, cb2.onTick); }
      else if (h && h.cb && Number.isFinite(g.remain) && g.remain > 0) startTimer(g.remain, h.cb.onEnd, h.cb.onTick);
      if (h && h.pump && g.phase === P.ONLINE_DAY && g.cpuQueue && g.cpuQueue.length && !g.pumpId) g.pumpId = setTimeout(pump, 800);
      if (h && h.day && g.phase === P.ONLINE_DAY && !g.dayStartId) { g.dayBegin = h.day; g.dayStartId = setTimeout(h.day, 600); }
    }
    // 止めていたCPUの票を仕掛け直す
    heldCpuVotes.forEach((id) => { const p = g.players.find((q) => q.id === id); if (p && p.isCpu && g.phase === P.ONLINE_VOTE && !g.votes[id]) scheduleCpuVote(p); });
    heldCpuVotes.clear();
    // 止めていた選択・推理の自動化を仕掛け直す（CPUは考え時間から、人間は制限時間いっぱいから）
    const askFn = { straw: autoAsk, det: detAuto, ghost: ghostAuto };
    heldAsks.forEach((a) => {
      const rec = a.kind === "straw" ? (g.strawAsk || {})[a.id] : a.kind === "det" ? (g.detAsk || {})[a.id] : (g.ghostAsk || {})[a.id];
      if (!rec || g.phase !== P.ONLINE_VOTE) return;
      if (a.cpu) { clearTimeout(askDrop[a.id]); askDrop[a.id] = setTimeout(() => { if (G() === g) askFn[a.kind](a.id); }, CPU_THINK_MS); }
      else armAskDrop(a.id, askFn[a.kind], ASK_HUMAN_MS);
    });
    heldAsks = [];
    // 止めていた酔い覚めCPUの能力を仕掛け直す
    cpuSoberWait.filter((w) => w.g === g && !w.timer).forEach((w) => { w.timer = setTimeout(() => { cpuSoberWait = cpuSoberWait.filter((x) => x !== w); if (G() === g) w.run(); }, CPU_THINK_MS); });
    // 全員死亡スキップの待ちを仕掛け直す
    if (heldAllDead) { heldAllDead = false; if (g.allDeadSkip === "held") g.allDeadSkip = setTimeout(() => runAllDeadSkip(g), ALL_DEAD_WAIT_MS); }
  }
  // 画面を隠した / 凍結された（スマホで別アプリへ）: ホストだけの試合なら時計を止める
  function onHidden() { pauseForHide(); saveNow(); }
  // 画面に戻ってきた（別アプリから復帰）
  function onShown() {
    const back = Date.now();
    if (!net.isHost) {
      // 参加者: 切れていたらすぐつなぎ直す（定期チェックの順番を待たない）。開いて見えても、少し待って何も届かなければ切れたものとして扱う
      const c = net.hostConn;
      if (net.code && !net.rec && !net.xfer) {
        if (c && !c.open) { try { c.close(); } catch (e) {} }
        else if (c) {
          try { c.send({ t: "hb" }); } catch (e) {}
          setTimeout(() => { if (net.hostConn === c && !net.isHost && !net.rec && (net.lastRx || 0) < back) { try { c.close(); } catch (e) {} } }, 1000);
        }
      }
      return;
    }
    // ホスト: 隠れている間はこちらからの生存確認(hb)も止まっていて、参加者からの返事も届いていない。
    // そのまま判定すると「返事が無い」と誤って接続を切ってしまうので、猶予を作り直し、落ちている合図用サーバーとの接続をつなぎ直す
    Object.keys(net.conns).forEach((seat) => { net.rx[seat] = back; });
    const p = net.peer;
    if (p && !p.destroyed && p.disconnected) { try { p.reconnect(); } catch (e) {} }
    { const g = G(), P = PH();   // 自己修復: 試合フェーズなのに inGame が落ちていると、タイマーは動くのに進行ボタン（タイマーのダブルタップ）が使えなくなる
      if (!g.inGame && [P.ONLINE_ROLE, P.ONLINE_NIGHT, P.ONLINE_MORNING, P.ONLINE_DAY, P.ONLINE_VOTE, P.ONLINE_RESULT].includes(g.phase) && (g.players || []).some((q) => q.isCpu)) { g.inGame = true; try { saveLocalSnap(); } catch (e) {} rerender(); }
      if (g.inGame && (!p || p.destroyed) && net.code && net.selfSeat) reviveHost(makeSnapshot(), net.gen, 0);   // 隠れている間に接続が消えていたら、同じコードでホストを立て直す（試合はそのまま）
    }
    resumeFromHide();   // 接続のつなぎ直しを始めたうえで、止めていた時計を動かす
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") onHidden(); else onShown(); });
  document.addEventListener("freeze", onHidden);    // ブラウザがページを凍結したとき（hidden を取りこぼしても時計を止める）
  document.addEventListener("resume", onShown);     // 凍結から戻ったとき
  window.addEventListener("pageshow", (e) => { if (e && e.persisted) onShown(); });   // 戻る/進むキャッシュから復帰したとき
  setTimeout(() => { net.checkLocalHost(); try { if (G().phase === PH().TITLE) rerender(); } catch (e) {} }, 0);   // 開き直したとき、前回のルームがあればタイトルに「再開」を出す

  ONW.net = net;
})(window.ONW);
