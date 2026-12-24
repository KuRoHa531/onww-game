/**
 * シャッフラー（マイクラ版 SHUFFLER を参考）: 第三陣営。
 * 夜に「自分を含む」プレイヤー1人を選ぶ。朝に山札から1枚を引いてめくり、選んだ人のカードの上に置く（＝その人の役職が引いたカードの役職に変わる）。
 *   ・山札 = 「一部を除いたランダムな役職」（マイクラ版 shufflerEligibleRoles と同じ考え方。除外は ONW.shuffler.BLOCKED）。
 *   ・「カードの上に置いた」記録は g.shufflerMarks[置かれたカードのID] = { by: シャッフラーのカードID, role: 引いた役職 }（席のカードIDで持つ）。
 *     印はプレイヤー（席）につく。カードが怪盗・いたずらっ子・墓荒らしなどで人から人へ動いても、印は動かず元の席に残る（state.js の keepMarksOnSeat。2026-11-17 修正）。置いたシャッフラーのカード(by)は役職なので、カードについて動く。
 *     選んだ「人」ではなく「置かれたカード」で追うので、置いたあとにそのカードが別の人の手に渡れば、渡った先の人がシャッフラーの対象になる（本家は選んだプレイヤー単位。カードが動いた場合だけ違う）。
 *     自分自身も選べる: 自分のカードの上に置く（by = そのカード自身）。役職は変わるのでシャッフラーではなくなるが、カードの印で「自分を変化させたシャッフラー」と分かる。
 *     上書きされた（ドッペル・グレムリンのコピー・別のシャッフラーが上に置いた）カードの印は消える。陣営の乗っ取りは 3of4。
 *     結果画面の「(+シャッフラー)」は g.shufflerStamp（置かれた段階と、印の付いたカードが動いたあとの段階。state.js ONW.shufflerStamp）で付く。印の記録には置かれる前の役職(from)と置かれた時点の持ち主(to)も残す。
 *   ・処理順（docs/role-process-order.md）: … → ドッペルゲンガー → シャッフラー → グレムリン → (マティアス) → 怪盗 → いたずらっ子 …。Web版の夜の段階は seer → relic → doppel → shuffler → gremlin → robber → tm。
 *   ・夜の能力なので新聞に載る（ONW.newsNote）。墓荒らし・ドッペルで手にした場合は朝のうちに選べる（morning）。
 *   ・夜の能力は「夜に配られた役職の持ち主(人間)」が使う。そのときカードが怪盗などで別の人に移っていても、記録は「いまそのカードを持っている人」に書く（ONW.shuffler.holderOf）。
 *  ・複数のシャッフラー（2026-10-16）: 同じカードに複数のシャッフラーが置くと印は重なって全部残る（g.shufflerMarks[カードID] は配列）。判定は最終盤面の役職で、同じ人のシャッフラーどうし・村人陣営/人狼陣営に変化させた組どうしは運命共同体（groupsOf。1組でも失敗したらグループ全員失敗）。変化させたシャッフラーが上書きされた印は無効（残りの有効な印があれば消えない）。
 *  ・同じ役職の夜の順番は人間もCPUもランダム（net.js の runNightStage）。
 * 実装の進み具合は _wip/シャッフラー_依頼文.txt を参照。
 *  1of4: 登録・夜の選択(自分も可)・山札から引いて上に置く確定ロジック・役職移動への追従・ルールコード・処理順メモ【済】 / 2of4: 朝の演出(山札→めくる→カードの上に置く)・情報確認・再入室・結果画面の「(+シャッフラー)」【済。選ばれた人への通知と演出(待機時間)は、マイクラ版に合わせて廃止】 / 3of4: 酔い(覚めたあと)・昼のうち(昼に選ぶ演出)・陣営の乗っ取りと勝敗(失敗条件)【済。選ばれた人への通知は廃止】 / 4of4: CPU(発言/CO・投票判断。選ばれたときの認識は廃止＝元の役職のつもりのまま)・COボタンの結果開示・闇鍋シナジー(後覚者)・wiki・総合テスト【済】
 */
