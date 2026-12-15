/**
 * 麻婆の人狼（マイクラ版 MAPO_WOLF を参考）: 人狼陣営の「人狼系」。夜は人狼と同じく仲間の人狼が分かり、占い・判定・勝利条件も人狼と同じ。
 * 盤面にいる間の効果:
 *   ・豆腐の人狼は「1票でメンタル崩壊」しなくなり、最多得票のときだけ追放される（js/vote.js / wolf_king.js）
 *   ・豆腐の人狼は2票持ちとして数えられる（js/vote.js）
 *   ・昼の始まりに、麻婆の人狼と豆腐の人狼が両方いると「麻婆豆腐が完成しました」の演出が出る（このファイルの dayAnnounce。変化公開 → 新聞 → 麻婆豆腐 → 昼タイマー開始(パン屋)）
 *   ・闇鍋では、麻婆の人狼が出たら豆腐の人狼も必ず出る（js/roles.js の SYNERGY_RULES）
 *   ・闇鍋では、さらに麻婆豆腐の3票に対抗できる役職（市長・番犬・保安官・交換者・独裁者のどれか1枚）も盤面(プレイヤー+墓地)に必ず出る（js/roles.js の ONW.MAPO_COUNTER_ROLES。候補を足すときはそこに1つ足す）
 */
(function (ONW) {
  const K = ONW.wolfKit;
  /** 麻婆の人狼と豆腐の人狼が、どちらも最終盤面で酔いが覚めている人としているか。1試合1回だけ完成する */
  const hasMapo = (g) => g.players.some((p) => ONW.mimic.eff(g, p.id) === ONW.ROLE.MAPO_WOLF && !ONW.hiddenDrunk(g, p.id) && !ONW.seal.is(g, p.id));
  const hasTofu = (g) => g.players.some((p) => ONW.mimic.eff(g, p.id) === ONW.ROLE.TOFU_WOLF && !ONW.hiddenDrunk(g, p.id));   // 豆腐の人狼も、酔いが覚めてから数える（酔い覚めの瞬間に完成の演出が出る）
  function announce(c) {
    const g = c.g;
    if (g.mapoAnnounced || !hasMapo(g) || !hasTofu(g)) return false;
    g.mapoAnnounced = true;
    return true;
  }
  /** viewer の目線で、本物の麻婆豆腐の完成が見えるか: 銀狼にハッキングされた人は、自分を麻婆・豆腐として数えない（本当は麻婆の人狼でも、思い込んでいる別の役職の目線ではなかったことになる） */
  const realFor = (g, vid) => {
    if (!ONW.hack || !ONW.hack.isFakeUi(g, vid)) return true;
    const has = (role, sealOk) => g.players.some((p) => p.id !== vid && ONW.mimic.eff(g, p.id) === role && !ONW.hiddenDrunk(g, p.id) && (sealOk || !ONW.seal.is(g, p.id)));
    return has(ONW.ROLE.MAPO_WOLF, false) && has(ONW.ROLE.TOFU_WOLF, true);
  };
  /** 完成の演出を全員へ。ハッキングされた人は、その人の目線（麻婆の人狼と思い込んでいて偽の仲間が見えていれば、偽の完成が本人にだけ1回出る）。docs/silver-wolf.md */
  function sendMapo(c, real, late) {
    const g = c.g;
    if (!real && !(ONW.hack && g.players.some((q) => ONW.hack.isFakeUi(g, q.id)))) return;   // 本物もなく、ハッキングされた人もいなければ何も送らない
    const m = late ? { t: "mapo", late: true } : { t: "mapo" };
    c.sendAll((p) => {
      if (!ONW.hack || !ONW.hack.isFakeUi(g, p.id)) return real ? m : { t: "noop" };
      if (real && realFor(g, p.id)) return m;
      return ONW.hack.fakeBanner(g, p.id, "mapo", false) ? { t: "noop" } : ONW.hack.fakeBanner(g, p.id, "mapo", true) ? m : { t: "noop" };
    });
    if (real) c.sendSpec({ ...m, quiet: true });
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
    const wolfPartners = (pid) => players.filter((q) => q.id !== pid && (teamOfP(q.id) === "wolf" || (g.promotedWolfIds || []).includes(q.id))).map((q) => q.id);
    const voteTeam = () => { const t = (g.votes || {})[id]; return t ? teamOfP(t) : null; };
    const chainTargets = (pid) => Object.keys(g.chainBy || {}).filter((v) => (g.chainBy || {})[v] === pid && (g.chainKind || {})[v] === "tomo");
    if (fin === "mapo_wolf") {
      const tofuIn = players.some((q) => q.id !== id && ONW.mimic.eff(g, q.id) === "tofu_wolf");   // 模倣の人狼は模倣先の役職として在場を数える（マイクラ版 hasEffectRoleInPlay 準拠）
      if (!tofuIn) out.push("mapo_no_tofu");
      if (g.mapoAnnounced && tofuIn) out.push("mapo_complete");
    }
    return out;
  }

  ONW.defineRole("mapo_wolf", {
    coResult: { kind: "mapo_wolf", form: "partners", partnerHint: "相方の人狼がいたら選んでください。いなければそのまま確定します。", noneLabel: "人狼はいないで確定",
      partnersDone: (sel, K) => [sel.length ? "人狼は " + sel.map((id) => K.nameOf(id)).join("、") + " でした。" : "人狼はいませんでした。", { kind: "mapo_wolf", targets: sel }, null, "disclose", sel.length ? sel.map((id) => K.nameOf(id) + " → 人狼").join("、") : "人狼なし"] },

    achievements,   // 実績
    info: { sealTarget: true, deck: 50, name: "麻婆の人狼", team: ONW.TEAM.WOLF, wakeOrder: 10, sort: 1.45,
      desc: "他の人狼を確認できます。麻婆の人狼と豆腐の人狼が同時にいるとき、昼の始まりに麻婆豆腐が完成し、豆腐の人狼は1票ではメンタル崩壊せず（最多得票のときだけ追放）2票持ちになります。占い・判定・勝利条件は常に人狼として扱われます。" },
    groups: { wolf: 8.5, "transform:dark_avatar": 8.5 },
    nightMsg: K.nightMsg, got: K.got, soberLines: K.soberLines, soberPeek: K.soberPeek,
    /** 昼の始まり(変化公開 → 新聞 のあと): 麻婆豆腐の完成演出を出す。戻り値: 演出が出終わるまでの待ち時間(ms)。出さないときは 0 */
    dayAnnounce: { order: 110, run(c) {
      const real = announce(c);
      sendMapo(c, real, false);
      return real && ONW.stage && ONW.stage.mapoMs ? ONW.stage.mapoMs() : 0;   // 待ち時間は本物の完成のときだけ（偽の完成だけなら、他の人の昼を止めない）
    } },
    /** 昼のうちに、酔いが覚めた麻婆の人狼がいるのに豆腐の人狼もいて、まだ完成していなければ、その瞬間に完成の演出を出す（昼のタイマーは止めない） */
    dayNews: { order: 110, run(c) {
      if (c.g.phase !== c.PH.ONLINE_DAY) return;
      sendMapo(c, announce(c), true);
    } },
    /** 再入室: 演出は出さず、情報確認にだけ反映 */
    resyncDay: { order: 15, run(c, seat) {
      const g = c.g, ok = g.mapoAnnounced && (!seat || realFor(g, seat)) || (seat && ONW.hack && ONW.hack.fakeBanner(g, seat, "mapo", false));
      return ok ? [{ t: "mapo", quiet: true }] : [];
    } },
  });
})(window.ONW);
