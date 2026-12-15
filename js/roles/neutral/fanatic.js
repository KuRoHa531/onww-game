/**
 * 背徳者（マイクラ版 FANATIC を参考）: 第三陣営。ご主人は妖狐。
 *   ・夜に妖狐の気配（妖狐のカードに🦊の印）が見える。狂信者の🐺と同じ作り。
 *   ・待機時間の時点で、最終盤面に妖狐も狐憑きもいない（墓地にいる・上書きで消えた）と、カードが裏返って「狂人」になる（狐憑きがいれば妖狐がいなくても狂人にならない）。
 *   ・妖狐が呪殺・追放・昼中死亡などで死ぬと、あとを追って死ぬ（カードが「後追い」にめくれる）。
 *   ・妖狐が生き残って勝利を乗っ取ったとき、いっしょに勝つ。
 *   ・ご主人のいない背徳者が鍵師にロックされていると、狂人に変化できず発狂して死亡する（待機時間にカードが「発狂」にめくれ、昼になった瞬間に死亡。情報確認は「〇〇は狂い死にました。」）。
 *   ・最終盤面に妖狐がおらず狐憑きだけがいるときは、狂人にならず、村人陣営が勝利したら追加で勝利する（妖狐と狐憑きの両方 / 妖狐だけのときは従来どおり妖狐陣営）。
 * ※ wiki の key は FANATIC（マイクラ版の役職ID fanatic）。Web版の「狂信者」は cultist（別の役職）。
 * 実装の進み具合は _wip/背徳者_依頼文.txt を参照。
 *  1of5: 登録・夜の🦊・墓荒らし/ドッペルで手にしたとき・酔い覚めの情報・CPUの基本・ルールコード ONW39・闇鍋シナジー【済】
 *  2of5: 待機時間の狂人化（カードが裏返って「狂人」）・役職入れ替えの判定（最終盤面）・酔っ払いの背徳者（酔い覚めてから本人目線で狂人）【済】
 *  3of5: 妖狐が呪殺されたときの後追い（待機時間にめくれて「後追い」）・恋人/キューピッドの連鎖（心中・後追い）【済】
 *  4of5: 投票時間に妖狐が死んだときの後追い・従者のご主人の連鎖・王国滅亡【済】
 *  5of5: 酔っ払いの背徳者の後追い・勝敗（妖狐の乗っ取りにいっしょに勝つ）・CPU・ガイド・総合テスト【済】
 */
