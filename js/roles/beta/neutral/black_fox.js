/**
 * 黒狐（くろぎつね）: 第三陣営・妖狐陣営勝利のベータ役職（作者仕様。原案 2026-11-21）。
 *   ・占い結果は人狼（seerSees: "werewolf"）。呪殺されるのは気まぐれな占い師に占われたときだけ
 *     （通常の占い師・子狐の占いでは呪殺されない。判定は fox.js の curseRecorded が
 *     g.foxTrueSeen＝本当の役職が見える占いの記録だけを見る。呪殺されるときは狐狼と同じく
 *     黒狐の面でめくれる）。
 *   ・妖狐投票の対象になり、黒狐単体でも妖狐投票が発生する（作者訂正 2026-12-12。狐狼とは違い
 *     発生条件にも入る。対象判定は fox.js の isFoxLike に黒狐を足すことで foxvote.js の living に入り、
 *     発生条件 triggers への追加はキツネ狩り担当。公開判定 ONW.blackFox.isTarget も用意した）。
 *   ・昼能力「黒魔術」（1回。カルメンに囁かれた人は昼能力の共通作法で2回）:
 *     現世に生きている人狼判定（ONW.vote.wolfJudgeIds）がいるときだけ、生きている自分以外の
 *     1人を選んで使う。各20%で
 *       村人陣営の能力が発動／人狼陣営の能力が発動／対象が背徳者に変化／対象が死亡／失敗して自身が死亡。
 *     キツネ狩り（kitsune_hunter）に使うと必ず失敗して自身が死亡する。
 *     人狼判定が墓地にいる・上書きで消えた場合は使えなくなるだけで、暴走はしない。
 *   ・暴走: 人狼判定が1人でも死亡すると、生きている黒狐は黒魔術の暴走で死亡する
 *     （昼・妖狐投票中の死亡は dayDeath フック、投票の追放は elimination フックで追放集合に加える。
 *     黒魔術で人狼判定を殺した場合も暴走する。酔いが覚めていない黒狐は、覚めたとき／昼に
 *     黒狐になったときに daySober / dayCheck で暴走する）。
 *   ・能力プール（作者訂正 2026-12-12: 昼能力のみ）: 村人陣営の昼能力13役職／
 *     人狼陣営の昼能力4役職（DAY_POOL）。夜能力は入れない。対象を選ばない昼能力
 *     （ホクマー）と、死亡者しか選べない昼能力（霊媒師）は、指定した1人に発動できない
 *     ため入れない。2人選択の能力（交換者・狂った交換者・天秤・心理士）は
 *     「指定した対象＋ランダムな生存者1人」で発動する。
 *     発動は net.js の blackFoxDayAct が、黒狐の席を一時的にその役職にして
 *     既存の host 関数（hostSheriff 等）を呼ぶ。使えない役職は引き直す。
 *   ・背徳者化: 対象の最終役職を背徳者に書き換える（promoteRole）。鍵師にロックされた対象は
 *     変化できず不発になる。変化した背徳者は通常の背徳者として、妖狐が死ねば後追いし、
 *     妖狐陣営の乗っ取りでは一緒に勝つ。黒狐が死んでも背徳者は後追いしない（ご主人は妖狐だけ）。
 *   ・勝利: 子狐の前例に合わせ、妖狐が全員生き残っている乗っ取りでは生きている黒狐も一緒に勝ち、
 *     妖狐が死亡・不在でも黒狐が生きていれば妖狐陣営が乗っ取る（fox.js の takeover）。
 *     ただし人狼判定が死亡している盤面では暴走で死んでいるはずなので、乗っ取りの起点にはしない。
 *   ・変化候補（作者最終訂正 2026-12-12）: 銀色の影○（groups の transform:silver_shadow）・
 *     ペルソナ○／模倣×・闇の化身×・シャッフラー×・ラッキーブロック×。
 *   ・封印対象ではない（妖狐・狐憑き・背徳者・狐狼・子狐と同じく狐系には info.sealTarget を付けない）。
 *     封印されている黒狐は昼能力を使えない（seal.dayBlocked の共通判定）。
 *   ・酔っ払い: 酔っている間は黒魔術を使えず、暴走も覚めたときに起きる。
 *   ・墓荒らし・ドッペルゲンガー経由: 最終役職が黒狐の人が使える
 *     （コスプレは村人陣営のみ、模倣は村人・人狼陣営のみなので、どちらからも手にできない）。
 *   ・ハッキング: 黒狐と思い込んだ人の偽UIは silver_wolf.js の DAY 表への追加が要る（統合時）。
 *     本物の黒狐がハッキングされている間は本物の昼能力は開かない（dictopen の共通仕組み）。
 *   ・CPU: 使えるなら昼に1回、恋人の相方以外からランダムに選んで使う。COは第三陣営なので
 *     名乗らず他の村役職を騙る。使ったあと生きていれば「〇〇に黒魔術を使いました。」と言う。
 *   ・実績: 作者指定が無いので追加しない。
 * 状態: g.blackFoxLog = [{ by, target, outcome, role?, second?, hunter? }]（使った順。
 *       outcome: "village"|"wolf"|"fanatic"|"kill"|"fail"）
 *       g.blackFoxRunaway = [暴走で死亡する／した黒狐の席]（二重発動防止）
 * 演出: stageFlash "blackFoxFlash"（使った本人の画面だけ。対象が死亡する結果のときだけ使われた人の画面にも出る。
 *       net.js が blackfoxfx を受けて g.blackFoxFlash に入れる。他のプレイヤー・観戦者には送らない。
 *       エージェント代行のときはエージェントの画面だけ。暴走は本人の画面だけ）。
 *       黒狐のカードがめくれて黒い狐火が対象のカードの周りを回り、結果で色が変わる
 *       （村人能力=白〜金／人狼能力=赤／背徳者化=紫で吸い込まれる／対象死亡=黒いまま呑み込む／
 *       失敗=跳ね返って自身を包む。キツネ狩り相手は弾かれて跳ね返る。暴走は黒い炎が自身を包む）。
 */
