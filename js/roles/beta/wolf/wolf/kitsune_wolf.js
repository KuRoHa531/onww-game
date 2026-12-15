/**
 * 狐狼（きつねおおかみ）: 人狼陣営・ベータ役職3つ目（作者仕様 2026-12-10。完全新役職）。
 *   ・人狼系（groups の wolf）。夜に自分で使う能力はない（仲間の人狼の確認＝人狼系共通と、妖狐の知識だけ）。
 *   ・占い結果は妖狐（seerSees: "fox"）。
 *   ・占われると呪殺される: 妖狐・狐憑きと同じ呪殺グループ（fox.js の ONW.fox.isFoxLike に狐狼を足した。
 *     呪殺の判定・待機時間の🦊演出・昼の呪殺・昼中死亡は、妖狐の仕組みがそのまま狐狼にも効く）。
 *     ただし気まぐれな占い師に占われた場合は例外（作者仕様 2026-12-10）: 気まぐれな占い師は本当の役職（狐狼）を
 *     見るので、狐狼は妖狐としてではなく【狐狼として】呪殺される（fox.js の foxInspectTrue / isKwCurse。
 *     カードは🦊ではなく狐狼の面でめくれる。死亡の種類・札は妖狐と同じ "fox"／「呪殺」）。
 *   ・妖狐投票でも死亡する: 妖狐投票の対象（foxvote.js の living が isFoxLike を見る）には狐狼が入る。
 *     ただし発生条件（トリガー）からは狐狼は外れている（foxvote.js の triggers）: 狐狼単体では妖狐投票は
 *     発生せず、妖狐・狐憑きが生きていて発生した妖狐投票で最多得票（同数最多も）なら追放されて死亡する
 *     （作者の公式説明文 2026-12-10 で確定。?v=246 の初期実装は狐憑きの前例で単体でも発生させていた）。
 *     ただし勝敗は人狼陣営のまま（死んでも陣営の勝利には参加する。妖狐のように
 *     勝利条件を失うのは妖狐・背徳者だけ＝vote.js の作法どおり）。
 *     黒狐は対象にも発生条件にも入るため、黒狐単体でも妖狐投票は発生する（作者訂正 2026-12-12）。
 *   ・常に妖狐・黒狐が誰か分かる: 夜の始まりに、初期役職が妖狐の参加者が分かる（背徳者の妖狐の気配と
 *     同じ作法: 本人への文＋対象のカードが🦊でめくれる foxMates）。黒狐も同じく分かる
 *     （分かる対象の判定は foxIds / blackFoxIds に集約）。
 *     子狐・狐憑きは分からない（狐憑きは対象に入れない。背徳者は狐憑きも区別がつかず「妖狐」に見えるが、
 *     狐狼は本物の妖狐だけを見分ける）。
 *   ・人狼陣営の相方関係は人狼系共通（ONW.wolfKit）: 夜に仲間の人狼が分かり、他の人狼・統率の人狼・
 *     魔界公爵などからも人狼として見える（WOLF_KIND / WOLF_LOOK）。
 *   ・シナジー: 狐狼が出る闇鍋には、妖狐も最低1枚出す（roles.js の SYNERGY_RULES に追加）。
 *   ・変化候補（作者指定＋既存慣例）:
 *     闇の化身○（groups）/ 模倣の人狼○（NON_MIMICABLE に無い。模倣した人は狐の知識も合流する＝
 *     mimic_wolf.js の合流の作法。呪殺は最終役職で判定するので模倣の人狼は呪殺されない＝狐憑きを
 *     模倣したときと同じ）/ ペルソナ○（EXCLUDED に無い。狐狼の仮面を被ったペルソナが占われると、
 *     結果は妖狐（仮面の seerSees を通す）だが、呪殺は最終役職で判定するのでペルソナは呪殺されない
 *     ＝妖狐の仮面と同じ扱い）/ シャッフラー×（shuffler.js の BLOCKED に追加）/
 *     ラッキーブロック×（lucky_block.js の NAMED_EXCLUDED と、呪殺カテゴリ CURSED に追加）/
 *     光の使徒×・銀色の影×（陣営が違うので変化先に入らない）/ コスプレイヤー×（ELIGIBLE に無い）/
 *     クローン×（思い込みは村人陣営だけ）。
 *   ・封印対象ではない（妖狐・狐憑き・背徳者と同じく、狐系の役職には info.sealTarget を付けない）。
 *   ・酔っ払い: 酔っている間は情報が出ず、酔い覚めで仲間の人狼＋妖狐の知識が届く（人狼系共通＋背徳者と同じ作法）。
 *   ・ハッキング: 狐狼と思い込んだ人には、銀狼の偽UIで偽の仲間の人狼＋偽の妖狐（人数だけ本物の配役どおり、
 *     顔ぶれはランダム。背徳者と思い込んだ人の作法）が出る（silver_wolf.js の baseView の kitsune_wolf 分岐）。
 *     本物の狐狼がハッキングされている間は本物の情報は出ない（共通仕組み）。
 *   ・CPU: 妖狐が誰か覚える（cpuInit / cpuLearn）。CO は人狼陣営の共通の騙り（cpuClaim なし＝統率の人狼と同じ）。
 *   ・実績: 作者指定が無いので追加しない。
 */
