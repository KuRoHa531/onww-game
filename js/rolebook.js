/**
 * rolebook.js ── 役職確認ボタン(📕・役職ガイドの📖の左)
 * ------------------------------------------------------------
 * 自分が「知った」役職の、配布時の説明(ONW.roleDesc)を、配布結果が出たあと・夜・朝・待機時間・昼にいつでも見返せる重ね画面。
 *   ・自身の役職(自認): 配られた役職(変化前→変化後)→ 墓荒らし/怪盗/ドッペル等で手にした役職 → 酔い覚め・後覚者の最終役職 …の流れ
 *   ・能力結果: 占い・詩人・墓地の覗き見など、自分の能力で得た情報に「表示された」役職
 * 自認なので、あとからいたずらされて本当の役職が変わっていても載らない（忘却の占い師は「村人」と自認する）。
 * 役職の名前を押すまで説明は閉じている。画面はずれず、情報確認と同じ重ね画面で出す。一覧はスクロールさせず、多いときは文字と余白を縮めて枠に収める(rb.fit)。
 * 開拓者を自認しているときは、開いた説明の下に「歩んでいる運命」とその運命の能力（保安官・騎士・カルメン・妖精さん・いたずらっ子の配布時の説明）も出す（開拓者 4of4-b）。
 * 仕様の詳細は docs/role-book.md。
 * ------------------------------------------------------------
 */
