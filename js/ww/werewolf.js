/**
 * werewolf.js — 人狼モード（ワンナイトではない、複数日にわたる通常の人狼）の進行エンジン
 * ・役職定義は js/ww/roles_werewolf.js（ONW.wwRoles）。ONWの js/roles/・実績・戦績とは混ぜない。
 * ・進行は専用の状態機械: 配役確認 → 夜 → 朝発表 → 昼議論 → 投票 →（決選弁明 → 決選投票）→ 夜 …
 * ・画面のフェーズはONWの ONLINE_ROLE / ONLINE_NIGHT / ONLINE_MORNING / ONLINE_DAY / ONLINE_VOTE / ONLINE_RESULT を使う。
 * ・ホスト側の権威状態は g.wwState。各端末の画面用は g.wwView（ホストが宛先ごとに作って送る）。
 * ・仕様の正本は docs/werewolf-mode.md。
 */
window.ONW = window.ONW || {};
(function (ONW) {
  const W = {};
  ONW.ww = W;
  const clampInt = (v, a, b, d) => (Number.isFinite(+v) && v !== null && v !== "" ? Math.max(a, Math.min(b, Math.round(+v))) : d);

  /** ルーム設定（g の ww* フィールド）から、人狼モードの設定を取り出す */
  W.settingsFrom = function (g) {
    return {
      comm: g.wwComm !== false,
      selfBite: g.wwSelfBite === true,
      noBite: g.wwNoBite !== false,
      firstDivine: ["none", "normal", "random"].includes(g.wwFirstDivine) ? g.wwFirstDivine : "random",
      repeatGuard: g.wwRepeatGuard === true,
      runoff: g.wwRunoff !== false,
      runoffSpeech: g.wwRunoffSpeech === true,
      defenseStyle: g.wwDefenseStyle === "all" ? "all" : "solo",
      tieLimit: clampInt(g.wwTieLimit, 1, 5, 2),
      tieAction: g.wwTieAction === "random" ? "random" : "none",
      voteReveal: g.wwVoteReveal !== false,
      voteStyle: ["simul", "handFree", "handOrder", "maxTournament"].includes(g.wwVoteStyle) ? g.wwVoteStyle : "simul",
      voteReason: g.wwVoteReason === true,
    };
  };

  const shuffle = (arr, rng) => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  const pick = (arr, rng) => (arr.length ? arr[Math.floor(rng() * arr.length)] : null);

  /** 試合の状態を作る（players: [{id, name, isCpu}]。rng は検証用に差し替えられる） */
  W.createState = function (players, settings, rng) {
    rng = rng || Math.random;
    const deck = shuffle(ONW.wwDeckFor(players.length) || [], rng);
    const roles = {};
    players.forEach((p, i) => { roles[p.id] = deck[i]; });
    return {
      v: 1,
      day: 1,
      stage: "role",           // role / night / morning / day / defense / vote / result
      roles,
      alive: players.map((p) => p.id),
      dead: [],                // [{ id, cause: "bite"|"exile", day }]
      settings: { ...settings },
      notices: {},             // 本人だけへの知らせ（占い・霊媒の結果など）: id → [文]
      claims: {},              // CO（名乗っている役職）: id → roleId（公開情報。COし直すと上書き）
      disclosures: [],         // 結果開示の履歴: [{ from, kind: "seer"|"medium", target, white, forDay, day }]
      events: [],              // 全員への発表（朝の死者・投票結果など）
      wolfLog: [],             // 狼チャット: [{ name, text, at }]
      night: null,             // { picks: {wolfId: targetId|"none"}, guard: id|null, divine: id|null, lastGuard: id|null }
      lastNight: null,         // { victim: id|null, guarded: bool }
      pendingMedium: null,     // 前の昼に追放された人（今夜、霊媒師が知る）
      lastExile: null,
      tieCount: 0,             // その日のうちに同数になった回数
      vote: null,              // { runoff: bool, candidates: [id], votes: {voterId: targetId} }
      voteResult: null,        // 直近の投票の公開結果 { counts: [{id, n}], votes: [{from, to}]|null, runoff, text }
      defense: null,           // { candidates: [id], index: number, style: "solo"|"all" }
      winner: null,            // "village" | "wolf"
      winnerIds: [],
      rngSeed: null,
    };
  };

  const aliveSet = (S) => new Set(S.alive);
  W.aliveIds = (S) => [...S.alive];
  W.isAlive = (S, id) => S.alive.includes(id);
  W.roleOf = (S, id) => S.roles[id] || null;
  W.wolvesAlive = (S) => S.alive.filter((id) => S.roles[id] === "werewolf");
  /** 勝利判定: 人狼全滅→村人陣営 / 人狼数 >= 村人側（狂人を含む）の人数→人狼陣営。決着していれば "village"|"wolf"、まだなら null */
  W.winnerOf = function (S) {
    const wolves = S.alive.filter((id) => S.roles[id] === "werewolf").length;
    if (wolves === 0) return "village";
    const others = S.alive.length - wolves;   // 狂人は頭数では村人側に数える
    if (wolves >= others) return "wolf";
    return null;
  };
  W.winnerIdsOf = function (S, winner) {
    return Object.keys(S.roles).filter((id) => (winner === "wolf" ? (S.roles[id] === "werewolf" || S.roles[id] === "madman") : (S.roles[id] !== "werewolf" && S.roles[id] !== "madman")));
  };
  /**
   * リザルト用のデータ（純粋関数）: 勝利陣営・全員の役職と勝敗・生死（死因と日数）・経過（死亡の時系列）。
   * 狂人は人狼陣営の勝者として数える（winnerIdsOf の判定に乗る）。
   */
  W.resultData = function (S) {
    const deadMap = {};
    (S.dead || []).forEach((d) => { deadMap[d.id] = { cause: d.cause, day: d.day }; });
    const winnerIds = (S.winnerIds && S.winnerIds.length) ? [...S.winnerIds] : (S.winner ? W.winnerIdsOf(S, S.winner) : []);
    return {
      winner: S.winner || null,
      winnerIds,
      days: S.day,
      players: Object.keys(S.roles).map((id) => ({ id, role: S.roles[id], death: deadMap[id] || null, won: winnerIds.includes(id) })),
      chronicle: (S.dead || []).map((d) => ({ id: d.id, cause: d.cause, day: d.day })),
    };
  };
  function kill(S, id, cause) {
    if (!S.alive.includes(id)) return false;
    S.alive = S.alive.filter((x) => x !== id);
    S.dead.push({ id, cause, day: S.day });
    return true;
  }
  W.kill = kill;
  function notice(S, id, text) { (S.notices[id] = S.notices[id] || []).push(text); }
  W.notice = notice;
  function event(S, text) { S.events.push(text); if (S.events.length > 60) S.events.splice(0, S.events.length - 60); }
  W.event = event;

  /** 襲撃先の候補（生存者。人狼は、自襲撃OFFなら選べない） */
  W.biteCandidates = function (S, wolfId) {
    return S.alive.filter((id) => id !== wolfId && (S.settings.selfBite || S.roles[id] !== "werewolf"));
  };
  /** 護衛先の候補（生存者で自分以外。連続護衛OFFなら前夜の護衛先は除く） */
  W.guardCandidates = function (S, knightId) {
    const last = S.night && S.night.lastGuard;
    return S.alive.filter((id) => id !== knightId && (S.settings.repeatGuard || id !== last));
  };
  /** 占い先の候補（生存者で自分以外） */
  W.divineCandidates = function (S, seerId) { return S.alive.filter((id) => id !== seerId); };

  /** 襲撃の集計: 狼全員の選択の最多得票。同数はランダム。1票もなければ、噛みなしONのときは襲撃なし、OFFのときはランダム */
  W.aggregateBite = function (S, rng) {
    rng = rng || Math.random;
    const picks = Object.values((S.night && S.night.picks) || {}).filter((t) => t && t !== "none");
    if (!picks.length) {
      if (S.settings.noBite) return null;
      const wolves = W.wolvesAlive(S);
      const cands = [...new Set(wolves.flatMap((w) => W.biteCandidates(S, w)))];
      return pick(cands, rng);
    }
    const cnt = {};
    picks.forEach((t) => { cnt[t] = (cnt[t] || 0) + 1; });
    const max = Math.max(...Object.values(cnt));
    return pick(Object.keys(cnt).filter((t) => cnt[t] === max), rng);
  };

  /** 夜の解決（襲撃・護衛・占い・霊媒）。戻り値: { victim, guarded } */
  W.resolveNight = function (S, rng) {
    rng = rng || Math.random;
    const n = S.night || { picks: {}, guard: null, divine: null };
    let victim = null, guarded = false;
    if (S.day >= 2) {   // 初日（1日目の夜）は襲撃なし
      const target = W.aggregateBite(S, rng);
      if (target) {
        if (n.guard === target) guarded = true;
        else victim = target;
      }
    }
    // 占い結果（人狼のみ黒。狂人は白）
    const seer = S.alive.find((id) => S.roles[id] === "seer");
    if (seer && n.divine && S.alive.includes(n.divine)) {
      notice(S, seer, `${nameIn(S, n.divine)} は ${S.roles[n.divine] === "werewolf" ? "人狼でした" : "人狼ではありませんでした"}。`);
    }
    // 霊媒結果（前の昼に追放された人が人狼だったか。狂人は「人狼ではない」）
    const medium = S.alive.find((id) => S.roles[id] === "medium");
    if (medium && S.pendingMedium) {
      notice(S, medium, `追放された ${nameIn(S, S.pendingMedium)} は ${S.roles[S.pendingMedium] === "werewolf" ? "人狼でした" : "人狼ではありませんでした"}。`);
    }
    // 騎士には護衛先を自分の知らせとして残す（後から見返せるように。占い・霊媒の結果と同じ置き場）
    const knight = S.alive.find((id) => S.roles[id] === "knight");
    if (knight && n.guard) notice(S, knight, `${S.day}日目の夜は ${nameIn(S, n.guard)} を護衛しました。`);
    S.pendingMedium = null;
    if (victim) kill(S, victim, "bite");
    S.lastNight = { victim, guarded };
    S.night = { picks: {}, guard: null, divine: null, lastGuard: n.guard || null };
    return { victim, guarded };
  };
  // 名前はホスト側の g.players から引く（状態には名前を持たない）。ホストが S.names を付けておく
  function nameIn(S, id) { return (S.names && S.names[id]) || id; }
  W.nameIn = nameIn;

  /** 初日占い「ラン白」: ランダムな非人狼1人を、占い師へ「人狼ではない」と知らせる */
  W.applyFirstRandomWhite = function (S, rng) {
    rng = rng || Math.random;
    const seer = S.alive.find((id) => S.roles[id] === "seer");
    if (!seer) return null;
    const whites = S.alive.filter((id) => id !== seer && S.roles[id] !== "werewolf");
    const t = pick(whites, rng);
    if (t) notice(S, seer, `${nameIn(S, t)} は 人狼ではありませんでした。`);
    return t;
  };

  /** 投票の集計。戻り値: { counts: {id: n}, top: [id], max } */
  W.countVotes = function (S) {
    const v = S.vote || { votes: {}, candidates: [] };
    const counts = {};
    (v.candidates || []).forEach((id) => { counts[id] = 0; });
    Object.entries(v.votes || {}).forEach(([from, to]) => {
      if (!S.alive.includes(from)) return;
      if (to && counts[to] !== undefined) counts[to]++;
    });
    const max = Math.max(0, ...Object.values(counts));
    return { counts, top: Object.keys(counts).filter((id) => counts[id] === max && max > 0), max };
  };

  /**
   * 挙手制の投票順を決める（純粋関数）。
   * ・handFree（自由投票）: 挙手した順 → 挙手しなかった人は末尾（席順）
   * ・handOrder（順番投票）: 起点を全員（挙手した人＋しなかった人も対象）からランダムに1人決め、その人から席順（循環）
   * voters は席順（プレイヤー番号順）の投票者一覧、raised は挙手した順の一覧。
   */
  W.buildHandOrder = function (style, voters, raised, rng) {
    rng = rng || Math.random;
    const v = [...voters];
    if (!v.length) return [];
    if (style === "handOrder") {
      const start = v[Math.floor(rng() * v.length)];
      const i = v.indexOf(start);
      return [...v.slice(i), ...v.slice(0, i)];
    }
    const r = (raised || []).filter((id) => v.includes(id));
    return [...r, ...v.filter((id) => !r.includes(id))];
  };

  /**
   * 投票結果の処理方針を決める（純粋関数。ハーネスからも直接検証する）。
   * 戻り値: { kind: "exile", id } | { kind: "defense", candidates } | { kind: "runoff", candidates } | { kind: "tieLimit", candidates }
   * ・最多得票者が1人だけなら処刑（通常方式）
   * ・同数: 決選なし設定なら即 tieLimit / 同数カウントがリミット到達なら tieLimit
   *        それ以外は、弁明ありなら defense、なしなら runoff
   */
  W.voteDecision = function (S) {
    const { top } = W.countVotes(S);
    if (top.length === 0) return { kind: "tieLimit", candidates: [] };   // 誰も投票しなかった等: 追放なし扱い
    if (top.length === 1) return { kind: "exile", id: top[0] };
    const st = S.settings;
    if (!st.runoff) return { kind: "tieLimit", candidates: top };
    if (S.tieCount + 1 >= st.tieLimit) return { kind: "tieLimit", candidates: top };
    return st.runoffSpeech ? { kind: "defense", candidates: top } : { kind: "runoff", candidates: top };
  };
  /**
   * 最大トーナメントルールの投票順（純粋関数）: プレイヤー番号順（席順）。
   * 開始位置は startAfter の次の番号の人（startAfter が無ければ1番から）。startAfter は直前に死亡した人。
   * allSeats: 全員の席順 / voters: 投票できる人（席順） / startAfter: 直前に死亡した人のID（なければ null）
   */
  W.tournamentOrder = function (allSeats, voters, startAfter) {
    const v = [...voters];
    if (!v.length || !startAfter) return v;
    const ai = allSeats.indexOf(startAfter);
    if (ai < 0) return v;
    const idx = v.findIndex((id) => allSeats.indexOf(id) > ai);
    if (idx <= 0) return v;   // 次の番号の人がいなければ、先頭（1番側）から
    return [...v.slice(idx), ...v.slice(0, idx)];
  };

  /** 同数リミット到達時の処理: 追放なし / 同数候補からランダムで1人追放 */
  W.tieLimitTarget = function (S, candidates, rng) {
    if (S.settings.tieAction !== "random" || !candidates.length) return null;
    return pick(candidates, rng || Math.random);
  };
  /** 決選弁明で、いま発言できる人か（方式 solo: 現在の候補だけ / all: 候補全員） */
  W.canDefend = function (S, id) {
    if (S.stage !== "defense" || !S.defense) return false;
    if (!S.alive.includes(id)) return false;
    if (S.defense.style === "all") return S.defense.candidates.includes(id);
    return S.defense.candidates[S.defense.index] === id;
  };
  /** 全体チャットに発言できる人か（昼: 生存者 / 弁明: 候補だけ / 挙手制の投票ターン: 理由=本人だけ、質問=本人と相手だけ、他は見学） */
  W.canPublicChat = function (S, id) {
    if (!S.alive.includes(id)) return false;
    if (S.stage === "day") return true;
    if (S.stage === "defense") return W.canDefend(S, id);
    if (S.stage === "vote" && S.vote && S.vote.style && S.vote.style !== "simul") {
      const v = S.vote;
      if (v.turnPhase === "question") return v.current === id || v.questionWith === id;
      if (v.turnPhase === "reason" || v.turnPhase === "offer" || v.turnPhase === "cast") return v.current === id;
      return false;   // 挙手受付中は全体チャット不可
    }
    return false;
  };

  // ---- CO・結果開示（ONWのCOボタンの作法に寄せる。真偽の判定はシステムではしない＝騙り可） ----
  /** CO・結果開示ができるタイミングか: 全体チャットに発言できるタイミングと一致させる
   *  （昼の議論中は生存者全員 / 決選弁明中は弁明中の候補 / ターン制投票では理由タイム・質疑応答・投票フェーズの当事者。夜・朝・一斉投票中は不可） */
  W.canCo = function (S, id) { return W.canPublicChat(S, id); };
  /**
   * 役職COを記録する（純粋関数）。戻り値: 通知文（「占い師CO」）/ 不可なら null。
   * 変更はCOし直しで上書きする（ONWの作法。取り消しは無い）。
   */
  W.applyCo = function (S, id, role) {
    if (!ONW.wwRoles[role]) return null;
    if (!W.canCo(S, id)) return null;
    (S.claims = S.claims || {})[id] = role;
    return `${ONW.wwRoleName(role)}CO`;
  };
  /** 結果開示の表示文（履歴・通知で共用） */
  W.disclosureText = function (S, e) {
    const judge = e.white ? "人狼ではありませんでした" : "人狼でした";
    return e.kind === "seer"
      ? `${e.forDay}日目の占い結果: ${nameIn(S, e.target)} は ${judge}`
      : `${e.forDay}日目の霊媒結果: 追放された人は ${judge}`;
  };
  /**
   * 結果開示を記録する（純粋関数）。戻り値: 追加された開示エントリ / 不可なら null。
   * ・占い師COをしている人だけが占い結果を、霊媒師COをしている人だけが霊媒結果を開示できる。
   * ・forDay は「何日目の結果か」（1〜現在の日。範囲外は現在の日に丸める＝既定は直近の夜の結果の日）。
   *   過去の日の結果を後から出す（まとめ出し）使い方を想定し、開示は何件でも続けてよい。
   */
  W.applyReveal = function (S, id, d) {
    const kind = d && d.kind;
    if (kind !== "seer" && kind !== "medium") return null;
    if (!W.canCo(S, id)) return null;
    if ((S.claims || {})[id] !== kind) return null;   // その役職をCOしている場合だけ
    let target = null;
    if (kind === "seer") {
      target = d.target || null;
      if (!target || target === id || !S.roles[target]) return null;   // 占い結果は自分以外のプレイヤーを指す
    }
    const forDay = clampInt(d.forDay, 1, Math.max(1, S.day), S.day);
    const e = { from: id, kind, target, white: d.white === true, forDay, day: S.day };
    (S.disclosures = S.disclosures || []).push(e);
    return e;
  };
})(window.ONW);