(function (ONW) {
  const ID = "kitsune_wolf";
  const K = ONW.wolfKit;
  const nm = (g, id) => (g.players.find((q) => q.id === id) || {}).name || "?";

  /** 狐狼が分かる相手: 初期役職が妖狐・黒狐の参加者（自分は除く）。
   *  子狐・狐憑きは分からない（対象に入れない）。墓地の妖狐・黒狐は「誰か」ではないので含めない */
  const idsOf = (g, self, role) => (g.players || []).filter((q) => q.id !== self && (ONW.chemical ? ONW.chemical.rolesOf(g, q.id, true) : [(g.initialRoles || {})[q.id]]).includes(role)).map((q) => q.id);
  const foxIds = (g, self) => idsOf(g, self, "fox");
  const blackFoxIds = (g, self) => idsOf(g, self, "black_fox");
  const tag = (g, id) => (ONW.chemical && ONW.chemical.tagName ? ONW.chemical.tagName(g, id, nm(g, id)) : nm(g, id));
  /** 本人への知識の文（情報確認に載る形） */
  const foxText = (g, self) => {
    const f = foxIds(g, self), b = blackFoxIds(g, self);
    return [f.length ? `妖狐は ${f.map((id) => tag(g, id)).join("、")} です。` : "妖狐はいません。",
      b.length ? `黒狐は ${b.map((id) => tag(g, id)).join("、")} です。` : null].filter(Boolean).join("");
  };

  /** 結果発表の「役職情報」の行（最終役職が狐狼の人だけ。「していました」形で、情報確認とは別版） */
  function lines(g, nm2) {
    return (g.players || []).filter((p) => (g.currentRoles || {})[p.id] === ID).map((p) => {
      const ids = foxIds(g, p.id), bids = blackFoxIds(g, p.id);
      const fox = ids.length
        ? `狐狼 ${nm2(p.id)} は ${ids.map((x) => nm2(x)).join("、")} が妖狐だと知っていました。`
        : `狐狼 ${nm2(p.id)} は妖狐がいないと知っていました。`;
      return bids.length ? `${fox} ${bids.map((x) => nm2(x)).join("、")} が黒狐だと知っていました。` : fox;
    });
  }
  /** CPU: 妖狐が誰か覚える（妖狐投票などで「妖狐」と扱えるように） */
  const cpuLearn = (g, id, k) => { foxIds(g, id).forEach((fid) => { k.infoOf(g, id).known[fid] = "fox"; }); blackFoxIds(g, id).forEach((fid) => { k.infoOf(g, id).known[fid] = "black_fox"; }); };

  ONW.kitsuneWolf = { foxIds, blackFoxIds, foxText, lines };

  ONW.defineRole(ID, {
    coResult: { kind: "kitsune_wolf", form: "partners", partnerHint: "妖狐と黒狐を選んでください。いなければそのまま確定します。", noneLabel: "妖狐・黒狐はいないで確定",
      partnersDone: (sel, K) => [sel.length ? "妖狐・黒狐は " + sel.map((id) => K.nameOf(id)).join("、") + " でした。" : "妖狐・黒狐はいませんでした。", { kind: "kitsune_wolf", targets: sel }, null, "disclose", sel.length ? sel.map((id) => K.nameOf(id) + " → 妖狐系").join("、") : "妖狐系なし"] },

    info: { deck: 185, name: "狐狼", team: ONW.TEAM.WOLF, wakeOrder: 10, sort: 69,
      desc: "占われると妖狐として呪殺されます。\n狐狼単体で妖狐投票は発生しませんが\n妖狐投票でも死亡します。\n妖狐と黒狐が誰かが常にわかります。" },
    seerSees: "fox",   // 占われたときに見える役職（妖狐）
    groups: { wolf: 10, "transform:dark_avatar": 10 },   // 人狼系（闇の化身の変化先）
    /** 夜の始まり: 仲間の人狼（人狼系共通）＋妖狐の知識（文＋妖狐のカードが🦊でめくれる。背徳者と同じ受け皿 foxMates） */
    nightMsg(c, p, r) {
      const g = c.g, base = K.nightMsg(c, p, r), ids = [...foxIds(g, p.id), ...blackFoxIds(g, p.id)];
      return { ...base, lines: [foxText(g, p.id)], foxMates: ids.length ? ids : null };
    },
    /** 墓荒らし・ドッペルゲンガーで狐狼を手にしたとき: 仲間の人狼＋妖狐の知識（朝に🐺と🦊がめくれる） */
    got(c, p, got, rev, opts) {
      const t = ONW.roleKit.gotTools(c, p, rev, opts), g = c.g;
      const hide = !!(ONW.copylist && ONW.copylist.hideWolfPartners && ONW.copylist.hideWolfPartners(g, p.id, got));
      const mates = hide ? [] : t.wolfIds(p.id), foxes = [...foxIds(g, p.id), ...blackFoxIds(g, p.id)];
      if (!hide) c.hold(p.id, mates.length ? `仲間の人狼: ${t.names(mates)}` : "仲間の人狼はいません。");
      c.hold(p.id, foxText(g, p.id));
      t.both(t.eff());
      t.setPeek([...mates.map((id) => ({ k: `p:${id}`, role: "__wolf" })), ...foxes.map((id) => ({ k: `p:${id}`, role: "__foxsee" }))], 380);
    },
    /** 酔い覚め: 仲間の人狼（人狼系共通）＋妖狐の知識 */
    soberLines(c, id, fin) {
      return [...K.soberLines(c, id, fin), foxText(c.g, id)];
    },
    /** 酔い覚めの演出: 仲間の人狼は🐺、妖狐は🦊でめくれる */
    soberPeek(c, id, fin) {
      const pk = K.soberPeek(c, id, fin), ids = [...foxIds(c.g, id), ...blackFoxIds(c.g, id)];
      if (ids.length) pk.foxes = ids;
      return pk;
    },
    cpuInit: cpuLearn,   // CPU: 妖狐を知っている
    cpuLearn,
  });
})(window.ONW = window.ONW || {});
