/**
 * 煙幕の狂人（マイクラ版 SMOKE_MADMAN を参考）: 人狼陣営の「狂人系」。夜の能力はなく、人狼が誰かも分からない（狂人と同じ）。
 *   ・効果はひとつ: 待機時間の時点で、現世にいる（死亡していない）煙幕の狂人がいると、煙幕が焚かれる。
 *       - 画面がもくもくしはじめて、白い半透明の画面になる（カード・プレイヤー名の光る飾りは廃止）。
 *       - 待機時間の演出（スター・女王・フリーター・訪問者・観測・後覚者の公開など）が出なくなる。
 *       - 変化公開は出るが、それよりあとの演出（新聞・暴露・愉快犯の笑い声・麻婆豆腐・パン）は出ない。
 *       - 隠された基本情報（スター・人狼王・暴露・愉快犯・麻婆豆腐・パン・混沌新聞）は、情報確認にも載らない（「煙幕通知」の1行だけ載る。2026-11-07 変更）。
 *   ・封印されている煙幕の狂人は発動しない（マイクラ版 hasActiveSmokeAtDayStart の isSealedPlayerId）。
 *   ・酔っ払い（酔いが覚めていない）の煙幕の狂人は発動しない。昼に酔いが覚めたとき、その時点から煙幕が焚かれる（マイクラ版: 酔い覚め後の昼通知の再判定）。
 *   ・墓荒らし・ドッペルゲンガーで手にした煙幕の狂人は、最終盤面で持っていれば待機時間の時点で発動する。模倣の人狼が模倣している場合も発動する（マイクラ版 roleForMimicEffect）。
 *   ・人狼判定には数えない（狂人系の基本のまま）。勝敗は狂人系の基本のまま（勝利優先度に新しい行は要らない）。
 *
 * 実装の場所:
 *   ・登録: このファイル（info / groups）と index.html の <script>（1of4）
 *   ・煙幕の判定: このファイルの ONW.smoke（holders / settle / late）。待機時間の最後（settlePost）で判定し、酔っ払いの煙幕の狂人は酔い覚め（net.js の soberUp）で判定する（2of4）
 *   ・待機時間・昼の演出を飛ばす: js/net.js の toSettle（settle を quiet にして smoke を送る）・toDay（紙の待ち時間なし）・onMsg（news / expose / prankster / mapo / bread / starup / kingup / crownup / queenup は g.smokeOn のとき演出なしで情報だけ反映）（2of4）
 *   ・見た目（もくもく・白い半透明・縁と名前の光）: js/stage.js の stage.smoke / smokeSync と css/style.css の .smk-* / body.smoke-on（3of4）
 *   ・情報確認の「煙幕通知」: js/ui.js（2of4）
 *   ・ルールコード: js/settings.js（ONW78）
 *
 * 勝利優先度: docs/victory-priority.md に新しい行は要らない。重複役職: 特別な扱いなし。
 * 並び: js/roleorder.js の ONW.ROLE_ORDER に smoke_madman はすでに入っている（wiki の order 106）ので、末尾追加は不要。
 * 実装の進み具合は docs/smoke-madman.md を参照（1of4=登録 / 2of4=判定・演出を飛ばす / 3of4=見た目 / 4of4=総合・docs）。
 */
