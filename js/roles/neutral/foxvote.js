/**
 * 妖狐投票（マイクラ版 foxVotePhase を参考）: 本投票の前に1回だけ行う特別な投票。
 *   ・本投票を開く時点で、最終盤面に「生きている妖狐・子狐・黒狐」（昼中死亡・呪殺のどちらでもない）が1人でもいれば、先に妖狐投票を行う。いなければ今まで通り本投票だけ。
 *     発生条件（トリガー）と追放の対象は別の集合: 狐狼・狐憑きは対象には入るが、単体では妖狐投票は発生しない（狐狼は作者仕様 2026-12-10、狐憑きは作者指示 2026-12-21）。
 *     子狐は発生条件には入るが対象には入らない（子狐しかいなくても発生し、子狐自身は妖狐投票では死亡しない。作者仕様 2026-12-10。
 *     ただしキツネ狩りが子狐に投票していた場合だけ、子狐も1票で追放される）。
 *     黒狐（black_fox）は対象でもあり発生条件でもある（黒狐単体でも妖狐投票は発生する。作者訂正 2026-12-12）。
 *   ・キツネ狩り（kitsune_hunter）: 妖狐投票で妖狐・狐憑き・子狐・黒狐・狐狼に投票していた場合、最多得票でなくても
 *     その狐系を1票で追放できる（票の最終的な行き先で判定。死因は「狩猟」）。成功したキツネ狩りは
 *     通常投票と魔界公爵追放会議で2票になる（記録は g.kitsuneHunterHunt。js/roles/beta/village/kitsune_hunter.js）。
 *   ・投票のやり方は本投票と同じ（カードを押す）。終わったら得票数を全員に出す。
 *   ・最多得票者（同数最多なら全員）のうち、生きている妖狐だけが追放される（従者の身代わりつき）。妖狐が最多でなければ誰も追放されず、票数が出るだけでカードはめくれない。
 *   ・追放された妖狐は昼中死亡と同じ扱い（投票権と勝利条件を失う）。背徳者の後追い・恋人の心中・キューピッドの後追いも続く（2of3）。
 *   ・そのあと票を空にして、本投票が始まる。
 * 実装の進み具合は _wip/妖狐投票_依頼文.txt を参照。
 *  1of3: 妖狐投票フェーズの進行（発動条件・画面・CPU・本投票への切り替え・票数の発表）【済】
 *  2of3: 追放・連鎖・演出（妖狐だけがめくれる。追放なしは票数だけでめくらない）【済】
 *  3of3: 結果画面・勝敗・実績・総合テスト【済】（結果発表の先頭に妖狐投票欄 / 勝敗は既存の妖狐の判定で足りる / 実績フラグ foxTie / _wip/foxvotetest3.js）
 * 状態: g.foxVote = null（行わない）/ { active: 妖狐投票中, completed: 終わった, wait: 結果発表中, votes, counts, topIds, executedIds, subs, view }
 */
