/** 墓荒らし: 夜に墓地カード1枚と自分の役職を交換する。交換後の役職に夜行動があれば朝のうちに使える */
(function (ONW) {

  // ---- CPUの夜の行動(もとは cpu.js の runNight にあったもの。中身は変更なし) ----
  function run(n, p, label, cur, rid) {
    const g = n.g;
    const i = n.infoOf(p.id);
    if (!g.center.length) return;
    if (ONW.keymaster.gate(g, p.id, [])) {   // 鍵師のロック: 自分の席がロック中なら🔒に弾かれて失敗（墓地とは交換しない）
      i.mode = "relic"; i.keyFail = { kind: "self" };
      n.hold(p.id, ONW.keymaster.fail(g, p.id, "self", "交換", [], `${label} ${p.name}`));
      return;
    }
    const fg = (n.forced(p).graves || []).filter((k) => k >= 0 && k < g.center.length);   // デバッグ: 交換する墓地の指定
    const idx0 = fg.length ? fg[0] : n.pick([...g.center.keys()]), idx = ONW.watcher.shiftGrave(g, idx0), got = g.center[idx], seen = ONW.shownRole(got);   // 静観者の札の墓地を選んだら、静観者でない別の墓地と交換する（docs/watcher.md）。   // seen: 本人が思う新しい役職（忘却の人狼・狼憑きは村人、狼夢人は人狼）
    if (got === "proxy_agent" || (ONW.twins && ONW.twins.graveBlocked(g, idx))) {   // エージェント・双子（双子を模倣した模倣の人狼含む）は墓荒らしで盗めない（作者仕様。交換失敗・役職名は出さない）
      i.mode = "relic"; i.keyFail = { kind: "proxy" };
      n.hold(p.id, `墓地${idx + 1}のカードとは交換できませんでした。`);
      return;
    }
    if (ONW.nezumiGirl && ONW.nezumiGirl.graveBlocked(g, idx)) {   // ねずみ娘: 現世に単独第三がいないとき、墓地のねずみ娘は盗めない（作者仕様 2026-12-17）
      i.mode = "relic"; i.keyFail = { kind: "nezumi" };
      n.hold(p.id, ONW.nezumiGirl.FAIL_TEXT);
      return;
    }
    if (ONW.hack && ONW.hack.blocks(got)) {   // 銀狼のハッキングに阻まれて交換できない（墓地も自分の役職も動かない。docs/silver-wolf.md）
      i.mode = "relic"; i.keyFail = { kind: "hack" };
      n.hold(p.id, ONW.hack.fail(g, "relic", `${label} ${p.name}`, `墓地${idx + 1}`));
      return;
    }
    ONW.swapGrave(g, p.id, idx);
    const stolen = ONW.magician ? ONW.magician.trySteal(g, p.id, got, "relic_robber", "night") : false;   // 魔法使い: 変化後の役職を奪われる（奪われたら連鎖能力は使えない。見た役職は取った役職のまま。docs/magician.md）
    if (ONW.moses) ONW.moses.drewFromGrave(g, p.id);   // モーゼスを引いたら票数は1票（マイクラ版）
    i.mode = "relic"; i.graveIdx = idx; i.newRole = seen; i.known[p.id] = seen;
    g.nightLogsAll.push(ONW.watcher.graveText(`${n.rn("relic_robber")} ${p.name}`, idx0, idx, n.rn(got)) || `${n.rn("relic_robber")} ${p.name} は 墓地${idx + 1} と役職を交換し、${n.rn(got)} になりました。`);   // 静観者の札の墓地にずれたときは「墓地1と交換しようとしましたが、静観者だったため墓地3の…と交換しました。」
    n.hold(p.id, `墓地${idx + 1}枚目と役職を交換しました。あなたの新しい役職は「${n.rn(seen)}」です。`);
    i.relic = { graveIdx: idx, newRole: seen };
    (g.relicSeen = g.relicSeen || {})[p.id] = got; (g.relicTargetIndex = g.relicTargetIndex || {})[p.id] = idx;   // 実績用（追加記録のみ）
    if (got === ONW.ROLE.EXECUTIONER) { const tid = ONW.execTarget(g, p.id); if (tid) i.execTarget = tid; }   // 墓地から引いた処刑人: 新しいターゲットが決まっていて、引いた本人は朝に知る
    if (got === ONW.ROLE.SERVANT) { const mid = ONW.servantMaster(g, p.id); if (mid) i.master = mid; }   // 墓地から引いた従者: 新しいご主人が決まっていて、引いた本人は朝に知る（怪盗で奪った場合は役職名だけ）
    // 交換後の役職に夜行動があれば、朝に使う（runNight の "morning" 段階）。魔法使いに奪われたときは使えない
    const ga = ONW.mimic.gotAct(g, p.id, got);   // 模倣の人狼を引いたら、模倣先の能力を使う
    i.pendingChain = !stolen && ONW.cpu.chainRoles("relic_robber").includes(ga) ? ga : null;
    n.ob(p.id, [], [idx]);
    n.nn("relic_robber");
  }

  // ---- CPUの発言(もとは cpu.js。中身は変更なし) ----
  function cpuClaim(k, g, p, r, i, c) {
    const { rn, isNonVillage, nonVillageLie } = k;
    c.co = "relic_robber";
    if (i.keyFail && i.keyFail.kind === "hack") { c.result = { short: "ハッキングで失敗", text: ONW.hack.failLine("relic"), claim: null }; return; }   // 銀狼に阻まれて失敗した: 正直に言う
    if (i.keyFail && i.keyFail.kind === "proxy") { c.result = { short: "交換に失敗", text: "墓地のカードとは交換できませんでした。", claim: null }; return; }
    if (i.keyFail && i.keyFail.kind === "nezumi") { c.result = { short: "ねずみ娘に守られて失敗", text: ONW.nezumiGirl.FAIL_TEXT, claim: null }; return; }
    if (i.keyFail) { c.result = { short: "ロックで失敗", text: "自身の役職がロックされていたため交換に失敗しました。", claim: null }; return; }   // ロックされて交換に失敗した: 正直に言う
    if (!i.relic) return;   // 墓荒らし（交換情報なし）: COだけする
    if (isNonVillage(i.relic.newRole) && !ONW.cpu.relicDoppelHonest(i)) { const lie = nonVillageLie(g, p, "relic_robber", i, i.relic.newRole); c.co = lie.co; c.result = lie.result; }
    else c.result = { short: `墓地${i.relic.graveIdx + 1} → ${rn(i.relic.newRole)}`, text: `墓地${i.relic.graveIdx + 1} と役職を交換して ${rn(i.relic.newRole)} になりました。`, claim: { kind: "relic", role: i.relic.newRole, graveIdx: i.relic.graveIdx } };
  }
  function fakeGot(k, g, i, role) {
    const { rn } = k;
    return { co: "relic_robber", result: { short: `墓地${i.relic.graveIdx + 1} → ${rn(role)}`, text: `墓地${i.relic.graveIdx + 1} と役職を交換して ${rn(role)} になりました。`, claim: { kind: "relic", role, graveIdx: i.relic.graveIdx } } };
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
    if (has("relic_robber")) {
      const seen = (g.relicSeen || {})[id];
      if (seen) {
        out.push("relic_steal_" + teamKey(seen));
        if ((ONW.WOLF_KIND || []).includes(seen)) out.push("relic_revive_wolf");
        if (seen === "queen") out.push("relic_steal_queen");
        const idx = (g.relicTargetIndex || {})[id];
        const ct = idx != null ? ((g.centerTrail || {})[idx] || (g.centerTrail || [])[idx]) : null;
        if (ct && ct.length >= 3) out.push("relic_already_robbed");
      }
    }
    return out;
  }

  ONW.defineRole("relic_robber", {
    achievements,   // 実績
    // 夜の画面(ui.js の renderOnlineNight / chainBlock が引く): 夜に選ぶときの説明文(action)と、朝/昼の連鎖で「確定」できる条件(chainReady)・「押して」の文言(chainHow)
    uiNight: {
      action(X) {
        const { later, nowSel } = X;
        return `<p class="night-step__hint">上のテーブルから、役職を交換したい<strong>墓地のカード</strong>を1枚押してください。${later}<br>朝になると交換され、新しい役職に夜の能力があれば、朝のうちに即座に使えます。</p>${nowSel("")}`;
      },
      chainReady: (np, ng) => ng === 1,
      chainHow: () => "役職を交換したい<strong>墓地のカード</strong>を1枚押して",
    },
    // 結果開示(COボタン)の流れ(co.js が kind で引く): 交換した墓地を選ぶ → 新しくなった役職を選ぶ
    coResult: {
      kind: "relic",
      relicRole(role, s, K) {
        if (role === "hide") return [`墓地${s.idx + 1} と役職を交換しました。役職は伏せます。`, null, null, "disclose", `墓地${s.idx + 1} → 伏せ`];
        return [`墓地${s.idx + 1} と役職を交換して ${K.rn(role)} になりました。`, { kind: "relic", role }, null, "disclose", `墓地${s.idx + 1} → ${K.rn(role)}`];
      },
    },
    // 夜(と朝の連鎖)にカードを押して行動する: 選べるのは墓地(1枚)だけ
    stagePick: { players: false, graves: true },
    // 朝の演出(stage.js の playMorning / morningDur が、reveal.kind === "relic" のときに呼ぶ): 墓地のカードがガタッと掘り起こされ、自分のカードと入れ替わる → 新しい自分のカードが表に(入れ替えの動き自体は共通部品 SK.swap)
    stageMorning: {
      kind: "relic", dur: () => 540 + 1050 + 700,
      play(r, SK, temp) {
        const { later } = SK;
        const el = SK.$t(), grave = el.querySelector(`[data-k="g:${r.target}"] .tb-card`);
        if (!grave || !grave.animate) { SK.swap(r, temp); return; }
        const w = grave.animate(
          [{ transform: "translate(0,0) rotate(0)" }, { transform: "translate(-3px,-12px) rotate(-7deg)" }, { transform: "translate(3px,-8px) rotate(6deg)" }, { transform: "translate(-2px,-14px) rotate(-4deg)" }, { transform: "translate(0,-6px) rotate(0)" }],
          { duration: 520, easing: "ease-in-out" });
        later(() => { w.cancel(); SK.swap(r, temp); }, 540);     // 揺れ終わったら、自分のカードと弧を描いて入れ替わる
      },
    },
    cpuClaim,
    /** 墓荒らしを騙るとき（人外のCPUなど）も、COだけで終わらず「墓地N と役職を交換して ○○ になりました」と結果を言う */
    cpuLieResult(k, g, p, selfRole, co) {
      if (!g.center || !g.center.length) return null;
      const peeks = k.publicPeeks ? k.publicPeeks(g) : {};   // 公開済みの墓地は中身が全員に知られているので、騙りの交換先にしない（言った役職と公開内容が食い違う）
      const idxs = [...g.center.keys()].filter((i) => !(i in peeks));
      if (!idxs.length) return null;
      const idx = k.pick ? k.pick(idxs) : idxs[0];
      return fakeGot(k, g, { relic: { graveIdx: idx } }, k.fakeVillageRole(g, (r) => k.canGetByClaim(g, "relic", r)));
    },
    cpuFakeGot: { kind: "relic", make: fakeGot },
    cpuNight: { order: 50, stage: "relic", chain: true, chainEnd: true, run },   // CPUの夜の行動(order が小さいほど先 / chain: 墓荒らし・ドッペル・酔い覚めの後に朝のうちに使える)
    info: { observe: "grave", sealTarget: true, deck: 10, name: "墓荒らし", team: ONW.TEAM.VILLAGE, wakeOrder: 50, sort: 26,
      desc: "夜に墓地カード1枚と自分の役職を交換します。交換後の役職に夜行動があればその能力も使えます。" },
    groups: { "transform:light_apostle": 4 },
    night: {
      kind: "relic", order: 10, chain: false,   // chain:false = 自分自身は「交換後にそのまま使える能力」には入らない
      complete: (np, ng) => ng === 1,
      normalize: (c, players, graves) => ({ players: [], graves: graves.slice(0, 1) }),
      resolve(c, p) {   // 選んだ墓地と役職を交換（起床順。交換後の役職の能力は朝に使う）
        const g = c.g, rn = c.rn, hold = c.hold, rev = c.rev;
        let i = c.selOf(p).graves[0]; if (i === undefined || i < 0 || i >= g.center.length) return;
        const i0 = i; i = ONW.watcher.shiftGrave(g, i);   // 静観者の札の墓地を選んだら、静観者でない別の墓地と交換する（移す先がなければ選んだまま。マイクラ版 resolveWatcherShiftCenterIndex。docs/watcher.md）
        if (ONW.keymaster.gate(g, p.id, [])) { c.hold(p.id, ONW.keymaster.fail(g, p.id, "self", "交換", [], `${rn(c.eff(p))} ${p.name}`)); c.rev[p.id] = ONW.keymaster.failRev(g, p.id, p.id); return; }   // 鍵師のロック: 自分の席がロック中なら失敗。墓地は動かず、新聞・観測にも載らない
        const got = g.center[i];
        if (got === "proxy_agent" || (ONW.twins && ONW.twins.graveBlocked(g, i))) { c.hold(p.id, `墓地${i + 1}のカードとは交換できませんでした。`); return; }   // エージェント・双子は盗めない（役職名は出さない）
        if (ONW.nezumiGirl && ONW.nezumiGirl.graveBlocked(g, i)) { c.hold(p.id, ONW.nezumiGirl.FAIL_TEXT); c.rev[p.id] = ONW.nezumiGirl.failRev(`g:${i}`); return; }   // ねずみ娘: 墓地のカードがねずみ耳の女の子でめくれて失敗（作者仕様 2026-12-17）
        if (ONW.hack && ONW.hack.blocks(got)) { c.hold(p.id, ONW.hack.fail(g, "relic", `${rn(c.eff(p))} ${p.name}`, `墓地${i + 1}`)); c.rev[p.id] = ONW.hack.failRev("g:" + i); return; }   // 銀狼のハッキングに阻まれて交換できない。墓地は動かず、新聞・観測にも載らない
        ONW.swapGrave(g, p.id, i);
        (g.relicSeen = g.relicSeen || {})[p.id] = got; (g.relicTargetIndex = g.relicTargetIndex || {})[p.id] = i;   // 実績用（追加記録のみ）
        const stolen = ONW.magician ? ONW.magician.trySteal(g, p.id, got, "relic_robber", "night") : false;   // 魔法使い: 変化後の役職を奪われる（奪われたら朝の連鎖能力は使えない。見た役職・演出は取った役職のまま。docs/magician.md）
        if (ONW.moses) ONW.moses.drewFromGrave(g, p.id);   // モーゼスを引いたら票数は1票
        g.nightLogsAll.push(ONW.watcher.graveText(`${rn(c.eff(p))} ${p.name}`, i0, i, rn(got)) || `${rn(c.eff(p))} ${p.name} は 墓地${i + 1} と役職を交換し、${rn(got)} になりました。`);
        hold(p.id, `墓地${i + 1}枚目と役職を交換しました。あなたの新しい役職は「${rn(ONW.shownRole(got))}」です。`);
        const ga = ONW.mimic.gotAct(g, p.id, got);   // 模倣の人狼を引いたら、模倣先の能力を朝のうちに使える（ga = 使う能力の役職。「〜を模倣しました」の文は下の gotInfo → mimic_wolf.got が出す）
        if (!stolen && ONW.roleCanChain(ga)) { g.morningAct[p.id] = ga; }
        rev[p.id] = ONW.mimic.tag(g, p.id, got, { kind: "relic", target: i, role: ONW.shownRole(got) });
        ONW.observeNote(g, p.id, [], [i], "relic_robber");
        ONW.newsNote(g, "relic_robber");
        c.gotInfo(g, p, got, rev, { skipGrave: i, both: true, via: `墓地${i + 1} から引いた従者` });
      },
    },
    morning: {
      run(c) {   // ドッペルゲンガーがコピーした墓荒らし / 昼に酔いが覚めた墓荒らし
        if (!c.graves.length) return null;
        const g = c.g, rn = c.rn, id = c.id, idx0 = c.graves[0], idx = ONW.watcher.shiftGrave(c.g, idx0);   // 静観者の札の墓地を選んだら別の墓地（ドッペル経由・酔い覚めでも同じ）
        if (ONW.keymaster.gate(g, id, [])) return { lines: [ONW.keymaster.fail(g, id, "self", "交換", [], `${c.label} ${c.me.name}`)], reveal: ONW.keymaster.failRev(g, id, id), nextChain: null, failed: true };   // 朝のうち・酔い覚めにもロックは効く
        if (g.center[idx] === "proxy_agent" || (ONW.twins && ONW.twins.graveBlocked(g, idx))) return { lines: [`墓地${idx + 1}のカードとは交換できませんでした。`], nextChain: null, failed: true };   // エージェント・双子は盗めない（役職名は出さない）
        if (ONW.nezumiGirl && ONW.nezumiGirl.graveBlocked(g, idx)) return { lines: [ONW.nezumiGirl.FAIL_TEXT], reveal: ONW.nezumiGirl.failRev(`g:${idx}`), nextChain: null, failed: true };   // ねずみ娘: 墓地のカードがねずみ耳の女の子でめくれて失敗
        if (ONW.hack && ONW.hack.blocks(g.center[idx])) return { lines: [ONW.hack.fail(g, "relic", `${c.label} ${c.me.name}`, `墓地${idx + 1}`)], reveal: ONW.hack.failRev("g:" + idx), nextChain: null, failed: true };   // 銀狼のハッキングに阻まれて交換できない（ドッペル経由・酔い覚めでも同じ）
        ONW.swapGrave(g, id, idx);
        if (ONW.moses) ONW.moses.drewFromGrave(g, id);   // モーゼスを引いたら票数は1票
        const got = g.currentRoles[id];
        (g.relicSeen = g.relicSeen || {})[id] = got; (g.relicTargetIndex = g.relicTargetIndex || {})[id] = idx;   // 実績用（追加記録のみ）
        if (ONW.magician) ONW.magician.trySteal(g, id, got, "relic_robber", "auto");   // 魔法使い: 変化後の役職を奪われる（奪われたら連鎖能力は使えない = after が最終役職を見て自動で止まる。docs/magician.md）
        const lines = [`墓地${idx + 1}枚目と役職を交換しました。あなたの新しい役職は「${rn(ONW.shownRole(got))}」です。`];
        g.nightLogsAll.push(ONW.watcher.graveText(`${c.label} ${c.me.name}`, idx0, idx, rn(got)) || `${c.label} ${c.me.name} は 墓地${idx + 1} と役職を交換し、${rn(got)} になりました。`);
        lines.push(...c.soberInfoLines(g, id, got, { via: "chain" }));   // 模倣の人狼を引いたら「〜を模倣しています。」もここに入る（mimic_wolf.soberLines）。バーテンダーを引いてもカクテルは渡らない
        const reveal = ONW.mimic.tag(g, id, got, { kind: "relic", target: idx, role: ONW.shownRole(got) });   // 墓地と入れ替わる演出（朝も、昼に酔いが覚めたときも出す。昼は hostRecv が reveal.day を立て、数秒後に閉じる）
        if (got === "persona" && ONW.persona) reveal.persona = ONW.persona.maskOf(g, id);   // ペルソナを引いたら、自分のカードに仮面が見えるように
        return { lines, reveal, nextChain: null };
      },
      after(c, res) {   // 昼に墓地と交換した先の役職にも能力があれば、続けて1回使える
        const g = c.g, id = c.id;
        const ga = ONW.mimic.gotAct(g, id, g.currentRoles[id]);   // 模倣の人狼を引いたら、模倣先の能力を使える
        if (ONW.roleCanChain(ga)) { res.nextChain = ga; g.morningAct[id] = res.nextChain; g.morningDone[id] = false; res.lines.push("この役職の能力も、議論中に1回だけ使えます。"); }
      },
      peek: (c) => c.soberPeek(c.g, c.id, c.g.currentRoles[c.id]),   // 昼に使った墓荒らし: 交換後の役職の演出
    },
  });
})(window.ONW);
