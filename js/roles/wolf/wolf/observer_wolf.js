/**
 * 観測の人狼（マイクラ版 OBSERVER_WOLF を参考）: 人狼陣営の「人狼系」。夜は人狼と同じく仲間の人狼が分かり、占い・判定・勝利条件も人狼と同じ。
 * 夜の能力はなく、朝のあとの待機時間に「昨夜だれが誰（どの墓地）に能力を使っていたか」を知る（使った役職は分からない）。
 *   ・観測結果は「〇〇は△△に能力を使っていました。」の形。同じ内容は1回にまとめ、並びはランダム（js/state.js の ONW.observerLines）
 *   ・夜に能力を使った記録は ONW.observeNote（js/state.js）。各役職の night.resolve / cpuNight と、朝の能力(net.js)から呼ばれる。新聞と同じく、昼に酔いが覚めてからの能力は記録しない
 *   ・観測結果は1人1回だけ（g.observerSeen[ID] = { lines }）。再入室では同じ内容を返す
 *   ・最終盤面で酔いが覚めている観測の人狼にだけ伝わる。酔っ払い中は、酔いが覚めたときに伝わる（soberLines）
 *   ・待機時間のメッセージ(settle)に logs（情報確認に載る文章）と observe（演出用の観測結果）を載せる。演出は stageSettle（カードがめくれて観測結果が飛び出す。js/stage.js の stage.observe）
 */