(function (ONW) {
  const FOX = () => ONW.ROLE.FOX;
  /** カードとして role を持っているか（ケミカルはどちらかのカード。黒狐・キツネ狩りはファイルが無くてもID文字列で判定する） */
  const hasCard = (g, id, role) => (ONW.chemical ? ONW.chemical.hasRole(g, id, role) : (g.currentRoles || {})[id] === role);
  const aliveSeat = (g, id) => !(g.deadIds || []).includes(id) && !(g.foxCursed || []).includes(id) && !(g.foxPending || []).includes(id);   // 昼中死亡・呪殺済み・呪殺保留中は「生きている」に数えない
  /** 追放の対象になる、生きている妖狐・狐憑き・狐狼・黒狐の席（最終盤面のカードで判定。ケミカルはどちらかのカード）。
   *  狐憑き・狐狼・黒狐も妖狐と同じく、最多得票（同数最多も）なら追放される。
   *  追放されても勝利条件を失うのは妖狐だけ（狐憑きは村人陣営・狐狼は人狼陣営のまま勝敗に参加する）。
   *  子狐は対象に入らない（キツネ狩りの1票でのみ追放される。huntVotes） */
  const living = (g) => g.players.map((p) => p.id).filter((id) => (ONW.fox.isFoxLike(g, id) || hasCard(g, id, "black_fox")) && aliveSeat(g, id));
  /** 発生条件（トリガー）になる、生きている妖狐・子狐・黒狐の席（ケミカルはどちらかのカードで判定）。
   *  狐狼・狐憑きは対象（living）には入るが発生条件には入らない（単体では妖狐投票は発生しない。
   *  狐狼は作者仕様 2026-12-10、狐憑きは作者指示 2026-12-21。発生した妖狐投票で最多得票なら今までどおり追放される）。
   *  子狐は逆に、発生条件には入るが対象（living）には入らない（子狐しかいなくても妖狐投票は発生する。作者仕様 2026-12-10）。
   *  黒狐は対象でもあり発生条件でもある（黒狐単体でも妖狐投票は発生する。狐狼とは違う。作者訂正 2026-12-12） */
  const triggers = (g) => g.players.map((p) => p.id).filter((id) => ["fox", "kogitsune", "black_fox"].some((r) => hasCard(g, id, r)) && aliveSeat(g, id));
  /** 妖狐投票を行うか（まだ行っていなくて、生きている妖狐・子狐・黒狐がいる。狐狼・狐憑きだけでは行わない） */
  const needed = (g) => !(g.foxVote && g.foxVote.completed) && triggers(g).length > 0;

  /** キツネ狩りの票の行き先: [{ hunter, target }]（能力が働くキツネ狩りが、生きている狐系
   *  （妖狐・狐憑き・子狐・黒狐・狐狼）に投票していた分）。
   *  行き先は票の最終的な行き先で判定する: 御乱心・羊の狂人・エルフリンデ・ペンギン（effectiveVotes）のあと、
   *  猪の強制（swappedTarget）を通した相手（交換者は通常投票のみなので妖狐投票では入れ替わらない）。付け替わった先が狐系なら狩りが働き、
   *  狐系から付け替わって外れたら働かない。票数が0のキツネ狩り（盗賊・罠師など）は働かない。
   *  妖精さんのバリアで相手の得票数が0になった場合は resolve 側で除く（番犬の無効化は通常投票のみなので妖狐投票では効かない） */
  function huntVotes(g) {
    if (!ONW.kitsuneHunter) return [];
    const eff = ONW.vote.effectiveVotes ? ONW.vote.effectiveVotes(g) : (g.votes || {});
    const out = [];
    (g.players || []).forEach((p) => {
      if ((g.deadIds || []).includes(p.id) || !ONW.kitsuneHunter.active(g, p.id)) return;
      if (!(ONW.vote.weightOf(g, p.id, "fox") > 0)) return;   // ギャンブラーは妖狐投票用の票数で見る
      const t = (ONW.vote.swappedTarget ? ONW.vote.swappedTarget(g, p.id) : null) || eff[p.id] || (g.votes || {})[p.id];
      if (t && t !== p.id && aliveSeat(g, t) && ONW.kitsuneHunter.isTarget(g, t)) out.push({ hunter: p.id, target: t });
    });
    return out;
  }
  /** いまの票(g.votes)から妖狐投票の結果を決める（キツネ狩りの成功記録 g.kitsuneHunterHunt だけはここで書く。
   *  同じ票で何度呼んでも同じ記録になる）。
   *  counts: 得票数 / topIds: 最多得票者 / executed: 追放される人（最多得票者のうち生きている対象＋キツネ狩りの1票の相手。従者の身代わりつき）/
   *  subs: 身代わりの記録 [{ servant, master }] / huntIds: 「狩猟」で死ぬ人（キツネ狩りの1票で吊られ、最多得票ではなかった狐系）/
   *  huntBy: { 狩猟の席ID: [キツネ狩りの席ID] } / success: { キツネ狩りの席ID: 追放できた狐系の席ID } */
  function resolve(g) {
    const prevKind = g.voteKind; g.voteKind = "fox";   // ギャンブラーの票数は妖狐投票用に別々に引いた分で数える。交換者・煽動者・御乱心・羊の狂人・番犬・犬の狂人は通常投票のみなので、この間は機能しない（キツネ狩りの行き先判定まで妖狐投票のままにする）
    const counts = ONW.vote.tally(g);
    const max = Math.max(0, ...Object.values(counts));
    const topIds = max > 0 ? Object.keys(counts).filter((id) => counts[id] === max) : [];
    const alive = new Set(living(g)), foxTop = topIds.filter((id) => alive.has(id));
    // キツネ狩り: 最多得票でなくても、投票先の狐系（子狐含む）を1票で追放できる。
    // ただし最終的な得票数が0の相手（妖精さんのバリアで防がれた場合）は追放できない
    const hunts = huntVotes(g).filter((h) => (counts[h.target] || 0) > 0);
    const huntTargets = [...new Set(hunts.map((h) => h.target))];
    const pre = [...foxTop, ...huntTargets.filter((id) => !foxTop.includes(id))];
    let executed = [], subs = [];
    if (pre.length) {
      const keep = { e: g.eliminated, m: g.mentalIds, s: g.shockIds, sub: g.servantSubs };   // 従者の身代わりは本投票の判定を借りる（終わったら元に戻す）
      g.eliminated = pre.slice(); g.mentalIds = []; g.shockIds = [];
      ONW.vote.applyServantSubstitution(g);
      executed = g.eliminated.slice(); subs = (g.servantSubs || []).slice();
      g.eliminated = keep.e || []; g.mentalIds = keep.m || []; g.shockIds = keep.s || []; g.servantSubs = keep.sub || [];
    }
    // 死因「狩猟」: キツネ狩りの1票で吊られた狐系だけ（最多得票でもあった狐系は通常の「追放」。
    // 従者の身代わりで生き残った狐系・身代わりになった従者は「狩猟」にならない）
    const huntIds = huntTargets.filter((id) => executed.includes(id) && !foxTop.includes(id));
    const huntBy = {};
    huntIds.forEach((id) => { huntBy[id] = hunts.filter((h) => h.target === id).map((h) => h.hunter); });
    // 成功: 投票先の狐系が実際に追放されたキツネ狩り（最多得票での追放も含む。身代わりで生き残ったら成功ではない）。
    // 成功したキツネ狩りは通常投票・魔界公爵追放会議で2票になる（vote.js / demon_duke.js がこの記録を読む）
    const success = {};
    hunts.forEach((h) => { if (executed.includes(h.target)) success[h.hunter] = h.target; });
    g.kitsuneHunterHunt = { success, huntIds: huntIds.slice(), huntBy };
    g.voteKind = prevKind;
    return { counts, topIds, executed, subs, huntIds, huntBy, success };
  }
  /** 全員に見せる「妖狐投票の結果」: 得票数（多い順）と追放された人 */
  function view(g, r) {
    const nm = (id) => (g.players.find((p) => p.id === id) || {}).name || "?";
    return {
      counts: Object.entries(r.counts).sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ id, name: nm(id), n })),
      executed: r.executed.map((id) => ({ id, name: nm(id), sub: r.subs.some((x) => x.servant === id), hunt: (r.huntIds || []).includes(id) })),
    };
  }
  /** 妖狐投票での CPU の投票先。妖狐だと分かっている人・占い師が妖狐と報告した人に入れ、いなければ生きている他の人からランダム。
   *  背徳者は知っている妖狐には入れない（妖狐が生き残れば乗っ取りでいっしょに勝てる） */
  function cpuTarget(g, p) {
    const dead = new Set(g.deadIds || []), others = g.players.map((q) => q.id).filter((id) => id !== p.id && !dead.has(id));
    if (!others.length) return null;
    const known = ((g.cpuInfo || {})[p.id] || {}).known || {};
    // キツネ狩りCPU: 狐系だと分かっている相手（子狐・黒狐・狐狼・狐憑きを含む）を狙う（1票で追放できるため）。
    // それ以外のCPUは従来どおり妖狐と分かっている相手だけ（子狐などに入れても追放できない）
    const hunter = !!(ONW.kitsuneHunter && ONW.kitsuneHunter.active(g, p.id));
    const foxRoles = hunter ? ONW.kitsuneHunter.TARGET_ROLES : ["fox"];
    const asFox = others.filter((id) => foxRoles.includes(known[id]) || (g.cpuClaims || []).some((c) => foxRoles.includes(c.role) && c.target === id && c.from !== p.id));
    const mine = g.currentRoles[p.id] === ONW.ROLE.FANATIC;
    const pool = mine ? others.filter((id) => known[id] !== "fox") : others;
    const cand = mine ? pool : (asFox.length ? asFox : pool);
    return cand.length ? ONW.utils.randomChoice(cand) : null;
  }
  /** 追放された人の札の文字: 身代わりになった従者は「身代わり」、キツネ狩りの1票で吊られた狐系は「狩猟」、それ以外は「追放」 */
  const labelOf = (g, id) => ((g.foxVote && g.foxVote.subs) || []).some((x) => x.servant === id) ? "身代わり"
    : (((g.foxVote && g.foxVote.huntIds) || (g.kitsuneHunterHunt && g.kitsuneHunterHunt.huntIds) || []).includes(id) ? "狩猟" : "追放");

  /** 追放の演出の予定（全員の画面に送る）: ids = 追放される人 / subs = 身代わり / chain = 連鎖で死ぬ人（恋人の心中・キューピッドと背徳者の後追い。ONW.deathPlan = 昼中死亡と同じ連鎖）/ ms = 演出が終わるまでの時間。
   *  追放された人が誰もいなければ null（票数だけ出てカードはめくれない） */
  function plan(g, r) {
    const ids = (r.executed || []).slice();
    if (!ids.length) return null;
    const chain = ONW.fox.chainView(g, ids, "foxvote");
    const depth = Math.max(0, ...chain.map((e) => e.depth || 1));
    const ms = (( r.subs || []).length ? 2200 : 0) + 700 + ids.length * 380 + 1400 + depth * 2200 + 900;   // 身代わりがあるときは、先にご主人のカードがめくれそうになる分(2.2秒)が足される   // 札が🦊にめくれる → 灰色 → 連鎖の段ごとにめくれる（ONW.fox.playChain と同じ間隔）
    return { ids, subs: (r.subs || []).map((x) => ({ servant: x.servant, master: x.master, role: g.currentRoles[x.servant] })), chain, ms, huntIds: (r.huntIds || (g.kitsuneHunterHunt && g.kitsuneHunterHunt.huntIds) || []).slice() };
  }
  /** 追放を実行する（昼中死亡と同じ扱い: net.killPlayer が 霊界・恋人の心中・従者・キューピッド・背徳者の後追い まで面倒を見る）。
   *  追放された妖狐は投票権と勝利条件を失い、そのあとの本投票の候補にも入らない（killPlayer が票を消す） */
  function execute(g, pl) {
    (pl ? pl.ids : []).forEach((id) => { if (!(g.deadIds || []).includes(id)) ONW.net.killPlayer(id, null, "foxvote"); });
  }
  /** 全員の画面で: 追放された人のカードが🦊（身代わりは「身代わり」）にめくれて灰色になり、連鎖で死ぬ人が同じ深さごとに「心中」「後追い」にめくれる。
   *  カードのめくれ方は 呪殺（待機時間・昼の呪殺 = ONW.fox）と同じ作り */
  function play(f, SK) {
    const ids = f.ids || [], subs = f.subs || [], off = subs.length ? 2200 : 0;
    const subOf = (id) => subs.find((x) => x.servant === id);
    // 従者の身代わり（本投票の結果発表と同じ見せ方）: ご主人のカードがめくれそうになって揺れる → 従者のカードが本当の役職（従者）で表になる。ご主人のカードはめくれない
    subs.forEach((x) => {
      const mk = `p:${x.master}`, sk = `p:${x.servant}`;
      SK.later(() => { SK.alm[mk] = true; SK.paint(SK.G()); }, 300);
      SK.later(() => { delete SK.alm[mk]; SK.up[sk] = x.role || "servant"; SK.glow[sk] = true; SK.paint(SK.G()); }, 2200);
      SK.later(() => { SK.dead[sk] = true; SK.badge[sk] = "身代わり"; delete SK.glow[sk]; SK.paint(SK.G()); }, 2200 + 1400);
    });
    ONW.fox.playChain(f.chain || [], off + 700 + ids.filter((id) => !subOf(id)).length * 380 + 1400, SK);
    ids.filter((id) => !subOf(id)).forEach((id, i) => {   // 追放された妖狐: 🦊の面にめくれて灰色
      const k = `p:${id}`;
      SK.later(() => { SK.up[k] = SK.FOXX_MARK; SK.glow[k] = true; SK.paint(SK.G()); }, off + 700 + i * 380);
      SK.later(() => { SK.curse[k] = SK.FOXX_MARK; SK.badge[k] = (f.huntIds || []).includes(id) ? "狩猟" : "追放"; delete SK.glow[k]; SK.paint(SK.G()); }, off + 700 + i * 380 + 1400);   // キツネ狩りの1票で吊られた狐系は札「狩猟」（flash に huntIds を載せるのは net.js 側）
    });
  }
  /**
   * 妖狐投票の票数の演出（追放の演出より前に流す。全員の画面）。fx = { first, go, pg, ex, fa }:
   *   first = 最初に出す票数（御乱心がいれば書き換え前・いなければペンギンが滑る前）[{id,c}] / go = { list, steps }（御乱心。ONW.goranshin.resultData と同じ形。なければ null）/ pg = { slides, steps }（ペンギンの滑り。なければ null）/ ex = { exchanges, steps }（交換者の入れ替え。なければ null）/
   *   fa = { list, steps }（妖精さんのバリア。ONW.fairy.resultData と同じ形。なければ null）
   * 流れ: 「N票」が1枚ずつ出る → ペンギンが滑る → 交換者が入れ替える → 🧚が来て票を1減らす（本投票の結果発表と同じ順・同じ動き。字幕なし）→ 票数の札を外す。戻り値 = かかる時間(ms)
   */
  const SHOW_MS = 350, HOLD_MS = 1000, END_MS = 1000;   // 票数を1枚ずつ出す間隔 / 出し終えてから動き出すまで / 動き終えて札を外すまで
  function playCounts(fx, SK) {
    const R = Object.create(SK);
    R.P = (id) => `p:${id}`; R.t = 0;
    const first = (fx.first || []).filter((c) => c.c > 0).sort((a, b) => b.c - a.c);
    first.forEach((c, i) => R.later(() => { R.badge[`p:${c.id}`] = `${c.c}票`; R.paint(R.G()); }, i * SHOW_MS));
    R.t = first.length * SHOW_MS + HOLD_MS;
    if (fx.go && ONW.goranshin) ONW.goranshin.run2(R, fx.go, false);   // 御乱心: 一番先（本投票の結果発表と同じ順。字幕は出さない）
    if (fx.sh && ONW.sheepMadman) ONW.sheepMadman.run2(R, fx.sh, false);   // 羊の狂人: 御乱心の直後（本投票の結果発表と同じ順。字幕は出さない）
    if (fx.pg) ONW.penguin.run(R, fx.pg.slides || [], fx.pg.steps || [], false);
    if (fx.ex) ONW.exchanger.run(R, fx.ex.exchanges || [], fx.ex.steps || [], false);
    if (fx.fa && ONW.fairy) ONW.fairy.run(R, fx.fa, false);   // 妖精さん: 交換者のあと（本投票の結果発表と同じ順。字幕は出さない）
    const ids = new Set();
    if (fx.go) (fx.go.steps || []).forEach((st) => (Array.isArray(st) ? st : []).forEach((c) => ids.add(c.id)));   // 御乱心で増えた票数の札も外す
    if (fx.sh) (fx.sh.steps || []).forEach((st) => (Array.isArray(st) ? st : []).forEach((c) => ids.add(c.id)));   // 羊の狂人で増えた票数の札も外す
    [fx.first || [], ...((fx.pg && fx.pg.steps) || []), ...((fx.ex && fx.ex.steps) || [])].forEach((st) => (Array.isArray(st) ? st : []).forEach((c) => ids.add(c.id)));
    if (fx.pg) (fx.pg.steps || []).forEach((st) => st.forEach((c) => ids.add(c.id)));
    if (fx.fa) (fx.fa.steps || []).forEach((st) => (Array.isArray(st) ? st : []).forEach((c) => ids.add(c.id)));   // バリアで減った票数の札も外す
    R.later(() => { ids.forEach((id) => { if (/^\d+票$/.test(R.badge[`p:${id}`] || "")) delete R.badge[`p:${id}`]; }); R.paint(R.G()); }, R.t + 700);
    return R.t + END_MS;
  }
  /** playCounts にかかる時間(ms。動きを減らさない場合)。ホストが追放までの待ち時間に足す */
  const countsMs = (fx) => (fx.first || []).filter((c) => c.c > 0).length * SHOW_MS + HOLD_MS + (fx.go && ONW.goranshin ? ONW.goranshin.ms(fx.go) : 0) + (fx.sh && ONW.sheepMadman ? ONW.sheepMadman.ms(fx.sh) : 0) + (fx.pg ? ONW.penguin.ms(fx.pg.slides) : 0) + (fx.ex ? ONW.exchanger.ms(fx.ex.exchanges) : 0) + (fx.fa && ONW.fairy ? ONW.fairy.ms(fx.fa) : 0) + END_MS;
  ONW.foxVote = { living, triggers, needed, resolve, view, cpuTarget, labelOf, plan, execute, play, playCounts, countsMs, huntVotes };
})(window.ONW);
