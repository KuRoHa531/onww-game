/**
 * png.js — 最終結果を画像(PNG)として保存する
 * html2canvas などは使わず、Canvasに直接描く（外部ライブラリ不要・GitHub Pagesでそのまま動く）。
 */
window.ONW = window.ONW || {};
(function (ONW) {
  const C = { head: "#e8d36a", dim: "#9c99b3", ink: "#e7e4f0", village: "#55ff55", wolf: "#ff5555", third: "#aaaaaa", vote: "#e8d36a", alive: "#6fd3e0", dead: "#e0574d", good: "#7fd47f", info: "#6fd3e0", sep: "#3f6b49", bg: "#12131c" };
  const FONT = '"Hiragino Sans","Noto Sans JP","Yu Gothic","Meiryo",sans-serif';
  const team = (t) => C[t] || C.third;
  C.me = "#c792ff";       // 各行の行動した人（文の主語）の名前。その人から見た他者は C.player
  C.grave = "#5aa9ff";    // 墓地名（墓地1 など）
  C.player = "#ffb86b";   // 夜行動結果・昼行動結果・役職情報の文章中のプレイヤー名（役職名は陣営の色）
  C.chatCo = "#7fd3e6"; C.ghost = "#2f7bff"; C.sys = "#f0a85a"; C.death = "#e8685e";   // チャット画面と同じ色（CO=水色 / 霊界=青 / システム=橙 / 死亡=赤）
  C["dup-drunk"] = "#ffaa00"; C["dup-lover"] = "#ff77dd"; C["dup-amnesia"] = "#b8c4e8"; C["dup-chemical"] = "#c792ff"; C["dup-client"] = "#4fd1a5";   // 重複役のCOはその重複役の色（画面の t-dup-* と同じ）
  const png = {};

  /** 結果データ → 色付きの行リスト（画面の最終結果と同じ並び） */
  png.buildLines = function (res) {
    const L = [], T = (t, c) => ({ t, c: c || C.ink });
    const add = (...segs) => L.push({ segs });
    const tint = (t, base) => ONW.utils.tintTokens(t, res).map((k) => T(k.t, k.kind === "role" ? team(k.team) : k.kind === "player" ? (k.self ? C.me : C.player) : k.kind === "grave" ? C.grave : base));   // 役職名=陣営の色 / プレイヤー名=C.player
    const addTint = (...segs) => add(...segs.flatMap((s) => tint(s.t, s.c)));
    const head = (t) => L.push({ segs: [{ t, c: C.head, b: true }] });
    const sep = () => L.push({ sep: true });
    if (res.dictator) {
      head(res.dictator.coup ? "クーデター" : "独裁処刑");
      add(T(res.dictator.by), T(" → ", C.dim), T(res.dictator.chosen || res.dictator.target, C.vote), T("（投票は行いませんでした）", C.dim));
      if (res.dictator.coup) add(T("反逆の狂人 ", C.dim), T((res.dictator.rebels || []).join("、")), T(" がいたため独裁が反転し、", C.dim), T(res.dictator.by, C.vote), T(" が処刑されました", C.dim));
    } else {
      head("投票結果");
      res.votes.forEach((v) => add(T(v.from), T(" → ", C.dim), ...(v.x ? [T("投票無効", C.dead)] : v.to ? [...(v.sw ? [T(`${v.to}${ONW.vote.wLabel(v.w)}`, C.dim), T(" ⇒ ", C.head)] : []), T(v.sw || v.to, C.vote)] : [T("未投票", C.dim)]), ...(v.to ? [T(ONW.vote.wLabel(v.w), v.w === 0 ? C.dead : C.dim)] : [])));
      sep(); head("得票数");
      if (res.counts.length) res.counts.forEach((c) => add(T(c.name), T(" : ", C.dim), T(`${c.c}票`, C.vote)));
      else add(T("得票はありません。", C.dim));
    }
    // 【道連れ・後追い】投票結果のすぐ下（画面の最終結果と同じ）
    const cr = ONW.chainRows(res);
    if (cr.length) { sep(); head("道連れ・後追い"); cr.forEach((r) => r.k === "sub" ? add(T(r.major ? "少佐: " : "従者: ", C.info), T(`${r.name} が ${r.master} の身代わりになりました。`)) : r.k === "msub" ? add(T("娘ちゃん: ", C.info), T(`${r.name} が ${r.master} の身代わりになりました。`)) : r.k === "chainSub" ? add(T("従者: ", C.info), T(`${r.name} が ${r.master} の道連れの身代わりになりました。`)) : add(...(r.by ? [T(r.by), T(" → ", C.dim)] : []), T(r.name), T(" "), T(r.label, C.dead))); }
    sep();
    const wt = res.abandoned ? C.dim : res.title.startsWith("村人") ? C.village : res.title.startsWith("人狼") ? C.wolf : C.third;
    L.push({ segs: [{ t: res.title, c: wt, b: true }], big: true });
    if (res.abandoned) add(T("ホストが廃村にしました。勝者も敗者もいません。", C.dim));
    else {
      add(T("勝利陣営: ", C.info), T(res.teams.join("＆") || "なし"));
      {   // 勝者欄: 追加勝利の人の名前だけ金色（結果シートと同じ）
        const exN = (res.extraWin || []).map((x) => x.name), ws = [];
        res.winners.forEach((n, i) => { if (i) ws.push(T("、")); ws.push(exN.includes(n) ? T(n, "#ffd3a1") : T(n, "#ff9a3c")); });
        add(T("勝者: ", C.good), ...(ws.length ? ws : [T("なし")]));
      }
      add(T("敗者: ", C.dead), T(res.losers.join("、") || "なし", "#6b86d6"));
    }
    sep(); head("役職履歴");
    res.history.forEach((h) => {
      const segs = [T(h.name + " ", C.ink)];
      const tagColor = (t) => t.k === "love" ? "#ff77dd" : t.k === "keep" ? "#ff9ec9" : t.k === "thread" ? "#f5f5ff" : t.k === "blackbirdmapo" ? "#ff8a5c" : t.k === "blackbirdpenguin" ? "#9fd8ff" : t.k === "cat" ? C.third : t.k === "mgdark" ? C.wolf : t.k === "mgvillage" ? C.village : t.k === "hackvillage" ? C.village : t.k === "hackwolf" ? C.wolf : t.k === "hackthird" ? C.third : t.k === "personavillage" ? C.village : t.k === "personawolf" ? C.wolf : t.k === "personathird" ? C.third : t.k === "reverse" ? "#6fc3ff" : t.k === "shuffler" ? "#c4c9e0" : t.k === "twins" ? C.village : t.k === "chemical" ? "#c792ff" : t.k === "amnesia" ? "#b8c4e8" : "#ffaa00";
      h.segs.forEach((s, i) => {
        if (i) segs.push(T(" → ", C.dim));
        // 札は付いている役のすぐ後ろ（画面の役職履歴と同じ並び。作者指摘 2026-12-13: 魔法少女(+村人)＆双子）。
        // プレイヤーにつく札（酔っ払い・恋人・記憶喪失・ケミカル・クライアント・キープ・ペア・反転）は2枚の後ろ
        const DUP = ["drunk", "love", "amnesia", "chemical", "client", "keep", "thread"];
        const isPlayerTag = (t) => DUP.includes(t.k) || t.k === "reverse";
        segs.push(T(s.name, team(s.team)));
        if (s.hack) segs.push(T(s.hack.t, s.hack.k === "hackvillage" ? C.village : s.hack.k === "hackwolf" ? C.wolf : C.third));
        if (s.sfx) segs.push(T(s.sfx, C.wolf));
        (s.tags || []).filter((t) => !isPlayerTag(t)).forEach((t) => segs.push(T(t.t, tagColor(t))));
        if (s.chem) {
          segs.push(T("＆", C.dim), T(s.chem.name, team(s.chem.team)));
          if (s.chem.hack) segs.push(T(s.chem.hack.t, s.chem.hack.k === "hackvillage" ? C.village : s.chem.hack.k === "hackwolf" ? C.wolf : C.third));
          (s.chem.tags || []).forEach((t) => segs.push(T(t.t, tagColor(t))));
        }
        [...(s.tags || [])].filter(isPlayerTag).sort((a, b) => (DUP.includes(a.k) ? 1 : 0) - (DUP.includes(b.k) ? 1 : 0)).forEach((t) => segs.push(T(t.t, tagColor(t))));
      });
      if (h.statusParts) { segs.push(T(" " + h.statusParts.death, C.dead), T(" → ", C.dim), T(h.statusParts.revive, C.alive)); if (h.statusParts.tail) segs.push(T(h.statusParts.tail, C.dead)); }   // スティーブ: ［死因］（赤）→ ［復活］（生存の水色）
      else segs.push(T(" " + h.status, h.dead || h.day ? C.dead : C.alive));
      L.push({ segs, fit: true });   // 1人ぶんの役職履歴は、長くても1行に収める（画像の横幅を広げる）
    });
    sep();
    res.grave.forEach((c) => { const segs = [T(c.label + " ", C.grave)]; c.segs.forEach((s, i) => { if (i) segs.push(T(" → ", C.dim)); segs.push(T(s.name, team(s.team))); }); L.push({ segs, fit: true }); });
    if (res.missing && res.missing.length) { const ms = []; res.missing.forEach((m, i) => { if (i) ms.push(T("、")); ms.push(T(m.name, team(m.team))); }); add(T("欠け: ", C.dim), ...ms); }   // アサイン設定ON: 抽選で選ばれなかった候補
    else add(T("欠け: なし", C.dim));
    sep(); head("夜行動結果");
    if (res.nightLogs.length) res.nightLogs.forEach((t) => addTint(T(t))); else add(T("夜行動ログはありません。", C.dim));
    // 【昼行動結果】夜行動結果の下。昼能力（独裁者など）の結果はここに1行ずつ並べる
    if (res.dictator || (res.dayLogs || []).length) { sep(); head("昼行動結果"); if (res.dictator) addTint(T(res.dictator.coup ? `独裁者 ${res.dictator.by} は ${res.dictator.chosen || res.dictator.target} を独裁処刑対象にしましたが、反逆の狂人 ${(res.dictator.rebels || []).join("、")} のクーデターで、${res.dictator.by} が処刑されました。` : `独裁者 ${res.dictator.by} は ${res.dictator.target} を独裁処刑対象にしていました。`)); (res.dayLogs || []).forEach((t) => addTint(T(t))); }
    // 【昇格情報】昼行動結果と役職情報の間。今後「姫君 → 女王」などの昇格を足すときも、ここ（昇格情報）に1行ずつ並べる
    if (res.promoted.length) { sep(); head("昇格情報"); add(T("[狂人昇格] 今回は ", C.dim), T(res.promoted.join("、")), T(" が人狼判定になっていました。", C.dim)); }
    // 【役職情報】夜行動結果・昼行動結果・昇格情報の下。賞金稼ぎ・処刑人・従者・口封じの狂人の情報を1つの欄に並べる（画面の最終結果と同じ並び）。1行も無い試合は欄ごと出さない
    const info = [   // 役職ごとの組（同じ役職で別の人の行は同じ組。組と組のあいだに薄い区切りを入れる。画面の最終結果と同じ区切り方）
      [...(res.bounty || []).map((x) => [T("賞金稼ぎ: ", C.info), T(`${x.by} は ${x.target} を人狼判定の人として選びました。${x.hit ? "人狼判定だったので成功です。" : "人狼判定ではなかったので失敗です。"}`)])],
      [...(res.execs || []).map((x) => [T("処刑人: ", C.info), T(`${x.exec} のターゲットは ${x.target} でした。${x.win ? (x.late ? "ターゲットの賞金稼ぎが追放され、人狼判定を外したので処刑人の勝利です。" : "ターゲットが追放（処刑）されたので処刑人の勝利です。") : x.dead ? "ターゲットが追放以外で死亡したので処刑人は敗北です。" : "ターゲットは追放されませんでした。"}`)])],
      [...((res.foxVote && res.foxVote.slides) || []).map((x) => [T("ペンギン（妖狐投票）: ", C.info), T(`${x.by} に投票した ${(x.voters || []).join("・")} の${x.w}票は、${x.to} へ滑りました。`)]),   // 妖狐投票でも票は滑る（画面と同じ組）
        ...(res.slides || []).map((x) => [T("ペンギン: ", C.info), T(`${x.by} に投票した ${(x.voters || []).join("・")} の${x.w}票は、${x.to} へ滑りました。`)])],
      [...(res.watchdogs || []).map((x) => [T("番犬: ", C.info), T(`${x.by} の飼い主は ${x.owner} です。${x.bite ? `${x.by} が ${x.owner} を${x.simul ? "同時に" : ""}噛み殺しました。` : x.votes ? `${x.owner} への ${x.votes}票は無効でした。` : ""}${x.back ? "ネコカボチャに噛み返されました。" : ""}`)])],
      [...(res.sheriffs || []).filter((x) => x.info).map((x) => [T("保安官: ", C.info), T(`${x.by} が ${x.target} を撃った結果: ${x.info}`)])],
      [...(res.personas || []).map((x) => [T("ペルソナ: ", C.info), T(`${x.by} は ${x.role ? `${x.role} の仮面を被っていました。` : "仮面を見つけられませんでした。"}`)])],
      [...(res.knightInfo || []).map((x) => [T(x.tb ? "存護: " : "騎士: ", C.info), T(x.text)])],
      [...(res.prankster ? [[T("愉快犯: ", C.info), T(`${res.prankster.name} が適用されました。対象は ${res.prankster.target} です。`)], [T("[条件] ", C.info), T(`${res.prankster.label}（${res.prankster.success ? "成立" : "不成立"}）`)]] : []),
      ...((res.bomber && res.bomber.bombers) || []).map((x) => [T("道化の爆弾魔: ", C.info), T(`${x.name} が吊られて自爆しました。${x.names.length ? `${(x.loseNames || x.names).length ? `${(x.loseNames || x.names).join("、")} が爆発して敗北しました。` : ""}${(x.keepNames || []).length ? `殉職者 ${x.keepNames.join("、")} は爆発しても勝利条件を失いません。` : ""}` : "爆発する人はいませんでした。"}`)])],
      [...(res.servants || []).map((q) => [T("従者: ", C.info), T(`${q[0]} のご主人は ${q[1]} です。`)])],
      [...(res.muzzles || []).map((x) => [T("口封じの狂人: ", C.info), T(`${x.by} は ${x.target} を口封じしました。`)])],
      [...(res.mimics || []).map((x) => [T("模倣の人狼: ", C.info), T(`${x.by} は ${x.grave ? "墓地から引いたあと " : ""}${x.role} の能力を模倣していました。`)])],
      ...((res.detective && res.detective.boards) || []).map((b) => {   // 名探偵情報（マイクラ版と同じ。名探偵ごとに1組）
        const nmOf = (id) => ((res.detective.seats || []).find((q) => q.id === id) || {}).name || "?", rn = (r) => (ONW.roles.getInfo(r) || {}).name || r;
        return [[T("名探偵: ", C.info), T(`${b.name} は初期役職について`)], ...b.cells.filter(Boolean).map((c) => [T(`${nmOf(c.id)} を ${rn(c.guess)}`)]), [T(`と推測し、${b.success ? "成功" : "失敗"}していました。`)]];
      }),
      ...((res.watcher || []).length ? [(res.watcher || []).flatMap((x) => [...(x.touched.length ? [[T("静観者: ", C.info), T(`${x.name} は ${x.touched.join("、")} に能力を使われていました。`)]] : []), ...(x.voted.length ? [[T("静観者: ", C.info), T(`${x.name} は ${x.voted.join("、")} に投票を入れられていました。`)]] : [])])] : []),   // 静観者情報（ui.js の結果欄と同じ組）
      ...((res.predictor || []).map((x) => [[T("予想屋: ", C.info), T(`${x.name} は${x.text}と予想していました。`)]])),   // 予想屋情報（ui.js の結果欄と同じ。予想屋ごとに1組）
    ];
    const gs = info.filter((g) => g.length);
    if (gs.length) { sep(); head("役職情報"); gs.forEach((g, i) => { if (i) L.push({ gsep: true }); g.forEach((r) => addTint(...r)); }); }
    return L;
  };

  /** 幅に収まるよう、色の区切りを保ったまま折り返す */
  function wrap(ctx, segs, maxW, fontFor) {
    const lines = [[]]; let w = 0;
    segs.forEach((s) => {
      ctx.font = fontFor(s);
      for (const ch of s.t) {
        const cw = ctx.measureText(ch).width;
        if (w + cw > maxW && w > 0) { lines.push([]); w = 0; }
        const cur = lines[lines.length - 1], last = cur[cur.length - 1];
        if (last && last.c === s.c && last.b === s.b) last.t += ch; else cur.push({ t: ch, c: s.c, b: s.b });
        w += cw;
      }
    });
    return lines;
  }

  png.render = function (res) { return png.renderLines(png.buildLines(res)); };
  /**
   * 行リスト → PNG用Canvasの配列（なるべく高解像度で1枚にまとめ、収まらない場合は複数枚に分割する）。
   * 以前は全行を1枚の巨大なCanvasに描いていたため、長いチャットではブラウザのCanvas上限
   * （モバイルSafariは面積 約1677万px・一辺にも上限がある）を超えて、下の方が切れたり、
   * 全体が縮小されて文字がぼやけたりしていた。
   * 現在の方式: まず通常メトリクス・SC=3 で1枚に収まるか試し、収まらなければ行間を詰めた
   * コンパクトな行組み＋スケールを段階的に落として「1枚モード」を試す（下限SC=2.0）。
   * それでも収まらない非常に長い場合だけ、通常メトリクス・SC=3 のページ分割に落とす（1行も落とさない）。
   */
  png.renderLines = function (lines) {
    const W0 = 720, PAD = 28, W_MAX = 2400;   // W0: 基本の幅 / 1人ぶんの行が長いときは、画像の横幅を広げて1行に収める(上限 W_MAX)
    const SC0 = 3, MAX_DIM = 8000, MAX_AREA = 15000000;   // SC0: 描画スケール（従来の2倍→3倍で文字をくっきり） / MAX_DIM・MAX_AREA: 物理pxの安全上限
    const probe = document.createElement("canvas").getContext("2d");
    // メトリクス m を適用して行組みする: { W, rows, fontFor, totalH }
    const layout = (m) => {
      const fontFor = (s, big) => `${s.b || big ? "700 " : ""}${big ? m.big : m.font}px ${FONT}`;
      // 1人ぶんの役職履歴・墓地の行（fit）が1行に収まるよう、いちばん長い行に合わせて画像の横幅を決める（文字の大きさは変えない）
      let W = W0;
      lines.forEach((ln) => {
        if (!ln.fit) return;
        let tw = 0; ln.segs.forEach((sg) => { probe.font = fontFor(sg, ln.big); tw += probe.measureText(sg.t).width; });
        W = Math.max(W, Math.min(W_MAX, Math.ceil(tw + PAD * 2 + 4)));
      });
      const rows = [];                                  // 描画する行: { segs, center, big } / { sep }
      lines.forEach((ln) => {
        if (ln.sep) return rows.push({ sep: true, h: m.sep });
        if (ln.gsep) return rows.push({ gsep: true, h: m.gsep });   // 役職ごとの薄い区切り
        wrap(probe, ln.segs, W - PAD * 2, (s) => fontFor(s, ln.big)).forEach((segs) => rows.push({ segs, center: ln.center, big: ln.big, h: ln.big ? m.bigH : m.lh }));
      });
      return { W, rows, fontFor, totalH: rows.reduce((a, r) => a + r.h, 0) };
    };
    // ページ分割: 1枚の物理サイズ（縦・面積）が上限に収まるぶんだけ行を詰める
    const paginate = (lay, SC) => {
      const budget = Math.max(600, Math.floor(Math.min(MAX_DIM / SC, MAX_AREA / (lay.W * SC * SC))) - PAD - 56);
      const pages = [[]];
      let used = 0;
      lay.rows.forEach((r) => {
        if (used + r.h > budget && pages[pages.length - 1].length) { pages.push([]); used = 0; }
        if (!pages[pages.length - 1].length && pages.length > 1 && (r.sep || r.gsep)) return;   // ページ先頭に区切り行だけが来ないようにする
        pages[pages.length - 1].push(r); used += r.h;
      });
      pages.forEach((pg) => { while (pg.length && (pg[pg.length - 1].sep || pg[pg.length - 1].gsep)) pg.pop(); });   // ページ末尾の区切り行も出さない
      return pages.filter((pg) => pg.length);
    };
    const stamp = new Date().toLocaleString("ja-JP");
    const draw = (lay, SC, pg, idx, total) => {
      const W = lay.W, fontFor = lay.fontFor;
      const H = PAD + pg.reduce((a, r) => a + r.h, 0) + 56;
      const cv = document.createElement("canvas");
      cv.width = Math.round(W * SC); cv.height = Math.round(H * SC);
      const ctx = cv.getContext("2d");
      ctx.scale(SC, SC);
      ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
      ctx.textBaseline = "middle";
      let y = PAD;
      pg.forEach((r) => {
        if (r.gsep) { ctx.globalAlpha = 0.45; ctx.fillStyle = C.sep; ctx.fillRect(PAD, y + r.h / 2, W - PAD * 2, 1); ctx.globalAlpha = 1; y += r.h; return; }
        if (r.sep) { ctx.fillStyle = C.sep; ctx.fillRect(PAD, y + r.h / 2, W - PAD * 2, 1); y += r.h; return; }
        let totalW = 0;
        r.segs.forEach((s) => { ctx.font = fontFor(s, r.big); totalW += ctx.measureText(s.t).width; });
        let x = r.center ? (W - totalW) / 2 : PAD;
        r.segs.forEach((s) => { ctx.font = fontFor(s, r.big); ctx.fillStyle = s.c; ctx.fillText(s.t, x, y + r.h / 2); x += ctx.measureText(s.t).width; });
        y += r.h;
      });
      ctx.font = `14px ${FONT}`; ctx.fillStyle = C.dim; ctx.textAlign = "right";
      ctx.fillText(`ワンナイト人狼 ${stamp}${total > 1 ? ` (${idx + 1}/${total})` : ""}`, W - PAD, H - 26);
      return cv;
    };
    // 1) 通常メトリクス・SC=3 で1枚に収まるならそのまま（従来どおり）
    const layN = layout({ font: 20, big: 28, lh: 32, bigH: 44, sep: 18, gsep: 12 });
    const scN = Math.min(SC0, MAX_DIM / layN.W);   // 横幅が広い画像では、一辺の上限に収まるようスケールを落とす
    const pagesN = paginate(layN, scN);
    if (pagesN.length <= 1) return [draw(layN, scN, pagesN[0] || [], 0, 1)];
    // 2) 1枚モード: コンパクトな行組みで、全体が上限に収まる最大のスケール（2.8→2.0）を探して1枚にまとめる
    const layC = layout({ font: 18, big: 25, lh: 28, bigH: 38, sep: 16, gsep: 10 });
    const rowsC = layC.rows.slice();
    while (rowsC.length && (rowsC[rowsC.length - 1].sep || rowsC[rowsC.length - 1].gsep)) rowsC.pop();   // 末尾の区切り行は出さない
    const totalC = rowsC.reduce((a, r) => a + r.h, 0);
    for (const cand of [2.8, 2.6, 2.4, 2.2, 2.0]) {
      const SC = Math.min(cand, MAX_DIM / layC.W);
      const pw = layC.W * SC, ph = (PAD + totalC + 56) * SC;
      if (pw <= MAX_DIM && ph <= MAX_DIM && pw * ph <= MAX_AREA) return [draw(layC, SC, rowsC, 0, 1)];
    }
    // 3) それでも収まらない非常に長い場合: 通常メトリクス・SC=3 のページ分割（欠けなし）
    return pagesN.map((pg, i) => draw(layN, scN, pg, i, pagesN.length));
  };

  /** 保存時の小さなお知らせ（分割保存の枚数など）。png.js 単体で完結させる */
  png.note = function (text) {
    try {
      const el = document.createElement("div");
      el.textContent = text;
      el.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:20000;background:rgba(10,10,18,.92);color:#e7e4f0;border:1px solid #3f6b49;border-radius:10px;padding:10px 16px;font-size:14px;max-width:88vw;text-align:center;pointer-events:none";
      document.body.appendChild(el);
      setTimeout(() => { try { el.remove(); } catch (e) {} }, 4000);
    } catch (e) {}
  };

  /** canvas（またはその配列）をPNGファイルとして保存する（prefix: onw-result / onw-info / onw-chat）。複数枚は連番ファイル名で順に保存する */
  png.download = function (cvs, prefix) {
    const list = Array.isArray(cvs) ? cvs : [cvs];
    const d = new Date(), p2 = (n) => String(n).padStart(2, "0");
    const base = `${prefix}-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}`;
    if (list.length > 1) png.note(`画像を ${list.length} 枚に分けて保存します`);
    list.forEach((cv, i) => {
      const save = () => png.downloadOne(cv, list.length > 1 ? `${base}-${i + 1}.png` : `${base}.png`);
      if (i) setTimeout(save, i * 450); else save();   // 複数のダウンロードがブラウザに弾かれにくいよう、少しずつずらす
    });
  };
  png.downloadOne = function (cv, name) {
    cv.toBlob((blob) => {
      if (!blob) {
        const a = document.createElement("a");
        a.href = cv.toDataURL("image/png");
        a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        return;
      }
      const url = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    }, "image/png");
  };

  png.save = function (res) {
    if (!res) return;
    png.download(png.render(res), "onw-result");
  };

  /** 最終結果の「情報確認」→ 色付きの行リスト（画面の情報確認の重ね表示と同じ並び: プレイヤーごとのカード → 公開された情報 → 混沌新聞） */
  png.buildInfoLines = function (res) {
    const L = [], T = (t, c) => ({ t, c: c || C.ink });
    const add = (...segs) => L.push({ segs });
    const tint = (t) => ONW.utils.tintTokens(t, res).map((k) => T(k.t, k.kind === "role" ? team(k.team) : k.kind === "player" ? (k.self ? C.me : C.player) : k.kind === "grave" ? C.grave : C.ink));
    const head = (t) => L.push({ segs: [{ t, c: C.head, b: true }] });
    const sep = () => L.push({ sep: true });
    const role = (key) => { const r = key ? ONW.roles.getInfo(key) : null; return r ? { t: r.name, c: team(r.team), b: true } : null; };
    head("情報確認（全員）");
    const pp = res.infoPub || {};
    (res.info || []).forEach((q) => {
      sep();
      add({ t: q.name, c: ONW.utils.isSelf && ONW.utils.isSelf(q.name) ? C.me : C.player, b: true }, ...(q.cpu ? [T("  [CPU]", C.dim)] : []));
      const r = role(q.role), f = role(q.from), sr = role(q.soberRole);
      const chem = Array.isArray(q.chem) && q.chem.length > 1 ? q.chem : null;
      const roleS = (key) => { const r = key ? ONW.roles.getInfo(key) : null; return r ? { t: ONW.chemical ? ONW.chemical.shortName(key) : r.name, c: team(r.team), b: true } : null; };
      const chemSegs = (cs) => [...cs.flatMap((c, i) => [...(i ? [T("＆", C.dim)] : []), ...(c.from && roleS(c.from) ? [roleS(c.from), T(" → ", C.dim)] : []), c.role === "amnesia" || c.role === "drunk" ? T("？？？", C.dim) : roleS(c.role) || T(c.role, C.dim)]), T("(+ケミカル)", "#c792ff")];
      if (chem) {
        const segs = [T("配られた役職: ", C.dim), ...chemSegs(chem)];
        if (chem.every((c) => c.role === "drunk")) { if (q.soberChem) segs.push(T("（酔いが覚めたあとの役職: ", C.dim), ...chemSegs(q.soberChem), T("）", C.dim)); else segs.push(T("（酔いが覚める前に試合が終わりました）", C.dim)); }
        else if (chem.every((c) => c.role === "amnesia")) segs.push(T("（記憶喪失）", C.dim));
        add(...segs);
      } else if (r) {
        const segs = [T("配られた役職: ", C.dim)];
        if (f) segs.push(f, T(" → ", C.dim));
        segs.push(r);
        if (q.role === "drunk") { if (sr) segs.push(T("（酔いが覚めたあとの役職: ", C.dim), sr, T("）", C.dim)); else segs.push(T("（酔いが覚める前に試合が終わりました）", C.dim)); }
        add(...segs);
      } else add(T("役職の記録がありません。", C.dim));
      if ((q.logs || []).length) q.logs.forEach((t) => add(...tint(t))); else add(T("得た情報はありませんでした。", C.dim));
    });
    // 全員に公開された情報（画面の「公開された情報」と同じ内容）
    const pub = [];
    if ((pp.stars || []).length) pub.push([T("スター: "), ...pp.stars.flatMap((n, i) => [...(i ? [T("、")] : []), T(n, C.player)])]);
    if ((pp.kings || []).length) pub.push([T("人狼王: "), ...pp.kings.flatMap((n, i) => [...(i ? [T("、")] : []), T(n, C.player)])]);
    (pp.expose || []).forEach((r) => pub.push([T("暴露通知: 暴露された人の最終役職は "), { t: r.role, c: C.head, b: true }, T(`${r.extras && r.extras.length ? `（${r.extras.join("・")}）` : ""} です`)]));
    if (pp.prankster) pub.push([T("愉快な笑い声が聞こえました。")]);
    if (pp.mapo) pub.push([T("麻婆豆腐が完成しました")]);
    if (pp.bread > 0) pub.push([T(pp.bread > 1 ? `パンが${pp.bread}個焼けました` : "パンが焼けました")]);
    if (pp.hokma > 0) pub.push([T(`ホクマーが議論時間を${pp.hokma}秒進めました。`)]);
    (pp.deaths || []).forEach((t) => pub.push(tint(t)));
    if (pub.length) { sep(); L.push({ segs: [{ t: "公開された情報", c: C.player, b: true }] }); pub.forEach((segs) => add(...segs)); }
    if (Array.isArray(pp.news)) {
      sep(); head("混沌新聞");
      if (pp.news.length) { add(T("昨夜、動きのあった役職", C.dim)); pp.news.forEach((t) => add(T(t))); } else add(T("昨夜、目立った能力行使はなかったようです。", C.dim));
    }
    return L;
  };
  /** 「チャットを見る」→ 色付きの行リスト（画面と同じ並び・同じ色。mergedChat の結果を渡す）。発言者=紫 / 本文中の他人=オレンジ / 霊界=青(👻付き) / CO=水色 / システム=橙 / 死亡=赤 */
  png.buildChatLines = function (chat, res) {
    const L = [], T = (t, c, b) => ({ t, c: c || C.ink, b });
    const add = (...segs) => L.push({ segs });
    const names = ONW.utils.playerNames();
    add(T("試合のチャット", C.head, true));
    if (res && res.title) add(T(`結果: ${res.title}`, C.dim));
    L.push({ sep: true });
    (chat || []).forEach((c) => {
      if (c.ghost) add(T("👻 ", C.ghost), T(c.name, C.ghost, true), T(": ", C.dim), T(c.text, C.ghost));
      else if (c.kind === "death") add(T(c.text, C.death));
      else if (c.kind === "sys") add(T(c.text, C.sys));
      else if (c.kind === "co") add(...ONW.utils.tintCoTokens(c.text, names, true).map((k) => T(k.t, k.kind === "team" || k.kind === "role" ? team(k.team) : k.kind === "player" ? (k.self ? C.me : C.player) : k.kind === "grave" ? C.grave : C.chatCo, k.self)));
      else add(T(c.name, C.me, true), T(": ", C.dim), T(c.text));
    });
    if (!(chat || []).length) add(T("（発言はありませんでした）", C.dim));
    return L;
  };
  png.saveChat = function (chat, res) {
    png.download(png.renderLines(png.buildChatLines(chat, res)), "onw-chat");
  };

  png.saveInfo = function (res) {
    if (!res || !(res.info || []).length) return;
    png.download(png.renderLines(png.buildInfoLines(res)), "onw-info");
  };

  /** 現在の配役（試合前・ルーム設定の役職構成）→ 色付きの行リスト。陣営ごとに、配役設定と同じ並び（wiki順） */
  png.buildDeckLines = function (game) {
    const g = game || {};
    const L = [], T = (t, c, b) => ({ t, c: c || C.ink, b });
    const add = (...segs) => L.push({ segs });
    const head = (t, c) => L.push({ segs: [{ t, c: c || C.head, b: true }] });
    const sep = () => L.push({ sep: true });
    const counts = g.roleCounts || {};
    const need = ONW.assign ? ONW.assign.need(g) : (g.villageSize || 0) + (g.graveCount || 0);
    const have = ONW.assign ? ONW.assign.have(g) : Object.values(counts).reduce((n, v) => n + (v || 0), 0);
    L.push({ segs: [{ t: "現在の配役", c: C.head, b: true }], big: true, center: true });
    add(T(`${g.villageSize || 0}人村 / 墓地${g.graveCount || 0}枚 / 配役${need}枚`, C.dim));
    if (g.assignOn) add(T(`アサイン設定ON: 下の枚数は候補です（候補 ${have}枚から配役${need}枚を抽選します）`, C.info));
    else add(T(`現在 ${have}枚 / 必要 ${need}枚`, have === need ? C.good : C.dead));
    // 枚数が入っている役職だけ（OFFのベータ役職は配役設定の一覧にも出ないので除く）
    const picked = ONW.sortByRoleOrder(Object.keys(counts).filter((r) => (counts[r] || 0) > 0 && (!ONW.addons || ONW.addons.roleEnabled(g, r))));
    const infoOf = (r) => ONW.roles.getInfo(r);
    // 双子は設定1で相方ぶんを含めて2枚（奇数は切り上げ）なので、実枚数で出す（作者指示 2026-12-14）
    const effCount = (r) => counts[r] + (r === "twins" ? counts[r] % 2 : 0);
    const roleSegs = (list) => list.flatMap((r, i) => {
      const n = counts[r], eff = effCount(r);
      const chances = g.assignOn && ONW.assign ? Array.from({ length: n }, (_, k) => ONW.assign.chance(g, r, k)).filter((p) => p !== 100) : [];
      return [...(i ? [T("、", C.dim)] : []), T(infoOf(r).name, team(infoOf(r).team), true), ...(eff > 1 ? [T(`×${eff}`, C.vote)] : []), ...(chances.length ? [T(`（出る確率 ${Array.from({ length: n }, (_, k) => `${ONW.assign.chance(g, r, k)}%`).join("・")}）`, C.dim)] : [])];
    });
    const group = (title, list, c) => {
      if (!list.length) return;
      sep();
      const sum = list.reduce((n, r) => n + effCount(r), 0);
      head(`${title}（${sum}枚）`, c);
      add(...roleSegs(list));
    };
    const byTeam = (t) => picked.filter((r) => infoOf(r).team === t);
    group("村人陣営", byTeam(ONW.TEAM.VILLAGE), C.village);
    // 人狼陣営は配役設定と同じく 闇の化身 → 人狼系 → 狂人系 に分ける
    const wolf = byTeam(ONW.TEAM.WOLF);
    const dark = wolf.filter((r) => r === "dark_avatar");
    const mad = wolf.filter((r) => r !== "dark_avatar" && (ONW.MAD_KIND || []).includes(r));
    const wolfLike = wolf.filter((r) => r !== "dark_avatar" && !mad.includes(r));
    if (wolf.length) {
      sep();
      head(`人狼陣営（${wolf.reduce((n, r) => n + counts[r], 0)}枚）`, C.wolf);
      if (dark.length) add(...roleSegs(dark));
      if (wolfLike.length) add(T("人狼系: ", C.dim), ...roleSegs(wolfLike));
      if (mad.length) add(T("狂人系: ", C.dim), ...roleSegs(mad));
    }
    group("第三陣営", byTeam(ONW.TEAM.THIRD), C.third);
    if (!picked.length) { sep(); add(T("配役に役職が入っていません。", C.dim)); }
    // 重複役職（配役の枚数には数えない。ケミカルだけ1人ごとに配役が1枚増える）
    const dup = [];
    const dupRow = (kind, label, n, unit, color) => {
      if (!n) return;
      const chances = ONW.assign ? Array.from({ length: n }, (_, k) => ONW.assign.dupChance(g, kind, k)).filter((p) => p !== 100) : [];
      dup.push([T(label, color, true), T(` ${n}${unit}`, C.vote), ...(chances.length ? [T(`（確率 ${Array.from({ length: n }, (_, k) => `${ONW.assign.dupChance(g, kind, k)}%`).join("・")}）`, C.dim)] : [])]);
    };
    if (!ONW.addons || ONW.addons.roleEnabled(g, "chemical")) dupRow("chemical", "ケミカル", g.chemicalCount || 0, "人", "#c792ff");
    if (!ONW.addons || ONW.addons.roleEnabled(g, "amnesia")) dupRow("amnesia", "記憶喪失", g.amnesiaCount || 0, "人", "#b8c4e8");
    dupRow("drunk", "酔っ払い", g.drunkCount || 0, "人", "#ffaa00");
    dupRow("lover", "恋人", g.loverCount || 0, "組", "#ff77dd");
    if (dup.length) {
      sep(); head("重複役職");
      dup.forEach((segs) => add(...segs));
    }
    return L;
  };
  /** 現在の配役をPNG画像で保存する（試合前・ロビー／ルーム設定から） */
  png.saveDeck = function (game) {
    png.download(png.renderLines(png.buildDeckLines(game)), "onw-deck");
  };
  /** 現在の配役をPNG画像で共有する（Web Share API。使えない端末では保存に落とす） */
  png.shareDeck = function (game) {
    const cvs = png.renderLines(png.buildDeckLines(game));
    const d = new Date(), p2 = (n) => String(n).padStart(2, "0");
    const base = `onw-deck-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}`;
    const toFile = (cv, i) => new Promise((resolve) => {
      const name = cvs.length > 1 ? `${base}-${i + 1}.png` : `${base}.png`;
      if (cv.toBlob) cv.toBlob((blob) => resolve(blob ? new File([blob], name, { type: "image/png" }) : null), "image/png");
      else resolve(null);
    });
    Promise.all(cvs.map(toFile)).then((files) => {
      const list = files.filter(Boolean);
      if (list.length && navigator.share && (!navigator.canShare || navigator.canShare({ files: list }))) {
        return navigator.share({ files: list, title: "現在の配役", text: "ワンナイト人狼 〜混沌に潜みし狼達〜 現在の配役" });
      }
      png.note("この端末では共有できないため、画像を保存します");
      png.download(cvs, "onw-deck");
      return null;
    }).catch((e) => {
      if (e && e.name === "AbortError") return;   // 共有シートを閉じただけ
      png.note("共有できなかったため、画像を保存します");
      png.download(cvs, "onw-deck");
    });
  };

  ONW.png = png;
})(window.ONW);