(function (ONW) {
  const W = ONW.ww;
  const H = () => ONW.net._ww;   // net.js が渡す内部ハンドル（送信・タイマー・再描画）
  const PHASE_FOR = { role: "online_role", night: "online_night", morning: "online_morning", day: "online_day", defense: "online_day", vote: "online_vote", result: "online_result" };
  const host = {};
  ONW.wwHost = host;

  const byId = (g, id) => (g.players || []).find((p) => p.id === id);
  const isCpu = (g, id) => { const p = byId(g, id); return !!(p && p.isCpu); };
  const nameOf = (g, id) => (byId(g, id) || {}).name || (g.specNames && g.specNames[id]) || "観戦者";

  /** 宛先ごとの画面（自分の役職・自分への知らせ・見られるチャットだけを入れる） */
  function buildView(g, forId) {
    const S = g.wwState, spec = !forId || !byId(g, forId);
    const myRole = spec ? null : S.roles[forId];
    const meAlive = spec ? false : S.alive.includes(forId);
    const canWolf = !spec && S.settings.comm && myRole === "werewolf" && meAlive;
    const result = S.stage === "result";
    const deadMap = {};
    (S.dead || []).forEach((d) => { deadMap[d.id] = { cause: d.cause, day: d.day }; });
    const players = g.players.map((p) => ({
      id: p.id, name: p.name, cpu: !!p.isCpu, alive: S.alive.includes(p.id),
      role: (result || spec) ? S.roles[p.id] : (p.id === forId ? myRole : null),
      death: deadMap[p.id] || null,   // 死因と日数は公開情報（朝の発表・追放の発表で全員に知らされる）
    }));
    let resultData = null;
    if (result) {   // リザルトは wwState から再構築できる（引き継ぎ・再接続後も同じ内容になる）
      const rd = W.resultData(S);
      resultData = {
        winner: rd.winner, days: rd.days,
        players: rd.players.map((x) => ({ id: x.id, name: nameOf(g, x.id), role: x.role, death: x.death, won: x.won })),
        chronicle: rd.chronicle.map((x) => ({ id: x.id, name: nameOf(g, x.id), cause: x.cause, day: x.day })),
      };
    }
    const vote = S.vote ? {
      runoff: !!S.vote.runoff,
      style: S.vote.style || "simul",
      candidates: [...S.vote.candidates],
      myVote: spec ? null : (S.vote.votes[forId] || null),
      votedCount: Object.keys(S.vote.votes).length,
      voterCount: S.vote.voterCount || S.alive.length,
      turnPhase: S.vote.turnPhase || "cast",
      current: S.vote.current || null,
      questionWith: S.vote.questionWith || null,
      raised: [...(S.vote.raised || [])],
      order: S.vote.order ? [...S.vote.order] : null,
      myHand: spec ? false : (S.vote.raised || []).includes(forId),
      isMyTurn: !spec && S.vote.current === forId,
      castVotes: S.vote.style && S.vote.style !== "simul" ? Object.entries(S.vote.votes).map(([from, to]) => ({ from, to })) : null,   // 挙手制・最大トーナメントルールは投票がその場で公開
    } : null;
    return {
      mode: "ww", stage: S.stage, phase: PHASE_FOR[S.stage], day: S.day,
      players, myRole, myRoleName: myRole ? ONW.wwRoleName(myRole) : null, meAlive, spectator: spec,
      settings: { ...S.settings },
      claims: { ...(S.claims || {}) },   // COは公開情報（全員分を配る）
      myClaim: spec ? null : (S.claims || {})[forId] || null,
      canCo: !spec && W.canPublicChat(S, forId),   // CO・結果開示ができるタイミングか（発言可否と一致）
      disclosures: (S.disclosures || []).map((e) => ({ from: e.from, kind: e.kind, target: e.target, white: e.white, forDay: e.forDay, text: W.disclosureText(S, e) })),
      notices: spec ? [] : [...(S.notices[forId] || [])],
      events: [...S.events],
      wolfMates: canWolf ? S.alive.filter((id) => id !== forId && S.roles[id] === "werewolf").map((id) => ({ id, name: nameOf(g, id) })) : [],
      canWolfChat: canWolf,
      wolfLog: canWolf ? [...S.wolfLog] : [],
      wolfPicks: canWolf ? { ...(S.night ? S.night.picks : {}) } : null,
      myNight: spec ? null : {
        bite: S.night && S.night.picks ? (S.night.picks[forId] ?? null) : null,
        guard: S.night && S.roles[forId] === "knight" ? S.night.guard : null,
        divine: S.night && S.roles[forId] === "seer" ? S.night.divine : null,
        cands: S.stage !== "night" ? [] : myRole === "werewolf" ? (S.day >= 2 ? W.biteCandidates(S, forId) : [])
          : myRole === "knight" ? (S.day >= 2 ? W.guardCandidates(S, forId) : [])
          : myRole === "seer" ? ((S.day === 1 && S.settings.firstDivine !== "normal") ? [] : W.divineCandidates(S, forId)) : [],
      },
      lastNight: S.lastNight ? { ...S.lastNight } : null,
      vote, voteResult: S.voteResult ? JSON.parse(JSON.stringify(S.voteResult)) : null,
      defense: S.defense ? { candidates: [...S.defense.candidates], index: S.defense.index, style: S.defense.style, current: S.defense.style === "solo" ? S.defense.candidates[S.defense.index] : null } : null,
      winner: S.winner, winnerIds: [...(S.winnerIds || [])],
      resultData,
      remain: g.remain,
    };
  }
  host.buildView = buildView;

  function sync(g) {
    const h = H(); if (!h) return;
    h.sendAll((p) => ({ t: "wwview", view: buildView(g, p.id) }));
    h.sendSpec({ t: "wwview", view: buildView(g, null) });
    g.deadIds = (g.wwState.dead || []).map((d) => d.id);
    h.scheduleSnap();
  }
  function setStage(g, stage) {
    const S = g.wwState;
    S.stage = stage;
    g.phase = PHASE_FOR[stage];
    sync(g);
  }
  function timer(g, sec, fn) { H().startTimer(Math.max(1, Math.round(sec || 5)), fn); }

  // ---- 試合開始（net.startGame から呼ばれる） ----
  host.start = function (g, ctx) {
    const h = H();
    const players = ctx.players;
    const S = W.createState(players, W.settingsFrom(g));
    S.names = {}; players.forEach((p) => { S.names[p.id] = p.name; });
    g.wwState = S;
    g.inGame = true;
    g.players = players;
    g.playerCount = players.length;
    g.deadIds = []; g.ghostLog = []; g.chatLog = []; g.wwWolfLog = []; g.wwChannel = "main";
    setStage(g, "role");
    h.rerender();
    timer(g, g.timers.deal ?? 5, () => { if (g.wwState === S && S.stage === "role") startNight(g); });
  };

  function startNight(g) {
    const S = g.wwState;
    S.night = { picks: {}, guard: null, divine: null, lastGuard: S.night ? S.night.lastGuard : null };
    if (S.day === 1 && S.settings.firstDivine === "random") W.applyFirstRandomWhite(S);
    setStage(g, "night");
    fillCpuNight(g);
    sync(g);
    timer(g, g.timers.night, () => { if (S.stage === "night") resolveNight(g); });
  }
  function cpuNightTarget(g, id, cands) { return cands.length ? cands[Math.floor(Math.random() * cands.length)] : null; }
  function fillCpuNight(g) {
    const S = g.wwState;
    g.players.filter((p) => p.isCpu && S.alive.includes(p.id)).forEach((p) => {
      const role = S.roles[p.id];
      if (role === "werewolf" && S.day >= 2) {
        const cands = W.biteCandidates(S, p.id);
        const opts = S.settings.noBite ? [...cands, "none"] : cands;
        if (opts.length && S.night.picks[p.id] === undefined) S.night.picks[p.id] = cpuNightTarget(g, p.id, opts);
      } else if (role === "knight" && S.day >= 2) {
        if (S.night.guard == null) S.night.guard = cpuNightTarget(g, p.id, W.guardCandidates(S, p.id));
      } else if (role === "seer") {
        const skip = S.day === 1 && S.settings.firstDivine !== "normal";
        if (!skip && S.night.divine == null) S.night.divine = cpuNightTarget(g, p.id, W.divineCandidates(S, p.id));
      }
    });
  }
  function resolveNight(g) {
    const S = g.wwState;
    const { victim } = W.resolveNight(S);
    if (victim) {
      W.event(S, `昨夜、${nameOf(g, victim)} が無残な姿で発見されました。`);
      const h = H();
      if (!isCpu(g, victim)) h.send(victim, { t: "dead", v: true, log: g.ghostLog || [] });
    } else if (S.day >= 2) W.event(S, "昨夜の死者はいませんでした。");
    else W.event(S, "静かな夜が明けました。");
    if (finishIfWon(g)) return;
    setStage(g, "morning");
    timer(g, g.timers.morning ?? 10, () => { if (S.stage === "morning") startDay(g); });
  }
  function startDay(g) {
    const S = g.wwState;
    S.tieCount = 0;
    setStage(g, "day");
    timer(g, g.timers.day, () => { if (S.stage === "day") startVote(g, false, null); });
  }
  /** 投票の開始。方式は設定（simul / handFree / handOrder / maxTournament）。決選投票も同じ方式で回す */
  function startVote(g, runoff, candidates) {
    const S = g.wwState, style = S.settings.voteStyle;
    const voters = g.players.filter((p) => S.alive.includes(p.id)).map((p) => p.id);   // 席順（プレイヤー番号順）
    S.vote = {
      style, runoff: !!runoff, candidates: candidates ? [...candidates] : [...S.alive], votes: {},
      voterCount: voters.length, voters, raised: [], order: null, turnIndex: 0,
      turnPhase: style === "simul" ? "cast" : "hands", current: null, questionWith: null,
    };
    S.defense = null;
    setStage(g, "vote");
    if (style === "simul") {   // 一斉投票: CPUはランダムに投票する（v1の最小対応: 発言・COなし）
      g.players.filter((p) => p.isCpu && S.alive.includes(p.id)).forEach((p) => {
        if (S.vote.candidates.length) S.vote.votes[p.id] = S.vote.candidates[Math.floor(Math.random() * S.vote.candidates.length)];
      });
      sync(g);
      timer(g, g.timers.vote, () => { if (S.stage === "vote") resolveVote(g); });
      return;
    }
    if (style === "maxTournament") {   // 最大トーナメントルール: 番号順。初日は1番から、2日目以降は直前に死亡した人の次の番号から
      const startAfter = S.day === 1 ? null : ((S.lastNight && S.lastNight.victim) || S.lastExile || null);
      S.vote.order = W.tournamentOrder(g.players.map((p) => p.id), voters, startAfter);
      S.vote.turnPhase = "turn";
      beginTurn(g);
      return;
    }
    // 挙手制: CPUは最初から挙手したものとして扱う。人間は制限時間内に「挙手」する
    voters.forEach((id) => { if (isCpu(g, id)) S.vote.raised.push(id); });
    sync(g);
    timer(g, g.timers.vote, () => { if (S.stage === "vote" && S.vote && S.vote.turnPhase === "hands") closeHands(g); });
  }
  function closeHands(g) {
    const S = g.wwState, v = S.vote;
    v.order = W.buildHandOrder(v.style, v.voters, v.raised);
    v.turnPhase = "turn";
    beginTurn(g);
  }
  /** 挙手制・最大トーナメントルールの、1人ぶんの投票ターン */
  function beginTurn(g) {
    const S = g.wwState, v = S.vote;
    if (!v || !v.order) { resolveVote(g); return; }
    if (v.turnIndex >= v.order.length) { resolveVote(g); return; }
    v.current = v.order[v.turnIndex];
    v.questionWith = null;
    if (!S.alive.includes(v.current)) { v.turnIndex++; beginTurn(g); return; }
    if (isCpu(g, v.current)) {   // CPUは理由・質問なしでランダムに投票する（v1の最小対応）
      if (v.candidates.length) v.votes[v.current] = v.candidates[Math.floor(Math.random() * v.candidates.length)];
      v.turnIndex++;
      beginTurn(g);
      return;
    }
    if (v.runoff) { startCast(g); return; }   // 決選投票では投票先の名前のみ（理由タイム・質疑応答は適用しない）
    if (S.settings.voteReason) {   // 投票理由タイム（挙手制・最大トーナメントルールの両方に効く）
      v.turnPhase = "reason";
      setStage(g, "vote");
      timer(g, 30, () => { if (S.stage === "vote" && S.vote === v && v.turnPhase === "reason") questionOrCast(g); });
    } else questionOrCast(g);
  }
  function questionOrCast(g) {
    const S = g.wwState, v = S.vote;
    if (v.style === "maxTournament") {   // 最大トーナメントルール: 質問が中心手順（質問せず即投票も可）
      v.turnPhase = "offer";
      setStage(g, "vote");
      timer(g, 30, () => { if (S.stage === "vote" && S.vote === v && v.turnPhase === "offer") startCast(g); });
    } else startCast(g);   // 挙手制2種では質問は必須手順にしない
  }
  function startCast(g) {
    const S = g.wwState, v = S.vote;
    v.turnPhase = "cast";
    v.questionWith = null;
    setStage(g, "vote");
    timer(g, g.timers.vote, () => { if (S.stage === "vote" && S.vote === v && v.turnPhase === "cast") advanceTurn(g); });   // 時間切れは棄権
  }
  function advanceTurn(g) {
    const S = g.wwState, v = S.vote;
    if (!v) return;
    v.turnIndex++;
    v.current = null;
    beginTurn(g);
  }
  function publicVoteResult(g, counts, runoff) {
    const S = g.wwState;
    const list = Object.entries(counts).map(([id, n]) => ({ id, n })).sort((a, b) => b.n - a.n);
    // 投票先開示の設定が効くのは一斉投票のときだけ（挙手制・最大トーナメントルールは投票がその場で公開される）
    const reveal = S.vote.style !== "simul" || S.settings.voteReveal;
    return {
      counts: list,
      votes: reveal ? Object.entries(S.vote.votes).filter(([from]) => S.alive.includes(from)).map(([from, to]) => ({ from, to })) : null,
      runoff: !!runoff,
    };
  }
  function resolveVote(g) {
    const S = g.wwState;
    const { counts, top } = W.countVotes(S);
    S.voteResult = publicVoteResult(g, counts, S.vote.runoff);
    const countText0 = S.voteResult.counts.map((c) => `${nameOf(g, c.id)} ${c.n}票`).join("、");
    if (S.settings.voteStyle === "maxTournament") {   // 最大トーナメントルール: 同数最多→最終弁明→決選投票、決選でも同数ならランダム処刑（同数リミット等の設定より本家処理を優先）
      W.event(S, `${S.vote.runoff ? "決選投票" : "投票"}の結果: ${countText0 || "得票なし"}`);
      if (top.length === 1) { exile(g, top[0]); return; }
      if (!S.vote.runoff && top.length > 1) { S.tieCount++; startDefense(g, top); return; }
      if (top.length > 1) { const t = top[Math.floor(Math.random() * top.length)]; W.event(S, "決選投票でも同数のため、抽選で処刑者が決まりました。"); exile(g, t); return; }
      afterVote(g);
      return;
    }
    const dec = W.voteDecision(S);
    const countText = S.voteResult.counts.map((c) => `${nameOf(g, c.id)} ${c.n}票`).join("、");
    W.event(S, `${S.vote.runoff ? "決選投票" : "投票"}の結果: ${countText || "得票なし"}`);
    if (dec.kind === "exile") { exile(g, dec.id); return; }
    if (dec.kind === "tieLimit") {
      const target = W.tieLimitTarget(S, dec.candidates);
      if (target) { W.event(S, "同数が続いたため、抽選で追放が決まりました。"); exile(g, target); }
      else { W.event(S, "同数のため、本日の追放はありませんでした。"); afterVote(g); }
      return;
    }
    // 同数で決選へ（この同数をカウントする）
    S.tieCount++;
    if (dec.kind === "defense") startDefense(g, dec.candidates);
    else startVote(g, true, dec.candidates);
  }
  function startDefense(g, candidates) {
    const S = g.wwState;
    S.defense = { candidates: [...candidates], index: 0, style: S.settings.defenseStyle };
    setStage(g, "defense");
    if (S.defense.style === "all") {
      W.event(S, `決選弁明（全員同時・60秒）: ${candidates.map((id) => nameOf(g, id)).join("、")} が弁明できます。`);
      sync(g);
      timer(g, 60, () => { if (S.stage === "defense") startVote(g, true, candidates); });
    } else {
      W.event(S, `決選弁明: ${nameOf(g, candidates[0])} の弁明です。`);
      sync(g);
      timer(g, 30, () => { if (S.stage === "defense") nextDefense(g); });
    }
  }
  function nextDefense(g) {
    const S = g.wwState, d = S.defense;
    if (!d) return;
    d.index++;
    if (d.index >= d.candidates.length) { startVote(g, true, d.candidates); return; }
    W.event(S, `決選弁明: ${nameOf(g, d.candidates[d.index])} の弁明です。`);
    setStage(g, "defense");
    timer(g, 30, () => { if (S.stage === "defense") nextDefense(g); });
  }
  function exile(g, id) {
    const S = g.wwState;
    W.kill(S, id, "exile");
    S.lastExile = id;
    S.pendingMedium = id;
    W.event(S, `投票の結果、${nameOf(g, id)} が追放されました。`);
    const h = H();
    if (!isCpu(g, id)) h.send(id, { t: "dead", v: true, log: g.ghostLog || [] });
    afterVote(g);
  }
  function afterVote(g) {
    const S = g.wwState;
    S.vote = null; S.defense = null;
    if (finishIfWon(g)) return;
    S.day++;
    startNight(g);
  }
  function finishIfWon(g) {
    const S = g.wwState, w = W.winnerOf(S);
    if (!w) return false;
    S.winner = w;
    S.winnerIds = W.winnerIdsOf(S, w);
    setStage(g, "result");
    H().stopTimer();
    return true;
  }
  /** ホスト引き継ぎ後: 止まっていた時計を、その場面の続きから動かす */
  host.resume = function (g, remain) {
    const S = g.wwState; if (!S) return;
    sync(g);
    const sec = Math.max(1, Math.round(Number.isFinite(remain) ? remain : 10));
    if (S.stage === "role") timer(g, sec, () => { if (S.stage === "role") startNight(g); });
    else if (S.stage === "night") timer(g, sec, () => { if (S.stage === "night") resolveNight(g); });
    else if (S.stage === "morning") timer(g, sec, () => { if (S.stage === "morning") startDay(g); });
    else if (S.stage === "day") timer(g, sec, () => { if (S.stage === "day") startVote(g, false, null); });
    else if (S.stage === "defense") {
      if (S.defense && S.defense.style === "all") timer(g, sec, () => { if (S.stage === "defense") startVote(g, true, S.defense.candidates); });
      else timer(g, sec, () => { if (S.stage === "defense") nextDefense(g); });
    }
    else if (S.stage === "vote") {
      const v = S.vote;
      if (!v || v.style === "simul") timer(g, sec, () => { if (S.stage === "vote") resolveVote(g); });
      else if (v.turnPhase === "hands") timer(g, sec, () => { if (S.stage === "vote" && S.vote === v && v.turnPhase === "hands") closeHands(g); });
      else if (v.turnPhase === "reason") timer(g, sec, () => { if (S.stage === "vote" && S.vote === v && v.turnPhase === "reason") questionOrCast(g); });
      else if (v.turnPhase === "offer") timer(g, sec, () => { if (S.stage === "vote" && S.vote === v && v.turnPhase === "offer") startCast(g); });
      else if (v.turnPhase === "question") timer(g, sec, () => { if (S.stage === "vote" && S.vote === v && v.turnPhase === "question") startCast(g); });
      else if (v.turnPhase === "cast") timer(g, sec, () => { if (S.stage === "vote" && S.vote === v && v.turnPhase === "cast") advanceTurn(g); });
      else sync(g);
    }
  };
  /** ホストのスキップ（net.hostNext から） */
  host.next = function (g) {
    const S = g.wwState; if (!S) return;
    H().clearTimers();
    if (S.stage === "role") startNight(g);
    else if (S.stage === "night") resolveNight(g);
    else if (S.stage === "morning") startDay(g);
    else if (S.stage === "day") startVote(g, false, null);
    else if (S.stage === "defense") { if (S.defense && S.defense.style === "all") startVote(g, true, S.defense.candidates); else nextDefense(g); }
    else if (S.stage === "vote") { const v = S.vote; if (!v || v.style === "simul") resolveVote(g); else if (v.turnPhase === "hands") closeHands(g); else advanceTurn(g); }
  };

  // ---- 参加者からの操作・チャット ----
  host.recv = function (g, id, d) {
    const S = g.wwState; if (!S) return;
    const h = H();
    if (d.t === "wwact") {
      if (S.stage !== "night" || !S.alive.includes(id) || isCpu(g, id)) return;
      const role = S.roles[id], t = d.target || null;
      if (role === "werewolf" && S.day >= 2) {
        if (t === "none") { if (S.settings.noBite) S.night.picks[id] = "none"; }
        else if (W.biteCandidates(S, id).includes(t)) S.night.picks[id] = t;
      } else if (role === "knight" && S.day >= 2) {
        if (t && W.guardCandidates(S, id).includes(t)) S.night.guard = t;
      } else if (role === "seer") {
        const skip = S.day === 1 && S.settings.firstDivine !== "normal";
        if (!skip && t && W.divineCandidates(S, id).includes(t)) S.night.divine = t;
      }
      sync(g);
      return;
    }
    if (d.t === "wwhand") {   // 挙手制: 挙手した順に記録する。全員が挙手したら早めに締める
      const v = S.vote;
      if (S.stage !== "vote" || !v || v.style === "simul" || v.style === "maxTournament" || v.turnPhase !== "hands" || !S.alive.includes(id) || isCpu(g, id)) return;
      if (!v.raised.includes(id)) v.raised.push(id);
      if (v.voters.every((x) => v.raised.includes(x))) { closeHands(g); return; }
      sync(g);
      return;
    }
    if (d.t === "wwturn") {   // 最大トーナメントルールの質疑応答まわり（開始・終了）と、理由タイムの終了
      const v = S.vote;
      if (S.stage !== "vote" || !v || v.current !== id || isCpu(g, id)) return;
      if (d.kind === "question" && v.style === "maxTournament" && v.turnPhase === "offer" && d.target && d.target !== id && S.alive.includes(d.target)) {
        v.turnPhase = "question";
        v.questionWith = d.target;
        setStage(g, "vote");
        timer(g, 60, () => { if (S.stage === "vote" && S.vote === v && v.turnPhase === "question") startCast(g); });   // 質疑応答は最大1分
        return;
      }
      if (d.kind === "toVote" && ["reason", "offer", "question"].includes(v.turnPhase)) { startCast(g); return; }
      return;
    }
    if (d.t === "wwvote") {
      if (S.stage !== "vote" || !S.vote || !S.alive.includes(id) || isCpu(g, id)) return;
      const v = S.vote;
      if (v.style !== "simul") {   // 挙手制・最大トーナメントルール: 自分のターンの投票フェーズでのみ投票でき、投票したら次へ
        if (v.turnPhase !== "cast" || v.current !== id) return;
        if (d.target && v.candidates.includes(d.target)) { v.votes[id] = d.target; advanceTurn(g); }
        return;
      }
      if (d.target && v.candidates.includes(d.target)) v.votes[id] = d.target;
      else if (!d.target) delete v.votes[id];
      sync(g);
      return;
    }
    if (d.t === "wwco") {   // 役職CO（ONWのCOボタンと同じく、チャットに「名前: ○○CO」の行で全員へ通知する）
      if (isCpu(g, id)) return;
      const text = W.applyCo(S, id, d.role);
      if (!text) return;
      h.pushChat(null, `${nameOf(g, id)}: ${text}`, "co");
      sync(g);
      return;
    }
    if (d.t === "wwreveal") {   // 結果開示（占い師CO・霊媒師COをしている場合だけ。何日目の結果かを指定でき、続けて何件でも出せる）
      if (isCpu(g, id)) return;
      const e = W.applyReveal(S, id, d);
      if (!e) return;
      h.pushChat(null, `${nameOf(g, id)}: ${W.disclosureText(S, e)}`, "co");
      sync(g);
      return;
    }
    if (d.t === "wwolfchat") {
      const text = String(d.text || "").replace(/\s+/g, " ").trim().slice(0, 300);
      if (!text || !S.settings.comm || S.roles[id] !== "werewolf" || !S.alive.includes(id)) return;
      S.wolfLog.push({ name: nameOf(g, id), text, kind: "wolf", at: Date.now() });
      if (S.wolfLog.length > 200) S.wolfLog.splice(0, S.wolfLog.length - 200);
      g.players.forEach((p) => {
        if (!p.isCpu && S.alive.includes(p.id) && S.roles[p.id] === "werewolf") h.send(p.id, { t: "wwolfchatlog", log: S.wolfLog });
      });
      return;
    }
    if (d.t === "chat") {
      if (!W.canPublicChat(S, id) || isCpu(g, id)) return;
      const text = String(d.text || "").trim().slice(0, 300);
      if (text) h.pushChat(nameOf(g, id), text, "chat");
      return;
    }
    if (d.t === "ghost") {
      const spec = (g.spectators || []).includes(id) || (id === h.HS() && g.hostSpec);
      if (!spec && S.alive.includes(id)) return;
      const text = String(d.text || "").trim().slice(0, 300);
      if (!text) return;
      g.ghostLog.push({ name: nameOf(g, id), text, kind: "chat", at: Date.now() });
      h.sendGhost();
      return;
    }
  };
})(window.ONW);

