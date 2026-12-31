/**
 * シンデレラ: 第三陣営のベータ役職（作者仕様 2026-12-25）。
 *   ・自認・占い結果・感覚結果は村人（groups.selfAsVillager / seerSees / sense_seer.js の classify）。
 *     気まぐれな占い師にはシンデレラと見える。シンデレラの仮面を被ったペルソナの占い結果も村人
 *     （persona.js の displayFor が seerSees を通すため）。
 *   ・シンデレラが配役されている、または銀色の影からシンデレラに変化したとき、現世にいるか
 *     墓地か上書きで消えているかに関わらず、待機時間にランダムなプレイヤーがガラスの靴を拾う。
 *     待機時間開始時にシンデレラがいる場合はシンデレラには届かない。元シンデレラがいる場合は
 *     元シンデレラに届く（作者指定）。複数のシンデレラがいても靴は1つで、選ばれた方だけ勝てる。
 *   ・靴を拾った人はバナー通知で知り、自分の名前の下にガラスの靴が見える。
 *     シンデレラ投票が始まると全員に見えるようになる。
 *   ・投票終了後（魔界公爵追放会議がある場合はそのあと）にシンデレラ投票。拾った人が
 *     シンデレラを当てると2人とも追加勝利。投票終了時に選ばれたシンデレラが現世にいなければ
 *     スキップ。靴を拾った人かシンデレラ本人が死亡するとシンデレラは村人になり投票も
 *     行われない（作者変更 2026-12-25）。ロックされているシンデレラは村人にならない
 *     （拾い主が生きていれば投票が起こり、死んだシンデレラも当てられる。拾い主も死亡した
 *     場合は従来どおりシンデレラのまま敗北）。生きていて外した場合は通常の勝敗のまま。
 *     自分は選択できない。
 *   ・シンデレラと靴を拾ったことはCOできない（co.js / net.js のCO禁止リスト。ほかの役の
 *     結果開示ではマーリン等と同じく選べる）。
 *   ・現世に魔法使いがいると、昼にシンデレラを自認できる（dayStart。自分のカードが
 *     シンデレラとしてめくれる）。魔法使いが封印されていると自認できない。シンデレラが
 *     封印されると村人になっているので自認通知はない。ロックされた上で封印されて
 *     シンデレラのままの場合は自認できる（作者仕様 2026-12-25）。
 *   ・変化候補: 銀色の影○（groups）・ペルソナ○（第三陣営の構造）／シャッフラー×
 *     （shuffler.js の BLOCKED）・ラッキーブロック×（lucky_block.js の NAMED_EXCLUDED）。
 *   ・シナジー: 村人100%（自認村人の自動ルール）＋初期配布でシンデレラが現世なら村人も現世
 *     （roles.js の個数ルール）／魔法使い30%（roles.js の専用ステップ。出た魔法使いの
 *     シナジーも連鎖する）。
 *   ・戦績: 拾った側が当てて追加勝利した経路は「ガラスの靴を返して勝利」
 *     （vote.extraWinRoute "shoe" → xwin_shoe。プロフィールはシンデレラの下）。
 *   ・実績: 灰被りの少女（初めて）/ 私の王子様（勝利）/ ただの村娘（敗北）。
 */