(function (ONW) {
  const ID = "black_fox";
  const HUNTER = "kitsune_hunter";
  const nm = (g, id) => ((g.players || []).find((q) => q.id === id) || {}).name || "?";
  const rn = (r) => (ONW.ROLE_INFO[r] || {}).name || "?";
  const isDead = (g, id) => (g.deadIds || []).includes(id);
  const hasRole = (g, id, r) => ONW.chemical ? ONW.chemical.hasRole(g, id, r) : (g.currentRoles || {})[id] === r;

  /** 最終盤面で黒狐を持っている席（ケミカルはどちらかのカード） */
  const holders = (g) => (g.players || []).filter((p) => hasRole(g, p.id, ID)).map((p) => p.id);   // 黒狐のカードを持つ席だけ（模倣・開拓者の運命では黒狐にならない）
  /** 妖狐投票の対象か（fox.js の isFoxLike への組み込みと同義。foxvote.js の living が使う想定の公開判定） */
  const isTarget = (g, id) => hasRole(g, id, ID);
  /** 現世の人狼判定の席（最終盤面。墓地・上書きで消えた人は含まない） */
  const wolfJudges = (g) => (ONW.vote && ONW.vote.wolfJudgeIds ? ONW.vote.wolfJudgeIds(g) : []);
  const wolfAlive = (g) => wolfJudges(g).filter((id) => !isDead(g, id));

  const usedCount = (g, id) => (g.blackFoxLog || []).filter((e) => e.by === id).length;
  const used = (g, id) => usedCount(g, id) + (ONW.carmen && ONW.carmen.dayFails ? ONW.carmen.dayFails(g, id) : 0) >= (ONW.carmen ? ONW.carmen.dayUses(g, id) : 1);
  /** 黒魔術の対象にできる人（生きている自分以外） */
  const targets = (g, id) => { const list = (g.players || []).map((p) => p.id).filter((x) => x !== id && !isDead(g, x)); return ONW.proxyAgent ? ONW.proxyAgent.adjustTargets(g, id, list) : list; };
  /** 黒魔術を使えるか（最終役職が黒狐・酔いが覚めている・生きている・未使用・現世に生きている人狼判定がいる） */
  function canUse(g, id) {
    if (!g || g.allDeadSkip || g.dictator) return false;
    if (g.phase !== ONW.PHASE.ONLINE_DAY || g.dayStartId) return false;
    if (!g.currentRoles) return false;
    if (!hasRole(g, id, ID)) return false;
    if (ONW.seal && ONW.seal.dayBlocked(g, id)) return false;
    if (ONW.hiddenDrunk(g, id) || isDead(g, id) || used(g, id)) return false;
    if (!wolfAlive(g).length) return false;
    return targets(g, id).length > 0;
  }

  // ---- 能力プール（昼能力のみ。作者訂正 2026-12-12） ----
  const DAY_POOL = {
    village: ["sheriff", "dictator", "exchanger", "thief", "fairy", "icarus", "goranshin", "sense_seer", "libra", "counselor", "ren", "psychologist", "yomi"],
    wolf: ["mind_wolf", "rat_madman", "sheep_madman", "mad_exchanger"],
  };
  const DAY_MOD = { sheriff: "sheriff", dictator: "dictator", exchanger: "exchanger", mad_exchanger: "exchanger", thief: "thief", fairy: "fairy", icarus: "icarus", goranshin: "goranshin", sense_seer: "senseSeer", libra: "libra", counselor: "counselor", ren: "ren", psychologist: "psychologist", yomi: "yomi", mind_wolf: "mindWolf", rat_madman: "ratMadman", sheep_madman: "sheepMadman" };
  const TWO = ["exchanger", "mad_exchanger", "libra", "psychologist"];   // 2人選択の昼能力（指定対象＋ランダム1人）
  /** その陣営の昼能力プール（ベータOFFの役職は含めない） */
  function pool(g, team) {
    return (DAY_POOL[team] || []).filter((r) => !(ONW.addons && g && !ONW.addons.roleEnabled(g, r)));
  }
  /** 2人選択の能力か */
  const needsTwo = (r) => TWO.includes(r);
  /** その昼能力をいま黒狐の席から対象へ発動できるか（席の役職を一時的に差し替えて canUse / targets を見る） */
  function dayActOk(g, id, r, target, second) {
    const mod = ONW[DAY_MOD[r]];
    if (!mod || !mod.canUse) return false;
    const prev = g.currentRoles[id];
    g.currentRoles[id] = r;
    try {
      if (!mod.canUse(g, id)) return false;
      const tg = mod.targets ? mod.targets(g, id) : null;
      if (Array.isArray(tg) && tg.length && !tg.includes(target)) return false;
      if (needsTwo(r) && (!second || second === target)) return false;
      if (Array.isArray(tg) && tg.length && needsTwo(r) && !tg.includes(second)) return false;
      return true;
    } catch (e) { return false; } finally { g.currentRoles[id] = prev; }
  }
  /**
   * 黒魔術を実行する（ホストのみ。検証は canUse / targets を通してから呼ぶこと）。
   * c: RC() コンテキスト。opts: { roll?: 0以上1未満の抽選値, outcome?: 結果の固定, role?: 能力の固定, second?: 2人選択能力の片割れの固定 }（デバッグ・検証用）。
   * 戻り値 plan: { by, target, outcome, role?, second?, hunter?, lines, reveal, chain, deaths: [{ id, kind }] }
   * 能力の発動と背徳者化はこの中で即時に行う。死亡（対象死亡・失敗・暴走）は plan.deaths で返し、
   * 演出のあとにホスト側（net.js 接続）が killPlayer する。
   */
  function apply(c, id, target, opts) {
    const g = c.g, o = opts || {};
    if (!canUse(g, id) || !targets(g, id).includes(target)) return null;
    const hunter = hasRole(g, target, HUNTER);
    let outcome = o.outcome || null;
    if (hunter) outcome = "fail";
    if (!outcome) {
      const x = typeof o.roll === "number" ? o.roll : Math.random();
      outcome = x < 0.2 ? "village" : x < 0.4 ? "wolf" : x < 0.6 ? "fanatic" : x < 0.8 ? "kill" : "fail";
    }
    const plan = { by: id, target, outcome, hunter: hunter || undefined, lines: [], reveal: null, chain: null, deaths: [] };
    const me = (g.players || []).find((q) => q.id === id);
    if (outcome === "village" || outcome === "wolf") {
      const team = outcome === "village" ? ONW.TEAM.VILLAGE : ONW.TEAM.WOLF;
      const cands = o.role ? [o.role] : ONW.utils.shuffle(pool(g, team).slice());
      let role = null, second = null;
      for (const r of cands) {
        const others = targets(g, id).filter((x) => x !== target);
        const sec = needsTwo(r) && others.length ? (o.second && others.includes(o.second) ? o.second : ONW.utils.randomChoice(others)) : null;   // デバッグ指定の2人目（対象外ならランダムに戻す）
        if (!dayActOk(g, id, r, target, sec)) continue;
        role = r; second = sec;
        break;
      }
      if (!role) {   // 発動できる昼能力が無い: 能力は不発（使用済みにはなる）
        plan.lines = [`黒魔術で ${nm(g, target)} に能力を発動しようとしましたが、何も起きませんでした。`];
      } else {
        plan.role = role;
        if (second) plan.second = second;
        plan.dayAct = { role, target, second };   // 実際の発動は net.js の blackFoxDayAct（既存 host 関数を呼ぶ）
        plan.lines = [`黒魔術で ${nm(g, target)} に ${rn(role)} の昼能力が発動しました。`];
        if (ONW.watcher) ONW.watcher.touch(g, id, [target]);
      }
    } else if (outcome === "fanatic") {
      if (ONW.keymaster && ONW.keymaster.locked && ONW.keymaster.locked(g, target)) {
        plan.lines = [`黒魔術で ${nm(g, target)} を背徳者に変えようとしましたが、ロックされていたため変化しませんでした。`];
      } else if (ONW.nezumiGirl && ONW.nezumiGirl.protects(g, target, ONW.ROLE.FANATIC)) {   // ねずみ娘: 単独第三の背徳者化（上書き）は守られて失敗する（作者仕様 2026-12-17）
        plan.lines = [ONW.nezumiGirl.FAIL_TEXT];
        plan.reveal = ONW.nezumiGirl.failRev(`p:${target}`);
      } else {
        ONW.promoteRole(g, target, ONW.ROLE.FANATIC);
        plan.lines = [`黒魔術で ${nm(g, target)} を背徳者に変化させました。`];
        if (ONW.watcher) ONW.watcher.touch(g, id, [target]);
      }
    } else if (outcome === "kill") {
      plan.deaths = [{ id: target, kind: "blackfox_kill" }];   // 死因は「呪殺」（作者決定 2026-12-12）
      plan.lines = [`黒魔術で ${nm(g, target)} を死亡させました。`];
      if (ONW.watcher) ONW.watcher.touch(g, id, [target]);
    } else {   // fail
      plan.deaths = [{ id, kind: "blackfox_runaway" }];   // 失敗（キツネ狩り相手の必ず失敗も含む）の死因は「暴走」（作者決定 2026-12-12）
      plan.lines = [hunter
        ? `黒魔術は ${nm(g, target)} に弾かれて失敗し、あなたは死亡しました。`
        : `黒魔術に失敗し、あなたは死亡しました。`];
    }
    (g.blackFoxLog = g.blackFoxLog || []).push({ by: id, target, outcome, ...(plan.role ? { role: plan.role } : {}), ...(plan.second ? { second: plan.second } : {}), ...(hunter ? { hunter: true } : {}) });
    (g.dayLogsAll = g.dayLogsAll || []).push(actText(nm(g, id), nm(g, target)));
    return plan;
  }
  /** 結果発表「昼行動結果」の1行（誰が誰に使ったかだけ。結果は書かない） */
  const actText = (byName, targetName) => `黒狐 ${byName} は ${targetName} に黒魔術を使いました。`;
  /** 本人の情報確認の文 */
  const doneText = (plan) => (plan.lines || []).join(" ");
  /** 結果発表の「役職情報」の行（「していました」形） */
  function lines(g, nm2) {
    return (g.blackFoxLog || []).map((e) => {
      const head = `黒狐 ${nm2(e.by)} は ${nm2(e.target)} に黒魔術を使い、`;
      if (e.outcome === "village" || e.outcome === "wolf") return e.role ? `${head}${rn(e.role)} の能力を発動させていました。` : `${head}能力の発動に失敗していました。`;
      if (e.outcome === "fanatic") return `${head}${nm2(e.target)} を背徳者に変化させていました。`;
      if (e.outcome === "kill") return `${head}${nm2(e.target)} を死亡させていました。`;
      return e.hunter ? `${head}弾かれて失敗し、死亡していました。` : `${head}失敗して死亡していました。`;
    }).concat((g.blackFoxRunaway || []).map((id) => `黒狐 ${nm2(id)} は、人狼判定の死亡で黒魔術が暴走し、死亡していました。`));
  }

  // ---- 暴走（人狼判定の死亡） ----
  /** いま暴走して死亡すべき黒狐の席（生きていて、酔いが覚めていて、まだ暴走していない） */
  function runawayTargets(g) {
    if (!wolfJudges(g).some((id) => isDead(g, id))) return [];
    const done = new Set(g.blackFoxRunaway || []);
    return holders(g).filter((id) => !isDead(g, id) && !done.has(id) && !ONW.hiddenDrunk(g, id));
  }
  /**
   * 暴走の実行（ホストのみ）: 本人の画面だけへ狐火の演出を送り、少し待ってから死亡させる
   * （fox.js の lateCurse と同じ間合い）。何度呼んでも二重にならない。
   */
  function runawayCheck(c, delay) {
    const g = c.g;
    if (!g || ![ONW.PHASE.ONLINE_DAY, ONW.PHASE.ONLINE_VOTE].includes(g.phase)) return [];
    const ids = runawayTargets(g);
    if (!ids.length) return [];
    g.blackFoxRunaway = [...(g.blackFoxRunaway || []), ...ids];
    if (c.send) ids.forEach((id) => c.send(id, { t: "blackfoxfx", list: [{ by: id, target: id, outcome: "runaway" }] }));   // 狐火は本人の画面だけ（他のプレイヤー・観戦者には送らない）
    setTimeout(() => {
      const cur = ONW.game;
      if (!cur || cur !== g || ![ONW.PHASE.ONLINE_DAY, ONW.PHASE.ONLINE_VOTE].includes(g.phase)) return;
      ids.forEach((id) => { if (!isDead(g, id) && ONW.net && ONW.net.killPlayer) ONW.net.killPlayer(id, null, "blackfox_runaway"); });   // 人狼判定の死亡による暴走死も死因「暴走」で統一
    }, delay == null ? 1800 : delay);
    return ids;
  }

  // ---- CPU ----
  /** CPUの黒狐が黒魔術を使う相手（使えなければ null）。恋人の相方は避ける */
  function cpuPick(k, g, p) {
    if (!canUse(g, p.id)) return null;
    const me = g.drunkOverlay && g.drunkOverlay[p.id] ? ONW.shownRole(g.currentRoles[p.id]) : k.selfRole(g, p);
    if (me !== ID && !hasRole(g, p.id, ID)) return null;
    const mates = ONW.loverMates ? ONW.loverMates(g, p.id) : [];
    const cand = targets(g, p.id).filter((t) => !mates.includes(t));
    return cand.length ? k.pick(cand) : null;
  }
  /** 使ったあとのCPUの発言（失敗して死ぬときは言わない） */
  function cpuSpeak(k, g, p, plan) {
    if (!plan || (plan.deaths || []).some((d) => d.id === p.id)) return [];
    const name = k.nameOf(g, plan.target);
    return [{ p, text: `${name} に黒魔術を使いました。`, short: `${name} に黒魔術`, result: true, claim: { kind: "blackfox", target: plan.target }, gap: 3500 }];
  }

  // ---- 演出（使った本人の画面だけ） ----
  /**
   * 狐火の演出。list: [{ by, target, outcome, hunter? }]（outcome は apply の結果か "runaway"）。
   * 黒狐のカードがめくれて、黒い狐火が対象のカードの周りを回る。結果で色が変わる:
   * 村人能力=白〜金 / 人狼能力=赤 / 背徳者化=紫で対象に吸い込まれる / 対象死亡=黒いまま呑み込む /
   * 失敗=跳ね返って自身を包む（キツネ狩り相手は弾かれて跳ね返る）/ 暴走=黒い炎が自身を包む。
   * 見た目の本体は css/style.css の .bf-foxfire 系。
   */
  function play(list, SK) {
    const cardOf = (id) => {
      const t = SK.$t && SK.$t();
      return t ? t.querySelector(`[data-k="p:${id}"] .tb-card`) : null;
    };
    const flame = (id, cls, ms) => {
      const card = cardOf(id);
      if (!card) return;
      card.querySelectorAll(".bf-foxfire").forEach((e) => e.remove());
      const box = document.createElement("div");
      box.className = "bf-foxfire " + cls;
      box.setAttribute("aria-hidden", "true");
      box.innerHTML = `<i class="bf-foxfire__orbit"><b class="bf-foxfire__flame"></b></i><i class="bf-foxfire__core"></i>`;
      card.appendChild(box);
      SK.later(() => box.remove(), ms);
    };
    (list || []).forEach((e, i) => {
      const at = i * 400, byK = `p:${e.by}`;
      if (e.outcome === "runaway") {
        SK.later(() => { SK.up[byK] = ID; SK.glow[byK] = true; SK.paint(SK.G()); flame(e.by, "is-runaway", 2600); }, at + 300);
        return;
      }
      SK.later(() => { SK.up[byK] = ID; SK.glow[byK] = true; SK.paint(SK.G()); }, at + 300);
      SK.later(() => flame(e.target, "is-orbit", 1500), at + 700);
      const cls = e.outcome === "village" ? "is-village"
        : e.outcome === "wolf" ? "is-wolf"
        : e.outcome === "fanatic" ? "is-fanatic"
        : e.outcome === "kill" ? "is-kill" : "is-fail";
      SK.later(() => flame(e.target, cls, 1700), at + 1900);
      if (e.outcome === "fail") SK.later(() => flame(e.by, e.hunter ? "is-rebound" : "is-engulf", 2000), at + 2500);
      SK.later(() => { if (!(SK.held && SK.held[byK]) && !(SK.dead && SK.dead[byK])) { delete SK.up[byK]; delete SK.glow[byK]; SK.paint(SK.G()); } }, at + 4600);
    });
  }

  ONW.blackFox = { holders, isTarget, wolfJudges, wolfAlive, canUse, targets, used, usedCount, pool, needsTwo, dayActOk, apply, actText, doneText, lines, runawayTargets, runawayCheck, cpuPick, cpuSpeak, play };

  ONW.defineRole(ID, {
    info: { deck: 188, name: "黒狐", team: ONW.TEAM.THIRD, wakeOrder: null, sort: 71,
      desc: "占い結果は人狼で、気まぐれな占い師に\n占われたときだけ呪殺されます。\n現世に人狼判定がいるとき、\n昼に1回だけ対象1人に黒魔術を使えます。\n人狼判定が死亡すると黒魔術が暴走し、\n黒狐は死亡します。\n黒魔術は各20％で、\nランダムな村人陣営の能力\nランダムな人狼陣営の能力\n対象が背徳者になる\n対象が死亡する\n黒魔術に失敗し自身が死亡\nキツネ狩りに使うと必ず失敗し暴走死します。\n黒狐と共に他の妖狐陣営が\n出現することはありません。" },
    seerSees: "werewolf",   // 占われたときに見える役職（人狼）
    groups: { "transform:silver_shadow": 43 },   // 銀色の影の変化先（闇の化身候補ではない。作者最終訂正 2026-12-12）
    // CPUの発言: 第三陣営の役職は名乗らない（妖狐と同じく他の村役職を騙る）
    cpuClaim(k, g, p, r, i, c) { const pl = k.coverLie(g, p, r); c.co = pl.co; c.result = pl.result; },
    cpuPick,
    cpuSpeak,
    // 結果開示(COボタン): 「黒狐CO」だけで終わらせられる(noChain)。結果開示で使った相手を選ぶ
    coResult: {
      kind: "blackfox", targetLabel: "黒魔術の対象", noChain: true,
      pickPlayer: (id, K) => [`${K.nameOf(id)} に黒魔術を使いました。`, { kind: "blackfox", target: id }, null, "disclose", `${K.nameOf(id)} に黒魔術`],
    },
    /** 昼中に人狼判定が死亡した: 黒魔術が暴走する（killPlayer の dayDeath フック） */
    dayDeath: { order: 40, run(c, deadId) { if (wolfJudges(c.g).includes(deadId)) runawayCheck(c); } },
    /** 酔いが覚めた黒狐: 人狼判定がすでに死亡していれば、その場で暴走する */
    daySober(c) { runawayCheck(c, 4000); },
    /** 昼に役職が動いて黒狐になった人: 人狼判定がすでに死亡していれば暴走する */
    dayCheck(c) { runawayCheck(c, 300); },
    /** 投票で人狼判定が追放される: 黒狐も暴走で死亡する（追放集合に加える。護衛・身代わりで救われた場合も
     *  乗っ取りの起点にはならない＝fox.js の takeover が人狼判定の死亡を見る） */
    elimination: { order: 30, run(g, ctx) {
      const judges = wolfJudges(g);
      if (!ctx.eliminated.some((id) => judges.includes(id))) return;
      const gone = ctx.gone || new Set(g.deadIds || []);
      holders(g).filter((id) => !gone.has(id) && !ctx.eliminated.includes(id) && !ONW.hiddenDrunk(g, id)).forEach((id) => {
        ctx.eliminated.push(id);
        g.blackFoxRunaway = [...(g.blackFoxRunaway || []), id];
      });
    } },
    // 黒魔術・暴走の演出（使った本人の画面だけ。net.js が blackfoxfx を受けて g.blackFoxFlash に入れる）
    stageFlash: {
      field: "blackFoxFlash", when: "late",
      run(list, SK) { play(list, SK); },
    },
  });
})(window.ONW = window.ONW || {});
