/**
 * ui.js
 * ------------------------------------------------------------
 * #app の中身を描画する層。
 * 「今の状態(ONW.game)を見て、画面のHTMLを作る」ことだけをする。
 * ボタンなどのイベントは ONW.main 側のハンドラを呼び出すだけにして、
 * ゲーム進行のロジックはこのファイルに書かないようにしている。
 * ------------------------------------------------------------
 */
window.ONW = window.ONW || {};

(function (ONW) {

  const ui = {};
  const esc = (s) => ONW.utils.esc(s);
  /** 煙幕の名前隠し（詳細設定がON）: 隠れている席の名前は「？？？」にする（「選択中: 〇〇」などの文章用。js/stage.js の nameHidden） */
  const nmv = (id, name) => (ONW.stage && ONW.stage.nameHidden && ONW.stage.nameHidden(id) ? "？？？" : name);
  const $app = () => document.getElementById("app");

  // ---- 配信用文字サイズ（試験版、作者指示 2026-12-31）: デバッグモードをONにできる人だけONにでき、デフォルトOFF。
  //      オンオフはロビーで自分の名前を押したメニューの「プロフィールを見る」の下。端末に保存し、開き直しても残る。
  //      ONの間は body.stream-text で、チャット・カード下の名前・ボタン・入力欄を大きくし、CO状況を詰めてチャットを広くする（css/style.css 末尾）
  const STREAM_KEY = "onw.streamText.v1";
  const streamStored = () => { try { return localStorage.getItem(STREAM_KEY) === "1"; } catch (e) { return false; } };
  const streamAllowed = () => !!(ONW.debug && ONW.debug.allowed && ONW.debug.allowed());
  ui.streamTextOn = () => !!(streamStored() && streamAllowed());
  ui.applyStreamText = function () { const on = ui.streamTextOn(); if (document.body) document.body.classList.toggle("stream-text", on); return on; };
  ui.toggleStreamText = function () {
    if (!streamAllowed()) return;
    try { localStorage.setItem(STREAM_KEY, streamStored() ? "0" : "1"); } catch (e) {}
    ui.applyStreamText();
    ui.refreshPlayerMenu();
    ui.fitBoard();
  };

  // ---- ルームコードの伏せ字（＊＊＊＊）: 米印の部分を3連タップするとコードが表示され、もう一度3連タップすると伏せ直す（作者指示 2026-12-18）。
  //      対象はロビーの部屋コードと、タイトル画面の再入室・前回ルーム再開のコード。表示したまま再描画されても表示は保ち、
  //      試合が始まるなどタイトル・ロビー以外へ移ったら伏せ直す（配信などで見えないようにするのが伏せ字の目的のため）。
  //      1〜2回目のタップでは何も起きない（見た目も変えない）。タップの間隔が空いたら数え直す。
  let roomCodeTapKey = "", roomCodeTapN = 0, roomCodeTapAt = 0, roomCodeShownKey = "";
  const roomCodeOf = (kind) => {
    const net = ONW.net || {};
    if (kind === "rejoin") return String((net.rejoinInfo && net.rejoinInfo.code) || "");
    if (kind === "host") return String((net.hostResume && net.hostResume.code) || "");
    return String(net.code || "");
  };
  const roomCodeHtml = (kind, cls) => {
    const code = roomCodeOf(kind), shown = !!code && roomCodeShownKey === kind + ":" + code;
    return `<span class="${cls ? cls + " " : ""}room-code-mask${shown ? " is-shown" : ""}" data-room-code="${kind}" role="button" tabindex="0" aria-label="ルームコード" onclick="ONW.ui.tapRoomCode(this,'${kind}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();ONW.ui.tapRoomCode(this,'${kind}')}">${shown ? esc(code) : "＊＊＊＊"}</span>`;
  };
  ui.tapRoomCode = function tapRoomCode(el, kind) {
    const code = roomCodeOf(kind);
    if (!code) return;
    const key = kind + ":" + code, now = Date.now();
    if (roomCodeTapKey !== key || now - roomCodeTapAt > 800) roomCodeTapN = 0;
    roomCodeTapKey = key; roomCodeTapAt = now; roomCodeTapN++;
    if (roomCodeTapN < 3) return;
    roomCodeTapN = 0;
    roomCodeShownKey = roomCodeShownKey === key ? "" : key;
    const shown = roomCodeShownKey === key;
    document.querySelectorAll("[data-room-code]").forEach((n) => {
      if (n.getAttribute("data-room-code") !== kind) return;
      n.textContent = shown ? code : "＊＊＊＊";
      n.classList.toggle("is-shown", shown);
    });
  };

  const PHASE_LABEL = {
    title: "",
    lobby: "ルーム待機",
    online_role: "配役確認",
    online_night: "夜時間",
    online_morning: "朝時間",
    online_spectate: "観戦中",
    online_day: "昼時間（議論）",
    online_vote: "夕方（投票時間）",
    online_result: "結果発表",
    setup: "設定",
    reveal: "配役確認",
    night: "夜時間",
    day: "昼時間",
    vote: "投票時間",
    result: "結果発表",
  };

  /** 朝と昼の間（朝の能力のあとの待機）は「待機時間」と表示する */
  const phaseName = (g) => (g.phase === ONW.PHASE.ONLINE_MORNING && g.settling ? "待機時間" : PHASE_LABEL[g.phase] ?? "―");

  ui.render = function render(game) {
    ui.applyStreamText();   // 配信用文字サイズ: ログイン状態が後から確定しても反映されるよう、描画のたびに合わせる
    if (game.phase !== ONW.PHASE.TITLE && game.phase !== ONW.PHASE.LOBBY) { roomCodeShownKey = ""; roomCodeTapN = 0; }   // ルームコードの表示はタイトル・ロビーの間だけ（試合が始まったら伏せ直す）
    if (game.phase !== ONW.PHASE.ONLINE_DAY) ui.closeChat();   // 投票が始まったらチャットは強制的に閉じる（作者要望 2026-11-26）
    if (game.phase !== ONW.PHASE.ONLINE_DAY) ui.closeInfo();   // 昼以外では情報確認を閉じる   // 昼・投票以外ではチャットの拡大を閉じる
    if (game.phase !== ONW.PHASE.LOBBY) game.viewResult = false;   // ルームに戻ったあとの「前回の結果を見る」は、ロビーにいる間だけ
    const reviewing = ui.isResultReview(game);
    if (game.phase !== ONW.PHASE.ONLINE_RESULT && !reviewing) { ui.closeResultChat(); ui.closeResultInfo(); }
    if (game.phase !== ONW.PHASE.LOBBY) { ui.closePlayerMenu(); ui.closeRoleMenu(); ui.closeAddonMenu(); } else { ui.refreshPlayerMenu(); ui.refreshRoleMenu(); ui.refreshRoleSet(); ui.refreshRoleGroup(); ui.refreshAddonMenu(); }   // ロビーの名前メニュー / 役職設定の詳細設定メニュー / アドオン設定の階層メニュー
    document.body.classList.toggle("is-title", game.phase === ONW.PHASE.TITLE);
    { const dk = game.phase === ONW.PHASE.ONLINE_VOTE && !!game.dukeIds;   // 魔界公爵追放会議: 全員の画面の背景が暗い赤紫になり、開始の帯が出る
      document.body.classList.toggle("duke-meeting", dk);
      if (dk && !ui._dukeShown) { ui._dukeShown = true; const b = document.createElement("div"); b.className = "dk-banner"; b.innerHTML = "<span>魔界公爵追放会議</span><small>魔界公爵だと思う人に投票してください</small>"; document.body.appendChild(b); setTimeout(() => b.remove(), 2600); }
      if (!dk) ui._dukeShown = false; }
    document.getElementById("phase-label").textContent = phaseName(game);
    if (ONW.news && ONW.news.syncBanner) ONW.news.syncBanner(game);   // お知らせバナー（ヘッダー）: タイトル画面とロビーのときだけ「ルーム待機」の横に出す
    document.getElementById("day-clock").classList.remove("ph-off");
    document.getElementById("day-clock").textContent =
      game.phase === "day" && !game.votePhaseStarted
        ? ONW.utils.formatClock(game.discussionSecondsLeft ?? 0)
        : "――";

    if (game.gameMode === "ww" && game.inGame && ONW.wwUi && (game.wwView || game.wwState)) {   // 人狼モード: 専用画面（js/ww/ui_werewolf.js）。ONWの盤面・COドックは使わない
      const draftEl = document.getElementById("chat-in");
      const hadFocus = !!draftEl && document.activeElement === draftEl;
      if (draftEl) chatDraft = draftEl.value;   // 下書きは大きいチャットと共有の1つ（人狼モードも同じ置き場）
      const htmlW = ONW.wwUi.html(game);
      if (ui._lastHtml !== htmlW) $app().innerHTML = htmlW;
      ui._lastHtml = htmlW; ui._lastPhase = game.phase;
      document.body.classList.toggle("chat-mode", true);
      document.body.classList.toggle("menu-fit", false);
      document.body.classList.toggle("deal-fit", false);
      { const ni = document.getElementById("chat-in"); if (ni) { if (ni.value !== chatDraft) ni.value = chatDraft; if (hadFocus) ni.focus({ preventScroll: true }); } }
      ui.updateTimer();
      ui.updateSkip(game);
      ui.updateChat();
      if (ONW.sound) ONW.sound.syncBgm(game);
      return;
    }

    const renderer = {
      [ONW.PHASE.TITLE]: ui.renderTitle,
      [ONW.PHASE.LOBBY]: reviewing ? ui.renderResultReview : ui.renderLobby,
      [ONW.PHASE.ONLINE_ROLE]: ui.renderOnlineRole,
      [ONW.PHASE.ONLINE_NIGHT]: ui.renderOnlineNight,
      [ONW.PHASE.ONLINE_MORNING]: ui.renderOnlineMorning,
      [ONW.PHASE.ONLINE_SPECTATE]: ui.renderSpectate,
      [ONW.PHASE.ONLINE_DAY]: ui.renderOnlineDay,
      [ONW.PHASE.ONLINE_VOTE]: ui.renderOnlineVote,
      [ONW.PHASE.ONLINE_RESULT]: ui.renderOnlineResult,
      [ONW.PHASE.SETUP]: ui.renderSetup,
      [ONW.PHASE.REVEAL]: ui.renderReveal,
      [ONW.PHASE.NIGHT]: ui.renderNight,
      [ONW.PHASE.DAY]: game.votePhaseStarted ? ui.renderVote : ui.renderDay,
      [ONW.PHASE.RESULT]: ui.renderResult,
    }[game.phase];

    const P = ONW.PHASE;
    const hostWatching = game.hostSpec && game.inGame && ONW.net.isHost && [P.ONLINE_ROLE, P.ONLINE_NIGHT, P.ONLINE_MORNING, P.ONLINE_DAY, P.ONLINE_VOTE].includes(game.phase);
    const specDeal = ui.isSpecDeal(game);   // 観戦者・観戦ホストにも配布の演出を見せる
    let html = specDeal ? ui.renderSpecDeal(game) : hostWatching ? ui.renderHostSpectate(game) : renderer ? renderer(game) : "<p>未知のフェーズです。</p>";
    if (!specDeal && (hostWatching || [P.ONLINE_DAY, P.ONLINE_VOTE, P.ONLINE_SPECTATE].includes(game.phase))) {
      const coBtn = (!hostWatching && game.phase === P.ONLINE_DAY)
        ? `<div id="co-panel"></div><div class="co-bar"><button class="btn" onclick="ONW.ui.openInfo()">情報確認</button> <button class="btn" onclick="ONW.co.open()"${game.muzzled || game.isDead ? " disabled" : ""}>${game.muzzled ? "🤐 COボタン" : "COボタン"}</button> <button id="ab-day-btn" class="btn${ui.abilityHl(game).day ? ' btn--hl' : ''}" onclick="ONW.ui.useAbility('day')">昼能力</button> <button id="ab-night-btn" class="btn${ui.abilityHl(game).night ? ' btn--hl' : ''}" onclick="ONW.ui.useAbility('night')">夜能力</button></div>`
        : (!hostWatching && game.phase === P.ONLINE_VOTE && game.libraAgain && !game.isDead && !game.isSpectator)
        ? `<div class="co-bar"><button id="ab-day-btn" class="btn btn--hl" onclick="ONW.ui.useAbility('day')">昼能力</button></div>` : "";   // カルメン天秤: 投票中にもう一度選び直せる本人だけ
      html += `<div class="co-dock">${coBtn}<div id="co-board" class="co-board"></div></div>`;
    }
    // 議論・投票・観戦中は画面を縦に固定し、チャット本文だけをスクロールさせる
    document.body.classList.toggle("chat-mode", !specDeal && !!(hostWatching || [P.ONLINE_DAY, P.ONLINE_VOTE, P.ONLINE_SPECTATE].includes(game.phase)));
    // 役職配布の演出のあいだは、画面にぴったり収める（高さを固定・フッターを隠す。大きさは ui.fitDeal が測って縮める）
    document.body.classList.toggle("deal-fit", game.phase === ONW.PHASE.ONLINE_ROLE || specDeal);
    // タイトル・ロビーも画面にぴったり収める（高さを固定。収まらないときは ui.fitMenu が、小さくする → それでも足りなければ縮める）
    document.body.classList.toggle("menu-fit", !specDeal && (game.phase === ONW.PHASE.TITLE || (game.phase === ONW.PHASE.LOBBY && !reviewing)));
    // 設定の＋／−などで再描画しても、画面のスクロール位置がずれないようにする（同じ画面の再描画のときだけ）
    const keepY = ui._lastPhase === game.phase ? (window.scrollY || 0) : 0;
    const mp = document.querySelector(".settings-panel--modal"), keepM = mp ? mp.scrollTop : 0;   // 設定ウィンドウの中のスクロール位置も保つ
    // 結果発表: 中身が前回と全く同じなら作り直さない（通信などで再描画が走っても、画面・カードがちらつかない）
    const sameResult = game.phase === P.ONLINE_RESULT && !specDeal && ui._lastPhase === game.phase && ui._lastHtml === html && !!$app().firstElementChild;
    document.body.classList.toggle("res-compact", game.phase === P.ONLINE_RESULT || reviewing);   // 結果発表のあいだもヘッダーを小さいまま（ヘッダーの高さが変わってカードがジャンプしない）
    // ロビーチャットの入力途中は、再描画で消えないように下書きとフォーカスを保つ
    const lcIn = game.phase === ONW.PHASE.LOBBY ? document.getElementById("lobby-chat-in") : null;
    const lcDraft = lcIn ? lcIn.value : null, lcFocus = !!lcIn && document.activeElement === lcIn;
    // 通常チャット欄(#chat-in)も同じく、作り直しの前に下書き（共有の置き場）とフォーカスを拾う
    const ciIn = document.getElementById("chat-in");
    const ciFocus = !!ciIn && document.activeElement === ciIn;
    if (ciIn) chatDraft = ciIn.value;
    // 通常チャット欄は作り直される前に、遡り読みの状態（張り付きか・スクロール位置）を引き継ぐ（新着のたびの再描画で最新へ戻されないように）
    const oldChatLog = !sameResult ? document.getElementById("chat-log") : null;
    if (oldChatLog) chatLogView = { stick: oldChatLog._stickBottom !== undefined ? oldChatLog._stickBottom : chatNearBottom(oldChatLog), top: oldChatLog.scrollTop, count: oldChatLog._count || 0, countInit: !!oldChatLog._countInit, unseen: oldChatLog._unseen || 0 };
    if (!sameResult) $app().innerHTML = html;
    ui._lastHtml = html;
    if (lcDraft !== null) { const ni = document.getElementById("lobby-chat-in"); if (ni) { ni.value = lcDraft; if (lcFocus) ni.focus(); } }
    { const ni = document.getElementById("chat-in"); if (ni && ni.value !== chatDraft) ni.value = chatDraft; if (ni && ciFocus) ni.focus({ preventScroll: true }); }   // フェーズ移動で入力欄が新しく出たときも、共有の下書きを引き継ぐ
    if (game.phase === ONW.PHASE.LOBBY) { ui.syncLobbyChatOverlay(); ui.syncInviteOverlay(); ui.updateLobbyChat(); ui.updateLobbyTyping(); ui.fitLobbyScroll(true); }
    else { ui.closeLobbyChatOverlay(); ui.closeInviteOverlay(); }
    if (keepY && !sameResult) window.scrollTo(0, keepY);
    if (keepM) { const np = document.querySelector(".settings-panel--modal"); if (np) np.scrollTop = keepM; }
    ui._lastPhase = game.phase;
    if (game.phase === ONW.PHASE.ONLINE_ROLE || ui.isSpecDeal(game)) ui.setupDeal();
    ui.fitMenu();
    // ロビーのリストの本調整（画面への合わせ込み）は fitMenu の後でのみ行う。
    // fitMenu より先に合わせ込むと、フッター・ヘッダーが縮む前＋箱がCSS既定値のままの過渡状態で
    // はみ出しを誤認して箱を潰しすぎ、fitMenu も潰れた箱で測るため zoom を選ばず、「物理的には
    // 収まるのにスクロールしないと全員見えない」状態になる（作者報告 2026-12-10）。
    // render の前段では土台の高さだけを決めてある（fitLobbyScroll(true)）ので、fitMenu は正しい箱高で測れる
    if (game.phase === ONW.PHASE.LOBBY) ui.fitLobbyScroll();
    // 描画の最中はヘッダー等の寸法がまだ落ち着かず、上の合わせ込みが数pxずれることがあるため、
    // ロビーのときだけ次フレームでもう一度だけ合わせ直す（fitTable の再計算と同じ合体ガード方式）。
    // ただし二重 rAF だと1回目の描画が画面に出てから大きさが変わり、ボタン押下のたびに
    // 画面が切り替わる感じになる（作者報告 2026-12-20）。rAF は描画前に走るので1回だけにする
    if (game.phase === ONW.PHASE.LOBBY && window.requestAnimationFrame && !ui._lobbyRefitRaf) {
      ui._lobbyRefitRaf = requestAnimationFrame(() => {
        ui._lobbyRefitRaf = 0;
        if (ONW.game && ONW.game.phase === ONW.PHASE.LOBBY) { ui.fitLobbyScroll(true); ui.fitMenu(); ui.fitLobbyScroll(); }
      });
    }
    if (ONW.accountUi && ONW.accountUi.updateFixed) ONW.accountUi.updateFixed();
    ui.updateBoard();
    ui.updateSpecInfo();
    ui.updateTimer();
    ui.updateSkip(game);
    ui.updateChat();
    if (ONW.co) ONW.co.render();
    if (ONW.stage) ONW.stage.sync(game);   // 山札・墓地・各自のカード（再描画しても作り直さない）
    ui.fitTable();   // 縦向きの小さい画面: カードのテーブルを、操作パネルがスクロールなしで収まる大きさに縮める
    if (ONW.sound) ONW.sound.syncBgm(game);   // BGM: フェーズ・状態に合わせて切り替える（音が出なくても進行には影響しない）
  };

  // ---------------------------------------------------------
  // タイトル画面
  // ---------------------------------------------------------
  ui.renderTitle = function renderTitle(game) {
    const d = game.draft || {};
    const esc = (v) => String(v || "").replace(/"/g, "&quot;");
    const err = game.error ? `<p class="lede" style="color:var(--blood);text-align:center;">${game.error}</p>` : "";
    const step = game.titleStep || "menu";
    let saved = ""; try { saved = localStorage.getItem("onw.playerName.v1") || ""; } catch (e) {}   // 前回入力した名前
    const guest = !!(ONW.account && ONW.account.isGuestMode && ONW.account.isGuestMode());
    // 名前の保存先（作者決定 2026-12-20）: ゲストモードON時は端末のゲスト用名前、OFF時はアカウントの表示名が初期値。未ログイン時だけ端末の保存名を使う
    const acctName = ONW.account && ONW.account.displayName;
    const nm = guest ? (ONW.account.guestPlayerName ? ONW.account.guestPlayerName() : "") : (acctName || d.name || saved || "");
    const guestNote = guest ? `<p class="acct-guest-note">ゲストモード中</p>` : "";
    if (ONW.accountUi && ONW.accountUi.STEPS.includes(step)) return ONW.accountUi.render(step);
    if (step === "create") return `
      <section class="panel title-menu">
        ${err}${guestNote}
        <div class="field-row"><label>あなたの名前</label>
          <input id="in-name" class="onw-input" maxlength="12" value="${esc(nm)}" onkeydown="if(event.key==='Enter')ONW.main.createRoom()"></div>
        <div class="title-btns">
          <button class="btn btn--primary btn--wide" onclick="ONW.main.createRoom()">ルーム作成</button>
          <button class="btn btn--wide" onclick="ONW.main.titleBack()">戻る</button>
        </div>
      </section>`;
    if (step === "join") return `
      <section class="panel title-menu">
        ${err}${guestNote}
        <div class="field-row"><label>あなたの名前</label>
          <input id="in-name" class="onw-input" maxlength="12" value="${esc(nm)}"></div>
        <div class="field-row"><label>部屋コード</label>
          <input id="in-code" class="onw-input" maxlength="4" style="text-transform:uppercase;" value="${esc(d.code)}" onkeydown="if(event.key==='Enter')ONW.main.joinRoom()"></div>
        <div class="title-btns">
          <button class="btn btn--primary btn--wide" onclick="ONW.main.joinRoom()">ルーム参加</button>
          <button class="btn btn--wide" onclick="ONW.main.titleBack()">戻る</button>
        </div>
      </section>`;
    const ri = ONW.net && ONW.net.rejoinInfo;
    const hr = ONW.net && ONW.net.hostResume;
    // 自分がホストだった部屋は、再入室（参加者として入ってロビーになる）よりホスト復元（試合へ戻る）を優先する
    const rejoinBox = ri ? `<div class="rejoin-box"><p class="lede">参加中のルームがあります（コード ${roomCodeHtml("rejoin")}）</p><button class="btn btn--primary btn--wide" onclick="ONW.main.rejoin()">ルームに戻る</button></div>` : "";
    const hostBox = hr && !ri && !(ONW.net && ONW.net.rejoinCandidate) ? `<div class="rejoin-box"><p class="lede">前回のルームを再開できます（コード ${roomCodeHtml("host")}）。CPU・固定役・進行を引き継ぎます。</p><button class="btn btn--primary btn--wide" onclick="ONW.main.resumeHost()">前回のルームを再開</button></div>` : "";
    return `
      ${ONW.accountUi ? ONW.accountUi.bar() : ""}
      <section class="panel title-menu">
        ${err}
        ${rejoinBox}${hostBox}
        <div class="title-btns">
          <button class="btn btn--primary btn--wide" onclick="ONW.main.titleStep('create')">ルーム作成</button>
          <button class="btn btn--primary btn--wide" onclick="ONW.main.titleStep('join')">ルーム参加</button>
        </div>
      </section>
      ${ONW.accountUi ? ONW.accountUi.guestToggle() : ""}`;
  };

  /** スタートゲートの「ゲームを始める」: ゲートを閉じてタイトル画面へ進む。
   *  このタップ自体がサウンドの自動再生ロック解除も兼ねる（js/sound.js が window の pointerdown/click で unlock し、
   *  保留していたタイトルBGMを流し始める）。ゲートは #app の外の静的要素なので、閉じたら二度と出ない */
  ui.enterGame = function enterGame() {
    const g = document.getElementById("start-gate");
    if (!g || g.classList.contains("gate-done")) return;
    g.classList.add("gate-done");
    setTimeout(() => { if (g.parentNode) g.parentNode.removeChild(g); }, 450);
  };

  /** クレジット（タイトル画面のフッター、「オンライン対応」の上にある「クレジット」から開く。背景タップでも閉じる） */
  ui.openCredits = function openCredits() {
    if (document.getElementById("credits-overlay")) return;
    const wrap = document.createElement("div");
    wrap.id = "credits-overlay";
    wrap.className = "credits-overlay";
    wrap.innerHTML = `
      <div class="credits-box">
        <div class="credits-head"><span>クレジット</span><button type="button" class="btn" onclick="ONW.ui.closeCredits()">閉じる</button></div>
        <h3>制作</h3>
        <p>KuRoHa</p>
        <p>AI:Codex(ChatGPT) ClaudeCode Muse</p>
        <h3>役職提案</h3>
        <p>KuRoHa グレ ダイ しらす 狐餅 狐娃</p>
        <h3>参考</h3>
        <p>人狼ゲーム役職 など</p>
        <p class="credits-music">音楽：魔王魂 <a href="https://maou.audio/" target="_blank" rel="noopener">https://maou.audio/</a></p>
      </div>`;
    wrap.addEventListener("click", (e) => { if (e.target === wrap) ui.closeCredits(); });
    document.body.appendChild(wrap);
  };
  ui.closeCredits = function closeCredits() {
    const w = document.getElementById("credits-overlay");
    if (w && w.parentNode) w.parentNode.removeChild(w);
  };

  /** 画面左上の□: 全画面の切り替え（非対応ブラウザではヘッダー等を隠す擬似全画面） */
  ui.toggleFullscreen = function () {
    const de = document.documentElement;
    const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
    try {
      if (!isFs && (de.requestFullscreen || de.webkitRequestFullscreen)) {
        const r = (de.requestFullscreen || de.webkitRequestFullscreen).call(de);
        if (r && r.catch) r.catch(() => document.body.classList.toggle("pseudo-fs"));
        return;
      }
      if (isFs) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
    } catch (e) { /* 擬似全画面へ */ }
    document.body.classList.toggle("pseudo-fs");
  };

  /** 模倣の人狼のカードの下に出す、模倣先の枠（2of9）。role が模倣の人狼で、模倣先が決まっているときだけ */
  /** 配役発表などのカード(.dl-face)の役職名: 7文字以上の役職は、指定の場所で改行する（stage.js の NAME_BREAKS。各行は中央揃え）。それ以外は今までどおり */
  /** 配布カードの役職名（改行表を通す。最長行が5文字以上の改行名は、カードの幅に収まるよう小さくする: nb-s5 / nb-s6） */
  ui.nameBr = (name) => {
    const h = ONW.stage && ONW.stage.breakHtml ? ONW.stage.breakHtml(name) : esc(name);
    const n = Math.max(...h.split("<br>").map((x) => Array.from(x).length));
    // 改行表にない名前でも、5文字以上は折り返さず1行に収める（5文字=nb-s5 / 6文字以上=nb-s6。4文字以下は今までどおり）
    return h.includes("<br>") || n >= 5 ? `<span class="nb${n >= 5 ? ` nb-s${n > 5 ? 6 : 5}` : ""}">${h}</span>` : h;
  };
  ui.mimicTag = (role, target) => {   // 模倣の人狼: 模倣先の役職名 / 開拓者: 運命の名前（"fate:destruction" → 壊滅）を、カードの名前の下に枠で出す
    const fate = role === "trailblazer" && ONW.trailblazer.isView(target), nm = fate ? ONW.trailblazer.viewName(target) : role === "mimic_wolf" && target && ONW.ROLE_INFO[target] ? ONW.ROLE_INFO[target].name : "";
    return nm ? `<span class="tb-mimic dl-mimic${fate ? " tb-fate" : ""}">${ONW.stage && ONW.stage.breakHtml ? ONW.stage.breakHtml(nm) : esc(nm)}</span>` : "";
  };
  ui.personaMask = (role, mask, style) => {   // ペルソナ: 仮面をかぶる役職名が書かれた仮面が、ペルソナの役職名のところに被る（作者メモ）。style は animation-delay の指定（配布演出のタイミング）
    if (role !== "persona" || !mask || !ONW.ROLE_INFO[mask]) return "";
    return `<span class="dl-mask" style="${style || ""}">${(ONW.persona && ONW.persona.MASK_ART) || ""}<b class="mask-t-${ONW.ROLE_INFO[mask].team || "third"}" style="font-size:${ONW.persona && ONW.persona.maskNameScale ? ONW.persona.maskNameScale(ONW.ROLE_INFO[mask].name) : 1}em">${esc(ONW.ROLE_INFO[mask].name)}</b></span>`;
  };
  ui.toggleGroup = function (key) { const g = ONW.game; g.roleOpen = { ...(g.roleOpen || {}), [key]: !(g.roleOpen || {})[key] }; ONW.ui.render(g); };
  ui.toggleInvite = function (force) {
    const g = ONW.game;
    g.invOpen = typeof force === "boolean" ? force : !g.invOpen;
    ui.syncInviteOverlay();
    if (g.invOpen && ONW.friends) ONW.friends.reload();
  };
  ui.closeInviteOverlay = function () { const w = document.getElementById("invite-overlay"); if (w) w.remove(); };
  /** フレンド招待はロビーに下から出るシートで重ねて開く。ロビー本体を再描画しないので、開閉で画面がずれない */
  ui.syncInviteOverlay = function () {
    const g = ONW.game, can = !!(g && g.phase === ONW.PHASE.LOBBY && g.invOpen && ONW.net && ONW.net.code && ONW.account && ONW.account.activeUser && ONW.account.activeUser());
    if (!can) { ui.closeInviteOverlay(); return; }
    if (document.getElementById("invite-overlay")) { ui.fitInvite(); if (ONW.friends && ONW.friends.refreshInviteIfRoomChanged) ONW.friends.refreshInviteIfRoomChanged(); return; }
    const w = document.createElement("div");
    w.id = "invite-overlay";
    w.onclick = (e) => { if (e.target === w) ui.toggleInvite(false); };
    if (ONW.friends && ONW.friends.resetInviteView) ONW.friends.resetInviteView();
    w.innerHTML = `<div class="invite-card" role="dialog" aria-modal="true" aria-label="フレンドを招待">
      <div class="lobby-chat-head invite-head"><span id="inv-title">フレンドを招待（オンライン${ONW.friends ? ONW.friends.inviteOnlineCount() : 0}人）</span><button class="invite-x" aria-label="閉じる" onclick="ONW.ui.toggleInvite(false)">×</button></div>
      <div class="invite-tools">
        <input id="inv-search" class="onw-input invite-search" type="search" placeholder="名前で検索" autocomplete="off" oninput="ONW.friends.setInviteQuery(this.value)">
        <button id="inv-all" class="btn invite-all" onclick="ONW.friends.inviteOnlineAll()"${ONW.friends && ONW.friends.inviteAllTargets() ? "" : " disabled"}>オンライン全員</button>
      </div>
      <div id="inv-list">${ONW.friends ? ONW.friends.inviteListHtml() : ""}</div>
      <p id="inv-msg" class="acct-msg inv-msg" aria-live="polite"></p>
    </div>`;
    document.body.appendChild(w);
    ui.fitInvite();
  };
  ui.fitInvite = function () {
    const w = document.getElementById("invite-overlay"), vv = window.visualViewport;
    if (!w || !vv) return;
    w.style.top = vv.offsetTop + "px"; w.style.height = vv.height + "px"; w.style.bottom = "auto";
  };
  ui.toggleSettings = function () { ui.closeRoleMenu(); ui.closeAddonMenu(); ONW.game.showSettings = !ONW.game.showSettings; ONW.game.setPage = null; ONW.game.roleSetPage = null; ONW.ui.render(ONW.game); };
  /** ルーム設定: タブ一覧 → そのページだけ表示 → 左上の戻るで一覧へ（page=null で一覧） */
  ui.setPage = function (page) {
    ONW.game.setPage = page || null; ONW.game.roleSetPage = null; ONW.ui.render(ONW.game);
    const mp = document.querySelector(".settings-panel--modal"); if (mp) mp.scrollTop = 0;
  };
  /** 役職設定の中: 配役設定 / 詳細設定 / アサイン設定（sub=null で役職設定の入口へ） */
  ui.setRolePage = function (sub) {
    ONW.game.roleSetPage = sub || null; ONW.ui.render(ONW.game);
    const mp = document.querySelector(".settings-panel--modal"); if (mp) mp.scrollTop = 0;
  };
  /** 左上の「戻る」: 役職設定の中の配役設定・詳細設定・アサイン設定からは役職設定の入口へ、それ以外は設定の一覧へ */
  ui.setBack = function () {
    const g = ONW.game;
    if (g.setPage === "secRoles" && g.roleSetPage) ui.setRolePage(null); else ui.setPage(null);
  };

  /** 役職の一覧（配役設定・役職設定の詳細設定で共通）。並びは wiki 順（ONW.sortByRoleOrder = ONW.ROLE_ORDER） */
  function roleLists() {
    const village = ONW.sortByRoleOrder(["light_apostle", "villager", "seer", "robber", "relic_robber", "troublemaker", "insomniac", "mason", "merlin", "wolf_dreamer", "spy", "cosplayer", "wolf_marked", "fox_marked", "keymaster", "straw_doll", "cat_sidhe", "baker", "star", "newspaper", "chicken", "mayor", "visitor", "queen", "tough_guy", "dictator", "exchanger", "penguin", "watchdog", "sheriff", "cursed_one", "thief", "sense_seer", "princess", "libra", "fake_seer", "poet", "major", "finger_reader", "gambler", "priest", "fairy", "aa", "goranshin", "steve", "icarus", "election_manager", "moses", "yomi", "carmen", "knight", "trailblazer", "hokma", "bartender", "psychologist", "clone", "whimsical_seer", "medium", "apprentice_seer", "lookout", "agitator", "bell_miko", "donut_shop", "hayatochiri", "screw_gum", "hunter", "necromancer", "counselor", "ren", "trap_master"]);
    const wolfLike = ONW.sortByRoleOrder(["werewolf", "big_wolf", "lone_wolf", "white_wolf", "tofu_wolf", "forgetful_wolf", "assassin", "wolf_king", "mapo_wolf", "cat_pumpkin", "observer_wolf", "mind_wolf", "mimic_wolf", "eraser_wolf", "mirage_wolf", "silver_wolf", "command_wolf", "curse_wolf", "negi_wolf", "patch"]), madLike = ONW.sortByRoleOrder(["madman", "mad_seer", "cultist", "black_cat", "exposed_madman", "muzzle_madman", "rebel_madman", "mad_queen", "black_wolf_madman", "mad_mayor", "seal_madman", "mad_exchanger", "tenacious_madman", "jester_madman", "smoke_madman", "mad_priest", "rat_madman", "ox_madman", "tiger_madman", "rabbit_madman", "dragon_madman", "snake_madman", "horse_madman", "sheep_madman", "monkey_madman", "rooster_madman", "dog_madman", "boar_madman", "mad_agitator", "crazy_donut_shop"]), dark = ["dark_avatar"];
    const third = ONW.sortByRoleOrder(["silver_shadow", "tanner", "love_tanner", "god", "opportunist", "amanojaku", "freeter", "servant", "winner", "loser", "doppelganger", "schrodinger_cat", "executioner", "gremlin", "pure_lover", "evil_woman", "cupid", "heartbreaker", "shuffler", "bounty_hunter", "fox", "fanatic", "balancer", "avenger", "prankster", "jester_bomber", "detective", "demon_duke", "martyr", "predictor", "reverser", "lawyer", "watcher", "vanity", "beggar", "magical_girl", "matthias", "chesed", "yokai_tanuki", "nanoka", "agent", "elfrinde", "hotaru", "mercenary", "thread_spinner", "magician", "wagerer", "persona", "multi_personality", "odd_one", "even_one", "jester_ghost", "telepathist", "copylist", "detective_ghost"]);   // 娘ちゃん(daughter)と なのかの形態3種・サム(sam)は内部専用役職なので配役設定の一覧には出さない
    const lists = { village, wolfLike, madLike, dark, third };
    // アドオンのベータ役職（js/addons.js）: OFFのものは一覧に出さない。ONで、まだ上の固定の一覧に無いものは、陣営の欄の末尾に足す（wiki順に並べ直す）
    if (ONW.addons) {
      const g = ONW.game;
      Object.keys(lists).forEach((k) => { lists[k] = lists[k].filter((r) => ONW.addons.roleEnabled(g, r)); });
      ONW.addons.betaRoles().forEach((r) => {
        if (!ONW.addons.roleEnabled(g, r) || ONW.addons.betaGroupOf(r) === "dup" || Object.values(lists).some((l) => l.includes(r))) return;   // 重複役職（記憶喪失等）は配役の枚数を持たないので一覧に入れない（設定は重複役職グループ）
        const info = ONW.ROLE_INFO[r] || {};
        const key = info.team === ONW.TEAM.WOLF ? ((ONW.MAD_KIND || []).includes(r) ? "madLike" : "wolfLike") : info.team === ONW.TEAM.THIRD ? "third" : "village";
        lists[key] = ONW.sortByRoleOrder([...lists[key], r]);
      });
    }
    return lists;
  }

  // ---- 役職設定 > 詳細設定: 役職ごとの設定 ----
  // 役職を押すと、画面をずらさず上に重なるメニュー（#rs-overlay。ロビーの名前メニュー #pm-overlay と同じ方式）で、その役職の設定が出る。
  // 設定のある役職は下の ROLE_SETTINGS に足す（関数が (game, isHost) を受け取って中身のHTMLを返す）。
  const stepRow = (isHost, label, value, minus, plus) => `
      <div class="field-row"><label>${label}</label>
        ${isHost ? `<div class="stepper"><button onclick="${minus}">−</button><span>${value}</span><button onclick="${plus}">＋</button></div>` : `<span>${value}</span>`}
      </div>`;
  const setRow = (isHost, game, label, key, dflt) => stepRow(isHost, label, game[key] ?? dflt, `ONW.net.changeSetting('${key}',-1)`, `ONW.net.changeSetting('${key}',1)`);
  // 変化先の有無設定の検索（役職名の部分一致。入力中はチップの表示だけ切り替えるので、日本語入力の途中でも切れない）
  let tfQuery = "";
  const tfSearchHtml = () => `<input class="onw-input rm-search tf-search" type="search" inputmode="search" enterkeyhint="search" autocomplete="off" placeholder="変化先の役職名で検索" value="${esc(tfQuery)}" oninput="ONW.ui.setTfSearch(this.value)" aria-label="変化先の役職名で検索"><p class="night-step__hint tf-none" hidden>「${esc(tfQuery.trim())}」に当てはまる変化先がありません。</p>`;
  const applyTfSearch = () => {
    const q = tfQuery.trim().toLowerCase();
    let shown = 0;
    document.querySelectorAll("#rs-overlay .tf-item").forEach((el) => {
      const hit = !q || (el.dataset.tfName || "").includes(q);
      el.style.display = hit ? "" : "none";
      if (hit) shown++;
    });
    const none = document.querySelector("#rs-overlay .tf-none");
    if (none) { none.hidden = !(q && shown === 0); none.textContent = `「${tfQuery.trim()}」に当てはまる変化先がありません。`; }
  };
  ui.setTfSearch = function (v) { tfQuery = String(v || ""); applyTfSearch(); };
  let tfHelpOpen = false;   // 変化候補一覧の詳しい説明（「？」で開く。作者指示 2026-12-29。説明文が画面を占めないよう畳んでおく）
  ui.toggleTfHelp = function () { tfHelpOpen = !tfHelpOpen; ui.refreshRoleMenu(); };
  /** 変化率の方式切替（新方式%／旧方式の重み）。設定値は方式ごとに別々に残る。compact = 変化候補一覧用（横並びで小さく、リセットは下に小さく） */
  const tfModeHtml = (game, isHost, compact) => {
    const mode = ONW.roles.tfMode(game);
    // 調整値は方式ごとに別々に残るので、今見ている方式が全部初期値でも、もう一方に調整が残っていることがある。
    // 内部と表示が食い違って見えないよう、方式ごとに調整件数をボタンへ出す（作者報告 2026-12-27）
    const newN = Object.keys(game.transformWeights || {}).length;
    const oldN = Object.keys(game.transformWeightsOld || {}).length;
    const btn = (m, label, n) => {
      const text = `<span class="tf-mode__main">${label}</span>${n ? `<span class="tf-mode__adj">調整${n}件</span>` : ""}`;
      return isHost
        ? `<button type="button" class="tf-mode__btn ${mode === m ? "is-on" : ""}" onclick="ONW.net.setTfWeightMode('${m}')" aria-pressed="${mode === m}">${text}</button>`
        : `<span class="tf-mode__btn ${mode === m ? "is-on" : ""}">${text}</span>`;
    };
    // 今の方式でも、ベータOFFの役職など一覧に出ていない候補の調整は見えないので、その件数も出す
    const curKeys = Object.keys((mode === "old" ? game.transformWeightsOld : game.transformWeights) || {});
    const hiddenN = curKeys.filter((k) => {
      const i = k.indexOf(":"), base = k.slice(0, i), target = k.slice(i + 1);
      return i < 0 || !(ONW.TRANSFORM_GROUPS[base] || []).includes(target) || (ONW.addons && !ONW.addons.roleEnabled(game, target));
    }).length;
    const note = hiddenN ? `<span class="tf-mode__note">表示されていない候補の調整${hiddenN}件</span>` : "";
    // 内部に残った旧方式の調整値も含め、新旧両方の確率調整をデフォルトに戻せる（作者指示 2026-12-27）。調整が無いときは出さない
    const reset = isHost && (newN > 0 || oldN > 0)
      ? `<button type="button" class="tf-mode__reset" onclick="ONW.net.resetTfWeights()">確率をデフォルトに戻す</button>` : "";
    return `<div class="tf-mode${compact ? " tf-mode--compact" : ""}" role="group" aria-label="変化率の方式"><span class="tf-mode__label">変化率</span>${btn("new", "新方式（%）", newN)}${btn("old", "旧方式（重み）", oldN)}${reset}${note}</div>`;
  };
  const tfShareText = (share) => {
    const pct = share * 100;
    return `${pct >= 10 ? pct.toFixed(1) : pct.toFixed(2)}%`;
  };
  /** 変化先のON/OFFのカード（変化役 b が変化できる役職 list）。2列グリッドで、役職名の行を押すとON/OFF、下の行が確率調整 */
  const tfChipsHtml = (game, isHost, b, list) => {
    const offList = game.transformOff || [];
    const weighted = ONW.roles.TF_WEIGHT_BASES.includes(b);   // 確率調整は光の使徒・闇の化身・銀色の影だけ（ラッキーブロックには付けない）
    const usable = (list || []).filter((t) => !ONW.addons || ONW.addons.roleEnabled(game, t));   // OFFのベータ役職は変化候補設定にも出さない（js/addons.js）
    return `<div class="tf-set__grid">${usable.map((t) => {
      const on = !offList.includes(`${b}:${t}`);
      const name = esc(ONW.roles.getInfo(t).name);
      const headInner = `<span class="tf-card__name">${name}</span><span class="tf-state ${on ? "tf-state--on" : "tf-state--off"}">${on ? "ON" : "OFF"}</span>`;
      const head = isHost ? `<button type="button" class="tf-card__head" onclick="ONW.net.toggleTarget('${b}','${t}')" aria-pressed="${on}">${headInner}</button>` : `<span class="tf-card__head">${headInner}</span>`;
      const tfName = esc(ONW.roles.getInfo(t).name.toLowerCase());
      if (!weighted) return `<div class="tf-card tf-item ${on ? "" : "tf-card--off"}" data-tf-name="${tfName}">${head}</div>`;
      const oldMode = ONW.roles.tfMode(game) === "old";
      const adj = oldMode ? ONW.roles.tfOldAdj(game, b, t) : ONW.roles.tfAdj(game, b, t);
      const val = oldMode
        ? `<span class="tf-adj__val ${adj !== 0 ? "is-adj" : ""}">${adj > 0 ? "+" : ""}${adj}<span class="tf-adj__pct">${on ? tfShareText(ONW.roles.tfOldShare(game, b, t)) : "0%"}</span></span>`   // 旧方式: 調整値と、ON候補全体での実際の割合
        : `<span class="tf-adj__val ${on && adj !== ONW.roles.TF_DEFAULT_ADJ ? "is-adj" : ""}">${on ? adj * 10 : 0}%</span>`;   // 新方式: その候補自身の当選確率（既定80%、最大100%）。OFFの候補は0%表示（候補一覧・ガイドと揃える。作者報告 2026-12-28）
      const lo = oldMode ? -9 : 0, hi = oldMode ? 9 : 10;
      const stepper = isHost
        ? `<div class="tf-adj"><button type="button" class="tf-adj__btn" ${adj <= lo ? "disabled" : ""} onclick="ONW.net.changeTfWeight('${b}','${t}',-1)" aria-label="${name}の${oldMode ? "重み" : "確率"}を下げる">−</button>${val}<button type="button" class="tf-adj__btn" ${adj >= hi ? "disabled" : ""} onclick="ONW.net.changeTfWeight('${b}','${t}',1)" aria-label="${name}の${oldMode ? "重み" : "確率"}を上げる">＋</button></div>`
        : `<div class="tf-adj tf-adj--ro">${val}</div>`;
      const mx = ONW.roles.tfMax(game, b, t);
      const mxVal = `<span class="tf-adj__val ${mx !== ONW.roles.tfDefaultMax(t) ? "is-adj" : ""}">x${mx === Infinity ? "∞" : mx}</span>`;   // 候補ごとの最大人数（既定x1、名探偵・双子・共有者はx2）
      const mxStepper = isHost
        ? `<div class="tf-adj"><button type="button" class="tf-adj__btn" ${mx <= 1 ? "disabled" : ""} onclick="ONW.net.changeTfMax('${b}','${t}',-1)" aria-label="${name}の最大人数を下げる">−</button>${mxVal}<button type="button" class="tf-adj__btn" ${mx === Infinity ? "disabled" : ""} onclick="ONW.net.changeTfMax('${b}','${t}',1)" aria-label="${name}の最大人数を上げる">＋</button></div>`
        : `<div class="tf-adj tf-adj--ro">${mxVal}</div>`;
      return `<div class="tf-card tf-item ${on ? "" : "tf-card--off"}" data-tf-name="${tfName}">${head}${stepper}${mxStepper}</div>`;
    }).join("")}</div>`;
  };
  const tfHintHtml = (game, isHost) => {
    const oldMode = ONW.roles.tfMode(game) === "old";
    const rate = oldMode
      ? "−／＋は出やすさの重みです（既定0、-9〜+9）。+1で2倍、+9で10倍、-1で半分、-9で10分の1になり、ONの候補全体で重み付き抽選します。調整値の横は、その候補が選ばれる実際の割合です。"
      : "−／＋は出る確率の調整です（既定80%、10%刻みで0〜100%）。候補ごとにその確率で判定し、当たった候補のうち確率が一番高いものの中から1つに変化します。100%の候補が複数あれば、必ずその中の1つになります。どれも当たらなかったときは、ONの候補から完全ランダムです。";
    return `${tfModeHtml(game, isHost)}<p class="night-step__hint">役職名を押すとON/OFFできます。OFFの役職には変化せず、COの候補にも出ません。全部OFFだとこの変化役は変化しません。<br>${rate}既定より上げた候補は、現世にすでにいる役職や直近4試合で出た役職でも候補に戻ります。「確率をデフォルトに戻す」で新方式・旧方式の調整を両方消せます（ON/OFFと最大人数はそのままです）。<br>x1はその候補の最大人数です（既定は1人まで。名探偵・双子・共有者は既定で2人までのx2）。盤面にいる人数で数えるので、配役に最初からいる分も含みます。x∞にすると上限がなくなります。x2以降は、出るときに2人出るのではなく、最大2人まで出るようにするという意味です。シナジーによって必ず2人出る可能性はあります。</p>`;
  };
  const hint = (t) => `<p class="night-step__hint">${t}</p>`;
  /** ON/OFFを切り替える1行（ホストはボタン・ほかの人は表示のみ）。key は net.toggleOpt が受け付ける設定名 */
  const onoffRow = (isHost, game, label, key, dflt) => { const on = dflt ? game[key] !== false : game[key] === true; return `<div class="field-row"><label>${label}</label>${isHost ? `<button class="btn" onclick="ONW.net.toggleOpt('${key}')">${on ? "ON" : "OFF"}</button>` : `<span>${on ? "ON" : "OFF"}</span>`}</div>`; };
  const SEER_GRAVE = (game, isHost, who, key) => setRow(isHost, game, "墓地を占える枚数", key, 2) + hint(`${who}が夜に確認できる墓地のカードの枚数です（墓地の枚数が上限。ほかの占い系の役職とは別の設定）。`);
  const ROLE_SETTINGS = {
    seer: (g, h) => SEER_GRAVE(g, h, "占い師", "seerGraveCount"),
    fake_seer: (g, h) => SEER_GRAVE(g, h, "偽占い師", "fakeSeerGraveCount"),
    mad_seer: (g, h) => SEER_GRAVE(g, h, "狂った占い師", "madSeerGraveCount"),
    mayor: (g, h) => setRow(h, g, "投票数", "mayorVoteCount", 2) + hint("メイヤーが昼の投票で持つ票数です（2〜10票）。最終盤面でメイヤーを持っている人の1票が、この票数ぶんとして数えられます。"),
    mad_mayor: (g, h) => setRow(h, g, "投票数", "madMayorVoteCount", 2) + hint("狂ったメイヤーが昼の投票で持つ票数です（2〜10票。メイヤーとは別の設定）。最終盤面で狂ったメイヤーを持っている人の1票が、この票数ぶんとして数えられます。"),
    smoke_madman: (g, h) => onoffRow(h, g, "能力対象のプレイヤー名も隠す", "smokeHideAbility") + hint("ON: 煙幕のあいだ、昼の能力対象（酔いが覚めたあとの夜能力・昼能力）のプレイヤー名が「？？？」になります。煙幕がもくもくしたあと、名前が「？？？」に変わって席がシャッフルされ、能力を選ぶたびにも席がランダムに入れ替わります。OFF（初期値）: 名前はそのまま見えます。") + onoffRow(h, g, "投票対象のプレイヤー名も隠す", "smokeHideVote") + hint("ON: 煙幕のあいだ、投票対象のプレイヤー名が「？？？」になります。投票の開始時にも席がシャッフルされ、昼のあいだとは別の並びになります。OFF（初期値）: 名前はそのまま見えます。能力対象とは別々に設定できます。"),
    light_apostle: (g, h) => `<h3 class="set-sub">変化先の有無</h3>${tfSearchHtml()}${tfHintHtml(g, h)}${tfChipsHtml(g, h, "light_apostle", ONW.TRANSFORM_GROUPS.light_apostle)}`,
    dark_avatar: (g, h) => { const L = roleLists(); return `<h3 class="set-sub">変化先の有無（人狼系）</h3>${tfSearchHtml()}${tfHintHtml(g, h)}${tfChipsHtml(g, h, "dark_avatar", L.wolfLike)}<h3 class="set-sub">変化先の有無（狂人系）</h3>${tfChipsHtml(g, h, "dark_avatar", L.madLike)}`; },
    silver_shadow: (g, h) => `<h3 class="set-sub">変化先の有無</h3>${tfSearchHtml()}${tfHintHtml(g, h)}${tfChipsHtml(g, h, "silver_shadow", ONW.TRANSFORM_GROUPS.silver_shadow)}`,
    lucky_block: (g, h) => `<h3 class="set-sub">変化先の有無</h3>${tfSearchHtml()}${hint("押すと、ラッキーブロックの変化先にする役職をON/OFFできます。OFFの役職には変化しません。")}${tfChipsHtml(g, h, "lucky_block", ONW.luckyBlock ? ONW.luckyBlock.candidates() : [])}`,
  };
  // ---- 役職設定 > アサイン設定（js/assign.js / docs/assign.md）----
  // OFF（初期値）: 従来どおり。ON: 配役設定の枚数が「候補」になり、陣営ごとの最少〜最大人数と、役職ごとの出る確率で、試合の開始のときに配役数ぴったりを抽選する。
  const CIRC = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩"];
  function assignPage(game, isHost) {
    const A = ONW.assign, c = A.check(game), on = !!game.assignOn;
    const sw = `<div class="field-row"><label>アサイン設定</label>${isHost ? `<button class="btn" onclick="ONW.net.toggleAssign()">${on ? "ON" : "OFF"}</button>` : `<span>${on ? "ON" : "OFF"}</span>`}</div>`;
    const intro = hint("OFF: 従来どおり、配役設定の枚数がそのまま配役になります。ON: 配役設定の枚数は「候補」になり、ゲーム開始のときに、下の人数と確率で配役数（何人村＋墓地）ぴったりを抽選します。選ばれなかった役職は、結果の役職履歴の下に「欠け」として出ます。");
    if (!on) return sw + intro;
    const R = A.ranges(game), minSum = A.TEAMS.reduce((n, t) => n + R[t][0], 0), maxSum = A.TEAMS.reduce((n, t) => n + R[t][1], 0);
    const teams = A.TEAMS.map((t) => `
      <div class="role-group t-${t}"><div class="role-group__title">${A.TEAM_NAME[t]}<span class="rg-count"> 候補 ${c.cap[t]}枚</span></div>
        ${stepRow(isHost, "最少人数", `${R[t][0]}人`, `ONW.net.changeAssign('${t}',0,-1)`, `ONW.net.changeAssign('${t}',0,1)`)}
        ${stepRow(isHost, "最大人数", `${R[t][1]}人`, `ONW.net.changeAssign('${t}',1,-1)`, `ONW.net.changeAssign('${t}',1,1)`)}
      </div>`).join("");
    const warn = !c.ok ? hint(`候補が足りません。配役設定の枚数を増やしてください（配役${c.need}枚 / 候補${c.have}枚）。`)
      : !c.fit ? hint(minSum > c.need || maxSum < c.need ? `各陣営の最少・最大の合計が、配役${c.need}枚に合いません（最少の合計${minSum}人・最大の合計${maxSum}人）。開始はできますが、範囲を少しはみ出して配役します。`
        : `いまの候補（村人${c.cap.village}枚・人狼${c.cap.wolf}枚・第三${c.cap.third}枚）では、この範囲で配役${c.need}枚ぴったりになる組み合わせがありません。開始はできますが、範囲を少しはみ出して配役します。候補を増やすか、範囲を広げてください。`) : "";
    // 役職ごとの出る確率: 配役設定で1枚以上の役職だけ。陣営ごとに、wiki順
    const have = ONW.sortByRoleOrder(Object.keys(game.roleCounts || {}).filter((r) => (game.roleCounts[r] || 0) > 0 && rmHit(r)));   // 検索中は、ヒットした役職だけ
    const roleBox = (r) => {
      const n = game.roleCounts[r];
      return `<div class="asg-role"><div class="asg-role__name"><span>${esc(ONW.roles.getInfo(r).name)}</span><span class="rg-count">${n}枚</span></div>
        ${Array.from({ length: n }, (_, k) => stepRow(isHost, `${CIRC[k] || k + 1} 出る確率`, `${A.chance(game, r, k)}%`, `ONW.net.changeAssignChance('${r}',${k},-5)`, `ONW.net.changeAssignChance('${r}',${k},5)`)).join("")}
      </div>`;
    };
    const chances = A.TEAMS.map((t) => {
      const list = have.filter((r) => A.teamOf(r) === t);
      return list.length ? `<div class="role-group t-${t}"><div class="role-group__title">${A.TEAM_NAME[t]}</div>${list.map(roleBox).join("")}</div>` : "";
    }).join("");
    return `${sw}${intro}
      <p class="night-step__hint">配役数 ${c.need}枚（${game.villageSize}人村＋墓地${game.graveCount}枚${ONW.chemical && ONW.chemical.slots(game) ? `＋ケミカル${ONW.chemical.slots(game)}枚` : ""}） / 候補 ${c.have}枚</p>
      <h3 class="set-sub">陣営ごとの人数</h3>
      ${hint("各陣営の人数を、最少〜最大の範囲でランダムに決めます。配役される役職数は必ずプレイヤー数＋墓地の枚数と同じになります（例: 6枚で全陣営が最少1・最大2なら、2・2・2枚になります）。")}
      ${teams}${warn}
      <h3 class="set-sub">役職ごとの出る確率</h3>
      ${hint("配役設定で入れた役職は、①②…の札ごとに確率を決められます（配役設定で役職を押しても同じ確率を変えられます）。100%は必ず候補に入り、0%は出ません。確率に当たった札の中から、陣営の人数ぶんが選ばれます（例: 光の使徒 ①100% ②50% と 闇の化身 ①100% ②50% なら、光2・闇1 や 光1・闇2 になります）。")}
      ${chances || (rmQ() ? rmNone() : hint("配役設定で役職の枚数を入れると、ここに出ます。"))}`;
  }
  /** 詳細設定のページ本体: 村人陣営 / 人狼陣営（人狼系・狂人系）/ 第三陣営 に分けて、wiki順に役職を並べる。設定のある役職だけ押せる */
  function roleDetailPage(game) {
    const q = rmQ(), L0 = roleLists();
    const has = (r) => !!ROLE_SETTINGS[r];
    const F = (l) => l.filter((r) => has(r) && rmHit(r)), L = { village: F(L0.village), dark: F(L0.dark), wolfLike: F(L0.wolfLike), madLike: F(L0.madLike), third: F(L0.third) };   // 設定のある役職だけ（検索中は、さらにヒットした役職だけ）。設定のない役職・役職のいない陣営は出さない
    const cnt = (list) => list.filter(has).length;
    // 陣営を押すと、画面をずらさず、さらに上に重なるメニュー（#rg-overlay）で設定のある役職が並ぶ。役職を押すと、その上にさらに重なって設定が出る（検索中だけ、ヒットした役職をそのまま並べる）
    const head = (key, title, list) => `
      <button class="rg-head" onclick="ONW.ui.openRoleGroup('${key}')">
        <span>${title}</span><span class="rg-count"><b class="set-tab__go">›</b></span>
      </button>`;
    const item = (r) => `<button class="rs-role" onclick="ONW.ui.openRoleSet('${r}')"><span>${esc(ONW.roles.getInfo(r).name)}</span><span class="rg-count">設定 <b class="set-tab__go">›</b></span></button>`;
    const list = (arr) => arr.map(item).join("");
    const sub = (title, arr) => (arr.length ? `<div class="rg-sub"><div class="rg-label">${title}</div>${list(arr)}</div>` : "");
    const wolfAll = [...L.dark, ...L.wolfLike, ...L.madLike];
    const total = L.village.length + wolfAll.length + L.third.length;
    return `
      <p class="night-step__hint">陣営を押すと、設定のある役職が上に重なって出ます。役職を押すと、その役職の設定がさらに上に重なります。</p>
      ${total ? "" : q ? rmNone() : hint("設定のある役職がありません。")}
      ${L.village.length ? `<div class="role-group t-village">${head("village", "村人陣営", L.village)}${q ? list(L.village) : ""}</div>` : ""}
      ${wolfAll.length ? `<div class="role-group t-wolf">${head("wolf", "人狼陣営", wolfAll)}${q ? `${list(L.dark)}${sub("人狼系", L.wolfLike)}${sub("狂人系", L.madLike)}` : ""}</div>` : ""}
      ${L.third.length ? `<div class="role-group t-third">${head("third", "第三陣営", L.third)}${q ? list(L.third) : ""}</div>` : ""}`;
  }
  /** 変化候補一覧: 光の使徒・闇の化身・銀色の影の候補を陣営ごとに並べ、確率と最大人数をその場で変えられる（作者指示 2026-12-25。詳細設定からだとやりづらいため）。役職名を押すとwiki役職情報が上に重なり、「戻る」で一覧に戻る */
  function tfListPage(game, isHost) {
    const offList = game.transformOff || [], L = roleLists();
    const usable = (list) => (list || []).filter((t) => (!ONW.addons || ONW.addons.roleEnabled(game, t)) && rmHit(t));
    const oldMode = ONW.roles.tfMode(game) === "old";
    const row = (b, t) => {
      const on = !offList.includes(`${b}:${t}`), name = esc(ONW.roles.getInfo(t).name), adj = oldMode ? ONW.roles.tfOldAdj(game, b, t) : ONW.roles.tfAdj(game, b, t), mx = ONW.roles.tfMax(game, b, t);
      const pctVal = oldMode
        ? `<span class="tf-list__val ${on && adj !== 0 ? "is-adj" : ""}">${adj > 0 ? "+" : ""}${adj}<span class="tf-list__pct">${on ? tfShareText(ONW.roles.tfOldShare(game, b, t)) : "0%"}</span></span>`
        : `<span class="tf-list__val ${on && adj !== ONW.roles.TF_DEFAULT_ADJ ? "is-adj" : ""}">${on ? adj * 10 : 0}%</span>`;   // OFFの候補は0%表示（作者指示 2026-12-25）
      const mxVal = `<span class="tf-list__val ${mx !== ONW.roles.tfDefaultMax(t) ? "is-adj" : ""}">x${mx === Infinity ? "∞" : mx}</span>`;   // x1/x2は候補ごとの最大人数（既定x1、名探偵・双子・共有者はx2）
      if (!isHost) return `<div class="tf-list__row ${on ? "" : "is-off"}"><button type="button" class="tf-list__name" onclick="ONW.news.openRole('${name}',{back:true})">${name}</button><span class="tf-list__ctl tf-list__ctl--ro">${mxVal}</span><span class="tf-list__ctl tf-list__ctl--ro">${pctVal}</span></div>`;
      // 確率／重み: −／＋で調整。OFFのとき＋を押すとONに戻る（元の値のまま）。数字を押すとON/OFF
      const lo = oldMode ? -9 : 0, hi = oldMode ? 9 : 10, rateName = oldMode ? "重み" : "確率";
      const pctCtl = `<span class="tf-list__ctl"><button type="button" class="tf-list__btn" ${!on || adj <= lo ? "disabled" : ""} onclick="ONW.net.changeTfWeight('${b}','${t}',-1)" aria-label="${name}の${rateName}を下げる">−</button><button type="button" class="tf-list__toggle" onclick="ONW.net.toggleTarget('${b}','${t}')" aria-pressed="${on}" title="${on ? `押すとOFF${oldMode ? "" : "（0%）"}` : "押すとONに戻す"}">${pctVal}</button><button type="button" class="tf-list__btn" ${on && adj >= hi ? "disabled" : ""} onclick="${on ? `ONW.net.changeTfWeight('${b}','${t}',1)` : `ONW.net.toggleTarget('${b}','${t}')`}" aria-label="${on ? `${name}の${rateName}を上げる` : `${name}をONに戻す`}">＋</button></span>`;
      const mxCtl = `<span class="tf-list__ctl"><button type="button" class="tf-list__btn" ${mx <= 1 ? "disabled" : ""} onclick="ONW.net.changeTfMax('${b}','${t}',-1)" aria-label="${name}の最大人数を下げる">−</button>${mxVal}<button type="button" class="tf-list__btn" ${mx === Infinity ? "disabled" : ""} onclick="ONW.net.changeTfMax('${b}','${t}',1)" aria-label="${name}の最大人数を上げる">＋</button></span>`;
      return `<div class="tf-list__row ${on ? "" : "is-off"}"><button type="button" class="tf-list__name" onclick="ONW.news.openRole('${name}',{back:true})">${name}</button>${mxCtl}${pctCtl}</div>`;
    };
    const col = (team, title, base, groups) => {
      const all = groups.flatMap(([, list]) => usable(list));
      const onN = all.filter((t) => !offList.includes(`${base}:${t}`)).length;
      // 設定画面の並びはwiki順で固定する。%を変えるたびに%順へ並び替えると、操作中の行が別の位置へ移ってしまうため（作者指示 2026-12-25。%ごとの分かれはガイドだけ）
      const sorted = (list) => usable(list).slice().sort((x, y) => ONW.roleRank(x) - ONW.roleRank(y));
      const body = groups.map(([sub, list]) => { const u = sorted(list); return u.length ? `${sub ? `<div class="tf-list__sub">${sub}</div>` : ""}${u.map((t) => row(base, t)).join("")}` : ""; }).join("");
      return `<section class="tf-list__col t-${team}"><h3 class="tf-list__head">${title}</h3><div class="tf-list__base">${esc(ONW.roles.getInfo(base).name)}<span class="rg-count"> ON ${onN}/${all.length}</span></div><div class="tf-list__cols" aria-hidden="true"><span>役職</span><span>最大人数</span><span>${oldMode ? "重み" : "確率"}</span></div>${body || hint("候補がありません。")}</section>`;
    };
    // 詳しい説明は「？」を押したときだけ開く（作者指示 2026-12-29。長い説明文が画面を占めていたため）
    const help = tfHelpOpen ? `<div class="tf-help"><ul>
        <li>${oldMode ? "重みは既定0、-9〜+9です。+1で2倍、-1で半分になり、調整値の横はON候補全体での実際の割合です。" : "確率は既定80%で、OFFの候補は0%です。"}</li>
        <li>最大人数は既定x1、名探偵・双子・共有者はx2です。</li>
        <li>x2以降は、出るときに2人出るのではなく、最大2人まで出るようにするという意味です。シナジーによって必ず2人出る可能性はあります。</li>
        <li>役職名を押すと役職情報が見られます。数字を押すとON/OFFできます。</li>
        <li>方式を切り替えても、もう一方の設定は残ります。</li>
        <li>「確率をデフォルトに戻す」で新方式・旧方式の調整を両方消せます。ON/OFFと最大人数はそのままです。</li>
      </ul></div>` : "";
    return `${tfModeHtml(game, isHost, true)}<div class="tf-help-row"><button type="button" class="tf-help-btn" onclick="ONW.ui.toggleTfHelp()" aria-expanded="${tfHelpOpen}" aria-label="詳しい説明">？</button></div>${help}
      <div class="tf-list">
        ${col("village", "村人陣営", "light_apostle", [["", ONW.TRANSFORM_GROUPS.light_apostle]])}
        ${col("wolf", "人狼陣営", "dark_avatar", [["人狼系", L.wolfLike], ["狂人系", L.madLike]])}
        ${col("third", "第三陣営", "silver_shadow", [["", ONW.TRANSFORM_GROUPS.silver_shadow]])}
      </div>`;
  }
  let rmKind = null;   // 役職設定の重なるメニュー（deck / detail / assign / tf）
  let rsRole = null;   // 設定メニューを開いている役職
  let rsKind = null;   // null = 詳細設定の役職ごとの設定 / "chance" = 配役設定の役職ごとの「出る確率」（アサイン設定。枚数も同じ画面で変えられる）
  ui.openRoleSet = function (role) { if (!ROLE_SETTINGS[role]) return; rsRole = role; rsKind = null; tfQuery = ""; ui.refreshRoleSet(); };
  /** 配役設定の役職を押したとき: 役職ごとの出る確率（枚数・①②…の確率）が、画面をずらさず上に重なるメニュー（#rs-overlay）で出る */
  ui.openRoleChance = function (role) { if (!(role in (ONW.game.roleCounts || {}))) return; rsRole = role; rsKind = "chance"; ui.refreshRoleSet(); const c = document.querySelector("#rs-overlay .rs-card"); if (c) c.scrollTop = 0; };
  ui.closeRoleSet = function () { rsRole = null; rsKind = null; const w = document.getElementById("rs-overlay"); if (w) w.remove(); };
  /** 開いているメニューを最新の設定で描き直す（設定を変えるたび・ロビーが描き直されるたびに呼ばれる。詳細設定のページを離れたら閉じる） */
  ui.refreshRoleSet = function () {
    if (rsRole === null) return;
    const g = ONW.game;
    if (g.phase !== ONW.PHASE.LOBBY || !g.showSettings || g.setPage !== "secRoles" || rmKind !== (rsKind === "chance" ? "deck" : "detail")) { ui.closeRoleSet(); return; }
    let w = document.getElementById("rs-overlay");
    if (!w) {
      w = document.createElement("div");
      w.id = "rs-overlay";
      w.onclick = (e) => { if (e.target === w) ui.closeRoleSet(); };
      document.body.appendChild(w);
    }
    const old = w.querySelector(".rs-card"), top = old ? old.scrollTop : 0, info = ONW.roles.getInfo(rsRole);
    w.innerHTML = `<div class="pm-card rs-card" role="dialog" aria-modal="true">
      <div class="pm-title t-${info.team}">${esc(info.name)}</div><button class="x-close" type="button" aria-label="閉じる" title="閉じる" onclick="ONW.ui.closeRoleSet()">✕</button>
      ${rsKind === "chance" ? roleChanceBody(rsRole, g, ONW.net.isHost) : ROLE_SETTINGS[rsRole](g, ONW.net.isHost)}
    </div>`;
    const card = w.querySelector(".rs-card"); if (card) card.scrollTop = top;
    applyTfSearch();   // 変化先の検索中なら、描き直したチップにも絞り込みを当て直す
  };

  // ---- 役職設定の重なるメニュー共通: 役職の検索（ヒットの仕方はwikiの「役職名」検索と同じ = 大文字小文字を区別しない部分一致）----
  let rmQuery = "";   // 検索ボックスの文字（メニューを開き直すと空に戻る）
  const rmQ = () => rmQuery.trim().toLowerCase();
  const rmHit = (r) => { const q = rmQ(); return !q || ONW.roles.getInfo(r).name.toLowerCase().includes(q); };
  const rmNone = () => `<p class="night-step__hint">「${esc(rmQuery.trim())}」に当てはまる役職がありません。</p>`;

  /** 配役設定の役職ごとのメニュー（#rs-overlay）の中身: 枚数と、札（①②…）ごとの出る確率（アサイン設定。js/assign.js） */
  function roleChanceBody(role, game, isHost) {
    const A = ONW.assign, n = game.roleCounts[role] || 0, on = !!game.assignOn;
    const note = hint(on ? "アサイン設定がONなので、配役設定の枚数は「候補」です。①②…の札ごとの確率で、出る札が決まります（100%は必ず候補に入り、0%は出ません）。" : "確率が使われるのは、アサイン設定がONのときです（OFFのあいだは、枚数どおりに配役されます）。");
    const cnt = stepRow(isHost, "枚数", `${n}枚`, `ONW.net.changeRole('${role}',-1)`, `ONW.net.changeRole('${role}',1)`);
    const rows = n > 0 ? Array.from({ length: n }, (_, k) => stepRow(isHost, `${CIRC[k] || k + 1} 出る確率`, `${A.chance(game, role, k)}%`, `ONW.net.changeAssignChance('${role}',${k},-5)`, `ONW.net.changeAssignChance('${role}',${k},5)`)).join("") : hint("枚数を1枚以上にすると、①②…の札ごとの確率を決められます。");
    return `${note}${cnt}${rows}`;
  }
  /** 配役設定の役職の行: 役職名を押すとその役職の確率メニューが重なって出る / 右は枚数の＋− */
  function deckRoleRow(game, isHost, r) {
    const n = game.roleCounts[r] ?? 0, nm = esc(ONW.roles.getInfo(r).name);
    return `<div class="field-row"><button class="rs-role" onclick="ONW.ui.openRoleChance('${r}')"><span>${nm}</span><span class="rg-count">確率 <b class="set-tab__go">›</b></span></button>
        ${isHost ? `<div class="stepper"><button onclick="ONW.net.changeRole('${r}',-1)">−</button><span>${n}</span><button onclick="ONW.net.changeRole('${r}',1)">＋</button></div>` : `<span>${n}</span>`}
      </div>`;
  }
  // ---- 役職設定 > 配役設定（重なるメニューの中身）----
  // 陣営（村人・人狼・第三・重複役職）を押すと、画面をずらさず、さらに上に重なるメニュー（#rg-overlay）で中の役職の枚数を変える（検索中は、ヒットした役職だけ配役設定の中にそのまま出す）
  const RG_TITLE = { village: "村人陣営", wolf: "人狼陣営", third: "第三陣営", dup: "重複役職" };
  let rgKey = null;   // 陣営のメニューを開いている陣営（village / wolf / third / dup）
  /** 陣営のメニューの中身（配役設定の枚数の行）。wolf は 闇の化身 → 人狼系 → 狂人系 の順 */
  function deckGroupRows(key, game, isHost) {
    if (rmKind === "detail") return detailGroupRows(key);
    const c = game.roleCounts, L0 = roleLists();
    const row = (label, value, minus, plus) => stepRow(isHost, label, value, minus, plus);
    const roleRow = (r) => deckRoleRow(game, isHost, r);
    if (key === "village") return L0.village.map(roleRow).join("");
    if (key === "third") return L0.third.map(roleRow).join("");
    if (key === "wolf") return `${L0.dark.map(roleRow).join("")}
      <div class="rg-sub"><div class="rg-label">人狼系</div>${L0.wolfLike.map(roleRow).join("")}</div>
      <div class="rg-sub"><div class="rg-label">狂人系</div>${L0.madLike.map(roleRow).join("")}</div>`;
    if (key === "dup") return `${(!ONW.addons || ONW.addons.roleEnabled(game, "chemical")) ? `${row("ケミカル(人)", game.chemicalCount || 0, "ONW.net.changeSetting('chemicalCount',-1)", "ONW.net.changeSetting('chemicalCount',1)")}
        ${dupChanceRows("chemical", game.chemicalCount || 0, "ケミカルになる確率", row)}
        <p class="night-step__hint" style="margin:4px 8px 8px;">ベータ役職。役職カードを2枚持ち、両方の能力を使えます。ケミカル1人ごとに配役が1枚増えるので、必要枚数もその分増えます。人数ぶんの枠（①②…）が、それぞれの確率で当たります（初期値100%）。外れた枠の分は、ランダムな役職が1枚欠けます。</p>` : ""}${(!ONW.addons || ONW.addons.roleEnabled(game, "amnesia")) ? `${row("記憶喪失(人)", game.amnesiaCount || 0, "ONW.net.changeSetting('amnesiaCount',-1)", "ONW.net.changeSetting('amnesiaCount',1)")}
        ${dupChanceRows("amnesia", game.amnesiaCount || 0, "記憶喪失になる確率", row)}
        <p class="night-step__hint" style="margin:4px 8px 8px;">ベータ役職。配役の枚数には数えません。ランダムな参加者（CPU含む）に重なり、自分の役職が分からなくなります（代わりにランダムな2人の役職を知ります）。能力は使えず、自動で発動する効果も働きません。選択や予想をしないと勝てない役職（なのか・ヴァニティ等）には付かないので、100%でも人数が欠けることがあります。人数ぶんの枠（①②…）が、それぞれの確率で当たります（初期値100%）。</p>` : ""}
        ${row("酔っ払い(人)", game.drunkCount || 0, "ONW.net.changeSetting('drunkCount',-1)", "ONW.net.changeSetting('drunkCount',1)")}
        ${dupChanceRows("drunk", game.drunkCount || 0, "酔う確率", row)}
        <p class="night-step__hint" style="margin:4px 8px 8px;">配役の枚数には数えません。ランダムな参加者（CPU含む）に重なり、議論時間の半分が過ぎるまで自分の役職が分かりません。人数ぶんの枠（①②…）が、それぞれの「酔う確率」で当たります（アサイン設定のON/OFFに関係なく、1枠ごとに決められます。初期値100%）。</p>
        ${row("恋人(組)", game.loverCount || 0, "ONW.net.changeSetting('loverCount',-1)", "ONW.net.changeSetting('loverCount',1)")}
        ${dupChanceRows("lover", game.loverCount || 0, "恋人になる確率", row)}
        <p class="night-step__hint" style="margin:4px 8px 8px;">恋人は2人1組で、ランダムな参加者（CPU含む）に重なります（酔っ払いと同じ人に重なることもあります）。組（①②…）ごとの「恋人になる確率」を、アサイン設定のON/OFFに関係なく決められます（初期値100%）。夜に相方のカードが❤️でめくれ、相方が死亡すると、死因を問わず同時に心中します。二人とも死ななければ恋人陣営の勝利で、恋人以外は敗北です。組数は村の人数の半分までです。</p>`;
    return "";
  }
  /** 重複役職（酔っ払い・恋人）の、枠(①②…)ごとの確率の行。枠の数（人数・組数）が0なら出さない。値は g.drunkChances / g.loverChances（js/assign.js A.dupChance） */
  function dupChanceRows(kind, n, label, row) {
    const A = ONW.assign, g = ONW.game;
    return Array.from({ length: n }, (_, k) => row(`${CIRC[k] || k + 1} ${label}`, `${A.dupChance(g, kind, k)}%`, `ONW.net.changeDupChance('${kind}',${k},-5)`, `ONW.net.changeDupChance('${kind}',${k},5)`)).join("");
  }
  /** 詳細設定の陣営のメニューの中身（設定のある役職の行。押すとその役職の設定がさらに上に重なる）。wolf は 闇の化身 → 人狼系 → 狂人系 */
  function detailGroupRows(key) {
    const L0 = roleLists(), has = (r) => !!ROLE_SETTINGS[r];
    const item = (r) => `<button class="rs-role" onclick="ONW.ui.openRoleSet('${r}')"><span>${esc(ONW.roles.getInfo(r).name)}</span><span class="rg-count">設定 <b class="set-tab__go">›</b></span></button>`;
    const list = (arr) => arr.filter(has).map(item).join("");
    const sub = (title, arr) => (arr.some(has) ? `<div class="rg-sub"><div class="rg-label">${title}</div>${list(arr)}</div>` : "");
    if (key === "village") return list(L0.village);
    if (key === "third") return list(L0.third);
    if (key === "wolf") return `${list(L0.dark)}${sub("人狼系", L0.wolfLike)}${sub("狂人系", L0.madLike)}`;
    return "";
  }
  ui.openRoleGroup = function (key) { if (!RG_TITLE[key]) return; rgKey = key; ui.refreshRoleGroup(); const c = document.querySelector("#rg-overlay .rg-card"); if (c) c.scrollTop = 0; };
  ui.closeRoleGroup = function () { rgKey = null; ui.closeRoleSet(); const w = document.getElementById("rg-overlay"); if (w) w.remove(); };
  /** 開いている陣営のメニューを最新の設定で描き直す（枚数を変えるたび・ロビーが描き直されるたびに呼ばれる。配役設定を離れたら閉じる） */
  ui.refreshRoleGroup = function () {
    if (rgKey === null) return;
    const g = ONW.game, isHost = ONW.net.isHost;
    if (g.phase !== ONW.PHASE.LOBBY || !g.showSettings || g.setPage !== "secRoles" || (rmKind !== "deck" && rmKind !== "detail")) { ui.closeRoleGroup(); return; }
    let w = document.getElementById("rg-overlay");
    if (!w) {
      w = document.createElement("div");
      w.id = "rg-overlay";
      w.onclick = (e) => { if (e.target === w) ui.closeRoleGroup(); };
      document.body.appendChild(w);
    }
    const old = w.querySelector(".rg-card"), top = old ? old.scrollTop : 0;
    const need = ONW.assign.need(g), have = ONW.assign.have(g);   // 双子1枚設定の相方ぶんを含む実効枚数
    const L0 = roleLists(), list = rgKey === "village" ? L0.village : rgKey === "third" ? L0.third : rgKey === "wolf" ? [...L0.dark, ...L0.wolfLike, ...L0.madLike] : [];
    const sum = list.reduce((n, r) => n + (g.roleCounts[r] ?? 0), 0);
    const hintTxt = rmKind === "detail" || rgKey === "dup" ? "" : `${RG_TITLE[rgKey]} ${sum}枚 / ${g.assignOn ? `候補 ${have}枚（配役${need}枚を抽選）` : `現在 ${have}枚 / 必要 ${need}枚`}`;
    w.innerHTML = `<div class="pm-card rg-card" role="dialog" aria-modal="true">
      <div class="pm-title t-${rgKey}">${RG_TITLE[rgKey]}</div><button class="x-close" type="button" aria-label="閉じる" title="閉じる" onclick="ONW.ui.closeRoleGroup()">✕</button>
      ${hintTxt ? `<p class="night-step__hint" style="text-align:center;">${hintTxt}</p>` : ""}
      ${deckGroupRows(rgKey, g, isHost)}
    </div>`;
    const card = w.querySelector(".rg-card"); if (card) card.scrollTop = top;
  };
  /** 現在の配役を画像で保存・共有するボタン（試合前・ロビーのルーム設定から。画像の中身は js/png.js buildDeckLines） */
  function deckPngBtns() {
    return `<div class="btn-row"><button class="btn" onclick="ONW.png.saveDeck(ONW.game)">配役を画像で保存</button><button class="btn" onclick="ONW.png.shareDeck(ONW.game)">配役を共有</button></div>`;
  }
  function deckPage(game, isHost) {
    const c = game.roleCounts, need = ONW.assign.need(game), have = ONW.assign.have(game);   // 双子1枚設定の相方ぶんを含む実効枚数
    const row = (label, value, minus, plus) => stepRow(isHost, label, value, minus, plus);
    const roleRow = (r) => deckRoleRow(game, isHost, r);
    // 陣営だけを並べ、押すと中の役職が上に重なるメニューで開く（検索中だけ、ヒットした役職をそのまま並べる）
    const q = rmQ();
    const sum = (list) => list.reduce((n, r) => n + (c[r] ?? 0), 0);
    const head = (key, title, list, sub) => `
      <button class="rg-head ${sub ? "rg-head--sub" : ""}" onclick="ONW.ui.openRoleGroup('${key}')">
        <span>${title}</span><span class="rg-count">${sum(list)}枚 <b class="set-tab__go">›</b></span>
      </button>`;
    const L0 = roleLists(), F = (l) => l.filter(rmHit);   // 配役設定・詳細設定とも、wiki順（ONW.ROLE_ORDER）の同じ並び
    const village = F(L0.village), wolfLike = F(L0.wolfLike), madLike = F(L0.madLike), dark = F(L0.dark), third = F(L0.third);
    const hasHit = !q || village.length + wolfLike.length + madLike.length + dark.length + third.length > 0;
    const hits = (title, list) => `<div class="rg-sub"><div class="rg-label">${title}</div>${list.map(roleRow).join("")}</div>`;
    const roles = q ? `
      ${hasHit ? "" : rmNone()}
      ${village.length ? `<div class="role-group t-village">${head("village", "村人陣営", village)}${village.map(roleRow).join("")}</div>` : ""}
      ${dark.length + wolfLike.length + madLike.length ? `<div class="role-group t-wolf">${head("wolf", "人狼陣営", [...dark, ...wolfLike, ...madLike])}
          ${dark.map(roleRow).join("")}${wolfLike.length ? hits("人狼系", wolfLike) : ""}${madLike.length ? hits("狂人系", madLike) : ""}
      </div>` : ""}
      ${third.length ? `<div class="role-group t-third">${head("third", "第三陣営", third)}${third.map(roleRow).join("")}</div>` : ""}` : `
      <div class="role-group t-village">${head("village", "村人陣営", L0.village)}</div>
      <div class="role-group t-wolf">${head("wolf", "人狼陣営", [...L0.dark, ...L0.wolfLike, ...L0.madLike])}</div>
      <div class="role-group t-third">${head("third", "第三陣営", L0.third)}</div>
      <div class="role-group t-dup"><button class="rg-head" onclick="ONW.ui.openRoleGroup('dup')"><span>重複役職</span><span class="rg-count">${(!ONW.addons || ONW.addons.roleEnabled(game, "chemical")) ? `ケ${game.chemicalCount || 0}人・` : ""}${(!ONW.addons || ONW.addons.roleEnabled(game, "amnesia")) ? `忘${game.amnesiaCount || 0}人・` : ""}酔${game.drunkCount || 0}人・恋${game.loverCount || 0}組 <b class="set-tab__go">›</b></span></button></div>`;
    return `<p class="night-step__hint">${game.assignOn ? `アサイン設定ON: ここで入れた枚数は候補です。配役${need}枚（${game.villageSize}人村+墓地${game.graveCount}枚${ONW.chemical && ONW.chemical.slots(game) ? `+ケミカル${ONW.chemical.slots(game)}枚` : ""}）を、ゲーム開始のときに抽選します / 現在の候補 ${have}枚` : `必要枚数: ${need}枚（${game.villageSize}人村+墓地${game.graveCount}枚${ONW.chemical && ONW.chemical.slots(game) ? `+ケミカル${ONW.chemical.slots(game)}枚` : ""}） / 現在 ${have}枚${ONW.assign.twinExtra(game) ? "（双子の相方1枚を含む）" : ""}`}</p>${deckPngBtns()}${roles}`;
  }
  // ---- 役職設定: 配役設定 / 詳細設定 / アサイン設定は、画面をずらさず上に重なるメニュー（#rm-overlay）で開く ----
  const RM_TITLE = { deck: "配役設定", detail: "詳細設定", assign: "アサイン設定", tf: "変化候補一覧" };
  ui.openRoleMenu = function (kind) { if (!RM_TITLE[kind]) return; const prev = rmKind; if (prev !== kind) rmQuery = ""; rmKind = kind; if (prev !== kind) { ui.closeRoleSet(); ui.closeRoleGroup(); } ui.refreshRoleMenu(); const c = document.querySelector("#rm-overlay .rm-card"); if (c) c.scrollTop = 0; };
  ui.closeRoleMenu = function () { rmKind = null; rmQuery = ""; tfHelpOpen = false; ui.closeRoleSet(); ui.closeRoleGroup(); const w = document.getElementById("rm-overlay"); if (w) w.remove(); };
  /** 検索ボックスの入力: 中身（役職の一覧）だけを描き直す（入力ボックスは作り直さないので、日本語入力の途中でも切れない） */
  ui.setRoleSearch = function (v) { rmQuery = String(v || ""); ui.refreshRoleMenu(); };
  /** 開いているメニューを最新の設定で描き直す（設定を変えるたび・ロビーが描き直されるたびに呼ばれる。役職設定のページを離れたら閉じる） */
  ui.refreshRoleMenu = function () {
    if (rmKind === null) return;
    const g = ONW.game, isHost = ONW.net.isHost;
    if (g.phase !== ONW.PHASE.LOBBY || !g.showSettings || g.setPage !== "secRoles") { ui.closeRoleMenu(); return; }
    let w = document.getElementById("rm-overlay");
    if (!w) {
      w = document.createElement("div");
      w.id = "rm-overlay";
      w.onclick = (e) => { if (e.target === w) ui.closeRoleMenu(); };
      document.body.appendChild(w);
    }
    const inner = rmKind === "deck" ? deckPage(g, isHost) : rmKind === "detail" ? roleDetailPage(g) : rmKind === "tf" ? tfListPage(g, isHost) : assignPage(g, isHost);
    let card = w.querySelector(".rm-card");
    if (!card || card.dataset.kind !== rmKind) {   // 開いたとき・別のメニューに切り替えたとき: 枠と検索ボックスを作る
      w.innerHTML = `<div class="pm-card rm-card" role="dialog" aria-modal="true" data-kind="${rmKind}">
        <div class="pm-title">${RM_TITLE[rmKind]}</div><button class="x-close" type="button" aria-label="閉じる" title="閉じる" onclick="ONW.ui.closeRoleMenu()">✕</button>
        <input class="onw-input rm-search" type="search" inputmode="search" enterkeyhint="search" autocomplete="off" placeholder="役職名で検索" value="${esc(rmQuery)}" oninput="ONW.ui.setRoleSearch(this.value)" aria-label="役職名で検索">
        <div class="rm-body"></div>
      </div>`;
      card = w.querySelector(".rm-card");
    }
    const body = card.querySelector(".rm-body"), top = card.scrollTop;
    body.innerHTML = inner;
    card.scrollTop = top;
    ui.refreshRoleGroup();
  };

  // ---- アドオン設定 > ベータ役職: カテゴリ → 陣営 → 役職の順にたどる、画面をずらさず上に重なるメニュー（#addon-overlay） ----
  // 作法は候補リスト（js/candlist.js）・役職情報オーバーレイと同じ（背景透過の暗幕＋紺パネル＋金枠＋見出しはDotGothic16）。
  // ここは出し方だけを担い、ON/OFF の実処理・保存・同期は従来どおり ONW.net.toggleAddon / g.addonsOn（js/addons.js）。
  // 層の考え方: 役職の層を「閉じる」と陣営一覧の層に戻り、陣営一覧の層を「閉じる」とメニュー自体が閉じる（積み重ね）。
  // 並びは陣営（村人／人狼／第三）の後ろに「重複役職」（(+〇〇) として付くタイプ。登録時の group = "dup" で振り分ける）
  const AM_TEAMS = [["village", "村人陣営"], ["wolf", "人狼陣営"], ["third", "第三陣営"], ["dup", "重複役職"]];
  let amCat = null;    // 重ねメニューを開いているアドオンカテゴリ（階層メニューを持つのは beta_roles だけ）
  let amTeam = null;   // 開いている陣営（null = 陣営一覧の層）
  ui.openAddonMenu = function (catId) {
    if (!ONW.addons || !ONW.addons.catById(catId)) return;
    amCat = catId; amTeam = null; ui.refreshAddonMenu();
    const b = document.querySelector("#addon-overlay .addon-body"); if (b) b.scrollTop = 0;
  };
  ui.openAddonTeam = function (team) {
    if (amCat === null || !AM_TEAMS.some(([t]) => t === team)) return;
    amTeam = team; ui.refreshAddonMenu();
    const b = document.querySelector("#addon-overlay .addon-body"); if (b) b.scrollTop = 0;
  };
  /** 役職の層から陣営一覧の層へ戻る */
  ui.addonMenuBack = function () { if (amCat === null) return; amTeam = null; ui.refreshAddonMenu(); };
  ui.closeAddonMenu = function () { amCat = null; amTeam = null; const w = document.getElementById("addon-overlay"); if (w) w.remove(); };
  /** ベータ役職カテゴリの項目を陣営（と重複役職）ごとに分ける（陣営は役職定義 ROLE_INFO の team で決め、
   *  group = "dup" の重複役職は陣営の並びには出さず「重複役職」だけに出す。並びは wiki 順） */
  function addonTeamDefs(catId, team) {
    const defs = ONW.addons.defsIn(catId).filter((d) => d.role && ONW.ROLE_INFO && (team === "dup" ? d.group === "dup" : d.group !== "dup" && (ONW.ROLE_INFO[d.role] || {}).team === team));
    return ONW.sortByRoleOrder(defs.map((d) => d.role)).map((r) => defs.find((d) => d.role === r));
  }
  /** 開いている階層メニューを最新の設定で描き直す（トグルを押すたび・ロビーが描き直されるたびに呼ばれる。アドオン設定のページを離れたら閉じる） */
  ui.refreshAddonMenu = function () {
    if (amCat === null) return;
    const g = ONW.game, isHost = ONW.net.isHost, A = ONW.addons;
    const cat = A && A.catById(amCat);
    if (!cat || g.phase !== ONW.PHASE.LOBBY || !g.showSettings || g.setPage !== "secAddon") { ui.closeAddonMenu(); return; }
    let w = document.getElementById("addon-overlay");
    if (!w) {
      w = document.createElement("div");
      w.id = "addon-overlay";
      w.onclick = (e) => { if (e.target === w) { if (amTeam) ui.addonMenuBack(); else ui.closeAddonMenu(); } };
      document.body.appendChild(w);
    }
    const old = w.querySelector(".addon-body"), top = old ? old.scrollTop : 0;
    let head, body;
    if (amTeam === null) {
      head = `<span class="addon-title">${esc(cat.name)}</span><button type="button" class="btn addon-close" onclick="ONW.ui.closeAddonMenu()">閉じる</button>`;
      const allDefs = A.defsIn(amCat), allOn = allDefs.filter((d) => A.isOn(g, d.id)).length;
      const allBtns = isHost && allDefs.length ? `<div class="addon-all"><button type="button" class="btn" onclick="ONW.net.setAllAddons('${amCat}',true)"${allOn === allDefs.length ? " disabled" : ""}>一斉ON</button><button type="button" class="btn" onclick="ONW.net.setAllAddons('${amCat}',false)"${allOn === 0 ? " disabled" : ""}>一斉OFF</button></div>` : "";
      body = `${cat.desc ? `<p class="night-step__hint">${esc(cat.desc)}</p>` : ""}${allBtns}` + AM_TEAMS.map(([t, tn]) => {
        const defs = addonTeamDefs(amCat, t), on = defs.filter((d) => A.isOn(g, d.id)).length;
        return `<button type="button" class="addon-team" onclick="ONW.ui.openAddonTeam('${t}')"><span class="t-${t}">${tn}</span><span class="rg-count">${defs.length}件中 ${on}件ON</span><span class="set-tab__go">›</span></button>`;
      }).join("");
    } else {
      const tn = (AM_TEAMS.find(([t]) => t === amTeam) || [])[1] || amTeam, defs = addonTeamDefs(amCat, amTeam);
      head = `<button type="button" class="btn" onclick="ONW.ui.addonMenuBack()">‹ 戻る</button><span class="addon-title">${esc(tn)}</span><button type="button" class="btn addon-close" onclick="ONW.ui.addonMenuBack()">閉じる</button>`;
      body = defs.length ? defs.map((d) => `
      <div class="field-row"><label><span class="addon-beta" title="ベータ役職">β</span>${esc(A.label(d))}</label>
        ${isHost ? `<button class="btn" onclick="ONW.net.toggleAddon('${d.id}')">${A.isOn(g, d.id) ? "ON" : "OFF"}</button>` : `<span>${A.isOn(g, d.id) ? "ON" : "OFF"}</span>`}
      </div>${d.desc ? `<p class="night-step__hint">${esc(d.desc)}</p>` : ""}`).join("") : `<p class="night-step__hint">${amTeam === "dup" ? "重複役職はまだありません。" : "この陣営のベータ役職はまだありません。"}</p>`;
    }
    w.innerHTML = `<div class="addon-box" role="dialog" aria-modal="true" aria-label="${esc(cat.name)}">
      <div class="addon-head">${head}</div>
      <div class="addon-body">${body}</div>
    </div>`;
    const nb = w.querySelector(".addon-body"); if (nb) nb.scrollTop = top;
  };
  // Esc: 役職の層では陣営一覧へ戻り、陣営一覧の層では閉じる（候補リストと同じく capture で先に処理する）
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !document.getElementById("addon-overlay")) return;
    if (amTeam) ui.addonMenuBack(); else ui.closeAddonMenu();
    e.stopImmediatePropagation();
  }, true);

  // ---- ルーム設定パネル（「ルーム設定」を押すと出る）----
  function settingsPanel(game, isHost, total) {
    const c = game.roleCounts, need = ONW.assign.need(game), have = ONW.assign.have(game);   // 双子1枚設定の相方ぶんを含む実効枚数
    const row = (label, value, minus, plus) => `
      <div class="field-row"><label>${label}</label>
        ${isHost ? `<div class="stepper"><button onclick="${minus}">−</button><span>${value}</span><button onclick="${plus}">＋</button></div>` : `<span>${value}</span>`}
      </div>`;
    // 起こる順: 役職配布 → 夜 → 朝 → 待機時間 → 昼・議論 → 夕方・投票（待機時間は1秒刻み。ほかは5秒刻み）
    const TM_DEF = { deal: 5, settle: 5 };   // 古い版のホストの設定には役職配布・待機時間が無いので、初期値を見せる
    const timers = [["deal", "役職配布(演出のあとの待ち・秒)", 5], ["night", "夜時間(秒)", 5], ["morning", "朝時間(秒)", 5], ["settle", "待機時間(秒)", 1], ["day", "昼・議論(秒)", 5], ["vote", "夕方・投票(秒)", 5]].map(([k, l, st]) =>
      row(l, game.timers[k] ?? TM_DEF[k], `ONW.net.changeTimer('${k}',-${st})`, `ONW.net.changeTimer('${k}',${st})`)).join("") +
      `<p class="night-step__hint" style="margin:4px 8px 8px;">役職配布は、配る演出が終わってから夜になるまでの余裕です（0秒なら演出が終わってすぐ夜）。待機時間は、朝が終わってから昼になるまでで、短くすると待機時間の演出が間に合わず途切れることがあります。</p>`;
    // 人狼モードのタイマー表示（保存先はONWと共通の timers。使うのは配布・夜・朝・昼・投票だけ）
    const timersWw = [["deal", "役職配布(演出のあとの待ち・秒)", 5], ["night", "夜時間(秒)", 5], ["morning", "朝時間(秒)", 5], ["day", "昼・議論(秒)", 5], ["vote", "投票(秒)", 5]].map(([k, l, st]) =>
      row(l, game.timers[k] ?? TM_DEF[k], `ONW.net.changeTimer('${k}',-${st})`, `ONW.net.changeTimer('${k}',${st})`)).join("") +
      `<p class="night-step__hint" style="margin:4px 8px 8px;">役職配布は、配る演出が終わってから夜になるまでの余裕です（0秒なら演出が終わってすぐ夜）。投票は、挙手制・最大トーナメントルールでは「挙手の受付」と「1人の投票ターン」の制限時間になります。決選弁明（1人30秒／全員同時60秒）・質疑応答（最大60秒）・投票理由タイム（30秒）の長さは固定です。</p>`;
    // 人狼モードのルール系設定（ルール設定ページの中身をモードで出し分ける）
    const wwRules = game.gameMode === "ww" ? `
      <h3 class="set-sub">人狼モードのルール</h3>
      ${[["wwComm", "内通", "ON: 人狼同士が分かり、狼チャットで相談できます。OFF: 相方が分からず、狼チャットもありません。"], ["wwSelfBite", "自襲撃", "ON: 人狼が人狼を襲撃先に選べます。"], ["wwNoBite", "噛みなし", "ON: その夜は襲撃しない選択肢があります。"], ["wwRepeatGuard", "連続護衛", "ON: 騎士が同じ人を連続した夜に護衛できます。"], ["wwRunoff", "決選投票", "ON: 同数最多のときに決選投票を行います。OFF: 同数になった時点で、同数リミット到達時の処理を即適用します。"], ["wwRunoffSpeech", "決選弁明", "ON: 決選投票の前に弁明タイムを挟みます。"], ["wwVoteReason", "投票理由タイム", "ON: 挙手制・最大トーナメントルールの自分の投票ターンに、投票前に理由を述べる時間（30秒）があります。一斉投票では使いません。"], ["wwVoteReveal", "投票先開示", "ON: 一斉投票のあと、誰が誰へ投票したかを開示します。OFF: 得票数だけ開示します。挙手制・最大トーナメントルールでは投票がその場で公開されるため、この設定は効きません。"]].map(([k, l, h]) => `
      <div class="field-row"><label>${l}</label>
        ${isHost ? `<button class="btn" onclick="ONW.net.toggleWw('${k}')">${game[k] ? "ON" : "OFF"}</button>` : `<span>${game[k] ? "ON" : "OFF"}</span>`}
      </div>
      <p class="night-step__hint">${h}</p>`).join("")}
      <div class="field-row"><label>初日占い</label>
        ${isHost ? `<button class="btn" onclick="ONW.net.cycleWw('wwFirstDivine')">${{ none: "なし", normal: "あり", random: "ラン白" }[game.wwFirstDivine] || "ラン白"}</button>` : `<span>${{ none: "なし", normal: "あり", random: "ラン白" }[game.wwFirstDivine] || "ラン白"}</span>`}
      </div>
      <p class="night-step__hint">ラン白: 初日にランダムな非人狼1人が「人狼ではない」と占い師に分かります。</p>
      <div class="field-row"><label>決選弁明の方式</label>
        ${isHost ? `<button class="btn" onclick="ONW.net.cycleWw('wwDefenseStyle')">${game.wwDefenseStyle === "all" ? "全員同時" : "一人ずつ"}</button>` : `<span>${game.wwDefenseStyle === "all" ? "全員同時" : "一人ずつ"}</span>`}
      </div>
      <p class="night-step__hint">一人ずつ: 候補が順番に1人30秒、その間は本人だけ発言できます。全員同時: 候補全員が発言できる60秒です。</p>
      ${row("同数リミット（回）", game.wwTieLimit ?? 2, "ONW.net.changeWwTieLimit(-1)", "ONW.net.changeWwTieLimit(1)")}
      <p class="night-step__hint">同数が何回続いたら決着させるか（決選投票の同数も数えます）。</p>
      <div class="field-row"><label>同数リミット到達時</label>
        ${isHost ? `<button class="btn" onclick="ONW.net.cycleWw('wwTieAction')">${game.wwTieAction === "random" ? "ランダムで1人追放" : "追放なし"}</button>` : `<span>${game.wwTieAction === "random" ? "ランダムで1人追放" : "追放なし"}</span>`}
      </div>
      <div class="field-row"><label>投票方式</label>
        ${isHost ? `<button class="btn" onclick="ONW.net.cycleWw('wwVoteStyle')">${{ simul: "一斉投票", handFree: "挙手制自由投票", handOrder: "挙手制順番投票", maxTournament: "最大トーナメントルール" }[game.wwVoteStyle] || "一斉投票"}</button>` : `<span>${{ simul: "一斉投票", handFree: "挙手制自由投票", handOrder: "挙手制順番投票", maxTournament: "最大トーナメントルール" }[game.wwVoteStyle] || "一斉投票"}</span>`}
      </div>
      <p class="night-step__hint">挙手制は、挙手した順（自由）またはランダムな起点から番号順（順番）に、1人ずつ投票します。最大トーナメントルールは、番号順に1人ずつ、投票前に質疑応答をしてから投票します。</p>` : "";
    // ゲームモードの切替（モード設定セクションの中身。設定メニューの並びではルール設定の直下に置く）
    // ※ 作者指示（2026-12-08）で一時的に非表示: 下のほうの sec("secMode", ...) の描画を止め、ONW.WW_LOCKED（js/state.js）で
    //    ww の部屋・保存データも ONW として扱うようにしている。再開するときは、描画とフラグの両方を戻すこと
    const modeBlock = `
      <h3 class="set-sub">ゲームモード</h3>
      <div class="field-row"><label>ゲームモード</label>
        ${isHost ? `<button class="btn" onclick="ONW.net.toggleGameMode()">${game.gameMode === "ww" ? "人狼モード" : "ワンナイト人狼"}</button>` : `<span>${game.gameMode === "ww" ? "人狼モード" : "ワンナイト人狼"}</span>`}
      </div>
      <p class="night-step__hint">人狼モードは、複数日にわたる通常の人狼です（5〜15人）。役職は人狼・狂人・占い師・霊媒師・騎士・村人だけです。</p>`;
    const presets = isHost ? ONW.settings.listPresets() : [];
    const presetUi = isHost ? `
      <h3 class="set-sub">マイルール</h3>
      <div class="chat-input">
        <input class="onw-input" maxlength="20" placeholder="ルール名" value="${esc(game.presetName)}" oninput="ONW.game.presetName=this.value">
        <button class="btn" onclick="ONW.net.savePreset()">今のルールを保存</button>
      </div>
      ${presets.length ? presets.map((p, i) => game.renameIdx === i ? `
        <div class="result-role"><span style="flex:1;"><input class="onw-input" maxlength="20" placeholder="新しいルール名" value="${esc(game.renameText)}" oninput="ONW.game.renameText=this.value" onkeydown="if(event.key==='Enter')ONW.net.commitRename()"></span>
          <span><button class="btn" onclick="ONW.net.commitRename()">決定</button> <button class="btn" onclick="ONW.net.cancelRename()">やめる</button></span>
        </div>` : `
        <div class="result-role"><span>${esc(p.name)}</span>
          <span><button class="btn" onclick="ONW.net.loadPreset(${i})">読み込む</button> <button class="btn" onclick="ONW.net.updatePreset(${i})">更新</button> <button class="btn" onclick="ONW.net.startRename(${i})">名前変更</button> <button class="btn" onclick="ONW.net.copyPresetCode(${i})">コードコピー</button> <button class="btn" onclick="ONW.net.showCode(${i})">コード表示</button> <button class="btn" onclick="ONW.net.deletePreset(${i})">削除</button></span>
        </div>`).join("") : `<p class="night-step__hint">保存したルールはまだありません。</p>`}
      <h3 class="set-sub">ルールコード</h3>
      <p class="night-step__hint">コードを友達に送ると、同じルールを読み込めます。</p>
      <div class="btn-row"><button class="btn" onclick="ONW.net.showCode(null)">今のルールのコードを出す</button></div>
      ${game.codeText ? `<div class="chat-input"><input class="onw-input" readonly value="${esc(game.codeText)}" onclick="this.select()"><button class="btn" onclick="ONW.net.copyCode()">コピー</button></div>` : ""}
      <div class="chat-input">
        <input class="onw-input" placeholder="ルールコードを貼り付け" value="${esc(game.importText)}" oninput="ONW.game.importText=this.value">
        <button class="btn" onclick="ONW.net.importCode()">読み込む</button>
      </div>
      ${game.codeMsg ? `<p class="night-step__hint">${esc(game.codeMsg)}</p>` : ""}` : "";
    // 設定は「人数 / 役職 / タイマー / システム / アドオン / ルール / モード」に分け、見出しを押すと開く（役職設定の中の 配役設定 / 詳細設定 / アサイン設定 は、上に重なるメニューで開く）
    // アドオン設定セクションの中身（js/addons.js の登録表から描く。カテゴリ・項目は登録を足すだけで増える）
    // ベータ役職だけは階層メニュー（カテゴリ → 陣営 → 役職）で開く: ここでは行だけを出し、押すと重ねメニュー（#addon-overlay）が出る。
    // それ以外のカテゴリは従来どおり、この場に項目を並べる。
    const addonBlock = ONW.addons ? ONW.addons.categories.map((cat) => {
      const defs = ONW.addons.defsIn(cat.id);
      if (cat.id === "beta_roles" && defs.length) {
        const on = defs.filter((d) => ONW.addons.isOn(game, d.id)).length;
        return `${cat.desc ? `<p class="night-step__hint">${esc(cat.desc)}</p>` : ""}
      <button class="set-tab" onclick="ONW.ui.openAddonMenu('${cat.id}')"><span>${esc(cat.name)}</span><span class="rg-count">${defs.length}件中 ${on}件ON</span><span class="set-tab__go">›</span></button>`;
      }
      return `<h3 class="set-sub">${esc(cat.name)}</h3>
      ${cat.desc ? `<p class="night-step__hint">${esc(cat.desc)}</p>` : ""}
      ${defs.length ? defs.map((d) => `
      <div class="field-row"><label>${esc(ONW.addons.label(d))}</label>
        ${isHost ? `<button class="btn" onclick="ONW.net.toggleAddon('${d.id}')">${ONW.addons.isOn(game, d.id) ? "ON" : "OFF"}</button>` : `<span>${ONW.addons.isOn(game, d.id) ? "ON" : "OFF"}</span>`}
      </div>${d.desc ? `<p class="night-step__hint">${esc(d.desc)}</p>` : ""}`).join("") : `<p class="night-step__hint">${cat.id === "beta_roles" ? "ベータ役職はまだありません。" : "項目はまだありません。"}</p>`}`;
    }).join("") : "";
    const addonOnCount = ONW.addons ? ONW.addons.enabledIds(game).length : 0;
    const page = game.setPage === "secMode" && ONW.WW_LOCKED ? null : (game.setPage || null), sub = game.roleSetPage || null, PT = { secPeople: "人数設定", secRoles: "役職設定", secTimer: "タイマー設定", secSys: "システム設定", secAddon: "アドオン設定", secRule: "ルール設定", secMode: "モード設定" };
    // 人狼モードの配役一覧（役職設定セクションで出す。配役は人数で決まる）
    const wwDeckList = game.gameMode === "ww" && ONW.wwDeckFor ? (() => { const d = ONW.wwDeckFor(game.villageSize) || []; return ["werewolf", "madman", "seer", "medium", "knight", "villager"].map((r) => ({ name: ONW.wwRoleName(r), n: d.filter((x) => x === r).length })).filter((x) => x.n > 0); })() : [];
    const pageTitle = PT[page] || "";
    const sec = (key, title, summary, inner) => {
      if (!page) return `<button class="set-tab" onclick="ONW.ui.setPage('${key}')"><span>${title}</span><span class="rg-count">${summary}</span><span class="set-tab__go">›</span></button>`;
      return page === key ? `<div class="set-sec__body">${inner}</div>` : "";
    };
    return `
      <div class="settings-modal" onclick="if(event.target===this)ONW.ui.toggleSettings()">
      <div class="settings-panel settings-panel--modal"><div class="x-bar">${page ? `<button class="x-back" type="button" onclick="ONW.ui.setBack()">‹ 戻る</button>` : "<span></span>"}<button class="x-close" type="button" aria-label="閉じる" title="閉じる" onclick="ONW.ui.toggleSettings()">✕</button></div>
        <h2>${page ? pageTitle : "ルーム設定"}</h2>
        ${page ? "" : `<p class="night-step__hint">${isHost ? "変更したルールは自動で保存され、次回のルーム作成時に復元されます。" : "ホストが設定を変更できます。"}</p>`}
        ${sec("secPeople", "人数設定", game.gameMode === "ww" ? `${game.villageSize}人村 / CPU${game.cpuCount}人` : `${game.villageSize}人村 / 墓地${game.graveCount}枚 / CPU${game.cpuCount}人`, game.gameMode === "ww" ? `
          ${row("何人村", game.villageSize, "ONW.net.changeSetting('villageSize',-1)", "ONW.net.changeSetting('villageSize',1)")}
          <p class="night-step__hint">人狼モードは5〜15人です。参加者（CPUも含む）が${game.villageSize}人まで入れます。定員を超えて入った人は観戦側になります。配役は「役職設定」で確認できます。</p>
          ${row("CPU人数", game.cpuCount, "ONW.net.changeSetting('cpuCount',-1)", "ONW.net.changeSetting('cpuCount',1)")}` : `
          ${row("何人村", game.villageSize, "ONW.net.changeSetting('villageSize',-1)", "ONW.net.changeSetting('villageSize',1)")}
          <p class="night-step__hint">参加者（CPUも含む）が${game.villageSize}人まで入れます。定員を超えて入った人は観戦側になります。</p>
          ${row("墓地の枚数", game.graveCount, "ONW.net.changeSetting('graveCount',-1)", "ONW.net.changeSetting('graveCount',1)")}
          ${row("CPU人数", game.cpuCount, "ONW.net.changeSetting('cpuCount',-1)", "ONW.net.changeSetting('cpuCount',1)")}`)}
        ${sec("secRoles", "役職設定", game.gameMode === "ww" ? `${game.villageSize}人村の配役` : (game.assignOn ? `アサインON ${have}→${need}枚` : `${have}/${need}枚`), game.gameMode === "ww" ? `
          <h3 class="set-sub">配役（${game.villageSize}人）</h3>
          ${wwDeckList.map((x) => `<div class="result-role"><span>${x.name}</span><span>${x.n}人</span></div>`).join("")}
          <p class="night-step__hint">人狼モードの配役は人数で決まります。人数は「人数設定」で変えられます。</p>` : `
          <p class="night-step__hint">押すと、画面の上に重なってメニューが出ます。</p>
          <button class="set-tab" onclick="ONW.ui.openRoleMenu('deck')"><span>配役設定</span><span class="rg-count">${have}/${need}枚</span><span class="set-tab__go">›</span></button>
          <button class="set-tab" onclick="ONW.ui.openRoleMenu('detail')"><span>詳細設定</span><span class="rg-count">役職ごとの設定</span><span class="set-tab__go">›</span></button>
          <button class="set-tab" onclick="ONW.ui.openRoleMenu('assign')"><span>アサイン設定</span><span class="rg-count">${game.assignOn ? "ON" : "OFF"}</span><span class="set-tab__go">›</span></button>
          <button class="set-tab" onclick="ONW.ui.openRoleMenu('tf')"><span>変化候補一覧</span><span class="rg-count">光・闇・銀の候補・変化率・最大人数</span><span class="set-tab__go">›</span></button>
          <p class="night-step__hint">試合が始まる前に、現在の配役を画像にして保存・共有できます。</p>
          ${deckPngBtns()}`)}
        ${sec("secTimer", "タイマー設定", `夜${game.timers.night}秒・昼${game.timers.day}秒`, game.gameMode === "ww" ? timersWw : timers)}
        ${sec("secSys", "システム設定", "", `
          ${game.gameMode === "ww" ? "" : `
          <div class="field-row"><label>狂人昇格</label>
            ${isHost ? `<button class="btn" onclick="ONW.net.toggleFake()">${game.fakeWolfWhenNoWolf ? "ON" : "OFF"}</button>` : `<span>${game.fakeWolfWhenNoWolf ? "ON" : "OFF"}</span>`}
          </div>
          <p class="night-step__hint">ON: 最終盤面に人狼がいないとき、狂人1人が人狼判定に昇格します。</p>
          <div class="field-row"><label>変化公開</label>
            ${isHost ? `<button class="btn" onclick="ONW.net.toggleOpt('revealTransforms')">${game.revealTransforms ? "ON" : "OFF"}</button>` : `<span>${game.revealTransforms ? "ON" : "OFF"}</span>`}
          </div>
          <p class="night-step__hint">ON: 昼の開始時に「変化前 → 変化後」の役職名を公開します（誰が変化したかは分かりません）。</p>
          <div class="field-row"><label>手動配役を変化公開に表示</label>
            ${isHost ? `<button class="btn" onclick="ONW.net.toggleOpt('revealManualRoles')">${game.revealManualRoles ? "ON" : "OFF"}</button>` : `<span>${game.revealManualRoles ? "ON" : "OFF"}</span>`}
          </div>
          <p class="night-step__hint">ON: 配役した役職（変化していないカード）も、変化公開に「光の使徒 → 占い師」のように変化先として並べます（人狼陣営は闇の化身、第三陣営は銀色の影から）。どれが本当に変化したのか分からなくなります。ガイドの「現在の配役」も、昼の開始までは変化役にまとめて表示されます。変化公開がONのときだけ働きます。</p>
          <div class="field-row"><label>勝利の乗っ取り演出</label>
            ${isHost ? `<button class="btn" onclick="ONW.net.toggleOpt('winLadderFx')">${game.winLadderFx !== false ? "ON" : "OFF"}</button>` : `<span>${game.winLadderFx !== false ? "ON" : "OFF"}</span>`}
          </div>
          <p class="night-step__hint">ON: 結果発表で、成立した勝利が陣営の乗っ取りごとに低い順（人狼陣営勝利 → 妖狐陣営勝利 …）に貼り重ねられて出ます。OFF: 最終的な勝利だけをすぐに出します。</p>
          <div class="field-row"><label>吹き出しチャット</label>
            ${isHost ? `<button class="btn" onclick="ONW.net.toggleOpt('bubbleChat')">${game.bubbleChat === true ? "ON" : "OFF"}</button>` : `<span>${game.bubbleChat === true ? "ON" : "OFF"}</span>`}
          </div>
          <p class="night-step__hint">ON: チャットの発言を、アイコンと名前つきの吹き出しで表示します（自分の発言は右側）。OFF: 今までの「名前: 発言」の表示です。</p>
          <div class="field-row"><label>行動完了ボタン</label>
            ${isHost ? `<button class="btn" onclick="ONW.net.toggleOpt('actionDoneBtn')">${game.actionDoneBtn ? "ON" : "OFF"}</button>` : `<span>${game.actionDoneBtn ? "ON" : "OFF"}</span>`}
          </div>
          <p class="night-step__hint">ON: 夜・朝・夕（投票）が無限時間になり、生きている全員が「行動完了」を押したら次のフェーズへ進みます（昼の議論は今までどおりタイマー。何もする行動がなくても押してください。死亡した人は押さなくてよく、CPUはすぐ完了扱いです。誰が完了したかは他の人に見えません）。OFF: 今までどおりタイマーで進みます。</p>`}
          ${isHost && (game.debugOn || (ONW.debug && ONW.debug.allowed())) ? `<div class="field-row"><label>中継サーバー</label>
            <button class="btn" onclick="ONW.net.toggleTurnRelay()">${game.turnRelay === "metered" ? "Metered" : "Cloudflare"}</button>
          </div>
          <p class="night-step__hint">直接つながらない相手同士をつなぐ中継サーバーです。Cloudflare は無料枠が大きく推奨（資格情報が取れないときは自動で Metered に落ちます）。切り替えは、新しくつなぐ接続と再接続から効きます。</p>` : ""}
          ${ONW.sound ? `<div class="field-row"><label>サウンド</label>
            <button class="btn" onclick="ONW.sound.toggleMute()">${ONW.sound.muted() ? "ミュート中" : "ON"}</button>
          </div>
          <div class="field-row"><label>BGM音量</label>
            <input type="range" min="0" max="100" step="1" value="${ONW.sound.bgmVol()}" oninput="ONW.sound.setBgmVol(this.value)" style="flex:1">
          </div>
          <div class="field-row"><label>SE音量</label>
            <input type="range" min="0" max="100" step="1" value="${ONW.sound.seVol()}" oninput="ONW.sound.setSeVol(this.value)" style="flex:1">
            <button class="btn" onclick="ONW.sound.se('card_flip')">試聴</button>
          </div>
          <p class="night-step__hint">BGM・効果音の設定は、この端末だけのものです（ブラウザに保存されます。ルーム設定とは別）。左上の🔊ボタンから開く音量パネルでも、同じ設定を変えられます（連動します）。</p>` : ""}
          ${isHost && (game.debugOn || (ONW.debug && ONW.debug.allowed())) ? `<div class="field-row"><label>デバッグモード</label>
            <button class="btn" onclick="ONW.debug.toggle()">${game.debugOn ? "ON" : "OFF"}</button>
          </div>
          <p class="night-step__hint">ON: ホストが役職の固定・CPUの能力先・投票先の指定などを行えます。ONの間は参加者全員の画面に「デバッグモード中」と表示されます。</p>` : ""}`)}
        ${sec("secAddon", "アドオン設定", addonOnCount ? `${addonOnCount}件ON` : "", addonBlock)}
        ${sec("secRule", "ルール設定", game.gameMode === "ww" ? "人狼モードのルール" : "マイルール・コード", `${wwRules}${presetUi}`)}
      </div>
      </div>`;
  }

  // ---- ルーム（ロビー）----
  const STATUS = { host: ["ホスト", "st-host"], waiting: ["準備中", "st-wait"], ready: ["準備完了", "st-ready"], result: ["結果確認中", "st-result"], playing: ["試合中", "st-wait"], offline: ["接続切れ", "st-wait"] };
  ui.renderLobby = function renderLobby(game) {
    const all = game.lobbyPlayers || [], isHost = ONW.net.isHost;
    const players = all.filter((p) => !p.spec), specs = all.filter((p) => p.spec);   // 観戦ONの人は参加者の下へ
    const total = players.length + (game.cpuCount || 0);
    const size = game.villageSize || 4, need = ONW.assign.need(game), have = ONW.assign.have(game);   // 双子1枚設定の相方ぶんを含む実効枚数
    const guests = players.filter((p) => p.status !== "host");
    const allReady = guests.every((p) => p.status === "ready");
    const asg = ONW.assign.check(game), ok = game.gameMode === "ww" ? (total === size && size >= 5 && size <= 15 && allReady) : (total === size && asg.ok && allReady);   // 人狼モードは配役が人数で決まる / アサイン設定ON: 配役設定の枚数は候補なので、配役数以上あればよい
    const me = all[game.meIndex] || {};
    const badge = (st) => { const [t, cls] = STATUS[st] || STATUS.waiting; return `<span class="st ${cls}">${t}</span>`; };
    // 名前の左にアイコン（画像があれば画像、無ければ頭文字の丸）
    const A = ONW.account;
    const plName = (p) => `<span class="pl">${ONW.profile.link(p.uid, p.name, `${A.avatarHtml(p.name, { uid: p.uid, v: p.av }, "av--sm")}<span>${esc(p.name)}</span>`)}</span>`;
    // ロビーの名前: 人間の名前を押すとメニューが重なって出る。ホストは（自分以外）操作メニュー + プロフィール、自分とホスト以外は「プロフィールを見る」だけ（見られる相手のときのみ）
    const lobbyName = (p) => {
      const idx = all.indexOf(p), inner = `${A.avatarHtml(p.name, { uid: p.uid, v: p.av }, "av--sm")}${ONW.achievements && ONW.achievements.lobbyNameHtml ? ONW.achievements.lobbyNameHtml(esc(p.name), p.achv) : `<span>${esc(p.name)}</span>`}`;
      const menu = (idx !== game.meIndex && isHost) || !!(p.uid && A && A.activeUser && A.activeUser()) || (idx === game.meIndex && streamAllowed());   // 自分は、配信用文字サイズを切り替えられる人ならプロフィールが見られなくてもメニューが開く
      return `<span class="pl">${menu ? `<span class="pf-link" role="button" tabindex="0" onclick="ONW.ui.openPlayerMenu(${idx})">${inner}</span>` : inner}</span>`;
    };
    const canInvite = !!(A && A.activeUser && A.activeUser());
    let hint = "";
    if (isHost) hint = game.gameMode === "ww" ? (total !== size ? `あと${size - total}人必要です（CPUを増やして補えます）。` : !allReady ? "全員が「準備完了」になると開始できます。" : "開始できます。") : total < size ? `あと${size - total}人必要です（CPUを増やして補えます）。` : !asg.ok ? (game.assignOn ? `アサイン設定がONですが、候補の枚数が足りません（配役${need}枚 / 候補${have}枚）。` : `配役の枚数が合っていません（必要${need}枚 / 現在${have}枚）。`) : !allReady ? "全員が「準備完了」になると開始できます。" : "開始できます。";
    else if (me.spec) hint = total >= size ? "満員のため観戦で入りました。空きが出たら「観戦 OFF」で参加できます。" : "観戦で参加します。ホストの開始を待っています…";
    else hint = me.status === "ready" ? "準備完了です。ホストの開始を待っています…" : "準備ができたら「準備完了」を押してください。";
    const wwDeck = game.gameMode === "ww" && ONW.wwDeckFor ? ONW.wwDeckFor(size) : null;
    const wwDeckText = wwDeck ? ["werewolf", "madman", "seer", "medium", "knight", "villager"].map((r) => { const n = wwDeck.filter((x) => x === r).length; return n ? `${ONW.wwRoleName(r)}${n}` : null; }).filter(Boolean).join("・") : "";
    const summary = wwDeck ? `人狼モード / ${size}人（${wwDeckText}） / 夜${game.timers.night}秒・議論${game.timers.day}秒・投票${game.timers.vote}秒` : `${size}人村 / 墓地${game.graveCount}枚${game.assignOn ? " / アサインON" : ""} / 夜${game.timers.night}秒・議論${game.timers.day}秒・投票${game.timers.vote}秒`;
    return `
      <section class="panel night-step lobby-panel">
        <button type="button" class="lobby-corner lobby-corner--exit" onclick="ONW.main.goToTitle()" aria-label="退出"><span class="lobby-corner__ic">↩</span><span class="lobby-corner__tx">退出</span></button>
        <div class="lobby-corner-group">
          ${ONW.net.code ? `<button type="button" class="lobby-corner" onclick="ONW.ui.tapLobbyChat()"><span class="lobby-corner__ic">💬</span><span class="lobby-corner__tx">チャット</span></button>` : ""}
          ${canInvite ? `<button type="button" class="lobby-corner" onclick="ONW.ui.toggleInvite()"><span class="lobby-corner__ic">👥</span><span class="lobby-corner__tx">招待</span></button>` : ""}
        </div>
        <p class="lede">部屋コード（友達に教えてください）</p>
        <div class="room-code-row">${roomCodeHtml("lobby", "night-step__role")}<button class="btn tf-chip room-code-copy" onclick="ONW.ui.copyRoomCode(this)">コピー</button></div>
        <h2>参加者 ${total}/${size}</h2>
        <div class="lobby-scroll">
        <div class="lobby-list">${players.map((p) => `<div class="result-role">${lobbyName(p)}<span>${badge(p.status)}</span></div>`).join("")}
        ${Array.from({ length: game.cpuCount || 0 }, (_, i) => { const cn = (game.cpuNames && game.cpuNames[i]) || `CPU${i + 1}`; const inner = `${A.avatarHtml(cn, {}, "av--sm")}${ONW.achievements && ONW.achievements.lobbyNameHtml ? ONW.achievements.lobbyNameHtml(esc(cn), (game.cpuLobbyAchv || [])[i] || null) : esc(cn)}`; return `<div class="result-role"><span class="pl"><span class="pf-link" role="button" tabindex="0" onclick="ONW.ui.openCpuMenu(${i})">${inner}</span></span><span><span class="st st-cpu">CPU</span></span></div>`; }).join("")}
        ${isHost && total < size ? Array.from({ length: size - total }, () => `<div class="result-role cpu-add-row"><button type="button" class="cpu-add" onclick="ONW.net.changeSetting('cpuCount',1)" aria-label="CPUを追加" title="CPUを追加"><span class="cpu-add__plus" aria-hidden="true">＋</span></button><span><span class="st st-cpu">CPU</span></span></div>`).join("") : ""}</div>
        </div>
        <h2 class="${specs.length ? "" : "spec-none"}">観戦者 ${specs.length}</h2><div class="lobby-scroll spec-scroll"><div class="lobby-list">${specs.map((p) => `<div class="result-role">${lobbyName(p)}<span class="st st-spec">観戦</span></div>`).join("")}</div></div>
        <p class="night-step__hint">ルール: ${summary}</p>
        <p class="night-step__hint lobby-hint">${hint}</p>
        <div class="lobby-actions">
          ${isHost ? `<button class="btn" onclick="ONW.ui.toggleSettings()">ルーム設定</button>` : `<span class="lobby-actions__blank"></span>`}
          ${ui.hasLastResult(game) ? `<button class="btn" onclick="ONW.ui.openResultReview()">前回の結果を見る</button>` : `<span class="lobby-actions__blank"></span>`}
          ${isHost
            ? `<button class="btn btn--primary" ${ok ? "" : "disabled"} onclick="ONW.net.startGame()">ゲーム開始</button>`
            : me.spec ? `<span class="lobby-actions__blank"></span>` : `<button class="btn btn--primary" onclick="ONW.net.setReady(${me.status === "ready" ? "false" : "true"})">${me.status === "ready" ? "準備を取り消す" : "準備完了"}</button>`}
          <button class="btn btn--spec ${me.spec ? "on" : ""}" onclick="ONW.net.setSpectate(${me.spec ? "false" : "true"})">観戦 ${me.spec ? "ON" : "OFF"}</button>
        </div>
        ${game.showSettings ? settingsPanel(game, isHost, total) : ""}
      </section>`;
  };

  // ---- ロビー: 名前を押したときの操作メニュー（ホストだけ。#app の外に重ねるので、ロビーが再描画されても閉じない）----
  let pmName = null;   // メニューを開いている人の名前（人数や並びが変わっても同じ人を指すため、番号ではなく名前で覚える）
  let pmCpu = null;   // メニューを開いているCPUの番号（0始まり）。人間と同時には開かない
  const pmIndex = () => (ONW.game.lobbyPlayers || []).findIndex((p) => p.name === pmName);
  ui.openPlayerMenu = function (idx) {
    const g = ONW.game, p = (g.lobbyPlayers || [])[idx];
    if (g.phase !== ONW.PHASE.LOBBY || !p) return;
    if ((idx === g.meIndex || !ONW.net.isHost) && !(p.uid && ONW.account && ONW.account.activeUser && ONW.account.activeUser()) && !(idx === g.meIndex && streamAllowed())) return;   // 自分・ホスト以外は、プロフィールを見られる相手のときだけ（ゲストモード中は見られない）。自分だけは配信用文字サイズの設定でも開く
    pmName = p.name; pmCpu = null;
    ui.refreshPlayerMenu();
  };
  // ロビー: CPUの名前を押したときのメニュー。参加者・ホストとも装備実績（実績名と、その実績の役職）が見れる。
  // ホストだけ、ここで名前変更とCPU外しができる（名前変更はここだけ。外すとCPU人数が自動で減る）
  ui.openCpuMenu = function (i) {
    const g = ONW.game;
    if (g.phase !== ONW.PHASE.LOBBY || !(i >= 0 && i < (g.cpuCount || 0))) return;
    pmName = null; pmCpu = i;
    ui.refreshPlayerMenu();
  };
  ui.closePlayerMenu = function () { pmName = null; pmCpu = null; const w = document.getElementById("pm-overlay"); if (w) w.remove(); };
  /** 開いているメニューを最新のロビーの状態で描き直す（相手が抜けた / 試合が始まったら閉じる） */
  ui.refreshPlayerMenu = function () {
    if (pmCpu !== null) {
      const g = ONW.game, i = pmCpu;
      if (g.phase !== ONW.PHASE.LOBBY || !(i < (g.cpuCount || 0))) { ui.closePlayerMenu(); return; }
      let w = document.getElementById("pm-overlay");
      if (!w) {
        w = document.createElement("div");
        w.id = "pm-overlay";
        w.onclick = (e) => { if (e.target === w) ui.closePlayerMenu(); };
        document.body.appendChild(w);
      }
      const cn = (g.cpuNames && g.cpuNames[i]) || `CPU${i + 1}`;
      w.innerHTML = `<div class="pm-card" role="dialog" aria-modal="true">
      <div class="pm-title">${esc(cn)}</div><button class="x-close" type="button" aria-label="閉じる" title="閉じる" onclick="ONW.ui.closePlayerMenu()">✕</button>
      ${ONW.achievements && ONW.achievements.menuHtml ? ONW.achievements.menuHtml((g.cpuLobbyAchv || [])[i] || null) : ""}
      ${ONW.net.isHost ? `<button class="btn pm-btn" onclick="ONW.ui.pmCpuRename()">名前変更</button>
      <button class="btn pm-btn pm-btn--danger" onclick="ONW.ui.pmCpuRemove()">CPUを外す</button>` : ""}
    </div>`;
      return;
    }
    if (pmName === null) return;
    const g = ONW.game, idx = pmIndex(), p = (g.lobbyPlayers || [])[idx];
    const host = ONW.net.isHost, canProf = !!(p && p.uid && ONW.account && ONW.account.activeUser && ONW.account.activeUser());
    const streamBtn = idx === g.meIndex && streamAllowed();   // 配信用文字サイズ（試験版）: 自分のメニューだけ、デバッグをONにできる人だけ
    if (g.phase !== ONW.PHASE.LOBBY || !p || ((idx === g.meIndex || !host) && !canProf && !streamBtn)) { ui.closePlayerMenu(); return; }
    let w = document.getElementById("pm-overlay");
    if (!w) {
      w = document.createElement("div");
      w.id = "pm-overlay";
      w.onclick = (e) => { if (e.target === w) ui.closePlayerMenu(); };
      document.body.appendChild(w);
    }
    const offline = p.status === "offline", prof = canProf;
    w.innerHTML = `<div class="pm-card" role="dialog" aria-modal="true">
      <div class="pm-title">${esc(p.name)}</div><button class="x-close" type="button" aria-label="閉じる" title="閉じる" onclick="ONW.ui.closePlayerMenu()">✕</button>
      ${ONW.achievements && ONW.achievements.menuHtml ? ONW.achievements.menuHtml(p.achv) : ""}
      ${host && idx !== g.meIndex ? `<button class="btn pm-btn" ${offline ? "disabled" : ""} onclick="ONW.ui.pmTransfer()">ホスト譲渡</button>
      <button class="btn pm-btn" onclick="ONW.ui.pmSpectate()">${p.spec ? "観戦 OFF にする（参加に戻す）" : "観戦 ON にする"}</button>
      <button class="btn pm-btn pm-btn--danger" onclick="ONW.ui.pmKick()">キック</button>` : ""}
      ${prof ? `<button class="btn pm-btn" onclick="ONW.ui.pmProfile()">プロフィールを見る</button>` : ""}
      ${streamBtn ? `<button class="btn pm-btn" onclick="ONW.ui.toggleStreamText()">配信用文字サイズ（試験版） ${ui.streamTextOn() ? "ON" : "OFF"}</button>` : ""}
    </div>`;
  };
  ui.pmTransfer = function () {
    const i = pmIndex(); if (i < 0) return;
    ui.closePlayerMenu();
    ui.confirmTransfer(i);
  };
  ui.pmSpectate = function () {
    const g = ONW.game, i = pmIndex(), p = (g.lobbyPlayers || [])[i];
    if (!p || !ONW.net.isHost) return;
    const total = (g.lobbyPlayers || []).filter((q) => !q.spec).length + (g.cpuCount || 0);
    if (p.spec && total >= (g.villageSize || 4)) { window.alert("定員に達しているため、参加に戻せません。"); return; }
    ONW.net.setSpectateOf(i, !p.spec);
    ui.closePlayerMenu();
  };
  ui.pmKick = function () {
    const i = pmIndex(), p = (ONW.game.lobbyPlayers || [])[i];
    if (!p || !ONW.net.isHost) return;
    if (!window.confirm(`「${p.name}」さんをルームからキックしますか？`)) return;
    ui.closePlayerMenu();
    ONW.net.kickPlayer(i);
  };
  ui.pmProfile = function () {
    const p = (ONW.game.lobbyPlayers || [])[pmIndex()];
    if (!p) return;
    ui.closePlayerMenu();
    ONW.profile.open(p.uid, p.name);
  };
  ui.pmCpuRename = function () {
    if (pmCpu === null || !ONW.net.isHost) return;
    ONW.net.renameCpu(pmCpu);   // メニューは開いたまま（配布し直しで新しい名前・実績に描き直る）
  };
  ui.pmCpuRemove = function () {
    const g = ONW.game, i = pmCpu;
    if (i === null || !ONW.net.isHost || !(i < (g.cpuCount || 0))) return;
    const cn = (g.cpuNames && g.cpuNames[i]) || `CPU${i + 1}`;
    if (!window.confirm(`「${cn}」を外しますか？（CPUの人数が1人減ります）`)) return;
    ui.closePlayerMenu();
    ONW.net.removeCpu(i);
  };
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") ui.closePlayerMenu(); });

  /** 霊界チャット（観戦者・昼中に死亡した人）: 「議論」「霊界」の切り替えと入力欄 */
  /** ロビー: ホスト譲渡（確認ダイアログ → 部屋設定ごと相手へ引き継ぐ） */
  ui.confirmTransfer = function (idx) {
    const p = (ONW.game.lobbyPlayers || [])[idx];
    if (!p || !ONW.net.isHost) return;
    if (confirm(`ホストを「${p.name}」さんに譲渡しますか？\n部屋の設定はそのまま引き継がれます。`)) ONW.net.transferHost(idx);
  };

  ui.canGhost = () => !!(ONW.net && ONW.net.canGhost && ONW.net.canGhost());
  /** マイクラ版と同じく、議論と霊界のタブ分けはしない（霊界の発言は見える人にだけ同じ欄に流れる） */
  ui.chatTabs = function () { return ""; };
  /** テレパシーの相手（自分以外の成分メンバー）の名前 */
  ui.tpPartners = function (game) {
    const map = {}; (game.others || []).forEach((o) => { map[o.id] = o.name; });
    return (game.myTelepathy || []).filter((id) => id !== ONW.net.myId()).map((id) => map[id] || "?");
  };
  /** テレパシー送信が有効な状態か（成分に入っている生存者で、テレパシーモード中） */
  ui.tpActive = function (game) { return !!(game && game.tpMode && game.myTelepathy && game.myTelepathy.length > 1 && !game.isDead && !game.isSpectator); };
  /** テレパシーモード中の入力欄プレースホルダ（誰に届くか一目で分かるように） */
  ui.tpPlaceholder = function (game) { return `テレパシーで送信（${ui.tpPartners(game).join("・")}にだけ届きます）`; };
  /** テレパシーの送信先切り替え（人狼ジャッジメント式）。接続の成分に入っている生存者だけに出る。送信先は g.tpMode（false=全体チャット / true=テレパシー）。
   *  テレパシーモード中は「誰にだけ届くか」の注記も出す（全体チャットと間違えて秘密を喋る事故を防ぐ） */
  ui.whisperActive = function (game) { return !!(game && game.whisperMode && game.myWhisper && !game.isDead && !game.isSpectator); };
  ui.tpToggle = function (game) {
    const tp = game.myTelepathy && game.myTelepathy.length >= 2 && !game.isDead && !game.isSpectator;
    const wh = game.myWhisper && !game.isDead && !game.isSpectator;   // 囁き: 送信できる囁やく狂人本人だけに切り替えが出る
    if (!tp && !wh) return "";
    const mode = ui.whisperActive(game) ? "whisper" : game.tpMode && tp ? "tp" : "main";
    return `<div class="tp-toggle"><div class="chat-tabs"><button class="btn${mode === "main" ? " btn--on" : ""}" onclick="ONW.ui.setChatMode('main')">全体チャット</button>${tp ? `<button class="btn${mode === "tp" ? " btn--on" : ""}" onclick="ONW.ui.setChatMode('tp')">テレパシー</button>` : ""}${wh ? `<button class="btn${mode === "whisper" ? " btn--on" : ""}" onclick="ONW.ui.setChatMode('whisper')">囁き</button>` : ""}</div>${mode === "tp" ? `<p class="tp-note">テレパシー中： ${esc(ui.tpPartners(game).join("・"))} にだけ届きます</p>` : mode === "whisper" ? `<p class="tp-note">囁き中： 人狼判定のプレイヤーなど、見える人にだけ匿名で届きます</p>` : ""}</div>`;
  };
  /** 送信先の切り替え: 画面全体を作り直さず、切り替えボタンと入力欄だけをその場で直す（大きいチャットを開いたままでも、下書きを消さずに切り替えられる） */
  ui.setTpMode = function (on) { const g = ONW.game; if (!g) return; g.tpMode = !!on; if (on) g.whisperMode = false; ui.syncTpUi(); };
  ui.setChatMode = function (mode) { const g = ONW.game; if (!g) return; g.tpMode = mode === "tp"; g.whisperMode = mode === "whisper"; ui.syncTpUi(); };
  ui.syncTpUi = function () {
    const g = ONW.game; if (!g) return;
    document.querySelectorAll(".tp-toggle").forEach((el) => { const h = ui.tpToggle(g); if (h) el.outerHTML = h; });
    const tp = ui.tpActive(g), wh = ui.whisperActive(g), blocked = !!g.muzzled && !tp && !wh;   // 口封じが止めるのは全体チャットだけ（テレパシー・囁きは口封じ無効）
    ["chat-in", "chat-in-big"].forEach((id) => {
      const inp = document.getElementById(id); if (!inp) return;
      const row = inp.closest(".chat-input"), btn = row ? row.querySelector("button") : null;
      if (row) row.classList.toggle("tp-on", tp || wh);
      inp.disabled = blocked;
      inp.placeholder = wh ? "囁きで送信（見える人にだけ匿名で届きます）" : tp ? ui.tpPlaceholder(g) : blocked ? "🤐 あなたは口封じされています" : "";
      if (btn) btn.disabled = blocked;
    });
  };
  /** 観戦者・死亡者向けの入力欄（送信すると自動で霊界チャットになる） */
  ui.ghostInput = function (game) {
    if (!ui.canGhost()) return "";
    return `<div class="chat-input"><input id="chat-in" class="onw-input" maxlength="300" placeholder="発言（霊界チャット: 観戦者と死亡者にだけ届きます）" onkeydown="ONW.co.chatEnter(event)"><button class="btn" onclick="ONW.co.sendChat()">送信</button></div>`;
  };
  ui.renderSpectate = function renderSpectate(game) {
    return `
      <section class="panel">
        <h2>観戦中</h2>
        <p class="lede">全員の役職と行動が見えます。発言は霊界チャットになり、観戦者と死亡した人にだけ届きます。</p>
        <div id="spec-info" class="spec-info"></div>
        ${ui.chatTabs(game)}
        <div id="chat-log" class="chat-log" onclick="ONW.ui.openChat()"></div>
        ${ui.ghostInput(game)}
        <div class="btn-row"><button class="btn" onclick="ONW.main.goToTitle()">退出</button></div>
      </section>`;
  };

  /** 観戦ONのホストの試合中の画面（進行はホストが握るのでスキップボタンを出す） */
  ui.renderHostSpectate = function renderHostSpectate(game) {
    return `
      <section class="panel">
        <h2>観戦中（ホスト）</h2>
        <p class="lede">観戦ONで開始したため、試合には参加せず見ています。全員の役職と行動が見えます。</p>
        <div id="spec-info" class="spec-info"></div>
        ${ui.chatTabs(game)}
        <div id="chat-log" class="chat-log" onclick="ONW.ui.openChat()"></div>
        ${ui.ghostInput(game)}
      </section>`;
  };

  // ---- 観戦者向け: 全員の役職・夜の行動・投票 ----
  ui.toggleSpecInfo = function () { const g = ONW.game; g.specInfoOpen = g.specInfoOpen === false; const el = document.getElementById("spec-info"); if (el) el.__html = null; ui.updateSpecInfo(); };
  /**
   * 観戦者の「夜ログ」: ヘッダーの1行だけが場所を取り、中身は背景半透明で上に重ねる（チャットの位置が動かない）。
   * 役職の一覧はここには出さない（役職の変化は、テーブルのカードを押すと見られる → ui.showRoleHistory）
   */
  ui.updateSpecInfo = function () {
    const el = document.getElementById("spec-info");
    if (!el) return;
    const g = ONW.game, info = g.specInfo, open = g.specInfoOpen !== false;
    const row = (l, r) => `<div class="si-row"><span class="si-l">${l}</span><span class="si-r">${r}</span></div>`;
    let body = "";
    if (info) {
      const live = info.night && info.sels.length ? `<div class="si-h">夜の選択（朝に実行）</div>${info.sels.map((x) => row(`${esc(x.name)} <small class="rs-dim">${esc(ONW.roles.getInfo(x.role).name)}</small>`, esc(x.text))).join("")}` : "";
      const votes = info.dict ? `<div class="si-h">独裁処刑</div>${row(esc(info.dict.by), `→ <strong>${esc(info.dict.target)}</strong>${info.dict.coup ? ` <span class="rs-dim">（反逆の狂人 ${(info.dict.rebels || []).map(esc).join("、")} のクーデター: 独裁者が処刑されます）</span>` : ""}`)}` : info.vote ? `<div class="si-h">投票状況（変更あり）</div>${info.votes.map((v) => row(esc(v.from), v.to ? `→ <strong>${esc(v.to)}</strong>${v.w > 1 ? ` <span class="rs-dim">(${v.w}票)</span>` : ""}` : v.x ? '<span class="rs-dead">投票無効</span>' : '<span class="rs-dim">未投票</span>')).join("")}` : "";
      const log = info.log.length ? `<div class="si-h">夜の行動ログ</div>${info.log.map((t) => `<div class="si-log">${esc(t)}</div>`).join("")}` : "";
      const mimicInfo = (info.mimicInfo || []).length ? `<div class="si-h">役職情報</div>${info.mimicInfo.map((x) => `<div class="si-log">模倣の人狼 ${esc(x.by)} は ${x.grave ? "墓地から引いたあと " : ""}${esc(x.role)} の能力を模倣していました。</div>`).join("")}` : "";
      const cloneInfo = (info.cloneInfo || []).length ? `<div class="si-h">役職情報</div>${info.cloneInfo.map((x) => `<div class="si-log">クローン ${esc(x.by)} は ${x.grave ? "墓地から引いたあと " : ""}${esc(x.role)}と思い込んでいました。</div>`).join("")}` : "";
      const personaInfo = (info.personaInfo || []).length ? `<div class="si-h">役職情報</div>${info.personaInfo.map((x) => `<div class="si-log">ペルソナ ${esc(x.by)} は ${x.role ? `${esc(x.role)} の仮面を被っていました。` : "仮面を被っていませんでした。"}</div>`).join("")}` : "";
      const trailInfo = (info.trailInfo || []).length ? `<div class="si-h">役職情報</div>${info.trailInfo.map((x) => `<div class="si-log">開拓者 ${esc(x.by)} は ${esc(x.name)}の運命を歩んでいました。</div>`).join("")}` : "";
      const mind = (info.mind || []).length ? `<div class="si-h">昼の行動（心眼の人狼）</div>${info.mind.map((x) => row(`${esc(x.by)} → ${esc(x.target)}`, x.role ? `最終役職: <strong>${esc(ONW.roles.getInfo(x.role).name)}</strong>` : "")).join("")}` : "";
      const libra = info.libra ? `<div class="si-h">昼の行動（天秤）</div>${row(esc(info.libra.by), `→ <strong>${esc(info.libra.a)}</strong> と <strong>${esc(info.libra.b)}</strong> に投票対象を制限`)}` : "";   // 観戦者には、使った人と選ばれた2人を出す
      const predict = (info.predict || []).length ? `<div class="si-h">昼の行動（予想屋）</div>${info.predict.map((x) => row(esc(x.by), `→ <strong>${esc(x.text)}</strong> と予想`)).join("")}` : "";   // 観戦者には、予想屋が決めた予想を出す（投票が始まるまで選び直せるので、そのときの最新）
      const wagerer = (info.wagerer || []).length ? `<div class="si-h">昼の行動（勝負師）</div>${info.wagerer.map((x) => row(esc(x.by), `→ <strong>${esc(x.text)}</strong>`)).join("")}` : "";   // 観戦者には、勝負師が決めた予想を出す（昼時間中なら選び直せるので、そのときの最新）
      const sense = (info.sense || []).length ? `<div class="si-h">昼の行動（感覚の占い師）</div>${info.sense.map((x) => row(`${esc(x.by)} → ${esc(x.target)}`, x.key ? `気配: <strong>${esc(ONW.senseSeer.feelLabel(x.key))}</strong>` : "")).join("")}` : "";   // 観戦者には、使った事実と感じた気配を出す（観戦者は全員の役職が見える）
      const photo = (info.photo || []).length ? `<div class="si-h">昼の行動（三月なのか）</div>${info.photo.map((x) => row(`${esc(x.by)} → ${esc(x.target)}`, x.key ? `写真の気配: <strong>${esc(({ village: "村人陣営", wolf: "人狼陣営", third: "第三陣営" })[x.key] || "")}</strong>` : "")).join("")}` : "";   // 観戦者には、撮影した事実と写った気配を出す
      const rnm = (r) => esc(ONW.roles.getInfo(r).name), FAIL = { target_locked: "ロックされて失敗", aa_blocked: "ロックされて失敗", dead: "対象が先に死亡" };
      const eraser = (info.eraser || []).length ? `<div class="si-h">抹消（抹消の人狼）</div>${info.eraser.map((x) => row(`${esc(x.by)} → ${esc(x.target)}`, x.before ? (x.before === x.after ? `<span class=\"rs-dim\">変化なし</span>` : `<strong>${rnm(x.before)}</strong> → <strong>${rnm(x.after)}</strong>`) : `<span class="rs-dim">${esc(FAIL[x.fail] || "まだ抹消されていません")}</span>`)).join("")}` : "";
      const sl = info.seal || { rows: [], sealed: [] };
      const seal = sl.rows.length || sl.sealed.length ? `<div class="si-h">封印（封印の狂人）</div>${sl.rows.map((x) => row(`${esc(x.by)}${x.target ? ` → ${esc(x.target)}` : ""}`, x.fail ? `<span class="rs-dim">封印されていたため失敗</span>` : "封印しました")).join("")}${sl.sealed.length ? row("封印されている人", `<strong>${sl.sealed.map(esc).join("、")}</strong>`) : ""}` : "";
      const major = (info.major || []).length ? `<div class="si-h">救済（少佐）</div>${info.major.map((x) => row(`${esc(x.by)} → ${esc(x.target)}`, x.before ? (x.before === x.after ? `<span class="rs-dim">変化なし</span>` : `<strong>${rnm(x.before)}</strong> → <strong>${rnm(x.after)}</strong>`) : `<span class="rs-dim">${esc(x.fail === "target_locked" ? "ロックされていて失敗" : x.fail === "aa_blocked" ? "特殊な力で失敗" : x.fail === "dead" ? "昼になる前に死亡" : x.fail === "sealed" ? "封印されていて失敗" : "まだ救済されていません")}</span>`)).join("")}` : "";
      const finger = (info.finger || []).length ? `<div class="si-h">初期役職の確認（指読み）</div>${info.finger.map((x) => row(esc(x.by), (x.targets || []).map((y) => `${esc(y.name)}: <strong>${rnm(y.role)}</strong>`).join("、") || `<span class="rs-dim">まだ確認していません</span>`)).join("")}` : "";   // 観戦者には、確認した人と見えた役職を出す（蜃気狼はランダムに見えた役職）
      body = live + votes + mind + sense + photo + libra + predict + wagerer + eraser + major + finger + seal + log + mimicInfo + cloneInfo + personaInfo + trailInfo || `<div class="si-log">まだ記録はありません。</div>`;
    }
    const html = `<div class="night-info__head"><span>夜ログ</span><button class="cb-toggle" onclick="ONW.ui.toggleSpecInfo()">${open ? "▾ 閉じる" : "▸ 開く"}</button></div>` +
      (open && info ? `<div class="si-body">${body}</div>` : "");
    if (el.__html === html) return;
    const old = el.querySelector(".si-body"), top = old ? old.scrollTop : 0;
    el.__html = html; el.innerHTML = html;
    const nb = el.querySelector(".si-body"); if (nb) nb.scrollTop = top;
  };

  /** 観戦者がテーブルのカードを押したとき: そのカードの役職が どう変わってきたか を重ねて表示する */
  ui.closeRoleHistory = function () { const w = document.getElementById("rh-overlay"); if (w) w.remove(); };
  ui.showRoleHistory = function (k) {
    const g = ONW.game, info = g.specInfo;
    if (!info) return;
    const isP = k.startsWith("p:"), id = k.slice(2);
    const o = isP ? info.players.find((p) => String(p.id) === id) : info.center[+id];
    if (!o) return;
    const name = isP ? o.name : `墓地${+id + 1}`;
    const rl = (r) => `<span class="t-${ONW.roles.getInfo(r).team}">${esc(ONW.roles.getInfo(r).name)}</span>`;
    const rls = (r) => `<span class="t-${ONW.roles.getInfo(r).team}">${esc(ONW.chemical ? ONW.chemical.shortName(r) : ONW.roles.getInfo(r).name)}</span>`;   // ケミカル2枚表記は変化役だけ省略形（光＆銀(+ケ)、変化後は (+ケミカル)）
    const step = (label, html) => `<div class="rh-step"><span class="rh-l">${label}</span><span class="rh-r">${html}</span></div>`;
    const steps = [];
    const chemIni = isP && o.chem ? `${o.chem.from ? `${rls(o.chem.from)} → ` : ""}${rls(o.chem.ini)}` : "";
    const cliTag = isP && o.client ? "(+クライアント)" : "";
    const chemCur = isP && o.chem ? rls(o.chem.cur || o.chem.ini) : "";
    if (o.from) steps.push(step("変化前", rl(o.from)));
    steps.push(step(o.from ? "変化後（配られた役職）" : "配られた役職", (chemIni ? `${rls(o.ini)}＆${chemIni}${ONW.chemical ? ONW.chemical.tagForRoles([o.ini, o.chem.ini]) : "(+ケミカル)"}` : rl(o.ini)) + cliTag));
    if (!o.cur) steps.push(step("夜の後", '<span class="rs-dim">夜はまだ明けていません</span>'));
    else if (o.cur === o.ini && (!o.chem || (o.chem.cur || o.chem.ini) === o.chem.ini)) steps.push(step("夜の後", `${chemCur ? `${rls(o.cur)}＆${chemCur}(+ケミカル)` : rl(o.cur)} <span class="rs-dim">（変化なし）</span>`));
    else steps.push(step("夜の後", chemCur ? `${rls(o.cur)}＆${chemCur}(+ケミカル)` : rl(o.cur)));
    ui.closeRoleHistory();
    const w = document.createElement("div");
    w.id = "rh-overlay";
    w.onclick = (e) => { if (e.target === w) ui.closeRoleHistory(); };
    w.innerHTML = `<div class="rh-box" role="dialog" aria-modal="true">
      <div class="rh-head"><span class="${isP ? "rs-pl" : ""}">${esc(name)}${isP && o.cpu ? '<small class="cb-cpu">CPU</small>' : ""}${isP && o.dead ? " 💀" : ""}</span><button class="btn" onclick="ONW.ui.closeRoleHistory()">閉じる</button></div>
      <div class="rh-sub">役職の変化</div>${steps.join("")}</div>`;
    document.body.appendChild(w);
  };

  /**
   * スキップ（ホストのみ）: タイマーをダブルタップ → 画面の上に「このターンスキップしますか？ はい/いいえ」を重ねる。
   * position:fixed の重ねだけなので、画面（レイアウト）はずれない。
   */
  const SKIP_PHASES = ["online_role", "online_night", "online_morning", "online_day", "online_vote"];
  const skipPhase = (game) => game.phase === "online_spectate" && game.specPhase ? game.specPhase : game.phase;   // 観戦中のホストは自分の画面用に phase が online_spectate へ化け、実フェーズは specPhase にある（再接続・再同期のたびに化けるので、実フェーズで判定しないとスキップが押せなくなる）
  const canSkip = (game) => ONW.net.isHost && SKIP_PHASES.includes(skipPhase(game));   // inGame フラグが落ちていても、試合フェーズならタイマーのダブルタップで進められる（1人+CPU復帰時の壊れた部屋対策）
  // ホスト用スキップボタンの表示同期: 正常な進行中は出さない（右下で変化公開などに被るため。作者要望）。
  // フェーズのタイマーが尽きた（remain<=0）のにフェーズが2秒以上進まない＝詰まったときだけ出す。ダブルタップの保険として残す
  let skipOtPhase = null, skipOtSince = 0, skipOtTimer = 0;
  const syncSkipBtn = () => {   // 毎秒の updateTimer から呼ばれる（読み込み時にタイマーを置くと検証ハーネスが終わらない）
    const b = document.getElementById("skip-btn"); if (!b) return;
    const g = ONW.game, ph = skipPhase(g);
    const over = canSkip(g) && typeof g.remain === "number" && g.remain <= 0;
    if (!over) { skipOtPhase = null; skipOtSince = 0; b.hidden = true; return; }
    if (skipOtPhase !== ph) { skipOtPhase = ph; skipOtSince = Date.now(); }
    if (Date.now() - skipOtSince >= 2000) { b.hidden = false; return; }
    b.hidden = true;
    if (!skipOtTimer) skipOtTimer = setTimeout(() => { skipOtTimer = 0; syncSkipBtn(); }, 2100);   // タイマーが止まって updateTimer が来なくても、2秒後に必ず出し直す（一回きりのタイマーなので検証ハーネスは終わる）
  };
  ui.closeSkip = function () { const el = document.getElementById("skip-confirm"); if (el) el.remove(); ui._skipPhase = null; };
  ui.openSkip = function () {
    const g = ONW.game;
    if (!canSkip(g)) { syncSkipBtn(); return; }   // 出ているのに押せない状態（ホストでなくなった・フェーズが変わった等）では、ボタンをすぐ消す
    if (document.getElementById("skip-confirm")) return;
    const wrap = document.createElement("div");
    wrap.id = "skip-confirm";
    wrap.innerHTML = `<div class="sc-box" role="dialog" aria-modal="true"><p class="sc-q">このターンスキップしますか？</p>
      <div class="sc-btns"><button class="btn btn--primary" onclick="ONW.ui.confirmSkip()">はい</button><button class="btn" onclick="ONW.ui.closeSkip()">いいえ</button></div>
      <div class="sc-jump">${[["morning", "朝に"], ["settle", "昼前に"], ["day", "昼に"], ["vote", "夕に"]].map(([k, l]) => `<button class="btn" ${ONW.net.stageIdx() >= ONW.net.JUMP_TARGET[k] ? "disabled" : ""} onclick="ONW.ui.jumpSkip('${k}')">${l}</button>`).join("")}</div>
      <button class="btn sc-abandon" onclick="ONW.ui.confirmAbandon()">廃村</button>
      <button class="btn sc-abandon sc-tolobby" onclick="ONW.ui.confirmToLobby()">ロビーに戻る</button></div>`;
    // 外側タップでは閉じない（ダブルタップ直後のクリックが背景に当たって即消えるため）。「いいえ」を押すまで残る
    document.body.appendChild(wrap);
    ui._skipPhase = skipPhase(g);
  };
  /** 廃村: 試合を打ち切って全員をルームへ戻す（押し間違い防止に、もう一度確認する） */
  ui.confirmAbandon = function () {
    const g = ONW.game, same = ui._skipPhase === skipPhase(g);
    if (!window.confirm("廃村にしますか？\nこの試合は勝者も敗者もなしで終わり、最終結果（廃村）が表示されます。")) return;
    ui.closeSkip();
    if (same && canSkip(g)) ONW.net.abandonGame();
  };
  /** ロビーに戻る: 試合を打ち切って、結果発表を出さずに全員をすぐロビーへ戻す（押し間違い防止に、もう一度確認する） */
  ui.confirmToLobby = function () {
    const g = ONW.game, same = ui._skipPhase === skipPhase(g);
    if (!window.confirm("ロビーに戻りますか？\nこの試合は結果発表なしで終わり、全員がロビーに戻ります。")) return;
    ui.closeSkip();
    if (same && canSkip(g)) ONW.net.abandonToLobby();
  };
  /** 朝に / 昼前に / 昼に / 夕に: その時点まで一気に進める（先へ進むだけ） */
  ui.jumpSkip = function (key) {
    const g = ONW.game, same = ui._skipPhase === skipPhase(g);
    ui.closeSkip();
    if (same && canSkip(g)) ONW.net.jumpTo(key);
  };
  ui.confirmSkip = function () {
    const g = ONW.game, same = ui._skipPhase === skipPhase(g);
    ui.closeSkip();
    if (same && canSkip(g)) ONW.net.hostNext();   // 確認中にフェーズが変わっていたら何もしない（二重スキップ防止）
  };
  /** 画面が切り替わった / ホストでなくなったら確認を閉じる（render のたびに呼ぶ） */
  ui.updateSkip = function (game) {
    syncSkipBtn();   // 描画のたびにボタンの表示も合わせる（tick が止まっていると updateTimer が来ず、押せないボタンが残るため）
    if (document.getElementById("skip-confirm") && (!canSkip(game) || ui._skipPhase !== skipPhase(game))) ui.closeSkip();
  };
  // タイマー（ヘッダーの残り時間 / PC版の大きなタイマー）のダブルタップを拾う。dblclick はスマホで不安定なので自前で判定
  (function () {
    let last = 0, lx = 0, ly = 0;
    document.addEventListener("pointerup", (e) => {
      if (e.button > 0 || !e.target.closest || !e.target.closest("#phase-label, #big-timer")) { last = 0; return; }
      const now = Date.now();
      if (now - last < 400 && Math.abs(e.clientX - lx) < 40 && Math.abs(e.clientY - ly) < 40) { last = 0; ui.openSkip(); }
      else { last = now; lx = e.clientX; ly = e.clientY; }
    });
  })();

  const hostBtn = (label, extra = "") => ONW.net.isHost
    ? `<button class="btn btn--primary" ${extra} onclick="ONW.net.hostNext()">${label}</button>`
    : `<p class="night-step__hint">ホストの進行を待っています…</p>`;

  /**
   * 配役の演出: 山札 → 墓地のカード → 各プレイヤーのアイコンへ配る → 自分のカードが裏返る
   * （裏面 → 変化前の役職 → 変化後の役職）。全部CSSアニメ。再描画されても
   * 経過時間ぶん負のdelayで続きから再生するので、途中で再描画が入っても最初からにならない。
   */
  /** 役職アイコン: img/roles/<役職ID>.png（背景透過）を陣営色の地に載せる。画像が無ければ何も出さない。
   *  読み込みが終わるまでは隠しておく（画像が無い役職で、404が返るまでの間だけ陣営色の地＝第三陣営なら白い塊が
   *  カードのめくり中に見えてしまうため。読み込めたときだけ出す） */
  ui.roleIcon = function (role, cls = "") {
    const team = ONW.roles.getInfo(role).team;
    return `<span class="role-icon role-icon--${team} role-icon--none ${cls}"><img src="img/roles/${role}.png" alt="" onload="this.parentNode.classList.remove('role-icon--none')" onerror="this.parentNode.classList.add('role-icon--none');this.remove()"></span>`;
  };
  /** 配役演出の長さ(秒)。ホストの自動進行（演出が終わって5秒後に夜へ）にも使う */
  ui.dealDuration = function (graveCount, playerCount, hasLover) {
    return 0.4 + 0.3 * graveCount + 0.2 + 0.28 * playerCount + 0.5 + 0.4 + 1.6 + (hasLover ? 1.6 : 0) + 0.9;
  };
  /** 配役演出の「めくれる瞬間」にカードめくり SE を合わせる。
   *  配布画面は CSS アニメーションだけで描かれ、stage.paint のめくれ検出（sound.noteFlip）が効かないため、ここで予約して鳴らす。
   *  times は dealStart 基準のめくり時刻（秒）。まだ来ていないものだけ予約し、過ぎたもの（途中参加・再入室で途中から見た場合）は鳴らさない
   *  （stage 側の「初回同期では鳴らさない」方針に合わせる）。再描画で何度呼ばれても、同じ配布（dealStart）では1回だけ予約する */
  ui.dealFlipSe = function (game, times) {
    try {
      if (!ONW.sound || !game || !game.dealStart) return;
      if (ui._dealSeFor === game.dealStart) return;
      ui._dealSeFor = game.dealStart;
      const ds = game.dealStart, elapsed = (Date.now() - ds) / 1000;
      (times || []).forEach((t) => {
        const d = t - elapsed;
        if (d < -0.15) return;   // すでにめくれたあとは鳴らさない
        setTimeout(() => { if (ONW.sound && ONW.game && ONW.game.dealStart === ds) ONW.sound.se("card_flip"); }, Math.max(0, d * 1000));
      });
    } catch (e) { /* 音でゲームを止めない */ }
  };
  /** 配役演出の「カードが席に着地する瞬間」にカードを配る・置く SE（se_deal）を合わせる。
   *  dealFlipSe と同じ考え方の予約方式（配布画面は CSS アニメのみで stage.paint を通らない）。
   *  times は dealStart 基準の着地時刻（秒）= 各カードの飛び始め（animation-delay）＋飛行時間（通常 0.55s / 自分の大きなカードは 0.75s）。
   *  めくり SE（flip1 以降）とは時間帯が重ならない。過ぎた時刻（途中参加・再入室）は鳴らさず、同じ配布では1回だけ予約する */
  ui.dealPlaceSe = function (game, times) {
    try {
      if (!ONW.sound || !game || !game.dealStart) return;
      if (ui._dealPlaceSeFor === game.dealStart) return;
      ui._dealPlaceSeFor = game.dealStart;
      const ds = game.dealStart, elapsed = (Date.now() - ds) / 1000;
      (times || []).forEach((t) => {
        const d = t - elapsed;
        if (d < -0.15) return;   // すでに着地したあとは鳴らさない
        setTimeout(() => { if (ONW.sound && ONW.game && ONW.game.dealStart === ds) ONW.sound.se("deal"); }, Math.max(0, d * 1000));
      });
    } catch (e) { /* 音でゲームを止めない */ }
  };
  ui.renderOnlineRole = function renderOnlineRole(game) {
    const info = ONW.roles.getInfo(game.myRole);
    const from = game.myFrom ? ONW.roles.getInfo(game.myFrom) : null;
    const G = game.graveCount || 0, others = game.others || [];
    const N = others.length + 1;
    const elapsed = game.dealStart ? (Date.now() - game.dealStart) / 1000 : 99;
    const D = (t) => `animation-delay:${(t - elapsed).toFixed(2)}s;`;           // 経過ぶん進める
    const t0 = 0.4, gStep = 0.3, pStep = 0.28;
    const gEnd = t0 + gStep * G;
    const pStart = gEnd + 0.2;
    const dealEnd = pStart + pStep * N + 0.5;
    const flip1 = dealEnd + 0.4;                      // 裏面 → 最初の表
    const flip2 = flip1 + 1.6;                        // 変化前 → 変化後（変化がなければ 役職 → 恋人 がここ）
    const amnDeal = game.myRole === "amnesia";   // 記憶喪失: 配布時は伏せたまま（夜に「？？？」でめくれる。タイトル・説明・知っている2人も配布では出さない）
    const lover = !!game.myLover;                     // 恋人（重複役職）: 役職のカードのあとに「恋人」へめくれる
    const mpP = game.myRole === "multi_personality" && game.myMp ? game.myMp : null;   // 多重人格: 役職の面のあとに初期人格（村人/狂人）の面でめくれる（作者メモ: 夜に初期人格として自分のカードがめくれている）
    const flipM = (from ? flip2 : flip1) + 1.6;       // 人格の面にめくれる時刻
    const flipL = (mpP ? flipM + 1.6 : from ? flip2 + 1.6 : flip2);       // 恋人にめくれる時刻
    const doneAt = amnDeal ? dealEnd + 0.9 : (lover ? flipL : mpP ? flipM : from ? flip2 : flip1) + 0.9;
    game.rbDealAt = game.dealStart ? game.dealStart + doneAt * 1000 : 0;   // 役職確認(📕)は、配布結果と案内文が出る時刻から出す（めくれる前に役職が見えないように）
    const mpInfo = mpP ? ONW.roles.getInfo(mpP) : null;
    const loverInfo = ONW.roles.getInfo("lover");
    const chemName = (c) => c.role === "amnesia" || c.role === "drunk" ? "？？？" : (ONW.chemical ? ONW.chemical.shortName(c.role) : ONW.roles.getInfo(c.role).name);
    const chemTitle = game.myChem ? `${game.myChem.map((c) => `<span class="t-${ONW.roles.getInfo(c.role).team}">${esc(chemName(c))}</span>`).join("＆")}` : "";   // 配布時は (+ケ)/(+ケミカル) を付けない（作者指示 2026-12-13。リザルトでは付ける）
    const graves = Array.from({ length: G }, (_, i) =>
      `<div class="dl-slot"><div class="dl-card dl-fly" data-fly style="${D(t0 + gStep * i)}"></div><span class="dl-name">墓地${i + 1}</span></div>`).join("");
    const chemCard = (c, fly) => { if (c.role === "amnesia") return `<div class="dl-card dl-fly dl-chem-card" data-fly style="${D(fly)}"></div>`; const ci = ONW.roles.getInfo(c.role), cf = c.from ? ONW.roles.getInfo(c.from) : null; return `<div class="dl-card dl-fly dl-hasflip dl-chem-card" data-fly style="${D(fly)}"><div class="dl-flipper" style="${D(flip1)}"><div class="dl-face dl-face--a dl-team-${(cf || ci).team}${(c.from || c.role) === "drunk" ? " dl-face--drunk" : ""}" style="${cf ? D(flip2 - 0.2) : ""}">${ui.roleIcon(c.from || c.role, "role-icon--face")}<b>${ui.nameBr(c.role === "amnesia" ? "？？？" : cf ? cf.name : ci.name)}</b>${cf ? "" : ui.mimicTag(c.role, c.mimic)}${cf ? "" : ui.personaMask(c.role, c.persona, D(flip1 + 1.0))}</div>${cf ? `<div class="dl-face dl-face--b dl-team-${ci.team}" style="${D(flip2)}">${ui.roleIcon(c.role, "role-icon--face")}<b>${ui.nameBr(ci.name)}</b>${ui.mimicTag(c.role, c.mimic)}${ui.personaMask(c.role, c.persona, D(flip2 + 1.0))}</div>` : ""}</div></div>`; };
    const mkPlayer = (name, idx, me) => `
      <div class="dl-player ${me ? "dl-me" : ""}">
        <div class="dl-icon">${ONW.account.avatarHtml(name, null, "av--fill")}</div>
        <div class="dl-slot">
          ${me && game.myChem ? `<div class="dl-chem">${game.myChem.map((c, i) => chemCard(c, pStart + pStep * idx + i * 0.15)).join("")}</div>` : me && amnDeal
            ? `<div class="dl-card dl-fly dl-big" data-fly style="${D(pStart + pStep * idx)}"></div>` : me
            ? `<div class="dl-card dl-fly dl-big dl-hasflip" data-fly style="${D(pStart + pStep * idx)}">
                 <div class="dl-flipper" style="${D(flip1)}">
                   <div class="dl-face dl-face--a dl-team-${(from || info).team}${(from ? game.myFrom : game.myRole) === "drunk" ? " dl-face--drunk" : ""}${(from ? game.myFrom : game.myRole) === "drunk" && game.myCocktail ? " dl-face--cocktail" : ""}" style="${from ? D(flip2 - 0.2) : mpP ? D(flipM - 0.2) : lover ? D(flipL - 0.2) : ""}">${ui.roleIcon(from ? game.myFrom : game.myRole, "role-icon--face")}<b>${ui.nameBr(game.myRole === "amnesia" ? "？？？" : from ? from.name : info.name)}</b>${from ? "" : ui.mimicTag(game.myRole, game.myMimic)}${from ? "" : ui.personaMask(game.myRole, game.myPersona, D(flip1 + 1.0))}</div>
                   ${from ? `<div class="dl-face dl-face--b dl-team-${info.team}${game.myRole === "drunk" ? " dl-face--drunk" : ""}${game.myRole === "drunk" && game.myCocktail ? " dl-face--cocktail" : ""}" style="${mpP || lover ? `animation:dl-in .25s ease-out both,dl-out .25s ease-in forwards;animation-delay:${(flip2 - elapsed).toFixed(2)}s,${((mpP ? flipM : flipL) - 0.2 - elapsed).toFixed(2)}s;` : D(flip2)}">${ui.roleIcon(game.myRole, "role-icon--face")}<b>${ui.nameBr(info.name)}</b>${ui.mimicTag(game.myRole, game.myMimic)}${ui.personaMask(game.myRole, game.myPersona, D(flip2 + 1.0))}</div>` : ""}
                   ${mpP ? `<div class="dl-face dl-face--b dl-team-${mpInfo.team}" style="${lover ? `animation:dl-in .25s ease-out both,dl-out .25s ease-in forwards;animation-delay:${(flipM - elapsed).toFixed(2)}s,${(flipL - 0.2 - elapsed).toFixed(2)}s;` : D(flipM)}">${ui.roleIcon(mpP, "role-icon--face")}<b>${ui.nameBr(mpInfo.name)}</b></div>` : ""}
                   ${lover ? `<div class="dl-face dl-face--b dl-face--love dl-team-third" style="${D(flipL)}"><span class="dl-love-mark">❤</span><b>恋人</b></div>` : ""}
                 </div>
               </div>`
            : `<div class="dl-card dl-fly" data-fly style="${D(pStart + pStep * idx)}"></div>`}
        </div>
        <span class="dl-name">${esc(name || "あなた")}${me ? "（あなた）" : ""}</span>
      </div>`;
    const players = [mkPlayer(game.myName, 0, true), ...others.map((p, i) => mkPlayer(p.name, i + 1, false))].join("");
    // SE: 自分のカードがめくれる瞬間（裏→役職 / 変化前→変化後 / →恋人）に合わせる
    const flipTimes = amnDeal ? [] : [flip1]; if (!amnDeal && from) flipTimes.push(flip2); if (mpP) flipTimes.push(flipM); if (lover) flipTimes.push(flipL);
    ui.dealFlipSe(game, flipTimes);
    // SE: カードが各席・墓地に配られて着地する瞬間（飛び始め＋飛行時間。自分の大きなカードだけ 0.75s）
    const placeTimes = [];
    for (let i = 0; i < G; i++) placeTimes.push(t0 + gStep * i + 0.55);
    for (let i = 0; i < N; i++) placeTimes.push(pStart + pStep * i + (i === 0 ? 0.75 : 0.55));
    ui.dealPlaceSe(game, placeTimes);
    return `
      <section class="panel night-step deal-stage" data-deal>
        <p class="lede">役職を配っています…</p>
        <div class="dl-deck"><div class="dl-card dl-deck-card"></div><div class="dl-card dl-deck-card"></div><div class="dl-card dl-deck-card"></div></div>
        ${G ? `<div class="dl-row dl-graves">${graves}</div>` : ""}
        <div class="dl-row dl-players">${players}</div>
        <div class="dl-result" style="${D(doneAt)}">
          ${amnDeal ? `<p class="night-step__hint">まもなく夜になります。</p>` : `
          ${ui.roleIcon(game.myRole, "role-icon--big")}
          <div class="night-step__role${game.myChem ? "" : ` t-${info.team}`}">${game.myChem ? chemTitle : info.name}</div>
          ${from ? `<p class="night-step__hint">${esc(from.name)} → ${esc(info.name)}${game.myRole === "persona" && game.myPersona && ONW.ROLE_INFO[game.myPersona] ? `（+${esc(ONW.ROLE_INFO[game.myPersona].name)}）` : ""} に変化しました。</p>` : ""}
          ${game.myRole === "persona" && game.myPersona && ONW.ROLE_INFO[game.myPersona] ? `<p class="night-step__hint">${esc(ONW.ROLE_INFO[game.myPersona].name)}の仮面を被りました。</p>` : ""}
          ${mpP ? `<p class="night-step__hint">初期人格は<strong>${mpP === "madman" ? "狂人" : "村人"}</strong>です。</p>` : ""}
          ${lover ? `<p class="night-step__hint"><strong>${esc(info.name)}</strong> に加えて <strong>恋人</strong> になっています。相方は夜に分かります。</p>` : ""}
          <p class="night-step__hint">役職説明は右上の📕でご確認ください。</p>
          `}</div>
      </section>`;
  };
  /** 観戦者（観戦ONのホスト含む）が配布の演出を見る時間か */
  ui.isSpecDeal = function (game) {
    const P = ONW.PHASE;
    if (game.phase === P.ONLINE_SPECTATE && game.isSpectator) return game.specPhase === P.ONLINE_ROLE;
    return !!(game.hostSpec && game.inGame && ONW.net.isHost && game.phase === P.ONLINE_ROLE);
  };
  /** 観戦者向けの配布演出: 全員と墓地のカードが山札から配られ、順に表になる（役職は全部見える） */
  ui.renderSpecDeal = function (game) {
    const info = game.specInfo;
    const list = info ? info.players : ((game.isSpectator ? game.boardView : game.players) || []);
    const graves = info ? info.center : [];
    const N = list.length, G = graves.length;
    const elapsed = game.dealStart ? (Date.now() - game.dealStart) / 1000 : 99;
    const D = (t) => `animation-delay:${(t - elapsed).toFixed(2)}s;`;
    const t0 = 0.4, gStep = 0.3, pStep = 0.28;
    const pStart = t0 + gStep * G + 0.2;
    const flip1 = pStart + pStep * N + 0.5 + 0.4, flip2 = flip1 + 1.6;
    const card = (o, fly) => {
      if (!o || !o.ini) return `<div class="dl-card dl-fly" data-fly style="${D(fly)}"></div>`;
      const a = o.from || o.ini, ia = ONW.roles.getInfo(a), ib = ONW.roles.getInfo(o.ini);
      const flipL = o.from ? flip2 + 1.6 : flip2;   // 恋人にめくれる時刻（役職のカードのあと）
      return `<div class="dl-card dl-fly dl-hasflip" data-fly style="${D(fly)}"><div class="dl-flipper" style="${D(flip1)}">
        <div class="dl-face dl-face--a dl-team-${ia.team}${a === "drunk" ? " dl-face--drunk" : ""}" style="${o.from ? D(flip2 - 0.2) : o.lover ? D(flipL - 0.2) : ""}"><b>${ui.nameBr(ia.name)}</b>${o.from ? "" : ui.mimicTag(o.ini, ((game.specInfo || {}).mimicMap || {})["p:" + o.id])}${o.from ? "" : ui.personaMask(o.ini, ((game.specInfo || {}).personaMap || {})["p:" + o.id], D(flip1 + 1.0))}</div>
        ${o.from ? `<div class="dl-face dl-face--b dl-team-${ib.team}${o.ini === "drunk" ? " dl-face--drunk" : ""}" style="${o.lover ? `animation:dl-in .25s ease-out both,dl-out .25s ease-in forwards;animation-delay:${(flip2 - elapsed).toFixed(2)}s,${(flipL - 0.2 - elapsed).toFixed(2)}s;` : D(flip2)}"><b>${ui.nameBr(ib.name)}</b>${ui.mimicTag(o.ini, ((game.specInfo || {}).mimicMap || {})["p:" + o.id])}${ui.personaMask(o.ini, ((game.specInfo || {}).personaMap || {})["p:" + o.id], D(flip2 + 1.0))}</div>` : ""}
        ${o.lover ? `<div class="dl-face dl-face--b dl-face--love dl-team-third" style="${D(flipL)}"><b>❤恋人</b></div>` : ""}
      </div></div>`;
    };
    const gHtml = Array.from({ length: G }, (_, i) => `<div class="dl-slot">${card(graves[i], t0 + gStep * i)}<span class="dl-name">墓地${i + 1}</span></div>`).join("");
    const pHtml = list.map((p, i) => `
      <div class="dl-player">
        <div class="dl-icon">${ONW.account.avatarHtml(p.name, null, "av--fill")}</div>
        <div class="dl-slot">${p.chem ? `<div class="dl-chem">${card(p, pStart + pStep * i)}${card({ id: p.id, ini: p.chem.ini, from: p.chem.from }, pStart + pStep * i + 0.15)}</div>` : card(p, pStart + pStep * i)}</div>
        <span class="dl-name">${esc(p.name)}</span>
      </div>`).join("");
    // SE: 観戦の配布でも、全員のカードがめくれる瞬間（flip1 / 変化は flip2 / 恋人は flipL）に合わせる。同時にめくれるので時刻ごとに1回だけ
    const specFlipTimes = new Set([flip1]);
    [...list, ...graves].forEach((o) => { if (!o) return; if (o.from) specFlipTimes.add(flip2); if (o.lover) specFlipTimes.add(o.from ? flip2 + 1.6 : flip2); });
    ui.dealFlipSe(game, [...specFlipTimes]);
    // SE: 観戦の配布でも、カードが各席・墓地に着地する瞬間に配る・置く音を合わせる（全カード通常サイズ＝飛行 0.55s）
    const specPlaceTimes = [];
    for (let i = 0; i < G; i++) specPlaceTimes.push(t0 + gStep * i + 0.55);
    for (let i = 0; i < N; i++) specPlaceTimes.push(pStart + pStep * i + 0.55);
    ui.dealPlaceSe(game, specPlaceTimes);
    return `
      <section class="panel night-step deal-stage dl-spec" data-deal>
        <p class="lede">役職を配っています…（観戦中は全員の役職が見えます）</p>
        <div class="dl-deck"><div class="dl-card dl-deck-card"></div><div class="dl-card dl-deck-card"></div><div class="dl-card dl-deck-card"></div></div>
        ${G ? `<div class="dl-row dl-graves">${gHtml}</div>` : ""}
        <div class="dl-row dl-players">${pHtml}</div>
        <div class="btn-row">${game.isSpectator ? `<button class="btn" onclick="ONW.main.goToTitle()">退出</button>` : ""}</div>
      </section>`;
  };

  /** 配役の演出を始める: 画面に収まる大きさに縮め（fitDeal）→ 山札から各スロットへの軌道を測り（placeDeal）→ 演出を開始（go） */
  ui.setupDeal = function () {
    const root = document.querySelector("[data-deal]");
    if (!root) return;
    ui.fitDeal(root);
    ui.placeDeal(root);
    root.classList.add("go");
  };

  /** 配役の演出を、画面からはみ出さない最大の大きさにする（スクロールさせない）。
   *  css の --dk（0.3〜1）を下げて、カード・余白・文字をまとめて縮める。1 のままで収まるなら何もしない（今までと同じ大きさ） */
  ui.fitDeal = function (root) {
    root = root || document.querySelector("[data-deal]");
    const app = document.getElementById("app");
    if (!root || !app) return;
    const cs = getComputedStyle(app);
    const avail = app.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
    if (!(avail > 0)) return;
    const fits = (k) => { root.style.setProperty("--dk", k.toFixed(3)); return root.offsetHeight <= avail && root.scrollWidth <= root.clientWidth + 1; };
    if (fits(1)) return;   // そのままで収まる（今までと同じ大きさ）
    // 収まる最大の大きさを二分探索する（人数が多いと、小さくした途端に折り返しが減って高さがガクンと変わるので、比例計算ではなく実測で探す）
    let lo = 0.3, hi = 1;
    for (let i = 0; i < 9; i++) { const mid = (lo + hi) / 2; if (fits(mid)) lo = mid; else hi = mid; }
    root.style.setProperty("--dk", lo.toFixed(3));
  };

  /** 山札から各スロットへ飛ぶ軌道（--dx/--dy）を実測して入れる。（画面の大きさが変わったときも、これだけやり直す）
   *  ・出発点は山札の「いちばん上のカード」（手前に見えている1枚）
   *  ・配る順が早いカードほど手前（z-index が大きい）にして、山札の上から順に1枚ずつ取って配っているように見せる */
  ui.placeDeal = function (root) {
    root = root || document.querySelector("[data-deal]");
    if (!root) return;
    const stack = root.querySelectorAll(".dl-deck-card");
    const top = stack[stack.length - 1];
    const deck = top.getBoundingClientRect(), cs = getComputedStyle(top);
    const fly = Array.from(root.querySelectorAll("[data-fly]"));
    fly.forEach((el) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty("--dx", `${deck.left + deck.width / 2 - (r.left + r.width / 2)}px`);
      el.style.setProperty("--dy", `${deck.top + deck.height / 2 - (r.top + r.height / 2)}px`);
      el.style.setProperty("--dw", `${top.offsetWidth}px`);
      el.style.setProperty("--dh", `${top.offsetHeight}px`);
      el.style.setProperty("--df", cs.fontSize);
    });
    fly.map((el, i) => ({ el, i, t: parseFloat(el.style.animationDelay) || 0 }))
      .sort((a, b) => (a.t - b.t) || (a.i - b.i))
      .forEach((x, rank) => { x.el.style.zIndex = String(500 - rank); });
  };
  // 画面の大きさが変わったとき（全画面にした・戻した・端末を回した）も、配役の演出を収め直す
  if (!ui._dealResizeBound) {
    ui._dealResizeBound = true;
    const refit = () => { const root = document.querySelector("[data-deal]"); if (root) { ui.fitDeal(root); ui.placeDeal(root); } };
    window.addEventListener("resize", refit);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { refit(); });   // Webフォントの読み込み完了で行の高さが変わったら測り直す
    window.addEventListener("orientationchange", () => setTimeout(refit, 250));
    document.addEventListener("fullscreenchange", () => setTimeout(refit, 150));
  }

  /** ロビーの参加者リストの高さは実際の人数ぶん（上限6行。2列表示のときは上限3行）を土台に、
   *  中身がそれより大きいときは中身の高さまで広げておく。このあと fitMenu がパネル全体を画面に
   *  収める縮小（zoom）を決め、本調整で画面からはみ出す分だけを切り戻すので、「画面に収まる
   *  （zoomの下限まで含む）」かぎりはスクロールなしで全員見える。収まらない分だけリストの中が
   *  スクロールし、ボタンの裏には出ない（作者報告 2026-12-10）。
   *  baseOnly=true のときは「土台の高さ決め」だけを行い、画面（#app）への合わせ込み（縮める）は
   *  しない。render では 土台 → fitMenu → 本調整 の順で呼ぶ: fitMenu が箱の正しい高さで測れるように
   *  するためで、順序が逆だと過渡状態の寸法で誤判定して箱を潰しすぎる（作者報告 2026-12-10） */
  ui.fitLobbyScroll = function (baseOnly) {
    const sc = document.querySelector(".lobby-scroll:not(.spec-scroll)");
    const sp = document.querySelector(".lobby-scroll.spec-scroll");
    if (!sc && !sp) return;
    const rows = Array.from(document.querySelectorAll(".lobby-scroll .result-role"));
    if (!rows.length) return;
    const list = sc && sc.querySelector(".lobby-list");
    const grid = list && window.getComputedStyle(list).display === "grid";
    // 参加者・観戦者の両方の行の中で一番高い行にそろえる（実績ラベル付きの行は高い）
    const maxH = Math.max.apply(null, rows.map((r) => r.offsetHeight || 0));
    if (!maxH) return;
    // 高さは実際の人数ぶんにする（作者報告 2026-12-18: 常時6行・観戦2行ぶん取ると、非全画面で
    // 高さが足りないときに参加者リストが切れてスクロールになる。「人数で調整」）。
    // 上限は従来どおり参加者6行（2列時は3行）・観戦者2行で、それを超えた分は中でスクロールする。
    // 観戦者0人のときは見出しごと高さを取らない（以前はボタン位置固定のため箱を残していたが、
    // 人数で調整する形に変えたので、観戦の付け外しで下のボタン位置は人数ぶん動く）
    const scRows = sc ? sc.querySelectorAll(".result-role").length : 0;
    const spRows = sp ? sp.querySelectorAll(".result-role").length : 0;
    if (sc) sc.style.height = (maxH * Math.max(1, Math.min(scRows, grid ? 3 : 6)) + 2) + "px";
    if (sp) {
      sp.style.height = spRows ? (maxH * Math.min(spRows, 2) + 2) + "px" : "0px";
      sp.style.display = spRows ? "" : "none";
      const head = sp.previousElementSibling;
      if (head && head.tagName === "H2") head.style.display = spRows ? "" : "none";
    }
    // 中身が箱より大きいときは、箱を中身の高さまで広げておく（土台）。fitMenu がこの高さで測って
    // 縮小（zoom）を決めるので、人数が多いときも「収まるかぎり全員見える」ようになる。
    // （以前は6人以下だけが対象で、7人以上は常に6行ぶんに固定されていた）
    if (sc) {
      for (let i = 0; i < 4; i++) {
        const over = sc.scrollHeight - sc.clientHeight;
        if (over <= 0) break;
        sc.style.height = (parseFloat(sc.style.height) + over) + "px";
      }
    }
    if (baseOnly) return;   // ここから先は画面への合わせ込み。fitMenu の後に本調整として呼ぶ
    // 最後に実物で確かめて落ち着かせる: パネルが画面（#app）の下端からはみ出していたら、その分だけ参加者リストを
    // 縮めて必ず収める。逆に、画面に余裕が残っているのに中身がはみ出している場合は、余裕のぶんだけ広げ直す。
    // はみ出し・余裕はパネルと #app の実寸（getBoundingClientRect の下端どうしの差）で測る:
    // scrollHeight は中身が短くても clientHeight 未満にならないため、余裕の検出には使えない。
    // 測定誤差や縮小（zoom）の丸めで数pxずれるのを吸収するため、両方向を交互に繰り返して収束させる。
    // はみ出したままだと、下に貼り付くボタン行（.lobby-actions: sticky・不透明）が「ルール: ○人村…」とヒントの行に重なって隠してしまう（作者報告 2026-12-08）。
    // fitMenu の縮小（--mk）が決まったあとにリストが伸びる場合（上の拡張など）でも、ここで必ず収め直す
    if (sc && document.body.classList.contains("menu-fit")) {
      const app = document.getElementById("app"), panel = document.querySelector(".lobby-panel");
      if (app && panel) {
        const mk = parseFloat(window.getComputedStyle(panel).zoom) || 1;   // 画面側の寸法はリスト側の寸法に直してから使う
        for (let i = 0; i < 6; i++) {
          const overV = panel.getBoundingClientRect().bottom - app.getBoundingClientRect().bottom;   // はみ出し量（見た目の寸法。負なら余裕）
          if (overV > 0.5) {
            const cur = parseFloat(sc.style.height) || sc.clientHeight || 0;
            if (cur > 90) {   // リストを潰しすぎない下限
              sc.style.height = Math.max(90, cur - Math.ceil(overV / mk) - 1) + "px";
              continue;
            }
            const spCur = sp && spRows ? (parseFloat(sp.style.height) || sp.clientHeight || 0) : 0;
            if (spCur > 45) {   // 参加者側が下限まで来たら、観戦者側も縮めて収める（観戦者がいるときの圧迫対策）
              sp.style.height = Math.max(45, spCur - Math.ceil(overV / mk) - 1) + "px";
              continue;
            }
            break;
          }
          const need = sc.scrollHeight - sc.clientHeight;
          if (need <= 0) break;
          const grow = Math.min(need, Math.floor(-overV / mk));
          if (grow <= 0) break;
          sc.style.height = (parseFloat(sc.style.height) + grow) + "px";
        }
      }
    }
  };

  /** タイトル・ロビーを、スクロールなしで画面に収める（body.menu-fit のあいだだけ）。
   *  1) そのまま（今までと同じ大きさ）で収まるならそのまま
   *  2) 収まらなければ body.menu-tight: ヘッダー・余白・文字・フッターを小さくする（バージョン表示は残す）
   *  3) それでも収まらなければ、#app の中身を --mk(0.45〜1) で縮める（zoom。収まる最大値を二分探索）
   *  ルーム設定のウィンドウ(.settings-modal)は画面に固定で重なるので、縮めない（ウィンドウの中だけがスクロールする） */
  ui.fitMenu = function () {
    const b = document.body, app = document.getElementById("app");
    if (!app) return;
    const kids = Array.from(app.children);
    const setK = (k) => kids.forEach((el) => { if (k < 1) el.style.setProperty("--mk", k.toFixed(3)); else el.style.removeProperty("--mk"); });
    if (!b.classList.contains("menu-fit")) { b.classList.remove("menu-tight"); setK(1); return; }
    const over = () => app.scrollHeight > app.clientHeight + 1 || app.scrollWidth > app.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1;
    b.classList.remove("menu-tight"); setK(1);
    if (!over()) return;                       // 1) そのままで収まる（PCの全画面など、収まる画面では今までと同じ大きさ）
    // PCでも、非全画面で高さが足りないときは小さく・縮めて収める（作者報告 2026-12-18:
    // 「全画面じゃないとロビーのプレイヤースクロールになる」。以前はPCでは大きさを統一するため
    // 縮めずリストの高さだけ削っていたので、人数が少なくてもスクロールになっていた）
    b.classList.add("menu-tight");
    if (!over() || app.querySelector(".settings-modal")) return;   // 2) 小さくすれば収まる（設定ウィンドウが出ているときは縮めない）
    let lo = 0.45, hi = 1;                     // 3) 収まる最大の縮め方を測る
    setK(lo); if (over()) return;              // 最小でも収まらないときは最小のまま
    for (let i = 0; i < 8; i++) { const mid = (lo + hi) / 2; setK(mid); if (over()) hi = mid; else lo = mid; }
    setK(lo);
  };
  /** 画面の高さ(--app-h)を今の innerHeight に即座に合わせる。
   *  index.html 側はキーボードで縮んだ高さを保持しないよう「幅が変わるか高さが増えたときだけ」
   *  更新していたため、画面を小さくしたとき（分割画面・ウィンドウ縮小・ブラウザUIの表示）に
   *  古い高さのまま残り、サイズ変更が即座に反映されなかった（作者報告 2026-12-20）。
   *  キーボード表示中（入力欄フォーカス＋見える範囲が大きく縮んでいる）だけ保持し、それ以外は即更新する */
  ui.syncAppH = function () {
    const ae = document.activeElement, vv = window.visualViewport;
    const kb = ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable) && vv && vv.height < window.innerHeight - 80;
    if (!kb) document.documentElement.style.setProperty("--app-h", window.innerHeight + "px");
  };
  if (!ui._menuResizeBound) {
    ui._menuResizeBound = true;
    const refit = () => { ui.syncAppH(); if (ONW.game && document.body.classList.contains("menu-fit")) { if (ONW.game.phase === ONW.PHASE.LOBBY) ui.fitLobbyScroll(true); ui.fitMenu(); if (ONW.game.phase === ONW.PHASE.LOBBY) ui.fitLobbyScroll(); } };
    window.addEventListener("resize", refit);
    if (window.visualViewport) window.visualViewport.addEventListener("resize", refit);   // ブラウザUIの出入りで見える高さだけ変わる場合も即座に合わせる（キーボード中は syncAppH が保持）
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { refit(); });   // Webフォントの読み込み完了で行の高さが変わったら測り直す
    window.addEventListener("orientationchange", () => { refit(); setTimeout(refit, 250); });   // まず即座に、寸法が落ち着いた頃にもう一度
    document.addEventListener("fullscreenchange", () => { refit(); setTimeout(refit, 150); });
  }

  /** 縦向きの小さい画面（スマホ）の夜・朝・待機時間・結果発表の演出: 上のテーブル + 下の操作パネルが、スクロールなしで収まるように、カードの大きさ(--cw/--ch)だけを縮める。
   *  収まるなら何もしない（今までと同じ大きさ）。横向き・PC幅は CSS の2カラムなのでここでは触らない。議論・投票(chat-mode)はチャット欄が伸び縮みするので対象外 */
  ui.fitTable = function () {
    const b = document.body, tb = document.getElementById("table"), app = document.getElementById("app");
    if (!tb || !app) return;
    if (!ui._tableMo && window.MutationObserver) {   // 画面の文字があとから増えたとき（演出の途中で説明が出るなど）も収め直す
      let raf = 0;
      ui._tableMo = new MutationObserver(() => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; ui.fitTable(); }); });
      ui._tableMo.observe(app, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "style", "hidden"] });
      app.addEventListener("animationend", () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; ui.fitTable(); }); });
    }
    b.classList.remove("tbl-tight");
    tb.style.transition = "none"; tb.style.removeProperty("--cw"); tb.style.removeProperty("--ch");   // 大きさのなめらかな変化(transition)は測るあいだだけ止める
    const done = () => { void tb.offsetHeight; tb.style.transition = ""; };
    const portrait = window.matchMedia("(max-width: 999px) and (orientation: portrait)").matches;
    if (!portrait || !tb.classList.contains("on") || b.classList.contains("chat-mode") || app.querySelector(".result-sheet")) return done();
    const over = () => app.scrollHeight > app.clientHeight + 1 || b.scrollHeight > b.clientHeight + 1;
    if (!over()) return done();
    const def = parseFloat(getComputedStyle(tb).getPropertyValue("--cw")) || 52;
    const set = (w) => { tb.style.setProperty("--cw", w.toFixed(1) + "px"); tb.style.setProperty("--ch", (w * 1.42).toFixed(1) + "px"); };
    const search = () => { let lo = 20, hi = def; set(lo); if (over()) return false; for (let i = 0; i < 8; i++) { const mid = (lo + hi) / 2; set(mid); if (over()) hi = mid; else lo = mid; } set(lo); return true; };
    if (!search()) {   // カードを最小にしても収まらない（320x568 で10人など）: 操作パネルの余白・文字も小さくして、もう一度
      b.classList.add("tbl-tight");
      if (!search()) set(20);
    }
    done();
  };
  if (!ui._tableResizeBound) {
    ui._tableResizeBound = true;
    const refit = () => { if (ONW.game && ui.fitTable) ui.fitTable(); };
    window.addEventListener("resize", refit);
    window.addEventListener("orientationchange", () => setTimeout(refit, 250));
    document.addEventListener("fullscreenchange", () => setTimeout(refit, 150));
  }

  /** 行動完了ボタン（システム設定ONの夜・朝・投票。待機時間には付けない）。自分の完了状態だけ出す（誰が完了したかは見せない）。死亡・観戦・押さなくてよい人には出さない */
  ui.actDoneBlock = function (game) {
    if (!game.actionDoneBtn || !game.actWaitKind || game.settling || game.isSpectator || game.isDead || game.actWaitNeed === false) return "";
    return `<div class="act-done-box"><button class="btn btn--primary act-done-btn" ${game.actDoneMine ? "disabled" : ""} onclick="ONW.net.actDone()">${game.actDoneMine ? "行動完了しました" : "行動完了"}</button><p class="night-step__hint">${game.actDoneMine ? "全員の行動完了を待っています。" : "行動が終わったら押してください。何もする行動がなくても押してください。"}</p></div>`;
  };
  ui.renderOnlineNight = function renderOnlineNight(game) {
    const info = ONW.roles.getInfo(game.myRole);
    const held = ui.logsHeld(game);   // 夜の始まりのカードがめくれ終わるまで、文章は出さない
    const logs = (held ? [] : [...(game.nightLogs || []), ...(game.nightNotes || []), ...(game.nightAck || [])]).map((t) => `<p class="night-step__hint"><strong>${esc(t)}</strong></p>`).join("");
    let action = "";
    const ar = game.actRole, canAct = !game.nightDone && ar;
    const nm = (id) => nmv(id, ((game.others || []).find((p) => p.id === id) || {}).name || "?");
    const sel = game.nightSel || { players: [], graves: [] };
    const chosen = [...sel.players.map((id) => esc(nm(id))), ...sel.graves.map((i) => `墓地${i + 1}`)];
    const nowSel = (sep, need) => `<p class="night-step__hint">選択中: <strong>${chosen.length ? chosen.join(sep) : "まだ選んでいません"}</strong>${need && chosen.length < need ? `（あと${need - chosen.length}つ）` : ""}</p>`;
    const later = `<br>朝になるまで何度でも変更できます（選んだカードをもう一度押すと解除）。結果は朝に分かります。`;
    const gmax = ONW.seerGraveMax(game, ar);
    // 役職ごとの夜の説明文は、各役職ファイルの uiNight.action(行動できる役職)/ uiNight.idle(行動がない役職)
    const nightUi = (id) => { const d = id && ONW.roleDef(id); return d && d.uiNight ? d.uiNight : null; };
    const X = { later, nowSel, gmax, sel, nm, esc, logs };
    const nu = canAct ? nightUi(ar) : null, idleUi = nightUi(game.myRole);
    const idleText = !(nu && nu.action) && idleUi && idleUi.idle ? idleUi.idle(X) : null;
    if (nu && nu.action) {
      action = nu.action(X);
    } else if (idleText != null) {
      action = idleText;
    } else if (held) {
      action = "";
    } else if (!logs) {
      action = `<p class="night-step__hint">あなたに夜の行動はありません。朝を待ちましょう。</p>`;
    } else {
      action = `<p class="night-step__hint">夜の行動は完了しました。朝を待ちましょう。</p>`;
    }
    action = ui.nightLead(game, action);   // やることだけを出し、詳しい説明は「説明」の中にしまう（慣れた人が読まずに済むように。2026-11-28 作者提案）
    return `
      <section class="panel night-step">
        <p class="lede">${game.myRole === "drunk" ? "夜 — あなたは <strong>酔っ払い</strong>です" : game.myRole === "amnesia" ? (held ? "夜" : "夜 — あなたは <strong>記憶喪失</strong>です（自分の役職は分かりません）") : game.myChem ? `夜 — あなたは <strong>${game.myChem.map((c) => `<span class="t-${ONW.roles.getInfo(c.role).team}">${esc(ONW.chemical ? ONW.chemical.shortName(c.role) : ONW.roles.getInfo(c.role).name)}</span>`).join("＆")}${ONW.chemical ? ONW.chemical.tagForRoles(game.myChem.map((c) => c.from || c.role)) : "(+ケミカル)"}</strong>` : `夜 — あなたは <strong>${info.name}</strong>（配られた役職）`}</p>
        ${game.chemSlots && game.chemSlots.filter((c) => c.act).length >= 2 ? `<div class="chem-switch">${game.chemSlots.map((c) => `<button class="${game.chemSlot === c.slot ? "on" : ""}" onclick="ONW.net.chemSwitch('${c.slot}')">${esc(c.label || ONW.roles.getInfo(c.role).name)}${c.act ? "" : "（夜の行動なし）"}</button>`).join("")}</div>` : ""}
        ${logs}${action}
        ${ui.actDoneBlock(game)}
      </section>`;
  };

  /** 昼能力・夜能力の説明文だけ閉じ開きできるようにする（説明は長く、スマホだとチャットを押し出して見えなくなるため）。開閉は再描画しても保つ */
  ui.abHelpStart = (game) => `<details class="ab-help"${game.abHelpOpen ? " open" : ""} ontoggle="ONW.game.abHelpOpen=this.open"><summary>説明（タップで開閉）</summary>`;
  /** 夜の説明文を「やること（最初の段落の1行目まで）＋詳細（タップで開閉）」に分ける。
   *  「選択中」の段落とボタンは詳細に入れず常時出す。詳細側に操作要素が混ざる場合は分けずにそのまま出す */
  ui.nightLead = (game, html) => {
    if (!html) return "";
    const m = html.match(/^<p class="night-step__hint">([\s\S]*?)<\/p>([\s\S]*)$/);
    if (!m) return html;
    const br = m[1].indexOf("<br>");
    const lead = br >= 0 ? m[1].slice(0, br) : m[1];
    const tail = br >= 0 ? m[1].slice(br + 4) : "";
    let keepOut = "";
    const rest = m[2].replace(/<p class="night-step__hint">選択中:[\s\S]*?<\/p>|<div class="btn-row"[\s\S]*?<\/div>/g, (s) => { keepOut += s; return ""; });
    const detail = (tail ? `<p class="night-step__hint">${tail}</p>` : "") + rest;
    if (!detail.trim() || /<button|<select|<input/.test(detail)) return html;
    return `<p class="night-step__hint">${lead}</p><details class="ab-help"${game.nightHelpOpen ? " open" : ""} ontoggle="ONW.game.nightHelpOpen=this.open"><summary>説明（タップで開閉）</summary>${detail}</details>${keepOut}`;
  };
  /** 能力メニューの見出し: 何の役職の能力を開いているか、メニューの一番上に常時出す（2026-11-28 作者要望） */
  ui.abHead = (title) => `<div class="ab-head">${ONW.game && ONW.game.proxyDayOpen ? (title.includes("の昼能力") ? title.replace("の昼能力", "（代行）の昼能力") : title + "（代行）") : title}</div>`;   // エージェント代行: 「保安官（代行）」の形
  /** 昼能力・夜能力ボタンのハイライト（docs/ability-highlight.md）。昼: ホストの判定（abhl）/ 夜: ホストの判定 + 酔い覚めの能力が手元で使える状態のとき。死亡・観戦中は光らない */
  ui.abilityHl = (game) => {
    if (!game || game.isDead || game.isSpectator || game.phase !== ONW.PHASE.ONLINE_DAY) return { day: false, night: false };
    const chain = !!(game.morningChain && game.morningChainReady && !game.morningChainDone);   // ケミカルの朝連鎖など酔い覚めでない連鎖も昼に使える（soberRole を条件にすると使えなかった）
    return { day: !!game.hlDay, night: !!game.hlNight || chain };
  };
  /** 画面を作り直さずに、ボタンの光だけ付け外しする（チャット入力中でも邪魔しない） */
  ui.applyAbilityHl = (game) => {
    const h = ui.abilityHl(game);
    // 昼能力・夜能力ボタン自体は消さない（作者訂正 2026-12-13）。光だけ付け外しする
    [["ab-day-btn", h.day], ["ab-night-btn", h.night]].forEach(([id, on]) => { const e = document.getElementById(id); if (e) { e.classList.toggle("btn--hl", !!on); e.style.display = ""; } });
  };
  /** 昼能力・夜能力ボタンの受け口（今は押しても何も起きない。能力の実装時にここへ処理を足す） */
  const DAY_OPEN_KEYS = ["dictOpen", "rejobOpen", "mindOpen", "exchOpen", "sheriffOpen", "blackFoxOpen", "yomiOpen", "thiefOpen", "fairyOpen", "ratOpen", "sheepOpen", "mediumOpen", "counselOpen", "renOpen", "psyOpen", "icarusOpen", "goranshinOpen", "libraOpen", "predOpen", "hokmaOpen", "agentOpen", "wagererOpen"];
  const closeDayPanels = (g) => { DAY_OPEN_KEYS.forEach((k) => { g[k] = false; }); g.chemDayPick = null; };
  ui.useAbility = function (kind) {   // kind: "day" | "night"。夜能力: 酔いが覚めたあとの最終役職の夜能力（押すとカードを選べて、確定/キャンセルが出る。もう一度押すと閉じる）
    const g = ONW.game;
    if ((g.phase !== ONW.PHASE.ONLINE_DAY && !(g.phase === ONW.PHASE.ONLINE_VOTE && g.libraAgain)) || g.isDead || g.isSpectator) return;
    if (kind === "day") {   // 昼能力: ホストに確認し、使える人にだけカード選択が開く（使えない人は押しても何も起きない = 誰が独裁者か透けない）。もう一度押すと閉じる
      if (DAY_OPEN_KEYS.some((k) => g[k]) || g.chemDayPick) { closeDayPanels(g); g.nightSel = { players: [], graves: [] }; ONW.stage.sync(g); ui.render(g); return; }
      // ケミカルで昼能力と夜能力（昼に使う連鎖）を持つ場合: 夜能力の操作欄と選択を閉じてから昼能力へ切り替える（両方開くと選択とスロットが混ざる）
      g.abilityOpen = false; g.nightSel = { players: [], graves: [] };
      ONW.net.dictOpen();
      ONW.stage.sync(g); ui.render(g);
      return;
    }
    if (kind !== "night") return;   // 使えない人は押しても何も出ない
    if (g.morningChainDone) return;
    if (!g.morningChain || !g.morningChainReady) return;   // ケミカルの連鎖は soberRole が無くても使える
    if (g.abilityOpen) { g.abilityOpen = false; g.nightSel = { players: [], graves: [] }; }
    else {
      closeDayPanels(g);   // 昼能力の操作欄・ケミカルの昼能力選択を閉じてから夜能力へ切り替える
      g.abilityOpen = true; g.nightSel = { players: [], graves: [] };
      if (g.chainSlot) g.chemSlot = g.chainSlot;   // 連鎖能力のスロットに戻す（昼能力側のスロットのまま確定すると使えない）
    }
    ONW.stage.sync(g); ui.render(g);
  };
  ui.chemDayPick = function (slot) {
    const g = ONW.game;
    g.chemDayPick = null;
    if (!slot) { ui.render(g); return; }
    g.chemSlot = slot; g.chemDaySlot = slot;
    ONW.net.dictOpen(slot);
    ui.render(g);
  };
  ui.abilityConfirm = function () {
    const g = ONW.game;
    g.abilityOpen = false;
    ONW.net.morningUse();
    ONW.stage.sync(g); ui.render(g);
  };
  /** 独裁者: 選んだ相手を独裁処刑にする（確定）。確定するとすぐ議論が終わって結果発表へ */
  ui.dictConfirm = function () {
    const g = ONW.game, id = g.nightSel && g.nightSel.players && g.nightSel.players[0];
    if (!g.dictOpen || !id) return;
    g.dictOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.net.dictate(id);
    ONW.stage.sync(g); ui.render(g);
  };
  /** フリーター: 選んだ相手に再就職する（確定） */
  ui.rejobConfirm = function () {
    const g = ONW.game, id = g.nightSel && g.nightSel.players && g.nightSel.players[0];
    if (!g.rejobOpen || !id) return;
    g.rejobOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.net.rejob(id);
    ONW.stage.sync(g); ui.render(g);
  };
  ui.rejobCancel = function () {
    const g = ONW.game;
    g.rejobOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };
  /** フリーターの昼能力の操作欄（昼能力ボタンで開いたとき）。上のテーブルから再就職先を1人選んで「再就職する」 */
  ui.rejobBlock = function (game) {
    if (!game.rejobOpen || game.isDead || game.isSpectator) return "";
    const id = game.nightSel && game.nightSel.players && game.nightSel.players[0];
    const nm = id ? nmv(id, ((game.others || []).find((p) => p.id === id) || {}).name) : "";
    return `<div class="sober-box dict-box">
      ${ui.abHead("フリーターの昼能力（再就職）")}
      <p class="ab-lead">就職先が死亡しました。上のテーブルから、<strong>新しい就職先のカード</strong>を押してください（生きている自分以外の1人）。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">「再就職する」を押すと、新しい就職先の<strong>最終役職</strong>がわかります。新しい就職先が死亡するまで、再就職はできません。</p>
      </details>
      <p class="night-step__hint">選択中: <strong>${id ? esc(nm || "?") : "まだ選んでいません"}</strong></p>
      <div class="btn-row" style="justify-content:center;"><button class="btn" ${id ? "" : "disabled"} onclick="ONW.ui.rejobConfirm()">再就職する</button><button class="btn" onclick="ONW.ui.rejobCancel()">キャンセル</button></div>
    </div>`;
  };
  /** 心眼の人狼: 選んだ相手の最終役職を見抜く（確定） */
  ui.mindConfirm = function () {
    const g = ONW.game, id = g.nightSel && g.nightSel.players && g.nightSel.players[0];
    if (!g.mindOpen || !id) return;
    g.mindOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.net.mind(id);
    ONW.stage.sync(g); ui.render(g);
  };
  ui.mindCancel = function () {
    const g = ONW.game;
    g.mindOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };
  /** 心眼の人狼の昼能力の操作欄（昼能力ボタンで開いたとき）。上のテーブルから1人選んで「見抜く」。見抜いたあとは何も出さない（結果は情報確認に載る） */
  ui.mindBlock = function (game) {
    if (!game.mindOpen || game.isDead || game.isSpectator) return "";
    const id = game.nightSel && game.nightSel.players && game.nightSel.players[0];
    const nm = id ? nmv(id, ((game.others || []).find((p) => p.id === id) || {}).name) : "";
    const sense = game.mindRole === "sense_seer";   // 感覚の占い師も同じ操作欄を使う（昼能力ボタン → カードを選ぶ → 確定）
    const photo = game.mindRole === "mitsuki_nanoka";   // 三月なのかの写真撮影も同じ操作欄を使う
    const head = photo
      ? `${ui.abHead("三月なのかの昼能力「写真撮影」")}<p class="ab-lead">上のテーブルから、<strong>写真を撮る相手のカード</strong>を押してください（生きている自分以外の1人）。</p>`
      : sense
      ? `${ui.abHead("感覚の占い師の昼能力")}<p class="ab-lead">上のテーブルから、<strong>気配を感じ取る相手のカード</strong>を押してください（生きている自分以外の1人）。</p>`
      : `${ui.abHead("心眼の人狼の昼能力")}<p class="ab-lead">上のテーブルから、<strong>最終役職を見抜く相手のカード</strong>を押してください（生きている自分以外の1人）。</p>`;
    const sub = photo
      ? `<p class="night-step__hint">「撮影する」を押すと、選んだ相手の<strong>最終役職</strong>（そのときのカード）から、<strong>村人陣営・人狼陣営・第三陣営</strong>のどの気配かが写真に写ります。使えるのは1回だけで、取り消せません。写真は情報確認で見返せます。</p>`
      : sense
      ? `<p class="night-step__hint">「感じ取る」を押すと、選んだ相手の<strong>最終役職</strong>（そのときのカード）から、<strong>村人・人狼・狂っている・第三陣営・恋人陣営</strong>のどの気配かがわかります。使えるのは1回だけで、取り消せません。妖狐を感じ取っても呪殺しません。</p>`
      : `<p class="night-step__hint">「見抜く」を押すと、選んだ相手の<strong>最終役職</strong>（そのときのカード）がわかります。使えるのは1回だけで、取り消せません。妖狐を見抜いても呪殺しません。</p>`;
    return `<div class="sober-box dict-box">
      ${head}
      ${ui.abHelpStart(game)}
      ${sub}
      </details>
      <p class="night-step__hint">選択中: <strong>${id ? esc(nm || "?") : "まだ選んでいません"}</strong></p>
      <div class="btn-row" style="justify-content:center;"><button class="btn" ${id ? "" : "disabled"} onclick="ONW.ui.mindConfirm()">${photo ? "撮影する" : sense ? "感じ取る" : "見抜く"}</button><button class="btn" onclick="ONW.ui.mindCancel()">キャンセル</button></div>
    </div>`;
  };
  /** 交換者: 選んだ2人の票数を入れ替える（確定）。確定すると取り消せない。議論は続く */
  ui.exchConfirm = function () {
    const g = ONW.game, ids = (g.nightSel && g.nightSel.players) || [];
    if (!g.exchOpen || ids.length !== 2) return;
    g.exchOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.net.exchange(ids[0], ids[1]);
    ONW.stage.sync(g); ui.render(g);
  };
  ui.exchCancel = function () {
    const g = ONW.game;
    g.exchOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };
  /** 交換者の昼能力の操作欄（昼能力ボタンで開いたとき）。上のテーブルから2人選んで「交換する」。使ったあとは「交換しました」を出す */
  ui.exchBlock = function (game) {
    if (game.isDead || game.isSpectator) return "";
    if (game.exchDone && !game.exchOpen) return "";   // 何をしたかは情報確認に載る（議論タイムの画面には出さない）
    if (!game.exchOpen) return "";
    const ids = (game.nightSel && game.nightSel.players) || [];
    const nm = (id) => id === ONW.net.myId() ? (game.myName || "自分") : nmv(id, (((game.others || []).find((p) => p.id === id) || {}).name || "?"));
    return `<div class="sober-box dict-box">
      ${ui.abHead(`${esc((ONW.roles.getInfo(game.exchRole || "exchanger") || {}).name || "交換者")}の昼能力`)}
      <p class="ab-lead">上のテーブルから、<strong>票数を入れ替える2人のカード</strong>を押してください（生きている人。自分も選べます）。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">「交換する」を押すと、その2人の票数を入れ替えます（投票の集計のときに入れ替わります）。議論は続きます。使えるのは1回だけで、取り消せません。</p>
      </details>
      <p class="night-step__hint">選択中: <strong>${ids.length ? ids.map((x) => esc(nm(x))).join(" ⇔ ") : "まだ選んでいません"}</strong>${ids.length === 1 ? "（あと1人）" : ""}</p>
      <div class="btn-row" style="justify-content:center;"><button class="btn" ${ids.length === 2 ? "" : "disabled"} onclick="ONW.ui.exchConfirm()">交換する</button><button class="btn" onclick="ONW.ui.exchCancel()">キャンセル</button></div>
    </div>`;
  };
  /** 天秤: 選んだ2人に投票対象を制限する（確定）。確定すると取り消せない。議論はそこで打ち切られて、すぐ投票に移る */
  ui.libraConfirm = function () {
    const g = ONW.game, ids = (g.nightSel && g.nightSel.players) || [];
    if (!g.libraOpen || ids.length !== 2) return;
    g.libraOpen = false; g.predOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.net.libra(ids[0], ids[1]);
    ONW.stage.sync(g); ui.render(g);
  };
  ui.libraCancel = function () {
    const g = ONW.game;
    g.libraOpen = false; g.predOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };
  /** 予想屋: 「確定して閉じる」。いま選んでいる人（0人でも）で予想を保存して画面を閉じる。0人で確定すると「誰も死亡しない」予想になる。昼が終わるまでは、昼能力ボタンからまた開いて何度でも選び直せる */
  ui.predConfirm = function () {
    const g = ONW.game, ids = (g.nightSel && g.nightSel.players) || [];
    if (!g.predOpen) return;
    g.predOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.net.predict(ids, true);
    ONW.stage.sync(g); ui.render(g);
  };
  /** 予想屋: 閉じる（選んだ人はタップのたびにもう保存されている。「誰も死亡しない」予想にしたいときは「確定して閉じる」を使う） */
  ui.predClose = function () {
    const g = ONW.game;
    g.predOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };
  /** 予想屋の昼能力の操作欄（昼能力ボタンで開いたとき）。上のテーブルから、最終的に死亡すると思う人のカードを何人でも押す（タップのたびに保存される） */
  ui.predBlock = function (game) {
    if (game.isDead || game.isSpectator || !game.predOpen) return "";
    const ids = (game.nightSel && game.nightSel.players) || [];
    const nm = (id) => id === ONW.net.myId() ? (game.myName || "自分") : nmv(id, (((game.others || []).find((p) => p.id === id) || {}).name || "?"));
    const all = ids;
    return `<div class="sober-box dict-box">
      ${ui.abHead(`${esc((ONW.roles.getInfo("predictor") || {}).name || "予想屋")}の昼能力`)}
      <p class="ab-lead">上のテーブルから、<strong>最終的に死亡すると思う人のカード</strong>を押してください（死亡した人も含めて何人でも。自分も選べます。もう一度押すと解除）。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">選んだ人は押すたびに保存されます。投票が始まるまで何度でも選び直せます。最終的な死亡者（追放・道連れ・昼の死亡など）と<strong>完全に一致</strong>すれば単独勝利です（1人でも多くても少なくてもだめ。誰も死亡しないと思うなら、誰も選ばずに「確定して閉じる」）。昼のうちに死亡した人も選べます。</p>
      </details>
      <p class="night-step__hint">死亡すると予想: <strong>${all.length ? all.map((x) => esc(nm(x))).join("、") : "誰も選んでいません（確定すると「誰も死亡しない」予想）"}</strong></p>
      <div class="btn-row" style="justify-content:center;"><button class="btn" onclick="ONW.ui.predConfirm()">確定して閉じる</button><button class="btn" onclick="ONW.ui.predClose()">閉じる</button></div>
    </div>`;
  };
  /** 天秤の昼能力の操作欄（昼能力ボタンで開いたとき）。上のテーブルから2人選んで「投票対象を制限する」。使うとすぐ投票に移る（何をしたかは情報確認に載る） */
  // ---- 天秤（libra）発動演出の上皿天秤の部品（SVG。css の .lp-*） ----
  const DW = 600, DH = 410, PIVOT_Y = 250, ARM = 210, TILT_MAX = 18, HEAVY = -16;   // 天秤の設計寸法（px。画面が狭いときは全体を縮める）/ 負の角度 = 左が下がる
  /** 上皿天秤の部品（SVG）。真鍮 = 台座・皿・つまみ / 緑青 = 棒 */
  const SVG_DEFS = `<defs>
    <linearGradient id="lpBrass" x1="0" x2="1"><stop offset="0" stop-color="#6e5120"/><stop offset=".3" stop-color="#d9b96a"/><stop offset=".5" stop-color="#f2e2a8"/><stop offset=".75" stop-color="#b08a3e"/><stop offset="1" stop-color="#5f4519"/></linearGradient>
    <linearGradient id="lpBrassV" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e9d390"/><stop offset=".5" stop-color="#b58f45"/><stop offset="1" stop-color="#6c4f1d"/></linearGradient>
    <linearGradient id="lpGreen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8fa844"/><stop offset=".45" stop-color="#456a2c"/><stop offset="1" stop-color="#233a18"/></linearGradient>
  </defs>`;
  const BASE_SVG = `<svg class="lp-base" viewBox="0 0 ${DW} ${DH}" width="${DW}" height="${DH}">${SVG_DEFS}
    <ellipse cx="300" cy="398" rx="120" ry="9" fill="rgba(0,0,0,.4)"/>
    <path d="M226 374 L374 374 L388 394 Q300 406 212 394 Z" fill="url(#lpBrass)"/>
    <path d="M263 320 L337 320 L364 376 L236 376 Z" fill="url(#lpBrass)"/>
    <path d="M250 350 q6 -11 12 0 t12 0 t12 0 t12 0 t12 0 t12 0 t12 0 t12 0 t12 0" fill="none" stroke="#6a4d1a" stroke-width="2" opacity=".8"/>
    <path d="M246 362 q6 -9 12 0 t12 0 t12 0 t12 0 t12 0 t12 0 t12 0 t12 0 t12 0 t12 0" fill="none" stroke="#6a4d1a" stroke-width="1.5" opacity=".6"/>
    <ellipse cx="300" cy="320" rx="36" ry="8" fill="url(#lpBrass)"/>
    <rect x="284" y="290" width="32" height="32" fill="url(#lpBrass)"/>
    <ellipse cx="300" cy="290" rx="22" ry="6" fill="url(#lpBrassV)"/>
    <path d="M288 288 L292 256 Q300 246 308 256 L312 288 Z" fill="url(#lpBrass)"/>
    <g stroke="#cbbd8f" stroke-linecap="round" opacity=".85">${[-TILT_MAX, 0, TILT_MAX].map((d) => { const r = d * Math.PI / 180, l = d === 0 ? 14 : 8; return `<path d="M${(300 + 112 * Math.sin(r)).toFixed(1)} ${(PIVOT_Y - 112 * Math.cos(r)).toFixed(1)} L${(300 + (112 + l) * Math.sin(r)).toFixed(1)} ${(PIVOT_Y - (112 + l) * Math.cos(r)).toFixed(1)}" stroke-width="${d === 0 ? 3 : 2}"/>`; }).join("")}</g>
  </svg>`;
  const BEAM_SVG = `<svg class="lp-beamsvg" viewBox="-280 -110 560 150" width="560" height="150">
    <path d="M-258 -8 L-66 -10 C-52 -12 -44 -20 -34 -26 L-24 -16 L-12 -30 L0 -20 L12 -30 L24 -16 L34 -26 C44 -20 52 -12 66 -10 L258 -8 L258 9 L72 12 C54 14 38 24 18 30 L-18 30 C-38 24 -54 14 -72 12 L-258 9 Z" fill="url(#lpGreen)" stroke="#1b2a12" stroke-width="1.2"/>
    <path d="M-4 -28 L0 -104 L4 -28 Z" fill="url(#lpBrass)"/>
    <rect x="-270" y="-12" width="54" height="26" rx="4" fill="url(#lpGreen)" stroke="#1b2a12"/>
    <rect x="216" y="-12" width="54" height="26" rx="4" fill="url(#lpGreen)" stroke="#1b2a12"/>
    <circle cx="-243" cy="1" r="4.5" fill="url(#lpBrassV)"/><circle cx="243" cy="1" r="4.5" fill="url(#lpBrassV)"/>
    <circle cx="0" cy="0" r="13" fill="url(#lpBrassV)" stroke="#4a3512"/><circle cx="0" cy="0" r="4" fill="#3b2a0e"/>
  </svg>`;
  const PAN_BACK = `<svg class="lp-pan lp-pan--back" viewBox="0 0 200 60" width="200" height="60"><ellipse cx="100" cy="14" rx="100" ry="13" fill="url(#lpBrass)"/><ellipse cx="100" cy="15" rx="84" ry="8" fill="#4d3010"/></svg>`;
  const PAN_FRONT = `<svg class="lp-pan lp-pan--front" viewBox="0 0 200 60" width="200" height="60"><path d="M0 14 Q100 40 200 14 Q192 54 132 56 L68 56 Q8 54 0 14 Z" fill="url(#lpBrass)" stroke="#4a3512" stroke-width=".8"/><path d="M92 52 h16 v12 q-8 6 -16 0 z" fill="#5a5a5f"/></svg>`;

  const lpHtml = function () {
    const k = Math.min(1, ((window.innerWidth || 400) - 16) / DW);
    const end = (x) => `<div class="lp-end" style="left:${x}px">${PAN_BACK}${PAN_FRONT}</div>`;
    return `<div class="lp-wrap" style="width:${DW * k}px;height:${DH * k}px"><div class="lp-scale" style="transform:scale(${k})">${BASE_SVG}<div class="lp-beam" style="left:300px;top:${PIVOT_Y}px">${BEAM_SVG}${end(-ARM)}${end(ARM)}</div></div></div>`;
  };

  /** 天秤が発動したときの演出: 画面いっぱいに大きな⚖️が出て、消えたあとに投票が始まる（net.js の hostLibra が ONW.LIBRA_FLASH_MS 後に投票へ移す） */
  ONW.LIBRA_FLASH_MS = 2300;
  ui.libraFlash = function () {
    try {
      const old = document.getElementById("libraFlash"); if (old) old.remove();
      const el = document.createElement("div"); el.id = "libraFlash"; el.className = "libra-flash"; el.innerHTML = `<div class="libra-flash__pan">${lpHtml()}</div>` + "<small>天秤が発動しました</small>";
      document.body.appendChild(el);
      setTimeout(() => { if (el.parentNode) el.remove(); }, ONW.LIBRA_FLASH_MS - 100);
    } catch (e) { /* 表示できなくても投票は始まる */ }
  };
  ui.libraBlock = function (game) {
    if (game.isDead || game.isSpectator || !game.libraOpen) return "";
    const ids = (game.nightSel && game.nightSel.players) || [];
    const nm = (id) => id === ONW.net.myId() ? (game.myName || "自分") : nmv(id, (((game.others || []).find((p) => p.id === id) || {}).name || "?"));
    return `<div class="sober-box dict-box">
      ${ui.abHead(`${esc((ONW.roles.getInfo(game.libraRole || "libra") || {}).name || "天秤")}の昼能力`)}
      <p class="ab-lead">上のテーブルから、<strong>投票対象にする2人のカード</strong>を押してください（生きている人。自分も選べます）。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">「投票対象を制限する」を押すと、議論をそこで打ち切ってすぐ投票に移り、その投票では選んだ2人のどちらかにしか投票できなくなります。選んだ2人は投票が始まるときに全員に知らされますが、誰が使ったかは結果発表までわかりません。使えるのは1回だけで、取り消せません。</p>
      </details>
      <p class="night-step__hint">選択中: <strong>${ids.length ? ids.map((x) => esc(nm(x))).join(" ⚖ ") : "まだ選んでいません"}</strong>${ids.length === 1 ? "（あと1人）" : ""}</p>
      <div class="btn-row" style="justify-content:center;"><button class="btn" ${ids.length === 2 ? "" : "disabled"} onclick="ONW.ui.libraConfirm()">投票対象を制限する</button><button class="btn" onclick="ONW.ui.libraCancel()">キャンセル</button></div>
    </div>`;
  };
  /** 保安官: 選んだ相手を撃つ（確定）。取り消せない。議論は続く */
  ui.shootConfirm = function () {
    const g = ONW.game, id = g.nightSel && g.nightSel.players && g.nightSel.players[0];
    if (!g.sheriffOpen || !id) return;
    g.sheriffOpen = false; g.blackFoxOpen = false; g.thiefOpen = false; g.fairyOpen = false; g.ratOpen = false; g.sheepOpen = false; g.mediumOpen = false; g.counselOpen = false; g.renOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.net.shoot(id);
    ONW.stage.sync(g); ui.render(g);
  };
  ui.shootCancel = function () {
    const g = ONW.game;
    g.sheriffOpen = false; g.blackFoxOpen = false; g.thiefOpen = false; g.fairyOpen = false; g.ratOpen = false; g.sheepOpen = false; g.mediumOpen = false; g.counselOpen = false; g.renOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };
  /** 保安官の昼能力の操作欄（昼能力ボタンで開いたとき）。上のテーブルから1人選んで「撃つ」。撃ったあとは「使用済み」だけ出す（執行か誤爆かは本人にも出さない） */
  ui.sheriffBlock = function (game) {
    if (game.isDead || game.isSpectator) return "";
    if (game.sheriffDone && !game.sheriffOpen) return "";   // 何を撃ったかは情報確認に載る（議論タイムの画面には出さない）
    if (!game.sheriffOpen) return "";
    const id = game.nightSel && game.nightSel.players && game.nightSel.players[0];
    const nm = id ? nmv(id, ((game.others || []).find((p) => p.id === id) || {}).name) : "";
    return `<div class="sober-box dict-box">
      ${ui.abHead("保安官の昼能力")}
      <p class="ab-lead">上のテーブルから、<strong>撃つ相手のカード</strong>を押してください（生きている自分以外の1人）。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">「撃つ」を押すと、選んだ相手を撃ちます。使えるのは1回だけで、取り消せません。</p>
      </details>
      <p class="night-step__hint">選択中: <strong>${id ? esc(nm || "?") : "まだ選んでいません"}</strong></p>
      <div class="btn-row" style="justify-content:center;"><button class="btn" ${id ? "" : "disabled"} onclick="ONW.ui.shootConfirm()">撃つ</button><button class="btn" onclick="ONW.ui.shootCancel()">キャンセル</button></div>
    </div>`;
  };
  /** 黒狐: 選んだ相手に黒魔術を使う（確定）。取り消せない。議論は続く */
  ui.blackFoxConfirm = function () {
    const g = ONW.game, id = g.nightSel && g.nightSel.players && g.nightSel.players[0];
    if (!g.blackFoxOpen || !id) return;
    g.blackFoxOpen = false; g.sheriffOpen = false; g.thiefOpen = false; g.fairyOpen = false; g.ratOpen = false; g.sheepOpen = false; g.mediumOpen = false; g.counselOpen = false; g.renOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.net.blackFox(id);
    ONW.stage.sync(g); ui.render(g);
  };
  ui.blackFoxCancel = function () {
    const g = ONW.game;
    g.blackFoxOpen = false; g.sheriffOpen = false; g.thiefOpen = false; g.fairyOpen = false; g.ratOpen = false; g.sheepOpen = false; g.mediumOpen = false; g.counselOpen = false; g.renOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };
  /** 黒狐の昼能力「黒魔術」の操作欄（昼能力ボタンで開いたとき）。上のテーブルから1人選んで「黒魔術を使う」。使ったあとは「使用済み」だけ出す（結果は情報確認に載る） */
  ui.blackFoxBlock = function (game) {
    if (game.isDead || game.isSpectator) return "";
    if (game.blackFoxDone && !game.blackFoxOpen) return "";   // 結果は情報確認に載る（議論タイムの画面には出さない）
    if (!game.blackFoxOpen) return "";
    const id = game.nightSel && game.nightSel.players && game.nightSel.players[0];
    const nm = id ? nmv(id, ((game.others || []).find((p) => p.id === id) || {}).name) : "";
    return `<div class="sober-box dict-box">
      ${ui.abHead("黒狐の昼能力（黒魔術）")}
      <p class="ab-lead">上のテーブルから、黒魔術の対象のカードを押してください（生きている自分以外の1人）。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">「黒魔術を使う」を押すと、選んだ相手に黒魔術を使います。使えるのは1回だけで、取り消せません。</p>
      </details>
      <p class="night-step__hint">選択中: <strong>${id ? esc(nm || "?") : "まだ選んでいません"}</strong></p>
      <div class="btn-row" style="justify-content:center;"><button class="btn" ${id ? "" : "disabled"} onclick="ONW.ui.blackFoxConfirm()">黒魔術を使う</button><button class="btn" onclick="ONW.ui.blackFoxCancel()">キャンセル</button></div>
    </div>`;
  };
  /** 盗賊: 選んだ相手の票数を1票盗む（確定）。取り消せない。議論は続く（相手が0票だと失敗して使用済みになる） */
  ui.stealConfirm = function () {
    const g = ONW.game, id = g.nightSel && g.nightSel.players && g.nightSel.players[0];
    if (!g.thiefOpen || !id) return;
    g.thiefOpen = false; g.fairyOpen = false; g.ratOpen = false; g.sheepOpen = false; g.mediumOpen = false; g.counselOpen = false; g.renOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.net.steal(id);
    ONW.stage.sync(g); ui.render(g);
  };
  ui.stealCancel = function () {
    const g = ONW.game;
    g.thiefOpen = false; g.fairyOpen = false; g.ratOpen = false; g.sheepOpen = false; g.mediumOpen = false; g.counselOpen = false; g.renOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };
  /** 盗賊の昼能力の操作欄（昼能力ボタンで開いたとき）。上のテーブルから1人選んで「盗む」。盗んだあとは何も出さない（何をしたかは情報確認に載る） */
  ui.thiefBlock = function (game) {
    if (game.isDead || game.isSpectator) return "";
    if (game.thiefDone && !game.thiefOpen) return "";   // 何を盗んだか（盗めたか・失敗か）は情報確認に載る（議論タイムの画面には出さない）
    if (!game.thiefOpen) return "";
    const id = game.nightSel && game.nightSel.players && game.nightSel.players[0];
    const nm = id ? nmv(id, ((game.others || []).find((p) => p.id === id) || {}).name) : "";
    return `<div class="sober-box dict-box">
      ${ui.abHead("盗賊の昼能力")}
      <p class="ab-lead">上のテーブルから、<strong>票数を盗む相手のカード</strong>を押してください（生きている自分以外の1人）。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">「盗む」を押すと、選んだ相手の投票数を1票ぶん盗みます（相手は1票減り、あなたは1票増えます）。相手の投票数が0票のときは失敗します。使えるのは1回だけで、失敗しても使用済みになり、取り消せません。</p>
      </details>
      <p class="night-step__hint">選択中: <strong>${id ? esc(nm || "?") : "まだ選んでいません"}</strong></p>
      <div class="btn-row" style="justify-content:center;"><button class="btn" ${id ? "" : "disabled"} onclick="ONW.ui.stealConfirm()">盗む</button><button class="btn" onclick="ONW.ui.stealCancel()">キャンセル</button></div>
    </div>`;
  };
  /** 妖精さん: 選んだ相手にバリアを付与する（確定）。取り消せない。議論は続く */
  ui.barrierConfirm = function () {
    const g = ONW.game, id = g.nightSel && g.nightSel.players && g.nightSel.players[0];
    if (!g.fairyOpen || !id) return;
    g.fairyOpen = false; g.ratOpen = false; g.sheepOpen = false; g.mediumOpen = false; g.counselOpen = false; g.renOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.net.barrier(id);
    ONW.stage.sync(g); ui.render(g);
  };
  ui.barrierCancel = function () {
    const g = ONW.game;
    g.fairyOpen = false; g.ratOpen = false; g.sheepOpen = false; g.mediumOpen = false; g.counselOpen = false; g.renOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };
  /** 妖精さんの昼能力の操作欄（昼能力ボタンで開いたとき）。上のテーブルから1人選んで「バリアを付与する」。付与したあとは何も出さない（何をしたかは情報確認に載る） */
  ui.fairyBlock = function (game) {
    if (game.isDead || game.isSpectator) return "";
    if (game.fairyDone && !game.fairyOpen) return "";
    if (!game.fairyOpen) return "";
    const id = game.nightSel && game.nightSel.players && game.nightSel.players[0];
    const nm = id ? nmv(id, ((game.others || []).find((p) => p.id === id) || {}).name) : "";
    return `<div class="sober-box dict-box">
      ${ui.abHead("妖精さんの昼能力")}
      <p class="ab-lead">上のテーブルから、<strong>バリアを付与する相手のカード</strong>を押してください（生きている自分以外の1人）。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">「バリアを付与する」を押すと、選んだ相手に入る票が1票ぶん防がれます（結果発表で、本来の得票数が出たあとに妖精が来て票を1減らします）。相手に票が入らなかったときは何も起きません。使えるのは1回だけで、取り消せません。</p>
      </details>
      <p class="night-step__hint">選択中: <strong>${id ? esc(nm || "?") : "まだ選んでいません"}</strong></p>
      <div class="btn-row" style="justify-content:center;"><button class="btn" ${id ? "" : "disabled"} onclick="ONW.ui.barrierConfirm()">バリアを付与する</button><button class="btn" onclick="ONW.ui.barrierCancel()">キャンセル</button></div>
    </div>`;
  };
  /** 鼠の狂人: 選んだ相手のカードの裏に逃げ込む（確定）。取り消せない。議論は続く */
  ui.ratConfirm = function () {
    const g = ONW.game, id = g.nightSel && g.nightSel.players && g.nightSel.players[0];
    if (!g.ratOpen || !id) return;
    g.ratOpen = false; g.sheepOpen = false; g.mediumOpen = false; g.counselOpen = false; g.renOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.net.hide(id);
    ONW.stage.sync(g); ui.render(g);
  };
  ui.ratCancel = function () {
    const g = ONW.game;
    g.ratOpen = false; g.sheepOpen = false; g.mediumOpen = false; g.counselOpen = false; g.renOpen = false; g.fairyOpen = false; g.icarusOpen = false; g.goranshinOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };
  /** 鼠の狂人の昼能力の操作欄（昼能力ボタンで開いたとき）。上のテーブルから1人選んで「逃げ込む」。逃げたあとは何も出さない（何をしたかは情報確認に載る） */
  ui.ratBlock = function (game) {
    if (game.isDead || game.isSpectator) return "";
    if (game.ratDone && !game.ratOpen) return "";
    if (!game.ratOpen) return "";
    const id = game.nightSel && game.nightSel.players && game.nightSel.players[0];
    const nm = id ? nmv(id, ((game.others || []).find((p) => p.id === id) || {}).name) : "";
    return `<div class="sober-box dict-box">
      ${ui.abHead("鼠の狂人の昼能力")}
      <p class="ab-lead">上のテーブルから、<strong>逃げ込む相手のカード</strong>を押してください（生きている自分以外の1人）。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">「逃げ込む」を押すと、その人のカードの裏に逃げ込みます。逃げ込んだ先が死亡しない限り、投票の追放などでは死亡しません（保安官やヴァニティの執行・呪術の人狼の呪殺は防げません）。逃げ込んだ先が死亡した場合は後追いし、第三陣営の人の裏に逃げ込んでいた場合は投票の終了時に後追いします。使えるのは1回だけで、取り消せません。逃げたことは結果発表まで誰にも分かりません。</p>
      </details>
      <p class="night-step__hint">選択中: <strong>${id ? esc(nm || "?") : "まだ選んでいません"}</strong></p>
      <div class="btn-row" style="justify-content:center;"><button class="btn" ${id ? "" : "disabled"} onclick="ONW.ui.ratConfirm()">逃げ込む</button><button class="btn" onclick="ONW.ui.ratCancel()">キャンセル</button></div>
    </div>`;
  };
  /** 黄泉: 選んだ相手(自分も可)の状態を断ち切る（確定）。取り消せない。議論は続く */
  ui.yomiConfirm = function () {
    const g = ONW.game, id = g.nightSel && g.nightSel.players && g.nightSel.players[0];
    if (!g.yomiOpen || !id) return;
    g.yomiOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.net.yomi(id);
    ONW.stage.sync(g); ui.render(g);
  };
  ui.yomiCancel = function () {
    const g = ONW.game;
    g.yomiOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };
  /** 黄泉の昼能力の操作欄（昼能力ボタンで開いたとき）。上のテーブルから1人選んで「状態を断ち切る」（自分も選べる）。使ったあとは何も出さない（何をしたかは情報確認に載る） */
  ui.yomiBlock = function (game) {
    if (game.isDead || game.isSpectator) return "";
    if (!game.yomiOpen) return "";
    const id = game.nightSel && game.nightSel.players && game.nightSel.players[0];
    const nm = id ? nmv(id, ((game.others || []).find((p) => p.id === id) || {}).name) : "";
    return `<div class="sober-box dict-box">
      ${ui.abHead("黄泉の昼能力")}
      <p class="ab-lead">上のテーブルから、<strong>状態を断ち切る相手のカード</strong>を押してください（生きている人から1人。自分も選べます）。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">「状態を断ち切る」を押すと、選んだ相手に付与されている状態（シャッフラー・反転・恋人・未覚醒の酔っ払い・各役職の対象・封印など）を断ち切ります。何も付与されていなくても使ったことになります。使えるのは1回だけで、取り消せません。</p>
      </details>
      <p class="night-step__hint">選択中: <strong>${id ? esc(nm || "?") : "まだ選んでいません"}</strong></p>
      <div class="btn-row" style="justify-content:center;"><button class="btn" ${id ? "" : "disabled"} onclick="ONW.ui.yomiConfirm()">状態を断ち切る</button><button class="btn" onclick="ONW.ui.yomiCancel()">キャンセル</button></div>
    </div>`;
  };
  /** イカロス: 選んだ相手に票を分け与える（確定）。取り消せない。議論は続く。昼能力ボタンからまた別の人に使える（使い切るまで） */
  ui.icarusConfirm = function () {
    const g = ONW.game, id = g.nightSel && g.nightSel.players && g.nightSel.players[0];
    if (!g.icarusOpen || !id || (g.icarusGiven || []).filter((x) => x === id).length >= (g.icarusMax || 1)) return;
    g.icarusOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.net.icarus(id);
    ONW.stage.sync(g); ui.render(g);
  };
  ui.icarusCancel = function () {
    const g = ONW.game;
    g.icarusOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };
  /** イカロスの昼能力の操作欄（昼能力ボタンで開いたとき）。上のテーブルから1人選んで「票を分け与える」。分け与えたあとは何も出さない（何をしたかは情報確認に載る。増えた票数は出さない） */
  ui.icarusBlock = function (game) {
    if (game.isDead || game.isSpectator) return "";
    if (!game.icarusOpen) return "";
    const id = game.nightSel && game.nightSel.players && game.nightSel.players[0];
    const nm = id ? nmv(id, ((game.others || []).find((p) => p.id === id) || {}).name) : "";
    return `<div class="sober-box dict-box">
      ${ui.abHead("イカロスの昼能力")}
      <p class="ab-lead">上のテーブルから、<strong>票を分け与える相手のカード</strong>を押してください（生きている自分以外の1人。もう使い切った人は選べません）。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">「票を分け与える」を押すと、選んだ相手の投票数が増えます（村人陣営の人には1票、それ以外の人には2票。増えた票数は誰にも公開されません）。使うと全員の画面に、太陽へ翼が飛び上がる演出が出ます（だれが・だれに使ったかは分かりません）。同じ人には1回だけ（カルメンに囁かれたときは各プレイヤーに2回ずつ）で、取り消せません。昼のうちなら、昼能力ボタンからまた別の人にも使えます。</p>
      </details>
      <p class="night-step__hint">選択中: <strong>${id ? esc(nm || "?") : "まだ選んでいません"}</strong></p>
      <div class="btn-row" style="justify-content:center;"><button class="btn" ${id ? "" : "disabled"} onclick="ONW.ui.icarusConfirm()">票を分け与える</button><button class="btn" onclick="ONW.ui.icarusCancel()">キャンセル</button></div>
    </div>`;
  };
  /** ホクマー: 議論時間を10秒短縮する（確定）。対象は選ばない。何度でも使える。議論は続く */
  ui.hokmaUse = function () {
    const g = ONW.game;
    if (!g.hokmaOpen) return;
    g.hokmaOpen = false;
    ONW.net.hokma();
    ONW.stage.sync(g); ui.render(g);
  };
  ui.hokmaCancel = function () {
    const g = ONW.game;
    g.hokmaOpen = false;
    ONW.stage.sync(g); ui.render(g);
  };
  /** 代行者: 指令対象を確認する（確定）。対象は選ばない。「対象を守れ」の指令のときだけ、1日1回 */
  ui.agentUse = function () {
    const g = ONW.game;
    if (!g.agentOpen) return;
    g.agentOpen = false;
    ONW.net.agent();
    ONW.stage.sync(g); ui.render(g);
  };
  ui.agentCancel = function () {
    const g = ONW.game;
    g.agentOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };
  /** 代行者（思い込み）: 守る対象を選んで使う（偽の昼能力） */
  ui.agentFakeConfirm = function () {
    const g = ONW.game, id = g.nightSel && g.nightSel.players && g.nightSel.players[0];
    if (!g.agentOpen || !id) return;
    g.agentOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.net.agentFake(id);
    ONW.stage.sync(g); ui.render(g);
  };
  /** 代行者の昼能力の操作欄（昼能力ボタンで開いたとき）。本物は「指令対象を確認する」を押すだけ。思い込み（agentPick）のときは対象を1人選ぶ */
  ui.agentBlock = function (game) {
    if (game.isDead || game.isSpectator) return "";
    if (!game.agentOpen) return "";
    if (game.agentPick) {
      const id = game.nightSel && game.nightSel.players && game.nightSel.players[0];
      const nm = id ? nmv(id, ((game.others || []).find((p) => p.id === id) || {}).name) : "";
      return `<div class="sober-box dict-box">
      ${ui.abHead("代行者の昼能力")}
      <p class="ab-lead">上のテーブルから、<strong>守る対象のカード</strong>を押してください（自分以外の1人）。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">「守る対象にする」を押すと、その人を守る対象にします。取り消せません。</p>
      </details>
      <p class="night-step__hint">選択中: <strong>${id ? esc(nm || "?") : "まだ選んでいません"}</strong></p>
      <div class="btn-row" style="justify-content:center;"><button class="btn" ${id ? "" : "disabled"} onclick="ONW.ui.agentFakeConfirm()">守る対象にする</button><button class="btn" onclick="ONW.ui.agentCancel()">キャンセル</button></div>
    </div>`;
    }
    return `<div class="sober-box dict-box">
      ${ui.abHead("代行者の昼能力")}
      <p class="ab-lead">「指令対象を確認する」を押すと、あなたの指令対象が分かります。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">指令対象が生存していれば追加勝利します。確認できるのは1日1回だけです。取り消せません。</p>
      </details>
      <div class="btn-row" style="justify-content:center;"><button class="btn" onclick="ONW.ui.agentUse()">指令対象を確認する</button><button class="btn" onclick="ONW.ui.agentCancel()">キャンセル</button></div>
    </div>`;
  };
  /** ホクマーの昼能力の操作欄（昼能力ボタンで開いたとき）。対象は選ばず、「昼時間を10秒短縮する」を押すだけ。使ったあとも、昼能力ボタンからまた開いて使える */
  ui.hokmaBlock = function (game) {
    if (game.isDead || game.isSpectator) return "";
    if (!game.hokmaOpen) return "";
    const n = game.hokmaCount || 0;
    return `<div class="sober-box dict-box">
      ${ui.abHead("ホクマーの昼能力")}
      <p class="ab-lead">「昼時間を10秒短縮する」を押すと、議論時間が<strong>10秒短く</strong>なります。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">何度でも使えます（使うたびに10秒ずつ短くなります）。使うと全員の画面に時計が薄く浮き出て針が進む演出が出ます（だれが使ったかは分かりません）。取り消せません。${n ? `（これまでに${n}回使いました）` : ""}</p>
      </details>
      <div class="btn-row" style="justify-content:center;"><button class="btn" onclick="ONW.ui.hokmaUse()">昼時間を10秒短縮する</button><button class="btn" onclick="ONW.ui.hokmaCancel()">キャンセル</button></div>
    </div>`;
  };
  /** 勝負師: 勝利すると思う陣営を選ぶ（確定。選ぶたびに上書き。昼時間中なら何度でも選び直せる） */
  ui.wagererPick = function (key) {
    const g = ONW.game;
    if (!g.wagererOpen) return;
    g.wagererOpen = false;
    ONW.net.wagerer(key);
    ONW.stage.sync(g); ui.render(g);
  };
  ui.wagererCancel = function () {
    const g = ONW.game;
    g.wagererOpen = false;
    ONW.stage.sync(g); ui.render(g);
  };
  /** 勝負師の昼能力の操作欄（昼能力ボタンで開いたとき）。選べる陣営は試合の配役で決まる（ホストから届いた game.wagererOptions）。選んだ予想は自分にだけ通知され、他の人には分からない */
  ui.wagererBlock = function (game) {
    if (game.isDead || game.isSpectator) return "";
    if (!game.wagererOpen) return "";
    const opts = game.wagererOptions || [], cur = game.wagererCur || null;
    return `<div class="sober-box dict-box">
      ${ui.abHead("勝負師の昼能力")}
      <p class="ab-lead">勝利すると思う陣営を1つ選んでください。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">村人陣営か人狼陣営を当てると<strong>追加勝利</strong>、単独の第三陣営を当てると<strong>乗っ取り単独勝利</strong>します。昼時間中なら何度でも選び直せます。予想は自分にだけ通知され、他の人には分かりません。</p>
      </details>
      <div class="btn-row" style="justify-content:center;flex-wrap:wrap;">${opts.map((o) => `<button class="btn${cur === o.key ? " btn--on" : ""}" onclick="ONW.ui.wagererPick('${esc(o.key)}')">${esc(o.label)}の勝利${cur === o.key ? " ✓" : ""}</button>`).join("")}</div>
      <div class="btn-row" style="justify-content:center;"><button class="btn" onclick="ONW.ui.wagererCancel()">キャンセル</button></div>
    </div>`;
  };
  /** 御乱心: 選んだ相手の投票先をランダムに変える（確定）。取り消せない。議論は続く */
  ui.goranshinConfirm = function () {
    const g = ONW.game, id = g.nightSel && g.nightSel.players && g.nightSel.players[0];
    if (!g.goranshinOpen || !id) return;
    g.goranshinOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.net.goranshin(id);
    ONW.stage.sync(g); ui.render(g);
  };
  ui.goranshinCancel = function () {
    const g = ONW.game;
    g.goranshinOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };
  /** 御乱心の昼能力の操作欄（昼能力ボタンで開いたとき）。上のテーブルから1人選んで「投票先を変える」。使ったあとは何も出さない（何をしたかは情報確認に載る） */
  ui.goranshinBlock = function (game) {
    if (game.isDead || game.isSpectator) return "";
    if (game.goranshinDone && !game.goranshinOpen) return "";
    if (!game.goranshinOpen) return "";
    const id = game.nightSel && game.nightSel.players && game.nightSel.players[0];
    const nm = id ? nmv(id, ((game.others || []).find((p) => p.id === id) || {}).name) : "";
    return `<div class="sober-box dict-box">
      ${ui.abHead("御乱心の昼能力")}
      <p class="ab-lead">上のテーブルから、<strong>投票先を変える相手のカード</strong>を押してください（生きている自分以外の1人）。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">「投票先を変える」を押すと、選んだ相手の投票先が、生きている全員の中からランダムな1人に変わります（自分自身になることもあります）。相手が投票しなかったときは何も起きません。誰になったかは結果発表まで分かりません。使えるのは1回だけで、取り消せません。</p>
      </details>
      <p class="night-step__hint">選択中: <strong>${id ? esc(nm || "?") : "まだ選んでいません"}</strong></p>
      <div class="btn-row" style="justify-content:center;"><button class="btn" ${id ? "" : "disabled"} onclick="ONW.ui.goranshinConfirm()">投票先を変える</button><button class="btn" onclick="ONW.ui.goranshinCancel()">キャンセル</button></div>
    </div>`;
  };
  /** 羊の狂人: 選んだ相手を迷える子羊状態にする（確定）。取り消せない。議論は続く */
  ui.sheepConfirm = function () {
    const g = ONW.game, id = g.nightSel && g.nightSel.players && g.nightSel.players[0];
    if (!g.sheepOpen || !id) return;
    g.sheepOpen = false; g.mediumOpen = false; g.counselOpen = false; g.renOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.net.sheep(id);
    ONW.stage.sync(g); ui.render(g);
  };
  ui.sheepCancel = function () {
    const g = ONW.game;
    g.sheepOpen = false; g.mediumOpen = false; g.counselOpen = false; g.renOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };
  /** 羊の狂人の昼能力の操作欄（昼能力ボタンで開いたとき）。上のテーブルから1人選んで「迷える子羊にする」。使ったあとは何も出さない（何をしたかは情報確認に載る） */
  ui.sheepBlock = function (game) {
    if (game.isDead || game.isSpectator) return "";
    if (game.sheepDone && !game.sheepOpen) return "";
    if (!game.sheepOpen) return "";
    const id = game.nightSel && game.nightSel.players && game.nightSel.players[0];
    const nm = id ? nmv(id, ((game.others || []).find((p) => p.id === id) || {}).name) : "";
    return `<div class="sober-box dict-box">
      ${ui.abHead("羊の狂人の昼能力")}
      <p class="ab-lead">上のテーブルから、<strong>迷える子羊にする相手のカード</strong>を押してください（生きている自分以外の1人）。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">「迷える子羊にする」を押すと、選んだ相手の投票先が、生きている全員の中からランダムな1人に変わります（自分自身や羊の狂人本人になることもあります）。人狼陣営の人に使うと、自分の投票先もランダムになります。相手が投票しなかったときは何も起きません。誰になったかは結果発表まで分かりません。使えるのは1回だけで、取り消せません。</p>
      </details>
      <p class="night-step__hint">選択中: <strong>${id ? esc(nm || "?") : "まだ選んでいません"}</strong></p>
      <div class="btn-row" style="justify-content:center;"><button class="btn" ${id ? "" : "disabled"} onclick="ONW.ui.sheepConfirm()">迷える子羊にする</button><button class="btn" onclick="ONW.ui.sheepCancel()">キャンセル</button></div>
    </div>`;
  };
  ui.mediumConfirm = function () {
    const g = ONW.game;
    const id = g.nightSel && g.nightSel.players && g.nightSel.players[0];
    if (!g.mediumOpen || !id) return;
    g.mediumOpen = false; g.counselOpen = false; g.renOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.net.medium(id);
    ONW.stage.sync(g); ui.render(g);
  };
  ui.mediumCancel = function () {
    const g = ONW.game;
    g.mediumOpen = false; g.counselOpen = false; g.renOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };
  /** 霊媒師の昼能力の操作欄（昼能力ボタンで開いたとき）。上のテーブルから、昼議論中に死亡した1人のカードを選んで「霊媒する」。結果は自分だけに届く（情報確認に載る）。使ったあとは何も出さない */
  ui.mediumBlock = function (game) {
    if (game.isDead || game.isSpectator) return "";
    if (game.mediumDone && !game.mediumOpen) return "";
    if (!game.mediumOpen) return "";
    const id = game.nightSel && game.nightSel.players && game.nightSel.players[0];
    const nm = id ? nmv(id, ((game.others || []).find((p) => p.id === id) || {}).name) : "";
    const none = !(game.mediumTargets || []).length;
    return `<div class="sober-box dict-box">
      ${ui.abHead("霊媒師の昼能力")}
      <p class="ab-lead">上のテーブルから、<strong>霊媒する死亡者のカード</strong>を押してください（昼議論中に死亡した自分以外の1人）。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">「霊媒する」を押すと、選んだ人の<strong>最終役職</strong>が分かります。結果はあなただけに伝わり、情報確認で見返せます。呪殺で死亡した人は対象にできません。使えるのは1回だけで、取り消せません。</p>
      </details>
      ${none ? `<p class="night-step__hint"><strong>霊媒できる死亡者がいません。</strong></p>` : `<p class="night-step__hint">選択中: <strong>${id ? esc(nm || "?") : "まだ選んでいません"}</strong></p>`}
      <div class="btn-row" style="justify-content:center;"><button class="btn" ${id ? "" : "disabled"} onclick="ONW.ui.mediumConfirm()">霊媒する</button><button class="btn" onclick="ONW.ui.mediumCancel()">キャンセル</button></div>
    </div>`;
  };
  ui.counselConfirm = function () {
    const g = ONW.game;
    const id = g.nightSel && g.nightSel.players && g.nightSel.players[0];
    if (!g.counselOpen || !id) return;
    g.counselOpen = false; g.renOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.net.counsel(id);
    ONW.stage.sync(g); ui.render(g);
  };
  ui.counselCancel = function () {
    const g = ONW.game;
    g.counselOpen = false; g.renOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };
  /** カウンセラーの昼能力の操作欄（昼能力ボタンで開いたとき）。上のテーブルから1人選んで「更生させる」。成功/失敗は情報確認に載り、対象のカードが「更生」/「失敗」の面でめくれる（本人の画面だけ） */
  ui.counselBlock = function (game) {
    if (game.isDead || game.isSpectator) return "";
    if (game.counselDone && !game.counselOpen) return "";
    if (!game.counselOpen) return "";
    const id = game.nightSel && game.nightSel.players && game.nightSel.players[0];
    const nm = id ? nmv(id, ((game.others || []).find((p) => p.id === id) || {}).name) : "";
    return `<div class="sober-box dict-box">
      ${ui.abHead("カウンセラーの昼能力")}
      <p class="ab-lead">上のテーブルから、<strong>更生させる相手のカード</strong>を押してください（生きている自分以外の1人）。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">「更生させる」を押すと、選んだ相手の最終役職が<strong>狂人系なら村人に更生</strong>します（昇格した狂人も更生でき、昇格は解けます）。狂人系でない相手の場合は失敗します。対象が鍵師にロックされていると、成功したかどうかも分からないまま終わります。使えるのは1回だけで、取り消せません。</p>
      </details>
      <p class="night-step__hint">選択中: <strong>${id ? esc(nm || "?") : "まだ選んでいません"}</strong></p>
      <div class="btn-row" style="justify-content:center;"><button class="btn" ${id ? "" : "disabled"} onclick="ONW.ui.counselConfirm()">更生させる</button><button class="btn" onclick="ONW.ui.counselCancel()">キャンセル</button></div>
    </div>`;
  };
  ui.renConfirm = function () {
    const g = ONW.game;
    const id = g.nightSel && g.nightSel.players && g.nightSel.players[0];
    if (!g.renOpen || !id) return;
    g.renOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.net.ren(id);
    ONW.stage.sync(g); ui.render(g);
  };
  ui.renCancel = function () {
    const g = ONW.game;
    g.renOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };
  /** レンの昼能力の操作欄（昼能力ボタンで開いたとき）。上のテーブルから1人選んで「調べる」。合計3回（カルメンに囁かれると4回）まで使え、同じ相手を何度も調べられる。結果は情報確認に載り、対象のカードが「⭕」/「❌」の面でめくれる（本人の画面だけ。モーゼスのときは印の下に「モーゼス」） */
  ui.renBlock = function (game) {
    if (game.isDead || game.isSpectator) return "";
    if (game.renDone && !game.renOpen) return "";
    if (!game.renOpen) return "";
    const id = game.nightSel && game.nightSel.players && game.nightSel.players[0];
    const nm = id ? nmv(id, ((game.others || []).find((p) => p.id === id) || {}).name) : "";
    const rem = typeof game.renRemain === "number" ? game.renRemain : null;
    return `<div class="sober-box dict-box">
      ${ui.abHead("レンの昼能力")}
      <p class="ab-lead">上のテーブルから、<strong>役職の変化を調べる相手のカード</strong>を押してください（生きている自分以外の1人）。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">「調べる」を押すと、選んだ相手の<strong>最終役職が初期役職から変化しているかどうか</strong>が分かります。対象の最終役職が<strong>モーゼス</strong>の場合は、そのことも分かります。${rem !== null ? `あと<strong>${rem}回</strong>使えます（同じ相手を何度も調べられます）。` : "合計3回まで使えます（同じ相手を何度も調べられます）。"}取り消せません。</p>
      </details>
      <p class="night-step__hint">選択中: <strong>${id ? esc(nm || "?") : "まだ選んでいません"}</strong></p>
      <div class="btn-row" style="justify-content:center;"><button class="btn" ${id ? "" : "disabled"} onclick="ONW.ui.renConfirm()">調べる</button><button class="btn" onclick="ONW.ui.renCancel()">キャンセル</button></div>
    </div>`;
  };
  ui.psyConfirm = function () {
    const g = ONW.game;
    const sel = (g.nightSel && g.nightSel.players) || [];
    if (!g.psyOpen || sel.length !== 2) return;
    g.psyOpen = false; const a = sel[0], b = sel[1]; g.nightSel = { players: [], graves: [] };
    ONW.net.psy(a, b);
    ONW.stage.sync(g); ui.render(g);
  };
  ui.psyCancel = function () {
    const g = ONW.game;
    g.psyOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };
  /** 心理士の昼能力の操作欄（昼能力ボタンで開いたとき）。上のテーブルから2人選んで「検査する」。1日に1回（カルメンに村人陣営として囁かれると2回）まで。結果は情報確認に載り、選んだ2人のカードが「適合」/「未適合」の面でめくれる（本人の画面だけ） */
  ui.psyBlock = function (game) {
    if (game.isDead || game.isSpectator) return "";
    if (game.psyDone && !game.psyOpen) return "";
    if (!game.psyOpen) return "";
    const sel = (game.nightSel && game.nightSel.players) || [];
    const names = sel.map((id) => nmv(id, ((game.others || []).find((p) => p.id === id) || {}).name));
    const rem = typeof game.psyRemain === "number" ? game.psyRemain : null;
    return `<div class="sober-box dict-box">
      ${ui.abHead("心理士の昼能力")}
      <p class="ab-lead">上のテーブルから、<strong>検査する2人のカード</strong>を押してください（生きている自分以外の2人）。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">「検査する」を押すと、選んだ2人の<strong>最終役職が同じ陣営扱いかどうか</strong>が分かります（同じなら適合、別なら不適合。第三陣営は基本的に役職ごとに別陣営扱いですが、同じ役職同士は同じ扱いです）。結果はあなたにだけ分かり、情報確認に残ります。${rem !== null ? `あと<strong>${rem}回</strong>使えます。` : "1日に1回だけ使えます（カルメンに村人陣営として囁かれると2回まで）。"}取り消せません。</p>
      </details>
      <p class="night-step__hint">選択中: <strong>${sel.length ? sel.map((id, i) => esc(names[i] || "?")).join(" と ") : "まだ選んでいません"}（${sel.length}/2人）</strong></p>
      <div class="btn-row" style="justify-content:center;"><button class="btn" ${sel.length === 2 ? "" : "disabled"} onclick="ONW.ui.psyConfirm()">検査する</button><button class="btn" onclick="ONW.ui.psyCancel()">キャンセル</button></div>
    </div>`;
  };
  ui.dictCancel = function () {
    const g = ONW.game;
    g.dictOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };
  /** 独裁者の昼能力の操作欄（昼能力ボタンで開いたとき）。上のテーブルから1人選んで「独裁を宣言する」 */
  ui.dictBlock = function (game) {
    if (!game.dictOpen || game.isDead || game.isSpectator) return "";
    const id = game.nightSel && game.nightSel.players && game.nightSel.players[0];
    const nm = id ? nmv(id, ((game.others || []).find((p) => p.id === id) || {}).name) : "";
    return `<div class="sober-box dict-box">
      ${ui.abHead("独裁者の昼能力")}
      <p class="ab-lead">上のテーブルから、<strong>独裁で処刑する相手のカード</strong>を押してください（生きている自分以外の1人）。</p>
      ${ui.abHelpStart(game)}
      <p class="night-step__hint">「独裁を宣言する」を押すと、すぐに議論を打ち切って、選んだ相手だけを処刑します（投票はしません）。取り消せません。</p>
      </details>
      <p class="night-step__hint">選択中: <strong>${id ? esc(nm || "?") : "まだ選んでいません"}</strong></p>
      <div class="btn-row" style="justify-content:center;"><button class="btn" ${id ? "" : "disabled"} onclick="ONW.ui.dictConfirm()">独裁を宣言する</button><button class="btn" onclick="ONW.ui.dictCancel()">キャンセル</button></div>
    </div>`;
  };
  ui.abilityCancel = function () {
    const g = ONW.game;
    g.abilityOpen = false; g.nightSel = { players: [], graves: [] };
    ONW.stage.sync(g); ui.render(g);
  };

  // ---- チャット ----
  function chatHtml(game) {
    if (game.gameMode === "ww" && game.wwChannel === "wolf") {   // 人狼モードの狼チャット（見られる人だけに届いている）
      const wl = game.wwWolfLog || [];
      return wl.length ? wl.map((c) => `<div class="chat-line chat-tp"><span class="chat-ghost__tag">【狼】</span><strong class="rs-pl rs-me">${esc(c.name)}</strong>: ${esc(c.text)}</div>`).join("") : `<div class="chat-line chat-empty">まだ発言はありません。</div>`;
    }
    // 観戦者・死亡者には、議論と霊界の発言が時刻順に1本で流れる。生存者には議論だけ（霊界の発言は届かない）
    const src = [...(ui.canGhost() ? mergedChat(game) : (game.chatLog || [])), ...(game.tpLogView || []).map((c) => ({ ...c, tp: true })), ...(game.whisperLogView || []).map((c) => ({ ...c, whisper: true }))].sort((a, b) => (a.at || 0) - (b.at || 0));   // テレパシー: 届いた人（成分のメンバー・観戦者）にだけ、時刻順に混ざって流れる
    const names = ONW.utils.playerNames();   // COの文章の中のプレイヤー名をオレンジにする
    const bub = game.bubbleChat === true;   // 吹き出しチャット（ルーム設定）。ON のとき、発言をアイコン+名前つきの吹き出しにする
    const meP = (game.lobbyPlayers || [])[game.meIndex], myName = (meP && meP.name) || game.myName || (ONW.net && ONW.net.myName) || null;   // 試合中に入り直すと lobbyPlayers/meIndex は作り直されない（ロビー配布が来ない）ので、配役メッセージで届く myName を正にする（自分の発言が他人の吹き出しになる対策）
    const achvByName = {};   // 実績: 発言者の装備中実績（吹き出しチャットONのとき、自分の発言は名前の左・他者は名前の右に実績名を出す。作者決定 2026-11-26）
    if (ONW.achievements) { (game.lobbyPlayers || []).forEach((p) => { if (p.achv) achvByName[p.name] = p.achv; }); src.forEach((c) => { if (c.name && c.achv) achvByName[c.name] = c.achv; }); }
    const nameRow = (nameHtml, achvId, mine, tagHtml) => (ONW.achievements && ONW.achievements.bubbleNameHtml ? ONW.achievements.bubbleNameHtml(nameHtml, achvId, mine, tagHtml) : `<div class="bub__name">${tagHtml || ""}${nameHtml}</div>`);
    const bubble = (c, extra) => { const mine = c.name === myName; return `<div class="bub${mine ? " bub--me" : ""}${extra || ""}">${ONW.account && ONW.account.avatarHtml ? ONW.account.avatarHtml(c.name, null, "av--bub") : ""}<div class="bub__body">${nameRow(esc(c.name), c.achv || achvByName[c.name], mine, extra ? `<span class="chat-ghost__tag">【霊界】</span>` : "")}<div class="bub__text">${esc(c.text)}</div></div></div>`; };
    // COボタンの発言（「名前: 占い師CO」。name は無く text の先頭が発言者）も、吹き出しのとき発言者つきの吹き出しにする。発言者が取れない行（口封じの通知など）は今までの1行
    const coBubble = (c) => {
      const m = String(c.text == null ? "" : c.text).match(/^([^:：\s][^:：]{0,30}?)\s*[:：]\s*([\s\S]*)$/);
      if (!m) return null;
      const mine = m[1] === myName;
      return `<div class="bub bub--co${mine ? " bub--me" : ""}">${ONW.account && ONW.account.avatarHtml ? ONW.account.avatarHtml(m[1], null, "av--bub") : ""}<div class="bub__body">${nameRow(esc(m[1]), achvByName[m[1]], mine, "")}<div class="bub__text">${ONW.utils.tintCo(m[2], names, false)}</div></div></div>`;
    };
    const lines = src.map((c) => c.whisper
      ? `<div class="chat-line chat-whisper"><span class="chat-ghost__tag">【囁き】</span>${esc(c.text)}</div>`
      : c.tp
      ? `<div class="chat-line chat-tp"><span class="chat-ghost__tag">【テレパシー】</span><strong class="rs-pl rs-me">${esc(c.name)}</strong>: ${esc(c.text)}</div>`
      : bub && c.ghost ? bubble(c, " bub--ghost") : bub && c.kind === "co" && coBubble(c) ? coBubble(c) : c.ghost
      ? `<div class="chat-line chat-ghost"><span class="chat-ghost__tag">【霊界】</span><strong class="rs-pl rs-me">${esc(c.name)}</strong>: ${esc(c.text)}</div>`
      : c.kind === "death"
      ? `<div class="chat-line chat-death">${esc(c.text)}</div>`
      : c.kind === "sys"
      ? `<div class="chat-line chat-sys">${esc(c.text)}</div>`
      : c.kind === "co"
      ? `<div class="chat-line chat-co">${ONW.utils.tintCo(c.text, names, true)}</div>`
      : bub ? bubble(c)
      : `<div class="chat-line"><strong class="rs-pl rs-me">${esc(c.name)}</strong>: ${esc(c.text)}</div>`).join("");
    return lines || `<div class="chat-line chat-empty">まだ発言はありません。</div>`;
  }
  /** ヘッダーのフェーズ名に残り時間を出す */
  /** 鈴の巫女の鈴（パン屋のバナーの仕組み）: 🔔 のバナーが回数ぶん出て、SE「bell」も回数ぶん鳴る（作者メモ）。
   *  1回ぶんのバナーは約0.85秒。連続するときは少し間を空けて順に出す。SEはバナーの出るたびに鳴らす */
  let bellQueue = 0, bellBusy = false;
  function bellStep() {
    if (bellQueue <= 0) { bellBusy = false; return; }
    bellBusy = true; bellQueue--;
    document.querySelectorAll(".bell-banner").forEach((e) => e.remove());
    const b = document.createElement("div"); b.className = "bell-banner";
    b.innerHTML = `<span class="bell-banner__ic">🔔</span><span class="bell-banner__tx">鈴の音が聞こえました</span>`;
    document.body.appendChild(b);
    if (ONW.sound) ONW.sound.se("bell");
    setTimeout(() => { b.remove(); setTimeout(bellStep, 120); }, 850);
  }
  ui.showBell = (n) => {
    bellQueue += Math.max(1, Math.min(20, n | 0));   // 回数ぶん（安全のため最大20回まで）
    if (!bellBusy) bellStep();
  };
  ui.clearBell = () => { bellQueue = 0; document.querySelectorAll(".bell-banner").forEach((e) => e.remove()); };   // 画面遷移の保険

  /** ドーナツ屋: 届いた本人の画面にだけ「ドーナツが届きました」のバナーを出す（パン屋のバナーと同じ仕組み。粗悪なドーナツのときは文面が変わる） */
  ui.showDonut = function (kind) {
    document.querySelectorAll(".donut-banner").forEach((e) => e.remove());
    const el = document.createElement("div");
    el.className = "donut-banner";
    el.innerHTML = `<span class="donut-banner__icon">🍩</span><span class="donut-banner__text">${kind === "defective" ? "粗悪なドーナツが届きました" : "ドーナツが届きました"}</span>`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  };
  /** スクリューガム: 銀狼の気配の通知バナーを出す（スクリューガム本人の画面だけ。パン屋のバナーと同じ位置・同じ長さ） */
  ui.showScrewSilver = function (has) {
    document.querySelectorAll(".screw-banner").forEach((e) => e.remove());
    const el = document.createElement("div");
    el.className = "screw-banner";
    el.innerHTML = `<span class="screw-banner__icon">🐺</span><span class="screw-banner__text">${has ? "銀狼の気配があります" : "銀狼の気配はありません"}</span>`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  };
  /** パン屋: 昼のタイマーが動き出す瞬間に「パンが焼けました」のバナーを出す（誰がパン屋かは出さない） */
  ui.showBread = function (n) {
    document.querySelectorAll(".bread-banner").forEach((e) => e.remove());
    const el = document.createElement("div");
    el.className = "bread-banner";
    el.innerHTML = `<span class="bread-banner__icon">🍞</span><span class="bread-banner__text">${n > 1 ? `パンが${n}個焼けました` : "パンが焼けました"}</span>`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  };
  /** 愉快犯: 「愉快な笑い声が聞こえました。」のバナー（誰が愉快犯かは出さない。見た目は仮。stage.js の PRANK_MS と同じ長さで消える） */
  ui.showPrankster = function (ms) {
    document.querySelectorAll(".prk-banner").forEach((e) => e.remove());
    const el = document.createElement("div");
    el.className = "prk-banner";
    el.innerHTML = `<span class="prk-banner__text">愉快な笑い声が聞こえました。</span>`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), ms || 3400);
  };
  /** 従者: ご主人に「あなたの従者がいるようです」のバナーを出す（パン屋のバナーと同じ位置・同じ長さ。カードには重ならない。誰が従者かは出さない） */
  ui.showServant = function () {
    document.querySelectorAll(".servant-banner").forEach((e) => e.remove());
    const el = document.createElement("div");
    el.className = "servant-banner";
    el.innerHTML = `<span class="servant-banner__text">あなたの従者がいるようです</span>`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  };
  /** カルメン: 村人陣営として囁かれた人に「あなたはカルメンに囁かれました」のバナーを出す（従者通知と同じ作り・同じ長さ。誰が囁いたかは出さない。ほかのバナーと重ならない位置） */
  ui.showCarmen = function (text) {   // text: 「あなたは調和開拓者に囁かれました」など（なければカルメン）
    document.querySelectorAll(".carmen-banner").forEach((e) => e.remove());
    const el = document.createElement("div");
    el.className = "servant-banner carmen-banner";
    el.innerHTML = `<span class="servant-banner__text">${esc(String(typeof text === "string" && text ? text : "あなたはカルメンに囁かれました。").replace(/。$/, ""))}</span>`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  };
  /** 弁護士: 依頼人に「あなたに弁護士がついています」のバナーを出す（従者通知と同じ作り・同じ長さ。誰が弁護士かは出さない。従者バナーと重ならないよう少し下） */
  ui.showLawyer = function () {
    document.querySelectorAll(".lawyer-banner").forEach((e) => e.remove());
    const el = document.createElement("div");
    el.className = "servant-banner lawyer-banner";
    el.innerHTML = `<span class="servant-banner__text">あなたに弁護士がついています</span>`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  };
  /** シンデレラ: ガラスの靴を拾った本人の画面にだけバナーを出す（作者仕様 2026-12-25） */
  ui.showShoe = function () {
    document.querySelectorAll(".shoe-banner").forEach((e) => e.remove());
    const el = document.createElement("div");
    el.className = "servant-banner shoe-banner";
    el.innerHTML = `<img class="shoe-banner__img" src="img/glass-shoe.png" alt=""><span class="servant-banner__text">ガラスの靴を拾いました</span>`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  };
  /** 黒鳥の狂人: 第三陣営だったため付与に失敗した本人の画面にだけバナーを出す（待機時間。従者通知と同じ作り・同じ長さ） */
  ui.showBlackBirdFail = function () {
    document.querySelectorAll(".blackbird-banner").forEach((e) => e.remove());
    const el = document.createElement("div");
    el.className = "servant-banner blackbird-banner";
    el.innerHTML = `<span class="servant-banner__text">黒鳥は失敗しました。</span>`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  };
  /** 猪の狂人: 突進先がランダムに決まった本人の画面にだけ「あなたは○○に突進します。」のバナーを出す（作者仕様 2026-12-30。従者通知と同じ作り・同じ長さ） */
  ui.showBoar = function (text) {
    document.querySelectorAll(".boar-banner").forEach((e) => e.remove());
    const el = document.createElement("div");
    el.className = "servant-banner boar-banner";
    el.innerHTML = `<span class="servant-banner__text">🐗 ${esc(String(text || ""))}</span>`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  };
  ui.updateTimer = function () {
    if (ONW.stage && ONW.stage.drunkTick) ONW.stage.drunkTick();   // 酔っ払い: 自分のカードの「酔いが覚めるまで」を毎秒更新
    if (ONW.stage && ONW.stage.coffeeTick) ONW.stage.coffeeTick();   // ケセド: 自分のカードの「コーヒータイム終了まで」を毎秒更新
    syncSkipBtn();   // ホスト用スキップボタンの表示を毎秒合わせる
    const g = ONW.game, el = document.getElementById("phase-label");
    if (!el) return;
    const base = g.phase === ONW.PHASE.ONLINE_SPECTATE ? `観戦中（${PHASE_LABEL[g.specPhase] ?? "―"}）` : phaseName(g);
    const t = g.phase === ONW.PHASE.ONLINE_RESULT ? null : g.remain;   // 結果発表ではタイマーを出さない
    document.body.classList.toggle("res-phase", g.phase === ONW.PHASE.ONLINE_RESULT);
    // スマホ: 残り時間を大きく見せるため、フェーズ名・「残り」・時間を別の span にする（textContent は従来と同じ「フェーズ名 残り mm:ss」。css .ph-time）。残り10秒以下は赤くして脈打たせる（PC版の大きなタイマーと同じ）
    const inf = !!g.actWaitKind && !g.settling && t == null;   // 行動完了ボタンONの夜・朝・投票は無限時間（∞と出す。待機時間はタイマー）
    const has0 = inf || !(t == null || t < 0), clock = inf ? "∞" : has0 ? ONW.utils.formatClock(t) : "";
    if (!has0) { if (el.textContent !== base || el.querySelector(".ph-time")) el.textContent = base; }
    else {
      let nm = el.querySelector(".ph-name"), tm = el.querySelector(".ph-time");
      if (!nm || !tm) { el.innerHTML = `<span class="ph-name"></span> <span class="ph-rem">残り</span> <span class="ph-time"></span>`; nm = el.querySelector(".ph-name"); tm = el.querySelector(".ph-time"); }
      if (nm.textContent !== base) nm.textContent = base;
      if (tm.textContent !== clock) tm.textContent = clock;
    }
    el.classList.toggle("low", has0 && !inf && t <= 10);
    const dc = document.getElementById("day-clock"); if (dc) dc.classList.add("ph-off");   // オンラインでは「――」しか出ない2つ目の枠は出さない（小さい画面の縦を食うため）
    // PC版: 左の大きなタイマー（残り10秒以下で赤くする）
    const bt = document.getElementById("big-timer");
    if (bt) {
      const has = inf || !(t == null || t < 0);
      bt.querySelector(".big-timer__phase").textContent = base;
      bt.querySelector(".big-timer__time").textContent = inf ? "∞" : has ? ONW.utils.formatClock(t) : "――";
      bt.classList.toggle("low", has && !inf && t <= 10);
      bt.classList.toggle("idle", !has);
    }
    // 全画面チャットを開いているときも、上の空きスペースで残り時間が分かるようにする（作者要望 2026-11-26: チャット中は本画面のタイマーが隠れて投票時間に気づけない）
    const ct = document.getElementById("chat-timer");
    if (ct) {   // 議論画面の #phase-label と同じ形（フェーズ名・「残り」・大きな時間の3分割。作者要望 2026-11-26）
      if (!has0) { if (ct.textContent !== base || ct.querySelector(".ph-time")) ct.textContent = base; }
      else {
        let nm = ct.querySelector(".ph-name"), tm = ct.querySelector(".ph-time");
        if (!nm || !tm) { ct.innerHTML = `<span class="ph-name"></span> <span class="ph-rem">残り</span> <span class="ph-time"></span>`; nm = ct.querySelector(".ph-name"); tm = ct.querySelector(".ph-time"); }
        if (nm.textContent !== base) nm.textContent = base;
        if (tm.textContent !== clock) tm.textContent = clock;
      }
      ct.classList.toggle("low", has0 && !inf && t <= 10);
    }
  };

  // ---- 下に固定: プレイヤー一覧と「何をCOしているか」----
  function coLabel(co) {
    if (!co) return ["未CO", "co-none"];
    if (String(co).startsWith("team:")) {
      const t = co.slice(5);
      return [{ village: "村人陣営CO", wolf: "人狼陣営CO", third: "第三陣営CO" }[t] || "陣営CO", "t-" + t];
    }
    const info = ONW.roles.getInfo(co);
    return [`${info.name}CO`, ONW.utils.dupCoClass(co) || "t-" + info.team];   // 重複役のCO札は陣営色でなく、その重複役の色（作者指示 2026-12-15）
  }
  /** プレイヤー一覧の行。ホストで boardView が欠けている/古いときは、正規の players（CPU含む）から組み直す（入り直し・引き継ぎで一覧に自分しか出ない対策） */
  function boardRows(g) {
    const bv = g.boardView || [];
    if (ONW.net.isHost && g.inGame && (g.players || []).length && bv.length !== g.players.length) {
      return g.players.map((p) => { const e = (g.coBoard || {})[p.id] || {}; return { id: p.id, name: p.name, cpu: !!p.isCpu, dead: (g.deadIds || []).includes(p.id), co: e.co || null, cos: e.cos || (e.co ? [e.co] : []), results: e.results || [] }; });
    }
    return bv;
  }
  /** 1人ぶんの開示結果（CO履歴）の行HTML一覧。連鎖CO（{t, chain, cid}）は「墓荒らし→ドッペルゲンガー→占い師」の見出し＋最後の役職の結果だけにまとめる（作者指示 2026-11-29） */
  function coResultLines(p, names) {
    const rs = p.results || [], out = [];
    for (let i = 0; i < rs.length; i++) {
      const e = rs[i];
      if (e && typeof e === "object" && e.chain) {
        let j = i, longest = e.chain;
        while (j < rs.length && rs[j] && typeof rs[j] === "object" && rs[j].chain && rs[j].cid === e.cid) { if (rs[j].chain.length >= longest.length) longest = rs[j].chain; j++; }
        out.push(`<div class="cb-r cb-chain">${longest.map((r) => esc((ONW.roles.getInfo(r) || {}).name || r)).join("→")}</div>`);
        for (let k = i; k < j; k++) if (rs[k].chain.length === longest.length) out.push(`<div class="cb-r">${ONW.utils.tintCo(rs[k].t, names)}</div>`);
        i = j - 1;
      } else out.push(`<div class="cb-r">${ONW.utils.tintCo(String((e && e.t) || e || ""), names)}</div>`);
    }
    return out;
  }
  /** COボタンの「CO履歴」用の表: 左 = アイコン（名前つき）/ 右 = 上段 CO、下段 結果（「対象 → 結果」） */
  ui.coTable = function () {
    const g = ONW.game, me = ONW.net.myId();
    return `<div class="cb-table">` + boardRows(g).map((p) => {
      const [label0, cls] = coLabel(p.co);   // 死亡しても元のCOは消さない（半透明の赤を重ねるだけ。作者指示 2026-12-15）
      const label = p.cos && p.cos.length > 1 ? p.cos.map((co) => coLabel(co)[0]).join("＋") : label0;
      const res = coResultLines(p, ONW.utils.playerNames()).join("");
      return `<div class="cb-row ${p.id === me ? "cb-me" : ""} ${p.dead ? "cb-dead" : ""}">
        <div class="cb-who">${ONW.account.avatarHtml(p.name, null, "av--sm")}<span class="cb-name rs-pl rs-me">${esc(p.name)}${p.cpu ? '<small class="cb-cpu">CPU</small>' : ""}</span></div>
        <div class="cb-what"><div class="cb-co ${cls}">${label}</div>${res ? `<div class="cb-results">${res}</div>` : ""}</div></div>`;
    }).join("") + `</div>`;
  };
  /** CO状況の詳細（下欄のCO状況をタップ／クリックで開く。作者指示 2026-12-15）:
   *  一人ひとり1行に分け、左が名前列（欠けさせない）・右が情報列（COの並び＋対抗相手の名前＋開示結果）。
   *  対抗はハイライトではなく「対抗 ○○」と相手の名前で出す。未COは破線で弱く、死亡者もCO名を残して死因を添える。
   *  開いている間は盤面の更新に追随する */

  // ---- 個人マーカー（作者指示 2026-12-15）: 「この人はこの役」と自分だけに見える印を置ける（人狼殺・メトロポリス式）。
  //      他のプレイヤーには送らない。端末内にだけ保存し、ロビーに戻ったら消える
  let myMarkers = {}, markerSig = null;
  const MARKER_STORE = "onw.markers.v1";
  function syncMarkers(g, rows) {
    if (!g.inGame || !rows.length) {
      if (markerSig !== null) { myMarkers = {}; markerSig = null; try { localStorage.removeItem(MARKER_STORE); } catch (e) {} }
      return;
    }
    const sig = rows.map((p) => p.id + ":" + p.name).join("|");
    if (sig === markerSig) return;
    markerSig = sig; myMarkers = {};
    try {
      const saved = JSON.parse(localStorage.getItem(MARKER_STORE) || "null");
      if (saved && saved.sig === sig && Date.now() - (saved.at || 0) < 6 * 3600 * 1000) myMarkers = saved.markers || {};
      Object.keys(myMarkers).forEach((k) => { if (!Array.isArray(myMarkers[k])) myMarkers[k] = myMarkers[k] ? [myMarkers[k]] : []; if (!myMarkers[k].length) delete myMarkers[k]; });   // 旧形式（1人1つ）から複数形式へ
    } catch (e) {}
  }
  function saveMarkers() {
    try { localStorage.setItem(MARKER_STORE, JSON.stringify({ sig: markerSig, at: Date.now(), markers: myMarkers })); } catch (e) {}
  }
  const markerLabel = (m) => !m ? "" : String(m).startsWith("team:")
    ? ({ village: "村人陣営", wolf: "人狼陣営", third: "第三陣営" }[m.slice(5)] || "陣営")
    : ((ONW.ROLE_INFO[m] || {}).name || m);
  const markerCls = (m) => !m ? "" : String(m).startsWith("team:") ? "t-" + m.slice(5)
    : (ONW.utils.dupCoClass(m) || "t-" + ((ONW.ROLE_INFO[m] || {}).team || "third"));
  const markersOf = (id) => Array.isArray(myMarkers[id]) ? myMarkers[id] : (myMarkers[id] ? [myMarkers[id]] : []);
  const markerArg = (v) => esc(JSON.stringify(v));   // onclick="..." の中に入れるので、JSONの二重引用符をそのまま出すと属性が途中で切れてボタンが効かなくなる
  ui.setMarker = function (id, m) {   // 1人に複数置ける（作者指示 2026-12-15）。押すたびに付け外し、選択画面は閉じない
    if (!m) delete myMarkers[id];
    else {
      const cur = markersOf(id);
      myMarkers[id] = cur.includes(m) ? cur.filter((x) => x !== m) : [...cur, m];
      if (!myMarkers[id].length) delete myMarkers[id];
    }
    saveMarkers();
    ui.updateBoard();
    if (document.getElementById("marker-overlay")) ui.openMarkerPicker(id, true);   // 選択中表示を更新（複数選べるので開いたまま。候補セクションの開閉も保つ）
  };
  ui.closeMarkerPicker = function () { const w = document.getElementById("marker-overlay"); if (w) w.remove(); };
  ui.toggleMarkerCand = function (btn) {   // マーカーの候補セクションは、押さないと表示されない（作者指示 2026-12-15）
    const box = btn && btn.nextElementSibling;
    if (!box) return;
    box.hidden = !box.hidden;
    btn.setAttribute("aria-expanded", box.hidden ? "false" : "true");
    btn.classList.toggle("mk-sec-open", !box.hidden);
  };
  ui.openMarkerPicker = function (id, keepCand) {   // 候補セクションは閉じているのがデフォルト（作者指示 2026-12-15）。keepCand はマーカー付け外しの再描画用で、開いていた候補だけ保つ
    const g = ONW.game, rows = boardRows(g);
    syncMarkers(g, rows);
    const p = rows.find((x) => x.id === id);
    if (!p) return;
    // 役職一覧は配役にある役職＋候補セクションだけに絞る（すべての役職があると候補セクションの意味がない。作者指摘 2026-12-15）
    const deckRoles = [];
    const addDeckRole = (r) => { if (r && r !== "client" && ONW.ROLE_INFO[r] && !deckRoles.includes(r)) deckRoles.push(r); };
    ((g.tfView && g.tfView.deck) || []).forEach((gr) => (gr.items || []).forEach((it) => addDeckRole(it.r)));
    (g.deck || []).forEach((x) => addDeckRole(typeof x === "string" ? x : x.r));
    ((g.tfView && g.tfView.pairs) || []).forEach((pr) => { addDeckRole(pr && pr.b); addDeckRole(pr && pr.a); });   // 変化公開の役も置ける
    const tfLines = ((g.tfView && g.tfView.lines) || []).join(" ");
    const candSecs = [
      ["shuffler", "シャッフル候補", () => (ONW.shuffler ? ONW.shuffler.pool() : [])],
      ["cosplayer", "コスプレ候補", () => (ONW.cosplayer ? ONW.cosplayer.pool() : [])],
      ["lucky_block", "ラッキーブロック候補", () => (ONW.luckyBlock ? ONW.luckyBlock.candidates().filter((r) => !ONW.addons || ONW.addons.roleEnabled(g, r)) : [])],
    ].filter(([role]) => deckRoles.includes(role) || (role === "shuffler" && g.candBtn && g.candBtn.sh) || (role === "cosplayer" && g.candBtn && g.candBtn.co) || tfLines.includes((ONW.ROLE_INFO[role] || {}).name || role));
    const mine = markersOf(id);
    const chip = (m) => `<button type="button" class="mk-chip ${markerCls(m)} ${mine.includes(m) ? "mk-on" : ""}" data-name="${esc(markerLabel(m))}" onclick="ONW.ui.setMarker(${markerArg(id)}, ${markerArg(m)})">📌 ${esc(markerLabel(m))}</button>`;
    let w = document.getElementById("marker-overlay");
    const openCand = keepCand && w ? [...w.querySelectorAll(".mk-sec-btn.mk-sec-open")].map((b) => b.dataset.cand) : [];
    const prevQuery = keepCand && w && w.querySelector(".mk-search") ? w.querySelector(".mk-search").value : "";
    if (!w) { w = document.createElement("div"); w.id = "marker-overlay"; document.body.appendChild(w); }
    w.onclick = (e) => { if (e.target === w) ui.closeMarkerPicker(); };
    w.innerHTML = `<div class="mk-box" role="dialog" aria-modal="true" aria-label="マーカー">
      <div class="mk-title"><span>${esc(p.name)} のマーカー</span><span class="mk-sum">自分だけに見えます・複数置けます</span><button class="x-close" type="button" aria-label="閉じる" onclick="ONW.ui.closeMarkerPicker()">✕</button></div>
      <input class="mk-search" type="search" placeholder="役職名で検索" aria-label="役職名で検索" value="${esc(prevQuery)}">
      <div class="mk-list">
        <div class="mk-sec">陣営</div><div class="mk-chips">${["team:village", "team:wolf", "team:third"].map(chip).join("")}</div>
        ${deckRoles.length ? `<div class="mk-sec">今回の配役</div><div class="mk-chips">${deckRoles.map(chip).join("")}</div>` : ""}
        ${candSecs.map(([key, label, list]) => `<button type="button" class="mk-sec mk-sec-btn ${openCand.includes(key) ? "mk-sec-open" : ""}" data-cand="${key}" aria-expanded="${openCand.includes(key) ? "true" : "false"}" onclick="ONW.ui.toggleMarkerCand(this)">${label}<span class="mk-sec-go">›</span></button><div class="mk-chips mk-cand-chips" ${openCand.includes(key) ? "" : "hidden"}>${[...new Set(list())].filter((r) => ONW.ROLE_INFO[r]).map(chip).join("")}</div>`).join("")}
      </div>
      ${mine.length ? `<button type="button" class="mk-clear" onclick="ONW.ui.setMarker(${markerArg(id)}, null)">マーカーを全部外す（${mine.length}個）</button>` : ""}
    </div>`;
    const input = w.querySelector(".mk-search");
    const applySearch = () => {
      const q = input.value.trim();
      w.querySelectorAll(".mk-chip").forEach((c) => { c.style.display = !q || c.dataset.name.includes(q) ? "" : "none"; });
      w.querySelectorAll(".mk-cand-chips").forEach((box) => {   // 検索には候補の中の役職も引っかかる（作者指示 2026-12-15）
        const btn = box.previousElementSibling;
        const hit = [...box.querySelectorAll(".mk-chip")].some((c) => c.style.display !== "none");
        box.hidden = q ? !hit : !(btn && btn.classList.contains("mk-sec-open"));
        if (btn) btn.style.display = q && !hit ? "none" : "";
      });
    };
    if (input) { input.addEventListener("input", applySearch); if (prevQuery) applySearch(); }
  };
  let coDetailOpen = false;
  ui.openCoDetail = function () { coDetailOpen = true; document.body.classList.add("co-detail-open"); ui.refreshCoDetail(); };   // 情報確認と同時に開ける（作者指示 2026-12-15。両方開いたら上下／左右に分けて出す）
  ui.closeCoDetail = function () { coDetailOpen = false; document.body.classList.remove("co-detail-open"); const w = document.getElementById("coboard-overlay"); if (w) w.remove(); };
  ui.refreshCoDetail = function () {
    if (!coDetailOpen) return;
    const g = ONW.game, me = ONW.net.myId(), rows = boardRows(g), names = ONW.utils.playerNames();
    syncMarkers(g, rows);
    const coDone = rows.filter((p) => p.co).length;
    // ---- 対抗相手（生存者どうし。相手の名前で出す）----
    // 1) 最終COが同じ（陣営COは除く）。村人・人狼・重複役のように複数いてもおかしくないCOは対抗にしない
    //    （狼憑きも村人も村人COになるので、村人COどうしは対抗ではない。作者相談 2026-12-15）。
    //    共有者・双子など相方を結果開示で明かす役職は、結果開示が異なる場合のみ対抗（作者指示 2026-12-15）
    // 2) 情報対抗（作者指示 2026-12-15）: 占い結果など開示した情報が、相手のCOや相手の開示した情報と食い違う場合も対抗にする（占いに関わらず）。
    //    例: Aが「B → 人狼」と言ってBがパン屋CO／Aが「墓地1 → ペンギン」と言ってBがペンギンCO。
    //    開示の短文（CO状況に出ている文）から「誰が何であると言ったか」を読み取るので、CO取り消しで開示が消えれば対抗も消える
    const oppSets = rows.map(() => new Set());
    const oppKeys = rows.map(() => new Map());   // 対抗の理由の枠。どっちが対抗か分からない同じ枠の相手どうしは「 or 」、対抗が確定している別々の理由は「/」で全員並べる（作者訂正 2026-12-15。例: 魔理沙/くろは or 霊夢）
    const oppDef = rows.map(() => new Set());   // 枠なし（情報とCOの直接の食い違い）で確定している相手。orの枠にも入っていたら確定を優先する
    const addOpp = (i, j, key) => {
      if (i === j || rows[i].dead || rows[j].dead) return;
      oppSets[i].add(j); oppSets[j].add(i);
      if (key) [[i, j], [j, i]].forEach(([a, b]) => { if (!oppKeys[a].has(b)) oppKeys[a].set(b, new Set()); oppKeys[a].get(b).add(key); });
      else { oppDef[i].add(j); oppDef[j].add(i); }
    };
    const partnerCo = (co) => co === "mason" || /^twins\d*$/.test(co || "");
    const partnerSet = (x) => {
      let set = null;
      (x.results || []).forEach((e) => {
        const t = String((e && e.t) || e || "");
        if (t === "自分だけ") set = new Set([x.name]);
        else { const m = t.match(/^相方: (.+)$/); if (m) set = m[1] === "伏せる" ? null : new Set([x.name, ...m[1].split("、")]); }
      });
      return set;
    };
    const MULTI_CO = ["villager", "werewolf", "drunk", "lover", "amnesia", "client", "chemical"];
    // 配役にある枚数（枠）。占い師が2人いる盤面では占い師CO2人は対抗にならず、3人目が対抗になる（作者の例 2026-12-15）
    let slotCounts = {};
    Object.entries(g.deckCnt || (g.specInfo && g.specInfo.dcnt) || g.roleCounts || {}).forEach(([r, n]) => { if (n > 0) slotCounts[r] = n; });   // 観戦者は specInfo.dcnt（抽選後の枚数）を見る
    if (g.revealTransforms && g.revealManualRoles) {   // 手動配役の公開行は変化役へ畳んでから組で数え直す（wikiview deckCounts と同じ。畳まないと枠が二重になる）
      const BASE = { village: "light_apostle", wolf: "dark_avatar", third: "silver_shadow" }, folded = {};
      Object.entries(slotCounts).forEach(([r, n]) => { const k = ONW.TRANSFORM_GROUPS && ONW.TRANSFORM_GROUPS[r] ? r : (BASE[(ONW.ROLE_INFO[r] || {}).team] || BASE.village); folded[k] = (folded[k] || 0) + n; });
      slotCounts = folded;
    }
    ((g.tfView && g.tfView.pairs) || []).forEach(({ b, a }) => { if (slotCounts[b] > 0) slotCounts[b] -= 1; slotCounts[a] = (slotCounts[a] || 0) + 1; });   // 変化公開の組で数え直す
    const deckPaper = (g.tfView && g.tfView.deck) || [];
    if (deckPaper.length) { slotCounts = {}; deckPaper.forEach((gr) => (gr.items || []).forEach((it) => { slotCounts[it.r] = it.n || 0; })); }   // 「今回の配役」の紙は配られた札そのもの（双子保証の置き換え等も反映済み）なので、そのまま枠にする
    const slotsOf = (r) => {
      if (slotCounts[r] > 0) return slotCounts[r];
      if (r === "daughter") return slotCounts.matthias > 0 ? slotCounts.matthias : null;   // 内部専用役職は源役職の枚数が枠
      if (["mitsuki_nanoka", "long_night_moon", "rasetsu"].includes(r)) { const n = (slotCounts.nanoka || 0) + (slotCounts.shuffler || 0); return n > 0 ? n : null; }
      return null;
    };   // 0枚は変化で出た可能性を残して不明扱い
    // その役職がこの盤面に存在し得るか（配役枠＋変化公開で確定した分＋未確定の変化役・シャッフラー等の候補プール）。
    // 狼憑き等の「ずれ役職」で両立させる根拠は、これが真のときだけ使う（作者質問 2026-12-23: 狼憑きがいない盤面で占い人狼×村人COは対抗になるべき）
    const canExist = (r) => {
      if (!r) return false;
      if (slotCounts[r] > 0 || slotsOf(r) != null) return true;
      for (const base of Object.keys(ONW.TRANSFORM_GROUPS || {})) {
        if (slotCounts[base] > 0 && ONW.roles && ONW.roles.enabledTargets && ONW.roles.enabledTargets(g, base).includes(r)) return true;   // 光の使徒・闇の化身・銀色の影等が未確定なら、その変化先は存在し得る
      }
      const cb = g.candBtn || {};
      if ((slotCounts.shuffler > 0 || cb.sh) && ONW.shuffler && ONW.shuffler.pool().includes(r)) return true;
      if ((slotCounts.cosplayer > 0 || cb.co) && ONW.cosplayer && ONW.cosplayer.pool().includes(r)) return true;
      if ((slotCounts.lucky_block > 0 || cb.lb) && ONW.luckyBlock && ONW.luckyBlock.pool(g).includes(r)) return true;
      if (r === "fox_marked" && slotCounts.blasphemer > 0) return true;   // 冒涜者は対象を狐憑きにできる
      return false;
    };
    const foxImageUnique = () => !canExist("fox_marked") && !canExist("kitsune_wolf");   // 通常占いの「妖狐」が本物の妖狐だけを指す盤面か
    const coCounts = {};
    const cosOf0 = (p) => (p.cos && p.cos.length ? p.cos : (p.co ? [p.co] : []));
    rows.forEach((p) => { if (p.dead) return; const cos = cosOf0(p), per = {}; cos.forEach((co) => { per[co] = (per[co] || 0) + 1; }); Object.entries(per).forEach(([co, n]) => { coCounts[co] = (coCounts[co] || 0) + Math.min(n, cos.includes("chemical") ? 2 : 1); }); });   // 複数CO（ケミカルの2役職など）は全部数える。同じ人が同じ役職を2回COしても1人（ケミカルの同じ役職2枚だけ2と数える）
    const removeOpp = (i, j, key) => {
      [[i, j], [j, i]].forEach(([a, b]) => {
        const s = oppKeys[a].get(b);
        if (s) { s.delete(key); if (!s.size) oppKeys[a].delete(b); }
        if (!oppDef[a].has(b) && !oppKeys[a].has(b)) oppSets[a].delete(b);
      });
    };
    rows.forEach((p, i) => rows.forEach((q, j) => {
      if (j <= i) return;
      // 同じCOは最終COだけでなく複数COの全部で見る。双子と三つ子のような人数違いの名乗りどうしも同じ枠として見る（全役職洗い出し 2026-12-15）
      const shared = cosOf0(p).filter((co) => !String(co).startsWith("team:") && !MULTI_CO.includes(co)
        && cosOf0(q).some((co2) => co2 === co || (partnerCo(co) && partnerCo(co2) && /^twins\d*$/.test(co) && /^twins\d*$/.test(co2))));
      shared.forEach((co) => {
        if (partnerCo(co)) {
          const a = partnerSet(p), b = partnerSet(q);
          const clash = !!((a && !a.has(q.name)) || (b && !b.has(p.name)) || (a && b && (a.size !== b.size || [...a].some((x) => !b.has(x)))));
          if (!clash) return;   // 相方の開示が一致・未開示・伏せる場合は対抗にしない
        } else if (slotsOf(co) != null && coCounts[co] <= slotsOf(co)) return;   // 枠に収まる人数のCOは対抗にならない
        addOpp(i, j, "co:" + (partnerCo(co) ? "twins" : co));
      });
    }));
    // 情報対抗の材料: 役職名→ID、COの内訳（重複役は元の役職と両立するので除く。ケミカルは未開示のもう1枚がありうる）
    const roleByName = {};
    Object.entries(ONW.ROLE_INFO || {}).forEach(([id, info]) => { if (info && info.name && !(info.name in roleByName)) roleByName[info.name] = id; });
    const DUP_CO = ["drunk", "lover", "amnesia", "client"];
    const cosOf = (p) => (p.cos && p.cos.length ? p.cos : (p.co ? [p.co] : []));
    const mainsOf = (p) => cosOf(p).filter((c) => !String(c).startsWith("team:") && c !== "chemical" && !DUP_CO.includes(c));
    const teamsOf = (p) => cosOf(p).filter((c) => String(c).startsWith("team:")).map((c) => c.slice(5));
    const teamOfRole = (r) => (ONW.ROLE_INFO[r] || {}).team || null;
    // 名乗った役職 claimed と「asserted である」という情報が両立するか（占われて見える役職・自認の役職・双子系の人数違いは両立。
    // 自認違いの役職は本人が自認の役職でCOするので、情報が狼憑き・忘却の人狼・偽占い師・ヴァニティ等でCOが村人・占い師・保安官でも両立する）
    const compatRole = (claimed, asserted) => claimed === asserted
      || (canExist(claimed) && ONW.seerSees && ONW.seerSees(claimed) === asserted)
      || (ONW.shownRole && ((canExist(claimed) && ONW.shownRole(claimed) === asserted) || (canExist(asserted) && ONW.shownRole(asserted) === claimed)))
      || (/^twins\d*$/.test(claimed) && /^twins\d*$/.test(asserted));
    // 自認違いの役職（狼憑き・狐憑き・忘却の人狼・呪われし者・姫君・偽占い師・狼夢人・ヴァニティ）
    const SELF_AS = [...(ONW.SELF_AS_VILLAGER || []), ...(ONW.SELF_AS_WOLF || []), ...(ONW.SELF_AS_SEER || []), ...(ONW.SELF_AS_SHERIFF || [])];
    // COとの両立は自認違いまで見る: 村人COでも狼憑きなら占い結果は人狼・狐憑きなら妖狐に出るので、どちらも村人陣営のまま両立する（作者相談 2026-12-15）
    const TRAIL_FATE_ROLES = ["sheriff", "knight", "carmen", "fairy", "troublemaker"];   // 開拓者の運命の能力役職。カード・占い結果は開拓者のままなので、運命の役職と言われた場合だけ両立する（2026-12-18。開拓者を COULD_BE に入れると「Bが開拓者」と開拓者COが対抗にならなかった）
    const compatClaim = (claimed, asserted) => compatRole(claimed, asserted) || (claimed === "villager" && asserted === "cinderella" && canExist("cinderella"))   // シンデレラは自認村人でCOできない: 村人CO×気まぐれ「シンデレラ」開示は両立（作者指定 2026-12-25）
      || COULD_BE.includes(claimed) || (claimed === "hotaru" && ["trailblazer", "sam"].includes(asserted)) || (claimed === "sam" && asserted === "hotaru")
      || (claimed === "werewolf" && (ONW.WOLF_KIND || []).includes(asserted))   // 白狼など人狼系は人狼COと両立（気まぐれ・心眼で白狼と出ても）
      || (claimed === "madman" && (ONW.MAD_KIND || []).includes(asserted))
      || SELF_AS.some((r) => canExist(r) && ONW.shownRole && ONW.shownRole(r) === claimed && ONW.seerSees && ONW.seerSees(r) === asserted)
      || Object.keys(ONW.ROLE_INFO || {}).some((r) => canExist(r) && ONW.seerSees && ONW.seerSees(r) === asserted && ((ONW.shownRole && ONW.shownRole(r) === claimed) || (claimed === "werewolf" && (ONW.WOLF_KIND || []).includes(r))));   // 占い村人×人狼COは白狼で両立する（?v=440）。ずれ役職が存在し得ない盤面では両立させない（?v=441）
    const wolfKind = (r) => (ONW.WOLF_KIND || []).includes(r);
    const madKind = (r) => (ONW.MAD_KIND || []).includes(r);
    // 見える姿・最終役職が名乗りとずれうる役職（ペルソナの仮面・クローンの思い込み・模倣・コピー／変化系）。
    // これらのCOは、仮面／思い込み／変化先を開示していない間は他人の占い結果・気配と確定対抗にしない（開示したらその役職で照合する。全役職洗い出し 2026-12-15）
    // 蜃気狼は入れない: 占い等がランダム表示でも対抗にはなりうるので対抗表示する（作者指示 2026-12-15）
    const COULD_BE = ["persona", "clone", "mimic_wolf", "copylist", "doppelganger", "beggar", "magician", "lawyer", "nanoka", "mitsuki_nanoka", "long_night_moon", "rasetsu", "lucky_block", "cosplayer", "insomniac", "proxy_agent", "magical_girl", "multi_personality", "schrodinger_cat", "fanatic", "dark_avatar", "light_apostle", "silver_shadow"];
    const couldBe = (c) => COULD_BE.includes(c);
    // 「人狼である」という情報と両立する名乗りか（白狼は人狼と出ない。昇格した狂人・闇落ち魔法少女・闇の化身・妖狸／スパイ＝人狼に見える役職も両立。全役職洗い出し 2026-12-15）
    const wolfCompat = (c) => couldBe(c) || compatRole(c, "werewolf") || (wolfKind(c) && c !== "white_wolf")
      || madKind(c) || ["magical_girl", "dark_avatar", "yokai_tanuki", "spy", "black_fox"].includes(c);
    const feelCompat = (c, kind) => {
      if (couldBe(c)) return true;
      if (kind === "lover") return true;   // 恋人は重複役で何のCOとも両立する
      if (kind === "village") return !wolfKind(c) && !madKind(c) && (teamOfRole(c) !== "third" || ["hotaru", "magical_girl", "elfrinde", "cinderella"].includes(c));   // シンデレラは村人の気配（作者指定 2026-12-25）
      if (kind === "wolf") return wolfKind(c) || madKind(c) || c === "magical_girl";   // 昇格した狂人・闇落ち魔法少女も人狼の気配
      if (kind === "mad") return madKind(c);
      if (kind === "third") return (teamOfRole(c) === "third" && c !== "hotaru" && c !== "cinderella") || c === "elfrinde";   // ホタルは第三陣営だが村人の気配（感覚の占い師）
      if (kind === "villageTeam") return teamOfRole(c) === "village" || c === "persona";
      if (kind === "wolfTeam") return teamOfRole(c) === "wolf";
      if (kind === "thirdTeam") return teamOfRole(c) === "third";   // 写真の気配は陣営そのもの（ホタルも第三陣営）
      return teamOfRole(c) === kind;
    };
    // 相手のCOと情報が食い違うか。名乗りが無ければ（未CO・重複役だけ）対抗にしない。ケミカルで未開示のもう1枚がありうる間も対抗にしない
    const claimClash = (p, compat, teamOk, idx) => {
      const mains = mainsOf(p);
      // 仮面／思い込み／コピー先などを開示している人は、その役職で照合する（開示と食い違う情報は確定対抗）
      const shown = idx != null && typeof asserts !== "undefined" ? asserts[idx].filter((a) => a.type === "disguise" || a.type === "selfdup" || a.type === "self") : [];
      if (shown.length && mains.some((c) => couldBe(c) || ["shuffler", "robber", "relic_robber", "patch"].includes(c))) return !shown.some((a) => compat(a.role));   // 変化先・最終役職を開示したらその役職で照合する（シャッフラー・怪盗・墓荒らし・パッチも）
      if (mains.some(compat)) return false;
      if (cosOf(p).includes("chemical") && mains.length < 2) return false;
      if (mains.length) return true;
      const teams = teamsOf(p);
      return teams.length ? !teams.some(teamOk) : false;
    };
    // 気配も自認違いまで見る（狼夢人は村人の気配で人狼CO、ヴァニティは第三陣営の気配で保安官CO）。
    // ただし忘却の人狼（人狼陣営）の人狼の気配と村人COは対抗のままにする
    const feelClaimCompat = (c, kind) => feelCompat(c, kind)
      || SELF_AS.some((r) => canExist(r) && teamOfRole(r) !== "wolf" && ONW.shownRole && ONW.shownRole(r) === c && feelCompat(r, kind));
    const clashRole = (p, r, idx, exact, ability) => claimClash(p, (c) => exact ? (c === r || (canExist(r) && ONW.shownRole && ONW.shownRole(r) === c) || (c === "werewolf" && wolfKind(r)) || (c === "madman" && madKind(r)) || couldBe(c) || (ability && c === "trailblazer" && TRAIL_FATE_ROLES.includes(r))) : compatClaim(c, r), (t) => t === teamOfRole(r) || (t === "village" && SELF_AS.some((x) => canExist(x) && teamOfRole(x) === "village" && ONW.seerSees && ONW.seerSees(x) === r)), idx);
    // 村人CO・村人陣営COでも狼憑きなら人狼と出るので対抗にしない
    const clashWolf = (p, idx, src) => claimClash(p, (c) => (wolfCompat(c) && c !== "wolf_dreamer") || (c === "villager" && (canExist("wolf_marked") || canExist("forgetful_wolf"))) || (src === "partner" && c === "white_wolf"), (t) => t === "wolf" || (t === "village" && (canExist("wolf_marked") || canExist("forgetful_wolf"))), idx);   // 狼夢人は占い・見習い・相方のどれでも「人狼」と出ない。白狼は相方には人狼として見える。村人CO・村人陣営COの両立は狼憑き・忘却の人狼が存在し得る盤面だけ（?v=441）
    const clashNotWolf = (p, idx) => claimClash(p, (c) => couldBe(c) || c === "wolf_dreamer" || c === "werewolf" || c === "white_wolf" || !(wolfKind(c) && c !== "white_wolf"), () => true, idx);   // 狼夢人は人狼CO（自認）でも見習い判定は「人狼ではない」。人狼COは狼夢人の可能性が残るので確定対抗にしない
    const clashFeel = (p, kind, idx) => claimClash(p, (c) => feelClaimCompat(c, kind), (t) => kind === t || kind === "lover" || (kind === "village" && t === "village") || (kind === "wolf" && t === "wolf") || (kind === "mad" && t === "wolf") || (kind === "villageTeam" && t === "village") || (kind === "wolfTeam" && t === "wolf") || (kind === "thirdTeam" && t === "third"), idx);
    // 複数枚ありうる役職（墓地にあっても現世のCOと対抗しない）
    const multiRole = (r) => ["villager", "werewolf", "mason", ...DUP_CO, "chemical"].includes(r) || /^twins\d*$/.test(r);
    // 開示の短文から「言ったこと」を拾う（全役職洗い出し 2026-12-15 で形式を網羅）:
    //   role/wolf/notwolf/feel/wolfspy/foxkind/madwas/notmad/acted/notacted/lover: 対象についての情報
    //   grave: 墓地の役職 / self: 自分が今その役職（唯一の所在） / selfdup: 自分がその役職だが重複がありうる（コピー・変化プール）
    //   disguise: 仮面・思い込み・模倣先（見える姿） / was: 元々の役職 / partner: 相方 / exists・none: いる・いない / client: クライアントである
    const FEEL_KIND = { "村人の気配": "village", "村人陣営の気配": "villageTeam", "人狼の気配": "wolf", "人狼陣営の気配": "wolfTeam", "狂っている気配": "mad", "第三陣営の気配": "third", "恋人陣営の気配": "lover" };
    const nameOrder = rows.map((p, i) => i).sort((a, b) => rows[b].name.length - rows[a].name.length);
    const byName = (n) => rows.findIndex((q) => q.name === n);
    const ORACLE_NAMES = ONW.oracle ? (ONW.oracle.NAMES || []) : [];
    const oracleRolesOf = (name) => !ONW.oracle ? [] : name === "妖狐陣営" ? Object.keys(ONW.oracle.FACTION_OF || {}).filter((r) => ONW.oracle.FACTION_OF[r] === name)
      : name === "恋人陣営" ? Object.keys(ONW.oracle.FACTION_OF || {}).filter((r) => ONW.oracle.FACTION_OF[r] === name)
      : roleByName[name] ? [roleByName[name]] : [];
    const EXISTS_LINES = { "銀狼がいる": ["silver_wolf"], "開拓者はいない": null, "カクテルを渡された": ["bartender"], "ドーナツが届いた": ["donut_shop"], "粗悪なドーナツが届いた": ["crazy_donut_shop"],
      "カルメンに囁かれていた": ["carmen", "trailblazer"], "調和開拓者に囁かれていた": ["trailblazer"], "封印の狂人に封印されていた": ["seal_madman"], "エルフリンデに封印されていた": ["elfrinde"],
      "従者がいる": ["servant"], "フリーターに就職された": ["freeter"], "テレパシストに接続された": ["telepathist"], "怪盗に交換された": ["robber"], "いたずらっ子に交換された": ["troublemaker"],
      "愉悦開拓者に交換された": ["trailblazer"], "シャッフラーに変えられた": ["shuffler"], "グレムリンに上書きされた": ["gremlin"], "銀狼にハッキングされた": ["silver_wolf"], "抹消に消された": ["eraser_wolf"],
      "反転されている": ["reverser"], "封印の狂人に封印されている": ["seal_madman"], "エルフリンデに封印されている": ["elfrinde"], "ねずみ娘に守られて失敗": ["nezumi_girl"], "囁いた": null };
    const NONE_LINES = { "銀狼がいない": ["silver_wolf"], "人狼なし": null, "姫君なし": ["princess"], "妖狐なし": ["fox"], "子狐なし": ["kogitsune"], "妖狐系なし": ["fox", "black_fox"], "人狼系・スパイなし": null, "開拓者はいない": ["trailblazer"] };
    const asserts = rows.map((p, pi) => {
      const out = [];
      const srcOf = (e) => (e && e.chain && e.chain.length ? e.chain[e.chain.length - 1] : p.co);   // 連鎖開示は最後の役職の結果として読む
      (p.results || []).forEach((e) => {
        const t = String((e && e.t) || e || "").trim();
        if (!t) return;
        const src = srcOf(e);
        let m;
        if ((m = t.match(/^相方: (.+)$/)) && m[1] !== "伏せる") { m[1].split("、").forEach((n) => { const j = byName(n); if (j >= 0) out.push({ type: "partner", target: j }); }); return; }
        if ((m = t.match(/^(壊滅|存護|記憶|調和|愉悦)の運命(?:・.*)?$/))) { out.push({ type: "exists", roles: ["trailblazer"] }); return; }   // 開拓者の運命（CPU連鎖の合体短文も）
        if ((m = t.match(/^逆鱗: (.+)$/)) && roleByName[m[1]]) { out.push({ type: "exists", roles: [roleByName[m[1]]] }); return; }   // 龍の狂人CPU（行為者は短文に無い）
        if (t === "単独第三なし" && ONW.oracle) { out.push({ type: "none", roles: src === "nezumi_girl" ? [...(ONW.oracle.SOLO_ROLES || [])] : [...(ONW.oracle.SOLO_ROLES || []), ...Object.keys(ONW.oracle.FACTION_OF || {})] }); return; }   // ねずみ娘の「なし」は単独17役職だけ（妖狐・恋人陣営の相方はいてよい）。天啓者は相方も含めた不在
        if (ORACLE_NAMES.includes(t)) { out.push({ type: "exists", roles: oracleRolesOf(t) }); return; }   // 天啓者の肯定側（役職名・陣営名そのもの）
        if (t in NONE_LINES) {
          let roles = NONE_LINES[t];
          if (t === "人狼なし") roles = src === "demon_duke" ? [...(ONW.WOLF_KIND || []), "spy", "yokai_tanuki"] : [...(ONW.WOLF_KIND || []).filter((r) => r !== "lone_wolf"), "spy", "yokai_tanuki"];   // 相方として見えるスパイ・妖狸も不在。魔界公爵は一匹狼も含む
          else if (t === "妖狐なし") roles = ["fox", "fox_marked"];   // 背徳者の相方リストは妖狐＋狐憑き
          else if (!roles) roles = [...(ONW.WOLF_KIND || []), "spy"];
          out.push({ type: "none", roles }); return;
        }
        if (t === "囁いた") { out.push({ type: "exists", roles: (ONW.WOLF_KIND || []).filter((r) => !["forgetful_wolf", "white_wolf", "lone_wolf"].includes(r)) }); return; }   // 囁やく狂人: 人狼判定の者が現世にいる
        if (t in EXISTS_LINES && EXISTS_LINES[t]) { out.push({ type: "exists", roles: EXISTS_LINES[t] }); return; }
        if (t === "クライアントである") { out.push({ type: "client" }); return; }
        if (t === "能力の使用なし" || t === "能力使用なし") { out.push({ type: "noacted" }); return; }   // 詩人・観測の人狼
        if (t === "勝ち組" || t === "負け組") { out.push({ type: "selfdup", role: t === "勝ち組" ? "winner" : "loser" }); return; }
        if (t === "サムに変身") { out.push({ type: "selfdup", role: "sam" }); return; }
        if (t === "闇落ちしている" || t === "闇落ちしていない" || t === "闇落ちしていません") { out.push({ type: "selfstate", dark: t === "闇落ちしている" }); return; }
        if (t === "人格は狂人" || t === "人格は村人") { out.push({ type: "selfstate", mad: t === "人格は狂人" }); return; }
        if ((m = t.match(/^思い込み: (.+)$/)) && roleByName[m[1]]) { out.push({ type: "disguise", role: roleByName[m[1]] }); return; }   // クローン
        if ((m = t.match(/^(.+)の仮面$/)) && roleByName[m[1]]) { out.push({ type: "disguise", role: roleByName[m[1]] }); return; }   // ペルソナ
        if ((m = t.match(/^(.+)を模倣$/)) && roleByName[m[1]]) { out.push({ type: "disguise", role: roleByName[m[1]] }); return; }   // 模倣の人狼
        if ((m = t.match(/^(コピー|コスプレ) → (.+)$/)) && roleByName[m[2]]) { out.push({ type: "selfdup", role: roleByName[m[2]], via: m[1] === "コピー" ? "copy" : "cosplay" }); return; }   // コピー／コスプレ先は重複がありうる。コピー元は現世の人、コスプレは山札から（墓地との照合で分ける）
        if ((m = t.match(/^(.+)の代行$/)) && roleByName[m[1]]) { out.push({ type: "exists", roles: [roleByName[m[1]]] }); return; }   // エージェント: クライアントがその役職
        if ((m = t.match(/^開拓者は(.+)$/)) && byName(m[1]) >= 0) { out.push({ type: "role", target: byName(m[1]), role: "trailblazer", exact: true }); return; }   // ホタル
        if ((m = t.match(/^(マティアス|娘|フリーター): (.+)$/)) && byName(m[2]) >= 0) { out.push({ type: "role", target: byName(m[2]), role: { "マティアス": "matthias", "娘": "daughter", "フリーター": "freeter" }[m[1]], exact: true }); return; }
        if ((m = t.match(/^(.+) が訪問$/)) && byName(m[1]) >= 0) { out.push({ type: "role", target: byName(m[1]), role: "visitor", exact: true }); return; }   // 訪問された（情報開示）
        if ((m = t.match(/^(.+)に接続された$/)) && byName(m[1]) >= 0) { out.push({ type: "role", target: byName(m[1]), role: "telepathist", exact: true }); return; }
        if ((m = t.match(/^(.+) を狐憑きに$/)) && byName(m[1]) >= 0) { out.push({ type: "role", target: byName(m[1]), role: "fox_marked", exact: true }); return; }   // 冒涜者
        if ((m = t.match(/^(.+) ❤ (.+)$/)) && byName(m[1]) >= 0 && byName(m[2]) >= 0) { out.push({ type: "lover", target: byName(m[1]) }, { type: "lover", target: byName(m[2]) }); return; }   // キューピッド
        if ((m = t.match(/^本命 (.+) ／ キープ (.+)$/)) && byName(m[1]) >= 0 && byName(m[2]) >= 0) { out.push({ type: "lover", target: byName(m[1]) }, { type: "lover", target: byName(m[2]) }); return; }   // 悪女
        if ((m = t.match(/^(.+)と(.+) → (適合|不適合)$/)) && byName(m[1]) >= 0 && byName(m[2]) >= 0) { out.push({ type: "psy", a: byName(m[1]), b: byName(m[2]), matched: m[3] === "適合" }); return; }   // 心理士
        if ((m = t.match(/^→ (.+)$/)) && roleByName[m[1]] && byName(m[1]) < 0) { out.push({ type: "self", role: roleByName[m[1]] }); return; }   // 後覚者の最終役職（プレイヤー名が役職名のときは行動報告として無視）
        if ((m = t.match(/^元々(.+)$/)) && roleByName[m[1]]) { out.push({ type: "was", role: roleByName[m[1]] }); return; }   // 元々の役職は現在の所在ではない
        if ((m = t.match(/^(.+?)\s?に変化$/)) && roleByName[m[1]]) { out.push({ type: "selfdup", role: roleByName[m[1]] }); return; }   // ラッキーブロック・弁護士・なのか形態（変化プールで重複がありうる）
        if ((m = t.match(/^(.+)になった$/)) && roleByName[m[1]]) { out.push({ type: "self", role: roleByName[m[1]] }); return; }   // 乞食（盗んだ相手は村人になる）
        if ((m = t.match(/^(.+) を奪った$/)) && roleByName[m[1]]) { out.push({ type: "self", role: roleByName[m[1]] }); return; }   // 魔法使い
        t.split("、").forEach((seg) => {
          seg = seg.trim();
          if ((m = seg.match(/^墓地(\d+) → (.+)$/))) { if (roleByName[m[2]]) out.push({ type: "grave", idx: +m[1], role: roleByName[m[2]], exact: ["whimsical_seer", "god", "medium", "exposed_madman"].includes(src) }); return; }   // 気まぐれ等の墓地は本当の役職、通常占いの墓地は見える姿（妖狐＝狐憑きがありうる）
          if ((m = seg.match(/^自分 → (.+)$/))) { if (roleByName[m[1]]) out.push({ type: "selfdup", role: roleByName[m[1]] }); return; }   // シャッフラー（自分を変化。山札で重複がありうる）
          // 詩人「役職名 → 対象」／龍の狂人「役職名 → 使った人」（向きが通常と逆）
          if ((m = seg.match(/^(.+) → (.+)$/)) && roleByName[m[1]] && byName(m[1]) < 0) {
            const targets = m[2].split("・").map(byName).filter((j) => j >= 0);
            if (targets.length) {
              if (src === "dragon_madman") targets.forEach((j) => out.push({ type: "role", target: j, role: roleByName[m[1]], exact: true, ability: true }));   // 龍の狂人は能力を使った人。開拓者の運命の能力でも両立する
              else { out.push({ type: "exists", roles: [roleByName[m[1]]] }); targets.forEach((j) => out.push({ type: "acted", target: j })); }
              return;
            }
          }
          const j = nameOrder.find((k) => seg.startsWith(rows[k].name + " → "));
          if (j == null) return;
          const rest = seg.slice(rows[j].name.length + 3);
          const exact = ["mind_wolf", "exposed_madman", "god", "medium", "shuffler", "gremlin", "whimsical_seer"].includes(src);   // 本当の役職そのものを言う開示（占われて見える姿ではない。気まぐれな占い師も本当の初期役職が見える）
          if (rest === "単独第三") out.push({ type: "solothird", target: j });   // ねずみ娘: 初期役職時点で単独第三陣営
          else if (rest === "人狼" && exact) out.push({ type: "role", target: j, role: "werewolf", exact: true, src });   // 気まぐれ・心眼・神等の「人狼」は本物の人狼（狼憑きなら狼憑きと出る）ので通常占いの人狼判定と分ける（?v=440）
          else if (rest === "人狼") out.push({ type: "wolf", target: j, src: ["werewolf", "white_wolf", "cat_pumpkin", "mirage_wolf", "mapo_wolf", "wolf_king", "tofu_wolf", "assassin", "curse_wolf", "negi_wolf", "cultist", "demon_duke"].includes(src) ? "partner" : src });
          else if (rest === "人狼ではない") out.push({ type: "notwolf", target: j });
          else if (rest === "人狼系・スパイ") out.push({ type: "wolfspy", target: j });   // 妖狸
          else if (rest === "妖狐系") out.push({ type: "foxkind", target: j });   // 狐狼
          else if (rest === "更生成功") out.push({ type: "madwas", target: j });   // カウンセラー（対象は狂人系だった）
          else if (rest === "更生失敗") out.push({ type: "notmad", target: j });
          else if (rest === "行動していた") out.push({ type: "acted", target: j });   // 見張り番
          else if (rest === "行動していなかった") out.push({ type: "notacted", target: j });
          else if ((m = rest.match(/^(.+)に能力$/)) && byName(m[1]) >= 0) out.push({ type: "acted", target: j });   // 観測の人狼「使った人 → 相手に能力」
          else if ((m = rest.match(/^(変化あり|変化なし)・モーゼス$/))) out.push({ type: "role", target: j, role: "moses", exact: true });   // レン
          else if (FEEL_KIND[rest]) out.push({ type: rest === "第三陣営の気配" && src === "mitsuki_nanoka" ? "feel" : "feel", target: j, kind: rest === "第三陣営の気配" && src === "mitsuki_nanoka" ? "thirdTeam" : FEEL_KIND[rest] });
          else if ((m = rest.match(/^(.+)＆(.+?)\(\+ケ(?:ミカル)?\)$/)) && (roleByName[m[1]] || { "光": "light_apostle", "闇": "dark_avatar", "銀": "silver_shadow" }[m[1]]) && (roleByName[m[2]] || { "光": "light_apostle", "闇": "dark_avatar", "銀": "silver_shadow" }[m[2]])) {
            const short = { "光": "light_apostle", "闇": "dark_avatar", "銀": "silver_shadow" };
            out.push({ type: "chemrole", target: j, roles: [roleByName[m[1]] || short[m[1]], roleByName[m[2]] || short[m[2]]] });   // 気まぐれな占い師のケミカル2枚開示（作者指示 2026-12-17）: どちらか一方と合えば対抗にしない
          }
          else if (roleByName[rest]) {
            const role = roleByName[rest];
            if (src === "robber") { out.push({ type: "self", role, via: "robber" }); out.push({ type: "wasrole", target: j, role }); }   // 怪盗「B → パン屋」は自分がパン屋になった＋Bは元々パン屋
            else if (src === "doppelganger") { out.push({ type: "selfdup", role }); out.push({ type: "role", target: j, role, exact }); }   // ドッペルはコピーで重複するので、コピー元本人の同じ役職COとは対抗にしない（作者指示 2026-12-15）
            else out.push({ type: "role", target: j, role, exact, src });
          }
          else if ((m = rest.match(/^(.+)（(.+)）$/)) && roleByName[m[2]]) {   // グレムリン: コピー元 → コピー先（役職）。両方その役職
            const k2 = byName(m[1]);
            if (k2 >= 0) { out.push({ type: "role", target: j, role: roleByName[m[2]], exact: true }); out.push({ type: "role", target: k2, role: roleByName[m[2]], exact: true }); }
          }
        });
      });
      return out;
    });
    // 対抗は客観的に、公開されたCO・結果開示・情報開示どうしの食い違いだけで判定する（作者指示 2026-12-18）。
    // 本人の本当の役職や、まだ開示していない自分の結果は材料に入れない。
    // クローンの思い込み開示がある人は、思い込み元の本物と同じCOでも対抗にしない（思い込み元は現世にいる役職から選ばれる）
    rows.forEach((p, i) => asserts[i].forEach((a) => {
      if (a.type !== "disguise") return;
      rows.forEach((q, j) => { if (j !== i && cosOf(q).includes(a.role)) removeOpp(i, j, "co:" + a.role); });
    }));
    // 変化・コピーで増えた役職を開示したら、その役職の同CO対抗は取り消す（ドッペル・コピリスト・コスプレ・ラッキーブロック・シャッフラー自分・弁護士・なのか形態／シャッフラー・グレムリンが他人を変化させた開示）
    rows.forEach((p, i) => asserts[i].forEach((a) => {
      if (a.type === "selfdup" && cosOf(p).includes(a.role)) rows.forEach((q, j) => { if (j !== i && cosOf(q).includes(a.role)) removeOpp(i, j, "co:" + a.role); });
      if (a.type === "role" && ["shuffler", "gremlin"].includes(a.src)) rows.forEach((q, j) => { if (j !== a.target && cosOf(q).includes(a.role)) removeOpp(a.target, j, "co:" + a.role); });
    }));
    // 情報と相手のCOの食い違い
    const claimantsOf = (role, except) => rows.map((q, j) => j).filter((j) => j !== except && !rows[j].dead && mainsOf(rows[j]).some((c) => c === role || (/^twins\d*$/.test(c) && /^twins\d*$/.test(role))));   // その役職そのものを名乗っている人だけ（占われて見える姿が同じ別役職のCOは別カードで両立するので候補にしない）
    asserts.forEach((list, i) => list.forEach((a) => {
      if (a.type === "role" && a.target !== i) {
        if (clashRole(rows[a.target], a.role, a.target, a.exact, a.ability)) addOpp(i, a.target);
        // 唯一役職の所在: 「Bがペンギン」という情報は、別の人のペンギンCOとも or 対抗になる（全役職洗い出し 2026-12-15）
        if (!multiRole(a.role) && (a.exact || a.role !== "fox" || foxImageUnique())) {   // 通常占いの「妖狐」は狐憑き・狐狼でも出るので、他人の妖狐COとは両立する（?v=440）。どちらも存在し得ない盤面では対抗（?v=441）
          const cs = claimantsOf(a.role, i).filter((j) => j !== a.target);
          const slots = slotsOf(a.role) ?? 1;
          if (cs.length + 1 > slots) { cs.forEach((j) => { if (!oppSets[i].has(j)) addOpp(i, j, "role:" + a.role); }); }
        }
      }
      else if (a.type === "chemrole" && a.target !== i) {
        if (claimClash(rows[a.target], (c) => a.roles.some((r) => compatClaim(c, r)), (t) => a.roles.some((r) => t === teamOfRole(r)), a.target)) addOpp(i, a.target);
        a.roles.forEach((role) => {
          if (multiRole(role)) return;
          const cs = claimantsOf(role, i).filter((j) => j !== a.target);
          const slots = slotsOf(role) ?? 1;
          if (cs.length + 1 > slots) { cs.forEach((j) => { if (!oppSets[i].has(j)) addOpp(i, j, "role:" + role); }); }
        });
      }
      else if (a.type === "wasrole" && a.target !== i) {   // 怪盗に奪われた相手は今は怪盗。元の役職や別の役職のCOとは食い違う
        const mains = mainsOf(rows[a.target]);
        // パン屋COと怪盗でパン屋を取った人は対抗にならない（作者指示 2026-12-15）
        if (mains.length && !mains.some((c) => c === "robber" || couldBe(c)) && !(a.role === "baker" && mains.includes("baker"))) addOpp(i, a.target);
      }
      else if (a.type === "solothird" && a.target !== i && ONW.oracle && claimClash(rows[a.target], (c) => couldBe(c) || (ONW.oracle.SOLO_ROLES || []).includes(c), (t) => t === "third", a.target)) addOpp(i, a.target);   // ねずみ娘「B → 単独第三」と単独でないCOは確定対抗
      else if (a.type === "wolf" && a.target !== i && clashWolf(rows[a.target], a.target, a.src)) addOpp(i, a.target);
      else if (a.type === "notwolf" && a.target !== i && clashNotWolf(rows[a.target], a.target)) addOpp(i, a.target);
      else if (a.type === "wolfspy" && a.target !== i && claimClash(rows[a.target], (c) => couldBe(c) || wolfKind(c) || c === "spy" || c === "forgetful_wolf" || (c === "villager" && canExist("forgetful_wolf")), (t) => t === "wolf" || (t === "village" && canExist("forgetful_wolf")), a.target)) addOpp(i, a.target);   // 村人COは忘却の人狼（妖狸に見える）の自認なので両立（忘却の人狼が存在し得る盤面だけ）
      else if (a.type === "foxkind" && a.target !== i && claimClash(rows[a.target], (c) => couldBe(c) || c === "fox" || c === "black_fox", (t) => t === "third", a.target)) addOpp(i, a.target);
      else if (a.type === "madwas" && a.target !== i && claimClash(rows[a.target], (c) => couldBe(c) || madKind(c) || c === "villager", (t) => t === "wolf" || t === "village", a.target)) addOpp(i, a.target);   // 更生成功: 狂人系だった（今は村人なので村人COとも両立）
      else if (a.type === "notmad" && a.target !== i && claimClash(rows[a.target], (c) => couldBe(c) || !madKind(c), () => true, a.target)) addOpp(i, a.target);
      else if (a.type === "feel" && a.target !== i && clashFeel(rows[a.target], a.kind, a.target)) addOpp(i, a.target);
      else if (a.type === "partner" && a.target !== i && mainsOf(rows[a.target]).length && !mainsOf(rows[a.target]).some(partnerCo)) addOpp(i, a.target);
      else if ((a.type === "grave" || a.type === "self") && !multiRole(a.role) && !(a.type === "self" && a.via === "robber" && a.role === "baker")) {   // パン屋COと怪盗でパン屋を取った人は対抗にならない（作者指示 2026-12-15）
        const claimants = claimantsOf(a.role, i);
        if (a.type === "grave") {
          // 仮面・思い込み・模倣先の開示も「その役職が現世にいる」という所在主張として数える（作者報告 2026-12-23）。
          // ペルソナの仮面・クローンの思い込みは現世参加者の役職から引かれるので、枠1枚なら「墓地に○○」と両立しない。枠に収まる合計なら対抗にしない
          const holders = [...new Set([...claimants, ...rows.map((q, j) => j).filter((j) => j !== i && !rows[j].dead && asserts[j].some((b) => b.type === "disguise" && b.role === a.role))])];
          if ((a.exact || a.role !== "fox" || foxImageUnique()) && holders.length >= (slotsOf(a.role) ?? 1)) holders.forEach((j) => addOpp(i, j, "role:" + a.role));   // 通常占いの墓地妖狐は狐憑きがありうるので現世の妖狐・仮面と両立する
        } else if (slotsOf(a.role) == null || claimants.length >= slotsOf(a.role)) { claimants.forEach((j) => addOpp(i, j, "role:" + a.role)); }   // 枠に収まるなら自分とCOは両立する（怪盗で奪った等は仮面・思い込みと両立しうるので self 側は広げない）
      }
      else if (a.type === "none") rows.forEach((q, j) => { if (j !== i && mainsOf(q).some((c) => a.roles.includes(c) && !couldBe(c))) addOpp(i, j, "none:" + a.roles.join(",")); });
      else if (a.type === "client") rows.forEach((q, j) => { if (j < i && asserts[j].some((b) => b.type === "client")) addOpp(i, j, "client"); });   // クライアントは1人だけ
      else if (a.type === "psy") {   // 心理士: 適合なのにCO陣営が違う／不適合なのに同じ陣営なら、心理士とどちらかが食い違う
        const teamOf = (j) => { const ms = mainsOf(rows[j]).filter((c) => !couldBe(c)); return ms.length ? teamOfRole(ms[0]) : null; };
        const ta = teamOf(a.a), tb = teamOf(a.b);
        if (ta && tb && (a.matched ? ta !== tb : ta === tb)) { addOpp(i, a.a, "psy:" + i); addOpp(i, a.b, "psy:" + i); }
      }
    }));
    // 情報どうしの食い違い（同じ相手についての役職・人狼判定・気配、同じ墓地の役職、唯一の役職の所在）
    const possOf = (r) => { const out = new Set([r]); Object.keys(ONW.ROLE_INFO || {}).forEach((x) => { if (canExist(x) && ((ONW.seerSees && ONW.seerSees(x) === r) || (ONW.shownRole && ONW.shownRole(x) === r))) out.add(x); }); return [...out]; };   // 存在し得ないずれ役職は候補に入れない（?v=441）   // 占い結果・自認でその役職に見える元の役職の候補（妖狐←狐憑き・狐狼、村人←白狼・姫君、人狼←狼憑き・黒狐・黒子の狂人 等）
    const roleClash = (r1, r2) => !possOf(r1).some((x) => possOf(r2).some((y) => compatRole(x, y) || compatRole(y, x)));
    const feelClash = (k1, k2) => {
      const norm = (k) => k === "villageTeam" ? "village" : k === "wolfTeam" ? "wolf" : k === "thirdTeam" ? "third" : k;
      const a = norm(k1), b = norm(k2);
      return a !== b && !((a === "wolf" && b === "mad") || (a === "mad" && b === "wolf"));   // 昇格した狂人は人狼の気配にも狂っている気配にもなりうる。恋人の気配は他の気配と食い違う
    };
    for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
      for (const a of asserts[i]) for (const b of asserts[j]) {
        const sameTarget = a.target != null && a.target === b.target;
        if (sameTarget) {
          if (a.type === "chemrole" && b.type === "role" && !a.roles.some((r) => !roleClash(r, b.role))) addOpp(i, j, "target:" + a.target);
          else if (a.type === "role" && b.type === "chemrole" && !b.roles.some((r) => !roleClash(a.role, r))) addOpp(i, j, "target:" + a.target);
          else if (a.type === "chemrole" && b.type === "chemrole" && !(a.roles.every((r) => b.roles.some((q) => !roleClash(r, q))) && b.roles.every((r) => a.roles.some((q) => !roleClash(r, q))))) addOpp(i, j, "target:" + a.target);
          else if (a.type === "role" && b.type === "role" && roleClash(a.role, b.role) && !(a.ability && b.role === "trailblazer" && TRAIL_FATE_ROLES.includes(a.role)) && !(b.ability && a.role === "trailblazer" && TRAIL_FATE_ROLES.includes(b.role))) addOpp(i, j, "target:" + a.target);
          else if (a.type === "role" && b.type === "wolf" && !possOf(a.role).some((x) => wolfCompat(x) && x !== "wolf_dreamer")) addOpp(i, j, "target:" + a.target);
          else if (a.type === "wolf" && b.type === "role" && !possOf(b.role).some((x) => wolfCompat(x) && x !== "wolf_dreamer")) addOpp(i, j, "target:" + a.target);
          else if (a.type === "role" && b.type === "notwolf" && !possOf(a.role).some((x) => !(wolfKind(x) && x !== "white_wolf"))) addOpp(i, j, "target:" + a.target);
          else if (a.type === "notwolf" && b.type === "role" && !possOf(b.role).some((x) => !(wolfKind(x) && x !== "white_wolf"))) addOpp(i, j, "target:" + a.target);
          else if ((a.type === "wolf" && b.type === "notwolf") || (a.type === "notwolf" && b.type === "wolf")) addOpp(i, j, "target:" + a.target);
          else if (a.type === "role" && b.type === "feel" && !possOf(a.role).some((x) => feelCompat(x, b.kind))) addOpp(i, j, "target:" + a.target);
          else if (a.type === "feel" && b.type === "role" && !possOf(b.role).some((x) => feelCompat(x, a.kind))) addOpp(i, j, "target:" + a.target);
          else if (a.type === "feel" && b.type === "feel" && feelClash(a.kind, b.kind)) addOpp(i, j, "target:" + a.target);
          else if (a.type === "wolf" && b.type === "feel" && b.kind !== "wolf" && b.kind !== "mad" && b.kind !== "village") addOpp(i, j, "target:" + a.target);
          else if (a.type === "feel" && b.type === "wolf" && a.kind !== "wolf" && a.kind !== "mad" && a.kind !== "village") addOpp(i, j, "target:" + a.target);
          else if (a.type === "notwolf" && b.type === "feel" && b.kind === "wolf") addOpp(i, j, "target:" + a.target);
          else if (a.type === "feel" && b.type === "notwolf" && a.kind === "wolf") addOpp(i, j, "target:" + a.target);
          else if ((a.type === "acted" && b.type === "notacted") || (a.type === "notacted" && b.type === "acted")) addOpp(i, j, "target:" + a.target);
          else if (a.type === "role" && b.type === "wolfspy" && !possOf(a.role).some((x) => wolfKind(x) || x === "spy")) addOpp(i, j, "target:" + a.target);
          else if (a.type === "wolfspy" && b.type === "role" && !possOf(b.role).some((x) => wolfKind(x) || x === "spy")) addOpp(i, j, "target:" + a.target);
          else if (a.type === "role" && b.type === "foxkind" && !possOf(a.role).some((x) => ["fox", "black_fox"].includes(x))) addOpp(i, j, "target:" + a.target);
          else if (a.type === "foxkind" && b.type === "role" && !possOf(b.role).some((x) => ["fox", "black_fox"].includes(x))) addOpp(i, j, "target:" + a.target);
          else if (a.type === "role" && b.type === "madwas" && !possOf(a.role).some((x) => madKind(x))) addOpp(i, j, "target:" + a.target);
          else if (a.type === "madwas" && b.type === "role" && !possOf(b.role).some((x) => madKind(x))) addOpp(i, j, "target:" + a.target);
          else if (a.type === "role" && b.type === "notmad" && !possOf(a.role).some((x) => !madKind(x))) addOpp(i, j, "target:" + a.target);
          else if (a.type === "notmad" && b.type === "role" && !possOf(b.role).some((x) => !madKind(x))) addOpp(i, j, "target:" + a.target);
          else if (a.type === "solothird" && b.type === "role" && ONW.oracle && !possOf(b.role).some((x) => (ONW.oracle.SOLO_ROLES || []).includes(x))) addOpp(i, j, "target:" + a.target);
          else if (a.type === "role" && b.type === "solothird" && ONW.oracle && !possOf(a.role).some((x) => (ONW.oracle.SOLO_ROLES || []).includes(x))) addOpp(i, j, "target:" + a.target);
          else if (a.type === "feel" && b.type === "wolfspy" && !["wolf", "mad", "village"].includes(a.kind)) addOpp(i, j, "target:" + a.target);
          else if (a.type === "wolfspy" && b.type === "feel" && !["wolf", "mad", "village"].includes(b.kind)) addOpp(i, j, "target:" + a.target);
          else if (a.type === "feel" && b.type === "foxkind" && a.kind !== "third" && a.kind !== "thirdTeam") addOpp(i, j, "target:" + a.target);
          else if (a.type === "foxkind" && b.type === "feel" && b.kind !== "third" && b.kind !== "thirdTeam") addOpp(i, j, "target:" + a.target);
          else if (a.type === "feel" && b.type === "notmad" && a.kind === "mad") addOpp(i, j, "target:" + a.target);
          else if (a.type === "notmad" && b.type === "feel" && b.kind === "mad") addOpp(i, j, "target:" + a.target);
          else if (a.type === "lover" && b.type === "feel" && b.kind !== "lover") addOpp(i, j, "target:" + a.target);
          else if (a.type === "role" && b.type === "wasrole" && roleClash(a.role, b.role)) addOpp(i, j, "target:" + a.target);
          else if (a.type === "wasrole" && b.type === "role" && roleClash(a.role, b.role)) addOpp(i, j, "target:" + a.target);
          else if (a.type === "feel" && b.type === "lover" && a.kind !== "lover") addOpp(i, j, "target:" + a.target);
        }
        // 存在／不在と、墓地・自分・相手の所在の食い違い（天啓者の肯定・銀狼がいる・詩人の役職使用など）
        if (a.type === "exists" && b.type === "none" && a.roles.length && a.roles.every((r) => b.roles.includes(r))) addOpp(i, j, "exists:" + a.roles.join(","));   // 存在候補は「どれか1ついる」なので、全部が不在リストに入るときだけ食い違う
        if (a.type === "none" && b.type === "exists" && b.roles.length && b.roles.every((r) => a.roles.includes(r))) addOpp(i, j, "exists:" + b.roles.join(","));
        if (a.type === "exists" && b.type === "grave" && a.roles.length === 1 && a.roles.includes(b.role) && !multiRole(b.role) && (b.exact || b.role !== "fox")) addOpp(i, j, "role:" + b.role);
        if (a.type === "grave" && b.type === "exists" && b.roles.length === 1 && b.roles.includes(a.role) && !multiRole(a.role) && (a.exact || a.role !== "fox")) addOpp(i, j, "role:" + a.role);
        if (a.type === "none" && ((b.type === "role" && possOf(b.role).every((x) => a.roles.includes(x))) || ((b.type === "self" || b.type === "selfdup" || b.type === "disguise") && a.roles.includes(b.role)))) addOpp(i, j, "none:" + a.roles.join(","));
        if (b.type === "none" && ((a.type === "role" && possOf(a.role).every((x) => b.roles.includes(x))) || ((a.type === "self" || a.type === "selfdup" || a.type === "disguise") && b.roles.includes(a.role)))) addOpp(i, j, "none:" + b.roles.join(","));
        if ((a.type === "noacted" && (b.type === "acted" || b.type === "exists")) || (b.type === "noacted" && (a.type === "acted" || a.type === "exists"))) addOpp(i, j, "acted");
        // 闇落ち・人格の自己開示と、本人への人狼判定・気配の食い違い
        const stateClash = (st, x, who) => x.target === who && ((st.dark != null && ((x.type === "wolf" && !st.dark) || (x.type === "notwolf" && st.dark) || (x.type === "feel" && (st.dark ? x.kind === "village" : x.kind === "wolf"))))
          || (st.mad != null && x.type === "feel" && (st.mad ? x.kind === "village" : x.kind === "mad")));
        if (a.type === "selfstate" && stateClash(a, b, i)) addOpp(i, j, "target:" + i);
        if (b.type === "selfstate" && stateClash(b, a, j)) addOpp(i, j, "target:" + j);
        if (a.type === "grave" && b.type === "grave" && a.idx === b.idx && roleClash(a.role, b.role)) addOpp(i, j, "grave:" + a.idx);
        // 所在主張どうしの照合（?v=439 洗い直し）: 同じ唯一役職が2か所にいる主張は枠1枚なら食い違う。
        // 仮面・思い込み・コピーは「その役職が現世にいる」主張、ケミカル2枚は対象がその役職を持つ主張として数える
        const slot1 = (r) => !multiRole(r) && (slotsOf(r) ?? 1) <= 1;
        const locOk = (x) => x.exact || x.role !== "fox" || foxImageUnique();   // 通常占いの妖狐像は狐憑き・狐狼がありうる間は唯一所在として数えない（?v=440）。どちらも存在し得ない盤面では本物の妖狐として数える（?v=441）
        if (a.type === "role" && b.type === "role" && a.target !== b.target && compatRole(a.role, b.role) && slot1(a.role) && locOk(a) && locOk(b)) addOpp(i, j, "role:" + a.role);
        if (a.type === "role" && b.type === "disguise" && a.target !== j && compatRole(a.role, b.role) && slot1(a.role) && locOk(a)) addOpp(i, j, "role:" + a.role);
        if (b.type === "role" && a.type === "disguise" && b.target !== i && compatRole(b.role, a.role) && slot1(b.role) && locOk(b)) addOpp(i, j, "role:" + b.role);
        if (a.type === "chemrole" && b.type === "chemrole" && a.target !== b.target) a.roles.forEach((r) => { if (b.roles.some((q) => compatRole(r, q)) && slot1(r)) addOpp(i, j, "role:" + r); });
        if (a.type === "chemrole" && b.type === "role" && a.target !== b.target && locOk(b) && a.roles.some((r) => compatRole(r, b.role) && slot1(r))) addOpp(i, j, "role:" + b.role);
        if (b.type === "chemrole" && a.type === "role" && b.target !== a.target && locOk(a) && b.roles.some((r) => compatRole(r, a.role) && slot1(r))) addOpp(i, j, "role:" + a.role);
        if (a.type === "none" && b.type === "chemrole" && b.roles.some((r) => a.roles.includes(r))) addOpp(i, j, "none:" + a.roles.join(","));
        if (b.type === "none" && a.type === "chemrole" && a.roles.some((r) => b.roles.includes(r))) addOpp(i, j, "none:" + b.roles.join(","));
        if (a.type === "none" && b.type === "solothird" && ONW.oracle && a.roles.some((r) => (ONW.oracle.SOLO_ROLES || []).includes(r))) addOpp(i, j, "none:" + a.roles.join(","));
        if (b.type === "none" && a.type === "solothird" && ONW.oracle && b.roles.some((r) => (ONW.oracle.SOLO_ROLES || []).includes(r))) addOpp(i, j, "none:" + b.roles.join(","));
        if (sameTarget && ((a.type === "solothird" && b.type === "feel") || (a.type === "feel" && b.type === "solothird"))) {
          const kind = a.type === "feel" ? a.kind : b.kind;
          if (kind !== "third" && kind !== "thirdTeam" && kind !== "lover") addOpp(i, j, "target:" + a.target);   // 単独第三は第三陣営の気配（恋人は重複役で両立）
        }
        // 唯一の役職が墓地／自分／相手のどこにあるかで食い違う場合（枠2枚以上なら2か所でも両立する）
        const uniq = (x) => (x.type === "grave" || x.type === "self") && !multiRole(x.role) ? x.role : null;
        const ua = uniq(a), ub = uniq(b);
        if (ua && b.type === "role" && b.target !== i && compatRole(b.role, ua) && slot1(ua) && locOk(a) && locOk(b)) addOpp(i, j, "role:" + ua);
        if (ub && a.type === "role" && a.target !== j && compatRole(a.role, ub) && slot1(ub) && locOk(b) && locOk(a)) addOpp(i, j, "role:" + ub);
        if (ua && ub && compatRole(ua, ub) && slot1(ua) && locOk(a) && locOk(b) && !(a.type === "grave" && b.type === "grave" && a.idx === b.idx)) addOpp(i, j, "role:" + ua);
        if (ua && b.type === "chemrole" && locOk(a) && b.roles.some((r) => compatRole(r, ua)) && slot1(ua)) addOpp(i, j, "role:" + ua);
        if (ub && a.type === "chemrole" && locOk(b) && a.roles.some((r) => compatRole(r, ub)) && slot1(ub)) addOpp(i, j, "role:" + ub);
        if (a.type === "grave" && b.type === "selfdup" && b.via === "copy" && compatRole(a.role, b.role) && slot1(a.role)) addOpp(i, j, "role:" + a.role);   // コピー元は現世にいるので、枠1枚なら墓地と両立しない（コスプレは山札なので除く）
        if (b.type === "grave" && a.type === "selfdup" && a.via === "copy" && compatRole(b.role, a.role) && slot1(b.role)) addOpp(i, j, "role:" + b.role);
      }
    }
    // or状態でも、占い師など他の情報で対抗が確定するパターンがある（作者指示 2026-12-15）:
    // 他の人の開示情報で名乗りが潰れた人（claimBadBy）と、名乗りが裏付けられた人（claimGoodBy）を、出どころ付きで拾う。
    // 例: 占い師CO3人の or のうち1人に別の占い結果で人狼が出たら、その人は確定対抗で、残り1人も枠が決まって確定になる。
    //     墓地ペンギンとペンギンCO2人の or で、占い結果が片方をペンギンと言ったら、両方とも確定対抗になる。
    //     占い師が2人いる盤面で A占い師「Bが占い師」/ B占い師「D村人」/ C占い師「Bが人狼」なら、AはCが対抗・BはCが対抗・CはAとBの対抗が確定（作者の例）
    const claimBadBy = rows.map(() => new Set()), claimGoodBy = rows.map(() => new Map());
    asserts.forEach((list, i) => list.forEach((a) => {
      rows.forEach((q, j) => {
        if (j === i || q.dead) return;
        const mains = mainsOf(q);
        if (!mains.length) return;
        if (a.type === "chemrole" && a.target === j) {
          if (mains.some((c) => a.roles.some((r) => compatClaim(c, r)))) claimGoodBy[j].set(i, a.type);
          else claimBadBy[j].add(i);
        } else if (a.type === "chemrole" && a.target !== j && a.roles.some((role) => !multiRole(role) && (slotsOf(role) ?? 1) <= 1 && mains.some((c) => compatClaim(c, role)))) claimBadBy[j].add(i);
        else if (a.type === "role" && a.target === j) {
          if (clashRole(q, a.role, j, a.exact, a.ability)) claimBadBy[j].add(i);
          else if (mains.some((c) => compatClaim(c, a.role))) claimGoodBy[j].set(i, a.type);
        } else if (a.type === "role" && a.target !== j && !multiRole(a.role) && (a.exact || a.role !== "fox" || foxImageUnique()) && (slotsOf(a.role) ?? 1) <= 1 && mains.some((c) => compatClaim(c, a.role))) claimBadBy[j].add(i);   // 唯一の役職は別の人が持っていると言われた
        else if (a.type === "wolf" && a.target === j) { if (clashWolf(q, j, a.src)) claimBadBy[j].add(i); else if (mains.some((c) => wolfKind(c))) claimGoodBy[j].set(i, a.type); }
        else if (a.type === "notwolf" && a.target === j && clashNotWolf(q, j)) claimBadBy[j].add(i);
        else if (a.type === "feel" && a.target === j && clashFeel(q, a.kind, j)) claimBadBy[j].add(i);
        else if (a.type === "partner" && a.target === j) { if (mains.some(partnerCo)) claimGoodBy[j].set(i, a.type); else claimBadBy[j].add(i); }
        else if ((a.type === "grave" || a.type === "self") && !multiRole(a.role) && !(a.type === "self" && a.via === "robber" && a.role === "baker") && (slotsOf(a.role) ?? 1) <= 1 && mains.some((c) => compatClaim(c, a.role))) claimBadBy[j].add(i);
        else if (a.type === "none" && mains.some((c) => a.roles.includes(c))) claimBadBy[j].add(i);
      });
    }));
    // 裏付けられた組が枠を埋めたら、組の中は対抗でなくなり、組の外は全員と確定対抗になる（作者の例: 占い師2人の枠をAとBで埋めたらCが確定）
    [...new Set(rows.flatMap((p) => cosOf(p)).filter((co) => co && !String(co).startsWith("team:") && !MULTI_CO.includes(co) && !partnerCo(co)))].forEach((co) => {
      const claimants = rows.map((p, i) => i).filter((i) => cosOf(rows[i]).includes(co) && !rows[i].dead);
      const slots = slotsOf(co) ?? 1;
      if (claimants.length <= slots) return;
      const parent = new Map(claimants.map((i) => [i, i]));
      const find = (x) => parent.get(x) === x ? x : parent.set(x, find(parent.get(x))).get(x);
      claimants.forEach((i) => asserts[i].forEach((a) => {   // 同じCOの人が「相手がその役職」と言ったら裏付けの組
        if (a.type === "role" && claimants.includes(a.target) && mainsOf(rows[a.target]).some((c) => compatClaim(c, a.role))) parent.set(find(i), find(a.target));
      }));
      const blocs = new Map();
      claimants.forEach((i) => { const r = find(i); if (!blocs.has(r)) blocs.set(r, []); blocs.get(r).push(i); });
      // 第三者に裏付けられた人たちも組として見る
      const good = claimants.filter((i) => [...claimGoodBy[i].keys()].some((src) => !claimants.includes(src)));
      if (good.length) blocs.set("good", good);
      blocs.forEach((bloc) => {
        if (bloc.length !== slots || bloc.length < 2) return;
        bloc.forEach((i) => bloc.forEach((j) => { if (j > i) removeOpp(i, j, "co:" + co); }));
        claimants.filter((i) => !bloc.includes(i)).forEach((i) => bloc.forEach((j) => addOpp(i, j)));   // 枠の外は組の全員と確定対抗
      });
    });
    const cards = rows.map((p, pi) => {
      const cos = p.cos && p.cos.length ? p.cos : (p.co ? [p.co] : []);
      const badges = cos.length
        ? cos.map((co) => { const [label, cls] = coLabel(co); return `<span class="cb-co cbd-co ${cls}">${label}</span>`; }).join('<span class="cbd-arrow">→</span>')
        : `<span class="cb-co cbd-co co-none">未CO</span>`;
      const oppIdx = [...oppSets[pi]].sort((a, b) => a - b);
      // 確定している相手（直接の食い違い・理由が複数）は or の枠から外して「/」で並べる
      const definite = new Set(oppIdx.filter((j) => oppDef[pi].has(j) || (oppKeys[pi].get(j) || new Set()).size >= 2));
      const orGroups = [];
      oppIdx.filter((j) => !definite.has(j)).forEach((j) => {
        const keys = oppKeys[pi].get(j) || new Set();
        const grp = orGroups.find((g) => g.some((k) => [...(oppKeys[pi].get(k) || [])].some((key) => keys.has(key))));
        if (grp) grp.push(j); else orGroups.push([j]);
      });
      orGroups.forEach((g) => {
        if (g.length < 2) return;
        // 自分の名乗りが潰れた／裏付けられた、または or の相手の名乗りが他の情報で裏付けられたら、枠が決まって全員確定
        // （枠そのものの情報＝墓地ペンギンと言った本人や、orの相手どうしの言い合いは数えない。役職の裏付けだけは相手どうしでも数える）
        const goodOther = (j) => [...claimGoodBy[j]].some(([src, type]) => (src !== pi && !g.includes(src)) || type === "role");
        if (claimBadBy[pi].size || claimGoodBy[pi].size || g.some(goodOther)) { g.forEach((j) => definite.add(j)); return; }
        // or の相手の名乗りが他の情報で潰れたらその人は確定。残りが1人だけなら枠が決まってその人も確定（2人以上残れば or のまま）
        const bad = g.filter((j) => [...claimBadBy[j]].some((src) => src !== pi && !g.includes(src)));
        if (!bad.length) return;
        bad.forEach((j) => definite.add(j));
        const rest = g.filter((j) => !definite.has(j));
        if (rest.length <= 1) rest.forEach((j) => definite.add(j));
      });
      const oppGroups = [...oppIdx.filter((j) => definite.has(j)).map((j) => [j]), ...orGroups.map((g) => g.filter((j) => !definite.has(j))).filter((g) => g.length)].sort((a, b) => a[0] - b[0]);
      const oppText = oppGroups.map((g) => g.map((j) => esc(rows[j].name)).join(" or ")).join("/");   // どっちが対抗か分からない同じ枠は or、対抗が確定している別々の理由は / で全員並べる
      const oppLine = oppIdx.length ? `<div class="cbd-opponents"><span class="lbl">対抗</span> <span class="who">${oppText}</span></div>` : "";
      const hist = coResultLines(p, names).join("");
      const deadNote = p.dead ? `<div class="cb-r cbd-deadnote">${esc(p.fox ? "呪殺" : p.fx || p.mark || "死亡")}</div>` : "";
      const body = deadNote + hist || `<div class="cb-r cbd-none">${p.co ? "結果なし" : "まだ名乗っていない"}</div>`;
      const mks = markersOf(p.id);
      return `<div class="cbd-card ${p.id === me ? "cb-me" : ""} ${p.co ? "" : "cbd-noco"} ${p.dead ? "cb-dead" : ""}">
        <div class="cbd-namecol"><span class="cb-name rs-pl rs-me">${esc(p.name)}${p.cpu ? '<small class="cb-cpu">CPU</small>' : ""}</span>${mks.length ? mks.map((mk) => `<button type="button" class="cbd-marker ${markerCls(mk)}" title="自分だけに見えるマーカーを置く" onclick="ONW.ui.openMarkerPicker(${markerArg(p.id)})">📌 ${esc(markerLabel(mk))}</button>`).join("") : `<button type="button" class="cbd-marker mk-none" title="自分だけに見えるマーカーを置く" onclick="ONW.ui.openMarkerPicker(${markerArg(p.id)})">📌 マーカー</button>`}</div>
        <div class="cbd-infocol"><div class="cbd-inforow">${badges}</div>${oppLine}<div class="cbd-hist">${body}</div></div></div>`;
    }).join("");
    let w = document.getElementById("coboard-overlay");
    if (!w) {
      w = document.createElement("div");
      w.id = "coboard-overlay";
      w.onclick = (e) => { if (e.target === w) ui.closeCoDetail(); };
      document.body.appendChild(w);
    }
    const html = `<div class="cbd-box" role="dialog" aria-modal="true" aria-label="CO状況">
      <div class="cbd-title"><span>プレイヤー一覧 / CO状況</span><span class="cbd-sum">${coDone}/${rows.length} CO済み・未CO ${rows.length - coDone}</span><button class="btn cbd-info-btn" type="button" onclick="ONW.ui.openInfo()">情報確認</button><button class="x-close" type="button" aria-label="閉じる" title="閉じる" onclick="ONW.ui.closeCoDetail()">✕</button></div>
      <div class="cbd-grid">${cards}</div></div>`;
    if (w.__html === html) return;   // 変わっていなければ触らない（スクロール位置を保つ）
    const grid = w.querySelector(".cbd-grid"), keep = grid ? grid.scrollTop : 0;
    w.__html = html;
    w.innerHTML = html;
    const ng = w.querySelector(".cbd-grid"); if (ng && keep) ng.scrollTop = keep;
  };
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") ui.closeCoDetail(); });
  ui.updateBoard = function () {
    const el = document.getElementById("co-board");
    if (!el) return;
    const g = ONW.game, me = ONW.net.myId();
    const rows = boardRows(g);
    syncMarkers(g, rows);
    const chips = rows.map((p) => {
      const [label, cls] = coLabel(p.co);   // 常に出てる下欄は最終のCOだけ（作者指示 2026-12-15。履歴はタップで開く詳細で見る）。死亡しても元のCOは消さず、半透明の赤を重ねるだけ
      const mks = markersOf(p.id);
      return `<div class="cb-chip ${p.id === me ? "cb-me" : ""} ${p.dead ? "cb-dead" : ""}">
        <div class="cb-line"><span class="cb-name rs-pl rs-me">${ONW.account.avatarMap[p.name] ? ONW.account.avatarHtml(p.name, null, "av--xs") : ""}${esc(p.name)}${p.cpu ? '<small class="cb-cpu">CPU</small>' : ""}</span><span class="cb-co ${cls}">${label}</span></div>${mks.map((mk) => `<div class="cb-marker ${markerCls(mk)}">📌 ${esc(markerLabel(mk))}</div>`).join("")}</div>`;
    }).join("");
    const tf = g.tfView;
    const hasPaper = !!(tf && ((tf.mode === "reveal" && tf.lines && tf.lines.length) || (tf.deck && tf.deck.length)));
    if (hasPaper && !g.tfShown) {   // 最初の1回だけ、画面に大きく書き出す（「今回の配役」→変化公開の順）
      g.tfShown = true; g.tfIntro = true;
      ONW.stage.papers(tf);
    }
    let appear = "";
    if (tf && (tf.lines.length || (tf.deck && tf.deck.length)) && !g.tfIntro && !g.tfAppeared) { g.tfAppeared = true; appear = "cb-tf--appear"; }   // 出現のフェードは最初の1回だけ（CPUの発言で更新されても点滅させない）
    const deckBlock = tf && tf.deck && tf.deck.length
      ? `<div class="cb-deckpaper ${appear} ${g.tfIntro ? "tf-hide" : ""}"><div class="cb-deckpaper-title">今回の配役</div>${tf.deck.map((gr) => `<div class="cb-deck-row cb-deck-row--${esc(gr.team)}"><span class="cb-deck-badge">${esc({ village: "村人陣営", wolf: "人狼陣営", third: "第三陣営" }[gr.team] || gr.team)}</span><span class="cb-deck-roles">${gr.items.map((it) => `<span class="cb-deck-role">${esc((ONW.ROLE_INFO[it.r] || {}).name || it.r)}${it.n > 1 ? `×${it.n}` : ""}</span>`).join('<span class="cb-deck-sep">・</span>')}</span></div>`).join("")}</div>` : "";
    const tfBlock = tf && tf.lines.length
      ? `<div class="cb-tf ${tf.mode === "reveal" ? "cb-tf--paper" : ""} ${appear} ${g.tfIntro ? "tf-hide" : ""}"><div class="cb-tf-title">${tf.mode === "reveal" ? "変化公開" : "変化先の候補"}</div>${tf.lines.map((t) => `<span class="cb-tf-item">${esc(t)}</span>`).join("")}</div>` : "";
    const html = `<div class="cb-open" role="button" tabindex="0" title="クリック(タップ)で詳細表示" onclick="ONW.ui.openCoDetail()" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();ONW.ui.openCoDetail();}"><div class="cb-title"><span>プレイヤー一覧 / CO状況</span><span class="cb-detail-hint">クリック(タップ)で詳細表示</span></div><div class="cb-chips">${chips}</div></div>${deckBlock}${tfBlock}`;
    if (el.__html === html) { ui.refreshCoDetail(); return; }      // 内容が変わっていなければ触らない（スクロール位置も保つ）
    el.__html = html;
    el.innerHTML = html;
    ui.fitBoard();
    ui.refreshCoDetail();   // 詳細を開いている間は最新のCO・履歴に追随する
  };
  /** プレイヤー一覧・変化公開の欄を、スクロールしなくても見える範囲で一番大きく表示する（足りなければ文字を縮める） */
  ui.fitBoard = function () {
    const el = document.getElementById("co-board");
    if (!el) return;
    let k = 1;
    el.style.setProperty("--cb-s", "1");
    while (el.scrollHeight > el.clientHeight + 1 && k > 0.5) { k = Math.round((k - 0.05) * 100) / 100; el.style.setProperty("--cb-s", String(k)); }
    el.querySelectorAll(".cb-deck-sep").forEach((s) => {
      const p = s.previousElementSibling, n = s.nextElementSibling;
      // 右に役がない（行末）・左に役がない（行頭）区切りの「・」は出さない（作者指示 2026-12-14）。visibility で消すので改行位置は変わらない
      s.style.visibility = (!p || !n || p.offsetTop !== s.offsetTop || n.offsetTop !== s.offsetTop) ? "hidden" : "";
    });
  };
  window.addEventListener("resize", () => ONW.ui.fitBoard());

  // ---- ロビーチャット（アモアス式） ----
  function lobbyChatHtml(game) {
    const log = game.lobbyChat || [];
    const me = (game.lobbyPlayers || [])[game.meIndex] || {};
    const myLobbyName = me.name || game.myName || (ONW.net && ONW.net.myName) || null;
    if (!log.length) return `<div class="chat-line chat-empty">まだメッセージはありません。</div>`;
    const nameRow = (nameHtml, achvId, mine) => (ONW.achievements && ONW.achievements.bubbleNameHtml ? ONW.achievements.bubbleNameHtml(nameHtml, achvId, mine) : `<div class="bub__name">${nameHtml}</div>`);
    return log.map((c) => {
      const mine = c.name === myLobbyName;
      return `<div class="bub${mine ? " bub--me" : ""}">${ONW.account && ONW.account.avatarHtml ? ONW.account.avatarHtml(c.name, null, "av--bub") : ""}<div class="bub__body">${nameRow(esc(c.name), c.achv || null, mine)}<div class="bub__text">${esc(c.text)}</div></div></div>`;
    }).join("");
  }
  /** チャットログを一番下（最新）へ合わせる。ただし、上へスクロールして過去の発言を遡って読んでいる途中は、新着が来ても勝手に最新へ飛ばさない（作者要望 2026-12-06: 遡って確認してる時に戻されるとストレス）。
   *  「一番下に張り付いているか」は各ログのスクロールで常時記録し（下から96px以内なら張り付き）、張り付いているときだけ最新へ合わせる。張り付きの記録が無い（開いた直後）は一番下が既定。
   *  スマホでキーボードが開くと visualViewport の高さは段階的に変わり、1回合わせただけでは高さが確定したあとに最新が隠れることがあるため、合わせるときは即時＋次フレーム＋少し後の3回行う（タイマーは要素ごとに1本だけ持ち、連続更新で増殖させない。作者要望 2026-12-06: キーボードで画面がずれても一番最新のチャットが必ず見えること） */
  const chatNearBottom = (el) => el.scrollHeight - el.scrollTop - el.clientHeight <= 96;
  function trackChatStick(el) {
    if (!el || el._stickTracked) return;
    el._stickTracked = true;
    el.addEventListener("scroll", () => { el._stickBottom = chatNearBottom(el); if (el._stickBottom && el._unseen) { el._unseen = 0; if (el.id === "chat-log") chatLogView.unseen = 0; refreshChatPill(); } }, { passive: true });   // 自力で一番下まで戻ったら新着表示は消す
  }
  /** 遡って読んでいる最中に新着が来たことを知らせるピル（作者要望 2026-12-06: 飛ばさない代わりに、新着が来たことは分かるように）。押すと最新へ移動する。表示先は 全画面チャット > ロビーチャット > 議論画面のチャット欄 の優先順 */
  let pillTarget = null;
  function refreshChatPill() {
    let target = null;
    for (const id of ["chat-log-big", "lobby-chat-log", "chat-log"]) { const e = document.getElementById(id); if (e && e.isConnected !== false && (e._unseen || 0) > 0) { target = e; break; } }
    pillTarget = target;
    let p = document.getElementById("chat-new-pill");
    if (!target) { if (p) p.classList.remove("on"); return; }
    if (!p) {
      p = document.createElement("button");
      p.id = "chat-new-pill"; p.type = "button";
      p.onclick = () => { if (pillTarget) { pillTarget._unseen = 0; if (pillTarget.id === "chat-log") chatLogView.unseen = 0; pinChatBottom(pillTarget, true); } refreshChatPill(); };
      document.body.appendChild(p);
    }
    p.textContent = `↓ 新しい発言が${target._unseen}件`;
    p.classList.add("on");
    const vv = window.visualViewport;
    if (vv) { p.style.top = Math.max(vv.offsetTop + 8, vv.offsetTop + vv.height - 132) + "px"; p.style.bottom = "auto"; }   // キーボードを除いた見える範囲の下寄りに置く（入力欄の上）
  }
  /** ログの再描画後: 発言が増えていて、遡り読み中（張り付きでない）なら未読として数える。一番下にいるときは数えない */
  function noteChatGrowth(el) {
    if (!el) return;
    const n = el.children ? el.children.length : 0;
    if (el._countInit && n > el._count && el._stickBottom === false) el._unseen = (el._unseen || 0) + (n - el._count);
    if (el._stickBottom !== false) el._unseen = 0;
    el._count = n; el._countInit = true;
    refreshChatPill();
  }
  function pinChatBottom(el, force) {
    if (!el) return;
    trackChatStick(el);
    if (force) el._stickBottom = true;
    const pin = () => { if (el.isConnected !== false && el._stickBottom !== false) el.scrollTop = el.scrollHeight; };   // 遅延ぶんの実行までにユーザーが遡り始めたら、その意思を優先して飛ばさない
    pin();
    if (window.requestAnimationFrame) requestAnimationFrame(pin);
    if (el._pinTimer) clearTimeout(el._pinTimer);
    el._pinTimer = setTimeout(pin, 200);
  }
  /** 自分が送信したとき用: 自分の発言は最新で見たいので、張り付き状態に戻して一番下へ合わせる（送信は co.js / sendLobbyChat から呼ぶ） */
  ui.chatStickBottom = function () {
    chatLogView.stick = true; chatLogView.unseen = 0;
    ["chat-log-big", "chat-log", "lobby-chat-log"].forEach((id) => { const e = document.getElementById(id); if (e) { e._stickBottom = true; e._unseen = 0; pinChatBottom(e); } });
    refreshChatPill();
  };
  /** 議論画面の通常チャット欄（#chat-log）は再描画で要素ごと作り直されるため、張り付き状態とスクロール位置を引き継ぐ置き場 */
  let chatLogView = { stick: true, top: 0 };
  // ロビーチャットは常時表示ではなく、💬ボタンで背景透過のオーバーレイとして重ねて出す（作者指定 2026-11-26）
  let lobbyChatOpen = false;
  let lobbyDraft = "";   // ロビーチャットの下書き: 閉じても消えず、開き直すと途中から書ける（作者要望 2026-11-26）
  /* 試合中の全画面チャット（大きいチャット）は誤操作防止のため、同じ導線への
     2回連続の短い間隔の操作（スマホはダブルタップ、PCはダブルクリック）でのみ開く（作者要望 2026-12-09）。
     ロビーチャットは1回のタップ/クリックで開く（作者訂正 2026-12-10）。
     結果の「チャットを見る」も1回のタップ/クリックで開く（作者訂正 2026-12-14）。
     閉じる操作は従来どおり1回で効く。判定は時刻比較のみで、タイマーは使わない */
  const DBL_OPEN_MS = 350;
  let lastOpenGate = { key: "", at: 0 };
  ui.dblOpenGate = function (key) {
    const now = Date.now();
    const ok = lastOpenGate.key === key && now - lastOpenGate.at <= DBL_OPEN_MS;
    lastOpenGate = ok ? { key: "", at: 0 } : { key, at: now };   // 開いたら消費する（閉じた直後の1回の操作でまた開いてしまわないように）
    return ok;
  };
  /** ロビーの💬ボタン用: 1回のタップ/クリックで開く（作者訂正 2026-12-10。開いている間のボタン操作＝閉じるも従来どおり1回で効く） */
  ui.tapLobbyChat = function () {
    if (lobbyChatOpen) { ui.toggleLobbyChat(false); return; }
    ui.toggleLobbyChat(true);
  };
  ui.toggleLobbyChat = function (force) {
    lobbyChatOpen = typeof force === "boolean" ? force : !lobbyChatOpen;
    ui.syncLobbyChatOverlay();
    if (lobbyChatOpen) { ui.updateLobbyChat(); ui.updateLobbyTyping(); const el = document.getElementById("lobby-chat-in"); if (el) el.focus(); }
  };
  ui.closeLobbyChatOverlay = function () {
    lobbyChatOpen = false;
    ui.lobbyTypingOff();   // 閉じたら入力中表示は即解除（作者指定 2026-11-26）
    const el = document.getElementById("lobby-chat-in");
    if (el) lobbyDraft = el.value;   // 閉じる前に下書きを残す
    const w = document.getElementById("lobby-chat-overlay");
    if (w) w.remove();
    ui.lockPage(false);
    refreshChatPill();
  };
  /** 開いている間だけオーバーレイを body 直下に保つ（ロビーの再描画で消えたり入力が飛んだりしない） */
  ui.syncLobbyChatOverlay = function () {
    if (!lobbyChatOpen || !ONW.game || ONW.game.phase !== ONW.PHASE.LOBBY) { if (!lobbyChatOpen) ui.closeLobbyChatOverlay(); return; }
    if (document.getElementById("lobby-chat-overlay")) return;
    const w = document.createElement("div");
    w.id = "lobby-chat-overlay";
    w.onclick = (e) => { if (e.target === w) ui.toggleLobbyChat(false); };
    w.innerHTML = `<div class="lobby-chat-card" role="dialog" aria-modal="true">
      <div class="lobby-chat-head"><span>チャット</span><button class="pf-x" aria-label="閉じる" onclick="ONW.ui.toggleLobbyChat(false)">×</button></div>
      <div id="lobby-chat-log" class="chat-log lobby-chat-log"></div>
      <div id="lobby-typing" class="lobby-typing"></div>
      <div id="lobby-chat-err" class="lobby-chat-err"></div>
      <div class="chat-input">
        <input id="lobby-chat-in" class="onw-input" maxlength="300" placeholder="メッセージを入力" oninput="ONW.ui.lobbyChatInput()" onkeydown="ONW.ui.lobbyChatEnter(event)">
        <button class="btn" onclick="ONW.ui.sendLobbyChat()">送信</button>
      </div>
      <p class="night-step__hint">試合が始まるとチャットの履歴は消えます。</p>
    </div>`;
    document.body.appendChild(w);
    const li = document.getElementById("lobby-chat-in");
    if (li && lobbyDraft) li.value = lobbyDraft;   // 下書きを復元する
    if (li) li.addEventListener("focus", () => { setTimeout(() => ui.fitLobbyChat(), 260); });   // 入力欄を押してキーボードが出きった頃にもう一度合わせ直し、最新を必ず見せる
    ui.lockPage(true);                 // 開いている間、ページ本体は動かさない（大きいチャットと同じ。キーボードで画面が上にずれるのを防ぐ）
    ui.fitLobbyChat();
  };
  /** ロビーチャットを「見えている範囲」（キーボードを除いた部分）に合わせる。全画面チャットの fitChat と同じ理由: スマホでキーボードが開くと、固定配置のカードがキーボードの裏に隠れて入力欄も「入力中」表示も見えなくなる（作者報告 2026-11-26） */
  ui.fitLobbyChat = function () {
    const w = document.getElementById("lobby-chat-overlay"), vv = window.visualViewport;
    if (!w || !vv) return;
    w.style.top = vv.offsetTop + "px"; w.style.height = vv.height + "px"; w.style.bottom = "auto";
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);       // iOSがページを持ち上げた分を戻す（fitChat と同じ）
    pinChatBottom(document.getElementById("lobby-chat-log"));          // 高さを合わせ直したら、張り付き中のときだけ最新へ戻す（今までロビーチャットだけこの処理が無く、キーボードで最新が隠れていた）
    refreshChatPill();                                                 // 新着ピルの位置も見える範囲に合わせ直す
  };
  /** ロビーチャットのログだけ描き直す（入力欄には触らない） */
  ui.updateLobbyChat = function () {
    const el = document.getElementById("lobby-chat-log");
    if (!el || !ONW.game) return;
    el.innerHTML = lobbyChatHtml(ONW.game);
    noteChatGrowth(el);
    pinChatBottom(el);
  };
  let lobbyChatErrTimer = null;
  let lobbyChatSending = false;   // ホストの受信確認（ack）待ちの間は二重送信しない
  // ロビーチャット欄のEnterは送信だけ（既定動作・伝播を止める。日本語入力の変換確定Enterでは送らない）
  ui.lobbyChatEnter = function (ev) {
    if (!ev || ev.key !== "Enter" || ev.isComposing || ev.keyCode === 229) return;
    ev.preventDefault(); ev.stopPropagation();
    ui.sendLobbyChat();
  };
  ui.sendLobbyChat = function () {
    const el = document.getElementById("lobby-chat-in");
    if (!el) return;
    const v = el.value;
    if (!String(v || "").trim()) return;
    if (lobbyChatSending) return;
    const showErr = (msg) => {
      const err = document.getElementById("lobby-chat-err");
      if (err) { err.textContent = msg; clearTimeout(lobbyChatErrTimer); lobbyChatErrTimer = setTimeout(() => { err.textContent = ""; }, 6000); }
      el.focus();
    };
    lobbyChatSending = true;
    const done = (ok) => {   // ホストに届いたことが確定してから入力欄を消す（届く前に消すと、死んだ接続への送信で文章だけ消える）
      lobbyChatSending = false;
      if (!ok) { showErr("送れたか確認できませんでした。文章は残してあるので、届いていないようならもう一度「送信」を押してください。"); return; }
      if (el.value === v) { el.value = ""; lobbyDraft = ""; }   // 確認待ちの間に書き足していたら、その分は消さない
      ui.chatStickBottom();   // 自分の発言は最新で見る（遡り読み中でも、送信したら一番下へ戻る）
      ui.lobbyTypingOff();
      const err = document.getElementById("lobby-chat-err");
      if (err) err.textContent = "";
      el.focus();
    };
    const sent = !!(ONW.net && ONW.net.sendLobbyChat && ONW.net.sendLobbyChat(v, done));
    if (!sent) { lobbyChatSending = false; showErr("接続が不安定で送れませんでした。文章は残してあるので、少し待ってもう一度「送信」を押してください。"); }   // 接続が切れている/再接続中: 無言で消さず、文章を残して理由を知らせる
  };
  // 「〇〇が入力中…」（Discord式・ロビーだけ）: 判定は「入力欄に1文字でもある間」（作者指定 2026-11-26。フォーカスだけ・空欄では入力中にしない）。
  // 文字が変わるたびに申告を維持し、文字の変動が5秒以上なかったら解除する。送信・空・閉じるでは即解除（送信は sendLobbyChat / 空と変動なしは lobbyChatInput / 閉じるは closeLobbyChatOverlay）。
  let typingOn = false, typingSentAt = 0, typingIdle = null;
  ui.lobbyTypingOff = function () {
    if (typingIdle) { clearTimeout(typingIdle); typingIdle = null; }
    if (typingOn) { typingOn = false; typingSentAt = 0; if (ONW.net && ONW.net.sendLobbyTyping) ONW.net.sendLobbyTyping(false); }
  };
  ui.lobbyChatInput = function () {
    const el = document.getElementById("lobby-chat-in");
    if (!el) return;
    lobbyDraft = el.value;
    if (!el.value) { ui.lobbyTypingOff(); return; }   // 空になったら即解除
    if (ONW.net && ONW.net.sendLobbyTyping) {
      const now = Date.now();
      if (!typingOn || now - typingSentAt > 1500) { typingOn = true; typingSentAt = now; ONW.net.sendLobbyTyping(true); }   // 申告の維持（ホスト側の有効期限 4.5秒より短い間隔で送り直す）
    }
    if (typingIdle) clearTimeout(typingIdle);
    typingIdle = setTimeout(() => ui.lobbyTypingOff(), 5000);   // 文字の変動が5秒以上なかったら解除（作者指定）
  };
  /** 入力中表示の描き直し（自分の入力中も自分に見える仕様。古い表示は5秒で自然に消える） */
  let typingClearTimer = null;
  ui.updateLobbyTyping = function () {
    const el = document.getElementById("lobby-typing");
    if (!el || !ONW.game) return;
    const names = (ONW.game.lobbyTypingNames || []).slice();
    el.textContent = names.length ? `${names.join("、")}が入力中…` : "";
    if (typingClearTimer) clearTimeout(typingClearTimer);
    if (names.length) {
      const at = ONW.game.lobbyTypingAt || 0;
      typingClearTimer = setTimeout(() => { if ((ONW.game.lobbyTypingAt || 0) === at) { ONW.game.lobbyTypingNames = []; ui.updateLobbyTyping(); } }, 5000);
    }
  };
  // 最新メッセージを画面上部に吹き出しでポップ表示する（アモアス式）。同じ発言を二度出さないよう時刻で dedupe する
  let popTimer = null, popSeenAt = 0;
  ui.popChat = function (entry) {
    if (!entry || !entry.name || !entry.at || entry.at <= popSeenAt) return;
    popSeenAt = entry.at;
    if (document.getElementById("lobby-chat-overlay")) return;   // ロビーチャットを開いているときは上のポップも着信音も出さない（作者要望 2026-11-26）
    if (!ONW.game || ONW.game.phase !== ONW.PHASE.LOBBY) return;
    let el = document.getElementById("chat-pop");
    if (!el) { el = document.createElement("div"); el.id = "chat-pop"; document.body.appendChild(el); }
    const me = (ONW.game.lobbyPlayers || [])[ONW.game.meIndex] || {};
    const mine = entry.name === (me.name || ONW.game.myName || (ONW.net && ONW.net.myName) || null);
    if (!mine && ONW.sound && ONW.sound.se) ONW.sound.se("chatpop");   // ロビーチャット着信音（LINE風のポッ。自分の発言では鳴らさない）
    const nm = ONW.achievements && ONW.achievements.bubbleNameHtml ? ONW.achievements.bubbleNameHtml(esc(entry.name), entry.achv || null, mine) : `<div class="bub__name">${esc(entry.name)}</div>`;
    el.innerHTML = `<div class="bub chat-pop__bub${mine ? " bub--me" : ""}">${ONW.account && ONW.account.avatarHtml ? ONW.account.avatarHtml(entry.name, null, "av--bub") : ""}<div class="bub__body">${nm}<div class="bub__text">${esc(entry.text)}</div></div></div>`;
    el.classList.remove("on"); void el.offsetWidth; el.classList.add("on");
    clearTimeout(popTimer);
    popTimer = setTimeout(() => { el.classList.remove("on"); }, 3600);
  };
  /** ロビー再同期で既存の履歴を受け取ったとき用: 既存分はポップ済みとして扱う */
  ui.lobbyChatSeen = function () {
    const log = (ONW.game && ONW.game.lobbyChat) || [];
    if (log.length) popSeenAt = Math.max(popSeenAt, log[log.length - 1].at || 0);
  };


  // 設定変更通知（アモアス式）: 同じ設定の連続変更は同じ行を書き換え、最新の1件だけ入れ替わりで出す（作者指定 2026-12-25）。最後の変更から4秒で消える
  let setNoticeMap = new Map(), setNoticeTimer = null;
  ui.settingsNotice = function (lines) {
    (lines || []).forEach(([k, text]) => { setNoticeMap.delete(k); setNoticeMap.set(k, text); });
    while (setNoticeMap.size > 1) setNoticeMap.delete(setNoticeMap.keys().next().value);
    let el = document.getElementById("settings-pop");
    if (!el) { el = document.createElement("div"); el.id = "settings-pop"; document.body.appendChild(el); }
    // ヘッダーのロゴに被らないよう、ヘッダーの下端より下に出す（スクロールでヘッダーが隠れたら画面上部）
    const head = document.querySelector(".onw-header");
    const headBottom = head ? head.getBoundingClientRect().bottom : 0;
    el.style.top = `${Math.max(10, Math.round(headBottom) + 8)}px`;
    const shown = [...setNoticeMap.values()];
    el.innerHTML = `<div class="settings-pop__box"><div class="settings-pop__head">⚙ 設定が変更されました</div>${shown.map((t) => `<div class="settings-pop__line">${esc(t)}</div>`).join("")}</div>`;
    el.classList.add("on");
    clearTimeout(setNoticeTimer);
    setNoticeTimer = setTimeout(() => { el.classList.remove("on"); setNoticeMap.clear(); }, 4000);
  };
  ui.updateChat = function () {
    const big = document.getElementById("chat-log-big");
    if (big) { big.classList.toggle("chat-log--bub", ONW.game.bubbleChat === true); big.innerHTML = chatHtml(ONW.game); noteChatGrowth(big); pinChatBottom(big); }
    const el = document.getElementById("chat-log");
    if (!el) return !!big;
    el.classList.toggle("chat-log--bub", ONW.game.bubbleChat === true);
    // 新着は render を介さず updateChat が直接呼ばれる（net.js の chatlog 受信）。その場合は要素が作り直されておらず、本人の今のスクロール状態こそが正。作り直された直後だけ、前任の状態（chatLogView）を引き継ぐ。前任の古い状態で上書きすると、遡り中でも最新へ飛んだりピルが出なかったりする（作者指摘 2026-12-06 の実バグ）
    const liveStick = el._stickBottom, liveTop = el.scrollTop, liveCount = el._count, liveInit = el._countInit, liveUnseen = el._unseen;
    const recreated = liveStick === undefined && !liveInit;
    el.innerHTML = chatHtml(ONW.game);
    trackChatStick(el);
    if (recreated) { el._count = chatLogView.count || 0; el._countInit = !!chatLogView.countInit; el._unseen = chatLogView.unseen || 0; el._stickBottom = chatLogView.stick; }
    else { el._count = liveCount || 0; el._countInit = !!liveInit; el._unseen = liveUnseen || 0; el._stickBottom = liveStick; }
    noteChatGrowth(el);
    if (el._stickBottom) pinChatBottom(el);
    else el.scrollTop = recreated ? chatLogView.top : liveTop;   // 遡って読んでいる最中は、読み位置そのまま（新しい発言は下に足されるだけ。新着はピルで知らせる）
    chatLogView = { stick: !!el._stickBottom, top: el.scrollTop, count: el._count, countInit: true, unseen: el._unseen || 0 };
    return true;
  };
  /** チャット欄を押すと、画面いっぱいの大きなチャットを開く（昼は入力欄つき・投票中は閲覧のみ） */
  ui.isPc = () => !!(window.matchMedia && window.matchMedia("(min-width: 1000px)").matches);
  ui.openChat = function () {
    if (document.getElementById("chat-overlay")) return;
    if (ui.isPc()) return;   // PC版はチャット欄が最初から大きいので、全画面にしない
    if (!ui.dblOpenGate("big")) return;   // 全画面チャットはダブルタップでのみ開く（誤タップ防止。作者要望 2026-12-09）
    const ciPre = document.getElementById("chat-in"); if (ciPre) chatDraft = ciPre.value;   // 簡易表示の下書きを拾ってから開く（下書きは共有で1つ）
    const g = ONW.game, day = g.phase === ONW.PHASE.ONLINE_DAY, canGhost = ui.canGhost(), canSend = canGhost || (day && !g.isSpectator && (!g.muzzled || (g.myTelepathy && g.myTelepathy.length > 1) || g.myWhisper));   // 観戦者・死亡者はいつでも書ける（霊界チャットになる）。口封じ中でもテレパシーの成分に入っていれば、テレパシー送信のために開ける（口封じはテレパシーに効かない）
    const wrap = document.createElement("div");
    wrap.id = "chat-overlay";
    wrap.innerHTML = `<div class="co-head"><span>チャット</span><span id="chat-timer" class="chat-timer"></span><button class="btn" onclick="ONW.ui.closeChat()">閉じる</button></div>
      <div id="chat-log-big" class="chat-log chat-log--big"></div>
      ${canSend ? `${ui.tpToggle(g)}<div class="chat-input${ui.tpActive(g) || ui.whisperActive(g) ? " tp-on" : ""}"><input id="chat-in-big" class="onw-input" maxlength="300"${ui.whisperActive(g) ? ` placeholder="囁きで送信（見える人にだけ匿名で届きます）"` : ui.tpActive(g) ? ` placeholder="${esc(ui.tpPlaceholder(g))}"` : ""} onkeydown="ONW.co.chatEnter(event)"><button class="btn" onpointerdown="event.preventDefault()" onmousedown="event.preventDefault()" ontouchend="event.preventDefault();ONW.co.sendChat()" onclick="ONW.co.sendChat()">送信</button></div>` : ""}`;
    document.body.appendChild(wrap);
    ui.lockPage(true);                 // 開いている間、ページ本体は動かさない
    ui.fitChat();
    ui.updateTimer();                  // 開いた直後からタイマーを出す（次の毎秒更新を待たない）
    ui.updateChat();
    ui.syncTpUi();                     // 口封じ中（全体チャット不可）など、入力欄の有効・無効と表示を現在の送信先に合わせる
    const inp = document.getElementById("chat-in-big");
    if (inp) { inp.addEventListener("focus", () => { setTimeout(() => ui.fitChat(), 260); }); if (chatDraft) inp.value = chatDraft; if (document.activeElement && document.activeElement !== inp) document.activeElement.blur(); inp.focus({ preventScroll: true }); }
  };
  /** 大きいチャットを開いている間、ページ本体のスクロール・ずれを止める */
  ui.lockPage = function (on) {
    const h = document.documentElement, b = document.body;
    h.style.overflow = on ? "hidden" : ""; b.style.overflow = on ? "hidden" : ""; h.style.overscrollBehavior = on ? "none" : "";
    if (window.scrollTo) window.scrollTo(0, 0);
  };
  /** 大きいチャットを「見えている範囲」（キーボードを除いた部分）にぴったり合わせる。ページ本体は動かさない */
  ui.fitChat = function () {
    const w = document.getElementById("chat-overlay"), vv = window.visualViewport;
    if (!w) return;
    if (vv) { w.style.top = vv.offsetTop + "px"; w.style.height = vv.height + "px"; w.style.bottom = "auto"; }
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);       // iOSがページを持ち上げた分を戻す
    pinChatBottom(document.getElementById("chat-log-big"));
    refreshChatPill();                                                 // 新着ピルの位置も見える範囲に合わせ直す
  };
  if (window.visualViewport) {
    let vvRefit = null;
    const fitAllChats = () => { ONW.ui.fitChat(); ONW.ui.fitLobbyChat(); ONW.ui.fitInvite(); };
    const onVvChange = () => { syncKbAppH(); fitAllChats(); if (document.body.classList.contains("kb-chat")) ONW.ui.fitBoard(); if (vvRefit) clearTimeout(vvRefit); vvRefit = setTimeout(() => { syncKbAppH(); fitAllChats(); if (document.body.classList.contains("kb-chat")) ONW.ui.fitBoard(); }, 220); };   // キーボードの開閉アニメーションが終わった後の最終の高さでもう一度合わせ直す（途中の高さで止まると最新が隠れたままになるため）
    window.visualViewport.addEventListener("resize", onVvChange); window.visualViewport.addEventListener("scroll", onVvChange);
  }
  /* スマホのキーボード対策（根本側）: --app-h は index.html 側で「キーボードが無い時の高さ」に固定されているため、議論画面そのままのチャット入力欄はキーボードの裏に隠れたままになる（作者報告 2026-12-06: キーボードを開くとチャットが隠れる）。
     チャットの入力欄にフォーカスがある間だけ、--app-h を「今見えている範囲の高さ」に切り替えて画面全体をその範囲に圧縮し、入力欄とチャットを見える位置まで上げる。フォーカスが外れたら元の高さに戻す */
  let kbChatInput = null;
  function syncKbAppH() {
    if (!kbChatInput) return;
    const vv = window.visualViewport;
    if (vv) document.documentElement.style.setProperty("--app-h", vv.height + "px");
    /* キーボードが開くとき、ブラウザがフォーカス中の入力欄を見せようとしてページを持ち上げる（visualViewport がずれる）ことがある。
       そのまま --app-h だけ縮めると、画面が上にずれたまま下に大きな空白が残る（作者報告 2026-12-13: スマホでたまにこうなる）。
       議論画面のそのままの入力欄のときは、持ち上がり分を毎回戻して画面を見えている範囲にぴったり合わせる */
    if (kbChatInput.id === "chat-in" && document.body.classList.contains("chat-mode") && (!window.matchMedia || window.matchMedia("(max-width: 999px)").matches)) {
      if ((window.scrollX || window.scrollY || (vv && vv.offsetTop)) && window.scrollTo) window.scrollTo(0, 0);
      pinChatBottom(document.getElementById("chat-log"));   // 高さが変わったら、張り付き中のときだけ最新へ戻す
    }
  }
  function restoreAppH() {
    document.documentElement.style.setProperty("--app-h", window.innerHeight + "px");   // index.html の保持値（キーボードが無い時の高さ = innerHeight）に戻す
  }
  /* 議論・投票・観戦画面の「そのままのチャット入力欄」(#chat-in) にフォーカスがある間だけ body.kb-chat を付ける（css/style.css の kb-chat ルールで、
     テーブルを畳み・COボード（変化公開・CO状況）を隠し・ボタン行をチャット欄の上へ回して、入力欄がキーボードのすぐ上に来るようにする。
     作者指示: チャットを開いているときは変化公開を見せない）。
     大きいチャット(#chat-in-big)・ロビーチャットは専用のフィット処理があるので対象外。人狼モードは盤面の作りが違うので対象外 */
  function syncKbChatClass() {
    // PC（幅1000px以上）ではチャット入力中も変化公開・CO状況を消さない（作者指示 2026-12-13）。
    // kb-chat クラス自体をスマホ幅（999px以下）だけに付ける（:not(.kb-chat) のボード伸縮ルールが外れるのも防ぐ）
    const narrow = !window.matchMedia || window.matchMedia("(max-width: 999px)").matches;
    const on = narrow && !!kbChatInput && kbChatInput.id === "chat-in" && document.body.classList.contains("chat-mode") && !(ONW.game && ONW.game.gameMode === "ww");
    const had = document.body.classList.contains("kb-chat");
    document.body.classList.toggle("kb-chat", on);
    if (on !== had) ONW.ui.fitBoard();   // ボードの高さが変わったら、文字の縮み具合(--cb-s)も合わせ直す
  }
  document.addEventListener("focusin", (e) => {
    const id = e.target && e.target.id;
    if (id !== "chat-in" && id !== "chat-in-big" && id !== "lobby-chat-in") return;
    kbChatInput = e.target;
    syncKbChatClass();
    syncKbAppH();
    [300, 700].forEach((ms) => setTimeout(() => { if (kbChatInput) { syncKbAppH(); ONW.ui.fitChat(); ONW.ui.fitLobbyChat(); if (document.body.classList.contains("kb-chat")) ONW.ui.fitBoard(); } }, ms));   // キーボードが出きった頃に再圧縮＆再フィット（vvイベントが来ない端末向けの保険）
  });
  document.addEventListener("focusout", (e) => {
    if (!kbChatInput || e.target !== kbChatInput) return;
    kbChatInput = null;
    setTimeout(() => { if (!kbChatInput) { restoreAppH(); syncKbChatClass(); if (document.body.classList.contains("menu-fit")) { if (ONW.game && ONW.game.phase === ONW.PHASE.LOBBY) ONW.ui.fitLobbyScroll(true); ONW.ui.fitMenu(); if (ONW.game && ONW.game.phase === ONW.PHASE.LOBBY) ONW.ui.fitLobbyScroll(); } } }, 150);   // 送信ボタン→再フォーカスのような一瞬の外れでは戻さない。高さを戻したらロビーの大きさも測り直す（キーボードで圧縮された間に fitMenu が縮めた --mk が残り、チャットを閉じたあともボタンが小さいままになるため。作者報告 2026-12-08）
  });
  /* チャットの下書きは1つだけ: 議論画面のそのままの入力欄(#chat-in)と大きいチャット(#chat-in-big)で共有する。
     どちらに入力してももう片方へ即反映され、どちらから送っても両方消える。閉じても・画面が作り直されても消えない
     （作者指摘 2026-12-09: 全画面と簡易表示で下書きが分かれていた。以前は大きいチャット専用の置き場だった） */
  let chatDraft = "";
  const chatDraftEls = () => ["chat-in", "chat-in-big"].map((id) => document.getElementById(id)).filter(Boolean);
  function syncChatDraftFrom(el) {   // 入力された側 → 下書き置き場 → もう片方の入力欄へ即反映
    if (!el) return;
    chatDraft = el.value;
    chatDraftEls().forEach((o) => { if (o !== el && o.value !== chatDraft) o.value = chatDraft; });
  }
  document.addEventListener("input", (e) => {
    const id = e.target && e.target.id;
    if (id === "chat-in" || id === "chat-in-big") syncChatDraftFrom(e.target);
  });
  ui.getChatDraft = function () { return chatDraft; };
  ui.setChatDraft = function (v) {   // 送信後のクリアなど: 下書き置き場と両方の入力欄をまとめて書き換える
    chatDraft = String(v == null ? "" : v);
    chatDraftEls().forEach((o) => { if (o.value !== chatDraft) o.value = chatDraft; });
  };
  ui.closeChat = function () { const bi = document.getElementById("chat-in-big"); if (bi) syncChatDraftFrom(bi); const w = document.getElementById("chat-overlay"); if (w) w.remove(); ui.lockPage(false); refreshChatPill(); };

  /** 朝（墓荒らしの交換後）と、昼（酔いが覚めたあと）に使う能力の操作欄。late=昼 */
  ui.chainBlock = function (game, late) {
    let chain = "";
    const ar = game.morningChain;
    if (ar && !game.isSpectator) {
      const sel = game.nightSel || { players: [], graves: [] }, np = sel.players.length, ng = sel.graves.length;
      const nm = (id) => nmv(id, ((game.others || []).find((p) => p.id === id) || {}).name || "?");
      const chosen = [...sel.players.map((id) => esc(nm(id))), ...sel.graves.map((i) => `墓地${i + 1}`), ...(Number.isInteger(sel.pick) && game.cosplayCards && game.cosplayCards[sel.pick] ? [esc(ONW.roles.getInfo(game.cosplayCards[sel.pick]).name)] : [])];
      const gmax = ONW.seerGraveMax(game, ar);
      const uc = (ONW.roleDef(ar) || {}).uiNight;   // 確定できる条件と「押して」の文言は、各役職ファイルの uiNight.chainReady / chainHow(ない役職は いたずらっ子と同じ形)
      const ready = uc && uc.chainReady ? uc.chainReady(np, ng, sel) : np === 1;
      const how = uc && uc.chainHow ? uc.chainHow(gmax) : ONW.roleDef("troublemaker").uiNight.chainHow(gmax);
      if (game.morningChainDone) chain = late ? "" : `<p class="night-step__hint">朝の能力は使用済みです。</p>`;
      else if (!late && game.settling) chain = `<p class="night-step__hint">待機時間になったので、新しい役職（${esc(ONW.roles.getInfo(ar).name)}）の能力は、昼の議論中に使えます。</p>`;   // 待機時間は選んでも受け付けられない（ホストが朝の連鎖として処理しない）ので、押せるように見せない
      else if (!game.morningChainReady) chain = late ? "" : `<p class="night-step__hint">新しい役職（${esc(ONW.roles.getInfo(ar).name)}）の能力を、このあと朝のうちに使えます…</p>`;
      else if (late && !game.abilityOpen) chain = "";
      else if (late) chain = `${ui.abHead(esc(ONW.roles.getInfo(ar).name) + "の夜能力")}<p class="ab-lead">上のテーブルから、${how}ください。選んだら「確定」で能力が発動します。</p>
        <p class="night-step__hint">選択中: <strong>${chosen.length ? chosen.join("、") : "まだ選んでいません"}</strong></p>
        <div class="btn-row" style="justify-content:center;"><button class="btn" ${ready ? "" : "disabled"} onclick="ONW.ui.abilityConfirm()">確定</button><button class="btn" onclick="ONW.ui.abilityCancel()">キャンセル</button></div>`;
      else chain = ui.nightLead(game, `<p class="night-step__hint">${late ? "最終的な役職" : "新しい役職"}（<strong>${esc(ONW.roles.getInfo(ar).name)}</strong>）の能力を使えます。上のテーブルから、${how}、「能力を使う」を押してください。<br>押すとその場で結果が分かります（${late ? "議論中に" : "朝の間に"}1回だけ）。</p>
        <p class="night-step__hint">選択中: <strong>${chosen.length ? chosen.join("、") : "まだ選んでいません"}</strong></p>
        <div class="btn-row" style="justify-content:center;"><button class="btn" ${ready ? "" : "disabled"} onclick="ONW.net.morningUse()">能力を使う</button></div>`);
    }
    return chain;
  };

  /** 結果の文章の出し待ち: カードがめくれ終わるまで「あなたは〇〇になりました」などの文章を出さない。
   *  g.logHold = 文章を出してよい時刻(ms)。ui.holdLogs で延ばし、時刻が来たら自動で再描画する（観戦者は演出を見ないので待たない）。 */
  ui.logsHeld = function (g) { return !!g && !g.isSpectator && Date.now() < (g.logHold || 0); };
  ui.holdLogs = function (g, ms) {
    if (!g || g.isSpectator) return;
    const until = Math.max(Date.now() + ms, g.logHold || 0);   // すでにもっと長い待ちがあればそちらを優先
    g.logHold = until;
    clearTimeout(ui._holdT);
    ui._holdT = setTimeout(() => { const cur = ONW.game; if (cur && Date.now() >= (cur.logHold || 0) - 30) { cur.logHold = 0; ui.render(cur); } }, until - Date.now() + 40);
  };
  ui.releaseLogs = function (g) { if (!g) return; g.logHold = 0; clearTimeout(ui._holdT); };

  ui.renderOnlineMorning = function renderOnlineMorning(game) {
    const held = ui.logsHeld(game);   // カードがめくれ終わるまで、結果の文章は出さない
    const logs = (held ? [] : game.nightLogs || []).map((t) => `<p class="night-step__hint"><strong>${esc(t)}</strong></p>`).join("");
    // 墓荒らしが交換した後の役職の能力（朝に選んで、その場で結果が分かる）
    const ar = game.morningChain, chain = ui.chainBlock(game, false);
    return `
      <section class="panel night-step">
        <h2>朝になりました</h2>
        <p class="lede">夜の結果</p>
        ${held ? `<p class="night-step__hint">…</p>` : logs || `<p class="night-step__hint">あなたに夜の情報はありません。</p>`}
        ${chain}
        <p class="night-step__hint">${game.actWaitKind && !game.settling ? "全員が「行動完了」を押すと、次のフェーズへ進みます。" : ar && !game.morningChainDone && !game.settleShown ? "能力を使い終えると、昼の議論が始まります。" : "まもなく昼の議論が始まります。"}</p>
        ${ui.actDoneBlock(game)}
      </section>`;
  };

  /** 夜の情報はチャット欄とは別の枠に出す（高さは固定でチャットを押し下げない。開閉できる） */
  /** 「情報確認」: 夜や朝・昼に得た情報を、画面の上に重ねて表示する（下の画面は動かさない） */
  ui.infoBodyHtml = function () {
    const g = ONW.game, rawLogs = ui.logsHeld(g) ? [] : g.nightLogs || [];   // 演出中は文章を出さない
    const logs = (ONW.smoke && ONW.smoke.hiding(g)) ? rawLogs.filter((t) => !ONW.smoke.hiddenLog(t)) : rawLogs;   // 煙幕: 朝ログ hold の重複・酔い覚め文などで届いた通知文も情報確認に載せない（従者・女王・口封じ等。分類は smoke_madman.js）
    const role = g.myRole ? ONW.roles.getInfo(g.myRole) : null;
    // 全員に公開された情報: スターがいるときだけ誰か、パンが焼けたときだけ「パンが焼けました」を出す（いないとき・焼けていないときは何も出さない）
    const pubLines = [];
    const smkHide = !!(g.smokeOn && !g.isSpectator && !(g.hostSpec && ONW.net.isHost));   // 煙幕中（煙幕が見える人）: 基本情報(スター・人狼王・暴露・愉快犯・麻婆豆腐・パン・混沌新聞)は情報確認にも載せない。観戦者・観戦中のホストは煙幕自体が出ないので今までどおり
    if (g.smokeOn) pubLines.push(`煙幕通知: ${(ONW.smoke && ONW.smoke.TEXT) || "煙幕の狂人に煙幕を投げられたため、変化公開以外の昼の通知や演出が見えなくなりました。"}`);   // 煙幕の狂人: 隠された通知は、ここ(情報確認)で確認できる
    if (!smkHide) {
    if ((g.starNames || []).length) pubLines.push(`スター: ${(g.starNames || []).map((n) => `<strong>${esc(n)}</strong>`).join("、")}`);
    if ((g.kingNames || []).length) pubLines.push(`人狼王: ${(g.kingNames || []).map((n) => `<strong>${esc(n)}</strong>`).join("、")}`);
    (g.exposeRows || []).forEach((r) => pubLines.push(`暴露通知: 暴露された人の最終役職は <strong>${esc(r.role)}</strong>${r.extras && r.extras.length ? `（${r.extras.map(esc).join("・")}）` : ""} です`));   // 暴露狂人: 誰かは載らない
    if (g.pranksterDone) pubLines.push("愉快な笑い声が聞こえました。");   // 愉快犯: 暴露のあと・麻婆豆腐の前
    if (g.mapoDone) pubLines.push("麻婆豆腐が完成しました");
    if (g.hiyayakkoDone) pubLines.push("冷奴が完成しました");
    if (g.breadN > 0) pubLines.push(g.breadN > 1 ? `パンが${g.breadN}個焼けました` : "パンが焼けました");
    }
    if (g.hokmaPubSec > 0) pubLines.push(`ホクマーが議論時間を${g.hokmaPubSec}秒進めました。`);   // ホクマー: 累計の短縮秒数を1件だけ（使うたびに秒数だけ伸びる。作者指示 2026-11-29）
    if (!smkHide) (g.luckyPubLines || []).forEach((t) => pubLines.push(esc(t)));   // 煙幕: ラッキーブロックの公開文も昼の通知として隠す   // ラッキーブロックの公開文（公開抽選で公開された分だけが、受け手ごとに届いて記録される。本人の「得た情報」には入れない。作者指示 2026-12-10）
    (g.deathNotes || []).forEach((t) => pubLines.push(esc(t)));   // 昼中の死亡の知らせ（呪殺・後追い・心中・王国滅亡・撃たれた）。チャットには出さない。妖狐か狐憑きか・執行か誤爆かは載せない
    const pub = pubLines.length ? `<hr class="info-sep"><div class="info-h">公開された情報</div>${pubLines.map((t) => `<p class="night-step__hint info-log">${t}</p>`).join("")}` : "";
    // 新聞配達員の新聞: 変化公開のあとに出た紙を、いつでも見返せる（動きがなかったときもそのまま載る）
    const news = !smkHide && Array.isArray(g.newsLines)
      ? `<div class="info-news"><div class="info-news__title">混沌新聞</div>${g.newsLines.length ? `<p class="info-news__head">昨夜、動きのあった役職</p>${g.newsLines.map((t) => `<p class="info-news__item">${esc(t)}</p>`).join("")}` : `<p class="info-news__head">昨夜、目立った能力行使はなかったようです。</p>`}</div>`
      : "";
    const amnHeld = g.myRole === "amnesia" && ui.logsHeld(g);   // 記憶喪失: 夜のめくれが終わるまでは、情報確認でも正体を出さない
    const chemBox = !amnHeld && Array.isArray(g.myChem) && g.myChem.length > 1 ? `<div class="info-rolebox"><p class="night-step__hint">配られた役職: ${g.myChem.map((c, i) => { const ci = ONW.roles.getInfo(c.role) || {}; const nm = c.role === "amnesia" || c.role === "drunk" ? "？？？" : (ONW.chemical ? ONW.chemical.shortName(c.role) : ci.name || c.role); return `${i + 1}枚目 <span class="rs-chip rs-chip--${ci.team || "third"}">${esc(nm)}</span> <span class="t-${ci.team || "third"}">${esc(teamLabel(ci.team || "third"))}</span>`; }).join(" ＆ ")}${ONW.chemical ? ONW.chemical.tagForRoles(g.myChem.map((c) => c.from || c.role)) : "(+ケミカル)"}${g.myChem.every((c) => c.role === "amnesia") ? "（記憶喪失。2枚とも自分の役職は分かりません）" : g.myChem.every((c) => c.role === "drunk") ? "（酔っ払い。酔いが覚めるまで2枚とも分かりません）" : ""}</p></div>` : null;
    return `${chemBox || (!amnHeld && role ? `<div class="info-rolebox"><p class="night-step__hint">配られた役職: <span class="rs-chip rs-chip--${role.team || "third"}">${esc(g.myRole === "amnesia" ? "？？？" : role.name)}</span>${g.myRole === "amnesia" ? "（記憶喪失。自分の役職は分かりません）" : ""}${g.myRole === "drunk" ? (g.soberRole ? `（酔いが覚めたあとの役職: <strong>${esc(ONW.roles.getInfo(g.soberRole).name)}</strong>）` : "（酔いが覚めるまで自分の役職は分かりません）") : ""}</p></div>` : "")}
        <div class="info-h">得た情報</div>
        ${logs.length ? logs.map((t) => `<p class="night-step__hint info-log">${esc(t)}</p>`).join("") : `<p class="night-step__hint">まだ得た情報はありません。</p>`}
        ${pub}
        ${news ? `<hr class="info-sep">${news}` : ""}`;
  };
  /** 情報確認を開いたまま内容が増えたとき（死亡の知らせなど）、枠はそのままで中身だけ入れ替える */
  ui.refreshInfo = function () {
    const b = document.getElementById("info-body");
    if (b) b.innerHTML = ui.infoBodyHtml();
  };
  /** 部屋コードのコピー: ロビーの部屋コードは「＊＊＊＊」と伏せ字にして、その右の「コピー」ボタンだけでクリップボードに入れる（配信などで見えないように）。
   *  押したボタンの文字が一瞬「コピーしました」に変わる（再描画で戻っても問題なし）。navigator.clipboard が使えないときは execCommand("copy") で試す */
  ui.copyRoomCode = function (btn) {
    const code = String((ONW.net && ONW.net.code) || ""), label = "コピー";
    const done = (ok) => {
      if (!btn) return;
      btn.textContent = ok ? "コピーしました" : "コピーできませんでした";
      clearTimeout(btn._rcT); btn._rcT = setTimeout(() => { if (btn.isConnected) btn.textContent = label; }, 1800);
    };
    if (!code) return done(false);
    const legacy = () => {
      try {
        const ta = document.createElement("textarea");
        ta.value = code; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;";
        document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, code.length);
        const ok = document.execCommand && document.execCommand("copy");
        ta.remove(); return !!ok;
      } catch (e) { return false; }
    };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(() => done(true), () => done(legacy()));
      else done(legacy());
    } catch (e) { done(legacy()); }
  };
  ui.openInfo = function () {
    if (document.getElementById("info-overlay")) return;
    if (ONW.roleBook) ONW.roleBook.close();   // 役職確認(📖)と情報確認は、同じ場所に出るので同時には開かない（スマホで重ならないように）
    const wrap = document.createElement("div");
    wrap.id = "info-overlay";
    wrap.className = "info-overlay";
    wrap.onclick = (e) => { if (e.target === wrap) ui.closeInfo(); };
    wrap.innerHTML = `<div class="info-card">
      <div class="info-head"><span>情報確認</span><span class="info-head-btns">${(ONW.game.boardView || []).length || (ONW.game.players || []).length ? `<button class="btn" onclick="ONW.ui.openCoDetail()">CO状況</button>` : ""}<button class="btn" onclick="ONW.ui.closeInfo()">閉じる</button></span></div>
      <div class="info-body" id="info-body">${ui.infoBodyHtml()}</div></div>`;
    document.body.appendChild(wrap);
    document.body.classList.add("info-open");   // スマホ: 情報確認は上側に出し、下側の CO ボタンはそのまま押せる
    ui._infoLocked = ui.isPc() && !document.getElementById("chat-overlay");   // スマホは画面を固定しない（下の CO ボタン・CO パネルを操作できるように）
    if (ui._infoLocked) ui.lockPage(true);   // 開いている間、ページ本体は動かさない
  };
  ui.closeInfo = function () {
    const w = document.getElementById("info-overlay");
    if (!w) return;
    w.remove();
    document.body.classList.remove("info-open");
    if (ui._infoLocked && !document.getElementById("chat-overlay")) ui.lockPage(false);
    ui._infoLocked = false;
  };

  ui.toggleNightInfo = function (btn) {
    const g = ONW.game, body = document.getElementById("night-info-body");
    g.nightInfoClosed = !g.nightInfoClosed;
    if (body) body.style.display = g.nightInfoClosed ? "none" : "";
    if (btn) btn.textContent = g.nightInfoClosed ? "▸ 夜の情報を開く" : "▾ 夜の情報を閉じる";
  };
  ui.renderOnlineDay = function renderOnlineDay(game) {
    // 酔いが覚めた人: 最終的な役職と、受け取った情報（能力があれば、ここから1回使える）
    // ケミカルの朝連鎖など酔い覚めでない連鎖も操作欄を出す
    const sober = (game.soberRole || game.morningChain) && !game.isDead && !game.isSpectator ? `
        <div class="sober-box">
        ${ui.chainBlock(game, true)}</div>` : "";   // 結果・使用済み・最終的な役職の案内は出さない（情報確認に載る）。能力を選んでいる間の操作欄だけ出す
    return `
      <section class="panel">
        <h2>議論タイム</h2>
        <p class="lede">${game.isDead ? "あなたは死亡しました。発言は霊界チャットになり、死亡者と観戦者にだけ届きます。" : "誰が人狼か話し合いましょう。"}</p>
        ${sober}
        ${game.chemDayPick && game.chemDayPick.filter((c) => c.usable).length >= 2 ? `<div class="chem-switch">${game.chemDayPick.filter((c) => c.usable).map((c) => `<button onclick="ONW.ui.chemDayPick('${c.slot}')">${esc(c.label || ONW.roles.getInfo(c.role).name + "の昼能力")}</button>`).join("")}<button onclick="ONW.ui.chemDayPick(null)">キャンセル</button></div>` : ""}
        ${ui.dictBlock(game)}
        ${ui.exchBlock(game)}
        ${ui.libraBlock(game)}
        ${ui.predBlock(game)}
        ${ui.sheriffBlock(game)}
        ${ui.blackFoxBlock(game)}
        ${ui.thiefBlock(game)}
        ${ui.fairyBlock(game)}
        ${ui.ratBlock(game)}
        ${ui.yomiBlock(game)}
        ${ui.icarusBlock(game)}
        ${ui.goranshinBlock(game)}
        ${ui.sheepBlock(game)}
        ${ui.mediumBlock(game)}
        ${ui.counselBlock(game)}
        ${ui.renBlock(game)}
        ${ui.psyBlock(game)}
        ${ui.hokmaBlock(game)}
        ${ui.agentBlock(game)}
        ${ui.wagererBlock(game)}
        ${ui.rejobBlock(game)}
        ${ui.mindBlock(game)}
        ${game.abilityMsg ? `<p class="night-step__hint"><strong>${esc(game.abilityMsg)}</strong></p>` : ""}
        ${(ui.logsHeld(game) ? [] : (game.dayLines || []).filter((t) => !(ONW.smoke && ONW.smoke.hiding(game) && ONW.smoke.hiddenLog(t)))).map((t) => `<p class="night-step__hint"><strong>${esc(t)}</strong></p>`).join("")}
        ${ui.chatTabs(game)}
        <div id="chat-log" class="chat-log" onclick="ONW.ui.openChat()"></div>
        ${game.isDead ? ui.ghostInput(game) : `${ui.tpToggle(game)}<div class="chat-input${ui.tpActive(game) || ui.whisperActive(game) ? " tp-on" : ""}">
          <input id="chat-in" class="onw-input" maxlength="300" ${game.muzzled && !game.tpMode && !game.whisperMode ? `disabled placeholder="🤐 あなたは口封じされています"` : `${ui.whisperActive(game) ? ` placeholder="囁きで送信（見える人にだけ匿名で届きます）"` : ui.tpActive(game) ? ` placeholder="${esc(ui.tpPlaceholder(game))}"` : ""}`} onkeydown="ONW.co.chatEnter(event)">
          <button class="btn" onclick="ONW.co.sendChat()"${game.muzzled && !game.tpMode && !game.whisperMode ? " disabled" : ""}>送信</button>
        </div>`}
      </section>`;
  };

  /** 妖狐投票の結果（得票数と追放された人）。妖狐投票のあとの本投票の画面にも残す */
  const foxVoteBlock = (game) => {
    const v = game.foxVoteView;
    if (!v || game.foxVoteOn) return "";
    const rows = (v.counts || []).length ? v.counts.map((c) => `${esc(c.name)} ${c.n}票`).join("、") : "得票なし";
    const out = (v.executed || []).length ? `追放: <strong>${v.executed.map((e) => esc(e.name) + (e.sub ? "（従者の身代わり）" : "")).join("、")}</strong>` : "妖狐は追放されませんでした";
    return `<div class="foxvote-box"><div class="foxvote-box__t">妖狐投票の結果</div><div>得票数: ${rows}</div><div>${out}</div></div>`;
  };
  ui.renderOnlineVote = function renderOnlineVote(game) {
    const fvb = foxVoteBlock(game);
    if (game.foxVoteWait && !game.strawPick) return `<section class="panel night-step"><p class="lede">妖狐投票の結果を発表しています…</p>${fvb}</section>`;
    const log = `${fvb}${ui.chatTabs(game)}<div id="chat-log" class="chat-log" onclick="ONW.ui.openChat()"></div>${game.isDead ? ui.ghostInput(game) : ""}`;
    const libraNote = game.foxVoteOn && game.libraFoxNote ? `<p class="libra-fox-note" role="note"><span class="libra-fox-note__mark" aria-hidden="true">⚖️</span><strong>※天秤は通常投票のみ効果を発揮します</strong></p>` : "";   // 天秤の制限が妖狐投票には効かないことは見落とされやすいので、金色の注意バナーで出す
    if (game.detWait) return `<section class="panel night-step"><p class="lede">結果を待っています…</p>${log}</section>`;   // 名探偵の推理中（全員同じ表示。誰が名探偵かは出さない）
    if (game.ghostWait) return `<section class="panel night-step"><p class="lede">結果を待っています…</p>${log}</section>`;   // 探偵の亡霊の推理中（全員同じ表示。誰が探偵の亡霊かは出さない）
    if (game.strawPick && game.strawKind === "bounty") return `<section class="panel"><h2>賞金稼ぎ</h2><p class="lede">あなたがめくれました。上のテーブルで、<strong>人狼だと思う相手のカード</strong>を押してください。自分以外の全員から選べます。</p><p class="night-step__hint">選んだ相手が人狼判定（人狼系・昇格した狂人）なら、賞金稼ぎの勝利です。選び終わるまでタイマーは止まっています。</p></section>`;
    if (game.strawPick && game.strawKind === "hunter") return `<section class="panel"><h2>ハンター</h2><p class="lede">あなたがめくれました。上のテーブルで、<strong>道連れにする相手のカード</strong>を押してください。</p><p class="night-step__hint">選び終わるまでタイマーは止まっています。</p></section>`;
    if (game.strawPick && game.strawKind === "assassin") return `<section class="panel"><h2>アサシン</h2><p class="lede">あなたがめくれました。上のテーブルで、<strong>暗殺する相手のカード</strong>を押してください。自分以外の全員から選べます。</p><p class="night-step__hint">選んだ相手がマーリンなら、人狼陣営の逆転勝利です。選び終わるまでタイマーは止まっています。</p></section>`;
    if (game.strawPick) return `<section class="panel"><h2>わら人形</h2><p class="lede">あなたがめくれました。上のテーブルで、<strong>道連れにする相手のカード</strong>を押してください。</p><p class="night-step__hint">選び終わるまでタイマーは止まっています。</p></section>`;
    if (game.strawWait) return `<section class="panel night-step"><p class="lede">結果を待っています…</p>${log}</section>`;   // 誰が選んでいるかは出さない
    if (game.dictDeclared) return `<section class="panel night-step"><p class="lede">独裁者が独裁を宣言しました。議論を打ち切って、結果を待っています…</p>${log}</section>`;
    if (game.dukeIds && !game.dukeIds.includes(ONW.net.myId())) return `<section class="panel night-step"><p class="lede">魔界公爵追放会議です。あなたは参加できません（生存者のみ）。結果を待っています…</p>${log}</section>`;
    if (game.cinderellaVotePicker && game.cinderellaVotePicker !== ONW.net.myId()) return `<section class="panel night-step"><h2>シンデレラ投票</h2><p class="lede">ガラスの靴を拾った人が、シンデレラを当てています。結果を待っています…</p>${log}</section>`;
    if (game.isDead && game.cinderellaVotePicker !== ONW.net.myId()) return `<section class="panel night-step"><p class="lede">${game.foxVoteOn ? "妖狐投票です。" : ""}あなたは死亡しているため、投票できません。結果を待っています…</p>${libraNote}${log}</section>`;   // 死亡中・投票固定中も、今が妖狐投票かどうかは分かるようにする（見出しのある通常画面だけだと、この2画面では妖狐投票中だと分からなかった）
    if (game.voted) return `<section class="panel night-step"><p class="lede">${game.foxVoteOn ? "妖狐投票です。" : ""}あなたの投票先は固定されています。結果を待っています…</p>${libraNote}${ui.actDoneBlock(game)}${log}</section>`;
    const sel = (game.others || []).find((p) => p.id === game.voteSel);
    return `
      <section class="panel">
        <h2>${game.cinderellaVotePicker ? "シンデレラ投票" : game.dukeIds ? "魔界公爵追放会議" : game.foxVoteOn ? "妖狐投票" : "投票"}</h2>
        <p class="lede">${game.cinderellaVotePicker ? `上のテーブルで、<strong>シンデレラだと思う人のカードを押して</strong>ください。当てるとシンデレラとあなたが追加で勝利します。` : `上のテーブルで、追放したい人の<strong>カードを押して</strong>ください。`}もう一度押すと未投票に戻ります。${game.actWaitKind ? "全員が「行動完了」を押した時に" : "タイマーが終わった時に"}、選んでいる人に投票されます。</p>
        ${game.dukeIds ? `<p class="night-step__hint">魔界公爵追放会議です。<strong>魔界公爵だと思う人</strong>のカードを押してください（生存者のみ・1人1票。妖狐投票で狐系を当てたキツネ狩りは2票です。自分にも投票できます。投票しなくてもかまいません）。最多得票の人が魔界公爵なら処刑され、そうでなければ魔界公爵の勝利です。</p>` : ""}${libraNote}
        <p class="night-step__hint vote-now">${sel ? `現在の投票先: <strong>${esc(nmv(sel.id, sel.name))}</strong>` : "現在: 未投票"}</p>
        ${ui.libraBlock(game)}
        ${ui.actDoneBlock(game)}
        ${log}
      </section>`;
  };

  // ---- 最終結果（マイクラ版の並び）----
  /** 最終結果の「チャットを見る」: 画面の上に重ねて表示（position:fixed なので結果画面はずれない）。保存ボタンはここを開いている間だけ出る */
  ui.closeResultChat = function () { const w = document.getElementById("rchat-overlay"); if (w) w.remove(); };
  /** 最終結果の「情報確認を見る」: CPUを含む全員ぶんの情報確認を、画面の上に重ねて表示する（結果画面はずれない） */
  ui.closeResultInfo = function () { const w = document.getElementById("rinfo-overlay"); if (w) w.remove(); };
  ui.resultInfoHtml = function (res) {
    const L = (t) => `<p class="night-step__hint">${t}</p>`;
    const tint = (t) => ONW.utils.tintHtml(esc(t), res);   // プレイヤー名はオレンジ・役職名は陣営の色
    const roleSpan = (key, short) => { const r = key ? ONW.roles.getInfo(key) : null; return r ? `<strong class="t-${r.team}">${esc(short && ONW.chemical ? ONW.chemical.shortName(key) : r.name)}</strong>` : ""; };
    const cards = (res.info || []).map((q) => {
      const chem = Array.isArray(q.chem) && q.chem.length > 1 ? q.chem : null;
      const chemSpan = (c) => c.role === "amnesia" || c.role === "drunk" ? "<strong>？？？</strong>" : roleSpan(c.role, true);
      const chemLine = (cs) => `${cs.map((c) => `${c.from ? `${roleSpan(c.from, true)} → ` : ""}${chemSpan(c)}`).join("＆")}(+ケミカル)`;
      const rInfo = q.role ? ONW.roles.getInfo(q.role) : null;   // 見出しの横に最終役職のチップ（陣営色）: 誰の・何の情報か一目で分かるように
      const headChips = chem ? chem.map((c) => { const ci = ONW.roles.getInfo(c.role) || {}; return `<span class="rs-chip rs-chip--${ci.team || "third"}">${esc(c.role === "amnesia" || c.role === "drunk" ? "？？？" : (ONW.chemical ? ONW.chemical.shortName(c.role) : ci.name || c.role))}</span>`; }).join("＆") + "(+ケミカル)" : rInfo ? `<span class="rs-chip rs-chip--${rInfo.team || "third"}">${esc(rInfo.name)}</span>` : "";
      const head = `<div class="rinfo-name">${ONW.utils.nameHtml(q.name, "rs-pl")}${q.cpu ? `<span class="rinfo-cpu">CPU</span>` : ""}${headChips}</div>`;
      const roleLine = chem
        ? L(`配られた役職: ${chemLine(chem)}${chem.every((c) => c.role === "drunk") ? (q.soberChem ? `（酔いが覚めたあとの役職: ${chemLine(q.soberChem)}）` : "（酔いが覚める前に試合が終わりました）") : chem.every((c) => c.role === "amnesia") ? "（記憶喪失）" : ""}`)
        : q.role
          ? L(`配られた役職: ${q.from ? `${roleSpan(q.from)} → ` : ""}${roleSpan(q.role)}${q.role === "drunk" ? (q.soberRole ? `（酔いが覚めたあとの役職: ${roleSpan(q.soberRole)}）` : "（酔いが覚める前に試合が終わりました）") : ""}`)
          : L(`<span class="rs-dim">役職の記録がありません。</span>`);
      const logs = (q.logs || []).length ? q.logs.map((t) => `<p class="night-step__hint rinfo-log">${tint(t)}</p>`).join("") : L(`<span class="rs-dim">得た情報はありませんでした。</span>`);
      return `<div class="rinfo-card">${head}${roleLine}${logs}</div>`;
    }).join("");
    // 全員に公開された情報（試合中の「情報確認」の下半分と同じ内容）
    const pp = res.infoPub || {}, pub = [];
    const names = (a) => a.map((n) => `<strong class="rs-pl">${esc(n)}</strong>`).join("、");
    if (pp.smoke) pub.push(`煙幕通知: ${(ONW.smoke && ONW.smoke.TEXT) || "煙幕の狂人に煙幕を投げられたため、変化公開以外の昼の通知や演出が見えなくなりました。"}`);
    if ((pp.stars || []).length) pub.push(`スター: ${names(pp.stars)}`);
    if ((pp.kings || []).length) pub.push(`人狼王: ${names(pp.kings)}`);
    (pp.expose || []).forEach((r) => pub.push(`暴露通知: 暴露された人の最終役職は <strong>${esc(r.role)}</strong>${r.extras && r.extras.length ? `（${r.extras.map(esc).join("・")}）` : ""} です`));
    if (pp.prankster) pub.push("愉快な笑い声が聞こえました。");
    if (pp.mapo) pub.push("麻婆豆腐が完成しました");
    if (pp.hiyayakko) pub.push("冷奴が完成しました");
    if (pp.bread > 0) pub.push(pp.bread > 1 ? `パンが${pp.bread}個焼けました` : "パンが焼けました");
    if (pp.hokma > 0) pub.push(`ホクマーが議論時間を${pp.hokma}秒進めました。`);
    (pp.lucky || []).forEach((t) => pub.push(tint(t)));   // ラッキーブロックの公開文（試合中に公開された分。リザルトでは全員ぶんを公開側にまとめる）
    (pp.deaths || []).forEach((t) => pub.push(tint(t)));
    if ((pp.duke || []).length) { pub.push("<strong>魔界公爵追放会議</strong>"); pp.duke.forEach((t) => pub.push(tint(t))); }   // 魔界公爵追放会議の結果（全員に公開）
    const pubHtml = pub.length ? `<div class="rinfo-card"><div class="rinfo-name">公開された情報</div>${pub.map((t) => `<p class="night-step__hint rinfo-log">${t}</p>`).join("")}</div>` : "";
    const news = Array.isArray(pp.news)
      ? `<div class="info-news"><div class="info-news__title">混沌新聞</div>${pp.news.length ? `<p class="info-news__head">昨夜、動きのあった役職</p>${pp.news.map((t) => `<p class="info-news__item">${esc(t)}</p>`).join("")}` : `<p class="info-news__head">昨夜、目立った能力行使はなかったようです。</p>`}</div>`
      : "";
    return `${cards}${pubHtml}${news}`;
  };
  ui.openResultInfo = function () {
    const g = ONW.game, res = g && g.result;
    if (!res || !(res.info || []).length || document.getElementById("rinfo-overlay")) return;
    const wrap = document.createElement("div");
    wrap.id = "rinfo-overlay";
    wrap.onclick = (e) => { if (e.target === wrap) ui.closeResultInfo(); };
    wrap.innerHTML = `<div class="rinfo-box" role="dialog" aria-modal="true">
      <div class="rchat-head"><span>情報確認（全員）</span><span class="rchat-btns"><button class="btn" onclick="ONW.png.saveInfo(ONW.game.result)">PNGで保存</button><button class="btn" onclick="ONW.ui.closeResultInfo()">閉じる</button></span></div>
      <div class="rinfo-body">${ui.resultInfoHtml(res)}</div></div>`;
    document.body.appendChild(wrap);
  };
  /** 議論と霊界チャットを発言の時刻順に1本へまとめる（霊界の発言には ghost: true が付く） */
  const mergedChat = (g) => {
    const a = (g.chatLog || []).map((c, n) => ({ ...c, _o: n })), b = (g.ghostLog || []).map((c, n) => ({ ...c, ghost: true, _o: n }));
    return [...a, ...b].sort((x, y) => ((x.at || 0) - (y.at || 0)) || (x.ghost ? 1 : 0) - (y.ghost ? 1 : 0) || x._o - y._o);
  };
  ui.openResultChat = function () {
    // 結果の「チャットを見る」はワンクリック／ワンタップで開く（作者訂正 2026-12-14）
    // 結果画面では、霊界チャットも含めて全員が読める。場所は分けず、発言順に並べる（霊界の発言は 👻 付き）
    ui.openChatOverlay(mergedChat(ONW.game), "ONW.ui.saveResultChat()");
  };
  /** 保存した試合（お気に入り・直近の戦い）のチャット。昼チャットだけが保存されている */
  ui.openReplayChat = function (chat, res) {
    ui._replayChat = { chat: chat || [], res: res || null };
    ui.openChatOverlay(chat || [], "ONW.ui.saveReplayChat()");
  };
  ui.saveReplayChat = function () {
    const r = ui._replayChat || {};
    ONW.png.saveChat(r.chat || [], r.res || null);
  };
  ui.openChatOverlay = function (chat, saveCall) {
    if (document.getElementById("rchat-overlay")) return;
    const names = ONW.utils.playerNames();
    const lines = (chat || []).map((c) => c.ghost
      ? `<div class="chat-line chat-ghost"><span class="chat-ghost__tag">👻</span><strong class="rs-pl rs-me">${esc(c.name)}</strong>: ${esc(c.text)}</div>`
      : c.kind === "death" ? `<div class="chat-line chat-death">${esc(c.text)}</div>`
      : c.kind === "sys" ? `<div class="chat-line chat-sys">${esc(c.text)}</div>`
      : c.kind === "co" ? `<div class="chat-line chat-co">${ONW.utils.tintCo(c.text, names, true)}</div>`
      : `<div class="chat-line"><strong class="rs-pl rs-me">${esc(c.name)}</strong>: ${esc(c.text)}</div>`).join("");
    const wrap = document.createElement("div");
    wrap.id = "rchat-overlay";
    wrap.innerHTML = `<div class="rchat-box" role="dialog" aria-modal="true">
      <div class="rchat-head"><span>試合のチャット</span><span class="rchat-btns"><button class="btn" onclick="${saveCall}">PNGで保存</button><button class="btn" onclick="ONW.ui.closeResultChat()">閉じる</button></span></div>
      <div class="chat-log result-chat rchat-log">${lines || '<div class="chat-line chat-empty">まだ発言はありません。</div>'}</div></div>`;
    document.body.appendChild(wrap);
    const log = wrap.querySelector(".rchat-log"); if (log) log.scrollTop = log.scrollHeight;
  };
  /** チャット履歴をPNG画像で保存する（以前はtxt）。色は画面のチャットと同じ */
  ui.saveResultChat = function () {
    const g = ONW.game;
    ONW.png.saveChat(mergedChat(g), g.result);
  };
  /** ルームに戻ったあとでも、最後の試合の最終結果を見直せる（ロビーの「前回の結果を見る」）。ロビーにいる間だけ有効 */
  ui.hasLastResult = (game) => !!(game && game.result && game.result.history);
  ui.isResultReview = (game) => !!(game && game.phase === ONW.PHASE.LOBBY && game.viewResult && ui.hasLastResult(game));
  ui.openResultReview = function () { const g = ONW.game; if (!ui.hasLastResult(g)) return; g.viewResult = true; window.scrollTo(0, 0); ui.render(g); };
  ui.closeResultReview = function () { const g = ONW.game; g.viewResult = false; ui.closeResultChat(); ui.closeResultInfo(); ui.render(g); };
  ui.renderResultReview = function renderResultReview(game) { return ui.renderOnlineResult(game, true); };
  /** 最終結果のシート（投票結果・勝敗・役職履歴・夜行動結果・昼行動結果・役職情報）。opts.preview: デバッグの「結果確認」用（投票結果・「〇〇勝利」〜勝者/敗者・チャットの欄は出さない） */
  ui.resultSheetHtml = function resultSheetHtml(game, res, opts) {
    opts = opts || {};
    const L = (h) => `<div class="rs-line">${h}</div>`;
    const LH = (h) => `<div class="rs-line rs-hist">${h}</div>`;   // 役職履歴・墓地: 同じ人の行は途中で改行しない（はみ出すときは行ごと横にスクロール）
    const H = (t) => `<div class="rs-head">${t}</div>`;
    const sep = `<hr class="rs-sep">`;
    // 役職名の裏に薄い陣営色の背景を敷く（作者指示 2026-12-13）: 重複が役についている札（仮面・思い込み・シャッフラー等）は
    // 背景が役職名から途切れず続き、プレイヤーについている重複札（酔っ払い・恋人・記憶喪失・ケミカル・クライアント・キープ・ペア）は
    // 背景が途切れて、重複の色の背景になる。同じ背景が続く部分は1つの span にまとめる
    const DUP_TAGS = { drunk: 1, love: 1, amnesia: 1, chemical: 1, client: 1, keep: 1, thread: 1 };   // キープ・ペアもプレイヤーにつく（作者訂正 2026-12-13）
    const THIRD_TAGS = { shuffler: 1, reverse: 1 };   // シャッフラー・反転は第三陣営なので、その札の背景は第三陣営の色（作者指摘 2026-12-13）
    const seg = (s) => {
      const parts = [];   // {bg: 背景の種類, html}
      const rolePart = (team, html) => parts.push({ bg: `rs-rolebg rs-rolebg--${team}`, html });
      // (+シャッフラー)・(+反転) が付いた段階は、役職名の背景も第三陣営の色だけにする（元の役の陣営色背景は付けない。作者指摘 2026-12-13）
      const thirdSeg = (s.tags || []).some((t) => THIRD_TAGS[t.k]);
      const mainTeam = thirdSeg ? "third" : s.team;
      const chemTeam = thirdSeg ? "third" : (s.chem && s.chem.team);
      // 札は付いている役のすぐ後ろに置く（作者指摘 2026-12-13: 魔法少女(+村人)＆双子。双子の後ろに (+村人) を置くと双子に付いて見える）。
      // 役につく札（仮面・思い込み・魔法少女の (+村人)・シャッフラー等）は優先カードの直後、もう1枚の札はもう1枚の直後、
      // プレイヤーにつく札（酔っ払い・恋人・記憶喪失・ケミカル・クライアント・キープ・ペア・反転）は2枚の後ろに並べる
      const isPlayerTag = (t) => DUP_TAGS[t.k] || t.k === "reverse" || t.k === "copylist";   // 反転は「人」につく（背景は第三陣営の色のまま）
      const cardTags = (s.tags || []).filter((t) => !isPlayerTag(t));
      const playerTags = [...(s.tags || [])].filter(isPlayerTag).sort((a, b) => (DUP_TAGS[a.k] ? 1 : 0) - (DUP_TAGS[b.k] ? 1 : 0));
      rolePart(mainTeam, `<span class="t-${s.team}">${esc(s.name)}</span>`);
      if (s.hack) rolePart(mainTeam, `<span class="rs-tag-${s.hack.k}">${esc(s.hack.t)}</span>`);
      if (s.sfx) rolePart(mainTeam, `<span class="t-wolf">${esc(s.sfx)}</span>`);   // 昇格した狂人の (+人狼) も、そのカードの直後
      cardTags.forEach((t) => rolePart(THIRD_TAGS[t.k] ? "third" : mainTeam, `<span class="rs-tag-${t.k}">${esc(t.t)}</span>`));   // (+三つ子) 等も重複役ではないので、役職名の背景がそのまま続く（作者指摘 2026-12-13）
      if (s.chem) {
        parts.push({ bg: "", html: `<span class="rs-dim">＆</span>` });
        rolePart(chemTeam, `<span class="t-${s.chem.team}">${esc(s.chem.name)}</span>`);
        if (s.chem.hack) rolePart(chemTeam, `<span class="rs-tag-${s.chem.hack.k}">${esc(s.chem.hack.t)}</span>`);
        (s.chem.tags || []).forEach((t) => rolePart(THIRD_TAGS[t.k] ? "third" : chemTeam, `<span class="rs-tag-${t.k}">${esc(t.t)}</span>`));
      }
      playerTags.forEach((t) => {
        if (DUP_TAGS[t.k]) parts.push({ bg: `rs-dupbg rs-dupbg--${t.k}`, html: `<span class="rs-tag-${t.k}">${esc(t.t)}</span>` });
        else rolePart("third", `<span class="rs-tag-${t.k}">${esc(t.t)}</span>`);   // 反転の札は第三陣営の色の背景
      });
      const out = [];
      parts.forEach((p) => {
        const last = out[out.length - 1];
        if (last && p.bg && last.bg === p.bg) last.html += p.html;
        else out.push({ ...p });
      });
      return out.map((p) => p.bg ? `<span class="${p.bg}">${p.html}</span>` : p.html).join("");
    };
    const chain = (segs) => segs.map(seg).join(' <span class="rs-dim">→</span> ');
    const winTeam = res.abandoned ? "none" : res.title.startsWith("村人") ? "village" : res.title.startsWith("人狼") ? "wolf" : "third";
    const none = (t) => L(`<span class="rs-dim">${t}</span>`);
    const chainRows = ONW.chainRows(res);
    const chainSec = chainRows.length ? `${sep}${H("道連れ・後追い")}${chainRows.map((r) => r.k === "sub" ? L(`<span class="rs-info">${r.major ? "少佐" : "従者"}:</span> ${esc(r.name)} が ${esc(r.master)} の身代わりになりました。`) : r.k === "msub" ? L(`<span class="rs-info">娘ちゃん:</span> ${esc(r.name)} が ${esc(r.master)} の身代わりになりました。`) : r.k === "chainSub" ? L(`<span class="rs-info">従者:</span> ${esc(r.name)} が ${esc(r.master)} の道連れの身代わりになりました。`) : L(`${r.by ? `${esc(r.by)} <span class="rs-dim">→</span> ` : ""}${esc(r.name)} <span class="rs-dead">${r.label}</span>`)).join("")}` : "";
    return `
      <section class="panel result-sheet">
        ${opts.preview ? "" : `${res.foxVote ? `${H("妖狐投票結果")}
        ${res.foxVote.votes.map((v) => L(`${esc(v.from)} <span class="rs-dim">→</span> ${v.x ? `<span class="rs-dead">投票無効</span>` : v.to ? `<span class="rs-vote">${esc(v.to)}</span><span class="${v.w === 0 ? "rs-dead" : "rs-dim"}">${ONW.vote.wLabel(v.w)}</span>` : `<span class="rs-dim">未投票</span>`}`)).join("")}
        ${sep}${H("妖狐投票 得票数")}
        ${res.foxVote.counts.length ? res.foxVote.counts.map((c) => L(`${esc(c.name)} <span class="rs-dim">:</span> <span class="rs-vote">${c.c}票</span>`)).join("") : none("得票はありません。")}
        ${L(res.foxVote.executed.length ? `<span class="rs-dead">妖狐投票で追放:</span> ${res.foxVote.executed.map((e) => esc(e.name) + (e.sub ? '<span class="rs-dim">(従者の身代わり)</span>' : "")).join("、")}` : `<span class="rs-dim">妖狐投票では妖狐は追放されませんでした。</span>`)}
        ${sep}` : ""}
        ${res.dictator ? `${H(res.dictator.coup ? "クーデター" : "独裁処刑")}
        ${L(`${esc(res.dictator.by)} <span class="rs-dim">→</span> <span class="rs-vote">${esc(res.dictator.chosen || res.dictator.target)}</span> <span class="rs-dim">（議論を打ち切り、投票は行いませんでした）</span>`)}${res.dictator.coup ? L(`<span class="rs-dim">反逆の狂人</span> ${(res.dictator.rebels || []).map(esc).join("、")} <span class="rs-dim">がいたため独裁が反転し、</span><span class="rs-vote">${esc(res.dictator.by)}</span> <span class="rs-dim">が処刑されました</span>`) : ""}` : `${H("投票結果")}
        ${res.votes.map((v) => L(`${esc(v.from)} <span class="rs-dim">→</span> ${v.x ? `<span class="rs-dead">投票無効</span>` : v.to ? `${v.sw ? `<span class="rs-dim">${esc(v.to)}${ONW.vote.wLabel(v.w)}</span> <span class="rs-info" title="交換者で票が移動">⇒</span> ` : ""}<span class="rs-vote">${esc(v.sw || v.to)}</span><span class="${v.w === 0 ? "rs-dead" : "rs-dim"}">${ONW.vote.wLabel(v.w)}</span>` : `<span class="rs-dim">未投票</span>`}`)).join("")}
        ${sep}${H("得票数")}
        ${res.counts.length ? res.counts.map((c) => L(`${esc(c.name)} <span class="rs-dim">:</span> <span class="rs-vote">${c.c}票</span>`)).join("") : none("得票はありません。")}`}`}
        ${/* 【道連れ・後追い】投票結果のすぐ下（本家と同じ）。従者の身代わり・道連れ・心中・後追いなど、連鎖で起きたことを順に並べる。何も無ければ欄ごと出さない */ ""}
        ${chainSec}
        ${res.duke ? `${sep}${H("魔界公爵追放会議")}${ONW.demonDuke.lines(res.duke).map((t) => L(ONW.utils.tintHtml(esc(t), res))).join("")}` : ""}
        ${opts.preview ? "" : sep}
        ${opts.preview ? "" : `<div class="rs-win t-${winTeam}">${esc(res.title)}</div>
        ${res.abandoned ? none("ホストが廃村にしました。勝者も敗者もいません。") : `${L(`<span class="rs-info">勝利陣営:</span> ${esc(res.teams.join("＆") || "なし")}`)}
        ${L(`<span class="rs-good">勝者:</span> ${res.winners.map((n) => ((res.extraWin || []).some((x) => x.name === n) ? `<span class="rs-extra-name">${esc(n)}</span>` : `<span class="rs-wname">${esc(n)}</span>`)).join("、") || "なし"}`)}
        ${L(`<span class="rs-dead">敗者:</span> ${res.losers.map((n) => `<span class="rs-lname">${esc(n)}</span>`).join("、") || "なし"}`)}`}`}
        ${sep}${H("役職履歴")}
        <div class="rs-hist-box">${res.history.map((h) => LH(`${esc(h.name)} ${chain(h.segs)} ${h.statusParts ? `<span class="rs-dead">${esc(h.statusParts.death)}</span> <span class="rs-dim">→</span> <span class="rs-alive">${esc(h.statusParts.revive)}</span>${h.statusParts.tail ? `<span class="rs-dead">${esc(h.statusParts.tail)}</span>` : ""}` : `<span class="${h.dead || h.day ? "rs-dead" : "rs-alive"}">${h.status}</span>`}`)).join("")}</div>
        ${sep}
        <div class="rs-hist-box">${res.grave.map((c) => LH(`<span class="rs-gv">${c.label}</span> ${chain(c.segs)}`)).join("")}</div>
        ${res.missing && res.missing.length ? L(`<span class="rs-dim">欠け:</span> ${res.missing.map((m) => `<span class="t-${m.team}">${esc(m.name)}</span>`).join("、")}`) : none("欠け: なし")}
        ${sep}${H("夜行動結果")}
        ${res.nightLogs.length ? `<div class="rs-logbox">${ONW.utils.tintHtml(res.nightLogs.map((t) => L(esc(t))).join(""), res)}</div>` : none("夜行動ログはありません。")}
        ${/* 【昼行動結果】夜行動結果の下。昼能力（独裁者など）の結果はここに1行ずつ並べる */ ""}
        ${ONW.utils.tintHtml(res.dictator || (res.dayLogs || []).length ? `${sep}${H("昼行動結果")}<div class="rs-logbox">${res.dictator ? L(res.dictator.coup ? `独裁者 ${esc(res.dictator.by)} は ${esc(res.dictator.chosen || res.dictator.target)} を独裁処刑対象にしましたが、反逆の狂人 ${(res.dictator.rebels || []).map(esc).join("、")} のクーデターで、${esc(res.dictator.by)} が処刑されました。` : `独裁者 ${esc(res.dictator.by)} は ${esc(res.dictator.target)} を独裁処刑対象にしていました。`) : ""}${(res.dayLogs || []).map((t) => L(esc(t))).join("")}</div>` : "", res)}
        ${/* 【昇格情報】昼行動結果と役職情報の間。今後「姫君 → 女王」などの昇格を足すときも、ここ（昇格情報）に1行ずつ並べる */ ""}
        ${res.promoted.length ? `${sep}${H("昇格情報")}${L(`<span class="rs-dim">[狂人昇格] 今回は</span> ${res.promoted.map((n) => ONW.utils.nameHtml(n)).join("、")} <span class="rs-dim">が人狼判定になっていました。</span>`)}` : ""}
        ${/* 【役職情報】夜行動結果・昼行動結果・昇格情報の下。結果で分かる役職の情報（賞金稼ぎ・処刑人・従者・口封じの狂人）を1つの欄にまとめて1行ずつ並べる（本家は役職ごとに分かれているが、Web版は一括）。1行も無い試合は欄ごと出さない。役職を足すときもここへ */ ""}
        ${(() => {
          const groups = [   // 役職ごとの組（同じ役職で別の人の行は同じ組。組と組のあいだに薄い区切りを入れる）
            [...(res.bounty || []).map((x) => L(`<span class="rs-info">賞金稼ぎ:</span> ${esc(x.by)} は ${esc(x.target)} を人狼判定の人として選びました。${x.hit ? "人狼判定だったので成功です。" : "人狼判定ではなかったので失敗です。"}`))],
            [...(res.execs || []).map((x) => L(`<span class="rs-info">処刑人:</span> ${esc(x.exec)} のターゲットは ${esc(x.target)} でした。${x.win ? (x.late ? "ターゲットの賞金稼ぎが追放され、人狼判定を外したので処刑人の勝利です。" : "ターゲットが追放（処刑）されたので処刑人の勝利です。") : x.dead ? "ターゲットが追放以外で死亡したので処刑人は敗北です。" : "ターゲットは追放されませんでした。"}`))],
            [...((res.foxVote && res.foxVote.slides) || []).map((x) => L(`<span class="rs-info">ペンギン（妖狐投票）:</span> ${esc(x.by)} に投票した ${(x.voters || []).map(esc).join("・")} の${x.w}票は、${esc(x.to)} へ滑りました。`)),   // 妖狐投票でも票は滑る
            ...(res.slides || []).map((x) => L(`<span class="rs-info">ペンギン:</span> ${esc(x.by)} に投票した ${(x.voters || []).map(esc).join("・")} の${x.w}票は、${esc(x.to)} へ滑りました。`))],   // ペンギンは昼能力ではないので、昼行動結果ではなく役職情報に出す（滑らせた順。処理の順番はペンギン → 交換者 → 番犬）
            [...(res.watchdogs || []).map((x) => x.role === "dog_madman"
              ? L(`<span class="rs-info">犬の狂人:</span> ${esc(x.by)} の飼い主は ${esc(x.owner)} です。${x.bite ? `${esc(x.by)} が ${esc(x.owner)} を${x.simul ? "同時に" : ""}噛み殺しました。` : x.hang ? `${esc(x.owner)} は守られました。` : ""}${x.back ? `ネコカボチャに噛み返されました。` : ""}`)
              : L(`<span class="rs-info">番犬:</span> ${esc(x.by)} の飼い主は ${esc(x.owner)} です。${x.bite ? `${esc(x.by)} が ${esc(x.owner)} を${x.simul ? "同時に" : ""}噛み殺しました。` : x.votes ? `${esc(x.owner)} への ${x.votes}票は無効でした。` : ""}${x.back ? `ネコカボチャに噛み返されました。` : ""}`))],
            [...(res.sheriffs || []).filter((x) => x.info).map((x) => L(`<span class="rs-info">保安官:</span> ${esc(x.by)} が ${esc(x.target)} を撃った結果: ${esc(x.info)}`))],
            [...(res.blackFoxes || []).map((p) => L(`<span class="rs-info">黒狐:</span> ${esc(p)}`))],
            [...(res.proxyAgents || []).map((p) => L(`<span class="rs-info">エージェント:</span> ${esc(p)}`))],
            [...(res.kitsuneHunters || []).map((p) => L(`<span class="rs-info">キツネ狩り:</span> ${esc(p)}`))],
            [...(res.vanities || []).filter((x) => x.info).map((x) => L(`<span class="rs-info">ヴァニティ:</span> ${esc(x.by)} が ${esc(x.target)} を撃った結果: ${esc(x.info)}`))],
            [...(res.beggars || []).filter((x) => x.info).map((x) => L(`<span class="rs-info">乞食:</span> ${esc(x.info)}`))],
            [...(res.curseKills || []).map((x) => L(`<span class="rs-info">呪術の人狼:</span> ${esc(x.by)} は ${esc(x.target)} を呪殺しました。`))],
            [...(res.poisonKills || []).map((x) => L(`<span class="rs-info">蛇の狂人:</span> ${esc(x.by)} は ${esc(x.target)} を毒殺しました。`))],
            [...(res.personas || []).map((x) => L(`<span class="rs-info">ペルソナ:</span> ${esc(x.by)} は ${x.role ? `${esc(x.role)} の仮面を被っていました。` : "仮面を見つけられませんでした。"}`))],   // マイクラ版の「ペルソナ情報」（データだけ作って未表示だったのを修正。2026-11-29）
            [...(res.knightInfo || []).map((x) => L(`<span class="rs-info">${x.tb ? "存護" : "騎士"}:</span> ${esc(x.text)}`))],
            [...(res.prankster ? [L(`<span class="rs-info">愉快犯:</span> ${esc(res.prankster.name)} が適用されました。対象は ${esc(res.prankster.target)} です。`), L(`<span class="rs-info">[条件]</span> ${esc(res.prankster.label)}（${res.prankster.success ? "成立" : "不成立"}）`)] : []),
      ...((res.bomber && res.bomber.bombers) || []).map((x) => L(`<span class="rs-info">道化の爆弾魔:</span> ${esc(x.name)} が吊られて自爆しました。${x.names.length ? `${(x.loseNames || x.names).length ? `${(x.loseNames || x.names).map(esc).join("、")} が爆発して敗北しました。` : ""}${(x.keepNames || []).length ? `殉職者 ${x.keepNames.map(esc).join("、")} は爆発しても勝利条件を失いません。` : ""}` : "爆発する人はいませんでした。"}`))],
            [...(res.lawyers || []).map((p) => L(`<span class="rs-info">弁護士:</span> ${esc(p[0])} は ${esc(p[1])} を弁護していました。`)), ...(res.servants || []).map((p) => L(`<span class="rs-info">従者:</span> ${esc(p[0])} のご主人は ${esc(p[1])} です。`)), ...(res.matthiasPairs || []).map((p) => L(`<span class="rs-info">マティアス:</span> ${esc(p[0])} は ${esc(p[1])} を娘ちゃんにしていました。`)), ...(res.cheseds || []).map((p) => L(`<span class="rs-info">ケセド:</span> ${esc(p.by)} は ${esc(p.target)} を占い（${esc(p.result)}）、結果とコーヒーを ${esc(p.recipient)} に渡していました。`)), ...(res.agents || []).map((p) => L(`<span class="rs-info">代行者:</span> ${esc(p.text)}`)), ...(res.elfrindes || []).map((p) => L(`<span class="rs-info">エルフリンデ:</span> ${esc(p.text)}`)), ...(res.mercenaries || []).map((p) => L(`<span class="rs-info">傭兵:</span> ${esc(p.text)}`)), ...(res.bartenders || []).map((p) => L(`<span class="rs-info">バーテンダー:</span> ${esc(p.text)}`)), ...(res.threadSpinners || []).map((p) => L(`<span class="rs-info">糸紡ぎ:</span> ${esc(p.text)}`)), ...(res.ratMadmen || []).map((p) => L(`<span class="rs-info">鼠の狂人:</span> ${esc(p)}`)), ...(res.sheepMadmen || []).map((p) => L(`<span class="rs-info">羊の狂人:</span> ${esc(p)}`)), ...(res.boarMadmen || []).map((p) => L(`<span class="rs-info">猪の狂人:</span> ${esc(p)}`)), ...(res.lookouts || []).map((p) => L(`<span class="rs-info">見張り番:</span> ${esc(p)}`)), ...(res.hakamoris || []).map((p) => L(`<span class="rs-info">墓守:</span> ${esc(p)}`)), ...(res.oracles || []).map((p) => L(`<span class="rs-info">天啓者:</span> ${esc(p)}`)), ...(res.luckyBlocks || []).map((p) => L(`<span class="rs-info">ラッキーブロック:</span> ${esc(p)}`)), ...(res.kitsuneWolves || []).map((p) => L(`<span class="rs-info">狐狼:</span> ${esc(p)}`)), ...(res.kogitsuneFoxes || []).map((p) => L(`<span class="rs-info">妖狐:</span> ${esc(p)}`)), ...(res.hunters || []).map((p) => L(`<span class="rs-info">ハンター:</span> ${esc(p)}`)), ...(res.jesterGhosts || []).map((p) => L(`<span class="rs-info">道化の怨霊:</span> ${esc(p)}`)), ...(res.telepathists || []).map((p) => L(`<span class="rs-info">テレパシスト:</span> ${esc(p)}`)), ...(res.copylists || []).map((p) => L(`<span class="rs-info">コピリスト:</span> ${esc(p)}`)), ...(res.detectiveGhosts || []).map((p) => L(`<span class="rs-info">探偵の亡霊:</span> ${esc(p)}`)), ...(res.cinderellas || []).map((p) => L(`<span class="rs-info">シンデレラ:</span> ${esc(p)}`)), ...(res.blackBirds || []).map((p) => L(`<span class="rs-info">黒鳥の狂人:</span> ${esc(p)}`)), ...(res.crazyWolves || []).map((p) => L(`<span class="rs-info">狂った狼:</span> ${esc(p)}`)), ...(res.necromancers || []).map((p) => L(`<span class="rs-info">ネクロマンサー:</span> ${esc(p)}`)), ...(res.counselors || []).map((p) => L(`<span class="rs-info">カウンセラー:</span> ${esc(p)}`)), ...(res.psychologists || []).map((p) => L(`<span class="rs-info">心理士:</span> ${esc(p)}`)),
      ...(res.rens || []).map((p) => L(`<span class="rs-info">レン:</span> ${esc(p)}`)), ...(res.traps || []).map((p) => L(`<span class="rs-info">罠師:</span> ${esc(p)}`)), ...(res.patches || []).map((p) => L(`<span class="rs-info">パッチ:</span> ${esc(p)}`)), ...(res.agitators || []).map((p) => L(`<span class="rs-info">煽動者:</span> ${esc(p)}`)), ...(res.multiPersonas || []).map((p) => L(`<span class="rs-info">多重人格:</span> ${esc(p)}`)), ...(res.oddOnes || []).map((p) => L(`<span class="rs-info">奇数人:</span> ${esc(p)}`)), ...(res.evenOnes || []).map((p) => L(`<span class="rs-info">偶数人:</span> ${esc(p)}`)), ...(res.bellMikos || []).map((p) => L(`<span class="rs-info">鈴の巫女:</span> ${esc(p)}`)), ...(res.donuts || []).map((p) => L(`<span class="rs-info">ドーナツ屋:</span> ${esc(p)}`)), ...(res.hayatochiris || []).map((p) => L(`<span class="rs-info">早とちり:</span> ${esc(p)}`)), ...(res.screwGums || []).map((p) => L(`<span class="rs-info">スクリューガム:</span> ${esc(p)}`)), ...(res.rabbitMadmen || []).map((p) => L(`<span class="rs-info">兎の狂人:</span> ${esc(p.text)}`)), ...(res.dragonMadmen || []).map((p) => L(`<span class="rs-info">龍の狂人:</span> ${esc(p.text)}`)), ...(res.wagerers || []).map((p) => L(`<span class="rs-info">勝負師:</span> ${esc(p)}`)), ...(res.monkeyMadmen || []).map((p) => L(`<span class="rs-info">猿の狂人:</span> ${esc(p)}`)), ...(res.magicians || []).filter((x) => x.info).map((x) => L(`<span class="rs-info">魔法使い:</span> ${esc(x.info)}`)), ...(res.clones || []).map((p) => L(`<span class="rs-info">クローン:</span> ${esc(p.by)} は ${p.grave ? "墓地から引いたあと " : ""}${esc(p.role)}と思い込んでいました。`)), ...(res.nanokaLong || []).map((p) => L(`<span class="rs-info">長夜月:</span> ${esc(p.by)} は ${esc(p.target)} に長夜をつけていました。`)), ...(res.nanokaLove || []).map((p) => L(`<span class="rs-info">羅刹:</span> ${esc(p.by)} の愛する人は ${esc(p.target)} でした。`))],
            [...(res.muzzles || []).map((x) => L(`<span class="rs-info">口封じの狂人:</span> ${esc(x.by)} は ${esc(x.target)} を口封じしました。`)), ...(res.hacks || []).map((x) => L(`<span class="rs-info">銀狼:</span> ${esc(x.by)} は ${esc(x.target)} をハッキングしていました。${x.fake ? `（${esc(x.target)} は ${esc(x.fake)} と思い込んでいました${x.cut ? "が、黄泉に断ち切られました" : ""}）` : ""}`))],
            [...(res.mimics || []).map((x) => L(`<span class="rs-info">模倣の人狼:</span> ${esc(x.by)} は ${x.grave ? "墓地から引いたあと " : ""}${esc(x.role)} の能力を模倣していました。`)), ...(res.trails || []).map((x) => L(`<span class="rs-info">開拓者:</span> ${esc(x.by)} は ${esc(x.name)}の運命を歩んでいました。`))],   // 何を模倣したかは夜行動結果ではなく役職情報
            ...((res.detective && res.detective.boards) || []).map((b) => {   // 名探偵情報（マイクラ版 buildDetectiveResultLines と同じ。名探偵ごとに1組）
              const nmOf = (id) => ((res.detective.seats || []).find((q) => q.id === id) || {}).name || "?", rn = (r) => (ONW.roles.getInfo(r) || {}).name || r;
              return [L(`<span class="rs-info">名探偵:</span> ${esc(b.name)} は初期役職について`), ...b.cells.filter(Boolean).map((c) => L(`${esc(nmOf(c.id))} を ${esc(rn(c.guess))}`)), L(`と推測し、${b.success ? "成功" : "失敗"}していました。`)];
            }),
            ...((res.watcher || []).length ? [(res.watcher || []).flatMap((x) => [...(x.touched.length ? [L(`<span class="rs-info">静観者:</span> ${esc(x.name)} は ${x.touched.map(esc).join("、")} に能力を使われていました。`)] : []), ...(x.voted.length ? [L(`<span class="rs-info">静観者:</span> ${esc(x.name)} は ${x.voted.map(esc).join("、")} に投票を入れられていました。`)] : [])])] : []),   // 静観者情報（マイクラ版の静観者情報と同じ。静観者全員で1組。js/roles/neutral/watcher.js の view）
            ...((res.predictor || []).map((x) => [L(`<span class="rs-info">予想屋:</span> ${esc(x.name)} は${esc(x.text)}と予想していました。`)])),   // 予想屋情報（マイクラ版の予想屋情報と同じ。予想屋ごとに1組。js/roles/neutral/predictor.js の view）
          ];
          // 役職ごとに枠で囲み、先頭に役職名のチップ（陣営色）を付ける: どの役職の情報か一目で分かるように（行の中身・文言は今までどおり）。
          // 大きな組（弁護士〜羅刹など複数役職が1つの配列に入っているもの）は、行のラベルが変わるたびに小組へ分ける。ラベルの無い行（名探偵の続きなど）と役職名でないラベル（[条件]）は前の小組に続ける
          const teamOfName = {}; Object.keys(ONW.ROLE_INFO || {}).forEach((id) => { const inf = ONW.ROLE_INFO[id]; if (inf && inf.name && !teamOfName[inf.name]) teamOfName[inf.name] = inf.team; });
          const teamOfLab = (lab) => teamOfName[lab] || teamOfName[lab.replace(/（[^）]*）$/, "")];   // 「ペンギン（妖狐投票）」のような注記つきは注記を外して引く
          const splitRuns = (lines) => {
            const runs = []; let curLab = null;
            lines.forEach((ln) => {
              const m = ln.match(/<span class="rs-info">([^<]+):<\/span>/);
              const lab = m ? m[1] : "";
              if (!runs.length || (lab && teamOfLab(lab) && lab !== curLab)) { runs.push([ln]); curLab = lab || curLab; }
              else runs[runs.length - 1].push(ln);
            });
            return runs;
          };
          const groupHtml = (lines) => {
            const m = lines[0].match(/<span class="rs-info">([^<]+):<\/span>/);
            const lab = m ? m[1] : "";
            const team = teamOfLab(lab);
            const chip = lab ? `<div class="rs-group__head"><span class="rs-chip${team ? ` rs-chip--${team}` : ""}">${esc(lab)}</span></div>` : "";
            return `<div class="rs-group">${chip}${lines.join("")}</div>`;
          };
          const gs = groups.filter((x) => x.length).flatMap(splitRuns);
          return gs.length ? `${sep}${H("役職情報")}${ONW.utils.tintHtml(gs.map(groupHtml).join(""), res)}` : "";
        })()}
        ${/* 【シナジー情報】デバッグモードのときだけ。役職情報の下（役職情報が無い試合は、その上の欄＝昇格情報・昼行動結果…の下）。どの役職のシナジーで何が出たか / 出るはずなのに出せなかったものも載せる */ ""}
        ${(() => {
          if (!game.debugOn || !res.synergy || !res.synergy.length) return "";
          // 役職名（トリガー）→ 必要な役職を ✔(出ている) / ✘(出せなかった) で1行に。シナジーで足した役職は色つき、元から出ていたものは薄く
          const mark = (name, ok, added) => `<span class="${ok ? (added ? "rs-info" : "") : "rs-dead"}" style="margin-right:.9em;display:inline-block">${esc(name)}${ok ? "✔" : "✘"}</span>`;   // 区切りは余白（&nbsp; は tintHtml で文字に戻ってしまう）
          const blocks = res.synergy.map((r) => {
            const head = `<div class="rs-line" style="margin-top:.7em"><b>${esc(r.trigger)}</b></div>`;
            if (r.count) {
              const c = r.count, few = c.n <= 6, lab = c.label || c.anyOf.slice(0, 6).join("・");
              const what = `${lab}${few ? "のいずれか" : `${c.n}のうち`}`;
              const cond = c.min && c.max ? (c.min === c.max ? `${c.min}つ` : `${c.min}〜${c.max}`) : c.min ? (few && c.min === 1 ? "1つ" : `${c.min}以上`) : `${c.max}以下`;
              const addedRoles = (c.adds || []).map((x) => x.role);
              const rem = addedRoles.slice();
              const found = c.found.map((n) => { const i = rem.indexOf(n); if (i >= 0) rem.splice(i, 1); return mark(n, true, i >= 0); });
              const lack = c.state === "fail" ? ` <span class="rs-dead">✘ あと${c.min - c.have}</span>` : "";
              // 2026-11-07: 「＋〇〇」の行は、上の色つきの「〇〇✔」と同じ情報なので出さない（足した役職は ✔ の色で分かる）
              const capLines = (c.caps || []).map((x) => L(`<span class="rs-dead">－${esc(x.from)}</span>`)).join("");
              const none = !(c.adds || []).length && !(c.caps || []).length && c.state !== "fail" ? L(`<span class="rs-dim">（足した役職なし＝元から条件を満たしていた）</span>`) : "";
              return head + L(`<span class="rs-dim">${esc(what)}${esc(cond)}</span>`) + L(`${found.join("")}${lack}`) + capLines + none;
            }
            const line = r.items.map((it) => mark(`${it.role}${it.need > 1 ? `×${it.need}` : ""}`, it.state !== "fail", it.state === "added")).join("");
            return head + L(line);
          });
          return `${sep}${H("シナジー情報")}${ONW.utils.tintHtml(blocks.join(""), res)}`;
        })()}
        ${opts.preview ? "" : `${sep}${H("試合のチャット")}
<div class="btn-row">${!opts.replay && res.info && res.info.length ? `<button class="btn" onclick="ONW.ui.openResultInfo()">情報確認を見る</button>` : ""}<button class="btn" onclick="${opts.replay ? "ONW.profile.replayChat()" : "ONW.ui.openResultChat()"}">チャットを見る</button></div>`}
        ${opts.preview || opts.replay ? "" : (ONW.achievements ? ONW.achievements.resultSectionHtml(game) : "")}
      </section>`;
  };
  ui.renderOnlineResult = function renderOnlineResult(game, review) {
    const res = game.result;
    if (!review && game.resultStage !== "sheet" && ONW.stage && ONW.stage.hasTable(game)) {
      return `<section class="panel night-step res-intro"><div id="res-cap" class="res-cap">${game.resultCap || ""}</div>
        ${ONW.net && ONW.net.isHost ? `<div class="btn-row" style="justify-content:center;"><button class="btn" onclick="ONW.net.skipResult()">スキップ</button></div>` : ""}</section>`;   // 結果発表のスキップはホストだけ（作者指示 2026-12-18。ホストが押すと全員ぶん飛ぶ）
    }
    if (ONW.achievements && ONW.achievements.flushUnlockQueue) ONW.achievements.flushUnlockQueue();   // 実績の獲得通知はリザルト画面が出てから（結果発表中のネタバレ防止。作者要望 2026-11-28）
    return ui.resultSheetHtml(game, res) + `
      <div class="res-dock">
        <div class="btn-row">
          <button class="btn" onclick="ONW.png.save(ONW.game.result)">PNGで保存</button>
          ${ONW.matchLog && ONW.matchLog.canIssue(game) ? `<button class="btn" onclick="ONW.matchLog.download()">試合ログ出力</button>` : ""}
          <button class="btn" onclick="ONW.main.goToTitle()">退出</button>
          ${review ? `<button class="btn btn--primary" onclick="ONW.ui.closeResultReview()">ルームに戻る</button>`
            : `<button class="btn btn--primary" onclick="ONW.net.returnToRoom()">${game.isSpectator ? "ルームに入る" : "ルームに戻る"}</button>`}
        </div>
      </div>`;
  };

  // ---------------------------------------------------------
  // セットアップ画面（人数・役職構成）
  // ---------------------------------------------------------
  ui.renderSetup = function renderSetup(game) {
    const roleChips = ONW.sortByRoleOrder(Object.keys(ONW.ROLE_INFO)).filter((r) => r !== "drunk" && r !== "lover").map((role) => {
      const info = ONW.roles.getInfo(role);
      const countSelected = game.selectedRoles.filter((r) => r === role).length;
      return `
        <div class="role-chip ${countSelected > 0 ? "selected" : ""}" data-team="${info.team}"
             onclick="ONW.main.toggleRole('${role}')">
          <span class="role-chip__name">${info.name}${countSelected > 1 ? ` ×${countSelected}` : ""}</span>
          <span class="role-chip__team">${teamLabel(info.team)}</span>
        </div>
      `;
    }).join("");

    const needed = game.playerCount + 3;
    const have = game.selectedRoles.length;
    const balanced = needed === have;

    return `
      <section class="panel">
        <h2>参加人数</h2>
        <p class="lede">実際にプレイする人数。墓地の伏せ札3枚は自動で追加されます。</p>
        <div class="field-row">
          <label>プレイヤー人数</label>
          <div class="stepper">
            <button onclick="ONW.main.changePlayerCount(-1)">−</button>
            <span>${game.playerCount}</span>
            <button onclick="ONW.main.changePlayerCount(1)">＋</button>
          </div>
        </div>
      </section>

      <section class="panel">
        <h2>役職構成</h2>
        <p class="lede">
          クリックで役職を1枚追加、右クリック（長押し）で1枚減らせます。
          必要枚数: <strong>${needed}枚</strong>（現在 ${have}枚）
        </p>
        <div class="role-grid" oncontextmenu="ONW.main.handleRoleRightClick(event)">
          ${roleChips}
        </div>
      </section>

      <div class="btn-row">
        <button class="btn" onclick="ONW.main.goToTitle()">戻る</button>
        <button class="btn btn--primary" ${balanced ? "" : "disabled"} onclick="ONW.main.startGame()">
          配役してゲーム開始
        </button>
      </div>
    `;
  };

  // ---------------------------------------------------------
  // 配役確認画面（パス&プレイ想定：1人ずつ端末を回す）
  // ---------------------------------------------------------
  ui.renderReveal = function renderReveal(game) {
    const player = game.players[game.revealIndex ?? 0];
    if (!player) {
      return `<section class="panel"><p>配役確認が完了しました。</p>
        <div class="btn-row"><button class="btn btn--primary" onclick="ONW.main.beginNight()">夜を始める</button></div>
      </section>`;
    }
    const revealed = !!game.revealShown;
    const role = game.initialRoles[player.id];
    const info = ONW.roles.getInfo(role);

    return `
      <section class="panel night-step">
        <p class="lede">端末を <strong>${player.name}</strong> さんに渡してください。</p>
        ${revealed ? `
          <div class="night-step__role">${info.name}</div>
          <p class="night-step__hint">${info.desc}</p>
          <div class="btn-row" style="justify-content:center;">
            <button class="btn btn--primary" onclick="ONW.main.nextReveal()">確認した（次の人へ）</button>
          </div>
        ` : `
          <div class="btn-row" style="justify-content:center;">
            <button class="btn btn--primary" onclick="ONW.main.showReveal()">自分の役職を見る</button>
          </div>
        `}
      </section>
    `;
  };

  // ---------------------------------------------------------
  // 夜フェーズ
  // ---------------------------------------------------------
  ui.renderNight = function renderNight(game) {
    const role = ONW.night.currentRole(game);

    if (!role) {
      return `
        <section class="panel night-step">
          <p class="lede">夜が明けます…</p>
          <div class="btn-row" style="justify-content:center;">
            <button class="btn btn--primary" onclick="ONW.main.beginDay()">昼を始める</button>
          </div>
        </section>
      `;
    }

    const info = ONW.roles.getInfo(role);
    const actors = ONW.night.currentActors(game);
    const names = actors.map((p) => p.name).join("、") || "（このゲームには含まれていません）";

    return `
      <section class="panel night-step">
        <p class="night-step__hint">目を閉じてください。次に起きるのは…</p>
        <div class="night-step__role">${info.name}</div>
        <p class="night-step__hint">${info.desc}</p>
        <p class="night-step__hint">対象プレイヤー: ${names}</p>
        <p class="night-step__hint" style="color:var(--gold-dim);">
          TODO: ここに ${info.name} の能力操作UIを実装する
        </p>
        <div class="btn-row" style="justify-content:center;">
          <button class="btn btn--primary" onclick="ONW.main.advanceNight()">次の役職へ</button>
        </div>
      </section>
    `;
  };

  // ---------------------------------------------------------
  // 昼フェーズ（議論タイム）
  // ---------------------------------------------------------
  ui.renderDay = function renderDay(game) {
    return `
      <section class="panel">
        <h2>議論タイム</h2>
        <p class="lede">誰が人狼か、話し合って推理しましょう。</p>
        <div class="timer-display">${ONW.utils.formatClock(game.discussionSecondsLeft ?? 0)}</div>
        <div class="btn-row" style="justify-content:center;">
          <button class="btn btn--primary" onclick="ONW.main.goToVote()">投票に進む</button>
        </div>
      </section>
    `;
  };

  // ---------------------------------------------------------
  // 投票フェーズ
  // ---------------------------------------------------------
  ui.renderVote = function renderVote(game) {
    const targets = game.players.map((p) => `
      <div class="vote-target ${game.votes[game.activeVoterId] === p.id ? "selected" : ""}"
           onclick="ONW.main.selectVoteTarget('${p.id}')">
        ${p.name}
      </div>
    `).join("");

    const voter = ONW.utils.playerById(game, game.activeVoterId);

    return `
      <section class="panel">
        <h2>投票</h2>
        <p class="lede">${voter ? `${voter.name} さんは誰に投票しますか？` : "全員の投票が完了しました。"}</p>
        ${voter ? `<div class="vote-grid">${targets}</div>` : ""}
        <div class="btn-row">
          ${voter
            ? `<button class="btn btn--primary" ${game.votes[voter.id] ? "" : "disabled"} onclick="ONW.main.confirmVote()">投票する</button>`
            : `<button class="btn btn--primary" onclick="ONW.main.finishVoting()">結果を見る</button>`
          }
        </div>
      </section>
    `;
  };

  // ---------------------------------------------------------
  // 結果画面
  // ---------------------------------------------------------
  ui.renderResult = function renderResult(game) {
    const rows = game.players.map((p) => {
      const initial = ONW.roles.getInfo(game.initialRoles[p.id]);
      const final = ONW.roles.getInfo(game.currentRoles[p.id]);
      const changed = game.initialRoles[p.id] !== game.currentRoles[p.id];
      const eliminated = game.eliminated.includes(p.id);
      return `
        <div class="result-role">
          <span>${p.name}${eliminated ? "（追放）" : ""}</span>
          <span>
            ${changed ? `${initial.name} → ` : ""}${final.name}
            <span class="tag-team tag-team--${final.team}">${teamLabel(final.team)}</span>
          </span>
        </div>
      `;
    }).join("");

    const winnerLabel = game.winners.map(teamLabel).join(" / ") || "なし";

    return `
      <section class="panel">
        <h2>結果発表</h2>
        <p class="lede">勝利陣営: <strong>${winnerLabel}</strong></p>
        ${rows}
        <div class="btn-row">
          <button class="btn btn--primary" onclick="ONW.main.goToTitle()">タイトルへ戻る</button>
        </div>
      </section>
    `;
  };

  // 元データ(state.js の TEAM_NAME)に合わせた陣営表示名
  function teamLabel(team) {
    return { village: "村人陣営", wolf: "人狼陣営", third: "第三陣営", dup: "重複役職" }[team] ?? team;
  }

  ONW.ui = ui;

})(window.ONW);
