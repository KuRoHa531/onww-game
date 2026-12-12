/**
 * assign.js — アサイン設定（役職設定 > アサイン設定）
 * ------------------------------------------------------------
 * 配役設定(roleCounts)の枚数を「候補の札」として、試合開始のときに配役数(何人村+墓地)ぶんだけ抽選する仕組み。
 * マイクラ版の「村人／人狼／第三の最小・最大配役人数」(buildLimitedRolePoolForGame) の強化版で、役職ごとの出る確率がある。
 *
 *   ・OFF（初期値）: 従来どおり。配役設定の枚数がそのまま配役になる（枚数がぴったり必要）。
 *   ・ON : 配役設定の枚数は「候補」。陣営ごとの最少人数〜最大人数の範囲で、各陣営の人数をランダムに決め、
 *          その人数ぶんの役職を候補から選ぶ。合計は必ず配役数（何人村+墓地）と同じになる（範囲を全部2までにしても、各1ずつで足りなくならない）。
 *   ・役職ごとの確率: 配役設定で 2枚 にした役職は、1枚目(①)・2枚目(②)…ごとに「出る確率」を決められる（初期値100%）。
 *          例: 光の使徒 ①100% ②50% / 闇の化身 ①100% ②50% → 光2・闇1 になったり 光1・闇2 になったりする。
 *   ・選ばれなかった候補は「欠け」（g.missingRoles）として、結果の役職履歴の下に出る。
 *
 * 状態（ホストの g に持つ。ルーム設定の保存・ルールコード・ロビーの通信に乗る）:
 *   g.assignOn      アサイン設定のON/OFF（初期値 false）
 *   g.assignRange   { village:[最少,最大], wolf:[最少,最大], third:[最少,最大] }（各 0〜10。初期値は 0/0。ON/OFFを切り替えても値は残る）
 *   g.assignChance  { 役職ID: [①の確率, ②の確率, …] }（%。書いていない札は100%）
 *   g.missingRoles  試合の欠け（試合開始のたびに作り直す。OFFのときは空）
 * ------------------------------------------------------------ */