(function (ONW) {
  const W = ONW.ww;
  /** ホストから届いた人狼モードのメッセージを、自分の画面用状態へ反映する（net.js の onMsg から呼ばれる） */
  W.onMsg = function (g, d) {
    if (d.t === "wwview" && d.view) {
      g.wwView = d.view;
      g.phase = d.view.phase;
      if (ONW.presence) ONW.presence.sync();   // Discord連携: 人狼モードでも試合開始・進行を送る（js/presence.js）
      g.isDead = !d.view.spectator && !d.view.meAlive;
      if (d.view.spectator) g.isSpectator = true;
      if (d.view.canWolfChat) g.wwWolfLog = d.view.wolfLog || [];
      if (ONW.ui && ONW.ui.render) ONW.ui.render(g);
      return true;
    }
    if (d.t === "wwolfchatlog") {
      g.wwWolfLog = d.log || [];
      if (g.wwView) g.wwView.wolfLog = g.wwWolfLog;
      if (ONW.ui && ONW.ui.updateChat) ONW.ui.updateChat();
      return true;
    }
    return false;
  };
  /** 自分の操作をホストへ送る（ホスト本人のときは net 側で直接届く） */
  W.send = function (msg) { if (ONW.net && ONW.net.__hostSend) ONW.net.__hostSend.send(msg); };
  W.act = function (target) { W.send({ t: "wwact", target: target || null }); };
  W.claim = function (role) { W.send({ t: "wwco", role }); };
  W.reveal = function (kind, target, white, forDay) { W.send({ t: "wwreveal", kind, target: target || null, white: !!white, forDay }); };
  W.vote = function (target) { W.send({ t: "wwvote", target: target || null }); };
  W.hand = function () { W.send({ t: "wwhand" }); };
  W.turn = function (kind, target) { W.send({ t: "wwturn", kind, target: target || null }); };
  /** チャットの送信先切り替え（全体 / 狼チャット）。テレパシストの切替と同じ考え方 */
  W.setChannel = function (ch) {
    const g = ONW.game; if (!g) return;
    g.wwChannel = ch === "wolf" ? "wolf" : "main";
    if (ONW.ui && ONW.ui.render) ONW.ui.render(g);
  };
})(window.ONW);
