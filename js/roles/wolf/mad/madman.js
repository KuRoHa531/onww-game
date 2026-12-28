/** 狂人 */
(function (ONW) {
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
    if (fin === "madman") {
      if (voteTeam() === "wolf") out.push("madman_vote_master");
      if (players.some((q) => teamOfP(q.id) === "wolf" && (g.votes || {})[q.id] === id)) out.push("madman_voted_by_master");
    }
    return out;
  }

  ONW.defineRole("madman", {
    // 結果開示(COボタン): 狂った狼がいる場合だけ「狂わされて狂人COさせられました。」を選べる（作者指定 2026-12-28。意図的に狂人をCOした場合も選べる）
    coResult: { kind: "madman", form: "options", optionHint: "結果を選んでください。",
      optionList: () => {
        const g = ONW.game || {};
        const inDeck = (g.deck || []).some((x) => (typeof x === "string" ? x : x.r) === "crazy_wolf" && !(typeof x === "object" && x.cand));
        const inTf = ((g.tfView && g.tfView.pairs) || []).some((pr) => pr && (pr.a === "crazy_wolf" || pr.b === "crazy_wolf"));
        return inDeck || inTf ? [{ id: "crazy", label: "狂わされて狂人COさせられました。", team: "wolf" }] : [];
      },
      pickOption: () => ["狂わされて狂人COさせられました。", { kind: "madman_crazy" }, null, "disclose", "狂わされて狂人CO"] },
    achievements,   // 実績
    info: { deck: 4, name: "狂人", team: ONW.TEAM.WOLF, wakeOrder: null, sort: 1.6,
      desc: "夜の能力はなく、人狼が誰かも分かりません。人狼を勝たせるのが目的です。" },
    groups: { mad: 1, "transform:dark_avatar": 10 },
  });
})(window.ONW);
