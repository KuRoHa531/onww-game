/**
 * state.js
 * ------------------------------------------------------------
 * ゲーム全体の「状態（state）」と「役職の定義」だけを持つファイル。
 * ロジックはここには書かず、roles.js / night.js / vote.js 側に置く。
 *
 * 元ネタの Minecraft アドオン（アップロードされた scripts/state.js）には
 * 百種類以上の役職が定義されていた。まずは「箱」を組む段階として、その中の
 * 基本役職だけを、名称・陣営キー・効果説明ともに元データそのまま収録している。
 *   - 役職名: state.js の ROLE_NAME
 *   - 陣営キー: state.js の TEAM（village / wolf / third / none）
 *   - 効果説明: state.js の ROLE_DESC 相当のテキストを転記
 * 元データに存在しない役職（例: 汎用ワンナイト人狼にある「裏切り者/Minion」）は
 * 含めていない。追加役職（鈴の巫女など）は ROLE / ROLE_INFO に追記していけば
 * 拡張できるように設計してある。
 * ------------------------------------------------------------
 */
window.ONW = window.ONW || {};

/**
 * CPUが昼能力を勝手に使うか（役職ID → true）。基本は「使わない」。「この役職のCPUは自動で使うように」と指示があったときだけ、ここに足す。
 * 使わせたいときは、デバッグの「昼能力」タブでリアルタイムに発動する（ONW.net.debugDayAbility）。
 */
window.ONW.CPU_AUTO_DAY = window.ONW.CPU_AUTO_DAY || {};   // 例: { sheriff: true }

/**
 * 人狼モードへの切替の一時停止（作者指示 2026-12-08）: true の間は、設定メニューの「モード設定」を出さず、
 * モード値が人狼モード(ww)になっている部屋・保存データ・引き継ぎデータも、読み込む時点で自動でワンナイト人狼(onw)に戻す。
 * 人狼モード自体のコード（js/ww/）は残してある。再開するときは、このフラグを false にして、
 * js/ui.js の設定メニューで secMode の描画を戻す。
 */
window.ONW.WW_LOCKED = true;

