/** スター: 村人陣営。最終盤面でスターを持っている人のカードは、朝のあとの待機時間に全員の画面で表になる */
(function (ONW) {
  /** 最終盤面でスターを持っているプレイヤーのID（スター公開の対象） */
  const holders = (g) => g.players.filter((p) => (ONW.chemical ? ONW.chemical.hasEff(g, p.id, ONW.ROLE.STAR) : ONW.mimic.eff(g, p.id) === ONW.ROLE.STAR) && !ONW.hiddenDrunk(g, p.id) && !ONW.seal.is(g, p.id)).map((p) => p.id);   // 酔いが覚めていない人は、覚めた瞬間に公開される
  ONW.starHolders = holders;   // CPUの発言が使う（模倣の人狼がスターを模倣していて、スター公開に実際に出たか: js/cpu.js）
  const nameList = (g, ids) => ids.map((id) => (g.players.find((q) => q.id === id) || {}).name);
  /** 銀狼にハッキングされた人の画面に出すスター（思い込んでいる役職の目線: 本当のスターでも自分のぶんは出ない / スターと思い込んでいれば自分のぶんが出る）。docs/silver-wolf.md */
  const viewOf = (g, vid, ids, addSelf) => (ONW.hack ? ONW.hack.pubView(g, vid, ONW.ROLE.STAR, ids, addSelf) : ids);
  /** 全員へ starup を送る（ハッキングされた人にはその人の目線の ids / names。観戦者は本当の内容） */
  const sendUp = (c, ids, addSelfFn) => {
    const g = c.g, all = holders(g);
    c.sendAll((p) => ({ t: "starup", ids: viewOf(g, p.id, ids, addSelfFn(p.id)), names: nameList(g, viewOf(g, p.id, all, true)) }));
    c.sendSpec({ t: "starup", ids, names: nameList(g, all) });
  };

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
    if (fin === "star" && players.filter((p) => (g.currentRoles || {})[p.id] === "star").length >= 2) out.push("star_multiple");
    return out;
  }

  ONW.defineRole("star", {
    achievements,   // 実績
    // 朝の待機時間(stage.js が g.settleStars を受け取って呼ぶ): 最終盤面でスターを持っている人のカードが全員の画面で同時に表になる（後覚者の確認とは別に「スター」の札が付く。昼になったら札を外して伏せる）
    stageSettle: {
      field: "settleStars", shown: "settleStarShown",
      run: { order: 10, run(ids, SK) { SK.later(() => { ids.forEach((id, i) => SK.later(() => { const k = `p:${id}`; SK.show(k, "star"); SK.badge[k] = "★スター"; SK.starKeys.push(k); SK.paint(SK.G()); }, i * 380)); }, 300); } },
      end: { order: 20, run(SK) { if (SK.starKeys.length) { SK.starKeys.forEach((k) => { delete SK.badge[k]; }); SK.starKeys.length = 0; SK.paint(SK.G()); } } },
    },
    // 昼に酔いが覚めたスター: 全員の画面でカードがめくれ、しばらくして裏に戻る
    stageFlash: {
      field: "starFlash",
      run(ids, SK) {
        ids.forEach((id, i) => SK.later(() => { const k = `p:${id}`; SK.up[k] = "star"; SK.badge[k] = "★スター"; SK.flashKeys.push(k); SK.paint(SK.G()); }, 200 + i * 380));
        SK.later(() => { ids.forEach((id) => { const k = `p:${id}`; delete SK.up[k]; delete SK.badge[k]; SK.pull(SK.flashKeys, k); }); SK.paint(SK.G()); }, Math.max(200 + ids.length * 380 + 3000, (SK.soberOwnDelay ? SK.soberOwnDelay() : 0) + 250));   // 酔い覚め（ラッキーブロックの2段階含む）と重なると自分の面が途中で切れるので、酔い覚め演出の終わりまで札を残す
      },
    },
    // CPUの発言: 待機時間に全員へ公開済みなので、必ずスターCOする
    cpuFirst: (k, g, p) => [{ p, text: `${k.rn("star")}CO`, co: "star", claim: { kind: "villager" }, gap: 3500 }],
    info: { deck: 33, name: "スター", team: ONW.TEAM.VILLAGE, wakeOrder: null, sort: 16,
      desc: "夜の能力はありません。最終盤面でスターを持っている人のカードは、朝のあとの待機時間に全員の画面で表になり、誰がスターか公開されます。" },
    groups: { "transform:light_apostle": 14 },
    settleMsg: { order: 60, run(c, p, mode) {
      const g = c.g, stars = viewOf(g, p.id, holders(g), true);   // ハッキングされた人は、思い込んでいる役職の目線のスター
      // ※既存の挙動を保持: 待機時間の通常送信と再入室で、名前の取り出し方が同じ(見つからなければ例外)
      return { stars, starNames: stars.map((id) => g.players.find((q) => q.id === id).name) };
    } },
    /** 昼のうちに役職が動いて、新しくスターを持った人（酔いが覚めている人）がいたら、その瞬間に全員の画面でカードが表になって裏に戻る。before: 動く前の g.currentRoles */
    dayCheck(c, before) {
      const g = c.g;
      if (g.phase !== c.PH.ONLINE_DAY) return;
      const ids = holders(g).filter((id) => ONW.mimic.beforeEff(before, id) !== ONW.ROLE.STAR);
      if (!ids.length) return;
      sendUp(c, ids, () => false);   // 昼に新しく動いた分（偽のスターは動かないので、ハッキングされた人の自分のぶんは足さない）
    },
    /** 酔いが覚めた瞬間に全員へ公開（全員の画面でカードがめくれて裏に戻る） */
    soberReveal: { order: 10, run(c, ids) {
      const g = c.g;
      const newStars = ids.filter((id) => ONW.chemical ? ONW.chemical.hasEff(g, id, ONW.ROLE.STAR) : ONW.mimic.eff(g, id) === ONW.ROLE.STAR);
      const fakeNew = ONW.hack ? ids.filter((id) => ONW.hack.isFakeUi(g, id) && g.hackRole[id] === ONW.ROLE.STAR) : [];
      if (newStars.length || fakeNew.length) sendUp(c, newStars, (vid) => ids.includes(vid));   // 酔いが覚めたハッキングされた人が偽のスターなら、自分のカードも表になる
    } },
  });
})(window.ONW);
