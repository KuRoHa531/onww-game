/**
 * cpu.js — CPUプレイヤーの思考（ホストの端末で動く）
 * 夜の行動 → 昼の発言(CO) → 投票 を、役職ごとの持っている情報から決める。
 */
window.ONW = window.ONW || {};
(function (ONW) {
  const cpu = {};
  const rn = (r) => ONW.roles.getInfo(r).name;
  const pick = (a) => ONW.utils.randomChoice(a);
  const nameOf = (g, id) => (g.players.find((p) => p.id === id) || {}).name || "?";
  const infoOf = (g, id) => (g.cpuInfo[id] = g.cpuInfo[id] || { known: {}, grave: [] });
  const proxyAgentOf = (g, client) => (ONW.proxyAgent ? ONW.proxyAgent.agentOf(g, client) : null);
  const proxyClientOf = (g, agent) => (ONW.proxyAgent && ONW.proxyAgent.active(g, agent) ? ONW.proxyAgent.clientOf(g, agent) : null);
  const isProxyClient = (g, id) => !!(ONW.proxyAgent && ONW.proxyAgent.isClient(g, id));
  // 代行実行の前後で、クライアントCPUの知識に増えた分（能力の結果）だけをエージェントCPUへ移す
  const proxyInfoSnap = (g, client) => { const i = infoOf(g, client); return { known: { ...i.known }, grave: [...(i.grave || [])] }; };
  const proxyInfoMove = (g, client, agent, snap) => {
    if (!agent || !snap) return;
    const ci = infoOf(g, client), ai = infoOf(g, agent);
    Object.entries(ci.known).forEach(([k, v]) => { if (snap.known[k] !== v) { ai.known[k] = v; if (snap.known[k] === undefined) delete ci.known[k]; else ci.known[k] = snap.known[k]; } });
    (ci.grave || []).forEach((x) => { if (!snap.grave.includes(x) && !ai.grave.includes(x)) ai.grave.push(x); });
    ci.grave = (ci.grave || []).filter((x) => snap.grave.includes(x));
  };

  const WOLF = () => ONW.WOLF_KIND;
  const isWolf = (r) => WOLF().includes(r);
  const isMad = (r) => ONW.MAD_KIND.includes(r);
  /** 人外(村人陣営でない役職: 人狼・狂人・てるてる・第三陣営など)。奪った/最終的に手にした役職がこれなら、昼は村人側と偽る */
  const isNonVillage = (r) => ONW.roles.getInfo(r).team !== "village";

  /** 役職ファイル(js/roles/<役職>.js)のCPUフックが使う道具(役職固有ではない) */
  cpu.kit = {
    infoOf, isWolf, isMad, pick, nameOf,
    isVisibleWolf: (r) => ONW.WOLF_LOOK.includes(r),   // 🐺として見える役職（一匹狼は誰からも見えない・スパイは見える）
    isLookAll: (r) => ONW.WOLF_LOOK_ALL.includes(r),   // マーリン・魔界公爵に見える役職（一匹狼も含む・スパイも見える）
    seenAs: (r) => (ONW.WOLF_KIND.includes(r) ? r : ONW.WOLF_LOOK_ALL.includes(r) ? "werewolf" : r),   // CPUが覚える役職: 本物の人狼系はそのまま、スパイは「人狼」として覚える（役職は分からない）
  };
  /** 墓荒らし・ドッペル・酔い覚めのあと、朝のうちに夜の行動を使える役職(cpuNight.chain を持つ役職)。excl は除く */
  cpu.chainRoles = (excl) => ONW.roleIds().filter((id) => id !== excl && ((ONW.roleDef(id) || {}).cpuNight || {}).chain);
  /** 墓荒らし・ドッペルで手にしたあと、続けて「その役職の結果」を言える役職か: 朝のうちに夜の行動を使える役職(chain)か、夜の行動はなくても
   *  夜の始まりに見える情報を持つ役職(共有者の相方・後覚者の最終役職など)で cpuChainResult を持つもの（マイクラ版 _cpuCoOnlyPostTransformNightResultIfNeeded と同じ考え方） */
  cpu.hasChainResult = (id) => cpu.chainRoles().includes(id) || !!ONW.roleHook(id, "cpuChainResult");
  /** CPUの夜の行動の実行リスト: [{ roles, nd(=cpuNight), order, idx }]（同じ run を共有する役職は1組にまとまる） */
  const nightSteps = () => {
    const steps = [];
    ONW.roleIds().forEach((id, idx) => {
      const nd = (ONW.roleDef(id) || {}).cpuNight;
      if (!nd || typeof nd.run !== "function") return;
      let s = steps.find((x) => x.nd.run === nd.run);
      if (!s) steps.push((s = { nd, order: nd.order == null ? 100 : nd.order, idx, roles: [] }));
      s.roles.push(id);
    });
    return steps.sort((a, b) => a.order - b.order || a.idx - b.idx);
  };

  /** CPUの夜行動（占い師系 → 墓荒らし → ドッペルゲンガー → シャッフラー → グレムリン → 怪盗 → いたずらっ子の順）。占いは初期役職を見るので順序に影響されない。
   *  役職ごとの行動は各役職ファイルの cpuNight.run（order の小さい順）。ここは「誰が・いつ使うか」の枠組みだけ */
  cpu.runNight = function (g, stage, ids, plan) {   // plan（配列）を渡すと、段階の行動は実行せず計画 { roles, order, idx, actors, exec } だけを積む（net.js の runNightStage が人間と混ぜて順番を決める）
    // stage: "init" | "seer" | "chesed" | "relic" | "doppel" | "shuffler" | "gremlin" | "robber" | "tm"（省略時は全部を起床順に実行）
    const all = !stage;
    if (all || stage === "init") g.cpuInfo = {};
    g.cpuInfo = g.cpuInfo || {};
    // 酔っ払いが重なっているCPUは、酔いが覚める(late)までは夜の行動も情報もない
    const baseCpus = stage === "late" ? g.players.filter((p) => (ids || []).includes(p.id) && !(ONW.amnesia && ONW.amnesia.is(g, p.id))) : g.players.filter((p) => (p.isCpu || (stage !== "morning" && ONW.hack && ONW.hack.autoReal(g, p))) && !(g.drunkOverlay && g.drunkOverlay[p.id]) && !(ONW.amnesia && ONW.amnesia.is(g, p.id)));
    // エージェント代行: クライアント自身は動かず、CPU（またはハッキング自動）のエージェントが代行するときだけクライアント席を実行者にする。
    // 人間エージェントの代行は net.js の人間計画が扱う。エージェントが酔い・記憶喪失なら誰も使えない。
    const cpus = (() => {
      const out = baseCpus.filter((p) => !isProxyClient(g, p.id));
      if (stage === "late") {   // エージェント酔い覚め: クライアントの夜能力を代行で使う（作者仕様 2026-12-13）
        (ids || []).forEach((aid) => { const cid = proxyClientOf(g, aid); const client = cid && g.players.find((q) => q.id === cid); if (client && !ONW.drunkHidden(g, aid) && !(ONW.amnesia && ONW.amnesia.is(g, aid))) out.push({ ...client, _proxy: aid }); });
        return out;
      }
      g.players.forEach((agent) => {
        const clientId = proxyClientOf(g, agent.id);
        if (!clientId) return;
        const auto = agent.isCpu || (ONW.hack && ONW.hack.autoReal(g, agent));
        if (!auto || ONW.drunkHidden(g, agent.id) || (ONW.amnesia && ONW.amnesia.is(g, agent.id))) return;
        const client = g.players.find((q) => q.id === clientId);
        if (client) out.push({ ...client, _proxy: agent.id });
      });
      return out;
    })();
    const role = (p) => g.initialRoles[p.id];
    const act = (p) => ONW.mimic.actRole(g, p.id, role(p));   // 夜に使う能力の役職（模倣の人狼は模倣先。仲間表示など「カードそのもの」は role(p) のまま）
    // 人狼系は互いを知っている（役職ごとの情報は cpuInit: 狂信者・マーリン・共有者・従者・処刑人・大狼・神）
    if (all || stage === "init") g.players.filter((p) => p.isCpu && ONW.amnesia && ONW.amnesia.is(g, p.id) && !(g.drunkOverlay && g.drunkOverlay[p.id])).forEach((p) => { ONW.amnesia.known(g, p.id).forEach((k) => { infoOf(g, p.id).known[k.id] = k.cpuRole || k.role; }); });   // 記憶喪失CPU: 知っているのはランダムな2人の初期役職だけ（相方は知らない）
    if (all || stage === "init") g.players.forEach((p) => { const cid = proxyClientOf(g, p.id); if (cid && p.isCpu) infoOf(g, p.id).proxyRole = ONW.proxyAgent.clientRoles(g, cid); });   // 知るのは能力を持つ役だけ（作者仕様 2026-12-13: 片方だけ能力持ちなら両方知る必要はない）   // エージェントCPUはクライアントの役職だけ知る
    if (all || stage === "init") cpus.forEach((p) => {
      const initOne = () => {
        const vis = (r) => ONW.VISIBLE_WOLF.includes(r), look = (r) => ONW.WOLF_LOOK.includes(r);
        if (vis(role(p)) && role(p) !== "forgetful_wolf") g.players.forEach((q) => { const r = q.id !== p.id && (ONW.chemical ? ONW.chemical.rolesOf(g, q.id, true) : [role(q)]).find((x) => look(x)); if (r) infoOf(g, p.id).known[q.id] = cpu.kit.seenAs(r); });   // ケミカルの2枚目が人狼系でも相方として覚える
        const h = ONW.roleHook(role(p), "cpuInit"), ha = act(p) !== role(p) ? ONW.roleHook(act(p), "cpuInit") : null;
        if (h) h(g, p.id, cpu.kit);
        if (ha) ha(g, p.id, cpu.kit);
      };
      initOne();
      if (ONW.chemical && ONW.chemical.is(g, p.id)) ONW.chemical.withSlot(g, p.id, "sub", initOne);   // ケミカルCPUは2枚分の知識を持つ
    });
    // 昼に酔いが覚めたCPUの能力: すでに死んでいる人(g.deadIds)は選ばない。役職ファイルは n.g.players から相手を選ぶので、死んでいる人を除いた見え方の g を渡す（夜・朝は deadIds が空なのでそのまま）
    const deadSet = new Set(g.deadIds || []);
    const rabbitHidden = (ONW.rabbitMadman && ONW.rabbitMadman.hiddenOf(g)) || null;   // 兎の狂人: 草むらに隠れた人はCPUの対象候補から外す（マイクラ版CPUは選ぶと失敗する。Web版は「能力が発動しない」結果だけを一致させる解釈。docs/rabbit-madman.md）
    const gv = (deadSet.size || rabbitHidden) ? new Proxy(g, { get: (t, k) => (k === "players" ? t.players.filter((q) => !deadSet.has(q.id) && q.id !== rabbitHidden) : Reflect.get(t, k, t)) }) : g;
    const noTarget = (p) => deadSet.size > 0 && gv.players.filter((q) => q.id !== p.id).length === 0;   // 選べる生きている人がいなければ、能力は使わない
    const forced = (p) => (ONW.debug ? ONW.debug.cpuTarget(g, p.id) : null) || {};   // デバッグ: 能力先の指定
    const validPlayer = (p, id) => id && id !== (p._proxy || p.id) && id !== rabbitHidden && !deadSet.has(id) && g.players.some((q) => q.id === id);   // 代行: 対象選択はエージェント目線
    const nn = (rid) => { if (stage !== "late") ONW.newsNote(g, rid); };   // 新聞配達員の新聞: 夜に能力を使った役職を記録（昼に酔いが覚めてからの能力は、新聞には載らない）
    // 役職ファイルの cpuNight.run に渡す道具
    const ob = (from, players, graves) => { if (stage !== "late") ONW.observeNote(g, from, players, graves, n.cur); else { if (ONW.watcher) ONW.watcher.touch(g, from, players); if (ONW.hakamori && graves && graves.length) ONW.hakamori.pendingDay(g, graves); } };   // 昼の酔い覚めは詩人・観測には載らないが、静観者の「能力を使われた」には数える。墓守の昼の荒らされ通知には数える（net.js の hostHakamoriDay が届ける）   // n.cur = いま能力を使っている役職（詩人の通知に載る。模倣の人狼は模倣先）
      // 観測の人狼: 夜に誰が誰に能力を使ったかを記録（昼の酔い覚め後は記録しない）
    const hold = (id, text) => { if (!text) return; const to = proxyAgentOf(g, id) || id; if (ONW.hack && ONW.hack.isFakeUi(g, to)) return; g.nightResults = g.nightResults || {}; (g.nightResults[to] = g.nightResults[to] || []).push(text); };   // 代行の結果文はエージェントへ   // 人間なら net.js の hold() で預かる夜の結果を、CPUも同じ文で g.nightResults に積む（結果画面の「情報確認（全員）」に出る。CPUには届かないので画面には影響しない）
    const n = { g: gv, stage, forced, validPlayer, nn, ob, hold, rn, pick, infoOf: (id) => infoOf(g, id), nameOf: (id) => nameOf(g, id) };

    const on = (s) => all || stage === s;
    nightSteps().forEach((s) => {
      if (!on(s.nd.stage)) return;
      const exec = (actor) => { const p = g.players.find((q) => q.id === actor.id) || actor; const runExec = () => {
        const mpBefore = ONW.multiPersona ? ONW.multiPersona.beforeAbility(g) : null;   // 多重人格: その能力で新しくなった人はその能力では反転しない
        const mpFlip = () => { if (ONW.multiPersona) ONW.multiPersona.onAbility(g, p.id, act(p), "night", mpBefore); };   // 多重人格: 能力が完了したら反転（封印で失敗してもマイクラ版は actionDone が立つ）
        if (s.nd.stage !== "seal" && ONW.seal.failIfSealed(g, actor._proxy || p.id, act(p), { hold, mimic: ONW.mimic.cardRole(g, p.id, role(p)) || false, owner: p.id })) { mpFlip(); return; }   // 封印判定は代行ならエージェント側（クライアント封印では止まらない）
        const kb0 = !!((g.keyBlockedActors || {})[p.id]);
        const snap = actor._proxy ? proxyInfoSnap(g, p.id) : null;
        const go = () => { n.cur = act(p); s.nd.run(n, p, rn(role(p)), false, act(p)); }; if (ONW.mimic.isMimic(g, p.id, role(p))) ONW.mimic.quiet(g, go, p.id, role(p)); else go();
        if (snap) proxyInfoMove(g, p.id, actor._proxy, snap);
        if (!kb0 && (g.keyBlockedActors || {})[p.id]) (g.actSel = g.actSel || {})[p.id] = true;   // 見張り番用: カードを選んだけれど鍵師のロックで失敗したCPUも「動いていた」（作者指示 2026-12-06）
        mpFlip(); }; if (actor._slot === "sub") ONW.chemical.withSlot(g, p.id, "sub", runExec); else runExec(); };   // 模倣の人狼が使った能力は、夜行動結果に「模倣の人狼」の名乗りで残り、新聞には「模倣の人狼」
      const actors = cpus.flatMap((p) => (ONW.chemical && ONW.chemical.is(g, p.id) ? ["main", "sub"] : ["main"]).filter((slot) => { const get = () => s.roles.includes(act(p)); return slot === "sub" ? ONW.chemical.withSlot(g, p.id, "sub", get) : get(); }).map((slot) => ({ ...p, _slot: slot }))).filter((p) => !noTarget(p) && !deadSet.has(p.id));
      if (plan) plan.push({ roles: s.roles, order: s.order, idx: s.idx, actors, exec }); else actors.forEach(exec);
    });
    // 朝: 墓荒らしが交換した後の役職の能力を即座に使う（朝の時点の実際のカードが対象。いたずらっ子の入れ替えは呼び出し側で反映）
    if (on("morning") || stage === "late") for (let pass = 0; pass < 8; pass++) cpus.forEach((p) => {   // 朝の連鎖・酔い覚めは任意の使用なので「使った順」（人間は選んだ順、CPUはここで即座に）。ケミカルは2枚分＋連鎖の続きまで
      const i = infoOf(g, p.id);
      if (!i.pendingChain && i.pendingChains && i.pendingChains.length) { const q = i.pendingChains.shift(); i.pendingChain = q.role || q; i.pendingChainSlot = q.slot || "main"; }
      const got = i.pendingChain;
      if (!got || noTarget(p) || deadSet.has(p.id)) return;   // 死んだCPUは能力を使わない
      i.pendingChain = null;
      const chainSlot = i.pendingChainSlot || "main"; i.pendingChainSlot = null;
      const runChain = () => {
      const label = rn(got), keep = i.relic ? { ...i.relic } : null;
      const nd = (ONW.roleDef(got) || {}).cpuNight;
      const asMimic = ONW.mimic.isMimic(g, p.id, g.currentRoles[p.id]) && ONW.mimic.roleOf(g, p.id) === got;
      const mpBefore = ONW.multiPersona ? ONW.multiPersona.beforeAbility(g) : null;   // 多重人格: その能力で新しくなった人（パッチで拾った等）はその能力では反転しない
      const mpFlip = () => { if (ONW.multiPersona) ONW.multiPersona.onAbility(g, p.id, got, "day", mpBefore); };   // 多重人格: 朝の連鎖・酔い覚めの能力も反転トリガー（リアルタイム演出。呼び出し側が flush する）
      if (ONW.seal.failIfSealed(g, p._proxy || p.id, got, { hold, mimic: asMimic ? g.currentRoles[p.id] : false, owner: p.id })) { mpFlip(); return; }   // 封印判定は代行ならエージェント側   // 墓荒らし・ドッペルで手にした模倣の人狼が、模倣先の能力を使う（夜ログは出さず、新聞には「模倣の人狼」）
      const kb0 = !!((g.keyBlockedActors || {})[p.id]);
      const exec = () => {
        n.cur = got;
      if (nd && nd.chainEnd) { nd.run(n, p, label, true, got); return; }   // 墓荒らし・ドッペルゲンガー: 次の pendingChain は自分で立てる
        if (nd) nd.run(n, p, label, true, got);
        i.relic = keep;
      };
      const snap = p._proxy ? proxyInfoSnap(g, p.id) : null;
      const execMark = () => { exec(); if (snap) proxyInfoMove(g, p.id, p._proxy, snap); if (!kb0 && (g.keyBlockedActors || {})[p.id]) (g.actSel = g.actSel || {})[p.id] = true; };   // 見張り番用: 朝の連鎖で選んだけれどロックで失敗したCPUも「動いていた」
      if (asMimic) ONW.mimic.quiet(g, execMark, p.id, g.currentRoles[p.id]); else execMark();
      mpFlip();
      if (i.pendingChain) { (i.pendingChains = i.pendingChains || []).push({ role: i.pendingChain, slot: chainSlot }); i.pendingChain = null; }
      };
      if (chainSlot === "sub" && ONW.chemical && ONW.chemical.is(g, p.id)) ONW.chemical.withSlot(g, p.id, "sub", runChain); else runChain();
    });
  };

  /** 最終的に手にした役職 fin の「夜の始まりに見えるはずの情報」（仲間の人狼・共有者・神・墓地・従者のご主人など）を、CPUが知る。
   *  酔いが覚めたCPU（sober）と、ドッペルゲンガーでコピーしたCPUが使う。役職ごとの情報は各役職ファイルの cpuLearn */
  cpu.learnInfo = function (g, id, fin) {
    const vis = (r) => ONW.VISIBLE_WOLF.includes(r), look = (r) => ONW.WOLF_LOOK.includes(r), ini = (q) => g.initialRoles[q.id];
    const i = infoOf(g, id);
    const hidePartners = !!(ONW.copylist && ONW.copylist.hideWolfPartners && ONW.copylist.hideWolfPartners(g, id, fin));   // コピリスト由来の人狼系CPUは相方を覚えない（統率・模倣は除く）
    if (!hidePartners && vis(fin) && fin !== "forgetful_wolf") g.players.forEach((q) => { const r = q.id !== id && (ONW.chemical ? ONW.chemical.rolesOf(g, q.id, true) : [ini(q)]).find((x) => look(x)); if (r) i.known[q.id] = cpu.kit.seenAs(r); });
    const h = ONW.roleHook(fin, "cpuLearn"), fa = ONW.mimic.actRole(g, id, fin), ha = fa !== fin ? ONW.roleHook(fa, "cpuLearn") : null;   // 模倣先の cpuLearn も（9of9）
    if (h) h(g, id, cpu.kit);
    if (ha) ha(g, id, cpu.kit);
  };
  /** 酔いが覚めたCPU: その時点の最終役職を知り、仲間の情報を得て、能力のある役職なら今使う */
  cpu.sober = function (g, ids) {
    g.cpuInfo = g.cpuInfo || {};
    ids.forEach((id) => {
      const i = infoOf(g, id), fin = g.currentRoles[id], shown = ONW.shownRole(fin);
      if (ONW.amnesia && ONW.amnesia.is(g, id)) { ONW.amnesia.known(g, id).forEach((k) => { i.known[k.id] = k.cpuRole || k.role; }); i.pendingChain = null; return; }   // 記憶喪失＋酔っ払いCPU: 覚めても役職・仲間は分からず、能力も使えない（知っている2人だけ）
      const soberOne = (slot) => {
        const f2 = g.currentRoles[id], sh2 = ONW.shownRole(ONW.matthias ? ONW.matthias.selfRole(g, id) : f2);   // 娘ちゃんにされたCPUも知らない（なる前の役職のつもり）
        i.known[id] = sh2;
        cpu.learnInfo(g, id, f2);
        const fa = ONW.mimic.actRole(g, id, f2), hs = ONW.roleHook(fa, "cpuSober");
        if (hs) hs(g, id, i, sh2);
        if (cpu.chainRoles().includes(fa) && !(ONW.roleDef(fa) || {}).noDayChain && !(ONW.proxyAgent && ONW.proxyAgent.isClient(g, id))) (i.pendingChains = i.pendingChains || []).push({ role: fa, slot });   // noDayChain（見張り番等）は人間と同じく昼に使えない   // クライアントの能力は夜に代行済み
      };
      soberOne("main");
      if (ONW.chemical && ONW.chemical.is(g, id)) ONW.chemical.withSlot(g, id, "sub", () => soberOne("sub"));
      { const cid = ONW.proxyAgent && ONW.proxyAgent.active(g, id) ? ONW.proxyAgent.clientOf(g, id) : null;   // エージェント酔い覚め: クライアントの夜能力を代行で使う
        if (cid) { i.proxyRole = ONW.proxyAgent.clientRoles(g, cid); const ci = infoOf(g, cid);
          (ONW.chemical && ONW.chemical.is(g, cid) ? ["main", "sub"] : ["main"]).forEach((slot) => { const add = () => { const fa = ONW.mimic.actRole(g, cid, g.currentRoles[cid]); if (cpu.chainRoles().includes(fa) && !(ONW.roleDef(fa) || {}).noDayChain) (ci.pendingChains = ci.pendingChains || []).push({ role: fa, slot }); }; if (slot === "sub") ONW.chemical.withSlot(g, cid, "sub", add); else add(); }); } }
      i.pendingChain = null;
    });
    cpu.lateVisits = [];
    cpu.runNight(g, "late", ids);
    return cpu.lateVisits;
  };

  /** 従者通知を受けたCPUのご主人: 自分に従者がいることを知る（誰かは分からない）。役職ごとの中身は servant.js の cpuNotice */
  cpu.noticeServant = function (g, id) {
    if (g.smokeOn) return;   // 煙幕: 昼の通知はCPUも受け取らない（人間の情報確認と同じ分類）
    g.cpuInfo = g.cpuInfo || {};
    ONW.roleHook("servant", "cpuNotice")(g, id, cpu.kit);
  };
  /** 訪問されたCPU: 待機時間に、訪問してきた人（最終盤面で訪問者のカードを持っている人）を知る。中身は visitor.js の cpuNotice */
  cpu.noticeVisitors = function (g, id, visitorIds) {
    if (g.smokeOn) return;   // 煙幕: 昼の通知はCPUも受け取らない（人間の情報確認と同じ分類）
    g.cpuInfo = g.cpuInfo || {};
    ONW.roleHook("visitor", "cpuNotice")(g, id, visitorIds, cpu.kit);
  };
  /** 就職されたCPU: 待機時間に、就職してきた人（最終盤面でフリーターのカードを持っている人）を知る。中身は freeter.js の cpuNotice */
  cpu.noticeEmployers = function (g, id, freeterIds) {
    if (g.smokeOn) return;   // 煙幕: 昼の通知はCPUも受け取らない（人間の情報確認と同じ分類）
    g.cpuInfo = g.cpuInfo || {};
    ONW.roleHook("freeter", "cpuNotice")(g, id, freeterIds, cpu.kit);
  };
  /** 純愛者に選ばれたCPU: 待機時間に、純愛者のカードを持っている人を知る。中身は pure_lover.js の cpuNotice */
  cpu.noticePureLovers = function (g, id, holderIds) {
    if (g.smokeOn) return;   // 煙幕: 昼の通知はCPUも受け取らない（人間の情報確認と同じ分類）
    g.cpuInfo = g.cpuInfo || {};
    ONW.roleHook("pure_lover", "cpuNotice")(g, id, holderIds, cpu.kit);
  };
  /** 悪女に選ばれたCPU（本命もキープも）: 待機時間に、悪女のカードを持っている人を知る。中身は evil_woman.js の cpuNotice */
  cpu.noticeEvilWomen = function (g, id, holderIds, keep) {
    if (g.smokeOn) return;   // 煙幕: 昼の通知はCPUも受け取らない（人間の情報確認と同じ分類）
    g.cpuInfo = g.cpuInfo || {};
    ONW.roleHook("evil_woman", "cpuNotice")(g, id, holderIds, cpu.kit, !!keep);
  };
  /** 女王を知らされたCPU（最終盤面が村人陣営で酔いが覚めている）: 誰が女王かを知る。中身は queen.js の cpuNotice */
  cpu.noticeQueens = function (g, id, queenIds) {
    if (g.smokeOn) return;   // 煙幕: 昼の通知はCPUも受け取らない（人間の情報確認と同じ分類）
    g.cpuInfo = g.cpuInfo || {};
    ONW.roleHook("queen", "cpuNotice")(g, id, queenIds, cpu.kit);
  };
  /** 狂った女王を知らされたCPU（最終盤面が人狼陣営で酔いが覚めている）: 誰が狂った女王かを知る。中身は mad_queen.js の cpuNotice */
  cpu.noticeMadQueens = function (g, id, queenIds) {
    if (g.smokeOn) return;   // 煙幕: 昼の通知はCPUも受け取らない（人間の情報確認と同じ分類）
    g.cpuInfo = g.cpuInfo || {};
    ONW.roleHook("mad_queen", "cpuNotice")(g, id, queenIds, cpu.kit);
  };
  /** 心眼の人狼のCPUが昼に見抜いた結果（相手の最終役職）を覚える。中身は mind_wolf.js の cpuNotice */
  cpu.noticeMind = function (g, id, target, role) {
    g.cpuInfo = g.cpuInfo || {};
    ONW.roleHook("mind_wolf", "cpuNotice")(g, id, target, role, cpu.kit);
  };
  /** 感覚の占い師のCPUが昼に感じ取った結果（気配の種類）を覚える。中身は sense_seer.js の cpuNotice */
  cpu.noticeSense = function (g, id, target, key) {
    g.cpuInfo = g.cpuInfo || {};
    ONW.roleHook("sense_seer", "cpuNotice")(g, id, target, key, cpu.kit);
  };
  /** 昼に役職が入れ替わって後覚者の能力が発動したCPU: 最終的な役職を知る。中身は insomniac.js の cpuNotice */
  cpu.notifyInsom = function (g, id) {
    g.cpuInfo = g.cpuInfo || {};
    ONW.roleHook("insomniac", "cpuNotice")(g, id, cpu.kit);
  };
  /** 夜が全部終わったあと（いたずらっ子の反映後）に、CPUの後覚者が最終役職を知る。中身は insomniac.js の cpuAfter */
  cpu.afterNight = function (g) {
    g.players.filter((p) => p.isCpu && !(g.drunkOverlay && g.drunkOverlay[p.id]) && !(ONW.amnesia && ONW.amnesia.is(g, p.id))).forEach((p) => {
      const h = ONW.roleHook(ONW.mimic.actRole(g, p.id, g.initialRoles[p.id]), "cpuAfter");   // 後覚者を模倣したCPUも最終役職を知る（9of9）
      if (h) { h(g, p.id, cpu.kit); return; }
      // 後から後覚者になったCPU（ドッペルゲンガーのコピー・怪盗・いたずらっ子などで、最終役職が後覚者。手にしたあとシャッフルなどで別の役職に変わっていても、夜のうちに一度手にしていれば発動）も最終役職を知る。人間側 insomniac.js の results() と同じ条件（封印中は除く）
      const chemInsom = ONW.chemical && ONW.chemical.is(g, p.id)
        && [...ONW.chemical.actRoles(g, p.id), ...ONW.chemical.effRoles(g, p.id), ...(((g.roleTrail || {})[p.id]) || []), ...((ONW.chemical.ov(g, p.id) || {}).trail || [])].includes("insomniac");   // ケミカルでもう1枚が後覚者のCPUも、最終役職（優先カード）を知る
      if ((ONW.mimic.eff(g, p.id) === "insomniac" || (((g.roleTrail || {})[p.id]) || []).includes("insomniac") || chemInsom) && !(ONW.seal && ONW.seal.is(g, p.id))) { const ha = ONW.roleHook("insomniac", "cpuAfter"); if (ha) ha(g, p.id, cpu.kit); }
    });
  };

  // =========================================================
  // 昼の発言（CO・騙り・結果開示）と投票。本家(マイクラ版)のCPUの考え方に合わせてある
  // =========================================================
  const isWolfSide = (r) => isWolf(r) || isMad(r);                       // 人狼陣営（狂人含む）= 本家の isWolfTeam
  /** 反転者: 反転が奇数回ついている（酔いが覚めて知った）村人・人狼陣営のCPUは、自陣営が負ければ勝てる。投票・発言は逆の陣営のつもりで振る舞う（docs/reverser.md）。偶数回なら普通 */
  const revFlip = (g, p, r) => !!(ONW.reverser && !ONW.hiddenDrunk(g, p.id) && ONW.reverser.odd(g, p.id) && (isWolfSide(r) || ONW.roles.getInfo(r).team === "village"));
  const WOLF_LIKE = () => ONW.WOLF_KIND;                                  // 占い結果で「人狼」と見える役職
  const AVOID_RESULT = ["tanner", "love_tanner", "bounty_hunter", "opportunist", "amanojaku", "winner", "freeter", "servant", "fox", "jester_bomber", "martyr"];   // 投票を避ける結果役職（本家 cpuVoteAvoidResultRoles。殉職者も入っている。COルール3/3で 天邪鬼・勝ち組・フリーター・従者 を追加）
  const setupRoles = (g) => [...Object.values(g.initialRoles || {}), ...(g.center0 || g.center || [])];   // 占い結果に出してよい（実在する）役職
  const roleInSetup = (g, role) => setupRoles(g).includes(role) || (g.coDeck || []).some((x) => x.r === role);
  /** みんなが知っている範囲の役職（配役 selectedRoles + COの一覧 coDeck）。騙りで名乗る役職は、ここにあるものだけにする（2026-11-17）。
   *  roleInSetup は配られたカード(initialRoles・墓地)も見るので、光の使徒などが変化した先の役職（公開されていない）まで「いる」ことになり、
   *  配役にも公開にも無い占い師を人外のCPUが名乗れてしまう（CPUが隠れた情報を覗いた形で、嘘も透ける） */
  const publicRoles = (g) => [...((g && g.selectedRoles) || setupRoles(g)), ...((g && g.coDeck) || []).map((x) => x.r)];
  const roleCoable = (g, role) => publicRoles(g).includes(role);
  /** 名乗って即破綻しない役職か。自分の本当の役職・陣営CO・公開範囲（配役 + COの一覧）にいる役職・配役に村人がいるときの村人・煙幕のスターは名乗ってよい */
  function coSurvives(g, p, r, co) {
    if (!co || String(co).startsWith("team:")) return true;
    if (co === r || co === (g.currentRoles || {})[p.id] || co === (g.initialRoles || {})[p.id]) return true;   // 本当の役職（変化先の候補にしか無い役職でも、本人が持っていれば本当）
    if (co === "drunk") return true;
    if (co === "villager") return villagerAppears(g) && !graveGone(g, co);   // 村人のカードが全部、公開済みの墓地にあるときは村人COも破綻する
    if (co === "star" && starLieOk(g) && !graveGone(g, co)) return true;
    return roleCoable(g, co) && !graveGone(g, co);   // 墓地にいることが公開済みの役職は名乗らない（本当の役職なら上の先行判定で通る）
  }
  /** 「村人CO」をしてよいか: 配役(selectedRoles)か、変化公開で公開された役職(coDeck の cand でないもの)に、村人・忘却の人狼・狼憑き(本人は村人だと思い込む役職)がいるときだけ。
   *  変化後の本当の役職(initialRoles)は公開されていないと分からないので見ない（見ると、配役にも公開にも村人がいないのに村人COできてしまう） */
  const villagerAppears = (g) => [...(g.selectedRoles || setupRoles(g)), ...(g.coDeck || []).filter((x) => !x.cand).map((x) => x.r)]
    .some((r) => r === "villager" || ONW.SELF_AS_VILLAGER.includes(r));
  /** 騙りで名乗れる役職が1つもないときの「村人陣営CO」（COボタンの陣営COと同じ値）。co にこの値が入ったら、発言は「村人陣営CO」になる */
  const TEAM_CO = "team:village";
  /** 騙りでは名乗らない役職（マーリン: 人狼が見えている / 女王・チキン: 待機時間の扱いが特別）。これだけしか名乗れる村役職がないときは、役職COではなく村人陣営COにする */
  const NO_LIE_ROLES = ["merlin", "queen", "chicken", "wolf_marked", "wolf_dreamer"];   // 狼憑き・狼夢人は本人が自分の役職を知らない（思い込み系）ので、騙りでも名乗らない。スターは朝の待機時間に最終盤面の持ち主が全員に公開されるので、騙るとすぐ嘘がバレて破綻する（騙りでも「スターCO」「スターを奪った」と言わない。本物のスターは star.js の cpuFirst が必ずCOする）。ただし煙幕のときだけは例外（starLieOk: 煙幕で公開が出ないので騙れる）
  /** 煙幕のときだけ、スターも騙りの候補に入れる。待機時間のスター公開が出ない（煙幕が待機時間から焚かれている）ので、誰がスターか分からず嘘がバレない。昼に酔いが覚めて焚かれた煙幕(smokeLate)は、スター公開が済んだあとなので対象外。配役にスターがいないときは名乗らない */
  const starLieOk = (g) => !!(g && g.smokeOn && !g.smokeLate && roleInSetup(g, "star"));
  const noLie = (r, g) => (r === "star" && !starLieOk(g)) || NO_LIE_ROLES.includes(r) || ONW.SELF_AS_VILLAGER.includes(r) || ONW.SELF_AS_WOLF.includes(r);   // 思い込み系の役職が増えても自動で含める
/** 封印の狂人・エルフリンデが配役にいるときだけ、スター・パン屋の騙りを、公開の演出の有無に関わらず許可する（2026-11-07）。
   *  封印されているスター・パン屋は公開に出ないので、「封印されているから出なかった」と言えば嘘が通る。騙りは「〇〇に封印されています。」と、誰に封印されたかの嘘をつく（本当は封印されていない）。 */
  /** 「いるとき」= 配役(selectedRoles)にいる、または変化公開(g.coDeck の cand でないもの。変化公開ONのとき変化後の役職)で公開されているとき。変化公開OFFの変化先の候補(cand)や、公開されていない変化後の役職は数えない（みんなが知っている範囲） */
  const publicRole = (g, r) => ((g && g.selectedRoles) || []).includes(r) || ((g && g.coDeck) || []).some((x) => x.r === r && !x.cand);
  const sealerRoles = (g) => ["seal_madman", "elfrinde"].filter((r) => publicRole(g, r) && !graveGone(g, r));   // 墓地にいることが公開済みの封印役職は除く（下の graveGone。公開された墓地にいる役職には封印できない）
  const sealLieOk = (g) => !!g && sealerRoles(g).length > 0;
  /** 煙幕がスター公開を隠しているとき（煙幕が待機時間から焚かれた）は、封印の嘘は要らない（誰がスターかそもそも見えていない） */
  const smokeCoversStar = (g) => !!(g && g.smokeOn && !g.smokeLate);
  /** 騙りで名乗るスター・パン屋に、封印の嘘（「〇〇に封印されています。」）を付けるか */
  const needSealLie = (g, co) => (co === "star" || co === "baker") && sealLieOk(g) && !(co === "star" && smokeCoversStar(g));
  /** 誰に封印されたかの嘘（配役にいる封印の役職からランダム） */
  function sealedByLie(g) {
    const by = pick(sealerRoles(g)), nm = (ONW.ROLE_INFO[by] || {}).name || (by === "elfrinde" ? "エルフリンデ" : by);
    return { short: `${nm}に封印されている`, text: `${nm}に封印されています。`, claim: { kind: "sealed", by } };
  }
  /** スターを模倣している模倣の人狼（模倣の人狼のつもりのCPU）で、スター公開に実際に出たか（煙幕・封印・酔いで出ていなければ false） */
  const mimicStarRevealed = (g, p) => !!(ONW.starHolders && g.currentRoles[p.id] !== "star" && ONW.mimic.eff(g, p.id) === ONW.ROLE.STAR && ONW.starHolders(g).includes(p.id) && !smokeCoversStar(g));
  /** COの発言文: 陣営COは「村人陣営CO」、それ以外は「〇〇CO」 */
  const coText = (co) => (String(co).startsWith("team:") ? ({ village: "村人陣営CO", wolf: "人狼陣営CO", third: "第三陣営CO" }[String(co).slice(5)] || "陣営CO") : `${rn(co)}CO`);
  /** この試合に実在するその役職のカード枚数（配られた役職 + 墓地） */
  const roleCount = (g, role) => setupRoles(g).filter((r) => r === role).length;
  /** 墓地にいることが全員に公開済みの墓地 { 墓地番号: 役職 }。
   *  公開の源は墓守の全体公開（g.hakamoriPeeks: 待機時間に保持者ごとにめくられ、その役職が全員に知らされた墓地）。
   *  ハッキングの偽公開（g.hackPub の偽のめくれ）は、その人の思い込みの画面にだけ出る偽物なので含めない */
  function publicPeeks(g) {
    if (g && g.smokeOn && !g.smokeLate) return {};   // 煙幕（待機時間から）: 墓守の全体公開自体が出ていないので、公開済みの墓地として扱わない（2026-12-22作者訂正。昼に焚かれた煙幕は公開のあとなので除く）
    const out = {};
    Object.values((g && g.hakamoriPeeks) || {}).forEach((pk) => { if (pk && Number.isInteger(pk.idx) && pk.role) out[pk.idx] = pk.role; });
    return out;
  }
  /** その役職が、公開済みの墓地に何枚あるか（同じ墓地を複数人がめくっても1枚として数える） */
  function publicGraveCount(g, role) {
    const pk = publicPeeks(g);
    return Object.keys(pk).filter((idx) => pk[idx] === role).length;
  }
  /** その役職のカードが全部、公開済みの墓地にあるか（＝場のプレイヤーは誰もそのカードを持っていない）。
   *  騙りの可否の判定専用: 変化で作られた役職（ラッキーブロックの変化先など）はカードを消費しないので、
   *  本物の保持者の正直なCOは coSurvives の「本人の役職と一致すれば可」の先行判定で守られる */
  function graveGone(g, role) {
    if (!g || !role) return false;
    const total = roleCount(g, role);
    return total > 0 && publicGraveCount(g, role) >= total;
  }
  /**
   * 怪盗・墓荒らしの騙り結果で「手にした」と言える役職か。
   * 怪盗が怪盗を、墓荒らしが墓荒らしを手にするには、そのカードが2枚以上ないと成り立たないので、1枚以下なら言わない
   */
  const canGetByClaim = (g, kind, role) => !((kind === "robber" && role === "robber") || (kind === "relic" && role === "relic_robber")) || roleCount(g, role) >= 2;
  const weighted = (list) => {   // [[値, 重み], ...]
    let r = Math.random() * list.reduce((a, b) => a + b[1], 0);
    for (const [v, w] of list) { r -= w; if (r <= 0) return v; }
    return list[list.length - 1][0];
  };
  /** 偽の占い結果に使う役職。実在する役職の中から、希望の役職を優先して選ぶ（本家 cpuPickSeerResultRole） */
  function pickResultRole(g, preferred, ok) {
    const seers = setupRoles(g).filter((r) => r === "seer").length;   // 占い師が1枚しかないとき、占い結果で「占い師」と言うと、騙っている本人と合わせて2人になり破綻するので言わない
    const pool = [...new Set(setupRoles(g))].filter((r) => (!ok || ok(r)) && (r !== "seer" || seers >= 2) && !graveGone(g, r));   // ok: 言ってよい役職だけに絞る（任意）。墓地にいることが公開済みの役職は、誰の役職としても言わない
    const pref = preferred.filter((r) => pool.includes(r));
    return pick(pref.length ? pref : pool.length ? pool : ["villager"]);
  }
  const wolfLikeResult = (g) => pickResultRole(g, WOLF_LIKE());
  const villageLikeResult = (g, ok) => pickResultRole(g, ["villager", "mason", "seer", "robber", "troublemaker", "insomniac"], (r) => ONW.roles.getInfo(r).team === "village" && !ONW.TRANSFORM_GROUPS[r] && !noLie(r, g) && (!ok || ok(r)));   // 村人側の結果は必ず村人陣営の役職から（候補が無いときに人狼などを言って自白しない）。思い込み系（狼夢人・狼憑き・忘却の人狼など）は本人が自覚できないので「〇〇になりました」と言わない（騙りの怪盗が「狼夢人を奪った」と言う不具合の修正）
  /** 占い結果として言ってよい役職か: 占い師に占われたとき「その役職のまま」見える役職だけ（白狼・姫君は村人、狼憑き・黒狼の狂人は人狼、狐憑きは妖狐と出る。蜃気狼はランダム）。
   *  白狼などを偽の占い結果で言うと、本物の占い師に見える結果と食い違ってすぐ嘘とバレる（「占い結果が白狼」の不具合の修正） */
  const seerShowable = (r) => r !== "mirage_wolf" && r !== "persona" && r !== "crazy_wolf" && (!ONW.seerSees || ONW.seerSees(r) === r);   // ペルソナは仮面の姿で見えるので占い結果では言わない（狐狼・狼憑き等は seerSees で除かれる。作者確認 2026-12-27）
  /** 占い師の偽の結果で「人狼」と言うときの役職（見える人狼系が配役にいなければ、村人側の結果にする） */
  const seerWolfLikeResult = (g) => (WOLF_LIKE().some((r) => seerShowable(r) && setupRoles(g).includes(r))
    ? pickResultRole(g, WOLF_LIKE().filter(seerShowable), seerShowable) : villageLikeResult(g, seerShowable));
  /** 騙り占いの対象: 人狼陣営は本物の人狼を避ける（本家 chooseFakeSeerTarget） */
  function fakeSeerTarget(g, p) {
    const others = g.players.filter((q) => q.id !== p.id);
    const nonWolf = others.filter((q) => !isWolf(g.currentRoles[q.id]));
    return pick(nonWolf.length ? nonWolf : others);
  }
  /** 騙り占いの結果（本家 chooseFakeSeerResult） */
  function fakeSeerResult(g, p, t, selfRole) {
    const tr = g.currentRoles[t.id];
    if (selfRole === "mad_seer") {   // 狂った占い師: 人狼・狂人には村人っぽい結果、それ以外には本当の結果
      if (isWolf(tr) || isMad(tr) || (g.promotedWolfIds || []).includes(t.id)) return villageLikeResult(g, seerShowable);
      const real = ONW.seerSees ? ONW.seerSees(g.initialRoles[t.id]) : g.initialRoles[t.id];   // 占い師に見える役職（白狼・姫君は村人）
      return setupRoles(g).includes(real) && (real !== "seer" || setupRoles(g).filter((r) => r === "seer").length >= 2) ? real : villageLikeResult(g, seerShowable);
    }
    if (isWolfSide(selfRole)) {
      if (isWolf(tr)) return villageLikeResult(g, seerShowable);                                // 仲間の人狼は白と言う
      if ((roleCount(g, "fox") + roleCount(g, "fox_marked")) > 0 && !graveGone(g, "fox") && Math.random() < 0.15) return "fox";           // 妖狐が実在するときは、「妖狐でした」と言うことがある（マイクラ版 cpuPickSeerResultRole の候補に妖狐がある）。投票はされにくくなるが、人狼が吊られる流れを乱せる。妖狐が公開済みの墓地にいるときは言わない
      return Math.random() < 0.72 ? seerWolfLikeResult(g) : villageLikeResult(g, seerShowable);      // 72%で人狼だと告発
    }
    return Math.random() < 0.5 ? seerWolfLikeResult(g) : villageLikeResult(g, seerShowable);         // 非人狼の騙り（てるてる系）
  }
  /** 騙りで名乗る役職の抽選（本家 makeClaimPlan の人狼陣営の分）。山札に無い役職は名乗らない。マーリンは騙り禁止 */
  /** 騙りで名乗る役職の抽選表 [[役職ID, 重み], ...]（各役職ファイルの cpuLie.weight を order の小さい順に並べたもの） */
  const lieTable = () => ONW.roleIds().map((id, idx) => ({ id, idx, nd: (ONW.roleDef(id) || {}).cpuLie })).filter((x) => x.nd && x.nd.role === x.id)
    .sort((a, b) => a.nd.order - b.nd.order || a.idx - b.idx).map((x) => [x.id, x.nd.weight]);
  function pickLieRole(g) {
    const chosen = weighted([...lieTable(), ...(starLieOk(g) || sealLieOk(g) ? [["star", 4]] : []), ...(sealLieOk(g) ? [["baker", 4]] : [])]);   // 煙幕のとき・封印の狂人かエルフリンデがいるときだけ、スター(重み4)・パン屋(重み4。封印のときだけ)も抽選に入る（ほかの騙り役職と同じくらい）   // 重みは各役職ファイルの cpuLie(order 順)。従者は村人陣営以外だけが騙れる（本家も配役にいるときだけ、低めの確率）
    if (chosen === "villager" ? (villagerAppears(g) && !graveGone(g, "villager")) : (roleCoable(g, chosen) && !graveGone(g, chosen))) return chosen;   // 村人も、配役か変化公開に村人・忘却の人狼・狼憑きがいるときだけ名乗る。墓地にいることが公開済みの役職は名乗らない
    const fb = ["seer", "troublemaker", "robber", "mason"].filter((r) => r !== chosen && roleCoable(g, r) && !graveGone(g, r));
    if (fb.length) return pick(fb);
    const pool = villageLieRoles(g);
    return pool.length ? pick(pool) : TEAM_CO;   // 名乗れる役職が1つもなければ村人陣営CO
  }
  /** あり得る村役職 = この試合に実在する村人陣営の役職（変化後の役職・墓地・COの候補）。村人も、配役に入っているときだけ含む */
  /** 騙りで名乗れる村役職（実在する村人陣営の役職。マーリン・女王・チキンは含めない）。なければ空配列 */
  function villageLieRoles(g, ok) {
    return [...new Set([...publicRoles(g), ...(villagerAppears(g) ? ["villager"] : [])])]
      .filter((r) => r !== "villager" || villagerAppears(g))
      .filter((r) => r !== "finger_reader" && ONW.roles.getInfo(r).team === "village" && !ONW.TRANSFORM_GROUPS[r] && !noLie(r, g) && !graveGone(g, r) && (!ok || ok(r)));   // 思い込み系(狼憑き・狼夢人)は本人が名乗れないので騙りにも使わない。指読みもCO禁止なので名乗らない。墓地にいることが公開済みの役職も名乗らない
  }
  /** あり得る村役職 = 上の一覧。空のときは「手にした役職」の嘘などで役職名が要るので、最終手段として村人を返す（COの発言には使わない: CO は bareCo / pickLieRole が村人陣営COにする） */
  function villageRolesInPlay(g, ok) {
    const pool = villageLieRoles(g, ok);
    return pool.length ? pool : ["villager"];
  }
  const fakeVillageRole = (g, ok) => pick(villageRolesInPlay(g, ok));
  /** 村人が配役にいないのに「村人CO」をすると嘘がバレるので、村人COの代わりに名乗れる役職を返す（結果なしのCOだけ） */
  function bareCo(g, pref) {
    if (pref === TEAM_CO) return TEAM_CO;
    if (villagerAppears(g)) return "villager";
    if (pref && pref !== "villager" && pref !== "finger_reader" && !noLie(pref, g) && !graveGone(g, pref)) return pref;   // 指読みはCO禁止なので、騙りでも名乗らない。墓地にいることが公開済みの役職も名乗らない
    const found = ["seer", "troublemaker", "robber", "mason", "insomniac"].find((r) => roleCoable(g, r) && !graveGone(g, r));
    if (found) return found;
    const pool = villageLieRoles(g);
    return pool.length ? pick(pool) : TEAM_CO;   // 名乗れる役職がなければ村人陣営CO
  }
  /** 「ただの村人のふり」をしたいときのCO。村人がいなければ、いる村役職の騙り（占い師なら偽結果つき）にする */
  function plainLie(g, p, selfRole) {
    if (villagerAppears(g)) return { co: "villager", result: null };
    const pool = ["seer", "troublemaker", "robber", "mason"].filter((r) => roleCoable(g, r) && !graveGone(g, r));   // 公開されている範囲だけ（2026-11-17）。墓地にいることが公開済みの役職は除く
    return pool.length ? lieClaim(g, p, selfRole, pick(pool)) : { co: bareCo(g), result: null };
  }
  /**
   * 本家(マイクラ版)の「COのみ」ルールの CPU 判定（勝ち組・負け組・フリーター・従者 = 本当のCOを任意でする役職 / 天邪鬼 = 必ず騙る役職）
   *   ・本当にCOするかは CPU ごとに 1 回だけ抽選して覚える（本家 coOnlyOptionalTruthCo: 35%）。残り 65% は騙り
   *   ・騙りで名乗る役職は、配役にいる村人陣営の役職（と、勝ち組・負け組・従者など）から抽選（pickLieRole）。自分の本当の役職は名乗らない
   */
  const OPTIONAL_TRUTH_RATE = 0.35;
  function coTruth(g, p) {
    const i = infoOf(g, p.id);
    if (i.coTruth === undefined) i.coTruth = Math.random() < OPTIONAL_TRUTH_RATE;
    return i.coTruth;
  }
  /** 騙り用のCO。自分の本当の役職（selfRole）は名乗らない（引き直し。どうしても決まらなければ「ただの村人」） */
  function coverLie(g, p, selfRole) {
    for (let n = 0; n < 12; n++) { const l = lieClaim(g, p, selfRole); if (l.co !== selfRole) return l; }
    return plainLie(g, p, selfRole);
  }
  /** 役職ファイルの cpuClaim から呼ぶ: truthFn が { co, result } を返せて、かつ「本当にCOする」抽選に当たれば本当のCO。それ以外は騙り。truthFn が無い役職（天邪鬼）は必ず騙る */
  function optionalCo(g, p, selfRole, c, truthFn) {
    const t = truthFn && coTruth(g, p) ? truthFn() : null;
    const r = t || coverLie(g, p, selfRole);
    c.co = r.co; c.result = r.result;
  }

  /**
   * 夜のあとに人外(人狼・狂人・てるてる・第三陣営)の役職を手にしていた怪盗・墓荒らし・後覚者のCPUの騙り。
   *   A) 「村人役を手にした」という嘘（本人の役職COのまま、結果だけ偽る）
   *   B) そもそも最初から村人役だったと名乗る（あり得る村役職を普通に騙る）
   */
  function nonVillageLie(g, p, roleId, i, now) {   // roleId: 手にした人外の「元の役職」(robber / relic_robber / doppelganger / insomniac)。嘘の中身は各役職ファイルの cpuFakeGot
    const fg = (ONW.roleDef(roleId) || {}).cpuFakeGot;
    if (Math.random() < 0.5) {
      let res = null;
      for (let n = 0; n < 40; n++) {
        const role = fakeVillageRole(g, (r) => canGetByClaim(g, fg.kind, r));   // 怪盗→怪盗 / 墓荒らし→墓荒らしは、そのカードが2枚以上あるときだけ
        res = fg.make(cpu.kit, g, i, role);
        if (!claimIsTrue(g, res)) break;   // 人外の嘘は、手にした役職が本当の（元の持ち主の）役職と一致しないものだけ
      }
      return res;
    }
    return lieClaim(g, p, now, fakeVillageRole(g));
  }
  /** 騙りの CO と結果開示（本家の mem.fakeRole）。戻り値: { co, result }（resultはnullのこともある） */
  /**
   * 騙りの結果が「たまたま真実と一致している」か。見る結果: 占い・怪盗・ドッペル（対象の役職）／感覚の占い師（対象の気配）／いたずらっ子（入れ替えた2人）／墓荒らし（墓地Nのカード）。訪問者・番犬・少佐・鍵師など、結果が行動の報告だけで真偽を決められないものは対象外。
   *   真実 = 対象の席の、夜の初めの役職と今の役職（どちらも本人に見せる役職 ONW.shownRole）。人外・自認人狼のCPUの騙りは、これと一致させない。
   *   （村人側の騙り・偽占いは、たまたま本当の結果になってもよい）
   */
  function claimIsTrue(g, res) {
    const c = res && res.result && res.result.claim;
    if (!c) return false;
    const sh = ONW.shownRole;
    if (c.target && c.role && ["seer", "robber", "doppel"].includes(c.kind))
      return [g.initialRoles && g.initialRoles[c.target], g.currentRoles && g.currentRoles[c.target]].some((r) => r && sh(r) === c.role);
    if (c.kind === "sense" && c.target && c.key && ONW.senseSeer) {   // 感覚の占い師: 言った気配が、対象の本当の気配（最終盤面）と同じなら真実
      const r = g.currentRoles && g.currentRoles[c.target];
      return !!r && ONW.senseSeer.realKey(g, c.target) === c.key;   // 恋人・(+シャッフラー)・(+反転) も含めた本当の気配（2026-11-17）
    }
    if (c.kind === "troublemaker" && c.pair && c.pair.length === 2) {   // いたずらっ子: 言った2人が、夜のはじめと今で本当に役職を入れ替えた形（別々の役職で、互いに入れ替わっている）なら真実
      const [a, b] = c.pair, ir = g.initialRoles || {}, cr = g.currentRoles || {};
      return !!ir[a] && !!ir[b] && ir[a] !== ir[b] && cr[a] === ir[b] && cr[b] === ir[a];
    }
    if (c.kind === "relic" && c.role && c.graveIdx != null) {   // 墓荒らし: その墓地にある（あった）カードが、言った役職なら真実
      const cards = [(g.center || [])[c.graveIdx], ...(((g.centerTrail || {})[c.graveIdx]) || [])];
      return cards.some((r) => r && sh(r) === c.role);
    }
    return false;
  }
  /** 人外（自認人狼の狼夢人を含む。selfRole は本人に見せる役職）の騙りなら、真実と一致しない結果が出るまで引き直す。どうしても出なければ結果なしのCOだけにする */
  const TRUE_LIE_RATE = 0.5;   // ニワトリ・女王など(noLie)が騙るとき、結果を真実にする確率
  /** 人外が「本当の能力を持つ役職」として名乗るときの、その役職（2026-11-17）。狂った占い師 = 占い師 / 模倣の人狼 = 模倣している役職。それ以外は null。
   *  この役職を名乗るときだけ、人外の騙りでも、利敵にならない範囲で本当のことを言ってよい（必ず嘘、にはしない）。 */
  function ownAbilityRole(g, p, selfRole) {
    if (selfRole === "mad_seer") return "seer";
    if (ONW.mimic && ONW.mimic.isMimic(g, p.id, g.currentRoles[p.id])) return ONW.mimic.roleOf(g, p.id);
    return null;
  }
  const wolfSideId = (g, id) => !!g.currentRoles[id] && (isWolfSide(g.currentRoles[id]) || (g.promotedWolfIds || []).includes(id));
  /** 言った内容が本当でも、人狼陣営に不利にならないか（人狼陣営の人・人狼陣営の役職を対象や中身に含まない） */
  function claimHarmless(g, res) {
    const c = res && res.result && res.result.claim;
    if (!c) return true;
    const ids = [c.target, ...(Array.isArray(c.pair) ? c.pair : []), ...(Array.isArray(c.targets) ? c.targets : []), c.freeter, c.from].filter((x) => typeof x === "string");
    if (ids.some((id) => wolfSideId(g, id))) return false;
    if (typeof c.role === "string" && isWolfSide(c.role)) return false;
    return true;
  }
  const TRUTH_TELL_RATE = 0.35;   // 狂った占い師・模倣の人狼が、能力の役職を名乗るとき「本当のこと（利敵にならない範囲）を言う」確率。残りは今までどおりの嘘
  /** 人外の騙りのバリエーション: ペルソナを名乗り、村人陣営の役職の仮面を被っていると言う（作者決定 2026-12-08）。
   *  仮面は「本物のペルソナが開示しうる仮面」（騙りで名乗れる村役職。女王・チキン・指読み・マーリン等の仮面は本物も開示しない）だけから選ぶ */
  function personaLie(g) {
    if (!roleCoable(g, "persona")) return null;
    const pool = villageLieRoles(g);
    if (!pool.length) return null;
    const m = pick(pool);
    return { co: "persona", result: { short: `${rn(m)}の仮面`, text: `${rn(m)}の仮面を被っていました。`, claim: { kind: "persona", role: m } } };
  }
  function lieClaim(g, p, selfRole, forceCo) {
    if (!forceCo && selfRole !== "persona" && isNonVillage(selfRole) && Math.random() < 0.12) { const pl = personaLie(g); if (pl) return pl; }   // 人外がペルソナを騙ることもある（12%）
    const own = ownAbilityRole(g, p, selfRole);
    const liar = selfRole === "mad_seer" ? "madman" : selfRole;   // 嘘の結果の作り方は、ふつうの人外と同じ（狂った占い師の「本当の結果」の作り方は、本当のことを言う分だけで使う）
    let res = lieClaimRaw(g, p, liar, forceCo);
    if (!isNonVillage(selfRole)) {   // 村人側。ただし本当の役職をCOできない思い込み系の役職（ニワトリ・女王・マーリンなど = noLie）は、騙りの結果を50%で「真実」にする（たまたまではなく狙って。結果が真偽を決められない役職は対象外）
      if (noLie(selfRole, g) && Math.random() < TRUE_LIE_RATE && !claimIsTrue(g, res)) for (let n = 0; n < 60; n++) { const r2 = lieClaimRaw(g, p, selfRole, forceCo); if (claimIsTrue(g, r2)) return r2; }
      return res;
    }
    if (own && res.co === own && Math.random() < TRUTH_TELL_RATE) {   // 狂った占い師が占い師を / 模倣の人狼が模倣先の役職を名乗るときだけ、本当のことを言うこともある（利敵にならない範囲）
      const real = own === "seer" ? "mad_seer" : selfRole;   // 占い師の結果は、狂った占い師と同じ作り方（人狼・狂人には村人っぽい結果、それ以外には本当の結果）
      for (let n = 0; n < 40; n++) { const r2 = lieClaimRaw(g, p, real, res.co); if (r2 && r2.co === own && r2.result && r2.result.claim && claimIsTrue(g, r2) && claimHarmless(g, r2)) return r2; }
    }
    for (let n = 0; n < 40 && claimIsTrue(g, res); n++) res = lieClaimRaw(g, p, liar, forceCo);
    return claimIsTrue(g, res) ? { co: res.co, result: null } : res;
  }
  function lieClaimRaw(g, p, selfRole, forceCo) {
    const others = g.players.filter((q) => q.id !== p.id);
    const co = forceCo || pickLieRole(g);
    if (!forceCo && needSealLie(g, co)) return { co, result: sealedByLie(g) };
    if (!forceCo && co === "star") return { co, result: null };   // 煙幕のスター: 村人が配役にいても「村人CO」に置き換えず、スターCOのまま（ほかの役職の cpuLie.claim と同じ扱い）   // スター・パン屋の騙り（封印の狂人・エルフリンデがいるとき）: 「〇〇に封印されています。」と嘘を言う
    const nd = (ONW.roleDef(co) || {}).cpuLie;   // 騙りの結果開示は、その役職ファイルの cpuLie.claim（null なら通常の「COだけ」）
    if (nd && nd.role === co && nd.claim) { const res = nd.claim(cpu.kit, g, p, others, selfRole, co); if (res) return res; }
    const lr = (ONW.roleDef(co) || {}).cpuLieResult;   // 騙りの結果開示の作り方を持つ役職（墓荒らし: 「墓地N → 役職」）。COだけで終わらせず結果も言う
    if (lr) { const res = lr(cpu.kit, g, p, selfRole, co); if (res) return res; }
    return { co: forceCo && forceCo !== "villager" ? forceCo : bareCo(g, co), result: null };   // その他の村役職は、結果なしでCOだけする（村人がいなければ村人COはしない）
  }

  // ---- 情報開示（本家 _cpuCoOnlyMaybeInboundInfo）: 「フリーターに就職されています」「自分の従者がいます」 ----
  //   ・本当に就職された / 従者がいるCPUは、そのことを1回だけ言う（誰がフリーターかも言う。従者は誰かは分からない）
  //   ・自分の役職を偽っているCPU（人狼側を含む）は、「あなたに就職した」「あなたがご主人」と名乗る人がいると、話を合わせることがある（仲間と分かっている相手なら78%、そうでなければ34%）
  //   ・自分が同じ役職のCOをしているときは、その役職が2人以上いる試合でだけ言える（1人しかいないのに就職された・従者がいる、は成り立たない）
  const holdersOf = (g, role) => g.players.filter((q) => g.initialRoles[q.id] === role || g.currentRoles[q.id] === role).length;
  const sameRoleOk = (g, co, role) => co !== role || holdersOf(g, role) >= 2;
  const NO_FAKE_INBOUND = ["merlin", "queen", "chicken"];   // 本家 CPU_NO_FAKE_INBOUND_INFO_ROLES: 話を合わせない役職
  const isAllyOf = (g, i, r, actorId) => isWolfSide(r) && isWolf(i.known[actorId]);   // 人狼側で、相手が仲間の人狼と分かっている
  /** 本当の情報開示（就職された / 従者がいる）。なければ null */
  function inboundReal(g, p, i, co) {
    if (i.employedBy && i.employedBy.length && sameRoleOk(g, co, "freeter")) { const f = i.employedBy[0]; return { text: ONW.freeterInfoText(nameOf(g, f)), short: ONW.freeterInfoShort(nameOf(g, f)), claim: { kind: "employed", freeter: f } }; }
    if (i.hasServant && sameRoleOk(g, co, "servant")) return { text: ONW.servantInfoText, short: ONW.servantInfoShort, claim: { kind: "has_servant" } };
    return null;
  }
  /** 騙りの情報開示（話を合わせる）。claimers: { freeter: [就職先に自分を名乗った人のID], servant: [ご主人に自分を名乗った人のID] } */
  function inboundFake(g, p, r, i, co, claimers) {
    if (NO_FAKE_INBOUND.includes(r)) return null;
    for (const kind of ["freeter", "servant"]) {
      const list = [...new Set(claimers[kind] || [])].filter((id) => id !== p.id && alive(g, id));
      if (!roleInSetup(g, kind) || !list.length || !sameRoleOk(g, co, kind)) continue;
      const allies = list.filter((id) => isAllyOf(g, i, r, id)), actor = pick(allies.length ? allies : list);
      if (Math.random() >= (isAllyOf(g, i, r, actor) ? 0.78 : 0.34)) continue;
      const nm = nameOf(g, actor);
      return kind === "freeter"
        ? { text: ONW.freeterInfoText(nm), short: ONW.freeterInfoShort(nm), claim: { kind: "employed", freeter: actor } }
        : { text: ONW.servantFakeInfoText(nm), short: ONW.servantInfoShort, claim: { kind: "has_servant" } };
    }
    return null;
  }
  /** 「このCPUに就職した / このCPUがご主人」と名乗った人の一覧（これまでの発言 g.cpuClaims と、extra の予定の発言から） */
  function claimersTo(g, targetId, extra) {
    const out = { freeter: [], servant: [] };
    [...(g.cpuClaims || []), ...(extra || [])].forEach((c) => { if ((c.kind === "freeter" || c.kind === "servant") && c.target === targetId && c.from) out[c.kind].push(c.from); });
    return out;
  }
  /**
   * 昼の発言プラン（CPU1, CPU2… の順に1人ずつ）。
   * 各CPUは人間のCOボタンと同じ形（「〇〇CO」）で名乗り、その直後に結果開示を続けて言う。
   * 戻り値: [{ p, text, claim, gap(次の発言までのms) }]
   */
  /**
   * 墓荒らし・ドッペルゲンガーのCPUが、夜の能力がある役職(番犬・占い師・訪問者など)を手にしたとき、続けて言う「その役職の結果」。
   *   ・本当に手にした: 各役職ファイルの cpuChainResult(その役職の夜の結果。番犬なら飼い主)
   *   ・人外を手にして、村人役を手にしたと騙る: その役職の騙りの結果(cpuLie.claim)。結果を言わないと騙りだと透けるので、COだけで終わらせない
   * 役職COの発言(c.result)の claim.role を見て決める。結果が作れない役職は null（COだけ）
   */
  /** 墓荒らしが墓地からドッペルゲンガーを引いたとき、本当に続けて言う内容: 「〇〇 をコピーして △△ になりました」→（△△の結果）。
   *  コピーした役職が村人陣営のときだけ本当のこと（人外なら nonVillageLie で村人役を騙る）。コピーできていない（ロック失敗など）ときは言わない */
  function relicDoppelChain(g, p, i) {
    const d = i.doppel;
    if (!d || i.keyFail) return null;
    const first = { short: `${nameOf(g, d.target)} → ${rn(d.newRole)}`, text: `${nameOf(g, d.target)} をコピーして ${rn(d.newRole)} になりました。`, claim: { kind: "doppel", target: d.target, role: d.newRole } };
    const h = cpu.chainRoles().includes(d.newRole) || ONW.roleHook(d.newRole, "cpuChainResult") ? ONW.roleHook(d.newRole, "cpuChainResult") : null;
    const res = h ? (h(cpu.kit, g, p, i) || null) : null;
    if (res) first.next = { text: res.text, short: res.short, claim: res.claim };
    return first;
  }
  /** 墓荒らしがドッペルを引いて、コピーした先が村人陣営の役職か（そのときは人外扱いで騙らず、本当のことを言う） */
  cpu.relicDoppelHonest = (i) => !!(i.relic && i.relic.newRole === "doppelganger" && i.doppel && !i.keyFail && ONW.roles.getInfo(i.doppel.newRole).team === "village");
  function chainedResult(g, p, i, c, r) {
    const cl = c.result && c.result.claim;
    if (!cl || (cl.kind !== "doppel" && cl.kind !== "relic" && cl.kind !== "cosplay") || !cl.role || !cpu.hasChainResult(cl.role)) return null;
    const real = cl.kind === "doppel" ? (i.doppel && i.doppel.newRole) : cl.kind === "cosplay" ? (i.cosplay && i.cosplay.role) : (i.relic && i.relic.newRole);   // コスプレイヤー: コスプレして手にした役職（本当に手にしたとき）の結果も続けて言う
    if (real === cl.role && cl.kind === "relic" && cl.role === "doppelganger") return relicDoppelChain(g, p, i);   // 墓荒らし → ドッペル → コピーした役職（占い師など）の順に言う
    if (real === cl.role && cl.kind === "cosplay") return ONW.cosplayer.afterResult(cpu.kit, g, p, i, cl.role);   // コスプレして手にした役職の結果（墓荒らしにコスプレしたら、墓地との交換結果）
    if (real === cl.role) { const h = ONW.roleHook(cl.role, "cpuChainResult"); return h ? (h(cpu.kit, g, p, i) || null) : null; }
    const nd = (ONW.roleDef(cl.role) || {}).cpuLie;
    const res = nd && nd.role === cl.role && nd.claim ? nd.claim(cpu.kit, g, p, g.players.filter((q) => q.id !== p.id), r, cl.role) : null;
    if (res && res.result) return res.result;
    const lh = ONW.roleHook(cl.role, "cpuChainLie");   // cpuLie を持たない役職（後覚者）の、手にしたと騙るときの嘘の結果
    return lh ? (lh(cpu.kit, g, p, i) || null) : null;
  }
  cpu.plan = function (g, only) {   // only: 指定すると、そのCPUだけの発言予定を作る（酔いが覚めたCPU用）
    const plan = [], spoke = [];   // spoke: COを言うCPUの { p, r, i, c }（あとで情報開示の発言を足すのに使う）
    g.players.filter((p) => p.isCpu && (!only || only.includes(p.id))).forEach((p) => {
      const od = !!(g.drunkOverlay && g.drunkOverlay[p.id]), hid = od && !(g.drunkRevealed && g.drunkRevealed[p.id]);   // 酔いが覚める前のCPUだけ「酔っ払いCO」（記憶喪失は下で別扱い）
      const am = !hid && ONW.amnesia && ONW.amnesia.is(g, p.id) && !(ONW.hack && ONW.hack.isFakeUi(g, p.id));   // 記憶喪失CPU（ハッキングと重なっても記憶喪失として振る舞い、知っている2人はランダムな結果）
      // 酔っ払い: 覚めるまでは「酔っ払いCO」だけ。覚めたあとは最終的な役職として振る舞う
      const i = infoOf(g, p.id);
      let r = hid ? "drunk" : ONW.shownRole(g.currentRoles[p.id] !== undefined && (od || (g.drunkRevealed && g.drunkRevealed[p.id])) ? g.currentRoles[p.id] : g.initialRoles[p.id]);   // 酔い覚め・黄泉で記憶が戻ったCPUは最終役職で振る舞う   // 忘却の人狼のCPUは自分を村人だと思っている
      const hk = !hid && ONW.hack ? ONW.hack.roleOf(g, p.id) : null;   // 銀狼にハッキングされたCPU: 思い込んだ役職として振る舞う（本当の夜の能力は裏で使っているが、結果は思い込みの役職のものではないので、COだけ。docs/silver-wolf.md）
      if (hk) r = hk;
      if (!hid && i.shuffledTo && !hk) r = i.shuffledTo;   // 自分に置いたCPUシャッフラーだけは、自分で見た新しい役職として振る舞う（shuffler.js の cpuRun）。他人に役職を変えられたCPUは通知されないので、元の役職のつもりのまま（マイクラ版 selfPerceivedRole と同じ）
      const others = g.players.filter((q) => q.id !== p.id);
      const c = { co: null, result: null, extra: null };   // extra: 結果開示のあとに続けて言う2つ目の結果
      if (hid) { plan.push({ p, text: `${rn("drunk")}CO`, co: "drunk", claim: { kind: "villager" }, gap: 3500 }); return; }
      if (am) { ONW.amnesia.known(g, p.id).forEach((k) => { i.known[k.id] = k.cpuRole || k.role; }); const co = bareCo(g); plan.push({ p, text: coText(co), co, claim: { kind: "villager" }, gap: 3500 }); return; }   // 記憶喪失CPU: 自分の役職を知らないので村人系の無難なCOだけ（記憶喪失COは禁止。結果開示もしない）
      // スター・女王: 待機時間に知らされるので、本当のCOの扱いが特別（各役職ファイルの cpuFirst。配列を返したらその発言だけで終わり）
      const first = hk ? null : ONW.roleHook(g.currentRoles[p.id], "cpuFirst");
      let fr = first ? first(cpu.kit, g, p, r) : null;
      if (!fr && mimicStarRevealed(g, p)) fr = [{ p, text: `${rn("star")}CO`, co: "star", claim: { kind: "villager" }, gap: 3500 }];   // スターを模倣している模倣の人狼で、スター公開に実際に出たCPU: 全員にカードが見えているので、必ずスターCO（2026-11-07）
      if (fr) { fr.forEach((e) => plan.push(e)); return; }
      const rflip = revFlip(g, p, r) && !isWolfSide(r);   // 反転された村人側のCPUは、人外のように騙る（自陣営が負けたいため）
      if (isWolfSide(r) || rflip) {                                                 // 人狼陣営は必ず騙る（本家 liarMode）
        const lie = lieClaim(g, p, r);
        c.co = lie.co; c.result = lie.result;
      } else {
        // 役職ごとの発言は各役職ファイルの cpuClaim（false を返したら通常の扱い）
        const h = hk ? null : ONW.roleHook(r, "cpuClaim");
        if (h && h(cpu.kit, g, p, r, i, c) !== false) { /* 役職ファイルで決まった */ }
        else if (ONW.roles.getInfo(r).team === "village") c.co = r;      // その他の村人陣営（わら人形・猫又など）: 必ず自分の役職をCO
        else { const pl = plainLie(g, p, r); c.co = pl.co; c.result = pl.result; }   // 神・天邪鬼・オポチュニストなど（人狼でもてるてる系でもない第三陣営）: 村人を騙る（村人がいなければ別の村役職）
      }
      if (isProxyClient(g, p.id) && !isWolfSide(r) && ONW.roles.getInfo(r).team === "village") {   // クライアントCPU: 結果は知らないので、結果開示のかわりに情報開示を言う
        c.result = { short: "クライアントである", text: "エージェントに能力代行を依頼しました。", claim: { kind: "client" } };
        c.extra = null;
      }
      if (c.co && !c.result && !isWolfSide(r) && i.visitedBy && i.visitedBy.length && Math.random() < 0.6) {   // 訪問された（本当）: 訪問してきた人を開示する
        const vn = i.visitedBy.map((v) => nameOf(g, v)).join("、");
        c.result = { short: `${vn} が訪問`, text: `${vn} が訪問してきました。`, claim: { kind: "visited", from: i.visitedBy[0] } };
      }
      else if (c.co && !c.result && !isWolfSide(r) && ONW.bartender && ONW.bartender.isCocktailDrunk(g, p.id) && Math.random() < 0.3) {   // バーテンダー: カクテルを渡されていた（本当。酔いが覚めたあとだけここに来る）: 渡されたことを開示する（マイクラ版 cpu.js の情報開示）
        c.result = { short: "カクテルを渡された", text: "カクテルが渡されてました。", claim: { kind: "cocktail" } };
      }
      const hf = c.co ? ONW.roleHook(c.co, "cpuCoFollow") : null;   // 名乗った役職ごとの後処理（後覚者: 結果を言わないと騙りだと透けるので、嘘の結果開示もする）
      if (hf) hf(cpu.kit, g, p, r, i, c);
      if (c.co && !coSurvives(g, p, r, c.co)) { c.co = bareCo(g); c.result = null; c.extra = null; }   // 最後の安全装置（2026-11-17）: この試合に無い（公開されている範囲に無い）役職は、どの経路で決まっても名乗らない。名乗ると、占い師でなくても即破綻する
      if (c.co && ONW.seal && ONW.seal.cpuSealResult) ONW.seal.cpuSealResult(cpu.kit, g, p, r, i, c);   // 封印の狂人(4of4): 封印されているCPUは、結果のかわりに「封印されていました。」と言う（騙りが言うこともある）
      if (c.co && c.result && !c.extra && !i.keyFail) c.extra = chainedResult(g, p, i, c, r);   // 墓荒らし・ドッペルで手にした役職の結果も続けて言う（番犬なら飼い主）
      if (!c.co) return;                                              // COしない
      plan.push({ p, text: coText(c.co), co: c.co, claim: c.result ? null : { kind: "villager" }, gap: c.result ? 1200 : 3500 });
      if (c.result) plan.push({ p, text: c.result.text, short: c.result.short, result: true, claim: c.result.claim, gap: c.extra ? 1200 : 3500 });
      if (c.result) for (let e = c.extra; e; e = e.next) plan.push({ p, text: e.text, short: e.short, result: true, claim: e.claim, gap: e.next ? 1200 : 3500 });   // 2つ目以降（墓荒らし→ドッペル→占い師なら、コピー → 占い結果の順）
      spoke.push({ p, r, i, c });
    });
    // 墓荒らしCOだけで終わらせない: 女王・スターを引いた墓荒らし、名乗れる村役職が墓荒らししかない騙りなどは「墓荒らしCO」の1行で終わり、結果が出ずに議論が止まったように見える。結果（墓地N → 役職）も言う
    const relicLie = ONW.roleHook("relic_robber", "cpuLieResult");
    if (relicLie) [...new Set(plan.filter((e) => e.co === "relic_robber").map((e) => e.p.id))].forEach((pid) => {
      if (plan.some((e) => e.p.id === pid && e.result)) return;
      const pp = g.players.find((q) => q.id === pid), inf = infoOf(g, pid);
      if (!pp || inf.keyFail) return;
      let res = null; try { res = relicLie(cpu.kit, g, pp, null, "relic_robber"); } catch (e) { res = null; }
      const cl = res && res.result && res.result.claim;
      if (!res || !res.result || (cl && cl.role === "villager" && !villagerAppears(g))) return;   // 村人が配役にいないのに村人を引いたと言うと嘘がバレる
      let at = -1; plan.forEach((e, k) => { if (e.p.id === pid && e.co === "relic_robber") at = k; });
      plan[at].gap = 1200; plan[at].claim = null;
      plan.splice(at + 1, 0, { p: pp, text: res.result.text, short: res.result.short, result: true, claim: res.result.claim, gap: 3500 });
    });
    // 情報開示（本家 _cpuCoOnlyMaybeInboundInfo）: 全員のCOが出そろったあとに、1人1回だけ。訪問された話をした人は、そちらが先（本家は1回だけ）
    const claimsNow = plan.filter((e) => e.claim && (e.claim.kind === "freeter" || e.claim.kind === "servant")).map((e) => ({ from: e.p.id, ...e.claim }));
    spoke.forEach(({ p, r, i, c }) => {
      if (!c.co || i.inboundSpoken || (c.result && c.result.claim && c.result.claim.kind === "visited")) return;
      const lying = isWolfSide(r) || revFlip(g, p, r) || c.co !== r;
      const e = inboundReal(g, p, i, c.co) || (lying ? inboundFake(g, p, r, i, c.co, claimersTo(g, p.id, claimsNow)) : null);
      if (!e) return;
      i.inboundSpoken = true;
      plan.push({ p, text: e.text, short: e.short, result: true, claim: e.claim, gap: 3500 });
    });
    return plan;
  };

  /** 賞金稼ぎのCPUが指名する相手: 人狼と分かっている人がいればその人、いなければランダム */
  cpu.bountyPick = function (g, id, cands) {   // 中身は bounty_hunter.js の cpuPick
    return ONW.roleHook("bounty_hunter", "cpuPick")(cpu.kit, g, id, cands);
  };
  /** アサシンのCPUが暗殺する相手: 仲間と分かっている人は避け、あとはランダム */
  cpu.assassinPick = function (g, id, cands) {   // 中身は assassin.js の cpuPick
    return ONW.roleHook("assassin", "cpuPick")(cpu.kit, g, id, cands);
  };

  /**
   * CPU本人が思っている今の役職（自認）。怪盗・墓荒らし・後覚者で知った役職があればそれ、なければ最初に配られた役職。
   * いたずらっ子や他人の怪盗に入れ替えられたことは本人には分からないので、実際の今の役職は見ない。
   */
  const selfRole = (g, p) => (ONW.hiddenDrunk(g, p.id) ? "villager" : (ONW.hack && ONW.hack.roleOf(g, p.id)) || infoOf(g, p.id).known[p.id] || ONW.shownRole(g.initialRoles[p.id]));   // 酔いが覚める前のCPUは自分の役職を知らない
  const alive = (g, id) => !(g.deadIds || []).includes(id);
  /** 投票先候補（本家 chooseBestVoteTarget: 自分以外・生存・共有者の相方は除く） */
  function voteCandidates(g, p) {
    const i = infoOf(g, p.id), me = selfRole(g, p);
    const mates = [...ONW.loverMates(g, p.id), ...(ONW.heartbreaker ? ONW.heartbreaker.believed(g, p.id) : [])];   // 恋人の相方には投票しない（追放されると心中で一緒に敗北するため）。破局で壊されたことはCPUには知らされないので、壊された相方もまだ恋人だと思って避ける
    const hx = ONW.roleHook(me, "cpuVoteExclude");   // 役職ごとの除外（従者はご主人に投票しない / 共有者は相方に投票しない）。各役職ファイルの cpuVoteExclude
    const lim = ONW.libra ? ONW.libra.limit(g) : null;   // 天秤で投票が制限されているときは、選ばれた2人の中だけ
    return g.players.filter((q) => q.id !== p.id && !mates.includes(q.id) && alive(g, q.id) && (!lim || lim.includes(q.id)) && !(hx && hx(cpu.kit, g, p, q, i, me)));
  }

  /** 投票先の評価点（本家 scoreTargetForCpu を、この版にある役職に合わせたもの） */
  function scoreVote(g, p, q) {
    const i = infoOf(g, p.id), me = selfRole(g, p), ini = g.drunkOverlay && g.drunkOverlay[p.id] ? me : ONW.shownRole(g.initialRoles[p.id]);
    const flip = revFlip(g, p, me), wolfSide = isWolfSide(me) !== flip;   // 反転された自陣営のCPUは、逆の陣営として票を入れる
    const k = i.known[q.id];
    const claims = g.cpuClaims || [];
    const co = (g.coBoard && g.coBoard[q.id] && g.coBoard[q.id].co) || null;
    let s = 0;
    // 仲間は投票しない（人狼系は仲間の人狼、狂信者は人狼）
    if (!flip && (isWolf(me) || ini === "cultist") && isWolf(k)) s -= 100;
    // 自分が見て知っている情報: 村人側と分かっている人は避ける / 投票を避ける結果役職は避ける / 人狼と分かっている人は狙う
    if (k && !wolfSide) {
      if (isWolf(k)) s += 12;
      else if (AVOID_RESULT.includes(k)) s -= 100;
      else if (ONW.roles.getInfo(k).team === "village") s -= 100;
    }
    // 人狼王: 待機時間に公開される。仲間・狂人側は票を入れない / 村人側は kingBet(半々の賭け)で、乗らないCPUは避ける（他に人狼がいなければ追放されるが、いるとガードされて誰も追放されないため）
    if (k === "wolf_king") { if (wolfSide) s -= 100; else if (i.kingBet === false) s -= 112; }
    // 他人のCO（役職）
    if (co === "villager") s += wolfSide ? 1.8 : 0.8;
    if (co && WOLF_LIKE().includes(co) || co === "team:wolf") s += wolfSide ? -1.0 : 2.4;
    if (co === "tanner" || co === "love_tanner" || co === "bounty_hunter" || co === "jester_bomber" || co === "martyr") s -= wolfSide ? 0.6 : 2.4;
    if (co === "seer" || co === "mad_seer") {
      const n = g.players.filter((x) => { const c = g.coBoard && g.coBoard[x.id] && g.coBoard[x.id].co; return c === "seer" || c === "mad_seer"; }).length;
      s += n >= 2 ? (wolfSide ? 0.6 : 1.5) : (wolfSide ? -0.3 : -0.8);
    }
    if (co === "mason") s -= wolfSide ? 0.2 : 1.4;
    if (co === "tough_guy") s -= wolfSide ? 0.3 : 0.8;   // タフガイCO: 票を入れても、はじき返されて次点の人にとばっちりが行くだけなので、あまり狙わない
    if (co === "knight") s -= wolfSide ? 0.1 : 0.4;   // 騎士CO: 村人陣営を名乗る（本物なら1回は死から守る）ので、軽く避けるだけ（マイクラ版にCPUの専用処理はない）
    if (co === "penguin") s -= wolfSide ? 0.1 : 0.4;   // ペンギンCO: 票を入れても、ペンギンの投票先へ滑るだけで、狙った人に当たらない（マイクラ版にCPUの専用処理はない。軽く避けるだけ）
    // 占い師COの結果（この人を占ったという報告）
    claims.filter((c) => c.kind === "seer" && c.target === q.id).forEach((c) => {
      if (WOLF_LIKE().includes(c.role)) s += wolfSide ? 0.8 : 2.8;
      else if (c.role === "tanner" || c.role === "love_tanner" || c.role === "bounty_hunter" || c.role === "jester_bomber" || c.role === "martyr" || c.role === "fox") s -= wolfSide ? 0.5 : 2.2;   // 妖狐と占われた人は、投票しても妖狐が負けるだけ（占い師に呪殺されている）ので避ける
      else s += wolfSide ? -0.4 : -1.0;
      if (c.from === p.id) {   // 自分が報告した結果には従う（本家）
        if (WOLF_LIKE().includes(c.role)) s += 12;
        else if (AVOID_RESULT.includes(c.role) || ONW.roles.getInfo(c.role).team === "village") s -= 100;
      }
    });
    // 番犬COの飼い主: 票が無効になる(追放されない)ので、あまり狙わない。自分が番犬COのときの自分の報告は別(cpuVoteExclude)
    claims.filter((c) => c.kind === "watchdog" && c.target === q.id && c.from !== p.id).forEach(() => { s -= wolfSide ? 0.2 : 0.9; });
    // 人狼を奪ったと名乗る怪盗系（本家に近い読み）
    if (!wolfSide) claims.forEach((c) => { if ((c.kind === "robber" || c.kind === "relic" || c.kind === "insomniac" || c.kind === "doppel") && WOLF_LIKE().includes(c.role) && c.from === q.id && c.from !== p.id) s += 3; });
    // 「人狼をコピーした」と名乗るドッペルゲンガーが選んだ相手も、初期役職は人狼（本当のことを言っているなら）
    if (!wolfSide) claims.forEach((c) => { if (c.kind === "doppel" && WOLF_LIKE().includes(c.role) && c.target === q.id && c.from !== p.id && c.from !== q.id) s += 1.5; });
    // 他のCPUの投票予告（同調）+0.6、味方の予告 +1.2。人外CPUの予告は嘘のことがあるので、仲間(人狼を知っている側)は仲間の本当の投票先を見る
    const plans = g.cpuVotePlan || {}, reals = g.cpuRealVote || {};
    Object.entries(plans).forEach(([vid, t]) => {
      if (vid === p.id) return;
      const ally = !flip && (isWolf(me) || ini === "cultist") && isWolf(i.known[vid]);
      if ((ally ? (reals[vid] || t) : t) !== q.id) return;
      s += 0.6;
      if (ally) s += 1.2;
    });
    // 投票者の役職によらない加点（保安官COと「撃ちました」の申告・撃たれて執行された人の占い結果は嘘 など）。各役職ファイルの cpuVoteSee
    ONW.roleHooks("cpuVoteSee").forEach((h) => { s += h.fn(cpu.kit, g, p, q, i, me, wolfSide) || 0; });
    // 役職ごとの加点（てるてる系・処刑人・従者）。各役職ファイルの cpuVoteScore
    const hv = ONW.roleHook(me, "cpuVoteScore");
    if (hv) s += hv(cpu.kit, g, p, q, i, me);
    if (ONW.cpuTalk && ONW.cpuTalk.suspectBonus) s += ONW.cpuTalk.suspectBonus(g, p, q);   // 会話で積まれた疑いスコア（js/cpu-talk.js。上限つき・控えめ。マイクラ版 addSuspectScore と同じ考え方）
    return s;
  }

  /** 評価点から投票先を選ぶ（本家 chooseBestVoteTarget + weightedCpuVoteChoice: 上位4点差以内から温度1.8で抽選） */
  function chooseVote(g, p) {
    const cands = voteCandidates(g, p);
    if (!cands.length) return null;
    const scored = cands.map((q) => ({ id: q.id, score: scoreVote(g, p, q) })).filter((x) => x.score > -50).sort((a, b) => b.score - a.score);
    if (!scored.length) return pick(cands).id;
    const top = scored[0].score, pool = scored.filter((x) => x.score >= top - 4.0);
    if (pool.length === 1) return pool[0].id;
    const w = pool.map((x) => Math.exp((x.score - top) / 1.8));
    let r = Math.random() * w.reduce((a, b) => a + b, 0);
    for (let n = 0; n < pool.length; n++) { r -= w[n]; if (r <= 0) return pool[n].id; }
    return pool[pool.length - 1].id;
  }

  /** そのCPUが「いま一番入れたい」相手（決まったら変わらない予告ではなく、点の一番高い人）。js/cpu-talk.js の議論発言が使う。何も記録しない */
  cpu.leanTarget = function (g, p) {
    let best = null;
    voteCandidates(g, p).forEach((q) => { const sc = scoreVote(g, p, q); if (sc > -50 && (!best || sc > best.sc)) best = { id: q.id, sc }; });
    return best ? best.id : null;
  };

  /** 自認が人外のCPU（人狼・狂人・てるてる・第三陣営）が、投票先の予告で嘘をつく確率 */
  const VOTE_LIE_RATE = 0.5;
  /** 嘘の投票先: 本当の投票先以外で、自分の仲間と分かっている人は避ける */
  function fakeVoteTarget(g, p, real) {
    const i = infoOf(g, p.id);
    const cands = voteCandidates(g, p).filter((q) => q.id !== real);
    const pool = cands.filter((q) => !isWolf(i.known[q.id]));
    const c = pool.length ? pool : cands;
    return c.length ? pick(c).id : real;
  }
  /**
   * 残り20秒の投票意思表明。
   * 戻り値の target は本当に入れる先、said は予告した先（人外CPUは嘘をつくことがある）。
   * 予告(cpuVotePlan)は全員に見える情報、本当の投票先(cpuRealVote)は本人と人狼の仲間だけが知っている。
   */
  cpu.announceVote = function (g, p) {
    g.cpuVotePlan = g.cpuVotePlan || {}; g.cpuRealVote = g.cpuRealVote || {};
    const forcedT = g.dbgVotes && g.dbgVotes[p.id];   // デバッグで投票先を指定されたCPUは嘘をつかない
    if (forcedT) { g.cpuVotePlan[p.id] = forcedT; g.cpuRealVote[p.id] = forcedT; return { target: forcedT, said: forcedT, text: `${nameOf(g, forcedT)}に入れようと思います。` }; }
    const cands = voteCandidates(g, p);
    const realCur = g.cpuRealVote[p.id] || g.cpuVotePlan[p.id], saidCur = g.cpuVotePlan[p.id];
    const realOk = realCur && alive(g, realCur) && realCur !== p.id && cands.some((q) => q.id === realCur) && scoreVote(g, p, g.players.find((q) => q.id === realCur)) > -50;
    const saidOk = saidCur && alive(g, saidCur) && saidCur !== p.id && cands.some((q) => q.id === saidCur);
    let real = realCur, said = saidCur;
    if (!(realOk && saidOk)) {
      real = chooseVote(g, p);
      const me = selfRole(g, p);   // 自認が人外のときだけ嘘をつく（実際の役職は見ない）
      said = real && (isNonVillage(me) || revFlip(g, p, me)) && Math.random() < VOTE_LIE_RATE ? fakeVoteTarget(g, p, real) : real;   // 村人側と思っているCPUは本当のことを言う
      g.cpuRealVote[p.id] = real; g.cpuVotePlan[p.id] = said;
    }
    return { target: real, said, text: `${nameOf(g, said)}に入れようと思います。` };
  };

  /** 投票先を決める */
  cpu.decideVote = function (g, p) { return chooseVote(g, p); };

  // 役職ファイルのCPUフック(cpuClaim / cpuLie / cpuFakeGot など)が使う、役職をまたぐ道具
  Object.assign(cpu.kit, { revFlip, rn, weighted, isNonVillage, isWolfSide, WOLF_LIKE, roleInSetup, roleCoable, sealerRoles, graveGone, publicPeeks, bareCo, plainLie, lieClaim, nonVillageLie, fakeSeerTarget, fakeSeerResult, villageLikeResult, wolfLikeResult, fakeVillageRole, canGetByClaim, selfRole, coTruth, coverLie, optionalCo, coText, TEAM_CO });
  ONW.cpu = cpu;
})(window.ONW);
