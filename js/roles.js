/**
 * roles.js
 * ------------------------------------------------------------
 * 役職の配布や参照に関するロジック。
 * 「箱」段階なので、各役職固有の能力そのもの（占う・交換するetc.）は
 * night.js 側の TODO として空けてあり、ここでは配役の骨組みだけを作る。
 * ------------------------------------------------------------
 */
window.ONW = window.ONW || {};

(function (ONW) {

  const roles = {};

  /** role のカードから表示情報を引く */
  roles.getInfo = function getInfo(role) {
    return ONW.ROLE_INFO[role] || { name: role, team: ONW.TEAM.VILLAGE, wakeOrder: null, desc: "" };
  };

  /** 選択された役職構成が人数(プレイヤー+墓地3枚)と一致しているか検証 */
  roles.validateSetup = function validateSetup(game) {
    const needed = game.playerCount + 3;
    if (game.selectedRoles.length !== needed) {
      return { ok: false, message: `役職の枚数(${game.selectedRoles.length})が人数+3(${needed})と一致していません。` };
    }
    return { ok: true };
  };

  /**
   * 役職カードをシャッフルして配る。
   * プレイヤーに1枚ずつ、残り3枚を墓地に置く。
   */
  roles.dealRoles = function dealRoles(game) {
    const deck = ONW.utils.shuffle([...game.selectedRoles]);
    ONW.roles.dropCoexistingPriest(deck);   // 神官と狂った神官が一緒に配役に入ったら、片方だけにする（マイクラ版 buildRolePool）
    if (ONW.debug) ONW.debug.applyLocks(game, deck);   // デバッグ: 固定役を反映

    game.initialRoles = {};
    game.currentRoles = {};

    game.players.forEach((player, i) => {
      const role = deck[i];
      game.initialRoles[player.id] = role;
      game.currentRoles[player.id] = role;
    });

    game.center = deck.slice(game.players.length);
    ONW.roles.applyTransforms(game);
    ONW.roles.ensurePriestTypesDoNotCoexist(game);   // 光の使徒・闇の化身の変化で、神官と狂った神官が両方出たときも、片方だけにする（マイクラ版 ensurePriestTypesDoNotCoexist）
    ONW.roles.avoidCpuDictator(game);   // 独裁者(昼能力)を CPU が引いたら、人間と入れ替える（マイクラ版 avoidUnfixedCpuDayRoles）
    ONW.roles.assignServants(game);   // 変化のあとに、従者のご主人を決める
    ONW.roles.assignExecutioners(game);   // 処刑人のターゲットを決める
  };

  /**
   * 神官と狂った神官は、同じ試合に一緒に出ない（マイクラ版 buildRolePool / ensurePriestTypesDoNotCoexist）。
   * 両方あるときは、どちらか1種類（50%ずつ）をまるごと、神官なら村人・狂った神官なら狂人に置き換える。
   *   dropCoexistingPriest: 配る前の山札（deck）で。 ensurePriestTypesDoNotCoexist: 変化のあとの盤面（プレイヤー＋墓地）で。
   *   デバッグで固定した席は動かさない（役職を指定してデバッグしているときに勝手に変わらないように）。変化前の記録 transformFrom はそのまま残る。
   */
  roles.dropCoexistingPriest = function dropCoexistingPriest(deck) {
    if (!deck.includes("priest") || !deck.includes("mad_priest")) return null;
    const removed = Math.random() < 0.5 ? "priest" : "mad_priest", rep = removed === "priest" ? "villager" : "madman";
    for (let i = 0; i < deck.length; i++) if (deck[i] === removed) deck[i] = rep;
    return removed;
  };
  roles.ensurePriestTypesDoNotCoexist = function ensurePriestTypesDoNotCoexist(game) {
    const all = [...Object.values(game.initialRoles || {}), ...(game.center || [])];
    if (!all.includes("priest") || !all.includes("mad_priest")) return null;
    const dbg = game.debugOn && game.dbg ? game.dbg : null, fixed = (id) => !!(dbg && (dbg.roles || {})[id]);
    const removed = Math.random() < 0.5 ? "priest" : "mad_priest", rep = removed === "priest" ? "villager" : "madman";
    game.players.forEach((p) => { if (game.initialRoles[p.id] === removed && !fixed(p.id)) { game.initialRoles[p.id] = rep; game.currentRoles[p.id] = rep; } });
    game.center = (game.center || []).map((r) => (r === removed ? rep : r));
    return removed;
  };

  /**
   * CPU は昼能力（独裁者・交換者・狂った交換者・盗賊・妖精さん）を自分では使わないので、固定していない CPU がこれらを引いたら、人間の参加者と役職を入れ替える（マイクラ版 avoidUnfixedCpuDayRoles と同じ）。
   * 「固定している」= デバッグの固定役で指定した席。昼能力はデバッグの「昼能力」タブで、リアルタイムに発動する（ONW.net.debugDayAbility。事前の対象指定は廃止）。
   * 光の使徒などの変化で昼能力の役職になった CPU も同じ（変化前の記録 transformFrom は人間のほうへ付け替える）。人間が1人もいない（全員 CPU）ときは入れ替えない。
   * 入れ替え先の人間は、独裁者・交換者・狂った交換者・盗賊・妖精さんを持っていない人から選ぶ（昼能力の役職を別の CPU へ移さないため）。
   */
  roles.avoidCpuDictator = function avoidCpuDictator(game) {
    const DAY = [[ONW.ROLE.YOMI], [ONW.ROLE.DICTATOR], [ONW.ROLE.EXCHANGER], [ONW.ROLE.MAD_EXCHANGER], [ONW.ROLE.THIEF], [ONW.ROLE.FAIRY], [ONW.ROLE.GORANSHIN], [ONW.ROLE.ICARUS]];   // CPU が自分では使わない昼能力の役職（妖精さんも。マイクラ版 hasDayActionRole / avoidUnfixedCpuDayRoles に入っている）
    const dbg = game.debugOn && game.dbg ? game.dbg : null;
    const fixed = (id) => !!(dbg && (dbg.roles || {})[id]);
    const isDay = (id) => DAY.some(([r]) => game.initialRoles[id] === r);
    const humans = () => game.players.filter((p) => !p.isCpu && !isDay(p.id) && !fixed(p.id)).map((p) => p.id);
    DAY.forEach(([role]) => {
      game.players.filter((p) => p.isCpu && game.initialRoles[p.id] === role && !fixed(p.id)).forEach((p) => {
        const c = humans();
        if (!c.length) return;
        const h = ONW.utils.randomChoice(c);
        [game.initialRoles[p.id], game.initialRoles[h]] = [game.initialRoles[h], game.initialRoles[p.id]];
        [game.currentRoles[p.id], game.currentRoles[h]] = [game.currentRoles[h], game.currentRoles[p.id]];
        const a = game.transformFrom[p.id], b = game.transformFrom[h];
        if (b === undefined) delete game.transformFrom[p.id]; else game.transformFrom[p.id] = b;
        if (a === undefined) delete game.transformFrom[h]; else game.transformFrom[h] = a;
      });
    });
  };

  /**
   * 従者のご主人を決める（本家 assignServants と同じ）。配布(変化のあと)の時点で従者を持っている人それぞれに、
   * 自分以外の参加者（CPU含む・他の従者でもよい）からランダムで1人。墓地にある従者にはご主人はいない
   * （あとで墓荒らしが引いたときに、引いた人に新しいご主人が決まる = ONW.fixServants）。
   * ご主人は「役職の持ち主」に記録する(g.servantMasters[持ち主ID] = ご主人のID)。state.js の【必読】メモのとおり、カードが動けばご主人もついていく。
   */
  roles.assignServants = function assignServants(game) {
    game.servantMasters = {};
    game.servantNotified = {};   // 従者通知(ご主人へ「あなたの従者がいるようです。」)を出したか。従者のカードについていく
    const ids = game.players.map((p) => p.id);
    ids.filter((id) => game.initialRoles[id] === ONW.ROLE.SERVANT).forEach((id) => {
      const c = ids.filter((x) => x !== id);
      const forced = ONW.debug && ONW.debug.servantMaster ? ONW.debug.servantMaster(game, id) : null;   // デバッグ: ご主人の指定
      if (forced && c.includes(forced)) game.servantMasters[id] = forced;
      else if (c.length) game.servantMasters[id] = ONW.utils.randomChoice(c);
    });
  };

  /** 処刑人のターゲットを決める: 配布(変化のあと)の時点で処刑人を持っている人それぞれに、自分以外の参加者（CPU含む）からランダムで1人。ターゲットは役職の持ち主に記録され、カードについて動く */
  roles.assignExecutioners = function assignExecutioners(game) {
    game.execTargets = {};
    const ids = game.players.map((p) => p.id);
    ids.filter((id) => game.initialRoles[id] === ONW.ROLE.EXECUTIONER).forEach((id) => {
      const c = ids.filter((x) => x !== id);
      const forced = ONW.debug && ONW.debug.randTarget ? ONW.debug.randTarget(game, "exec", id) : null;   // デバッグ: ターゲットの指定
      if (forced && c.includes(forced)) game.execTargets[id] = forced;
      else if (c.length) game.execTargets[id] = ONW.utils.randomChoice(c);
    });
  };

  /**
   * 変化役（光の使徒・闇の化身・銀色の影）は試合開始時に、同じ陣営の役職へランダムに変化する。
   * プレイヤーの手札も墓地の札も変化する。変化前は transformFrom / centerTransformFrom に残す。
   */
  /**
   * 変化先の確率調整（光の使徒・闇の化身・銀色の影だけ。2026-12-25作者指示で方式変更）:
   * 調整値 0〜10（既定8）。調整値×10%（既定80%、最大100%）の「当選確率」を候補ごとに持つ。
   * 抽選は、まず候補ごとに各自の確率で当選判定し、当選した候補のうち確率が一番高いものの中から1つ選ぶ。
   * 既定80%の候補がいても、100%が複数あれば必ずその中の1つが出る。全部外れたときは候補から完全ランダム。
   * 旧方式（-9〜+9の重み倍率。既定0、+側は出やすく-側は出にくい）の保存値は、そのまま%に読み替えると
   * +2（出やすくした）が20%・-3が0%と逆向きになってしまうため、保存データ側で一度だけ
   * 既定80%を中心に読み替える（sanitizeTfWeights の legacy。+1→90%、+2以上→100%、-1→70%…-8以下→0%、0→既定）。
   * 読み替え済みかどうかは保存データの tfwv:2 で区別し、二重に読み替えない（作者報告 2026-12-27）。未設定は既定の80%。
   * 2026-12-27作者指示で旧方式も残し、新方式（%）／旧方式（重み）を試合ごとに切り替えられる。
   * 設定値は方式ごとに別々に持ち、切り替えても互いの調整は消えない。出なくなるのは有無設定のOFFだけ。
   */
  roles.TF_WEIGHT_BASES = ["light_apostle", "dark_avatar", "silver_shadow"];
  roles.TF_DEFAULT_ADJ = 8;   // 既定80%
  roles.tfAdj = function tfAdj(game, base, target) {
    const v = game && game.transformWeights ? game.transformWeights[`${base}:${target}`] : undefined;
    return Number.isFinite(v) ? Math.max(0, Math.min(10, Math.trunc(v))) : roles.TF_DEFAULT_ADJ;
  };
  /** その候補の当選確率（0〜1）。調整値×10% */
  roles.tfChance = (game, base, target) => roles.tfAdj(game, base, target) / 10;
  /** 変化率の方式: "new"=%方式（既定） / "old"=旧方式（-9〜+9の重み） */
  roles.tfMode = (game) => game && game.transformWeightMode === "old" ? "old" : "new";
  /** 旧方式の調整値（-9〜+9、既定0） */
  roles.tfOldAdj = function tfOldAdj(game, base, target) {
    const v = game && game.transformWeightsOld ? game.transformWeightsOld[`${base}:${target}`] : undefined;
    return Number.isFinite(v) ? Math.max(-9, Math.min(9, Math.trunc(v))) : 0;
  };
  /** 旧方式の重み倍率: +1で2倍、+9で10倍、-1で1/2、-9で1/10 */
  roles.tfOldWeight = (adj) => adj >= 0 ? adj + 1 : 1 / (1 - adj);
  /** 旧方式で、その候補がON候補全体の中で占める割合（0〜1）。表示用の実際の抽選確率 */
  roles.tfOldShare = function tfOldShare(game, base, target) {
    if ((game.transformOff || []).includes(`${base}:${target}`)) return 0;
    const list = roles.enabledTargets(game, base);
    const total = list.reduce((n, t) => n + roles.tfOldWeight(roles.tfOldAdj(game, base, t)), 0);
    return total > 0 && list.includes(target) ? roles.tfOldWeight(roles.tfOldAdj(game, base, target)) / total : 0;
  };
  /**
   * 変化候補ごとの最大人数（光の使徒・闇の化身・銀色の影だけ。2026-12-25作者指示）:
   * 候補の役職ごとに x1〜x10・x∞（上限なし）の上限を持てる。既定は x1（1人まで）。
   * 例外は名探偵・双子・共有者で、既定は x2（2人まで。作者指示 2026-12-25）。保存値は差分だけ持ち、0 は「明示した上限なし」を表す。
   * 数え方は盤面全体（配役に最初からいる枚数＋変化で出た枚数）。上限に達した候補は抽選から外れる。
   * 全部の候補が上限に達していたら、上限を無視して従来どおり引く（変化しないままにはしない）。
   * シナジーの置き換えは従来どおり優先で、上限を超えることがある。
   * デバッグで指定した席（固定役が変化役の席・変化後まで指定した席）は上限を無視する（作者指示 2026-12-27）。
   */
  roles.TF_MAX_STEPS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, Infinity];
  roles.TF_MAX_TWO = ["detective", "twins", "mason"];   // 既定が x2 の候補（名探偵・双子・共有者）
  roles.tfDefaultMax = (target) => roles.TF_MAX_TWO.includes(target) ? 2 : 1;
  roles.tfMax = function tfMax(game, base, target) {
    const v = game && game.transformMax ? game.transformMax[`${base}:${target}`] : undefined;
    if (v === 0) return Infinity;   // 明示した上限なし
    return Number.isFinite(v) ? Math.max(1, Math.min(10, Math.trunc(v))) : roles.tfDefaultMax(target);
  };
  /** 保存・ルールコード・通信から来た最大人数を安全な形にする（上限なしは持たない） */
  roles.sanitizeTfMax = function sanitizeTfMax(raw) {
    const out = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    for (const [k, v] of Object.entries(raw)) {
      const i = typeof k === "string" ? k.indexOf(":") : -1;
      if (i < 0 || !Number.isFinite(v)) continue;
      const base = k.slice(0, i), target = k.slice(i + 1);
      if (!roles.TF_WEIGHT_BASES.includes(base) || !(ONW.TRANSFORM_GROUPS[base] || []).includes(target)) continue;
      const mx = v === 0 ? Infinity : Math.max(1, Math.min(10, Math.trunc(v)));
      if (mx !== roles.tfDefaultMax(target)) out[k] = mx === Infinity ? 0 : mx;   // 既定と同じ値は持たない。明示した上限なしは0
    }
    return out;
  };
  /**
   * 保存・ルールコード・通信から来た調整値を安全な形にする（対象は光・闇・銀だけ。既定の8は持たず、0%は明示して持つ）。
   * legacy=true は旧方式（-9〜+9の重み、既定0）の保存値で、既定80%を中心に読み替える（+1→90%、-1→70%）。
   * 旧方式かどうかは呼び出し側が保存データの tfwv で判定する（通信・メモリ上の値は常に新方式）。
   */
  roles.sanitizeTfWeights = function sanitizeTfWeights(raw, legacy) {
    const out = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    for (const [k, v] of Object.entries(raw)) {
      const i = typeof k === "string" ? k.indexOf(":") : -1;
      if (i < 0 || !Number.isFinite(v)) continue;
      const base = k.slice(0, i), target = k.slice(i + 1);
      if (!roles.TF_WEIGHT_BASES.includes(base) || !(ONW.TRANSFORM_GROUPS[base] || []).includes(target)) continue;
      const adj = legacy
        ? Math.max(0, Math.min(10, roles.TF_DEFAULT_ADJ + Math.trunc(v)))
        : Math.max(0, Math.min(10, Math.trunc(v)));
      if (adj !== roles.TF_DEFAULT_ADJ) out[k] = adj;
    }
    return out;
  };
  /** 旧方式（-9〜+9、既定0）の調整値を安全な形にする。既定の0は持たない */
  roles.sanitizeTfWeightsOld = function sanitizeTfWeightsOld(raw) {
    const out = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    for (const [k, v] of Object.entries(raw)) {
      const i = typeof k === "string" ? k.indexOf(":") : -1;
      if (i < 0 || !Number.isFinite(v)) continue;
      const base = k.slice(0, i), target = k.slice(i + 1);
      if (!roles.TF_WEIGHT_BASES.includes(base) || !(ONW.TRANSFORM_GROUPS[base] || []).includes(target)) continue;
      const adj = Math.max(-9, Math.min(9, Math.trunc(v)));
      if (adj !== 0) out[k] = adj;
    }
    return out;
  };
  /** 新方式の保存値から、旧方式の初期値を寄せる（80%→0、100%→+2、0%→-8）。方式ごとの保存が無い旧データの移行用 */
  roles.tfOldFromNew = function tfOldFromNew(raw) {
    const out = {};
    for (const [k, v] of Object.entries(roles.sanitizeTfWeights(raw))) {
      const adj = Math.max(-9, Math.min(9, v - roles.TF_DEFAULT_ADJ));
      if (adj !== 0) out[k] = adj;
    }
    return out;
  };
  /**
   * 候補 list から1つ引く（引けるものが無ければ null）。
   * 候補ごとに当選確率（調整値×10%）で判定し、当選した候補のうち確率が一番高いものの中からランダムに1つ。
   * 誰も当選しなければ list から完全ランダム。
   */
  roles.pickTf = function pickTf(game, base, list) {
    const opts = (list || []).filter(Boolean);
    if (!opts.length) return null;
    if (roles.tfMode(game) === "old") {
      // 旧方式: 調整値の重み倍率で重み付き抽選（+1で2倍、-1で半分）
      let roll = Math.random() * opts.reduce((n, t) => n + roles.tfOldWeight(roles.tfOldAdj(game, base, t)), 0);
      for (const t of opts) { roll -= roles.tfOldWeight(roles.tfOldAdj(game, base, t)); if (roll < 0) return t; }
      return opts[opts.length - 1];
    }
    const winners = opts.filter((t) => Math.random() < roles.tfChance(game, base, t));
    const top = winners.length ? Math.max(...winners.map((t) => roles.tfAdj(game, base, t))) : -1;
    const pool = winners.length ? winners.filter((t) => roles.tfAdj(game, base, t) === top) : opts;
    return pool[Math.floor(Math.random() * pool.length)];
  };
  /** 変化先の有無設定(OFFのものを除いた変化先)。全部OFFなら空 = 変化しない。OFFのベータ役職（アドオン設定）も変化先にならない */
  roles.enabledTargets = function enabledTargets(game, base) {
    const off = game.transformOff || [];
    return (ONW.TRANSFORM_GROUPS[base] || []).filter((t) => !off.includes(`${base}:${t}`) && (!ONW.addons || ONW.addons.roleEnabled(game, t)));
  };

  // ---- 前の試合の変化先を避ける（連戦で同じ役職が続かないように）----
  // 直近 TF_HIST_GAMES 試合ぶんの「変化して出た役職」を覚えておき、次の試合の変化先では、たまにだけ(TF_REPEAT_RATE)被りを許して、あとは避ける。
  // 覚える場所: このブラウザ(ホスト)の localStorage と、画面を開いている間のメモリ。ルームを作り直しても、同じブラウザなら続く。
  const TF_HIST_GAMES = 4, TF_REPEAT_RATE = 0.2, TF_HIST_KEY = "onw.tfhist.v1";
  roles.tfHistory = null;   // [[役職ID, ...], ...] 古い順。最後が直前の試合
  roles.loadTfHistory = function () {
    if (roles.tfHistory) return roles.tfHistory;
    let a = null;
    try { a = JSON.parse(localStorage.getItem(TF_HIST_KEY)); } catch (e) { a = null; }
    roles.tfHistory = (Array.isArray(a) ? a : []).filter(Array.isArray).map((x) => x.filter((r) => typeof r === "string")).slice(-TF_HIST_GAMES);
    return roles.tfHistory;
  };
  /** 試合の変化結果を記録する（変化して出た役職だけ。シナジーで置き換わったあとの最終の役職） */
  roles.recordTfHistory = function (game) {
    const out = [];
    game.players.forEach((p) => { if (game.transformFrom && game.transformFrom[p.id]) out.push(game.initialRoles[p.id]); });
    (game.center || []).forEach((r, i) => { if (game.centerTransformFrom && game.centerTransformFrom[i]) out.push(r); });
    const h = roles.loadTfHistory(); h.push(out); while (h.length > TF_HIST_GAMES) h.shift();
    try { localStorage.setItem(TF_HIST_KEY, JSON.stringify(h)); } catch (e) { /* 保存できなくてもメモリには残る */ }
  };

  roles.applyTransforms = function applyTransforms(game) {
    const G = ONW.TRANSFORM_GROUPS;
    const pool = (b) => ONW.roles.enabledTargets(game, b);
    game.transformFrom = {}; game.centerTransformFrom = {};
    const lockedKeys = new Set();   // デバッグで変化先を指定した枠はシナジーで動かさない
    // 人狼陣営(闇の化身)・第三陣営(銀色の影)の変化先は、盤面にすでにある役職と被らないように選ぶ。被るのはたまにだけ(DUP_RATE)。
    // 変化役でないカードは先に数えておく（配役に人狼がいるのに闇の化身も人狼に…を減らす）
    const DUP_RATE = 0.3;
    const VILLAGE_DUP_RATE = 0.15;   // 光の使徒の変化先が、盤面にすでに多い役職と被るのを許す確率
    const used = {};
    const mark = (r) => { used[r] = (used[r] || 0) + 1; };
    const recent = new Set(roles.loadTfHistory().flat());   // 直近の試合で変化して出た役職
    game.players.forEach((p) => { const r = game.initialRoles[p.id]; if (!G[r]) mark(r); });
    game.center.forEach((r) => { if (!G[r]) mark(r); });
    // デバッグでその席に変化役を指定しているか（変化後まで指定した席は forced 側で上限を無視する）
    const debugFixed = (key, before) => !!(game.debugOn && game.dbg && (game.dbg.roles || {})[key] === before);
    const pickTarget = (base, ignoreMax) => {
      const all = pool(base);
      let list = all;
      if (base === ONW.ROLE.DARK_AVATAR || base === ONW.ROLE.SILVER_SHADOW) {
        const fresh = all.filter((t) => !used[t]);
        if (fresh.length && Math.random() >= DUP_RATE) list = fresh;
      }
      if (base === ONW.ROLE.LIGHT_APOSTLE) {
        // 村人陣営（光の使徒）: 同じ役職ばかりに偏らないよう、盤面での枚数がいちばん少ない役職から選ぶ（たまにだけ被りを許す）。
        // ここで選んだあとに闇鍋シナジーが走るので、狼夢人の人狼・共有者2枚などの必要役職は、これまで通り別途足される
        const min = Math.min(...all.map((t) => used[t] || 0));
        const least = all.filter((t) => (used[t] || 0) === min);
        if (least.length && Math.random() >= VILLAGE_DUP_RATE) list = least;
      }
      if (recent.size && Math.random() >= TF_REPEAT_RATE) {   // 直近の試合の変化先は避ける（たまにだけ被りを許す）。避けると候補が無くなるときは避けない
        const fresh2 = list.filter((t) => !recent.has(t)), fresh3 = all.filter((t) => !recent.has(t));
        if (fresh2.length) list = fresh2; else if (fresh3.length) list = fresh3;
      }
      // 既定より上げた役職（新方式90%・100%／旧方式+1以上）は、被り回避・直近回避で候補から外れていても候補に戻す。
      // 確率はそのまま効く（新方式100%なら盤面にいても直近で出ていても必ず当選する）。
      // 調整していない役職は従来どおり回避の対象。シナジーはこのあと従来どおり優先して置き換える。
      all.forEach((t) => {
        const boosted = roles.tfMode(game) === "old" ? roles.tfOldAdj(game, base, t) > 0 : roles.tfAdj(game, base, t) > roles.TF_DEFAULT_ADJ;
        if (!boosted) return;
        if (!list.includes(t)) list = [...list, t];
      });
      // 候補ごとの最大人数: 盤面（配役＋変化済み）で上限に達した候補は外す。全部上限なら上限を無視する
      // デバッグで指定した席は最大人数を無視して引く（作者指示 2026-12-27）
      if (!ignoreMax) {
        const capped = (t) => (used[t] || 0) >= roles.tfMax(game, base, t);
        const uncapped = list.filter((t) => !capped(t));
        if (uncapped.length) list = uncapped;
        else { const u = all.filter((t) => !capped(t)); if (u.length) list = u; }
      }
      const t = roles.pickTf(game, base, list);
      mark(t);
      return t;
    };
    game.players.forEach((p) => {
      const before = game.initialRoles[p.id];
      const forced = ONW.debug ? ONW.debug.forcedTransform(game, p.id, before) : null;
      if (!G[before] || (!pool(before).length && !forced)) return;
      if (forced) lockedKeys.add(`p:${p.id}`);
      const after = forced || pickTarget(before, debugFixed(p.id, before));   // 変化後を指定した席は抽選を通らないので最大人数に止められない
      if (forced) mark(forced);
      game.transformFrom[p.id] = before;
      game.initialRoles[p.id] = after; game.currentRoles[p.id] = after;
    });
    game.center = game.center.map((before, i) => {
      const forced = ONW.debug ? ONW.debug.forcedTransform(game, `center:${i}`, before) : null;
      if (!G[before] || (!pool(before).length && !forced)) return before;
      game.centerTransformFrom[i] = before;
      if (forced) lockedKeys.add(`c:${i}`);
      if (forced) { mark(forced); return forced; }
      return pickTarget(before, debugFixed(`center:${i}`, before));
    });
    ONW.roles.applySynergy(game, lockedKeys);
    roles.recordTfHistory(game);
  };

  /** 変化の結果に闇鍋シナジー(SYNERGY_RULES)を適用する */
  roles.applySynergy = function applySynergy(game, lockedKeys) {
    game.synergyLog = [];
    const slots = [];
    const RULES = roles.synergyRules();   // SYNERGY_RULES + 自認村人の役職の自動ルール
    const MEDIUM_PACK_RULE = { trigger: "medium", label: "昼に死亡者を出せる役職" };   // 霊媒師シナジーは個数ルールではなく専用ステップ（パック）で処理する。これは slog の rule として使うだけの印
    game.mediumPack = null;
    const HAKAMORI_PAIR_RULE = { trigger: "hakamori", label: "墓荒らしかパッチのどちらか" };   // 墓守シナジー（確率ルール）も専用ステップで処理する。これは slog の rule として使うだけの印
    const HK_PAIR = ["relic_robber", "patch"];   // 墓守シナジーの対象ペア（墓荒らし・パッチ）
    game.hakamoriPair = null;
    // ---- 占い師と気まぐれな占い師の扱い（作者指示 2026-12-10）----
    //   ・2つは同じ盤面に同時に出ない（同居解消ステップで片方を置き換える）
    //   ・シナジーで占い師を置く場面では、30%の確率で代わりに気まぐれな占い師を置く。盤面に気まぐれがいれば、それで占い師の必須を満たした扱いにする
    //   ・例外: 偽占い師のシナジーだけは必ず本物の占い師（置き換えも充足もなし。マイクラ版の exact 扱いと同じ）
    const SEER_ID = "seer", WHIM_ID = "whimsical_seer", FAKE_ID = "fake_seer";
    const SEER_EXCL_RULE = { trigger: SEER_ID, label: "占い師と気まぐれな占い師は同時に出ない" };   // slog 用の印（同居解消の記録）
    const SILVER_GUM_RULE = { trigger: "silver_wolf", label: "スクリューガム（50%）" };   // slog 用の印（銀狼→スクリューガムの記録）
    // ---- 黒狐まわり（作者指定 2026-12-11）----
    //   ・黒狐→占い師は通常の必要役職ルール（SYNERGY_RULES。30%気まぐれ置換・偽占い師の例外は既存作法どおり）
    //   ・キツネ狩り→狐系どれか1枚以上は個数ルール（SYNERGY_COUNT_RULES）。出した役職自身のシナジーも連鎖する
    //     （黒狐を出したら占い師必須、子狐・狐狼を出したら妖狐必須→占い師必須、狐憑きを出したら妖狐・占い師・村人必須）
    //   ・黒狐→キツネ狩り40%は確率ルール（銀狼→スクリューガムと同じ専用ステップ。記録は synLottery.blackFoxHunter）
    //   ・闇鍋排他: 黒狐は（コピー・シャッフルによる増加を除き）2人以上出ず、妖狐・子狐・背徳者・狐狼も一緒に出ない。
    //     手動配役は対象外（最初から配役に入れた枠は動かさず、変化から出た枠だけを置き換える）
    const BF_EXCL = ["fox", "kogitsune", "fanatic", "kitsune_wolf", "blasphemer"];   // 黒狐と一緒に出ない役職（狐憑きは排他対象ではない。ただし狐憑きの必須の妖狐は排他で出せないため、黒狐と同居した狐憑きは孤児後始末で置き換わる）
    const BLACK_FOX_RULE = { trigger: "black_fox", label: "黒狐の闇鍋排他" };   // slog 用の印（排他の記録）
    const BLACK_HUNTER_RULE = { trigger: "black_fox", label: "キツネ狩り（40%）" };   // slog 用の印（黒狐→キツネ狩りの記録）
    let blackHunterLot = null;   // 黒狐→キツネ狩りの抽選の対象になったら { fired: 追加されたか }
    const CINDERELLA_MAGICIAN_RULE = { trigger: "cinderella", label: "魔法使い（30%）" };   // slog 用の印（シンデレラ→魔法使いの記録）
    let cinderellaMagicianLot = null;   // シンデレラ→魔法使いの抽選の対象になったら { fired: 追加されたか }
    let seerWhimSub = 0;         // 30%置き換えが起きた回数
    let seerExclusive = null;    // 同居解消が起きたら { kept: 残した役職 }
    let silverGumLot = null;     // 銀狼→スクリューガムの抽選の対象になったら { fired: 追加されたか }
    // 確率シナジーの抽選結果（ガイドの「現在の配役」で発動/未発動を出すための記録。誰が引いたかではなく、発動したかどうかだけを残す）
    game.synLottery = { hakamori: null, silverGum: null, seerSub: { fired: false, count: 0 }, medium: null, blackFoxHunter: null, cinderellaMagician: null };
    game.players.forEach((p) => slots.push({ key: `p:${p.id}`, id: p.id, role: game.initialRoles[p.id], from: game.transformFrom[p.id] || null }));
    game.center.forEach((r, i) => slots.push({ key: `c:${i}`, idx: i, role: r, from: game.centerTransformFrom[i] || null, extra: game.graveCount != null && i >= game.graveCount }));   // extra: 墓地枚数を超えた札＝ケミカルの2枚目候補（配布後に現世へ付くか、欠けて消える。墓地の札ではない）
    // playersOnly の trigger が現世にいるか（ケミカルの2枚目候補の札も、付いたら現世の役職になるので trigger として数える。対象役職の充足は実プレイヤー枠だけで数える＝欠けたときに保証が崩れないため）
    const trigPresent = (rule) => slots.some((x) => (x.id !== undefined || x.extra) && x.role === rule.trigger);
    const GUARANTEE_TRIGGERS = ["blasphemer", "nezumi_girl", "cinderella"];   // 現世保証の安全網（末尾）で最後に保証するルール。途中では trigger を消さない（対象を置く枠が後で空く・直接枠を書き換えられる場合があるため）
    const has = (r) => slots.some((s) => s.role === r);
    const hasEx = (r, excl) => slots.some((s) => s !== excl && s.role === r);
    // 占い師の必須を満たしている枚数（偽占い師のシナジー以外は、気まぐれな占い師が1枚いれば占い師1枚分として数える）
    const seerLikeHave = (rule) => slots.filter((s) => s.role === SEER_ID).length + ((rule && rule.trigger !== FAKE_ID && has(WHIM_ID)) ? 1 : 0);
    // t を slot に置いても占い師と気まぐれが同居しないか（slot 自身は数えない）
    const coexOk = (t, slot) => !((t === SEER_ID && hasEx(WHIM_ID, slot)) || (t === WHIM_ID && hasEx(SEER_ID, slot)));
    const coexOkB = (t) => !((t === SEER_ID && has(WHIM_ID)) || (t === WHIM_ID && has(SEER_ID)));
    // t を slot に置いても黒狐の闇鍋排他を壊さないか（slot 自身は数えない。変化が無い盤面＝手動配役だけの盤面では排他自体が働かない）
    const bfOk = (t, slot) => {
      if (!slots.some((s) => s.from)) return true;
      if (BF_EXCL.includes(t)) return !(slot && slot.role === "black_fox") && !slots.some((s) => s !== slot && s.role === "black_fox");   // 黒狐自身を排他役職に置き換えて排他を「満たす」こともしない（狐憑きの妖狐必須で黒狐が消えないように。黒狐を残し、狐憑き側が孤児として置き換わる）
      if (t === "black_fox") return !(slot && BF_EXCL.includes(slot.role)) && !slots.some((s) => s !== slot && (s.role === "black_fox" || BF_EXCL.includes(s.role)));
      return true;
    };
    // シナジーで占い師を置く場面の置き換え先: 30%で気まぐれな占い師にする（偽占い師のシナジー・すでにどちらかいる盤面・気まぐれに変化できない枠は対象外）
    const seerSubRole = (rule, req, slot) => {
      if (req !== SEER_ID || !rule || rule.trigger === FAKE_ID || !slot || !slot.from) return req;
      const tg = ONW.roles.enabledTargets(game, slot.from);
      if (!tg.includes(WHIM_ID) || has(SEER_ID) || has(WHIM_ID)) return req;
      if (!tg.includes(SEER_ID)) { seerWhimSub++; return WHIM_ID; }   // 占い師にはなれない枠は、気まぐれで満たすしかない
      if (Math.random() < 0.3) { seerWhimSub++; return WHIM_ID; }
      return req;
    };
    const triggers = new Set(RULES.map((r) => r.trigger));
    const locked = new Set(lockedKeys || []);
    // 役職固定が最優先: 固定した席(変化先まで指定した枠 + 固定役が変化役でない席)は、シナジーで一切動かさない
    const dbgLocks = (game.debugOn && game.dbg) ? (game.dbg.roles || {}) : {};
    slots.forEach((s) => { if (dbgLocks[s.id !== undefined ? s.id : `center:${s.idx}`] && (!s.from || locked.has(s.key))) locked.add(s.key); });
    const placed = new Set();   // シナジーで置いた枠（以降も守る）
    const firstLocked = new Set();   // first の個数ルール（スパイ・妖狸）が「人狼系の頭数」を守るために固定した枠。絶対固定（役職固定）とは別扱いで、墓守シナジーが人狼として見える役職同士で置き換える場合にだけ使える
    const countTriggers = new Set(ONW.SYNERGY_COUNT_RULES.map((r) => r.trigger).filter(Boolean));
    const hasLover = Object.keys(game.loverOf || {}).length > 0;
    const active = (r) => (r.always || has(r.trigger)) && (!r.requires || has(r.requires)) && !(r.unlessLover && hasLover);   // requires: trigger に加えて、この役職も盤面にいるときだけ働くルール（スティーブが出ている闇鍋の模倣の人狼）
    // 守る枠を（今の盤面から）計算する。trigger が置き換えで消えたシナジーの必要役職は、守らなくなる
    const computeKept = () => {
      const kept = new Set(locked);
      placed.forEach((k) => kept.add(k));
      // すでに条件を満たしている枠は、置き換えで壊さないよう守る
      RULES.forEach((r) => {
        slots.forEach((s) => { if (s.role === r.trigger) kept.add(s.key); });
        if (!has(r.trigger)) return;   // trigger がいないルールの必要役職は守らない（別のルールの置き換え先にできるように）
        const need = {}; r.required.forEach((q) => { need[q] = (need[q] || 0) + 1; });
        Object.keys(need).forEach((q) => { slots.filter((s) => s.role === q).slice(0, need[q]).forEach((f) => kept.add(f.key)); });   // 必要役職は必要な枚数だけ守る(余りは他の必要役職に回せる)
      });
      // 個数ルール(SYNERGY_COUNT_RULES): trigger がいるとき、すでにいる対象役職の枠(必要枚数まで)は置き換えで壊さないよう守る
      ONW.SYNERGY_COUNT_RULES.forEach((r) => {
        if (!active(r)) return;
        if (r.trigger) slots.forEach((s) => { if (s.role === r.trigger) kept.add(s.key); });   // 後覚者そのものは置き換えない
        slots.filter((s) => r.anyOf.includes(s.role)).slice(0, r.min).forEach((f) => kept.add(f.key));
      });
      // 気まぐれな占い師が占い師の必須を肩代わりしている間は、その枠を守る（偽占い師のシナジーは本物の占い師が要るので対象外）
      if (!has(SEER_ID) && has(WHIM_ID) && RULES.some((r) => r.trigger !== FAKE_ID && has(r.trigger) && r.required.includes(SEER_ID))) slots.filter((s) => s.role === WHIM_ID).slice(0, 1).forEach((f) => kept.add(f.key));
      return kept;
    };
    let kept = computeKept();
    // ---- デバッグ用のシナジー記録（game.synergyLog。結果画面の「シナジー情報」に出す）----
    const rname = (r) => (ONW.ROLE_INFO[r] || {}).name || r;
    const lbl = (s) => (s.id !== undefined ? ((game.players.find((q) => q.id === s.id) || {}).name || "?") : `墓地${s.idx + 1}`);
    const slog = [];   // 置き換えの記録 { kind: req | count | cap, rule, role, from, base, slot }
    let cur = null;    // いま処理しているルール { kind, rule }
    const note = (slot, role) => { if (cur) slog.push({ kind: cur.kind, rule: cur.rule, role, from: slot.role, base: slot.from, slot: lbl(slot) }); };
    const set = (slot, role) => {
      note(slot, role);
      slot.role = role; kept.add(slot.key); placed.add(slot.key);
      if (slot.id !== undefined) { game.initialRoles[slot.id] = role; game.currentRoles[slot.id] = role; } else game.center[slot.idx] = role;
    };
    const inPair = (s) => (s.role === ONW.ROLE.MERLIN && has(ONW.ROLE.ASSASSIN)) || (s.role === ONW.ROLE.ASSASSIN && has(ONW.ROLE.MERLIN));
    // 支え役: 盤面にいる別の役職(trigger)の必要役職になっている枠。単体でも成り立つので、置き換えるなら先にこちらでなく「依存する側(trigger)」を使う
    //   例: 麻婆の人狼がいるなら豆腐の人狼は支え役(麻婆は豆腐が出ていないと意味がない) / 背徳者がいるなら妖狐は支え役(背徳者はご主人の妖狐が出ていないと意味がない)
    const supports = (s) => RULES.some((q) => q.trigger !== s.role && has(q.trigger) && q.required.includes(s.role));
    // 置き換える枠を選ぶ: 支え役でない枠を先に使い(麻婆・背徳者など)、その中でも trigger でない枠を優先する。支え役しか無いときだけ支え役を使う
    const pickSlot = (cands) => {
      const free = cands.filter((s) => !supports(s));
      const pool = free.length ? free : cands;
      const c = pool.filter((s) => !triggers.has(s.role));
      return ONW.utils.randomChoice(c.length ? c : pool);
    };
    // 黒狐の闇鍋排他を適用する（作者指定 2026-12-11）: 黒狐は2人以上出ず、妖狐・子狐・背徳者・狐狼も一緒に出ない。
    // 手動配役は対象外: 最初から配役に入れた枠（from が無い枠）は動かさない。手動の黒狐と手動の排他役職が同居していてもそのままにし、
    // 変化から出た分だけを置き換える。手動の排他役職がいて黒狐が変化から出たときは、黒狐のほうを置き換える（手動配役を優先）。
    // free = 置き換えた枠を他のシナジーが使える空き枠に戻す（処理の最初に呼ぶとき）。役職固定(locked)は動かさない。
    const enforceBlackFox = (free) => {
      if (!slots.some((s) => s.from) || !has("black_fox")) return;
      const manualBF = slots.some((s) => !s.from && s.role === "black_fox");
      const manualExcl = slots.some((s) => !s.from && BF_EXCL.includes(s.role));
      let targets;
      if (!manualBF && manualExcl) {
        targets = slots.filter((s) => s.from && s.role === "black_fox");   // 手動の妖狐などと同居した、変化から出た黒狐を消す
      } else {
        const bfs = slots.filter((s) => s.role === "black_fox");
        const keeper = bfs.find((s) => !s.from) || bfs.find((s) => locked.has(s.key)) || bfs[0];   // 残す黒狐は手動 → 役職固定 → 先頭の順
        targets = [...bfs.filter((s) => s !== keeper && s.from), ...slots.filter((s) => s.from && BF_EXCL.includes(s.role))];
      }
      const allTrigBF = new Set([...triggers, ...countTriggers]);
      targets.forEach((slot) => {
        if (locked.has(slot.key)) return;   // 役職固定は動かさない
        let opts = ONW.roles.enabledTargets(game, slot.from).filter((t) => t !== slot.role && t !== "black_fox" && !BF_EXCL.includes(t) && !allTrigBF.has(t) && !HK_PAIR.includes(t) && t !== "hakamori" && t !== "medium" && !ONW.TRANSFORM_GROUPS[t] && coexOk(t, slot) && bfOk(t, slot)
          && !ONW.SYNERGY_COUNT_RULES.some((r) => r.max && active(r) && r.anyOf.includes(t) && slots.filter((x) => r.anyOf.includes(x.role)).length >= r.max));
        if (firstLocked.has(slot.key)) opts = opts.filter((t) => (ONW.VISIBLE_WOLF || []).includes(t));   // スパイ・妖狸の頭数として守られた枠（狐狼など）は、人狼として見える役職への置き換えなら頭数が保たれる
        if (!opts.length) return;
        const keepCnt = (t) => ONW.SYNERGY_COUNT_RULES.reduce((n, r) => n + (((r.anyOf || []).includes(slot.role) && (r.anyOf || []).includes(t)) ? 1 : 0), 0);   // 消す役職が数えられていた個数ルールの対象を引き継げる役職を優先（墓守シナジーの hkRemove と同じ考え方）
        const best = Math.max(...opts.map(keepCnt)), pool = opts.filter((t) => keepCnt(t) === best);
        const cnt = (r) => slots.filter((x) => x.role === r).length, min = Math.min(...pool.map(cnt));
        const pickR = ONW.utils.randomChoice(pool.filter((r) => cnt(r) === min));
        cur = { kind: "cap", rule: BLACK_FOX_RULE };
        if (free) {
          note(slot, pickR);
          slot.role = pickR; kept.delete(slot.key); placed.delete(slot.key);   // 変え直した枠は、他のシナジーが使える空き枠にする
          if (slot.id !== undefined) { game.initialRoles[slot.id] = pickR; game.currentRoles[slot.id] = pickR; } else game.center[slot.idx] = pickR;
        } else set(slot, pickR);
      });
      cur = null;
      if (free) kept = computeKept();
    };
    enforceBlackFox(true);   // 変化の結果の時点で排他を適用してから、他のシナジーを処理する（妖狐必須などで排他役職が再び足されないよう、配置側にも bfOk のガードを入れてある）
    // 上限を先に適用する個数ルール(early: true。マーリン1人まで): 他のシナジーより前に余りを減らして、空いた枠を他のシナジー（独裁者など）に使えるようにする
    //   （アサシンがいるときマーリンは「アサシン↔マーリン」の組として守られ、他のシナジーの置き換えに使えないので、余ったマーリンの枠は先に空けておく）
    ONW.SYNERGY_COUNT_RULES.filter((r) => r.early && r.max && active(r)).forEach((rule) => {
      cur = { kind: "cap", rule };
      const trigAll = new Set([...RULES.map((r) => r.trigger), ...ONW.SYNERGY_COUNT_RULES.map((r) => r.trigger)].filter(Boolean));
      let guard = 8;
      while (slots.filter((s) => rule.anyOf.includes(s.role)).length > rule.max && guard-- > 0) {
        const cands = slots.filter((s) => rule.anyOf.includes(s.role) && s.from && !locked.has(s.key) && ONW.roles.enabledTargets(game, s.from).some((t) => !rule.anyOf.includes(t) && !trigAll.has(t)));
        if (!cands.length) break;
        const slot = ONW.utils.randomChoice(cands);
        const o = ONW.roles.enabledTargets(game, slot.from).filter((t) => !rule.anyOf.includes(t) && !trigAll.has(t) && coexOk(t, slot));
        const cnt = (r) => slots.filter((s) => s.role === r).length, min = Math.min(...o.map(cnt));
        const pickR = ONW.utils.randomChoice(o.filter((r) => cnt(r) === min));
        note(slot, pickR);
        slot.role = pickR; kept.delete(slot.key); placed.delete(slot.key);   // 変え直した枠は、他のシナジーが使える空き枠にする
        if (slot.id !== undefined) { game.initialRoles[slot.id] = pickR; game.currentRoles[slot.id] = pickR; } else game.center[slot.idx] = pickR;
      }
    });
    // 優先度高めのシナジー(rule.priority の役職): 他のシナジーより先に確保する。空いている枠が無いときは、他のシナジーの枠を置き換えてでも出す
    //   (置き換えるのは、固定していない・変化役から変化した枠のうち、この優先シナジーの trigger/必要役職・アサシン↔マーリンでないもの。先に「どのルールの必要役職でもない枠」を使う)
    {
      const prio = RULES.filter((r) => r.priority && has(r.trigger));
      const prioTrig = new Set(prio.map((r) => r.trigger));
      const prioReq = new Set(prio.flatMap((r) => r.priority));
      const neededByOthers = (role) => RULES.some((q) => has(q.trigger) && q.required.includes(role));
      prio.forEach((rule) => {
        cur = { kind: "req", rule };
        const seen = {};
        rule.priority.forEach((req) => {
          seen[req] = (seen[req] || 0) + 1;
          const need = rule.required.filter((q) => q === req).length || 1;
          if (slots.filter((s) => s.role === req).length >= Math.max(seen[req], need > 1 ? need : 1)) return;
          const can = (s) => s.from && !locked.has(s.key) && ONW.roles.enabledTargets(game, s.from).includes(req);
          const movable = (s) => can(s) && s.role !== req && !prioTrig.has(s.role) && !prioReq.has(s.role) && !inPair(s);
          let cands = slots.filter((s) => !kept.has(s.key) && can(s));
          if (!cands.length) cands = slots.filter((s) => kept.has(s.key) && movable(s) && !triggers.has(s.role) && !neededByOthers(s.role));
          if (!cands.length) cands = slots.filter((s) => kept.has(s.key) && movable(s) && !supports(s));   // 支え役(豆腐の人狼・妖狐など)より先に、依存する側(麻婆の人狼・背徳者など)を置き換える
          if (!cands.length) cands = slots.filter((s) => kept.has(s.key) && movable(s) && !triggers.has(s.role));
          if (!cands.length) cands = slots.filter((s) => kept.has(s.key) && movable(s));
          if (!cands.length) return;
          set(pickSlot(cands), req);
        });
      });
    }
    // 必要役職ルール（trigger がいるなら required も出す）。個数ルールで新しく trigger が出ることがあるので、個数ルールのあとにもう一度呼ぶ（詩人のシナジーで偽占い師が出たのに占い師がいない、を防ぐ）
    const applyRequired = () => RULES.forEach((rule) => {
      if (!has(rule.trigger)) return;
      cur = { kind: "req", rule };
      const seen = {};
      rule.required.forEach((req) => {
        if (!has(rule.trigger)) return;   // trigger が置き換えられて消えたシナジーは、もう満たさなくてよい
        seen[req] = (seen[req] || 0) + 1;   // この役職を何枚必要とするか（共有者2枚など）
        if ((req === SEER_ID ? seerLikeHave(rule) : slots.filter((s) => s.role === req).length) >= seen[req]) return;
        const can = (s) => { if (!s.from || !bfOk(req, s)) return false; const tg = ONW.roles.enabledTargets(game, s.from); return tg.includes(req) || (req === SEER_ID && rule.trigger !== FAKE_ID && tg.includes(WHIM_ID)); };   // bfOk: 黒狐がいる盤面では妖狐必須（狐憑き・背徳者・子狐・狐狼）を足さず、最後の手段で trigger 自身を置き換える   // 占い師の必須は、気まぐれに変化できる枠でも満たせる（30%置き換えの対象）
        let cands = slots.filter((s) => !kept.has(s.key) && can(s));
        // 置き換えられる枠がないときだけ、別の変化役の trigger 枠（この rule の trigger は除く）を置き換える
        // 例: 闇の化身が2枚とも忘却の人狼などに変化していて、狼夢人のための人狼を置く枠がない
        let viaTrigger = false;
        if (!cands.length) { cands = slots.filter((s) => kept.has(s.key) && !locked.has(s.key) && (triggers.has(s.role) || countTriggers.has(s.role)) && s.role !== rule.trigger && !inPair(s) && can(s)); viaTrigger = cands.length > 0; }   // 個数ルールの trigger（封印の狂人など）も置き換えてよい   // アサシン↔マーリンが揃っているときは、その2枚は他のシナジーの置き換えに使わない
        // 固定した枠(デバッグの役職固定)はシナジーより優先: 置き換え先が無ければ、必要役職は足さない（固定を絶対に動かさない）
        if (!cands.length) {
          // 最後の手段: 必要役職の枠がどうしても取れないときは、自分の trigger を別の役職に置き換えて、このシナジー自体を消す
          //   （trigger がいなくなれば「いなければいけない」条件も消える。他のシナジーの必要役職になっている trigger・固定・アサシン↔マーリンは動かさない）
          const neededElsewhere = (r) => RULES.some((q) => q !== rule && has(q.trigger) && q.required.includes(r));
          const own = slots.filter((s) => s.role === rule.trigger && s.from && !locked.has(s.key) && !inPair(s) && !neededElsewhere(s.role));
          const alt = (s) => roles.enabledTargets(game, s.from).filter((t) => t !== rule.trigger && !triggers.has(t) && !countTriggers.has(t) && coexOk(t, s));
          const ownOk = own.filter((s) => alt(s).length);
          if (!ownOk.length) return;
          const slot = ONW.utils.randomChoice(ownOk), o = alt(slot);
          const cnt = (r) => slots.filter((s) => s.role === r).length, min = Math.min(...o.map(cnt));
          set(slot, ONW.utils.randomChoice(o.filter((r) => cnt(r) === min)));
          kept = computeKept();
          return;
        }
        const slot = pickSlot(cands);
        set(slot, seerSubRole(rule, req, slot));   // 占い師を置く場面は30%で気まぐれな占い師になる（偽占い師のシナジーは除く）
        if (viaTrigger) kept = computeKept();   // trigger を置き換えたので、そのシナジーが守っていた枠（封印の狂人の対象役職・麻婆の豆腐など）を空き枠に戻す
      });
    });
    // 固定点ループ: 「必要役職の確保 → 霊媒師パック → 個数ルール → 必要役職の再確保」を、盤面が変わらなくなるまで最大3周する
    //   （個数ルールや必要役職の配置で新しく出た役職が別のシナジーの trigger だった場合に、そのシナジーも効かせるため。作者報告 2026-11-29「どっちかが優先されてシナジーが発動しない・意味のない役が残る」対策）
    let packDrawn = false;
    for (let pass = 0; pass < 3; pass++) {
      const sigBefore = slots.map((s) => s.role).join(",");
      applyRequired();
      // 霊媒師シナジー（マイクラ版 YAMINABE_MEDIUM_DEATH_PACKS + ensureMediumDeathSynergyOnResolvedBoard）: 霊媒師がいる闇鍋で「昼に死亡者を出せる役職」が成立していなければ、重み付きパックを足して結果を固定する。
      //   成立条件（マイクラ版 hasMediumDeathEnabler）: 保安官かヴァニティがいる / 開拓者がいて運命が「壊滅」 / 模倣の人狼が保安官か開拓者（壊滅）を模倣している。
      //   Web版は模倣先が配役のあとに決まるため、模倣の人狼だけでは成立扱いにせずパックを足す（成立を保証する側に倒す）。
      //   固定の適用は net.startGame の ONW.medium.applyPackFix（運命・模倣先が決まったあと）。ここでは game.mediumPack への記録だけする。
      if (has("medium")) {
        cur = { kind: "count", rule: MEDIUM_PACK_RULE };
        if (has("sheriff") || has("vanity")) {
          // 成立している（何もしない）
          if (!game.synLottery.medium) game.synLottery.medium = { fired: false, kind: "already" };   // 抽選結果の記録（最初から成立していた）
        } else if (has("trailblazer")) {
          game.mediumPack = { trailFate: true };   // 開拓者の運命を「壊滅」に固定する
          if (!game.synLottery.medium) game.synLottery.medium = { fired: true, kind: "fate" };   // 抽選結果の記録（運命の固定で発動）
        } else if (!packDrawn) { packDrawn = true;   // パックの抽選は最初の1周だけ（2周目以降は、個数ルール等で成立役職が出ていれば上の分岐で拾う）
          if (!game.synLottery.medium) game.synLottery.medium = { fired: true, kind: "pack" };   // 抽選結果の記録（パックを足して発動）
          const PACKS = [
            { w: 10, roles: ["trailblazer", "mimic_wolf"] },
            { w: 30, roles: ["trailblazer"] },
            { w: 30, roles: ["sheriff"] },
            { w: 20, roles: ["vanity", "sheriff"] },
            { w: 10, roles: ["sheriff", "mimic_wolf"] },
          ];
          let tot = 0; PACKS.forEach((p) => { tot += p.w; });
          let x = Math.random() * tot, pack = PACKS[PACKS.length - 1];
          for (const p of PACKS) { x -= p.w; if (x < 0) { pack = p; break; } }
          const placedRoles = [];
          pack.roles.forEach((role) => {
            const cands = slots.filter((s) => !kept.has(s.key) && s.from && ONW.roles.enabledTargets(game, s.from).includes(role));
            if (!cands.length) return;
            const slot = pickSlot(cands);
            set(slot, role);
            placedRoles.push({ role, slot });
          });
          const mp = {};
          if (placedRoles.some((e) => e.role === "trailblazer")) mp.trailFate = true;
          const mim = placedRoles.find((e) => e.role === "mimic_wolf");
          if (mim && mim.slot.id !== undefined) {
            if (pack.roles.includes("trailblazer") && has("trailblazer")) { mp.mimicHolder = mim.slot.id; mp.mimicRole = "trailblazer"; }   // 模倣先を開拓者（運命:壊滅）に固定する（実質2枚確定）
            else if (pack.roles.includes("sheriff") && has("sheriff")) { mp.mimicHolder = mim.slot.id; mp.mimicRole = "sheriff"; }   // 模倣保安官に固定する（実質2枚確定）
          }
          if (Object.keys(mp).length) game.mediumPack = mp;
        }
        cur = null;
      }
      // ---- シンデレラ→魔法使い（確率ルール。作者指定 2026-12-25）----
      // シンデレラが出る闇鍋で魔法使いが入っていないとき、30%の確率で魔法使いも出す。
      // 個数ルールの前に置くので、出た魔法使いのシナジー（奪える役職2枚）も連鎖する。
      if (has("cinderella") && !has("magician") && slots.some((s) => s.from)) {
        cinderellaMagicianLot = { fired: false };
        if (Math.random() < 0.3) {
          const reqActiveC = new Set();
          RULES.forEach((r) => { if (has(r.trigger)) r.required.forEach((q) => reqActiveC.add(q)); });
          const can = (s) => s.from && s.role !== "cinderella" && !inPair(s) && ONW.roles.enabledTargets(game, s.from).includes("magician");
          const dmg = (s) => (kept.has(s.key) ? 1 : 0) + (reqActiveC.has(s.role) ? 2 : 0) + ((triggers.has(s.role) || countTriggers.has(s.role)) ? 2 : 0) + (firstLocked.has(s.key) ? 4 : 0);
          const cands = slots.filter((s) => can(s) && !locked.has(s.key));
          if (cands.length) {
            const min = Math.min(...cands.map(dmg));
            cur = { kind: "count", rule: CINDERELLA_MAGICIAN_RULE };
            set(pickSlot(cands.filter((s) => dmg(s) === min)), "magician");
            cinderellaMagicianLot.fired = true;
            cur = null;
          }
        }
      }
      // 個数ルール: 対象役職(anyOf のどれでもよい)が合計で min 枚以上、盤面に出るようにする。足りない分は、変化役から変化した枠を置き換えて足す
      const countOrder = [...ONW.SYNERGY_COUNT_RULES.filter((r) => r.first), ...ONW.SYNERGY_COUNT_RULES.filter((r) => !r.first)];   // first のルール（スパイ）は他の個数ルールより先に処理する（マイクラ版の優先実行）
      countOrder.forEach((rule) => {
        if (!active(rule)) return;
        if (rule.playersOnly && !trigPresent(rule)) return;   // playersOnly（スパイ・妖狸）: プレイヤーが持っているときだけ働く（墓地にあるだけでは働かない）
        cur = { kind: "count", rule };
        const inScope = (s) => !rule.playersOnly || s.id !== undefined;   // playersOnly はプレイヤーの枠だけで数える（墓地の人狼では条件を満たしたことにしない。作者報告 2026-12-07「スパイなのに人狼系一人だった」）
        const cntScope = () => slots.filter((s) => inScope(s) && rule.anyOf.includes(s.role)).length;
        let guard = 8;
        while (cntScope() < rule.min && guard-- > 0) {
          const opts = (s) => s.from ? ONW.roles.enabledTargets(game, s.from).filter((t) => rule.anyOf.includes(t) && coexOk(t, s) && bfOk(t, s)) : [];   // bfOk: 黒狐の排他（勝負師の妖狐・キツネ狩りの狐系など、排他に触れる対象は置かない）
          let cands = slots.filter((s) => !kept.has(s.key) && inScope(s) && !rule.anyOf.includes(s.role) && opts(s).length);   // すでに数えられている対象役職の枠を別の対象役職に書き換えても枚数は増えない（後始末で無限ループの原因になった）
          if (!cands.length && rule.force) {
            // 必ず出したいルール(麻婆の対抗役): 変化役から変化した枠が、他のシナジー役（後覚者・鍵師など）で埋まっているとき、そのシナジー役を置き換える。
            // 置き換えた役のシナジー(必要役職)は要らなくなるだけなので盤面は崩れない。他のシナジーの必要役職・trigger本人・アサシン↔マーリン・デバッグ固定の枠は動かさない
            const needed = (r) => RULES.some((q) => has(q.trigger) && q.trigger !== r && q.required.includes(r));
            cands = slots.filter((s) => kept.has(s.key) && !locked.has(s.key) && s.role !== rule.trigger && !rule.anyOf.includes(s.role) && s.role !== ONW.ROLE.MASON && (triggers.has(s.role) || ONW.SYNERGY_COUNT_RULES.some((q) => q.trigger === s.role)) && !needed(s.role) && !inPair(s) && opts(s).length);
            if (!cands.length) {   // 共有者2枚が枠を使い切っているとき: 共有者の1枚を置き換え、もう1枚も共有者以外に変えて「共有者が1人だけ」にならないようにする
              const ms = slots.filter((s) => s.role === ONW.ROLE.MASON && s.from && !locked.has(s.key));
              const o2 = ms.length >= 2 ? opts(ms[0]) : [];
              if (o2.length) {
                const other = ms[1], alt = ONW.roles.enabledTargets(game, other.from).filter((t) => t !== ONW.ROLE.MASON && !triggers.has(t) && !rule.anyOf.includes(t));
                if (alt.length) { set(other, ONW.utils.randomChoice(alt)); cands = [ms[0]]; }
              }
            }
          }
          if (!cands.length) break;   // 固定した枠は置き換えない（役職固定が最優先）
          const slot = pickSlot(cands);
          // 対象役職の種類が偏らないよう、盤面での枚数がいちばん少ない役職から選ぶ
          // 偽占い師（占い師が必要）・白狼・アサシン・マーリンなど、必要役職がまだ盤面にいない役職は、ほかに選べる役職があるなら選ばない（詩人などの個数ルールで、必要役職のいない trigger を足さない）
          /* 個数ルールの trigger（スパイ・妖狸など）も、対象が足りないまま足すと相方不足の盤面になるので同じ扱いにする
             （早とちりの対象としてスパイを足し直し、人狼系2人の保証が崩れた。作者報告 2026-12-31） */
          const unmet = (r) => RULES.some((q) => q.trigger === r && q.required.some((x) => x !== r && !has(x)))
            || ONW.SYNERGY_COUNT_RULES.some((q) => q.trigger === r && q.min && (!q.playersOnly || slot.id !== undefined || slot.extra)
              && slots.filter((s) => (!q.playersOnly || s.id !== undefined) && q.anyOf.includes(s.role)).length < q.min);
          const o0 = opts(slot), oOk = o0.filter((r) => !unmet(r)), o = oOk.length ? oOk : o0;
          const cnt = (r) => slots.filter((s) => s.role === r).length, min = Math.min(...o.map(cnt));
          set(slot, ONW.utils.randomChoice(o.filter((r) => cnt(r) === min)));
        }
        // swapFromGrave（冒涜者→妖狐）: 対象役職が墓地にいて現世にいないとき、変化先プールの都合で現世の枠を書き換えられない盤面でも保証が効くよう、
        // 墓地の対象カードと現世のカードをそのまま入れ替える（配役の構成は変わらず、変化元もカードと一緒に移る。作者報告 2026-12-13:
        // 銀色の影→冒涜者が現世・銀色の影→妖狐が墓地で、書き換えられる銀色の影の現世枠が無く発狂した）
        if (rule.swapFromGrave && rule.min) {
          let guardS = 8;
          while (cntScope() < rule.min && guardS-- > 0) {
            const grave = slots.find((x) => x.id === undefined && rule.anyOf.includes(x.role) && !locked.has(x.key));
            if (!grave) break;
            const dmgS = (x) => (x.from ? 0 : 8) + (kept.has(x.key) ? 2 : 0) + ((triggers.has(x.role) || countTriggers.has(x.role)) ? 4 : 0) + (supports(x) ? 1 : 0);
            const candsS = slots.filter((x) => x.id !== undefined && x.role !== rule.trigger && !rule.anyOf.includes(x.role) && !locked.has(x.key) && bfOk(grave.role, x) && bfOk(x.role, grave));
            if (!candsS.length) break;
            const minS = Math.min(...candsS.map(dmgS));
            const slot = pickSlot(candsS.filter((x) => dmgS(x) === minS));
            note(slot, grave.role);
            const roleA = slot.role, fromA = slot.from;
            slot.role = grave.role; slot.from = grave.from;
            grave.role = roleA; grave.from = fromA;
            game.initialRoles[slot.id] = slot.role; game.currentRoles[slot.id] = slot.role;
            if (slot.from) game.transformFrom[slot.id] = slot.from; else delete game.transformFrom[slot.id];
            game.center[grave.idx] = grave.role;
            if (grave.from) game.centerTransformFrom[grave.idx] = grave.from; else delete game.centerTransformFrom[grave.idx];
            kept.add(slot.key); placed.add(slot.key); kept.delete(grave.key); placed.delete(grave.key);
          }
        }
        // replaceTrigger（スパイ・妖狸）: 対象役職を足しても min に届かないときは、trigger 本人を別の役職に変えて、その役職自体を出さない
        //   （人狼系が1人だけだと、狼マークに見えるスパイ・妖狸が確定してしまうため。作者指示 2026-12-07）
        if (rule.replaceTrigger && rule.min && cntScope() < rule.min && !GUARANTEE_TRIGGERS.includes(rule.trigger)) {
          slots.filter((s) => (inScope(s) || s.extra) && s.role === rule.trigger && s.from && !locked.has(s.key)).forEach((slot) => {
            const altAll = ONW.roles.enabledTargets(game, slot.from).filter((t) => t !== rule.trigger && !rule.anyOf.includes(t) && coexOk(t, slot) && bfOk(t, slot));
            const altPref = altAll.filter((t) => !triggers.has(t) && !countTriggers.has(t));
            const alt = altPref.length ? altPref : altAll;
            if (alt.length) set(slot, ONW.utils.randomChoice(alt));
          });
        }
        // 上限(max): 多すぎるときは、変化役から変化した枠の分だけ、対象役職でない役職（シナジーの trigger にならないもの）へ変え直す。最初から配役に入れた枠は動かさない
        const trig = new Set([...RULES.map((r) => r.trigger), ...ONW.SYNERGY_COUNT_RULES.map((r) => r.trigger)].filter(Boolean));
        guard = 8;
        while (rule.max && slots.filter((s) => rule.anyOf.includes(s.role)).length > rule.max && guard-- > 0) {
          const cands = slots.filter((s) => rule.anyOf.includes(s.role) && s.from && !locked.has(s.key) && ONW.roles.enabledTargets(game, s.from).some((t) => !rule.anyOf.includes(t) && !trig.has(t)));
          if (!cands.length) break;
          const slot = ONW.utils.randomChoice(cands);
          const o = ONW.roles.enabledTargets(game, slot.from).filter((t) => !rule.anyOf.includes(t) && !trig.has(t) && coexOk(t, slot));
          const cnt = (r) => slots.filter((s) => s.role === r).length, min = Math.min(...o.map(cnt));
          const pickR = ONW.utils.randomChoice(o.filter((r) => cnt(r) === min));
          cur = { kind: "cap", rule }; note(slot, pickR);
          slot.role = pickR;
          if (slot.id !== undefined) { game.initialRoles[slot.id] = pickR; game.currentRoles[slot.id] = pickR; } else game.center[slot.idx] = pickR;
        }
        // first のルール（スパイ・妖狸）が確保した枠は、以降のシナジー（この後の applyRequired など）で置き換えられないよう固定する（マイクラ版 protectDarkWolvesForLightSpy）
        if (rule.first && rule.min) slots.filter((s) => inScope(s) && rule.anyOf.includes(s.role)).slice(0, rule.min).forEach((s) => { locked.add(s.key); firstLocked.add(s.key); });
      });
      applyRequired();   // 個数ルールで新しく出た役職（偽占い師など）の必要役職（占い師など）を、もう一度確保する
      cur = null;
      if (slots.map((s) => s.role).join(",") === sigBefore) break;   // この周で盤面が変わらなければ確定
    }
    // ---- 墓守シナジー（確率ルール。作者指示 2026-12-09）----
    // 墓守が出る闇鍋では、墓荒らしとパッチのどちらか一方だけが盤面に出る確率が50%、どちらも出ない確率が50%になる。
    // 既存のルール（必要役職・個数）には確率も「どちらか一方だけ／両方なし」の表現も無いため、霊媒師パックと同じ専用ステップで処理する。
    // 「出る」の数え方: プレイヤー・墓地・光の使徒/闇の化身からの変化、どれでも盤面にあれば「出ている」。
    // 働くのは闇鍋の試合（変化が1つでも起きた盤面）だけ。ベータ役職OFFのときは働かない。役職固定（デバッグ）の枠は通常のシナジーと同じく動かさない。
    if (has("hakamori") && slots.some((s) => s.from) && (!ONW.addons || !ONW.addons.isBetaRole || !ONW.addons.isBetaRole("hakamori") || ONW.addons.roleEnabled(game, "hakamori"))) {
      const PLAIN = { relic_robber: ONW.ROLE.VILLAGER, patch: ONW.ROLE.WEREWOLF };   // 変化から出た枠でない（最初から配役に入れた）枠を消すときの置き換え先は同陣営の素の役職（神官と狂った神官の共存回避と同じ考え方）
      const allTrig = new Set([...triggers, ...countTriggers]);
      const reqActive = new Set();   // いま発動している必要役職ルールの必要役職（置き換え先にすると、そのシナジーが崩れる/新しい義務が生まれるので避ける）
      RULES.forEach((r) => { if (has(r.trigger)) r.required.forEach((q) => reqActive.add(q)); });
      const overMax = (t) => ONW.SYNERGY_COUNT_RULES.some((r) => r.max && (r.anyOf || []).includes(t) && slots.filter((s) => (r.anyOf || []).includes(s.role)).length >= r.max);
      const swapOpts = (slot) => {
        const list = slot.from ? ONW.roles.enabledTargets(game, slot.from) : [PLAIN[slot.role]];
        return list.filter((t) => t && t !== slot.role && !HK_PAIR.includes(t) && t !== "hakamori" && !allTrig.has(t) && !reqActive.has(t) && !overMax(t) && coexOk(t, slot));
      };
      // role を盤面からすべて消す。置き換え先は、消す役職が数えられていた個数ルールの対象をなるべく引き継げる役職を優先する（他のシナジーの最低枚数を壊しにくくするため）
      const hkRemove = (role) => {
        slots.filter((s) => s.role === role).forEach((slot) => {
          const softLock = firstLocked.has(slot.key);   // スパイ・妖狸の頭数として守られた枠は、人狼として見える役職への置き換えなら頭数が保たれるので消せる
          if (locked.has(slot.key) && !softLock) return;   // 役職固定は動かさない
          let opts = swapOpts(slot);
          if (softLock) opts = opts.filter((t) => (ONW.VISIBLE_WOLF || []).includes(t));
          if (!opts.length) return;
          const keepCnt = (t) => ONW.SYNERGY_COUNT_RULES.reduce((n, r) => n + (((r.anyOf || []).includes(role) && (r.anyOf || []).includes(t)) ? 1 : 0), 0);
          const best = Math.max(...opts.map(keepCnt)), pool = opts.filter((t) => keepCnt(t) === best);
          const cnt = (r) => slots.filter((s) => s.role === r).length, min = Math.min(...pool.map(cnt));
          cur = { kind: "cap", rule: HAKAMORI_PAIR_RULE };
          set(slot, ONW.utils.randomChoice(pool.filter((r) => cnt(r) === min)));
        });
      };
      // role が盤面に無ければ、変化した枠を1つ置き換えて出す。空いている枠を最優先にし、無いときは
      // 他のシナジーへの影響が小さい枠から使う（必要役職・trigger の枠は最後の手段。それでも置けない場合だけ失敗する）
      const hkPlace = (role) => {
        if (has(role)) return true;
        const can = (s) => s.from && s.role !== "hakamori" && !HK_PAIR.includes(s.role) && !inPair(s) && ONW.roles.enabledTargets(game, s.from).includes(role);
        const dmg = (s) => (kept.has(s.key) ? 1 : 0) + (reqActive.has(s.role) ? 2 : 0) + ((triggers.has(s.role) || countTriggers.has(s.role)) ? 2 : 0) + (firstLocked.has(s.key) ? 4 : 0);
        const cands = slots.filter((s) => can(s) && (!locked.has(s.key) || (firstLocked.has(s.key) && (ONW.VISIBLE_WOLF || []).includes(role))));   // 頭数として守られた枠は、人狼として見える役職（パッチ）を置く場合だけ使える
        if (!cands.length) return false;
        const min = Math.min(...cands.map(dmg));
        cur = { kind: "count", rule: HAKAMORI_PAIR_RULE };
        set(pickSlot(cands.filter((s) => dmg(s) === min)), role);
        return true;
      };
      if (Math.random() < 0.5) {   // 50%: どちらか一方だけ出す（どちらにするかはランダム）
        const keepRole = ONW.utils.randomChoice(HK_PAIR);
        hkRemove(keepRole === HK_PAIR[0] ? HK_PAIR[1] : HK_PAIR[0]);
        hkPlace(keepRole);
        game.hakamoriPair = { mode: "one", role: keepRole };
      } else {   // 50%: どちらも出さない
        hkRemove(HK_PAIR[0]); hkRemove(HK_PAIR[1]);
        game.hakamoriPair = { mode: "none", role: null };
      }
      cur = null;
    }
    // ---- 銀狼→スクリューガム（確率ルール。マイクラ版 ensureSelectedSilverWolfScrewGumSynergy の移植。作者指示 2026-12-10）----
    // 銀狼が出る闇鍋でスクリューガムが入っていないとき、50%の確率でスクリューガムも出す。逆方向（スクリューガムが出たら銀狼も最低1枚）は通常の必要役職ルールのまま。
    // 確率も「追加」の表現も既存ルールには無いため、墓守シナジーと同じ専用ステップで処理する。働くのは変化が起きた盤面だけ。
    if (has("silver_wolf") && !has("screw_gum") && slots.some((s) => s.from)) {
      silverGumLot = { fired: false };
      if (Math.random() < 0.5) {
        const reqActiveS = new Set();   // 発動中の必要役職（置き換え先にすると崩れるので避ける）
        RULES.forEach((r) => { if (has(r.trigger)) r.required.forEach((q) => reqActiveS.add(q)); });
        // 墓守シナジーのペアと墓守自身、霊媒師パックの成立役・固定先は動かさない（後始末の removable と同じ保護）
        const protectedS = (s) => {
          if (game.hakamoriPair && (HK_PAIR.includes(s.role) || s.role === "hakamori")) return true;
          if (has("medium")) {
            if ((s.role === "sheriff" || s.role === "vanity") && !has("trailblazer") && slots.filter((x) => x.role === "sheriff" || x.role === "vanity").length <= 1) return true;
            const mp = game.mediumPack;
            if (mp && ((mp.trailFate && s.role === "trailblazer") || (mp.mimicHolder && s.id !== undefined && s.id === mp.mimicHolder))) return true;
          }
          return false;
        };
        const can = (s) => s.from && s.role !== "silver_wolf" && !inPair(s) && !protectedS(s) && ONW.roles.enabledTargets(game, s.from).includes("screw_gum");
        const dmg = (s) => (kept.has(s.key) ? 1 : 0) + (reqActiveS.has(s.role) ? 2 : 0) + ((triggers.has(s.role) || countTriggers.has(s.role)) ? 2 : 0) + (firstLocked.has(s.key) ? 4 : 0);   // 墓守シナジーの hkPlace と同じ物差し（影響の小さい枠から使う）
        const cands = slots.filter((s) => can(s) && !locked.has(s.key));
        if (cands.length) {
          const min = Math.min(...cands.map(dmg));
          cur = { kind: "count", rule: SILVER_GUM_RULE };
          set(pickSlot(cands.filter((s) => dmg(s) === min)), "screw_gum");
          silverGumLot.fired = true;
          cur = null;
        }
      }
    }
    // ---- 黒狐→キツネ狩り（確率ルール。作者指定 2026-12-11）----
    // 黒狐が出る闇鍋でキツネ狩りが入っていないとき、40%の確率でキツネ狩りも出す（銀狼→スクリューガムと同じ専用ステップ）。
    // キツネ狩りの狐系シナジーは黒狐自身で満たされるので、追加の連鎖は要らない。働くのは変化が起きた盤面だけ。
    // キツネ狩りがベータ役職OFFのときは抽選自体をしない（記録も残さない＝ガイドでは対象外）。
    if (has("black_fox") && !has("kitsune_hunter") && slots.some((s) => s.from) && (!ONW.addons || !ONW.addons.isBetaRole || !ONW.addons.isBetaRole("kitsune_hunter") || ONW.addons.roleEnabled(game, "kitsune_hunter"))) {
      blackHunterLot = { fired: false };
      if (Math.random() < 0.4) {
        const reqActiveB = new Set();   // 発動中の必要役職（置き換え先にすると崩れるので避ける。黒狐の占い師など）
        RULES.forEach((r) => { if (has(r.trigger)) r.required.forEach((q) => reqActiveB.add(q)); });
        // 墓守シナジーのペアと墓守自身、霊媒師パックの成立役・固定先は動かさない（銀狼→スクリューガムと同じ保護）
        const protectedB = (s) => {
          if (game.hakamoriPair && (HK_PAIR.includes(s.role) || s.role === "hakamori")) return true;
          if (has("medium")) {
            if ((s.role === "sheriff" || s.role === "vanity") && !has("trailblazer") && slots.filter((x) => x.role === "sheriff" || x.role === "vanity").length <= 1) return true;
            const mp = game.mediumPack;
            if (mp && ((mp.trailFate && s.role === "trailblazer") || (mp.mimicHolder && s.id !== undefined && s.id === mp.mimicHolder))) return true;
          }
          return false;
        };
        const can = (s) => s.from && s.role !== "black_fox" && !inPair(s) && !protectedB(s) && ONW.roles.enabledTargets(game, s.from).includes("kitsune_hunter");
        const dmg = (s) => (kept.has(s.key) ? 1 : 0) + (reqActiveB.has(s.role) ? 2 : 0) + ((triggers.has(s.role) || countTriggers.has(s.role)) ? 2 : 0) + (firstLocked.has(s.key) ? 4 : 0);   // 銀狼→スクリューガムと同じ物差し（影響の小さい枠から使う）
        const cands = slots.filter((s) => can(s) && !locked.has(s.key));
        if (cands.length) {
          const min = Math.min(...cands.map(dmg));
          cur = { kind: "count", rule: BLACK_HUNTER_RULE };
          set(pickSlot(cands.filter((s) => dmg(s) === min)), "kitsune_hunter");
          blackHunterLot.fired = true;
          cur = null;
        }
      }
    }
    enforceBlackFox(false);   // 確率ステップ（墓守・銀狼・黒狐）で盤面が動いたあとの排他の再適用（通常は最初の適用と bfOk ガードで保たれている安全網）
    // ---- 最終の後始末（作者指示 2026-12-09）----
    // 他のシナジーが優先されて相方（必要役職・個数ルールの対象）を確保できなかった依存役職(trigger)が、
    // シナジーが発動しないまま単体で取り残されることがある。変化が起きた盤面（闇鍋）でのみ後始末する:
    //   1. まず相方を補う（空き枠 → 消しても発動中のシナジーが壊れない枠 → 未発動ルールの trigger 枠、の順に使う）。
    //   2. それでも無理なときだけ、その依存役職を「単体で成り立つ役職」に置き換える。
    // 後始末はここまでで、発動しているシナジーの役職は減らさない。役職固定(locked)は絶対に動かさない。
    // 墓守シナジーのペア（墓荒らし・パッチ）と墓守自身、霊媒師パックの成立役・固定先も動かさない。
    if (slots.some((s) => s.from)) {
      const CNT_RULES = ONW.SYNERGY_COUNT_RULES;
      const allTrig = new Set([...RULES.map((r) => r.trigger), ...CNT_RULES.map((r) => r.trigger)].filter(Boolean));
      const cntB = (r) => slots.filter((s) => s.role === r).length;
      const needOf = (rule) => { const n = {}; rule.required.forEach((q) => { n[q] = (n[q] || 0) + 1; }); return n; };
      const effCnt = (rule, q) => (q === SEER_ID && rule.trigger !== FAKE_ID) ? Math.min(cntB(SEER_ID) + (cntB(WHIM_ID) ? 1 : 0), (needOf(rule)[q] || 0)) : cntB(q);   // 占い師の不足は、気まぐれな占い師でも満たした扱いで数える（偽占い師のシナジーは本物の占い師で数える）
      const reqMissing = (rule) => { const n = needOf(rule); return Object.keys(n).filter((q) => effCnt(rule, q) < n[q]).map((q) => ({ role: q, lack: n[q] - effCnt(rule, q) })); };
      const reqFires = (rule) => has(rule.trigger) && reqMissing(rule).length === 0;
      const cntHave2 = (rule) => slots.filter((s) => (!rule.playersOnly || s.id !== undefined) && rule.anyOf.includes(s.role)).length;
      const cntFires = (rule) => { if (!active(rule)) return true; const h = cntHave2(rule); return h >= (rule.min || 0) && (!rule.max || h <= rule.max); };
      // 霊媒師パックの成立を支える枠・固定先は動かさない
      const mediumUnsafe = (slot) => {
        if (!has("medium")) return false;
        if ((slot.role === "sheriff" || slot.role === "vanity") && !has("trailblazer") && cntB("sheriff") + cntB("vanity") <= 1) return true;   // 成立を支える最後の1枚
        const mp = game.mediumPack;
        if (mp) {
          if (mp.trailFate && slot.role === "trailblazer") return true;   // 運命「壊滅」を固定する開拓者
          if (mp.mimicHolder && slot.id !== undefined && slot.id === mp.mimicHolder) return true;   // 模倣先を固定する模倣の人狼
        }
        return false;
      };
      // その枠を別の役職に変えても、発動しているシナジーが壊れないか（self = 後始末中のルール自身。その相方は減らさない。incoming = 置き換え先の役職。同じ個数ルールの対象同士なら枚数は保たれる）
      const removable = (slot, self, incoming) => {
        const r = slot.role;
        if (locked.has(slot.key)) return false;   // 役職固定は絶対に動かさない
        if (r === WHIM_ID && !has(SEER_ID) && incoming !== SEER_ID && incoming !== WHIM_ID && RULES.some((q) => q.trigger !== FAKE_ID && has(q.trigger) && (needOf(q)[SEER_ID] || 0) > 0)) return false;   // 気まぐれが占い師の必須を肩代わりしている間は消さない（占い師・気まぐれへの置き換えなら充足は保たれる）
        if (game.hakamoriPair && (HK_PAIR.includes(r) || r === "hakamori")) return false;
        if (mediumUnsafe(slot)) return false;
        for (const rule of RULES) {
          if (!has(rule.trigger)) continue;
          const need = needOf(rule)[r] || 0;
          if (r === rule.trigger) { if (reqFires(rule) && cntB(r) <= Math.max(1, need)) return false; continue; }   // 発動中ルールの trigger は、充足に必要な枚数を割らない範囲でのみ消せる（未発動のものは呼び出し側の段階で判断）
          if (need && rule === self) return false;
          if (need && reqFires(rule) && cntB(r) <= need) return false;   // 充足を支える最後の1枚
        }
        for (const rule of CNT_RULES) {
          if (!active(rule)) continue;
          if (r === rule.trigger) { if (cntFires(rule) && slots.filter((s) => s.role === r && (!rule.playersOnly || s.id !== undefined)).length <= 1) return false; continue; }
          if (rule.anyOf.includes(r) && cntFires(rule) && cntHave2(rule) <= (rule.min || 0) && !(incoming && rule.anyOf.includes(incoming))) return false;   // 最低枚数を支える最後の1枚（置き換え先も同じ対象なら保たれる）
        }
        return true;
      };
      // 相方を置ける枠を探す（空き枠 → 発動を壊さない保持枠 → 未発動ルールの trigger 枠、の順）
      const placeCands = (role, self, playersOnly) => {
        if ((role === SEER_ID && has(WHIM_ID)) || (role === WHIM_ID && has(SEER_ID))) return [];   // 占い師と気まぐれは同居させない
        const can = (s) => s.from && s.role !== role && (!playersOnly || s.id !== undefined) && bfOk(role, s) && ONW.roles.enabledTargets(game, s.from).includes(role) && removable(s, self, role);   // bfOk: 後始末でも黒狐の排他役職（妖狐など）を足し直さない
        const p1 = slots.filter((s) => can(s) && !kept.has(s.key));
        if (p1.length) return p1;
        const p2 = slots.filter((s) => can(s) && !allTrig.has(s.role));
        if (p2.length) return p2;
        return slots.filter((s) => can(s) && s.role !== (self && self.trigger));
      };
      // 個数ルールの上限を超えないか
      const maxOk = (t) => !CNT_RULES.some((rule) => rule.max && active(rule) && rule.anyOf.includes(t) && cntHave2(rule) >= rule.max);
      // 単体で成り立つ役職か（どのシナジーの trigger でもなく、専用ステップのシナジー役職でもなく、個数ルールの上限も超えない）
      const standalone = (t) => {
        if (!t || allTrig.has(t) || HK_PAIR.includes(t) || t === "hakamori" || t === "medium") return false;
        if ((t === SEER_ID && has(WHIM_ID)) || (t === WHIM_ID && has(SEER_ID))) return false;   // 占い師と気まぐれは同居させない
        if (ONW.TRANSFORM_GROUPS[t]) return false;   // 変化役そのものにはしない
        return maxOk(t);
      };
      // その役職を slot に置いたら、その役職自身のシナジーが発動するか（相方がそろっている依存役職なら、置き換え先に優先してシナジー役職を残す）
      const fireable = (t, slot) => {
        const cntX = (q) => cntB(q) - (slot.role === q ? 1 : 0) + (q === t ? 1 : 0);   // この枠を t に変えたあとの枚数
        for (const rule of RULES) {
          if (rule.trigger !== t) continue;
          const n = needOf(rule);
          if (Object.keys(n).some((q) => cntX(q) < n[q])) return false;
        }
        for (const rule of CNT_RULES) {
          if (rule.trigger !== t || !rule.min) continue;
          if (rule.requires && !has(rule.requires)) continue;   // 発動条件の役職がいないルールは、その役職の相方不足とは数えない
          if (rule.unlessLover && hasLover) continue;
          if (rule.playersOnly && slot.id === undefined) return false;
          const inScope = (s) => !rule.playersOnly || s.id !== undefined;
          const have = cntHave2(rule) - (inScope(slot) && rule.anyOf.includes(slot.role) ? 1 : 0) + (inScope(slot) && rule.anyOf.includes(t) ? 1 : 0);
          if (have < rule.min || (rule.max && have > rule.max)) return false;
        }
        return true;
      };
      // 依存役職の枠を置き換える。置き換え先は「置いたら発動するシナジー役職」を優先し、無ければ単体で成り立つ役職にする
      // （変化由来の枠はその変化先プールから、直接配役の枠は同陣営の変化先プールから。単体役職では村人陣営→村人・人狼陣営→狂人は狂人/人狼系は人狼を優先）
      const replaceOrphan = (self, trigSlots) => {
        for (const slot of trigSlots) {
          let base = slot.from;
          if (!base) {
            const team = (ONW.ROLE_INFO[self.trigger] || {}).team;
            base = team === ONW.TEAM.VILLAGE ? ONW.ROLE.LIGHT_APOSTLE : team === ONW.TEAM.WOLF ? ONW.ROLE.DARK_AVATAR : ONW.ROLE.SILVER_SHADOW;
          }
          const all = ONW.roles.enabledTargets(game, base).filter((t) => t !== self.trigger && !HK_PAIR.includes(t) && t !== "hakamori" && t !== "medium" && !ONW.TRANSFORM_GROUPS[t] && maxOk(t) && coexOk(t, slot) && bfOk(t, slot));
          if (!all.length) continue;
          const trigPool = all.filter((t) => allTrig.has(t) && fireable(t, slot));
          let soloPool = all.filter((t) => standalone(t));
          if (!slot.from && !trigPool.length) {
            const team = (ONW.ROLE_INFO[self.trigger] || {}).team;
            const plain = team === ONW.TEAM.VILLAGE ? ONW.ROLE.VILLAGER : team === ONW.TEAM.WOLF ? ((ONW.MAD_KIND || []).includes(self.trigger) ? "madman" : ONW.ROLE.WEREWOLF) : null;
            if (plain && soloPool.includes(plain)) soloPool = [plain];
          }
          for (const pool of (trigPool.length ? [trigPool, soloPool] : [soloPool])) {
            const sorted = pool.slice().sort((a, b) => cntB(a) - cntB(b));
            for (const t of sorted) {
              if (!removable(slot, self, t)) continue;
              cur = { kind: "cap", rule: self };
              set(slot, t);
              return true;
            }
          }
        }
        return false;
      };
      const fixReq = (rule) => {
        let progressed = false;
        for (const miss of reqMissing(rule)) {
          for (let i = 0; i < miss.lack; i++) {
            const cands = placeCands(miss.role, rule, false);
            if (!cands.length) break;
            cur = { kind: "req", rule };
            const slot = pickSlot(cands);
            set(slot, seerSubRole(rule, miss.role, slot));   // 後始末で占い師を足す場面も、30%で気まぐれな占い師になる
            progressed = true;
          }
        }
        if (reqFires(rule) || progressed) return true;   // 一部でも進んだら、次の周でもう一度試す
        return replaceOrphan(rule, slots.filter((s) => s.role === rule.trigger));
      };
      const fixCnt = (rule) => {
        let progressed = false;
        let guard2 = 8;
        while (cntHave2(rule) < (rule.min || 0) && guard2-- > 0) {
          /* その役職を置いたときに相方がいない依存役職になるか（個数ルールの trigger であるスパイ・妖狸も同じ） */
          const unmetT = (r) => RULES.some((q) => q.trigger === r && reqMissing(q).length > 0)
            || CNT_RULES.some((q) => q.trigger === r && q.min && cntHave2(q) < q.min);
          const opts = rule.anyOf.filter((t) => coexOkB(t) && bfOk(t, null) && slots.some((s) => s.from && (!rule.playersOnly || s.id !== undefined) && ONW.roles.enabledTargets(game, s.from).includes(t)));
          if (!opts.length) break;
          const okOpts = opts.filter((t) => !unmetT(t)), use = okOpts.length ? okOpts : opts;
          const cnt = (r) => cntB(r), min = Math.min(...use.map(cnt));
          const t = ONW.utils.randomChoice(use.filter((r) => cnt(r) === min));
          const cands = placeCands(t, rule, !!rule.playersOnly).filter((s) => !rule.anyOf.includes(s.role));   // 対象役職同士の書き換えは枚数が増えない（罠師など満たせないルールが「進んだ」扱いで後始末の枠を使い切り、冒涜者・ねずみ娘まで届かなかった。作者報告 2026-12-18）
          if (!cands.length) break;
          const beforeCnt = cntHave2(rule);
          cur = { kind: "count", rule };
          set(pickSlot(cands), t);
          if (cntHave2(rule) > beforeCnt) progressed = true; else break;
        }
        if (cntFires(rule) || progressed) return true;
        if (GUARANTEE_TRIGGERS.includes(rule.trigger)) return true;   // 冒涜者・ねずみ娘は消さず、末尾の安全網で対象を現世に置く（無理ならそこで置き換える）
        return replaceOrphan(rule, slots.filter((s) => s.role === rule.trigger && (!rule.playersOnly || s.id !== undefined || s.extra)));
      };
      const stuck = new Set();
      let guard = 24;
      while (guard-- > 0) {
        kept = computeKept();
        let target = null;
        for (const rule of RULES) { if (!stuck.has(rule) && has(rule.trigger) && reqMissing(rule).length) { target = { kind: "req", rule }; break; } }
        if (!target) for (const rule of CNT_RULES) {
          if (stuck.has(rule) || !rule.trigger || !rule.min || !active(rule)) continue;
          if (!slots.some((s) => s.role === rule.trigger && (!rule.playersOnly || s.id !== undefined || s.extra))) continue;
          if (cntHave2(rule) < rule.min) { target = { kind: "count", rule }; break; }
        }
        if (!target) break;
        const done = target.kind === "req" ? fixReq(target.rule) : fixCnt(target.rule);
        if (!done) stuck.add(target.rule);
        cur = null;
      }
    }
    // ---- 占い師と気まぐれな占い師の同居解消（作者指示 2026-12-10）----
    // 2つが同居する配役になったら、シナジー処理で片方を置き換えて片方だけを残す。直接配られた枠も、墓守シナジー・神官の共存回避と同じ作法で置き換える
    //   （変化から出た枠はその変化先プールから、直接配役の枠は村人へ）。残す側は、偽占い師がいるときは必ず占い師（偽占い師のシナジーは本物の占い師が要る）、それ以外は50%ずつ。
    // 働くのは変化が起きた盤面（闇鍋）だけ。役職固定の枠は動かさない。
    if (slots.some((s) => s.from) && has(SEER_ID) && has(WHIM_ID)) {
      const keepRole = has(FAKE_ID) ? SEER_ID : (Math.random() < 0.5 ? SEER_ID : WHIM_ID);
      const dropRole = keepRole === SEER_ID ? WHIM_ID : SEER_ID;
      const allTrigE = new Set([...triggers, ...countTriggers]);
      const reqActiveE = new Set();   // 発動中の必要役職（置き換え先にすると、そのシナジーが崩れる/新しい義務が生まれるので避ける）
      RULES.forEach((r) => { if (has(r.trigger)) r.required.forEach((q) => reqActiveE.add(q)); });
      const cntSafe = (t, fromRole) => !ONW.SYNERGY_COUNT_RULES.some((r) => {   // 消す役職が支えている個数ルールの最低枚数を、置き換え先でも保てるか
        if (!active(r) || !(r.anyOf || []).includes(fromRole) || (r.anyOf || []).includes(t)) return false;
        return slots.filter((s) => (r.anyOf || []).includes(s.role)).length <= (r.min || 0);
      });
      slots.filter((s) => s.role === dropRole).forEach((slot) => {
        if (locked.has(slot.key)) return;   // 役職固定は動かさない
        let list = slot.from ? ONW.roles.enabledTargets(game, slot.from) : [ONW.ROLE.VILLAGER];
        list = list.filter((t) => t && t !== SEER_ID && t !== WHIM_ID && !allTrigE.has(t) && !reqActiveE.has(t) && !HK_PAIR.includes(t) && t !== "hakamori" && cntSafe(t, dropRole));
        if (!list.length) return;
        const keepCnt = (t) => ONW.SYNERGY_COUNT_RULES.reduce((n, r) => n + (((r.anyOf || []).includes(dropRole) && (r.anyOf || []).includes(t)) ? 1 : 0), 0);   // 消す役職と個数ルールの対象を共有する役職を優先（他のシナジーの最低枚数を壊しにくくするため。墓守シナジーの hkRemove と同じ考え方）
        const best = Math.max(...list.map(keepCnt)), pool = list.filter((t) => keepCnt(t) === best);
        const cnt = (r) => slots.filter((s) => s.role === r).length, min = Math.min(...pool.map(cnt));
        cur = { kind: "cap", rule: SEER_EXCL_RULE };
        set(slot, ONW.utils.randomChoice(pool.filter((r) => cnt(r) === min)));
      });
      if (!has(dropRole)) seerExclusive = { kept: keepRole };
      cur = null;
    }
    enforceBlackFox(false);   // 最終盤面でも黒狐の排他を保つ（後始末・同居解消で排他役職が戻っていないかの安全網。手動配役の同居は対象外のまま）
    // ---- 冒涜者・ねずみ娘の現世保証の安全網（作者報告 2026-12-18「冒涜のシナジーが発動してなくて妖狐がいなかった」）----
    // 個数ルール＋後始末でも届かない盤面（変化枠が他のシナジーで埋まっている・直接配役で変化枠が無い・ケミカルの2枚目候補に
    // trigger がいる等）では、ここで最後に保証する: 墓地の対象カードと入れ替え → 変化枠を書き換え → 直接配役の枠を書き換え →
    // それでも無理なら trigger 自身を置き換える（発狂・単独第三なしの盤面を作らない）。役職固定(locked)は動かさない。
    {
      const GUARANTEE = ONW.SYNERGY_COUNT_RULES.filter((r) => GUARANTEE_TRIGGERS.includes(r.trigger));
      const requiredActive = (role) => RULES.some((q) => has(q.trigger) && q.required.includes(role));
      GUARANTEE.forEach((rule) => {
        if (!trigPresent(rule)) return;
        const haveTarget = () => slots.some((x) => x.id !== undefined && rule.anyOf.includes(x.role));
        if (haveTarget()) return;
        cur = { kind: "count", rule };
        // 1) 墓地（ケミカル候補含む）に対象カードがあれば、現世のカードと入れ替える（構成は変わらない）
        const grave = slots.find((x) => x.id === undefined && rule.anyOf.includes(x.role) && !locked.has(x.key));
        if (grave) {
          const candsS = slots.filter((x) => x.id !== undefined && x.role !== rule.trigger && !rule.anyOf.includes(x.role) && !locked.has(x.key) && bfOk(grave.role, x) && bfOk(x.role, grave));
          const dmgS = (x) => (x.from ? 0 : 8) + (kept.has(x.key) ? 2 : 0) + ((triggers.has(x.role) || countTriggers.has(x.role)) ? 4 : 0) + (supports(x) ? 1 : 0);
          if (candsS.length) {
            const minS = Math.min(...candsS.map(dmgS)), slot = pickSlot(candsS.filter((x) => dmgS(x) === minS));
            note(slot, grave.role);
            const roleA = slot.role, fromA = slot.from;
            slot.role = grave.role; slot.from = grave.from;
            grave.role = roleA; grave.from = fromA;
            game.initialRoles[slot.id] = slot.role; game.currentRoles[slot.id] = slot.role;
            if (slot.from) game.transformFrom[slot.id] = slot.from; else delete game.transformFrom[slot.id];
            game.center[grave.idx] = grave.role;
            if (grave.from) game.centerTransformFrom[grave.idx] = grave.from; else delete game.centerTransformFrom[grave.idx];
            kept.add(slot.key); placed.add(slot.key); kept.delete(grave.key); placed.delete(grave.key);
          }
        }
        // 2) 現世の枠を対象役職に書き換える（変化枠で対象になれる枠 → 直接配役の素の枠 → その他の直接枠、の順。別のシナジーの trigger・必要役職の枠は使わない）
        if (!haveTarget()) {
          const targetFor = (slot) => {
            const pool = slot.from ? ONW.roles.enabledTargets(game, slot.from).filter((t) => rule.anyOf.includes(t)) : rule.anyOf.slice();
            const okPool = pool.filter((t) => bfOk(t, slot) && coexOk(t, slot));
            if (!okPool.length) return null;
            return okPool.includes("fox") ? "fox" : okPool[0];   // 妖狐なら冒涜者・ねずみ娘の両方を満たす
          };
          const score = (slot) => {
            if (!targetFor(slot)) return 99;
            if (slot.from) return kept.has(slot.key) ? 1 : 0;
            if (slot.role === "villager" || slot.role === "werewolf" || slot.role === "madman") return 2;
            return 3;
          };
          const cands = slots.filter((x) => x.id !== undefined && x.role !== rule.trigger && !locked.has(x.key) && !inPair(x)
            && !triggers.has(x.role) && !countTriggers.has(x.role) && !requiredActive(x.role) && score(x) < 99);
          if (cands.length) {
            const min = Math.min(...cands.map(score));
            const slot = pickSlot(cands.filter((x) => score(x) === min));
            set(slot, targetFor(slot));
          }
        }
        // 3) それでも対象を現世に置けないときは、trigger 自身を別の役職に置き換える（黒狐と同居して妖狐を置けない盤面など）
        if (!haveTarget()) {
          slots.filter((x) => (x.id !== undefined || x.extra) && x.role === rule.trigger && !locked.has(x.key)).forEach((slot) => {
            const base = slot.from || "silver_shadow";
            const alt = ONW.roles.enabledTargets(game, base).filter((t) => t !== rule.trigger && !rule.anyOf.includes(t)
              && !triggers.has(t) && !countTriggers.has(t) && !ONW.TRANSFORM_GROUPS[t] && coexOk(t, slot) && bfOk(t, slot));
            set(slot, alt.length ? ONW.utils.randomChoice(alt) : "villager");
          });
        }
        cur = null;
      });
      // 安全網で妖狐を置いたのに占い師がいないときは、光の使徒の変化枠があれば占い師も付ける（妖狐のシナジー）
      if (has("fox") && !has(SEER_ID) && !has(WHIM_ID)) {
        const foxRule = RULES.find((r) => r.trigger === "fox");
        const slot = slots.find((x) => x.from === "light_apostle" && !locked.has(x.key) && x.role !== "fox" && x.role !== "blasphemer" && x.role !== "nezumi_girl"
          && !triggers.has(x.role) && !countTriggers.has(x.role) && ONW.roles.enabledTargets(game, x.from).includes(SEER_ID));
        if (slot && foxRule) { cur = { kind: "req", rule: foxRule }; set(slot, SEER_ID); cur = null; }
      }
    }
    // ---- 狂った狼の保証の安全網（作者報告 2026-12-29「狂った狼のシナジーが動いてません！」）----
    // 通常の必要役職ルールだけでは、置ける変化枠が他のシナジーの必須役職で埋まっている盤面
    // （例: 闇の化身の枠が狂った狼と、黒狐の必須の人狼だけ）や、変化枠の無い直接配役で
    // 狂人・占い師を置けず、狂った狼だけが残ってしまう。作者指定は「狂った狼がいるとき
    // 狂人と占い師も出る（現世・墓地は問わない）」なので、最後にここで保証する:
    // 変化枠でその役職になれる枠 → 直接配役の素の枠 → その他の枠、の順に書き換える。
    // 役職固定(locked)と狂った狼自身は動かさない。候補OFFの役職は無理に置かない。
    {
      const cwRule = RULES.find((r) => r.trigger === "crazy_wolf");
      if (cwRule && has("crazy_wolf")) {
        const reqBase = { madman: "dark_avatar", seer: "light_apostle" };
        const reqActive2 = (role) => RULES.some((q) => q !== cwRule && has(q.trigger) && q.required.includes(role)
          && slots.filter((s) => s.role === role).length <= q.required.filter((x) => x === role).length);
        ["madman", SEER_ID].forEach((req) => {
          const haveReq = req === SEER_ID ? (has(SEER_ID) || has(WHIM_ID)) : has(req);
          if (haveReq) return;
          if ((game.transformOff || []).includes(`${reqBase[req]}:${req}`)) return;   // 候補OFFは尊重する
          const score = (slot) => {
            if (locked.has(slot.key) || slot.role === "crazy_wolf") return 99;
            if (slot.role === "madman" || slot.role === SEER_ID || slot.role === WHIM_ID) return 99;   // もう一方の必須を消さない
            let sc = 0;
            if (slot.from) sc += ONW.roles.enabledTargets(game, slot.from).includes(req) ? 0 : 6;   // その役職になれる変化枠を優先
            else sc += (slot.role === "villager" || slot.role === "werewolf") ? 2 : 4;   // 直接配役は素の枠から
            if (kept.has(slot.key)) sc += 2;
            if (triggers.has(slot.role) || countTriggers.has(slot.role)) sc += 4;
            if (reqActive2(slot.role)) sc += 8;   // 他のシナジーの必須を支える最後の1枚は最後の手段
            if (inPair(slot)) sc += 8;
            return sc;
          };
          const cands = slots.filter((s) => score(s) < 99);
          if (!cands.length) return;
          const min = Math.min(...cands.map(score));
          const slot = pickSlot(cands.filter((s) => score(s) === min));
          cur = { kind: "req", rule: cwRule };
          set(slot, slot.from ? seerSubRole(cwRule, req, slot) : req);   // 占い師は変化枠なら30%気まぐれ置換（既存作法）
          cur = null;
        });
      }
    }
    // ---- スパイ・妖狸の保証の安全網（作者報告 2026-12-31「スパイなのに人狼系2人じゃない」）----
    // 原因は2つ。早とちり等の個数ルールが対象としてスパイ・妖狸を足し直して保証が崩れること（配置側の unmet で防止）と、
    // 直接配役のスパイ・妖狸は replaceTrigger（変化由来の枠だけ）の対象外で、後始末も変化のある盤面でしか働かないこと。
    // 最終盤面で必ず保証する: 墓地の人狼系と入れ替え → 人狼系になれる変化枠・直接配役の素の枠を人狼系に書き換え →
    // それでも2人にできないときはスパイ・妖狸自体を別の役職に変える。役職固定(locked)は動かさない。
    {
      const spyRules = ONW.SYNERGY_COUNT_RULES.filter((r) => r.first && r.playersOnly && r.min);
      const wolfPlayers = () => slots.filter((s) => s.id !== undefined && (ONW.VISIBLE_WOLF || []).includes(s.role)).length;
      const trigSlots = () => slots.filter((s) => (s.id !== undefined || s.extra) && spyRules.some((r) => r.trigger === s.role));
      const allTrig3 = new Set([...triggers, ...countTriggers]);
      const soleSupport = (slot) => {
        const r = slot.role;
        if (RULES.some((q) => has(q.trigger) && q.required.includes(r) && slots.filter((s) => s.role === r).length <= q.required.filter((x) => x === r).length)) return true;
        return ONW.SYNERGY_COUNT_RULES.some((q) => active(q) && q.min && q.anyOf.includes(r)
          && slots.filter((s) => (!q.playersOnly || s.id !== undefined) && q.anyOf.includes(s.role)).length <= q.min);
      };
      const altFor = (slot) => {
        const base = slot.from || (slot.role === "spy" || slot.role === "hayatochiri" ? "light_apostle" : "silver_shadow");
        const alt = ONW.roles.enabledTargets(game, base).filter((t) => t !== slot.role && !spyRules.some((r) => r.trigger === t)
          && !allTrig3.has(t) && !ONW.TRANSFORM_GROUPS[t] && coexOk(t, slot) && bfOk(t, slot)
          && !ONW.SYNERGY_COUNT_RULES.some((r) => r.max && active(r) && r.anyOf.includes(t) && slots.filter((x) => r.anyOf.includes(x.role)).length >= r.max));
        if (!alt.length) return "villager";
        const cnt = (r) => slots.filter((s) => s.role === r).length, min = Math.min(...alt.map(cnt));
        return ONW.utils.randomChoice(alt.filter((r) => cnt(r) === min));
      };
      let replacedTrig = false;
      let guardSpy = 8;
      while (trigSlots().length && wolfPlayers() < 2 && guardSpy-- > 0) {
        const rule = spyRules.find((r) => trigPresent(r)) || spyRules[0];
        cur = { kind: "count", rule };
        let done = false;
        /* 1) 墓地に人狼系があれば、現世のカードと入れ替える（構成は変わらない） */
        const grave = slots.find((x) => x.id === undefined && !x.extra && (ONW.VISIBLE_WOLF || []).includes(x.role) && !locked.has(x.key));
        if (grave) {
          const candsS = slots.filter((x) => x.id !== undefined && !spyRules.some((r) => r.trigger === x.role)
            && !(ONW.VISIBLE_WOLF || []).includes(x.role) && !locked.has(x.key) && bfOk(grave.role, x) && bfOk(x.role, grave));
          if (candsS.length) {
            const dmgS = (x) => (x.from ? 0 : 8) + (kept.has(x.key) ? 2 : 0) + (allTrig3.has(x.role) ? 4 : 0) + (soleSupport(x) ? 8 : 0) + (inPair(x) ? 8 : 0);
            const minS = Math.min(...candsS.map(dmgS)), slot = pickSlot(candsS.filter((x) => dmgS(x) === minS));
            note(slot, grave.role);
            const roleA = slot.role, fromA = slot.from;
            slot.role = grave.role; slot.from = grave.from;
            grave.role = roleA; grave.from = fromA;
            game.initialRoles[slot.id] = slot.role; game.currentRoles[slot.id] = slot.role;
            if (slot.from) game.transformFrom[slot.id] = slot.from; else delete game.transformFrom[slot.id];
            game.center[grave.idx] = grave.role;
            if (grave.from) game.centerTransformFrom[grave.idx] = grave.from; else delete game.centerTransformFrom[grave.idx];
            kept.add(slot.key); placed.add(slot.key); kept.delete(grave.key); placed.delete(grave.key);
            done = true;
          }
        }
        /* 2) 人狼系になれる変化枠（闇の化身）か、直接配役の素の枠（村人・狂人）を人狼系に書き換える。
              光の使徒・銀色の影の変化枠を人狼系にはしない（その場合はスパイ・妖狸自体を変える） */
        if (!done) {
          const wolfOpts = (slot) => {
            const pool = slot.from
              ? ONW.roles.enabledTargets(game, slot.from).filter((t) => (ONW.VISIBLE_WOLF || []).includes(t))
              : (ONW.VISIBLE_WOLF || []).filter((t) => !(game.transformOff || []).includes(`dark_avatar:${t}`));
            return pool.filter((t) => coexOk(t, slot) && bfOk(t, slot));
          };
          const score = (slot) => {
            if (locked.has(slot.key) || spyRules.some((r) => r.trigger === slot.role)) return 99;
            if ((ONW.VISIBLE_WOLF || []).includes(slot.role)) return 99;
            if (!wolfOpts(slot).length) return 99;
            let sc;
            if (slot.from) sc = 0;
            else if (slot.role === "villager" || slot.role === "madman") sc = 2;
            else return 99;
            if (kept.has(slot.key)) sc += 2;
            if (allTrig3.has(slot.role)) sc += 4;
            if (soleSupport(slot)) sc += 8;
            if (inPair(slot)) sc += 8;
            return sc;
          };
          const cands = slots.filter((s) => s.id !== undefined && score(s) < 99);
          if (cands.length) {
            const min = Math.min(...cands.map(score));
            const slot = pickSlot(cands.filter((s) => score(s) === min));
            const unmetReq = (t) => RULES.some((q) => q.trigger === t && q.required.some((x) => x !== t && !has(x)));
            const hayatoTarget = (t) => has("hayatochiri") && ["white_wolf", "forgetful_wolf"].includes(t) ? 0 : 1;
            const cnt = (r) => slots.filter((s) => s.role === r).length;
            const opts = wolfOpts(slot).slice().sort((a, b) => (unmetReq(a) ? 1 : 0) - (unmetReq(b) ? 1 : 0) || hayatoTarget(a) - hayatoTarget(b) || cnt(a) - cnt(b));
            set(slot, opts[0]);
            done = true;
          }
        }
        /* 3) それでも2人にできないときは、スパイ・妖狸自体を別の役職に変える */
        if (!done) {
          const targets = trigSlots().filter((s) => !locked.has(s.key));
          if (!targets.length) { cur = null; break; }
          targets.forEach((slot) => {
            cur = { kind: "count", rule: spyRules.find((r) => r.trigger === slot.role) || rule };
            set(slot, altFor(slot));
          });
          replacedTrig = true;
        }
        cur = null;
      }
      /* スパイ・妖狸を変えたことで相方を失った早とちり・ねずみ娘・天啓者を置き去りにしない */
      if (replacedTrig) {
        ONW.SYNERGY_COUNT_RULES.filter((r) => ["hayatochiri", "nezumi_girl", "oracle"].includes(r.trigger)).forEach((rule) => {
          if (!has(rule.trigger)) return;
          const have = () => slots.filter((s) => (!rule.playersOnly || s.id !== undefined) && rule.anyOf.includes(s.role)).length;
          if (have() >= rule.min) return;
          cur = { kind: "count", rule };
          const unmetReq = (t) => RULES.some((q) => q.trigger === t && q.required.some((x) => x !== t && !has(x)));
          const targetOpts = (slot) => {
            const pool = slot.from ? ONW.roles.enabledTargets(game, slot.from).filter((t) => rule.anyOf.includes(t)) : rule.anyOf.slice();
            return pool.filter((t) => !spyRules.some((r) => r.trigger === t) && !unmetReq(t) && coexOk(t, slot) && bfOk(t, slot));
          };
          const score = (slot) => {
            if (locked.has(slot.key) || slot.role === rule.trigger || rule.anyOf.includes(slot.role)) return 99;
            if (!targetOpts(slot).length) return 99;
            let sc;
            if (slot.from) sc = 0;
            else if (slot.role === "villager" || slot.role === "werewolf" || slot.role === "madman") sc = 2;
            else sc = 4;
            if (kept.has(slot.key)) sc += 2;
            if (allTrig3.has(slot.role)) sc += 4;
            if (soleSupport(slot)) sc += 8;
            if (inPair(slot)) sc += 8;
            return sc;
          };
          const cands = slots.filter((s) => (!rule.playersOnly || s.id !== undefined) && score(s) < 99);
          if (cands.length) {
            const min = Math.min(...cands.map(score));
            const slot = pickSlot(cands.filter((s) => score(s) === min));
            const cnt = (r) => slots.filter((s) => s.role === r).length;
            const opts = targetOpts(slot).slice().sort((a, b) => cnt(a) - cnt(b));
            set(slot, opts.includes("fox") ? "fox" : opts[0]);
          } else {
            slots.filter((s) => s.role === rule.trigger && !locked.has(s.key)).forEach((slot) => set(slot, altFor(slot)));
          }
          cur = null;
        });
      }
    }
    // ---- 最終の盤面でシナジーを判定して記録する（デバッグモードの結果画面「シナジー情報」用）----
    const present = (r) => slots.filter((s) => s.role === r).length;
    const canMake = (list) => slots.some((s) => s.from && roles.enabledTargets(game, s.from).some((t) => list.includes(t)));
    const why = () => null;   // 理由の文章は出さない（✘ だけで伝わる）
    const addsOf = (list) => list.map((e) => ({ slot: e.slot, from: rname(e.from), base: e.base ? rname(e.base) : null, role: rname(e.role) }));
    const out = [];
    RULES.forEach((rule) => {
      if (!has(rule.trigger)) return;
      const need = {}; rule.required.forEach((q) => { need[q] = (need[q] || 0) + 1; });
      const items = Object.keys(need).map((q) => {
        const mine = slog.filter((e) => e.rule === rule && e.kind === "req" && (e.role === q || (q === SEER_ID && e.role === WHIM_ID && rule.trigger !== FAKE_ID))), have = q === SEER_ID ? Math.max(present(q), (rule.trigger !== FAKE_ID && present(WHIM_ID)) ? 1 : 0) : present(q);   // 占い師の必須は、気まぐれな占い師で満たした場合も「ある」として数える（偽占い師のシナジーは除く）
        const other = !mine.length && slog.some((e) => e.kind === "req" && e.role === q);
        return { role: rname(q), need: need[q], have, state: have < need[q] ? "fail" : mine.length ? "added" : other ? "shared" : "already", adds: addsOf(mine), reason: have < need[q] ? why([q]) : null };
      });
      out.push({ trigger: rname(rule.trigger), holders: slots.filter((s) => s.role === rule.trigger).map(lbl), items });
    });
    ONW.SYNERGY_COUNT_RULES.forEach((rule) => {
      if (!active(rule)) return;
      if (rule.playersOnly && !trigPresent(rule)) return;   // playersOnly はプレイヤーが持っているときだけ（処理側と同じ）
      const adds = slog.filter((e) => e.rule === rule && e.kind === "count"), caps = slog.filter((e) => e.rule === rule && e.kind === "cap");
      const found = slots.filter((s) => (!rule.playersOnly || s.id !== undefined) && rule.anyOf.includes(s.role)), have = found.length;
      const over = !!rule.max && have > rule.max;
      if (!rule.min && !caps.length && !over) return;   // 上限だけのルールで何も起きていないなら出さない
      const state = have < rule.min ? "fail" : over ? "over" : adds.length ? "added" : caps.length ? "capped" : "already";
      out.push({
        trigger: rule.trigger ? rname(rule.trigger) : "（常時）", holders: rule.trigger ? slots.filter((s) => s.role === rule.trigger).map(lbl) : [],
        count: { label: rule.label || "", n: rule.anyOf.length, anyOf: rule.anyOf.map(rname), min: rule.min || 0, max: rule.max || null, have, found: found.map((s) => rname(s.role)), state, adds: addsOf(adds), caps: addsOf(caps), reason: state === "fail" ? why(rule.anyOf) : state === "over" ? "減らせる枠がありませんでした（最初から配役に入れた枠・役職固定は動かしません）" : null },
      });
    });
    {   // 霊媒師シナジー（パック）の記録
      const adds = slog.filter((e) => e.rule === MEDIUM_PACK_RULE);
      const found = slots.filter((s) => ["trailblazer", "sheriff", "vanity", "mimic_wolf"].includes(s.role));
      if (has("medium") && (adds.length || found.length)) out.push({
        trigger: rname("medium"), holders: slots.filter((s) => s.role === "medium").map(lbl),
        count: { label: "昼に死亡者を出せる役職", n: 4, anyOf: ["trailblazer", "sheriff", "vanity", "mimic_wolf"].map(rname), min: 1, max: null, have: found.length, found: found.map((s) => rname(s.role)), state: found.length ? (adds.length ? "added" : "already") : "fail", adds: addsOf(adds), caps: [], reason: null },
      });
    }
    {   // 墓守シナジー（確率ルール）の記録。have は枚数ではなく「出ている種類の数」（0か1が正常。2は置き換えられる枠が無く両方残った場合）
      const adds = slog.filter((e) => e.rule === HAKAMORI_PAIR_RULE && e.kind === "count");
      const caps = slog.filter((e) => e.rule === HAKAMORI_PAIR_RULE && e.kind === "cap");
      if (has("hakamori") && game.hakamoriPair) {
        const kinds = HK_PAIR.filter((r) => has(r));
        const state = kinds.length === 1 ? ((adds.length || caps.length) ? "added" : "already") : kinds.length === 0 ? (caps.length ? "capped" : "already") : "over";
        out.push({
          trigger: rname("hakamori"), holders: slots.filter((s) => s.role === "hakamori").map(lbl),
          count: { label: "墓荒らしかパッチのどちらか（50%でどちらか1種・50%で両方なし）", n: 2, anyOf: HK_PAIR.map(rname), min: 0, max: 1, have: kinds.length, found: kinds.map(rname), state, adds: addsOf(adds), caps: addsOf(caps), reason: state === "over" ? "置き換えられる枠がありませんでした（役職固定など）" : null },
        });
      }
    }
    {   // 銀狼→スクリューガム（確率ルール）の記録
      const adds = slog.filter((e) => e.rule === SILVER_GUM_RULE);
      if (has("silver_wolf") && silverGumLot) out.push({
        trigger: rname("silver_wolf"), holders: slots.filter((s) => s.role === "silver_wolf").map(lbl),
        count: { label: "スクリューガム（50%で追加）", n: 1, anyOf: ["screw_gum"].map(rname), min: 0, max: null, have: present("screw_gum"), found: has("screw_gum") ? [rname("screw_gum")] : [], state: silverGumLot.fired ? "added" : "already", adds: addsOf(adds), caps: [], reason: null },
      });
    }
    {   // 黒狐→キツネ狩り（確率ルール）の記録
      const adds = slog.filter((e) => e.rule === BLACK_HUNTER_RULE);
      if (has("black_fox") && blackHunterLot) out.push({
        trigger: rname("black_fox"), holders: slots.filter((s) => s.role === "black_fox").map(lbl),
        count: { label: "キツネ狩り（40%で追加）", n: 1, anyOf: ["kitsune_hunter"].map(rname), min: 0, max: null, have: present("kitsune_hunter"), found: has("kitsune_hunter") ? [rname("kitsune_hunter")] : [], state: blackHunterLot.fired ? "added" : "already", adds: addsOf(adds), caps: [], reason: null },
      });
    }
    {   // シンデレラ→魔法使い（確率ルール）の記録
      const adds = slog.filter((e) => e.rule === CINDERELLA_MAGICIAN_RULE);
      if (has("cinderella") && cinderellaMagicianLot) out.push({
        trigger: rname("cinderella"), holders: slots.filter((s) => s.role === "cinderella").map(lbl),
        count: { label: "魔法使い（30%で追加）", n: 1, anyOf: ["magician"].map(rname), min: 0, max: null, have: present("magician"), found: has("magician") ? [rname("magician")] : [], state: cinderellaMagicianLot.fired ? "added" : "already", adds: addsOf(adds), caps: [], reason: null },
      });
    }
    {   // 黒狐の闇鍋排他の記録（手動配役どうしの同居は対象外なので、置き換えが起きたか、変化から出た分が残っているときだけ出す）
      const caps = slog.filter((e) => e.rule === BLACK_FOX_RULE && e.kind === "cap");
      const bfSlots = slots.filter((s) => s.role === "black_fox");
      const exclSlots = slots.filter((s) => BF_EXCL.includes(s.role));
      const violation = bfSlots.length > 0 && (bfSlots.length > 1 || exclSlots.length > 0) && [...bfSlots, ...exclSlots].some((s) => s.from);   // 黒狐・排他役職の全部が手動配役なら対象外（違反に数えない）
      if (has("black_fox") && (caps.length || violation)) {
        const foundSlots = [...bfSlots, ...exclSlots];
        out.push({
          trigger: rname("black_fox"), holders: bfSlots.map(lbl),
          count: { label: "黒狐の闇鍋排他（妖狐・子狐・背徳者・狐狼・冒涜者と一緒に出ず、黒狐も1人まで）", n: 6, anyOf: ["black_fox", ...BF_EXCL].map(rname), min: 0, max: 1, have: foundSlots.length, found: foundSlots.map((s) => rname(s.role)), state: violation ? "over" : "capped", adds: [], caps: addsOf(caps), reason: violation ? "置き換えられる枠がありませんでした（役職固定など）" : null },
        });
      }
    }
    {   // 占い師と気まぐれな占い師の同居不可の記録
      if (seerExclusive) out.push({
        trigger: rname(SEER_ID), holders: slots.filter((s) => s.role === SEER_ID).map(lbl),
        count: { label: "占い師と気まぐれな占い師は同時に出ない", n: 2, anyOf: [SEER_ID, WHIM_ID].map(rname), min: 0, max: 1, have: (has(SEER_ID) ? 1 : 0) + (has(WHIM_ID) ? 1 : 0), found: [SEER_ID, WHIM_ID].filter((r) => has(r)).map(rname), state: "capped", adds: [], caps: addsOf(slog.filter((e) => e.rule === SEER_EXCL_RULE)), reason: null },
      });
      else if (slots.some((s) => s.from) && has(SEER_ID) && has(WHIM_ID)) out.push({
        trigger: rname(SEER_ID), holders: slots.filter((s) => s.role === SEER_ID).map(lbl),
        count: { label: "占い師と気まぐれな占い師は同時に出ない", n: 2, anyOf: [SEER_ID, WHIM_ID].map(rname), min: 0, max: 1, have: 2, found: [SEER_ID, WHIM_ID].filter((r) => has(r)).map(rname), state: "over", adds: [], caps: [], reason: "置き換えられる枠がありませんでした（役職固定など）" },
      });
    }
    if (seerWhimSub > 0) {   // 占い師必須の30%気まぐれ置き換えの記録
      out.push({
        trigger: rname(WHIM_ID), holders: slots.filter((s) => s.role === WHIM_ID).map(lbl),
        count: { label: "占い師の代わりに気まぐれな占い師（30%）", n: 1, anyOf: [WHIM_ID].map(rname), min: 0, max: null, have: present(WHIM_ID), found: [rname(WHIM_ID)], state: "added", adds: addsOf(slog.filter((e) => e.kind === "req" && e.role === WHIM_ID)), caps: [], reason: null },
      });
    }
    // 確率シナジーの抽選結果を確定する（ガイドの「現在の配役」で、この試合で発動したかどうかを出すための記録）
    if (game.hakamoriPair) { const kinds = HK_PAIR.filter((r) => has(r)).length; game.synLottery.hakamori = { fired: kinds <= 1, mode: game.hakamoriPair.mode, role: game.hakamoriPair.role }; }
    game.synLottery.silverGum = silverGumLot;
    game.synLottery.blackFoxHunter = blackHunterLot;
    game.synLottery.cinderellaMagician = cinderellaMagicianLot;
    game.synLottery.seerSub = { fired: seerWhimSub > 0, count: seerWhimSub };
    game.synergyLog = out;
  };

  /**
   * 闇鍋シナジー(本家 YAMINABE_TRANSFORM_SYNERGY_RULES のうち、このWeb版にある役職の分)。
   * 闇鍋 = 光の使徒・闇の化身・銀色の影の変化。変化が終わった盤面(プレイヤー+墓地)に trigger がいるとき、
   * required の役職も最低1枚は盤面に出す。足りなければ「変化役から変化した枠」のうち、
   * その役職に変化できるものを1つ選んで置き換える(変化していない枠は動かさないので、設定した配役の枚数は変わらない)。
   */
  ONW.SYNERGY_RULES = [
    { trigger: ONW.ROLE.WHITE_WOLF,     required: [ONW.ROLE.VILLAGER, ONW.ROLE.SEER] },
    { trigger: ONW.ROLE.FORGETFUL_WOLF, required: [ONW.ROLE.VILLAGER], priority: [ONW.ROLE.VILLAGER] },   // 村人自認の役職(ONW.SELF_AS_VILLAGER)が出るときの村人は優先度高め（applySynergy が他のシナジーより先に確保する。自認村人の役職を足したときは自動で同じ扱い）
    { trigger: ONW.ROLE.ASSASSIN,       required: [ONW.ROLE.MERLIN] },   // アサシンが出る闇鍋には、狙う相手のマーリンも最低1枚出す
    { trigger: ONW.ROLE.MERLIN,         required: [ONW.ROLE.ASSASSIN], priority: [ONW.ROLE.ASSASSIN] }, // マーリンが出る闇鍋には、狙うアサシンも最低1枚出す（アサシン↔マーリンの相互シナジー）
    { trigger: ONW.ROLE.WOLF_DREAMER,   required: [ONW.ROLE.WEREWOLF] },                        // 狼夢人が出る闇鍋には、人狼も最低1枚出す
    { trigger: ONW.ROLE.WOLF_MARKED,    required: [ONW.ROLE.VILLAGER, ONW.ROLE.WEREWOLF, ONW.ROLE.SEER], priority: [ONW.ROLE.VILLAGER] },     // 狼憑きが出る闇鍋には、村人・人狼・占い師も最低1枚ずつ出す（占われて「人狼」と出るのが活きる盤面）
    { trigger: ONW.ROLE.MAPO_WOLF,      required: [ONW.ROLE.TOFU_WOLF] },                        // 麻婆の人狼が出る闇鍋には、豆腐の人狼も必ず出す（豆腐の人狼がいても麻婆が必ず出るわけではない）
    { trigger: ONW.ROLE.NEGI_WOLF,      required: [ONW.ROLE.TOFU_WOLF] },                        // 葱の人狼が出る闇鍋には、豆腐の人狼も必ず出す（豆腐の人狼がいても葱が必ず出るわけではない）

    { trigger: ONW.ROLE.FAKE_SEER,      required: [ONW.ROLE.SEER] },                             // 偽占い師が出る闇鍋には、占い師も最低1枚出す（偽占い師の結果は占い師と見比べて初めて意味が出る。マイクラ版 YAMINABE の偽占い師シナジー）
    { trigger: ONW.ROLE.VANITY,         required: [ONW.ROLE.SHERIFF] },                          // ヴァニティが出る闇鍋には、保安官も最低1枚出す（マイクラ版 YAMINABE_TRANSFORM_SYNERGY_RULES の { trigger: VANITY, required: [SHERIFF] }。変化枠のヴァニティに保安官を確保する ensureLightSheriffForTransformedVanity も、Web版では SYNERGY_RULES が変化枠経由で必須役職を置く仕組みなので、この1行が両方に相当する）
    { trigger: ONW.ROLE.REBEL_MADMAN,   required: [ONW.ROLE.DICTATOR] },                       // 反逆の狂人が出る闇鍋には、独裁者も最低1枚出す（反転させるクーデターの相手がいないと活きない。マイクラ版 YAMINABE の反逆の狂人シナジー）
    { trigger: ONW.ROLE.BLACK_WOLF_MADMAN, required: [ONW.ROLE.WEREWOLF, ONW.ROLE.SEER] },   // 黒子の狂人が出る闇鍋には、人狼と占い師も最低1枚ずつ出す（占われて「人狼」と出るのが活きる盤面。マイクラ版 YAMINABE の黒子の狂人シナジー）
    { trigger: ONW.ROLE.MAD_QUEEN,      required: [ONW.ROLE.QUEEN] },                            // 狂った女王が出る闇鍋には、女王も最低1枚出す（村人陣営に「女王」と通知される相手がいないと狂った女王が活きない。マイクラ版 YAMINABE の狂った女王シナジー）
    { trigger: ONW.ROLE.FOX,            required: [ONW.ROLE.SEER] },                             // 妖狐が出る闇鍋には、占い師も最低1枚出す（妖狐は占われて呪殺されるため。マイクラ版 YAMINABE の妖狐シナジー）
    { trigger: ONW.ROLE.FOX_MARKED,     required: [ONW.ROLE.SEER, ONW.ROLE.FOX, ONW.ROLE.VILLAGER], priority: [ONW.ROLE.VILLAGER] },   // 狐憑きが出る闇鍋には、占い師・妖狐・村人も最低1枚ずつ出す（占われて「妖狐」と出る相手と、本物の妖狐。自分を村人だと思い込む狐憑きに、本物の村人が1人は並ぶように）
    { trigger: ONW.ROLE.FANATIC,        required: [ONW.ROLE.FOX, ONW.ROLE.SEER] },               // 背徳者が出る闇鍋には、ご主人の妖狐と占い師も最低1枚ずつ出す（妖狐を呪殺できる占い師がいる盤面にする）
    { trigger: ONW.ROLE.KITSUNE_WOLF,   required: [ONW.ROLE.FOX] },                              // 狐狼が出る闇鍋には、妖狐も最低1枚出す（狐狼が「妖狐が誰か分かる」能力の相手がいる盤面にする。作者指定 2026-12-10）
    { trigger: ONW.ROLE.KOGITSUNE,      required: [ONW.ROLE.FOX] },                              // 子狐が出る闇鍋には、妖狐も最低1枚出す（現世にいるとは限らない＝通常の必須役職ルールどおり。作者指定 2026-12-10）
    { trigger: "black_fox",            required: [ONW.ROLE.SEER, ONW.ROLE.WEREWOLF] },
    { trigger: "crazy_wolf",           required: [ONW.ROLE.MADMAN, ONW.ROLE.SEER] },          // 狂った狼が出る闇鍋には、狂人と占い師も最低1枚ずつ出す（現世・墓地は問わない。作者指定 2026-12-28。占い師は30%気まぐれ置換・気まぐれでの充足は既存作法どおり。役職ファイルが後から読み込まれるので trigger は文字列）          // 黒狐が出る闇鍋には、占い師と人狼も最低1枚ずつ出す（占い師は気まぐれな占い師にのみ呪殺されるため。30%気まぐれ置換・気まぐれでの充足は既存作法どおりで、偽占い師の例外には当たらない。作者指定 2026-12-11、人狼追加は2026-12-12。役職ファイルが後から読み込まれるので trigger は文字列）
    { trigger: ONW.ROLE.PRINCESS,       required: [ONW.ROLE.VILLAGER, ONW.ROLE.QUEEN], priority: [ONW.ROLE.VILLAGER] },   // 姫君が出る闇鍋には、村人（自認村人の相方）と女王も最低1枚ずつ出す（マイクラ版 YAMINABE の姫君シナジー。昇格する相手・夜に姫君を知る女王がいる盤面）
    { trigger: ONW.ROLE.MAD_PRIEST,     required: [ONW.ROLE.GOD] },                              // 狂った神官が出る闇鍋にも、銀色の影から変化した神を最低1枚出す（マイクラ版 ensureSilverGodForPriest は PRIEST・MAD_PRIEST の両方が対象）
    { trigger: ONW.ROLE.PRIEST,         required: [ONW.ROLE.GOD] },                              // 神官が出る闇鍋には、銀色の影から変化した神も最低1枚出す（神官は神がいてこそ働く。マイクラ版 YAMINABE の ensureSilverGodForPriest）
    { trigger: ONW.ROLE.AA,             required: [ONW.ROLE.KEYMASTER] },                        // A.A.が出る闇鍋には、鍵師も最低1枚出す（A.A.は鍵師にロックされて初めて役職変化が通る。マイクラ版 YAMINABE_TRANSFORM_SYNERGY_RULES）
    { trigger: ONW.ROLE.MASON,          required: [ONW.ROLE.MASON, ONW.ROLE.MASON] },           // 共有者が出る闇鍋には、光の使徒から変化した共有者を合わせて最低2枚出す（共有者が1人だけにならない）
    { trigger: "twins",                required: ["twins", "twins"] },                          // 双子が出る闇鍋には、光の使徒から変化した双子を合わせて最低2枚出す（双子が1人だけにならない。作者指定 2026-12-12。役職ファイルが後から読み込まれるので trigger は文字列）
    { trigger: ONW.ROLE.HOTARU,         required: [ONW.ROLE.TRAILBLAZER, ONW.ROLE.SILVER_WOLF] },   // ホタルが出る闇鍋には、開拓者と銀狼も最低1枚ずつ出す（開拓者を知る通知・サムの銀狼への通知が活きる盤面。マイクラ版 YAMINABE_TRANSFORM_SYNERGY_RULES）
    { trigger: ONW.ROLE.SCREW_GUM,      required: [ONW.ROLE.SILVER_WOLF] },   // スクリューガムが出る闇鍋には、銀狼も最低1枚出す（ハッキングを失敗させる相手がいないと活きない。マイクラ版 YAMINABE_TRANSFORM_SYNERGY_RULES）
  ];
  /** 闇鍋シナジー一覧。SYNERGY_RULES に、自認村人の役職(ONW.SELF_AS_VILLAGER)で村人のルールがまだ無いものを自動で足す（優先度高め）。新しい自認村人の役職を足しても、村人が出るシナジーが自動でつく */
  roles.synergyRules = function () {
    const list = ONW.SYNERGY_RULES.slice();
    (ONW.SELF_AS_VILLAGER || []).forEach((r) => {
      if (!list.some((q) => q.trigger === r && q.required.includes(ONW.ROLE.VILLAGER))) list.push({ trigger: r, required: [ONW.ROLE.VILLAGER], priority: [ONW.ROLE.VILLAGER] });
    });
    return list;
  };
  /**
   * 闇鍋シナジー（個数ルール）: trigger がいるとき、anyOf のどれかの役職が合計 min 枚以上 max 枚以下、盤面(プレイヤー+墓地)に出る（max は変化役から変化した枠だけ減らせる）。
   * 後覚者は「最終的な役職」を知る役職なので、役職を動かす怪盗・いたずらっ子・グレムリン・ドッペルゲンガー・シャッフラーが2枚以上ないと能力が活きない。
   */
  /**
   * 麻婆豆腐(豆腐の人狼の3票)に対抗できる役職の候補。麻婆の人狼が出る闇鍋には、このうちどれか1枚が必ず盤面(プレイヤー+墓地)に出る。
   *   市長=2票で同数まで持っていける / 番犬=票数に関係なく噛み殺せる / 保安官=票数に関係なく執行できる / 交換者=票数を入れ替えて吊れる / 独裁者=票数に関係なく吊れる
   * 今後候補を足すときは、ここに役職を1つ足すだけ（光の使徒の変化先である役職に限る）。
   */
  ONW.MAPO_COUNTER_ROLES = [ONW.ROLE.MAYOR, ONW.ROLE.WATCHDOG, ONW.ROLE.DOG_MADMAN, ONW.ROLE.SHERIFF, ONW.ROLE.EXCHANGER, ONW.ROLE.DICTATOR];
  /** 夜（と朝のうち）に能力を使うと ONW.observeNote に記録される役職を、各役職ファイルの info.observe から集める（詩人・観測の人狼の闇鍋シナジー用）。
   *  info.observe = "player"（プレイヤーを対象に選ぶ。詩人にも観測の人狼にも見える）/ "grave"（墓地だけを対象にする。観測の人狼にだけ見える）。
   *  kind = "poet"（"player" だけ）/ "observer"（"player" と "grave"）。役職を足したら、observeNote を呼ぶ役職の info に observe を付けるだけで、シナジー・wikiの一覧に自動で入る */
  ONW.observableRoles = (kind) => ONW.sortByRoleOrder(Object.keys(ONW.ROLE_INFO).filter((r) => {
    const o = (ONW.ROLE_INFO[r] || {}).observe;
    return kind === "poet" ? o === "player" : (o === "player" || o === "grave");
  }));
  /** 封印の効果を受ける役職（マイクラ版 YAMINABE_SEAL_TARGET_ROLES のうち、このWeb版にある役職）。各役職ファイルの info.sealTarget: true から自動で作る（ROLE_ORDER 順）。
   *  封印の狂人が出る闇鍋には、このうち最低3枚が盤面(プレイヤー+墓地)に出る。今後Web版に役職を足す・移植するときは、マイクラ版の一覧に入っている役職の info に sealTarget: true を付けるだけでよい（docs/seal-target.md） */
  Object.defineProperty(ONW, "SEAL_TARGET_ROLES", { configurable: true, enumerable: true, get() { return ONW.sortByRoleOrder(Object.keys(ONW.ROLE_INFO || {}).filter((r) => ONW.ROLE_INFO[r].sealTarget === true)); } });
  /** 黄泉が断ち切れる「状態」が付く役職（マイクラ版 YAMINABE_YOMI_TARGET_ROLES のうち Web版にある役職。ない役職は、Web版に入ったときに足す）。黄泉が出る闇鍋に最低3枚 */
  ONW.YOMI_TARGET_ROLES = ["shuffler", "reverser", "pure_lover", "evil_woman", "cupid", "nanoka", "executioner", "avenger", "love_tanner", "exchanger", "mad_exchanger", "goranshin", "icarus", "fairy", "carmen", "muzzle_madman", "servant", "freeter", "silver_wolf", "forgetful_wolf", "wolf_dreamer", "gremlin", "chesed", "thread_spinner", "matthias", "boar_madman", "bartender", "agent", "elfrinde"];   // マイクラ版 YAMINABE_YOMI_TARGET_ROLES を丸ごと（Web版にない役職は下の synergy で自動で除かれ、Web版に入った時点で自動で入る。役職を足したときにここを触る必要はない）
  /** 鍵師・A.A.の闇鍋シナジーの対象（マイクラ版 YAMINABE_KEYMASTER_TARGET_ROLES = YAMINABE_AA_TARGET_ROLES を丸ごと）。Web版にない役職は自動で除かれ、Web版に入った時点で自動で対象になる（役職を足したときにここを触る必要はない）。コスプレイヤーなど後から読み込まれる役職は文字列 */
  ONW.KEYMASTER_TARGET_ROLES = ["troublemaker", "robber", "relic_robber", "cosplayer", "major", "doppelganger", "shuffler", "gremlin", "matthias", "elfrinde", "beggar", "eraser_wolf", "magician", "silver_wolf", "hotaru"];   // 蜃気狼(mirage_wolf)は入れない: 役職変化の能力も鍵師のロックの対象もない（マイクラ版の一覧には入っているが、Web版では対象外）
  /** レンの闇鍋シナジーの対象（マイクラ版 YAMINABE_REN_CHANGER_ROLES）: 鍵師の対象リストから蜃気狼・銀狼・エルフリンデを除き、コピリストを加えたもの。Web版の鍵師リストは元々蜃気狼を含まないので、銀狼とエルフリンデを除いてコピリスト（未移植・文字列のまま）を加える */
  ONW.REN_CHANGER_ROLES = [...ONW.KEYMASTER_TARGET_ROLES.filter((r) => r !== "silver_wolf" && r !== "elfrinde"), "copylist"];
  /** カルメンの闇鍋シナジーの対象（マイクラ版 YAMINABE_CARMEN_TARGET_ROLES を丸ごと。夜能力・昼能力を持つ村人陣営の役職）。Web版にない役職は自動で除かれ、入った時点で自動で対象になる */
  /** スティーブを倒せる「模倣先」の候補（模倣の人狼がこれを模倣すると、人狼陣営から村人のスティーブを執行・噛殺・独裁処刑できる）。保安官・番犬・独裁者が村人陣営に1人いるだけでは、スティーブを狙う側がいない。
   *  ヴァニティなど、あとからWeb版に入る役職はここに名前を足しておけば、Web版に入った時点で自動で候補に入る。 */
  ONW.STEVE_KILL_TARGETS = ["sheriff", "watchdog", "dog_madman", "dictator", "vanity"];
  /** スティーブが出る闇鍋で「スティーブを倒せる側」として数える役職（この中から最低2枚）。模倣の人狼（模倣保安官・模倣番犬・模倣独裁者になる）・番犬・独裁者・道化の爆弾魔。ヴァニティはWeb版に入った時点で自動で入る */
  ONW.STEVE_KILLER_ROLES = ["mimic_wolf", "watchdog", "dog_madman", "dictator", "jester_bomber", "vanity"];
  ONW.CARMEN_TARGET_ROLES = ["seer", "whimsical_seer", "robber", "relic_robber", "troublemaker", "doppelganger", "visitor", "major", "finger_reader", "sense_seer", "libra", "sheriff", "dictator", "exchanger", "thief", "freeter", "fairy", "goranshin", "icarus", "knight", "trailblazer", "moses", "psychologist", "medium", "hokma"];
  /** 名前の一覧から、いまWeb版にある役職だけを ROLE_ORDER 順で返す */
  ONW.existingRoles = (names) => ONW.sortByRoleOrder(names.filter((r) => ONW.ROLE_INFO[r]));
  ONW.SYNERGY_COUNT_RULES = [
    { trigger: ONW.ROLE.INSOMNIAC, label: "役職を変える役職", anyOf: [ONW.ROLE.ROBBER, ONW.ROLE.TROUBLEMAKER, ONW.ROLE.GREMLIN, ONW.ROLE.DOPPELGANGER, ONW.ROLE.SHUFFLER], min: 2, max: 2 },   // シャッフラー(役職を変える)も数える（マイクラ版 YAMINABE の後覚者シナジーに SHUFFLER が入っている）
    { trigger: ONW.ROLE.KEYMASTER, label: "ロック対象の役職変化系", get anyOf() { return ONW.existingRoles(ONW.KEYMASTER_TARGET_ROLES); }, min: 2 },   // 鍵師が出る闇鍋には、ロックの対象になる役職変化系（マイクラ版 YAMINABE_KEYMASTER_TARGET_ROLES）を合わせて最低2枚出す。対象は ONW.KEYMASTER_TARGET_ROLES から自動（Web版にある役職だけ・新しく入った役職は自動で入る）   // 鍵師が出る闇鍋には、ロックの対象になる役職変化系（怪盗・いたずらっ子・墓荒らし・コスプレイヤー・ドッペルゲンガー・シャッフラー・グレムリン。コスプレイヤーは役職ファイルが後から読み込まれるので文字列で書く）を合わせて最低2枚出す（マイクラ版 YAMINABE の鍵師シナジー: YAMINABE_KEYMASTER_TARGET_ROLES を2枚。Web版にある役職の分）
    { trigger: ONW.ROLE.AA, label: "A.A.が弾く役職変化系", get anyOf() { return ONW.existingRoles(ONW.KEYMASTER_TARGET_ROLES); }, min: 2 },   // A.A.が出る闇鍋には、A.A.の力（役職変化を弾く）が活きる役職変化系を合わせて最低2枚出す（マイクラ版 YAMINABE_AA_TARGET_ROLES = 鍵師と同じ一覧。自動）   // A.A.が出る闇鍋には、A.A.の力（役職変化を弾く）が活きる役職変化系を合わせて最低2枚出す（マイクラ版 YAMINABE_AA_TARGET_ROLES = 鍵師と同じ一覧を2枚）
    { trigger: ONW.ROLE.POET, label: "詩人が見られる役職", get anyOf() { return ONW.observableRoles("poet"); }, min: 2 },   // 詩人が出る闇鍋には、詩人の通知に出る役職（夜に対象を選ぶ能力を使い ONW.observeNote に記録される役職。墓地だけを対象にする墓荒らしは除く）を合わせて最低2枚。対象は各役職ファイルの info.observe（"player"）から自動で作る＝役職を足すときは observeNote を呼ぶ役職に info.observe を付ける
    { trigger: ONW.ROLE.OBSERVER_WOLF, label: "観測の人狼が見られる役職", get anyOf() { return ONW.observableRoles("observer"); }, min: 2 },   // 観測の人狼が出る闇鍋には、観測結果に出る役職（info.observe が "player" か "grave"。墓荒らしなど墓地だけを対象にする役職も含む）を合わせて最低2枚（詩人と同じ考え方。個数は詩人と同じ2枚）
    { trigger: ONW.ROLE.HEARTBREAKER, label: "恋人系役職", anyOf: [ONW.ROLE.EVIL_WOMAN, ONW.ROLE.PURE_LOVER, ONW.ROLE.CUPID], min: 1, unlessLover: true },   // 恋人(重複役職)が最初から配られているときは足さない（変化候補でOFFの役職は出ない）
    { trigger: ONW.ROLE.MAPO_WOLF, label: "麻婆対抗役", get anyOf() { return ONW.MAPO_COUNTER_ROLES; }, min: 1, force: true },   // 麻婆の人狼が出る闇鍋には、麻婆豆腐(豆腐の人狼の3票)に対抗できる役職を最低1枚出す（現世でも墓地でもよい）。候補は ONW.MAPO_COUNTER_ROLES に足す
    { trigger: ONW.ROLE.SEAL_MADMAN, label: "封印作用のある役職", get anyOf() { return ONW.SEAL_TARGET_ROLES; }, min: 3 },   // 封印の狂人が出る闇鍋には、封印の効果を受ける役職を最低3枚出す（マイクラ版 YAMINABE の封印の狂人シナジー: YAMINABE_SEAL_TARGET_ROLES を3枚。Web版にある役職の分）
    { trigger: "elfrinde", label: "封印作用のある役職", get anyOf() { return ONW.SEAL_TARGET_ROLES.filter((r) => r !== "elfrinde"); }, min: 3 },   // エルフリンデが出る闇鍋にも、封印の効果を受ける役職を最低3枚出す（マイクラ版 YAMINABE_ELFRINDE_TARGET_ROLES = 封印の対象からエルフリンデ自身を除いたもの。自分を数えて条件を満たさないため。エルフリンデは役職ファイルが後から読み込まれるので trigger は文字列）
    { trigger: "moses", label: "能力を使われる役職", get anyOf() { return ONW.SEAL_TARGET_ROLES.filter((r) => r !== "moses"); }, min: 4 },   // モーゼスが出る闇鍋には、能力を使われる（選ばれて票が増える）役職を最低4枚出す（マイクラ版 YAMINABE の優先度なしシナジー: YAMINABE_MOSES_TOUCH_ROLES = 封印の対象からモーゼス自身を除いたものを4枚。Web版にある役職の分。モーゼスは役職ファイルが後から読み込まれるので trigger は文字列で書く。対象は info.sealTarget から自動）
    { trigger: "yomi", label: "状態が付く役職", get anyOf() { return ONW.existingRoles(ONW.YOMI_TARGET_ROLES); }, min: 3 },   // 黄泉が出る闇鍋には、断ち切れる状態（反転・恋人・シャッフラー・各役職の対象・思い込みなど）が付く役職を最低3枚出す（マイクラ版 YAMINABE の黄泉シナジー: YAMINABE_YOMI_TARGET_ROLES を3枚。Web版にある役職の分）。黄泉は役職ファイルが後から読み込まれるので trigger は文字列
    { trigger: "carmen", label: "囁く相手になる役職", get anyOf() { return ONW.existingRoles(ONW.CARMEN_TARGET_ROLES); }, min: 2 },   // カルメンが出る闇鍋には、囁かれて夜能力・昼能力をもう1回使える役職（マイクラ版 YAMINABE_CARMEN_TARGET_ROLES）を合わせて最低2枚出す。カルメンは役職ファイルが後から読み込まれるので trigger は文字列
    { trigger: "steve", label: "スティーブを倒せる役職", get anyOf() { return ONW.existingRoles(ONW.STEVE_KILLER_ROLES); }, min: 2 },   // スティーブが出る闇鍋には、スティーブを倒せる側（模倣の人狼・番犬・独裁者・道化の爆弾魔、今後ヴァニティ）を最低2枚出す。保安官は単体では意味がないので入れず、模倣の人狼が模倣して初めて数える（模倣の人狼の模倣先は、mimic_wolf.js candidates が保安官・番犬・独裁者から選ぶ）。スティーブは役職ファイルが後から読み込まれるので trigger は文字列
    { trigger: "mimic_wolf", requires: "steve", label: "スティーブを倒せる模倣先（模倣の人狼）", get anyOf() { return ONW.existingRoles(ONW.STEVE_KILL_TARGETS); }, min: 1 },   // 別枠: スティーブが出る闇鍋で模倣の人狼が出るときは、模倣先になる保安官・番犬・独裁者（今後ヴァニティ）のどれかを最低1人出す。すでに1枚以上出ていれば新しくは出さない（個数ルールなので足りないときだけ置く）。上の「スティーブを倒せる役職」のあとに処理される
    { trigger: ONW.ROLE.SPY, first: true, playersOnly: true, replaceTrigger: true, label: "人狼系（一匹狼以外）", get anyOf() { return ONW.sortByRoleOrder((ONW.VISIBLE_WOLF || []).slice()); }, min: 2 },   // スパイが出る闇鍋には「一匹狼以外の人狼系」を2人以上出す（人狼が1人だけだと、狼マークに見えるスパイが確定してしまうため。一匹狼は誰からも見えないので数えない。マイクラ版 ensureDarkWolvesForLightSpy）。ONW.VISIBLE_WOLF から自動で作る（人狼系を足したら自動で入る）。first: 個数ルールの中で最初に処理し、確保した人狼枠は以降のシナジーで置き換えられないよう固定する（マイクラ版の優先実行＋protectDarkWolvesForLightSpy 相当。後回しだと枠が埋まって失敗し、スパイが透ける）。playersOnly: 数えるのはプレイヤーだけ（墓地の人狼では満たしたことにしない。作者報告 2026-12-07）。replaceTrigger: どうしても2人作れないときはスパイ自体を別の村人役職に変える（作者指示 2026-12-07）
    { trigger: "yokai_tanuki", first: true, playersOnly: true, replaceTrigger: true, label: "人狼系（一匹狼以外）・妖狸", get anyOf() { return ONW.sortByRoleOrder((ONW.VISIBLE_WOLF || []).slice()); }, min: 2 },   // 妖狸が出る闇鍋もスパイと同じ（狼マークに見える役職なので、人狼系が1人だけだと確定してしまう。マイクラ版に妖狸のシナジーは無いが、作者指示 2026-12-07 で追加）。妖狸は役職ファイルが後から読み込まれるので trigger は文字列
    { always: true, label: "悪女・純愛者・キューピッド", anyOf: [ONW.ROLE.EVIL_WOMAN, ONW.ROLE.PURE_LOVER, ONW.ROLE.CUPID], min: 0, max: 1 },   // 悪女・純愛者・キューピッドは、合わせて1人まで（変化から出た分だけ減らせる）   // 破局師が出る闇鍋には、壊す相手の恋人を作る役職（悪女・純愛者・キューピッド）も最低1枚出す（マイクラ版 YAMINABE の破局師シナジー）
    { always: true, label: "マーリン", anyOf: [ONW.ROLE.MERLIN], min: 0, max: 1, early: true },   // マーリンは1人まで（光の使徒などの変化から2人目以降が出たときは、変化した枠を別の役職に変え直す。最初から配役に入れた分・デバッグ固定は動かさない）
    { always: true, label: "エージェント", anyOf: ["proxy_agent"], min: 0, max: 1, early: true },   // エージェントは1人まで（作者指示 2026-12-12。変化から2人目が出たときは変化した枠を別の役職に変え直す。配役設定でも1枚まで、コピーも失敗する）
    { trigger: "magician", label: "魔法使いが奪える役職", anyOf: [ONW.ROLE.ROBBER, ONW.ROLE.DOPPELGANGER, ONW.ROLE.SHUFFLER, ONW.ROLE.HOTARU, "nanoka", "cosplayer", "copylist"], min: 2 },   // 魔法使いが出る闇鍋には、自分の役職を変える役職（マイクラ版 YAMINABE_MAGICIAN_STEAL_ROLES）を合わせて最低2枚出す。魔法使いは役職ファイルが後から読み込まれるので trigger は文字列
    { trigger: "monkey_madman", label: "猿凸の対象になる役職", anyOf: [ONW.ROLE.SHERIFF, ONW.ROLE.LIBRA, ONW.ROLE.TRAILBLAZER, ONW.ROLE.DICTATOR], min: 1 },   // 猿の狂人が出る闇鍋には、猿凸の対象になる役職（保安官・天秤・開拓者・独裁者。マイクラ版 YAMINABE_MONKEY_MADMAN_TARGET_ROLES）を合わせて最低1枚出す。猿の狂人は役職ファイルが後から読み込まれるので trigger は文字列
    { trigger: "wagerer", label: "単独勝利できる役職", anyOf: [ONW.ROLE.FOX, ONW.ROLE.PURE_LOVER, ONW.ROLE.GOD, ONW.ROLE.BALANCER, ONW.ROLE.DETECTIVE, ONW.ROLE.PREDICTOR, ONW.ROLE.EXECUTIONER, ONW.ROLE.TANNER, ONW.ROLE.LOVE_TANNER, ONW.ROLE.THREAD_SPINNER, ONW.ROLE.YOKAI_TANUKI, ONW.ROLE.DEMON_DUKE, ONW.ROLE.LAWYER, ONW.ROLE.SHUFFLER, ONW.ROLE.WATCHER], min: 1 },   // 勝負師が出る闇鍋には、予想の選択肢になる単独勝利できる役職（マイクラ版 YAMINABE_WAGERER_SOLO_ROLES）を合わせて最低1枚出す。勝負師は役職ファイルが後から読み込まれるので trigger は文字列
    { trigger: "persona", label: "ペルソナの仮面が見える役職", anyOf: ["seer", "sense_seer", "finger_reader", "whimsical_seer"], min: 1 },   // ペルソナが出る闇鍋には、仮面で見える/見抜く情報役職（マイクラ版 YAMINABE_PERSONA_INFO_ROLES = 占い師・感覚の占い師・指読み・気まぐれな占い師）を合わせて最低1枚出す（マイクラ版 ensureResolvedRoleGroupForYaminabe(ROLE.PERSONA, …, 1)）。ペルソナは役職ファイルが後から読み込まれるので trigger は文字列
    { trigger: "mirage_wolf", label: "占い系の役職", anyOf: ["seer", "fake_seer", "sense_seer", "finger_reader", "whimsical_seer"], min: 1 },   // 蜃気狼が出る闇鍋には、占い系の役職（占い師・偽占い師・感覚の占い師・指読み・気まぐれな占い師）のどれかを最低1枚出す（占われてランダムな役職に見えるのが活きる盤面。マイクラ版の占い系4種に気まぐれな占い師も加える＝作者指示 2026-12-10。必要役職ルールではなく個数ルールで「どれか1枚」を表す）。蜃気狼は役職ファイルが後から読み込まれるので trigger は文字列
    { trigger: "curse_wolf", label: "呪殺で無効化される能力の役職", anyOf: ["cat_sidhe", "black_cat", "straw_doll", "assassin", "bounty_hunter", "jester_bomber", "tanner", "love_tanner", "jester_madman", "god", "knight", "servant", "major", "matthias", "tough_guy", "wolf_king", "cursed_one", "penguin"], min: 1 },   // 呪術の人狼が出る闇鍋には、呪殺（貫通）で無効化される能力を持つ役職を最低1枚出す（作者指示 2026-11-29。貫通で働かない: 騎士の護衛・従者/少佐/マティアスの身代わり・猫又/黒猫/わら人形の道連れ・アサシンの暗殺・賞金稼ぎの指名・道化の爆弾魔の爆発・てるてる系/道化の狂人の勝利・神の祝福・タフガイのはじき返し・人狼王の守り・呪われし者の人狼化。ペンギンは元の投票を見るため滑りが無効化される）
    { trigger: "snake_madman", label: "毒殺で無効化される能力の役職", anyOf: ["cat_sidhe", "black_cat", "straw_doll", "assassin", "bounty_hunter", "jester_bomber", "tanner", "love_tanner", "jester_madman", "god", "knight", "servant", "major", "matthias", "tough_guy", "wolf_king", "cursed_one", "penguin"], min: 1 },   // 蛇の狂人が出る闇鍋には、毒殺（貫通）で無効化される能力を持つ役職を最低1枚出す（作者指示 2026-11-29。対象は呪術の人狼と同じ）
    { trigger: "lookout", label: "夜に行動できる役職", anyOf: ["troublemaker", "carmen", "cosplayer", "fake_seer", "seer", "relic_robber", "major", "robber", "finger_reader", "whimsical_seer", "agitator", "watchdog", "trap_master", "lookout", "apprentice_seer", "visitor", "keymaster", "trailblazer", "eraser_wolf", "exposed_madman", "dog_madman", "mad_seer", "mad_agitator", "boar_madman", "nanoka", "cupid", "gremlin", "chesed", "copylist", "shuffler", "telepathist", "freeter", "hotaru", "matthias", "love_tanner", "mercenary", "reverser", "avenger", "evil_woman", "prankster", "heartbreaker", "thread_spinner", "pure_lover", "jester_ghost", "doppelganger"], min: 2 },   // 見張り番が出る闇鍋には、夜に行動できる役職（マイクラ版 YAMINABE_LOOKOUT_TARGET_ROLES）を合わせて最低2枚出す。マイクラ版は 50% で2枚・50% で3枚の抽選（lookoutSynergyMinCount）だが、Web版の個数ルールに確率の仕組みが無いため最低2枚で置き換えた。見張り番は役職ファイルが後から読み込まれるので trigger は文字列。リスト内の未移植役職（agitator 等）は文字列のまま入れてあり、移植時に自動で効く
    { trigger: "bell_miko", label: "鈴が鳴る対象になる役職", anyOf: ["icarus", "counselor", "ren", "exchanger", "sheriff", "libra", "fairy", "goranshin", "psychologist", "sense_seer", "thief", "yomi", "troublemaker", "carmen", "fake_seer", "seer", "major", "robber", "finger_reader", "whimsical_seer", "agitator", "watchdog", "trap_master", "lookout", "apprentice_seer", "visitor", "keymaster", "trailblazer", "eraser_wolf", "exposed_madman", "dog_madman", "mad_seer", "mad_agitator", "boar_madman", "mind_wolf", "mad_exchanger", "sheep_madman", "rat_madman", "cupid", "gremlin", "chesed", "telepathist", "freeter", "love_tanner", "mercenary", "reverser", "avenger", "evil_woman", "prankster", "heartbreaker", "thread_spinner", "pure_lover", "jester_ghost", "vanity", "doppelganger"], min: 2 },   // 鈴の巫女が出る闇鍋には、鈴が鳴りうる役職（マイクラ版 YAMINABE_BELL_MIKO_TARGET_ROLES、55役）を合わせて最低2枚出す。マイクラ版は 50% で2人以上・50% で3人以上の抽選だが、Web版の個数ルールに確率の仕組みが無いため最低2枚で置き換えた。鈴の巫女は役職ファイルが後から読み込まれるので trigger は文字列。リスト内の未移植役職（counselor・ren・trap_master・telepathist・jester_ghost）は文字列のまま入れてあり、移植時に自動で効く
    { trigger: "hayatochiri", label: "早とちりが決めつけられる役職", anyOf: ["wolf_marked", "wolf_dreamer", "white_wolf", "forgetful_wolf", "spy", "yokai_tanuki"], min: 1 },   // 早とちりが出る闇鍋には、勘違いの対象になる役職（マイクラ版 roles.js の hayatochiri シナジー: 狼憑き・狼夢人・白狼・忘却の人狼）を合わせて最低1枚出す。スパイ・妖狸は2026-11-26の作者指示で追加（成功判定側には元々含まれている）。早とちりは役職ファイルが後から読み込まれるので trigger は文字列
    { trigger: "hunter", label: "ハンターを殺せる役職", anyOf: ["watchdog", "tough_guy", "dog_madman", "jester_bomber", "jester_ghost", "love_tanner", "thread_spinner", "pure_lover", "vanity", "mimic_wolf", "queen"], min: 1 },   // ハンターが出る闇鍋には、ハンターを追放・道連れ以外で殺せる役職（マイクラ版 YAMINABE_HUNTER_KILL_SOURCE_WEIGHTS: 番犬14・タフガイ14・犬の狂人16・道化の爆弾魔12・道化の怨霊12・一目惚れしてるてる10・糸紡ぎ10・純愛者10・ヴァニティ8・模倣の人狼8・女王4。保安官は撃つと村人側が失敗するので数えない）を合わせて最低1枚出す。マイクラ版は重み付きで1枚保証＋50%でもう1枚だが、Web版の個数ルールに確率の仕組みが無いため最低1枚で置き換えた。ハンターは役職ファイルが後から読み込まれるので trigger は文字列。リスト内の未移植役職（jester_ghost）は文字列のまま入れてあり、移植時に自動で効く。犬の狂人移植時に未接続だったシナジーはこれ
    { trigger: "counselor", label: "更生できる狂人系役職", get anyOf() { return ONW.existingRoles(ONW.MAD_KIND); }, min: 1 },   // カウンセラーが出る闇鍋には、更生できる狂人系役職（ONW.MAD_KIND = groups.mad から自動。狂人系を足したら自動で入る）を合わせて最低1枚出す。マイクラ版は ensureCounselorDarkAvatarSynergy（闇の化身の変化枠が2枠以上あるとき、その結果を「狂人+人狼」50% / 「狂人+狂人」50% に確定させ、枠を他のシナジーから守る）だが、Web版のシナジーに変化枠の予約・確率の仕組みが無いため、個数ルールで置き換えた（霊媒師・見張り番・ハンターと同じ考え方）。カウンセラーは役職ファイルが後から読み込まれるので trigger は文字列
    { trigger: "ren", label: "モーゼス", anyOf: ["moses"], min: 1 },   // レンが出る闇鍋には、モーゼスを必ず最低1枚出す（マイクラ版 ensureResolvedRenSynergy のモーゼス分。役職変更系とは別枠で数える）。レンは役職ファイルが後から読み込まれるので trigger は文字列
    { trigger: "ren", label: "役職が変化しうる役職", get anyOf() { return ONW.existingRoles(ONW.REN_CHANGER_ROLES); }, min: 1 },   // レンが出る闇鍋には、役職変更系（マイクラ版 YAMINABE_REN_CHANGER_ROLES = 鍵師の対象から蜃気狼・銀狼・エルフリンデを除きコピリストを加えたもの）をモーゼスとは別に最低1枚出す。マイクラ版は 1枚（50%）または 2枚（50%）だが、Web版の個数ルールに確率の仕組みが無いため最低1枚で置き換えた（見張り番・ハンターと同じ考え方）
    { trigger: "trap_master", label: "罠の対象になる役職", anyOf: ["vanity", "mind_wolf", "mad_exchanger", "sheep_madman", "rat_madman"], min: 2 },   // 罠師が出る闇鍋には、罠が効く昼能力を持つ役職（マイクラ版 YAMINABE_TRAP_MASTER_TARGET_ROLES）を合わせて最低2枚出す（マイクラ版 ensureResolvedRoleGroupForYaminabe(..., 2)）。狂った交換者は未移植のため文字列のまま入れてあり、移植時に自動で効く。罠師は役職ファイルが後から読み込まれるので trigger は文字列
    { trigger: "kitsune_hunter", label: "狐系の役職", anyOf: ["fox", "fox_marked", "kogitsune", "black_fox", "kitsune_wolf"], min: 1 },   // キツネ狩りが出る闇鍋には、狐系（妖狐・狐憑き・子狐・黒狐・狐狼）のどれかを最低1枚出す（作者指定 2026-12-11）。出した役職自身のシナジーも連鎖する: 黒狐→占い師・人狼必須＋キツネ狩り40%（既にいるので抽選なし）／子狐・狐狼→妖狐必須→占い師必須／狐憑き→妖狐・占い師・村人必須／妖狐→占い師必須。黒狐の排他に触れる対象は bfOk で置かない。キツネ狩りは役職ファイルが後から読み込まれるので trigger は文字列
    { trigger: "blasphemer", playersOnly: true, swapFromGrave: true, replaceTrigger: true, label: "妖狐（現世）", anyOf: ["fox"], min: 1 },   // 冒涜者が出る闇鍋には、妖狐が必ず現世にいる（作者指定 2026-12-12。占い師は妖狐のシナジーで付いてくる。役職ファイルが後から読み込まれるので trigger は文字列）
    { trigger: "proxy_agent", playersOnly: true, label: "夜能力または昼能力を持つ役職", get anyOf() { return ONW.proxyAgent ? ONW.proxyAgent.abilityRoles() : []; }, min: 1 },   // エージェントが現世にいるときは、クライアントになれる夜能力・昼能力持ちが必ず現世にいる（作者指定 2026-12-12）。対象は proxy_agent.js の abilityRoles から自動
    { trigger: "nezumi_girl", playersOnly: true, swapFromGrave: true, replaceTrigger: true, label: "単独第三陣営（現世）", anyOf: ["prankster", "wagerer", "shuffler", "watcher", "detective", "predictor", "demon_duke", "bounty_hunter", "balancer", "tanner", "love_tanner", "executioner", "thread_spinner", "god", "lawyer", "yokai_tanuki", "fox"], min: 1 },   // ねずみ娘が現世にいる闇鍋には、単独第三（天啓者の単独勝利リスト）が必ず現世にいる（作者指定 2026-12-17。冒涜者→妖狐と同じ playersOnly + swapFromGrave。役職ファイルが後から読み込まれるので trigger は文字列）
    { trigger: "cinderella", playersOnly: true, swapFromGrave: true, replaceTrigger: true, label: "村人（現世）", anyOf: ["villager"], min: 1 },   // シンデレラが現世にいる闇鍋には、村人が必ず現世にいる（初期配布時点。作者指定 2026-12-25。村人自体の出現は自認村人の自動ルールで100%）
    { trigger: "oracle", label: "単独勝利の可能性がある第三陣営", anyOf: ["prankster", "wagerer", "shuffler", "watcher", "detective", "predictor", "demon_duke", "bounty_hunter", "balancer", "tanner", "love_tanner", "executioner", "thread_spinner", "god", "lawyer", "yokai_tanuki", "fox"], min: 1 },   // 天啓者が出る闇鍋には、単独勝利リストの役職が1人以上必ず出現する（墓地・現世は問わない。作者指定 2026-12-13）。天啓者は役職ファイルが後から読み込まれるので trigger は文字列
  ];
  /**
   * 確率・専用ステップで処理するシナジーの、一覧表示用のデータ（wiki のシナジー一覧とゲーム内ガイドに出すためのもの。処理そのものは applySynergy の専用ステップ側にある）。
   *   id は抽選結果の記録（game.synLottery）のキーと対応し、ガイドではその id でこの試合の発動/未発動を引く（seer_exclusive は抽選ではなく常時のルールなので記録なし）。
   */
  ONW.SYNERGY_SPECIAL = [
    { id: "medium_pack", trigger: "medium", label: "霊媒師パック", text: "霊媒師が出る闇鍋で「昼に死亡者を出せる役職」（保安官・ヴァニティ・壊滅の開拓者など）が成立していないとき、重み付きのパックを足して成立させる。" },
    { id: "hakamori_pair", trigger: "hakamori", label: "墓荒らしかパッチのどちらか（50%）", text: "墓守が出る闇鍋では、50%の確率で墓荒らしとパッチのどちらか一方だけが出て、50%の確率でどちらも出ない。" },
    { id: "silver_gum", trigger: "silver_wolf", label: "スクリューガム（50%）", text: "銀狼が出る闇鍋でスクリューガムが入っていないとき、50%の確率でスクリューガムも出る。" },
    { id: "seer_exclusive", trigger: "seer", anyOf: ["whimsical_seer"], label: "占い師と気まぐれな占い師は同時に出ない", text: "占い師と気まぐれな占い師は、同じ盤面に同時には出ない（同居する配役になったときは、シナジー処理で片方を置き換える）。" },
    { id: "seer_whim_sub", trigger: "whimsical_seer", anyOf: ["seer"], label: "占い師の代わりに気まぐれな占い師（30%）", text: "シナジーで占い師を出すとき、30%の確率で代わりに気まぐれな占い師が出る。気まぐれな占い師がいるときは、それで占い師の必須を満たす。ただし偽占い師のシナジーは必ず本物の占い師。" },
    { id: "black_fox_hunter", trigger: "black_fox", label: "キツネ狩り（40%）", text: "黒狐が出る闇鍋でキツネ狩りが入っていないとき、40%の確率でキツネ狩りも出る。" },
    { id: "cinderella_magician", trigger: "cinderella", label: "魔法使い（30%）", text: "シンデレラが出る闇鍋で魔法使いが入っていないとき、30%の確率で魔法使いも出る。出た魔法使いのシナジーも連鎖する。" },
    { id: "black_fox_exclusive", trigger: "black_fox", anyOf: ["fox", "kogitsune", "fanatic", "kitsune_wolf", "blasphemer"], label: "黒狐の闇鍋排他", text: "黒狐が出る闇鍋では、妖狐・子狐・背徳者・狐狼・冒涜者は一緒に出ず、黒狐も1人までしか出ない（コピー・シャッフルによる増加と、手動配役は除く）。" },
  ];
  /**
   * 本人に見せる「変化前」の役職。思い込み系（忘却の人狼・狼憑き・狼夢人）は、本当の変化前ではなく
   * 「本人に見せている役職の陣営」の変化役から出たように見せて、変化前から正体が透けないようにする。
   *   ・村人だと思い込む（忘却の人狼・狼憑き）→ 光の使徒から  （忘却の人狼は本当は闇の化身から）
   *   ・人狼だと思い込む（狼夢人）          → 闇の化身から  （狼夢人は本当は光の使徒から）
   *   ・保安官だと思い込む（ヴァニティ）    → 光の使徒から  （ヴァニティは本当は銀色の影から。変化元が銀色の影のままだと、本人に見せる役職（保安官）と組んで「銀色の影 → 保安官」という矛盾した配布テキストになるので、銀色の影の素通しより先にこの分岐で光の使徒に偽装する。作者指定）
   * 変化していない人は変化前なし（null）。
   */
  roles.shownFrom = function shownFrom(game, base, after) {
    if (!base) return null;
    if ((ONW.SELF_AS_SHERIFF || []).includes(after)) return ONW.ROLE.LIGHT_APOSTLE;   // 保安官だと思い込む（ヴァニティ）は、本当の変化元（銀色の影）ではなく光の使徒から出たように見せる
    if (base !== ONW.ROLE.LIGHT_APOSTLE && base !== ONW.ROLE.DARK_AVATAR) return base;
    if (ONW.SELF_AS_WOLF.includes(after)) return ONW.ROLE.DARK_AVATAR;
    if (ONW.SELF_AS_VILLAGER.includes(after)) return ONW.ROLE.LIGHT_APOSTLE;
    return base;
  };

  /** 実際にその回に起きる役職を、起床順に並べたリストを作る */
  roles.buildNightOrder = function buildNightOrder(game) {
    const rolesInPlay = new Set(Object.values(game.initialRoles));
    return Object.keys(ONW.ROLE_INFO)
      .filter((role) => rolesInPlay.has(role) && ONW.ROLE_INFO[role].wakeOrder !== null)
      .sort((a, b) => ONW.ROLE_INFO[a].wakeOrder - ONW.ROLE_INFO[b].wakeOrder);
  };

  ONW.roles = roles;

})(window.ONW);
