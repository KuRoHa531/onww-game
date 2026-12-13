/**
 * ケミカル（重複役職・ベータ役職。docs/dup-roles.md）
 *   ・(+ケミカル) が付いた人は役職カードを2枚持ち、両方の能力を使える。ケミカル1人ごとに配役へ1枚追加する。
 *   ・盤面モデルは「優先度の高いカードを通常の席（initialRoles/currentRoles）に置き、もう1枚を
 *     g.chemicalOverlay[id] に置く」形。勝利判定・対象時の上書き/交換・感覚の気配は通常の席だけを見れば
 *     優先カードで決まり、ケミカル無しの試合の挙動は一切変わらない。
 *   ・能力を使うときは withSlot で対象スロットを通常の席へ入れ替えて既存処理をそのまま走らせ、終わったら戻す。
 *     役職に紐づく状態（ROLE_BOUND_KEYS）と、使用済み判定に使う記録（下の MAP_KEYS / LIST_KEYS）は
 *     スロットごとに分けて持ち替えるので、同じ役職2枚でも能力は2回分使える。
 *   ・(+ケミカル) は人についていく。カードが交換・上書きされても2枚持ちのまま、優先度はその都度決め直す。
 */
(function (ONW) {
  const ID = "chemical";

  // ---- 勝利優先度（高いほど優先。作者確認待ち） ----
  // 追加勝利役職(1000) ＞ 単独・乗っ取り勝利の既存ラダー(890〜750、docs/victory-priority.md の順) ＞
  // その他の第三陣営(600) ＞ 人狼陣営(500) ＞ 村人陣営(100) ＞ 負け組(-1000)。
  // 同じ優先度どうしはランダムにどちらか（組み合わせが変わるまで固定）。
  const ADDITIONAL = new Set(["proxy_agent", "winner", "lucky_block", "opportunist", "martyr", "odd_one", "even_one", "jester_ghost", "jester_bomber", "vanity", "beggar", "matthias", "daughter", "chesed", "nanoka", "mitsuki_nanoka", "long_night_moon", "rasetsu", "agent", "wagerer", "elfrinde", "mercenary", "magician", "heartbreaker", "amanojaku", "schrodinger_cat", "cupid", "pure_lover", "evil_woman", "freeter", "gremlin", "servant", "avenger", "telepathist", "detective_ghost", "lawyer", "persona", "copylist", "reverser"]);
  const LADDER = { chicken: 890, prankster: 880, god: 870, shuffler: 860, watcher: 850, detective: 840, predictor: 830, demon_duke: 820, bounty_hunter: 810, balancer: 800, tanner: 790, love_tanner: 790, executioner: 790, thread_spinner: 780, yokai_tanuki: 760, fox: 760, kogitsune: 760, black_fox: 760, fanatic: 760, blasphemer: 760, assassin: 750, jester_madman: 750 };
  function rank(role, g, id) {
    if (!role) return -9999;
    // 呪われし者は吊られた時点で人狼陣営になるので、その分だけ優先度も人狼陣営（500）として比べる
    // （作者指示 2026-12-12: 呪われし者＆村人は吊られると呪われし者が優先カードへ入れ替わる。
    //   もう片方がそれより高ければ入れ替わらない。判定条件は vote.cursedWolfIds と同じ）
    if (role === "cursed_one" && g && id && (g.executed || []).includes(id)
      && ((g.chainKind || {})[id] === undefined || (g.chainKind || {})[id] === "tomo")
      && !(g.curseKillIds || []).includes(id) && !(ONW.seal && ONW.seal.is(g, id))) return 500;
    if (role === "loser") return -1000;
    if (ADDITIONAL.has(role)) return 1000;
    if (LADDER[role] != null) return LADDER[role];
    const team = ((ONW.ROLE_INFO || {})[role] || {}).team;
    if (team === "wolf") return 500;
    if (team === "third") return 600;
    return 100;
  }

  // スロットごとに分けて持つ記録。MAP_KEYS は { 本人ID: 値 }、LIST_KEYS は [{ by|id: 本人ID, ... }] の形。
  const MAP_KEYS = ["nightSels", "morningAct", "morningDone", "whimsicalSeerFailed", "apprenticeSeerData", "bellNightCount", "donutDelivered", "donutKind", "counselorTarget", "psychologistResult", "renUseCount", "renActionLog", "renUsedOnMoses", "trapMasterTarget", "trapMasterIsMimic", "senseSeerTarget", "senseSeerSeen", "mindWolfTarget", "mindWolfSeen", "agentDayUsed", "hokmaUseCount", "predictorGuesses", "wagererPrediction", "detectiveGuesses", "steveUsed", "steveResult", "knightUsed", "mediumTarget", "mediumResult", "fingerReaderTargets", "fingerReaderResults", "hakamoriPeeks", "luckyResult", "luckyDayGiven", "sheepTarget", "goranshinRandom", "sheepRandom", "hackRole", "hackFrom", "hackChain", "hackDayUsed", "hackPred", "hackIcarus", "hackCut", "hackCutRole", "hackCos", "hackCopy", "hackSub", "hackDepth", "mpSeen", "mpShown", "mpFrozen", "mpAwayTold", "mpPending", "mpFakeSeq", "mpFakeFace", "mpRecord", "mpSuppress", "cosplayDraw", "copylistDraw", "detectiveSuccess", "ghostAsk", "detAsk"];
  const LIST_KEYS = ["sheriffShots", "vanityShots", "blackFoxLog", "exchanges", "fairyBarriers", "goranshins", "thiefSteals", "yomiCuts", "ratHideLog", "sheepLog", "counselorLog", "psychologistLog", "mediumLog", "steveLog", "knightLog", "icarusGrants", "hackDayLog", "donutLog", "magicianStealLog", "mercenaryProtectionLog", "mercenaryLog", "threadEvents", "telepathyLog", "majorResults", "majorFailed", "eraserWolfResults", "eraserWolfFailed", "beggarResults", "trapDayFails", "rabbitDayFails", "keyLog", "keyFails", "sealFails", "hakamoriDayLog"];
  const ownerOf = (e) => (e && (e.by != null ? e.by : e.id));

  const ov = (g, id) => (g && g.chemicalOverlay && g.chemicalOverlay[id]) || null;
  const is = (g, id) => !!ov(g, id);
  const holders = (g) => ((g && g.players) || []).filter((p) => is(g, p.id)).map((p) => p.id);
  const enabled = (g) => !ONW.addons || ONW.addons.roleEnabled(g, ID);
  /** 配役に足す枚数（枠数）。アドオンOFFなら0。デバッグ強制が枠数を超えたらその分も足す */
  function slots(g) {
    if (!g || !enabled(g)) return 0;
    const base = Math.max(0, Math.min(g.chemicalCount || 0, g.villageSize || 0, 10));
    const forced = ONW.debug && ONW.debug.chemicalIds ? ONW.debug.chemicalIds(g).length : 0;
    return Math.max(base, Math.min(forced, g.villageSize || forced));
  }
  const need = (g) => (g.villageSize || 0) + (g.graveCount || 0) + slots(g);

  /** 2枚の役職（優先カード, もう1枚）。ケミカルでなければ [通常の役職] */
  const rolesOf = (g, id, initial) => {
    const main = initial ? (g.initialRoles || {})[id] : (g.currentRoles || {})[id];
    const o = ov(g, id);
    return o ? [main, initial ? o.initial : o.current] : [main];
  };
  const hasRole = (g, id, role, initial) => rolesOf(g, id, initial).includes(role);
  /** スロット指定で役職を読む。slot: "main" | "sub" */
  const roleAt = (g, id, slot, initial) => {
    const o = ov(g, id);
    if (slot === "sub" && o) return initial ? o.initial : o.current;
    return initial ? (g.initialRoles || {})[id] : (g.currentRoles || {})[id];
  };

  // ---- スロットの入れ替え（通常の席 ⇄ もう1枚） ----
  function swapSlots(g, id) {
    const o = ov(g, id);
    if (!o) return;
    const sw = (obj, key, get, set) => { const a = get(); set(obj[key]); obj[key] = a; };
    sw(g.initialRoles, id, () => o.initial, (v) => { o.initial = v; });
    sw(g.currentRoles, id, () => o.current, (v) => { o.current = v; });
    g.transformFrom = g.transformFrom || {};
    sw(g.transformFrom, id, () => o.from, (v) => { o.from = v; });
    if (o.from === undefined) delete o.from;
    if (g.transformFrom[id] === undefined) delete g.transformFrom[id];
    g.roleTrail = g.roleTrail || {};
    sw(g.roleTrail, id, () => o.trail, (v) => { o.trail = v; });
    if (g.cards) {
      const sk = id + "#chemical";
      const a = g.cards.at[id]; g.cards.at[id] = g.cards.at[sk]; g.cards.at[sk] = a;
      const t = g.cards.trail[id]; g.cards.trail[id] = g.cards.trail[sk]; g.cards.trail[sk] = t;
    }
    o.bound = o.bound || {};
    (ONW.ROLE_BOUND_KEYS || []).forEach((key) => {
      const m = (g[key] = g[key] || {}), a = m[id], b = o.bound[key];
      if (b === undefined) delete m[id]; else m[id] = b;
      if (a === undefined) delete o.bound[key]; else o.bound[key] = a;
    });
    o.state = o.state || {};
    MAP_KEYS.forEach((key) => {
      const m = (g[key] = g[key] || {}), a = m[id], b = o.state[key];
      if (b === undefined) delete m[id]; else m[id] = b;
      if (a === undefined) delete o.state[key]; else o.state[key] = a;
    });
    LIST_KEYS.forEach((key) => {
      if (!Array.isArray(g[key])) { const m = (g[key] = g[key] || {}), a = m[id], b = o.state[key]; if (b === undefined) delete m[id]; else m[id] = b; if (a === undefined) delete o.state[key]; else o.state[key] = a; return; }
      const list = g[key];
      const mine = list.filter((e) => ownerOf(e) === id);
      g[key] = list.filter((e) => ownerOf(e) !== id).concat(o.state[key] || []);
      o.state[key] = mine;
    });
  }

  const depth = (g) => (g._chemDepth = g._chemDepth || {});
  /** 優先度の高いカードを通常の席へ寄せる。同優先度は組み合わせごとに1回だけ抽選して固定する */
  function normalize(g, id) {
    const o = ov(g, id);
    if (!o || depth(g)[id]) return;
    const main = (g.currentRoles || {})[id], sub = o.current;
    const rm = rank(main, g, id), rs = rank(sub, g, id);
    if (rs > rm) { swapSlots(g, id); o.tieKey = null; return; }
    if (rm > rs) { o.tieKey = null; return; }
    const key = [main, sub].sort().join("|") + "@" + [ONW.cardAt ? ONW.cardAt(g, id) : id, ONW.cardAt ? ONW.cardAt(g, id + "#chemical") : id + "#chemical"].sort().join("|");
    if (o.tieKey === key) return;
    o.tieKey = key;
    if (Math.random() < 0.5) swapSlots(g, id);
  }
  const normalizeAll = (g) => { if (g && g.chemicalOverlay) holders(g).forEach((id) => normalize(g, id)); };

  /** スロット slot の能力として fn を実行する（sub は通常の席へ入れ替えてから）。終わったら戻して優先度を決め直す。
   *  すでに sub が通常の席へ出ている中（入れ子・withAllSub の中）では入れ替え直さない。
   *  入れ替え直すと優先カードが席へ戻ってしまい、sub の能力として読んだつもりが優先カード側になる
   *  （黒子の狂人＆墓荒らしで墓荒らしの夜UIが開かなかった不具合。作者報告 2026-12-11） */
  function withSlot(g, id, slot, fn) {
    if (!is(g, id) || slot !== "sub") { const r = fn(); normalize(g, id); return r; }
    if (depth(g)[id]) return fn();
    swapSlots(g, id);
    depth(g)[id] = (depth(g)[id] || 0) + 1;
    try { return fn(); } finally {
      depth(g)[id]--;
      swapSlots(g, id);
      normalize(g, id);
    }
  }
  /** 両スロットで fn(slot) を実行する（main → sub の順） */
  const eachSlot = (g, id, fn) => { fn("main"); if (is(g, id)) withSlot(g, id, "sub", () => fn("sub")); };

  /**
   * 全ケミカル保持者の「もう1枚」を一斉に通常の席へ出した盤面で fn を実行する。
   * 待機時間・昼の自動能力のように「盤面全体を見て保持者を列挙する」フックを、
   * 優先カードの盤面と、もう1枚の盤面の2回走らせるための共通経路。
   * 実行中は normalize を止め、終わったら元の席へ戻して優先度を決め直す。
   */
  function withAllSub(g, fn) {
    const ids = holders(g);
    if (!ids.length) return fn();
    ids.forEach((id) => { swapSlots(g, id); depth(g)[id] = (depth(g)[id] || 0) + 1; });
    try { return fn(); } finally {
      ids.forEach((id) => { depth(g)[id]--; swapSlots(g, id); });
      normalizeAll(g);
    }
  }

  /** 2枚それぞれの実効役職（模倣先などを含む。優先カード → もう1枚の順） */
  function effRoles(g, id) {
    const main = ONW.mimic && ONW.mimic.eff ? ONW.mimic.eff(g, id) : (g.currentRoles || {})[id];
    if (!is(g, id)) return [main];
    const sub = withSlot(g, id, "sub", () => (ONW.mimic && ONW.mimic.eff ? ONW.mimic.eff(g, id) : (g.currentRoles || {})[id]));
    return [main, sub];
  }
  /** 配布時点の2枚それぞれの実効役職（模倣先などを含む） */
  function actRoles(g, id) {
    const one = () => (ONW.mimic && ONW.mimic.actRole ? ONW.mimic.actRole(g, id, (g.initialRoles || {})[id]) : (g.initialRoles || {})[id]);
    if (!is(g, id)) return [one()];
    return [one(), withSlot(g, id, "sub", one)];
  }
  const hasEff = (g, id, role) => effRoles(g, id).includes(role);
  const holdersEff = (g, role) => ((g && g.players) || []).filter((p) => hasEff(g, p.id, role)).map((p) => p.id);
  /** どちらかのカードがその陣営か（王国滅亡の死亡判定など、2枚分を認める判定用） */
  const hasTeam = (g, id, team) => effRoles(g, id).some((r) => r && ONW.ROLE_INFO[r] && ONW.ROLE_INFO[r].team === team);
  /** 優先カードの役職（withSlot/withAllSub でもう1枚を通常の席へ出している間も、元の優先カードを返す） */
  const priorityRole = (g, id) => { const o = ov(g, id); if (!o) return (g.currentRoles || {})[id]; return depth(g)[id] ? o.current : (g.currentRoles || {})[id]; };
  /** 優先カードの陣営（女王・狂った女王の見え方など、優先カードで決まる判定用。作者決定 2026-12-11） */
  const priorityTeam = (g, id) => { const r = priorityRole(g, id); return r && ONW.ROLE_INFO[r] ? ONW.ROLE_INFO[r].team : null; };
  // 予想・推理の選択をしないと勝てない役職（作者仕様 2026-12-13）: ケミカルで優先度が低い側にある場合は
  // 予想タイム自体が無い（昼の予想画面・投票後の推理・めくれたときの指名を出さない。同じ役職2枚でも1回分だけ）。
  const GUESS_ROLES = new Set(["detective", "detective_ghost", "assassin", "bounty_hunter", "predictor", "wagerer"]);
  const guessActive = (g, id, role) => {
    if (!GUESS_ROLES.has(role) || !is(g, id)) return true;
    if (depth(g)[id]) return false;   // もう1枚（優先度が低い側）を通常の席へ出している間
    return effRoles(g, id)[0] === role || (g.currentRoles || {})[id] === role;
  };
  /** 他者から「見える役職」: ケミカル持ちは優先カードだけ（作者決定 2026-12-11。気まぐれな占い師の2枚表示だけ例外）。initial=true なら優先カードの初期役職 */
  const visibleRole = (g, id, initial) => { const o = ov(g, id); if (!o) return initial ? (g.initialRoles || {})[id] : (g.currentRoles || {})[id]; return depth(g)[id] ? (initial ? o.initial : o.current) : (initial ? (g.initialRoles || {})[id] : (g.currentRoles || {})[id]); };
  /** もう1枚側を通常の席へ出している最中か（withSlot / withAllSub の中） */
  const inSubSlot = (g, id) => !!depth(g)[id];
  /** 優先カードを通常の席へ出した状態で fn を実行する（仮面・模倣先など席の状態も優先カード分で見るため） */
  function withVisible(g, id, fn) {
    if (!is(g, id) || !depth(g)[id]) return fn();
    swapSlots(g, id); depth(g)[id]--;
    try { return fn(); } finally { depth(g)[id]++; swapSlots(g, id); }
  }

  /** 投票・結果発表の前に、もう1枚側の記録（票の効果・結果ログ）を通しの記録へ合流させる */
  function materialize(g) {
    holders(g).forEach((id) => {
      const o = ov(g, id);
      if (!o || !o.state) return;
      LIST_KEYS.forEach((key) => {
        const mine = o.state[key] || [];
        if (mine.length) { g[key] = (g[key] || []).concat(mine); o.state[key] = []; }
      });
    });
  }

  // ---- 付与（配布直後。余分に配った札は墓地の末尾に置かれている） ----
  function assign(g, forced) {
    g.chemicalOverlay = {};
    g.chemicalMissing = [];   // ケミカルが欠けて実盤面から消えた札 { role: 変化後, from: 変化前|null }。変化公開・公開情報には残す（作者決定 2026-12-11）
    if (!enabled(g)) return;
    const n = slots(g);
    if (!n) return;
    const extra = Math.max(0, (g.center || []).length - (g.graveCount || 0));
    const want = Math.min(n, extra, g.players.length);
    if (!want) return;
    const amn = (id) => ONW.amnesia && ONW.amnesia.is(g, id);
    const eligibleSub = (role) => !ONW.amnesia || ONW.amnesia.eligible(role);
    // 墓地の i 番目の札を取り除き、変化前の記録（centerTransformFrom）を詰め直す
    const removeCenter = (i) => {
      const role = g.center.splice(i, 1)[0];
      const from = (g.centerTransformFrom || {})[i];
      const ctf = {};
      Object.keys(g.centerTransformFrom || {}).forEach((k) => { const kk = +k; if (kk < i) ctf[kk] = g.centerTransformFrom[k]; else if (kk > i) ctf[kk - 1] = g.centerTransformFrom[k]; });
      g.centerTransformFrom = ctf;
      return { role, from };
    };
    const takeSub = (id) => {
      // デバッグで「もう1枚」を固定している人: その役職をそのまま2枚目にする（固定役と同じく絶対）。
      // 変化役（光の使徒・闇の化身・銀色の影）を固定したら、その場で変化させて「変化後」の2枚目にする
      // （変化後の固定があればそれ、無ければ候補からランダム）。光＆闇・闇＆銀でも両方変化する。
      const fixedSub = ONW.debug && ONW.debug.chemicalSubRole ? ONW.debug.chemicalSubRole(g, id) : null;
      if (fixedSub) {
        const idxs = g.center.map((r, i) => i).sort((a, b) => b - a);
        if (!(ONW.TRANSFORM_GROUPS || {})[fixedSub]) {
          const hit = idxs.find((k) => g.center[k] === fixedSub);
          if (hit != null) { const { role, from } = removeCenter(hit); return { initial: role, current: role, from, trail: [], bound: {}, state: {}, tieKey: null }; }
        }
        // 山札に無い（変化役を含む）: 余分な札を1枚外して、固定した役職を2枚目として置く（枚数は変えない）
        const dbgRoles = (g.debugOn && g.dbg && g.dbg.roles) || {};
        const drop = idxs.find((k) => !dbgRoles["center:" + k]);
        if (drop == null) return null;
        removeCenter(drop);
        if ((ONW.TRANSFORM_GROUPS || {})[fixedSub]) {
          const forcedTf = ONW.debug.chemicalSubTf ? ONW.debug.chemicalSubTf(g, id) : null;
          const pool = ONW.roles && ONW.roles.enabledTargets ? ONW.roles.enabledTargets(g, fixedSub) : ((ONW.TRANSFORM_GROUPS || {})[fixedSub] || []);
          const after = forcedTf || (pool.length && ONW.roles.pickTf ? ONW.roles.pickTf(g, fixedSub, pool) : pool.length ? pool[Math.floor(Math.random() * pool.length)] : fixedSub);
          return { initial: after, current: after, from: fixedSub, trail: [], bound: {}, state: {}, tieKey: null };
        }
        return { initial: fixedSub, current: fixedSub, from: undefined, trail: [], bound: {}, state: {}, tieKey: null };
      }
      // 墓地の末尾（余分に配った札）から先に取る。記憶喪失と重なる人は、記憶喪失にならない役職を含まない札だけ取る
      const idxs = g.center.map((r, i) => i).sort((a, b) => b - a);
      let i = idxs.find((k) => !amn(id) || eligibleSub(g.center[k]));
      if (i == null) return null;
      const { role, from } = removeCenter(i);
      return { initial: role, current: role, from, trail: [], bound: {}, state: {}, tieKey: null };
    };
    // ケミカルが欠けた枠の分、墓地からランダムな役職1枚が欠ける（作者決定 2026-12-11）。
    // 実盤面（墓地）からは消えて墓地枚数は設定どおりに戻るが、変化公開・ガイド枚数・
    // CO候補・CPUの公開知識では「いる」扱いのままにする（selectedRoles / deckCnt は減らさない。
    // 欠けた札は g.chemicalMissing に残し、net.js が変化公開とCO候補へ足す）。
    // 結果の「欠け」表示（g.missingRoles）は従来どおり。
    // デバッグで固定した墓地の札は欠けない。全部固定なら欠けさせない（墓地が増える）。
    const dropRandom = () => {
      const dbgRoles = (g.debugOn && g.dbg && g.dbg.roles) || {};
      const cand = g.center.map((r, i) => i).filter((i) => !dbgRoles["center:" + i]);
      if (!cand.length) return;
      const { role, from } = removeCenter(cand[Math.floor(Math.random() * cand.length)]);
      (g.missingRoles = g.missingRoles || []).push(role);
      (g.chemicalMissing = g.chemicalMissing || []).push({ role, from: from || null });
    };
    const attach = (id) => {
      if (is(g, id)) return false;
      const o = takeSub(id);
      if (!o) return false;
      g.chemicalOverlay[id] = o;
      // 2枚目が従者・処刑人なら、ご主人・ターゲットをその場で決める（配布時の assignServants と同じ作法）
      const others = g.players.map((p) => p.id).filter((x) => x !== id);
      if (o.current === "servant" && others.length) o.bound.servantMasters = others[Math.floor(Math.random() * others.length)];
      if (o.current === "executioner" && others.length) o.bound.execTargets = others[Math.floor(Math.random() * others.length)];
      normalize(g, id);
      return true;
    };
    let used = 0;
    (forced || []).forEach((id) => { if (used < want && g.players.some((p) => p.id === id) && attach(id)) used++; });
    const pool = ONW.utils.shuffle(g.players.map((p) => p.id).filter((id) => !is(g, id)));
    for (let i = 0; used < want && i < pool.length; i++, used++) {
      const chance = ONW.assign ? ONW.assign.dupChance(g, ID, used) : 100;
      if (Math.random() * 100 < chance) attach(pool[i]);   // 外れた枠は繰り上がらない
    }
    // 付かなかった枠（抽選外れ・付けられなかった分）の数だけ、ランダムな役職が欠ける
    for (let k = holders(g).length; k < want; k++) dropRandom();
    // 記憶喪失が知る2人の役職も、ケミカル付与後にそろえる（記憶喪失の割当が先のため）。
    // ケミカル保持者は2役とも見える（もう1人は見えない。作者訂正 2026-12-13）ので roles に2枚分を持つ
    Object.values(g.amnesiaInfo || {}).forEach((list) => (list || []).forEach((k) => { if (k && k.id) { k.role = visibleRole(g, k.id, true); k.roles = is(g, k.id) ? displayChem(g, k.id, true, rolesOf(g, k.id, true).map((role) => ({ role }))).map((c) => c.role) : [k.role]; } }));
  }

  /** 配布後に決まる割り当て（模倣先・仮面・思い込み・ラッキーブロック抽選）を2枚目にも行う */
  function assignSubDerived(g) {
    holders(g).forEach((id) => {
      withSlot(g, id, "sub", () => {
        const r = (g.initialRoles || {})[id];
        if (ONW.mimic && ONW.mimic.isBorrow && ONW.mimic.isBorrow(r) && !(g.mimicRole || {})[id]) ONW.mimic.choose(g, id);
        if (r === "clone" && ONW.clone) ONW.clone.ensure(g, id);
        if (r === "persona" && ONW.persona) ONW.persona.ensure(g, id);
        if (r === "lucky_block" && ONW.luckyBlock && ONW.luckyBlock.ensure) ONW.luckyBlock.ensure(g, id);
      });
    });
  }

  /** 占い結果に出る役職（優先カード）。initial=true なら優先カードの初期役職 */
  function seerPick(g, id, initial) { return visibleRole(g, id, initial); }
  /** 占われたときの見え方（通常の占い師用）。優先カードの見え方で返す */
  function seerSeen(g, id, initial) {
    if (!is(g, id)) return null;
    return withVisible(g, id, () => ONW.mimic.seerSeen(g, visibleRole(g, id, initial), id, true));
  }

  /**
   * 本人に優先カードが分かってよいか（作者指示 2026-12-12）。
   * 自認できる組み合わせでも、本人向け表示では常に出さない。
   * 内部の優先入れ替え（normalize）は従来どおり常に即座に行う。
   */
  function priKnown() { return false; }
  /**
   * 本人へ見せる2枚の表示用整形。各要素に priKnown:false を付け、常に
   * 優先順ではなく役職の並び順（ROLE_ORDER）に並べ替えて、並びからも優先が漏れないようにする。
   * slot は能力選択のためにそのまま残す（画面には出さない）。
   */
  function displayChem(g, id, initial, entries) {
    const out = (entries || []).map((c) => ({ ...c, priKnown: false }));
    if (out.length < 2) return out;
    const order = new Map((ONW.ROLE_ORDER || []).map((r, i) => [r, i]));
    return out.sort((a, b) => ((order.get(a.role) ?? 9999) - (order.get(b.role) ?? 9999)) || String(a.role).localeCompare(String(b.role)));
  }

  const missing = (g) => (g && g.chemicalMissing) || [];
  /** ケミカルの2枚表記（作者指示 2026-12-13: (+ケ) は変化役ペア「光＆闇(+ケ)」のほうだけ。変化後は (+ケミカル)。括弧は半角） */
  const SHORT = { light_apostle: "光", dark_avatar: "闇", silver_shadow: "銀" };
  const shortName = (role) => SHORT[role] || (ONW.ROLE_INFO[role] ? ONW.ROLE_INFO[role].name : role);
  const shortOfName = (name) => ({ "光の使徒": "光", "闇の化身": "闇", "銀色の影": "銀" })[name] || name;
  const tagForRoles = (roles) => (roles || []).some((r) => SHORT[r]) ? "(+ケ)" : "(+ケミカル)";
  const pairLabel = (roles) => roles.map(shortName).join("＆") + tagForRoles(roles);
  /** 相方・知識の文でケミカル保持者の名前に付ける印（作者指摘 2026-12-11: 相方表示に印が付いていなかった） */
  const tagName = (g, id, name) => (is(g, id) ? `${name}(+ケミカル)` : name);
  ONW.chemical = { ID, rank, ADDITIONAL, LADDER, is, holders, enabled, slots, need, rolesOf, hasRole, roleAt, swapSlots, normalize, normalizeAll, withSlot, eachSlot, withAllSub, effRoles, actRoles, hasEff, holdersEff, hasTeam, priorityRole, priorityTeam, GUESS_ROLES, guessActive, visibleRole, withVisible, inSubSlot, materialize, assign, assignSubDerived, seerPick, seerSeen, ov, missing, tagName, shortName, shortOfName, pairLabel, tagForRoles, priKnown, displayChem };
})(window.ONW);
