/**
 * 狂った狼: 人狼系・人狼陣営・ベータ役職（ダイさんの狂人浪を改善、調整: くろはっち 2026-12-28）。
 *   ・占い結果は狂人（seerSees: "madman"）、感覚結果は狂っている気配
 *     （sense_seer.js の classify が crazy_wolf を mad にする）、見習い結果は白
 *     （apprentice_seer.js の wolfResult が crazy_wolf を人狼ではないにする）。
 *     気まぐれな占い師・心眼の人狼には本当の役職（狂った狼）が見える。
 *   ・夜に1人を選ぶ。その対象がCOボタンで役職COをすると、狂人COに差し替わる
 *     （ホスト側 net.js の CO 受付と CPU の発言出口 pump が差し替える。何度COしても狂人COになる。
 *     CO取り消しはできるが、COし直すとまた狂人COになる）。
 *     口頭・チャットでのCOや結果開示、情報開示には影響しない。
 *   ・狂った狼がいる場合、狂人COの結果開示で「狂わされて狂人COさせられました。」を選べる
 *     （madman.js の coResult。意図的に狂人をCOした場合も選べる）。
 *   ・人狼系なので夜に仲間の人狼が分かり、人狼判定に数える。自認は狂った狼そのもの。
 *   ・変化候補: 闇の化身○（groups）／模倣・ペルソナ・ラッキーブロック○（除外登録なし）／
 *     光の使徒・銀色の影・コスプレ・クローン・シャッフラー×（シャッフラーは作者指定 2026-12-28 で除外。
 *     shuffler.js の BLOCKED）。封印対象○（info.sealTarget）。
 *   ・墓荒らし・ドッペル・酔い覚め経由は morning.run（昼に選んだ対象にもその場から効く）。
 * 状態: g.crazyWolfPicks = [{ by, target }]（記録は付与と同じく残り、狂った狼が死亡・変化しても対象への効果は残る）
 */
(function (ONW) {
  const ID = "crazy_wolf";
  const DESC = "占い結果は狂人。\n夜に1人を選びます。\n対象がCOボタンを押すと狂人COになります。\n口頭やチャットでのCOや結果開示は構いません。\n狂った狼がいる場合、狂人の結果開示で「狂わされて狂人COさせられました。」を選べます。";
  const nm = (g, id) => ((g.players || []).find((q) => q.id === id) || {}).name || "?";
  const picks = (g) => (g.crazyWolfPicks = g.crazyWolfPicks || []);

  /** 対象を選んだ記録（同じ人の分は新しい対象に置き換える） */
  function record(g, by, target) {
    if (!by || !target || by === target) return null;
    const list = picks(g);
    let pick = list.find((x) => x.by === by);
    if (pick) pick.target = target;
    else { pick = { by, target }; list.push(pick); }
    return pick;
  }
  /** この人が狂った狼の対象か（COボタンでの役職COが狂人COになる） */
  const isTarget = (g, id) => !!g && picks(g).some((x) => x.target === id);
  /** 狂った狼が盤面にいるか（狂人の結果開示を出してよいか。配役・墓地・変化後の最終盤面・記録のどれか） */
  function present(g) {
    if (!g) return false;
    if (picks(g).length) return true;
    const has = (id) => (ONW.chemical ? ONW.chemical.rolesOf(g, id, false) : [(g.currentRoles || {})[id]]).includes(ID)
      || (ONW.chemical ? ONW.chemical.rolesOf(g, id, true) : [(g.initialRoles || {})[id]]).includes(ID);
    if ((g.players || []).some((p) => has(p.id))) return true;
    return [...(g.center || []), ...(g.center0 || [])].some((r) => (r && typeof r === "object" ? r.role : r) === ID);
  }
  /** 結果発表の役職情報の行 */
  function lines(g, nm2) {
    return picks(g).map((x) => `${nm2(x.by)} は ${nm2(x.target)} を狂わせていました。`);
  }

  ONW.crazyWolf = { ID, DESC, record, isTarget, present, lines, picks };

  const K = ONW.wolfKit;
  ONW.defineRole(ID, {
    info: { observe: "player", sealTarget: true, deck: 198, name: "狂った狼", team: ONW.TEAM.WOLF, wakeOrder: 10, sort: 81, desc: DESC },
    seerSees: "madman",   // 占われたときに見える役職（狂人）
    groups: { wolf: 10.01, "transform:dark_avatar": 41 },   // 人狼系・闇の化身の変化先
    nightMsg: K.nightMsg, got: K.got, soberLines: K.soberLines, soberPeek: K.soberPeek,
    uiNight: {
      action(X) {
        const { later, nowSel } = X;
        return `<p class="night-step__hint">上のテーブルから、狂わせる相手の<strong>カード</strong>を1人分押してください。（自分以外）<br>その人がCOボタンで役職COをすると、狂人COになります。${later}</p>${nowSel("")}`;
      },
      chainReady: (np) => np === 1,
      chainHow: () => "狂わせる相手の<strong>カード</strong>を押して（自分以外）",
    },
    stagePick: {},
    night: {
      kind: "seer", order: 63,   // 黒鳥の狂人(62)のあと。記録だけ
      complete: (np) => np === 1,
      normalize: (c, players) => ({ players: players.slice(0, 1), graves: [] }),
      resolve(c, p) {
        const g = c.g, target = c.selOf(p).players[0];
        if (!target || target === p.id) return;
        record(g, p.id, target);
        g.nightLogsAll.push(`${c.rn(c.eff(p))} ${p.name} は ${c.nameOf(target)} を狂わせました。`);
        c.hold(p.id, `${c.nameOf(target)} を狂わせました。`);
        ONW.observeNote(g, p.id, [target], null, c.eff(p));
        ONW.newsNote(g, c.eff(p));
      },
    },
    morning: {
      run(c) {
        const target = (c.players || [])[0];
        if (!target || target === c.id) return null;
        record(c.g, c.id, target);
        return { lines: [`${nm(c.g, target)} を狂わせました。`] };
      },
    },
    cpuNight: {
      order: 63, stage: "seer", chain: true,
      run(n, p, label, cur, rid) {
        const g = n.g, f = n.forced(p);
        const others = g.players.filter((q) => q.id !== p.id);
        const nonMate = others.filter((q) => !(ONW.VISIBLE_WOLF || []).includes(n.infoOf(p.id).known[q.id]));
        const t = n.validPlayer(p, f.player) && f.player !== p.id ? g.players.find((q) => q.id === f.player) : n.pick(nonMate.length ? nonMate : others);
        if (!t) return;
        record(g, p.id, t.id);
        g.nightLogsAll.push(`${label} ${p.name} は ${t.name} を狂わせました。`);
        n.hold(p.id, `${t.name} を狂わせました。`);
        n.ob(p.id, [t.id]);
        n.nn(rid);
      },
    },
    coResult: {
      kind: "crazy_wolf", form: "target", targetLabel: "狂わせた相手",
      pickPlayer: (id, K2) => [K2.nameOf(id) + "を狂わせました。", { kind: "crazy_wolf", target: id }, null, "disclose", K2.nameOf(id) + "を狂わせた"],
    },
    achievements(g, id, won) {
      const fin = (g.currentRoles || {})[id];
      const chemSub = ONW.chemical && ONW.chemical.is(g, id) && ONW.chemical.rolesOf(g, id).includes(ID);
      if (fin !== ID && !chemSub) return [];
      return won ? [] : ["lose_crazy_wolf"];   // 初めて・勝利は共通判定（achievements-data の r/k）
    },
  });
})(window.ONW = window.ONW || {});
