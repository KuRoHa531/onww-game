/**
 * 独裁者（村人陣営・昼能力）: WEB版で最初の「昼能力」の役職。
 *   昼の議論中に「昼能力」ボタンから、生きている自分以外の1人を選んで確定すると、議論を打ち切って（投票はせず）選んだ相手だけを処刑する。
 *   マイクラ版（minecraftver.mcpack の main.js / vote.js）の独裁者に合わせる。
 *
 * 【仕様（マイクラ版どおり）】
 *   ・使えるのは、最終盤面で独裁者を持っていて（酔っ払いは酔いが覚めてから）、生きている人だけ。昼に1回だけ。昼のタイマーが動き出す前(変化公開・新聞の紙が出ている間)は使えない。
 *   ・選べるのは、生きている自分以外の人。
 *   ・使った瞬間に議論・投票は終わり、結果発表へ（妖狐投票もしない）。票は「独裁者 → 対象」の1票だけが入った扱い（マイクラ版の game.votes[独裁者] = 対象）。
 *   ・処刑されるのは対象だけ。タフガイ(はじき返す・次点はいないので誰も死なない)・人狼王(他に人狼判定の人がいればガード)は通常の追放と同じ。従者は身代わりになる（2026-11-17 ユーザー指定。対象がご主人なら従者が代わりに処刑され、結果発表で身代わり演出が出る。クーデターは身代わりなし。少佐の身代わりは働かない）。
 *   ・処刑後の連鎖（道連れ・恋人の心中・アサシン・賞金稼ぎなど）と勝敗は、通常の追放と同じ。
 *   ・反逆の狂人（js/roles/wolf/mad/rebel_madman.js）がいるとクーデターになる: 独裁を宣言した瞬間、選んだ相手ではなく独裁者本人が処刑される（ONW.rebel.coupFor が判定。選ばれたのが反逆の狂人本人のときは反転しない）。
 *     g.dictator.target は「実際に処刑される人」（クーデターなら独裁者本人）、g.dictator.chosen は独裁者が選んだ相手。
 *
 * 状態: g.dictator = null | { by: 独裁者のID, target: 実際に処刑される人のID, chosen: 独裁者が選んだ人のID, coup: クーデターか, rebels: クーデターを起こした反逆の狂人のID[] }（試合ごとに net.startGame が null に戻す）
 * 呼び出し: net.js の hostDictate(ホスト) → ONW.dictator.canUse / targets / declare。vote.js の resolveElimination は g.dictator を見て、クーデター以外は従者の身代わりを働かせ、少佐の身代わりは飛ばす。
 */