window.ONW = window.ONW || {};
(function (ONW) {
  "use strict";
  const A = {};
  const TEAMS = ["village", "wolf", "third"];
  A.TEAMS = TEAMS;
  A.TEAM_NAME = { village: "村人陣営", wolf: "人狼陣営", third: "第三陣営", dup: "重複役職" };
  A.MAX = 10;            // 陣営ごとの最大人数の上限（配役設定の1役職の枚数の上限と同じ）
  A.MAX_COPIES = 10;     // 1役職の枚数の上限（配役設定）

  const clamp = (v, a, b, d) => (Number.isFinite(+v) && v !== null && v !== "" ? Math.max(a, Math.min(b, Math.round(+v))) : d);

  A.defaults = () => ({ on: false, range: { village: [0, 0], wolf: [0, 0], third: [0, 0] }, chance: {} });   // 初期値は 0/0（最少0・最大0。範囲を決めていない状態＝陣営の人数は候補からランダム）

  /** 壊れた/古いデータでも安全な形に直す。isRole を渡すと、知らない役職IDの確率は捨てる */
  A.sanitize = function (raw, isRole) {
    const o = A.defaults();
    if (!raw || typeof raw !== "object") return o;
    o.on = raw.on === true;
    TEAMS.forEach((t) => {
      const r = raw.r && raw.r[t];
      if (Array.isArray(r)) { const mn = clamp(r[0], 0, A.MAX, 0); o.range[t] = [mn, clamp(r[1], mn, A.MAX, mn)]; }
    });
    const ch = raw.ch && typeof raw.ch === "object" ? raw.ch : {};
    Object.keys(ch).forEach((k) => {
      if (isRole && !isRole(k)) return;
      const arr = Array.isArray(ch[k]) ? ch[k].slice(0, A.MAX_COPIES).map((v) => clamp(v, 0, 100, 100)) : [];
      if (arr.some((v) => v !== 100)) o.chance[k] = arr;   // 全部100%の役職は書かない（初期値と同じ）
    });
    return o;
  };

  /** ゲームの状態 g → 保存・通信用の形 { on, r, ch } */
  A.pack = (g) => ({ on: !!g.assignOn, r: A.ranges(g), ch: JSON.parse(JSON.stringify(g.assignChance || {})) });
  /** 保存・通信の形 → g に反映 */
  A.unpack = function (g, raw, isRole) {
    const a = A.sanitize(raw, isRole);
    g.assignOn = a.on; g.assignRange = a.range; g.assignChance = a.chance;
  };

  // ---- 設定の読み書き（ホストの操作） ----
  /** 陣営の [最少, 最大]（g に無ければ初期値） */
  A.range = function (g, team) {
    const r = (g.assignRange || {})[team];
    const mn = clamp(r && r[0], 0, A.MAX, 0);
    return [mn, clamp(r && r[1], mn, A.MAX, mn)];
  };
  A.ranges = (g) => ({ village: A.range(g, "village"), wolf: A.range(g, "wolf"), third: A.range(g, "third") });
  /** 陣営の最少/最大を delta だけ動かす（which: 0=最少 1=最大）。最少が最大を超えたら最大も上げ、最大が最少を下回ったら最少も下げる */
  A.step = function (g, team, which, delta) {
    if (!TEAMS.includes(team)) return;
    const cur = A.range(g, team); let [mn, mx] = cur;
    if (which === 0) { mn = clamp(mn + delta, 0, A.MAX, mn); if (mx < mn) mx = mn; }
    else { mx = clamp(mx + delta, 0, A.MAX, mx); if (mn > mx) mn = mx; }
    g.assignRange = { ...A.ranges(g), [team]: [mn, mx] };
  };
  /** 役職 role の k枚目(0始まり)の確率 */
  A.chance = (g, role, k) => clamp(((g.assignChance || {})[role] || [])[k], 0, 100, 100);
  /** 役職 role の k枚目の確率を delta(%) 動かす */
  A.stepChance = function (g, role, k, delta) {
    if (!(k >= 0 && k < A.MAX_COPIES)) return;
    const arr = Array.from({ length: Math.max(k + 1, ((g.assignChance || {})[role] || []).length) }, (_, i) => A.chance(g, role, i));
    arr[k] = clamp(arr[k] + delta, 0, 100, arr[k]);
    const next = { ...(g.assignChance || {}) };
    if (arr.every((v) => v === 100)) delete next[role]; else next[role] = arr;
    g.assignChance = next;
  };


  // ---- 重複役職（酔っ払い・恋人）の「1枠ごとの確率」 ----
  // アサイン設定のON/OFFには関係なく、いつでも効く。kind = "drunk"（酔っ払い。1人ごと）/ "lover"（恋人。1組ごと）。
  //   g.drunkChances / g.loverChances: [①の確率, ②の確率, …]（%。書いていない枠は、従来の1つだけの確率 g.drunkChance / g.loverChance。それも無ければ100%）
  const DUP = { drunk: { arr: "drunkChances", base: "drunkChance", max: 10 }, lover: { arr: "loverChances", base: "loverChance", max: 5 }, amnesia: { arr: "amnesiaChances", base: "amnesiaChance", max: 10 }, chemical: { arr: "chemicalChances", base: "chemicalChance", max: 10 } };
  /** kind の k枠目(0始まり)の確率(%) */
  A.dupChance = function (g, kind, k) {
    const d = DUP[kind]; if (!d) return 100;
    return clamp(((g[d.arr] || [])[k]), 0, 100, clamp(g[d.base], 0, 100, 100));
  };
  /** kind の k枠目の確率を delta(%) 動かす */
  A.stepDupChance = function (g, kind, k, delta) {
    const d = DUP[kind]; if (!d || !(k >= 0 && k < d.max)) return;
    const arr = Array.from({ length: Math.max(k + 1, (g[d.arr] || []).length) }, (_, i) => A.dupChance(g, kind, i));
    arr[k] = clamp(arr[k] + delta, 0, 100, arr[k]);
    g[d.arr] = arr;
  };
  /** 保存・通信用に直す（壊れた/古いデータでも安全な配列にする） */
  A.sanitizeDup = (raw, kind) => (Array.isArray(raw) ? raw.slice(0, DUP[kind].max).map((v) => clamp(v, 0, 100, 100)) : []);
  /** 画面の文: 全部同じなら「確率 X%」、違えば「①100% ②50%」。n = 枠の数 */
  A.dupText = function (g, kind, n) {
    const CIRC = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩"];
    const ps = Array.from({ length: Math.max(0, n || 0) }, (_, i) => A.dupChance(g, kind, i));
    if (!ps.length) return "";
    return ps.every((p) => p === ps[0]) ? `確率 ${ps[0]}%` : ps.map((p, i) => `${CIRC[i] || i + 1}${p}%`).join(" ");
  };

  // ---- 抽選 ----
  /** 役職の陣営（village / wolf / third）。陣営が分からない役職は村人陣営 */
  A.teamOf = function (role) {
    const t = ONW.ROLE_INFO && ONW.ROLE_INFO[role] && ONW.ROLE_INFO[role].team;
    return TEAMS.includes(t) ? t : "village";
  };

  /** 候補の札（配役設定の枚数ぶん）。1枚ごとに { role, k(0始まり。何枚目か), team, p(出る確率%) } */
  A.pool = function (g) {
    const out = [];
    Object.entries(g.roleCounts || {}).forEach(([role, n]) => {
      if (role === "daughter") return;   // 娘ちゃんは内部専用役職（マティアスに選ばれた人だけがなる）: 候補の札に入れない
      if (role === "wraith") return;   // 死霊は内部専用役職（ネクロマンサーに死霊化された人だけがなる）: 候補の札に入れない
      if (/^twins\d+$/.test(role)) return;   // 三つ子以上は内部専用役職（双子がコピーされて増えた人だけがなる）: 候補の札に入れない
      if (ONW.addons && !ONW.addons.roleEnabled(g, role)) return;   // OFFのベータ役職（アドオン設定）は候補の札に入れない（js/addons.js）
      if (ONW.addons && ONW.addons.betaGroupOf(role) === "dup") return;   // 重複役職（記憶喪失等）はカードとして配られないので候補の札に入れない
      for (let k = 0; k < (n || 0); k++) out.push({ role, k, team: A.teamOf(role), p: A.chance(g, role, k) });
    });
    return out;
  };
  /** 配役数（何人村 + 墓地 + ケミカル枠ぶん） */
  A.need = (g) => (ONW.chemical ? ONW.chemical.need(g) : (g.villageSize || 0) + (g.graveCount || 0));
  /** 双子の相方ぶん: 双子は1枚設定でも相方1枚が必ず入る（作者仕様 2026-12-12。奇数枚設定なら不足する1枚を双子として追加する） */
  A.twinExtra = (g) => (A.pool(g).filter((c) => c.role === "twins").length % 2 === 1 ? 1 : 0);
  /** 実効枚数（設定枚数 + 双子の相方ぶん） */
  A.have = (g) => A.pool(g).length + A.twinExtra(g);

  /**
   * 陣営ごとの人数の組み合わせを全部数える: { n:{village,wolf,third}, over: 範囲からはみ出した人数の合計, short: 出る札が足りない人数の合計 }
   *   cap = 陣営ごとに選べる札の数（候補の数）、elig = 確率に当たった札の数
   */
  function patterns(g, need, cap, elig) {
    const R = A.ranges(g), out = [];
    for (let v = 0; v <= Math.min(need, cap.village); v++) {
      for (let w = 0; w <= Math.min(need - v, cap.wolf); w++) {
        const t = need - v - w;
        if (t < 0 || t > cap.third) continue;
        const n = { village: v, wolf: w, third: t };
        let over = 0, short = 0;
        TEAMS.forEach((k) => { over += Math.max(0, R[k][0] - n[k]) + Math.max(0, n[k] - R[k][1]); short += Math.max(0, n[k] - elig[k]); });
        out.push({ n, over, short });
      }
    }
    return out;
  }

  /**
   * ロビーの確認用: 今の設定で試合ができるか。
   *   have = 候補の札の数 / need = 配役数 / ok = 候補が足りている（OFFのときは、ぴったり）
   *   fit = 陣営の人数の範囲で、配役数ぴったりに収まる組み合わせがあるか（収まらなくても試合はできるが、範囲からはみ出す）
   */
  A.check = function (g) {
    const need = A.need(g), pool = A.pool(g), have = pool.length + A.twinExtra(g);
    const cap = { village: 0, wolf: 0, third: 0 };
    pool.forEach((c) => { cap[c.team]++; });
    cap.village += A.twinExtra(g);   // 双子の相方ぶんも村人陣営の候補として数える
    if (!g.assignOn) return { on: false, need, have, ok: have === need, fit: true, cap };
    const pats = patterns(g, need, cap, cap);
    const fit = pats.some((p) => p.over === 0);
    return { on: true, need, have, ok: have >= need, fit, cap };
  };

  /**
   * 配役を抽選する。戻り値: { roles: 配役数ぴったりの役職IDの配列, missing: 選ばれなかった候補の役職ID, targets: 陣営ごとの人数, relaxed: 範囲や確率を曲げたか }
   *   1) 候補の札それぞれを、確率で「出る札」か「出ない札」かに決める
   *   2) 陣営ごとの人数の組み合わせから、範囲に収まっていて、出る札で足りるものをランダムに1つ選ぶ（なければ、範囲を守って足りない札を最小にする → それも無理なら範囲をいちばん外れない組み合わせ）
   *   3) 陣営ごとに、出る札からランダムにその人数ぶんを選ぶ（出る札が足りなければ、出ない札から補う）
   *   候補が配役数より少ないときだけ、足りない分を村人で埋める（ロビーで開始できないので、ふつうは起きない）
   * rnd は 0以上1未満の乱数（テスト用に差し替えられる）
   */
  A.draw = function (g, need, rnd) {
    rnd = rnd || Math.random;
    const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
    const pool = A.pool(g).map((c) => ({ ...c, up: rnd() * 100 < c.p }));   // 1) 確率で出る札を決める
    const by = { village: [], wolf: [], third: [] };
    pool.forEach((c) => by[c.team].push(c));
    const cap = {}, elig = {};
    TEAMS.forEach((t) => { cap[t] = by[t].length; elig[t] = by[t].filter((c) => c.up).length; });
    if (pool.filter((c) => c.role === "twins").length % 2 === 1) { cap.village++; elig.village++; }   // 双子の相方ぶん（抽選で双子が出たら相方を保証する）
    // 2) 陣営ごとの人数
    const pats = patterns(g, need, cap, elig);
    let targets = null, relaxed = false;
    if (pats.length) {
      const best = pats.reduce((m, p) => (p.over < m.over || (p.over === m.over && p.short < m.short) ? p : m), pats[0]);
      const ties = pats.filter((p) => p.over === best.over && p.short === best.short);
      targets = pick(ties).n;
      relaxed = best.over > 0 || best.short > 0;
    } else {
      targets = { village: 0, wolf: 0, third: 0 }; relaxed = true;   // 候補が配役数に足りない
    }
    // 3) 陣営ごとに選ぶ
    const chosen = new Set();
    TEAMS.forEach((t) => {
      const up = by[t].filter((c) => c.up), down = by[t].filter((c) => !c.up);
      for (let i = 0; i < targets[t]; i++) {
        const src = up.length ? up : down;
        const c = src.splice(Math.floor(rnd() * src.length), 1)[0];
        if (c) chosen.add(c);
      }
    });
    const roles = pool.filter((c) => chosen.has(c)).map((c) => c.role);
    while (roles.length < need) { roles.push("villager"); relaxed = true; }
    const missing = pool.filter((c) => !chosen.has(c)).map((c) => c.role);
    // 双子が奇数枚抽選されたら、非双子カード1枚（村人陣営優先）を双子に置き換えて相方を保証する（総数は変えない）
    if (roles.filter((r) => r === "twins").length % 2 === 1) {
      let ix = roles.findIndex((r) => r !== "twins" && A.teamOf(r) === "village");
      if (ix < 0) ix = roles.findIndex((r) => r !== "twins");
      if (ix >= 0) { missing.push(roles[ix]); roles[ix] = "twins"; }
    }
    return { roles, missing: ONW.sortByRoleOrder ? ONW.sortByRoleOrder(missing) : missing, targets, relaxed };
  };

  ONW.assign = A;
})(window.ONW);
