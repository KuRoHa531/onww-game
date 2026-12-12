/**
 * 記憶喪失: 重複役職・ベータ役職5つ目（作者仕様 2026-12-11。完全新役職）。
 * ・元の役職に重なって「人」に付く重複役職。カードとしては配られず、配役の枚数にも数えない
 *   （酔っ払い・恋人と同じ作法。docs/dup-roles.md）。名前・説明は state.js の COMMON_ROLE_INFO。
 * ・配布時は自分のカードも伏せたまま。夜の始まりに自分のカードが「？？？」でめくれ
 *   （ケミカル重なりは2枚順に）、続いてランダムな2人のカードがめくれて初期役職を知る
 *   （作者要望 2026-12-11。演出は stage.js の amnReveal、文章はめくれ終わってから）。
 * ・勝利条件は元の役職どおり。ただし能力は使えず、自動発動系も働かない。人狼でも相方は分からない。
 *   無効化の中心ゲートは2つ: ONW.hiddenDrunk（自分の役職を知らない人）と
 *   ONW.seal.is / dayBlocked（能力が封じられている人）に記憶喪失を含める。
 *   酔い覚め・封印通知・CPUの酔っ払いCOなど「酔っ払い／封印そのもの」の場所は実状態で判定する。
 * ・役職が入れ替わっても人についていき、新しい役職も分からず昼能力なども使えない
 *   （g.amnesiaOverlay は ROLE_BOUND_KEYS に入れないので、交換・コピー・変化で動かない）。
 * ・選択・予想しないと勝てない役職には付かない（初期役職で判定。NO_ATTACH）。
 *   アサシン・わら人形・ハンターには付く（能力は使わないまま。ランダム選択はしない）。
 * ・配布時点で素の恋人だった場合は認識できない（心中自体はする）。
 *   純愛者などに後から恋人にされた場合は気付ける。
 * ・記憶喪失COは禁止（COの選択肢にも出さない。g.coDeck に入れず co.js deckList でも除く）。
 * ・ハッキングと重なったらハッキング優先（思い込みの表示・操作が勝ち、本当の能力は止まる）。
 *   酔っ払いと重なったら酔いが優先で、覚めたあとは「？？？」＋2人の知識に戻る。
 * ・付け方の設定は酔っ払い型: 人数 g.amnesiaCount ＋枠ごとの確率（assign.js の DUP "amnesia"）。
 *   アドオン（beta:amnesia）がOFFのあいだは一切付かない。付かない役職が混ざると
 *   100%でも人数が欠けることがある（欠けた枠は繰り上がらない）。
 */
window.ONW = window.ONW || {};
(function (ONW) {
  const A = (ONW.amnesia = {});

  /** 記憶喪失が付いている人か */
  A.is = (g, id) => !!(g && g.amnesiaOverlay && g.amnesiaOverlay[id]);
  /** アドオンがONで、記憶喪失を使える設定か */
  A.enabled = (g) => !ONW.addons || ONW.addons.roleEnabled(g, "amnesia");
  /** 記憶喪失が付いている人すべて */
  A.holders = (g) => ((g && g.players) || []).filter((p) => A.is(g, p.id)).map((p) => p.id);
  /** 記憶喪失を消す（黄泉・抹消の人狼。作者決定 2026-12-11。少佐では消えない）。知っている2人の記録は残す。消えたら true */
  A.clear = (g, id) => { if (!A.is(g, id)) return false; delete g.amnesiaOverlay[id]; if (ONW.twins) ONW.twins.mates(g, id).forEach((m) => { delete g.amnesiaOverlay[m]; }); return true; };   // 双子: 片方の記憶喪失が消えたら相方も消える

  /** 選択・予想しないと勝てないので記憶喪失が付かない役職（作者指定 2026-12-11。復讐者・純愛者・破局師・悪女・キューピッド・フリーターも同日追加） */
  A.NO_ATTACH = ["nanoka", "jester_ghost", "wagerer", "predictor", "bounty_hunter", "detective", "detective_ghost", "vanity", "avenger", "pure_lover", "heartbreaker", "evil_woman", "cupid", "freeter"];
  /** その初期役職に記憶喪失が付くか */
  A.eligible = (role) => !!role && !A.NO_ATTACH.includes(role);

  /**
   * 配役が決まったあと（初期役職が分かる時点）に、記憶喪失を付ける人を決める。
   * forced: デバッグ指定の人（確率・人数・付かない役職を無視して全員に付く。枠を使ったものとして数える）。
   * 知る2人は、その時点で決めて g.amnesiaInfo[id] = [{ id, role }] に固定する
   * （自分以外のランダムな2人の初期役職。人数が足りなければその分だけ）。
   */
  A.assign = function (g, forced) {
    g.amnesiaOverlay = {};
    g.amnesiaInfo = {};
    if (!A.enabled(g) && !(forced && forced.length)) return;
    const ids = (g.players || []).map((p) => p.id);
    const forcedIds = (forced || []).filter((id) => ids.includes(id));
    forcedIds.forEach((id) => { g.amnesiaOverlay[id] = true; });
    if (A.enabled(g)) {
      const n = Math.max(0, Math.min(g.amnesiaCount || 0, ids.length));
      const pool = ONW.utils.shuffle(ids.filter((id) => !forcedIds.includes(id)));
      pool.slice(0, Math.max(0, n - forcedIds.length)).forEach((id, i) => {
        if (!A.eligible((g.initialRoles || {})[id])) return;   // 付かない役職の枠は欠ける（繰り上がらない）
        if (Math.random() * 100 < ONW.assign.dupChance(g, "amnesia", forcedIds.length + i)) g.amnesiaOverlay[id] = true;
      });
    }
    A.holders(g).forEach((id) => {
      const others = ONW.utils.shuffle(ids.filter((x) => x !== id));
      g.amnesiaInfo[id] = others.slice(0, 2).map((x) => ({ id: x, role: (g.initialRoles || {})[x] }));
    });
  };

  /** 夜の始まりのめくれ演出の指示（stage.js が受け取る）。chem: 自分がケミカル重なりか。
   *  known: 知っている2人 [{ id, role, chem }]（chem はその人がケミカル保持者か＝バッジ用） */
  A.reveal = function (g, id) {
    return {
      chem: !!(ONW.chemical && ONW.chemical.is(g, id)),
      known: ((g.amnesiaInfo || {})[id] || []).map((k) => ({ id: k.id, role: k.role, chem: !!(ONW.chemical && ONW.chemical.is(g, k.id)) })),
    };
  };
  /** 本人に見せる「知っている2人」の文（夜・酔い覚め・情報確認で共用。配布時には出さない） */
  A.knowLines = function (g, id) {
    const nm = (pid) => ((g.players || []).find((q) => q.id === pid) || {}).name || "?";
    const rn = (r) => (ONW.ROLE_INFO[r] || {}).name || r || "?";
    return ((g.amnesiaInfo || {})[id] || []).map((k) => `${nm(k.id)} の役職は「${rn(k.role)}」です。`);
  };
  /** 本人に見せる記憶喪失の説明文 */
  A.selfLines = function (g, id) {
    return ["あなたは記憶喪失です。自分の役職は分かりません。能力は使えず、自動で発動する効果も働きません。", ...A.knowLines(g, id)];
  };
})(window.ONW);
