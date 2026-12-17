/**
 * 冒涜者（ぼうとくしゃ）: 第三陣営のベータ役職（作者仕様 2026-12-12）。
 *   ・夜に1人を選んで狐憑きにできる背徳者。妖狐が誰かは分からない。能力を使わないこともできる。自身は対象にできない。
 *   ・妖狐・狐憑き・妖狸・狐狼を選ぶと、狐憑きにはせず呪殺させてしまう（占い記録 g.foxInspected を付けるので、
 *     待機時間の呪殺判定は妖狐系・妖狸の既存経路そのまま。最終役職が狐系でなくなっていれば呪殺されない）。
 *   ・妖狐が死亡すると後追いする（背徳者と同じ経路。state.js deathFollowers / vote.js / 昼の遅れ後追い）。
 *   ・待機時間の時点で妖狐がいない（上書きで消えた・墓地）場合、発狂死する（演出は背徳者の発狂と同じ。
 *     狐憑きがいても救われない点が背徳者と違う）。
 *   ・裏設定: 発狂するのは待機時間時点で冒涜者である人。誰かを狐憑きに変えたあと冒涜者がほかの役に
 *     変わっていれば、その人は発狂も後追いもしない（判定はすべて最終盤面の冒涜者）。
 *   ・処理順は鍵師のあと・占いより早い（夜の seer 段階 order 24。鍵師23の直後、占い師25の直前）。
 *     夜に占い師と冒涜者が同じ人を対象にしたら、占い師の結果は妖狐になり、その人は狐憑きとして呪殺される
 *     （seer.js が marked() を見て結果を妖狐にする。呪殺は占い記録＋最終役職の狐憑きで既存経路）。
 *   ・封印や鍵師によって能力が失敗した場合も発狂死する（作者追加仕様 2026-12-12）。
 *     鍵師の失敗はロックの演出（keymaster.failRev）を必ず出す。封印の失敗は seal.failIfSealed が
 *     noteFailed() に記録する（対象を選んで使おうとしたときだけ。使わない選択は失敗ではない）。
 *   ・狐憑きになっても本人への通知はない（自認は村人のまま。fox_marked の既存仕様）。
 *   ・シナジー: 妖狐が必ず現世にいる（roles.js の個数ルール playersOnly。占い師は妖狐のシナジーで付く）。
 *     黒狐とは一緒に出ない（roles.js BF_EXCL）。
 *   ・変化候補は背徳者と同じ: 銀色の影○・ペルソナ○・シャッフラー○／ラッキーブロック×（背徳者と同じく
 *     lucky_block.js の NAMED_EXCLUDED）／光・闇・模倣・コスプレ・クローン×（第三陣営の構造）。
 *   ・墓荒らし・ドッペル経由: 朝の連鎖（morning.run）で選べる。酔い覚めも同じ。
 *     ハッキング思い込み: silver_wolf.js の fakeResult に偽の結果文・演出。
 *   ・実績: 作者指定が無いので追加しない。
 * 状態: g.blasphemerLog = [{ by, target, outcome: "mark"|"curse"|"skip"|"fail" }]
 *       g.blasphemerMad = [発狂死する冒涜者の席]（待機時間判定。死亡自体は背徳者と共通の g.madPending 経路）
 */