(function (ONW) {
  const R_ = () => ONW.ROLE.SHUFFLER;
  const LIFT = 550, FLIP = 800, FLY = 950, LAND = 750, HOLD = 1600;   // 朝の演出の長さ(ms): 山札から浮く → めくれる → 飛んで重なる → 片づける
  const nm = (g, id) => (g.players.find((q) => q.id === id) || {}).name || "?";
  /** 山札に入らない役職（マイクラ版 shufflerEligibleRoles の除外を、Web版にある役職に当てはめたもの）。
   *  変化役・夜に誰かを選ぶ/入れ替える役職(占い・怪盗・墓荒らし・いたずらっ子・ドッペル・グレムリン・恋人系・シャッフラー自身など)・マーリン・アサシン・共有者・狂信者は引かれない。
   *  口封じの狂人は、引いたときのターゲット決めと演出を 3of4 で作るまで山札から外す（マイクラ版は入る）。 */
  const BLOCKED = [
    "light_apostle", "dark_avatar", "silver_shadow",
    "spy",   // スパイ（マイクラ版 shufflerEligibleRoles の除外どおり。wiki の山札候補 SHUFFLE_CANDIDATE_KEYS にも入っていない）
    "seer", "mad_seer", "fake_seer", "robber", "relic_robber", "troublemaker",
    "doppelganger", "love_tanner", "freeter", "visitor", "exposed_madman",
    "gremlin", "pure_lover", "evil_woman", "cupid", "heartbreaker", "shuffler",
    "assassin", "merlin", "mason", "cultist",
    "muzzle_madman", "watchdog", "seal_madman",
    "eraser_wolf",   // 抹消の人狼（夜に対象を選ぶ・昼になる前に実行する能力の役職。マイクラ版 shufflerEligibleRoles でも除外）
    "avenger",   // 復讐者（夜に復讐対象を選ぶ役職。マイクラ版 shufflerEligibleRoles の除外どおり）
    "prankster",   // 愉快犯（夜に対象を選ぶ役職。復讐者と同じ扱いで山札から外す。※マイクラ版 shufflerEligibleRoles の確認は 4of4）
    "watcher",   // 静観者（マイクラ版 shufflerEligibleRoles の除外どおり。静観者のカードは交換・コピー・変化されない）
    "priest", "mad_priest",   // 神官・狂った神官（マイクラ版 shufflerEligibleRoles の除外どおり。wiki の山札候補にも入っていない）
    "mimic_wolf", "mirage_wolf",   // 模倣の人狼・蜃気楼の人狼（マイクラ版 shufflerEligibleRoles の除外どおり。wiki の山札候補 SHUFFLE_CANDIDATE_KEYS にも入っていない）
    "kitsune_wolf",   // 狐狼（作者指定 2026-12-10: シャッフラー候補から除外）
    "kogitsune",   // 子狐（作者指定 2026-12-10: シャッフラー候補から除外）
    "kitsune_hunter",   // キツネ狩り（作者指定 2026-12-11: シャッフラー候補から除外）
    "black_fox",   // 黒狐（作者指定 2026-12-11: シャッフラー候補から除外）
    "proxy_agent",   // エージェント（作者指定 2026-12-12: シャッフラー候補から除外）
    "twins", "twins3", "twins4", "twins5", "twins6", "twins7", "twins8", "twins9", "twins10", "twins11", "twins12",   // 双子・三つ子以上（作者指定 2026-12-12: シャッフラー候補から除外）
    "clone",   // クローン（マイクラ版 shufflerEligibleRoles の除外どおり）
    "bartender",   // バーテンダー（開始時にカクテルを渡す役職で、夜の能力はない。マイクラ版 shufflerEligibleRoles の除外どおり。Web版 BLOCKED への転記漏れだったため 2026-12-09 作者決定で追加）
    "carmen",   // カルメン（夜に囁く相手を選ぶ役職。マイクラ版 shufflerEligibleRoles の除外どおり。同上）
    "cosplayer",   // コスプレイヤー（夜に山札から選んで自分の役職を変える役職。ドッペル・グレムリンと同じ扱い。マイクラ版 shufflerEligibleRoles の除外どおり。同上）
    "major",   // 少佐（夜に救済先を選ぶ役職。マイクラ版 shufflerEligibleRoles の除外どおり。同上）
    "reverser",   // 反転者（夜に反転を付ける相手を選ぶ役職。マイクラ版 shufflerEligibleRoles の除外どおり。同上）
    "matthias", "daughter",   // マティアス・娘ちゃん（マイクラ版 shufflerEligibleRoles が両方とも除外。娘ちゃんは内部専用役職）
    "chesed",   // ケセド（マイクラ版 shufflerEligibleRoles の除外どおり。夜に2人を選ぶ役職）
    "nanoka",   // なのか（マイクラ版 shufflerEligibleRoles の除外どおり。形態3種は除外しない＝山札に入る。形態が置かれたら対象は state.js の assignDerived で割り当てる）
    "command_wolf",   // 統率の人狼（マイクラ版 shufflerEligibleRoles の除外どおり）
    "elfrinde",   // エルフリンデ（マイクラ版 shufflerEligibleRoles の除外どおり。夜に封印する役職）
    "sam",   // サム（マイクラ版 shufflerEligibleRoles の除外どおり。ホタルが変身した姿の内部専用役職。ホタル自体は山札に入る）
    "mercenary",   // 傭兵（マイクラ版 shufflerEligibleRoles の除外どおり。夜に護衛対象を選ぶ役職）
    "magician",   // 魔法使い（マイクラ版 shufflerEligibleRoles の除外どおり）
    "wagerer",   // 勝負師（マイクラ版 shufflerEligibleRoles の除外どおり）
    "apprentice_seer",   // 見習いの占い師（マイクラ版 shufflerEligibleRoles の除外どおり）
    "lookout",   // 見張り番（マイクラ版 shufflerEligibleRoles の除外どおり）
    "agitator",   // 煽動者（マイクラ版 shufflerEligibleRoles の除外どおり。夜に煽る相手を選ぶ役職）
    "mad_agitator",   // 狂った煽動者（マイクラ版 shufflerEligibleRoles の除外どおり。煽動者と同じ）
    "rabbit_madman",   // 兎の狂人（マイクラ版 shufflerEligibleRoles の除外どおり。干支狂人のうち兎・龍・犬が除外）
    "dragon_madman",   // 龍の狂人（同上）
    "dog_madman",   // 犬の狂人（同上）
    "screw_gum",   // スクリューガム（マイクラ版 shufflerEligibleRoles の除外どおり）
    "trap_master",   // 罠師（マイクラ版 shufflerEligibleRoles の除外どおり。夜に罠を仕掛ける相手を選ぶ役職）
    "patch",   // パッチ（マイクラ版 shufflerEligibleRoles の除外どおり。夜に自動で墓地と交換する役職）
    "jester_ghost",   // 道化の怨霊（マイクラ版 shufflerEligibleRoles の除外どおり。夜に恨み対象を選ぶ役職）
    "telepathist",   // テレパシスト（マイクラ版 shufflerEligibleRoles の除外どおり。夜に接続先を選ぶ役職）
    "copylist",   // コピリスト（マイクラ版 shufflerEligibleRoles の除外どおり。夜にコピー先を選ぶ役職）
    "oracle",   // 天啓者（作者指定 2026-12-13: シャッフラー候補から除外）
    "nezumi_girl",   // ねずみ娘（作者指定 2026-12-17: シャッフラー候補から除外）
    "cinderella",   // シンデレラ（作者指定 2026-12-25: シャッフラー候補から除外）
  ];
  /** 山札（引ける役職の一覧）。重複役職（酔っ払い・恋人）は役職ではないので入らない。OFFのベータ役職（アドオン設定）も引けない */
  function pool() {
    return Object.keys(ONW.ROLE_INFO || {}).filter((r) => !BLOCKED.includes(r) && r !== ONW.ROLE.DRUNK && r !== ONW.ROLE.LOVER && r !== ONW.ROLE.AMNESIA && (!ONW.addons || (ONW.addons.roleEnabled(ONW.game, r) && ONW.addons.betaGroupOf(r) !== "dup")));   // 重複役職（記憶喪失等）は山札に入らない
  }
  /** 山札から1枚引く（乱数は ONW.utils.randomChoice。テストでは差し替える）。
   *  裏ルール（2026-10-16）: ①変化させる人の「いまの役職」と同じ役職は引かない（from）。②自分自身を変化させるときは、人狼陣営の役職は引かない（自分が人狼陣営になると人狼陣営の負けが確定してしまうため）。
   *  いたずらっ子などで、置いたあとに役職が動いた場合はこの制限の対象外（引くときだけの制限） */
  function draw(from, self) {
    const p = pool().filter((r) => r !== from && !(self && teamOfRole(r) === ONW.TEAM.WOLF));
    return p.length ? ONW.utils.randomChoice(p) : ONW.ROLE.VILLAGER;
  }
  /** カードID("P:ID" / 墓地 "G:番号")を、いま持っている人（墓地にあるなら "g:番号"）。役職が動いていなければ本人 */
  function holderOfCard(g, cardId) {
    if (!g.cards) return String(cardId).slice(2);
    const k = Object.keys(g.cards.at).find((x) => g.cards.at[x] === cardId);
    return k || String(cardId).slice(2);
  }
  /** 夜に配られた役職(人間 id が最初に持っていたカード)を、いま持っている人 */
  const holderOf = (g, id) => holderOfCard(g, "P:" + id);
  /** カードの上の印の一覧（重ね置きで複数。旧形式の単体オブジェクトも配列として扱う） */
  const marksOf = (g, card) => { const x = (g.shufflerMarks || {})[card]; return Array.isArray(x) ? x : x ? [x] : []; };
  /** 印 e（card の上に置かれたもの）が有効か。他人に置いたシャッフラーは、最終盤面でシャッフラーのカードが役職「シャッフラー」のままのときだけ有効（上書きされたら、その人が置いた印は無効）。自分に置いた印は印があるかぎり有効 */
  function markValid(g, card, e) {
    const sh = holderOfCard(g, e.by);
    if (!g.players.some((q) => q.id === sh)) return false;
    return card === e.by || g.currentRoles[sh] === R_();
  }
  /** いま id のカードに「有効なシャッフラーの印」が1つでも残っているか。複数のシャッフラーが同じ人を変化させたときは、片方が上書きされても、もう片方が有効なら印は消えない */
  function tagged(g, id) {
    const card = ONW.cardAt(g, id);
    return marksOf(g, card).some((e) => markValid(g, card, e));
  }
  /** 最終盤面のシャッフラーの [持ち主, 対象(置かれたカードをいま持っている人), 引いた役職, 自分自身か]。有効な印1つにつき1組（同じ人を複数のシャッフラーが変化させていれば、同じ対象の組が複数並ぶ）。
   *  他人に置いたシャッフラーは、最終盤面でシャッフラーのカードが役職「シャッフラー」のままのときだけ（上書きされたら無効）。自分に置いたシャッフラーは印があるかぎり有効 */
  function picks(g) {
    const out = [], m = g.shufflerMarks || {}, isP = (id) => g.players.some((q) => q.id === id);
    Object.keys(m).forEach((card) => {
      const th = holderOfCard(g, card);
      if (!isP(th)) return;
      marksOf(g, card).forEach((e) => {
        if (!markValid(g, card, e)) return;
        out.push([holderOfCard(g, e.by), th, e.role || null, card === e.by]);
      });
    });
    return out;
  }
  /** h(持ち主)が置いたシャッフラーの記録（なければ null） */
  const picksOf = (g, h) => picks(g).find((x) => x[0] === h) || null;
  /** 実行: 山札から1枚引いて、t のカードの上に置く（t の役職が引いた役職になる）。holder = いまシャッフラーのカードを持っている人。戻り値 = { target, role, from }
   *  元の役職(from)は結果画面の役職の流れ（roleTrail）にも残る。 */
  function shuffle(g, holder, t) {
    const by = ONW.cardAt(g, holder), from = g.currentRoles[t], role = draw(from, t === holder);
    ONW.shufflerPlace(g, t, role, by);
    if (t === holder && ONW.noteKnownRole) ONW.noteKnownRole(g, holder, role);   // 自分に置いたシャッフラー本人は新しい役職を知っている（本人通知の宛先判定用）
    if (t === holder && ONW.magician) ONW.magician.trySteal(g, holder, role, "shuffler", "auto");   // 魔法使い: 自分を変化させたときだけ奪われる（他人を変化させたときは奪われない。マイクラ版 night.js の self 条件。docs/magician.md）
    return { target: t, role, from };
  }
  /** 結果画面の役職の流れ: shuf の付いた段階（net.js が g.shufflerStamp から付ける）に「(+シャッフラー)」を付ける。恋人の印のあとに並べる */
  function tagSegs(segs) {
    segs.forEach((sg) => { if (sg.shuf) sg.tags = [...(sg.tags || []), { t: "(+シャッフラー)", k: "shuffler" }]; delete sg.shuf; });
    return segs;
  }
  const rnOf = (r) => ONW.roles.getInfo(r).name;
  // ---- 勝敗（マイクラ版 vote.js の shufflerFailsByDeathRule / enforceShufflerFailureRules / 乗っ取り勝利 を、Web版の席の印(picks)に当てはめたもの）----
  //  ・失敗条件: 追放・死亡しないと勝てない役職（てるてる・一目惚れしてるてる・賞金稼ぎ）以外に変化させたのに、変化させた対象が死亡したら、シャッフラー陣営（シャッフラーと対象）は勝てない。
  //    村人陣営・人狼陣営の役職に変化させた場合は、シャッフラー本人が死亡しても失敗。自分に変化させた場合は、自分が変化後の役職として死亡すれば失敗。
  //  ・乗っ取り勝利: 失敗していない組で、対象が（変化後の役職として）勝利していれば、シャッフラーと対象が「シャッフラー勝利」。元の勝者のうち、この2人以外は敗北（追加勝利の役職・勝ち組などは通常どおり）。
  //  ・勝ち組に変化させた場合は、勝ち組は必ず勝つので乗っ取りにはせず、シャッフラーが（本人も対象も死亡していなければ）追加で勝利する。
  //  ・恋人（重複役職）: 恋人陣営が勝っているときは乗っ取らない（恋人 ＞ シャッフラー）。恋人陣営が勝てなかったときは、(+恋人)を持つシャッフラー本人は恋人として判定されて敗北、対象(第三陣営など)だけがシャッフラー陣営として勝てる。対象が(+恋人)の組は乗っ取らない。
  //  ・チキンの逆転（chickenForce）のときも乗っ取らない。
  //  すべてカードの印（picks）で追従するので、昼のうちに怪盗などでカードが動いても、最終盤面のカードの持ち主で判定される。
  const DEATH_WIN = () => [ONW.ROLE.TANNER, ONW.ROLE.LOVE_TANNER, ONW.ROLE.BOUNTY_HUNTER, ONW.ROLE.JESTER_BOMBER, ONW.ROLE.MARTYR];   // 追放・死亡しないと勝てない役職（殉職者も。マイクラ版 DEATH_REQUIRED_TO_WIN_ROLES）（処刑人は入れない: 処刑人に変化させた組は、変化させた人が死亡したら失敗）
  const teamOfRole = (r) => (ONW.roles.getInfo(r) || {}).team;
  const isLv = (g, id) => !!(ONW.isLover && ONW.isLover(g, id));
  /** この組が失敗か。w = 勝者の集合（てるてる系は勝者に入っていれば死亡しても可） */
  function pairFails(g, [sh, th, , self], w, dead) {
    const asg = g.currentRoles[th];
    if (asg === ONW.ROLE.WINNER) return !self && (dead.has(sh) || dead.has(th));   // 勝ち組: 対象は必ず勝つ。シャッフラーだけが死亡条件を見る
    const allowDeath = (DEATH_WIN().includes(asg) || (asg === ONW.ROLE.AGENT && ONW.agent && ONW.agent.commandOf(g, th) === "die")) && w.has(th);   // 死の指令の代行者も「死んで勝った」扱い（マイクラ版 shuffler.js の代行者の特例）
    if (self) return dead.has(th) && !allowDeath;
    if ([ONW.TEAM.VILLAGE, ONW.TEAM.WOLF].includes(teamOfRole(asg)) && dead.has(sh)) return true;
    return dead.has(th) && !allowDeath;
  }
  /** 組を「運命共同体」にまとめる（2026-10-16 ユーザー指定）。次の組は1つのグループになり、1組でも失敗したらグループ全員が失敗する。
   *   ① 同じ人を変化させたシャッフラーどうし（最終盤面のその人の役職で判定。重ね置きの途中の役職は見ない）
   *   ② 村人陣営の役職に変化させた組どうし／人狼陣営の役職に変化させた組どうし（変化先の役職が違っても、陣営が同じなら連動）。第三陣営の役職・勝ち組は陣営では連動しない
   *  異なる陣営の組（村人陣営と人狼陣営など）は、それぞれ別に判定する。戻り値: [ [picks の添字, ...], ... ] */
  function groupsOf(g, ps) {
    const par = ps.map((_, i) => i), find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
    const join = (a, b) => { par[find(a)] = find(b); };
    const sideOf = (pk) => { const r = g.currentRoles[pk[1]], t = teamOfRole(r); return r !== ONW.ROLE.WINNER && (t === ONW.TEAM.VILLAGE || t === ONW.TEAM.WOLF) ? t : null; };
    ps.forEach((pk, i) => ps.forEach((qk, j) => { if (j <= i) return; if (pk[1] === qk[1] || (sideOf(pk) && sideOf(pk) === sideOf(qk))) join(i, j); }));
    const m = new Map(); ps.forEach((_, i) => { const k = find(i); if (!m.has(k)) m.set(k, []); m.get(k).push(i); });
    return [...m.values()];
  }
  /** 勝者の集合 w（追加勝利を足す前）に対して、失敗した組の シャッフラー・対象 を返す（勝ち組の対象は除く）。game.shufflerBan に残す。
   *  グループ（groupsOf）の中に失敗した組が1つでもあれば、そのグループのシャッフラーと対象は全員失敗 */
  function failed(g, w, dead) {
    const ban = new Set(), ps = picks(g);
    groupsOf(g, ps).forEach((idx) => {
      if (!idx.some((i) => pairFails(g, ps[i], w, dead))) return;
      idx.forEach((i) => { const pk = ps[i]; ban.add(pk[0]); if (!pk[3] && g.currentRoles[pk[1]] !== ONW.ROLE.WINNER) ban.add(pk[1]); });
    });
    g.shufflerBan = [...ban];
    return ban;
  }
  /** 乗っ取り勝利: 追加勝利まで足した最終の勝者 game.winnerIds を見て、成立する組の ID（シャッフラーと対象）を返す。なければ null。game.shufflerBan は失敗した人 */
  function takeover(g) {
    if (g.chickenForce) return null;
    if ((g.winTeams || []).includes("恋人陣営")) return null;   // 恋人陣営が勝っているときは、シャッフラー陣営は勝てない（恋人 ＞ シャッフラー）
    const w = new Set(g.winnerIds || []), ban = new Set(g.shufflerBan || []), ids = new Set(), pairs = [];
    picks(g).forEach(([sh, th, role, self]) => {
      if (ban.has(sh) || ban.has(th) || isLv(g, th)) return;   // 変化させた対象が恋人(重複役職)なら乗っ取らない
      if (g.currentRoles[th] === ONW.ROLE.WINNER || !w.has(th)) return;
      if (!isLv(g, sh)) ids.add(sh);   // (+恋人)と(+シャッフラー)の両方を持つシャッフラー本人は、恋人として判定される（恋人 ＞ シャッフラー）。恋人陣営が勝てなかったなら、本人はシャッフラー陣営としても勝てない。対象だけが勝つ
      ids.add(th); pairs.push({ sh, th, role: g.currentRoles[th], self });
    });
    return pairs.length ? { ids: [...ids], pairs } : null;
  }
  /** 勝ち組に変化させた組: 失敗していなければ、シャッフラーも追加で勝利（勝者の集合 w に足す）。足した人を返す */
  function addWinnerPairs(g, w) {
    const ban = new Set(g.shufflerBan || []), add = [];
    picks(g).forEach(([sh, th, , self]) => {
      if (self || g.currentRoles[th] !== ONW.ROLE.WINNER || ban.has(sh) || isLv(g, sh)) return;
      if (!w.has(sh)) { w.add(sh); add.push(sh); }
    });
    return add;
  }
  /** 結果の説明文（乗っ取り勝利） */
  function takeoverText(g, tk, base) {
    const nm2 = (id) => nm(g, id);
    const parts = tk.pairs.map((x) => x.self ? `${nm2(x.sh)} は自分を「${rnOf(x.role)}」に変化させ、その役職として勝利しました。` : `シャッフラー ${nm2(x.sh)} が ${nm2(x.th)} を「${rnOf(x.role)}」に変化させ、${nm2(x.th)} が勝利条件を満たしました。`);
    return `${parts.join(" ")}シャッフラーと変化させた人の勝利です。${base ? `（元の勝敗: ${base}）` : ""}`;
  }
  function failText(g, ban) { return ban.length ? `シャッフラーの陣営の ${ban.map((id) => nm(g, id)).join("、")} は、死亡条件を満たせず勝利できませんでした。` : ""; }

  ONW.shuffler = { BLOCKED, pool, draw, holderOf, holderOfCard, picks, picksOf, tagged, groupsOf, shuffle, tagSegs, failed, takeover, addWinnerPairs, takeoverText, failText };

  // ---- CPUの夜の行動: 自分を含む1人をランダムに選ぶ（デバッグの指定があればそれ。自分も指定できる） ----
  function cpuRun(n, p, label, cur, rid) {
    const g = n.g, f = n.forced(p), i = n.infoOf(p.id);
    const ok = (id) => id && g.players.some((q) => q.id === id);
    const t = ok(f.player) ? f.player : n.pick(g.players).id;   // t = 選んだ席（文章・ログ・記録はこの席で出す）
    const ch = ONW.watcher.shiftChain(g, p.id, t, null, [holderOf(g, p.id)]), ta = ch.to;   // 静観者を選んだら、実際に変化させる席は別の人（ずれた先がまた静観者ならさらに別の人。選んだ本人には静観者を選んだように見える。docs/watcher.md）
    if (!ta) {   // 移す先がなければ変化しない（静観者を選んだことは「能力を使われた」に数える）
      if (!cur) { i.mode = "shuffler"; i.target = t; }
      i.keyFail = { kind: "shift", target: t };
      n.hold(p.id, ONW.watcher.noneLine("変化"));
      return;
    }
    const why = ONW.keymaster.gate(g, holderOf(g, p.id), [ta]);   // 鍵師のロック: 自分の席か選んだ人の席がロック中なら🔒に弾かれて失敗（山札からは引かない）
    if (why) {
      if (!cur) { i.mode = "shuffler"; i.target = t; }
      i.keyFail = { kind: why, target: t };
      n.hold(p.id, ONW.keymaster.fail(g, holderOf(g, p.id), why, "交換", [t], `${label} ${p.name}`));
      ONW.watcher.keyFailShown(g, holderOf(g, p.id), [t], [ta]);
      return;
    }
    if (ONW.moses) ONW.moses.before(g, p.id, [], [t]);   // モーゼス: 置かれた新しいモーゼスは0票から（touch で+1しない）
    if (ONW.dragonMadman) ONW.dragonMadman.before(g, p.id, [ta], [t]);   // 龍の狂人: 役職が変わる前に、実際に効く席で逆鱗を判定する（変化前の役職で判定）
    const r = shuffle(g, holderOf(g, p.id), ta), shown = ONW.shownRole(r.role);
    i.shuffle = { target: t, role: shown };   // 発言(cpuClaim)・投票(cpuVoteScore)が使う。朝に墓荒らし・ドッペルで手にした連鎖(cur)でも、本人の怪盗などの記録(mode / target)は上書きしない
    if (!cur) { i.mode = "shuffler"; i.target = t; }
    i.known[t] = shown;   // 引いたカードを見たので、その人の役職（いまの役職）を知っている
    if (t === p.id) i.shuffledTo = shown;   // 自分に置いたとき: 自分はもうその役職（発言・投票はその役職として行う。cpu.js の plan / selfRole）
    g.nightLogsAll.push(ONW.watcher.hopLine(ch, `${label} ${p.name}`, (id) => nm(g, id), (x) => `${x} をランダムな役職に変化させよう`, (x) => `${x} をランダムな役職に変化させよう`, (x) => `${x} をランダムな役職「${n.rn(r.role)}」に変化させました。`) || `${label} ${p.name} は ${nm(g, t)} をランダムな役職「${n.rn(r.role)}」に変化させました。`);   // 静観者にずれたときは「〇〇をランダムな役職に変化させようとしましたが、静観者だったため△△を…に変化させました。」
    n.hold(p.id, `${nm(g, t)} をランダムな役職「${n.rn(shown)}」に変化させました。`);   // 人間なら昼の情報確認に残る文（CPUも同じ文を残す）
    n.ob(p.id, [t]);
    n.nn(rid);
  }
  /** CPUのシャッフラーの発言: 本家「COのみ」ルールで35%（CPUごとに1回だけ抽選）は本当にCO（「〇〇 を △△ に変化させました。」）、残りは騙り。選んだ結果を知らない（怪盗で奪った等）ときは本当のCOはしない。
   *  自分に置いたCPUは、もうその役職なので cpu.js の plan が置いた役職として振る舞う（このフックは呼ばれない） */
  function cpuClaim(k, g, p, r, i, c) {   // 第三陣営の役職は名乗らない: 必ず他の村役職を騙る（本当のCOはしない）
    const pl = k.coverLie(g, p, r); c.co = pl.co; c.result = pl.result;
  }
  /** CPUのシャッフラーの投票（マイクラ版 cpu.js の shufflerTarget の加点に合わせる）: 変化させた相手は、追放・死亡しないと勝てない役職（てるてる・一目惚れしてるてる）に変化させたときだけ狙い、
   *  それ以外は死亡すると失敗なので票を入れない（ONW.shuffler.failed の条件と同じ） */
  function cpuVoteScore(k, g, p, q, i) {
    if (!i.shuffle || i.shuffle.target !== q.id || q.id === p.id) return 0;
    return [ONW.ROLE.TANNER, ONW.ROLE.LOVE_TANNER, ONW.ROLE.BOUNTY_HUNTER, ONW.ROLE.JESTER_BOMBER, ONW.ROLE.MARTYR].includes(i.shuffle.role) ? 100 : -100;
  }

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
    if (fin === "shuffler" && ONW.cardAt) {
      const myCard = ONW.cardAt(g, id);
      for (const [cardId, list] of Object.entries(g.shufflerMarks || {})) {
        const arr = Array.isArray(list) ? list : [list];
        if (!arr.some((m) => m && m.by === myCard)) continue;
        if (cardId === myCard) out.push("shuffler_self"); else out.push("shuffler_other");
      }
    }
    return out;
  }

  ONW.defineRole("shuffler", {
    achievements,   // 実績
    info: { observe: "player", sealTarget: true, deck: 58, name: "シャッフラー", team: ONW.TEAM.THIRD, wakeOrder: 55, sort: 40.5,
      desc: "夜に自分を含むプレイヤーを1人選びます。朝に山札から1枚引いてめくり、選んだ人のカードの上に置きます（その人の役職が、引いたカードの役職に変わります）。引いた役職はあなたに分かります。山札には、変化役・夜に誰かを選ぶ役職・マーリン・アサシン・共有者・狂信者などは入っていません。変化させられた人には知らされません（本人は元の役職のつもりのままです）。自分を変化させたときは変化後の役職として勝利すれば単独勝利、他人を変化させたときは変化させた人が変化後の役職として勝利すれば、シャッフラーと一緒に乗っ取り勝利です。ただし、追放・死亡しないと勝てない役職（てるてる・一目惚れしてるてる）以外に変化させたのに対象が死亡すると失敗、村人陣営・人狼陣営の役職に変化させたときはシャッフラー本人が死亡しても失敗です。複数のシャッフラーがいるときは、同じ人を変化させた全員が、その人の最終的な役職で判定され、1人でも失敗すると全員失敗です。村人陣営の役職どうし・人狼陣営の役職どうしに変化させた組も同じ運命で、1組でも失敗すると、その陣営に変化させた組は全員失敗です（陣営が違う組は別々に判定）。（処理順: 墓荒らし → ドッペルゲンガー → シャッフラー → グレムリン → 怪盗 → いたずらっ子）" },
    groups: { "transform:silver_shadow": 18 },   // 銀色の影の変化先（第三陣営の役職は必ずここに入れる）
    uiNight: {
      action(X) {
        const { later, nowSel } = X;
        return `<p class="night-step__hint">上のテーブルから、<strong>山札から引いたカードを上に置きたい人</strong>のカードを1人分押してください。（<strong>自分も選べます</strong>）<br>朝になると、山札から1枚引いてめくり、選んだ人のカードの上に置きます。その人の役職が引いたカードの役職に変わり、引いた役職があなたに分かります。${later}</p>${nowSel("")}`;
      },
      chainReady: (np) => np === 1,
      chainHow: () => "<strong>カードを上に置きたい人</strong>のカードを押して（自分も選べます）",
    },
    stagePick: { self: true },   // 夜(と朝の連鎖)にカードを押して行動する: プレイヤー1人（自分も選べる）
    cpuNight: { order: 90, stage: "shuffler", chain: true, run: cpuRun },
    cpuClaim, cpuVoteScore,
    // 結果開示(COボタン)の流れ(co.js が kind で引く): 変化させた相手(自分も選べる)を選ぶ → 山札から引いて置いた役職を選ぶ（マイクラ版の「〇〇を△△に変化させました」）
    coResult: {
      kind: "shuffler", targetLabel: "カードの上に置いた相手", roleHint: "のカードの上に置いた（山札から引いた）役職", self: true,
      roleList: () => pool(),   // 山札に入る役職だけを選べる（配役にいない役職も引けるので、配役の一覧ではなく山札）
      pickRole(role, who, s, K) {
        const w = who === "自分" ? "自分を" : `${who} を`;
        if (role === "hide") return [`${w}変化させました。役職は伏せます。`, null, null, "disclose", `${who} → 伏せ`];
        return [`${w} ${K.rn(role)} に変化させました。`, { kind: "shuffler", target: s.target, role }, null, "disclose", `${who} → ${K.rn(role)}`];
      },
    },
    night: {
      kind: "shuffler", order: 10,   // ドッペルゲンガーの次の段階（グレムリンの前）。処理順メモ参照
      complete: (np) => np === 1,
      normalize: (c, players) => ({ players: players.slice(0, 1), graves: [] }),
      resolve(c, p) {
        const g = c.g, nameOf = c.nameOf;
        const t = c.selOf(p).players[0]; if (!t) return;   // t = 選んだ席（文章・演出・ログはこの席で出す）
        const ch = ONW.watcher.shiftChain(g, p.id, t, null, [holderOf(g, p.id)]), ta = ch.to;   // 静観者を選んだら、実際に変化させる席は別の人（ずれた先がまた静観者ならさらに別の人。選んだ本人には静観者を選んだように見える。docs/watcher.md）
        if (!ta) { c.hold(p.id, ONW.watcher.noneLine("変化")); return; }   // 移す先がなければ変化しない（新聞・観測にも載らない）
        const why = ONW.keymaster.gate(g, holderOf(g, p.id), [ta]);   // 鍵師のロック: 自分の席か選んだ人の席がロック中なら失敗。山札から引かず、新聞・観測にも載らない
        if (why) { c.hold(p.id, ONW.keymaster.fail(g, holderOf(g, p.id), why, "交換", [t], `${c.rn(c.eff(p))} ${p.name}`)); ONW.watcher.keyFailShown(g, holderOf(g, p.id), [t], [ta]); c.rev[p.id] = ONW.keymaster.failRev(g, holderOf(g, p.id), p.id); return; }
        if (ONW.moses) ONW.moses.before(g, p.id, [], [t]);   // モーゼス: 置かれた新しいモーゼスは0票から
        if (ONW.dragonMadman) ONW.dragonMadman.before(g, p.id, [ta], [t]);   // 龍の狂人: 役職が変わる前に、実際に効く席で逆鱗を判定する（変化前の役職で判定）
        const r = shuffle(g, holderOf(g, p.id), ta);
        g.nightLogsAll.push(ONW.watcher.hopLine(ch, `${c.rn(c.eff(p))} ${p.name}`, nameOf, (x) => `${x} をランダムな役職に変化させよう`, (x) => `${x} をランダムな役職に変化させよう`, (x) => `${x} をランダムな役職「${c.rn(r.role)}」に変化させました。`) || `${c.rn(c.eff(p))} ${p.name} は ${nameOf(t)} をランダムな役職「${c.rn(r.role)}」に変化させました。`);
        c.hold(p.id, `${nameOf(t)} をランダムな役職「${c.rn(ONW.shownRole(r.role))}」に変化させました。`);
        ONW.observeNote(g, p.id, [t], null, "shuffler");
        ONW.newsNote(g, "shuffler");
        c.rev[p.id] = { kind: "shuffler", target: t, role: ONW.shownRole(r.role) };   // 朝の演出用（2of4 で山札からめくって置く演出にする）
      },
    },
    /** 墓荒らし・ドッペルゲンガーでシャッフラーを手にしたとき（朝のうち）: 自分を含む1人を選べる。朝の時点の盤面で山札から引いて置く */
    morning: {
      run(c) {
        if (!c.players.length) return null;
        const g = c.g, id = c.id, t = c.players[0];
        const ch = ONW.watcher.shiftChain(g, id, t), ta = ch.to;   // 静観者を選んだら、実際に変化させる席は別の人（ずれた先がまた静観者ならさらに別の人。墓荒らし・ドッペル・酔い覚め経由でも同じ）
        if (!ta) return { lines: [ONW.watcher.noneLine("変化")], reveal: null, nextChain: null, failed: true };
        const why = ONW.keymaster.gate(g, id, [ta]);   // 朝のうち(墓荒らし・ドッペル経由)・酔い覚めにもロックは効く
        if (why) { const fl = ONW.keymaster.fail(g, id, why, "交換", [t], `${c.label} ${c.me.name}`); ONW.watcher.keyFailShown(g, id, [t], [ta]); return { lines: [fl], reveal: ONW.keymaster.failRev(g, id, id), nextChain: null, failed: true }; }
        if (ONW.moses) ONW.moses.before(g, id, [], [t]);   // モーゼス: 置かれた新しいモーゼスは0票から
        if (ONW.dragonMadman) ONW.dragonMadman.before(g, id, [ta], [t]);   // 龍の狂人: 役職が変わる前に、実際に効く席で逆鱗を判定する（変化前の役職で判定）
        const r = shuffle(g, id, ta);
        g.nightLogsAll.push(ONW.watcher.hopLine(ch, `${c.label} ${c.me.name}`, c.nameOf, (x) => `${x} をランダムな役職に変化させよう`, (x) => `${x} をランダムな役職に変化させよう`, (x) => `${x} をランダムな役職「${c.rn(r.role)}」に変化させました。`) || `${c.label} ${c.me.name} は ${c.nameOf(t)} をランダムな役職「${c.rn(r.role)}」に変化させました。`);
        const lines = [`${c.nameOf(t)} をランダムな役職「${c.rn(ONW.shownRole(r.role))}」に変化させました。`];
        return { lines, reveal: { kind: "shuffler", target: t, role: ONW.shownRole(r.role) }, nextChain: null };
      },
    },
    // ---- 朝の演出（stage.js の playMorning / morningDur が reveal.kind === "shuffler" のときに呼ぶ。シャッフラー本人の画面）----
    // テーブル中央の山札の一番上のカードが浮く → その場でめくれて引いた役職が見える → 選んだ人のカードの上へ飛んで重なる → 選んだ人のカードが引いた役職で表になる（朝のあいだ表のまま）。
    // 墓荒らし・ドッペルゲンガー経由で朝のうちに選んだとき（stage.onAck）も同じ演出。自分を選んだときは、自分のカードの上に置かれる。
    stageMorning: {
      kind: "shuffler", dur: () => LIFT + FLIP + FLY + LAND + HOLD,
      play(r, SK) {
        const { later } = SK, el = SK.$t(), to = `p:${r.target}`;
        const pile = el.querySelector(".tb-pile .tb-card"), dst = el.querySelector(`[data-k="${to}"] .tb-card`);
        const hide = () => { delete SK.up[to]; delete SK.glow[to]; SK.paint(SK.G()); };   // 置いたカードを裏面に戻す
        if (!pile || !dst || !pile.animate) { SK.show(to, r.role); later(hide, HOLD + 900); return; }   // 山札や席が見つからない・アニメ非対応: 結果だけ出す
        const rp = pile.getBoundingClientRect(), rd = dst.getBoundingClientRect();
        const info = ONW.roles.getInfo(r.role), team = info.team === ONW.TEAM.VILLAGE ? "village" : info.team === ONW.TEAM.WOLF ? "wolf" : "third";
        const ghost = document.createElement("div");   // 山札から引いたカード（裏向きで始まり、めくれて表になる）
        ghost.className = "tb-seat";
        ghost.style.cssText = `position:fixed;left:${rp.left}px;top:${rp.top}px;width:${rp.width}px;height:${rp.height}px;--cw:${rp.width}px;--ch:${rp.height}px;margin:0;padding:0;pointer-events:none;z-index:60;`;
        ghost.innerHTML = `<div class="tb-card" style="width:100%;height:100%"><div class="tb-inner"><div class="tb-back"></div><div class="tb-front tb-team-${team}">${SK.face(r.role)}</div></div></div>`;
        document.body.appendChild(ghost);
        const dx = rd.left - rp.left, dy = rd.top - rp.top;
        ghost.animate([{ transform: "translate(0,0) scale(1)" }, { transform: "translate(0,-14px) scale(1.12)" }], { duration: LIFT, easing: "ease-out", fill: "forwards" });   // ① 山札の一番上が浮く
        later(() => { ghost.classList.add("up"); if (ONW.sound) ONW.sound.se("card_flip"); }, LIFT);   // ② その場でめくれる（引いた役職が見える）。ゴーストカードは stage の席ではないので paint のめくれ検出が効かず、ここで直接めくりSEを鳴らす
        later(() => {                                                                                                                                  // ③ 選んだ人のカードの上へ飛んで重なる
          ghost.animate([
            { transform: "translate(0,-14px) scale(1.12) rotate(0deg)" },
            { transform: `translate(${dx / 2}px,${dy / 2 - 34}px) scale(1.3) rotate(-5deg)`, offset: 0.5 },
            { transform: `translate(${dx}px,${dy}px) scale(1) rotate(0deg)` },
          ], { duration: FLY, easing: "ease-in-out", fill: "forwards" });
        }, LIFT + FLIP);
        later(() => { if (ONW.sound) ONW.sound.se("deal"); SK.show(to, r.role); }, LIFT + FLIP + FLY);                 // ④ 重なったところで、選んだ人のカードが引いた役職で表になる。SE: 引いたカードが席に置かれる（着地の瞬間）
        later(() => ghost.remove(), LIFT + FLIP + FLY + LAND);
        later(hide, LIFT + FLIP + FLY + LAND + HOLD - 200);                       // ⑥ 少し見せたあと、置いたカードが裏面に戻る                    // ⑤ 重ねたカードを片づける（下のカードがすでに同じ役職で表になっている）
      },
    },
    // ---- 選ばれた人の目線 ----
    // マイクラ版と同じく、シャッフラーで役職を変えられた人（人間もCPUも）には、待機時間・昼・酔い覚めのどこでも知らせない。
    // （night.js の tell() は術者にだけ送られ、対象者には送られない。cpu.js の selfPerceivedRole: 本人は変化前の役職のつもりのまま行動・COし続ける。）
    // 実際の役職・結果画面の「(+シャッフラー)」・勝敗は変わる。自分に置いたシャッフラー本人だけは、術者の結果として新しい役職を知っている。
  });
})(window.ONW);
