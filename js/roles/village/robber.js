/** 怪盗: 自分以外1人と役職を交換し、新しい自分の役職だけ確認する */
(function (ONW) {

  /** 実績用: 交換の記録（マイクラ版 game.robberTarget / game.robberSeen 相当）。targetId = 実際に交換した相手、seenRole = 交換で手にした役職 */
  function noteRobber(g, actorId, targetId, seenRole) {
    (g.robberTarget = g.robberTarget || {})[actorId] = targetId;
    (g.robberSeen = g.robberSeen || {})[actorId] = seenRole;
  }

  /** 実績（マイクラ版 robberSeen / robberTarget 判定） */
  function achievements(g, id, won) {
    const out = [], ini = (g.initialRoles || {})[id], fin = (g.currentRoles || {})[id];
    const teamKey = (r) => { const t = r && ONW.ROLE_INFO[r] && ONW.ROLE_INFO[r].team; return t === ONW.TEAM.WOLF ? "wolf" : t === ONW.TEAM.THIRD ? "third" : "village"; };
    const seen = (g.robberSeen || {})[id];
    if ((ini === "robber" || fin === "robber") && seen) {
      out.push("robber_steal_" + teamKey(seen));   // 奪った役職の陣営（村人/人狼/第三）
      if (seen === "detective") out.push("robber_steal_detective");   // 名探偵を奪った
      if (Object.entries(g.robberTarget || {}).some(([rid, tid]) => rid !== id && tid === id)) out.push("robber_robbed_after_steal");   // 盗んだあとに別の怪盗に盗まれた
      if ((g.robberTarget || {})[id] && fin === "robber") out.push("robber_back_to_initial");   // 交換したうえで最終的に怪盗で試合を終えた（2026-11-28 作者決定で仕様変更。旧: 交換して初期役職に戻った）
    }
    // 「勝利を盗み取る」の置き換え（2026-11-28 作者決定）: 盗まずに勝利する。交換が成功した記録（robberTarget）が無いことが条件。
    // 封印・鍵師・草むらなどで交換が失敗した場合は成功記録が付かないので、盗んだうちに入らない（作者の注記どおり）
    if (won && fin === "robber" && !(g.robberTarget || {})[id]) out.push("win_robber");
    for (const [rid, tid] of Object.entries(g.robberTarget || {})) {   // 盗まれた側
      if (tid === id && (g.robberSeen || {})[rid]) out.push("robbed_" + teamKey((g.robberSeen || {})[rid]));
    }
    return out.filter((x, i) => out.indexOf(x) === i);
  }

  // ---- CPUの夜の行動(もとは cpu.js の runNight にあったもの。中身は変更なし) ----
  function run(n, p, label, cur, rid) {
    const g = n.g;
    const f = n.forced(p), i = n.infoOf(p.id);
    const t = n.validPlayer(p, f.player) ? g.players.find((q) => q.id === f.player) : n.pick(g.players.filter((q) => q.id !== p.id));
    const ch = ONW.watcher.shiftChain(g, p.id, t.id), ta = ch.to;   // 静観者を選んだら、実際に交換する相手は別の人（ずれた先がまた静観者ならさらに別の人。選んだ本人には静観者を選んだように見える。docs/watcher.md）
    if (!ta) {   // 移す先がなければ交換できない（静観者を選んだことは「能力を使われた」に数える）
      i.mode = "robber"; i.target = t.id; i.newRole = ONW.shownRole(g.currentRoles[p.id]); i.keyFail = { kind: "shift", target: t.id };
      n.hold(p.id, ONW.watcher.noneLine("交換"));
      return;
    }
    const why = ONW.keymaster.gate(g, p.id, [ta]);   // 鍵師のロック: 自分の席か相手の席がロック中なら🔒に弾かれて失敗（役職は動かない）
    if (why) {
      i.mode = "robber"; i.target = t.id; i.newRole = ONW.shownRole(g.currentRoles[p.id]); i.keyFail = { kind: why, target: t.id };
      n.hold(p.id, ONW.keymaster.fail(g, p.id, why, "交換", [t.id], `${label} ${p.name}`));
      ONW.watcher.keyFailShown(g, p.id, [t.id], [ta]);
      return;
    }
    if (ONW.moses) ONW.moses.before(g, p.id, [ta], [t.id]);
    if (ONW.dragonMadman) ONW.dragonMadman.before(g, p.id, [ta], [t.id]);   // 龍の狂人: 役職が変わる前に、実際に効く席で逆鱗を判定する   // モーゼス: 入れ替える「前」に使われた回数 +1（票数はカードについて動く）
    ONW.swapPlayers(g, p.id, ta);
    const gotRaw = g.currentRoles[p.id];   // 交換で手にした役職（魔法使いに奪われると自分の役職は村人になるが、怪盗が見た役職は取った役職のまま。マイクラ版 robberSeen）
    noteRobber(g, p.id, ta, gotRaw);
    if (ONW.magician) ONW.magician.trySteal(g, p.id, gotRaw, "robber", "night");   // 魔法使い: 自分の役職を変えたので、変化後の役職を奪われる（docs/magician.md）
    i.mode = "robber"; i.target = t.id; i.newRole = ONW.shownRole(gotRaw);
    i.known[p.id] = i.newRole; i.known[t.id] = "robber";
    const nmOf = (id) => (g.players.find((q) => q.id === id) || {}).name || "?";
    g.nightLogsAll.push(ONW.watcher.shiftText(ch, `${label} ${p.name}`, nmOf, n.rn(i.newRole), "交換") || `${label} ${p.name} は ${t.name} と役職を交換し、${n.rn(i.newRole)} になりました。`);   // 静観者にずれたときは「〇〇と交換しようとしましたが、静観者だったため△△の村人と交換しました。」
    n.hold(p.id, `${t.name} と役職を交換しました。あなたの新しい役職は「${n.rn(i.newRole)}」です。`);
    n.ob(p.id, [t.id]);
    n.nn(rid);
  }

  // ---- CPUの発言(もとは cpu.js。中身は変更なし) ----
  function lieClaim(k, g, p, others, selfRole, co) {
    const { rn, pick, roleInSetup, fakeSeerTarget, villageLikeResult, canGetByClaim, graveGone } = k;
    const t = fakeSeerTarget(g, p);
    const pool = ["villager", "mason", "insomniac", "troublemaker"].filter((r) => roleInSetup(g, r) && !graveGone(g, r));   // 村人がいない配役で「村人を奪った」とは言わない。墓地にいることが公開済みの役職を「奪った」とも言わない
    const role = pool.length ? pick(pool) : villageLikeResult(g, (r) => canGetByClaim(g, "robber", r));   // 怪盗が1枚しかないのに「怪盗を奪った」とは言わない
    return { co, result: { short: `${t.name} → ${rn(role)}`, text: `${t.name} の役職を奪って ${rn(role)} になりました。`, claim: { kind: "robber", target: t.id, role } } };
  }
  function cpuClaim(k, g, p, r, i, c) {
    const { rn, nameOf, isNonVillage, nonVillageLie } = k;
    c.co = "robber";
    if (i.keyFail) {   // ロックされて交換に失敗した: 正直に「失敗した」と言う（役職は怪盗のまま）
      const t = nameOf(g, i.target);
      c.result = i.keyFail.kind === "shift"
        ? { short: `${t} → 変化なし`, text: `${t} を選びましたが、交換できる相手がおらず役職は変化しませんでした。`, claim: null }
        : i.keyFail.kind === "self"
        ? { short: "ロックで失敗", text: "自身の役職がロックされていたため交換に失敗しました。", claim: null }
        : { short: `${t} → ロックで失敗`, text: `${t} を選びましたが、役職がロックされていたため交換できませんでした。`, claim: null };
      return;
    }
    if (isNonVillage(i.newRole)) { const lie = nonVillageLie(g, p, "robber", i, i.newRole); c.co = lie.co; c.result = lie.result; }   // 人外を手にした: 村人役を騙る
    else c.result = { short: `${nameOf(g, i.target)} → ${rn(i.newRole)}`, text: `${nameOf(g, i.target)} の役職を奪って ${rn(i.newRole)} になりました。`, claim: { kind: "robber", target: i.target, role: i.newRole } };
  }
  /** 人外を手にしたときの「村人役を手にした」という嘘 */
  function fakeGot(k, g, i, role) {
    const { rn, nameOf } = k;
    return { co: "robber", result: { short: `${nameOf(g, i.target)} → ${rn(role)}`, text: `${nameOf(g, i.target)} の役職を奪って ${rn(role)} になりました。`, claim: { kind: "robber", target: i.target, role } } };
  }

  ONW.defineRole("robber", {
    achievements,   // 実績（奪った側・盗まれた側の分を判定）
    // 夜の画面(ui.js の renderOnlineNight / chainBlock が引く): 夜に選ぶときの説明文(action)と、朝/昼の連鎖で「確定」できる条件(chainReady)・「押して」の文言(chainHow)
    uiNight: {
      action(X) {
        const { later, nowSel } = X;
        return `<p class="night-step__hint">上のテーブルから、役職を交換したい人の<strong>カード</strong>を押してください。${later}</p>${nowSel("")}`;
      },
      chainReady: (np, ng) => np === 1,
      chainHow: () => "役職を交換したい人の<strong>カード</strong>を押して",
    },
    // 結果開示(COボタン)の流れ(co.js が kind で引く): 奪った相手を選ぶ → 結果役職を選ぶ(結果開示の標準の形。種類が不明なときもこの文言)
    coResult: {
      kind: "robber", targetLabel: "奪った相手",
      pickRole(role, who, s, K) {
        if (role === "hide") return [`${who} の役職を奪いました。役職は伏せます。`, null, null, "disclose", `${who} → 伏せ`];
        return [`${who} の役職を奪って ${K.rn(role)} になりました。`, { kind: "robber", target: s.target, role }, null, "disclose", `${who} → ${K.rn(role)}`];
      },
    },
    // 夜(と朝の連鎖)にカードを押して行動する: プレイヤー1人
    stagePick: {},
    // 朝の演出(stage.js の playMorning / morningDur が、reveal.kind === "swap" のときに呼ぶ): 自分のカードと相手のカードが弧を描いて入れ替わる → 新しい自分のカードが表に
    // (入れ替えの動き本体は 墓荒らしとも共通なので stage.js の共通部品 SK.swap)
    stageMorning: { kind: "swap", dur: () => 1050 + 700, play(r, SK) { SK.swap(r); } },
    cpuLie: { role: "robber", weight: 12, order: 4, claim: lieClaim },
    cpuClaim,
    /** 墓荒らし・ドッペルゲンガーで怪盗を手にしたCPUが、続けて言う結果: 朝のうちに役職を奪った相手。人外を手にしたときは本当のことは言わず、怪盗の騙りの結果（村人役を奪ったという嘘）を言う */
    cpuChainResult(k, g, p, i) {
      if (i.mode !== "robber" || !i.target || i.keyFail || !i.newRole) return null;
      if (k.isNonVillage(i.newRole)) { const l = lieClaim(k, g, p, g.players.filter((q) => q.id !== p.id), "robber", "robber"); return l && l.result ? l.result : null; }
      const t = k.nameOf(g, i.target);
      return { short: `${t} → ${k.rn(i.newRole)}`, text: `${t} の役職を奪って ${k.rn(i.newRole)} になりました。`, claim: { kind: "robber", target: i.target, role: i.newRole } };
    },
    cpuFakeGot: { kind: "robber", make: fakeGot },   // 夜のあとに人外の役職を手にしたときの嘘(kind: 「手にした」と言える役職かの判定に使う)
    cpuNight: { order: 70, stage: "robber", chain: true, run },   // CPUの夜の行動(order が小さいほど先 / chain: 墓荒らし・ドッペル・酔い覚めの後に朝のうちに使える)
    info: { observe: "player", sealTarget: true, deck: 9, count: 1, name: "怪盗", team: ONW.TEAM.VILLAGE, wakeOrder: 55, sort: 25,
      desc: "村人陣営。自分以外1人と役職を交換し、新しい自分の役職だけ確認できます。" },
    groups: { "transform:light_apostle": 3 },
    night: {
      kind: "robber", order: 10,
      complete: (np) => np === 1,
      normalize: (c, players) => ({ players: players.slice(0, 1), graves: [] }),
      resolve(c, p) {   // 怪盗 → いたずらっ子（起床順。怪盗はシャッフラー・グレムリンのあと）。いたずらっ子の入れ替えは最後にまとめて反映
        const g = c.g, rn = c.rn;
        const t = c.selOf(p).players[0]; if (!t) return;   // t = 選んだ席（文章・演出・ログはこの席で出す）
        const ch = ONW.watcher.shiftChain(g, p.id, t), ta = ch.to;   // 静観者を選んだら、実際に交換する相手は別の人（ずれた先がまた静観者ならさらに別の人。選んだ本人には静観者を選んだように見える。docs/watcher.md）
        if (!ta) { c.hold(p.id, ONW.watcher.noneLine("交換")); return; }   // 移す先がなければ交換できない（新聞・観測にも載らない）
        const why = ONW.keymaster.gate(g, p.id, [ta]);   // 鍵師のロック（鍵師は先の段階で済んでいる）: 自分か相手の席がロック中なら失敗。役職は動かず、新聞・観測にも載らない
        if (why) { c.hold(p.id, ONW.keymaster.fail(g, p.id, why, "交換", [t], `${rn(c.eff(p))} ${p.name}`)); ONW.watcher.keyFailShown(g, p.id, [t], [ta]); c.rev[p.id] = ONW.keymaster.failRev(g, p.id, p.id); return; }
        if (ONW.moses) ONW.moses.before(g, p.id, [ta], [t]);
        if (ONW.dragonMadman) ONW.dragonMadman.before(g, p.id, [ta], [t]);   // 龍の狂人: 役職が変わる前に、実際に効く席で逆鱗を判定する   // モーゼス: 入れ替える前に数える
        ONW.swapPlayers(g, p.id, ta);
        const got = g.currentRoles[p.id];
        noteRobber(g, p.id, ta, got);
        if (ONW.magician) ONW.magician.trySteal(g, p.id, got, "robber", "night");   // 魔法使い: 変化後の役職を奪われる（怪盗が見た役職・演出は取った役職のまま。docs/magician.md）
        g.nightLogsAll.push(ONW.watcher.shiftText(ch, `${rn(c.eff(p))} ${p.name}`, c.nameOf, rn(got), "交換") || `${rn(c.eff(p))} ${p.name} は ${c.nameOf(t)} と役職を交換し、${rn(got)} になりました。`);   // 静観者にずれたときは「〇〇と交換しようとしましたが、静観者だったため△△の村人と交換しました。」
        c.hold(p.id, `${c.nameOf(t)} と役職を交換しました。あなたの新しい役職は「${rn(ONW.shownRole(got))}」です。`);
        const ml = ONW.mimic.takenLine(g, p.id, got, rn); if (ml) c.hold(p.id, ml);   // 模倣の人狼を奪ったら、模倣先も知らせる（カードにも枠が付く）
        c.rev[p.id] = ONW.mimic.tag(g, p.id, got, { kind: "swap", target: t, role: ONW.shownRole(got) });
        ONW.observeNote(g, p.id, [t], null, "robber");
        ONW.newsNote(g, "robber");
      },
    },
    morning: {
      run(c) {
        if (!c.players.length) return null;
        const g = c.g, rn = c.rn, id = c.id, t = c.players[0];   // t = 選んだ席（文章・演出はこの席）
        const ch = ONW.watcher.shiftChain(g, id, t), ta = ch.to;   // 静観者を選んだら、実際に交換する相手は別の人（ずれた先がまた静観者ならさらに別の人。墓荒らし・ドッペル・酔い覚め経由でも同じ）
        if (!ta) return { lines: [ONW.watcher.noneLine("交換")], reveal: null, nextChain: null, failed: true };
        const why = ONW.keymaster.gate(g, id, [ta]);   // 朝のうち（墓荒らし・ドッペルで手にした怪盗 / 酔い覚め）もロックは効く
        if (why) { const fl = ONW.keymaster.fail(g, id, why, "交換", [t], `${c.label} ${c.me.name}`); ONW.watcher.keyFailShown(g, id, [t], [ta]); return { lines: [fl], reveal: ONW.keymaster.failRev(g, id, id), nextChain: null, failed: true }; }
        if (ONW.moses) ONW.moses.before(g, id, [ta], [t]);
        if (ONW.dragonMadman) ONW.dragonMadman.before(g, id, [ta], [t]);   // 龍の狂人: 役職が変わる前に、実際に効く席で逆鱗を判定する   // モーゼス: 入れ替える前に数える
        ONW.swapPlayers(g, id, ta);
        const got = g.currentRoles[id];
        noteRobber(g, id, ta, got);
        if (ONW.magician) ONW.magician.trySteal(g, id, got, "robber", "auto");   // 魔法使い: 変化後の役職を奪われる（見た役職・演出は取った役職のまま。docs/magician.md）
        g.nightLogsAll.push(ONW.watcher.shiftText(ch, `${c.label} ${c.me.name}`, c.nameOf, rn(got), "交換") || `${c.label} ${c.me.name} は ${c.nameOf(t)} と役職を交換し、${rn(got)} になりました。`);   // 静観者にずれたときは「〇〇と交換しようとしましたが、静観者だったため△△の村人と交換しました。」
        const ml = ONW.mimic.takenLine(g, id, got, rn);   // 模倣の人狼を奪ったら、模倣先も知らせる（カードにも枠が付く）
        return {
          lines: [`${c.nameOf(t)} と役職を交換しました。あなたの新しい役職は「${rn(ONW.shownRole(got))}」です。`, ...(ml ? [ml] : [])],
          reveal: ONW.mimic.tag(g, id, got, { kind: "swap", target: t, role: ONW.shownRole(got) }), nextChain: null,
        };
      },
    },
  });
})(window.ONW);
