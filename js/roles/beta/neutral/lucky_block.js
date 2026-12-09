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
 * ・保持者判定は currentRoles のみ（墓守と違い模倣の人狼の借り物では発動しない: 変化はカード自体の
 *   書き換えなので、模倣で借りただけの人はラッキーブロックにはならない、という解釈）。
 *   墓荒らし・ドッペルゲンガー・グレムリンのコピーで本当に lucky_block になった人は保持者になる
 *   （コピーで来たカードに抽選が無ければ、その場で新しく抽選する）。
 * ・酔っ払い: 酔っている間（hiddenDrunk）は待機時間の開示をせず、酔いが覚めたときに soberExtra で知らせる
 *   （変化自体は待機時間に発効済み。昼の能力使用は通常の酔い覚めの連鎖が最終役職で開く）。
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
 * 状態: g.luckyDraw = { 持ち主キー: { kind: "win"|"lose"|"change", role? } }（ROLE_BOUND。配役時に決定）
 *       g.luckyResult = { プレイヤーID: { kind: "win"|"lose"|"change"|"blocked", role?, by?: "seal"|"lock" } }
 *         （待機時間の発効結果。情報確認・リザルトの役職情報・追加勝利判定が参照する）
 *       g.luckyDayGiven = { プレイヤーID: true }（昼の能力付与済みフラグ。dayStart の二重実行対策）
 */