(function (ONW) {
  const R_ = () => ONW.ROLE.SMOKE_MADMAN;
  /** 昼のはじめに死ぬことが決まっている席（すでに死亡・妖狐と妖狸の呪殺とその連鎖・背徳者の発狂とその連鎖）。マイクラ版 preVoteDeadIds と同じ扱い: この席の煙幕の狂人は発動しない */
  function doomed(g) {
    const s = new Set(g.deadIds || []);
    [...(g.foxSettleIds || []), ...(g.foxPending || []), ...(g.tanukiSettleIds || []), ...(g.tanukiPending || []), ...(g.madSettleIds || []), ...(g.madPending || [])].forEach((id) => s.add(id));
    [...(g.foxChainSettle || []), ...(g.tanukiChainSettle || []), ...(g.madChainSettle || [])].forEach((e) => { if (e && e.id) s.add(e.id); });
    return s;
  }
  /** いま煙幕を焚ける煙幕の狂人（最終盤面で持っている・模倣の人狼の模倣先でもよい・ケミカルのもう1枚でもよい・酔いが覚めている・封印されていない・昼のはじめに死なない） */
  function holders(g) {
    const dead = doomed(g);
    const has = (id) => ONW.chemical && ONW.chemical.hasEff ? ONW.chemical.hasEff(g, id, R_()) : ONW.mimic.eff(g, id) === R_();
    return (g.players || []).filter((p) => has(p.id) && !ONW.hiddenDrunk(g, p.id) && !(ONW.seal && ONW.seal.is(g, p.id)) && !dead.has(p.id));
  }
  const TEXT = "煙幕の狂人に煙幕を投げられたため、変化公開以外の昼の通知や演出が見えなくなりました。";
  /** 煙幕中に隠す待機時間の通知（settleMsg フックの役職ID）。マイクラ版 announceDayStartNotificationsInOrder が煙幕で出さない昼通知に対応する:
   *  従者・弁護士(依頼人)・フリーター(就職先)・訪問者(訪問先)・女王/狂った女王・カルメン・口封じ・封印・鈴・ドーナツ・詩人・見張り・観測・
   *  ケセド(受け取り側)・スクリューガム・多重人格・反転(された側)・天啓者・墓守(全体公開も、本人のめくれ・荒らされ通知も。2026-12-22作者訂正)。
   *  隠さない例外: 変化公開・死亡の知らせ(妖狐/妖狸/背徳者)・代行者の指令・ホタル/サム・魔法少女の闇堕ち本人・
   *  自分の役職/変化の知らせ(後覚者・姫君昇格・娘ちゃん・背徳者の狂人化・弁護士のオポチュニスト化・ラッキーブロック本人)・
   *  自分の能力結果(魔法使い・抹消・猪の突進先・復讐/恨み対象・接続先など持ち主側)。
   *  持ち主と受け手が混ざる役職(純愛者・悪女・キューピッド・テレパシスト・弁護士)は下の hiddenLog の文面で受け手側だけ隠す。 */
  const HIDDEN_SETTLE = new Set(["oracle", "servant", "freeter", "visitor", "queen", "mad_queen", "carmen", "muzzle_madman", "seal_madman", "elfrinde", "bell_miko", "donut_shop", "crazy_donut_shop", "poet", "lookout", "observer_wolf", "chesed", "screw_gum", "multiple_personality", "reverser", "hakamori"]);
  /** 煙幕中に隠す昼メッセージ（他者から届く通知）。自分の昼能力の結果・死亡の知らせ・指令/ホタル/闇堕ちの例外は含めない */
  const HIDDEN_DAY = new Set(["servantday", "lawyerday", "carmenday", "jobday", "revday", "queenup", "crownup", "muzzle", "bellnews", "donutnews", "mpnews", "screwnews", "chesednews", "icarusnote", "icarusfx", "oraclenews", "luckypub", "sealnews", "monkeyfx", "hakamoriday"]);   // sealnews: 封印通知（待機時間の封印通知と同じく隠す。酔い覚め・昼連鎖で届く分も）。monkeyfx: 猿凸の演出（全員の画面で能力を使った人のカードがめくれる昼の演出）。hakamoriday: 墓守への昼の荒らされ通知（本人にも届かない。2026-12-22作者訂正）
  /** 受け手側だけ隠す通知文（朝ログ hold の重複・酔い覚め文・再入室の再送でも情報確認に漏れないための文面判定） */
  const HIDDEN_LOG_RES = [
    /^あなたの従者がいるようです。$/,
    /^あなたに弁護士がついています。$/,
    /あなたのところにフリーターの .* が就職しました。/,
    /あなたのところに訪問者の .* が訪問してきました。/,
    /^あなたは.*に囁かれました。$/,
    /^(カルメン|調和開拓者)によりクライアントへの追加能力が依頼されました。$/,   // エージェント宛のカルメン追加能力通知も煙幕で隠す
    /^【口封じ通知】/,
    /^鈴の音が.*聞こえました。$/,
    /^銀狼の気配は(あります|ありません)。$/,
    /^テレパシストに接続されました。$/,
    /^あなたは純愛者の .* に選ばれ、恋人になりました。$/,
    /^あなたは悪女の .* に選ばれ、恋人になりました。$/,
    /^あなたはキューピッドに選ばれ、.* と恋人になりました。$/,
    /^あなたは.+ と恋人になりました。$/,   // 双子の相方の恋人で増えた分（持ち主側の同じ文も待機時間の情報として隠す。2026-12-22煙幕監査）
    /^【代行者通知】$/, /^代行者に守られているようです。$/,   // 代行者の守れ対象への通知（指令本人は例外。2026-12-22煙幕監査）
    /^ケセドから(コーヒー|占い結果)を受け取りました。/,
    /が墓地にいるようです。$/,   // 墓守の全体公開
    /^墓地\d+は.+でした。$/,   // 墓守本人のめくれた墓地（酔い覚め文・再入室でも隠す。占い師の「墓地○枚目は「△△」でした。」とは形が違う）
    /^墓地\d+(が\d+回)?(と墓地\d+(が\d+回)?)*が荒らされ(ていました|ました)。$/,   // 墓守の荒らされ通知（待機時間の報告形・昼の即時形）
    /^【観測通知】$/, /^【詩人通知】$/, /に能力を使っていました。$/, /の能力が .* に使われていました。$/,
    /^対象を選ぶ夜能力は使われていませんでした。$/, /^観測できる夜能力はありませんでした。$/,
    / は女王です。$| は狂った女王です。$/,
    /^【封印通知】/,
    /^(粗悪な)?ドーナツが届きました。$/,
    /^あなたは反転者に選ばれたため、勝利条件が反転しました。/,
    
    /^イカロスが誰かに投票を分け与えたようです。$/,
    /^現世に.*がいるようです。$/, /^現世に単独勝利の可能性がある第三陣営はいないようです。$/,   // 天啓者の天啓（待機時間・酔い覚め・昼移動。2026-12-21作者確認）
    /ラッキーブロックから.*出てきたようです。|ラッキーブロック.*は.*を出したようです。|ラッキーブロック.*は何も出せなかったようです。/,
  ];
  const hiddenLog = (t) => typeof t === "string" && HIDDEN_LOG_RES.some((re) => re.test(t));
  ONW.smoke = {
    TEXT, holders, HIDDEN_SETTLE, HIDDEN_DAY, hiddenLog,
    /** 煙幕が見えている画面か（観戦者・観戦中のホストは煙幕自体が出ないので隠さない） */
    hiding: (g) => !!(g && g.smokeOn && !g.isSpectator && !(g.hostSpec && ONW.net && ONW.net.isHost)),
    /** 煙幕が焚かれているか（待機時間の最後に決まる。酔っ払いの煙幕の狂人は酔い覚めから） */
    on: (g) => !!(g && g.smokeOn),
    /** 待機時間の最後（net.js の toSettle の settlePost）: 最終盤面で判定して g.smokeOn に入れる。戻り値: 煙幕が焚かれるか */
    settle(g) { g.smokeLate = false; g.smokeOn = holders(g).length > 0; return g.smokeOn; },
    /** クライアントへ送る「煙幕が焚かれた」メッセージ。hide = 詳細設定 [能力対象名隠し, 投票対象名隠し]（初期値OFF。クライアントが g.smokeHideAbility / g.smokeHideVote に入れる。js/stage.js の名前隠し・席のシャッフルが使う） */
    msg: (g, extra) => ({ t: "smoke", on: true, hide: [g.smokeHideAbility === true ? 1 : 0, g.smokeHideVote === true ? 1 : 0], ...(extra || {}) }),
    /** 昼のうち（酔いが覚めた直後）: まだ焚かれていなければ判定し、焚かれるなら全員へ smoke を送る（煙幕は一度焚かれたら昼のあいだ続く）。戻り値: 新しく焚かれたか */
    late(c) {
      const g = c.g;
      if (g.smokeOn || g.phase !== c.PH.ONLINE_DAY || !holders(g).length) return false;
      g.smokeOn = true; g.smokeLate = true;
      const m = ONW.smoke.msg(g, { late: true }); c.sendAll(m); c.sendSpec({ ...m, quiet: true });
      return true;
    },
  };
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
    if (fin === "smoke_madman" && g.smokeOn) {
      // 朝の告知があったか（マイクラ版 hasAnyDayNoticeForSmokeAchievement の8種）: パン屋/新聞/女王の通知/人狼王の通知/姫君の朝昇格/スター/暴露狂人。記録が無い告知は最終盤面から導く（パン屋・スター・人狼王・女王は最終盤面にいれば朝に告知が出ている）
      const effIs = (role) => players.some((p) => (ONW.mimic && ONW.mimic.eff ? ONW.mimic.eff(g, p.id) : (g.currentRoles || {})[p.id]) === role);
      const notice = !!(g.newsAnnounced || (g.newsRoles || []).length > 0 || Object.keys(g.exposeTargets || {}).length > 0
        || Object.values(g.princessUp || {}).some((u) => u && u.when === "settle")
        || effIs("baker") || effIs("star") || effIs("wolf_king") || effIs("queen"));
      if (notice) out.push("smoke_hid_notice");
    }
    return out;
  }

  ONW.defineRole("smoke_madman", {
    achievements,   // 実績
    info: { sealTarget: true, deck: 100, name: "煙幕の狂人", team: ONW.TEAM.WOLF, wakeOrder: null, sort: 1.698,
      desc: "夜の能力はなく、人狼が誰かも分かりません。待機時間の時点で現世にいると煙幕を投げ、画面が白い煙に包まれます。変化公開以外の昼の演出・通知が見えなくなります（隠された基本情報は情報確認にも載りません）。封印されているときは発動しません。" },
    groups: { mad: 2.99, "transform:dark_avatar": 23 },
    /** 待機時間の最後（変化・模倣・CPUの後覚者がそろったあと）: 煙幕が焚かれるか決める。net.js の toSettle が、焚かれるなら settle を quiet にして smoke を送る */
    settlePost: { order: 110, run(c) { ONW.smoke.settle(c.g); } },   // order 110: 関数形式で登録された他役職の settlePost（デフォルト order 100。魔法少女の闇堕ち・ケセドのコーヒー・代行者の指令など）より後に動かし、「煙幕の判定は待機時間の最後」を保証する
  });
})(window.ONW);
