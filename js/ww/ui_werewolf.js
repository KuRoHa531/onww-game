/**
 * ui_werewolf.js — 人狼モード専用の画面（ONWの画面部品・クラスを借りて組み立てる）
 * 進行ロジックは持たない。g.wwView（ホストから届いた自分の見え方）を読むだけ。
 */
window.ONW = window.ONW || {};
(function (ONW) {
  const ui = {};
  ONW.wwUi = ui;
  const esc = (s) => ONW.utils.esc(s);
  const STAGE_LABEL = { role: "配役確認", night: "夜時間", morning: "朝の発表", day: "昼時間（議論）", defense: "決選弁明", vote: "投票時間", result: "結果発表" };

  function viewOf(game) {
    if (game.wwView) return game.wwView;
    if (game.wwState && ONW.wwHost && ONW.net) return ONW.wwHost.buildView(game, game.hostSpec ? null : ONW.net.myId());
    return null;
  }
  ui.viewOf = viewOf;

  function playersHtml(v) {
    return `<div class="ww-players">${v.players.map((p) => `
      <div class="ww-player${p.alive ? "" : " ww-player--dead"}">
        <span class="ww-player__name">${esc(p.name)}${p.cpu ? "（CPU）" : ""}</span>
        <span class="ww-player__st">${p.alive ? "生存" : "死亡"}</span>
        ${p.role ? `<span class="ww-role ww-role--${(ONW.wwRoles[p.role] || {}).team || "village"}">${esc(ONW.wwRoleName(p.role))}</span>` : ""}
        ${coBadge(v, p.id)}
      </div>`).join("")}</div>`;
  }
  /** CO表示（ONWのCO表示と同じく「○○CO」を陣営色で出す） */
  function coBadge(v, id) {
    const r = (v.claims || {})[id];
    if (!r) return "";
    return `<span class="ww-co-badge t-${(ONW.wwRoles[r] || {}).team || "village"}">${esc(ONW.wwRoleName(r))}CO</span>`;
  }
  /** CO状況（ONWのCO履歴の作法: 誰が何をCOしていて、どの結果を開示したか） */
  function coBoardHtml(v) {
    const dis = v.disclosures || [];
    const rows = v.players.filter((p) => (v.claims || {})[p.id] || dis.some((e) => e.from === p.id));
    if (!rows.length) return "";
    return `<div class="ww-box"><div class="ww-box__t">CO状況</div>${rows.map((p) => `
      <p class="night-step__hint ww-co-line">${esc(p.name)} ${coBadge(v, p.id)}</p>
      ${dis.filter((e) => e.from === p.id).map((e) => `<p class="night-step__hint ww-co-line ww-co-res">└ ${esc(e.text)}</p>`).join("")}`).join("")}</div>`;
  }
  function nameOfP(v, id) { const p = v.players.find((q) => q.id === id); return p ? p.name : "?"; }

  function chatHtml(v, game) {
    const myId = ONW.net ? ONW.net.myId() : "";
    const wolf = game.wwChannel === "wolf" && v.canWolfChat;
    const dead = !v.spectator && !v.meAlive;
    let canSend = false, placeholder = "";
    if (wolf) { canSend = true; placeholder = "狼チャットで送信（人狼にだけ届きます）"; }
    else if (v.spectator || dead) { canSend = true; placeholder = "発言（霊界チャット: 観戦者と死亡者にだけ届きます）"; }
    else if (v.stage === "day" && v.meAlive) canSend = true;
    else if (v.stage === "defense" && v.meAlive && v.defense) {
      canSend = v.defense.style === "all" ? v.defense.candidates.includes(myId) : v.defense.current === myId;
      if (!canSend) placeholder = "弁明できる人だけが発言できます";
    }
    else if (v.stage === "vote" && v.vote && v.vote.style !== "simul" && !v.spectator && v.meAlive) {
      const vt = v.vote;
      if (vt.turnPhase === "question") canSend = !!vt.isMyTurn || vt.questionWith === myId;
      else if (["reason", "offer", "cast"].includes(vt.turnPhase)) canSend = !!vt.isMyTurn;
      if (!canSend) placeholder = "いまは見学中です（発言できる人だけが書けます）";
    }
    const tabs = v.canWolfChat ? `<div class="tp-toggle"><div class="chat-tabs"><button class="btn${wolf ? "" : " btn--on"}" onclick="ONW.ww.setChannel('main')">全体チャット</button><button class="btn${wolf ? " btn--on" : ""}" onclick="ONW.ww.setChannel('wolf')">狼チャット</button></div>${wolf ? `<p class="tp-note">狼チャット中： 人狼にだけ届きます</p>` : ""}</div>` : "";
    return `${tabs}
      <div id="chat-log" class="chat-log"></div>
      ${canSend ? `<div class="chat-input${wolf ? " tp-on" : ""}"><input id="chat-in" class="onw-input" maxlength="300"${placeholder ? ` placeholder="${esc(placeholder)}"` : ""} onkeydown="if(event.key==='Enter')ONW.co.sendChat()"><button class="btn" onclick="ONW.co.sendChat()">送信</button></div>`
        : (v.stage === "night" && v.canWolfChat && !wolf ? `<p class="night-step__hint">夜の全体チャットは使えません。狼チャットに切り替えると、人狼同士で相談できます。</p>` : "")}`;
  }

  function nightHtml(v, game) {
    if (v.spectator) return `<p class="lede">夜です。参加者の行動を見守っています。</p>`;
    if (!v.meAlive) return `<p class="lede">夜です。あなたは死亡しています。</p>`;
    const role = v.myRole, cands = (v.myNight && v.myNight.cands) || [];
    const btns = (sel, extra) => `<div class="btn-row ww-cands">${cands.map((id) => `<button class="btn${sel === id ? " btn--on" : ""}" onclick="ONW.ww.act('${id}')">${esc(nameOfP(v, id))}</button>`).join("")}${extra || ""}</div>`;
    if (role === "werewolf") {
      if (v.day === 1) return `<p class="lede">初日の夜は襲撃できません。${v.settings.comm ? "狼チャットで仲間と相談できます。" : ""}</p>`;
      const sel = v.myNight ? v.myNight.bite : null;
      const picks = v.wolfPicks ? Object.entries(v.wolfPicks).map(([w, t]) => `${esc(nameOfP(v, w))} → ${t === "none" ? "襲撃しない" : esc(nameOfP(v, t))}`).join("、") : "";
      return `<p class="lede">襲撃する人を選んでください。</p>${btns(sel, v.settings.noBite ? `<button class="btn${sel === "none" ? " btn--on" : ""}" onclick="ONW.ww.act('none')">襲撃しない</button>` : "")}
        ${picks ? `<p class="night-step__hint">人狼の選択: ${picks}</p>` : ""}`;
    }
    if (role === "knight") {
      if (v.day === 1) return `<p class="lede">初日の夜は護衛できません。</p>`;
      return `<p class="lede">護衛する人を選んでください（自分は選べません）。</p>${btns(v.myNight ? v.myNight.guard : null)}`;
    }
    if (role === "seer") {
      if (v.day === 1 && v.settings.firstDivine === "none") return `<p class="lede">初日占いはありません。今夜は占えません。</p>`;
      if (v.day === 1 && v.settings.firstDivine === "random") return `<p class="lede">初日占いはラン白です。下の「あなたへの知らせ」を見てください。</p>`;
      return `<p class="lede">占う人を選んでください。</p>${btns(v.myNight ? v.myNight.divine : null)}`;
    }
    if (role === "medium") return `<p class="lede">前の昼に追放された人がいれば、その人が人狼だったかが「あなたへの知らせ」に届きます。</p>`;
    return `<p class="lede">夜です。朝になるのを待ちましょう。</p>`;
  }

  /** 死者の表示文: 「○日目の夜に襲撃死」 / 「○日目の昼に処刑」（生存者は null） */
  function deathText(death) {
    if (!death) return null;
    return death.cause === "bite" ? `${death.day}日目の夜に襲撃死` : `${death.day}日目の昼に処刑`;
  }

  /** 試合リザルト（ONWのリザルトシートの作法に寄せた、人狼モード専用の内容）。観戦者にも同じ内容が見える */
  function resultHtml(v, game) {
    const rd = v.resultData;
    const myId = ONW.net ? ONW.net.myId() : "";
    const winner = rd ? rd.winner : v.winner;
    const wolfWin = winner === "wolf";
    const title = wolfWin ? "人狼陣営の勝利" : "村人陣営の勝利";
    const teamOf = (role) => (ONW.wwRoles[role] || {}).team || "village";
    const rows = rd ? rd.players : v.players.map((p) => ({ id: p.id, name: p.name, role: p.role, death: p.death || null, won: (v.winnerIds || []).includes(p.id) }));
    const winners = rows.filter((x) => x.won), losers = rows.filter((x) => !x.won);
    const nameSpan = (x) => `<span class="${x.won ? "rs-wname" : "rs-lname"}">${esc(x.name)}</span>`;
    const me = rows.find((x) => x.id === myId);
    const myLine = (!v.spectator && me) ? `<div class="rs-line ww-rs-me">あなたは<span class="${me.won ? "rs-good" : "rs-dead"}">${me.won ? "勝利しました" : "敗北しました"}</span></div>` : "";
    const chron = rd ? rd.chronicle : rows.filter((x) => x.death).map((x) => ({ id: x.id, name: x.name, cause: x.death.cause, day: x.death.day }));
    const chronLines = chron.map((c) => `<div class="rs-line">${c.day}日目の${c.cause === "bite" ? "夜" : "昼"}: ${esc(c.name)} が ${c.cause === "bite" ? "襲撃されました" : "追放されました"}。</div>`).join("")
      + `<div class="rs-line">${rd ? rd.days : v.day}日目: ${esc(title)}で試合が終了しました。</div>`;
    return `
      <section class="panel result-sheet ww-result">
        <div class="rs-title">人狼モード 結果発表</div>
        <div class="rs-win t-${wolfWin ? "wolf" : "village"}">${esc(title)}</div>
        ${myLine}
        <div class="rs-line"><span class="rs-good">勝者:</span> ${winners.map(nameSpan).join("、") || "なし"}</div>
        <div class="rs-line"><span class="rs-dead">敗者:</span> ${losers.map(nameSpan).join("、") || "なし"}</div>
        <hr class="rs-sep">
        <div class="rs-head">プレイヤー一覧</div>
        ${rows.map((x) => `<div class="rs-line">${nameSpan(x)} <span class="t-${teamOf(x.role)}">${esc(ONW.wwRoleName(x.role))}</span> ${x.death ? `<span class="rs-dead">${esc(deathText(x.death))}</span>` : `<span class="rs-alive">生存</span>`}</div>`).join("")}
        <hr class="rs-sep">
        <div class="rs-head">経過</div>
        ${chronLines}
        <hr class="rs-sep">
        <div class="btn-row"><button class="btn btn--primary" onclick="ONW.net.returnToRoom()">ロビーに戻る</button></div>
      </section>
      <section class="panel night-step ww-panel">
        ${chatHtml(v, game)}
      </section>`;
  }

  function voteResultHtml(v) {
    const r = v.voteResult;
    if (!r) return "";
    const counts = (r.counts || []).map((c) => `${esc(nameOfP(v, c.id))} ${c.n}票`).join("、");
    const votes = r.votes ? `<p class="night-step__hint">投票先: ${r.votes.map((x) => `${esc(nameOfP(v, x.from))} → ${esc(nameOfP(v, x.to))}`).join("、") || "なし"}</p>` : `<p class="night-step__hint">投票先は開示されません（得票数だけが公開されます）。</p>`;
    return `<div class="ww-box"><div class="ww-box__t">${r.runoff ? "決選投票" : "投票"}の結果</div><p class="night-step__hint">得票数: ${counts || "なし"}</p>${votes}</div>`;
  }

  // ---- COボタン（ONWのCOパネルの作法: メニュー → 役職CO / 結果開示。状態は game.wwCo に持つ） ----
  const coUi = {};
  ONW.wwCo = coUi;
  const rerender = () => { if (ONW.ui && ONW.ui.render && ONW.game) ONW.ui.render(ONW.game); };
  const coState = () => (ONW.game ? ONW.game.wwCo : null);
  function setCo(s) { if (ONW.game) ONW.game.wwCo = s; rerender(); }
  coUi.open = () => setCo(coState() ? null : { step: "menu" });
  coUi.close = () => setCo(null);
  coUi.to = (step) => { const s = coState() || {}; s.step = step; s.done = false; setCo(s); };
  coUi.pickRole = (role) => { ONW.ww.claim(role); setCo({ step: "menu" }); };   // COしたらメニューへ戻る（ONWの作法。変更はCOし直し）
  coUi.startReveal = () => {
    const v = viewOf(ONW.game);
    if (!v || (v.myClaim !== "seer" && v.myClaim !== "medium")) return setCo({ step: "msg", msg: "結果開示は、占い師CO・霊媒師COをしているときだけ使えます。先に役職COをしてください。" });
    setCo({ step: "rday", forDay: v.day, target: null, done: false });   // 既定は直近の夜の結果の日
  };
  coUi.pickDay = (d) => {
    const s = coState() || {}, v = viewOf(ONW.game);
    s.forDay = d; s.done = false;
    s.step = v && v.myClaim === "seer" ? "rtarget" : "rresult";
    setCo(s);
  };
  coUi.pickTarget = (id) => { const s = coState() || {}; s.target = id; s.step = "rresult"; setCo(s); };
  coUi.pickResult = (white) => {
    const s = coState() || {}, v = viewOf(ONW.game);
    if (!v) return;
    ONW.ww.reveal(v.myClaim, v.myClaim === "seer" ? s.target : null, white, s.forDay || v.day);
    // 1件で終わりにしない: 日の選択へ戻し、続けて別の日の結果も出せるようにする（まとめ出し）
    setCo({ step: "rday", forDay: s.forDay || v.day, target: null, done: true });
  };
  coUi.back = () => {
    const s = coState() || {}, v = viewOf(ONW.game);
    if (s.step === "rresult") s.step = v && v.myClaim === "seer" ? "rtarget" : "rday";
    else if (s.step === "rtarget") s.step = "rday";
    else s.step = "menu";
    s.done = false;
    setCo(s);
  };

  function coPanelHtml(v, game) {
    const s = game.wwCo;
    if (!s) return "";
    const myId = ONW.net ? ONW.net.myId() : "";
    const btn = (label, fn, on) => `<button class="btn${on ? " btn--on" : ""}" onclick="${fn}">${label}</button>`;
    const back = btn("戻る", "ONW.wwCo.back()");
    let body = "";
    const revealStep = ["rday", "rtarget", "rresult"].includes(s.step);
    if (revealStep && v.myClaim !== "seer" && v.myClaim !== "medium") s.step = "menu";   // COし直し等で開示できる立場でなくなったらメニューへ
    if (s.step === "menu") {
      body = `<p class="night-step__hint">${v.myClaim ? `現在: <strong>${esc(ONW.wwRoleName(v.myClaim))}CO</strong> をしています。` : "まだCOしていません。"}</p>
        <div class="btn-row ww-cands">${btn("役職CO", "ONW.wwCo.to('role')")}${btn("結果開示", "ONW.wwCo.startReveal()")}${btn("閉じる", "ONW.wwCo.close()")}</div>`;
    } else if (s.step === "role") {
      body = `<p class="night-step__hint">何をCOしますか？（本当の役職でなくても名乗れます。COし直すと変更できます）</p>
        <div class="btn-row ww-cands">${Object.keys(ONW.wwRoles).map((r) => btn(`<span class="t-${ONW.wwRoles[r].team}">${esc(ONW.wwRoleName(r))}CO</span>`, `ONW.wwCo.pickRole('${r}')`, v.myClaim === r)).join("")}${back}</div>`;
    } else if (s.step === "msg") {
      body = `<p class="night-step__hint">${esc(s.msg || "")}</p><div class="btn-row">${back}</div>`;
    } else if (s.step === "rday") {
      body = `${s.done ? `<p class="night-step__hint">開示しました。続けて別の日の結果も出せます。</p>` : ""}
        <p class="night-step__hint">何日目の${v.myClaim === "seer" ? "占い" : "霊媒"}結果を開示しますか？</p>
        <div class="btn-row ww-cands">${Array.from({ length: v.day }, (_, i) => i + 1).map((d) => btn(`${d}日目`, `ONW.wwCo.pickDay(${d})`, (s.forDay || v.day) === d)).join("")}${s.done ? btn("終わる", "ONW.wwCo.to('menu')") : back}</div>`;
    } else if (s.step === "rtarget") {
      body = `<p class="night-step__hint">${s.forDay}日目の占い結果: 誰の結果ですか？</p>
        <div class="btn-row ww-cands">${v.players.filter((p) => p.id !== myId).map((p) => btn(esc(p.name) + (p.alive ? "" : "（死亡）"), `ONW.wwCo.pickTarget('${p.id}')`)).join("")}${back}</div>`;
    } else if (s.step === "rresult") {
      const ctx = v.myClaim === "seer" ? `${s.forDay}日目の占い結果: ${esc(nameOfP(v, s.target))} は？` : `${s.forDay}日目の霊媒結果: 追放された人は？`;
      body = `<p class="night-step__hint">${ctx}</p>
        <div class="btn-row ww-cands">${btn("人狼ではなかった（白）", "ONW.wwCo.pickResult(true)")}${btn("人狼だった（黒）", "ONW.wwCo.pickResult(false)")}${back}</div>`;
    }
    return `<div class="ww-box ww-co-panel">${body}</div>`;
  }
  /** COボタンとパネル（COできるタイミングのときだけ出す） */
  function coBarHtml(v, game) {
    if (!v.canCo) return "";
    return `<div class="ww-co-bar"><button class="btn" onclick="ONW.wwCo.open()">COボタン</button></div>${coPanelHtml(v, game)}`;
  }

  ui.html = function (game) {
    const v = viewOf(game);
    if (!v) return `<section class="panel"><p class="lede">人狼モードの情報を待っています…</p></section>`;
    if (v.stage === "result") return resultHtml(v, game);
    if (!v.canCo) game.wwCo = null;   // COできない場面に移ったらパネルは閉じる
    const myId = ONW.net ? ONW.net.myId() : "";
    const roleDef = v.myRole ? ONW.wwRoles[v.myRole] : null;
    let main = "";
    if (v.stage === "role") {
      main = `<p class="lede">${v.spectator ? "観戦者として参加しています。全員の役職が見えます。" : "あなたの役職を確認してください。まもなく夜になります。"}</p>
        ${v.canWolfChat || (v.wolfMates && v.wolfMates.length) ? `<p class="night-step__hint">人狼の仲間: ${v.wolfMates.map((m) => esc(m.name)).join("、")}</p>` : ""}`;
    } else if (v.stage === "night") main = nightHtml(v, game);
    else if (v.stage === "morning") main = `<p class="lede">朝になりました。昨夜の結果を確認してください。</p>`;
    else if (v.stage === "day") main = `<p class="lede">${v.meAlive || v.spectator ? "誰が人狼か話し合いましょう。" : "あなたは死亡しました。発言は霊界チャットになります。"}</p>`;
    else if (v.stage === "defense") {
      const d = v.defense || { candidates: [], style: "solo", current: null };
      main = d.style === "all"
        ? `<p class="lede">決選弁明（全員同時）です。候補の ${d.candidates.map((id) => esc(nameOfP(v, id))).join("、")} だけが発言できます。</p>`
        : `<p class="lede">決選弁明です。いま弁明できるのは <strong>${esc(nameOfP(v, d.current))}</strong> だけです（1人30秒）。</p>`;
    } else if (v.stage === "vote") {
      const vt = v.vote || { candidates: [], myVote: null, runoff: false, style: "simul", turnPhase: "cast" };
      const castList = (vt.castVotes || []).length ? `<p class="night-step__hint">投票済み: ${vt.castVotes.map((x) => `${esc(nameOfP(v, x.from))} → ${esc(nameOfP(v, x.to))}`).join("、")}</p>` : "";
      const orderList = vt.order ? `<p class="night-step__hint">投票順: ${vt.order.map((id) => id === vt.current ? `<strong>${esc(nameOfP(v, id))}</strong>` : esc(nameOfP(v, id))).join(" → ")}</p>` : "";
      if (!v.meAlive || v.spectator) main = `<p class="lede">投票中です。${v.spectator ? "" : "あなたは死亡しているため投票できません。"}</p>${orderList}${castList}`;
      else if (vt.style === "simul") {
        main = `<p class="lede">${vt.runoff ? "決選投票です。" : ""}追放したい人を選んでください。</p>
           <div class="btn-row ww-cands">${vt.candidates.map((id) => `<button class="btn${vt.myVote === id ? " btn--on" : ""}" onclick="ONW.ww.vote('${id}')">${esc(nameOfP(v, id))}</button>`).join("")}</div>
           <p class="night-step__hint">投票済み: ${vt.votedCount}/${vt.voterCount}人</p>`;
      } else if (vt.turnPhase === "hands") {
        main = `<p class="lede">${vt.runoff ? "決選投票です。" : ""}投票する人は「挙手」を押してください。制限時間が来たら、挙手していない人も自動で挙手扱いになります。</p>
           ${vt.myHand ? `<p class="night-step__hint">挙手済みです。</p>` : `<div class="btn-row"><button class="btn btn--primary" onclick="ONW.ww.hand()">挙手</button></div>`}
           <p class="night-step__hint">挙手: ${(vt.raised || []).map((id) => esc(nameOfP(v, id))).join("、") || "まだいません"}</p>`;
      } else if (!vt.isMyTurn) {
        main = `<p class="lede">いまは <strong>${esc(nameOfP(v, vt.current))}</strong> の投票ターンです。見学しましょう。</p>${orderList}${castList}`;
      } else if (vt.turnPhase === "reason") {
        main = `<p class="lede">投票理由タイムです。投票の理由を述べてください（30秒）。</p>
           <div class="btn-row"><button class="btn" onclick="ONW.ww.turn('toVote')">理由を終えて進む</button></div>${orderList}${castList}`;
      } else if (vt.turnPhase === "offer") {
        main = `<p class="lede">質疑応答をしたい相手を選んでください（最大1分・その間は2人だけが発言できます）。質問せずにすぐ投票もできます。</p>
           <div class="btn-row ww-cands">${v.players.filter((p) => p.alive && p.id !== myId).map((p) => `<button class="btn" onclick="ONW.ww.turn('question','${p.id}')">${esc(p.name)}に質問</button>`).join("")}</div>
           <div class="btn-row"><button class="btn btn--primary" onclick="ONW.ww.turn('toVote')">質問せず投票へ</button></div>${orderList}${castList}`;
      } else if (vt.turnPhase === "question") {
        main = `<p class="lede"><strong>${esc(nameOfP(v, vt.questionWith))}</strong> と質疑応答中です（最大1分）。終わったら投票へ進んでください。</p>
           <div class="btn-row"><button class="btn btn--primary" onclick="ONW.ww.turn('toVote')">質疑応答を終えて投票へ</button></div>${orderList}${castList}`;
      } else {
        main = `<p class="lede">${vt.runoff ? "決選投票: " : ""}投票先を選んでください。</p>
           <div class="btn-row ww-cands">${vt.candidates.map((id) => `<button class="btn" onclick="ONW.ww.vote('${id}')">${esc(nameOfP(v, id))}</button>`).join("")}</div>${orderList}${castList}`;
      }
    }
    return `
      <section class="panel night-step ww-panel">
        <h2>人狼モード ${v.day}日目 ${STAGE_LABEL[v.stage] || ""}</h2>
        ${v.myRole ? `<p class="night-step__hint">あなたの役職: <strong class="ww-role ww-role--${roleDef ? roleDef.team : "village"}">${esc(v.myRoleName)}</strong>${roleDef ? ` — ${esc(roleDef.desc)}` : ""}</p>` : ""}
        ${playersHtml(v)}
        ${main}
        ${(v.events || []).length ? `<div class="ww-box"><div class="ww-box__t">発表</div>${v.events.slice(-6).map((t) => `<p class="night-step__hint">${esc(t)}</p>`).join("")}</div>` : ""}
        ${(v.notices || []).length ? `<div class="ww-box"><div class="ww-box__t">あなたへの知らせ</div>${v.notices.map((t) => `<p class="night-step__hint">${esc(t)}</p>`).join("")}</div>` : ""}
        ${v.stage !== "vote" ? voteResultHtml(v) : (v.vote && v.vote.runoff ? voteResultHtml(v) : "")}
        ${coBoardHtml(v)}
        ${coBarHtml(v, game)}
        ${chatHtml(v, game)}
      </section>`;
  };
})(window.ONW);
