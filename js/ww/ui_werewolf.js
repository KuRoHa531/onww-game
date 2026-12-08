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
      </div>`).join("")}</div>`;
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

  function voteResultHtml(v) {
    const r = v.voteResult;
    if (!r) return "";
    const counts = (r.counts || []).map((c) => `${esc(nameOfP(v, c.id))} ${c.n}票`).join("、");
    const votes = r.votes ? `<p class="night-step__hint">投票先: ${r.votes.map((x) => `${esc(nameOfP(v, x.from))} → ${esc(nameOfP(v, x.to))}`).join("、") || "なし"}</p>` : `<p class="night-step__hint">投票先は開示されません（得票数だけが公開されます）。</p>`;
    return `<div class="ww-box"><div class="ww-box__t">${r.runoff ? "決選投票" : "投票"}の結果</div><p class="night-step__hint">得票数: ${counts || "なし"}</p>${votes}</div>`;
  }

  ui.html = function (game) {
    const v = viewOf(game);
    if (!v) return `<section class="panel"><p class="lede">人狼モードの情報を待っています…</p></section>`;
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
    } else if (v.stage === "result") {
      main = `<h2>${v.winner === "wolf" ? "人狼陣営の勝利" : "村人陣営の勝利"}</h2>
        <p class="lede">勝者: ${v.winnerIds.map((id) => esc(nameOfP(v, id))).join("、")}</p>
        <div class="btn-row"><button class="btn btn--primary" onclick="ONW.net.returnToRoom()">ロビーに戻る</button></div>`;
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
        ${chatHtml(v, game)}
      </section>`;
  };
})(window.ONW);
