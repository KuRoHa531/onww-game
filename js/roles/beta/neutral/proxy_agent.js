/**
 * roles/beta/neutral/proxy_agent.js
 * ------------------------------------------------------------
 * エージェント（第三陣営・ベータ役職）と、その重複役職クライアント。
 * ※ 代行者（js/roles/neutral/agent.js、ID "agent"）とは別役職なので ID は "proxy_agent"。
 *
 * 状態:
 *   g.proxyClientOf = { エージェント席: クライアント席 }  … 役職（カード）に付く。
 *        state.js の ROLE_BOUND_KEYS に入れてあるので、カードが入れ替われば一緒に動く。
 *   g.proxyAgentOf  = { クライアント席: エージェント席 | null } … 人に付く。
 *        null は「エージェントが盤面から消えた孤児クライアント」（能力は戻らない）。
 *   g.proxyLog = [{ agent, client }] … リザルト・観戦用の履歴。
 *
 * クライアントの能力は「実行者はクライアント席のまま、選択と結果はエージェント」。
 * 夜・昼・連鎖の入口は net.js / cpu.js 側でこのモジュールの判定を使って差し替える。
 * ------------------------------------------------------------ */
(function (ONW) {
  "use strict";
  const ID = "proxy_agent";
  const P = (ONW.proxyAgent = {});

  // 昼能力を持つ役職（net.js の dictopen が開ける役職と一致させる。自動発動だけの役職は含めない。代行者の指令対象再確認は昼能力ではないので含めない）
  const DAY_ABILITY = [
    "dictator", "exchanger", "mad_exchanger", "sheriff", "vanity", "black_fox", "thief", "fairy",
    "icarus", "goranshin", "freeter", "mind_wolf", "sense_seer", "mitsuki_nanoka", "libra",
    "predictor", "yomi", "hokma", "rat_madman", "sheep_madman", "medium", "counselor", "ren",
    "psychologist", "wagerer",
  ];
  P.DAY_ABILITY = DAY_ABILITY;
  P.hasDayAbility = (role) => DAY_ABILITY.includes(role);
  P.hasAbility = (role) => !!role && role !== ID && (ONW.roleIsActive(role) || DAY_ABILITY.includes(role));
  /** シナジー用: 夜能力または昼能力を持つ全役職 */
  P.abilityRoles = () => Object.keys(ONW.ROLE_INFO || {}).filter((r) => P.hasAbility(r));

  const chem = () => ONW.chemical || null;
  /** 席が持つ役職（ケミカルなら2枚）。initial=true で配られた役職 */
  P.rolesOf = function (g, id, initial) {
    if (!g) return [];
    const c = chem();
    if (c && c.is(g, id)) return [c.roleAt(g, id, "main", initial), c.roleAt(g, id, "sub", initial)].filter(Boolean);
    const r = initial ? (g.initialRoles || {})[id] : (g.currentRoles || {})[id];
    return r ? [r] : [];
  };
  /** その席がエージェントか（ケミカルのどちらかのカード／ペルソナの仮面も含む） */
  P.isAgent = function (g, id) {
    if (!g || !id) return false;
    if (P.rolesOf(g, id).includes(ID)) return true;
    return !!(ONW.persona && ONW.persona.maskOf && ONW.persona.maskOf(g, id) === ID);
  };
  /** その席がクライアントか（孤児も含む） */
  P.isClient = (g, id) => !!(g && g.proxyAgentOf && Object.prototype.hasOwnProperty.call(g.proxyAgentOf, id));
  /** クライアント席 → エージェント席（孤児・非クライアントは null） */
  P.agentOf = (g, client) => (P.isClient(g, client) ? g.proxyAgentOf[client] || null : null);
  /** エージェント席 → クライアント席 */
  P.clientOf = (g, agent) => (g && g.proxyClientOf ? g.proxyClientOf[agent] || null : null);
  /** 代行が有効か（両者がいて、エージェントが今もエージェント） */
  P.active = function (g, agent) {
    const client = P.clientOf(g, agent);
    return !!(client && P.agentOf(g, client) === agent && P.isAgent(g, agent));
  };
  /** 代行の対象選択はエージェント目線: エージェント自身は選べず、クライアント本人は選べる（作者仕様）。
   *  昼能力の targets() がこれを通すことで、apply 側の再検証でもクライアント本人対象が通る。
   *  opts.addSelf=false の役職（鼠の狂人=自分に隠れる判定にしない / 霊媒師=対象は死亡者）はクライアントを足さない */
  P.adjustTargets = function (g, id, list, opts) {
    const agent = P.agentOf(g, id);
    if (!agent || !P.active(g, agent) || !Array.isArray(list)) return list;
    const out = list.filter((x) => x !== agent);
    if ((!opts || opts.addSelf !== false) && !(g.deadIds || []).includes(id) && !out.includes(id)) out.push(id);
    return out;
  };
  /** 能力の結果を受け取る席（クライアントの能力ならエージェント。孤児・非クライアントは本人） */
  P.resultSeat = (g, id) => P.agentOf(g, id) || id;
  /** クライアントの能力役職（ケミカルなら能力を持つ側。両方あれば両方） */
  P.clientRoles = (g, client) => P.rolesOf(g, client).filter((r) => P.hasAbility(r));
  P.clientRoleNames = function (g, client) {
    // 知るのは能力を持つ役だけ（作者仕様 2026-12-13: クライアントがケミカルで片方だけ能力持ちなら、両方知る必要はない。両方能力持ちなら両方知る）
    const order = new Map((ONW.ROLE_ORDER || []).map((r, i) => [r, i]));
    const ability = P.clientRoles(g, client);
    const roles = (ability.length ? ability : P.rolesOf(g, client)).slice().sort((a, b) => ((order.get(a) ?? 9999) - (order.get(b) ?? 9999)) || String(a).localeCompare(String(b)));   // 並びでクライアントの優先を漏らさない
    const names = roles.map((r) => roles.length > 1 && ONW.chemical ? ONW.chemical.shortName(r) : (ONW.ROLE_INFO[r] || {}).name || r);
    return names.length ? names.join("＆") : ((ONW.ROLE_INFO[(g.currentRoles || {})[client]] || {}).name || "");
  };

  function ensure(g) {
    if (!g.proxyClientOf) g.proxyClientOf = {};
    if (!g.proxyAgentOf) g.proxyAgentOf = {};
    if (!g.proxyLog) g.proxyLog = [];
  }
  P.ensure = ensure;

  /** クライアント候補か: 現世で、夜能力または昼能力を持つ（配られた役職・今の役職のどちらか） */
  function eligible(g, id, taken) {
    if (!id || taken.has(id)) return false;
    const roles = [...P.rolesOf(g, id, true), ...P.rolesOf(g, id)];
    return roles.some((r) => P.hasAbility(r));
  }

  /**
   * 関係を整える。役職が動く・上書きされる経路（state.js の swap/copy/promote 等）から呼ばれる。
   * - エージェントでなくなった席のクライアントは孤児になる（能力は戻らない）。
   * - エージェントなのにクライアントがいなければ、能力持ちからランダムに付ける。
   * - 抹消で消えたクライアントは fix の前に clearClient で外してある前提。
   */
  P.fix = function (g) {
    if (!g || !Array.isArray(g.players) || !g.players.length) return;
    if (!g.currentRoles || !Object.keys(g.currentRoles).length) return;
    ensure(g);
    const seats = g.players.map((p) => p.id);
    // 1) エージェントでなくなった席 → クライアントは孤児（能力は戻らない）
    Object.keys(g.proxyClientOf).forEach((agent) => {
      if (!seats.includes(agent) || !P.isAgent(g, agent)) {
        const client = g.proxyClientOf[agent];
        if (client && P.agentOf(g, client) === agent) g.proxyAgentOf[client] = null;
        delete g.proxyClientOf[agent];
      }
    });
    // 2) 席でなくなったクライアントを掃除
    Object.keys(g.proxyAgentOf).forEach((client) => { if (!seats.includes(client)) delete g.proxyAgentOf[client]; });
    // 3) エージェントにクライアントを付ける
    const taken = new Set(Object.keys(g.proxyAgentOf));
    seats.filter((id) => P.isAgent(g, id)).forEach((agent) => {
      let client = g.proxyClientOf[agent];
      if (client && seats.includes(client) && g.proxyAgentOf[client] !== agent && !Object.entries(g.proxyClientOf).some(([a2, c2]) => a2 !== agent && c2 === client)) g.proxyAgentOf[client] = agent;   // カード移動でエージェント席が変わったら判定も入れ替わる
      if (client && (!seats.includes(client) || g.proxyAgentOf[client] !== agent)) client = null;
      if (!client) {
        const pool = seats.filter((id) => id !== agent && eligible(g, id, taken));
        if (!pool.length) { delete g.proxyClientOf[agent]; return; }
        const forced = ONW.debug && ONW.debug.randTarget ? ONW.debug.randTarget(g, "client", agent) : null;   // デバッグ: クライアントの指定（能力持ちでなければランダムに戻す）
        client = forced && pool.includes(forced) ? forced : pool[Math.floor(Math.random() * pool.length)];
        g.proxyClientOf[agent] = client;
        g.proxyAgentOf[client] = agent;
        taken.add(client);
        if (!g.proxyLog.some((e) => e.agent === agent && e.client === client)) g.proxyLog.push({ agent, client });
        (g.proxyTell = g.proxyTell || []).push({ to: agent, kind: "agent", client });
        (g.proxyTell = g.proxyTell || []).push({ to: client, kind: "client", agent });
      }
    });
  };

  /** エージェントは1人まで（作者指示 2026-12-12）: 配布直後の安全網。変化・デバッグ固定等で2枚出たら、余分を村人に置き換える（手動配役の席を優先して残す） */
  P.capDeck = function (g) {
    if (!g || !g.players || !g.currentRoles) return;
    const seats = g.players.filter((p) => g.currentRoles[p.id] === ID);
    const graves = (g.center || []).map((r, i) => (r === ID ? i : -1)).filter((i) => i >= 0);
    if (seats.length + graves.length <= 1) return;
    const keepSeat = seats.find((p) => !(g.transformFrom || {})[p.id]) || seats[0] || null;
    const keepGrave = keepSeat ? -1 : graves.find((i) => !(g.centerTransformFrom || {})[i]) ?? graves[0];
    seats.forEach((p) => {
      if (keepSeat && p.id === keepSeat.id) return;
      g.currentRoles[p.id] = "villager"; if (g.initialRoles[p.id] === ID) g.initialRoles[p.id] = "villager";
      if (g.transformFrom) delete g.transformFrom[p.id];
      if (g.debugOn && g.dbg && g.dbg.roles && g.dbg.roles[p.id] === ID) (g.dbgWarn = g.dbgWarn || []).push("エージェントは1人までのため、2人目のエージェント固定は村人になりました。");
    });
    graves.forEach((i) => {
      if (i === keepGrave) return;
      g.center[i] = "villager"; if (g.center0 && g.center0[i] === ID) g.center0[i] = "villager";
      if (g.centerTransformFrom) delete g.centerTransformFrom[i];
    });
    if (Array.isArray(g.selectedRoles)) {
      let seen = false;
      g.selectedRoles = g.selectedRoles.map((r) => { if (r !== ID) return r; if (!seen) { seen = true; return r; } return "villager"; });
    }
  };
  /** ケミカル2枚目等で実効エージェントが2人になった場合の安全網（2枚目のエージェントを村人にする） */
  P.capAgents = function (g) {
    if (!g || !g.players || !g.chemicalOverlay) return;
    const holders = g.players.filter((p) => P.isAgent(g, p.id));
    if (holders.length <= 1) return;
    holders.slice(1).forEach((p) => {
      const ov = g.chemicalOverlay[p.id];
      if (ov && ov.current === ID) { ov.current = "villager"; if (ov.initial === ID) ov.initial = "villager"; if (ONW.chemical) ONW.chemical.normalize(g, p.id); }
    });
  };

  /** 抹消: クライアントごと消える（エージェントは代行先を失う） */
  P.clearClient = function (g, client) {
    if (!g) return;
    ensure(g);
    const agent = g.proxyAgentOf[client];
    if (agent && g.proxyClientOf[agent] === client) delete g.proxyClientOf[agent];
    delete g.proxyAgentOf[client];
    g.proxyLog = g.proxyLog.filter((e) => e.client !== client);
  };
  /** 試合開始時の初期化 */
  P.reset = function (g) {
    if (!g) return;
    g.proxyClientOf = {}; g.proxyAgentOf = {}; g.proxyLog = []; g.proxyTell = [];
  };

  /** エージェント本人への知らせ（クライアントの役職だけ。誰かは分からない） */
  P.agentLine = (g, agent) => {
    const client = P.clientOf(g, agent);
    return client ? `クライアントは${P.clientRoleNames(g, client)}です。その能力はあなたが代行します。` : null;
  };
  P.CLIENT_LINE = "あなたはクライアントとしてエージェントに能力の代行依頼を出しました。";
  P.CLIENT_INFO = "エージェントに能力代行を依頼しました。";

  /** リザルトの役職情報行 */
  P.lines = function (g, nm) {
    ensure(g);
    return g.proxyLog.map((e) => `エージェント ${nm(e.agent)} のクライアントは ${nm(e.client)} でした。`);
  };
  /** クライアントだった席（リザルトの (+クライアント) 札・戦績用） */
  P.wasClient = (g, id) => !!(g && ((g.proxyLog || []).some((e) => e.client === id) || P.isClient(g, id)));

  ONW.defineRole(ID, {
    info: { deck: 189, name: "エージェント", team: ONW.TEAM.THIRD, wakeOrder: null, sort: 72,
      desc: "ランダムな夜能力または昼能力を持つ\nプレイヤーがクライアントになります。\nエージェントもクライアントも\nお互い誰かは分かりません。\nエージェントはクライアントの役職が何か分かります。\nクライアントは自身がクライアントで\nあることが分かります。\nクライアントの能力をエージェントが\n代行して行い、結果もエージェントしか\n得られません。クライアントが勝利すれば追加勝利です。" },
    groups: { "transform:silver_shadow": 44 },   // 銀色の影の変化先（作者指定○。シャッフラー・ラッキーブロックは×）
    coResult: { kind: "proxyagent", noChain: true },
    // CPUの発言: 第三陣営なので名乗らず、他の村役職を騙る（クライアントが誰かは言わない）
    cpuClaim(k, g, p, r, i, c) { const pl = k.coverLie(g, p, r); c.co = pl.co; c.result = pl.result; },
  });
})(window.ONW);
