/**
 * vote.js
 * ------------------------------------------------------------
 * 昼フェーズ（議論タイム→投票→結果判定）の進行を扱うファイル。
 * 勝敗判定は ONE NIGHT WEREWOLF の基本ルールに沿った簡易版で、
 * 役職追加にともなう特殊勝利条件（エセ人狼以外の特殊勝利など）は
 * TODO として今後詰めていく。
 * ------------------------------------------------------------
 */
window.ONW = window.ONW || {};

(function (ONW) {
  /** 受動効果で見る役職: 最終盤面のカードを、模倣の人狼なら模倣先に読み替えた役職（マイクラ版 roleForMimicEffect。js/roles/wolf/wolf/mimic_wolf.js）。カードそのものを見る所（陣営・人狼判定）は game.currentRoles のまま */
  const E = (game, id) => (ONW.mimic ? ONW.mimic.eff(game, id) : game.currentRoles[id]);
  const ES = (game, id) => ONW.chemical ? ONW.chemical.effRoles(game, id) : [E(game, id)];
  const hasE = (game, id, role) => ES(game, id).includes(role);
  const hasCard = (game, id, role) => ONW.chemical ? ONW.chemical.hasRole(game, id, role) : game.currentRoles[id] === role;

  const vote = {};

  /** 議論タイムを開始する（タイマーは任意） */
  vote.startDiscussion = function startDiscussion(game) {
    game.phase = ONW.PHASE.DAY;
    game.votePhaseStarted = false;
    game.discussionSecondsLeft = game.timers?.day ?? 0;
  };

  /** その人のカード全部（ケミカルは2枚。initial=true なら配布時点） */
  const cardsOf = (game, id, initial) => ONW.chemical ? ONW.chemical.rolesOf(game, id, initial) : [(initial ? game.initialRoles : game.currentRoles)[id]];
  /** 闇堕ちした魔法少女か（ケミカルのもう1枚側・模倣先が魔法少女の場合も人狼判定に数える） */
  const isDarkJudge = (game, id) => (game.mgDarkFallen || []).includes(id) &&
    (cardsOf(game, id).includes("magical_girl") || ES(game, id).includes("magical_girl"));
  /** 本物の人狼系のカードを持っているか（ケミカルはどちらかのカード。白狼・忘却の人狼を模倣した模倣の人狼は数えない） */
  const hasRealWolf = (game, id, kingMode) => {
    let found = false;
    const check = () => { if (ONW.vote.isRealWolfKind(game.currentRoles[id], kingMode) && !(ONW.mimic && ONW.mimic.notWolfJudge(game, id))) found = true; };
    check();
    if (!found && ONW.chemical && ONW.chemical.is(game, id)) ONW.chemical.withSlot(game, id, "sub", check);
    return found;
  };

  /**
   * 狂人の人狼判定昇格（狂人代用人狼）。
   * 設定ONで、最終盤面に本物の人狼が1人もおらず、狂人がいるとき、狂人のうち1人を人狼判定に昇格させる。
   * 例外: 双子が上書きで狂人系になった場合は、元双子全員が昇格する（g.twinMadGroup）。
   * 昇格するのは「配布時に決めておいたカード」（certainPromotion が決める）で、役職が入れ替わっても
   * 昇格の判定ごとカードについていく。最終的にそのカードを持っている人が昇格する。
   * （カードが墓地にあるなど持ち主がいない場合や、将来の「上書き型」の能力で狂人でなくなった場合は、残った狂人からランダム）
   */
  vote.updatePromotion = function updatePromotion(game) {
    const prev = game.promotedWolfIds || [];
    game.promotedWolfIds = [];
    const ids = game.players.map((p) => p.id), kingMode = ONW.vote.kingPromotion(game, game.currentRoles);
    if (!game.fakeWolfWhenNoWolf && !kingMode) return;
    if (ids.some((id) => hasRealWolf(game, id, kingMode))) return;   // 人狼判定に数えない模倣の人狼しかいなければ、狂人の昇格が起きる（wolfJudgeIds と揃える）
    if (ids.some((id) => isDarkJudge(game, id))) return;   // 闇堕ちした魔法少女は人狼判定なので、狂人の昇格は起きない（マイクラ版 isRealWolfId）
    const mads = ids.filter((id) => cardsOf(game, id).some((r) => ONW.MAD_KIND.includes(r)));
    if (!mads.length) return;
    const holder = game.masterCard ? ids.find((id) => ONW.cardAt(game, id) === game.masterCard || ONW.cardAt(game, id + "#chemical") === game.masterCard) : null;
    // 昼の黒狐など投票判定より前に何度も呼ばれても昇格者がぶれないよう、既存の昇格者がまだ狂人系ならそのままにする
    const primary = holder && mads.includes(holder) ? holder : (prev.find((id) => mads.includes(id)) || ONW.utils.randomChoice(mads));
    // 双子が上書きで狂人系になった場合は元双子全員が昇格する（どっちも昇格。作者仕様 2026-12-13。
    // twins.js の overwrite が g.twinMadGroup に元メンバーを記録する。最終盤面で狂人系の人だけ）
    const twinMad = game.twinMadGroup || [];
    game.promotedWolfIds = twinMad.includes(primary) ? twinMad.filter((id) => mads.includes(id)) : [primary];
  };

  /** 人狼系か（人狼王が「他の人狼系」を探すときは、人狼王自身は数えない: kingMode のとき人狼王は除く） */
  vote.isRealWolfKind = function isRealWolfKind(role, kingMode) {
    return ONW.WOLF_KIND.includes(role) && !(kingMode && role === ONW.ROLE.WOLF_KING);
  };

  /**
   * 人狼王の昇格（マイクラ版 updatePromotedWolfId の forceForWolfKing と同じ考え方）。
   * 人狼王がいて、自分（人狼王）以外の人狼系が誰もいなくて、狂人系が1人以上いるときは、「狂人代用人狼」の設定がOFFでも、狂人を1人人狼判定に昇格させる。
   * roles = 役職の表（currentRoles または initialRoles）
   */
  vote.kingPromotion = function kingPromotion(game, roles) {
    const ids = game.players.map((p) => p.id), initial = roles === game.initialRoles;
    const cards = (id) => cardsOf(game, id, initial);
    if (!ids.some((id) => cards(id).includes(ONW.ROLE.WOLF_KING))) return false;
    if (ids.some((id) => cards(id).some((r) => r !== ONW.ROLE.WOLF_KING && ONW.WOLF_KIND.includes(r)))) return false;
    return ids.some((id) => cards(id).some((r) => ONW.MAD_KIND.includes(r)));
  };

  /**
   * 配布時点で「どの狂人（のカード）が昇格するか」を決める（なければ null）。狂信者に「ご主人」として見せる人でもある。
   * 条件: 狂人代用人狼ON / 人狼系が誰にも配られていない / 狂人系が1人以上（2人以上なら配布時に1人を抽選して固定）。人狼王だけがいるときは、設定OFFでも昇格する(人狼王の昇格)。
   * 役職を動かす役職（怪盗・墓荒らし・いたずらっ子）がいても、昇格の判定はカードについていく。
   */
  vote.certainPromotion = function certainPromotion(game) {
    const ids = game.players.map((p) => p.id), ini = game.initialRoles, kingMode = ONW.vote.kingPromotion(game, ini);   // 人狼王だけがいる配役は、設定OFFでも昇格する
    if (!game.fakeWolfWhenNoWolf && !kingMode) return null;
    if (ids.some((id) => cardsOf(game, id, true).some((r) => ONW.vote.isRealWolfKind(r, kingMode)))) return null;
    const mads = ids.filter((id) => cardsOf(game, id, true).some((r) => ONW.MAD_KIND.includes(r)));
    if (!mads.length) return null;
    if (!mads.includes(game.masterPick)) game.masterPick = mads.length === 1 ? mads[0] : ONW.utils.randomChoice(mads);
    game.masterCard = (!ONW.MAD_KIND.includes(ini[game.masterPick]) && ONW.chemical && ONW.chemical.is(game, game.masterPick) ? "C:" : "P:") + game.masterPick;   // 昇格の判定はこのカードについていく（ケミカルのもう1枚側の狂人ならそのカード）
    return game.masterPick;
  };

  /**
   * 墓荒らしが狂人系（狂信者など）を墓地から取ったとき、自分自身の昇格が確定するか。
   * 条件: 狂人代用人狼ON / 配布時点でプレイヤーに人狼系も狂人系もいない（= 他に昇格が決まっている狂人がいない）。
   * 確定するなら、昇格の判定を「いま手にした狂人のカード」にひも付けて true を返す。
   */
  vote.claimSelfPromotion = function claimSelfPromotion(game, pid) {
    if (!game.fakeWolfWhenNoWolf || !ONW.MAD_KIND.includes(game.currentRoles[pid])) return false;
    const ini = game.initialRoles;
    if (game.players.some((q) => ONW.WOLF_KIND.includes(ini[q.id]) || ONW.MAD_KIND.includes(ini[q.id]))) return false;
    game.masterPick = pid;
    game.masterCard = ONW.cardAt(game, pid);   // 手にした狂人のカード（のちに入れ替わっても判定はカードについていく）
    return true;
  };

  /** 人狼判定のプレイヤーID（本物の人狼 + 昇格した狂人 + 闇堕ちした魔法少女。ケミカルはどちらかのカード） */
  vote.wolfJudgeIds = function wolfJudgeIds(game) {
    if (!game || !game.players || !game.currentRoles) return [];
    vote.updatePromotion(game);   // 昇格は投票判定まで未計算のことがある（昼の黒狐など）。ここで確定させてから数える
    return game.players.map((p) => p.id).filter((id) =>
      hasRealWolf(game, id, false) ||   // 白狼・忘却の人狼を模倣した模倣の人狼は人狼判定に数えない（7of9）
      ((game.promotedWolfIds || []).includes(id) && cardsOf(game, id).some((r) => ONW.MAD_KIND.includes(r))) ||
      isDarkJudge(game, id));   // 闇堕ちした魔法少女は人狼判定（マイクラ版 isRealWolfId / isWolfTeamId）
  };

  /** 投票フェーズへ切り替える */
  vote.startVoting = function startVoting(game) {
    game.votePhaseStarted = true;
    game.votes = {};
  };

  /** 1票を記録する。馬の狂人の暴れ馬状態が発動している間は、一度投票した先から変更できない（js/roles/wolf/mad/horse_madman.js）。変更できなければ false を返す */
  vote.castVote = function castVote(game, voterId, targetId) {
    if (ONW.horseMadman && !ONW.horseMadman.canChange(game, voterId, targetId)) return false;
    game.votes[voterId] = targetId;
    return true;
  };

  /** 全員分の投票が揃っているか */
  vote.isVotingComplete = function isVotingComplete(game) {
    return game.players.every((p) => game.votes[p.id] != null);
  };

  /**
   * 1人の投票が何票ぶんか。最終盤面でメイヤーを持っている人は、ルーム設定の票数（2〜10票）ぶん。狂ったメイヤーは別の設定（狂ったメイヤーの投票数。2〜10票）ぶん。それ以外は1票。ギャンブラーは妖狐投票・通常投票・魔界公爵追放会議それぞれで別々に0〜3票（g.gamblerWeights）。
   * キツネ狩りは、狐系への妖狐投票に成功した場合（g.kitsuneHunterHunt.success）、通常投票で2票になる
   * （妖狐投票そのものの集計では2票にしないため、妖狐投票が完了したあとだけ効かせる。メイヤー等と重なったら大きいほう）。
   * 酔いが覚めていない酔っ払いは、まだ自分の役職の能力を使えないので1票（新聞配達員・チキンの逆転と同じ扱い）。
   * モーゼスは元の票数が0で、能力を使われた回数ぶんの票（封印中・酔い中は1票）。
   */
  vote.weightOf = function weightOf(game, voterId, kind) {   // kind: "fox" 妖狐投票 / "duke" 魔界公爵追放会議 / 省略時は game.voteKind（妖狐投票の集計中は "fox"）か通常投票。true は旧呼び出しで妖狐投票。キツネ狩りの成功で増える2票は通常投票からなので妖狐投票では数えない
    const voteKind = kind === true ? "fox" : (kind || game.voteKind || "main"), foxVote = voteKind === "fox";
    if (ONW.fanatic && ONW.fanatic.lostBy(game, voterId) && !ONW.hiddenDrunk(game, voterId)) return 0; if (ONW.blasphemer && ONW.blasphemer.lostBy(game, voterId) && !ONW.hiddenDrunk(game, voterId)) return 0;   // 発狂死する冒涜者も投票権を失う   // 鍵師のロックで狂人になれなかった背徳者: 投票権を失う
    if (ONW.trapMaster && ONW.trapMaster.noVote(game, voterId)) return 0;   // 罠師の罠を踏んだ人: 投票権を失う（マイクラ版 noVoteIds。妖狐投票も同じ weightOf を使うため無効になる）
    // 盗賊（js/roles/village/thief.js）: 元の票数に、盗んだ分(+)と盗まれた分(−)を反映する（下限0）。マイクラ版 vote.js の盗賊と同じ
    // イカロス（js/roles/village/icarus.js）: 盗賊の増減を反映したあとで、分け与えられた票数を足す（マイクラ版 vote.js: 盗賊のあとで icarusVoteBonus を足す）。メイヤー・ギャンブラーなど全ての票数に足される。投票権を失った人（背徳者）は上で 0 を返す
    const ic = ONW.icarus ? ONW.icarus.bonusOf(game, voterId) : 0;
    const thief = (w) => (ONW.thief ? ONW.thief.adjust(game, voterId, w) : w) + ic;
    // ギャンブラー（js/roles/village/gambler.js）: 最終盤面で持っていて酔いが覚めている人は、試合開始時に投票の種類ごとに引いた0〜3票（人についた票数）。封印は見ない（マイクラ版 vote.js と同じ）
    if (ONW.gambler && ONW.gambler.active(game, voterId)) return thief(ONW.gambler.of(game, voterId, voteKind));
    // モーゼス（js/roles/village/moses.js）: 元の票数は0。能力を使われた回数ぶんの票（役職＝カードに付属）。封印中・酔いが覚めていない酔っ払いは1票。盗賊の増減・イカロスの分は他の役職と同じく足される
    if (game.currentRoles && hasE(game, voterId, ONW.ROLE.MOSES) && ONW.moses && !ES(game, voterId).some((r) => [ONW.ROLE.MAYOR, ONW.ROLE.MAD_MAYOR].includes(r))) return thief(ONW.moses.weight(game, voterId));
    { const ws = [];
      if (game.currentRoles && hasE(game, voterId, ONW.ROLE.MAYOR) && !ONW.hiddenDrunk(game, voterId) && !ONW.seal.is(game, voterId)) ws.push(ONW.mayorVotes(game));
      if (game.currentRoles && hasE(game, voterId, ONW.ROLE.MAD_MAYOR) && !ONW.hiddenDrunk(game, voterId) && !ONW.seal.is(game, voterId)) ws.push(ONW.madMayorVotes(game));
      if (game.currentRoles && hasE(game, voterId, ONW.ROLE.TOFU_WOLF) && !ONW.hiddenDrunk(game, voterId) && vote.mapoOn(game)) ws.push(2);
      if (voteKind === "main" && ONW.blackBird && ONW.blackBird.hasMapo(game, voterId) && !ONW.hiddenDrunk(game, voterId)) ws.push(2);   // 黒鳥の狂人: 麻婆豆腐を付与された人は通常投票で2票（妖狐投票・魔界公爵追放会議では効かない）
      if (!foxVote && ONW.kitsuneHunter && game.foxVote && game.foxVote.completed && ONW.kitsuneHunter.hasSuccess(game, voterId) && ONW.kitsuneHunter.active(game, voterId)) ws.push(2);   // キツネ狩り: 狐系への妖狐投票に成功したら通常投票で2票（妖狐投票の完了後だけ。封印・酔い中は働かない）
      if (ws.length) return thief(Math.max(...ws));
    }
    return thief(1);
  };

  /** 結果発表などの「票数」の表示: 0票の人（盗賊に盗まれて0票になった人など）は「(無効)」、それ以外は「(N)」。投票先は0票でも出す */
  vote.wLabel = function wLabel(w) { return w === 0 ? "(無効)" : `(${w || 1})`; };

  /**
   * 麻婆の人狼の効果が働いているか（最終盤面に麻婆の人狼がいて、酔いが覚めている）。
   * excl（Set）に入っている人は数えない（昼中に先に死亡した人・同じ投票で追放される人）。
   */
  vote.mapoOn = function mapoOn(game, excl) {
    return game.players.some((p) => hasE(game, p.id, ONW.ROLE.MAPO_WOLF) && !ONW.hiddenDrunk(game, p.id) && !(excl && excl.has(p.id)));
  };

  /**
   * 麻婆の人狼か葱の人狼のどちらかが盤面にいるか（豆腐の人狼の「1票でメンタル崩壊しない」判定。
   * 本家 hasMapoOrNegiWolf と同じ: 麻婆でも葱でも守られる。2票持ちのほうは mapoOn = 麻婆だけ）。
   * excl（Set）に入っている人は数えない（昼中に先に死亡した人・同じ投票で追放される人）。
   */
  vote.mapoOrNegiOn = function mapoOrNegiOn(game, excl) {
    return game.players.some((p) => (hasE(game, p.id, ONW.ROLE.MAPO_WOLF) || hasE(game, p.id, ONW.ROLE.NEGI_WOLF)) && !ONW.hiddenDrunk(game, p.id) && !(excl && excl.has(p.id)));
  };

  /**
   * 豆腐の人狼のメンタル崩壊（1票でも入ったら、つられる人と同時に追放）になる人。
   * 麻婆の人狼・葱の人狼がいる間は、1票ではメンタル崩壊しない（最多得票のときだけ、通常の追放として死ぬ）。
   * ただし麻婆・葱が昼中に先に死亡している / 同じ投票で追放される場合は、効果が消えているのでメンタル崩壊する（本家 applySpecialVoteDeaths と同じ）。
   * counts: 得票数 / eliminated: 追放が決まっている人 / gone: 昼中に先に死んだ人の Set
   */
  vote.mentalIds = function mentalIds(game, counts, eliminated, gone) {
    if (vote.mapoOrNegiOn(game, new Set([...gone, ...(eliminated || [])]))) return [];
    return game.players.map((p) => p.id).filter((id) => hasE(game, id, ONW.ROLE.TOFU_WOLF) && (counts[id] || 0) > 0 && !gone.has(id));
  };

  /**
   * 御乱心（マイクラ版 scripts/vote.js effectiveVoteRecords の最初。js/roles/village/goranshin.js）。
   * 御乱心に選ばれた人（投票者）の投票先を、生きている全員からランダムに1人へ書き換える。ペンギン・交換者・番犬・妖精さんより先に働く。
   * 戻り値: { votes: 書き換えたあとの投票先 { 投票者ID: 投票先ID }, list: [{ by, voterId, fromId, toId, w }（使った順）] }（game.votes は書き換えない）。御乱心が使われていなければ votes は game.votes と同じ内容・list は空。
   */
  vote.goranshinRun = function goranshinRun(game) {
    const base = ONW.elfrinde ? ONW.elfrinde.shiftVotes(game, game.votes || {}) : (game.votes || {});   // エルフリンデ（侵食）: 投票先のずれが一番先（マイクラ版 baseVotes の加工順）。元の game.votes は書き換えない
    if (!vote.mainVote(game)) return { votes: { ...base }, list: [] };   // 御乱心は通常投票のみ（妖狐投票・魔界公爵追放会議では書き換えない。作者仕様 2026-12-28）
    return ONW.goranshin ? ONW.goranshin.run(game, base) : { votes: { ...base }, list: [] };
  };
  /** 羊の狂人の投票先ランダム化（御乱心の直後・ペンギンより前。マイクラ版 effectiveVoteRecords の加工順: 御乱心 → 羊の狂人 → エルフリンデ → ペンギン。エルフリンデのずれは goranshinRun の中ですでに一番先に入っている） */
  vote.sheepRun = function sheepRun(game) {
    const base = vote.goranshinRun(game);
    if (!ONW.sheepMadman || !vote.mainVote(game)) return base;   // 羊の狂人は通常投票のみ（妖狐投票・魔界公爵追放会議では書き換えない。作者仕様 2026-12-28）
    const r = ONW.sheepMadman.applyToVotes(game, base.votes);
    return { votes: r.votes, list: r.list };
  };
  /**
   * 御乱心の途中経過（結果発表の演出用）: { list: [{ by, voterId, fromId, toId, w }（使った順）], steps: [書き換える前の得票数, 1つ目を書き換えた後, ...] }
   * 最初の要素は元の投票（game.votes）の得票数、最後の要素は御乱心のあとの得票数（＝羊の狂人の sheepSteps の最初の要素）。番犬の飼い主への票は表示から外す（penguinSteps と同じ）。
   * 御乱心が使われていない（または効果のなかった）試合は list が空で steps は1つだけ。
   */
  vote.goranshinSteps = function goranshinSteps(game) {
    const guard = vote.guardedIds(game), shown = (c) => { const o = { ...c }; guard.forEach((id) => { delete o[id]; }); return o; };
    const list = vote.goranshinRun(game).list;
    let counts = {};
    Object.entries(game.votes || {}).forEach(([voterId, targetId]) => { const w = vote.weightOf(game, voterId); if (w > 0) counts[targetId] = (counts[targetId] || 0) + w; });
    const steps = [shown(counts)];
    list.forEach((x) => {
      counts = { ...counts };
      if (x.w > 0) {
        const left = (counts[x.fromId] || 0) - x.w;
        if (left > 0) counts[x.fromId] = left; else delete counts[x.fromId];
        counts[x.toId] = (counts[x.toId] || 0) + x.w;   // 票数0の人（盗賊に盗まれた人）の票は動かない（0票の項目は作らない）
      }
      steps.push(shown(counts));
    });
    return { list: list.map((x) => ({ by: x.by, voterId: x.voterId, fromId: x.fromId, toId: x.toId, w: x.w })), steps };
  };
  /**
   * 羊の狂人の途中経過（結果発表の演出用）: { list: [{ by, voterId, fromId, toId, w, self }（使った順）], steps: [御乱心のあとの得票数, 1つ目を書き換えた後, ...] }
   * 最初の要素は vote.goranshinSteps の最後の要素、最後の要素は vote.tally(game, { pre: true }) と同じ（＝ペンギンが滑らせる前の得票数）。番犬の飼い主への票は表示から外す（goranshinSteps と同じ）。
   * 羊の狂人が使われていない（または効果のなかった）試合は list が空で steps は1つだけ。
   */
  vote.sheepSteps = function sheepSteps(game) {
    const guard = vote.guardedIds(game), shown = (c) => { const o = { ...c }; guard.forEach((id) => { delete o[id]; }); return o; };
    const gs = vote.goranshinSteps(game);
    const list = vote.sheepRun(game).list;
    let counts = { ...(gs.steps[gs.steps.length - 1] || {}) };
    const steps = [shown(counts)];
    list.forEach((x) => {
      counts = { ...counts };
      if (x.w > 0) {
        const left = (counts[x.fromId] || 0) - x.w;
        if (left > 0) counts[x.fromId] = left; else delete counts[x.fromId];
        counts[x.toId] = (counts[x.toId] || 0) + x.w;
      }
      steps.push(shown(counts));
    });
    return { list: list.map((x) => ({ by: x.by, voterId: x.voterId, fromId: x.fromId, toId: x.toId, w: x.w, self: !!x.self })), steps };
  };

  /**
   * ペンギン（マイクラ版 scripts/vote.js の「ペンギン」の処理と同じ。js/roles/village/penguin.js）。
   * 投票の集計の最初に、投票先を書き換える: ペンギンに投票した人の票は、ペンギンが投票した先へ「滑って移動」する（入れ替えではなく移動。票の重みはそのまま）。
   *   ・働くペンギン: 最終盤面でペンギンを持っている人（模倣の人狼が模倣していれば模倣先＝E）で、酔いが覚めていて、封印されていない人。投票していなければ何も起きない。
   *   ・ペンギンに投票した「ペンギンの人」の票も滑る（ペンギンが入れた票も、ほかの人の票と同じ。そのペンギンの働き・封印・酔いは見ない）。ただし1匹のペンギンが滑らせるのは1回まで（プレイヤーの並びの順に1匹ずつ、1回だけ処理する。同じペンギンが2回働くことはない）。
   *   ・ペンギンが投票した先が、ペンギンに投票した本人だったときは、その人の票は自分自身に残る（滑った先＝その人本人になるだけ。滑り方の規則は同じ）。
   *   ・ペンギンが複数いるときは、プレイヤーの並びの順に1人ずつ処理する（先のペンギンが書き換えた投票先を、あとのペンギンが見る。マイクラ版と同じ）。
   *   ・番犬の噛殺・シュレディンガーの猫・実績など「誰が誰に投票したか」の条件は、元の投票先（game.votes）のまま（マイクラ版も元の票を見る）。票数の集計・結果発表の表示だけが滑ったあとの票になる。
   *   ・処理の順番: ペンギン → 交換者（票数の入れ替え）→ 番犬（飼い主への票を無効）。
   * 戻り値: { slides: [{ penguinId, toId, moves: [{ voterId, toId, w }], w: 滑った票数の合計 }], votes: 滑ったあとの投票先 { 投票者ID: 投票先ID } }（game.votes は書き換えない）
   */
  vote.penguinOn = function penguinOn(game, id) {
    if (!game.currentRoles || ONW.hiddenDrunk(game, id) || (ONW.seal && ONW.seal.is(game, id))) return false;
    if (E(game, id) === ONW.ROLE.PENGUIN) return true;
    return vote.mainVote(game) && !!(ONW.blackBird && ONW.blackBird.hasPenguin(game, id));   // 黒鳥の狂人: ペンギンを付与された人は通常投票でのみ票が滑る
  };
  vote.penguinRun = function penguinRun(game) {
    const votes = vote.sheepRun(game).votes, slides = [];   // 御乱心 → 羊の狂人（投票先のランダム化）が先。そのあとにペンギンが滑らせる（マイクラ版 effectiveVoteRecords と同じ順）
    if (!game.currentRoles || !ONW.ROLE.PENGUIN) return { slides, votes };
    (game.players || []).forEach((p) => {
      if (!vote.penguinOn(game, p.id)) return;
      const to = votes[p.id];
      if (!to) return;   // ペンギンが投票していなければ何も起きない
      const moves = [];
      Object.keys(votes).forEach((vid) => {
        if (vid === p.id || votes[vid] !== p.id) return;
        // ペンギンが入れた票も、ペンギンに投票していれば滑る（ほかの人の票と同じ）
        votes[vid] = to;   // 滑った先（ペンギンの投票先が本人なら、その人は自分に投票した扱いになる）
        moves.push({ voterId: vid, toId: to, w: vote.weightOf(game, vid) });
      });
      if (moves.length) slides.push({ penguinId: p.id, toId: to, moves, w: moves.reduce((a, m) => a + m.w, 0) });
    });
    return { slides, votes };
  };
  /** ペンギンの滑りのあとの投票先 { 投票者ID: 投票先ID }（ペンギンがいなければ game.votes と同じ内容） */
  vote.effectiveVotes = function effectiveVotes(game) { return vote.penguinRun(game).votes; };
  /** ペンギンの滑り（処理した順）: [{ penguinId, toId, moves, w }] */
  vote.penguinSlides = function penguinSlides(game) { return vote.penguinRun(game).slides; };

  /**
   * 交換者(g.exchanges)の入れ替え1回ぶん: counts の a と b の得票数を入れ替える（「Aに入った票はBへ、Bに入った票はAへ」= マイクラ版 vote.js の voteSwapPairs と同じ結果）。
   * counts は書き換えず、新しいオブジェクトを返す。0票の側は 0 として扱う（0票になった人は counts から消える）。
   */
  /**
   * その交換が有効か: 入れ替える2人（a・b）がどちらも生きていれば有効。使ったあとに（昼中に）どちらかが死亡したら、その交換はキャンセル（票数は入れ替わらない）。
   * 使用済みのままは変わらない（g.exchanges の記録は残す＝ONW.exchanger の used は true のまま）。交換者・狂った交換者の共通。
   */
  vote.exchangeLive = function exchangeLive(game, e) {
    const dead = game.deadIds || [];
    return !dead.includes(e.a) && !dead.includes(e.b);
  };
  /** ペンギンの滑りと交換者の入れ替えを反映した、その人の票の最終的な投票先（ペンギンが先。そのあと使った順に、Aに入った票はBへ・Bに入った票はAへ）。変わっていなければ null（結果発表の「魔理沙 → 霊夢」表示用） */
  vote.swappedTarget = function swappedTarget(game, voterId) {
    const orig = game.votes && game.votes[voterId];
    if (!orig) return null;
    let t = vote.effectiveVotes(game)[voterId] || orig;   // ペンギンの滑りが先（ペンギン → 交換者の順）
    if (vote.mainVote(game)) (game.exchanges || []).filter((e) => vote.exchangeLive(game, e)).forEach((e) => { if (t === e.a) t = e.b; else if (t === e.b) t = e.a; });   // 交換者は通常投票のみ（妖狐投票・魔界公爵追放会議では入れ替えない）
    if (ONW.boarMadman) { const f = ONW.boarMadman.forcedTarget(game, voterId); if (f) t = f; }   // 猪の狂人: 投票先の強制が一番最後（マイクラ版 effectiveVoteRecords と同じ順）
    return t !== orig ? t : null;
  };
  vote.swapCounts = function swapCounts(counts, a, b) {
    const out = { ...counts };
    const ca = counts[a] || 0, cb = counts[b] || 0;
    if (cb > 0) out[a] = cb; else delete out[a];
    if (ca > 0) out[b] = ca; else delete out[b];
    return out;
  };
  /** 通常投票か（交換者・煽動者・御乱心・羊の狂人・番犬・犬の狂人は通常投票のみ機能する。妖狐投票・魔界公爵追放会議では機能しない） */
  vote.mainVote = function mainVote(game) { return !game || (game.voteKind !== "fox" && game.voteKind !== "duke"); };
  /** 得票数を集計する（メイヤーの1票は、設定した票数ぶんとして数える）。raw:true ならペンギンが滑ったあと・交換者の入れ替えをする前の得票数 / pre:true なら御乱心のあと・ペンギンが滑らせる前の得票数 / orig:true なら御乱心の前（元の投票）の得票数 */
  vote.tally = function tally(game, opts) {
    let counts = {};
    const pen = vote.penguinRun(game);   // ペンギンの滑り（最初に働く。票の重みは投票者のまま）
    Object.entries((opts && opts.orig) ? (game.votes || {}) : (opts && opts.pre) ? vote.sheepRun(game).votes : pen.votes).forEach(([voterId, targetId]) => {
      const w = ONW.vote.weightOf(game, voterId);   // 投票数0票（盗賊に盗まれて0票になった人など）の票は、得票数に何も足さない（0票の項目も作らない）
      if (w > 0) counts[targetId] = (counts[targetId] || 0) + w;
    });
    if (opts && (opts.pre || opts.orig)) return counts;   // pre: 御乱心・羊の狂人のあと・ペンギンが滑らせる前の得票数 / orig: 御乱心の前（元の投票）の得票数（結果発表の最初に出す票数。ペンギンがいなければ raw と同じ）
    if (pen.slides.length) (game.deadIds || []).forEach((id) => { delete counts[id]; });   // 滑った先が昼中に死亡している人なら、その票は無効（交換者と同じ扱い）
    if (opts && opts.raw) return counts;   // ペンギンが滑ったあと・交換者の入れ替え前の得票数
    // 交換者: 使った順に1つずつ、2人の得票数を入れ替える。入れ替わった先が昼中に死亡している人なら、その票は無効（マイクラ版: 死亡した相手への票は無効）。通常投票のみ（妖狐投票では入れ替えない）
    if (vote.mainVote(game)) (game.exchanges || []).filter((e) => vote.exchangeLive(game, e)).forEach((e) => { counts = vote.swapCounts(counts, e.a, e.b); });   // 対象が死亡した交換はキャンセル（入れ替えない）
    if (((game.exchanges || []).length && vote.mainVote(game)) || pen.slides.length) (game.deadIds || []).forEach((id) => { delete counts[id]; });
    // 煽動者: 煽られた人が得る票が1票増える（マイクラ版 effectiveVoteRecords の疑似票。ペンギン・交換者を通ったあとの疑似票の動きは ONW.agitator.applyVotes の中で再現する。このあとの猪の強制は実票だけ、番犬の無効化・妖精さんのバリアは疑似票にも実票と同じく効く。js/roles/village/agitator.js）。通常投票のみ
    if (ONW.agitator && vote.mainVote(game)) ONW.agitator.applyVotes(game, counts);
    // 猪の狂人: 投票先の強制（マイクラ版 effectiveVoteRecords の一番最後。ペンギン・交換者でも変わらない。番犬の無効化より前に働く＝突進先が飼い主なら、このあとの無効化で消える。js/roles/wolf/mad/boar_madman.js）
    if (ONW.boarMadman) ONW.boarMadman.applyForcing(game, counts);
    // 番犬: 飼い主への票は無効（最終盤面の番犬の飼い主は追放されない。入れ替え後の得票数で見る＝マイクラ版 protectedOwnerIds と同じ）
    if (opts && opts.unguarded) return counts;   // 無効になる前の得票数（結果発表の「無効票」表示用）
    vote.guardedIds(game).forEach((id) => { delete counts[id]; });
    // 妖精さん（js/roles/village/fairy.js）: バリアがついた人は、入った票が1票ぶん防がれる（得票数を1減らす。0票の人は何も起きない）。交換者・番犬を反映したあとに引く（マイクラ版 vote.js countVotes と同じ順）。バリアは「人」についた記録を見る（付与した人がいまどの役職でも変わらない）
    if (opts && opts.nofairy) return counts;   // バリアを反映する前の得票数（結果発表の「本来の得票数」）
    return ONW.fairy ? ONW.fairy.reduce(game, counts).counts : counts;
  };
  /** 番犬の飼い主として票が無効になる人（最終盤面で番犬を持っていて酔いが覚めている人の飼い主）。番犬の役職ファイルがない場合は空 */
  vote.guardedIds = function guardedIds(game) {
    if (!vote.mainVote(game)) return [];   // 番犬の飼い主への票の無効化は通常投票のみ（妖狐投票では数える。作者仕様 2026-12-28。犬の狂人の守り・噛殺はもともと通常投票の解決でだけ働く）
    return ONW.watchdog ? ONW.watchdog.protectedIds(game) : [];
  };
  /** 交換者の入れ替えの途中経過: [入れ替え前の得票数, 1つ目を入れ替えた後, 2つ目を入れ替えた後, ...]（結果発表の演出用。最後の要素は vote.tally と同じ） */
  vote.tallySteps = function tallySteps(game) {
    let counts = vote.tally(game, { raw: true });
    const guard = vote.guardedIds(game), shown = (c) => { const o = { ...c }; guard.forEach((id) => { delete o[id]; }); return o; };   // 番犬の飼い主への票は表示から外す（入れ替えは無効になる前の票で行う）
    const steps = [shown(counts)];
    if (vote.mainVote(game)) (game.exchanges || []).filter((e) => vote.exchangeLive(game, e)).forEach((e) => {   // vote.tally と同じ（キャンセルされた交換は途中経過にも出さない。通常投票のみ）
      counts = vote.swapCounts(counts, e.a, e.b);
      counts = { ...counts }; (game.deadIds || []).forEach((id) => { delete counts[id]; });   // vote.tally と同じ（死亡した人への票は無効）
      steps.push(shown(counts));
    });
    // 煽動者: 加算で得票数が変わるときは、交換者のあとの段として足す（vote.tally の最終形と揃える。counts 自体も加算後の形に進める＝このあとの猪の強制の段も加算を含んだ形になる）
    if (ONW.agitator && vote.mainVote(game)) {
      counts = ONW.agitator.applyVotes(game, { ...counts });
      const ac = shown(counts);
      if (JSON.stringify(ac) !== JSON.stringify(steps[steps.length - 1])) steps.push(ac);
    }
    // 猪の狂人: 強制が働いて得票数が変わるときは、最後の段として足す（vote.tally の最終形と揃える。突進の場面そのものは結果発表の preCounts が出す）
    if (ONW.boarMadman) {
      const fc = shown(ONW.boarMadman.applyForcing(game, { ...counts }));
      if (JSON.stringify(fc) !== JSON.stringify(steps[steps.length - 1])) steps.push(fc);
    }
    return steps;
  };

  /**
   * 妖精さんのバリアの途中経過（結果発表の演出用）: { list: [{ byId, targetId, ok, from, to }（付与した順）], steps: [バリア前の得票数, 1つ目のバリア後, ...] }
   * 最初の要素は vote.tally(game, { nofairy: true })（本来の得票数）、最後の要素は vote.tally(game) と同じ。バリアがなければ list は空・steps は1つだけ。
   */
  vote.fairySteps = function fairySteps(game) {
    const base = vote.tally(game, { nofairy: true });
    if (!ONW.fairy || !(game.fairyBarriers || []).length) return { list: [], steps: [base] };
    const r = ONW.fairy.reduce(game, base);
    return { list: r.list.map((x) => ({ byId: x.by, targetId: x.target, ok: x.ok, from: x.from, to: x.to })), steps: r.steps };
  };

  /**
   * ペンギンの滑りの途中経過（結果発表の演出用）: { slides: [{ penguinId, toId, w, n: 滑った人数 }], steps: [滑る前の得票数, 1つ目を滑らせた後, 2つ目を滑らせた後, ...] }
   * 最後の要素は vote.tally(game, { raw: true }) と同じ（＝交換者の tallySteps の最初の要素）。番犬の飼い主への票は表示から外す（tallySteps と同じ）。ペンギンがいない試合は slides が空で steps は1つだけ。
   */
  vote.penguinSteps = function penguinSteps(game) {
    const guard = vote.guardedIds(game), shown = (c) => { const o = { ...c }; guard.forEach((id) => { delete o[id]; }); return o; };
    let counts = vote.tally(game, { pre: true });
    const steps = [shown(counts)], slides = vote.penguinSlides(game);
    slides.forEach((sl) => {
      counts = { ...counts };
      const from = (counts[sl.penguinId] || 0) - sl.w;
      if (from > 0) counts[sl.penguinId] = from; else delete counts[sl.penguinId];
      if (sl.w > 0) counts[sl.toId] = (counts[sl.toId] || 0) + sl.w;   // 滑った票が全部0票ぶん（盗まれて0票の人の票）なら、0票の項目は作らない
      (game.deadIds || []).forEach((id) => { delete counts[id]; });   // vote.tally と同じ（死亡した人への票は無効）
      steps.push(shown(counts));
    });
    return { slides: slides.map((sl) => ({ penguinId: sl.penguinId, toId: sl.toId, w: sl.w, n: sl.moves.length })), steps };
  };

  /**
   * 投票結果から追放者を決める。
   * 基本ルール: 最多得票者が追放（複数いれば全員追放）。
   * TODO: 「得票なしなら誰も死なない」以外の特殊ルール(村長等)を追加する。
   */
  vote.resolveElimination = function resolveElimination(game) {
    const counts = vote.tally(game);
    const maxVotes = Math.max(0, ...Object.values(counts));
    game.mentalIds = [];
    game.shockIds = [];
    game.kogitsuneVoteIds = [];   // 子狐: 1票以上入って死亡する子狐の席（resolveElimination のたびに決め直す）
    game.negiCollapseIds = [];   // 葱の人狼: 冷奴のメンタル崩壊で倒れた人（resolveElimination の最後に決め直す）
    game.negiNoWinIds = [];      // 葱の人狼: 崩壊で勝利を失う人（マイクラ版 noVictoryIds 相当）
    game.curseWolfKills = {};   // 呪術の人狼: { 呪術の人狼のID: 呪殺した相手のID }（resolveElimination のたびに決め直す）
    game.curseKillIds = [];     // 呪術の人狼: 呪殺で死ぬ人のID（貫通する死。騎士の護衛・身代わり・追放で発動する能力の対象外）
    game.snakeMadmanKills = {};   // 蛇の狂人: { 蛇の狂人のID: 毒殺した相手のID }（resolveElimination のたびに決め直す）
    game.poisonKillIds = [];     // 蛇の狂人: 毒殺で死ぬ人のID（貫通する死。対象は curseKillIds にも載る）
    game.ratProtected = [];     // 鼠の狂人: 逃げ込んでいて追放を免れた鼠（resolveElimination のたびに決め直す）
    game.ratFollowPending = [];   // 鼠の狂人: 保護の判定で確定した後追い（resolveChain の開始時に実行する）
    game.ratWasExecuted = [];   // 鼠の狂人: 保護の判定時点で追放が決まっていた鼠（後追いの再計算から除く）
    game.parityVote = {};       // 奇数人・偶数人: 票パリティの判定記録 { プレイヤーID: { role, votes, verdict } }（resolveElimination のたびに決め直す）
    game.parityRejectIds = [];  // 奇数人・偶数人: 「拒絶」で死ぬ人のID（呪殺・毒殺は対象から外れる）
    game.oxMarks = {};          // 牛の狂人: 競り合いの記録 { プレイヤーID: "draw" | "push" | "mutual" }（resolveElimination のたびに決め直す。抽選自体は game.oxFlipCache で固定）
    game.oxClash = null;        // 牛の狂人: 競り合いが起きたときの { tied, survived, died, marks }（結果発表の演出用）
    game.servantSubs = [];
    game.majorSacrificed = [];
    game.toughBounces = [];
    game.kingGuards = [];
    if (ONW.knight) ONW.knight.reset(game, ["exec", "dictator", "coup", "sub"]);   // 騎士: 追放の守りは計算のたびにやり直す（守った騎士を未使用に戻す）。連鎖(chain)・保安官(shot)の守りは触らない
    if (ONW.mercenary) ONW.mercenary.reset(game, ["exec", "dictator", "coup", "sub"]);   // 傭兵: 追放の守りも計算のたびにやり直す（守った傭兵を未使用に戻す）。保安官(shot)の守りは触らない
    if (maxVotes === 0) {
      game.eliminated = [];
      if (ONW.matthias) ONW.matthias.applyVoteSubstitution(game);   // マティアス: 得票が無くても、昼中に死亡したマティアスは娘ちゃんの犠牲で救われる（マイクラ版は preVoteDead 側でも身代わりが働く）。娘が代わりに追放される場合は game.eliminated に入る
      if (ONW.negiWolf) ONW.negiWolf.applyMentalCollapse(game);   // 葱の人狼: 誰も追放されなくても、冷奴完成後に葱が昼中死亡していれば生存者全員がメンタル崩壊する（マイクラ版 applyNegiWolfMentalCollapse）
      return game.eliminated;
    }
    game.eliminated = Object.keys(counts).filter((id) => counts[id] === maxVotes);
    if (game.dictator && Array.isArray(game.dictator.targets)) game.dictator.targets.forEach((id) => { if (!game.eliminated.includes(id)) game.eliminated.push(id); });   // カルメン独裁の2人目（票は1人目にだけ入っている）
    // 牛の狂人（マイクラ版 executedIdsFromVotes）: 同数最多の中に牛の狂人がいれば、同数最多の全員が1/2の確率で生き延びる競り合いになり、
    //   game.eliminated は「死亡した人」だけになる。同数最多にタフガイがいれば競り合いは起きず、タフガイ以外が押し切りになる。
    //   このあとのタフガイ・人狼王の elimination フックが、決まった追放者に対して従来どおり働く（マイクラ版 applyToughGuyAndWolfKingToExecuted と同じ位置）。
    if (ONW.oxMadman) ONW.oxMadman.applyVoteClash(game, counts, maxVotes);
    // タフガイ: 最多得票でも追放されず、票をはじき返して次点の人にとばっちり（役職ファイルの elimination フック。game.toughBounces に記録）
    { const ctx = { counts, maxVotes, gone: new Set(game.deadIds || []), eliminated: game.eliminated };
      ONW.roleHooks("elimination").forEach((h) => h.fn(game, ctx));
      game.eliminated = ctx.eliminated; }
    // 奇数人・偶数人（マイクラ版 applyOddOneVoteOutcome / applyEvenOneVoteOutcome。applyToughGuyAndWolfKingToExecuted の中＝呪殺より前）:
    //   自分への票の偶奇で、最多得票でも生存 / 最多得票でなくても「拒絶」で死亡する。拒絶は貫通ではないので、このあとの護衛・身代わりで救われうる
    if (ONW.parityOne) ONW.parityOne.applyVoteOutcome(game, counts);
    // 豆腐の人狼: 1票でも入ったら、つられている人と同時にめくられてメンタル崩壊（道連れ能力などは発動しない）。麻婆の人狼がいる間は最多得票のときだけ追放
    const gone0 = new Set(game.deadIds || []);
    game.mentalIds = vote.mentalIds(game, counts, game.eliminated, gone0);   // 麻婆の人狼・葱の人狼がいる間は、豆腐の人狼は1票ではメンタル崩壊しない
    game.mentalIds.forEach((id) => { if (!game.eliminated.includes(id)) game.eliminated.push(id); });
    // チキン・鶏の狂人: 1票でも入ったら、つられている人と同時にショック死（追放扱い。マイクラ版は両役職を同じ条件で処理する）
    game.shockIds = game.players.map((p) => p.id).filter((id) => { const r = E(game, id); return (r === ONW.ROLE.CHICKEN || r === ONW.ROLE.ROOSTER_MADMAN) && counts[id] > 0 && !gone0.has(id) && !ONW.seal.is(game, id); });   // 封印されているチキン・鶏の狂人はショック死しない（2of4b）
    game.shockIds.forEach((id) => { if (!game.eliminated.includes(id)) game.eliminated.push(id); });
    // 子狐: 通常投票で1票でも入ると死亡する（最多得票でなくても。作者仕様 2026-12-10）。チキンのショック死と同じ位置・同じ扱い（護衛・身代わりで救われうる。実績の「追放」には数えない）。子狐は封印対象ではないので封印の条件は無い
    game.kogitsuneVoteIds = game.players.map((p) => p.id).filter((id) => E(game, id) === ONW.ROLE.KOGITSUNE && counts[id] > 0 && !gone0.has(id));
    game.kogitsuneVoteIds.forEach((id) => { if (!game.eliminated.includes(id)) game.eliminated.push(id); });
    // 呪術の人狼（マイクラ版 applyCurseWolfExecution）: 自分が投票した相手が最多得票なら、その相手は追放ではなく呪殺で死ぬ。
    //   騎士の護衛・従者/少佐/マティアスの身代わりより前に確定させ、対象は game.curseKillIds に記録する（護衛・身代わり・連鎖の各処理が貫通扱いで読み飛ばす）。
    //   タフガイのはじき返し・人狼王の守りで追放を免れた相手も、最多得票なら呪殺の対象に戻る（curse_wolf.js の applyVoteCurse）。
    if (ONW.curseWolf) ONW.curseWolf.applyVoteCurse(game, counts, maxVotes);
    // 蛇の狂人（マイクラ版 applyCurseWolfExecution は呪術と蛇を同じ関数で処理し、死因だけ curse_kill / poison に分ける）:
    //   仕組みは呪殺と同一で、対象は game.poisonKillIds に記録し、貫通用に game.curseKillIds にも載せる（snake_madman.js の applyVotePoison）。
    if (ONW.snakeMadman) ONW.snakeMadman.applyVotePoison(game, counts, maxVotes);
    // 鶏の狂人: 呪殺・毒殺の対象外には入っていないため、最多得票で呪殺/毒殺された鶏の狂人はショック死ではなく呪殺/毒殺で死ぬ（マイクラ版は死因を上書きする。チキンは呪殺/毒殺の対象外なので影響しない）
    if ((game.curseKillIds || []).length) game.shockIds = game.shockIds.filter((id) => !game.curseKillIds.includes(id));
    // 独裁処刑(game.dictator): 議論を打ち切って投票は行わない（票は独裁者→対象の1票だけ）。
    //   2026-11-17 ユーザー指定: 独裁処刑の対象（ご主人）にも従者の身代わりが働く（結果発表は通常の追放と同じ「身代わり」演出: ご主人のカードがめくれそうになる → 従者のカードがめくれる）。少佐の身代わりは従来どおり独裁処刑では働かない。
    //   クーデター（反逆の狂人が独裁を跳ね返して独裁者本人が処刑される）は従来どおり身代わりなし（docs/rebel-madman.md）。
    // 騎士（js/roles/village/knight.js・マイクラ版 applyKnightProtection）: 追放が決まった人（投票・独裁処刑・クーデター）を死から守る。従者・少佐の身代わりより【先】に働く（守られたご主人には身代わりが起きない）。
    //   身代わりのあとにもう一度働き、身代わりで追放される従者・少佐（kind: "sub"）も守る。守られた人は game.eliminated から外れ、結果発表の 🛡️ 演出は game.knightGuards（net.js の res.knights）が持つ。
    const kindOf = (id) => (game.dictator && (game.dictator.targets || [game.dictator.target]).includes(id) ? (game.dictator.coup && id === game.dictator.by ? "coup" : "dictator") : "exec");
    ONW.vote.applyMercenaryGuard(game, null, kindOf);   // 傭兵（js/roles/neutral/mercenary.js・マイクラ版 applyMercenaryProtection）: 護衛対象が追放されそうなら、騎士より先に守る
    ONW.vote.applyKnightGuard(game, null, kindOf);
    // 鼠の狂人（マイクラ版 applyRatAndDogMadmanProtection の位置 = 護衛のあと・身代わりより前）: 逃げ込んでいる鼠は、逃げ込んだ先が死なない限り追放されない（呪殺は貫通）
    if (ONW.ratMadman) ONW.ratMadman.applyVoteProtection(game);
    // 犬の狂人（マイクラ版 applyRatAndDogMadmanProtection の犬の分岐・鼠と同じ位置）: 飼い主に投票しなかった犬の狂人がいる飼い主は吊られない（呪殺・毒殺も救う。マイクラ版に貫通例外は無い）
    if (ONW.dogMadman) ONW.dogMadman.applyVoteProtection(game);
    const beforeSub = new Set(game.eliminated);
    if (game.dictator) { game.servantSubs = []; if (!game.dictator.coup) ONW.vote.applyServantSubstitution(game); }
    else { ONW.vote.applyServantSubstitution(game); ONW.vote.applyMajorSubstitution(game); }   // 本家の順序どおり: 豆腐の人狼のメンタル崩壊 → 従者の身代わり → 少佐の身代わり → 連鎖（resolveChain）
    if (ONW.matthias) ONW.matthias.applyVoteSubstitution(game);   // マティアス: 従者・少佐の身代わりのあと（マイクラ版 applyMatthiasSubstitution の位置）。昼中に死亡したマティアス（呪殺は除く）の救済もここ。犠牲になった娘は、このあとの騎士の守り（kind "sub"）の対象になる
    ONW.vote.applyMercenaryGuard(game, game.eliminated.filter((id) => !beforeSub.has(id)), () => "sub");   // 傭兵: 身代わりで新しく追放になった護衛対象も、騎士より先に守る
    ONW.vote.applyKnightGuard(game, game.eliminated.filter((id) => !beforeSub.has(id)), () => "sub");   // 身代わりで新しく追放になった人だけ
    // 葱の人狼（マイクラ版 applyNegiWolfMentalCollapse の位置 = 護衛・身代わりがすべて決まったあと）: 冷奴完成後に葱の人狼が死んでいたら、生存者全員がメンタル崩壊で死亡する（護衛・身代わりでは守れない）
    if (ONW.negiWolf) ONW.negiWolf.applyMentalCollapse(game);
    return game.eliminated;
  };

  /**
   * 傭兵の守り（追放）。騎士の applyKnightGuard と同じ作りで、騎士より先に呼ぶ（マイクラ版 applyMercenaryProtection → applyKnightProtection の順）。
   *   game.eliminated のうち only（省略で全員）に入っている人が護衛対象なら、守れる傭兵全員が守る。
   *   守られた人は game.eliminated・mentalIds・shockIds から外れる（死なない）。game.mercenaryGuards に { id, mercenary, kind } を積む（結果発表用。傭兵が複数でも演出は1回）
   * 戻り値: 守られた人のID（守った順）
   */
  vote.applyMercenaryGuard = function applyMercenaryGuard(game, only, kindOf) {
    if (!ONW.mercenary) return [];
    const out = [];
    [...game.eliminated].forEach((id) => {
      if (only && !only.includes(id)) return;
      if (!game.eliminated.includes(id)) return;
      if ((game.curseKillIds || []).includes(id)) return;   // 呪術の人狼の呪殺は護衛を貫通する（マイクラ版 tryMercenaryProtect の isPiercingVoteKillReason）
      const kind = kindOf(id), ms = ONW.mercenary.protect(game, id, kind, new Set(game.eliminated));
      if (!ms || !ms.length) return;
      game.eliminated = game.eliminated.filter((x) => x !== id);
      game.mentalIds = (game.mentalIds || []).filter((x) => x !== id);
      game.shockIds = (game.shockIds || []).filter((x) => x !== id);
      game.kogitsuneVoteIds = (game.kogitsuneVoteIds || []).filter((x) => x !== id);
      ONW.mercenary.addGuard(game, id, ms[0], kind);
      out.push(id);
    });
    return out;
  };

  /**
   * 騎士の守り（追放）。game.eliminated のうち only（省略で全員）に入っている人を、守れるなら1人ずつ守る。
   *   kindOf(id): その人の守りの種類（knight.js の kind: exec / dictator / coup / sub）
   *   ・守れる判定・守る騎士の選び方は ONW.knight.protect（同時に追放される騎士・使用済みの騎士は守れない。追放される人の数は、守った人を外した最新の game.eliminated で見る）
   *   ・守られた人は game.eliminated・mentalIds・shockIds から外れる（死なない）。game.knightGuards に { id, knight, kind } を積む（結果発表用）
   * 戻り値: 守られた人のID（守った順）
   */
  vote.applyKnightGuard = function applyKnightGuard(game, only, kindOf) {
    if (!ONW.knight) return [];
    const out = [];
    [...game.eliminated].forEach((id) => {
      if (only && !only.includes(id)) return;
      if (!game.eliminated.includes(id)) return;
      if ((game.curseKillIds || []).includes(id)) return;   // 呪術の人狼の呪殺は護衛を貫通する（マイクラ版 tryKnightProtect の isPiercingVoteKillReason）
      const kind = kindOf(id), knight = ONW.knight.protect(game, id, kind, new Set(game.eliminated));
      if (!knight) return;
      game.eliminated = game.eliminated.filter((x) => x !== id);
      game.mentalIds = (game.mentalIds || []).filter((x) => x !== id);
      game.shockIds = (game.shockIds || []).filter((x) => x !== id);
      game.kogitsuneVoteIds = (game.kogitsuneVoteIds || []).filter((x) => x !== id);
      ONW.knight.addGuard(game, id, knight, kind);
      out.push(id);
    });
    return out;
  };

  /**
   * 従者の身代わり（本家 applyServantSubstitution）。追放が決まった直後に1回だけ確定させる（resolveChain / strawNeed は何度も呼ばれるので、ここで決めた結果を使う）。
   * 最終盤面の従者の持ち主 S とそのご主人 M を順に見て、M が追放されていて S が追放されていなければ、M を外して S を入れる。変化がなくなるまで繰り返す。
   *   ・身代わりにならない: M の最終役職が 従者 / てるてる坊主 / 一目惚れしてるてる / 賞金稼ぎ（本家 isServantSubstitutionBlockedRole のうちWeb版にあるぶん）
   *   ・S がすでに昼中に死亡している(game.deadIds)なら身代わりにならない（Web版の安全策。本家は見ていない）
   *   ・S 自身が恋人(重複役職)なら身代わりにならない
   *   ・S と M が同じ人（自分がご主人）なら何もしない
   *   ・豆腐の人狼のメンタル崩壊の対象だった M を守った場合は、game.mentalIds から M を外す（従者は通常の追放として死ぬ）
   * 記録: game.servantSubs = [{ servant: S, master: M }, ...]（身代わりが起きた順）
   */
  vote.applyServantSubstitution = function applyServantSubstitution(game) {
    const R = ONW.ROLE, gone = new Set(game.deadIds || []);
    const blocked = [R.SERVANT, R.TANNER, R.LOVE_TANNER, R.BOUNTY_HUNTER, R.JESTER_BOMBER, R.MARTYR];   // 殉職者も身代わりにならない（マイクラ版 isServantSubstitutionBlockedRole）
    game.servantSubs = [];
    let changed = true;
    while (changed) {
      changed = false;
      ONW.servantSubPairs(game).forEach(([s, m]) => {
        if (s === m) return;                                        // 自分がご主人: 何も起きない
        if ((game.curseKillIds || []).includes(m)) return;          // 呪術の人狼の呪殺は身代わりを貫通する（マイクラ版 applyServantSubstitution の isPiercingVoteKillReason）
        if (!game.eliminated.includes(m) || game.eliminated.includes(s)) return;
        if (ONW.isLover(game, s)) return;                         // 従者自身が恋人（恋人陣営）なら身代わりにならない
        if (gone.has(s)) return;                                    // すでに死んでいる従者は身代わりになれない
        if (blocked.includes(game.currentRoles[m]) || ONW.vote.jesterSubBlocked(game, m)) return;         // 従者の連鎖・てるてる系・昇格していない道化の狂人は身代わりにしない
        game.eliminated = game.eliminated.filter((x) => x !== m);
        game.eliminated.push(s);
        game.mentalIds = (game.mentalIds || []).filter((x) => x !== m);
        game.shockIds = (game.shockIds || []).filter((x) => x !== m);
        game.kogitsuneVoteIds = (game.kogitsuneVoteIds || []).filter((x) => x !== m);
        game.servantSubs.push({ servant: s, master: m });
        changed = true;
      });
    }
    return game.servantSubs;
  };

  /**
   * 少佐の身代わり（マイクラ版 applyMajorSubstitution。従者の身代わりのあとに1回）。
   * 救済が成功した救済先(g.majorResults)が追放されていたら、その救済先を救済先に持つ生存中の少佐（最終役職が少佐。模倣の人狼の少佐も）のうち1人（ランダム）が代わりに追放される。
   *   ・身代わりにならない少佐: 救済先本人 / すでに追放されている / 昼中に死亡している / 封印されている / 酔いが覚めていない
   *   ・従者の身代わりで追放された従者が救済先なら、その従者の代わりに少佐が追放される（従者の記録を少佐に付け替える）
   *   ・記録は従者と同じ game.servantSubs に { servant: 少佐, master: 救済先, major: true } で積む（処刑人・賞金稼ぎの判定・結果画面がそのまま使える）
   */
  vote.applyMajorSubstitution = function applyMajorSubstitution(game) {
    const gone = new Set(game.deadIds || []);
    (ONW.major ? ONW.major.rescued(game) : []).forEach((t) => {
      if ((game.curseKillIds || []).includes(t)) return;   // 呪術の人狼の呪殺は身代わりを貫通する（マイクラ版 applyMajorSubstitution の isPiercingVoteKillReason）
      if (!game.eliminated.includes(t)) return;
      const cands = (game.players || []).map((p) => p.id).filter((h) => h !== t && ONW.mimic.eff(game, h) === ONW.ROLE.MAJOR && ONW.major.targetOf(game, h) === t && !game.eliminated.includes(h) && !gone.has(h) && !ONW.hiddenDrunk(game, h) && !(ONW.seal && ONW.seal.is(game, h)));
      if (!cands.length) return;
      const m = ONW.utils.randomChoice(cands);
      game.eliminated = game.eliminated.filter((x) => x !== t); game.eliminated.push(m);
      game.mentalIds = (game.mentalIds || []).filter((x) => x !== t);
      game.shockIds = (game.shockIds || []).filter((x) => x !== t);
      game.kogitsuneVoteIds = (game.kogitsuneVoteIds || []).filter((x) => x !== t);
      const e = (game.servantSubs || []).find((x) => x.servant === t);
      if (e) { e.via = t; e.servant = m; e.major = true; } else (game.servantSubs = game.servantSubs || []).push({ servant: m, master: t, major: true });
      game.majorSacrificed = (game.majorSacrificed || []).concat([{ majorId: m, targetId: t }]);
    });
    return game.servantSubs;
  };

  /**
   * 追放の連鎖を解決する。「めくれた順」に待ち行列で処理するので、連鎖の連鎖（猫又が黒猫をめくる等）も起きる。
   *   ・一目惚れしてるてる(最終役職)が追放されたら、夜に選んだ相手も一緒に追放扱いになる（kind: "love" / 死因: 無理心中）
   *   ・猫又・黒猫・ネコカボチャがめくれたら、まだめくれていない人からランダムに1人を道連れにする（kind: "tomo"）
   *   ・虎の狂人がめくれたら、まだめくれていない第三陣営からランダムに1人を道連れにする（kind: "tomo"。対象は第三陣営だけ・騎士の護衛と従者の身代わりを受けない。マイクラ版準拠）
   *   ・わら人形がめくれたら、わら人形本人がまだめくれていない人から1人を選んで道連れにする（kind: "tomo"）
   *   ・ハンターが追放・道連れ以外の死因（執行・噛殺・爆殺・とばっちり・無理心中・王国滅亡・心中・後追いなど）で死んだら、連鎖がすべて終わったあとに、まだ死んでいない人から1人を選んで道連れにする（kind: "tomo"・chain=false。ONW.hunter.qualifies が死因の適格を判定）
   *   ・無理心中(一目惚れしてるてるの相手)で死んだわら人形・猫又・黒猫は、道連れ能力が発動しない（道連れで死んだ場合は発動する）
   *   ・恋人(重複役職): 誰かがめくれたら（追放・道連れ・無理心中のどれでも）、その相方もまだめくれていなければ一緒に「心中」でめくれる（kind: "lovers"）。
   *     心中で死んだ人は、無理心中と同じく道連れ能力(わら人形・猫又・黒猫)・アサシンの暗殺が発動せず、一目惚れの連鎖も起きない
   *   ・同時に追放された人（同数最多）は、全員が同時にめくれる扱い（道連れ候補に入らない）
   *   ・昼中にすでに死亡した人(game.deadIds)は道連れの候補に入らない
   *   ・従者のご主人が道連れ(tomo)で死ぬときは、従者が身代わりになってご主人は生き残る（game.chainSub[従者] = ご主人。kill() の中で処理）
   *   ・妖狐が死んだら（どんな死因でも）背徳者も同時に「後追い」で死ぬ（kind: "follow"。道連れ演出・従者の後追いと同じ）
   *   ・従者のご主人が 王国滅亡 / 心中 / 無理心中 で死んだら、従者は身代わりできず「後追い」で死ぬ（kind: "follow"。kill() の中で処理）
   * 一目惚れしてるてるの夜の選択は「役職の持ち主」単位で保存（game.loveTargets[持ち主ID] = 選んだ相手）。
   * 役職が移動したら選択も移動先の持ち主へ移る（ONW.swapPlayers / swapGrave が自動で移す）。選ばれた相手はプレイヤー単位のまま。
   * 【必読】役職に紐づく状態を増やす役職は state.js の「役職の移動と role-bound state」メモのルールに必ず従うこと。
   *   （猫又・黒猫・わら人形の選択は「めくれた瞬間に決まる試合ごとの結果」なので role-bound ではなく
   *    game.catPicks / game.strawTargets に持つ。試合開始時に net.js 側で空に戻す）
   * わら人形・アサシンの選択が必要になったら game.strawPending = [{ id, cands, kind }, ...] を立てて null を返す（net.js が本人たちに同時に選ばせて再実行）。
   *   同じ波（同時にめくれた人たち）の選択は、まとめて1回で返す。道連れにできる人がいないわら人形は、選ばずに終わる。
   * auto=true のときは選択待ちにせず、候補からランダムに選ぶ（determineWinners の保険）。
   * 戻り値: 追放されたプレイヤーID全員（投票で追放された人 + 巻き込まれた人）
   *   game.chainIds: 巻き込まれた順 / game.chainBy[巻き込まれた人] = めくれた人 / game.chainKind[巻き込まれた人] = "love" | "tomo"
   */
  vote.resolveChain = function resolveChain(game, auto) {
    const R = ONW.ROLE, pick = ONW.utils.randomChoice;
    if (ONW.pureLover) ONW.pureLover.sync(game);   // 純愛者: 恋人の組を、投票時点の最終盤面から確定し直す（昼のうちの役職の移動・酔い覚めを反映）
    const done = new Set(game.eliminated), gone = new Set(game.deadIds || []);
    // 呪術の人狼の呪殺で死んだ人は、死んではいる（done）が連鎖の波には入れない: 道連れ・暗殺・賞金稼ぎの指名など、めくれたときの能力は一切発動しない（マイクラ版 resolveChainDeaths の isPiercingVoteKillReason の continue）
    let queue = [...game.eliminated].filter((id) => !(game.curseKillIds || []).includes(id));
    game.chainIds = []; game.chainBy = {}; game.chainKind = {}; game.chainSub = {}; game.strawPending = null; game.toughBlocks = [];
    if (ONW.knight) ONW.knight.reset(game, ["chain"]);   // 騎士: 道連れの守りも、連鎖を解くたびに作り直す（追放の守りは resolveElimination で決まったまま）
    game.kingGuards = (game.kingGuards || []).filter((b) => b.kind !== "tomo");   // 道連れのガードは、連鎖を解くたびに作り直す（追放のガードは resolveElimination で決まったまま）   // game.chainSub[身代わりになった従者] = 守られたご主人（道連れの身代わり）
    game.kingdomIds = []; game.queenFallen = [];   // 王国滅亡: 巻き込まれた村人陣営 / 倒れた女王
    game.catPicks = game.catPicks || {}; game.tigerPicks = game.tigerPicks || {}; game.strawTargets = game.strawTargets || {};
    game.hunterTargets = game.hunterTargets || {}; game.hunterChain = {};   // ハンター: 選んだ道連れ先（試合ごとの結果。strawTargets と同じ扱い）/ 道連れが成立した分（連鎖を解くたびに作り直す）
    game.assassinTargets = game.assassinTargets || {}; game.assassinList = [];   // アサシン: めくれた順に { id, target }（選んだ相手）
    game.bountyTargets = game.bountyTargets || {}; game.bountyList = [];          // 賞金稼ぎ: めくれた順に { id, target }（人狼判定だと思って選んだ相手）
    const bouncedIds = new Set((game.toughBounces || []).flatMap((b) => b.to || []));   // タフガイのとばっちりで追放された人（賞金稼ぎは、てるてる系と同じく「追放」に数えず、能力も発動しない）
    const allIds = game.players.map((p) => p.id);
    const pool = (self) => allIds.filter((id) => id !== self && !done.has(id) && !gone.has(id) && !tomoBuf.some((x) => x.t === id));   // 同じ波の別の猫がもう選んだ人は選ばない
    game.chainLate = {};   // 王国滅亡のあとで死んだ人（心中など）: 結果の演出で王国滅亡のあとに出す
    let late = false;      // true の間に死んだ人は chainLate に記録される
    /**
     * 【死因の追加方法】この試合で「誰かが死ぬ」処理は、必ずこの kill() を通すこと（done に直接足さない）。
     *   kill(対象, 原因の人, 死因kind, 連鎖するか) … 対象が死ぬ。
     *   恋人(重複役職)は kill() の中で自動的に処理されるので、新しい死因側では恋人のことを考えなくてよい:
     *     対象に恋人の相方がいれば、その相方も「死因が発動した時点で」同時に死亡する（kind: "lovers" = 心中）。
     *   chain=false にすると、死んだ人は連鎖の待ち行列に入らない（道連れ・暗殺などの能力を発動させない死に方）。
     *   すでに死んでいる人には何も起きない（戻り値 false）。
     * 投票結果など、resolveChain が始まる前にすでに死んでいる人は、下の「始めの心中」でまとめて処理される。
     */
    // 道連れ(tomo)だけを受け付けない役職（タフガイ。心中・無理心中ははじき返さない）。酔いが覚めていない酔っ払いは効果なし。受けた攻撃は game.toughBlocks に記録（めくれる演出用）
    const immune = (t) => ES(game, t).some((r) => { const d = ONW.roleDef(r); return !!(d && d.chainImmune); }) && !ONW.hiddenDrunk(game, t) && !ONW.seal.is(game, t);
    let tomoBuf = [], tomoSimul = new Set();   // 同じ時点でめくれた人たちの道連れは、まとめて決める（flushTomo）。tomoSimul: 同時に道連れにされる人
    const tigerDrags = new Set();   // 虎の狂人の道連れ先: マイクラ版は対象をそのまま死亡させるので、kill() の tomo の護衛（タフガイ・騎士）・従者の身代わり分岐をこの対象だけ迂回する
    const hunterDrags = new Set();   // ハンターの道連れ先: マイクラ版 resolveHunterCompanions は従者の身代わりを適用しない（身代わりは追放の初期集合だけ）ので、kill() の従者の身代わり分岐だけをこの対象は迂回する（タフガイの弾き・騎士の護衛は通常どおり）
    const cupidFollowers = (t) => (ONW.cupid ? ONW.cupid.pairs(game) : []).filter(([a, b, h]) => (a === t || b === t) && h !== t).map(([, , h]) => h).filter((h, i, arr) => arr.indexOf(h) === i);   // t が選ばれた2人の一方であるキューピッドの持ち主
    const kill = (t, by, kind, chain = true) => {
      if (done.has(t) || gone.has(t) || !game.players.some((p) => p.id === t)) return false;
      if (kind === "tomo" && !tigerDrags.has(t) && immune(t)) { if (!game.toughBlocks.some((b) => b.id === t && b.by === by)) game.toughBlocks.push({ id: t, by, kind }); return false; }   // 空振り（虎の狂人の道連れ先は迂回: マイクラ版準拠）
      // 騎士（マイクラ版 tryKnightProtect(.., "chain")）: 道連れ(tomo)で死ぬ人を、1回だけ守る。従者の身代わりより先に働く（追放と同じ順）。守られた人は死なず、道連れした人がめくれたあとに 🛡️ が出る（game.knightGuards の kind "chain"・by = 道連れした人）。
      //   同時に（同じ波で）道連れにされる人・すでにめくれた人の騎士は守れない。同じ道連れの再計算では同じ守りを使い回す（騎士を二重に使わない）
      if ((kind === "tomo" || kind === "grudge") && !tigerDrags.has(t) && ONW.knight) {   // 虎の狂人の道連れ先は守られない（マイクラ版準拠。第三陣営は元々騎士の対象外でもある）。道化の怨霊の恨殺(grudge)も、マイクラ版 resolveChainDeaths が tryKnightProtect(.., "chain") を使うので同じ守りが付く
        if ((game.knightGuards || []).some((b) => b.kind === "chain" && b.id === t && b.by === by)) return false;
        const kn = ONW.knight.protect(game, t, "chain", new Set([...done, ...tomoSimul]), by);
        if (kn) { ONW.knight.addGuard(game, t, kn, "chain", by); return false; }
      }
      // 従者の身代わり（道連れ）: ご主人が道連れ(tomo)で死ぬときは、従者が身代わりになる（ご主人は生き残る）。追放の身代わり(applyServantSubstitution)と同じ条件:
      //   従者がまだ死んでいない / 従者が恋人でない / ご主人の最終役職が 従者・てるてる坊主・一目惚れしてるてる でない。従者が複数いれば先に見つかった1人
      if ((kind === "tomo" || kind === "bomb") && !tigerDrags.has(t) && !hunterDrags.has(t)) {   // 道連れ・爆殺（道化の爆弾魔）: 従者がご主人の身代わりになる（虎の狂人・ハンターの道連れ先は身代わりにならない: マイクラ版準拠）
        const blocked = [R.SERVANT, R.TANNER, R.LOVE_TANNER, R.BOUNTY_HUNTER, R.JESTER_BOMBER, R.MARTYR];
        const sub = blocked.includes(game.currentRoles[t]) || ONW.vote.jesterSubBlocked(game, t) ? null : ONW.servantSubPairs(game).find(([s, m]) => m === t && s !== t && !done.has(s) && !gone.has(s) && !tomoSimul.has(s) && !ONW.isLover(game, s));   // 従者が同時に（同じ波で）道連れにされるときも、先に死んでいるときも、身代わりにならない
        if (sub) { game.chainSub[sub[0]] = t; return kill(sub[0], by, kind, chain); }
      }
      // マティアスの身代わり（連鎖）: 死ぬ人が最終盤面のマティアスで、生きている娘ちゃんがいれば、娘ちゃんが代わりに死ぬ（死因 "sacrifice"）。
      //   マイクラ版は連鎖が確定したあとにまとめて身代わりさせる（applyMatthiasSubstitution の後段）が、Web版は kill() の中で従者の身代わりの次に処理する（結果は等価: 身代わりされたマティアスは連鎖の効果を発動しない。娘の恋人・後追いは娘の kill() が処理する）
      if (ONW.matthias && !(kind === "follow" && ONW.twins && ONW.twins.followersOf(game, by).includes(t))) {   // 双子の後追いは身代わりで防げない
        const md = ONW.matthias.daughterSubForChain(game, t, (x) => done.has(x) || gone.has(x) || tomoSimul.has(x));
        if (md) { ONW.matthias.noteSacrifice(game, t, md, "chain"); return kill(md, t, "sacrifice", chain); }
      }
      done.add(t); if (chain) queue.push(t); game.chainIds.push(t); game.chainBy[t] = by; game.chainKind[t] = kind; if (late) game.chainLate[t] = true;
      ONW.loverMates(game, t).forEach((mate) => { if (mate !== t) kill(mate, t, "lovers", chain); });   // 恋人: 相方も同時に心中（純愛者などで恋人が複数いれば全員。相方の相方も続けて心中する）
      if (ONW.twins) ONW.twins.followersOf(game, t).forEach((mate) => kill(mate, t, "follow", false));   // 双子: 片方が死亡したら相方も後追い（護衛・身代わりでは防げない）
      // 従者の後追い: ご主人が 王国滅亡(queen) / 心中(lovers) / 無理心中(love) で死んだら、身代わりはできないので、従者も同時に「後追い」で死ぬ（kind: "follow"）。
      //   ご主人が従者の従者…と続く場合も後追いが連鎖する（follow も対象）。後追いで死んだ人は、ほかの人を巻き込まない（chain=false）
      if (["queen", "lovers", "love", "follow"].includes(kind)) {
        ONW.servantSubPairs(game).filter(([s, m]) => m === t && s !== t).forEach(([s]) => kill(s, t, "follow", false));
      }
      // キューピッドの後追い（マイクラ版 cupidFollowIdsForDeadSet）: 選んだ2人のどちらかが（死因を問わず）死んだら、キューピッドも「作った恋人の後を追い」死亡する（kind: "follow"。従者の後追いと同じ扱い）。
      //   後追いで死んだ人は、ほかの人を巻き込まない（chain=false）。酔いが覚めていないキューピッドの組は成立していないので対象外（ONW.cupid.pairs）
      cupidFollowers(t).forEach((h) => kill(h, t, "follow", false));
      // 背徳者の後追い: 妖狐が（追放・道連れ・心中・王国滅亡など、どんな死因でも）死んだら、背徳者も同時に「後追い」で死ぬ（kind: "follow"。従者の後追いと同じ扱い・ほかの人を巻き込まない）。
      //   背徳者が死んだことで、その従者・恋人・キューピッドも上の処理で続けて後追い・心中する
      if (hasCard(game, t, R.FOX) && ONW.fanatic) ONW.fanatic.followersOf(game).forEach((f) => kill(f, t, "follow", false)); if (hasCard(game, t, R.FOX) && ONW.blasphemer) ONW.blasphemer.followersOf(game).forEach((f) => kill(f, t, "follow", false));
      // 子狐の後追い: 子狐が（追放・道連れ・心中など、どんな死因でも）死んだら、妖狐も同時に「後追い」で死ぬ（kind: "follow"。背徳者の後追いと同じ扱い・ほかの人を巻き込まない。作者仕様 2026-12-10）
      if (hasCard(game, t, R.KOGITSUNE) && ONW.kogitsune) ONW.kogitsune.foxFollowers(game).forEach((f) => kill(f, t, "follow", false));
      // 糸紡ぎの後追い（マイクラ版 threadPairMemberFollowRoll）: t がペアのメンバーのとき、もう片方は1/2の確率で後を追い、糸紡ぎは必ず後を追う（kind: "thread"。後追いで死んだ人は、ほかの人を巻き込まない）
      if (ONW.threadSpinner) ONW.threadSpinner.followers(game, t, (x) => done.has(x) || gone.has(x)).forEach((f) => { if (kill(f.id, t, "thread", false)) ONW.threadSpinner.noteEvent(game, f); });
      // 鼠の狂人の後追い（マイクラ版 applyRatMadmanFollowsFromDeadSet）: t の裏に逃げ込んでいた鼠も後を追う（kind: "follow"。後追いで死んだ人は、ほかの人を巻き込まない）
      if (ONW.ratMadman) ONW.ratMadman.followersOf(game, t).forEach((r) => kill(r, t, "follow", false));
      if (ONW.telepathist) ONW.telepathist.followersOf(game, t).forEach((f) => { if (kill(f, t, "follow", false)) ONW.telepathist.noteFollow(game, f, t); });   // テレパシスト: 接続先が連鎖で死んだら後追いする（マイクラ版 applyTelepathistFollowFor。封印中でも後追いする）
      return true;
    };
    const take = (t, by, kind) => { if (kind === "tomo") tomoBuf.push({ t, by }); else kill(t, by, kind, true); };
    /**
     * 道連れ(tomo)をまとめて実行する。人狼王は、道連れでは次の場合だけ死ぬ（心中・無理心中は kill() が無条件で殺す）:
     *   ・他に人狼判定の人がいない / 先に全員死亡している / 他の人狼判定が全員同時に死ぬ。ほかに生き残る人狼判定がいればガードされる
     * 従者の身代わりは、従者が同時に道連れにされる・先に死んでいるときは起きない（kill() の中）。
     */
    const flushTomo = () => {
      const buf = tomoBuf; tomoBuf = [];
      const vs = []; buf.forEach((x) => { if (!vs.some((y) => y.t === x.t)) vs.push(x); });
      if (!vs.length) return;
      const kingOf = (t) => ONW.kingActive && ONW.kingActive(game, t);
      tomoSimul = new Set(vs.map((x) => x.t));
      const before = new Set([...done, ...gone]);   // この時点より前にすでに死んでいた人（「先に死亡」）
      vs.filter((x) => !kingOf(x.t)).forEach((x) => kill(x.t, x.by, "tomo", true));
      const simul = new Set(vs.filter((x) => done.has(x.t) && !before.has(x.t)).map((x) => x.t));   // 同時に死んだ人（身代わりされた人・はじき返した人は含まない）
      const kings = vs.filter((x) => kingOf(x.t));
      const kingSet = new Set(kings.map((x) => x.t));
      kings.forEach((x) => {
        if (done.has(x.t) || gone.has(x.t)) return;
        if (immune(x.t)) { kill(x.t, x.by, "tomo", true); return; }   // タフガイが人狼王になっていることはないが、念のため通常の処理へ
        const protectedK = ONW.kingProtected(game, x.t, before, new Set([...simul, ...kingSet]));
        if (protectedK) { if (!(game.kingGuards || []).some((b) => b.kind === "tomo" && b.id === x.t && b.by === x.by)) (game.kingGuards = game.kingGuards || []).push({ id: x.t, votes: 0, kind: "tomo", by: x.by }); return; }
        kill(x.t, x.by, "tomo", true);
      });
      tomoSimul = new Set();
    };
    // 封印の狂人に封印されている人は、めくれても自動の効果（一目惚れの無理心中・猫又/黒猫/ネコカボチャ/わら人形の道連れ・アサシンの暗殺）が発動しない（2of4b。マイクラ版 resolveChainDeaths / triggeredAssassinIds）。賞金稼ぎはマイクラ版が封印を見ていないので対象外
    const sealedAct = (id, role) => role !== R.BOUNTY_HUNTER && ONW.seal.is(game, id);
    const loveDead = (id, role) => (game.chainKind[id] === "love" && (ONW.TOMO_ROLES.includes(role) || role === R.ASSASSIN || role === R.BOUNTY_HUNTER)) || (game.chainKind[id] === "lovers" && (ONW.TOMO_ROLES.includes(role) || role === R.ASSASSIN || role === R.BOUNTY_HUNTER || role === R.LOVE_TANNER));   // 無理心中で死んだ人は道連れ能力（わら人形・猫又・黒猫）・アサシンの暗殺・賞金稼ぎの指名が発動しない / 心中で死んだ人は、さらに一目惚れの連鎖も発動しない
    // わら人形の発動条件（2026-11-28 作者決定。マイクラ版の「死んだとき」から変更）: 追放か道連れで死んだときだけ発動する。
    //   追放 = 投票の追放集合（メンタル崩壊・ショック死・呪殺は追放に数えない）。爆殺・恨殺・王国滅亡・身代わり死などでは発動しない
    const strawCauseOk = (id) => game.chainKind[id] === "tomo" || ((game.eliminated || []).includes(id) && !(game.mentalIds || []).includes(id) && !(game.shockIds || []).includes(id) && !(game.kogitsuneVoteIds || []).includes(id) && !(game.curseKillIds || []).includes(id));
    // 番犬の噛殺（マイクラ版 resolveChainDeaths）: 最終盤面の番犬（酔いが覚めている・昼中に死んでいない）が、自分の飼い主に投票していたら、飼い主を噛み殺す（kind: "bite"）。
    //   ・飼い主がすでに追放される / 昼中に死亡しているときは噛まない。噛み殺された人は道連れ・暗殺などの能力が発動しない（chain=false。恋人の心中・後追いは kill() が処理する）
    //   ・飼い主がネコカボチャなら、噛み返されて番犬も死ぬ（kind: "bite"・by = ネコカボチャ）。結果は game.dogBites = [{ by, target, back? }]（起きた順）
    //   ・【同時噛み】1人が複数の番犬（本物・模倣番犬・今後の犬の狂人）の飼い主になっていて、その犬たちが全員その人に投票していたら、犬たちは【同時に】噛み殺す。
    //     game.dogBites には噛んだ犬ごとに { by, target, simul?: 同時に噛んだ犬が2匹以上 } が入る（死因 kind "bite" の by は先頭の犬）。ネコカボチャが飼い主なら、噛んだ犬全員を噛み返す
    game.dogBites = []; game.bombs = [];   // 道化の爆弾魔の爆殺: 起きた順に { bomber: 吊られた爆弾魔, ids: 爆発した人たち }（ONW.bomber.explode が入れる）
    if (ONW.watchdog) {
      const groups = [];   // [{ o: 飼い主, ws: 噛む犬たち }]（最初に見つかった順）
      ONW.watchdog.activePairs(game).forEach(([w, o]) => {
        if ((game.votes || {})[w] !== o || gone.has(w) || gone.has(o)) return;
        let gp = groups.find((x) => x.o === o); if (!gp) groups.push(gp = { o, ws: [] });
        gp.ws.push(w);
      });
      groups.forEach(({ o, ws }) => {
        if (done.has(o)) return;   // すでに追放されている飼い主は噛まない
        if (!kill(o, ws[0], "bite", false)) return;
        ws.forEach((w) => game.dogBites.push(ws.length > 1 ? { by: w, target: o, simul: true } : { by: w, target: o }));
        if (E(game, o) === R.CAT_PUMPKIN) ws.forEach((w) => { if (kill(w, o, "bite", false)) game.dogBites.push({ by: o, target: w, back: true }); });   // ネコカボチャ: 噛まれたら（噛んだ犬全員を）噛み返す
      });
    }
    // 犬の狂人の噛殺（マイクラ版 applyDogMadmanBites。番犬の噛殺の直後・マイクラ版の順序どおり）: 番犬との違いは2つ。
    //   ・【実効投票でも噛む】生票が飼い主でなくても、投票先の書き換え（ペンギン・交換・御乱心・羊など）で実効の投票先が飼い主になっていたら噛む
    //     （マイクラ版 effectiveVoteRecords。ただし番犬の票無効で飼い主が守られている場合は、マイクラ版の record.invalid と同じく噛まない）
    //   ・【死因の上書き】飼い主がすでに追放・呪殺・毒殺で死ぬことになっていても、死因は噛殺になる（マイクラ版 markFinalDeathReason の override=true）。
    //     番犬に噛まれて死ぬ飼い主は、同時噛みとして記録だけ足す。飼い主が昼中に死んでいる（gone）ときは噛まない。
    //     犬の狂人自身がこの投票で追放されても、投票していれば噛む（マイクラ版に犬自身の生死の条件は無い）
    if (ONW.dogMadman) {
      const eff = ONW.vote.effectiveVotes ? ONW.vote.effectiveVotes(game) : {};
      const guarded = ONW.watchdog ? new Set(ONW.watchdog.protectedIds(game)) : new Set();
      const groups = [];
      ONW.dogMadman.activePairs(game).forEach(([w, o]) => {
        if (gone.has(o)) return;
        const raw = (game.votes || {})[w] === o;
        const slid = !guarded.has(o) && eff[w] === o;
        if (!raw && !slid) return;
        let gp = groups.find((x) => x.o === o); if (!gp) groups.push(gp = { o, ws: [] });
        gp.ws.push(w);
      });
      groups.forEach(({ o, ws }) => {
        if (done.has(o)) {
          const prior = game.dogBites.filter((b) => b.target === o && !b.back);
          if (prior.length) { prior.forEach((b) => { b.simul = true; }); ws.forEach((w) => game.dogBites.push({ by: w, target: o, simul: true })); return; }   // 番犬と同時噛み
          game.eliminated = game.eliminated.filter((x) => x !== o);
          game.mentalIds = (game.mentalIds || []).filter((x) => x !== o);
          game.shockIds = (game.shockIds || []).filter((x) => x !== o);
          game.kogitsuneVoteIds = (game.kogitsuneVoteIds || []).filter((x) => x !== o);
          game.curseKillIds = (game.curseKillIds || []).filter((x) => x !== o);
          Object.keys(game.curseWolfKills || {}).forEach((k) => { if (game.curseWolfKills[k] === o) delete game.curseWolfKills[k]; });   // 呪殺の記録は { 呪術の人狼: 対象 } のマップ
          Object.keys(game.snakeMadmanKills || {}).forEach((k) => { if (game.snakeMadmanKills[k] === o) delete game.snakeMadmanKills[k]; });   // 毒殺の記録も同じ形のマップ
          if (game.poisonKillIds) game.poisonKillIds = game.poisonKillIds.filter((x) => x !== o);
          done.delete(o);
          queue = queue.filter((x) => x !== o);
        }
        if (!kill(o, ws[0], "bite", false)) return;
        ws.forEach((w) => game.dogBites.push(ws.length > 1 ? { by: w, target: o, simul: true } : { by: w, target: o }));
        if (E(game, o) === R.CAT_PUMPKIN) ws.forEach((w) => { if (kill(w, o, "bite", false)) game.dogBites.push({ by: o, target: w, back: true }); });   // ネコカボチャ: 噛まれたら（噛んだ犬全員を）噛み返す（番犬と同じ共有の演出。マイクラ版の犬の関数には噛み返しの分岐が無いが、Web版の番犬の流儀に合わせた）
      });
    }
    // 始めの心中: 追放・メンタル崩壊・ショック死・昼中の死亡など、resolveChain の前にすでに死んでいる人の相方も、ここで一緒に死ぬ
    //   呪殺で死んだ人は除く（心中・後追いは起きない。マイクラ版の貫通扱い）
    [...game.eliminated.filter((id) => !(game.curseKillIds || []).includes(id)), ...gone].forEach((id) => {
      cupidFollowers(id).forEach((h) => kill(h, id, "follow", false));   // キューピッド: 選んだ2人の一方がすでに死んでいる（追放・昼中の死亡）なら、後を追う
      if (ONW.threadSpinner) ONW.threadSpinner.followers(game, id, (x) => done.has(x) || gone.has(x)).forEach((f) => { if (kill(f.id, id, "thread", false)) ONW.threadSpinner.noteEvent(game, f); });   // 糸紡ぎ: ペアの片方がすでに死んでいるなら、もう片方は1/2の確率で・糸紡ぎは必ず後を追う（呪殺で死んだ人は上の filter で除かれている＝貫通）
      if (ONW.telepathist) ONW.telepathist.followersOf(game, id).forEach((f) => { if (kill(f, id, "follow", false)) ONW.telepathist.noteFollow(game, f, id); });   // テレパシスト: 接続先がすでに死んでいる（追放・昼中の死亡）なら後を追う（呪殺で死んだ人は上の filter で除かれている＝貫通）
      ONW.loverMates(game, id).forEach((mate) => { if (ONW.steve && ONW.steve.keepsAfterMate(game, mate, id)) return; kill(mate, id, "lovers"); });   // 昼に復活したスティーブは、自分の死で心中した相方のせいで、もう一度は死なない（ONW.steve.keepsAfterMate）
      if (hasCard(game, id, R.FOX) && ONW.fanatic) ONW.fanatic.followersOf(game).forEach((f) => kill(f, id, "follow", false)); if (hasCard(game, id, R.FOX) && ONW.blasphemer) ONW.blasphemer.followersOf(game).forEach((f) => kill(f, id, "follow", false));   // すでに死んでいる妖狐（追放など）のあとを背徳者・冒涜者が追う
    });
    // 双子の後追いは呪殺で死んだ場合も起きる（作者仕様「片方が死亡すると後追い」を優先。恋人心中等の貫通扱いの例外）
    if (ONW.twins) [...(game.eliminated || []), ...gone].forEach((id) => { ONW.twins.followersOf(game, id).forEach((mate) => kill(mate, id, "follow", false)); });
    // 鼠の狂人（マイクラ版 applyRatAndDogMadmanProtection → resolveChainDeaths）: 保護の判定（resolveElimination）で確定した後追いを実行する。
    //   あわせて、保護のあとに追放へ加わった人（葱の人狼のメンタル崩壊など）が逃げ先だった場合も後追いする（その時点で追放が決まっていた鼠は除く＝保護が優先）。
    //   第三陣営の人の裏に逃げ込んだ鼠は、逃げ先の生死にかかわらず、投票の終了時に無条件で後追いする（マイクラ版 applyRatMadmanThirdTargetFollows）
    if (ONW.ratMadman) {
      (game.ratFollowPending || []).forEach((f) => kill(f.rat, f.target, "follow", false));
      const deadAll = new Set([...(game.eliminated || []), ...gone]);
      ONW.ratMadman.holders(game).forEach((r) => { const t = ONW.ratMadman.hideTargetOf(game, r); if (t && deadAll.has(t) && !deadAll.has(r) && !(game.ratWasExecuted || []).includes(r)) kill(r, t, "follow", false); });
      ONW.ratMadman.thirdFollowers(game).forEach((r) => { if (!done.has(r) && !gone.has(r)) kill(r, ONW.ratMadman.hideTargetOf(game, r), "follow", false); });
    }
    // 「めくれた順」の波で処理する。同じ波（同時にめくれた人たち）のわら人形・アサシンは、同じ時点の候補から同時に選ぶ
    while (queue.length) {
      const wave = queue; queue = [];
      const snap = allIds.filter((id) => !done.has(id) && !gone.has(id));   // この波が始まった時点で、まだめくれていない人（わら人形の候補）
      // 1) 選ばなくていい連鎖（一目惚れ・猫又・黒猫・虎の狂人）を先に確定させる。アサシンの画面に「？」で出す人に、同じ波のこの連鎖ぶんも含めるため
      wave.forEach((id) => { [...new Set(ES(game, id))].forEach((role) => {
        if (loveDead(id, role) || sealedAct(id, role)) return;
        if (role === R.LOVE_TANNER) {
          const t = (game.loveTargets || {})[id];   // 愛する人は双子で共有しない（作者決定 2026-12-19）
          if (t && !done.has(t) && game.players.some((p) => p.id === t)) take(t, id, "love");
        } else if (role === R.CAT_SIDHE || role === R.BLACK_CAT || role === R.CAT_PUMPKIN) {
          const c = pool(id);
          if (!c.length) return;
          let t = game.catPicks[id];
          if (!t || !c.includes(t)) { const f = ONW.debug ? ONW.debug.randTarget(game, "cat", id) : null; t = game.catPicks[id] = f && c.includes(f) ? f : pick(c); }   // デバッグ: 道連れ先の指定   // 再計算しても同じ相手になるよう、決めた相手は覚えておく
          take(t, id, "tomo");
        } else if (role === R.TIGER_MADMAN && ONW.tigerMadman) {
          // 虎の狂人（マイクラ版 resolveChainDeaths の TIGER_MADMAN）: 黒猫と同じ仕組みだが、対象は生存している第三陣営だけ。
          //   無理心中・心中で死んでも発動する（loveDead の対象役職に虎の狂人は入っていない = マイクラ版どおり貫通死以外は発動）。
          //   道連れ先は騎士に守られず従者の身代わりにもならない（tigerDrags に入れて kill() の分岐を迂回する）
          const c = ONW.tigerMadman.candidates(game, pool(id));
          if (!c.length) return;
          let t = game.tigerPicks[id];
          if (!t || !c.includes(t)) { const f = ONW.debug ? ONW.debug.randTarget(game, "cat", id) : null; t = game.tigerPicks[id] = f && c.includes(f) ? f : pick(c); }   // デバッグ: 道連れ先の指定（黒猫と共通の kind "cat"）   // 再計算しても同じ相手になるよう、決めた相手は覚えておく
          tigerDrags.add(t);
          take(t, id, "tomo");
        } else if (role === R.JESTER_GHOST && ONW.jesterGhost) {
          // 道化の怨霊の恨殺（マイクラ版 resolveChainDeaths の JESTER_GHOST）: めくれた怨霊が、まだ死んでいない恨み対象を恨み殺す（kind "grudge"）。
          //   封印されている怨霊は発動しない（上の sealedAct）。無理心中・心中で死んでも発動する（loveDead の対象役職に道化の怨霊は入っていない = マイクラ版どおり）。
          //   呪殺で死んだ人は波に入らない（上の queue の除外）。毒殺で死んだ人はマイクラ版の貫通扱い（isPiercingVoteKillReason）で発動しない。
          //   騎士の護衛は kill() の騎士分岐（grudge に拡張済み）。タフガイのはじき・従者の身代わりは付かない（kill() の分岐は tomo/bomb 限定。マイクラ版準拠）。
          //   マティアスの身代わりで娘が死んだ場合も、マイクラ版は成功として記録するので、身代わり死（sacrifice・by = 対象）も成功に数える
          if ((game.poisonKillIds || []).includes(id) || (game.curseKillIds || []).includes(id)) return;
          const t = ONW.jesterGhost.targetOf(game, id);
          if (t && t !== id && !done.has(t) && !gone.has(t) && game.players.some((p) => p.id === t)) {
            take(t, id, "grudge");
            const killed = (game.chainKind || {})[t] === "grudge" && game.chainBy[t] === id;
            const subbed = !killed && Object.keys(game.chainKind || {}).some((x) => game.chainKind[x] === "sacrifice" && game.chainBy[x] === t);
            if (killed || subbed) ONW.jesterGhost.noteSuccess(game, id, t);
          }
        }
      }); });
      flushTomo();   // 猫又・黒猫の道連れをまとめて実行
      // （恋人の心中は kill() の中で、死んだ瞬間に処理される）
      // 2) わら人形・アサシン・賞金稼ぎの選択（同じ波は同時に選ぶ）
      // ケミカルで同じ役職を2枚持つ場合は枚数分選ぶ（作者決定 2026-12-11: わら人形×2なら2人道連れ。アサシン×2・賞金稼ぎ×2も同様）。
      // 選択記録は通常は単一ID、2回分あるときだけ配列で持つ。同じ相手は2回選べない（2人目・2回目の候補から1回目を除く）。
      const picksOf = (map, id) => { const v = map[id]; return v == null ? [] : Array.isArray(v) ? v.slice() : [v]; };
      const setPicks = (map, id, arr) => { if (!arr.length) delete map[id]; else map[id] = arr.length === 1 ? arr[0] : arr.slice(); };
      const roleCount = (id, role) => {
        // アサシン・賞金稼ぎは予想の選択役職: ケミカルで優先度が低い側なら指名タイムなし、同じ役職2枚でも1回分だけ（作者仕様 2026-12-13）
        if ((role === R.ASSASSIN || role === R.BOUNTY_HUNTER) && ONW.chemical && ONW.chemical.is(game, id)) return ONW.chemical.guessActive(game, id, role) ? 1 : 0;
        return ES(game, id).filter((r) => r === role).length;
      };
      const askMissing = (id, map, cands, kind, need, skipAll) => {
        const valid = picksOf(map, id).filter((t, i, a) => cands.includes(t) && a.indexOf(t) === i).slice(0, need);   // 必要回数を超えた記録は使わない（ケミカル低優先側の指名など）
        setPicks(map, id, valid);
        for (let n = valid.length; n < need; n++) {
          const rest = cands.filter((x) => !valid.includes(x));
          if (!rest.length || (skipAll && rest.every(skipAll))) break;   // 選べる相手がもういない（わら人形は残り全員タフガイ等）: その回は選ばずに終わり
          asks.push({ id, cands: rest, kind });
          valid.push(null);   // 次の回ぶんの候補計算用（実際の選択は net.js / auto が記録へ足す）
        }
      };
      const asks = [];
      wave.forEach((id) => { [...new Set(ES(game, id))].forEach((role) => {
        if (loveDead(id, role) || sealedAct(id, role)) return;
        if (role === R.STRAW_DOLL) {
          if (!strawCauseOk(id)) return;                                  // 追放・道連れ以外の死因では発動しない（2026-11-28 作者決定）
          askMissing(id, game.strawTargets, snap.filter((x) => x !== id), "straw", roleCount(id, role), immune);
        } else if (role === R.ASSASSIN) {
          // アサシン: めくれたその場で、自分を除く全プレイヤー（すでにめくれた人も含む）から1人を選ぶ。選んだ相手は死なない（マーリンかどうかだけが勝敗に関わる）
          askMissing(id, game.assassinTargets, allIds.filter((x) => x !== id && !gone.has(x)), "assassin", roleCount(id, role), null);
        } else if (role === R.BOUNTY_HUNTER) {
          // 賞金稼ぎ: めくれたその場で、自分を除く全プレイヤー（すでにめくれた人も含む）から人狼判定だと思う人を1人選ぶ（選んだ相手は死なない。人狼判定かどうかだけが勝敗に関わる）。心中・無理心中・タフガイのとばっちりでは選ばない
          if (bouncedIds.has(id)) return;
          askMissing(id, game.bountyTargets, allIds.filter((x) => x !== id && !gone.has(x)), "bounty", roleCount(id, role), null);
        }
      }); });
      if (asks.length) {
        if (!auto) { game.strawPending = asks; return null; }   // 選択待ち（この波の全員ぶんをまとめて返す。同じ人の2回目は、1回目を選び終わって再実行されたときに改めて聞く）
        asks.forEach((a) => {
          const map = a.kind === "assassin" ? game.assassinTargets : a.kind === "bounty" ? game.bountyTargets : game.strawTargets;
          const cur = picksOf(map, a.id), rest = a.cands.filter((x) => !cur.includes(x));
          if (!rest.length) return;
          const f = a.kind === "straw" && ONW.debug ? ONW.debug.randTarget(game, "straw", a.id) : null;
          cur.push(f && rest.includes(f) ? f : pick(rest));
          setPicks(map, a.id, cur);
        });
      }
      // 3) 選んだ結果を反映（ケミカルで2枚持つ場合は2回分とも反映する）
      wave.forEach((id) => { [...new Set(ES(game, id))].forEach((role) => {
        if (loveDead(id, role) || sealedAct(id, role)) return;
        if (role === R.STRAW_DOLL) {
          if (!strawCauseOk(id)) return;                                  // 追放・道連れ以外の死因では発動しない（2026-11-28 作者決定）
          picksOf(game.strawTargets, id).forEach((t) => { if (t && !done.has(t) && !gone.has(t)) take(t, id, "tomo"); });   // 同じ波の誰かがすでに巻き込んでいたら、そのまま
        } else if (role === R.ASSASSIN) {
          picksOf(game.assassinTargets, id).forEach((t) => { if (t) game.assassinList.push({ id, target: t }); });
        } else if (role === R.BOUNTY_HUNTER) {
          picksOf(game.bountyTargets, id).forEach((t) => { if (t && !bouncedIds.has(id)) game.bountyList.push({ id, target: t }); });
        }
      }); });
      flushTomo();   // わら人形の道連れをまとめて実行
    }
    // 道化の爆弾魔の爆殺（マイクラ版 includeJesterBomberExplosions）: 吊られて（追放・道連れなどで死んで）しまった爆弾魔に、投票していた人が爆発する（kind "bomb"・chain=false）。
    //   ・連鎖の波がすべて終わったあと（道連れで死んだ爆弾魔も数える）・王国滅亡の前。爆殺された人の恋人・従者・キューピッド・背徳者は kill() が処理する。詳細は js/roles/neutral/jester_bomber.js（B.explode）
    if (ONW.bomber) ONW.bomber.explode(game, { done, gone, kill, setSimul: (s) => { tomoSimul = s; } });
    // 王国滅亡（本家 applyQueenKingdomDeaths）: 女王が追放・道連れ（めくれた）か昼中に死亡していたら、まだめくれていない他の村人陣営が一斉にめくれる。
    //   ・対象は最終役職が村人陣営の人（女王本人は除く。チキン・恋人になっている村人陣営の人も王国滅亡で倒れる）。同時に「王国滅亡」でめくれ、勝利条件を失う（結果は game.kingdomIds / chainKind = "queen"）
    //   ・めくれる順に連鎖する能力（道連れ・無理心中など）は、本家と同じく発動しない（連鎖が終わったあとにまとめて倒れる）
    //   ・女王が倒れる → 村人陣営が倒れる → その中の恋人の相方も心中で倒れる → その相方が女王なら…と続くので、変化がなくなるまで繰り返す
    late = true;
    for (;;) {
      const hasQueen = (id) => ONW.chemical ? ONW.chemical.hasRole(game, id, R.QUEEN) : game.currentRoles[id] === R.QUEEN;
      let queensFell = allIds.filter((id) => hasQueen(id) && (done.has(id) || gone.has(id)));
      if (queensFell.length && allIds.some((id) => hasQueen(id) && !done.has(id) && !gone.has(id))) queensFell = [];   // 女王が2人以上いるとき、まだ倒れていない女王がいる間は王国滅亡しない（最後の女王が倒れたときに滅亡。姫君の継承も最後の女王のときだけ）
      if (ONW.princess) queensFell = ONW.princess.succeedFallen(game, queensFell, new Set([...done, ...gone]));   // 封印された女王も姫君が継承する（昇格は起こる）
      queensFell = queensFell.filter((id) => !ONW.seal.is(game, id));   // 継承されなかった封印の女王が倒れても王国滅亡は起きない（2of4b）   // 姫君: 追放・道連れで倒れた女王は、生きている姫君がいれば姫君が女王に昇格して継承する（王国滅亡は起きない。昼中に継承済みの女王も除く。docs/princess.md）
      if (!queensFell.length) break;
      game.queenFallen = queensFell.slice();
      let changed = false;
      allIds.forEach((id) => {
        if (done.has(id) || gone.has(id) || hasQueen(id)) return;   // チキン・恋人（最終役職が村人陣営）も王国滅亡で倒れる
        const info = ONW.ROLE_INFO[game.currentRoles[id]];
        if (!(ONW.chemical ? ONW.chemical.hasTeam(game, id, ONW.TEAM.VILLAGE) : info && info.team === ONW.TEAM.VILLAGE)) return;
        kill(id, queensFell[0], "queen", false); game.kingdomIds.push(id); changed = true;
      });
      if (!changed) break;   // 新しく倒れた人がいなければ終わり（いれば、その心中で新しい女王が倒れていないか、もう一度見る）
    }
    late = false;
    // ハンター（マイクラ版 resolveHunterCompanions）: 追放・道連れ以外の死因で死んだハンターは、まだ死んでいない人から1人を選んで道連れにする。
    //   ・マイクラ版は連鎖の波がすべて終わったあと（スティーブ復活のあと）に解決する。Web版も同じ位置（王国滅亡のあと）で処理し、
    //     道連れ先は連鎖の待ち行列に入れない（chain=false。マイクラ版でもハンターに巻き込まれた人の道連れ・暗殺などは発動しない。恋人・後追いは kill() が処理する）
    //   ・昼中に適格な死因（執行・心中・後追い・王国滅亡など）で死んだハンターもここで選ぶ。マイクラ版は昼の射撃の直後に即時解決するが、
    //     Web版には昼フェイズに死者が選ぶ仕組みが無いため投票解決に寄せた（わら人形は昼死では発動しないので、それよりはマイクラ版に近い）
    //   ・発動条件（死因の適格）は ONW.hunter.qualifies。封印されたハンターは発動しない。候補が全員タフガイなら選ばずに終わる（わら人形と同じ）
    //   ・選んだ相手は記録される（タフガイに弾かれた・騎士に守られても選び直さない。マイクラ版 game.hunterTarget と同じ）
    if (ONW.hunter) {
      const hSnap = allIds.filter((id) => !done.has(id) && !gone.has(id));   // この時点でまだ死んでいない人（道連れ先の候補。同時に選ぶハンター同士は同じ候補から選ぶ）
      const hunters = allIds.filter((id) => (done.has(id) || gone.has(id)) && hasE(game, id, R.HUNTER) && !ONW.seal.is(game, id) && ONW.hunter.qualifies({
        gone: gone.has(id), deadKind: (game.deadKind || {})[id], chainKind: game.chainKind[id], bounced: bouncedIds.has(id), substituted: !!game.chainSub[id],
      }));
      const hAsks = [];
      hunters.forEach((id) => {
        if (game.hunterTargets[id]) return;
        const c = hSnap.filter((x) => x !== id);
        if (!c.length || c.every(immune)) return;   // 道連れにできる人がいない（残りが全員タフガイなど）: 選ばずに終わり
        hAsks.push({ id, cands: c, kind: "hunter" });
      });
      if (hAsks.length) {
        if (!auto) { game.strawPending = hAsks; return null; }   // 選択待ち（わら人形・アサシンと共通のフロー）
        hAsks.forEach((a) => { const f = ONW.debug ? ONW.debug.randTarget(game, "hunter", a.id) : null; game.hunterTargets[a.id] = f && a.cands.includes(f) ? f : pick(a.cands); });
      }
      hunters.forEach((id) => {
        const t = game.hunterTargets[id];
        if (!t || done.has(t) || gone.has(t)) return;
        hunterDrags.add(t);
        const killed = kill(t, id, "tomo", false);
        hunterDrags.delete(t);
        if (killed) game.hunterChain[id] = t;   // 道連れが成立した（マティアスの身代わりで娘が代わりに死んだ場合も、マイクラ版 hunterChainSuccess と同じく成立に数える）
      });
    }
    // スティーブ（マイクラ版 reviveStevePlayers）: 噛殺・爆殺・独裁処刑で死亡したスティーブは、連鎖がすべて終わったあとに1度だけ不死のトーテムで復活する（js/roles/village/steve.js）
    if (ONW.steve) ONW.steve.reviveAtChain(game, { done, gone });
    return [...done];
  };

  /**
   * シュレディンガーの猫（本家 assignSchrodingerSources / resolveSchrodingerAffiliation と同じ考え方）。
   * 最終盤面でシュレディンガーの猫を持っている人それぞれについて、自分に投票した人の中からランダムに1人（= 参照先）を選び、その人の陣営になる。
   *   ・参照先の最終役職が村人陣営 → "village" / 人狼陣営（昇格した狂人も、役職の陣営どおり）→ "wolf" / 第三陣営 → "third"（参照先の役職名が final に入る）
   *   ・参照先が別のシュレディンガーの猫なら、その猫の陣営を引き継ぐ（猫同士の相互参照で堂々巡りになったら "loop" = どの陣営にもなれない）
   *   ・1票も入っていなければ "none"（どの陣営にもなれない）
   *   ・恋人（重複役職）になっている猫は恋人陣営として扱うので "lover"（この能力は働かない）
   * 保安官に撃たれた猫（game.sheriffCatFix[猫の持ち主] = 撃った保安官）は、参照先を保安官にして村人陣営に固定される（fixed: true）。
   * ヴァニティに撃たれた猫も同じ仕組み（game.sheriffCatTeam = "vanity"）で、参照先を撃ったヴァニティにしてヴァニティ陣営に固定される（そのヴァニティが勝利すれば猫も勝利。マイクラ版 sheriffSpecialCatTeam "ヴァニティ"）。模倣保安官・模倣ヴァニティに撃たれた猫は人狼陣営（game.sheriffCatTeam = "wolf"）。
   * 番犬に噛まれた猫（game.dogBites の target。猫が飼い主で、番犬が猫に投票して噛み殺した）は、参照先を噛んだ番犬にして、番犬の陣営に固定される（fixed: true・bitten: true。今は番犬 = 村人陣営）。
   *   【確定メモ・今後の実装】模倣番犬・犬の狂人に噛まれた猫は人狼陣営に確定する（ONW.watchdog.biteTeam が噛んだ人の役職の陣営を返す）。【確定】一度陣営に入ることが決まった猫は、その後変わらない（保安官に撃たれて村人陣営に固定された猫は、あとで噛まれても村人陣営のまま）。
 * 参照先は一度決めたら game.catSources[猫の持ち主ID] に覚え、勝敗判定を何度呼び直しても同じ人になる（その人がまだ投票者に入っているかぎり）。試合開始時に net.js 側で空に戻す。
   * 結果は game.catInfo[猫の持ち主ID] = { team, direct: 参照先, final: 最終的な参照先（猫をたどった先）, via: 猫を経由したか, votes: 得票数, voters: 投票した人たち } に入れる。
   * 戻り値: game.catInfo
   */
  vote.resolveCats = function resolveCats(game) {
    const R = ONW.ROLE, ids = game.players.map((p) => p.id), role = (id) => game.currentRoles[id];
    const cats = ids.filter((id) => role(id) === R.SCHRODINGER_CAT);
    game.catSources = game.catSources || {};
    Object.keys(game.catSources).forEach((k) => { if (!cats.includes(k)) delete game.catSources[k]; });   // 猫でなくなった人の記録は消す
    const votersOf = (id) => ids.filter((v) => (game.votes || {})[v] === id && ONW.vote.weightOf(game, v) > 0);   // 投票数0票の人（盗賊に盗まれて0票になった人など）が入れた票は、猫の陣営候補にならない（0票を入れている人は参照先に選ばれない・票数にも数えない）
    cats.forEach((id) => {
      if ((game.curseKillIds || []).includes(id)) { delete game.catSources[id]; return; }   // 呪術の人狼に呪殺された猫は参照先を持たない（マイクラ版 assignSchrodingerSources の curse_kill 除外）
      const vs = votersOf(id);
      if (!vs.length) { delete game.catSources[id]; return; }
      if (!vs.includes(game.catSources[id])) game.catSources[id] = ONW.utils.randomChoice(vs);   // 自分に投票した人からランダムに1人
    });
    const info = {}, done = {};
    const bitersOf = (id) => (game.dogBites || []).filter((x) => x.target === id && !x.back).map((x) => x.by);   // 番犬に噛み殺された猫（resolveChain が記録した game.dogBites。ネコカボチャの「噛み返し」は数えない）→ 噛んだ犬たちのID（同時に噛まれたら複数）
    //   【同時噛み】村人陣営の犬（番犬）と人狼陣営の犬（模倣番犬・犬の狂人）に同時に噛まれた猫は、村人陣営か人狼陣営かランダム（陣営を等確率で選び、その陣営の犬が参照先）。同じ陣営の犬だけなら、その陣営。
    //   決めた犬は game.catBitePick[猫の持ち主ID] に覚え、勝敗判定を何度呼び直しても同じにする（試合開始時に net.js 側で空に戻す）
    game.catBitePick = game.catBitePick || {};
    Object.keys(game.catBitePick).forEach((k) => { if (!cats.includes(k) || !bitersOf(k).includes(game.catBitePick[k])) delete game.catBitePick[k]; });
    const biteInfo = (id) => {
      const bs = bitersOf(id); if (!bs.length) return null;
      const tm = (b) => ONW.watchdog.biteTeam(game, b), teams = bs.map(tm).filter((x, i, a) => a.indexOf(x) === i);
      if (!game.catBitePick[id] || !bs.includes(game.catBitePick[id])) { const t = teams.length > 1 ? ONW.utils.randomChoice(teams) : teams[0]; game.catBitePick[id] = bs.find((b) => tm(b) === t); }
      const by = game.catBitePick[id];
      return { by, team: tm(by), random: teams.length > 1, biters: bs };
    };
    const teamOfRole = (r) => ONW.roles.getInfo(r).team;
    const resolve = (id, trail) => {
      if (done[id]) return done[id];
      const src = game.catSources[id];
      let r;
      const bite = biteInfo(id);
      if (game.sheriffCatFix && game.sheriffCatFix[id]) r = { team: (game.sheriffCatTeam && game.sheriffCatTeam[id]) || "village", direct: game.sheriffCatFix[id], final: game.sheriffCatFix[id], via: false, fixed: true };   // 保安官に撃たれた猫は村人陣営に固定（ヴァニティならヴァニティ陣営・模倣なら人狼陣営。投票した人の陣営より優先。恋人の猫は下で恋人陣営）
      else if (bite) r = { team: bite.team, direct: bite.by, final: bite.by, via: false, fixed: true, bitten: true, bitRandom: bite.random, biters: bite.biters };   // 番犬に噛まれた猫は、噛んだ犬の陣営に固定（番犬 = 村人陣営 / 模倣番犬・犬の狂人 = 人狼陣営。村人陣営の犬と人狼陣営の犬に同時に噛まれたらランダム: docs/schrodinger-cat-team.md）。投票した人の陣営より優先
      else if (!src) r = { team: "none", direct: null, final: null, via: false };
      else if (trail.includes(id)) r = { team: "loop", direct: src, final: null, via: true };
      else if (role(src) === R.SCHRODINGER_CAT) { const nx = resolve(src, [...trail, id]); r = { team: nx.team, direct: src, final: nx.final, via: true }; }
      else r = { team: teamOfRole(role(src)), direct: src, final: src, via: false };
      return (done[id] = r);
    };
    cats.forEach((id) => {
      const r = resolve(id, []), vs = votersOf(id);
      info[id] = { ...r, team: ONW.isLover(game, id) ? "lover" : r.team, affTeam: r.team, votes: vs.length, voters: vs };   // affTeam: 恋人陣営に上書きされる前の所属陣営（実績の schrodinger_no_team / team_lost 判定用。MC版 schrodingerTeamKey は恋人でも所属陣営で判定する）
    });
    game.catInfo = info;
    return info;
  };

  /** わら人形・アサシンの選択待ちがあれば [{ id, cands, kind }, ...] を返す（なければ null）。net.js が結果を出す前に、選び終えるまで繰り返し呼ぶ */
  vote.strawNeed = function strawNeed(game) {
    ONW.vote.resolveChain(game, false);
    return game.strawPending || null;
  };

  /**
   * 勝敗を判定する（マイクラ版の優先順位に準拠。このWeb版にある役職の範囲）。
   * 【勝利優先度（正本: docs/victory-priority.md。ここを変えるときは必ず合わせて直す）】
   *   チキン ＞ 神の祝福 ＞ シャッフラー ＞ 名探偵 ＞ 賞金稼ぎ ＞ バランサー ＞ 道化の狂人 ＞ てるてる坊主＝一目惚れしてるてる＝処刑人 ＞ 恋人 ＞ 神 ＞ 妖狐 ＞ アサシン(暗殺成功) ＞ 村人陣営＝人狼陣営
   *   ・チキン: 村人陣営以外が勝つ結果を、生存したチキンが村人陣営の勝利に逆転（determineWinners / chickenForce で下の分岐をすべて飛ばす）
   *   ・シャッフラー: 通常の結果が出たあと、対象が勝者に入っていれば乗っ取る（determineWinnersCore。神の祝福・恋人・チキンの逆転では乗っ取らない）
   *   ・妖狐: 村人陣営・人狼陣営（アサシンの逆転後の人狼陣営も）が勝つ結果だけを、全員生存の妖狐が乗っ取る（determineWinnersCore）
   *   1. 神が追放された        → 神の祝福: 神以外の全員が勝利（追放されたオポチュニストは除く）
   *   1.55 静観者（誰にも能力を使われず票も入らなかった静観者がちょうど1人。追加勝利の人がいれば敗北）/ 1.6 名探偵（全員の初期役職を当てた）/ 1.7 賞金稼ぎ / 1.8 バランサー（票が入った全員の票数が同じ）/ 1.9 道化の狂人（追放・道連れで死亡 → 人狼陣営の勝利）
   *   2. てるてる系が追放された / 2.5 処刑人のターゲットが追放された → 同じ順位（一緒に勝つ）
   *   3. 神が追放されていない   → 神降臨: 神の単独勝利
   *   3.8 王国滅亡（女王が倒れた。この優先度表には載っていない）
   *   4. それ以外              → 村人陣営 / 人狼陣営の基本勝敗（アサシンの逆転を含む）
   *   ・オポチュニストは、どの結果でも「追放されていなければ」追加で勝利
   * 道連れ(猫又・黒猫・わら人形)・無理心中で死んだ人も、マイクラ版どおり「追放された人」として数える。
   * 結果は game.winners（陣営キー）/ winnerIds / winTitle / winTeams / winDetail / executed に入れる。
   */
  /**
   * 【死亡者の唯一の定義】この試合で死んだ人全員の集合を返す。
   *   ・追放 / メンタル崩壊 / ショック死 / 道連れ / 無理心中 / 心中 / 暗殺 など resolveChain が返す人（game.executed）
   *   ・昼中の死亡（game.deadIds）
   * 勝敗判定（人狼判定の死亡・チキンの生存など）は、必ずこの関数の結果だけを見ること。
   * 今後、死因を追加するときは kill()（resolveChain 内）か game.deadIds に入れるだけで、ここに自動で含まれる。
   * 死因ごとに勝敗判定側を書き足す必要はない。
   */
  vote.deadSet = function deadSet(game) {
    return new Set([...(game.executed || []), ...(game.deadIds || [])]);
  };

  /**
   * 実績用の「追放」判定（マイクラ版 isVoteExiledForAchievement 相当）: 投票でそのまま追放された人だけを数える。
   * 追放トリガーの能力が道連れでも発動すること自体は仕様だが、実績のカウントでは追放と道連れを分ける（2026-11-28 作者決定）。
   *   ・連鎖死（chainKind あり: 道連れ・心中・恨殺・身代わり連鎖など）は追放に数えない
   *   ・メンタル崩壊・ショック死・呪殺、従者/マティアスの身代わり、タフガイのとばっちりで死んだ人も追放に数えない
   */
  vote.isVoteExiled = function isVoteExiled(game, id) {
    if (!(game.eliminated || []).includes(id)) return false;
    if ((game.chainKind || {})[id]) return false;
    if ((game.mentalIds || []).includes(id)) return false;
    if ((game.shockIds || []).includes(id)) return false;
    if ((game.kogitsuneVoteIds || []).includes(id)) return false;   // 子狐の1票死亡は「追放」に数えない（ショック死と同じ扱い）
    if ((game.curseKillIds || []).includes(id)) return false;
    if ((game.servantSubs || []).some((s) => s.servant === id)) return false;
    if ((game.matthiasSubs || []).some((s) => s.d === id)) return false;
    if ((game.toughBounces || []).some((b) => (b.to || []).includes(id))) return false;
    return true;
  };

  /**
   * 執念の狂人（js/roles/wolf/mad/tenacious_madman.js・docs/tenacious-madman.md）: 人狼陣営が勝利する結果でも、死亡していると勝者から外れる人のID
   * （マイクラ版 addWolfTeamWinners / cannotWinByGodBlessing）。勝利優先度の表に新しい行は作らない（狂人系の基本勝敗の中で、本人だけが外れる）。
   *   ・最終盤面で執念の狂人を持っていて、死亡した人。死因は問わない（追放・道連れ・心中・後追い・昼中の死亡など = vote.deadSet。game.executed が resolveChain のあとで更新済みのときに呼ぶこと）。
   *   ・封印されている人は対象外（ふつうの狂人と同じに勝つ）。ただし人狼判定に昇格している人は、封印されていても対象（マイクラ版どおり。昇格した人が死ねば、どのみち村人陣営の勝ち）。
   *   ・opts.god: 神の祝福の勝者を決めるとき。マイクラ版 cannotWinByGodBlessing は封印を見ないので、封印の例外なし。
   *   ・使う所: determineWinnersCoreBase の 神の祝福(1) / 王国滅亡の人狼陣営勝利(3.8) / 基本勝敗の人狼陣営(4)。ほかの陣営（村人・第三・恋人など）の勝利には関わらない。
   */
  vote.tenaciousLostIds = function tenaciousLostIds(game, opts) {
    const dead = ONW.vote.deadSet(game), god = !!(opts && opts.god), promoted = game.promotedWolfIds || [];
    return game.players.map((p) => p.id).filter((id) => game.currentRoles[id] === ONW.ROLE.TENACIOUS_MADMAN && dead.has(id)
      && (god || !(ONW.seal && ONW.seal.is(game, id)) || promoted.includes(id)));
  };

  /**
   * 道化の狂人（js/roles/wolf/mad/jester_madman.js・docs/jester-madman.md）: 追放または道連れで死亡して、人狼陣営の勝利を作る人のID（マイクラ版 buildJesterMadmanPriorityResult）。
   *   ・最終盤面で道化の狂人を持っていて、追放（game.executed のうち、直接の追放 と 道連れ kind "tomo"）で死んだ人。マイクラ版の死因 execute / chain だけ。
   *   ・心中・無理心中・後追い・王国滅亡・番犬の噛殺・爆殺（道化の爆弾魔）・昼中の死亡（呪殺など。game.deadIds だけにいる人）では働かない。
   *   ・人狼判定に昇格している人（game.promotedWolfIds）は対象外（吊られたら人狼判定の死亡で村人陣営の勝ち）。封印されている人も対象外（ふつうの狂人と同じ）。
   *   ・使う所: determineWinnersCoreBase の分岐 3.5（神降臨の下・アサシンと同順位）。チキンの逆転の再判定（chickenForce）では使わない。
   */
  vote.jesterMadmanIds = function jesterMadmanIds(game) {
    if (!game.currentRoles || !ONW.ROLE.JESTER_MADMAN) return [];
    const ex = new Set(game.executed || []), ck = game.chainKind || {}, promoted = game.promotedWolfIds || [];
    return game.players.map((p) => p.id).filter((id) => game.currentRoles[id] === ONW.ROLE.JESTER_MADMAN && ex.has(id) && (ck[id] === undefined || ck[id] === "tomo")
      && !(game.curseKillIds || []).includes(id) && !promoted.includes(id) && !(ONW.seal && ONW.seal.is(game, id)));   // 呪術の人狼の呪殺は「追放」ではない（マイクラ版の死因 execute / chain だけが対象）
  };

  /**
   * 道化の狂人は、従者の身代わりにならない（マイクラ版 isServantSubstitutionBlockedRole: 道化の狂人で、人狼判定に昇格していない人）。
   *   ・昇格している道化の狂人（人狼がいないときの代用人狼）は、ふつうに身代わりになる。昇格は updatePromotion で決める（結果を変えない: 配布時のカードで決まる）。
   *   ・使う所: applyServantSubstitution（追放の身代わり）と resolveChain の kill()（道連れ・爆殺の身代わり）。
   */
  vote.jesterSubBlocked = function jesterSubBlocked(game, id) {
    if (!ONW.ROLE.JESTER_MADMAN || (game.currentRoles || {})[id] !== ONW.ROLE.JESTER_MADMAN) return false;
    ONW.vote.updatePromotion(game);
    return !(game.promotedWolfIds || []).includes(id);
  };

  /**
   * 呪われし者（js/roles/village/cursed_one.js・docs/cursed-one.md）: 吊られると人狼陣営になる呪われし者のID（マイクラ版 isCursedOneWolfTeamAtEnd）。
   *   ・最終盤面で呪われし者を持っていて、追放（game.executed のうち、巻き込まれ方が無い直接の追放 と 道連れ）で死んだ人。
   *   ・心中・無理心中・後追い・王国滅亡・番犬の噛殺（追放ではない）・昼中の死亡（呪殺など。game.deadIds だけにいる人）は対象外。封印されている人も対象外（村人陣営のまま）。
   *   ・人狼判定（vote.wolfJudgeIds）には数えない。勝者の振り分け（基本勝敗の陣営）だけが人狼陣営になる。
   */
  vote.cursedWolfIds = function cursedWolfIds(game) {
    if (!game.currentRoles || !ONW.ROLE.CURSED_ONE) return [];
    // ケミカル: 吊られた呪われし者は人狼陣営の優先度で比べ直す（もう1枚側にいても、
    // 相手より高ければ優先カードへ入れ替わってここで拾われる。相手のほうが高いときは
    // 入れ替わらず、優先カード側の勝敗のまま＝人狼陣営化もしない。作者指示 2026-12-12）
    if (ONW.chemical) ONW.chemical.normalizeAll(game);
    const ex = new Set(game.executed || []), ck = game.chainKind || {};
    return game.players.map((p) => p.id).filter((id) => game.currentRoles[id] === ONW.ROLE.CURSED_ONE && ex.has(id) && (ck[id] === undefined || ck[id] === "tomo") && !(game.curseKillIds || []).includes(id) && !(ONW.seal && ONW.seal.is(game, id)));   // 呪術の人狼に呪殺された呪われし者は人狼陣営にならない（マイクラ版 isCursedOneWolfTeamAtEnd の curse_kill 除外）
  };

  vote.determineWinnersCoreBase = function determineWinnersCoreBase(game) {
    ONW.vote.updatePromotion(game);
    const R = ONW.ROLE, ids = game.players.map((p) => p.id);
    const role = (id) => game.currentRoles[id];
    const nm = (list) => list.map((id) => (ONW.utils.playerById(game, id) || {}).name).join("、");
    const executed = ONW.vote.resolveChain(game, true);
    game.executed = executed;
    if (ONW.beggar) ONW.beggar.resolveVote(game);   // 乞食: 連鎖が確定したあと・猫の解決より前に、死者の役職を盗む（マイクラ版 resolveBeggarSwaps の位置。beggarUsedIds で何度呼ばれても1回だけ）
    ONW.vote.resolveCats(game);   // シュレディンガーの猫: 自分に投票した人からランダムに1人選び、その人の陣営になる
    game.cursedWolfIds = ONW.vote.cursedWolfIds(game);   // 呪われし者: 吊られて人狼陣営になった人（結果の演出・役職履歴・勝敗用。人狼判定には数えない）
    game.assassinResult = (game.assassinList || []).map((a) => ({ by: a.id, target: a.target, hit: E(game, a.target) === R.MERLIN }));   // 結果の演出用
    game.bountyResult = ONW.bountyResult(game);   // 賞金稼ぎ: 選んだ相手が最終盤面で人狼判定（本物の人狼系 + 昇格した狂人）か（結果の演出・勝敗用）
    const dead = ONW.vote.deadSet(game);   // 死んだ人全員（死因を問わない。game.executed は上で更新済み）
    game.jesterMadmanWin = [];   // 道化の狂人: 追放・道連れで死亡して人狼陣営の勝利を作った人（分岐 1.9。結果の説明用）
    game.tenaciousCut = [];   // 執念の狂人: 死亡したため人狼陣営（または神の祝福）の勝利から外れた人（勝敗の説明用。下の 1 / 3.8 / 4 の分岐が決める）
    const gods = ids.filter((id) => role(id) === R.GOD);
    game.priestMode = null; game.priestIds = []; game.madPriestIds = []; game.priestBaseIds = null;   // 神官・狂った神官（docs/priest.md・docs/mad-priest.md。priestMode は両方に共通。priestIds=神官 / madPriestIds=狂った神官）: "block"（生存している神官が神降臨を無効にした）/ "help"（死亡している神官のおかげで村人陣営も追加勝利）/ null。結果の演出・説明用
    game.godMode = null; game.godIds = []; game.godBlown = [];   // 結果の演出用: "bless"（神の祝福）/ "descend"（神降臨）/ null
    // 無理心中で巻き込まれたてるてる系は、自分のてるてる勝利は発動しない（相手の一目惚れしてるてると「一緒に勝った」扱いになるだけ）
    const byLove = (id) => ["love", "lovers"].includes((game.chainKind || {})[id]);   // 無理心中・心中で死んだてるてる系も同じ扱い
    // 恋人(重複役職)は、恋人のてるてる系が追放されても、てるてるとしては勝利しない（恋人でないてるてる系が優先 / 恋人のてるてる系だけなら神が勝利）
    const isLover = (id) => ONW.isLover(game, id);
    // タフガイのとばっちりで追放された人は、てるてる・一目惚れしてるてる・処刑人のターゲットとしての「追放」には数えない（追放されても、その勝利条件は満たさない）
    const bounced = new Set((game.toughBounces || []).flatMap((b) => b.to || []));
    const bitten = (id) => ["bite", "bomb"].includes((game.chainKind || {})[id]);   // 番犬に噛み殺された人・道化の爆弾魔に爆殺された人: 追放ではないので、てるてる系・賞金稼ぎ・神の祝福の「追放」条件を満たさない
    const copied = (id) => !!(ONW.copylist && ONW.copylist.is(game, id));   // コピリストがコピーして得た役職の持ち主（マイクラ版 isCopyistCopiedHolder）: コピー先役職の単独勝利の起点にならない（勝敗はコピリストの整合で決まる）
    const tanners = executed.filter((id) => role(id) === R.TANNER && !byLove(id) && !isLover(id) && !bounced.has(id) && !bitten(id) && !(game.curseKillIds || []).includes(id) && !copied(id));
    const loveTanners = executed.filter((id) => role(id) === R.LOVE_TANNER && !byLove(id) && !isLover(id) && !bounced.has(id) && !bitten(id) && !(game.curseKillIds || []).includes(id) && !copied(id));   // 呪術の人狼に呪殺されたてるてる系は「追放」ではないので勝利しない（マイクラ版 hasExecutedTannerRole の curse_kill 除外）
    // 賞金稼ぎ: 追放（道連れを含む）でめくれて、選んだ相手が人狼判定なら単独勝利。心中・無理心中・タフガイのとばっちりでは発動せず、恋人（重複役職）の賞金稼ぎは勝てない（マイクラ版 applyLimitedSingleWinners）
    const bountyWinIds = (game.bountyResult || []).filter((b) => b.hit && executed.includes(b.by) && !bitten(b.by) && role(b.by) === R.BOUNTY_HUNTER && !byLove(b.by) && !isLover(b.by) && !bounced.has(b.by) && !copied(b.by)).map((b) => b.by);
    const opportunists = ids.filter((id) => role(id) === R.OPPORTUNIST && !dead.has(id));
    // 恋人: 二人とも死んでいない組が勝利（死因は問わない: dead = 追放・連鎖死(道連れ/心中等)・昼中の死亡。今後死因が増えたら、dead に足すだけでここは変わらない）。勝てなかった恋人は、元の陣営が勝っても敗北（マイクラ版の恋人陣営）
    const loverSurvive = ONW.loverPairs(game).filter(([a, b]) => !dead.has(a) && !dead.has(b)).map(([a, b]) => [a, b]);   // キューピッドの組は3つ目に持ち主が付く（番号付け用）。勝者に入れるのは恋人の2人だけ（キューピッド本人は下の追加勝利で判定）
    const loverWinSet = new Set(loverSurvive.flat());
    const lostLover = (id) => isLover(id) && !loverWinSet.has(id);
    // 勝ち組・負け組: 最終盤面でこの役職の人。恋人かどうか・神の祝福・どの陣営が勝っても、勝ち組は必ず勝ち、負け組は必ず負ける（途中で入れ替わって別の役職になっていれば、通常どおり）
    const winnerRoleIds = ids.filter((id) => role(id) === R.WINNER), loserRoleIds = ids.filter((id) => role(id) === R.LOSER);
    // 処刑人: ターゲットが「投票で追放」されたら勝利（単独勝利）。道連れ・心中・無理心中・昼中の死亡など、追放以外でターゲットが死んだら処刑人は敗北。ターゲットが生き残った場合は勝敗に関わらない
    const voted = new Set((game.eliminated || []).filter((id) => !(game.dukeJudged || []).includes(id) && !(game.dukeDead || []).includes(id)));   // 魔界断罪で死んだ公爵は「追放」に数えない
    // 従者の身代わりで追放になった従者は「処刑人の手で処刑できた」ことにはならない（自ら死んだようなもの）。処刑人の勝敗の判定では、投票で追放された人から除く（追放以外で死んだ扱い）
    const subbed = new Set([...(game.servantSubs || []).map((x) => x.servant), ...(game.matthiasSubs || []).filter((x) => x.when === "vote").map((x) => x.d)]);   // 娘ちゃんの犠牲で追放になった娘も、従者の身代わりと同じく「処刑人の手で処刑できた」ことにはならない
    // 賞金稼ぎがターゲットの処刑人: 賞金稼ぎが投票で追放され、人狼判定を当てられなかった（外れ）ときだけ有効（処刑人の勝利）。的中なら賞金稼ぎの単独勝利、追放されなかった・追放以外で死んだ・能力が発動しなかった場合は無効（勝ちも負けもない）
     const bountyMissHanged = (tg) => voted.has(tg) && !subbed.has(tg) && !bounced.has(tg) && (game.bountyResult || []).some((b) => b.by === tg && !b.hit);
     const execAll = ONW.execPairs(game).filter(([e, tg]) => e !== tg && !copied(e) && (role(tg) !== R.BOUNTY_HUNTER || bountyMissHanged(tg)));   // コピリストがコピーした処刑人は、処刑人の成功の起点にならない（マイクラ版 isCopyistCopiedHolder の除外）
    // シャッフラーで処刑人になった人が、シャッフラーの失敗条件（変化させた人・変化後の本人が死亡など）に当たったときは、処刑人の勝利にしない（あとで勝者から外すと、勝者が空の「処刑人勝利」になってしまう）。本来勝てる陣営（村人・人狼など）の結果になる
    const shFailPre = ONW.shuffler && ONW.shuffler.failed ? new Set(ONW.shuffler.failed(game, new Set(ids), dead)) : new Set();
    const execWinIds = execAll.filter(([e, tg]) => voted.has(tg) && !subbed.has(tg) && !bounced.has(tg) && !lostLover(e) && !shFailPre.has(e)).map(([e]) => e);
    const execLoseIds = execAll.filter(([e, tg]) => !execWinIds.includes(e) && (!voted.has(tg) || subbed.has(tg) || bounced.has(tg)) && dead.has(tg)).map(([e]) => e);
    // 神の祝福が起きるのは、神が「追放」か「道連れ」で死んだときだけ。心中・無理心中・処刑（処刑人のターゲットとして追放）で死んだ神は、祝福なし
    const godBless = gods.filter((id) => {
      if ((game.curseKillIds || []).includes(id)) return false;   // 呪術の人狼に呪殺された神は祝福しない（マイクラ版の godExecuted 判定の curse_kill 除外）
      if (!executed.includes(id)) return false;
      const ck = (game.chainKind || {})[id];
      if (ck === "lovers" || ck === "love" || ck === "bite" || ck === "bomb") return false;       // 心中・無理心中・番犬の噛殺・爆殺
      if (voted.has(id) && execAll.some(([, tg]) => tg === id)) return false;   // 処刑（処刑人のターゲットとして追放）
      return true;                                                              // 追放 / 道連れ
    });
    const shotLostIds = [...(ONW.sheriff && ONW.sheriff.lostIds ? ONW.sheriff.lostIds(game) : []), ...(ONW.vanity && ONW.vanity.lostIds ? ONW.vanity.lostIds(game) : [])];   // 保安官・ヴァニティに撃たれて死に、勝利条件を失った人（身代わりで撃たれた従者は含まない）
    const vanityShotIds = ONW.vanity && ONW.vanity.shotIds ? ONW.vanity.shotIds(game) : [];   // ヴァニティに撃たれて死んだ人（勝利条件は失わないが、撃たれて死んだ神は降臨しない。マイクラ版 teamVictoryBreaks.god）
    const godAlive = gods.filter((id) => !executed.includes(id) && !shotLostIds.includes(id) && !vanityShotIds.includes(id) && !copied(id));   // コピリストがコピーした神は「本物の神」に数えない（マイクラ版 genuineLivingGods: 神降臨は発動しない）   // 撃たれて死んだ神は降臨しない（マイクラ版 teamVictoryBreaks.god）
    // 神官・狂った神官（js/roles/village/priest.js・js/roles/wolf/mad/mad_priest.js・docs/priest.md・docs/mad-priest.md。マイクラ版 getGodOverrideResult）: 神の祝福（追放・道連れ）は無効にしない。神降臨（神が追放されなかった）だけが対象。
    //   最終盤面の神官・狂った神官が1人でも死んでいない → 神降臨は起きない / どちらかがいて全員死亡 → 神降臨で、死亡している神官がいれば村人陣営も・死亡している狂った神官がいれば人狼陣営も追加勝利（恋人・(+反転)・シャッフラーの印がついた人は除く）。神がいない盤面では何も起きない
    const priestHolders = ONW.priest ? ONW.priest.holders(game) : [];
    const madPriestHolders = ONW.madPriest ? ONW.madPriest.holders(game) : [];
    const anyPriestHolders = [...priestHolders, ...madPriestHolders];
    const priestBlocks = !godBless.length && !!godAlive.length && anyPriestHolders.some((id) => !dead.has(id));   // 神の祝福が起きるとき（神が追放・道連れ）は神官の演出も出さない（別の神が生存していても祝福が先）
    const priestHelps = !godBless.length && !!godAlive.length && priestHolders.length > 0 && !priestBlocks;   // 死亡している神官がいる（村人陣営が追加勝利）
    const madPriestHelps = !godBless.length && !!godAlive.length && madPriestHolders.length > 0 && !priestBlocks;   // 死亡している狂った神官がいる（人狼陣営が追加勝利）
    const godDescends = godAlive.length > 0 && !priestBlocks;   // 神降臨が成立しうるか（神官・狂った神官が生存していなければ）
    if (priestBlocks) { game.priestMode = "block"; game.priestIds = priestHolders.filter((id) => !dead.has(id)); game.madPriestIds = madPriestHolders.filter((id) => !dead.has(id)); }
    else if (priestHelps || madPriestHelps) { game.priestMode = "help"; game.priestIds = priestHolders.slice(); game.madPriestIds = madPriestHolders.slice(); }
    if (!godBless.length && godDescends) { game.godMode = "descend"; game.godIds = godAlive.slice(); }   // 神官が生存していると降臨しない（演出も出さない）   // 生存している神は、結果発表でめくれるときに降臨の演出（どの勝敗でも）

    // 殉職者（docs/martyr.md）: 最終盤面で殉職者を持っていて死亡した人は、死因を問わず追加勝利（追放・道連れ・番犬の噛殺・爆殺・保安官の執行 など）。
    //   保安官に撃たれても・道化の爆弾魔に爆殺されても勝利条件を失わない（ユーザー指定。マイクラ版 sheriffDeathKeepsVictory）。王国滅亡で倒れた人だけは他の人と同じく勝てない。
    //   神の祝福のときは、追放（直接の追放か道連れ）で死んだ殉職者だけが勝つ（マイクラ版 demonDukeAdditionalWinnerIds / 神の祝福は追放されていない殉職者を勝者に入れない）
    const martyrDirectExec = (id) => executed.includes(id) && !["lovers", "love", "bite", "bomb", "queen"].includes((game.chainKind || {})[id]) && !(game.deadKind || {})[id];
    const martyrKingdomDead = (id) => (game.kingdomIds || []).includes(id) || (game.queenFallen || []).includes(id) || (game.deadKind || {})[id] === "queen";
    const set = (title, teams, winners, detail, winnerTeams) => {
      // シャッフラーの乗っ取り勝利（determineWinnersCore が、1回目の結果を見て成立したときだけ game.shufflerTake を付けてもう一度ここへ来る）: 勝者はシャッフラーと変化させた人だけ。追加勝利の役職などは下で通常どおり足す
      if (game.tanukiTake) { title = "妖狸勝利"; teams = ["妖狸"]; winners = game.tanukiTake.ids.slice(); detail = `人狼陣営の勝利に紛れ、生存していた妖狸 ${nm(game.tanukiTake.ids)} が単独勝利しました。`; winnerTeams = [ONW.TEAM.THIRD]; }   // 妖狸の単独勝利（マイクラ版 applyYokaiTanukiOverride。determineWinnersCore が成立を確かめたときだけ game.tanukiTake を付けて、もう一度ここへ来る。妖狐より先）
      if (game.foxTake) { title = "妖狐陣営勝利"; teams = ["妖狐陣営"]; game.foxTake.fanatics = ONW.fanatic ? ONW.fanatic.partners(game, dead) : []; game.foxTake.blasphemers = ONW.blasphemer ? ONW.blasphemer.partners(game, dead) : []; winners = [...game.foxTake.ids, ...game.foxTake.fanatics, ...game.foxTake.blasphemers]; detail = ONW.fox.takeoverText(game, game.foxTake.ids); winnerTeams = [ONW.TEAM.THIRD]; }   // 妖狐の乗っ取り（determineWinnersCore が成立を確かめたときだけ game.foxTake を付けて、もう一度ここへ来る）
      if (game.lawyerTake) { title = "弁護士勝利"; teams = ["弁護士"]; winners = game.lawyerTake.ids.slice(); detail = `依頼人が勝利し、弁護士 ${nm(game.lawyerTake.ids)} が生存していたため、弁護士の単独勝利です。（元の結果: ${game.lawyerTake.from}）`; winnerTeams = [ONW.TEAM.THIRD]; }   // 弁護士の単独勝利（docs/lawyer.md。勝利優先度: 神 ＞ 弁護士(単独勝利時) ＞ 妖狐）
      if (game.shufflerTake) { title = "シャッフラー勝利"; teams = ["シャッフラー"]; winners = game.shufflerTake.ids.slice(); detail = ONW.shuffler.takeoverText(game, game.shufflerTake, game.shufflerBase); winnerTeams = [ONW.TEAM.THIRD]; }
      if (game.wagererTake) { title = "勝負師勝利"; teams = ["勝負師"]; winners = game.wagererTake.ids.slice(); detail = "勝負師が単独第三陣営の勝利を的中させ、勝利を乗っ取りました。"; winnerTeams = [ONW.TEAM.THIRD]; }   // 勝負師の乗っ取り（マイクラ版 applyWagererOutcome の文言。determineWinnersCore が成立を確かめたときだけ game.wagererTake を付けて、もう一度ここへ来る。シャッフラーより上）
      game.winTitle = title; game.winTitleStage = null; game.winTeams = teams; game.winDetail = detail; game.winners = winnerTeams;   // winTitleStage: 勝利演出の字幕用。追加勝利の「＆〇〇勝利」を付ける前のタイトル（追加勝利は役職の札で出すので、字幕には重ねない）
      const w = new Set(winners);
      game.winBaseIds = [...w].filter((id) => !(title === "神降臨" && game.priestBaseIds && !game.priestBaseIds.includes(id)));   // 神降臨+神官（priestBaseIds）のときは、神だけが陣営の勝者 / 追加勝利の演出用（docs/extra-win-fx.md）: 陣営の勝者としてここまでに決まっていた人。最終の勝者（game.winnerIds）のうちここにいない人が「追加勝利」
      const shotLoseIds = shotLostIds.filter((id) => role(id) !== R.MARTYR && !(role(id) === R.AGENT && ONW.agent && ONW.agent.commandOf(game, id) === "die"));   // 殉職者は撃たれても勝利条件を失わない（下の shotCut / 追加勝利の後ろの除外から外す）。死の指令の代行者も同じ（マイクラ版 sheriffDeathKeepsVictory）
      // 王国滅亡で死んだ人（結果発表で倒れた game.kingdomIds・昼中に倒れた deadKind "queen"）と、倒れた女王は勝者から外す。
      //   メモ（docs/victory-priority.md「王国滅亡の判定メモ」）: 本来は 無理心中した / 反転(+反転が奇数個) / 神の祝福が発動 / 羅刹の愛する人として勝利 / (+コピリスト)つき のときだけ勝てる。ここは今、例外なしで外している（例外は未実装）
      [...(game.kingdomIds || []), ...Object.keys(game.deadKind || {}).filter((id) => game.deadKind[id] === "queen"), ...(game.queenFallen || [])].forEach((id) => w.delete(id));
      const shotCut = new Set(shotLoseIds.filter((id) => w.has(id)));   // 保安官に撃たれて死んだ人は勝利条件を失う（4of6。勝利優先度の表に行は作らない）
      shotLoseIds.forEach((id) => w.delete(id));
      (game.negiNoWinIds || []).forEach((id) => w.delete(id));   // 葱の人狼の冷奴崩壊で倒れた人は勝利できない（マイクラ版 noVictoryIds。勝ち組・殉職者・反転が奇数の人は negiNoWinIds に入っていない）
      const lovePartnerWin = new Set(teams.includes("一目惚れしてるてる") ? loveTanners.map((id) => (game.loveTargets || {})[id]).filter(Boolean) : []);   // 一目惚れしてるてるの相手は、無理心中で死んだ妖狐・背徳者・妖狸でも一緒に勝利する（説明文「自分と相手が勝利します」）
      ids.forEach((id) => { if ((role(id) === R.FOX || role(id) === R.FANATIC) && dead.has(id) && !lovePartnerWin.has(id)) w.delete(id); });
      ids.forEach((id) => { if (role(id) === R.YOKAI_TANUKI && dead.has(id) && !lovePartnerWin.has(id)) w.delete(id); });   // 妖狸: 死んだ妖狸は勝てない（神の祝福でも、呪殺・執行されていれば勝てない。マイクラ版 applyYokaiTanukiOverride の deadIds 除外。生きている妖狸は神の祝福の勝者にそのまま入る）
    ids.forEach((id) => { if (lovePartnerWin.has(id)) return; if (ONW.fanatic && ONW.fanatic.lostBy(game, id) && !ONW.hiddenDrunk(game, id)) w.delete(id); if (ONW.blasphemer && ONW.blasphemer.lostBy(game, id) && !ONW.hiddenDrunk(game, id)) w.delete(id); });   // 鍵師のロックで狂人になれなかった背徳者は勝利条件を失う（2of4b）   // 背徳者: 後追いなどで死んだ背徳者も勝利条件を失う（5of5）
      //   // 妖狐: 呪殺・追放・昼中死亡などで死んだ妖狐は勝利条件を失う（神の祝福でも勝てない。生きている妖狐は祝福で勝つ）   // 王国滅亡: 倒れた女王と、巻き込まれた村人陣営は勝利できない
      // 背徳者（ご主人が狐憑きだけ = 最終盤面に妖狐がいない）: 妖狐陣営ではなく、村人陣営が勝利したら追加で勝利（生きている・ロックされていない背徳者。勝てなかった恋人は下で外れる）
      if (teams.includes("村人陣営") && ONW.fanatic && ONW.fanatic.villageWinners) { const fv = ONW.fanatic.villageWinners(game, dead); fv.forEach((id) => w.add(id)); if (fv.length && !teams.includes("背徳者")) teams.push("背徳者"); }
      ids.forEach((id) => { if (lostLover(id) && role(id) !== R.WINNER) w.delete(id); });     // 勝てなかった恋人は、元の陣営が勝っても敗北（ただし勝ち組は恋人でも勝つ）
      // シャッフラー（マイクラ版の失敗条件）: 追放・死亡しないと勝てない役職以外に変化させたのに対象が死亡 / 村人・人狼陣営の役職に変化させたのにシャッフラーが死亡 → シャッフラーと対象は勝てない（元の陣営が勝っていても敗北）
      const shBan = ONW.shuffler && ONW.shuffler.failed ? ONW.shuffler.failed(game, w, dead) : new Set();
      shBan.forEach((id) => { if (loverWinSet.has(id)) shBan.delete(id); });   // 恋人として勝つ人は、シャッフラーの失敗条件で敗北にしない（恋人 ＞ シャッフラー。(+恋人)と(+シャッフラー)の重複は恋人で判定）
      game.shufflerBan = [...shBan];
      shBan.forEach((id) => w.delete(id));
      winnerRoleIds.forEach((id) => w.add(id));                                                // 勝ち組: 追加勝利
      if (winnerRoleIds.length && !teams.includes("勝ち組")) teams.push("勝ち組");
      loserRoleIds.forEach((id) => w.delete(id));                                              // 負け組: 敗北（ご主人・就職先が負け組なら、従者・フリーターも勝てない）
      // ラッキーブロック（ベータ役職）: ロック・封印で変化できなかった人は無条件で追加勝利（勝ち組と同じ位置・同じ強さ。カードの文面どおり）
      const luckyBlockedWin = ONW.luckyBlock ? ONW.luckyBlock.blockedWinners(game) : [];
      luckyBlockedWin.forEach((id) => w.add(id));
      if (luckyBlockedWin.length && !teams.includes("ラッキーブロック")) teams.push("ラッキーブロック");
      execLoseIds.forEach((id) => w.delete(id));                                               // 処刑人: ターゲットが追放以外で死んだら敗北
      opportunists.forEach((id) => { if (!lostLover(id)) w.add(id); });   // オポチュニスト: 追放されていなければ追加勝利
      if (opportunists.length && !teams.includes("オポチュニスト")) teams.push("オポチュニスト");
      // 殉職者（マイクラ版の追加勝利）: 死亡していれば、どの結果でも追加で勝利（勝てなかった恋人・王国滅亡で倒れた人は除く。シャッフラーの失敗条件・負け組などは下で外れる）
      const martyrWin = ids.filter((id) => role(id) === R.MARTYR && dead.has(id) && !lostLover(id) && !martyrKingdomDead(id) && (!teams.includes("神の祝福") || martyrDirectExec(id)));
      martyrWin.forEach((id) => w.add(id));
      if (martyrWin.length && !teams.includes("殉職者")) teams.push("殉職者");
      // 奇数人（js/roles/neutral/odd_one.js・追加勝利。マイクラ版 applyThirdSpecials）: 最終死亡者数が奇数なら、最終役職が奇数人の人が追加で勝利する（本人の生死は不問。死亡者0人は偶数なので敗北）。勝てなかった恋人は追加勝利しない（他の追加勝利と同じ）
      const oddOneWin = ONW.parityOne ? ONW.parityOne.extraWins(game, dead).filter((id) => !lostLover(id)) : [];
      oddOneWin.forEach((id) => w.add(id));
      if (oddOneWin.length && !teams.includes("奇数人")) teams.push("奇数人");
      // 偶数人（js/roles/neutral/even_one.js・追加勝利。マイクラ版 evenOneSurvivorWinConditionMet）: 最終生存者数が偶数（かつ1人以上）なら、最終役職が偶数人の人が追加で勝利する（本人の生死は不問。生存者0人は敗北）。勝てなかった恋人は追加勝利しない（他の追加勝利と同じ）
      const evenOneWin = ONW.parityOne ? ONW.parityOne.extraWinsFor(game, "even_one", dead).filter((id) => !lostLover(id)) : [];
      evenOneWin.forEach((id) => w.add(id));
      if (evenOneWin.length && !teams.includes("偶数人")) teams.push("偶数人");
      // 道化の怨霊（js/roles/neutral/jester_ghost.js・追加勝利。マイクラ版 jesterGhostWinConditionMet）: 恨殺に成功し、自身が直接の追放で死んだ人が追加で勝利する（死因が道連れ・心中・独裁処刑などでは勝てない）。勝てなかった恋人は追加勝利しない（他の追加勝利と同じ）
      const jesterGhostWin = ONW.jesterGhost ? ONW.jesterGhost.extraWins(game).filter((id) => !lostLover(id)) : [];
      jesterGhostWin.forEach((id) => w.add(id));
      if (jesterGhostWin.length && !teams.includes("道化の怨霊")) teams.push("道化の怨霊");
      // ヴァニティ（js/roles/neutral/vanity.js・追加勝利。勝利優先度の表に新しい行は作らない）: 人外を撃ったら村人陣営の勝利で、村人陣営を撃ったら村人陣営の敗北で追加勝利。撃っていない・勝てなかった恋人・撃たれて勝利条件を失った人は敗北（マイクラ版 noVictoryIds の確認に相当）
      const vanityWin = ONW.vanity ? ids.filter((id) => role(id) === R.VANITY && !lostLover(id) && !shotLoseIds.includes(id) && ONW.vanity.wins(game, id, teams, w)) : [];
      vanityWin.forEach((id) => w.add(id));
      if (vanityWin.length && !teams.includes("ヴァニティ")) teams.push("ヴァニティ");
      // 乞食（js/roles/neutral/beggar.js・追加勝利）: 役職を盗めずに乞食のまま死亡した人は、どの結果でも追加で勝利する。ただし保安官・ヴァニティの執行（死因 "shot"）や道化の爆弾魔の爆殺、道化の怨霊の恨殺で死んだ場合は勝てない（マイクラ版 beggarDeathBlocksWin＋作者仕様 2026-12-28）。盗んだ人は取った役職として通常どおり判定される
      const beggarWin = ONW.beggar ? ids.filter((id) => role(id) === R.BEGGAR && dead.has(id) && !lostLover(id) && ONW.beggar.staysBeggarWin(game, id, dead)) : [];
      beggarWin.forEach((id) => w.add(id));
      if (beggarWin.length && !teams.includes("乞食")) teams.push("乞食");
      // マティアス／娘ちゃん（js/roles/neutral/matthias.js・追加勝利。マイクラ版 applyThirdSpecials）: 娘を犠牲にして回避したマティアス / 両方生存したマティアスと娘 / 犠牲以外で死亡した娘 が追加で勝利する。勝てなかった恋人は追加勝利しない（娘の勝利は、撃たれて勝利条件を失っていても付く＝マイクラ版は noVictory を「死亡扱い」の判定にだけ使う）
      const mtWin = ONW.matthias ? ONW.matthias.extraWins(game, dead, shotLoseIds) : { matthias: [], daughters: [] };
      const matthiasWin = mtWin.matthias.filter((id) => !lostLover(id) && !shotLoseIds.includes(id));
      matthiasWin.forEach((id) => w.add(id));
      if (matthiasWin.length && !teams.includes("マティアス")) teams.push("マティアス");
      const daughterWin = mtWin.daughters.filter((id) => !lostLover(id));
      daughterWin.forEach((id) => w.add(id));
      if (daughterWin.length && !teams.includes("娘ちゃん")) teams.push("娘ちゃん");
      // ケセド（js/roles/neutral/chesed.js・追加勝利。マイクラ版 applyThirdSpecials）: コーヒーを渡した人が勝利していれば、最終盤面のケセドも追加で勝利する。勝てなかった恋人は追加勝利しない（他の追加勝利と同じ）
      const chesedWin = ONW.chesed ? ONW.chesed.extraWins(game, w).filter((id) => !lostLover(id)) : [];
      chesedWin.forEach((id) => w.add(id));
      if (chesedWin.length && !teams.includes("ケセド")) teams.push("ケセド");
      // なのかの形態（js/roles/neutral/nanoka.js・追加勝利。マイクラ版 applyThirdSpecials）: 長夜月=長夜の相手が自分に投票して自分が死亡 / 三月なのか=撮影した相手の最終役職が村人陣営 / 羅刹=愛する人が死亡（羅刹と愛する人の両方）。勝てなかった恋人は追加勝利しない（他の追加勝利と同じ）
      const nkWin = ONW.nanoka ? ONW.nanoka.extraWins(game, dead) : { longNight: [], mitsuki: [], rasetsu: [], rasetsuBeloved: [] };
      const nkLong = nkWin.longNight.filter((id) => !lostLover(id));
      nkLong.forEach((id) => w.add(id));
      if (nkLong.length && !teams.includes("長夜月")) teams.push("長夜月");
      const nkMit = nkWin.mitsuki.filter((id) => !lostLover(id));
      nkMit.forEach((id) => w.add(id));
      if (nkMit.length && !teams.includes("三月なのか")) teams.push("三月なのか");
      const nkRas = nkWin.rasetsu.filter((id) => !lostLover(id));
      const nkBel = nkWin.rasetsuBeloved.filter((id) => !lostLover(id));
      nkRas.forEach((id) => w.add(id)); nkBel.forEach((id) => w.add(id));
      if ((nkRas.length || nkBel.length) && !teams.includes("羅刹")) teams.push("羅刹");
      // 代行者（js/roles/neutral/agent.js・追加勝利。マイクラ版 applyThirdSpecials）: 昼開始時に受けた指令を達成した人が追加で勝利する（静観=生存 / 村人勝利 / 人狼勝利 / 両陣営敗北 / 死亡 / 対象の生存。指令が無い人は静観相当）。勝てなかった恋人・撃たれて勝利条件を失った人は追加勝利しない（死の指令の代行者は shotLoseIds から外れているので撃たれても残る＝マイクラ版 sheriffDeathKeepsVictory）
      const agentWin = ONW.agent ? ONW.agent.extraWins(game, teams, dead).filter((id) => !lostLover(id) && !shotLoseIds.includes(id)) : [];
      agentWin.forEach((id) => w.add(id));
      if (agentWin.length && !teams.includes("代行者")) teams.push("代行者");
      const wagererWin = ONW.wagerer ? ONW.wagerer.additionalWins(game, teams).filter((id) => !lostLover(id)) : [];   // 勝負師: 村人陣営/人狼陣営の勝利を当てた勝負師は追加勝利（マイクラ版 applyWagererOutcome。勝てなかった恋人は除く。マイクラ版に無いので、撃たれて勝利条件を失う除外はしない）
      wagererWin.forEach((id) => w.add(id));
      if (wagererWin.length && !teams.includes("勝負師")) teams.push("勝負師");
      // エルフリンデ（js/roles/neutral/elfrinde.js・追加勝利。マイクラ版 extraRoles.js）: 人外を封印→村人陣営の勝利で / 村人陣営を封印（侵食）→村人陣営の敗北で / 自分が封印されて封印できなかった→村人陣営の勝利で追加勝利。黄泉に自分・封印した相手を断ち切られたら敗北。勝てなかった恋人は追加勝利しない（他の追加勝利と同じ）
      const elfWin = ONW.elfrinde ? ONW.elfrinde.extraWins(game, teams, w).filter((id) => !lostLover(id)) : [];
      elfWin.forEach((id) => w.add(id));
      if (elfWin.length && !teams.includes("エルフリンデ")) teams.push("エルフリンデ");
      // 傭兵（js/roles/neutral/mercenary.js・追加勝利。マイクラ版 extraRoles.js）: 護衛対象を死から守れた傭兵が追加で勝利する（自分が死亡した場合は敗北）。勝てなかった恋人は追加勝利しない（他の追加勝利と同じ）
      const mercWin = ONW.mercenary ? ONW.mercenary.extraWins(game, dead).filter((id) => !lostLover(id)) : [];
      mercWin.forEach((id) => w.add(id));
      if (mercWin.length && !teams.includes("傭兵")) teams.push("傭兵");
      // 魔法使い（js/roles/neutral/magician.js・追加勝利。マイクラ版 extraRoles.js）: 最後まで魔法使いのままで、生存していれば追加で勝利する（盗んだ人は盗んだ役職として判定済み）。勝てなかった恋人は追加勝利しない（他の追加勝利と同じ）
      const mgWin = ONW.magician ? ONW.magician.extraWins(game, dead).filter((id) => !lostLover(id)) : [];
      mgWin.forEach((id) => w.add(id));
      if (mgWin.length && !teams.includes("魔法使い")) teams.push("魔法使い");
      // 破局師（マイクラ版の追加勝利）: 破局に成功した（恋人関係を1つでも壊した）カードを最終盤面で持っている人は、どの結果でも追加で勝利（死亡・追放は関係なし）。勝てなかった恋人（本人が恋人）は追加勝利しない
      const breakers = ids.filter((id) => role(id) === R.HEARTBREAKER && ONW.heartbreaker && ONW.heartbreaker.succeeded(game, id) && !lostLover(id));
      breakers.forEach((id) => w.add(id));
      if (breakers.length && !teams.includes("破局師")) teams.push("破局師");
      // 天邪鬼: 村人陣営が勝たなかった（神の祝福でもない）ときだけ、どの結果でも追加で勝利（死亡・追放は関係なし）
      if (!teams.includes("神の祝福") && !teams.includes("村人陣営")) {
        const am = ids.filter((id) => role(id) === R.AMANOJAKU && !lostLover(id));
        am.forEach((id) => w.add(id));
        if (am.length && !teams.includes("天邪鬼")) teams.push("天邪鬼");
      }
      // 処刑人: ターゲットが追放されたときの勝利は、各分岐（処刑人単独勝利 / てるてる系と同時 / 神の祝福）で勝者に入れてある。ここでは足さない
      // ねずみ娘（js/roles/beta/neutral/nezumi_girl.js・追加勝利）: 勝者の中に単独第三陣営（天啓者の単独勝利リスト）の最終役職の人がいれば、最終盤面のねずみ娘も追加で勝利する。勝てなかった恋人は除く（他の追加勝利と同じ）。フリーター・従者の連鎖より前に足すので、ねずみ娘を就職先・ご主人にしている人も続けて勝てる
      if (ONW.nezumiGirl && [...w].some((id) => ONW.nezumiGirl.isSoloSeat(game, id))) {
        const nzWin = ids.filter((id) => (ONW.chemical ? ONW.chemical.hasRole(game, id, "nezumi_girl") : role(id) === "nezumi_girl") && !w.has(id) && !lostLover(id));
        nzWin.forEach((id) => w.add(id));
        if (nzWin.length && !teams.includes("ねずみ娘")) teams.push("ねずみ娘");
      }
      // シンデレラ（js/roles/beta/neutral/cinderella.js・追加勝利）: 靴を拾った人がシンデレラ投票で当てたら、シンデレラと拾った人の2人とも追加で勝利する（作者仕様 2026-12-25）。勝てなかった恋人は除く。フリーター・従者の連鎖より前に足す
      if (ONW.cinderella) {
        const cdWin = ONW.cinderella.extraWins(game).filter((id) => !w.has(id) && !lostLover(id));
        cdWin.forEach((id) => w.add(id));
        if (cdWin.length && !teams.includes("シンデレラ")) teams.push("シンデレラ");
      }
      // フリーター・従者: 就職先 / ご主人が勝利していれば追加で勝利（追加勝利した人でもよい。勝者が増えなくなるまで繰り返すので、従者→フリーター→従者の連鎖も同じループ）。
      //   就職先・ご主人は「役職の持ち主」に記録されている。従者は追放（身代わり）・死亡していても勝てる。勝てなかった恋人は追加勝利しない
      const freeters = ids.filter((id) => role(id) === R.FREETER);
      const servants = ONW.servantPairs(game).filter(([s, m]) => s !== m);
      const gremlins = ONW.gremlinPairs(game);   // グレムリン: 選んだ2人（コピー元・コピー先）のどちらかが勝利していれば追加で勝利
      // シュレディンガーの猫: 参照先の陣営が勝利していれば追加で勝利（村人陣営・人狼陣営は勝利陣営かどうか / 第三陣営の役職の人が参照先なら、その人が勝利しているか / ヴァニティ陣営に固定された猫は、撃ったヴァニティが勝利しているか）。無所属・堂々巡り・恋人の猫は勝てない
      const cats = ids.filter((id) => role(id) === R.SCHRODINGER_CAT && !lostLover(id) && !isLover(id));
      const catWins = (id) => {
        const c = (game.catInfo || {})[id];
        if (!c) return false;
        if (c.team === "village") return teams.includes("村人陣営");
        if (c.team === "wolf") return teams.includes("人狼陣営");
        if (c.team === "third") return !!c.final && w.has(c.final);
        if (c.team === "vanity") return !!c.final && w.has(c.final);   // ヴァニティ陣営に固定された猫（マイクラ版: ヴァニティの勝利時に sheriffSpecialCatAligned の猫も勝者に入る）
        return false;
      };
      // キューピッド（マイクラ版の追加勝利）: 選んだ2人がどちらも死んでおらず（吊られておらず）、2人とも勝利していれば、キューピッド本人が吊られていても・後追いで死んでいても追加で勝利する。勝てなかった恋人（本人が恋人）は追加勝利しない
      const cupids = ONW.cupid ? ONW.cupid.pairs(game).filter(([a, b, h]) => a !== h && b !== h) : [];
      const proxyPairs = ONW.proxyAgent ? Object.entries(game.proxyClientOf || {}).filter(([a, c]) => ONW.proxyAgent.isAgent(game, a) && ONW.proxyAgent.agentOf(game, c) === a) : [];   // エージェント: クライアントが勝利すれば追加勝利（変化後の役職で勝てばよい。生存は問わない）
      if (freeters.length || servants.length || gremlins.length || cats.length || cupids.length || proxyPairs.length) {
        let changed = true, added = false, addedServant = false, addedGremlin = false, addedCat = false, addedCupid = false, addedProxy = false;
        while (changed) {
          changed = false;
          cupids.forEach(([a, b, h]) => { if (!w.has(h) && w.has(a) && w.has(b) && !dead.has(a) && !dead.has(b) && !lostLover(h)) { w.add(h); changed = true; addedCupid = true; } });
          cats.forEach((id) => { if (!w.has(id) && catWins(id)) { w.add(id); changed = true; addedCat = true; } });
          freeters.forEach((id) => {
            const t = ONW.getRoleBound(game, "freeterTargets", id);
            if (t && w.has(t) && !w.has(id) && !lostLover(id)) { w.add(id); changed = true; added = true; }
          });
          gremlins.forEach(([gid, [a, b]]) => {
            if ((w.has(a) || w.has(b)) && !w.has(gid) && !lostLover(gid)) { w.add(gid); changed = true; addedGremlin = true; }
          });
          servants.forEach(([s, m]) => {
            if (w.has(m) && !w.has(s) && !lostLover(s)) { w.add(s); changed = true; addedServant = true; }
          });
          proxyPairs.forEach(([a, c]) => {
            if (w.has(c) && !w.has(a) && !lostLover(a)) { w.add(a); changed = true; addedProxy = true; }
          });
        }
        if (added && !teams.includes("フリーター")) teams.push("フリーター");
        if (addedServant && !teams.includes("従者")) teams.push("従者");
        if (addedGremlin && !teams.includes("グレムリン")) teams.push("グレムリン");
        if (addedCat && !teams.includes("シュレディンガーの猫")) teams.push("シュレディンガーの猫");
        if (addedCupid && !teams.includes("キューピッド")) teams.push("キューピッド");
        if (addedProxy && !teams.includes("エージェント")) teams.push("エージェント");
      }
      // 復讐者（マイクラ版 vote.js の AVENGER。追加勝利）: 他の勝者がすべて決まったあと（上の追加勝利の連鎖まで）に、復讐対象が勝者に入っていなければ追加で勝利する（陣営名は「復讐者」）。
      //   敗北: ①対象が自分自身（役職交換・コピーの結果。補正しない）②復讐者どうしがお互いを対象にしている（最終役職が両方とも復讐者で互いを指す）③勝利できない扱い（勝てなかった恋人・シャッフラーの失敗・撃たれた人・王国滅亡で倒れた人）。
      //   チキンの逆転後も determineWinnersCore が set を通るので、逆転後の勝者で同じように判定し直す。player の並び順に判定し、勝った復讐者は w に入る（マイクラ版と同じ）
      if (ONW.avenger) {
        const noWin = (id) => lostLover(id) || shBan.has(id) || shotLostIds.includes(id) || (game.negiNoWinIds || []).includes(id) || (game.kingdomIds || []).includes(id) || (game.queenFallen || []).includes(id) || (game.deadKind || {})[id] === "queen";
        let addedAv = false;
        ONW.avenger.picks(game).forEach(([h, t]) => {
          if (t === h || noWin(h) || ONW.avenger.mutual(game, h) || w.has(t)) return;
          w.add(h); addedAv = true;
        });
        if (addedAv && !teams.includes("復讐者")) teams.push("復讐者");
      }
      // テレパシスト（マイクラ版 applyTelepathistExtraWins。追加勝利）: 接続先が勝者に入っていて、（生存して勝利 / 死なないと勝てない役職で死んで勝利 / 死ね命令の代行者で死んで勝利）のとき追加で勝利する（陣営名は「テレパシスト」）。恋人・黄泉で切断された人・相互接続は対象外（telepathist.extraWins が判定）
      if (ONW.telepathist) {
        const addedTp = ONW.telepathist.extraWins(game, w);
        addedTp.forEach((id) => w.add(id));
        if (addedTp.length && !teams.includes("テレパシスト")) teams.push("テレパシスト");
      }
      // 探偵の亡霊（マイクラ版の追加勝利ループ＝賞金稼ぎ・キューピッドと同じ並び。追加勝利）: 死亡した探偵の亡霊が、選んだ相手の最終役職を推理で当てていれば追加で勝利する（陣営名は「探偵の亡霊」）
      const detectiveGhostWin = ONW.detectiveGhost ? ONW.detectiveGhost.extraWins(game) : [];
      if (detectiveGhostWin.length) { detectiveGhostWin.forEach((id) => w.add(id)); if (!teams.includes("探偵の亡霊")) teams.push("探偵の亡霊"); }
      loserRoleIds.forEach((id) => w.delete(id));
      execLoseIds.forEach((id) => w.delete(id));
      // 勝者なし（王国滅亡で村人陣営・人狼陣営とも勝てない）でも、追加勝利者（勝ち組・オポチュニスト・天邪鬼・フリーター・従者など）が勝っているときは、「勝者なし」ではなく追加勝利者の勝利として扱う
      if (title === "勝者なし" && w.size) {
        const extra = teams.filter((t) => t !== "処刑人" || w.size);
        game.winTitle = `${extra.length ? extra.join("＆") : "追加勝利"}勝利`;
        game.winDetail = `${String(detail).replace("ため勝者なしです。", "ため、村人陣営にも人狼陣営にも勝者はいません。")} 追加勝利: ${[...w].map((id) => (ONW.utils.playerById(game, id) || {}).name).join("、")}`;
        if (extra.length) game.winBaseIds = [...w];   // 陣営の勝者がいなくて、追加勝利の人だけが勝つとき: タイトル（「〇〇勝利」）にもう名前が出ているので、「追加勝利」の演出・欄には重ねて出さない
      }
      // シャッフラー: 失敗した人は追加勝利（天邪鬼・フリーターなど）でも勝てない / 勝ち組に変化させた組は、失敗していなければシャッフラーも追加で勝利
      shBan.forEach((id) => w.delete(id));
      if (ONW.shuffler && ONW.shuffler.addWinnerPairs && ONW.shuffler.addWinnerPairs(game, w).length && !teams.includes("シャッフラー")) teams.push("シャッフラー");
      if (shBan.size && ONW.shuffler) game.winDetail = `${game.winDetail}\n${ONW.shuffler.failText(game, [...shBan])}`;
      shotLoseIds.forEach((id) => { if (w.has(id)) shotCut.add(id); w.delete(id); });   // 追加勝利（破局師・天邪鬼・勝ち組など）でも、撃たれて死んだ人は勝てない
      if (shotCut.size) game.winDetail = `${game.winDetail}\n${nm([...shotCut])} は${(game.vanityShots || []).length ? "撃たれた" : "保安官に撃たれた"}ため、勝利条件を失いました。`;   // ヴァニティが撃った試合では、保安官と決め打ちしない文にする
      if ((game.tenaciousCut || []).length && !game.foxTake && !game.shufflerTake) game.winDetail = `${game.winDetail}\n執念の狂人 ${nm(game.tenaciousCut)} は死亡したため、勝利条件を失いました。`;   // 執念の狂人（docs/tenacious-madman.md）
      const martyrDone = martyrWin.filter((id) => w.has(id));
      if (martyrDone.length && !game.foxTake && !game.shufflerTake) game.winDetail = `${game.winDetail}\n殉職者 ${nm(martyrDone)} は死亡したため、追加で勝利しました。`;
      const oddOneDone = oddOneWin.filter((id) => w.has(id));
      if (oddOneDone.length && !game.foxTake && !game.shufflerTake) game.winDetail = `${game.winDetail}\n奇数人 ${nm(oddOneDone)} は死亡者が奇数だったため、追加で勝利しました。`;
      const evenOneDone = evenOneWin.filter((id) => w.has(id));
      if (evenOneDone.length && !game.foxTake && !game.shufflerTake) game.winDetail = `${game.winDetail}\n偶数人 ${nm(evenOneDone)} は生存者が偶数だったため、追加で勝利しました。`;
      const jesterGhostDone = jesterGhostWin.filter((id) => w.has(id));
      if (jesterGhostDone.length && !game.foxTake && !game.shufflerTake) game.winDetail = `${game.winDetail}\n道化の怨霊 ${nm(jesterGhostDone)} は追放されて恨み殺しに成功したため、追加で勝利しました。`;
      const detectiveGhostDone = detectiveGhostWin.filter((id) => w.has(id));
      if (detectiveGhostDone.length && !game.foxTake && !game.shufflerTake) game.winDetail = `${game.winDetail}\n探偵の亡霊 ${nm(detectiveGhostDone)} は役職を推理で当てたため、追加で勝利しました。`;   // Web版の補足文（マイクラ版は結果情報の行のみ）
      (game.negiNoWinIds || []).forEach((id) => w.delete(id));   // 葱の人狼: 追加勝利（破局師・天邪鬼・勝ち組など）でも、冷奴崩壊で倒れた人は勝てない（マイクラ版 noVictoryIds）
      if ((game.negiCollapseIds || []).length && !game.foxTake && !game.shufflerTake) game.winDetail = `${game.winDetail}\n葱の人狼が死亡したため、冷奴の豆腐が生存者全員のメンタルを崩壊させました。`;   // マイクラ版の連鎖ログと同じ文
      // 反転者（docs/reverser.md）: 反転 ＞ 恋人 ＞ シャッフラー。ここまでの最終的な勝敗に反転を当てる（奇数回なら元の勝敗の逆、偶数回なら元のまま。勝った人と反転者が追加勝利。反転者どうしの相互反転は両方敗北）
      if (ONW.reverser && Object.keys(ONW.reverser.stacks(game)).length) {
        const rv = ONW.reverser.apply(game, w, teams);
        if (rv.length) {
          game.winTeams = teams;
          game.winBaseIds = [...new Set([...(game.winBaseIds || []), ...(game.reversalAddIds || [])])];   // 反転のおかげで勝った人は「追加勝利」の演出・欄には出さない（一目惚れの相手と同じく、その陣営の勝者として扱う）
          game.winDetail = `${game.winDetail}\n反転: ${nm(rv)} は反転者の効果で勝利しました。`;
          if (game.winTitle === "勝者なし") game.winTitle = "反転者勝利";
        }
      }
      // 弁護士の追加勝利: 依頼人が勝者にいて、弁護士が死亡している（保安官の執行で死んだ弁護士は勝てない）。生存している弁護士は単独勝利（determineWinnersCore の lawyerTake）
      if (ONW.lawyer && !game.lawyerTake) {
        const lw = ONW.lawyer.winners(game, w, ONW.vote.deadSet(game));
        if (lw.extra.length) { lw.extra.forEach((id) => w.add(id)); if (!teams.includes("弁護士")) teams.push("弁護士"); game.winDetail = `${game.winDetail}\n弁護士 ${nm(lw.extra)} は依頼人が勝利したため、追加で勝利しました。`; game.winTeams = teams; }
      }
      // ペルソナ（js/roles/neutral/persona.js。マイクラ版 applyPersonaMaskWinnerConsistency）: 勝者がすべて決まった最後に、最終役職がペルソナの人を「最終役職が仮面役職の勝者がいれば追加勝利 / いなければ敗北（勝者から外す）」で整合させる
      if (ONW.persona) { const pw = ONW.persona.applyWinners(game, w, teams); if (pw.length) game.winTeams = teams; }
      // コピリスト（js/roles/neutral/copylist.js。マイクラ版 applyCopyistWinnerConsistency）: コピーの記録がある人を「コピーした役職の持ち主が死亡 / 墓地にある / 消えたら追加勝利、そうでなければ敗北」で整合させる
      if (ONW.copylist) { const cw = ONW.copylist.applyWinners(game, w, teams); if (cw.length) game.winTeams = teams; }
      // シンデレラ: ロックされたまま靴の拾い主が死亡したら、村人になれず敗北（作者仕様 2026-12-25）
      if (ONW.cinderella && ONW.cinderella.lockedLose) { const ll = ONW.cinderella.lockedLose(game); if (ll && w.has(ll)) { w.delete(ll); game.winDetail = `${game.winDetail}\n${nm([ll])} はロックされていたため村人になれず、敗北しました。`; } }
      // 双子の勝利共有（作者決定 2026-12-29）: 双子で一目惚れなど、片方が何かの能力で勝ったら相方も勝つ。
      //   上書きで全員同じ役職になって解散した元双子も含める。負け組の人だけは共有でも勝てない
      if (ONW.twins && ONW.twins.winGroups) {
        const twinAdded = [];
        let twinChanged = true;
        while (twinChanged) {
          twinChanged = false;
          ONW.twins.winGroups(game).forEach((gr) => {
            if (!gr.some((id) => w.has(id))) return;
            const baseWin = gr.some((id) => (game.winBaseIds || []).includes(id));
            gr.forEach((id) => {
              if (w.has(id) || loserRoleIds.includes(id) || !ids.includes(id)) return;
              w.add(id); twinAdded.push(id); twinChanged = true;
              if (baseWin && !(game.winBaseIds || []).includes(id)) (game.winBaseIds = game.winBaseIds || []).push(id);
            });
          });
        }
        if (twinAdded.length) game.winDetail = `${game.winDetail}\n双子のため ${nm(twinAdded)} も勝利しました。`;
      }
      game.winnerIds = [...w];
      return game.winners;
    };

    // 勝利の乗っ取り演出（docs/win-ladder.md）: 分岐を1つずつ飛ばして再判定し、成立する勝利を優先度の低い順に並べる。hit(番号, 条件): 条件が成立して、その分岐が飛ばされていなければ true（成立した分岐の番号を game.ladderHit に残す）
    game.ladderHit = 0;
    const hit = (n, c) => { if (!c || (game.ladderBlock && game.ladderBlock.has(n))) return false; game.ladderHit = n; return true; };
    // 1. 神の祝福
    if (hit(1, !game.chickenForce && godBless.length)) {
      game.godMode = "bless"; game.godIds = godBless.slice();
      game.godBlown = ids.filter((id) => (role(id) === R.OPPORTUNIST && dead.has(id)) || role(id) === R.AMANOJAKU || role(id) === R.LOSER);   // 結果演出: 祝福で吹き飛ばされるカード
      const tenGod = ONW.vote.tenaciousLostIds(game, { god: true });   // 執念の狂人: 死亡していたら祝福でも勝てない（封印の例外なし。マイクラ版 cannotWinByGodBlessing）
      game.tenaciousCut = tenGod.slice();
      const win = ids.filter((id) => role(id) !== R.GOD && role(id) !== R.AMANOJAKU && role(id) !== R.LOSER && role(id) !== R.WATCHER && !(role(id) === R.OPPORTUNIST && dead.has(id)) && !(role(id) === R.MARTYR && !martyrDirectExec(id)) && !tenGod.includes(id));   // 天邪鬼は祝福に逆らえず敗北 / 静観者も祝福でも勝てない（マイクラ版 extraRoles.js の祝福の勝者の除外と cannotWinByGodBlessing の ROLE.WATCHER。実績 watcher_god_loss「祝福の外側」の前提）
      return set("神の祝福を受けました", ["神の祝福"], win,
        `神 ${nm(godBless)} が追放されたため、神以外の全員が勝利です。追放されたオポチュニストと天邪鬼と負け組と静観者は勝利できません。`, [ONW.TEAM.THIRD]);
    }
    // 1.55 静観者の勝利（js/roles/neutral/watcher.js・docs/watcher.md）: 誰にも能力を使われず（g.watcherTouched）、誰からも票を入れられず（vote.tally）、死亡していない静観者がちょうど1人。神の祝福(1)のあと・名探偵(1.6)より前（docs/victory-priority.md。シャッフラーの乗っ取りはこの結果のあとに determineWinnersCore が行う）。
    //   マイクラ版 watcherPriorityResult / hasAdditionalWinnerForWatcher: 条件を満たす静観者が2人以上いれば成立しない / 他に追加勝利の人（オポチュニスト・天邪鬼・勝ち組・フリーター・従者など）が1人でもいれば敗北（この分岐は成立せず、下の分岐の結果になる）。
    //   追加勝利の有無は、set() で追加勝利まで足した結果を試しに作って、静観者以外の勝者がいるかを見る（乗っ取りの印 foxTake / lawyerTake / shufflerTake は試すあいだだけ外す。作り直しは下の set が行う）。チキンの逆転（chickenForce）の再判定では飛ばす。
    //   (+反転)が奇数回の静観者は ONW.watcher.winIds が外す（反転者の共通ルール ONW.reverser.apply に任せる）。シャッフラーの失敗条件に当たる人は、処刑人と同じく先に除く
    const watIds = (ONW.watcher && !game.chickenForce && !(game.ladderBlock && game.ladderBlock.has(13)) ? ONW.watcher.winIds(game, { dead, exclude: [...shFailPre] }) : []).filter((id) => !copied(id));   // コピーした静観者は起点にならない
    let watOk = false;
    if (watIds.length) {
      const sv = [game.foxTake, game.lawyerTake, game.shufflerTake, game.tanukiTake];
      game.foxTake = game.lawyerTake = game.shufflerTake = game.tanukiTake = null;
      set("静観者勝利", ["静観者"], watIds, "", [ONW.TEAM.THIRD]);
      const got = game.winnerIds || [];
      watOk = watIds.every((id) => got.includes(id)) && got.every((id) => watIds.includes(id));
      [game.foxTake, game.lawyerTake, game.shufflerTake, game.tanukiTake] = sv;
    }
    if (hit(13, watOk)) {
      return set("静観者勝利", ["静観者"], watIds, ONW.watcher.winText(game, watIds, nm), [ONW.TEAM.THIRD]);
    }
    // 1.6 名探偵の勝利: 投票のあとの推理で、自分を除く全員の初期役職を当てた（js/roles/neutral/detective.js）。神の祝福のあと・賞金稼ぎ(1.7)・バランサー(1.8)より前（docs/victory-priority.md）。名探偵が2人以上いれば、推理に成功した全員が同時に勝つ。
    //   シャッフラーの乗っ取りは、この結果が出たあとに determineWinnersCore が行う（シャッフラー ＞ 名探偵）。アサシンの逆転より上なので、暗殺が成功していても名探偵の単独勝利（マイクラ版の「人狼陣営・名探偵勝利」の同時勝利はなし = ユーザー指定）
    //   シャッフラーの失敗条件に当たる人は、処刑人と同じく先に除く（あとで勝者から外すと、勝者が空の「名探偵勝利」になってしまう）
    const detWinIds = ONW.detective && !game.chickenForce ? ONW.detective.winIds(game).filter((id) => !shFailPre.has(id) && !copied(id)) : [];   // コピーした名探偵は起点にならない
    if (hit(2, !game.chickenForce && detWinIds.length)) {
      return set("名探偵勝利", ["名探偵"], detWinIds, ONW.detective.winText(game, detWinIds, nm), [ONW.TEAM.THIRD]);
    }
    // 1.62 予想屋の勝利（js/roles/neutral/predictor.js・docs/predictor.md）: 昼に選んだ「死ぬと思う人」が最終死亡者（deadSet）と完全に一致した。名探偵(1.6)のあと・魔界公爵(1.65)より前。予想屋が2人以上いれば、完全一致した全員が同時に勝つ。チキンの逆転（chickenForce）の再判定では飛ばす
    const predWinIds = ONW.predictor && !game.chickenForce ? ONW.predictor.winIds(game, ONW.vote.deadSet(game)).filter((id) => !shFailPre.has(id) && !copied(id)) : [];   // コピーした予想屋は起点にならない
    if (hit(3, !game.chickenForce && predWinIds.length)) {
      return set("予想屋勝利", ["予想屋"], predWinIds, ONW.predictor.winText(game, predWinIds, nm), [ONW.TEAM.THIRD]);
    }
    // 1.65 魔界公爵の勝利（js/roles/neutral/demon_duke.js・docs/demon-duke.md）: 追放会議で公爵を処刑できなかった / 会議開始時の生存者が公爵のみ。名探偵(1.6)のあと・賞金稼ぎ(1.7)より前。チキンの逆転（chickenForce）の再判定では飛ばす
    const dukeWinIds = ONW.demonDuke && ONW.demonDuke.winIds && !game.chickenForce ? ONW.demonDuke.winIds(game).filter((id) => !shFailPre.has(id)) : [];
    if (hit(4, !game.chickenForce && dukeWinIds.length)) {
      return set("魔界公爵勝利", ["魔界公爵"], dukeWinIds, ONW.demonDuke.winText(game, dukeWinIds, nm), [ONW.TEAM.THIRD]);
    }
    // 1.7 賞金稼ぎの勝利: 選んだ相手が人狼判定だった。恋人・てるてる坊主・一目惚れしてるてる・アサシンの逆転勝利より優先（神の祝福のあと）。ほかの陣営は勝てない
    if (hit(5, !game.chickenForce && bountyWinIds.length)) {
      const tg = (game.bountyResult || []).filter((b) => bountyWinIds.includes(b.by)).map((b) => b.target);
      return set("賞金稼ぎ勝利", ["賞金稼ぎ"], bountyWinIds, `賞金稼ぎ ${nm(bountyWinIds)} が選んだ ${nm(tg)} は人狼判定でした。賞金稼ぎの単独勝利です。`, [ONW.TEAM.THIRD]);
    }
    // 1.8 バランサーの勝利: 票が入った全員（2人以上）の票数が同じで、最終盤面のバランサーが投票していた（js/roles/neutral/balancer.js）。賞金稼ぎのあと・てるてる系・処刑人より前（docs/victory-priority.md）。バランサーが2人以上いれば、条件を満たした全員が同時に勝つ。
    //   シャッフラーの失敗条件に当たる人は、処刑人と同じく先に除く（あとで勝者から外すと、勝者が空の「バランサー勝利」になってしまう）
    const balWinIds = ONW.balancer && !game.chickenForce ? ONW.balancer.winIds(game).filter((id) => !shFailPre.has(id) && !copied(id)) : [];   // コピーしたバランサーは起点にならない
    if (hit(6, !game.chickenForce && balWinIds.length)) {
      return set("バランサー勝利", ["バランサー"], balWinIds, ONW.balancer.winText(game, balWinIds, nm), [ONW.TEAM.THIRD]);
    }
    // 2. てるてる系の勝利
    if (hit(8, !game.chickenForce && (tanners.length || loveTanners.length))) {
      const win = [...tanners, ...loveTanners, ...execWinIds];   // ターゲットがてるてる系なら、処刑人もてるてる系も一緒に勝利
      loveTanners.forEach((id) => { const t = (game.loveTargets || {})[id]; if (t) win.push(t); });
      const teams = [], parts = [];   // タイトルは「てるてる坊主＆処刑人勝利」の順（同時勝利。追加勝利ではない）
      if (tanners.length) { teams.push("てるてる坊主"); parts.push(`追放されたてるてる坊主: ${nm(tanners)}`); }
      if (loveTanners.length) { teams.push("一目惚れしてるてる"); parts.push(`追放された一目惚れしてるてる: ${nm(loveTanners)}`); }
      if (execWinIds.length) { teams.push("処刑人"); parts.push(`処刑人 ${nm(execWinIds)} のターゲットが追放されました`); }
      return set(`${teams.join("＆")}勝利`, teams, win, parts.join(" / "), [ONW.TEAM.THIRD]);
    }
    // 2.5 処刑人の単独勝利（ターゲットが追放された。てるてる系と同じ順位で、神降臨より前。村人陣営・人狼陣営は勝てない）
    if (hit(9, !game.chickenForce && execWinIds.length)) {
      return set("処刑人勝利", ["処刑人"], execWinIds, `処刑人 ${nm(execWinIds)} のターゲット ${nm(execAll.filter(([e]) => execWinIds.includes(e)).map(([, tg]) => tg))} が追放されました。`, [ONW.TEAM.THIRD]);
    }
    // 2.6 糸紡ぎの単独勝利（js/roles/neutral/thread_spinner.js・docs/thread-spinner.md）: 作ったペアがどちらも生存していれば、糸紡ぎが単独勝利する（糸紡ぎ自身の生死は問わない。ペアを黄泉・抹消で消された糸紡ぎは敗北）。処刑人(2.5)より後・恋人(2.8)より前（docs/victory-priority.md）
    const threadWinIds = ONW.threadSpinner && !game.chickenForce ? ONW.threadSpinner.winIds(game, dead).filter((id) => !copied(id)) : [];   // コピーした糸紡ぎは起点にならない
    if (hit(14, !game.chickenForce && threadWinIds.length)) {
      return set("糸紡ぎ勝利", ["糸紡ぎ"], threadWinIds, `糸紡ぎ ${nm(threadWinIds)} が作ったペアがどちらも生存したため、糸紡ぎが単独勝利しました。`, [ONW.TEAM.THIRD]);
    }
    // 2.8 恋人勝利: 二人とも死ななかった恋人の組が勝利（恋人以外は敗北）。2026-10-12 から、賞金稼ぎ・てるてる系・処刑人より下、神降臨より上（docs/victory-priority.md）
    if (hit(10, !game.chickenForce && loverSurvive.length)) {
      return set("恋人陣営勝利", ["恋人陣営"], loverSurvive.flat(),
        `恋人 ${loverSurvive.map(([a, b]) => `${nm([a])} ❤ ${nm([b])}`).join("、")} が二人とも死亡しませんでした。恋人以外は敗北です。`, [ONW.TEAM.THIRD]);
    }
    // 3. 神降臨（処刑人より後）（神が追放されなかった）
    if (hit(11, !game.chickenForce && godDescends)) {
      game.godMode = "descend"; game.godIds = godAlive.slice();
      if (priestHelps || madPriestHelps) {   // 死亡している神官: 村人陣営も / 死亡している狂った神官: 人狼陣営も追加で勝つ（マイクラ版 priestTeamWinners / madPriestTeamWinners。恋人・(+反転)・シャッフラーの印がついた人は受けられない）
        const canRecv = (id) => !isLover(id) && !(ONW.reverse && ONW.reverse.is && ONW.reverse.is(game, id)) && !(ONW.shuffler && ONW.shuffler.tagged && ONW.shuffler.tagged(game, id));
        const vill = priestHelps ? ids.filter((id) => !(game.cursedWolfIds || []).includes(id) && (ONW.hotaru && ONW.hotaru.teamOf ? ONW.hotaru.teamOf(game, id) : ONW.magicalGirl ? ONW.magicalGirl.teamOf(game, id) : ONW.roles.getInfo(role(id)).team) === ONW.TEAM.VILLAGE && canRecv(id)) : [];
        if (ONW.multiPersona) { ONW.multiPersona.teamWinners(game, ONW.TEAM.VILLAGE).forEach((id) => { if (canRecv(id) && !vill.includes(id)) vill.push(id); }); }   // 多重人格: 村人人格なら村人陣営の側
        const wolfSide = madPriestHelps ? ids.filter((id) => ((game.cursedWolfIds || []).includes(id) || (ONW.hotaru && ONW.hotaru.teamOf ? ONW.hotaru.teamOf(game, id) : ONW.magicalGirl ? ONW.magicalGirl.teamOf(game, id) : ONW.roles.getInfo(role(id)).team) === ONW.TEAM.WOLF) && canRecv(id)) : [];
        if (ONW.multiPersona) { ONW.multiPersona.teamWinners(game, ONW.TEAM.WOLF).forEach((id) => { if (canRecv(id) && !wolfSide.includes(id)) wolfSide.push(id); }); }   // 多重人格: 狂人人格なら人狼陣営の側   // 吊られた呪われし者は人狼陣営の側（ほかの人狼陣営の勝利と同じ）。魔法少女は闇堕ちで人狼側・素では村人側（teamOf）。ホタルは村人側・サムは人狼側（ONW.hotaru.teamOf が魔法少女の物差しへ委ねる）
        game.priestBaseIds = godAlive.slice();   // 陣営の勝者は神だけ。村人陣営・人狼陣営は神官・狂った神官の祈りによる「追加勝利」（set が winBaseIds から外す。結果発表の追加勝利の演出・勝者欄の色になる）
        const teams = ["神", ...(priestHelps ? ["村人陣営"] : []), ...(madPriestHelps ? ["人狼陣営"] : [])];
        const winTeams = [ONW.TEAM.THIRD, ...(priestHelps ? [ONW.TEAM.VILLAGE] : []), ...(madPriestHelps ? [ONW.TEAM.WOLF] : [])];
        const detail = `神が追放されませんでした。${priestHelps ? ` 死亡している神官 ${nm(priestHolders)} により村人陣営も追加勝利します。` : ""}${madPriestHelps ? ` 死亡している狂った神官 ${nm(madPriestHolders)} により人狼陣営も追加勝利します。` : ""}`;
        return set("神降臨", teams, [...new Set([...godAlive, ...vill, ...wolfSide])], detail, winTeams);
      }
      return set("神降臨", ["神"], godAlive, "神が追放されませんでした。", [ONW.TEAM.THIRD]);
    }
    // 3.5 道化の狂人の勝利（2026-11-07 から アサシンと同順位。恋人・神降臨より下）（js/roles/wolf/mad/jester_madman.js・docs/jester-madman.md）: 追放または道連れで死亡した道化の狂人がいれば、人狼が1人以上死んでいても人狼陣営の勝利（マイクラ版 buildJesterMadmanPriorityResult）。
    //   神降臨のすぐ下・王国滅亡(3.8)・基本勝敗(アサシンの逆転)のすぐ上。妖狐・弁護士・シャッフラーの乗っ取りは、アサシンの逆転と同じく上に積まれる（docs/victory-priority.md）。昇格した道化の狂人・封印された道化の狂人・追放以外の死因では起きない（vote.jesterMadmanIds）。
    //   勝者は人狼陣営の基本勝敗と同じ（人狼系・狂人系・吊られた呪われし者。死亡した執念の狂人は外れる）。チキンの逆転は determineWinners がこの結果をもう一度作り直す（chickenForce では通らない）
    const jesterIds = game.chickenForce ? [] : ONW.vote.jesterMadmanIds(game);
    if (hit(7, jesterIds.length)) {
      game.jesterMadmanWin = jesterIds.slice();
      const tenJ = ONW.vote.tenaciousLostIds(game);
      game.tenaciousCut = tenJ.slice();
      const cwJ = game.cursedWolfIds || [], deadWolvesJ = ONW.vote.wolfJudgeIds(game).filter((id) => dead.has(id));
      const winJ = ids.filter((id) => (cwJ.includes(id) ? ONW.TEAM.WOLF : ONW.hotaru && ONW.hotaru.teamOf ? ONW.hotaru.teamOf(game, id) : ONW.magicalGirl ? ONW.magicalGirl.teamOf(game, id) : ONW.roles.getInfo(role(id)).team) === ONW.TEAM.WOLF && !tenJ.includes(id));
      if (ONW.multiPersona) ONW.multiPersona.teamWinners(game, ONW.TEAM.WOLF).forEach((id) => { if (!winJ.includes(id) && !tenJ.includes(id)) winJ.push(id); });   // 多重人格: 狂人人格なら人狼陣営の勝者（人狼陣営の基本勝敗と同じ顔ぶれ）
      return set("人狼陣営勝利", ["人狼陣営"], winJ,
        `道化の狂人 ${nm(jesterIds)} が追放または道連れで死亡したため、人狼陣営の勝利です。${deadWolvesJ.length ? `（死亡した人狼: ${nm(deadWolvesJ)}）` : ""}`, [ONW.TEAM.WOLF]);
    }
    // 3.8 王国滅亡（本家 buildQueenOverrideResult。判定が特殊なので勝利優先度の表には載せない。勝てる例外のメモは docs/victory-priority.md「王国滅亡の判定メモ」）: 女王が追放・道連れ（または昼中に死亡）したとき。神の祝福・恋人勝利・てるてる系・神降臨・処刑人より後ろ、基本勝敗より前
    //   ・女王と人狼判定の者が一緒に倒れた → 勝者なし / 人狼判定の者が倒れていない → 人狼陣営の勝利 / 人狼陣営がいない → 勝者なし
    //   ・生存したチキンがいれば、determineWinners が村人陣営の逆転勝利に作り直す（このときは chickenForce で、ここは通らない）
    const villageSideQueen = (id) => !ONW.isLover(game, id) && !(ONW.shuffler && ONW.shuffler.tagged && ONW.shuffler.tagged(game, id)) && !(ONW.reverse && ONW.reverse.is && ONW.reverse.is(game, id)) && !(ONW.copylist && ONW.copylist.is && ONW.copylist.is(game, id));   // 恋人・シャッフラー・反転・コピリストの陣営の女王が倒れても王国滅亡は起きるが、それだけでは村人陣営の敗北にならない（優先度の表の恋人 ＞ シャッフラーなどの陣営判定に任せる。反転・コピリストは未実装）
    const hasQueenCard = (id) => ONW.chemical ? ONW.chemical.hasRole(game, id, R.QUEEN) : role(id) === R.QUEEN;
    const queenLeft = ids.some((id) => hasQueenCard(id) && !dead.has(id));   // 女王がまだ生き残っているときは「倒れた女王」はいない（最後の女王が倒れたときだけ王国滅亡の勝敗）
    const fallenQueens = queenLeft ? [] : ids.filter((id) => hasQueenCard(id) && dead.has(id) && !(game.crownShield || {})[id] && villageSideQueen(id));   // 姫君が継承した女王（昼中・結果発表）は「倒れた女王」に数えない
    if (hit(12, !game.chickenForce && fallenQueens.length)) {
      const wq = ONW.vote.wolfJudgeIds(game), wqDead = wq.filter((id) => dead.has(id));
      if (wqDead.length) return set("勝者なし", [], [], `女王 ${nm(fallenQueens)} と人狼判定の者 ${nm(wqDead)} が同時に倒れました。村人陣営は勝利条件を失い、人狼陣営も勝てないため勝者なしです。`, []);
      const tenQ = ONW.vote.tenaciousLostIds(game);   // 執念の狂人: 死亡していたら人狼陣営の勝利でも勝てない（封印されていれば勝てる）
      game.tenaciousCut = tenQ.slice();
      const wolfTeam = ids.filter((id) => (ONW.hotaru && ONW.hotaru.teamOf ? ONW.hotaru.teamOf(game, id) : ONW.magicalGirl ? ONW.magicalGirl.teamOf(game, id) : ONW.roles.getInfo(role(id)).team) === ONW.TEAM.WOLF || (game.cursedWolfIds || []).includes(id)).filter((id) => !tenQ.includes(id));
      if (ONW.multiPersona) ONW.multiPersona.teamWinners(game, ONW.TEAM.WOLF).forEach((id) => { if (!wolfTeam.includes(id)) wolfTeam.push(id); });   // 多重人格: 狂人人格なら人狼陣営の勝者
      if (wolfTeam.length) return set("人狼陣営勝利", ["人狼陣営"], wolfTeam, `女王 ${nm(fallenQueens)} が倒れ、人狼判定の者は倒れていないため人狼陣営の勝利です。（村人陣営は勝利条件を失いました）`, [ONW.TEAM.WOLF]);
      return set("勝者なし", [], [], `女王 ${nm(fallenQueens)} が倒れ、村人陣営も人狼陣営も勝利条件を満たしませんでした。`, []);
    }
    // 4. 基本勝敗（マイクラ版準拠）
    //  ・「人狼判定」= 最終盤面の本物の人狼 + 昇格した狂人
    //  ・人狼判定の者が1人でも死亡している（死因は問わない） → 村人陣営の勝ち / 1人も死亡していない → 人狼陣営の勝ち
    //  ・人狼判定の者が最終盤面に1人もいない → 村人陣営の勝ち
    const wolves = ONW.vote.wolfJudgeIds(game);
    // 人狼判定の者が1人でも死んでいれば、死因（追放・道連れ・無理心中・暗殺・昼中の死亡・今後追加される死因すべて）を問わず、
    // 人狼陣営の勝利条件は消えて村人陣営の勝利条件を満たす。死因ごとの判定は書かない（dead に入っていれば自動で対象になる）
    const deadWolves = wolves.filter((id) => dead.has(id));
    let side = (game.chickenForce || wolves.length === 0 || deadWolves.length > 0) ? ONW.TEAM.VILLAGE : ONW.TEAM.WOLF;
    if (game.chickenForce === "wolf") side = ONW.TEAM.WOLF;   // 模倣チキンの逆転（人狼陣営が負ける結果を人狼陣営の勝ちに作り直す）
    // アサシンがマーリンを当てたら、村人陣営の勝ちは人狼陣営の逆転勝利になる
    const assHits = (game.assassinResult || []).filter((a) => a.hit);
    const reversed = !game.chickenForce && side === ONW.TEAM.VILLAGE && assHits.length > 0;
    if (reversed) side = ONW.TEAM.WOLF;
    const fake = !!game.fakeWolfWhenNoWolf;
    let detail;
    if (wolves.length === 0) detail = fake ? "最終盤面に本物の人狼も人狼判定の狂人もいませんでした。" : "最終盤面に本物の人狼がいませんでした。";
    else if (deadWolves.length) detail = `死亡した${fake ? "人狼判定" : "人狼"}: ${nm(deadWolves)}`;
    else detail = fake ? "人狼判定の者が誰も死亡しませんでした。" : "本物の人狼が誰も死亡しませんでした。";
    if (reversed) detail = `アサシン ${nm(assHits.map((a) => a.by))} が マーリン ${nm(assHits.map((a) => a.target))} を暗殺しました。人狼陣営の逆転勝利です。（${detail}）`;
    const cw = game.cursedWolfIds || [];   // 吊られた呪われし者は人狼陣営の側に入る（村人陣営の勝利には入らない）
    const tenB = side === ONW.TEAM.WOLF ? ONW.vote.tenaciousLostIds(game) : [];   // 執念の狂人: 人狼陣営が勝つ結果（アサシンの逆転・模倣チキンの逆転も含む）でも、死亡していたら勝者から外れる（封印されていれば外れない）
    game.tenaciousCut = tenB.slice();
    const win = ids.filter((id) => (cw.includes(id) ? ONW.TEAM.WOLF : ONW.hotaru && ONW.hotaru.teamOf ? ONW.hotaru.teamOf(game, id) : ONW.magicalGirl ? ONW.magicalGirl.teamOf(game, id) : ONW.roles.getInfo(role(id)).team) === side && !tenB.includes(id));
    if (ONW.multiPersona) ONW.multiPersona.teamWinners(game, side).forEach((id) => { if (!win.includes(id) && !tenB.includes(id)) win.push(id); });   // 多重人格: 投票開始時点の人格の陣営が勝利条件（マイクラ版 addVillageTeamWinners / addWolfTeamWinners）
    if (cw.length) detail += `（呪われし者 ${nm(cw)} は吊られて人狼陣営になりました）`;
    return set(side === ONW.TEAM.VILLAGE ? "村人陣営勝利" : "人狼陣営勝利", [side === ONW.TEAM.VILLAGE ? "村人陣営" : "人狼陣営"], win, detail, [side]);
  };

  /** 勝敗の判定（シャッフラーの乗っ取り勝利つき）: まず通常どおり判定し、シャッフラーの組が成立していたら（失敗条件を除いた対象が勝者に入っているとき）、勝者をシャッフラーと対象だけにして判定し直す。
   *  神の祝福・チキンの逆転（chickenForce）・恋人が絡む組では乗っ取らない（ONW.shuffler.takeover）。 */
  /** 勝利の乗っ取り演出用の「いまの結果」の控え（docs/win-ladder.md）。ids = 最終の勝者 / base = 陣営の勝者として決まっていた人（ids のうち base にいない人が追加勝利） */
  const snapResult = (game, kind) => ({ kind, n: kind === "branch" ? game.ladderHit : 0, title: game.winTitle, teams: [...(game.winTeams || [])], keys: [...(game.winners || [])], ids: [...(game.winnerIds || [])], base: [...(game.winBaseIds || [])], detail: game.winDetail || "" });
  /** 成立する勝利を、優先度の低い順に並べる: 今の結果（最優先）から、成立した分岐を1つずつ飛ばして再判定していく（飛ばした分岐が無くなったら基本勝敗）。終わったら game を元の状態に戻す */
  const baseLadder = (game) => {
    const out = [snapResult(game, game.ladderHit ? "branch" : "base")];
    if (!game.ladderHit) return out;
    const saved = { ...game }, blocked = new Set();
    let h = game.ladderHit;
    for (let n = 0; h && n < 24; n++) {
      blocked.add(h); game.ladderBlock = blocked;
      ONW.vote.determineWinnersCoreBase(game);
      out.push(snapResult(game, game.ladderHit ? "branch" : "base")); h = game.ladderHit;
    }
    Object.keys(game).forEach((k) => { if (!(k in saved)) delete game[k]; });
    Object.assign(game, saved); game.ladderBlock = null;
    return out.reverse();
  };
  const START_FROM = new Set([1, 2, 4, 5, 8, 9, 13]);   // hit の番号: 1 神の祝福 / 13 静観者 / 2 名探偵 / 4 魔界公爵 / 5 賞金稼ぎ / 8 てるてる系（一目惚れしてるてる・処刑人と同時を含む） / 9 処刑人
  vote.determineWinnersCore = function determineWinnersCore(game) {
    game.shufflerTake = null; game.shufflerBan = []; game.foxTake = null; game.lawyerTake = null; game.tanukiTake = null; game.wagererTake = null; game.ladderBlock = null;
    if (ONW.multiPersona) { ONW.multiPersona.syncAll(game); ONW.multiPersona.snapshotFinal(game); }   // 多重人格: 投票開始時点の人格で勝敗を判定する（マイクラ版 snapshotMultiPersonaFinalStates。乞食・魔法使いの投票時交換にも追随してから控える）
    ONW.vote.determineWinnersCoreBase(game);
    const lad = game.chickenForce || game.abandoned ? null : baseLadder(game);   // [基本勝敗 → … → 今の結果]（チキンの再判定・廃村では作らない）
    const step = (kind) => { if (lad) lad.push(snapResult(game, kind)); };
    // 妖狐（マイクラ版 applyFoxOverride）: 村人陣営か人狼陣営が勝つ結果のとき、妖狐が全員生き残っていれば勝利を乗っ取る。
    // 弁護士（勝利優先度: 神 ＞ 弁護士(単独勝利時) ＞ 妖狐）: 通常の結果（村人陣営 / 人狼陣営 / 妖狐陣営の勝ちだけ）に依頼人が勝者にいる、生存した弁護士がいれば単独勝利。妖狐より上なので、どちらも成立するときは弁護士が最後に乗っ取る
    // （条件は、どちらも「乗っ取られる前の通常の結果」で見る。梯子: 基本勝敗 → 妖狐 → 弁護士）。シャッフラーより先に判定する。チキンの逆転の再判定（chickenForce）では乗っ取らない
    if (!game.chickenForce) {
      const tk2raw = ONW.yokaiTanuki && ONW.yokaiTanuki.takeover ? ONW.yokaiTanuki.takeover(game) : null;   // 妖狸（マイクラ版 applyYokaiTanukiOverride）: 人狼陣営の勝利に紛れ、生存していた妖狸が単独勝利。妖狐より先に判定する（マイクラ版 finalizeResultWithChicken の順: 妖狸 → 妖狐）
      const tk2 = tk2raw ? { ...tk2raw, ids: tk2raw.ids.filter((id) => !(ONW.copylist && ONW.copylist.is(game, id))) } : null;   // コピリストがコピーした妖狸は乗っ取りの起点にならない（マイクラ版 isCopyistCopiedHolder）
      if (tk2 && tk2.ids.length) { game.tanukiTake = { ids: tk2.ids, from: game.winTitle }; ONW.vote.determineWinnersCoreBase(game); step("tanuki"); }
      const fx = ONW.fox && ONW.fox.takeover && game.winTitle !== "神降臨" && ((game.winTeams || []).includes("村人陣営") || (game.winTeams || []).includes("人狼陣営")) ? ONW.fox.takeover(game).filter((id) => !(ONW.copylist && ONW.copylist.is(game, id))) : [];   // コピリストがコピーした妖狐は乗っ取りの起点にならない   // 神降臨（神官が死亡していて村人陣営も追加勝利するとき winTeams に村人陣営が入る）は妖狐の乗っ取り対象外（神 ＞ 妖狐）
      const lwraw = ONW.lawyer && ONW.lawyer.takeover ? ONW.lawyer.takeover(game) : null;
      const lw = lwraw ? { ...lwraw, ids: lwraw.ids.filter((id) => !(ONW.copylist && ONW.copylist.is(game, id))) } : null;   // コピリストがコピーした弁護士は乗っ取りの起点にならない
      if (fx.length) { game.foxTake = { ids: fx, from: game.winTitle }; ONW.vote.determineWinnersCoreBase(game); step("fox"); }
      if (lw && lw.ids.length) { const from = game.winTitle; game.foxTake = null; game.tanukiTake = null; game.lawyerTake = { ids: lw.ids, from }; ONW.vote.determineWinnersCoreBase(game); step("lawyer"); }
    }
    if (ONW.shuffler && ONW.shuffler.takeover && !game.chickenForce && !(game.winTeams || []).includes("神の祝福")) {
      const tk = ONW.shuffler.takeover(game);
      if (tk) { game.shufflerBase = game.winTitle; game.shufflerTake = tk; ONW.vote.determineWinnersCoreBase(game); step("shuffler"); game.shufflerTake = null; }
    }
    if (ONW.wagerer && ONW.wagerer.takeover && !game.chickenForce && !game.abandoned) {   // 勝負師: 単独第三陣営の勝利を当てた勝負師が勝利を乗っ取る（シャッフラーより上。マイクラ版 applyWagererOutcome はシャッフラー系の処理よりあとに適用される）
      const wkraw = ONW.wagerer.takeover(game);
      const wk = wkraw ? { ...wkraw, ids: wkraw.ids.filter((id) => !(ONW.copylist && ONW.copylist.is(game, id))) } : null;   // コピリストがコピーした勝負師は乗っ取りの起点にならない
      if (wk && wk.ids.length) { game.wagererBase = game.winTitle; game.wagererTake = wk; ONW.vote.determineWinnersCoreBase(game); step("wagerer"); game.wagererTake = null; }
    }
    game.foxTake = null; game.lawyerTake = null; game.tanukiTake = null; game.wagererTake = null;
    if (ONW.hayatochiri && !game.abandoned) { if (ONW.hayatochiri.apply(game)) step("hayatochiri"); }   // 早とちり: 勘違いで村人陣営/人狼陣営の勝敗をひっくり返す（マイクラ版 finalizeResultWithChicken の順序: 勝負師 → 早とちり → 追加勝利）。乗っ取りが確定した結果・素の陣営勝敗でないタイトルには割り込まない（apply 内で判定）。チキンの逆転の再判定（chickenForce）でも走り、マイクラ版どおり逆転後の結果に適用される
    // 「そこからスタート」の勝利（docs/win-ladder.md）: 陣営の勝敗が出る前から勝ちが決まっている単独勝利（神の祝福・名探偵・魔界公爵・賞金稼ぎ・てるてる系・処刑人）は、基本勝敗（村人/人狼）や、それより下の勝利を見せず、その勝利から貼り始める。複数あるときは、一番優先度の高い勝利から貼り始める（その下の「そこからスタート」の勝利は貼らない）。そこから上の乗っ取り（妖狐・弁護士・シャッフラー）は、これまでどおり貼る。アサシンの暗殺成功は、基本勝敗が最初から人狼陣営勝利なので、そのまま人狼陣営から始まる
    // 王国滅亡（分岐12）: 女王が倒れた時点で村人陣営は負けているので、村人陣営（基本勝敗）は貼らない。人狼判定の者が倒れていなければ人狼陣営勝利から。女王と人狼判定の者が一緒に倒れた（勝者なし）ときは、その上に成立している勝利があればそこから、なければ貼らない（1段）
    if (lad && lad.length > 1) { const q = lad.findIndex((x) => x.kind === "branch" && x.n === 12); if (q >= 0) { lad.splice(0, q); if (lad[0].title === "勝者なし" && lad[1] && lad[1].kind === "branch") lad.splice(0, 1); } }
    // 道化の狂人（分岐7）の逆転勝利: 村人陣営（基本勝敗）は貼らず、人狼陣営勝利から始める（アサシンと同じ）。その上の乗っ取り・単独勝利は、これまでどおり続けて貼る
    if (lad && lad.length > 1) { const jq = lad.findIndex((x) => x.kind === "branch" && x.n === 7); if (jq > 0) lad.splice(0, jq); }
    if (lad && lad.length > 1) { let s0 = -1; lad.forEach((x, i) => { if (x.kind === "branch" && START_FROM.has(x.n)) s0 = i; }); if (s0 > 0) lad.splice(0, s0); const gb = lad.findIndex((x) => x.kind === "branch" && x.n === 1); if (gb > 0) lad.splice(0, gb); }   // 神の祝福は、下に「そこからスタート」の勝利（処刑人・賞金稼ぎなど）があっても、神の祝福だけから始める
    if (!game.chickenForce) game.winLadder = lad ? lad.filter((x, i) => !i || x.title !== lad[i - 1].title || x.ids.join() !== lad[i - 1].ids.join()) : null;   // 同じ結果の連続は1つに
    return game.winners;
  };

  /** 追加勝利の経路判定（作者指示 2026-12-09。docs/extra-win-fx.md / docs/stats.md）:
   *  勝者 id が「どの経路で勝ったか」を返す。対象外（通常の勝ち・敗北・廃村・愉快犯が変えた結果）は null。
   *   "rasetsu"  羅刹の愛する人として勝利（愛する人が死亡し、羅刹と一緒に勝った。陣営の勝者ではないとき）
   *   "love"     一目惚れしてるてるの無理心中に巻き込まれて死亡し、てるてる系と一緒に勝利
   *   "shuffled" シャッフラーで追加勝利の第三陣営役職に変化させられて追加勝利
   *   "reversed" 反転のおかげで新しく勝利（反転された人・反転者。reverser.apply の reversalAddIds）
   *   "lover"    恋人陣営勝利で、恋人として勝利
   *  複数に当てはまるときは上の順（特殊な身分・仕組みの順）に1つだけ返す。表示（displayTeams）と戦績（stats.js の xwin 印）の両方が使う */
  vote.extraWinRoute = function extraWinRoute(game, id) {
    try {
      if (!game || game.abandoned || game.pranksterFx) return null;
      const winIds = game.winnerIds || [], base = new Set(game.winBaseIds || []);
      if (!winIds.includes(id)) return null;
      const role = (game.currentRoles || {})[id];
      try {   // 羅刹の愛する人（愛する人の勝ちは、羅刹本人ではなく「愛する人」という身分で数える）
        if (!base.has(id) && ONW.nanoka && ONW.nanoka.extraWins && ONW.nanoka.extraWins(game, ONW.vote.deadSet(game)).rasetsuBeloved.includes(id)) return "rasetsu";
      } catch (e) { /* 形態の記録が無い盤面では判定しない */ }
      // 無理心中: 巻き込んだ一目惚れしてるてる本人も勝者に入っているときだけ「一緒に勝った」扱い（本人の陣営で勝っただけの巻き込まれは数えない）
      const by = (game.chainBy || {})[id];
      if ((game.chainKind || {})[id] === "love" && by && (game.currentRoles || {})[by] === ONW.ROLE.LOVE_TANNER && winIds.includes(by)) return "love";
      if (!base.has(id) && role && ONW.shuffler && ONW.shuffler.picks) {   // シャッフラーで変化させられて、最終盤面でも引いた役職（第三陣営）のまま追加勝利
        const inf = ONW.roles.getInfo(role);
        if (inf && inf.team === ONW.TEAM.THIRD && ONW.shuffler.picks(game).some((pk) => pk[2] && pk[1] === id && pk[2] === role)) return "shuffled";
      }
      if ((game.reversalAddIds || []).includes(id)) return "reversed";   // 反転で新しく勝った人（反転された人と反転者）
      if (ONW.cinderella && ONW.cinderella.state(game) && ONW.cinderella.state(game).success && ONW.cinderella.state(game).picker === id) return "shoe";   // ガラスの靴を返して勝利（靴を拾った側。シンデレラ本人は通常のシンデレラ戦績。作者指示 2026-12-25）
      if (game.winTitle === "恋人陣営勝利" && ONW.isLover && ONW.isLover(game, id)) return "lover";   // 恋人として勝った（恋人陣営勝利の組の2人）
      return null;
    } catch (e) { return null; }
  };

  /** 結果表示用の勝利陣営（game.winTeams を表示用に絞ったもの。結果シート・共有画像の「勝利陣営:」に使う。docs/extra-win-fx.md）:
   *  追加勝利の経路（extraWinRoute）でしか勝っていない役職名は、勝利陣営に載せない（作者指示 2026-12-09。シャッフラー変化分が ?v=211、反転・無理心中・羅刹の愛する人・恋人への拡張が今回）。
   *  勝敗そのもの（winnerIds / winBaseIds / winTeams）・勝者欄・追加勝利の表示（res.extraWin）は変えない、あくまで表示だけの絞り込み。
   *  その役職名に紐づく勝者（持ち主＋経路で名前を担う人: 反転者←反転経路 / 羅刹←愛する人）に、経路なしで勝った人や陣営の勝者が1人でもいれば、従来どおり載せる */
  vote.displayTeams = function displayTeams(game) {
    const teams = [...(game.winTeams || [])];
    try {
      if (!teams.length || game.abandoned || game.pranksterFx) return teams;
      const winIds = game.winnerIds || [], base = new Set(game.winBaseIds || []);
      if (!winIds.length) return teams;
      const routeCache = {};
      const routeOf = (id) => (id in routeCache ? routeCache[id] : (routeCache[id] = vote.extraWinRoute(game, id)));
      if (!winIds.some((id) => routeOf(id))) return teams;
      return teams.filter((name) => {
        const rids = Object.keys(ONW.ROLE_INFO || {}).filter((r) => { const inf = ONW.roles.getInfo(r); return inf && inf.name === name && inf.team === ONW.TEAM.THIRD; });
        if (!rids.length) return true;   // 陣営名など、第三陣営の役職名でないものはそのまま載せる
        const carriers = new Set(winIds.filter((id) => rids.includes((game.currentRoles || {})[id])));   // その役職の持ち主の勝者
        if (name === "反転者") winIds.forEach((id) => { if (routeOf(id) === "reversed") carriers.add(id); });   // 反転経路の勝者は「反転者」の名前を担う
        if (name === "羅刹") winIds.forEach((id) => { if (routeOf(id) === "rasetsu") carriers.add(id); });   // 羅刹の愛する人は「羅刹」の名前を担う
        if (!carriers.size) return true;
        if ([...carriers].some((id) => base.has(id) && !routeOf(id))) return true;   // 陣営の勝者としてその名前で勝った人がいる
        return ![...carriers].every((id) => routeOf(id));   // 紐づく勝者全員が経路つきの勝ちなら載せない
      });
    } catch (e) { return teams; }
  };

  /**
   * 勝敗を判定する（チキン・鶏の狂人の逆転つき）。
   * まず通常どおり判定し、村人陣営が勝っていない（他陣営・第三陣営・恋人・神などが勝った）のに、
   * 最終盤面でチキンが生存（追放・道連れ・昼中の死亡をしていない / 恋人でない / 酔っていない）していれば、
   * 村人陣営の逆転勝利に作り直す。逆転前の結果は game.chickenReverse に残して、結果発表の演出で先に見せる。
   * 鶏の狂人（マイクラ版 applyChickenOverride）: 生存した鶏の狂人は、人狼陣営以外が勝つ結果を人狼陣営の
   * 逆転勝利に作り直す。チキンと鶏の狂人が両方とも生存している場合は、どちらが逆転させるかは生存数に
   * 応じた抽選で決まる（game.chickenRoosterReverseSide にキャッシュし、同じ試合では同じ側を使い続ける。
   * 選ばれた側がすでに勝っている結果では逆転しない）。
   */
  const determineWinnersInner = function determineWinners(game) {
    game.chickenForce = false; game.chickenReverse = null; game.balancerFx = null;
    ONW.vote.determineWinnersCore(game);
    game.balancerFx = ONW.balancer ? ONW.balancer.fx(game) : null;   // バランサーの天秤の演出データ（結果発表の stageResult.balancer 用）。チキンの逆転で勝敗が作り直される前の結果（winTitle / winTeams）で決める: 逆転前の「バランサー勝利」を先に見せてから覆すため
    const teams0 = game.winTeams || [];
    const dead = ONW.vote.deadSet(game);   // 死亡判定は deadSet に一本化（チキンも、どの死因で死んでも生存扱いにならない）
    const alive = (id) => !dead.has(id) && !ONW.isLover(game, id) && !ONW.hiddenDrunk(game, id);
    const ids = game.players.map((p) => p.id);
    const nm = (list) => list.map((id) => (ONW.utils.playerById(game, id) || {}).name).join("、");
    // 本物のチキン: 村人陣営以外が勝つ結果を村人陣営の勝ちに逆転（人狼陣営の勝ちも逆転する）
    const chickens = teams0.includes("村人陣営") ? [] : ids.filter((id) => game.currentRoles[id] === ONW.ROLE.CHICKEN && alive(id));
    // 模倣チキン（Web版独自）: 模倣の人狼が模倣したチキンが生存していて、人狼陣営が勝たない結果（村人陣営・第三陣営などの勝ち・勝者なし）を人狼陣営の勝ちに逆転。勝者なし（女王と人狼判定の者が同時に倒れた等）も、本物のチキンと同じく逆転する。
    //   本物のチキンも逆転できるときは本物が優先（模倣チキンは動かない）。ONW.mimic.flags.mimicChickenReversesWolfLoss で切替
    const M = ONW.mimic;
    const mimicChickens = (chickens.length || teams0.includes("人狼陣営") || !(M && M.flags.mimicChickenReversesWolfLoss)) ? []
      : ids.filter((id) => game.currentRoles[id] === ONW.ROLE.MIMIC_WOLF && E(game, id) === ONW.ROLE.CHICKEN && alive(id));
    // 鶏の狂人: 人狼陣営以外が勝つ結果を人狼陣営の勝ちに逆転（本物の鶏＋鶏を模倣した模倣の人狼。rooster_madman.js の survivors がマイクラ版の数え方）
    const roosters = ONW.roosterMadman ? ONW.roosterMadman.survivors(game, alive, teams0) : [];
    // 抽選用に、村人陣営が勝っている結果でも本物のチキンの生存を数える（マイクラ版 survivingChickenIds は結果を問わず数える。上の chickens は「村人勝利では空」という従来の形なので別に数える）
    const chickensAll = ids.filter((id) => game.currentRoles[id] === ONW.ROLE.CHICKEN && alive(id));
    // 人狼側に逆転させる人: 本物のチキンが動けるときは模倣チキンは動かない（従来どおり）。鶏の狂人はいつでも人狼側の候補
    const wolfList = chickens.length ? roosters : [...mimicChickens, ...roosters];
    if (!chickens.length && !wolfList.length) return game.winners;
    // チキンと鶏の狂人が両方とも生存: どちらが逆転させるかは生存数に応じた抽選（マイクラ版 chickenRoosterReverseSide）
    let toWolf;
    if (chickensAll.length && roosters.length) {
      if (game.chickenRoosterReverseSide !== "village" && game.chickenRoosterReverseSide !== "wolf") {
        const total = chickensAll.length + roosters.length;
        game.chickenRoosterReverseSide = Math.random() < chickensAll.length / total ? "village" : "wolf";
      }
      toWolf = game.chickenRoosterReverseSide === "wolf";
    } else toWolf = !chickens.length;
    // 選ばれた側がすでに勝っている結果は逆転しない（マイクラ版の trigger 判定）
    if (toWolf && teams0.includes("人狼陣営")) return game.winners;
    if (!toWolf && teams0.includes("村人陣営")) return game.winners;
    const list = toWolf ? wolfList : chickens;
    const from = { title: game.winTitle, teams: [...teams0] };
    game.chickenForce = toWolf ? "wolf" : true;
    ONW.vote.determineWinnersCore(game);
    game.chickenForce = false;
    game.godMode = null; game.godIds = []; game.godBlown = []; game.priestMode = null; game.priestIds = []; game.madPriestIds = [];   // 逆転後は神の演出は出さない
    const roosterIds = list.filter((id) => ONW.roosterMadman && ONW.roosterMadman.isRooster(game, id));
    game.chickenReverse = { fromTitle: from.title, fromTeams: from.teams, ids: list, names: list.map((id) => (ONW.utils.playerById(game, id) || {}).name), toWolf, roosterIds };
    if (!toWolf) game.winDetail = `生存したチキン ${nm(list)} が村人陣営以外の勝利を逆転させました。（逆転前: ${from.title}）`;
    else if (!roosterIds.length) game.winDetail = `生存した模倣チキン ${nm(list)} が人狼陣営の敗北を逆転させました。（逆転前: ${from.title}）`;
    else if (roosterIds.length === list.length) game.winDetail = `生存した鶏の狂人 ${nm(list)} が人狼陣営以外の勝利を逆転させました。（逆転前: ${from.title}）`;
    else game.winDetail = `生存した鶏の狂人 ${nm(roosterIds)} と模倣チキン ${nm(list.filter((id) => !roosterIds.includes(id)))} が人狼陣営以外の勝利を逆転させました。（逆転前: ${from.title}）`;
    return game.winners;
  };

  /**
   * 愉快犯（マイクラ版 vote.js の applyPranksterOutcomeToResult）: 通常の結果（追加勝利・チキンの逆転まで）が決まったあとに、愉快犯の条件で勝者を作り直す。
   *  勝利優先度の表には載せない（結果の上書きのため。docs/victory-priority.md「愉快犯の判定メモ」）。
   *  ・適用される愉快犯: 最終盤面で愉快犯のカードを持ち、対象を選んでいる人の中から1人をランダムに選ぶ（愉快犯が2人以上でも1人の条件を全員で共有）。
   *  ・成功: 「選んだ人が敗北したら」系は対象が勝者にいなければ成功 / 「勝利したら」系は対象が勝者にいれば成功。対象が別の愉快犯のときは、敗北系は必ず成功・勝利系は必ず失敗。
   *  ・成功すると条件どおりに勝者を作り直す。失敗すると、適用された愉快犯だけ勝者から外す。
   *  ・勝てない扱いの人（勝てなかった恋人・シャッフラーの失敗・撃たれた人・王国滅亡で倒れた人）は、全員勝利系・単独勝利・追加勝利でも勝者に入れない。
   *  ・愉快犯で村人陣営の勝者（恋人でない人）が減ったときだけ、生存したチキン・鶏の狂人がもう一度逆転する（マイクラ版 applyLateChickenSoloOverride。愉快犯は再適用しない）。 */
  vote.applyPrankster = function applyPrankster(game) {
    game.pranksterResult = null; game.pranksterFx = null;
    const P = ONW.prankster;
    if (!P || game.abandoned) { game.pranksterAppliedId = null; return; }
    const R = ONW.ROLE, T = ONW.TEAM, ids = game.players.map((p) => p.id);
    const cand = P.picks(game);
    if (!cand.length) { game.pranksterAppliedId = null; return; }
    let hid = game.pranksterAppliedId;
    if (!cand.some(([h]) => h === hid)) hid = ONW.utils.randomChoice(cand.map(([h]) => h));
    game.pranksterAppliedId = hid;
    const rec = cand.find(([h]) => h === hid)[1];
    const nm = (id) => (ONW.utils.playerById(game, id) || {}).name || "?";
    const dead = ONW.vote.deadSet(game);
    const loverWin = new Set(ONW.loverPairs(game).filter(([a, b]) => !dead.has(a) && !dead.has(b)).flat());
    const shot = [...(ONW.sheriff && ONW.sheriff.lostIds ? ONW.sheriff.lostIds(game) : []), ...(ONW.vanity && ONW.vanity.lostIds ? ONW.vanity.lostIds(game) : [])];   // ヴァニティ分は常に空（マイクラ版: ヴァニティに撃たれた人は勝利条件を失わない。2026-12-07 作者報告で修正）
    const noWin = new Set(ids.filter((id) => (ONW.isLover(game, id) && !loverWin.has(id) && game.currentRoles[id] !== R.WINNER) || (game.shufflerBan || []).includes(id) || (game.negiNoWinIds || []).includes(id) || (shot.includes(id) && game.currentRoles[id] !== R.MARTYR && !(game.currentRoles[id] === R.AGENT && ONW.agent && ONW.agent.commandOf(game, id) === "die")) || (game.kingdomIds || []).includes(id) || (game.queenFallen || []).includes(id) || (game.deadKind || {})[id] === "queen"));
    const before = new Set(game.winnerIds || []);
    const pIds = ids.filter((id) => game.currentRoles[id] === R.PRANKSTER);
    const targetIsPrankster = rec.t !== hid && game.currentRoles[rec.t] === R.PRANKSTER;
    const targetWon = before.has(rec.t);
    const success = rec.o.startsWith("target_lose_") ? (targetIsPrankster ? true : !targetWon) : rec.o.startsWith("target_win_") ? (targetIsPrankster ? false : targetWon) : false;
    let w = new Set(before), teams = [...(game.winTeams || [])], keys = [...(game.winners || [])];
    const chickenPre = !!game.chickenReverse;   // 愉快犯の前に（determineWinners で）もうチキンが逆転していたか
    const fxFrom = { title: game.winTitle, teams: [...teams] };   // 愉快犯が影響する前の勝敗（演出で先に見せる）
    const ok = (id) => !noWin.has(id);
    let detail = null;
    if (success) {
      const kind = rec.o.replace(/^target_(lose|win)_/, "");
      if (kind === "bonus") { pIds.filter(ok).forEach((id) => w.add(id)); const had = teams.includes("愉快犯"); if (!had) teams.push("愉快犯"); if (!keys.includes(T.THIRD)) keys.push(T.THIRD); if (!had && /勝利$/.test(game.winTitle || "") && game.winTitle !== "全員勝利") game.winTitle = game.winTitle.replace(/勝利$/, "＆愉快犯勝利"); }   // 追加勝利: 勝利タイトルも「村人陣営＆愉快犯勝利」にする（演出の字幕のあとに元のタイトルへ戻って見えないように）
      else if (kind === "solo") { w = new Set(pIds.filter(ok)); teams = ["愉快犯"]; keys = [T.THIRD]; game.winTitle = "愉快犯勝利"; detail = "愉快犯の条件が成立したため単独勝利しました。"; }
      else if (kind === "all_lose") { w = new Set(); teams = []; keys = []; game.winTitle = "勝者なし"; detail = "愉快犯の条件が成立したため全員敗北になりました。"; }
      else if (kind === "all_win") { w = new Set(ids.filter(ok)); teams = ["全員"]; keys = [T.VILLAGE, T.WOLF, T.THIRD]; game.winTitle = "全員勝利"; detail = "愉快犯の条件が成立したため全員勝利になりました。"; }
      else if (kind === "only_target") { w = new Set([rec.t]); teams = [nm(rec.t)]; keys = [T.THIRD]; game.winTitle = `${nm(rec.t)}勝利`; detail = `愉快犯の条件が成立したため${nm(rec.t)}のみ勝利になりました。`; }
      else if (kind === "others_win") { w = new Set(ids.filter((id) => id !== rec.t && ok(id))); teams = [`${nm(rec.t)}以外`]; keys = [T.VILLAGE, T.WOLF, T.THIRD]; game.winTitle = `${nm(rec.t)}以外全員勝利`; detail = `愉快犯の条件が成立したため${nm(rec.t)}以外全員勝利になりました。`; }
      else if (kind === "everyone_but_prankster") { w = new Set(ids.filter((id) => !pIds.includes(id) && ok(id))); teams = ["愉快犯以外"]; keys = [T.VILLAGE, T.WOLF, T.THIRD]; game.winTitle = "愉快犯以外全員勝利"; detail = "愉快犯の条件が成立したため愉快犯以外全員勝利になりました。"; }
      game.winDetail = `${game.winDetail || ""}${game.winDetail ? "\n" : ""}${detail ? detail + " " : ""}愉快犯が影響を及ぼしました。`;
    } else w.delete(hid);
    game.winnerIds = [...w]; game.winTeams = teams; game.winners = keys;
    if (success) game.pranksterFx = { kind: rec.o.replace(/^target_(lose|win)_/, ""), targetId: rec.t, target: nm(rec.t), fromTitle: fxFrom.title, fromTeams: fxFrom.teams, toTitle: game.winTitle, toTeams: [...teams] };   // 成立したときだけ（失敗は勝者から外れるだけ）
    // 愉快犯で村人陣営の勝者（恋人でない人）が減ったときだけ、生存したチキン・鶏の狂人がもう一度逆転する（愉快犯は再適用しない。マイクラ版 applyLateChickenSoloOverride = applyChickenOverride の再適用で、鶏の狂人も対象。両方いれば生存数に応じた抽選で、determineWinners と同じキャッシュを使う）
    const villageLost = success && ids.some((id) => !ONW.isLover(game, id) && ONW.roles.getInfo(game.currentRoles[id]).team === T.VILLAGE && ok(id) && before.has(id) && !w.has(id));
    const chickens = villageLost ? ids.filter((id) => game.currentRoles[id] === R.CHICKEN && !dead.has(id) && !ONW.isLover(game, id) && !ONW.hiddenDrunk(game, id)) : [];
    const roosters = villageLost && ONW.roosterMadman ? ONW.roosterMadman.survivors(game, (id) => !dead.has(id) && !ONW.isLover(game, id) && !ONW.hiddenDrunk(game, id), game.winTeams || []) : [];
    let saved = false;
    if (chickens.length || roosters.length) {
      let toWolf = false;
      if (chickens.length && roosters.length) {
        if (game.chickenRoosterReverseSide !== "village" && game.chickenRoosterReverseSide !== "wolf") {
          const total = chickens.length + roosters.length;
          game.chickenRoosterReverseSide = Math.random() < chickens.length / total ? "village" : "wolf";
        }
        toWolf = game.chickenRoosterReverseSide === "wolf";
      } else toWolf = !chickens.length;
      const blocked = toWolf ? (game.winTeams || []).includes("人狼陣営") : (game.winTeams || []).includes("村人陣営");   // 選ばれた側がすでに勝っている結果は逆転しない
      if (!blocked) {
        const list = toWolf ? roosters : chickens;
        const from = { title: game.winTitle, teams: [...teams] };
        game.chickenForce = toWolf ? "wolf" : true; ONW.vote.determineWinnersCore(game); game.chickenForce = false;
        game.godMode = null; game.godIds = []; game.godBlown = []; game.priestMode = null; game.priestIds = []; game.madPriestIds = [];
        game.chickenReverse = { fromTitle: from.title, fromTeams: from.teams, ids: list, names: list.map(nm), toWolf, roosterIds: list.filter((id) => ONW.roosterMadman && ONW.roosterMadman.isRooster(game, id)) };
        game.winDetail = toWolf
          ? `生存した鶏の狂人 ${list.map(nm).join("、")} が愉快犯の影響を逆転させました。（逆転前: ${from.title}）`
          : `生存したチキン ${list.map(nm).join("、")} が愉快犯の影響を逆転させました。（逆転前: ${from.title}）`;
        saved = true;
      }
    }
    // 模倣チキン（勝利優先度: チキン ＞ 模倣チキン ＞ 愉快犯）: 愉快犯の結果が人狼陣営の勝ちでなければ、生存した模倣チキンが人狼陣営の勝ちに逆転する（本物のチキンが逆転したときは、そちらが優先）
    if (!saved && success && ONW.mimic && ONW.mimic.flags.mimicChickenReversesWolfLoss && !(game.winTeams || []).includes("人狼陣営")) {
      const mc = ids.filter((id) => game.currentRoles[id] === R.MIMIC_WOLF && E(game, id) === R.CHICKEN && !dead.has(id) && !ONW.isLover(game, id) && !ONW.hiddenDrunk(game, id));
      if (mc.length) {
        const from = { title: game.winTitle, teams: [...(game.winTeams || [])] };
        game.chickenForce = "wolf"; ONW.vote.determineWinnersCore(game); game.chickenForce = false;
        game.godMode = null; game.godIds = []; game.godBlown = []; game.priestMode = null; game.priestIds = []; game.madPriestIds = [];
        game.chickenReverse = { fromTitle: from.title, fromTeams: from.teams, ids: mc, names: mc.map(nm), toWolf: true, roosterIds: [] };
        game.winDetail = `生存した模倣チキン ${mc.map(nm).join("、")} が愉快犯の影響を逆転させました。（逆転前: ${from.title}）`;
        saved = true;
      }
    }
    if (game.pranksterFx) game.pranksterFx.chickenFirst = chickenPre && !saved;   // 愉快犯の前にチキンが逆転していて、愉快犯のあとの逆転では上書きされなかった = 演出もチキンが先
    game.pranksterResult = { id: hid, name: nm(hid), targetId: rec.t, target: nm(rec.t), outcome: rec.o, label: P.LABELS[rec.o] || rec.o, success, chicken: saved };
  };

  /**
   * 道化の爆弾魔（マイクラ版 vote.js の applyJesterBomberResult）: 吊られた爆弾魔は追加勝利し、爆発した人（その爆弾魔に投票していた人）は勝者から外れる。
   *  勝利優先度の表には載せない（追加勝利＋「爆殺された人は勝利条件を失う」。docs/victory-priority.md「道化の爆弾魔の判定メモ」）。適用の順は マイクラ版 finalizeResultWithChicken と同じ: 通常の結果 → チキン → 愉快犯 → 道化の爆弾魔。
   *  ・爆弾魔: 勝てない扱いの人（勝てなかった恋人・シャッフラーの失敗・撃たれた人・王国滅亡で倒れた人）は追加勝利しない（愉快犯と同じ規則）。吊られた爆弾魔どうしは爆発しない（勝者として守られる）。
   *  ・爆発した人: 誰が勝者に入っていても外す（愉快犯の「全員勝利」のあとでも敗北）。
   *  結果は g.bomberResult = { bombers: [{ id, name, ids, names, killed, killedNames, win }] }（結果発表の役職情報 res.bomber・演出が使う）。爆弾魔が吊られていなければ null。 */
  vote.applyBomber = function applyBomber(game) {
    game.bomberResult = null;
    const B = ONW.bomber;
    if (!B || game.abandoned || !(game.bombs || []).length) return;
    const R = ONW.ROLE, T = ONW.TEAM, ids = game.players.map((p) => p.id);
    const nm = (id) => (ONW.utils.playerById(game, id) || {}).name || "?";
    const dead = ONW.vote.deadSet(game);
    const loverWin = new Set(ONW.loverPairs(game).filter(([a, b]) => !dead.has(a) && !dead.has(b)).flat());
    const shot = [...(ONW.sheriff && ONW.sheriff.lostIds ? ONW.sheriff.lostIds(game) : []), ...(ONW.vanity && ONW.vanity.lostIds ? ONW.vanity.lostIds(game) : [])];   // ヴァニティ分は常に空（マイクラ版: ヴァニティに撃たれた人は勝利条件を失わない。2026-12-07 作者報告で修正）
    const noWin = new Set(ids.filter((id) => (ONW.isLover(game, id) && !loverWin.has(id) && game.currentRoles[id] !== R.WINNER) || (game.shufflerBan || []).includes(id) || (game.negiNoWinIds || []).includes(id) || shot.includes(id) || (game.kingdomIds || []).includes(id) || (game.queenFallen || []).includes(id) || (game.deadKind || {})[id] === "queen"));
    const hanged = B.hangedIds(game), blown = B.explodedIds(game);
    const w = new Set(game.winnerIds || []);
    blown.forEach((id) => { if (game.currentRoles[id] !== R.MARTYR) w.delete(id); });   // 爆発した人は敗北（殉職者だけは爆殺されても勝利条件を失わない）
    const winBombers = hanged.filter((id) => !noWin.has(id));
    winBombers.forEach((id) => w.add(id));                                 // 吊られた爆弾魔は追加勝利
    const others = [...w].filter((id) => !hanged.includes(id));
    let teams = [...(game.winTeams || [])], keys = [...(game.winners || [])];
    if (winBombers.length) {
      const had = teams.includes("道化の爆弾魔");
      if (!had) teams.push("道化の爆弾魔");
      if (!keys.includes(T.THIRD)) keys.push(T.THIRD);
      if (!others.length) { teams = ["道化の爆弾魔"]; keys = [T.THIRD]; game.winTitle = "道化の爆弾魔勝利"; game.winBaseIds = winBombers.slice(); }   // 爆弾魔以外に勝者がいなくなった（全員爆発・もともと勝者なし）
      else if (!had && /勝利$/.test(game.winTitle || "") && game.winTitle !== "全員勝利") { game.winTitleStage = game.winTitleStage || game.winTitle; game.winTitle = game.winTitle.replace(/勝利$/, "＆道化の爆弾魔勝利"); }   // 追加勝利: 勝利タイトルも「村人陣営＆道化の爆弾魔勝利」にする（愉快犯の追加勝利と同じ）
    }
    const lines = hanged.map((b) => { const x = game.bombs.find((q) => q.bomber === b), lose = x.ids.filter((id) => game.currentRoles[id] !== R.MARTYR), keep = x.ids.filter((id) => game.currentRoles[id] === R.MARTYR); return `道化の爆弾魔 ${nm(b)} が吊られて自爆したため、${x.ids.length ? `${lose.length ? `${lose.map(nm).join("、")} が爆発して敗北しました。` : ""}${keep.length ? `殉職者 ${keep.map(nm).join("、")} は爆発しても勝利条件を失いません。` : ""}` : "爆発する人はいませんでした。"}`; });
    game.winDetail = `${game.winDetail || ""}${game.winDetail ? "\n" : ""}${lines.join("\n")}`;
    game.winnerIds = [...w]; game.winTeams = teams; game.winners = keys;
    game.bomberResult = { bombers: game.bombs.map((x) => ({ id: x.bomber, name: nm(x.bomber), ids: x.ids.slice(), names: x.ids.map(nm), loseNames: x.ids.filter((id) => game.currentRoles[id] !== R.MARTYR).map(nm), keepNames: x.ids.filter((id) => game.currentRoles[id] === R.MARTYR).map(nm), killed: x.killed.slice(), killedNames: x.killed.map(nm), subs: (x.subs || []).slice(), win: winBombers.includes(x.bomber) })) };
  };

  /** 勝敗を判定する（チキンの逆転つき）→ 愉快犯の条件 → 道化の爆弾魔（マイクラ版と同じ順） */
  vote.determineWinners = function determineWinners(game) {
    determineWinnersInner(game);
    ONW.vote.applyPrankster(game);
    ONW.vote.applyBomber(game);
    if (ONW.jesterGhost) ONW.jesterGhost.applyGrudgeLossFilter(game);   // 道化の怨霊の恨殺で死んだ人は勝者から外れる（マイクラ版 applyJesterGhostGrudgeKillLossFilter。殉職者・勝ち組・死霊・死ね指令の代行者・winnerForced は外れない）。ネクロマンサーの死霊化より前に置く: 死霊化された人は最終役職が死霊になるので、結果はマイクラ版（Wraith の除外で残る）と同じになる
    if (ONW.necromancer) ONW.necromancer.apply(game);   // ネクロマンサー（js/roles/village/necromancer.js）: 勝敗がすべて確定した最後に、敗北している死亡者を死霊化して勝者に加える（マイクラ版 applyNecromancerWraith / applyNecromancerComboWraith）
    if (game.priestMode === "block" && !game.abandoned && game.winTitle !== "神降臨") {   // 神官・狂った神官（docs/priest.md・docs/mad-priest.md）: 生存していて神降臨が無効になったことを結果の説明に残す
      const pn = (ids) => (ids || []).map((id) => (ONW.utils.playerById(game, id) || {}).name).join("、");
      const who = [...((game.priestIds || []).length ? [`神官 ${pn(game.priestIds)}`] : []), ...((game.madPriestIds || []).length ? [`狂った神官 ${pn(game.madPriestIds)}`] : [])].join("、");
      game.winDetail = `${game.winDetail ? game.winDetail + " " : ""}（神は追放されませんでしたが、${who} が生存しているため、神降臨は起きませんでした。）`;
    }
    return game.winners;
  };

  ONW.vote = vote;

})(window.ONW);