(function (ONW) {
  const ID = "blasphemer";
  const CURSE_ROLES = ["fox", "fox_marked", "yokai_tanuki", "kitsune_wolf"];
  const nm = (g, id) => ((g.players || []).find((q) => q.id === id) || {}).name || "?";
  const hasRole = (g, id, r) => ONW.chemical ? ONW.chemical.hasRole(g, id, r) : (g.currentRoles || {})[id] === r;
  const cardsOf = (g, id) => ONW.chemical ? ONW.chemical.rolesOf(g, id, false) : [(g.currentRoles || {})[id]];

  /** 最終盤面で冒涜者を持っている席（ケミカルはどちらかのカード） */
  const holders = (g) => (g.players || []).filter((p) => hasRole(g, p.id, ID)).map((p) => p.id);
  /** 現世（プレイヤーの席）に妖狐がいるか。墓地の妖狐・上書きで消えた妖狐は含まない */
  const foxPresent = (g) => (g.players || []).some((p) => hasRole(g, p.id, "fox"));
  /** 妖狐が死んだとき後を追う冒涜者（酔いが覚めていない人は覚めたときに扱う） */
  const followersOf = (g) => holders(g).filter((id) => !ONW.hiddenDrunk(g, id));
  /** 妖狐の乗っ取り勝利で一緒に勝つ冒涜者（生きている人。発狂死した人は含まない） */
  const partners = (g, dead) => holders(g).filter((id) => !lostBy(g, id) && !(dead || ONW.vote.deadSet(g)).has(id));
  /** 発狂死が決まっている冒涜者（投票権と勝利条件を失っている席） */
  const lostBy = (g, id) => !!g && (g.blasphemerMad || []).includes(id) && hasRole(g, id, ID);
  const MAD_TEXT = "妖狐がいなかったため、発狂して死亡しました。";
  const FAIL_MAD_TEXT = "能力が失敗したため、発狂して死亡しました。";
  /** 封印・鍵師で能力が失敗した冒涜者を記録する（発狂死の判定は待機時間／昼の lateMad で、最終盤面の冒涜者だけ） */
  const noteFailed = (g, id) => { if (id) g.blasphemerFailed = [...new Set([...(g.blasphemerFailed || []), id])]; };
  const failed = (g, id) => (g.blasphemerFailed || []).includes(id);
  /** この人を狐憑きにした記録があるか（占い師の結果を妖狐にする判定） */
  const marked = (g, id) => (g.blasphemerLog || []).some((e) => e.target === id && e.outcome === "mark");

  /**
   * 能力の実行（夜・朝の連鎖・酔い覚め・CPU共通）。
   * actor: 使う人の席 / target: 対象の席（null なら使わない）/ label: 夜ログの名乗り（「冒涜者 ○○」等）。
   * 戻り値 { line, reveal, outcome }。line は本人への文、reveal は本人の画面だけの朝演出。
   */
  function apply(g, actor, target, label) {
    const log = (outcome) => { (g.blasphemerLog = g.blasphemerLog || []).push({ by: actor, target: target || null, outcome }); };
    if (!target || target === actor || !(g.players || []).some((q) => q.id === target)) {
      log("skip");
      g.nightLogsAll.push(`${label} は能力を使いませんでした。`);
      return { line: "能力を使いませんでした。", reveal: null, outcome: "skip" };
    }
    const gate = ONW.keymaster && ONW.keymaster.gate ? ONW.keymaster.gate(g, actor, [target]) : null;
    if (gate) {   // 鍵師のロック: 自分・対象のどちらかがロック中なら変化に失敗する（呪殺もしない）。ロックの演出を出し、発狂死の対象に記録する
      log("fail"); noteFailed(g, actor);
      const line = ONW.keymaster.fail(g, actor, gate, "変化", [target], label);
      return { line, reveal: ONW.keymaster.failRev(g, actor, actor), outcome: "fail" };
    }
    if (cardsOf(g, target).some((r) => CURSE_ROLES.includes(r))) {
      log("curse");
      if (ONW.foxInspect) ONW.foxInspect(g, target);   // 呪殺の記録（待機時間に妖狐系・妖狸の既存経路で呪殺される）
      g.nightLogsAll.push(`${label} は ${nm(g, target)} を呪殺しました。`);
      if (ONW.watcher) ONW.watcher.touch(g, actor, [target]);
      return { line: `${nm(g, target)} を狐憑きにしようとしましたが、呪殺してしまいました。`, reveal: { kind: "peek", items: [{ k: `p:${target}`, role: "__foxsee" }] }, outcome: "curse" };
    }
    if (ONW.nezumiGirl && ONW.nezumiGirl.protects(g, target, "fox_marked")) {   // ねずみ娘: 単独第三の狐憑き化（上書き）は守られて失敗する（作者仕様 2026-12-17。封印・鍵師の失敗と違い発狂死はしない＝案）
      log("nezumi");
      g.nightLogsAll.push(`${label} は ${nm(g, target)} を狐憑きにしようとしましたが、ねずみ娘に守られていて失敗しました。`);
      if (ONW.watcher) ONW.watcher.touch(g, actor, [target]);
      return { line: ONW.nezumiGirl.FAIL_TEXT, reveal: ONW.nezumiGirl.failRev(`p:${target}`), outcome: "nezumi" };
    }
    log("mark");
    ONW.promoteRole(g, target, "fox_marked");   // 狐憑き化（ケミカルは優先カードが書き換わる。本人への通知なし）
    g.nightLogsAll.push(`${label} は ${nm(g, target)} を狐憑きにしました。`);
    if (ONW.watcher) ONW.watcher.touch(g, actor, [target]);
    return { line: `${nm(g, target)} を狐憑きにしました。`, reveal: { kind: "peek", items: [{ k: `p:${target}`, role: "fox_marked" }] }, outcome: "mark" };
  }

  // ---- 発狂死（待機時間時点で妖狐がいない） ----
  /** 待機時間の判定: 酔いが覚めている冒涜者は、現世に妖狐がいなければ発狂死する。
   *  死亡・演出は背徳者の発狂と共通の経路（g.madPending / g.madChainSettle / settleMsg の mad）に相乗りする。
   *  背徳者の settlePre（order 5）が先に g.madPending を作るので、こちらは order 6 で足すだけ。 */
  function judgeSettle(g) {
    g.blasphemerMad = g.blasphemerMad || [];
    g.blasphemerJudged = [...new Set([...(g.blasphemerJudged || []), ...holders(g).filter((id) => !ONW.hiddenDrunk(g, id))])];   // 待機時間時点で冒涜者だった人は判定済み（昼に妖狐が消えても発狂しない。酔い中の人は覚めたときに判定）
    const noFox = !foxPresent(g);
    const ids = holders(g).filter((id) => !ONW.hiddenDrunk(g, id) && !(g.deadIds || []).includes(id) && !g.blasphemerMad.includes(id) && (noFox || failed(g, id)));   // 妖狐がいない場合に加え、封印・鍵師で失敗した冒涜者も発狂死する
    if (!ids.length) return [];
    g.blasphemerMad.push(...ids);
    g.madPending = [...new Set([...(g.madPending || []), ...ids])];
    g.madSettleIds = [...new Set([...(g.madSettleIds || []), ...ids])];
    const chain = ONW.fanatic ? ONW.fanatic.madChainOf(g, ids) : ids.map((id) => ({ id, label: "発狂", depth: 0 }));
    const have = new Set((g.madChainSettle || []).map((e) => JSON.stringify(e)));
    g.madChainSettle = [...(g.madChainSettle || []), ...chain.filter((e) => !have.has(JSON.stringify(e)))];
    return ids;
  }
  /** 昼のうちの発狂（酔いが覚めた冒涜者・昼に冒涜者になった人で、妖狐がいない場合）。
   *  背徳者の lateMad と同じ間合い（fanfollow 演出 → 死亡）。何度呼んでも二重にならない */
  function lateMad(c, delay) {
    const g = c.g;
    if (g.phase !== ONW.PHASE.ONLINE_DAY) return;
    const dead = new Set(g.deadIds || []), noFox = !foxPresent(g);
    g.blasphemerMadLate = g.blasphemerMadLate || [];
    const ids = holders(g).filter((id) => !ONW.hiddenDrunk(g, id) && !dead.has(id) && !g.blasphemerMadLate.includes(id) && !(g.madPending || []).includes(id) && (failed(g, id) || (noFox && !(g.blasphemerJudged || []).includes(id))));   // 昼の失敗（酔い覚めの連鎖など）は判定済みでも発狂死する
    if (!ids.length) return;
    g.blasphemerMad = [...new Set([...(g.blasphemerMad || []), ...ids])];
    g.blasphemerJudged = [...new Set([...(g.blasphemerJudged || []), ...ids])];
    g.blasphemerMadLate.push(...ids);
    const chain = ONW.fanatic ? ONW.fanatic.madChainOf(g, ids) : ids.map((id) => ({ id, label: "発狂", depth: 0 }));
    const m = { t: "fanfollow", chain, delay: delay || 0 };
    c.sendAll(m); c.sendSpec(m);
    ids.forEach((id) => { const p = g.players.find((q) => q.id === id); if (p && !p.isCpu) c.hold(id, failed(g, id) && !noFox ? FAIL_MAD_TEXT : MAD_TEXT); });
    setTimeout(() => {
      const cur = ONW.game;
      if (!cur || cur !== g || ![ONW.PHASE.ONLINE_DAY, ONW.PHASE.ONLINE_VOTE].includes(g.phase)) return;
      ids.forEach((id) => { if (!(g.deadIds || []).includes(id)) ONW.net.killPlayer(id, null, "mad"); });
    }, (delay || 0) + 3200);
  }
  /** 昼のうちの後追い（酔いが覚めた冒涜者・昼に冒涜者になった人で、妖狐がすでに死んでいる場合）。
   *  背徳者の lateFollow と同じ間合い。何度呼んでも二重にならない */
  function lateFollow(c, delay) {
    const g = c.g;
    if (g.phase !== ONW.PHASE.ONLINE_DAY) return;
    const dead = new Set(g.deadIds || []);
    const by = (g.players || []).map((p) => p.id).find((id) => hasRole(g, id, "fox") && dead.has(id));
    if (!by) return;
    g.blasphemerFollowPending = g.blasphemerFollowPending || [];
    const ids = followersOf(g).filter((id) => !dead.has(id) && !g.blasphemerFollowPending.includes(id));
    if (!ids.length) return;
    g.blasphemerFollowPending.push(...ids);
    const chain = [...ids.map((id) => ({ id, label: "後追い", depth: 0 })), ...(ONW.fox ? ONW.fox.chainView(g, ids, "fanatic") : [])];
    const m = { t: "fanfollow", chain, delay: delay || 0 };
    c.sendAll(m); c.sendSpec(m);
    setTimeout(() => {
      const cur = ONW.game;
      if (!cur || cur !== g || ![ONW.PHASE.ONLINE_DAY, ONW.PHASE.ONLINE_VOTE].includes(g.phase)) return;
      ids.forEach((id) => ONW.net.killPlayer(id, nm(g, by), "fanatic"));
    }, (delay || 0) + 3200);
  }

  // ---- CPU ----
  /** CPUの夜・朝の行動: 自分以外のランダムな1人を対象にする（デバッグ指定があればそれ。指定が「使わない」なら使わない） */
  function cpuRun(n, p, label, cur, rid) {
    const g = n.g, f = n.forced(p), i = n.infoOf(p.id);
    const others = g.players.filter((q) => q.id !== p.id);
    const t = f.player && f.player !== p.id && n.validPlayer(p, f.player) ? f.player : (others.length ? n.pick(others).id : null);
    const r = apply(g, p.id, t, label);
    if (!cur) { i.mode = ID; i.target = t; }
    i.blasphemerTarget = t;
    n.hold(p.id, r.line);
    if (t) n.ob(p.id, [t]);
    n.nn(rid);
  }

  ONW.blasphemer = { holders, foxPresent, followersOf, partners, lostBy, apply, judgeSettle, lateMad, lateFollow, noteFailed, failed, marked, MAD_TEXT, FAIL_MAD_TEXT, CURSE_ROLES };

  ONW.defineRole(ID, {
    info: { observe: "player", deck: 191, name: "冒涜者", team: ONW.TEAM.THIRD, wakeOrder: 46, sort: 74,
      desc: "夜に1人を選んで狐憑きにできる背徳者です。\n妖狐が誰かは分かりません。\n妖狐・狐憑き・妖狸・狐狼を選ぶと、\nその人を呪殺してしまいます。\n妖狐が死亡すると後追いします。\n待機時間の時点で妖狐がいない場合、\n発狂死します。\n封印や鍵師によって能力が失敗した場合も\n発狂死します。\n能力を使わないこともできます。" },
    groups: { "transform:silver_shadow": 21.5 },   // 銀色の影の変化先（背徳者21の直後。変化候補は背徳者と同じ）
    uiNight: {
      action(X) {
        const { later, nowSel } = X;
        return `<p class="night-step__hint">上のテーブルから、<strong>狐憑きにしたい人</strong>のカードを1人分押してください。（自分以外）<br>選ばずに確定すると、能力を使いません。妖狐・狐憑き・妖狸・狐狼を選ぶと呪殺してしまいます。${later}</p>${nowSel("")}`;
      },
      chainReady: () => true,   // 使わないこともできる
      chainHow: () => "<strong>狐憑きにしたい人</strong>のカードを押して（自分以外・使わないこともできます）",
    },
    stagePick: {},   // 夜(と朝の連鎖)にカードを押して行動する: プレイヤー1人（自分以外・任意）
    // CPUの発言: 第三陣営の役職は名乗らない（背徳者と同じく他の村役職を騙る）
    cpuClaim(k, g, p, r, i, c) { const pl = k.coverLie(g, p, r); c.co = pl.co; c.result = pl.result; },
    cpuNight: { order: 24, stage: "seer", chain: true, run: cpuRun },   // 鍵師(23)の直後
    night: {
      kind: "seer", order: 24,   // 鍵師(23)のあと。墓荒らし・ドッペル・怪盗など役職が動く段階より前
      complete: () => true,   // 能力を使わないこともできる
      normalize: (c, players) => ({ players: players.slice(0, 1), graves: [] }),
      resolve(c, p) {
        const g = c.g, t = c.selOf(p).players[0] || null;
        const r = apply(g, p.id, t === p.id ? null : t, `${c.rn(c.eff(p))} ${p.name}`);
        c.hold(p.id, r.line);
        if (t && t !== p.id) { ONW.observeNote(g, p.id, [t], null, ID); ONW.newsNote(g, ID); }
        if (r.reveal) c.rev[p.id] = r.reveal;
      },
    },
    /** 墓荒らし・ドッペルゲンガーで冒涜者を手にしたとき（朝のうち）/ 酔いが覚めた冒涜者が昼に使うとき。
     *  選ばなければ使わない。朝の時点の盤面で狐憑き化・呪殺記録が入る */
    morning: {
      run(c) {
        const g = c.g, t = c.players && c.players.length ? c.players[0] : null;
        const r = apply(g, c.id, t === c.id ? null : t, c.label);
        return { lines: [r.line], reveal: r.reveal, nextChain: null, ...(r.outcome === "fail" ? { failed: true } : {}) };   // 鍵師のロック失敗: reveal はロックの演出（failRev）
      },
    },
    /** 待機時間: 妖狐がいなければ発狂死を決める（背徳者の settlePre order 5 の直後） */
    settlePre: { order: 6, run(c) { judgeSettle(c.g); } },
    /** 本人の画面へ: 発狂の説明文と、全員の画面の発狂演出（背徳者と共通の mad フィールド） */
    settleMsg: { order: 13, run(c, p) {
      const g = c.g, out = {};
      if ((g.madChainSettle || []).length) out.mad = g.madChainSettle.slice();
      if (!p.isCpu && lostBy(g, p.id) && !ONW.hiddenDrunk(g, p.id)) out.logs = [failed(g, p.id) && foxPresent(g) ? FAIL_MAD_TEXT : MAD_TEXT];
      return out;
    } },
    /** 酔いが覚めた冒涜者: 妖狐が死んでいれば後追い、いなければ発狂死 */
    daySober(c) { lateFollow(c, 4000); lateMad(c, 4000); },
    /** 昼に役職が動いて冒涜者になった人: 妖狐が死んでいれば後追い、いなければ発狂死 */
    dayCheck(c) { lateFollow(c, 300); lateMad(c, 300); },
    soberExtra(c, id) { return lostBy(c.g, id) ? { lines: [failed(c.g, id) && foxPresent(c.g) ? FAIL_MAD_TEXT : MAD_TEXT] } : {}; },
    // 結果開示(COボタン): 「冒涜者CO」だけで終わらせられる(noChain)。結果開示で対象を選ぶ
    coResult: {
      kind: "blasphemer", targetLabel: "狐憑きにした相手", noChain: true,
      pickPlayer: (id, K) => [`${K.nameOf(id)} を狐憑きにしました。`, { kind: "blasphemer", target: id }, null, "disclose", `${K.nameOf(id)} を狐憑きに`],
    },
  });
})(window.ONW = window.ONW || {});
