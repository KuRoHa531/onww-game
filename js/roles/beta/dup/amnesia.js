/**
 * 記憶喪失: 重複役職・ベータ役職5つ目（作者仕様 2026-12-11。完全新役職）。
 * ・元の役職に重なって「人」に付く重複役職。カードとしては配られず、配役の枚数にも数えない
 *   （酔っ払い・恋人と同じ作法。docs/dup-roles.md）。名前・説明は state.js の COMMON_ROLE_INFO。
 * ・配布時は自分のカードも伏せたまま。夜の始まりに自分のカードが「？？？」でめくれ
 *   （ケミカル重なりは2枚順に）、続いてランダムな2人のカードがめくれて初期役職を知る
 *   （その中にケミカル保持者がいたら、その1人の2役だけが分かり、もう1人は見えない。作者訂正 2026-12-13）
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
 * ・記憶喪失COは禁止（役職COの選択肢には出さない。ほかの役の結果開示では選べるので、配役時は g.coDeck に入れて co.js deckList が役職COのときだけ除く。2026-12-21作者指示）。
 * ・ハッキングと重なっても記憶喪失として自認する（思い込みの表示・操作は出ない）。
 *   ただし知っている2人の役職結果はランダムな嘘になる（作者仕様 2026-12-13。A.known）。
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

  /** 選択・予想しないと勝てないので記憶喪失が付かない役職（作者指定 2026-12-11。復讐者・純愛者・破局師・悪女・キューピッド・フリーターも同日追加。
   *  2026-12-13追加: エージェント・ドッペルゲンガー・コピリスト・シャッフラー・反転者。
   *  ペルソナ・弁護士・代行者は夜昼能力がないので付いてよい） */
  A.NO_ATTACH = ["nanoka", "jester_ghost", "wagerer", "predictor", "bounty_hunter", "detective", "detective_ghost", "vanity", "avenger", "pure_lover", "heartbreaker", "evil_woman", "cupid", "freeter", "proxy_agent", "doppelganger", "copylist", "shuffler", "reverser"];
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
    g.amnesiaFakeInfo = {};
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

  /** ハッキングされているか（銀狼の思い込みが付いているか） */
  A.hacked = (g, id) => !!((g && g.hackRole) || {})[id];
  /** その人の初期2役（ケミカル保持者だけ。役職の並び順で、優先カードは漏らさない） */
  const chemRoles = (g, pid) => {
    if (!(ONW.chemical && ONW.chemical.is(g, pid))) return null;
    const roles = ONW.chemical.rolesOf(g, pid, true);
    return ONW.chemical.displayChem(g, pid, true, roles.map((role) => ({ role }))).map((c) => c.role);
  };
  const entry = (pid, roles) => ({ id: pid, role: roles[0], roles, chem: roles.length > 1,
    cpuRole: roles.find((r) => ONW.ROLE_INFO[r] && ONW.ROLE_INFO[r].team === "wolf") || roles[0] });   // CPUの知識は1役分しか持てないので、人狼陣営の役があればそちらを覚える
  /**
   * 本人に見せる「知っている2人」[{ id, role, roles, chem }]。
   * その中にケミカル保持者がいたら、その1人の2役だけが分かり、もう1人は見えない
   * （作者訂正 2026-12-13。両方ケミカルなら先の1人だけ）。
   * ハッキングされている場合は、同じ形でランダムな役職（嘘）を1回だけ決めて固定する
   * （作者仕様 2026-12-13: 記憶喪失として自認するが、見える結果はランダム。ケミカルなら嘘も2役）。
   * 嘘の候補は盤面＋墓地の初期役職から（思い込み先にならない役職と、本当の役職そのものは除く）。
   */
  A.known = function (g, id) {
    const raw = ((g && g.amnesiaInfo) || {})[id] || [];
    const withRoles = raw.map((k) => ({ k, roles: chemRoles(g, k.id) }));
    const chemAt = withRoles.findIndex((x) => x.roles);
    const real = chemAt >= 0 ? [entry(withRoles[chemAt].k.id, withRoles[chemAt].roles)]
      : raw.map((k) => entry(k.id, [k.role]));
    if (!A.hacked(g, id)) return real;
    g.amnesiaFakeInfo = g.amnesiaFakeInfo || {};
    if (!g.amnesiaFakeInfo[id]) {
      const noFake = (ONW.hack && ONW.hack.NO_FAKE) || [];
      const subs = Object.values(g.chemicalOverlay || {}).map((o) => o && o.initial);
      const pool = [...Object.values(g.initialRoles || {}), ...subs, ...(g.center0 || g.center || [])].filter((r) => r && !noFake.includes(r));
      g.amnesiaFakeInfo[id] = real.map((k) => {
        const cands = pool.filter((r) => !k.roles.includes(r));
        const pick = () => cands.length ? cands[Math.floor(Math.random() * cands.length)] : "villager";
        const roles = k.roles.map(pick);
        const sorted = ONW.chemical ? ONW.chemical.displayChem(g, k.id, true, roles.map((role) => ({ role }))).map((c) => c.role) : roles;
        return entry(k.id, sorted);
      });
    }
    return g.amnesiaFakeInfo[id];
  };
  /** 夜の始まりのめくれ演出の指示（stage.js が受け取る）。chem: 自分がケミカル重なりか。
   *  known: 知っている人 [{ id, role, roles, chem }]（ケミカル保持者がいたらその1人だけで roles が2役） */
  A.reveal = function (g, id) {
    return {
      chem: !!(ONW.chemical && ONW.chemical.is(g, id)),
      known: A.known(g, id).map((k) => ({ id: k.id, role: k.role, roles: k.roles, chem: k.chem })),
    };
  };
  /** 本人に見せる「知っている2人」の文（夜・酔い覚め・情報確認で共用。配布時には出さない） */
  A.knowLines = function (g, id) {
    const nm = (pid) => ((g.players || []).find((q) => q.id === pid) || {}).name || "?";
    const rn = (r) => (ONW.ROLE_INFO[r] || {}).name || r || "?";
    return A.known(g, id).map((k) => `${nm(k.id)} の役職は「${k.roles.length > 1 && ONW.chemical ? ONW.chemical.pairLabel(k.roles) : rn(k.role)}」です。`);
  };
  /** 本人に見せる記憶喪失の説明文 */
  A.selfLines = function (g, id) {
    return ["あなたは記憶喪失です。自分の役職は分かりません。能力は使えず、自動で発動する効果も働きません。", ...A.knowLines(g, id)];
  };
})(window.ONW);