(function (ONW) {
  const R = () => ONW.ROLE;
  const isDead = (g, id) => (g.deadIds || []).includes(id);

  /** 独裁者の昼能力を使える人か（最終盤面の役職が独裁者・酔いが覚めている・生きている・まだ誰も独裁していない・昼の議論中でタイマーが動いている） */
  const limit = (g, id) => (ONW.carmen ? ONW.carmen.dayUses(g, id) : 1);
  const pendingOf = (g) => (g && g.dictatorPending) || null;
  function canUse(g, id) {
    if (!g || g.dictator || g.allDeadSkip) return false;
    const pend = pendingOf(g);
    if (pend && pend.by !== id) return false;   // 1人目を宣言済みで2人目待ちの間、別の独裁者は使えない
    if ((pend ? 1 : 0) + (ONW.carmen && ONW.carmen.dayFails ? ONW.carmen.dayFails(g, id) : 0) >= limit(g, id)) return false;
    if (g.phase !== ONW.PHASE.ONLINE_DAY || g.dayStartId) return false;   // 昼のタイマーが動き出す前（変化公開・新聞・麻婆豆腐・暴露の紙を出している間）は使えない
    if (!g.currentRoles || ONW.mimic.actRole(g, id, g.currentRoles[id]) !== R().DICTATOR) return false;   // 模倣の人狼が独裁者を模倣していても使える
    if (ONW.seal && ONW.seal.dayBlocked(g, id)) return false;   // 封印の狂人に封印されている: 昼能力は使えない（2of4）
    if (ONW.hiddenDrunk(g, id) || isDead(g, id)) return false;
    return targets(g, id).length > 0;
  }
  /** 独裁で処刑できる人（生きている自分以外） */
  function targets(g, id) {
    const pend = pendingOf(g), chosen = pend && pend.by === id ? (pend.chosenList || []) : [];
    const list = (g.players || []).map((p) => p.id).filter((x) => x !== id && !isDead(g, x) && !chosen.includes(x));   // 2人目は1人目と別の人
    return ONW.proxyAgent ? ONW.proxyAgent.adjustTargets(g, id, list) : list;
  }
  /**
   * 独裁を宣言する（g.dictator を決め、独裁者→対象の1票を入れる）。通信・画面の処理は net.js 側。
   * 戻り値: 記録した { by, target }
   */
  function declare(g, id, target) {
    const cp = ONW.rebel ? ONW.rebel.coupFor(g, id, target) : null;   // 反逆の狂人がいればクーデター（独裁の反転）
    const forced = cp ? cp.forced : target;                           // 実際に処刑される人: 通常は選んだ相手 / クーデターなら独裁者本人
    const pend = pendingOf(g);
    // カルメンで2回使える独裁者: クーデターでなければ1人目を記録して議論を続け、もう1人選べる（マイクラ版 dictatorForcedTargetIds）
    if (!pend && !cp && limit(g, id) > 1 + (ONW.carmen && ONW.carmen.dayFails ? ONW.carmen.dayFails(g, id) : 0)) {
      g.dictatorPending = { by: id, targets: [forced], chosenList: [target], rebels: [] };
      return { ...g.dictatorPending, pending: true, target: forced, chosen: target, coup: false };
    }
    const targets = [...new Set([...(pend ? pend.targets : []), forced])];
    const chosenList = [...(pend ? pend.chosenList : []), target];
    g.dictatorPending = null;
    g.dictator = { by: id, target: targets[0], targets, chosen: chosenList[0], chosenList, coup: !!cp, rebels: cp ? cp.ids.slice() : [] };
    g.votes = { [id]: targets[0] };   // 2人目は vote.resolveElimination が g.dictator.targets から追放対象に加える
    return g.dictator;
  }
  /** 昼が終わる時点で2人目が未選択なら、1人目だけで独裁を確定する */
  function finalizePending(g) {
    const pend = pendingOf(g); if (!pend) return null;
    g.dictatorPending = null;
    g.dictator = { by: pend.by, target: pend.targets[0], targets: pend.targets.slice(), chosen: pend.chosenList[0], chosenList: pend.chosenList.slice(), coup: false, rebels: [] };
    g.votes = { [pend.by]: pend.targets[0] };
    return g.dictator;
  }

  ONW.dictator = { canUse, targets, declare, finalizePending, pendingOf, limit };

    /** 実績（マイクラ版 stats.js の判定に合わせる） */
  function achievements(g, id, won) {
    const out = [], ini = (g.initialRoles || {})[id], fin = (g.currentRoles || {})[id];
    const has = (r) => ini === r || fin === r;
    const roleOf = (pid) => (g.currentRoles || {})[pid] ?? (g.initialRoles || {})[pid];
    const teamKey = (r) => { if (r === "doppelganger") return "third"; const t = r && ONW.ROLE_INFO[r] && ONW.ROLE_INFO[r].team; return t === ONW.TEAM.WOLF ? "wolf" : t === ONW.TEAM.THIRD ? "third" : "village"; };
    const teamOfP = (pid) => teamKey(roleOf(pid));
    const exiled = (pid) => (g.executed || []).includes(pid);
    const dead = ONW.vote && ONW.vote.deadSet ? ONW.vote.deadSet(g) : new Set(g.deadIds || []);
    const players = g.players || [];
    if (fin === "dictator" && g.dictator && g.dictator.by === id && g.dictator.target && g.dictator.target !== id) out.push("dictator_execute");
    return out;
  }

  ONW.defineRole("dictator", {
    coResult: { kind: "dictator", form: "target", targetLabel: "独裁処刑した相手",
      pickPlayer: (id, K) => [K.nameOf(id) + "を独裁処刑しました。", { kind: "dictator", target: id }, null, "disclose", K.nameOf(id) + "を独裁処刑"] },

    achievements,   // 実績
    info: { sealTarget: true, deck: 64, name: "独裁者", team: ONW.TEAM.VILLAGE, wakeOrder: null, sort: 17.8,
      desc: "夜の能力はありません。昼の議論中に「昼能力」ボタンから独裁を宣言すると、すぐに議論を打ち切り（投票はしません）、選んだ相手だけを処刑します。従者がご主人の身代わりになることがあります（クーデターのときは身代わりになれません）。使えるのは酔いが覚めたあとの昼に1回だけで、最終的に独裁者を持っている人が使えます。" },
    groups: { "transform:light_apostle": 25 },   // 光の使徒の変化先（村人系）

    // 結果発表の演出（stage.js の startResult / skipResult が引く）
    //   open : 独裁処刑のときだけ、「投票の結果」の代わりに最初に出る。独裁者のカードがめくれる → 「独裁宣言!」と議論を打ち切る
    //          → 処刑対象のカードに印が付く（そのあと、通常の追放と同じ流れで対象のカードがめくれ、「独裁処刑」と表示される。タフガイ・人狼王のガードもそのまま働く）
    //   skip : スキップ時の最終形（独裁者に「独裁」、はじかれて生き残った対象に「処刑対象」） / clear: 衝撃を片付ける
    stageResult: {
      open: { order: 1, run(R) {
        const d = R.res.dictator;
        if (!d || d.coup) return false;   // クーデターのときは反逆の狂人の役職ファイル（rebel_madman.js）の open が演出する
        const { P, later, setCap, esc, paint, G, up, gx, badge } = R;
        const k = P(d.byId), tks = (d.targetIds && d.targetIds.length ? d.targetIds : [d.targetId]).map(P), t0 = R.t;
        const h = R.res.history.find((q) => q.id === d.byId), role = (h && h.role) || d.role || "dictator";
        later(() => { setCap(`<div class="res-cap__t t-village">独裁者</div><div>${esc(d.by)} のカードがめくれる…</div>`); up[k] = role; paint(G()); }, t0);
        later(() => { setCap(`<div class="res-cap__t t-village">独裁宣言!</div><div>${esc(d.by)} が議論を打ち切った</div>`); gx[k] = "dictdecree"; badge[k] = "独裁!"; dcBurst(R, k); paint(G()); }, t0 + 1300);
        later(() => { setCap(`<div class="res-cap__t t-wolf">独裁処刑</div><div>${esc(d.by)} → ${esc(d.target)}</div>`); }, t0 + 2600);
        later(() => { tks.forEach((tk) => { gx[tk] = "dicttarget"; badge[tk] = "処刑対象"; dcBurst(R, tk); }); paint(G()); }, t0 + 3300);
        later(() => { delete gx[k]; tks.forEach((tk) => { delete gx[tk]; delete badge[tk]; }); badge[k] = "独裁"; paint(G()); }, t0 + 4500);
        R.t = t0 + 4800;
        return true;
      } },
      skip(R) {
        const d = R.res.dictator;
        if (!d || d.coup) return;   // クーデターのときは反逆の狂人の役職ファイル(rebel_madman.js)の skip と、履歴の「クーデター」の札に任せる
        R.badge[`p:${d.byId}`] = "独裁";
        (d.targetIds && d.targetIds.length ? d.targetIds : [d.targetId]).forEach((tid) => {
          const h = R.res.history.find((q) => q.id === tid);
          const subbed = (R.res.servantSubs || []).some((x) => x.masterId === tid);
          if (h && !h.dead && !subbed && !R.badge[`p:${tid}`]) R.badge[`p:${tid}`] = "処刑対象";
        });
      },
      clear(R) { document.querySelectorAll(".dc-burst").forEach((e) => e.remove()); if (R && R.gx) Object.keys(R.gx).forEach((k) => { if (/^dictdecree|^dicttarget/.test(R.gx[k])) delete R.gx[k]; }); },
    },
  });

  /** 席 k のカードの画面上の位置(中心)。なければ null */
  function center(R, k) {
    const t = R.$t(), c = t && t.querySelector(`.tb-seat[data-k="${k}"] .tb-card`);
    if (!c) return null;
    const r = c.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  /** 衝撃の輪: 席 k のカードの上に、広がる輪を出す */
  function dcBurst(R, k) {
    const c = center(R, k);
    if (!c) return;
    const el = document.createElement("div");
    el.className = "dc-burst";
    el.style.left = c.x + "px"; el.style.top = c.y + "px";
    el.innerHTML = `<i class="dc-ring"></i><i class="dc-ring dc-ring2"></i>`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1400);
  }
})(window.ONW);