(function (ONW) {

  // 陣営（元データの TEAM キーに合わせる: village / wolf / third）
  ONW.TEAM = {
    VILLAGE: "village",
    WOLF: "wolf",
    THIRD: "third",
  };

  // 役職ID一覧。役職ファイル(js/roles/<役職>.js)の defineRole("<ID>") で ONW.ROLE.<ID大文字> が自動で増える(roles/base.js)。
  // ここに書くのは、役職ファイルを作らない「重複役職」だけ。
  ONW.ROLE = {
    DRUNK: "drunk",   // 重複役職（配役の枚数には数えず、誰か1人に重なる。表示用の役職で、initialRoles/currentRoles には入らない）
    LOVER: "lover",   // 重複役職（恋人）: 配役の枚数には数えず、2人1組でランダムな参加者に重なる。g.loverOf[id] = 相方のid（役職の移動には関係なく、人についている）
    AMNESIA: "amnesia",   // 重複役職（記憶喪失・ベータ役職）: 配役の枚数には数えず、ランダムな参加者に重なる。g.amnesiaOverlay[id] = true（人についている。js/roles/beta/dup/amnesia.js、docs/dup-roles.md）
    CLIENT: "client",   // 重複役職（クライアント）: エージェントの代行先。人についている。g.proxyAgentOf[クライアント席] = エージェント席（js/roles/beta/neutral/proxy_agent.js）
    CHEMICAL: "chemical",   // 重複役職（ケミカル・ベータ役職）: 役職カードを2枚持ち、両方の能力を使える。1人ごとに配役へ1枚追加。g.chemicalOverlay[id] = もう1枚（人についている。js/roles/beta/dup/chemical.js）
  };

  /** 人狼系（人狼判定になる役職）/ 狂人系（人狼陣営だが人狼判定ではない役職） */
  // 役職グループ(人狼系・狂人系・道連れ系・思い込み系・変化先など)の入れ物。中身は各役職ファイル(js/roles/<役職>.js)の groups から
  // roles/base.js が同じ入れ物のまま集めて作る(新しい役職はファイルに groups を書くだけ。ここは触らない)。
  ONW.WOLF_KIND = [];       // 人狼系(人狼判定になる役職)。groups.wolf
  ONW.VISIBLE_WOLF = [];    // 夜に仲間から「人狼」として見える人狼系(一匹狼は誰からも見えない: hiddenWolf)
  ONW.WOLF_LOOK = [];       // 夜に「人狼」のカードとして見える役職 = VISIBLE_WOLF + 役職ファイルの wolfLook: true（スパイ）。人狼・狂信者・墓荒らし/ドッペル経由・酔い覚めの「仲間の人狼/人狼の気配」の対象
  ONW.WOLF_LOOK_ALL = [];   // WOLF_KIND（一匹狼も含む） + wolfLook: true（スパイ）。マーリン・魔界公爵に見える人狼の判定
  // 占い師が占ったときに見える役職 ONW.seerSees は roles/base.js(役職ファイルの seerSees: "<見える役職>" から)
  /** 本人が見る自分の役職(忘却の人狼・狼憑きは村人、狼夢人は人狼だと思い込んでいる。怪盗・墓荒らし・後覚者で手にしたときも同じ) */
  /** 思い込み系: 本人は別の役職だと思い込んでいる役職。今後増やすときはここに足す(配布の演出で、変化前を本人の自認の陣営の変化役に見せる判定にも使われる) */
  ONW.SELF_AS_VILLAGER = [];   // 本人は村人だと思い込む(groups.selfAsVillager: 忘却の人狼・狼憑き)
  ONW.SELF_AS_SEER = [];       // 本人は占い師だと思い込む(groups.selfAsSeer: 偽占い師。夜の能力は占い師と同じだが、結果はランダム)
  ONW.SELF_AS_WOLF = [];                                                     // 本人は人狼だと思い込む(相方のいない一人の人狼。groups.selfAsWolf: 狼夢人)
  ONW.SELF_AS_SHERIFF = [];                                                  // 本人は保安官だと思い込む(groups.selfAsSheriff: ヴァニティ)
  ONW.shownRole = (role) => (ONW.SELF_AS_VILLAGER.includes(role) ? ONW.ROLE.VILLAGER : ONW.SELF_AS_WOLF.includes(role) ? ONW.ROLE.WEREWOLF : ONW.SELF_AS_SEER.includes(role) ? ONW.ROLE.SEER : ONW.SELF_AS_SHERIFF.includes(role) ? ONW.ROLE.SHERIFF : role);
  /** 自分の役職を知らない人か（酔っ払いが重なっていてまだ酔いが覚めていない人＋記憶喪失の人）。
   *  知識系・通知系・保持者判定の中心ゲート。酔い覚めなど「酔っ払いそのもの」を扱う場所は
   *  g.drunkOverlay / g.drunkRevealed を直接見ること（記憶喪失は覚めない） */
  ONW.hiddenDrunk = (g, id) => !!((g.drunkOverlay && g.drunkOverlay[id] && !(g.drunkRevealed && g.drunkRevealed[id])) || (g.amnesiaOverlay && g.amnesiaOverlay[id]));
  // 酔っ払いだけ（記憶喪失を含まない）。後から恋人にされた通知は記憶喪失でも気付けるので、その判定はこちら
  ONW.drunkHidden = (g, id) => !!(g.drunkOverlay && g.drunkOverlay[id] && !(g.drunkRevealed && g.drunkRevealed[id]));
  /** 本人が「自分は role だ」と知っているか（配布時点で分かる材料だけ。猪の狂人の補完通知 knowsBoar と同じ判定）。
   *  配られた役職が role（模倣先・クローンの思い込み・ケミカルのもう1枚を含む）か、後覚者で待機時間に最終役職を知る場合だけ。
   *  シャッフラー・交換者・双子の上書き連動などで知らないうちに role になった人に、その役職の本人通知を出すと役職が変わったことが漏れる。
   *  記憶喪失の人も知らないので出さない */
  ONW.knowsRole = (g, id, role) => {
    if (!g || !id || !role) return false;
    if (ONW.amnesia && ONW.amnesia.is(g, id)) return false;
    if (g.amnesiaOverlay && g.amnesiaOverlay[id]) return false;
    const ini = (g.initialRoles || {})[id];
    if (ini === role || ini === "insomniac") return true;
    if (((g.roleTrail || {})[id] || []).includes("insomniac")) return true;   // 後覚者だった人は待機時間に最終役職を知る
    if (ini === "mimic_wolf" && (g.mimicRole || {})[id] === role) return true;
    if (ini === "clone" && ((g.initialCloneThoughtRole || {})[id] === role || (g.cloneThoughtRole || {})[id] === role)) return true;
    const ov = g.chemicalOverlay && g.chemicalOverlay[id];
    if (ov && (ov.initial === role || ov.initial === "insomniac" || (ov.trail || []).includes("insomniac"))) return true;
    return false;
  };
  /** 知って手に入れた／酔い覚めで最終役職を知った記録（g.knownRoleNotice[席ID] = [役職ID...]。net.js の gotInfo・soberUp・朝/昼の連鎖、
   *  シャッフラー自己配置・コスプレ・コピリストの適用点が積む）。本人通知の宛先判定 knowsOwnRole が見る */
  ONW.noteKnownRole = (g, id, role) => {
    if (!g || !id || !role) return;
    const m = (g.knownRoleNotice = g.knownRoleNotice || {});
    const list = (m[id] = m[id] || []);
    if (!list.includes(role)) list.push(role);
  };
  /** いま本人が「自分は role だ」と知っているか（knowsRole の配布材料＋知って手に入れた記録）。
   *  怪盗・墓荒らし・ドッペル・パッチ・乞食・ラッキーブロックで知って手に入れた分は各役職の既存記録でも見る。
   *  模倣の人狼・クローンを知って手に入れた場合は、その模倣先・思い込み先も知っている */
  ONW.knowsOwnRole = (g, id, role) => {
    if (!g || !id || !role) return false;
    if ((ONW.amnesia && ONW.amnesia.is(g, id)) || (g.amnesiaOverlay && g.amnesiaOverlay[id])) return false;
    if (ONW.knowsRole(g, id, role)) return true;
    if (((g.knownRoleNotice || {})[id] || []).includes(role)) return true;
    if ((g.robberSeen || {})[id] === role || (g.relicSeen || {})[id] === role || (g.doppelCopy || {})[id] === role || (g.patchStolenRole || {})[id] === role) return true;
    const lucky = (g.luckyResult || {})[id];
    if (lucky && lucky.kind === "change" && lucky.role === role) return true;
    if ((g.beggarResults || []).some((e) => e && e.by === id && !e.failed && e.role === role)) return true;
    const cur = (g.currentRoles || {})[id];
    if (role !== "mimic_wolf" && cur === "mimic_wolf" && (g.mimicRole || {})[id] === role && ONW.knowsOwnRole(g, id, "mimic_wolf")) return true;
    if (role !== "clone" && cur === "clone" && (g.cloneThoughtRole || {})[id] === role && ONW.knowsOwnRole(g, id, "clone")) return true;
    return false;
  };
  /** その役職の本人通知を届けてよい席（なければ null）。クライアントの保持者は猪の補完通知と同じくエージェントへ届け、
   *  孤児クライアント・代行できないエージェント（酔い・記憶喪失・ハッキング思い込み）には出さない。
   *  クライアントでなければ、本人がその役職だと知っている場合だけ本人へ */
  ONW.roleNoticeSeat = (g, id, role) => {
    const P = ONW.proxyAgent;
    if (P && P.isClient(g, id)) {
      const agent = P.agentOf(g, id);
      if (!agent || !P.active(g, agent)) return null;   // 孤児クライアントには結果を届けない
      if (ONW.hiddenDrunk(g, agent) || (ONW.hack && ONW.hack.isFakeUi(g, agent))) return null;   // 代行できないエージェントには出さない（酔い覚めの連鎖で選べる）
      return agent;
    }
    return ONW.knowsOwnRole(g, id, role) ? id : null;
  };
  /** 配布時の恋人の相方のid（なければ null）。恋人(重複役職)は「人」についているので、役職が入れ替わっても相方は変わらない。夜の「〇〇と恋人です」の表示はこれだけを見る */
  ONW.loverMate = (g, id) => (g && g.loverOf && g.loverOf[id]) || null;
  /** 恋人の相方すべて（配布時の恋人 + 純愛者で成立した恋人。複数の恋人関係を同時に持てる）。純愛者の組は待機時間に g.pureLoverPairs へ確定する(roles/neutral/pure_lover.js) */
  ONW.loverMates = (g, id) => {
    const out = [], base = ONW.loverMate(g, id);
    if (base && !ONW.brokenDealt(g, id, base)) out.push(base);   // 破局師に壊された配布時の恋人は、恋人として数えない（loverMate は配布時の事実なのでそのまま）
    ((g && g.pureLoverPairs) || []).forEach(([a, b]) => { const o = a === id ? b : b === id ? a : null; if (o && o !== id && !out.includes(o)) out.push(o); });
    return out;
  };
  /** 破局（破局師）: g.brokenKeys[キー] = true で壊された恋人関係を記録する。配布時の組は "d:小>大"、純愛者・悪女・キューピッドの組は カード＋世代の "c:カード#世代"（relKey）。
   *  カードのキーなので、壊したあとで役職が動いても壊れたまま。選び直した・コピーされたカードは世代が変わるので別の関係（壊れない） */
  ONW.relKey = (g, pr) => { const c = ONW.cardAt(g, pr[2] || pr[0]); return "c:" + c + "#" + (((g && g.pureLoverGen) || {})[c] || 0); };
  ONW.isBrokenRel = (g, pr) => !!(g && g.brokenKeys && g.brokenKeys[ONW.relKey(g, pr)]);
  ONW.brokenDealt = (g, a, b) => !!(g && g.brokenKeys && g.brokenKeys["d:" + (a < b ? a + ">" + b : b + ">" + a)]);
  /** 昼中に死んだ人のあとを追って死ぬ人（killPlayer と、待機時間の演出の予定 deathPlan が同じものを使う）。kind: その人自身の死因。
   *  恋人の相方 = 心中(kind "lovers") → 従者(ご主人が 心中・後追い・王国滅亡で死んだとき。身代わりはできない) = 後追い("follow") → キューピッド(選んだ2人の一方が死んだら) = 後追い("cupid") → 死んだのが妖狐なら背徳者 = 後追い("fanatic")。順番は この並び（投票時間の vote.js kill() と同じ）。 */
  const SERVANT_FOLLOW = ["lovers", "love", "queen", "follow", "cupid", "fanatic", "fox", "mad"];   // 従者が後追いするご主人の死因。呪殺(fox)も後追い（背徳者の後追いと同じ段）。追放・道連れ・妖狐投票(foxvote)は身代わりになるので後追いしない
  ONW.deathFollowers = (g, id, kind) => {
    const out = [];
    ONW.loverMates(g, id).forEach((m) => out.push({ id: m, kind: "lovers" }));
    if (ONW.twins) ONW.twins.followersOf(g, id).forEach((m) => { if (!out.some((o) => o.id === m)) out.push({ id: m, kind: "follow" }); });   // 双子: 片方が死亡したら相方も後追い（死因は問わない。護衛・身代わりでは防げない）
    // 王国滅亡: 女王が昼中に死んだら（死因は問わない。ほかに生きている女王がいるうちは滅亡しない＝最後の女王が死んだときに滅亡）、その場で他の村人陣営も「王国滅亡」で死ぬ（投票のあとの結果発表まで待たない）。女王本人どうしは巻き込まない。ただし、生きている姫君がいて女王に昇格する（昇格済みの）ときは滅亡しない（ONW.princess.shields。docs/princess.md）
    const hasQueen = (x) => ONW.chemical ? ONW.chemical.hasRole(g, x, ONW.ROLE.QUEEN) : (g.currentRoles || {})[x] === ONW.ROLE.QUEEN;
    if (g.currentRoles && hasQueen(id) && !(g.players || []).some((q) => q.id !== id && hasQueen(q.id) && !(g.deadIds || []).includes(q.id)) && !(ONW.seal && ONW.seal.is(g, id)) && !(ONW.princess && ONW.princess.shields(g, id))) (g.players || []).forEach((q) => { const info = ONW.ROLE_INFO[g.currentRoles[q.id]]; if (q.id !== id && !hasQueen(q.id) && (ONW.chemical ? ONW.chemical.hasTeam(g, q.id, ONW.TEAM.VILLAGE) : info && info.team === ONW.TEAM.VILLAGE) && !out.some((o) => o.id === q.id)) out.push({ id: q.id, kind: "queen" }); });
    if (SERVANT_FOLLOW.includes(kind) || ((kind === "shot" || kind === "tomo") && ((ONW.sheriff && ONW.sheriff.followsShot(g, id)) || (ONW.vanity && ONW.vanity.followsShot && ONW.vanity.followsShot(g, id))))) ONW.servantSubPairs(g).filter(([s, m]) => m === id && s !== id).forEach(([s]) => out.push({ id: s, kind: "follow" }));
    if (ONW.cupid) ONW.cupid.pairs(g).filter(([a, b, h]) => (a === id || b === id) && h !== id).forEach(([, , h]) => out.push({ id: h, kind: "cupid" }));
    if (ONW.fanatic && ((ONW.chemical ? ONW.chemical.hasRole(g, id, ONW.ROLE.FOX) : g.currentRoles[id] === ONW.ROLE.FOX) || ((ONW.chemical ? ONW.chemical.hasRole(g, id, ONW.ROLE.FOX_MARKED) : g.currentRoles[id] === ONW.ROLE.FOX_MARKED) && kind === "fox"))) ONW.fanatic.followersOf(g).forEach((f) => out.push({ id: f, kind: "fanatic" })); if (ONW.blasphemer && ((ONW.chemical ? ONW.chemical.hasRole(g, id, ONW.ROLE.FOX) : g.currentRoles[id] === ONW.ROLE.FOX))) ONW.blasphemer.followersOf(g).forEach((f) => { if (!out.some((o) => o.id === f)) out.push({ id: f, kind: "fanatic" }); });   // 冒涜者: 妖狐が死んだら後追い（狐憑きの呪殺では後追いしない）
    // 子狐の後追い: 子狐が死んだら（死因は問わない）、妖狐があとを追って死ぬ（kind "fanatic"＝「後追い」の札。作者仕様 2026-12-10）
    if (ONW.kogitsune && (ONW.chemical ? ONW.chemical.hasRole(g, id, ONW.ROLE.KOGITSUNE) : g.currentRoles[id] === ONW.ROLE.KOGITSUNE)) ONW.kogitsune.foxFollowers(g).forEach((f) => { if (!out.some((o) => o.id === f)) out.push({ id: f, kind: "fanatic" }); });
    // 糸紡ぎ: ペアの片方が死んだら、もう片方は1/2の確率で後追いし、糸紡ぎも後追いする（kind "thread"。マイクラ版 applyThreadPairFollowsFromDeadSet。順番は最後）
    if (ONW.threadSpinner) ONW.threadSpinner.followers(g, id, (x) => (g.deadIds || []).includes(x)).forEach((f) => { if (!out.some((o) => o.id === f.id)) out.push(f); });
    // 鼠の狂人: 逃げ込んだ先が昼中に死んだら後追いする（マイクラ版 addPreVoteDeadId と同じ。投票時の後追いは vote.js の resolveChain が処理する）
    if (ONW.ratMadman) ONW.ratMadman.followersOf(g, id).forEach((f) => { if (!out.some((o) => o.id === f)) out.push({ id: f, kind: "follow" }); });
    // テレパシスト: 接続先が死んだら後追いする（マイクラ版 applyTelepathistDayFollow。死因は問わない。telepathist フラグは killPlayer が後追いの記録に使う）
    if (ONW.telepathist) ONW.telepathist.followersOf(g, id).forEach((f) => { if (!out.some((o) => o.id === f)) out.push({ id: f, kind: "follow", telepathist: true }); });
    return out;
  };
  /** seeds（今から死ぬ席。死因 seedKind）が昼中に死んだとき、連鎖で死ぬ人の予定: [{ id, kind, by(死んだ席), depth(1=seedの直接の相方) }]（killPlayer の連鎖と同じ順・同じ死因）。seed 自身は含めない */
  ONW.deathPlan = (g, seeds, seedKind) => {
    const dead = new Set(g.deadIds || []), out = [];
    const visit = (id, depth, kind) => {
      if (dead.has(id)) return;
      dead.add(id);
      ONW.deathFollowers(g, id, kind).forEach((f) => { if (!dead.has(f.id)) { out.push({ id: f.id, kind: f.kind, by: id, depth }); visit(f.id, depth + 1, f.kind); } });
    };
    (seeds || []).forEach((s) => visit(s, 1, seedKind || "fox"));
    return out.filter((e) => !(seeds || []).includes(e.id));
  };
  /** 昼中死亡の札の文字（呪殺は妖狐の🦊の面なのでここには出ない）。死因そのものを出す（女王が心中で死んだなら「心中」。王国滅亡は、女王が倒れたせいで死んだ村人陣営の側 kind "queen" に付く） */
  ONW.deathMarkOf = (kind, g, id) => kind === "tomo" ? "道連れ" : kind === "shot" ? (ONW.sheriff && ONW.sheriff.labelOf && g ? ONW.sheriff.labelOf(g, id) : "執行") : kind === "queen" ? "王国滅亡" : kind === "lovers" ? "心中" : kind === "cupid" || kind === "fanatic" || kind === "follow" || kind === "thread" ? "後追い" : kind === "mad" ? "発狂" : kind === "blackfox_kill" ? "呪殺" : kind === "blackfox_runaway" ? "暴走" : null;   // 黒魔術: 対象死亡=呪殺 / 失敗・暴走=暴走（作者決定 2026-12-12）
  /** 結果画面・PNG共通: 「道連れ・後追い」欄の行。従者の身代わり（追放）→ 連鎖で死んだ順（道連れ・心中・無理心中・後追い・王国滅亡、道連れの身代わり）。
   *  返り値: [{ k: "sub"|"chain"|"chainSub", name, by, master, label }]（何も起きていなければ空） */
  ONW.chainRows = (res) => {
    const rows = [];
    (res.servantSubs || []).forEach((x) => rows.push({ k: "sub", name: x.servant, master: x.major ? (x.target || x.master) : x.master, major: !!x.major }));
    (res.matthiasSubs || []).forEach((x) => rows.push({ k: "msub", name: x.daughter, master: x.matthias }));   // 娘ちゃんの犠牲（執行・投票・連鎖のどれでも）
    const hist = res.history || [];
    (res.chainOrder || []).forEach((id) => {
      const h = hist.find((q) => q.id === id && q.cause === "chain");
      if (!h) return;
      if (h.sub) rows.push({ k: "chainSub", name: h.name, master: h.sub });
      else rows.push({ k: "chain", name: h.name, by: h.kind === "queen" ? null : h.by, label: ((l) => ((res.bomber && res.bomber.bombers.some((x) => x.id === h.id)) ? `[${l}]→[自爆]` : l))(h.kind === "tomo" ? "道連れ" : h.kind === "bite" ? "噛殺" : h.kind === "bomb" ? "爆殺" : h.kind === "lovers" ? "心中" : h.kind === "queen" ? "王国滅亡" : h.kind === "follow" || h.kind === "thread" ? "後追い" : "無理心中") });
    });
    return rows;
  };
  /** 恋人（配布時でも純愛者でも）がいる人か */
  ONW.isLover = (g, id) => ONW.loverMates(g, id).length > 0;
  /** 配布時の恋人の組 [[a, b], ...]（a < b） */
  ONW.dealtPairs = (g) => {
    const out = [];
    Object.keys((g && g.loverOf) || {}).forEach((a) => { const b = g.loverOf[a]; if (b && a < b && g.loverOf[b] === a && !out.some((x) => x[0] === a && x[1] === b)) out.push([a, b]); });
    return out;
  };
  /** 恋人の組 [[a, b], ...]（a < b・重複なし。配布時の組が先、純愛者の組は「成立した順」に続く） */
  /** 恋人の組のキー: 通常は "a>b"。キューピッドの組（3つ目 = キューピッドの持ち主）は、キューピッドのカード＋世代つきの "a>b@カード#世代" にして、
   *  同じ2人でも別のキューピッド（コピーなど）なら別の恋人関係（恋人1と恋人2）として数える */
  ONW.pairKey = (g, pr) => {
    const x = pr[0], y = pr[1], a = x < y ? x : y, b = x < y ? y : x;
    if (!pr[2]) return a + ">" + b;
    const c = ONW.cardAt(g, pr[2]);
    return a + ">" + b + "@" + c + "#" + (((g && g.pureLoverGen) || {})[c] || 0);
  };
  ONW.loverPairs = (g, noDealt) => {   // noDealt: true なら配布時の組を除く（番号のずれ防止用）。壊れた組は含めない
    const act = ONW.dealtPairs(g).filter(([a, b]) => !ONW.brokenDealt(g, a, b)), out = noDealt ? [] : act.slice(), has = (a, b) => act.some((x) => x[0] === a && x[1] === b), pure = [], ks = new Set();
    ((g && g.pureLoverPairs) || []).forEach((pr) => { const [x, y, o] = pr; if (!x || !y || x === y) return; const a = x < y ? x : y, b = x < y ? y : x, k = ONW.pairKey(g, pr); if (ks.has(k) || (!o && has(a, b))) return; ks.add(k); pure.push(o ? [a, b, o] : [a, b]); });
    const ord = (pr) => ((g && g.pureLoverNoU) || {})[ONW.pairKey(g, pr)] || 1e9;
    pure.map((pr, i) => ({ pr, i })).sort((u, v) => ord(u.pr) - ord(v.pr) || u.i - v.i).forEach((o) => out.push(o.pr));
    return out;
  };
  /** 恋人の組の番号（恋人1, 恋人2 ...）: 配布時の組が先、純愛者の組は成立した順（成立後に消えた組も番号は詰めない） */
  ONW.loverNo = (g, a, b, holder) => {   // holder: キューピッドの組なら持ち主（同じ2人でも別のキューピッドなら別の番号）
    if (a > b) [a, b] = [b, a];
    const d = ONW.dealtPairs(g), di = d.findIndex((x) => x[0] === a && x[1] === b);
    if (di >= 0 && !holder) return di + 1;
    const o = ((g && g.pureLoverNoU) || {})[ONW.pairKey(g, holder ? [a, b, holder] : [a, b])];
    if (o) return d.length + o;
    const pure = ONW.loverPairs(g, true), pi = pure.findIndex((x) => x[0] === a && x[1] === b && (!holder || x[2] === holder));
    return d.length + Math.max(0, ...Object.values((g && g.pureLoverNoU) || {})) + 1 + Math.max(0, pi);
  };
  /** 占い師・狂った占い師が占える墓地の枚数（設定値と墓地の枚数の小さい方） */
  // 占い師・偽占い師・狂った占い師は「墓地を占える枚数」を別々に持つ（role: "seer" / "fake_seer" / "mad_seer"。省略・それ以外は占い師）。偽・狂のほうが未設定なら占い師の設定を使う（古い保存・古い通信の互換）
  ONW.seerGraveKey = (role) => role === "fake_seer" ? "fakeSeerGraveCount" : role === "mad_seer" ? "madSeerGraveCount" : "seerGraveCount";
  ONW.seerGraveMax = (g, role) => { const v = g[ONW.seerGraveKey(role)] ?? g.seerGraveCount; return Math.max(0, Math.min(Number.isFinite(+v) ? +v : 2, g.graveCount || g.graveTotal || 0)); };
  /* =====================================================================================
   * 【必読・今後の役職追加で必ず守ること】役職の移動と「役職に紐づく状態」(role-bound state)
   *
   *  役職(カード)は 怪盗・いたずらっ子・墓荒らし などで人から人へ、人から墓地へ動きます。
   *  「その役職を持っている人の判定・選択」(例: 一目惚れしてるてるが選んだ相手) は、
   *  カードについていく(=役職が移動したら、移動した先の人の判定になる)のが正しい仕様です。
   *
   *  ルール
   *   1. 役職は必ず ONW.swapPlayers / ONW.swapGrave で動かす（currentRoles / center を直接書き換えない）。
   *   2. 「役職の持ち主ごと」に持たせる状態は、ゲームオブジェクトの上で { 持ち主のプレイヤーID: 値 } の形にし、
   *      そのキー名を下の ONW.ROLE_BOUND_KEYS に足す。これだけで、移動のたびに自動で値が新しい持ち主へ移る
   *      （墓地に入った役職の値は "g:墓地の番号" のキーに予約され、次にそのカードを取った人へ移る）。
   *   3. 状態を書く時は ONW.setRoleBound(g, キー名, 今の持ち主のID, 値) を使う。
   *      → 移動した「あと」で選んだ場合も、その時点の持ち主に書かれ、以降の移動にもついていく（予約される）。
   *   4. 読む時は「最終盤面の持ち主のID」で引く（例: vote.js の resolveChain / determineWinners）。
   *   5. 選ばれた「相手」(対象のプレイヤー)はプレイヤー単位のまま。対象の役職が動いても対象は変わらない。
   *   新しい役職で夜に誰かを選ぶ・何かを記録するものは、すべてこのルールで作ること。
   *
   *  【必須・役職追加のたびに入れること】新しい役職は groups に変化先を必ず書く（抜けるとロビーの変化候補・固定役の変化指定・設定・ガイドに出ない）:
   *     村人系 → "transform:light_apostle" / 人狼系・狂人系 → "transform:dark_avatar" / 第三陣営 → "transform:silver_shadow"
   *     確認: node _wip/groupcheck.js .（登録もれがあれば FAIL。node _wip/viewall.js . の一覧にも出る）
   *  【必須・役職追加のたびに入れること】並びは js/roleorder.js の ONW.ROLE_ORDER(wikiの順)の末尾にIDを足す(groups の数字では並ばない)。確認: node _wip/orderAll.js .
   * ===================================================================================== */
  ONW.ROLE_BOUND_KEYS = ["carmenTarget", "loveTargets", "freeterTargets", "freeterHist", "visitorTargets", "servantMasters", "servantNotified", "execTargets", "gremlinPicks", "muzzleTargets", "pureLoverTargets", "akujoHonmei", "akujoKeep", "cupidPair", "breakerTargets", "keyTargets", "watchdogOwners", "dogMadmanOwners", "boarMadmanTarget", "mimicRole", "mimicTrailFate", "cloneThoughtRole", "sealTargets", "avengerTargets", "jesterGhostTarget", "telepathistTarget", "copylistTarget", "pranksterPicks", "reverserTarget", "lawyerClient", "lawyerClientRole", "majorTargets", "mosesBonus", "matthiasDaughters", "nanokaMode", "nanokaLongNightTarget", "nanokaLoveTarget", "nanokaPhotoTarget", "elfrindeTarget", "elfrindeTargetTeam", "elfrindeCorrupted", "elfrindeCutByYomi", "mercenaryTarget", "mercenaryProtected", "mercenaryProtectionLog", "threadPair", "threadPairNo", "ratHideTarget", "personaMaskRole", "lookoutTarget", "lookoutBy", "luckyDraw", "proxyClientOf", "agentCommand", "agentProtectTarget", "agentDayUsed"]  /* 代行者の指令は役職に付く（入れ替わったら新しい持ち主へ移る。作者指示 2026-12-30） */;   // personaMaskRole[持ち主ID] = ペルソナの仮面役職（カードに付いて動く。persona.js）   // 例: 一目惚れしてるてる(loveTargets[持ち主ID] = 選んだ相手のID)。役職に紐づく状態を足すときはここへ。matthiasDaughters[持ち主ID] = 娘ちゃんのカードIDの配列（娘側はカードで追うので、値の中身は移動では書き換えない）。なのかの4キーは nanoka.js: 形態・長夜の相手・愛する人・撮影した相手（すべて持ち主IDキー。値の中身は書き換えない）
  const holderKeyOfGrave = (i) => "g:" + i;
  ONW.setRoleBound = (g, key, holderId, value) => { (g[key] = g[key] || {})[holderId] = value; if ((key === "pureLoverTargets" || key === "akujoHonmei" || key === "cupidPair") && ONW.pureLover) { const c = ONW.cardAt(g, holderId); (g.pureLoverGen = g.pureLoverGen || {})[c] = ((g.pureLoverGen || {})[c] || 0) + 1; ONW.pureLover.note(g, []); } };   // 選び直したカードは、新しい恋人関係（次の番号）   // 純愛者が選んだ瞬間も、結果画面の「恋人の印」の履歴に残す
  ONW.getRoleBound = (g, key, holderId) => (g[key] || {})[holderId];

  // 女王の通知文 ONW.queenNoticeText は js/roles/queen.js、従者通知の文言 ONW.SERVANT_NOTICE_TEXT は js/roles/servant.js へ移動
  /** グレムリンのコピー: コピー元(srcId)の「その時点の役職」を、コピー先(dstId)のカードの上に書き込む（コピー元は動かない）。
   *  ドッペルゲンガーをコピーしたら村人（すでに別の役職をコピー済みなら、その役職）。フリーターの就職先・訪問者の訪問先・従者のご主人・一目惚れ先・処刑人のターゲットも一緒にコピーする。
   *  履歴(roleTrail)には「コピーされた役職」を1回分として積む。戻り値: コピー先が手にした役職 */
  ONW.gremlinCopy = (g, srcId, dstId) => {
    const cd = cards(g);
    let role = g.currentRoles[srcId];
    if (role === ONW.ROLE.DOPPELGANGER) role = ONW.ROLE.VILLAGER;
    const carry2 = role === ONW.ROLE.EVIL_WOMAN ? "akujoKeep" : null;   // 悪女は本命(carry)とキープ(carry2)の2つを持つ
    const carry = { [ONW.ROLE.FREETER]: "freeterTargets", [ONW.ROLE.REVERSER]: "reverserTarget", [ONW.ROLE.VISITOR]: "visitorTargets", [ONW.ROLE.SERVANT]: "servantMasters", [ONW.ROLE.LOVE_TANNER]: "loveTargets", [ONW.ROLE.PURE_LOVER]: "pureLoverTargets", [ONW.ROLE.EVIL_WOMAN]: "akujoHonmei", [ONW.ROLE.CUPID]: "cupidPair", [ONW.ROLE.HEARTBREAKER]: "breakerTargets", [ONW.ROLE.KEYMASTER]: "keyTargets", [ONW.ROLE.WATCHDOG]: "watchdogOwners", [ONW.ROLE.DOG_MADMAN]: "dogMadmanOwners", [ONW.ROLE.BOAR_MADMAN]: "boarMadmanTarget", [ONW.ROLE.EXECUTIONER]: "execTargets", [ONW.ROLE.AVENGER]: "avengerTargets", [ONW.ROLE.JESTER_GHOST]: "jesterGhostTarget", [ONW.ROLE.TELEPATHIST]: "telepathistTarget", [ONW.ROLE.PRANKSTER]: "pranksterPicks", [ONW.ROLE.MAJOR]: "majorTargets", [ONW.ROLE.CARMEN]: "carmenTarget", [ONW.ROLE.LOOKOUT]: "lookoutTarget" }[role];   // 見張り番: コピーでは見張った相手だけ複製する（マイクラ版 transferRoleBoundSpecialData の "copy"。lookoutBy は複製しない = 引き継ぎ扱いにならない）
    // コピーされた側(dst)は、酔っ払いでない限り（夜に配られた役職のまま眠っていないので）コピーされた役職の能力を自分では使えない。だから選択（フリーターの就職先・悪女の本命/キープ など）もまるごとコピーする。
    // 酔っ払いの dst は昼に酔いが覚めてから最終役職の能力を自分で使えるので、「能力を使った判定」(選択の記録)はコピーしない（従者のご主人・処刑人のターゲットは能力の使用ではなく自動で決まるのでこれまで通り）。
    const dstDrunk = !!ONW.hiddenDrunk(g, dstId), passive = carry === "servantMasters" || carry === "execTargets";
    const copyPick = !dstDrunk || passive;
    const val = carry && copyPick ? (g[carry] || {})[srcId] : undefined, val2 = carry2 && copyPick ? (g[carry2] || {})[srcId] : undefined;
    g.currentRoles[dstId] = role;
    ["akujoHonmei", "akujoKeep"].forEach((k) => { if (g[k]) delete g[k][dstId]; });   // 上書きされた役職の悪女の記録は消す（悪女をコピーするときは下で新しく入れる）
    if (g.cupidPair) delete g.cupidPair[dstId];   // 上書きされたキューピッドの記録は消す（キューピッドをコピーするときは下で新しく入れる）
    if (ONW.threadSpinner) ONW.threadSpinner.losePair(g, dstId);   // 上書きされた糸紡ぎのペアは消える（持ち主は敗北扱い。糸紡ぎをコピーするときは下で新しいペアを作る）
    if (g.pranksterPicks) delete g.pranksterPicks[dstId];   // 上書きされた愉快犯の記録は消す（愉快犯をコピーするときは下で対象と条件を複製して入れる）
    if (g.avengerTargets) delete g.avengerTargets[dstId];   // 上書きされた復讐者の記録は消す（復讐者をコピーするときは下で復讐対象を複製して入れる。自己参照は補正しない）
    if (g.jesterGhostTarget) delete g.jesterGhostTarget[dstId];   // 上書きされた道化の怨霊の記録は消す
    if (g.telepathistTarget) delete g.telepathistTarget[dstId];   // 上書きされたテレパシストの記録は消す
    if (g.copylistTarget) delete g.copylistTarget[dstId];   // 上書きされたコピリストの記録は消す（コピリストをコピーしてもコピー先は引き継がない。マイクラ版と同じ）   // 上書きされたテレパシストの記録は消す（テレパシストをコピーするときは carry で接続先を複製して入れる。自己参照は補正しない）   // 上書きされた道化の怨霊の記録は消す（道化の怨霊をコピーするときは下で恨み対象を複製して入れる。自己参照は補正しない）
    if (g.breakerTargets) delete g.breakerTargets[dstId];   // 上書きされた破局師の記録は消す（破局師をコピーするときは下で新しく入れる）
    if (g.watchdogOwners) delete g.watchdogOwners[dstId];
    if (g.dogMadmanOwners) delete g.dogMadmanOwners[dstId];   // 上書きされた番犬の飼い主の記録は消す（番犬をコピーするときは下で新しく入れる）
    if (g.boarMadmanTarget) delete g.boarMadmanTarget[dstId];   // 上書きされた猪の狂人の突進先の記録は消す（猪の狂人をコピーするときは下で新しく入れる）
    if (g.mimicRole) delete g.mimicRole[dstId];   // 上書きされた模倣の人狼の模倣先は消す（模倣の人狼をコピーするときは下で同じ模倣先を入れる）
    if (g.cloneThoughtRole) delete g.cloneThoughtRole[dstId];   // 上書きされたクローンの思い込みは消す（クローンをコピーするときは下で同じ思い込みを入れる）
    if (g.personaMaskRole) delete g.personaMaskRole[dstId];   // 上書きされたペルソナの仮面は消す（ペルソナをコピーするときは下で同じ仮面を入れる）
    if (g.lookoutTarget) delete g.lookoutTarget[dstId];   // 上書きされた見張り番の記録は消す（見張り番をコピーするときは carry で対象を新しく入れる）
    if (g.lookoutBy) delete g.lookoutBy[dstId];   // 見張り番の引き継ぎ元も消す（コピーでは入れ直さない = 引き継ぎ扱いにならない）
    if (ONW.mimic && ONW.mimic.isBorrow(role)) { if (g.mimicRole && g.mimicRole[srcId]) g.mimicRole[dstId] = g.mimicRole[srcId]; else ONW.mimic.choose(g, dstId); }   // 9of9: 模倣の人狼をコピーしたら模倣先も同じ（なければ決める）   // 開拓者をコピーしたら運命も同じ（マイクラ版 copyTrailblazerFate）
    if (role === "clone" && ONW.clone) { if (g.cloneThoughtRole && g.cloneThoughtRole[srcId]) g.cloneThoughtRole[dstId] = g.cloneThoughtRole[srcId]; else ONW.clone.ensure(g, dstId); }   // クローンをコピーしたら思い込みも同じ（マイクラ版 copyCloneThoughtRole。なければ決める）
    if (role === "persona" && ONW.persona) { if (g.personaMaskRole && g.personaMaskRole[srcId]) g.personaMaskRole[dstId] = g.personaMaskRole[srcId]; else ONW.persona.ensure(g, dstId); }   // ペルソナをコピーしたら仮面も同じ（マイクラ版 copyPersonaMaskRole。なければ決める）
    if (ONW.multiPersona) ONW.multiPersona.syncOne(g, dstId, role === "multi_personality" ? "gremlin" : undefined, srcId);   // 多重人格: コピーでなったらコピー元の現在の人格を引き継いで登録。別の役職に上書きされたら「なった先」を知らせる（マイクラ版グレムリンの登録点）
    if (g.lawyerClient) { delete g.lawyerClient[dstId]; delete g.lawyerClientRole[dstId]; }
    if (g.majorTargets) delete g.majorTargets[dstId];   // 上書きされた少佐の救済先の記録は消す（少佐をコピーするときは下で救済先ごとコピーする）
    if (g.reverserTarget) delete g.reverserTarget[dstId];   // 上書きされた反転者の記録は消す（反転者をコピーするときは下で反転の付与先ごとコピーする。付与済みの反転は反転者のカードの記録なので、上書きされた席の分は無効になる）
    if (g.keyTargets) delete g.keyTargets[dstId];   // 上書きされた鍵師の記録は消す（鍵師をコピーするときは下で新しく入れる。ロックそのものは席についているので消えない）
    const mosesSrc = role === ONW.ROLE.MOSES ? Math.max(0, Number((g.mosesBonus || {})[srcId]) || 0) : null;   // モーゼス: コピー元の票数（上書きする前に控える）
    if (g.mosesBonus) delete g.mosesBonus[dstId];   // 上書きされたモーゼスの票数は消える（モーゼスをコピーするときは下でコピー元の票数を入れる。マイクラ版 transferRoleBoundSpecialData の copy）
    if (mosesSrc !== null) (g.mosesBonus = g.mosesBonus || {})[dstId] = mosesSrc;
    if (g.shufflerMarks) delete g.shufflerMarks[cd.at[dstId]];   // 上書きされたカードの上のシャッフラーの印は消える（上に別の役職が置かれたのと同じ）
    if (g.pureLoverTargets) delete g.pureLoverTargets[dstId];   // 上書きされた役職の純愛者の記録は消す（古い記録の復活を防ぐ。純愛者をコピーするときは下で新しく入れる）
    (g.pureLoverGen = g.pureLoverGen || {})[cd.at[dstId]] = ((g.pureLoverGen || {})[cd.at[dstId]] || 0) + 1;   // コピー先のカードは別の恋人関係（次の番号）
    if (carry && val !== undefined) (g[carry] = g[carry] || {})[dstId] = ((carry === "pureLoverTargets" || carry === "watchdogOwners" || carry === "dogMadmanOwners" || carry === "boarMadmanTarget") && val === dstId) ? srcId : (Array.isArray(val) ? val.slice() : val);
    if (carry2 && val2 !== undefined) (g[carry2] = g[carry2] || {})[dstId] = val2;
    if (ONW.matthias) ONW.matthias.copyLinks(g, srcId, dstId, role, true);   // マティアス／娘ちゃんのコピー: 娘をコピーした人は同じ親の娘に、マティアスをコピーした人は娘の関係もコピーする（マイクラ版 copyMatthiasDaughterMarker）
    if (ONW.threadSpinner) ONW.threadSpinner.copyPair(g, srcId, dstId, role);   // 糸紡ぎのコピー: 同じ2人の新しいペア（新しい番号）がコピー先にできる（マイクラ版 transferThreadPairOwner の "copy"）
    if (role === ONW.ROLE.EVIL_WOMAN) ["akujoHonmei", "akujoKeep"].forEach((k) => { if (g[k] && g[k][dstId] === dstId) g[k][dstId] = srcId; });   // 悪女: 本命・キープがコピー先本人なら、コピー元に付け替える（自分自身は選べない）
    const t = (g.roleTrail = g.roleTrail || {});
    (t[dstId] = t[dstId] || []).push(role);
    (cd.trail[dstId] = cd.trail[dstId] || []).push(cd.at[dstId]);   // カードは同じ（役職だけが変わる）
    ONW.fixServants(g); if (ONW.avenger) ONW.avenger.fix(g); if (ONW.jesterGhost) ONW.jesterGhost.fix(g); if (ONW.telepathist) ONW.telepathist.fix(g); if (ONW.copylist) ONW.copylist.fix(g); if (ONW.prankster) ONW.prankster.fix(g);
    if (ONW.pureLover) ONW.pureLover.note(g, [dstId]);
    if (ONW.chemical) ONW.chemical.normalize(g, dstId);
    if (ONW.twins) ONW.twins.sync(g);   // 双子: コピーで増えた/上書きされた分を連動させる
    if (ONW.twins && ONW.twins.isFamily(role) && ONW.twins.isFamily(g.currentRoles[dstId])) role = g.currentRoles[dstId];   // 双子をコピーしたら双子を経由せず直接三つ子等になる（作者補足 2026-12-19）
    return role;
  };
  /** 持ち主AとBの「役職に紐づく状態」を入れ替える（キーはプレイヤーID、または墓地の "g:番号"） */
  function swapBound(g, a, b) {
    ONW.ROLE_BOUND_KEYS.forEach((key) => {
      const m = (g[key] = g[key] || {}), va = m[a], vb = m[b];
      if (vb === undefined) delete m[a]; else m[a] = vb;
      if (va === undefined) delete m[b]; else m[b] = va;
      // 純愛者: 役職が「選ばれた相手」本人の手に渡ったら、相手は元の持ち主に付け替える（自分自身とは恋人になれないため。マイクラ版と同じ）
      if (key === "pureLoverTargets" || key === "akujoHonmei" || key === "akujoKeep" || key === "breakerTargets" || key === "watchdogOwners" || key === "dogMadmanOwners" || key === "boarMadmanTarget") { if (m[a] === a && !String(b).startsWith("g:")) m[a] = b; if (m[b] === b && !String(a).startsWith("g:")) m[b] = a; }
    });
  }
  /** シャッフラーの印は「役職（カード）」ではなく「プレイヤー（席）」につく: 役職が交換で動いても、印は元の席に残る（2026-11-17 バグ修正）。
   *  印は g.shufflerMarks[席にあるカードID] で持っているので、カードIDが入れ替わった分だけ印を入れ替えて、席に残す。a・b = 交換前のカードID */
  function keepMarksOnSeat(g, ca, cb) {
    const m = g.shufflerMarks;
    if (!m || ca === cb) return;
    const va = m[ca], vb = m[cb];
    if (vb === undefined) delete m[ca]; else m[ca] = vb;
    if (va === undefined) delete m[cb]; else m[cb] = va;
  }
  /** カードの個体追跡（結果画面で「昇格した狂人」の移動前側にも (+人狼) を付けるため）。最初の移動の直前に初期化する */
  function cards(g) {
    if (g.cards) return g.cards;
    const at = {}; g.players.forEach((p) => { at[p.id] = "P:" + p.id; if (g.chemicalOverlay && g.chemicalOverlay[p.id]) at[p.id + "#chemical"] = "C:" + p.id; }); (g.center || []).forEach((_, i) => { at[holderKeyOfGrave(i)] = "G:" + i; });
    return (g.cards = { at, trail: {} });   // trail[持ち主キー] = roleTrail / centerTrail と同じ並びのカードID
  }
  // カード追跡の初期化前でも、初期化後と同じカードIDを返す（ケミカルのもう1枚は "C:<席ID>"）。
  // ここが初期化前後で変わると、同優先度ケミカルの tieKey が変わって優先カードの抽選がやり直され、
  // 夜画面で送ったスロットと実際のカードの位置がずれて、選んだ対象が反対側の能力へ入ってしまう
  ONW.cardAt = (g, holderKey) => (g.cards ? g.cards.at[holderKey] : null) || (String(holderKey).startsWith("g:") ? "G:" + holderKey.slice(2) : String(holderKey).endsWith("#chemical") ? "C:" + String(holderKey).slice(0, -"#chemical".length) : "P:" + holderKey);
  /** 役職の入れ替え（履歴付き）。結果画面で「怪盗 → 狂った占い師 → 怪盗」のように、入れ替わるたびの役職を全部表示するため、変化のたびに記録する。
   *  役職に紐づく状態(ROLE_BOUND_KEYS)も一緒に移す。 */
  ONW.swapPlayers = (g, a, b) => {
    const cd = cards(g);
    [g.currentRoles[a], g.currentRoles[b]] = [g.currentRoles[b], g.currentRoles[a]];
    const ca = cd.at[a], cb = cd.at[b];
    [cd.at[a], cd.at[b]] = [cd.at[b], cd.at[a]];
    keepMarksOnSeat(g, ca, cb);   // シャッフラーの印（+シャッフラー）は席についているので、役職を交換しても動かさない
    swapBound(g, a, b);
    const t = (g.roleTrail = g.roleTrail || {});
    (t[a] = t[a] || []).push(g.currentRoles[a]); (t[b] = t[b] || []).push(g.currentRoles[b]);
    (cd.trail[a] = cd.trail[a] || []).push(cd.at[a]); (cd.trail[b] = cd.trail[b] || []).push(cd.at[b]);
    ONW.fixServants(g); if (ONW.avenger) ONW.avenger.fix(g); if (ONW.jesterGhost) ONW.jesterGhost.fix(g); if (ONW.telepathist) ONW.telepathist.fix(g); if (ONW.copylist) ONW.copylist.fix(g); if (ONW.prankster) ONW.prankster.fix(g);   // 従者: ご主人はカードについて動く（swapBound）。ご主人のいない従者には新しいご主人を決める
    ONW.shufflerStamp(g, a); ONW.shufflerStamp(g, b);   // 印の付いた席の人の、交換後の段階にも「(+シャッフラー)」を付ける
    if (ONW.multiPersona) { ONW.multiPersona.syncOne(g, a); ONW.multiPersona.syncOne(g, b); }   // 多重人格: 入れ替えでなった人は村人固定で登録、離れた人は「なった先」を知らせる（マイクラ版いたずらっ子の登録点）
    if (ONW.pureLover) ONW.pureLover.note(g, [a, b]);   // 結果画面の恋人の印: この移動のあとの状態を記録
    if (ONW.chemical) { ONW.chemical.normalize(g, a); ONW.chemical.normalize(g, b); }
    if (ONW.proxyAgent) ONW.proxyAgent.fix(g);   // エージェント: カードと一緒にクライアント関係が動く／消えたら孤児
    if (ONW.twins) ONW.twins.sync(g);   // 双子: 入れ替わりはメンバーシップがカードについて移動する
  };
  ONW.swapGrave = (g, pid, i) => {   // プレイヤーと墓地の i 枚目の入れ替え
    const cd = cards(g), gk = holderKeyOfGrave(i);
    const mine = g.currentRoles[pid];
    g.currentRoles[pid] = g.center[i]; g.center[i] = mine;
    const cp = cd.at[pid], cg = cd.at[gk];
    [cd.at[pid], cd.at[gk]] = [cd.at[gk], cd.at[pid]];
    keepMarksOnSeat(g, cp, cg);   // シャッフラーの印は席についている（墓地のカードと交換しても、プレイヤーの印はそのプレイヤーに残る）
    swapBound(g, pid, gk);
    const t = (g.roleTrail = g.roleTrail || {}), c = (g.centerTrail = g.centerTrail || {});
    (t[pid] = t[pid] || []).push(g.currentRoles[pid]); (c[i] = c[i] || []).push(mine);
    (cd.trail[pid] = cd.trail[pid] || []).push(cd.at[pid]); (cd.trail[gk] = cd.trail[gk] || []).push(cd.at[gk]);
    if (g.currentRoles[pid] === ONW.ROLE.MIMIC_WOLF && ONW.mimic) ONW.mimic.drawn(g, pid);   // 墓地から模倣の人狼を引いたら、引いた時点で模倣先を決める（マイクラ版。墓地のカードの古い模倣先は引き継がない）
    if (g.currentRoles[pid] === "clone" && ONW.clone) ONW.clone.afterGrave(g, pid);   // 墓地からクローンを引いたら、カードに付いてきた思い込み（swapBound で墓地キーと入れ替わっている）が無ければ決める（マイクラ版 swapCloneThoughtRoleWithCenter）
    if (g.currentRoles[pid] === "persona" && ONW.persona) ONW.persona.afterGrave(g, pid);   // 墓地からペルソナを引いたら、カードに付いてきた仮面（swapBound で墓地キーと入れ替わっている）が無ければ決める（マイクラ版 swapPersonaMaskRoleWithCenter）
    if (ONW.multiPersona) ONW.multiPersona.syncOne(g, pid);   // 多重人格: 墓地から引いたら村人固定で登録、別の役職を引いたら「なった先」を知らせる（マイクラ版の墓荒らし・パッチの登録点）
    ONW.fixServants(g); if (ONW.avenger) ONW.avenger.fix(g); if (ONW.jesterGhost) ONW.jesterGhost.fix(g); if (ONW.telepathist) ONW.telepathist.fix(g); if (ONW.copylist) ONW.copylist.fix(g); if (ONW.prankster) ONW.prankster.fix(g);   // 従者: 墓地に入った従者はご主人を失い、墓地から引いた従者には新しいご主人がランダムで決まる
    ONW.shufflerStamp(g, pid);   // 印の付いた席の人の、墓地と交換したあとの段階にも「(+シャッフラー)」を付ける
    if (ONW.pureLover) ONW.pureLover.note(g, [pid]);
    if (ONW.chemical) ONW.chemical.normalize(g, pid);
    if (ONW.proxyAgent) ONW.proxyAgent.fix(g);
    if (ONW.twins) ONW.twins.sync(g);   // 双子: 墓地との入れ替え（模倣・クローンを引いた場合も含む）
  };
  /** ドッペルゲンガーのコピー（コピー先の「その時点の役職」になる。選ばれた側は動かない）。
   *  役職はプレイヤー toId のカードの上で書き換わる（カードそのものは動かない）。ドッペルゲンガーをコピーしたら村人になる。
   *  履歴(roleTrail)には「コピーした役職」を1回分として積む。新しい役職が従者ならご主人がランダムで決まる（fixServants）。
   *  戻り値: コピーして手にした役職 */
  ONW.copyRole = (g, fromId, toId) => {
    const cd = cards(g);
    let role = g.currentRoles[fromId];   // コピーするのは「その時点」の役職（夜から朝への処理の中で、自分の番が来た時点）
    if (role === ONW.ROLE.DOPPELGANGER) role = ONW.ROLE.VILLAGER;
    g.currentRoles[toId] = role;
    ["akujoHonmei", "akujoKeep"].forEach((k) => { if (g[k]) delete g[k][toId]; });   // 上書きされた役職の悪女の記録は消す
    if (g.cupidPair) delete g.cupidPair[toId];   // 上書きされたキューピッドの記録は消す
    if (ONW.threadSpinner) ONW.threadSpinner.losePair(g, toId);   // 上書きされた糸紡ぎのペアは消える（持ち主は敗北扱い。ドッペルが糸紡ぎをコピーしてもペアは引き継がない。朝のうちに自分で選ぶ）
    if (g.pranksterPicks) delete g.pranksterPicks[toId];   // 上書きされた愉快犯の記録は消す（ドッペルが愉快犯をコピーしても対象・条件は引き継がない。朝のうちに自分で選ぶ）
    if (g.avengerTargets) delete g.avengerTargets[toId];   // 上書きされた復讐者の記録は消す（ドッペルが復讐者をコピーしても復讐対象は引き継がない。朝のうちに選ぶ。マイクラ版と同じ）
    if (g.jesterGhostTarget) delete g.jesterGhostTarget[toId];   // 上書きされた道化の怨霊の記録は消す（ドッペルが道化の怨霊をコピーしても恨み対象は引き継がない。朝のうちに選ぶ。マイクラ版と同じ）
    if (g.telepathistTarget) delete g.telepathistTarget[toId];
    if (g.copylistTarget) delete g.copylistTarget[toId];   // 上書きされたコピリストの記録は消す（ドッペルがコピリストをコピーしてもコピー先は引き継がない。朝のうちに自分でコピーする。マイクラ版と同じ）   // 上書きされたテレパシストの記録は消す（ドッペルがテレパシストをコピーしても接続先は引き継がない。朝のうちに選ぶ。マイクラ版と同じ）   // 上書きされた道化の怨霊の記録は消す（ドッペルが道化の怨霊をコピーしても恨み対象は引き継がない。朝のうちに選ぶ。マイクラ版と同じ）
    if (g.breakerTargets) delete g.breakerTargets[toId];   // 上書きされた破局師の記録は消す
    if (g.watchdogOwners) delete g.watchdogOwners[toId];   // 上書きされた番犬の飼い主の記録は消す
    if (g.dogMadmanOwners) delete g.dogMadmanOwners[toId];   // 上書きされた犬の狂人の飼い主の記録は消す
    if (g.boarMadmanTarget) delete g.boarMadmanTarget[toId];   // 上書きされた猪の狂人の突進先の記録は消す
    if (g.mimicRole) delete g.mimicRole[toId];   // 上書きされた模倣の人狼の模倣先は消す（模倣の人狼をコピーしたときは下で同じ模倣先を入れる）
    if (g.cloneThoughtRole) delete g.cloneThoughtRole[toId];   // 上書きされたクローンの思い込みは消す（クローンをコピーしたときは下で同じ思い込みを入れる）
    if (g.personaMaskRole) delete g.personaMaskRole[toId];   // 上書きされたペルソナの仮面は消す（ペルソナをコピーしたときは下で同じ仮面を入れる）
    if (g.lawyerClient) { delete g.lawyerClient[toId]; delete g.lawyerClientRole[toId]; }
    if (g.reverserTarget) delete g.reverserTarget[toId];   // 上書きされた反転者の記録は消す（ドッペルが反転者をコピーしても付与先は引き継がない。朝のうちに自分で選ぶ）
    if (g.keyTargets) delete g.keyTargets[toId];   // 上書きされた鍵師の記録は消す（ロックは席についているので残る）
    const mosesSrc = role === ONW.ROLE.MOSES ? Math.max(0, Number((g.mosesBonus || {})[fromId]) || 0) : null;   // モーゼス: コピー元の票数（上書きする前に控える）
    if (g.mosesBonus) delete g.mosesBonus[toId];   // 上書きされたモーゼスの票数は消える（モーゼスをコピーするときは下でコピー元の票数を入れる）
    if (mosesSrc !== null) (g.mosesBonus = g.mosesBonus || {})[toId] = mosesSrc;
    if (g.shufflerMarks) delete g.shufflerMarks[cd.at[toId]];   // 上書きされたカードの上のシャッフラーの印は消える
    if (g.pureLoverTargets) delete g.pureLoverTargets[toId];   // 上書きされた役職の純愛者の記録は消す（あとで古い記録が復活しないように）
    if (ONW.mimic && ONW.mimic.isBorrow(role)) { if (g.mimicRole && g.mimicRole[fromId]) g.mimicRole[toId] = g.mimicRole[fromId]; else ONW.mimic.choose(g, toId); }   // 模倣の人狼をコピーしたら、模倣先も同じ（マイクラ版と同じ）。9of9: コピー元に模倣先がなければ決める   // 開拓者をコピーしたら運命も同じ（マイクラ版 copyTrailblazerFate）
    if (role === "clone" && ONW.clone) { if (g.cloneThoughtRole && g.cloneThoughtRole[fromId]) g.cloneThoughtRole[toId] = g.cloneThoughtRole[fromId]; else ONW.clone.ensure(g, toId); }   // クローンをコピーしたら、思い込みも同じ（マイクラ版 copyCloneThoughtRole。コピー元に無ければ決める）
    if (role === "persona" && ONW.persona) { if (g.personaMaskRole && g.personaMaskRole[fromId]) g.personaMaskRole[toId] = g.personaMaskRole[fromId]; else ONW.persona.ensure(g, toId); }   // ペルソナをコピーしたら、仮面も同じ（マイクラ版 copyPersonaMaskRole。コピー元に無ければ決める）
    ["nanokaMode", "nanokaLongNightTarget", "nanokaLoveTarget", "nanokaPhotoTarget", "nanokaPhotoSeen"].forEach((k) => { if (g[k]) delete g[k][toId]; });   // 上書きされた なのか形態の記録は消す（形態をコピーしたときは下で新しく決める）
    if (ONW.nanoka) ONW.nanoka.assignDerived(g, toId);   // なのか形態（三月なのか・長夜月・羅刹）をコピーしたら、形態状態と対象（長夜月の救済先・羅刹の愛する人）を新しく決める
    if (ONW.multiPersona) ONW.multiPersona.syncOne(g, toId);   // 多重人格: コピーでなったら村人固定で登録、別の役職に上書きされたら「なった先」を知らせる
    if (ONW.matthias) ONW.matthias.copyLinks(g, fromId, toId, role, false);   // マティアス／娘ちゃんのコピー: 娘をコピーした人は同じ親の娘になる（マティアスは引き継がず、朝のうちに自分で選ぶ）
    const t = (g.roleTrail = g.roleTrail || {});
    (t[toId] = t[toId] || []).push(role);
    (cd.trail[toId] = cd.trail[toId] || []).push(cd.at[toId]);   // カードは同じ（役職だけが変わる）
    ONW.fixServants(g); if (ONW.avenger) ONW.avenger.fix(g); if (ONW.jesterGhost) ONW.jesterGhost.fix(g); if (ONW.telepathist) ONW.telepathist.fix(g); if (ONW.copylist) ONW.copylist.fix(g); if (ONW.prankster) ONW.prankster.fix(g);
    if (ONW.pureLover) ONW.pureLover.note(g, [toId]);
    if (ONW.chemical) ONW.chemical.normalize(g, toId);
    if (ONW.proxyAgent) ONW.proxyAgent.fix(g);
    if (ONW.twins) ONW.twins.sync(g);   // 双子: 上書き・コピーの連動
    if (ONW.twins && ONW.twins.isFamily(role) && ONW.twins.isFamily(g.currentRoles[toId])) role = g.currentRoles[toId];   // 双子をコピーしたら双子を経由せず直接三つ子等になる（作者補足 2026-12-19）
    return role;
  };
  /** 役職の昇格（姫君→女王）: そのカードの上で役職だけが書き換わる（カードは動かない。copyRole と同じ履歴の積み方）。役職に紐づく記録は役職が変わるだけなので消さない。戻り値: 新しい役職 */
  ONW.promoteRole = (g, id, role) => {
    const cd = cards(g);
    g.currentRoles[id] = role;
    const t = (g.roleTrail = g.roleTrail || {});
    (t[id] = t[id] || []).push(role);
    (cd.trail[id] = cd.trail[id] || []).push(cd.at[id]);   // カードは同じ（役職だけが変わる）
    ONW.fixServants(g); if (ONW.avenger) ONW.avenger.fix(g); if (ONW.jesterGhost) ONW.jesterGhost.fix(g); if (ONW.telepathist) ONW.telepathist.fix(g); if (ONW.copylist) ONW.copylist.fix(g); if (ONW.prankster) ONW.prankster.fix(g);
    if (ONW.multiPersona) ONW.multiPersona.syncOne(g, id);   // 多重人格: 昇格で役職が変わったら追随する（安全網）
    if (ONW.pureLover) ONW.pureLover.note(g, [id]);
    if (ONW.chemical) ONW.chemical.normalize(g, id);
    if (ONW.proxyAgent) ONW.proxyAgent.fix(g);
    if (ONW.twins) ONW.twins.sync(g);   // 双子: 上書き・コピーの連動
    return role;
  };
  /** シャッフラー: 山札から引いたカード(role)を、toId のカードの上に置く（役職はそのカードの上で書き換わる。カードそのものは動かない）。
   *  byCard = 置いたシャッフラーのカードID。印は g.shufflerMarks[置かれたカードID] = [{ by, role, from, to }, …]（席のカードIDで持つが、印はプレイヤー（席）につく。役職が交換で動いても印は動かない＝keepMarksOnSeat。複数のシャッフラーが同じカードに置いたら印は重なって全部残る。同じシャッフラーが置き直したときだけ新しい印に置き換わる。上書き（ドッペル・グレムリンのコピー・抹消）で全部消える）。
   *  上書きされた役職に紐づく記録（悪女・キューピッド・破局師・純愛者の選択、各役職のターゲットなど）は消し、新しい役職が従者・処刑人なら新しいご主人・ターゲットが決まる。
   *  履歴(roleTrail)には「置かれた役職」を1回分として積む（結果画面の役職の流れ）。戻り値: 置かれた役職 */
  ONW.shufflerPlace = (g, toId, role, byCard) => {
    const cd = cards(g), card = cd.at[toId], from = g.currentRoles[toId];   // from = 置かれる前のそのカードの役職（選ばれた人への通知「A から B」の A）
    g.currentRoles[toId] = role;
    if (ONW.threadSpinner) ONW.threadSpinner.losePair(g, toId);   // 上書きされた糸紡ぎのペアは消える（持ち主は敗北扱い）
    ["carmenTarget", "akujoHonmei", "akujoKeep", "cupidPair", "breakerTargets", "keyTargets", "avengerTargets", "jesterGhostTarget", "telepathistTarget", "copylistTarget", "pranksterPicks", "watchdogOwners", "dogMadmanOwners", "boarMadmanTarget", "pureLoverTargets", "loveTargets", "freeterTargets", "visitorTargets", "muzzleTargets", "gremlinPicks", "mimicRole", "cloneThoughtRole", "personaMaskRole", "sealTargets", "reverserTarget", "lawyerClient", "lawyerClientRole", "mosesBonus", "luckyDraw"].forEach((k) => { if (g[k]) delete g[k][toId]; });   // 上書きされた役職の記録は消す（servantMasters・execTargets は下の fix が整える）
    (g.pureLoverGen = g.pureLoverGen || {})[card] = ((g.pureLoverGen || {})[card] || 0) + 1;   // 置かれたカードは別の恋人関係（次の番号）
    const marks = (g.shufflerMarks = g.shufflerMarks || {}), by = byCard || card;
    const list = (marks[card] = (Array.isArray(marks[card]) ? marks[card] : marks[card] ? [marks[card]] : []).filter((e) => e.by !== by));   // 同じシャッフラーが同じカードに置き直したときは、新しい印だけ残す
    list.push({ by, role, from, to: toId });   // 複数のシャッフラーが同じカードの上に置いたときは、印が重なって全部残る（to = 置かれた時点の持ち主＝選ばれた人）
    const t = (g.roleTrail = g.roleTrail || {});
    (t[toId] = t[toId] || []).push(role);
    (cd.trail[toId] = cd.trail[toId] || []).push(card);   // カードは同じ（役職だけが変わる）
    if (ONW.mimic && ONW.mimic.isBorrow(role)) ONW.mimic.choose(g, toId, { fates: ONW.trailblazer && ONW.trailblazer.SHUFFLER_FATES });   // 9of9: シャッフラーで模倣の人狼が置かれたら、模倣先を決める（上で消した古い模倣先のあと）   // 開拓者が置かれたら、運命を新しく決める（マイクラ版 ensureTrailblazerFate）。シャッフラー経由の運命は調和・愉悦を除く3種（壊滅・記憶・存護）からのみ決まる（作者決定 2026-12-09。fates は開拓者の運命決定にだけ効き、模倣先の抽選には影響しない）
    if (role === "clone" && ONW.clone) ONW.clone.ensure(g, toId);   // クローンが置かれたら、思い込みを決める（上で消した古い思い込みのあと。山札自体には BLOCKED で入らない）
    if (role === "persona" && ONW.persona) ONW.persona.ensure(g, toId);   // ペルソナが置かれたら、仮面を決める（上で消した古い仮面のあと。マイクラ版 shufflerEligibleRoles の除外に無いので山札に入る）
    if (ONW.multiPersona) ONW.multiPersona.syncOne(g, toId);   // 多重人格: 置かれたら村人固定で登録＋「なったこと」が分かる、別の役職が置かれたら「なった先」を知らせる（マイクラ版シャッフラーの登録点）
    ONW.fixServants(g); if (ONW.avenger) ONW.avenger.fix(g); if (ONW.jesterGhost) ONW.jesterGhost.fix(g); if (ONW.telepathist) ONW.telepathist.fix(g); if (ONW.copylist) ONW.copylist.fix(g); if (ONW.prankster) ONW.prankster.fix(g);
    if (ONW.fixExecutioners) ONW.fixExecutioners(g);
    ONW.shufflerStamp(g, toId);   // 結果画面: 置かれた段階に「(+シャッフラー)」
    if (ONW.nanoka) ONW.nanoka.assignDerived(g, toId);   // なのかの形態が置かれたら、長夜・愛する人の対象をその場で割り当てる（マイクラ版 assignSilentNanokaDerivedTarget）
    if (ONW.pureLover) ONW.pureLover.note(g, [toId]);
    if (ONW.chemical) ONW.chemical.normalize(g, toId);
    if (ONW.proxyAgent) ONW.proxyAgent.fix(g);
    if (ONW.twins) ONW.twins.sync(g);   // 双子: 上書き・コピーの連動
    return role;
  };
  /** コスプレイヤー: 山札から選んだカード(role)を、id 自身のカードの上に置く（役職はそのカードの上で書き換わる。カードそのものは動かない）。
   *  上書きされた役職（コスプレイヤー）に紐づく記録は消す（copyRole と同じ）。履歴(roleTrail)には「置かれた役職」を1回分として積む。新しい役職が従者・処刑人ならご主人・ターゲットが決まる。戻り値: 置かれた役職 */
  ONW.cosplayPlace = (g, id, role) => {
    const cd = cards(g);
    g.currentRoles[id] = role;
    if (ONW.threadSpinner) ONW.threadSpinner.losePair(g, id);   // 上書きされた糸紡ぎのペアは消える（持ち主は敗北扱い）
    ["carmenTarget", "akujoHonmei", "akujoKeep", "cupidPair", "breakerTargets", "keyTargets", "avengerTargets", "jesterGhostTarget", "copylistTarget", "pranksterPicks", "watchdogOwners", "dogMadmanOwners", "boarMadmanTarget", "pureLoverTargets", "loveTargets", "freeterTargets", "visitorTargets", "muzzleTargets", "gremlinPicks", "mimicRole", "cloneThoughtRole", "personaMaskRole", "sealTargets", "reverserTarget", "lawyerClient", "lawyerClientRole", "mosesBonus", "luckyDraw"].forEach((k) => { if (g[k]) delete g[k][id]; });   // ペルソナはコスプレの山札に入らないので、仮面は消すだけ（新しく決めない）
    if (g.shufflerMarks) delete g.shufflerMarks[cd.at[id]];   // 上書きされたカードの上のシャッフラーの印は消える
    const t = (g.roleTrail = g.roleTrail || {});
    (t[id] = t[id] || []).push(role);
    (cd.trail[id] = cd.trail[id] || []).push(cd.at[id]);   // カードは同じ（役職だけが変わる）
    if (ONW.mimic && ONW.mimic.isBorrow(role)) ONW.mimic.choose(g, id);   // コスプレで模倣の人狼・開拓者になったら、模倣先・運命を新しく決める
    if (ONW.multiPersona) ONW.multiPersona.syncOne(g, id);   // 多重人格: コスプレで別の役職になったら「なった先」を知らせる（多重人格自体はコスプレの山札に入らない）
    ONW.fixServants(g); if (ONW.avenger) ONW.avenger.fix(g); if (ONW.jesterGhost) ONW.jesterGhost.fix(g); if (ONW.telepathist) ONW.telepathist.fix(g); if (ONW.copylist) ONW.copylist.fix(g); if (ONW.prankster) ONW.prankster.fix(g);
    if (ONW.fixExecutioners) ONW.fixExecutioners(g);
    if (ONW.pureLover) ONW.pureLover.note(g, [id]);
    if (ONW.chemical) ONW.chemical.normalize(g, id);
    if (ONW.proxyAgent) ONW.proxyAgent.fix(g);
    if (ONW.twins) ONW.twins.sync(g);   // 双子: 上書き・コピーの連動
    return role;
  };
  /** 結果画面の「(+シャッフラー)」: いま印の付いたカードを持っている人の「最新の段階」(roleTrail の末尾)を記録する。g.shufflerStamp[\"人ID|roleTrailの番号\"] = true。
   *  印が付いた席の人が怪盗・いたずらっ子・墓荒らしなどで役職を交換したあとの段階にも付く（交換する前の段階には付かない）。あとで上書きされて印が消えても、すでに付いた段階は履歴として残る */
  ONW.shufflerStamp = (g, id) => {
    const t = (g.roleTrail || {})[id];
    if (!t || !t.length || !g.shufflerMarks || !g.cards) return;
    const mk = g.shufflerMarks[g.cards.at[id]];
    if (mk && (!Array.isArray(mk) || mk.length)) (g.shufflerStamp = g.shufflerStamp || {})[id + "|" + (t.length - 1)] = true;
  };
  ONW.MAD_KIND = [];   // 狂人系(人狼陣営だが人狼判定ではない役職。groups.mad)

  // 役職の詳細情報。夜の行動順（wakeOrder）が小さいほど先に起きる。
  // wakeOrder が null の役職は夜に何もしない。
  // name / desc は元データ（state.js の ROLE_NAME / 役職説明）からそのまま転記。
  /** 変化役 → 変化先の候補（このオンライン版で使える役職のうち、同じ陣営のもの） */
  ONW.TRANSFORM_GROUPS = {};   // { 変化役: [変化先...] }。groups["transform:<変化役>"] を持つ役職から集める


  /** 新聞配達員の新聞に載せない役職（変化役は試合開始時に別の役職になるので、そもそも夜に能力を使わない） */
  ONW.NEWS_HIDDEN = [];   // groups.newsHidden
  /** 夜に能力を実際に使った役職を新聞に記録する（同じ役職は1回だけ。使った人の名前は残さない） */
  ONW.newsNote = (g, role) => {
    if (!g || !role || ONW.NEWS_HIDDEN.includes(role)) return;
    g.newsRoles = g.newsRoles || [];
    if (!g.newsRoles.includes(role)) g.newsRoles.push(role);
  };
  /** 観測の人狼用: 夜（と朝のうち）に能力を使った記録。from = 能力を使った人のID、players = 対象のプレイヤーID、graves = 対象の墓地番号(0始まり)。
   *  新聞と同じく、昼に酔いが覚めてからの能力は記録しない（呼ぶ側で判断）。同じ内容は観測結果の文章を作るときにまとめる */
  ONW.observeNote = (g, from, players, graves, role) => {
    if (!g || !from) return;
    const pl = (players || []).filter(Boolean), gr = (graves || []).filter((x) => Number.isInteger(x));
    if (!pl.length && !gr.length) return;
    // 足し忘れ防止: 能力を記録する役職には info.observe が必要（詩人・観測の人狼の闇鍋シナジーの対象を自動で作るため）。無い役職は1回だけ警告（ゲームは止めない）。
    //   観測の人狼にだけ見える役職（墓地だけが対象）は "grave"、プレイヤーを選ぶ役職は "player"
    if (role) {
      const want = pl.length ? "player" : "grave", have = ((ONW.ROLE_INFO || {})[role] || {}).observe;
      if (have !== want && have !== "player") { ONW._observeWarned = ONW._observeWarned || {}; if (!ONW._observeWarned[role]) { ONW._observeWarned[role] = 1; if (typeof console !== "undefined") console.warn("[observe] " + role + " は ONW.observeNote を呼んでいますが info.observe が " + (have || "未設定") + " です（期待: \"" + want + "\"）。役職ファイルの info に observe を足してください（docs/observe-synergy.md）"); } }
    }
    if (pl.length && ONW.watcher) ONW.watcher.touch(g, from, pl);   // 静観者: 能力を使われた記録（夜・朝のうちの能力は、実際に使われたときだけここを通る。鍵師のロックなどで不発の能力は数えない。docs/watcher.md）
    (g.observeLog = g.observeLog || []).push({ from, players: pl, graves: gr, role: role || null });   // role = そのとき使われた役職（詩人の通知用。観測の人狼は使わない。模倣の人狼は模倣先、墓荒らし・ドッペル経由は手にした役職）
  };
  /** 詩人・龍の結果開示の候補に載る役職か（夜に対象を選ぶ能力がある、または観測ログに載る自動能力を持つ。銀狼・ドーナツ屋・狂ったドーナツ屋は def.night が無いが観測ログには載るので候補に入れる。2026-11-29 作者報告「詩人の結果開示で銀狼を選べない」） */
  ONW.isPoetCandRole = (r) => { const d = ONW.roleDef(r) || {}; return !!d.night || !!(d.info && d.info.observe) || ["silver_wolf", "donut_shop", "crazy_donut_shop"].includes(r); };
  /** 詩人通知の件数の上限（マイクラ版 poetVisibleRoleLimit の初期値。1〜5） */
  ONW.POET_LIMIT = 1;
  /** 詩人通知の文章（マイクラ版 notifyPoetsAtDayStart と同じ形:「〇〇の能力が △△ に使われていました。」）。
   *  対象が墓地だけの能力は対象外。同じ（役職・対象）は1件にまとめ、ランダムに上限件数ぶん選ぶ。1件もなければ「対象を選ぶ夜能力は使われていませんでした。」 */
  ONW.poetPick = (g) => {
    const nm = (id) => ((g.players || []).find((q) => q.id === id) || {}).name || "?";
    const rn = (r) => ((ONW.ROLE_INFO || {})[r] || {}).name || "?";
    const evs = [], seen = [];
    (g.observeLog || []).forEach((e) => {
      if (!e.players || !e.players.length || !e.role) return;
      const pl = [...new Set(e.players)], key = e.role + "|" + pl.join(",");
      if (seen.includes(key)) return;
      seen.push(key); evs.push({ role: e.role, players: pl, line: `${rn(e.role)}の能力が ${pl.map(nm).join("、")} に使われていました。` });
    });
    if (!evs.length) return { events: [], lines: ["対象を選ぶ夜能力は使われていませんでした。"] };
    const sh = ONW.utils && ONW.utils.shuffle ? ONW.utils.shuffle(evs) : evs, ev = sh.slice(0, Math.max(1, Math.min(5, ONW.POET_LIMIT || 1)));
    return { events: ev.map((e) => ({ role: e.role, players: e.players })), lines: ev.map((e) => e.line) };
  };
  ONW.poetLines = (g) => ONW.poetPick(g).lines;
  /** 詩人（最終盤面で、酔いが覚めている人。封印されていない人）。通知は待機時間に1人1回だけ伝わる（g.poetSeen）。模倣の人狼が詩人を模倣していても受け取れる */
  ONW.poetHolders = (g) => (g.players || []).filter((p) => (ONW.chemical ? ONW.chemical.hasEff(g, p.id, ONW.ROLE.POET) : ONW.mimic.eff(g, p.id) === ONW.ROLE.POET) && !ONW.hiddenDrunk(g, p.id) && !(ONW.seal && ONW.seal.is(g, p.id)));
  /** 観測結果の文章（本家の「〇〇は△△に能力を使っていました。」と同じ形。墓地は「墓地N」）。重複は1回にまとめ、誰が使ったか分かるよう並びはランダム */
  ONW.observerLines = (g) => {
    const nm = (id) => ((g.players || []).find((q) => q.id === id) || {}).name || "?";
    const out = [];
    const add = (s) => { if (!out.includes(s)) out.push(s); };
    (g.observeLog || []).forEach((e) => {
      if (e.poetOnly) return;   // 詩人だけに伝わるイベント（ドーナツ屋の配達）は観測の人狼には見せない（マイクラ版準拠）
      e.players.forEach((t) => add(`${nm(e.from)} は ${nm(t)} に能力を使っていました。`));
      if (e.graves.length) add(`${nm(e.from)} は ${e.graves.slice().sort((a, b) => a - b).map((i) => `墓地${i + 1}`).join("、")} に能力を使っていました。`);
    });
    return ONW.utils && ONW.utils.shuffle ? ONW.utils.shuffle(out) : out;
  };
  /** 観測の人狼（最終盤面で、酔いが覚めている人）。観測結果は待機時間に1人1回だけ伝わる（g.observerSeen） */
  ONW.observerHolders = (g) => (g.players || []).filter((p) => (ONW.chemical ? ONW.chemical.hasEff(g, p.id, ONW.ROLE.OBSERVER_WOLF) : ONW.mimic.eff(g, p.id) === ONW.ROLE.OBSERVER_WOLF) && !ONW.hiddenDrunk(g, p.id) && !(ONW.seal && ONW.seal.is(g, p.id)));   // 模倣の人狼が観測の人狼を模倣していても観測できる（9of9）

  /** 道連れ系(めくれたとき別の人を巻き込む役職)。vote.js の resolveChain が参照する */
  ONW.TOMO_ROLES = [];   // groups.tomo

  /** メイヤーの投票数（ルーム設定 g.mayorVoteCount。本家と同じ 2〜10票、初期値2票） */
  ONW.mayorVotes = (g) => Math.max(2, Math.min(10, Math.round(Number(g && g.mayorVoteCount) || 2)));
  /** 狂ったメイヤーの投票数（ルーム設定 g.madMayorVoteCount。マイクラ版 madMayorVoteCount と同じ 2〜10票、初期値2票。メイヤーとは別の設定） */
  ONW.madMayorVotes = (g) => Math.max(2, Math.min(10, Math.round(Number(g && g.madMayorVoteCount) || 2)));
  /** 役職の説明文。メイヤーだけは、いまのルーム設定の票数を入れて返す（差し込みを持つ役職は roles/<役職>.js の descFor。それ以外は ROLE_INFO の desc そのまま） */
  /** 配布時・役職確認・ガイドに出す説明文の元: ①差し込み(descFor)を持つ役職は info.desc のまま（メイヤーの票数）→ ②役職ファイルの info.descShort（Web版だけ動きが違う役職を手で書き換えるとき）
   *  → ③マイクラ版の説明（js/role-desc-mc.js。陣営名の頭書きは付けない）→ ④info.desc（マイクラ版に無い役職・重複役職） */
  /** 陣営は役職の色で分かるので、説明文の頭の「村人陣営。」「人狼陣営。」「第三陣営。」は出さない（付けない・元の文にあっても外す） */
  const stripTeamPre = (t) => String(t || "").replace(/^(?:村人|人狼|第三)陣営(?:（[^）]*）|・[^。]*)?。\s*/, "");
  ONW.roleDesc = (role, g) => {
    const info = ONW.ROLE_INFO[role] || {};
    const f = g && ONW.roleHook ? ONW.roleHook(role, "descFor") : null;   // メイヤーの票数の差し込みは roles/mayor.js の descFor
    if (f) return stripTeamPre(f(info.desc || "", g));
    if (info.descShort) return stripTeamPre(info.descShort);
    const m = (typeof window !== "undefined" && window.ONW_MC_ROLE_DESC || {})[role];
    return stripTeamPre(m || info.desc || "");
  };


  // 役職の名前・陣営・夜の順番・説明文は、各役職ファイル(js/roles/<役職>.js)の info に書く。
  // ONW.ROLE_INFO は入れ物だけをここで作り、roles/base.js が役職ファイルの読み込みのたびに(同じ入れ物のまま)作り直す。
  ONW.ROLE_INFO = {};
  // 役職ファイルを作らない「重複役職」(酔っ払い・恋人)の情報。ROLE_INFO の最後(sort が大きい順)に並ぶ。
  ONW.COMMON_ROLE_INFO = {
    [ONW.ROLE.DRUNK]:        { name: "酔っ払い",     team: ONW.TEAM.THIRD,   wakeOrder: null, sort: 9000, desc: "議論時間の半分まで自分の役職が分かりません。覚めると役職を知り、能力を使えます。" },
    [ONW.ROLE.AMNESIA]:      { name: "記憶喪失",     team: ONW.TEAM.THIRD,   wakeOrder: null, sort: 9002, desc: "夜に自分のカードが「？？？」でめくれ、代わりにランダムな2人のカードがめくれて役職を知ります。ケミカル保持者が含まれる場合は、その人の2枚だけが分かります。\n勝利条件は元の役職どおりですが、能力は使えず、自動で発動する効果も働きません。人狼でも相方は分かりません。\n役職が入れ替わっても記憶喪失は付いたままです。\n選択や予想をしないと勝てない役職には付きません。\n配布時点で恋人だった場合は気付けませんが、後から恋人にされた場合は気付けます。\n黄泉と抹消の人狼では消えますが、少佐では消えません。\n記憶喪失COはできません。" },
    [ONW.ROLE.CHEMICAL]:    { name: "ケミカル",     team: ONW.TEAM.THIRD,   wakeOrder: null, sort: 9003, desc: "配役から役職カードを2枚配られ、両方の能力を使えます。ケミカル1人ごとに配役へ1枚追加が必要です。\n勝利条件は2枚のうち勝利優先度が高い方です。追加勝利役職が一番上で、村人陣営は人狼陣営より下、同優先度ならランダムにどちらかです。\n能力の対象になったとき、上書き・入れ替えが起きるのは優先度の高い方のカードです。\n占い結果など、他の人から見える役職は優先度の高い方のカードです。気まぐれな占い師には2枚とも見えます。\n予想や推理が必要な役職が優先度の低い側にある場合、その予想はできません。" },
    [ONW.ROLE.CLIENT]:      { name: "クライアント", team: ONW.TEAM.THIRD,   wakeOrder: null, sort: 9004, desc: "エージェントに能力の代行を依頼しています。\n自身の能力は使えず、結果も分かりません。" },
    [ONW.ROLE.LOVER]:        { name: "恋人",         team: ONW.TEAM.THIRD,   wakeOrder: null, sort: 9001, desc: "2人1組で相方が分かります。相方が死亡すると自分も死亡します。2人とも死ななければ恋人陣営の勝利です。" },
  };


  /**
   * ゲームフェーズ:
   *   "title"  … タイトル画面
   *   "setup"  … 人数・役職構成の設定
   *   "reveal" … 各プレイヤーへの配役・カード確認
   *   "night"  … 夜フェーズ（役職ごとの行動）
   *   "day"    … 昼フェーズ（議論タイム）
   *   "vote"   … 投票フェーズ
   *   "result" … 結果発表
   */
  ONW.PHASE = {
    TITLE: "title",
    LOBBY: "lobby",
    ONLINE_ROLE: "online_role",
    ONLINE_NIGHT: "online_night",
    ONLINE_MORNING: "online_morning",
    ONLINE_SPECTATE: "online_spectate",
    ONLINE_DAY: "online_day",
    ONLINE_VOTE: "online_vote",
    ONLINE_RESULT: "online_result",
    SETUP: "setup",
    REVEAL: "reveal",
    NIGHT: "night",
    DAY: "day",
    VOTE: "vote",
    RESULT: "result",
  };

  /**
   * 初期状態を生成する。
   * main.js から一度だけ呼ばれ、以後は ONW.game を直接書き換えていく。
   */
  ONW.createInitialState = function createInitialState() {
    return {
      phase: ONW.PHASE.TITLE,

      // --- セットアップ内容 ---
      roleCounts: ONW.defaultRoleCounts ? ONW.defaultRoleCounts() : {},   // 初期枚数・並びは各役職ファイルの info.deck / info.count(roles/base.js)
      revealTransforms: true,         // 変化公開（昼開始時に「変化前 → 変化後」を公開）
      smokeHideAbility: false,          // 煙幕の狂人の詳細設定: 煙幕のあいだ、昼の能力対象（酔い覚め夜能力・昼能力）のプレイヤー名を ？？？ にして席をシャッフルする（初期値OFF。投票とは別の設定）
      smokeHideVote: false,             // 煙幕の狂人の詳細設定: 煙幕のあいだ、投票対象のプレイヤー名を ？？？ にして投票開始時に席をシャッフルする（初期値OFF。能力対象とは別の設定）
      winLadderFx: true,                // 勝利の乗っ取り演出（結果発表で、成立した勝利が低い順に貼り重ねられる）。OFFなら最終結果だけ
      bubbleChat: true,                 // 吹き出しチャット（アモアス風。ホストがルーム設定のシステム設定で切り替える。初期はON。保存済みの設定があればそちらを優先）
      actionDoneBtn: false,             // 行動完了ボタン（システム設定。ONで夜・朝・夕(投票)が無限時間になり、生きている人間全員が「行動完了」を押したら次へ進む。昼の議論と待機時間は今までどおりタイマー。初期はOFF。作者指示 2026-12-18）
      cpuAi: false,                     // CPU AI議論(β版)（ホストの端末の小型AIで、CPUの発言・返事の言い方を自然にする。作者指示（2026-11-26）で設定は廃止され、常にOFF。内部実装だけ残る。js/cpu-ai.js）
  revealManualRoles: false,       // 配役した役職(変化していないカード)も変化公開に出す（マイクラ版 revealManualRolesAsTransforms）。変化公開がONのときだけ有効
      transformOff: [], transformWeights: {}, transformWeightsOld: {}, transformWeightMode: "new", transformMax: {}, cpuNames: [], cpuLobbyAchv: [], specRoster: [], hostSpec: false,                // 変化先の有無設定: OFFにした「変化役:変化先」の一覧
      transformCandidates: true,      // 変化先の候補をCOの役職一覧に出す（変化公開OFFのとき）
      addonsOn: [],                   // アドオン設定でONにしたアドオンIDの一覧（js/addons.js。ベータ役職など。モード共通で、ルーム設定と同じ経路で保存・同期される）
      transformFrom: {}, centerTransformFrom: {}, winnerIds: null, // ルーム設定の配役枚数
      debugOn: false, dbg: null, dbgWarn: [], dbgVotes: {}, dbgFoxVotes: {}, dbgDukeVotes: {},   // デバッグモード（debug.js）
      inGame: false,                  // 試合中か（ホストがルームに戻るまで true）
      spectators: [], specNames: {},  // 途中参加の観戦者
      deadIds: [], ghostLog: [], chatTab: "main", isDead: false, specInfo: null, specInfoOpen: true, nightResolved: false,   // 死亡者 / 霊界チャット / 観戦者向けの全員情報
      codeText: "", importText: "", codeMsg: "", coBoard: [], boardView: [], tfView: null, tfLines: [], tfPairs: [], deckPaper: null, boardOpen: false, resultChatOpen: false, nightInfoClosed: false,
      lobbyPlayers: [], meIndex: 0, showSettings: false, setPage: null, roleOpen: {}, presetName: "", renameIdx: null, renameText: "", isSpectator: false,
      timers: { deal: 5, night: 45, morning: 10, settle: 5, day: 120, vote: 30 }, // 各フェーズの秒数（起こる順: 役職配布(演出のあとの待ち) → 夜 → 朝 → 待機時間 → 昼・議論 → 夕方・投票。マイクラ版の初期値 / 朝・待機時間・役職配布は新規）
      graveCount: 2,                  // 墓地の枚数（マイクラ版の初期値）
      mayorVoteCount: 2,              // メイヤーの投票数（2〜10票。本家の mayorVoteCount と同じ初期値）
      madMayorVoteCount: 2,           // 狂ったメイヤーの投票数（2〜10票。本家の madMayorVoteCount と同じ初期値。メイヤーとは別の設定）
      seerGraveCount: 2,              // 占い師が一度に占える墓地の枚数（マイクラ版の初期値 seerCenterCount）
      fakeSeerGraveCount: 2,          // 偽占い師が一度に占える墓地の枚数（占い師とは別の設定）
      madSeerGraveCount: 2,           // 狂った占い師が一度に占える墓地の枚数（占い師とは別の設定）
      drunkChance: 100,               // 酔っ払いの枠の確率の初期値(%)（古い保存・ルールコードの1つだけの確率。drunkChances に無い枠はこれを使う）
      drunkChances: [],               // 酔っ払いの枠ごと(①②…)に、実際に酔う確率(%)（js/assign.js A.dupChance。アサイン設定のON/OFFに関係なく効く）
      assignOn: false,                // アサイン設定（役職設定 > アサイン設定）。OFFなら従来どおり配役設定の枚数がそのまま配役 / ONなら配役設定の枚数が候補になり、陣営ごとの最少〜最大人数と役職ごとの確率で配役数ぶんを抽選（js/assign.js, docs/assign.md）
      assignRange: { village: [0, 0], wolf: [0, 0], third: [0, 0] },   // アサイン設定: 陣営ごとの [最少人数, 最大人数]（初期値は 0/0。ON/OFFを切り替えても残る）
      assignChance: {},               // アサイン設定: 役職ID → [①の確率, ②の確率, …]（%。書いていない札は100%）
      missingRoles: [],               // アサイン設定: 試合で選ばれなかった候補（欠け。結果の役職履歴の下に出る）
      drunkCount: 0,                  // 酔っ払い(重複役職)の人数。配役の枚数には数えない
      loverCount: 0,                  // 恋人(重複役職)の組数。配役の枚数には数えない
      loverChance: 100,               // 恋人の組の確率の初期値(%)（古い保存・ルールコードの1つだけの確率。loverChances に無い組はこれを使う）
      loverChances: [],               // 恋人の組ごと(①②…)に、実際に恋人になる確率(%)（js/assign.js A.dupChance）
      loverOf: {},                    // 恋人の相方 id → 相方の id（試合中。2人とも入っている）
      amnesiaCount: 0,                // 記憶喪失(重複役職・ベータ役職)の人数。配役の枚数には数えない（アドオンONのときだけ付く）
      amnesiaChance: 100,             // 記憶喪失の枠の確率の初期値(%)（amnesiaChances に無い枠はこれを使う）
      amnesiaChances: [],             // 記憶喪失の枠ごと(①②…)に、実際に付く確率(%)（js/assign.js A.dupChance）
      amnesiaOverlay: {},             // 記憶喪失が重なっている人 id → true（試合中。人についている）
      chemicalCount: 0,               // ケミカル(重複役職・ベータ役職)の人数。1人ごとに配役が1枚増える（アドオンONのときだけ付く）
      chemicalChance: 100,            // ケミカルの枠の確率の初期値(%)（chemicalChances に無い枠はこれを使う）
      chemicalChances: [],            // ケミカルの枠ごと(①②…)に、実際に付く確率(%)（js/assign.js A.dupChance）
      chemicalOverlay: {},            // ケミカルが重なっている人 id → もう1枚のカード（試合中。人についている）
      chemicalMissing: [],            // ケミカルが欠けて実盤面から消えた札 [{ role, from }]（変化公開・公開情報には残す。結果の欠けは missingRoles）
      amnesiaInfo: {},                // 記憶喪失の人が知っている2人 id → [{ id, role }]（配布時に固定）
      amnesiaFakeInfo: {},            // ハッキングされた記憶喪失の人に見せる、知っている2人のランダムな結果 id → [{ id, role }]（1回だけ決めて固定。js/roles/beta/dup/amnesia.js A.known）
      drunkOverlay: {},               // 酔っ払いが重なっている人 id → true（試合中）
      drunkRevealed: {},              // 酔いが覚めた人 id → true
      drunkSober: false,              // 昼の酔い覚めの判定が済んだか
      drunkHist: [],                  // 酔っ払いが出た直近2試合の、酔った人 id の一覧（古い順。試合をまたいで残る。酔っ払いの順番: docs/drunk-order.md）
      soberLines: {},                 // 酔いが覚めた人 id → 覚めたあとに受け取った情報
      villageSize: 4,                 // 何人村（参加者＋CPUの定員。超えて入った人は観戦側）
      cpuCount: 0,                    // CPU人数（定員に含む）
      fakeWolfWhenNoWolf: true,       // 狂人代用人狼（人狼不在時に狂人を1人人狼判定へ昇格）
      turnRelay: "cf",                // 中継サーバー（ルーム設定で切替）: "cf"=Cloudflare（推奨） / "metered"=Metered
      gameMode: "onw",                // ゲームモード（ルーム設定で切替）: "onw"=ワンナイト人狼 / "ww"=人狼モード（複数日）。人狼モードの進行状態は g.wwState、自分の画面用は g.wwView（js/ww/）
      wwComm: true,                   // 人狼モード: 内通（狼同士が分かり、狼チャットが使える）
      wwSelfBite: false,              // 人狼モード: 自襲撃（狼が狼を襲撃先に選べる）
      wwNoBite: true,                 // 人狼モード: 噛みなし（その夜は襲撃しない選択肢）
      wwFirstDivine: "random",        // 人狼モード: 初日占い: "none"=なし / "normal"=あり / "random"=ラン白
      wwRepeatGuard: false,           // 人狼モード: 連続護衛（同じ人を連続した夜に護衛できる）
      wwRunoff: true,                 // 人狼モード: 決選投票あり
      wwRunoffSpeech: false,          // 人狼モード: 決選弁明あり（決選投票の前に弁明タイム）
      wwDefenseStyle: "solo",         // 人狼モード: 決選弁明の方式: "solo"=一人ずつ（1人30秒） / "all"=全員同時（一括60秒）
      wwTieLimit: 2,                  // 人狼モード: 同数リミット（同数が何回続いたら決着させるか。1〜5）
      wwTieAction: "none",            // 人狼モード: 同数リミット到達時の処理: "none"=追放なし / "random"=同数候補からランダムで1人追放
      wwVoteReveal: true,             // 人狼モード: 投票先開示（誰が誰へ投票したかを全員へ開示する。一斉投票のときにだけ効く）
      wwVoteStyle: "simul",           // 人狼モード: 投票方式: "simul"=一斉投票 / "handFree"=挙手制自由投票 / "handOrder"=挙手制順番投票 / "maxTournament"=最大トーナメントルール（自分の番に質問してから投票）
      wwVoteReason: false,            // 人狼モード: 投票理由タイム（挙手制・最大トーナメントルールの自分のターンに、投票前に理由を述べる時間）
      wwState: null,                  // 人狼モード: ホストだけが持つ進行状態（js/ww/werewolf.js）
      wwView: null,                   // 人狼モード: 自分の画面用の見え方（ホストから届く）
      wwChannel: "main",              // 人狼モード: チャットの送信先: "main"=全体（死亡者は霊界） / "wolf"=狼チャット
      wwWolfLog: [],                  // 人狼モード: 自分が見られる狼チャットの履歴
      wwSel: null,                    // 人狼モード: 夜の行動で選んでいる対象（再描画しても残す）
      promotedWolfIds: [],            // 昇格した狂人のID
      playerCount: 3,                 // 実プレイヤー人数（墓地カードは自動で +3）
      selectedRoles: [                // 使用する役職（枚数 = playerCount + 3 になるよう選ぶ）
        ONW.ROLE.WEREWOLF,
        ONW.ROLE.WEREWOLF,
        ONW.ROLE.SEER,
        ONW.ROLE.ROBBER,
        ONW.ROLE.TROUBLEMAKER,
        ONW.ROLE.VILLAGER,
      ],

      // --- プレイヤー ---
      players: [],                    // [{ id, name, isCpu }]
      matchStartHumans: null,            // 試合開始時の人間数（観戦含む。1人開始の試合だけ0人でも30分端末に残す）

      // --- 配役結果 ---
      initialRoles: {},               // { playerId: role }  配られた直後の役職
      currentRoles: {},               // { playerId: role }  夜の行動で変化した後の役職
      center: [],                     // 墓地に伏せた3枚の役職

      // --- 夜フェーズ ---
      nightStepIndex: 0,              // 現在の夜アクション手番
      nightOrderCache: [],            // その回で実際に行動する役職の並び

      // --- 昼・投票フェーズ ---
      votes: {},                      // { voterId: targetId }

      // --- 結果 ---
      eliminated: [],                 // 投票で追放されたプレイヤーID
      winners: [],                    // 勝利した陣営（複数もありうる）

      // --- ログ ---
      log: [],
    };
  };

  // アプリ全体で共有する唯一のゲーム状態
  ONW.game = ONW.createInitialState();

})(window.ONW);
