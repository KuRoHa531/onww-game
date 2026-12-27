/**
 * ギャンブラー（マイクラ版 GAMBLER を参考）: 村人陣営。夜の能力・昼の能力はない。
 *   ・投票するときの票数が、妖狐投票・通常投票・魔界公爵追放会議それぞれで別々に 0〜3 票のどれかになる（作者仕様 2026-12-27。以前は試合ごとに1つの票数を全投票で共用し、追放会議では効いていなかった）。自分の票数は本人にも分からない（結果発表の「(N)」で初めて分かる）。
 *   ・抽選は0〜3票から引く（配分は作者決定 2026-11-29 でマイクラ版 roles.js とは異なる）。【試合開始時に参加者全員ぶんを、投票の種類ごとに引く】（ギャンブラーでない人の分も引いておく）。
 *   ・【票数は役職ではなく「人」につく】g.gamblerWeights[人のID] = { fox, main, duke }。酔っ払い・墓荒らし・ドッペルゲンガー・怪盗などでギャンブラーのカードを持った人は、その人の票数になる。
 *     集計の時点（最終盤面）でギャンブラーを持っていて、酔いが覚めている人だけがその票数。ほかの役職になったら1票に戻る（メイヤーと同じ）。
 *   ・封印の狂人に封印されても票数は変わらない（マイクラ版 vote.js は封印を見ない）。
 *   ・盗賊（thief.js）は、この票数を元に盗む（0票の人からは盗めず失敗）。メイヤーと同じ仕組み（vote.weightOf → ONW.thief.adjust）。
 *
 * 状態: g.gamblerWeights = { 人のID: { fox: 0〜3, main: 0〜3, duke: 0〜3 } }（試合ごとに net.startGame が ONW.gambler.reset で引き直す）
 * 呼び出し: vote.js の vote.weightOf が ONW.gambler.of を呼ぶ。結果発表・PNG・観戦・盗賊・シュレ猫・観察者は weightOf を通るので、ここは1か所だけ。
 * 勝敗の優先度: 村人陣営のまま（docs/victory-priority.md への行の追加は不要）。重複役職の優先度も変わらない。
 * 並び: ROLE_ORDER に gambler は入っている（wiki order 40）。info.sealTarget = true（マイクラ版 YAMINABE_SEAL_TARGET_ROLES に入っている）。observe は付けない（夜の能力なし）。
 * 実装の進み具合は docs/gambler.md（1of4=役職本体 / 2of4=票数の抽選・集計 / 3of4=CPU・観戦・表示 / 4of4=経由パターン・確認・全体zip）。
 */
(function (ONW) {
  /** 票数の抽選（r は 0以上100未満の乱数。テストで差し替えられる） */
  const draw = (r) => { const x = r === undefined ? Math.random() * 100 : r; return Math.min(3, Math.floor(x / 25)); };
  const KINDS = ["fox", "main", "duke"];   // 妖狐投票 / 通常投票 / 魔界公爵追放会議（それぞれ別々に引く）
  /** 試合開始時に、参加者全員ぶんの票数を投票の種類ごとに引く（人につく。役職のカードが動いても変わらない） */
  function reset(g) {
    g.gamblerWeights = {};
    (g.players || []).forEach((p) => {
      const f = ONW.debug && ONW.debug.gamblerWeight ? ONW.debug.gamblerWeight(g, p.id) : undefined;   // デバッグの票数指定（0〜3。指定したら全ての投票でその票数）
      g.gamblerWeights[p.id] = Number.isFinite(f) ? { fox: f, main: f, duke: f } : { fox: draw(), main: draw(), duke: draw() };
    });
    return g.gamblerWeights;
  }
  /** この人の「ギャンブラーとしての票数」（0〜3）。kind: "fox" 妖狐投票 / "duke" 魔界公爵追放会議 / それ以外は通常投票。
   *  まだ引いていない分はその場で引く。旧形式（数値1つ）の保存が残っていたら通常投票の分として引き継ぎ、他は引き直す */
  function of(g, id, kind) {
    const k = KINDS.includes(kind) ? kind : "main";
    g.gamblerWeights = g.gamblerWeights || {};
    let w = g.gamblerWeights[id];
    if (Number.isFinite(w)) w = g.gamblerWeights[id] = { main: w };
    if (!w || typeof w !== "object") w = g.gamblerWeights[id] = {};
    if (!Number.isFinite(w[k])) w[k] = draw();
    return w[k];
  }
  /** 最終盤面でギャンブラーとして票数が決まる人か（酔いが覚めていること。呼び出し側が E / hiddenDrunk を渡す） */
  const active = (g, id) => !!g.currentRoles && (ONW.chemical ? ONW.chemical.hasEff(g, id, ONW.ROLE.GAMBLER) : (ONW.mimic ? ONW.mimic.eff(g, id) : g.currentRoles[id]) === ONW.ROLE.GAMBLER) && !ONW.hiddenDrunk(g, id);

  ONW.gambler = { draw, reset, of, active };

  function cpuClaim(k, g, p, r, i, c) {   // ギャンブラー: 夜の結果はない。本当のギャンブラーはギャンブラーCO（70%）、残りは村人騙り（メイヤーと同じ作り）
    if (Math.random() < 0.7) c.co = "gambler";
    else { const pl = k.plainLie(g, p, r); c.co = pl.co; c.result = pl.result; }
  }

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
    if (fin === "gambler") {
      if (!won) out.push("gambler_loss");
      const w = of(g, id, "main");   // 実績の「3票／0票」は通常投票の票数で見る
      if (w === 3) out.push("gambler_three_votes");
      if (w === 0) out.push("gambler_zero_votes");
    }
    return out;
  }

  ONW.defineRole("gambler", {
    achievements,   // 実績
    cpuClaim,
    info: { sealTarget: true, deck: 104, name: "ギャンブラー", team: ONW.TEAM.VILLAGE, wakeOrder: null, sort: 15.8,
      desc: "夜の能力はありません。投票の票数が、妖狐投票・通常投票・魔界公爵追放会議それぞれで0〜3票のどれかになります。自分の票数は分かりません。" },
    groups: { "transform:light_apostle": 42 },   // 光の使徒の変化先（村人系）。並びは ROLE_ORDER（wiki の order 40）で決まる（番号は所属を表すだけ）
  });
})(window.ONW);
