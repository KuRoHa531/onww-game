/** 後覚者: 夜行動がすべて終わったあと、自分の最終的な役職を確認できる */
(function (ONW) {
  /** 夜のうちに一度でも後覚者を手にしたか（役職の履歴 roleTrail に後覚者がある）。ドッペルゲンガーで後覚者をコピーしたあとシャッフルされた、のように最終役職が後覚者でなくなっていても能力は発動する */
  const heldInsom = (g, id) => (((g.roleTrail || {})[id]) || []).includes("insomniac");
  /** ケミカルでどちらかのカードが後覚者（配られた時点・最終・途中で手にした）か。
   *  settleMsg は優先カードの盤面と、もう1枚を席へ出した盤面の2回走るので、どちらの盤面でも同じ判定になるよう両スロットを見る */
  const chemInsom = (g, id) => {
    if (!ONW.chemical || !ONW.chemical.is(g, id)) return false;
    const ov = ONW.chemical.ov(g, id);
    const roles = [...ONW.chemical.actRoles(g, id), ...ONW.chemical.effRoles(g, id)];
    const trails = [...(((g.roleTrail || {})[id]) || []), ...((ov && ov.trail) || [])];
    return roles.includes("insomniac") || trails.includes("insomniac");
  };
  /** ケミカル保持者の最終役職2枚（本人向けなので優先順ではなく役職の並び順。どちらの盤面で読んでも同じ並びにする） */
  const chemFinalPair = (g, id) => ONW.chemical.displayChem(g, id, false,
    ONW.chemical.rolesOf(g, id).map((role) => ({ role: ONW.shownRole(role) }))).map((c) => c.role);
  /** 朝が終わった直後に、後覚者へ最終的な役職を伝える（id → 通知文） */
  function results(c) {
    const g = c.g, out = {};
    g.players.filter((p) => !p.isCpu && !(g.drunkOverlay && g.drunkOverlay[p.id]) && !ONW.seal.is(g, p.id) && !(ONW.hack && ONW.hack.isFakeUi(g, p.id)) && (ONW.mimic.actRole(g, p.id, g.initialRoles[p.id]) === "insomniac" || ONW.mimic.eff(g, p.id) === "insomniac" || heldInsom(g, p.id) || chemInsom(g, p.id))).forEach((p) => {
      // 元々の後覚者 / 後から後覚者になった人（怪盗・いたずらっ子などで最終役職が後覚者）の両方に、そのときの最終的な役職を伝える。
      // ケミカルで後覚者を含む場合は、どちらのカードの最終役職も分かるよう2枚とも伝える（作者指示 2026-12-12。
      // 演出も settleMsg が2回分合流して insomList になり、2枚とも順にめくれる）
      const pair = ONW.chemical && ONW.chemical.is(g, p.id) ? chemFinalPair(g, p.id) : null;
      out[p.id] = pair
        ? `夜の行動がすべて終わりました。あなたの最終的な役職は「${ONW.chemical ? ONW.chemical.pairLabel(pair) : pair.map((r) => c.rn(r)).join("＆")}」です。`
        : `夜の行動がすべて終わりました。あなたの最終的な役職は「${c.rn(ONW.shownRole(g.currentRoles[p.id]))}」です。`;
    });
    return out;
  }

  const cpuFinal = (g, id, k) => { const i = k.infoOf(g, id), fin = ONW.shownRole(g.currentRoles[id]); i.mode = "insomniac"; i.finalRole = fin; i.known[id] = fin; };

  // ---- CPUの発言(もとは cpu.js。中身は変更なし) ----
  /** 後覚者の結果開示（本家式）。fin = 最終的な役職。後覚者のままなら「元々後覚者でした。」、変わっていたら「〇〇に役職が変わっていました。」 */
  function insomResult(k, fin) {
    const { rn } = k;
    if (fin === "insomniac") return { short: "元々後覚者", text: "元々後覚者でした。", claim: { kind: "insomniac", role: "insomniac", orig: "insomniac" } };
    return { short: `→ ${rn(fin)}`, text: `${rn(fin)}に役職が変わっていました。`, claim: { kind: "insomniac", role: fin } };
  }
  /** 後覚者を騙るときの嘘の結果開示（結果を言わないと騙りだと透けるので、必ず何か言う） */
  function insomLie(k, g) {
    const { rn, fakeVillageRole } = k;
    const r = Math.random();
    if (r < 0.5) return insomResult(k, "insomniac");                                              // 元々後覚者でした
    const role = fakeVillageRole(g, (x) => x !== "insomniac");
    if (r < 0.8) return insomResult(k, role);                                                     // 〇〇に役職が変わっていました
    return { short: `元々${rn(role)}`, text: `元々${rn(role)}でした。`, claim: { kind: "insomniac", role: "insomniac", orig: role } };   // 別の役職から後覚者になった
  }
  function cpuClaim(k, g, p, r, i, c) {
    const { isNonVillage, nonVillageLie } = k;
    c.co = "insomniac";
    if (!i.finalRole) return;   // 後覚者（情報なし）: COだけする
    if (isNonVillage(i.finalRole)) { const lie = nonVillageLie(g, p, "insomniac", i, i.finalRole); c.co = lie.co; c.result = lie.result; }
    else c.result = insomResult(k, i.finalRole);
  }
  function fakeGot(k, g, i, role) { return { co: "insomniac", result: insomResult(k, role) }; }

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
    if (has("insomniac") && ini !== fin) out.push("insomniac_changed");
    if (ini !== "insomniac" && fin === "insomniac") out.push("insomniac_from_other");
    if (ini === "insomniac" && fin === "insomniac") out.push("insomniac_stayed");
    return out;
  }

  ONW.defineRole("insomniac", {
    achievements,   // 実績
    // 夜の画面(ui.js の renderOnlineNight / chainBlock が引く): 夜の行動がないときの説明文(idle。null なら共通の文言)
    uiNight: {
      idle(X) {
        if (X.logs) return null;
        return `<p class="night-step__hint">あなたに夜の行動はありません。<br>昼になる直前に、その時点での<strong>最終的な役職</strong>が分かります。</p>`;
      },
    },
    // 結果開示(COボタン)の流れ(co.js が kind で引く): 結果の種類(自身が後覚者 / 変わっていた)→ 元々の役職 / 変化後の役職を選ぶ
    coResult: {
      kind: "insom",
      insomSame: () => ["元々後覚者でした。", { kind: "insomniac", role: "insomniac", orig: "insomniac" }, null, "disclose", "元々後覚者"],
      insomOrigRole: (role, K) => [`元々${K.rn(role)}でした。`, { kind: "insomniac", role: "insomniac", orig: role }, null, "disclose", `元々${K.rn(role)}`],
      insomChanged: (role, K) => [`${K.rn(role)}に役職が変わっていました。`, { kind: "insomniac", role }, null, "disclose", `→ ${K.rn(role)}`],
    },
    cpuClaim,
    cpuFakeGot: { kind: "insomniac", make: fakeGot },
    /** 墓荒らし・ドッペルゲンガーで後覚者を手にしたCPUが、続けて言う結果（マイクラ版 _cpuCoOnlyMaybeInsomniacResult と同じ）:
     *  最終的な役職が後覚者のまま → 「元々〇〇でした」(〇〇 = 手にする前の役職)、変わっていた → 「△△に役職が変わっていました」。
     *  最終役職が人外のときは、後覚者CO(cpuClaim)と同じく本当のことは言わず、嘘の結果にする */
    cpuChainLie: (k, g, p, i) => insomLie(k, g),   // 人外が「後覚者を手にした」と騙るときも、結果を言わないと透けるので嘘の結果を続ける
    cpuChainResult(k, g, p, i) {
      const fin = ONW.shownRole(g.currentRoles[p.id]), ini = ONW.shownRole(g.initialRoles[p.id]);
      if (k.isNonVillage(fin)) return insomLie(k, g);
      if (fin === "insomniac") return { short: `元々${k.rn(ini)}`, text: `元々${k.rn(ini)}でした。`, claim: { kind: "insomniac", role: "insomniac", orig: ini } };
      return insomResult(k, fin);
    },
    cpuCoFollow(k, g, p, r, i, c) { if (!c.result && (r !== "insomniac" || i.finalRole)) c.result = insomLie(k, g); },   // 後覚者を騙るのに結果を言わないと透けるので、嘘の結果開示もする
    // CPU: 最終役職を知る(酔い覚め直後 sober / 夜が終わったあと after / 昼に動いたとき notice)
    cpuSober(g, id, i, shown) { i.mode = "insomniac"; i.finalRole = shown; },
    cpuAfter: cpuFinal, cpuNotice: cpuFinal,
    info: { sealTarget: true, deck: 12, name: "後覚者", team: ONW.TEAM.VILLAGE, wakeOrder: 70, sort: 28,
      desc: "夜行動がすべて終わったあと、自分の最終役職を確認できます。" },
    groups: { "transform:light_apostle": 6 },
    settleMsg: { order: 10, run(c, p, mode) {
      const g = c.g, tx = results(c)[p.id];
      if (!p.isCpu && ONW.hack && ONW.hack.isFakeUi(g, p.id)) {   // 銀狼にハッキングされた人: 後覚者と思い込んでいれば、偽の「最終的な役職」（思い込んでいる後覚者のまま）。本当の最終役職は出さない
        if (g.hackRole[p.id] !== "insomniac" || ONW.seal.is(g, p.id)) return { logs: [], insom: null };
        return { logs: [`夜の行動がすべて終わりました。あなたの最終的な役職は「${c.rn("insomniac")}」です。`], insom: "insomniac" };
      }
      // ※既存の挙動を保持: 通常は insom に「生の役職」、再入室(resync)は「本人に見える役職(shownRole)」を入れる
      return { logs: tx ? [tx] : [], insom: tx ? (mode === "settle" ? g.currentRoles[p.id] : ONW.shownRole(g.currentRoles[p.id])) : null };
    } },
    /** 昼に役職が入れ替わって、後覚者から別の役職になった / 別の役職から後覚者になった人は、その瞬間に後覚者の能力が発動し、最終的な役職を知る。
     *  通知するのは入れ替わった本人だけ（交換関係者。作者指示 2026-12-07）。同じ内容は繰り返さない（g.insomDayRole に最後に伝えた役職を残し、
     *  dayShift が複数の経路から呼ばれても1回だけにする） */
    dayShift(c, before) {
      const g = c.g;
      g.players.forEach((p) => {
        const b = ONW.mimic.beforeEff(before, p.id), a = ONW.mimic.eff(g, p.id);   // 模倣の人狼は模倣先に読み替えた役職で見る（9of9）
        if (b === a || (b !== "insomniac" && a !== "insomniac")) return;
        if (c.isDead(p.id) || ONW.hiddenDrunk(g, p.id) || (ONW.hack && ONW.hack.isFakeUi(g, p.id))) return;   // 酔いが覚める前の人は、覚めたときに最終役職を知る / ハッキングされた人には本当の最終役職は出さない
        const shown = ONW.shownRole(g.currentRoles[p.id]);   // 本人に見せる最終役職はカードそのもの（模倣の人狼なら「模倣の人狼」）
        if ((g.insomDayRole || {})[p.id] === shown) return;   // 同じ内容は繰り返さない
        (g.insomDayRole = g.insomDayRole || {})[p.id] = shown;
        if (p.isCpu) { ONW.cpu.notifyInsom(g, p.id); return; }
        const text = `あなたの最終的な役職は「${c.rn(shown)}」になりました。`;
        c.hold(p.id, text);
        if (g.soberLines && g.soberLines[p.id]) g.soberLines[p.id].push(text);
        c.send(p.id, { t: "insomday", text, role: shown });
      });
    },
  });
})(window.ONW);
