/**
 * ラッキーブロック（lucky_block）: 第三陣営・ベータ役職2つ目（作者仕様 2026-12-09）。
 *
 * ・自動能力（夜に能動的な選択はしない）。会議開始前に、
 *     20%で勝ち組（winner）/ 20%で負け組（loser）/ 60%で「ラッキーブロック候補」プールから
 *     陣営を問わないランダムな役職に変化する。
 * ・抽選は配役時（assignAll）にカード単位で決めて g.luckyDraw（ROLE_BOUND: カードに付いて動く）に固定する。
 *   プレイヤーには待機時間まで明かされない。夜の解決の間は最後までラッキーブロック本人として扱われる
 *   （口封じ・ドーナツ・女王などの夜能力は通常どおり受ける／発動する）。
 * ・変化の発効は夜の解決順の一番最後: settlePre order 900（抹消の人狼・少佐などの settlePre より後）。
 *   発効時点で現在の保持者（currentRoles が lucky_block のプレイヤー）ごとに判定する。
 * ・ロック（鍵師の keyLocks）または封印（ONW.seal）で変化できなかった場合:
 *   抽選結果（勝ち組・負け組・変化のいずれでも）は発効せず、ラッキーブロックのまま
 *   「無条件で追加勝利」になる（vote.js の勝ち組の追加勝利と同じ位置・同じ強さで判定する。
 *   ONW.luckyBlock.blockedWinners を vote.js が参照）。封印は能力自体を止めるが、カードの文面どおり
 *   「変化できなかった場合」の追加勝利は発生する、という解釈で実装した。
 * ・変化先の役職が夜能力を持つ場合、その能力を昼中に1回だけ使える
 *   （カルメン／酔い覚めと同じ morningAct の昼連鎖。dayStart で付与。CPU は少し遅れて自動使用）。
 * ・相方が分かる例外: 変化先が統率の人狼（command_wolf）/ 狂信者（cultist）/ 魔界公爵（demon_duke）の
 *   ときだけ、それぞれ本来の見え方（統率情報は役職名、狂信者・公爵は🐺）で相方のカードが
 *   本人のカードと同時にめくれる。それ以外の人狼陣営の役職に変化した場合は相方は分からない
 *   （シャッフラー・コスプレ等の既存の変化経路でも、変化先の相方情報は変化した本人には
 *   その場では渡されない作法に合わせた）。
 * ・魔法使い: 発効は「自分の役職を変えた」変化なので、魔法使いがいれば変化後の役職（勝ち組・負け組への
 *   変化を含む）を奪われる（applyAll で ONW.magician.trySteal を呼ぶ。他の自己変化役職と同じ入口）。
 *   奪われた人は村人になり、変化先に紐づく記録（ROLE_BOUND_KEYS）は魔法使いへコピーされる。
 *   抽選の記録（g.luckyResult）は奪われた側に残り、結果の文章・待機時間のめくれ演出は抽選結果のまま出す
 *   （他の盗み被害者と同じ「取ったと思う」扱い）。ただし昼の能力使用は、最終役職が変化先ではないので
 *   dayStart の判定で自動的に付与されない（連鎖能力は使えない、の統一解釈。魔法使い側にも付与されない）。
 *   変化先が魔法使い自身のときは奪われない（trySteal の共通ルール）。ロック・封印で発効しなかった
 *   （blocked）場合は変化自体が無いので盗みも起きない。
 * ・保持者判定は currentRoles のみ（墓守と違い模倣の人狼の借り物では発動しない: 変化はカード自体の
 *   書き換えなので、模倣で借りただけの人はラッキーブロックにはならない、という解釈）。
 *   墓荒らし・ドッペルゲンガー・グレムリンのコピーで本当に lucky_block になった人は保持者になる
 *   （コピーで来たカードに抽選が無ければ、その場で新しく抽選する）。
 * ・酔っ払い: 酔っている間は変身も公開もしない。順序は「酔い覚め→ラッキーブロック→変化」で、
 *   酔いが覚めた瞬間（soberJudge）に発効し、公開抽選もその同時に引いて公開演出バナーを出す
 *   （公開が無い抽選のときはバナーも無い。作者決定 2026-12-20）。
 *   昼の能力使用は通常の酔い覚めの連鎖が最終役職で開く。
 *   酔い覚めのめくれ演出は2段階: まずラッキーブロックのカードがめくれ（本人は自分の本当の役職を
 *   知らなかったので、まずラッキーブロックだったことが明かされる）、裏に戻ってから変化後の役職で
 *   めくれる（soberExtra の peek.lucky を stage.js の soberFlash が受ける。勝ち組・負け組も同じ2段階。
 *   ロックで blocked のときは、ラッキーブロックのあとにいつもの鍵失敗演出（🔒に弾かれて揺れる）を出す。
 *   封印で blocked のときは最終役職もラッキーブロックなので通常の1回だけ）。
 * ・ハッキング: 本物の保持者がハッキングされている間は本物の開示は出ない。ラッキーブロックと
 *   思い込んでいる人には、偽の抽選結果を1回だけ決めて（g.hackPub）めくれ演出つきで見せる（墓守と同じ作り）。
 * ・変化候補（ラッキーブロック自身が対象になるか）: 銀色の影 ○（groups）/ シャッフラー ○（BLOCKED に無い）/
 *   光の使徒 ×・闇の化身 ×（groups に入れない）/ コスプレ ×（ELIGIBLE に入れない）/
 *   模倣 ×（mimic_wolf.js の NON_MIMICABLE に追加）/ ペルソナ ×（persona.js の EXCLUDED に追加）/
 *   ラッキーブロック候補 ×（自身のプールに自分は入らない）。
 * ・実績: 今回は追加しない（作者から実績名の指定が無いため）。achievements を持たなくても壊れない。
 * ・CPU: 保持者がCPUでも抽選・変化は正しく解決される。変化後は ONW.cpu.learnInfo で新しい役職の
 *   知識（統率情報・人狼の相方など）を覚える。専用の発言は持たない（CPU発言の既存ルールの範囲内）。
 *
 * ・公開抽選（2026-12-09 作者仕様で追加）: 変化抽選とは別に、保持者ごとに公開方法を
 *   発効時（applyAll。酔っていた保持者は酔い覚め時）に抽選して luckyResult.pub に持つ。
 *   "what" 40% = 結果だけのバナーが本人を含む全員に届く（本人もバナーの有無で公開されたかどうか
 *   判断できる） / "none" 40% = 誰にも知らせない（バナーも無い） /
 *   "who" 20% = 誰が・何になったかまでのバナーとその人のカードのめくれが本人以外にだけ届き、
 *   本人には通知も情報確認の記録も残らない。
 *   勝ち組・負け組・blocked（変化できなかった）にも同じ抽選を適用する（blocked の "who" では
 *   カードはラッキーブロックのままめくれる）。バナーの変化先は他者の目線なので実際の役職名で出す。
 * ・公開文の文面と置き場（2026-12-10 作者指定）: "what" は「ラッキーブロックから□□が出てきたようです。」、
 *   "who" は「ラッキーブロック〇〇は□□を出したようです。」、リザルトの役職情報は
 *   「ラッキーブロック〇〇は□□を出していました。」。公開文は本人の「得た情報」には入れず、
 *   情報確認の「公開された情報」側にだけ載せる（公開時の記録は公開側の1件だけ。本人の個人文は
 *   resultText のまま別に残る）。
 * ・結果開示（2026-12-10 作者指示）: 保持者（配られた人＋変化してなった人）の結果開示は、
 *   シャッフラーの開示と同じく候補プールから変化先を選ぶ作りにする（coResult kind "lucky":
 *   結果の種類を選ぶ → 変化した場合は試合中のプール pool() から変化先を選ぶ。勝ち組・負け組・
 *   変化できなかった場合も選べる）。他の役職の開示フォームにはラッキーブロック候補は出さない
 *   （co.js のシャッフル候補/コスプレ候補ボタンには足さない）。CPUも同じ: 本当の結果は
 *   g.luckyResult から（変化先はプールから引かれている）、手にしたと騙る嘘の結果（cpuChainLie）も
 *   抽選と同じ割合で作り、変化先はプールからだけ選ぶ。
 * ・候補プールの自認カテゴリ解除（2026-12-09 作者指定）: 呪われし者・忘却の人狼・狼夢人・ヴァニティ・
 *   偽占い師の5役職だけ SHOWN_ALLOWED で候補に戻す。変化した本人の見え方・情報確認の文は自認どおり
 *   （resultText が shownRole の名前を使う）。狼憑き・狐憑き・姫君は別カテゴリでも除外されるため戻らない。
 * ・開拓者への変化: 発効時の安全網 ONW.mimic.choose が運命を決める（配役の開拓者と同じ g.mimicRole）。
 *   本人への開示は settleMsg で通常経路と同じ運命の文を出し、運命の枠（mimic view）は luckyFlip.mimic で
 *   本人のクライアントに届ける。ハッキングの偽の変化先が開拓者のときは偽の運命を1回だけ決める。
 * ・配役時セットアップの後追い（候補プール全132役職の洗い出しで追加）: 変化は夜の解決の最後なので、
 *   配役・夜開始時に走る初期化が変化先ぶんは走らない。発効時に applyAll が後追いする:
 *   墓守 = めくる墓地の決定（ONW.hakamori.decidePeeks の保持者ぶん補完）/ 弁護士 = 依頼人の決定と
 *   オポチュニストへの変化判定（ONW.lawyer.assignNow + judge。変化した場合はそちらが変化結果に
 *   なる。酔っている場合は酔い覚め時の soberJudge が行うので後追いしない）。
 * ・弁護士の演出（作者仕様 2026-12-09）: 弁護士になることは発効時点で決まっているので、依頼人への
 *   通知（「あなたに弁護士がついています」バナー）は通常経路と同じく弁護士側の settleMsg が依頼人に
 *   届ける（LB経由でも lawyersOf が引けることを実フローで確認済み）。本人のカードはまず弁護士として
 *   めくれ、依頼人のカードも同時にめくれる（luckyFlip.partners）。オポチュニストに変化する場合は、
 *   弁護士にめくれてからオポチュニストにめくれる二段めくれにする（luckyFlip.first = "lawyer" を
 *   playFlip が処理し、弁護士側の lawyerFlip 演出は settleMsg のマージで打ち消して二重にしない）。
 * ・猪の狂人（作者仕様 2026-12-09）: 突進先は発効時に自動決定しない。あとから夜能力として、
 *   本人が昼の能力使用（morningAct の昼連鎖。猪の morning フック）で自分で選ぶ。昼が終わるまで
 *   選ばなかったら、投票の集計時に ONW.boarMadman.applyForcing が自分以外からランダムに決める
 *   （既存の猪の作法・作者仕様 2026-11-29）。CPU保持者は dayStart で pendingChain を立て、
 *   従来のCPU作法（cpuNight）で昼に選ぶ。
 *
 * 状態: g.luckyDraw = { 持ち主キー: { kind: "win"|"lose"|"change", role? } }（ROLE_BOUND。配役時に決定）
 *       g.luckyResult = { プレイヤーID: { kind: "win"|"lose"|"change"|"blocked", role?, by?: "seal"|"lock", pub: "what"|"none"|"who", lawyerConv?: true } }
 *         （待機時間の発効結果。情報確認・リザルトの役職情報・追加勝利判定・公開抽選が参照する）
 *       g.luckyDayGiven = { プレイヤーID: true }（昼の能力付与済みフラグ。dayStart の二重実行対策）
 */