(function (ONW) {
  const FOX = () => ONW.ROLE.FOX, FAN = () => ONW.ROLE.FANATIC;
  const nm = (g, id) => (g.players.find((q) => q.id === id) || {}).name || "?";
  /** 配布直後（初期役職）に妖狐か狐憑きだった席。夜に背徳者が🦊で見るのはこれ（墓荒らし・怪盗などで動く前）。
   *  背徳者から見て、狐憑きも妖狐と区別がつかない（占い結果と同じく「妖狐」に見える）。妖狐の乗っ取りでは本物の妖狐だけを数える（狂人化の判定は、最終盤面に狐憑きがいれば妖狐がいなくても狂人にならない） */
  const initialFoxIds = (g, self) => g.players.filter((q) => q.id !== self && (ONW.chemical ? ONW.chemical.rolesOf(g, q.id, true) : [g.initialRoles[q.id]]).some((r) => r === FOX() || r === ONW.ROLE.FOX_MARKED)).map((q) => q.id);
  /** 最終盤面（いま）に妖狐を持っている席。墓地にいる妖狐・上書きで消えた妖狐は含まれない */
  const finalFoxIds = (g) => g.players.filter((q) => ONW.chemical ? ONW.chemical.hasRole(g, q.id, FOX()) : g.currentRoles[q.id] === FOX()).map((q) => q.id);

  /** 背徳者の狂人化の判定（マイクラ版 processFoxAndFanaticAtDayStart の「妖狐がいなければ狂人」）。
   *  最終盤面（g.currentRoles）に妖狐も狐憑きも1枚もない（墓地にいる・上書きで消えた）のに、席の役職が背徳者のままなら、その席を狂人にする。
   *  最終盤面で見るので、墓荒らし・ドッペル・怪盗・シャッフラーなどどの経由で入れ替わっても同じ結果になる。
   *  妖狐が「死んでいる（呪殺・追放など）」のは変化ではなく後追い（3of5）なので、カードが盤面にあれば変化しない。
   *  変化したら g.fanaticConv[席ID] = true を記録して true を返す（二重には変化しない） */
  function judge(g, id) {
    if (!g || !(ONW.chemical ? ONW.chemical.hasRole(g, id, FAN()) : g.currentRoles[id] === FAN()) || (g.fanaticConv || {})[id]) return false;
    if (finalFoxIds(g).length || g.players.some((q) => ONW.chemical ? ONW.chemical.hasRole(g, q.id, ONW.ROLE.FOX_MARKED) : g.currentRoles[q.id] === ONW.ROLE.FOX_MARKED)) return false;   // 妖狐がいなくても、最終盤面に狐憑きがいれば狂人にならない（狐憑きも妖狐に見えるため）
    if (ONW.keymaster && ONW.keymaster.locked(g, id)) { (g.fanaticLocked = g.fanaticLocked || {})[id] = true; return false; }   // 鍵師のロック: ご主人のいない背徳者がロックされていると、狂人に変化できず、発狂して死亡する（待機時間にカードが「発狂」にめくれ、昼になった瞬間に死亡 = 昼中死亡。madPending）
    g.fanaticConv = g.fanaticConv || {};
    if (ONW.chemical && ONW.chemical.is(g, id) && g.currentRoles[id] !== FAN()) {
      if (g.fanaticConv[id + "#sub"]) return false;
      g.fanaticConv[id + "#sub"] = true;
      ONW.chemical.withSlot(g, id, "sub", () => { g.currentRoles[id] = ONW.ROLE.MADMAN; });
    } else {
      g.fanaticConv[id] = true;
      g.currentRoles[id] = ONW.ROLE.MADMAN;
    }
    if (ONW.twins) ONW.twins.sync(g);   // 双子: 背徳者が狂人になったら相方も（双子が背徳者化していた場合）
    return true;
  }
  /** ロックされて狂人になれなかった背徳者（投票権と勝利条件を失っている席）。いまも背徳者を持っている席だけ */
  const lostBy = (g, id) => !!((g && g.fanaticLocked) || {})[id] && (ONW.chemical ? ONW.chemical.hasRole(g, id, FAN()) : g.currentRoles[id] === FAN());
  const LOCK_TEXT = "ご主人のいない背徳者は、役職がロックされていたため狂人に変化できず、発狂して死亡しました。";   // 本人にだけ届く説明。全員の情報確認には「〇〇は狂い死にました。」が載る（net.js killPlayer）
  /** 妖狐が死んだとき後を追う背徳者の席（最終盤面。酔いが覚めていない背徳者は、覚めたときに扱う 5of5） */
  const followersOf = (g) => g.players.filter((q) => (ONW.chemical ? ONW.chemical.hasRole(g, q.id, FAN()) : g.currentRoles[q.id] === FAN()) && !ONW.hiddenDrunk(g, q.id)).map((q) => q.id);
  const CONV_TEXT = "妖狐がいなかったため、背徳者から狂人になりました。";
  /** 妖狐の乗っ取り勝利のとき、いっしょに勝つ背徳者（最終盤面の背徳者のうち、死んでいない人。後追いで死んだ背徳者・狂人になった元背徳者は含まない）。dead: ONW.vote.deadSet(g) */
  const partners = (g, dead) => g.players.filter((q) => (ONW.chemical ? ONW.chemical.hasRole(g, q.id, FAN()) : g.currentRoles[q.id] === FAN()) && !lostBy(g, q.id) && !(dead || ONW.vote.deadSet(g)).has(q.id)).map((q) => q.id);

  /** 狐憑きだけがご主人の背徳者（最終盤面に妖狐がおらず、狐憑きがいる）。このときの背徳者は妖狐陣営ではなく、村人陣営が勝利したら追加で勝利する。
   *  妖狐がいる（狐憑きとどちらもいる・妖狐だけ）ときは従来どおり（妖狐の乗っ取りにいっしょに勝つ）。最終盤面で見る（judge の狂人化の判定と同じ基準） */
  const foxMarkedOnly = (g) => !finalFoxIds(g).length && g.players.some((q) => ONW.chemical ? ONW.chemical.hasRole(g, q.id, ONW.ROLE.FOX_MARKED) : g.currentRoles[q.id] === ONW.ROLE.FOX_MARKED);
  /** 村人陣営の勝利に追加で勝つ背徳者（foxMarkedOnly のときの、最終盤面の背徳者のうち、死んでいない人・ロックで勝利条件を失っていない人） */
  const villageWinners = (g, dead) => foxMarkedOnly(g) ? partners(g, dead) : [];

  /** 昼のうちの後追い（5of5）: 妖狐がすでに昼中に死んでいるのに、いま生きている背徳者（酔いが覚めたばかりの背徳者・昼の入れ替わりで背徳者になった人）が、
   *  本人のカードが背徳者とめくれ終わってから（delay ms）全員の画面で「後追い」にめくれ、死亡する（killPlayer が心中・従者・キューピッドの連鎖まで面倒を見る）。何度呼んでも二重にならない。
   *  妖狐の呪殺がまだ保留中(g.foxPending)なら、その呪殺(curseNow → killPlayer)の連鎖で死ぬのでここでは扱わない */
  function lateFollow(c, delay) {
    const g = c.g;
    if (g.phase !== ONW.PHASE.ONLINE_DAY) return;
    const dead = new Set(g.deadIds || []), by = finalFoxIds(g).find((id) => dead.has(id));
    if (!by) return;
    g.fanFollowPending = g.fanFollowPending || [];
    const ids = followersOf(g).filter((id) => !dead.has(id) && !g.fanFollowPending.includes(id));
    if (!ids.length) return;
    g.fanFollowPending.push(...ids);
    const chain = [...ids.map((id) => ({ id, label: "後追い", depth: 0 })), ...ONW.fox.chainView(g, ids, "fanatic")];
    const m = { t: "fanfollow", chain, delay: delay || 0 };
    c.sendAll(m); c.sendSpec(m);
    setTimeout(() => {   // 演出（めくれ → 灰色）が終わってから死亡にする
      const cur = ONW.game;
      if (!cur || cur !== g || ![ONW.PHASE.ONLINE_DAY, ONW.PHASE.ONLINE_VOTE].includes(g.phase)) return;
      ids.forEach((id) => ONW.net.killPlayer(id, nm(g, by), "fanatic"));
    }, (delay || 0) + 3200);
  }
  /** 発狂（鍵師のロックで狂人になれなかった背徳者）の演出つき連鎖: [{ id, label: "発狂", depth: 0 }, ...連鎖で死ぬ人(心中・従者・キューピッドの後追い)]。待機時間・昼のうちで共通 */
  const madChainOf = (g, ids) => [...ids.map((id) => ({ id, label: "発狂", depth: 0, lock: lostBy(g, id) || undefined })), ...ONW.fox.chainView(g, ids, "mad")];   // lock: 鍵師のロックで発狂する背徳者だけ（冒涜者の発狂では鍵の失敗演出を出さない）
  /** 昼のうちの発狂（酔いが覚めた背徳者がロックされていたとき）: 本人のカードが背徳者とめくれ終わってから（delay ms）全員の画面で「発狂」にめくれて灰色になり、死亡する。何度呼んでも二重にならない */
  function lateMad(c, delay) {
    const g = c.g;
    if (g.phase !== ONW.PHASE.ONLINE_DAY) return;
    const dead = new Set(g.deadIds || []);
    g.madLate = g.madLate || [];
    const ids = g.players.map((q) => q.id).filter((id) => lostBy(g, id) && !ONW.hiddenDrunk(g, id) && !dead.has(id) && !g.madLate.includes(id) && !(g.madPending || []).includes(id));
    if (!ids.length) return;
    g.madLate.push(...ids);
    const m = { t: "fanfollow", chain: madChainOf(g, ids), delay: delay || 0 };
    c.sendAll(m); c.sendSpec(m);
    setTimeout(() => {   // 演出（めくれ → 灰色）が終わってから死亡にする（killPlayer が心中・従者・キューピッドの連鎖まで面倒を見る）
      const cur = ONW.game;
      if (!cur || cur !== g || ![ONW.PHASE.ONLINE_DAY, ONW.PHASE.ONLINE_VOTE].includes(g.phase)) return;
      ids.forEach((id) => ONW.net.killPlayer(id, null, "mad"));
    }, (delay || 0) + 3200);
  }
  ONW.fanatic = { madChainOf, lateMad, initialFoxIds, finalFoxIds, followersOf, judge, nm, CONV_TEXT, LOCK_TEXT, lostBy, partners, foxMarkedOnly, villageWinners, lateFollow };

  const cpuLearn = (g, id, k) => initialFoxIds(g, id).forEach((fid) => { k.infoOf(g, id).known[fid] = "fox"; });   // CPU: 妖狐（ご主人）を知っている

  const NONE_TEXT = "妖狐の気配はありません。待機時間に妖狐（狐憑きを含む）がいなければ狂人になります。";

    /** 実績（マイクラ版 stats.js の判定に合わせる） */
  function achievements(g, id, won) {
    const out = [], ini = (g.initialRoles || {})[id], fin = (g.currentRoles || {})[id];
    const has = (r) => ini === r || fin === r;
    const roleOf = (pid) => (g.currentRoles || {})[pid] ?? (g.initialRoles || {})[pid];
    const teamKey = (r) => { if (r === "doppelganger") return "third"; const t = r && ONW.ROLE_INFO[r] && ONW.ROLE_INFO[r].team; return t === ONW.TEAM.WOLF ? "wolf" : t === ONW.TEAM.THIRD ? "third" : "village"; };
    const teamOfP = (pid) => teamKey(roleOf(pid));
    const exiled = (pid) => (g.executed || []).includes(pid);
    const dead = ONW.vote && ONW.vote.deadSet ? ONW.vote.deadSet(g) : new Set(g.deadIds || []);
    const players = g.players || [];
    const wolfPartners = (pid) => players.filter((q) => q.id !== pid && (teamOfP(q.id) === "wolf" || (g.promotedWolfIds || []).includes(q.id))).map((q) => q.id);
    const voteTeam = () => { const t = (g.votes || {})[id]; return t ? teamOfP(t) : null; };
    const chainTargets = (pid) => Object.keys(g.chainBy || {}).filter((v) => (g.chainBy || {})[v] === pid && (g.chainKind || {})[v] === "tomo");
    if (fin === "fanatic" && ((g.chainKind || {})[id] === "follow" || (g.deadKind || {})[id] === "fanatic") && (g.foxCursed || []).length > 0) out.push("fanatic_follow_curse");   // 投票時の後追いだけでなく、昼の呪殺（感覚の占い師・見抜き等）への後追いも含む（マイクラ版 followDeathIds 準拠）
    return out;
  }

  ONW.defineRole("fanatic", {
    coResult: { kind: "fanatic", form: "partners", partnerHint: "妖狐を選んでください。いなければそのまま確定します。", noneLabel: "妖狐はいないで確定",
      partnersDone: (sel, K) => [sel.length ? "妖狐は " + sel.map((id) => K.nameOf(id)).join("、") + " でした。" : "妖狐はいませんでした。", { kind: "fanatic", targets: sel }, null, "disclose", sel.length ? sel.map((id) => K.nameOf(id) + " → 妖狐").join("、") : "妖狐なし"] },

    achievements,   // 実績
    // 夜の演出(stage.js が g.foxReveal を受け取って 700ms 後に呼ぶ): 夜の始まりに妖狐のカードが順に表になり、🦊が出る → 夜時間の間ずっと開いたまま（狂信者の🐺と同じ）
    stageNight: {
      order: 31, field: "foxReveal",
      run(ids, SK) {
        const { later, paint, G } = SK;
        ids.forEach((id, i) => later(() => {
          const k = `p:${id}`;
          if (G().phase !== ONW.PHASE.ONLINE_NIGHT) return;
          SK.up[k] = SK.FOXSEE_MARK; SK.glow[k] = true;
          if (SK.loveMate && SK.loveMate.id === id) SK.lov[k] = true;   // 妖狐が恋人の相方でもあるときは、右上に丸いハート
          if (!SK.nightKeys.includes(k)) SK.nightKeys.push(k);
          paint(G());
        }, i * 380));
      },
    },
    // 昼に酔いが覚めた背徳者: 妖狐のカードに🦊が出て、しばらくして裏に戻る（stage.js の soberPeek の並び: 人狼🐺 → 共有者 → …）
    stageSober: { list: { order: 5, run(sp, list, SK) { (sp.foxes || []).forEach((id) => list.push([`p:${id}`, SK.FOXSEE_MARK, true])); } } },
    // CPU: 妖狐を知っている（投票では、知った妖狐に入れない: cpu.js AVOID_RESULT）。自分の役職は名乗らず、他の村役職を騙る
    cpuInit: cpuLearn, cpuLearn,
    cpuClaim(k, g, p, r, i, c) { const pl = k.coverLie(g, p, r); c.co = pl.co; c.result = pl.result; },
    info: { deck: 61, name: "背徳者", team: ONW.TEAM.THIRD, wakeOrder: 21, sort: 36.9,
      desc: "夜に妖狐の気配（妖狐のカードに🦊）が見えます。待機時間の時点で妖狐がいない（墓地にいる・役職が上書きで消えた）と、カードが裏返って狂人になります。妖狐が死ぬとあとを追って死にます。ご主人がいないのに鍵師にロックされて狂人になれなかったときは、発狂して死亡します。妖狐が生き残って勝利を乗っ取ったとき、いっしょに勝利します。ご主人が狐憑きだけ（妖狐がいない）のときは、狂人にならず、妖狐陣営ではなく、村人陣営が勝利したら追加で勝利します。" },
    // ---- 2of5: 待機時間の狂人化 ----
    /** 待機時間(朝のあと): 酔っていない背徳者は、最終盤面に妖狐がいなければ狂人になる。ほかの待機時間の判定より先に、最終盤面を確定させる。CPUはここで狂人としての情報を知る */
    settlePre: { order: 5, run(c) {
      const g = c.g;
      g.fanaticConv = {}; g.fanaticLocked = {};
      g.players.forEach((p) => {
        if (ONW.hiddenDrunk(g, p.id) || !judge(g, p.id) || !p.isCpu) return;
        const i = ONW.cpu.kit.infoOf(g, p.id);
        i.known[p.id] = ONW.shownRole(g.currentRoles[p.id]);
        ONW.cpu.learnInfo(g, p.id, g.currentRoles[p.id]);
      });
      // 鍵師のロックで狂人になれなかった背徳者（酔いが覚めている人）: 発狂して死亡する。待機時間にカードが「発狂」にめくれ、昼になった瞬間に死亡（dayCurse）
      g.madPending = g.players.map((q) => q.id).filter((id) => lostBy(g, id) && !ONW.hiddenDrunk(g, id) && !(g.deadIds || []).includes(id));
      g.madSettleIds = g.madPending.slice(); g.madLate = [];
      g.madChainSettle = g.madSettleIds.length ? madChainOf(g, g.madSettleIds) : [];
    } },
    /** 本人の画面へ: 自分のカードが裏返って「狂人」（後覚者の最終役職と同じ insom の表示）と、文章。再入室でも同じものを送る */
    settleMsg: { order: 12, run(c, p) {
      const g = c.g;
      const mad = (g.madChainSettle || []).length ? { mad: g.madChainSettle.slice() } : {};   // 全員の画面で、発狂する席のカードが「発狂」にめくれて灰色になる（連鎖で死ぬ人も続けてめくれる）
      if (!p.isCpu && lostBy(g, p.id) && !ONW.hiddenDrunk(g, p.id)) return { logs: [LOCK_TEXT], ...mad };   // ロックで狂人になれなかった本人へは説明の文章も
      if (p.isCpu || !(g.fanaticConv || {})[p.id] || ONW.hiddenDrunk(g, p.id) || g.currentRoles[p.id] !== ONW.ROLE.MADMAN) return mad;
      return { logs: [CONV_TEXT], insom: ONW.shownRole(g.currentRoles[p.id]), ...mad };
    } },
    /** 待機時間の演出（発狂）: 鍵師のロックで狂人になれなかった背徳者のカードが、全員の画面で「発狂」にめくれて灰色になる（連鎖で死ぬ人は同じ深さごとに続けてめくれる） */
    //   失敗する背徳者本人の画面だけは、先に鍵の失敗演出（カードが🔒に弾かれて揺れる）→ そのあと一度裏返ってから「発狂」にめくれる。ほかの人は「発狂」にめくれるだけ
    stageSettle: { field: "settleMad", shown: "settleMadShown", run: { order: 46, run(chain, SK) {
      const me = ONW.net.myId(), mine = chain.some((e) => e.id === me && e.depth === 0 && e.lock);
      let base = 900;
      if (mine) {
        const k = `p:${me}`;
        SK.later(() => SK.show(k, SK.KEYLOCK_MARK, true), 900);   // 🔒の面でめくれる
        SK.later(() => { const el = SK.$t(), card = el && el.querySelector(`[data-k="${k}"] .tb-card`); if (card && card.animate) card.animate([{ transform: "translateX(0)" }, { transform: "translateX(-9px) rotate(-4deg)" }, { transform: "translateX(9px) rotate(4deg)" }, { transform: "translateX(-6px) rotate(-2deg)" }, { transform: "translateX(0)" }], { duration: 520, easing: "ease-in-out" }); }, 1550);   // 🔒に弾かれて揺れる
        base = 3200;   // 失敗演出が終わってから「発狂」へ（flipUp が、🔒の面をいったん裏返してからめくり直す）
      }
      ONW.fox.playChain(chain, base, SK);
    } } },
    /** 昼になった瞬間に発狂した背徳者を死亡させる（昼中死亡 → 霊界チャット・心中などの連鎖）。net.js の toDay から呼ばれる */
    dayCurse(c) {
      const g = c.g, ids = (g.madPending || []).slice();
      g.madPending = [];
      ids.forEach((id) => { if (!(g.deadIds || []).includes(id)) ONW.net.killPlayer(id, null, "mad"); });
    },
    /** 酔いが覚める直前: 覚める背徳者の判定（その時点の盤面。覚めた本人には soberExtra で「狂人になった」と知らせ、役職は最終役職の狂人で届く） */
    soberJudge: { order: 5, run(c, ids) { ids.forEach((id) => judge(c.g, id)); } },
    soberExtra(c, id) { return (c.g.fanaticConv || {})[id] ? { lines: [CONV_TEXT] } : lostBy(c.g, id) ? { lines: [LOCK_TEXT] } : {}; },
    // ---- 5of5: 昼のうちの後追い ----
    /** 酔いが覚めた背徳者: 妖狐がもう死んでいれば、本人のカードが背徳者とめくれ終わってから（約4秒後）全員の画面で「後追い」 */
    daySober(c) { lateFollow(c, 4000); lateMad(c, 4000); },
    /** 昼に役職が動いて背徳者になった人（妖狐がすでに死んでいるとき）もすぐ後追い */
    dayCheck(c) { lateFollow(c, 300); },
    // 昼の後追い演出(fanfollow): 「後追い」の面に裏返って灰色になる。連鎖で死ぬ人（心中・キューピッドの後追い）は同じ深さごとに続けてめくれる
    stageFlash: {
      field: "dayFollow", when: "late",
      run(chain, SK) { ONW.fox.playChain(chain, (SK.G().dayFollowDelay || 0) + 700, SK); },
    },
    groups: { "transform:silver_shadow": 21 },   // 銀色の影の変化先（第三陣営の役職は必ずここに入れる）
    nightMsg(c, p) {
      const g = c.g, ids = initialFoxIds(g, p.id);
      return { text: ids.length ? `妖狐の気配: ${ids.map((id) => (ONW.chemical && ONW.chemical.tagName ? ONW.chemical.tagName(g, id, nm(g, id)) : nm(g, id))).join("、")}` : NONE_TEXT, foxMates: ids.length ? ids : null };   // 夜の始まりに、妖狐のカードが表になって🦊が出る
    },
    got(c, p, got, rev, opts) {
      const t = ONW.roleKit.gotTools(c, p, rev, opts), g = c.g, ids = initialFoxIds(g, p.id);
      c.hold(p.id, ids.length ? `妖狐の気配: ${t.names(ids)}` : NONE_TEXT);
      t.both(t.eff());
      t.setPeek(ids.map((id) => ({ k: `p:${id}`, role: "__foxsee" })), 380);
    },
    soberLines(c, id) {
      const ids = initialFoxIds(c.g, id);
      return [ids.length ? `妖狐の気配: ${ids.map((x) => (ONW.chemical && ONW.chemical.tagName ? ONW.chemical.tagName(c.g, x, nm(c.g, x)) : nm(c.g, x))).join("、")}` : "妖狐の気配はありません。"];
    },
    soberPeek(c, id) {
      const ids = initialFoxIds(c.g, id);
      return ids.length ? { foxes: ids } : {};
    },
  });
})(window.ONW);
