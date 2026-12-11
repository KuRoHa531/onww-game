/**
 * roles/wolf_base.js  ── 人狼系(人狼・大狼・白狼・豆腐の人狼・アサシン・一匹狼・忘却の人狼)で共有する夜の処理
 * 役職ではなく共有部品。各人狼ファイルが ONW.wolfKit から必要なものを取って defineRole に渡す。
 */
window.ONW = window.ONW || {};

(function (ONW) {
  const wolfNames = (g, self) => ONW.wolfLookIds(g, self).map((id) => { const n = (g.players.find((q) => q.id === id) || {}).name; return ONW.chemical && ONW.chemical.tagName ? ONW.chemical.tagName(g, id, n) : n; });
  const hidePartners = (g, id, role) => !!(ONW.copylist && ONW.copylist.hideWolfPartners && ONW.copylist.hideWolfPartners(g, id, role));   // コピリスト由来の人狼系は相方が見えない（マイクラ版 hidePartners。統率・模倣は除く）

  ONW.wolfKit = {
    /** 夜の始まり: 仲間の人狼を知る（スパイも🐺として見える = ONW.WOLF_LOOK）(人狼・大狼・白狼・豆腐の人狼・アサシン) */
    nightMsg(c, p, r) {
      const g = c.g;
      let text = "", text2 = "", note = "", bigGraves = null, cultWolves = null;
      const hide = hidePartners(g, p.id, r);
      const mates = hide ? [] : wolfNames(g, p.id);
      text = hide ? "" : mates.length ? `仲間の人狼: ${mates.join("、")}` : "仲間の人狼はいません。";
      const mateIds = hide ? [] : ONW.wolfLookIds(g, p.id);
      if (r === "white_wolf") note = "あなたは占い師に占われると村人と出ます。";
      if (r === "mirage_wolf") note = "あなたは占い師・狂った占い師・心眼の人狼・感覚の占い師からは、盤面にあり得るランダムな役職に見えます（自分が何に見えるかは分かりません）。墓地にいても同じです。";
      if (r === "assassin") note = "あなたが追放されたら、自分以外の全員から1人を選びます。選んだ相手がマーリンなら、人狼陣営の逆転勝利です。";
      if (r === "tofu_wolf") note = "あなたは1票でも入ると、つられる人と一緒にめくられてメンタル崩壊します。ただし麻婆の人狼がいる間は、1票ではメンタル崩壊せず、2票持ちになります。";
      if (r === "mapo_wolf") note = "麻婆の人狼と豆腐の人狼が同時にいるとき、麻婆豆腐が完成し、豆腐の人狼は1票ではメンタル崩壊せず2票持ちになります。";
      if (r === "observer_wolf") note = "朝のあとの待機時間に、昨夜だれが誰（どの墓地）に能力を使っていたかが分かります（能力を使った役職は分かりません）。昼の情報確認からも見返せます。";
      if (r === "mind_wolf") note = "昼の議論中に、昼能力ボタンから対象1人を選ぶと、その人の最終役職（そのときのカード）が分かります。妖狐を見抜いても呪殺しません。";
      if (r === "eraser_wolf") note = "夜に1人を選ぶと、昼になる前にその人の役職を抹消します（人狼系は人狼、狂人系は狂人、それ以外は村人になり、重複役職も消えます）。対象がロックされていると失敗します。";
      if (mateIds.length) cultWolves = mateIds;   // 夜の始まりに、仲間の人狼のカードが表になって🐺が出る（狂信者と同じ演出）
      if (r === "big_wolf") {   // 大狼: 墓地カードをすべて確認（配役直後の墓地）
        bigGraves = g.center0.slice();
        text2 = `墓地: ${bigGraves.map((cr, i) => `${i + 1}枚目「${c.rn(cr)}」`).join(" ")}`;
      }
      return { text, text2, note, bigGraves, cultWolves };
    },
    /** 墓荒らし・ドッペルで人狼系を手にしたとき(一匹狼も同じ関数。忘却の人狼は何も見えないので使わない) */
    got(c, p, got, rev, opts) {
      const t = ONW.roleKit.gotTools(c, p, rev, opts), g = c.g, hold = c.hold, rn = c.rn;
      const hide = hidePartners(g, p.id, got);
      const ids = got === "lone_wolf" || hide ? [] : t.wolfIds(p.id);
      if (!hide) hold(p.id, ids.length ? `仲間の人狼: ${t.names(ids)}` : "仲間の人狼はいません。");
      if (got === "lone_wolf") {
        // 一匹狼は従来どおり（誰も見えない）
      } else {
        // 人狼系: 朝に自分の人狼（と墓荒らしなら墓地の墓荒らし）が同時に表になり、初期役職の別の人狼に🐺が出る。大狼はさらに他の墓地の初期役職が見える
        const peek = ids.map((id) => ({ k: `p:${id}`, role: "__wolf" }));
        if (got === "big_wolf") {
          const graves = t.seeGraves(t.i);
          hold(p.id, `墓地: ${graves.map(([j, cr]) => `${j + 1}枚目「${rn(cr)}」`).join(" ")}`);
          graves.forEach(([j, cr]) => peek.push({ k: `g:${j}`, role: cr }));
        }
        t.both(t.eff());
        t.setPeek(peek, 380);
      }
    },
    /** 酔い覚め: 仲間の人狼(大狼は墓地も) */
    soberLines(c, id, fin) {
      const g = c.g, rn = c.rn, hide = hidePartners(g, id, fin);
      const wolves = hide ? [] : ONW.wolfLookIds(g, id).map((x) => { const n = (g.players.find((q) => q.id === x) || {}).name; return ONW.chemical && ONW.chemical.tagName ? ONW.chemical.tagName(g, x, n) : n; });
      const graves = () => `墓地: ${g.center0.map((cr, i) => `${i + 1}枚目「${rn(cr)}」`).join(" ")}`;
      return [...(hide ? [] : [wolves.length ? `仲間の人狼: ${wolves.join("、")}` : "仲間の人狼はいません。"]), ...(fin === "big_wolf" ? [graves()] : [])];
    },
    /** 酔い覚めの演出: 仲間の人狼のカードに🐺(大狼は墓地も) */
    soberPeek(c, id, fin) {
      const g = c.g, pk = {};
      const ids = hidePartners(g, id, fin) ? [] : ONW.wolfLookIds(g, id);
      if (ids.length) pk.wolves = ids;
      if (fin === "big_wolf") pk.graves = g.center0.slice();
      return pk;
    },
  };
})(window.ONW);