(function (ONW) {
  const ID = "lucky_block";
  const rn = (r) => (ONW.ROLE_INFO[r] || {}).name || "?";
  const nm = (g, id) => (g.players.find((q) => q.id === id) || {}).name || "?";
  const WINNER = () => (ONW.ROLE && ONW.ROLE.WINNER) || "winner";
  const LOSER = () => (ONW.ROLE && ONW.ROLE.LOSER) || "loser";

  // ---- ラッキーブロック候補プール ----
  /** 名前指定の除外（作者指定。2026-12-09 に候補一覧の作者編集でさらに25役職を追加除外） */
  const NAMED_EXCLUDED = ["light_apostle", "silver_shadow", "dark_avatar", "merlin", "assassin", "mapo_wolf", "negi_wolf", "seal_madman", "elfrinde", "silver_wolf", "hotaru", "mason", "medium",
    "insomniac", "keymaster", "priest", "aa", "steve", "bartender", "clone", "bell_miko", "hayatochiri", "screw_gum", "hunter", "trap_master",
    "mimic_wolf", "mirage_wolf", "patch", "rebel_madman", "mad_priest", "dragon_madman", "monkey_madman",
    "pure_lover", "evil_woman", "cupid", "heartbreaker", "fanatic", "persona",
    "rabbit_madman",   // 兎の狂人（2026-12-09 作者決定: 隠れ先は配役時にしか決まらず、LB経由では隠れ先なしになるため除外）
    "kitsune_wolf",   // 狐狼（作者指定 2026-12-10: ラッキーブロック候補から除外。呪殺カテゴリでも自動的に外れるが二重に確実に）
    "kogitsune",   // 子狐（作者指定 2026-12-10: ラッキーブロック候補から除外）
    "kitsune_hunter",   // キツネ狩り（作者指定 2026-12-11: ラッキーブロック候補から除外）
    "black_fox",   // 黒狐（作者指定 2026-12-11: ラッキーブロック候補から除外）
    "proxy_agent",   // エージェント（作者指定 2026-12-12: ラッキーブロック候補から除外）
    "twins",   // 双子（作者指定 2026-12-12: ラッキーブロック候補から除外）
    "blasphemer",   // 冒涜者（変化候補は背徳者と同じ＝背徳者と同じく候補から除外。作者指定 2026-12-12）
    "oracle",   // 天啓者（作者指定 2026-12-13: ラッキーブロック候補から除外）
    "nezumi_girl",   // ねずみ娘（作者指定 2026-12-17: ラッキーブロック候補から除外）
    "cinderella",   // シンデレラ（作者指定 2026-12-25: ラッキーブロック候補から除外）
    "spy", "moses", "ren"];   // スパイ・モーゼス・レン（作者指定 2026-12-11: ラッキーブロック候補から除外）
  /** 直接配役できない内部専用役職と、役職ファイルを持たない共通役職（シャッフラーの山札と同じ扱い） */
  const INTERNAL = ["daughter", "mitsuki_nanoka", "long_night_moon", "rasetsu", "sam", "wraith", "drunk", "lover", "twins3", "twins4", "twins5", "twins6", "twins7", "twins8", "twins9", "twins10", "twins11", "twins12"];
  /** 占われると呪殺される役職（妖狐・狐憑き・狐狼は fox.js の isFoxLike、妖狸は yokai_tanuki.js の curseTargets と同じ範囲） */
  const CURSED = ["fox", "fox_marked", "yokai_tanuki", "kitsune_wolf"];
  /** 自認カテゴリの明示的な解除（作者指定 2026-12-09）: この5役職だけは自認が実際と異なっても候補に戻す。
   *  変化した本人の見え方は自認どおりになる（ヴァニティ→保安官、偽占い師→占い師、呪われし者・忘却の人狼→村人、狼夢人→人狼）。
   *  同じく自認が異なる狼憑き・狐憑き・姫君は、占い結果/呪殺の別カテゴリでも除外されるため、ここには入れない（カテゴリ判定はORのまま） */
  const SHOWN_ALLOWED = ["cursed_one", "forgetful_wolf", "wolf_dreamer", "vanity", "fake_seer"];
  /** 占い結果カテゴリの明示的な解除（作者指定 2026-12-28）: 黒鳥の狂人（占い結果は人狼）・狂った狼（占い結果は狂人）は占い結果が実際と異なってもラッキーブロック候補に入れる */
  const SEER_ALLOWED = ["black_bird", "crazy_wolf"];

  /** カテゴリ除外の判定（役職定義から機械的に決める）: "seer"=占い結果が実際と異なる / "shown"=自認が実際と異なる / "curse"=占われると呪殺される */
  function categoryOf(r) {
    if (CURSED.includes(r)) return "curse";
    if (ONW.seerSees && ONW.seerSees(r) !== r) return "seer";
    if (ONW.shownRole && ONW.shownRole(r) !== r) return "shown";
    return null;
  }
  /** 候補プール（役職定義から決まる静的な一覧。ベータOFF・部屋の変化先OFFは含まない） */
  function candidates() {
    return (ONW.roleIds ? ONW.roleIds() : Object.keys(ONW.ROLE_INFO || {})).filter((r) => {
      if (r === ID || NAMED_EXCLUDED.includes(r) || INTERNAL.includes(r)) return false;
      const cat = categoryOf(r);
      return !cat || (cat === "shown" && SHOWN_ALLOWED.includes(r)) || (cat === "seer" && SEER_ALLOWED.includes(r));
    });
  }
  /** 試合中のプール（ベータOFFの役職と、この部屋で変化先OFFにされた役職を除く） */
  function pool(g) {
    const off = (g && g.transformOff) || [];
    return candidates().filter((r) => (!ONW.addons || ONW.addons.roleEnabled(g, r)) && !off.includes(ID + ":" + r));
  }

  // ---- 抽選（配役時にカード単位で決定し、待機時間まで明かさない） ----
  function draw(g, key) {
    const spec = ONW.debug && ONW.debug.luckyBlock ? ONW.debug.luckyBlock(g, key) : null;
    if (spec && spec.kind) return spec;
    const x = Math.random();
    if (x < 0.2) return { kind: "win" };
    if (x < 0.4) return { kind: "lose" };
    const p = pool(g);
    if (!p.length) return { kind: Math.random() < 0.5 ? "win" : "lose" };   // 候補が全部OFFのときは勝ち組・負け組だけから引く
    return { kind: "change", role: p[Math.floor(Math.random() * p.length)] };
  }
  /** そのカードの抽選を返す（決まっていなければ決める。ペルソナの ensure と同じ作法） */
  function ensure(g, key) {
    if (!g || !key) return null;
    g.luckyDraw = g.luckyDraw || {};
    if (g.luckyDraw[key]) return g.luckyDraw[key];
    const d = draw(g, key);
    g.luckyDraw[key] = d;
    return d;
  }
  /** 配役時の一括決定（初期・最終のどちらかがラッキーブロックの参加者全員＋墓地のラッキーブロック） */
  function assignAll(g) {
    if (!g) return;
    (g.players || []).forEach((p) => {
      const ini = (g.initialRoles || {})[p.id], cur = (g.currentRoles || {})[p.id];
      if (ini === ID || cur === ID) ensure(g, p.id);
    });
    (g.center || []).forEach((r, i) => { if (r === ID) ensure(g, "g:" + i); });
  }
  /** 墓地からラッキーブロックを引いたあと（カードに付いてきた抽選が無ければ決める） */
  function afterGrave(g, id) { return ensure(g, id); }

  // ---- 待機時間の発効（夜の解決順の一番最後） ----
  const holders = (g) => (g.players || []).filter((p) => (g.currentRoles || {})[p.id] === ID).map((p) => p.id);

  // ---- 公開抽選（変化抽選とは別に、保持者ごとに待機時間の公開方法を決める。作者仕様 2026-12-09） ----
  // "what"(40%): 結果だけを公開するバナーが本人を含む全員に届く（情報確認の「公開された情報」にも残る）。
  // "none"(40%): 誰にも何も知らせない。
  // "who"(20%): 誰が・何になったかまでのバナーと、その人のカードのめくれ（他の全員の目線）が本人以外にだけ届く。
  //   本人には通知も情報確認の記録も残らない（本人目線では「非公開か完全公開か分からない」読み合いになる）。
  // 勝ち組・負け組・変化できなかった（blocked）場合も同じ抽選を適用する。デバッグ指定は ONW.debug.luckyBlockPub。
  function pubDraw(g, id) {
    const spec = ONW.debug && ONW.debug.luckyBlockPub ? ONW.debug.luckyBlockPub(g, id) : null;
    if (spec) return spec;
    const x = Math.random();
    return x < 0.4 ? "what" : x < 0.8 ? "none" : "who";
  }
  /** 公開文の文面（変化先は他者の目線なので実際の役職名で出す。作者指定 2026-12-10）:
   *  "what" = 「ラッキーブロックから□□が出てきたようです。」 / "who" = 「ラッキーブロック〇〇は□□を出したようです。」
   *  勝ち組・負け組も□□に入れて同じ言い回しにし、変化できなかった場合は「何も出てこなかった／何も出せなかった」形にする */
  function pubText(res, name) {
    if (res.pub === "who") {
      const what = res.kind === "win" ? "勝ち組を出した" : res.kind === "lose" ? "負け組を出した" : res.kind === "change" ? `${rn(res.role)}を出した` : null;
      return what ? `ラッキーブロック${name}は${what}ようです。` : `ラッキーブロック${name}は何も出せなかったようです。`;
    }
    const what = res.kind === "win" ? "勝ち組が出てきた" : res.kind === "lose" ? "負け組が出てきた" : res.kind === "change" ? `${rn(res.role)}が出てきた` : null;
    return what ? `ラッキーブロックから${what}ようです。` : "ラッキーブロックからは何も出てこなかったようです。";
  }
  /** 結果の情報確認「公開された情報」用: 公開抽選で公開された文をすべて返す（"what" / "who" の分。試合中は各人の settle 経由で情報確認の公開側に載り、リザルトでは buildInfoPub がこれを使う） */
  function pubLines(g) {
    return Object.keys(g.luckyResult || {}).map((id) => {
      const r = g.luckyResult[id];
      return r && r.pub && r.pub !== "none" ? pubText(r, nm(g, id)) : null;
    }).filter(Boolean);
  }

  /** 発効。onlyIds があるときは酔い覚めの発効（覚める人だけ。酔い覚め判定の途中なので
   *  drunkRevealed はまだ立っていない）。無いときは待機時間の発効で、酔っている保持者は
   *  変身も公開もせず、酔い覚めまで持ち越す（記憶喪失だけの保持者は従来どおり発効する） */
  function applyAll(g, c, onlyIds) {
    g.luckyResult = g.luckyResult || {};   // ケミカル2枚目の発効で通常側の結果を消さない（chemHooks が2回呼ぶ）
    const applyOne = (id) => {
      if ((g.currentRoles || {})[id] !== ID || g.luckyResult[id]) return;   // 発効済み・席に出ていないスロットは二重に発効しない
      if (onlyIds ? !onlyIds.includes(id) : (ONW.drunkHidden && ONW.drunkHidden(g, id))) return;
      const d = ensure(g, id) || { kind: "win" };
      const sealed = !!(ONW.seal && ONW.seal.is(g, id));
      const locked = !!(ONW.keymaster && ONW.keymaster.locked && ONW.keymaster.locked(g, id));
      if (sealed || locked) {   // 変化できなかった: 抽選結果は発効せず、無条件で追加勝利（vote.js が blockedWinners を見る）。封印・ロックは発効時点（酔っていたら酔い覚め時点）で見る
        g.luckyResult[id] = { kind: "blocked", by: sealed ? "seal" : "lock", draw: d, pub: pubDraw(g, id), ...(onlyIds ? { soberPub: true } : {}) };
        return;
      }
      let target = d.kind === "win" ? WINNER() : d.kind === "lose" ? LOSER() : d.role;
      ONW.promoteRole(g, id, target);
      // 新しい役職に付随する状態の割り当て（シャッフラーの配置と同じ安全網）
      if (ONW.mimic && ONW.mimic.isBorrow && ONW.mimic.isBorrow(target)) ONW.mimic.choose(g, id);
      if (target === "clone" && ONW.clone) ONW.clone.ensure(g, id);
      if (target === "persona" && ONW.persona) ONW.persona.ensure(g, id);
      if (ONW.nanoka && ONW.nanoka.assignDerived) ONW.nanoka.assignDerived(g, id);
      if (ONW.fixExecutioners) ONW.fixExecutioners(g);
      // 配役・夜開始時に初期化される役職の後追い（変化先ぶんの初期化が走っていないため）
      // 猪の狂人は後追いしない（作者仕様 2026-12-09）: 突進先は即決めせず、本人が昼の夜能力で選ぶ。選ばなければ集計時に applyForcing がランダムに決める
      if (target === "hakamori" && ONW.hakamori) ONW.hakamori.decidePeeks(g);   // 墓守: めくる墓地は待機時間のはじめに保持者ごとに決まる。変化した保持者ぶんだけ decidePeeks が補完する
      let lawyerConv = false;
      if (target === "lawyer" && ONW.lawyer && (onlyIds || !ONW.hiddenDrunk(g, id))) {   // 弁護士: 依頼人を決め、依頼人がいなければオポチュニストへの変化判定も行う（酔い覚め発効ではこの場で判定し、公開文も最終結果に合わせる）
        ONW.lawyer.assignNow(g, id);
        ONW.lawyer.judge(g, id);
        if (g.currentRoles[id] !== target) { target = g.currentRoles[id]; lawyerConv = true; }   // オポチュニストに変化した場合は、そちらが変化結果になる（記録・盗み・CPU学習も最終役職でそろえる）。演出は二段めくれ（まず弁護士）にするために lawyerConv を結果に残す
      }
      // 魔法使い: 自分の役職を変えたので、変化後の役職を奪われる（勝ち組・負け組への変化も含む。他の自己変化役職と同じ入口。docs/magician.md）
      // 奪われた人は村人になる。抽選結果の記録（luckyResult）・結果の文章・めくれ演出は抽選結果のまま出し、
      // 昼の能力使用の付与は最終役職が変化先でないため dayStart 側で自動的に止まる（連鎖能力を使えない、の統一解釈と同じ）
      if (ONW.magician) ONW.magician.trySteal(g, id, target, "lucky_block", onlyIds ? "auto" : "night");   // 酔い覚め発効は昼の変化（魔法使いへの通知・演出も即時）
      g.luckyResult[id] = { kind: d.kind, role: target, pub: pubDraw(g, id), ...(lawyerConv ? { lawyerConv: true } : {}), ...(onlyIds ? { soberPub: true } : {}) };
      const p = g.players.find((q) => q.id === id);
      if (p && p.isCpu && ONW.cpu && ONW.cpu.learnInfo) ONW.cpu.learnInfo(g, id, target);   // CPU: 変化先の知識（相方など）を覚える
    };
    // ケミカルの2枚目がラッキーブロックの場合もここで発効する（優先判定で表へ寄ると
    // chemHooks の2枚目側の実行が空振りするため、保持者の両スロットを直接見る）
    (g.players || []).forEach((p) => {
      const id = p.id;
      const main = (g.currentRoles || {})[id] === ID;
      const sub = !!(ONW.chemical && ONW.chemical.is(g, id) && ONW.chemical.roleAt(g, id, "sub") === ID);
      if (!main && !sub) return;
      if (onlyIds && !onlyIds.includes(id)) return;
      if (main) applyOne(id);
      if (sub) ONW.chemical.withSlot(g, id, "sub", () => applyOne(id));
    });
  }

  /** ロック・封印で変化できなかった人（vote.js の追加勝利判定が使う。勝ち組と同じ強さ） */
  function blockedWinners(g) {
    return Object.keys(g.luckyResult || {}).filter((id) => g.luckyResult[id].kind === "blocked");
  }

  // ---- 文章 ----
  /** 情報確認の文（「しました／でした」形）。変化先は本人の自認（shownRole）の名前で出す:
   *  ヴァニティに変化したら「保安官に変化しました」、偽占い師なら「占い師に」、呪われし者・忘却の人狼なら「村人に」、狼夢人なら「人狼に」思い込む。
   *  リザルトの lines() は真実を開示する場なので実際の役職名のまま（別版） */
  function resultText(res) {
    if (!res) return "";
    if (res.kind === "win") return "ラッキーブロックの結果、勝ち組になりました。";
    if (res.kind === "lose") return "ラッキーブロックの結果、負け組になりました。";
    if (res.kind === "change") return `ラッキーブロックの結果、${rn(ONW.shownRole(res.role))}に変化しました。`;
    return `ラッキーブロックは${res.by === "seal" ? "封印" : "ロック"}されていたため変化できず、追加勝利が確定しました。`;
  }
  /** 結果発表の「役職情報」の行（「していました」形で、情報確認とは別版。作者指定 2026-12-10: 「ラッキーブロック〇〇は□□を出していました。」形。
   *  勝ち組・負け組も□□に入れ、変化できなかった場合は「何も出せなかったため、追加勝利が確定していました。」にする） */
  function lines(g, nm2) {
    const res = g.luckyResult || {};
    return Object.keys(res).map((id) => {
      const r = res[id], head = `ラッキーブロック${nm2(id)}は`;
      if (r.kind === "win") return `${head}勝ち組を出していました。`;
      if (r.kind === "lose") return `${head}負け組を出していました。`;
      if (r.kind === "change") return `${head}${rn(r.role)}を出していました。`;
      return `${head}何も出せなかったため、追加勝利が確定していました。`;
    });
  }

  // ---- 結果開示（COボタン）とCPUの発言 ----
  /** 開示の文と claim（フォーム・CPUで共用）。変化・勝ち組・負け組の文面は情報確認の resultText と同じ形。
   *  blocked は封印/ロックのどちらか（by）が分かれば resultText の文、分からなければ中立の文にする */
  function outcomeClaim(res) {
    if (!res) return null;
    if (res.kind === "win") return { text: resultText(res), short: "勝ち組", claim: { kind: "lucky", result: "win" } };
    if (res.kind === "lose") return { text: resultText(res), short: "負け組", claim: { kind: "lucky", result: "lose" } };
    if (res.kind === "change") return { text: resultText(res), short: `${rn(ONW.shownRole(res.role))} に変化`, claim: { kind: "lucky", role: res.role } };
    return { text: res.by ? resultText(res) : "ラッキーブロックの結果、変化できず、追加勝利が確定しました。", short: "変化できず（追加勝利）", claim: { kind: "lucky", result: "blocked" } };
  }
  /** 結果開示フォーム（co.js が kind "lucky" で引く。シャッフラーの開示と同じ作り）:
   *  結果の種類を選ぶ → 変化した場合は「何に変化したか」を候補プールから選ぶ。
   *  候補は本体プール pool()（候補一覧 candidates() にベータOFF・部屋の変化先OFFの絞りをかけたもの）と一致させる */
  const coResult = {
    kind: "lucky",
    roleList: () => pool(ONW.game),
    pickOutcome(which, K) {
      const oc = outcomeClaim({ kind: which });
      return [oc.text, oc.claim, null, "disclose", oc.short];
    },
    pickRole(role, K) {
      if (role === "hide") return ["ラッキーブロックの結果、変化しました。役職は伏せます。", null, null, "disclose", "変化（伏せ）"];
      return [`ラッキーブロックの結果、${K.rn(role)}に変化しました。`, { kind: "lucky", role }, null, "disclose", `${K.rn(role)} に変化`];
    },
  };
  /** CPU保持者の発言: 勝ち組・負け組と同じく、本当のCOをするかはCPUごとに1回だけ抽選（optionalCo）。
   *  本当の結果は g.luckyResult から出す（変化先はプールから引かれているので、候補外の役職は口にしない）。
   *  結果が無い（保持者として発効していない）ときは通常の扱いに任せる */
  function cpuClaim(k, g, p, r, i, c) {
    k.optionalCo(g, p, r, c, () => {
      const oc = outcomeClaim((g.luckyResult || {})[p.id]);
      return oc ? { co: ID, result: { text: oc.text, short: oc.short, claim: oc.claim } } : null;
    });
  }
  /** 墓荒らし・ドッペルでラッキーブロックを手にしたCPUが続けて言う本当の結果（手にした時点で発効済みなので g.luckyResult がある） */
  function cpuChainResult(k, g, p, i) {
    const oc = outcomeClaim((g.luckyResult || {})[p.id]);
    return oc ? { text: oc.text, short: oc.short, claim: oc.claim } : null;
  }
  /** ラッキーブロックを手にしたと騙るCPUの嘘の結果: 本物の抽選と同じ割合（勝ち組20%・負け組20%・変化60%）で作り、変化先は候補プールからだけ選ぶ（プール外の役職は口にしない） */
  function cpuChainLie(k, g, p, i) {
    const x = Math.random();
    let res = null;
    if (x < 0.2) res = { kind: "win" };
    else if (x < 0.4) res = { kind: "lose" };
    else { const pl = pool(g); res = pl.length ? { kind: "change", role: pl[Math.floor(Math.random() * pl.length)] } : { kind: "win" }; }
    const oc = outcomeClaim(res);
    return oc ? { text: oc.text, short: oc.short, claim: oc.claim } : null;
  }

  // ---- 相方が分かる例外（統率の人狼・狂信者・魔界公爵） ----
  /** 変化先が相方の分かる3役職のときだけ、その役職本来の見え方で相方データを返す { flips: [{id, role}], line } */
  function partnerData(g, id, role) {
    if (role === "command_wolf" && ONW.commandWolf) {   // 統率情報: 役職名でめくれる
      const rows = ONW.commandWolf.visibleRows(g, id);
      return { flips: rows, line: ONW.commandWolf.infoText(g, id, (x) => nm(g, x), rn) };
    }
    if (role === "cultist") {   // 狂信者: 初期役職の人狼が🐺でめくれる（cultist.js の nightMsg と同じ判定）
      const seenP = g.players.filter((q) => q.id !== id && ONW.wolfLookIds(g, id).includes(q.id));
      const mid = seenP.length ? null : (ONW.vote && ONW.vote.certainPromotion ? ONW.vote.certainPromotion(g) : null);
      const master = mid ? g.players.find((q) => q.id === mid) : null;
      const flips = seenP.map((q) => ({ id: q.id, role: "__wolf" }));
      if (!seenP.length && master && master.id === id) flips.push({ id, role: "__wolf" });
      const line = seenP.length ? `人狼の気配: ${seenP.map((q) => (ONW.chemical && ONW.chemical.tagName ? ONW.chemical.tagName(g, q.id, q.name) : q.name)).join("、")}` : master ? `ご主人: ${master.name}${master.id === id ? "（あなた）" : ""}` : "見える人狼はいません。";
      return { flips, line };
    }
    if (role === "demon_duke" && ONW.demonDuke) {   // 魔界公爵: 人狼の気配が🐺でめくれる
      const ids = ONW.demonDuke.sees(g, id);
      return { flips: ids.map((x) => ({ id: x, role: "__wolf" })), line: ONW.demonDuke.textOf(g, ids) };
    }
    return null;
  }

  /** ハッキングでラッキーブロックと思い込んでいる人への偽の結果（1回だけ決めて g.hackPub に保存。再入室でも同じ） */
  function fakeData(g, id, mode) {
    const pub = (g.hackPub = g.hackPub || {}), key = "luckyFake:" + id;
    let f = pub[key];
    if (!f) {
      if (mode !== "settle") return null;
      const x = Math.random();
      if (x < 0.2) f = { kind: "win" };
      else if (x < 0.4) f = { kind: "lose" };
      else { const p = pool(g); f = p.length ? { kind: "change", role: p[Math.floor(Math.random() * p.length)] } : { kind: "win" }; }
      if (f.kind === "change" && f.role === "trailblazer" && ONW.trailblazer) f.fate = ONW.trailblazer.FATES[Math.floor(Math.random() * ONW.trailblazer.FATES.length)];   // 偽の変化先が開拓者なら、偽の運命も1回だけ決めておく
      pub[key] = f;
    }
    return f;
  }

  /** 待機時間のめくれ演出（自分のカード＋相方。弁護士と同じく、ほかの演出があるときは裏に戻ってから）。
   *  d.first があるときは二段めくれ: まず d.first の役職でめくれ（相方も同時）、裏に戻ってから
   *  変化後の役職 d.role でめくれる（弁護士→オポチュニスト。酔い覚めのラッキーブロック2段階と同じ間合い） */
  function playFlip(SK, d, delay) {
    const k = `p:${ONW.net.myId()}`;
    const partners = (on) => (d.partners || []).forEach((f) => { const pk = `p:${f.id}`; if (on) { SK.up[pk] = f.role; SK.glow[pk] = true; } else { delete SK.up[pk]; delete SK.glow[pk]; } });
    if (d.first) {
      SK.later(() => { SK.up[k] = d.first; SK.glow[k] = true; partners(true); SK.paint(SK.G()); }, delay);
      SK.later(() => { if (!(SK.held && SK.held[k])) { delete SK.up[k]; delete SK.glow[k]; } partners(false); SK.paint(SK.G()); }, delay + 1600);
      SK.later(() => { SK.up[k] = d.role; SK.glow[k] = true; SK.paint(SK.G()); }, delay + 2400);
      SK.later(() => { if (!(SK.held && SK.held[k])) { delete SK.up[k]; delete SK.glow[k]; } SK.paint(SK.G()); }, delay + 2400 + 3600);
      return;
    }
    SK.later(() => {
      SK.up[k] = d.role; SK.glow[k] = true;
      partners(true);
      SK.paint(SK.G());
    }, delay);
    SK.later(() => {
      if (!(SK.held && SK.held[k])) { delete SK.up[k]; delete SK.glow[k]; }
      partners(false);
      SK.paint(SK.G());
    }, delay + 3600);
  }

  const L = (ONW.luckyBlock = { candidates, pool, categoryOf, NAMED_EXCLUDED, INTERNAL, CURSED, SHOWN_ALLOWED, ensure, assignAll, afterGrave, holders, blockedWinners, lines, partnerData, pubText, pubLines });

  ONW.defineRole(ID, {
    info: { sealTarget: true, deck: 184, name: "ラッキーブロック", team: ONW.TEAM.THIRD, wakeOrder: null, sort: 68,
      desc: "会議開始前に、20%の確率で勝ち組、20%の確率で負け組、60%の確率で陣営を問わないランダムな役職に変化します。\n夜能力を持つ役職に変化した場合、その能力を昼中に使用できます。\n結果の公開もランダムで、40%で結果だけが全員に知らされ、20%で誰の結果かまでが本人以外に知らされ、40%では誰にも知らされません。\nロックまたは封印で変化できなかった場合、無条件で追加勝利します。" },
    groups: { "transform:silver_shadow": 42 },   // 銀色の影の変化先（第三陣営の役職は必ずここに入れる）
    // 結果開示(COボタン)の流れ(co.js が kind で引く): 結果の種類を選ぶ → 変化した役職を候補プールから選ぶ（シャッフラーの山札と同じ作り）
    coResult,
    cpuClaim,       // CPU保持者の発言（本当の結果は optionalCo の抽選つき）
    cpuChainResult, // 墓荒らし・ドッペルで手にしたCPUが続けて言う本当の結果
    cpuChainLie,    // 手にしたと騙るCPUの嘘の結果（変化先はプールからだけ）
    /** 発効: 夜の解決順の一番最後（settlePre の最大 order より後）。ここまではラッキーブロック本人として夜の処理を受ける */
    settlePre: { order: 900, run(c) { applyAll(c.g, c); } },
    /** 酔い覚めの発効: 酔っている間は変身も公開もせず、覚めた瞬間に発効する（作者決定 2026-12-20）。
     *  order 3 = 弁護士の soberJudge(4) より前（弁護士に変化した場合は applyAll 内で依頼人判定まで済ませる） */
    soberJudge: { order: 3, run(c, ids) { applyAll(c.g, c, ids || []); } },
    /** 酔い覚め発効の公開: 公開抽選も酔い覚めと同時に引き、バナーが出る抽選のときだけ公開する
     *  （"none" のときはバナーも無い）。"what" は本人を含む全員、"who" は本人以外。
     *  酔っている人・記憶喪失の人・ハッキング思い込みの人には、待機時間の公開と同じく届けない */
    soberReveal: { order: 97, run(c, ids) {
      const g = c.g, targets = new Set();
      (ids || []).forEach((id) => {
        targets.add(id);
        const client = ONW.proxyAgent && ONW.proxyAgent.active(g, id) ? ONW.proxyAgent.clientOf(g, id) : null;
        if (client) targets.add(client);
      });
      targets.forEach((id) => {
        const res = (g.luckyResult || {})[id];
        if (!res || !res.soberPub) return;
        delete res.soberPub;   // ケミカルの2枚目経由でも公開は1回だけ
        (g.luckyDayGiven = g.luckyDayGiven || {})[id] = true;   // 昼能力は酔い覚めの連鎖で開く（dayStart の二重付与を防ぐ）
        if (!res.pub || res.pub === "none") return;
        const text = pubText(res, nm(g, id));
        const flip = res.pub === "who" ? { id, role: res.kind === "blocked" ? ID : res.role } : null;
        (g.players || []).forEach((p) => {
          if (p.isCpu) return;
          if (res.pub === "who" && p.id === id) return;
          if (ONW.drunkHidden && ONW.drunkHidden(g, p.id) && !(ids || []).includes(p.id)) return;   // まだ酔っている人には届けない（覚める本人は drunkRevealed 済み）
          if ((g.amnesiaOverlay || {})[p.id]) return;
          if (ONW.hack && ONW.hack.isFakeUi(g, p.id)) return;
          c.send(p.id, { t: "luckypub", text, ...(flip ? { flip } : {}) });
        });
      });
    } },
    /** 酔い覚め公開の演出: 🎲バナー＋（"who" のとき）保持者のカードのめくれ。待機時間の公開と同じ形 */
    stageFlash: {
      field: "luckyPubFlash", when: "late",
      run(list, SK) {
        const pubs = (list || []).filter(Boolean);
        if (!pubs.length) return;
        if (ONW.stage && ONW.stage.observe) SK.later(() => ONW.stage.observe(pubs.map((e) => e.text), { title: "🎲 ラッキーブロック" }), 600);
        pubs.forEach((e, i) => {
          if (!e.flip) return;
          const k = `p:${e.flip.id}`, role = e.flip.role;
          SK.later(() => { SK.up[k] = role; SK.paint(SK.G()); }, 1000 + i * 300);
          SK.later(() => { delete SK.up[k]; SK.paint(SK.G()); }, 1000 + i * 300 + 3600);
        });
      },
    },
    /** 待機時間の開示: 本人のカードがめくれて結果が分かる（相方の分かる3役職は相方も同時にめくれる）。
     *  あわせて公開抽選（luckyResult の pub）の届け分を各受け手に配る:
     *  "what" は本人を含む全員にバナー（luckyPub）が届き、"who" は本人以外にだけ届く（本人には記録も残らない）、"none" は誰にも届かない。
     *  公開文は個人の logs には入れず、クライアントが情報確認の「公開された情報」側に記録する */
    settleMsg(c, p, mode) {
      const g = c.g, out = { logs: [] };
      if (!p || !p.id) return out;
      if (!p.isCpu && ONW.hack && ONW.hack.isFakeUi(g, p.id)) {   // 銀狼にハッキングされた人: 本物の結果は出ず、思い込んでいる人には偽の結果
        if ((g.hackRole || {})[p.id] !== ID) return out;
        const f = fakeData(g, p.id, mode);
        if (!f) return out;
        const fres = f.kind === "change" ? { kind: "change", role: f.role } : { kind: f.kind };
        out.logs.push(resultText(fres));
        if (f.kind === "change" && f.role === "trailblazer" && f.fate && ONW.trailblazer) out.logs.push(ONW.trailblazer.text(f.fate));   // 偽の開拓者にも偽の運命の文
        if (mode === "settle") out.luckyFlip = { role: ONW.shownRole(f.kind === "win" ? WINNER() : f.kind === "lose" ? LOSER() : f.role), partners: [], ...(f.kind === "change" && f.role === "trailblazer" && f.fate ? { mimic: "fate:" + f.fate } : {}) };
        return out;
      }
      if (ONW.hiddenDrunk(g, p.id)) return out;   // 酔っている人には出さない（酔っている保持者はまだ発効しておらず、公開も酔い覚めと同時）
      const res = (g.luckyResult || {})[p.id];
      if (res) {
        out.logs.push(resultText(res));
        if (res.kind === "change" && res.role === "trailblazer" && ONW.trailblazer) {   // 開拓者に変化: 運命は発効時の安全網（ONW.mimic.choose）で決まっている。通常経路と同じ文を本人に出す
          const f = ONW.trailblazer.fateOf(g, p.id);
          if (f) out.logs.push(ONW.trailblazer.text(f));
        }
        let lawyerClient = null;
        if (res.kind === "change" && res.role === "lawyer" && ONW.lawyer) {   // 弁護士に変化: 依頼人は発効時（applyAll）に決まっている。通常経路の夜の知らせと同じ文を本人に出し、依頼人のカードもめくる
          lawyerClient = ONW.lawyer.ensure(g, p.id, g.currentRoles, false);
          out.logs.push(ONW.lawyer.clientText(g, lawyerClient, g.currentRoles));
        }
        const pd = res.kind === "change" ? partnerData(g, p.id, res.role) : null;
        if (pd && pd.line) out.logs.push(pd.line);
        // 弁護士→オポチュニスト変化: まず弁護士としてめくれる二段めくれにする（luckyFlip.first）。弁護士側の settleMsg が出す lawyerFlip（オポチュニスト単独のめくれ）は、こちらのフックが後（order 100 > 36）にマージされることを使って打ち消し、二重・順序違いにしない
        if (res.lawyerConv) out.lawyerFlip = null;
        // luckyFlip.mimic: 開拓者の運命の枠（"fate:<運命>"）を本人のクライアントにも届ける（net.js が g.mimicView に入れる。役職確認の開拓者欄もこれを読む）
        if (mode === "settle") out.luckyFlip = { role: res.kind === "blocked" ? ID : ONW.shownRole(res.role), partners: (pd ? pd.flips : []).concat(lawyerClient ? [{ id: lawyerClient, role: g.currentRoles[lawyerClient] }] : []), ...(res.lawyerConv ? { first: "lawyer" } : {}), ...(res.kind === "change" && res.role === "trailblazer" && ONW.mimic && ONW.mimic.view ? { mimic: ONW.mimic.view(g, p.id, "trailblazer") } : {}) };
      }
      // 公開抽選の届け分: 保持者ごとに配る。"who" の保持者本人だけは通知・記録のどちらも受け取らない。
      // 公開文は個人の「得た情報」（logs）には入れず、luckyPub としてだけ届ける: クライアントはこれを
      // 情報確認の「公開された情報」側に記録する（net.js の settle 受信処理）。公開時は記録が公開側の1件だけになり、
      // 本人の個人文（resultText）と内容が重複しない（作者指示 2026-12-10）
      Object.keys(g.luckyResult || {}).forEach((hid) => {
        const r = g.luckyResult[hid];
        if (!r || !r.pub || r.pub === "none") return;
        if (r.pub === "who" && hid === p.id) return;
        const t = pubText(r, nm(g, hid));
        (out.luckyPub = out.luckyPub || []).push({ text: t, ...(r.pub === "who" ? { flip: { id: hid, role: r.kind === "blocked" ? ID : r.role } } : {}) });
      });
      return out;
    },
    /** 酔いが覚めたとき: 酔い覚めと同時に発効した結果を伝える（弁護士の soberExtra と同じ作法）。
     *  peek.lucky: 酔い覚めのめくれ演出を2段階にする合図（stage.js の soberFlash が受ける）。
     *  本人は酔っている間、自分の本当の役職（ラッキーブロック）を知らなかったので、まずラッキーブロックの
     *  カードがめくれ、裏に戻ってから、変化後の役職（最終役職）でめくれる。勝ち組・負け組も同じ2段階。
     *  ロックで blocked のときは peek.keyFail も付け、ラッキーブロックのあとにいつもの鍵失敗演出を出す
     *  （作者指示 2026-12-20）。封印で blocked のときは通常の1回のめくれにする */
    soberExtra(c, id) {
      const res = (c.g.luckyResult || {})[id];
      if (!res) return {};
      const keyFail = res.kind === "blocked" && !!(ONW.keymaster && ONW.keymaster.locked && ONW.keymaster.locked(c.g, id));
      return { lines: [resultText(res)], ...(res.kind !== "blocked" || keyFail ? { peek: { lucky: true, ...(keyFail ? { keyFail: true } : {}) } } : {}) };
    },
    /** 昼の能力使用: 変化先が夜能力を持つ役職なら、議論中に1回だけ使える（カルメンの grantNight と同じ作法） */
    dayStart: { order: 95, run(c) {
      const g = c.g;
      if (g.phase !== ONW.PHASE.ONLINE_DAY) return;
      // ハッキングでラッキーブロックと思い込み、夜能力持ちに偽変化した人: 昼に偽の連鎖能力を渡す（本物と同じ見え方。盤面は動かない）
      (g.players || []).forEach((p) => {
        if (p.isCpu || c.isDead(p.id) || ONW.hiddenDrunk(g, p.id) || !(ONW.hack && ONW.hack.isFakeUi(g, p.id)) || (g.hackRole || {})[p.id] !== ID || (g.luckyDayGiven || {})[p.id]) return;
        const f = fakeData(g, p.id, "day");
        if (!f || f.kind !== "change" || !ONW.roleIsActive(f.role) || (ONW.roleDef(f.role) || {}).noDayChain || (g.morningAct || {})[p.id]) return;
        (g.luckyDayGiven = g.luckyDayGiven || {})[p.id] = true;
        (g.morningAct = g.morningAct || {})[p.id] = f.role;
        (g.morningDone = g.morningDone || {})[p.id] = false;
        (g.hackChain = g.hackChain || {})[p.id] = f.role;
        c.hold(p.id, "この能力を、議論中に1回だけ使えます。");
        c.send(p.id, { t: "carmenact", role: ONW.shownRole(f.role), chain: f.role, chainSlot: g._chemSubPass && ONW.chemical && ONW.chemical.is(g, p.id) ? "sub" : "main", draw: ONW.hack.chainDraw ? ONW.hack.chainDraw(g, p.id, f.role) : null });
      });
      Object.keys(g.luckyResult || {}).forEach((id) => {
        const res = g.luckyResult[id];
        if (ONW.hack && ONW.hack.isFakeUi(g, id)) return;   // 本物のラッキーブロックがハッキング中: 本物の連鎖能力を渡さない（最終役職も漏らさない）
        if (!res || res.kind !== "change" || (g.luckyDayGiven || {})[id]) return;
        const p = g.players.find((q) => q.id === id);
        if (!p || c.isDead(id) || ONW.hiddenDrunk(g, id)) return;
        const fin = (g.currentRoles || {})[id];
        if (fin !== res.role) return;   // 昼までにさらに別の役職へ変わっていたら対象外
        const fa = ONW.mimic.actRole(g, id, fin);
        if (!ONW.roleIsActive(fa) || (ONW.roleDef(fa) || {}).noDayChain) return;
        if ((g.morningAct || {})[id]) return;   // カルメンなどで既に開いているときはそちらに任せる
        (g.luckyDayGiven = g.luckyDayGiven || {})[id] = true;
        (g.morningAct = g.morningAct || {})[id] = fa;
        (g.morningDone = g.morningDone || {})[id] = false;
        if (p.isCpu) {   // CPU: 少し遅れて自動で使う（酔い覚めCPUと同じ）。runNight("late") は pendingChain を見るので、連鎖できる役職なら立てておく（cpu.sober と同じ作法。これが無いと猪の狂人の突進先など、CPUの昼使用が空転する）
          if (ONW.cpu.kit && ONW.cpu.kit.infoOf && ONW.cpu.chainRoles && ONW.cpu.chainRoles().includes(fa)) { const ci = ONW.cpu.kit.infoOf(g, id); if (ci) (ci.pendingChains = ci.pendingChains || []).push({ role: fa, slot: g._chemSubPass && ONW.chemical && ONW.chemical.is(g, id) ? "sub" : "main" }); }
          const wait = 2500 + Math.floor(Math.random() * 4000);
          setTimeout(() => { if (g.phase === ONW.PHASE.ONLINE_DAY && ONW.cpu && ONW.cpu.runNight) ONW.cpu.runNight(g, "late", [id]); }, wait);
        } else {
          c.hold(id, "この能力を、議論中に1回だけ使えます。");
          c.send(id, { t: "carmenact", role: ONW.shownRole(fin), chain: fa, chainSlot: g._chemSubPass && ONW.chemical && ONW.chemical.is(g, id) ? "sub" : "main", draw: ONW.roleDef(fa) && ONW.roleDef(fa).chainDraw ? ONW.roleDef(fa).chainDraw(c, id) : null });
        }
      });
    } },
    /** 待機時間の演出: 自分のカードが新しい役職にめくれる（ほかの演出があるときは、それが終わって裏面に戻ったあと）。
     *  弁護士→オポチュニスト変化のときは luckyFlip.first で二段めくれ（まず弁護士、裏に戻ってからオポチュニスト）。
     *  リストには公開抽選の届け分（{ pub: { text, flip? } }）も混ざる: バナーは観察バナーで出し、
     *  "who" の分は保持者のカードをこの画面でもめくって戻す（届いた人全員の目線で公開される） */
    stageSettle: {
      field: "settleLucky", shown: "settleLuckyShown",
      run: { order: 97, run(list, SK) {
        const g = SK.G();
        const pubs = list.filter((e) => e && e.pub), d = list.find((e) => e && !e.pub);
        if (pubs.length) {
          if (ONW.stage && ONW.stage.observe) SK.later(() => ONW.stage.observe(pubs.map((e) => e.pub.text), { title: "🎲 ラッキーブロック" }), 600);
          pubs.forEach((e, i) => {
            if (!e.pub.flip) return;
            const k = `p:${e.pub.flip.id}`, role = e.pub.flip.role;
            SK.later(() => { SK.up[k] = role; SK.paint(SK.G()); }, 1000 + i * 300);
            SK.later(() => { delete SK.up[k]; SK.paint(SK.G()); }, 1000 + i * 300 + 3600);
          });
        }
        if (!d) return;
        const others = ONW.roleHooksIn("stageSettle", "run").some((h) => h.def.stageSettle.field !== "settleLucky" && g[h.def.stageSettle.field] && g[h.def.stageSettle.field].length) || !!g.settleInsom;
        if (others) { g.luckyPending = d; return; }
        playFlip(SK, d, 700);
      } },
      end(SK) {
        const g = SK.G(); if (!g.luckyPending) return;
        const d = g.luckyPending; g.luckyPending = 0;
        playFlip(SK, d, 1100);
      },
    },
  });
})(window.ONW = window.ONW || {});