(function (ONW) {
  const ID = "cinderella";
  const cardsOf = (g, id, initial) => (ONW.chemical ? ONW.chemical.rolesOf(g, id, !!initial) : [(initial ? (g.initialRoles || {}) : (g.currentRoles || {}))[id]]);
  const hasCard = (g, id, r) => cardsOf(g, id, false).includes(r);
  const nm = (g, id) => ((g.players || []).find((q) => q.id === id) || {}).name || "?";
  const dead = (g, id) => (g.deadIds || []).includes(id) || (ONW.vote && ONW.vote.deadSet ? ONW.vote.deadSet(g).has(id) : false);

  /** いまシンデレラを持っている現世の席（ケミカルはどちらかのカード） */
  const holders = (g) => (g.players || []).filter((p) => hasCard(g, p.id, ID)).map((p) => p.id);
  /** かつてシンデレラだった席（初期・履歴・現在。ケミカルの初期カードも含む） */
  const everHolders = (g) => (g.players || []).filter((p) =>
    cardsOf(g, p.id, true).includes(ID) || cardsOf(g, p.id, false).includes(ID) || ((g.roleTrail || {})[p.id] || []).includes(ID)).map((p) => p.id);
  /** 配役・変化公開・盤面のどこかにシンデレラがいるか（墓地・上書きで消えた分も含む） */
  function exists(g) {
    if (!g) return false;
    if (everHolders(g).length) return true;
    if ((g.center || []).includes(ID) || (g.initialCenter || []).includes(ID)) return true;
    if (Object.values(g.centerTrail || {}).some((t) => (t || []).includes(ID))) return true;   // centerTrail は墓地番号をキーにしたオブジェクト（配列ではない。配列扱いするとシンデレラ不在の試合で例外になり朝が終わらなくなる）
    if ((g.deck || []).some((x) => (typeof x === "string" ? x : x && x.r) === ID)) return true;
    return false;
  }
  const state = (g) => (g && g.cinderellaState) || null;

  /**
   * 待機時間の開始時に靴の行き先を決める（1回だけ）。
   * 選ばれるシンデレラ: いま現世にいるシンデレラからランダムに1人（複数いても靴は1つ）。
   * いなければ、かつていた席（元シンデレラ）から1人。それもいなければ墓地等のシンデレラで、
   * 対象の席は無い（投票はスキップになるが靴自体は届く）。
   * 拾う人: 元シンデレラ（かつてシンデレラで、いまは違う人）がいればその人（複数ならランダム）。
   * いなければ、いまのシンデレラ以外のランダムなプレイヤー。
   */
  const sealed = (g, id) => !!(ONW.seal && ONW.seal.is && ONW.seal.is(g, id));
  const locked = (g, id) => !!(ONW.keymaster && ONW.keymaster.locked && ONW.keymaster.locked(g, id));
  function toVillager(g, t) {
    (g.roleTrail = g.roleTrail || {})[t] = [...((g.roleTrail || {})[t] || []), "villager"];
    if (g.cards && g.cards.trail) (g.cards.trail[t] = g.cards.trail[t] || []).push(g.cards.at[t]);
    if ((g.currentRoles || {})[t] === ID) g.currentRoles[t] = "villager";
    else if (g.chemicalOverlay && g.chemicalOverlay[t] && g.chemicalOverlay[t].current === ID) g.chemicalOverlay[t].current = "villager";
  }
  function assignShoe(g) {
    if (!g || g.cinderellaState || !exists(g)) return null;
    // 封印されたシンデレラは靴を落とさず、ただの村人になる（ロックされている場合は封印よりロック優先でシンデレラのまま。作者仕様 2026-12-25）
    const cur0 = holders(g);
    if (cur0.length && cur0.every((id) => sealed(g, id) && !locked(g, id))) {
      cur0.forEach((id) => toVillager(g, id));
      g.cinderellaState = { picker: null, target: cur0[0], guess: null, started: false, done: true, success: false, skipped: true, becameVillager: true, sealedVillager: true };
      return g.cinderellaState;
    }
    const cur = holders(g);
    const ever = everHolders(g);
    const former = ever.filter((id) => !cur.includes(id));
    const target = cur.length ? ONW.utils.randomChoice(cur) : former.length ? ONW.utils.randomChoice(former) : null;
    let picker = null;
    if (former.length) picker = ONW.utils.randomChoice(former);
    else {
      const cands = (g.players || []).map((p) => p.id).filter((id) => !cur.includes(id));
      if (cands.length) picker = ONW.utils.randomChoice(cands);
    }
    if (!picker) return null;
    g.cinderellaState = { picker, target, guess: null, started: false, done: false, success: false, skipped: false, becameVillager: false };
    return g.cinderellaState;
  }

  /** シンデレラ投票を始められるか（選ばれたシンデレラが現世にいる） */
  const canVote = (g) => {
    const s = state(g);
    return !!(s && !s.done && s.picker && s.target && !dead(g, s.picker) && hasCard(g, s.target, ID));
  };
  /** 投票を確定する。guess が null（未投票）も外れとして扱う */
  function finishVote(g, guess) {
    const s = state(g);
    if (!s || s.done) return s;
    s.guess = guess || null;
    s.done = true;
    s.success = !!(s.guess && s.guess === s.target && hasCard(g, s.target, ID));
    return s;
  }
  /** 追加勝利する2人（当てたときだけ） */
  const extraWins = (g) => {
    const s = state(g);
    return s && s.done && s.success ? [s.target, s.picker] : [];
  };
  /** 靴を拾った人が死亡した: シンデレラは村人になり、シンデレラ投票は行われない（墓地のシンデレラはそのまま） */
  function onPickerDeath(g, deadId) {
    const s = state(g);
    if (!s || s.done || s.picker !== deadId || s.becameVillager) return false;
    s.skipped = true;
    const t = s.target;
    // ロックされていると村人にならず、シンデレラのまま敗北する（封印されていてもロック優先）
    if (t && hasCard(g, t, ID) && locked(g, t)) { s.lockedLose = true; return true; }
    s.becameVillager = true; s.villagerReason = "picker";
    if (t && hasCard(g, t, ID)) toVillager(g, t);
    return true;
  }
  /** シンデレラ本人が死亡した: 村人になり、シンデレラ投票は行われない（作者変更 2026-12-25）。
   *  ロックされていると村人にならず、拾い主が生きていれば投票が起こる（死んだシンデレラも当てられる）。
   *  選ばれていないシンデレラの死亡でも、その人は村人になる（投票は選ばれたシンデレラで続く） */
  function onCinderellaDeath(g, deadId) {
    const s = state(g);
    if (!hasCard(g, deadId, ID) || locked(g, deadId)) return false;
    toVillager(g, deadId);
    if (s && !s.done && s.target === deadId) { s.becameVillager = true; s.villagerReason = "target"; s.skipped = true; }
    return true;
  }
  /** 死亡全般（昼の死亡・追放死亡の両方から呼ぶ） */
  function onDeath(g, deadId) {
    const a = onPickerDeath(g, deadId);
    const b = onCinderellaDeath(g, deadId);
    return a || b;
  }
  /** 投票開始時点の死亡確認（追放で死亡した分） */
  function checkDeaths(g) {
    const s = state(g);
    if (!s || s.done) return false;
    let hit = false;
    (g.deadIds || []).forEach((id) => { if (onDeath(g, id)) hit = true; });
    return hit;
  }
  const awareText = () => "現世に魔法使いがいるため、あなたはシンデレラだと分かりました。";
  const shoeText = () => "ガラスの靴を拾いました。投票終了後のシンデレラ投票で、シンデレラを当ててください。";

  /** 結果発表の役職情報の行 */
  function lines(g, nameOf) {
    const s = state(g);
    if (!s || (!s.picker && !s.sealedVillager)) return [];
    const n = nameOf || ((id) => nm(g, id));
    if (s.sealedVillager) return [`${n(s.target)} は封印されていたため、ガラスの靴を落とさず村人になっていました。`];
    if (s.lockedLose) return [`${n(s.picker)} はガラスの靴を拾っていましたが、死亡しました。${n(s.target)} はロックされていたため村人になれず、敗北しました。`];
    if (s.becameVillager && s.target && s.villagerReason === "target") return [`${n(s.picker)} はガラスの靴を拾っていましたが、${n(s.target)} が死亡したため村人になり、シンデレラ投票は行われませんでした。`];
    if (s.becameVillager && s.target) return [`${n(s.picker)} はガラスの靴を拾っていましたが、死亡したため ${n(s.target)} は村人になり、シンデレラ投票は行われませんでした。`];
    if (s.skipped || !s.started) return [`${n(s.picker)} はガラスの靴を拾っていましたが、シンデレラ投票は行われませんでした。`];
    if (s.success) return [`${n(s.picker)} はガラスの靴を拾い、${n(s.target)} をシンデレラだと当てていました。`];
    if (s.guess) return [`${n(s.picker)} はガラスの靴を拾い、${n(s.guess)} をシンデレラだと当てようとしていましたが、外れていました。`];
    return [`${n(s.picker)} はガラスの靴を拾っていましたが、シンデレラを当てられませんでした。`];
  }

  /** 実績: 敗北（ただの村娘）は最終役職がシンデレラで敗北したとき。初めて・勝利は汎用判定でも付く */
  function achievements(g, id, won) {
    const out = [];
    const fin = (g.currentRoles || {})[id];
    const chemFin = ONW.chemical ? ONW.chemical.hasRole(g, id, ID) : fin === ID;
    if (chemFin && !won) out.push("lose_cinderella");
    return out;
  }

  ONW.cinderella = { ID, holders, everHolders, exists, state, assignShoe, canVote, finishVote, extraWins, onPickerDeath, onCinderellaDeath, onDeath, checkDeaths, checkSealed: (g) => { const s = state(g); if (s && !s.done && s.target && hasCard(g, s.target, ID) && sealed(g, s.target) && !locked(g, s.target)) { s.becameVillager = true; s.sealedVillager = true; s.skipped = true; toVillager(g, s.target); return true; } return false; },
    lockedLose: (g) => { const s = state(g); return s && s.lockedLose ? s.target : null; }, awareText, shoeText, lines, achievements };

  ONW.defineRole(ID, {
    achievements,
    info: { deck: 195, name: "シンデレラ", team: ONW.TEAM.THIRD, wakeOrder: null, sort: 78,
      desc: "自認、占い結果共に村人です。\nシンデレラが配役されている。または銀色の影からシンデレラに変化したとき\nシンデレラが現世にいるかに関わらず\nランダムなプレイヤーがガラスの靴を拾います。\nガラスの靴を拾ったプレイヤーが、投票終了後にシンデレラを当てると、2人とも追加勝利します。\nガラスの靴を拾ったプレイヤーかシンデレラが死亡すると、シンデレラは村人になりシンデレラ投票も行われません。\nシンデレラと靴を拾ったことはCOできません\n現世に魔法使いがいると、昼にシンデレラを自認できます。\n封印されたり死亡すると村人になります。" },
    seerSees: "villager",   // 占い師・狂った占い師には村人と出る（気まぐれな占い師にはシンデレラ）
    groups: { selfAsVillager: 5, "transform:silver_shadow": 21.7 },   // 自認は村人。銀色の影の変化先（ねずみ娘21.6の直後）
    uiNight: {
      idle(X) {
        if (X.logs) return null;
        return `<p class="night-step__hint">あなたに夜の行動はありません。</p>`;
      },
    },
    // CPU: 自認村人なので村人CO（靴を拾ったCPUも靴のことは言わない）
    cpuClaim(k, g, p, r, i, c) { c.co = "villager"; },
    // 待機時間の開始時: 靴の行き先を決める（酔い・墓地・上書きに関わらず届く）
    settlePre: { order: 3, run(c) { assignShoe(c.g); } },
    // 待機時間の通知: 拾った本人だけにバナー＋名前の下の靴（煙幕中も自分の持ち物として届く）。
    // 拾った人が酔っている間は出さず、酔いが覚めたときに演出と通知を出す（作者指示 2026-12-31）
    settleMsg: { order: 36, run(c, p, mode) {
      const s = state(c.g);
      if (!s || s.picker !== p.id) return {};
      if (c.g.drunkOverlay && c.g.drunkOverlay[p.id] && !(c.g.drunkRevealed && c.g.drunkRevealed[p.id])) return {};
      return { shoe: true, logs: [shoeText()] };
    } },
    // 昼の開始時: 現世に魔法使いがいれば、シンデレラは自認できる。
    // 魔法使いが封印されていると自認できない。封印されたシンデレラは村人になっているので
    // 自認通知はない（複数いて封印された側だけ残っている場合も出さない）。
    // ロックされた上で封印されてシンデレラのままの場合は自認できる（ロック優先）。
    dayStart(c) {
      const g = c.g;
      const effSealed = (id) => sealed(g, id) && !locked(g, id);
      const magicians = (g.players || []).filter((p) => hasCard(g, p.id, "magician") && !effSealed(p.id));
      if (!magicians.length) return;
      holders(g).filter((id) => !effSealed(id)).forEach((id) => {
        if ((g.cinderellaAware || {})[id]) return;
        (g.cinderellaAware = g.cinderellaAware || {})[id] = true;
        const p = (g.players || []).find((q) => q.id === id);
        c.hold(id, awareText());
        if (p && !p.isCpu) c.send(id, { t: "cinderellaaware", text: awareText() });
        if (p && p.isCpu) { g.cpuInfo = g.cpuInfo || {}; const ci = g.cpuInfo[id] = g.cpuInfo[id] || { known: {}, grave: [] }; ci.known[id] = ID; }
      });
    },
    // 昼の自認演出: 自分のカードがシンデレラとしてめくれ、数秒後に裏に戻る（ヴァニティと同じ仕組み）
    stageFlash: {
      field: "cinderellaFlash", when: "early",
      run(list, SK) {
        list.forEach((x, i) => SK.later(() => {
          const k = `p:${x.id}`;
          SK.up[k] = ID; SK.glow[k] = true;
          SK.paint(SK.G());
        }, 200 + i * 380));
        SK.later(() => {
          list.forEach((x) => { const k = `p:${x.id}`; if (!SK.held[k]) delete SK.up[k]; delete SK.glow[k]; });
          SK.paint(SK.G());
        }, 200 + list.length * 380 + 3200);
      },
    },
  });
})(window.ONW = window.ONW || {});