(function (ONW) {
  const K = ONW.wolfKit;
  const sealed = (g, id) => !!(ONW.seal && ONW.seal.is(g, id));   // 封印の狂人に封印されている席は、観測結果を受け取れない（2of4a）
  /** この人に伝える観測結果（初回に決めて保存。以降は同じものを返す） */
  function deliver(g, id) {
    g.observerSeen = g.observerSeen || {};
    if (!g.observerSeen[id]) g.observerSeen[id] = { lines: ONW.observerLines(g) };
    return g.observerSeen[id].lines;
  }
  /** 情報確認に載せる文章 */
  const textOf = (lines) => ["【観測通知】", ...(lines.length ? lines : ["観測できる夜能力はありませんでした。"])];

  /** CPU の観測の人狼: 観測結果（誰が誰・どの墓地に能力を使ったか）を覚える（人狼側CPUの知識。発言への利用は今後） */
  function cpuLearn(g, id) { if (g.smokeOn) return;   // 煙幕: 観測通知はCPUも受け取らない
    g.cpuInfo = g.cpuInfo || {};
    const i = ONW.cpu && ONW.cpu.kit && ONW.cpu.kit.infoOf ? ONW.cpu.kit.infoOf(g, id) : null;
    if (!i) return;
    i.observed = (g.observeLog || []).filter((e) => !e.poetOnly).map((e) => ({ from: e.from, players: e.players.slice(), graves: e.graves.slice() }));   // poetOnly（ドーナツ配達）は観測できない
    i.observedAt = Date.now();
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
    // 「自分が能力の対象になった」はマイクラ版 watcherTouched と同じ固定11種の記録だけで数える（観測ログ全体ではない。ドーナツ配達などは対象外）
    if (fin === "observer_wolf") {
      const vals = (m) => Object.values(m || {});
      const seerHit = vals(g.seerData).some((d) => d && d.targetId === id) || vals(g.apprenticeSeerData).some((d) => d && d.targetId === id) || vals(g.senseSeerTarget).includes(id) || vals(g.fingerReaderTargets).includes(id);
      const touched =
        vals(g.robberTarget).includes(id) ||          // 怪盗の交換
        vals(g.visitorTargets).includes(id) ||        // 訪問者の訪問
        vals(g.watchdogOwners).includes(id) ||        // 番犬の飼い主
        vals(g.keyTargets).includes(id) || ((g.keyLocks || {})[id] || 0) > 0 ||   // 鍵師のロック
        vals(g.exposeTargets).includes(id) ||         // 暴露
        vals(g.sealTargets).includes(id) ||           // 封印
        vals(g.muzzleTargets).includes(id) ||         // 口封じ
        vals(g.boarMadmanTarget).includes(id) ||      // 猪の狂人の印
        vals(g.mindWolfTarget).includes(id) ||        // 心眼の人狼の見抜き
        seerHit ||                                    // 占い師系の確認
        vals(g.troubleChoice).some((pr) => Array.isArray(pr) && pr.includes(id));   // いたずらっ子の入れ替え
      if (touched) out.push("observer_observed_self");
    }
    return out;
  }

  ONW.defineRole("observer_wolf", {
    coResult: { kind: "observer_wolf", form: "two", twoHint: "能力を使っていた人と、使われていた相手を選んでください（1人目が使った人・2人目が相手）。", noneLabel: "能力を使っていた人はいなかった",
      pickTwo: (sel, K) => [K.nameOf(sel[0]) + "が" + K.nameOf(sel[1]) + "に能力を使っていました。", { kind: "observer_wolf", actor: sel[0], target: sel[1] }, null, "disclose", K.nameOf(sel[0]) + " → " + K.nameOf(sel[1]) + "に能力"],
      pickNoneTwo: () => ["能力を使っていた人はいませんでした。", { kind: "observer_wolf", none: true }, null, "disclose", "能力使用なし"] },

    achievements,   // 実績
    info: { sealTarget: true, deck: 51, name: "観測の人狼", team: ONW.TEAM.WOLF, wakeOrder: 10, sort: 1.55,
      desc: "他の人狼を確認できます。朝のあとの待機時間に、昨夜だれが誰（どの墓地）に能力を使っていたかが分かります（能力を使った役職は分かりません）。結果は昼の情報確認からいつでも見返せます。酔っ払っているときは、酔いが覚めたときに分かります。占い・判定・勝利条件は常に人狼として扱われます。" },
    groups: { wolf: 8.6, "transform:dark_avatar": 9.1 },
    nightMsg: K.nightMsg, got: K.got,
    /** 酔い覚めの演出: 仲間の人狼の🐺に加えて、観測結果(observe)を渡す。stageSober が自分のカードがめくれたあとに飛び出させる */
    soberPeek(c, id, fin) { return sealed(c.g, id) ? K.soberPeek(c, id, fin) : Object.assign({}, K.soberPeek(c, id, fin), { observe: deliver(c.g, id) }); },
    // 酔い覚め(stage.js の soberPeek): 仲間の🐺・墓地がめくれたあと、観測結果が飛び出す
    stageSober: { listLate: { order: 99, run(sp, list, SK) { if (sp.observe) SK.later(() => { if (ONW.stage.observe) ONW.stage.observe(sp.observe); }, 300 + list.length * 380 + 500); } } },
    // 夜の画面: 夜の行動がない観測の人狼向けの説明（仲間の人狼の表示は共通の文言のあとに出る）
    uiNight: {
      idle(X) {
        if (X.logs) return null;
        return `<p class="night-step__hint">あなたに夜の行動はありません。<br>朝のあとの待機時間に、<strong>昨夜だれが誰に能力を使っていたか</strong>（観測結果）が分かります。結果は昼の「情報確認」からも見返せます。</p>`;
      },
    },
    // 朝の待機時間(stage.js が g.settleObserve を受け取って呼ぶ): 観測の人狼「本人の画面だけ」で、自分のカードがめくれて「観測の人狼」と出たあと、観測結果が飛び出す（昼になったら伏せる）
    stageSettle: {
      field: "settleObserve", shown: "settleObserveShown",
      run: { order: 50, run(lines, SK) {
        const me = `p:${ONW.net.myId()}`;
        SK.later(() => { SK.show(me, "observer_wolf", true); SK.paint(SK.G()); }, 500);
        SK.later(() => { if (ONW.stage.observe) ONW.stage.observe(lines); }, 1500);
      } },
    },
    /** 酔いが覚めた観測の人狼: 仲間の人狼に加えて、観測結果が分かる */
    soberLines(c, id, fin) {
      const g = c.g;
      return sealed(g, id) ? K.soberLines(c, id, fin) : [...K.soberLines(c, id, fin), ...textOf(deliver(g, id))];
    },
    /** 昼に役職が動いて観測の人狼になった人: 観測済みフラグを消して、その場で観測結果を伝える(酔いが覚める前の人は、覚めたときに伝わる)。CPUは結果を覚える */
    dayShift(c, before) {
      const g = c.g;
      g.players.forEach((p) => {
        if (ONW.mimic.beforeEff(before, p.id) === ONW.mimic.eff(g, p.id) || ONW.mimic.eff(g, p.id) !== ONW.ROLE.OBSERVER_WOLF) return;   // 模倣先に読み替えた役職で見る（9of9）
        if (c.isDead(p.id) || ONW.hiddenDrunk(g, p.id) || sealed(g, p.id) || (ONW.hack && ONW.hack.isFakeUi(g, p.id))) return;   // 封印されている席には観測結果を渡さない（2of4a） / ハッキングされた人には本当の結果は出さない
        const seat = ONW.roleNoticeSeat(g, p.id, ONW.ROLE.OBSERVER_WOLF);   // 知らないうちに観測の人狼になった人には出さない（クライアント分はエージェントへ）
        if (!seat) return;
        if (g.observerSeen) delete g.observerSeen[p.id];
        const lines = deliver(g, p.id);
        const tx = textOf(lines);
        if (p.isCpu && seat === p.id) { cpuLearn(g, p.id); tx.forEach((t) => c.hold(p.id, t)); return; }   // CPUも人間と同じ観測通知を情報確認に残す
        tx.forEach((t) => c.hold(seat, t));
        if (g.soberLines && g.soberLines[seat]) g.soberLines[seat].push(...tx);
        const sp = g.players.find((q) => q.id === seat);
        if (sp && !sp.isCpu) c.send(seat, { t: "observeday", lines, role: ONW.shownRole(g.currentRoles[p.id]) });
      });
    },
    /** 昼に酔いが覚めたCPUの観測の人狼も観測結果を覚える */
    soberReveal: { order: 90, run(c, ids) { const g = c.g; ids.forEach((id) => { const p = g.players.find((q) => q.id === id); if (p && p.isCpu && ONW.mimic.eff(g, id) === ONW.ROLE.OBSERVER_WOLF && !sealed(g, id)) { deliver(g, id); cpuLearn(g, id); } }); } },
    /** 待機時間: CPUの観測の人狼も観測結果を覚える */
    settlePost: { order: 25, run(c) { const g = c.g; ONW.observerHolders(g).forEach((p) => { if (p.isCpu && ONW.roleNoticeSeat(g, p.id, ONW.ROLE.OBSERVER_WOLF) === p.id) { deliver(g, p.id); cpuLearn(g, p.id); } }); } },   // 知らないうちに観測の人狼になったCPU・クライアントCPUには覚えさせない
    /** 待機時間: 最終盤面で酔いが覚めている観測の人狼に、観測結果を伝える（再入室では、すでに伝えた分だけ同じ内容を返す） */
    settleMsg: { order: 25, run(c, p, mode) {
      const g = c.g;
      if (!p.isCpu && ONW.hack && ONW.hack.isFakeUi(g, p.id)) {   // 銀狼にハッキングされた人: 本当の観測結果は出ず、観測の人狼と思い込んでいれば偽の結果（その人にだけ）
        const fl = g.hackRole[p.id] === "observer_wolf" && !sealed(g, p.id) ? ONW.hack.pub(g, p.id, "observe", mode === "settle") : null;
        return fl ? { logs: textOf(fl), observe: { lines: fl } } : {};
      }
      if (p.isCpu) return {};
      const client = ONW.proxyAgent && ONW.proxyAgent.active(g, p.id) ? ONW.proxyAgent.clientOf(g, p.id) : null;
      for (const holder of [p.id, client].filter(Boolean)) {   // 本人分＋クライアント分（クライアントの観測結果はエージェントだけが得る）
        if (ONW.mimic.eff(g, holder) !== ONW.ROLE.OBSERVER_WOLF || ONW.hiddenDrunk(g, holder) || sealed(g, holder)) continue;   // 封印されている観測の人狼には、観測結果が出ない（2of4a）
        if (ONW.roleNoticeSeat(g, holder, ONW.ROLE.OBSERVER_WOLF) !== p.id) continue;   // 知らないうちに観測の人狼になった本人には、通知もカードのめくれも出さない
        if (mode === "resync" && !(g.observerSeen || {})[holder]) continue;
        const lines = deliver(g, holder);
        return { logs: textOf(lines), observe: { lines } };
      }
      return {};
    } },
  });
})(window.ONW);