(function (ONW) {
  const ID = "lucky_block";
  const rn = (r) => (ONW.ROLE_INFO[r] || {}).name || "?";
  const nm = (g, id) => (g.players.find((q) => q.id === id) || {}).name || "?";
  const WINNER = () => (ONW.ROLE && ONW.ROLE.WINNER) || "winner";
  const LOSER = () => (ONW.ROLE && ONW.ROLE.LOSER) || "loser";

  // ---- ラッキーブロック候補プール ----
  /** 名前指定の除外（作者指定） */
  const NAMED_EXCLUDED = ["light_apostle", "silver_shadow", "dark_avatar", "merlin", "assassin", "mapo_wolf", "negi_wolf", "seal_madman", "elfrinde", "silver_wolf", "hotaru", "mason"];
  /** 直接配役できない内部専用役職と、役職ファイルを持たない共通役職（シャッフラーの山札と同じ扱い） */
  const INTERNAL = ["daughter", "mitsuki_nanoka", "long_night_moon", "rasetsu", "sam", "wraith", "drunk", "lover"];
  /** 占われると呪殺される役職（妖狐・狐憑きは fox.js の isFoxLike、妖狸は yokai_tanuki.js の curseTargets と同じ範囲） */
  const CURSED = ["fox", "fox_marked", "yokai_tanuki"];

  /** カテゴリ除外の判定（役職定義から機械的に決める）: "seer"=占い結果が実際と異なる / "shown"=自認が実際と異なる / "curse"=占われると呪殺される */
  function categoryOf(r) {
    if (CURSED.includes(r)) return "curse";
    if (ONW.seerSees && ONW.seerSees(r) !== r) return "seer";
    if (ONW.shownRole && ONW.shownRole(r) !== r) return "shown";
    return null;
  }
  /** 候補プール（役職定義から決まる静的な一覧。ベータOFF・部屋の変化先OFFは含まない） */
  function candidates() {
    return (ONW.roleIds ? ONW.roleIds() : Object.keys(ONW.ROLE_INFO || {})).filter((r) => r !== ID && !NAMED_EXCLUDED.includes(r) && !INTERNAL.includes(r) && !categoryOf(r));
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

  function applyAll(g) {
    g.luckyResult = {};
    holders(g).forEach((id) => {
      const d = ensure(g, id) || { kind: "win" };
      const sealed = !!(ONW.seal && ONW.seal.is(g, id));
      const locked = !!(ONW.keymaster && ONW.keymaster.locked && ONW.keymaster.locked(g, id));
      if (sealed || locked) {   // 変化できなかった: 抽選結果は発効せず、無条件で追加勝利（vote.js が blockedWinners を見る）
        g.luckyResult[id] = { kind: "blocked", by: sealed ? "seal" : "lock", draw: d };
        return;
      }
      const target = d.kind === "win" ? WINNER() : d.kind === "lose" ? LOSER() : d.role;
      ONW.promoteRole(g, id, target);
      // 新しい役職に付随する状態の割り当て（シャッフラーの配置と同じ安全網）
      if (ONW.mimic && ONW.mimic.isBorrow && ONW.mimic.isBorrow(target)) ONW.mimic.choose(g, id);
      if (target === "clone" && ONW.clone) ONW.clone.ensure(g, id);
      if (target === "persona" && ONW.persona) ONW.persona.ensure(g, id);
      if (ONW.nanoka && ONW.nanoka.assignDerived) ONW.nanoka.assignDerived(g, id);
      if (ONW.fixExecutioners) ONW.fixExecutioners(g);
      g.luckyResult[id] = { kind: d.kind, role: target };
      const p = g.players.find((q) => q.id === id);
      if (p && p.isCpu && ONW.cpu && ONW.cpu.learnInfo) ONW.cpu.learnInfo(g, id, target);   // CPU: 変化先の知識（相方など）を覚える
    });
  }

  /** ロック・封印で変化できなかった人（vote.js の追加勝利判定が使う。勝ち組と同じ強さ） */
  function blockedWinners(g) {
    return Object.keys(g.luckyResult || {}).filter((id) => g.luckyResult[id].kind === "blocked");
  }

  // ---- 文章 ----
  /** 情報確認の文（「しました／でした」形） */
  function resultText(res) {
    if (!res) return "";
    if (res.kind === "win") return "ラッキーブロックの結果、勝ち組になりました。";
    if (res.kind === "lose") return "ラッキーブロックの結果、負け組になりました。";
    if (res.kind === "change") return `ラッキーブロックの結果、${rn(res.role)}に変化しました。`;
    return `ラッキーブロックは${res.by === "seal" ? "封印" : "ロック"}されていたため変化できず、追加勝利が確定しました。`;
  }
  /** 結果発表の「役職情報」の行（「していました」形で、情報確認とは別版） */
  function lines(g, nm2) {
    const res = g.luckyResult || {};
    return Object.keys(res).map((id) => {
      const r = res[id], head = `ラッキーブロック ${nm2(id)} は`;
      if (r.kind === "win") return `${head}勝ち組になっていました。`;
      if (r.kind === "lose") return `${head}負け組になっていました。`;
      if (r.kind === "change") return `${head}${rn(r.role)}に変化していました。`;
      return `${head}${r.by === "seal" ? "封印" : "ロック"}されていたため変化できず、追加勝利が確定していました。`;
    });
  }

  // ---- 相方が分かる例外（統率の人狼・狂信者・魔界公爵） ----
  /** 変化先が相方の分かる3役職のときだけ、その役職本来の見え方で相方データを返す { flips: [{id, role}], line } */
  function partnerData(g, id, role) {
    if (role === "command_wolf" && ONW.commandWolf) {   // 統率情報: 役職名でめくれる
      const rows = ONW.commandWolf.visibleRows(g, id);
      return { flips: rows, line: ONW.commandWolf.infoText(g, id, (x) => nm(g, x), rn) };
    }
    if (role === "cultist") {   // 狂信者: 初期役職の人狼が🐺でめくれる（cultist.js の nightMsg と同じ判定）
      const seenP = g.players.filter((q) => (ONW.WOLF_LOOK || []).includes((g.initialRoles || {})[q.id]));
      const mid = seenP.length ? null : (ONW.vote && ONW.vote.certainPromotion ? ONW.vote.certainPromotion(g) : null);
      const master = mid ? g.players.find((q) => q.id === mid) : null;
      const flips = seenP.map((q) => ({ id: q.id, role: "__wolf" }));
      if (!seenP.length && master && master.id === id) flips.push({ id, role: "__wolf" });
      const line = seenP.length ? `人狼の気配: ${seenP.map((q) => q.name).join("、")}` : master ? `ご主人: ${master.name}${master.id === id ? "（あなた）" : ""}` : "見える人狼はいません。";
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
      pub[key] = f;
    }
    return f;
  }

  /** 待機時間のめくれ演出（自分のカード＋相方。弁護士と同じく、ほかの演出があるときは裏に戻ってから） */
  function playFlip(SK, d, delay) {
    const k = `p:${ONW.net.myId()}`;
    SK.later(() => {
      SK.up[k] = d.role; SK.glow[k] = true;
      (d.partners || []).forEach((f) => { const pk = `p:${f.id}`; SK.up[pk] = f.role; SK.glow[pk] = true; });
      SK.paint(SK.G());
    }, delay);
    SK.later(() => {
      if (!(SK.held && SK.held[k])) { delete SK.up[k]; delete SK.glow[k]; }
      (d.partners || []).forEach((f) => { const pk = `p:${f.id}`; delete SK.up[pk]; delete SK.glow[pk]; });
      SK.paint(SK.G());
    }, delay + 3600);
  }

  const L = (ONW.luckyBlock = { candidates, pool, categoryOf, NAMED_EXCLUDED, INTERNAL, CURSED, ensure, assignAll, afterGrave, holders, blockedWinners, lines, partnerData });

  ONW.defineRole(ID, {
    info: { sealTarget: true, deck: 184, name: "ラッキーブロック", team: ONW.TEAM.THIRD, wakeOrder: null, sort: 68,
      desc: "第三陣営。会議開始前に、20%の確率で勝ち組に、20%の確率で負け組に、60%の確率で陣営を問わないランダムな役職に変化します。夜能力を持つ役職に変化した場合、その能力を昼中に使用できます。自身の役職がロックまたは封印され、ラッキーブロックのまま変化できなかった場合、無条件で追加勝利します。" },
    groups: { "transform:silver_shadow": 42 },   // 銀色の影の変化先（第三陣営の役職は必ずここに入れる）
    /** 発効: 夜の解決順の一番最後（settlePre の最大 order より後）。ここまではラッキーブロック本人として夜の処理を受ける */
    settlePre: { order: 900, run(c) { applyAll(c.g); } },
    /** 待機時間の開示: 本人のカードがめくれて結果が分かる（相方の分かる3役職は相方も同時にめくれる） */
    settleMsg(c, p, mode) {
      const g = c.g, out = { logs: [] };
      if (!p || !p.id) return out;
      if (!p.isCpu && ONW.hack && ONW.hack.isFakeUi(g, p.id)) {   // 銀狼にハッキングされた人: 本物の結果は出ず、思い込んでいる人には偽の結果
        if ((g.hackRole || {})[p.id] !== ID) return out;
        const f = fakeData(g, p.id, mode);
        if (!f) return out;
        const fres = f.kind === "change" ? { kind: "change", role: f.role } : { kind: f.kind };
        out.logs.push(resultText(fres));
        if (mode === "settle") out.luckyFlip = { role: ONW.shownRole(f.kind === "win" ? WINNER() : f.kind === "lose" ? LOSER() : f.role), partners: [] };
        return out;
      }
      if (ONW.hiddenDrunk(g, p.id)) return out;   // 酔っている本人には、酔いが覚めたとき soberExtra で知らせる
      const res = (g.luckyResult || {})[p.id];
      if (!res) return out;
      out.logs.push(resultText(res));
      const pd = res.kind === "change" ? partnerData(g, p.id, res.role) : null;
      if (pd && pd.line) out.logs.push(pd.line);
      if (mode === "settle") out.luckyFlip = { role: res.kind === "blocked" ? ID : ONW.shownRole(res.role), partners: pd ? pd.flips : [] };
      return out;
    },
    /** 酔いが覚めたとき: 待機時間に知らせられなかった結果を伝える（弁護士の soberExtra と同じ作法） */
    soberExtra(c, id) {
      const res = (c.g.luckyResult || {})[id];
      return res ? { lines: [resultText(res)] } : {};
    },
    /** 昼の能力使用: 変化先が夜能力を持つ役職なら、議論中に1回だけ使える（カルメンの grantNight と同じ作法） */
    dayStart: { order: 95, run(c) {
      const g = c.g;
      if (g.phase !== ONW.PHASE.ONLINE_DAY) return;
      Object.keys(g.luckyResult || {}).forEach((id) => {
        const res = g.luckyResult[id];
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
        if (p.isCpu) {   // CPU: 少し遅れて自動で使う（酔い覚めCPUと同じ）
          const wait = 2500 + Math.floor(Math.random() * 4000);
          setTimeout(() => { if (g.phase === ONW.PHASE.ONLINE_DAY && ONW.cpu && ONW.cpu.runNight) ONW.cpu.runNight(g, "late", [id]); }, wait);
        } else {
          c.hold(id, "この能力を、議論中に1回だけ使えます。");
          c.send(id, { t: "carmenact", role: ONW.shownRole(fin), chain: fa, draw: ONW.roleDef(fa) && ONW.roleDef(fa).chainDraw ? ONW.roleDef(fa).chainDraw(c, id) : null });
        }
      });
    } },
    /** 待機時間の演出: 自分のカードが新しい役職にめくれる（ほかの演出があるときは、それが終わって裏面に戻ったあと） */
    stageSettle: {
      field: "settleLucky", shown: "settleLuckyShown",
      run: { order: 97, run(list, SK) {
        const g = SK.G(), d = list[0]; if (!d) return;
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