(function (ONW) {
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const rb = {};

  /** 試合の開始(役職が配られたとき)に呼ぶ。自認の流れを「変化前 → 配られた役職」で作り直す */
  rb.init = function (g) {
    if (!g) return;
    g.rbSelf = [];
    g.rbSeen = [];
    g.rbSkip = [];
    g.rbOpen = {};
    if (Array.isArray(g.myChem) && g.myChem.length > 1) { rb.addChemSelf(g, g.myChem); return; }   // ケミカル: 2枚を、変化の流れではなく組で出す（本人には優先を出さない）
    if (g.myFrom) rb.addSelf(g, g.myFrom);   // 光の使徒などの変化役 → 変化先
    if (g.myRole) rb.addSelf(g, g.myRole);
  };

  /** ケミカルの2枚を自認の流れへ1組として足す。chem は配布/酔い覚めで本人へ届いた
   *  [{ slot, role, from, mimic, persona }, ...]（役職の並び順。優先は出さない）。記憶喪失なら両方 amnesia、
   *  ハッキングなら両方とも思い込んでいる墓地役職が入っているので、そのまま出す。 */
  rb.addChemSelf = function (g, chem) {
    if (!g || !Array.isArray(chem) || chem.length < 2) return;
    const cards = chem.slice(0, 2).map((c, i) => ({
      id: c && c.role, from: c && c.from || null, mimic: c && c.mimic || null,
      persona: c && c.persona || null, slot: c && c.slot || (i ? "sub" : "main"),
      priKnown: false, priority: false,   // 本人向け表示では常時、優先を出さない（作者指示 2026-12-12）
    })).filter((c) => c.id && (ONW.ROLE_INFO[c.id] || (ONW.COMMON_ROLE_INFO || {})[c.id]));
    if (cards.length < 2) return;
    g.rbSelf = g.rbSelf || [];
    const key = cards.map((c) => `${c.from || ""}>${c.id}`).join("|");
    const last = g.rbSelf[g.rbSelf.length - 1];
    if (last && last.chemKey === key) return;
    const e = { chem: cards, chemKey: key };
    if (cards.every((c) => c.id === "amnesia")) e.late = true;   // 記憶喪失: 夜のめくれが終わるまで載せない（配布では伏せたまま）
    if (ONW.ui && ONW.ui.logsHeld && ONW.ui.logsHeld(g)) e.late = true;
    g.rbSelf.push(e);
  };

  /** 自認の流れに役職を足す(直前と同じ役職は足さない)。
   *  カードがめくれる演出の待ち(ui.logsHeld)の最中に届いたものは late 印を付け、待ちが終わる(=その役職が画面に表示される)まで載せない */
  rb.addSelf = function (g, role) {
    if (!g || !role || !(ONW.ROLE_INFO[role] || (ONW.COMMON_ROLE_INFO || {})[role])) return;
    g.rbSelf = g.rbSelf || [];
    const last = g.rbSelf[g.rbSelf.length - 1];
    if (last && last.id === role) return;
    const e = { id: role };
    if (role === "amnesia") e.late = true;   // 記憶喪失: 夜のめくれが終わるまで載せない（配布では伏せたまま）
    if (role === "trailblazer") { const f = rb.myFate(g); if (f) e.fate = f; }   // 開拓者: 手にした時点で知らされた運命を覚えておく（あとで別の開拓者を手にしても、前のカードの運命は変わらない）
    if (ONW.ui && ONW.ui.logsHeld && ONW.ui.logsHeld(g)) e.late = true;
    g.rbSelf.push(e);
  };

  /** 自分が知らされている開拓者の運命（"fate:<運命>" の g.mimicView[自分の席] から。夜の「あなたは○○の運命を歩んでいます。」と同じもの）。知らなければ null。
   *  いたずらっ子などで本当のカードが替わっても本人には知らされないので、自認のまま変わらない */
  rb.myFate = function (g) {
    const T = ONW.trailblazer;
    if (!g || !T || !T.fateOfView) return null;
    let id = null;
    try { id = ONW.net && ONW.net.myId ? ONW.net.myId() : null; } catch (e) { id = null; }
    const v = (g.mimicView || {})["p:" + id] || g.myMimic || null;
    return T.fateOfView(v) || null;
  };

  /** 自認の流れの i 番目(開拓者)の運命: 流れのいちばん最後の開拓者は、いま知らされている運命（あとから届いても拾う）/ それより前の開拓者は、そのとき覚えた運命 */
  rb.fateAt = function (g, list, i) {
    const e = list[i];
    if (!e || e.id !== "trailblazer") return null;
    let lastTb = -1;
    list.forEach((x, k) => { if (x.id === "trailblazer") lastTb = k; });
    return (i === lastTb ? rb.myFate(g) : null) || e.fate || null;
  };

  /** 朝・昼の能力の演出(reveal)で、自分が新しく手にした役職: 怪盗の交換(swap)・墓荒らし(relic)・ドッペルゲンガー(doppel)・コスプレイヤー(cosplay)。
   *  ロックで失敗したとき・選び中(role が null)は役職がないので何もしない。受信の hold を決めたあとに呼ぶこと */
  rb.onReveal = function (g, reveal) {
    if (!reveal || !["swap", "relic", "doppel", "cosplay"].includes(reveal.kind)) return;
    rb.addSelf(g, reveal.role);
  };

  /** 全員向けの知らせ(イカロス・従者・弁護士・女王の知らせなど)の文章: 「自分の能力で得た情報」ではないので、能力結果の役職には数えない */
  rb.skip = function (g, texts) {
    if (!g) return;
    g.rbSkip = g.rbSkip || [];
    [].concat(texts || []).forEach((t) => { if (t && !g.rbSkip.includes(t)) g.rbSkip.push(t); });
  };

  /** 文章に出てきた役職IDを、出てきた順に返す。
   *  ・陣営の言葉(村人陣営・人狼陣営・第三陣営)と、参加者の名前は先に取り除く（名前が「占い師」でも役職に数えない）
   *  ・「占い師」と「感覚の占い師」のように名前が重なる役職は、長い名前から先に見つけて取り除く
   *  ・重複役職(酔っ払い・恋人)は役職ではないので数えない */
  rb._finder = function (g) {
    const names = [];
    Object.keys(ONW.ROLE_INFO).forEach((id) => { const n = (ONW.ROLE_INFO[id] || {}).name; if (n && id !== "drunk" && id !== "lover") names.push([n, id]); });
    names.sort((a, b) => b[0].length - a[0].length);
    return names;
  };
  rb._playerNames = function (g) {
    const out = [];
    const add = (x) => { const n = typeof x === "string" ? x : x && x.name; if (n && String(n).length) out.push(String(n)); };
    add(g.myName);
    [g.others, g.boardView, g.players].forEach((a) => { if (Array.isArray(a)) a.forEach(add); });
    return out.sort((a, b) => b.length - a.length);
  };
  rb.rolesIn = function (g, text, names, players) {
    let t = String(text == null ? "" : text).replace(/(?:村人|人狼|第三)陣営/g, " ");
    // 夜の文の見出しに出る「人狼」は役職ではない（人狼系・マーリン・狂信者などの「仲間の人狼: 〇〇」「人狼: 〇〇」「人狼の気配」「見える人狼はいません」「人狼はいません」）。これを役職の人狼として拾わない
    t = t.replace(/仲間の人狼|見える人狼|人狼の気配|妖狐の気配|村人の気配|人狼(?=[:：])/g, (m) => " ".repeat(m.length));   // 「〇〇の気配」は感覚の占い師・銀狼・魔界公爵・狂信者・背徳者の見出し（陣営の気配であって役職ではない）
    t = t.replace(/待機時間に妖狐（狐憑きを含む）がいなければ狂人になります。/g, (m) => " ".repeat(m.length));   // 背徳者の「妖狐の気配はありません。…」の説明文
    t = t.replace(/[^\s。:：、「」]*はいません/g, (m) => " ".repeat(m.length));   // 「人狼はいません」「姫君はいません」など、いないという知らせは役職の結果ではない
    // 役職名と参加者の名前を、長いものから順に見つけて消す（同じ長さなら名前が先）。
    // 名前が「占い師」の人がいても「感覚の占い師」は役職として拾え、「占い師 を占って…」の占い師は名前として消える
    const cand = [...(players || []).map((n) => [n, null]), ...(names || [])].sort((a, b) => b[0].length - a[0].length || (a[1] === null ? -1 : 1) - (b[1] === null ? -1 : 1));
    const found = [];
    cand.forEach(([n, id]) => {
      const at = t.indexOf(n);
      if (at < 0) return;
      if (id) found.push([at, id]);
      t = t.split(n).join(" ".repeat(n.length));
    });
    return found.sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  };

  /** 情報確認に表示されている文章（演出の待ちが終わったもの）から、能力結果の役職を拾って g.rbSeen に足す。文章が出てくる順に並ぶ */
  rb.scan = function (g) {
    if (!g || (ONW.ui && ONW.ui.logsHeld && ONW.ui.logsHeld(g))) return;   // 演出中は、情報確認にも文章を出さない（その間は拾わない）
    const skip = g.rbSkip || [], names = rb._finder(g), players = rb._playerNames(g);
    g.rbSeen = g.rbSeen || [];
    (g.nightLogs || []).forEach((t) => {
      if (skip.includes(t)) return;
      rb.rolesIn(g, t, names, players).forEach((id) => { if (!g.rbSeen.includes(id)) g.rbSeen.push(id); });
    });
  };

  /** 能力結果として載せる役職: 拾った役職から、自認の流れに載っている役職を除いたもの（自認の流れが優先） */
  rb.visibleSeen = function (g) {
    const mine = new Set();
    rb.visibleSelf(g).forEach((e) => {
      if (e.chem) e.chem.forEach((c) => { mine.add(c.id); if (c.from) mine.add(c.from); });
      else mine.add(e.id);
    });
    return (g.rbSeen || []).filter((id) => !mine.has(id));
  };

  /** いま見えている自認の流れ(演出の待ちが終わったものだけ) */
  rb.visibleSelf = function (g) {
    const held = !!(ONW.ui && ONW.ui.logsHeld && ONW.ui.logsHeld(g));
    return (g.rbSelf || []).filter((e) => !e.late || !held);
  };

  /** ボタンを出してよいフェーズか: 配布結果が出たあと・夜・朝・待機時間(朝のうち)・昼。観戦者・投票以降は出さない。
   *  配布中は、結果と案内文が出る時刻(ui.renderOnlineRole が g.rbDealAt に入れる)までは出さない。
   *  記憶喪失の配布は役職を伏せたままなので、配布中はボタンも出さない（案内文も出ない現行の伏せ方に合わせる） */
  rb.canShow = function () {
    const g = ONW.game, P = ONW.PHASE;
    if (!g || g.isSpectator || !g.rbSelf) return false;   // g.inGame はホストの端末にしか立たない（参加者では常に false）ので見ない。フェーズが配布・夜・朝・昼なら試合中
    if (g.phase === P.ONLINE_ROLE) {
      if (g.hostSpec && g.inGame) return false;   // 観戦中のホストには自分の役職がない
      if (g.myRole === "amnesia") return false;   // 記憶喪失（ケミカルで両方とも記憶喪失の場合も myRole が amnesia）: 配布では伏せたまま
      return g.rbDealAt != null && Date.now() >= g.rbDealAt;
    }
    return [P.ONLINE_NIGHT, P.ONLINE_MORNING, P.ONLINE_DAY].includes(g.phase);
  };

  /** 開拓者の運命の欄（説明の下）: 歩んでいる運命の文（夜の文と同じ）+ その運命で使う能力の役職の配布時の説明 */
  const fateBlock = (g, fate) => {
    const T = ONW.trailblazer;
    if (!T || !fate || !T.ROLE_OF || !T.ROLE_OF[fate]) return "";
    const ar = T.ROLE_OF[fate], ai = ONW.roles.getInfo(ar) || {};
    return `<div class="gd-desc rb-fate"><div class="rb-fate__h">${esc(T.fateName(fate))}の運命</div>${esc(T.text(fate))}\n<span class="gd-name t-${ai.team}">${esc(ai.name || "")}</span> の能力\n${esc(ONW.roleDesc(ar, g) || ai.desc || "")}</div>`;
  };

  /** 役職1つぶん: 名前（古紙の帯）を押すと、画面をずらさず、背景が半透明の重なりメニューで説明が出る。fate: 開拓者の運命（自認の流れの開拓者だけ） */
  const TEAM_LABEL = { village: "村人陣営", wolf: "人狼陣営", third: "第三陣営", dup: "重複役職" };
  const roleRow = (g, id, fate) => {
    const i = ONW.roles.getInfo(id);
    return `<div class="rb-role"><button type="button" class="rb-role__btn" onclick="ONW.roleBook.showRole('${id}','${esc(fate || "")}')"><span class="gd-name t-${i.team}">${esc(i.name)}</span></button></div>`;
  };
  /** ケミカルの2枚: スマホでも崩れないよう2列に並べ、1枚目／2枚目・陣営・変化前を各カードに付ける。
   *  役職名を押すと、そのカードの説明（候補リストボタン付き）が開く。 */
  const chemRow = (g, e) => {
    const card = (c, idx) => {
      const i = ONW.roles.getInfo(c.id) || {}, from = c.from && ONW.roles.getInfo(c.from);
      const fate = c.id === "trailblazer" && ONW.trailblazer && ONW.trailblazer.fateOfView ? ONW.trailblazer.fateOfView(c.mimic) || (e.chem.filter((x) => x.id === "trailblazer").length === 1 ? rb.myFate(g) : null) : null;
      const name = c.id === "amnesia" ? "？？？" : i.name || c.id;
      const persona = c.id === "persona" && c.persona && ONW.ROLE_INFO[c.persona] ? `<span class="rb-chem__sub">仮面: ${esc(ONW.ROLE_INFO[c.persona].name)}</span>` : "";
      return `<div class="rb-chem__card">
        <span class="rb-chem__tag">${idx + 1}枚目</span>
        ${from ? `<span class="rb-chem__from">${esc(from.name)} →</span>` : ""}
        <button type="button" class="rb-role__btn rb-chem__btn" onclick="ONW.roleBook.showRole('${c.id}','${esc(fate || "")}')"><span class="gd-name t-${i.team || "third"}">${esc(name)}</span></button>
        <span class="rb-chem__team t-${i.team || "third"}">${esc(TEAM_LABEL[i.team] || i.team || "")}</span>${persona}
      </div>`;
    };
    const pair = e.chem.map((c) => c.id === "amnesia" || c.id === "drunk" ? "？？？" : (ONW.chemical ? ONW.chemical.shortName(c.id) : (ONW.roles.getInfo(c.id) || {}).name || c.id)).join("＆");
    return `<div class="rb-role rb-chem"><div class="rb-chem__h">${esc(pair)}${ONW.chemical ? ONW.chemical.tagForRoles(e.chem.map((c) => c.id)) : "(+ケミカル)"}</div><div class="rb-chem__grid">${e.chem.map(card).join("")}</div></div>`;
  };

  /** 役職の説明メニュー（#rbd-overlay）: 背景は半透明・スクロールなし（長いときは文字を縮めて画面に収める）。背景か「閉じる」で閉じる */
  rb.showRole = function (id, fate) {
    const g = ONW.game, i = ONW.roles.getInfo(id);
    if (!g || !i) return;
    rb.closeRole();
    const wrap = document.createElement("div");
    wrap.id = "rbd-overlay";
    wrap.onclick = (e) => { if (e.target === wrap) rb.closeRole(); };
    wrap.innerHTML = `<div class="rbd-card"><div class="rbd-name"><span class="gd-name t-${i.team}">${esc(i.name)}</span></div>
      <div class="gd-desc rbd-desc">${esc(ONW.roleDesc(id, g) || i.desc || "説明はありません。")}</div>${id === "trailblazer" ? fateBlock(g, fate) : ""}
      ${ONW.candList ? ONW.candList.buttonHtml(id) : ""}
      <div class="btn-row"><button class="btn" onclick="ONW.roleBook.closeRole()">閉じる</button></div></div>`;
    document.body.appendChild(wrap);
    const card = wrap.querySelector(".rbd-card");
    let fs = 14;
    for (let k = 0; k < 20 && card.offsetHeight > window.innerHeight - 28 && fs > 8; k++) { fs -= 0.5; card.style.fontSize = fs + "px"; }   // スクロールさせない: 収まるまで文字を縮める
  };
  rb.closeRole = function () { const w = document.getElementById("rbd-overlay"); if (w) w.remove(); };

  rb.bodyHtml = function () {
    const g = ONW.game;
    rb.scan(g);
    const self = rb.visibleSelf(g), seen = rb.visibleSeen(g);
    const selfHtml = self.length
      ? self.map((e, k) => `${k ? '<div class="rb-arrow" aria-hidden="true">↓</div>' : ""}${e.chem ? chemRow(g, e) : roleRow(g, e.id, rb.fateAt(g, self, k))}`).join("")
      : `<p class="night-step__hint">まだありません。</p>`;
    const seenHtml = seen.length ? seen.map((id) => roleRow(g, id)).join("") : `<p class="night-step__hint">まだありません。</p>`;
    return `<div class="rb-h">自身の役職（自認）</div>${selfHtml}<div class="rb-h">能力結果</div>${seenHtml}`;
  };


  /** スクロールさせない: 一覧が枠に収まるまで、文字・余白・役職名の帯を少しずつ縮める（CSS 変数 --rbs: 1 → 0.3） */
  rb.fit = function () {
    const b = document.getElementById("rb-body");
    if (!b) return;
    let sc = 1;
    b.style.setProperty("--rbs", "1");
    for (let k = 0; k < 40 && b.scrollHeight > b.clientHeight + 1 && sc > 0.3; k++) { sc -= 0.025; b.style.setProperty("--rbs", sc.toFixed(3)); }
    b.scrollTop = 0;
  };

  rb.refresh = function () {
    const b = document.getElementById("rb-body");
    if (!b) return;
    b.innerHTML = rb.bodyHtml();
    rb.fit();
  };

  rb.open = function () {
    if (document.getElementById("rb-overlay") || !rb.canShow()) return;
    const ui = ONW.ui;
    if (document.getElementById("info-overlay")) ui.closeInfo();   // 情報確認と同じ場所に出るので、開いていたら閉じる（スマホで重ならないように）
    const wrap = document.createElement("div");
    wrap.id = "rb-overlay";
    wrap.className = "info-overlay rb-overlay";   // 情報確認と同じ重ね画面（PC: 中央 / スマホ: 上側に出して下の操作はそのまま）
    wrap.onclick = (e) => { if (e.target === wrap) rb.close(); };
    wrap.innerHTML = `<div class="info-card">
      <div class="info-head"><span>📕 役職確認</span><button class="btn" onclick="ONW.roleBook.close()">閉じる</button></div>
      <div class="info-body" id="rb-body">${rb.bodyHtml()}</div></div>`;
    document.body.appendChild(wrap);
    rb.fit();
    rb._key = rb.key(ONW.game);
    rb._locked = ui.isPc() && !document.getElementById("chat-overlay") && !document.getElementById("info-overlay");
    if (rb._locked) ui.lockPage(true);   // 開いている間、ページ本体は動かさない
  };

  rb.close = function () {
    rb.closeRole();
    const w = document.getElementById("rb-overlay");
    if (!w) return;
    w.remove();
    if (rb._locked && !document.getElementById("chat-overlay") && !document.getElementById("info-overlay")) ONW.ui.lockPage(false);
    rb._locked = false;
  };

  /** ボタンの出し入れ(フェーズが変わっても拾えるよう、短い間隔で見る)。出せないフェーズになったら開いている画面も閉じる */
  rb.key = function (g) { const self = rb.visibleSelf(g); return self.map((e, k) => e.chem ? "chem:" + e.chemKey : e.id + (rb.fateAt(g, self, k) || "")).join(",") + "|" + rb.visibleSeen(g).join(","); };   // 運命が（あとから）分かったときも描き直す
  rb.sync = function () {
    const btn = document.getElementById("rb-btn");
    const on = rb.canShow();
    if (btn) btn.hidden = !on;
    if (!on && document.getElementById("rb-overlay")) { rb.close(); return; }
    const g = ONW.game;
    if (!on || !g) return;
    rb.scan(g);   // 開いていなくても、表示された文章から役職を拾っておく（夜の文章が入れ替わっても取りこぼさない）
    if (document.getElementById("rb-overlay")) {   // 開いたまま、演出が終わって新しい役職が表示されたら中身だけ入れ替える
      const key = rb.key(g);
      if (key !== rb._key) { rb._key = key; rb.refresh(); }
    }
  };
  setInterval(rb.sync, 400);
  window.addEventListener("resize", () => { if (document.getElementById("rb-overlay")) rb.fit(); });   // 画面の大きさが変わったら収め直す

  ONW.roleBook = rb;
})(window.ONW);
