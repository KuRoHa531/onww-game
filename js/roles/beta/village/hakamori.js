/**
 * 墓守（はかもり）: 村人陣営・ベータ役職1つ目（作者仕様 2026-12-09）。
 * ・能力1（墓地を知る）: 待機時間開始時点で墓守であるプレイヤーは、ランダムな墓地1枚の役職を知る。
 *   墓守の画面では、その墓地カードが待機時間にめくれる。その役職は全体にも通知される:
 *   待機時間に、墓守以外の全員の画面へ「〇〇が墓地にいるようです。」が出る。公開文は本人の画面・
 *   情報確認には出ない（本人はめくれと「墓地○は〇〇でした。」の記録で知る。2026-12-09 作者報告で修正）。
 *   めくる墓地は待機時間のはじめ（settlePre）で、保持者ごとに独立に決めて g.hakamoriPeeks に固定する
 *   （墓守が複数いる場合はそれぞれランダム。同じ墓地を引くこともあり、その場合は同じ公開文が複数行く。
 *   2026-12-09 作者指示。待機時間開始時点の盤面で判定するので、入れ替わりがあっても開始時点の保持者が
 *   対象。抹消の人狼の settlePre(order 1)より後で決める。デバッグ指定 ONW.debug.hakamoriPeek があれば
 *   その墓地を優先）。
 * ・能力2（荒らされ通知）: 墓地に能力を使われると、墓守個人にだけ通知が来る。
 *   夜・朝のうちの分は ONW.observeNote の観測ログ（graves を持つ記録）から数え、待機時間にまとめて
 *   「墓地○が荒らされていました。」（複数: 「墓地1と墓地2が…」/ 複数回: 「墓地1が2回…」）で知らせる。
 *   昼（待機時間より後）に能力で荒らされた分は、その瞬間に「墓地○が荒らされました。」で知らせる
 *   （net.js の hostHakamoriDay / cpu.js の昼連鎖が g.hakamoriDayPending に積み、ここで文を作って届ける）。
 *   対象の経路: 夜・朝に墓地を対象に取る能力の解決（占い師系の墓地占い・墓荒らし・ツギハギ・
 *   模倣で借りた同種の能力・朝の連鎖。いずれも observeNote の graves 記録）と、昼の連鎖（酔い覚め等）で
 *   墓地を選んだ能力。墓守自身の「めくる」は能力の使用ではないので数えない（観測ログにも載らない）。
 *   神・大狼のような墓地を自動で見るだけの役職は、特定の墓地に能力を使っていないので数えない。
 * ・封印: 墓守が封印されていると、墓地を知る能力・全体公開・荒らされ通知のすべてが来ない
 *   （保持者の判定から外れる。封印された墓守しかいなければ公開自体が起きない）。
 * ・酔っ払い: 酔っている間（hiddenDrunk）は保持者とみなさない。酔いが覚めた時点で墓守なら、
 *   そのタイミングでめくれ・荒らされ通知・全体公開のすべてが来る（作者指示 2026-12-20。
 *   soberLines で本人の文、soberReveal で本人のめくれ演出と全体公開を出す）。
 * ・ハッキング: 本物の墓守がハッキングされている間は本物の情報は出ない。墓守と思い込んでいる人には、
 *   偽の墓地（ONW.hack.view の graves）から1枚めくれたように見せ、偽の全体公開文と、1/2で偽の
 *   荒らされ通知を出す（見張り番の偽通知と同じ作り。g.hackPub に1回だけ決めて保存し、再入室でも同じ）。
 * ・模倣の人狼・クローンの思い込み: 保持者判定は ONW.mimic.eff（模倣・クローン解決込み）で見る
 *   （パン屋と同じ。模倣して墓守になった人・墓守と思い込んだクローンも保持者として扱う）。
 * ・変化候補: 光の使徒（groups）／シャッフラー（BLOCKED に無いので山札に入る）／コスプレイヤー
 *   （cosplayer.js の ELIGIBLE に追加）／模倣の人狼（NON_MIMICABLE に無い）／クローン（村人陣営なので
 *   思い込み候補に入る）／ペルソナ（EXCLUDED に無いので仮面候補に入る）。すべて候補に入る。
 * ・闇鍋シナジー（作者指示 2026-12-09）: 墓守が出る闇鍋では、墓荒らしとパッチのどちらか一方だけが
 *   盤面（プレイヤー・墓地・変化の結果すべて）に出る確率が50%、どちらも出ない確率が50%になる
 *   （js/roles.js の applySynergy の専用ステップ。確率の仕組みは既存ルールに無いため霊媒師パックと同じ扱い）。
 * ・実績: first_hakamori「弔いの祈り」/ win_hakamori「黒紫の弔葬」/ lose_hakamori「それが墓守の仕事」。
 * ・結果開示（2026-12-09 作者報告で追加）: 「公開した墓地とその役職」→「荒らされていた墓地（回数つき）。
 *   無ければ『荒らされた墓地はありませんでした。』」の2発言で開示する（co.js の hakamori フォーム。
 *   人間もCPUも同じ文。保持者ごとに自分の情報を開示する）。
 * ・CPU: 保持者がCPUでも能力は発動する（公開は全員へ出る。結果の役職情報 lines() に残る）。
 *   結果開示は cpuClaim（本物の保持者のみ。情報が無ければ false を返して CO だけの通常扱い）。
 * 状態: g.hakamoriPeeks = { 保持者ID: { idx, role } }（待機時間に保持者ごとに決めた墓地。ホスト引き継ぎキーに登録）
 *       g.hakamoriDayPending = [ [墓地番号,...], ... ]（昼の荒らされイベントの未配信分）
 *       g.hakamoriDayLog = [ { to, graves:[...] }, ... ]（昼の荒らされ通知の配信記録。再入室の再送と結果の役職情報用）
 */
(function (ONW) {
  const ID = "hakamori";
  const rn = (r) => (ONW.ROLE_INFO[r] || {}).name || "?";

  /** 待機時間開始時点の保持者（実効役職が墓守で、酔っておらず、封印されておらず、ハッキングされていない人） */
  function holders(g) {
    return (g.players || []).filter((p) => (ONW.chemical ? ONW.chemical.hasEff(g, p.id, ID) : ONW.mimic.eff(g, p.id) === ID) && !ONW.hiddenDrunk(g, p.id) && !(ONW.seal && ONW.seal.is(g, p.id)) && !((g.hackRole || {})[p.id])).map((p) => p.id);
  }
  /** いま現在の保持者（昼の荒らされ通知の宛先。判定は待機時間と同じ作法） */
  function holdersNow(g) { return holders(g); }

  /** 全体公開の文 */
  const pubText = (role) => `${rn(role)}が墓地にいるようです。`;
  /** 墓守本人の情報確認に載る文（めくれた墓地） */
  const peekText = (idx, role) => `墓地${idx + 1}は${rn(role)}でした。`;

  /** 荒らされ集計 { 墓地番号: 回数 } → 文。form: "settle"=待機時間の報告形（〜ていました）/ "day"=昼の即時形（〜されました）/ "result"=結果の役職情報形（〜ていたと知っていました） */
  function disturbText(counts, form) {
    const idxs = Object.keys(counts || {}).map(Number).filter((i) => counts[i] > 0).sort((a, b) => a - b);
    if (!idxs.length) return null;
    const parts = idxs.map((i) => (counts[i] > 1 ? `墓地${i + 1}が${counts[i]}回` : `墓地${i + 1}`));
    return parts.join("と") + (form === "result" ? "が荒らされていたと知っていました。" : form === "day" ? "が荒らされました。" : "が荒らされていました。");
  }
  /** 夜・朝のうちに荒らされた集計（観測ログの graves 記録から数える。待機時間より後の昼の分は観測ログに載らない） */
  function nightCounts(g) {
    const counts = {};
    (g.observeLog || []).forEach((e) => { (e.graves || []).forEach((gi) => { counts[gi] = (counts[gi] || 0) + 1; }); });
    return counts;
  }
  /** 墓地の番号リスト → 集計 */
  function countsOf(graves) {
    const counts = {};
    (graves || []).forEach((gi) => { counts[gi] = (counts[gi] || 0) + 1; });
    return counts;
  }

  /** めくる墓地を保持者ごとに決める（待機時間のはじめ。保持者がいなければ決めない＝公開も起きない）。
   *  墓守が複数いる場合はそれぞれ独立にランダム（同じ墓地を引くこともある。作者指示 2026-12-09）。
   *  すでに決まっている保持者はそのままにし、まだ決まっていない保持者ぶんだけ補完する
   *  （ラッキーブロック等で待機時間の途中に保持者が増えた場合に対応。g.hakamoriPeeks は
   *  試合開始時に {} で初期化されるため、初期化済みかどうかでは判定しない） */
  /** 保持者1人ぶんのめくる墓地を決める（決まっていればそのまま。墓地が無ければ null） */
  function decideOne(g, id) {
    const out = g.hakamoriPeeks || (g.hakamoriPeeks = {});
    if (out[id]) return out[id];
    const center = g.center || [];
    if (!center.length) return null;
    const spec = ONW.debug && ONW.debug.hakamoriPeek ? ONW.debug.hakamoriPeek(g, id) : null;
    const idx = Number.isInteger(spec) && spec >= 0 && spec < center.length ? spec : Math.floor(Math.random() * center.length);
    return (out[id] = { idx, role: center[idx] });
  }
  function decidePeeks(g) {
    const out = g.hakamoriPeeks || (g.hakamoriPeeks = {});
    holders(g).forEach((id) => decideOne(g, id));
    return out;
  }
  /** 全体公開が済んだ保持者か（待機時間の公開と酔い覚めの公開が二重にならないようにする） */
  const announced = (g, id) => !!((g.hakamoriAnnounced || {})[id]);
  const markAnnounced = (g, id) => { (g.hakamoriAnnounced = g.hakamoriAnnounced || {})[id] = true; };
  /** 酔い覚めで墓守の知らせを受けられる保持者か（実効役職が墓守で、封印・ハッキングされていない。
   *  酔いは覚めた直後なので hiddenDrunk では弾かない。記憶喪失の人は soberUp 側で本物の文が渡らない） */
  const soberHolder = (g, id) => (ONW.chemical ? ONW.chemical.hasEff(g, id, ID) : ONW.mimic.eff(g, id) === ID) && !(ONW.seal && ONW.seal.is(g, id)) && !((g.hackRole || {})[id]);
  /** 保持者本人のめくれた墓地（保持者でなければ null） */
  function peekOf(g, id) { return (g.hakamoriPeeks || {})[id] || null; }

  /** ハッキングで墓守と思い込んでいる人への偽の情報（1回だけ決めて g.hackPub に保存。再入室でも同じ内容） */
  function fakeData(g, id, mode) {
    const pub = (g.hackPub = g.hackPub || {}), key = "hakamoriFake:" + id;
    let f = pub[key];
    if (!f) {
      if (mode !== "settle") return null;
      const view = ONW.hack && ONW.hack.view ? ONW.hack.view(g, id) : null;
      const graves = (view && view.graves) || [];
      if (!graves.length) return null;
      const idx = Math.floor(Math.random() * graves.length);
      f = pub[key] = { idx, role: graves[idx], disturbed: Math.random() < 0.5 ? [Math.floor(Math.random() * graves.length)] : [] };
    }
    return f;
  }

  /** 昼に墓地が荒らされた記録を積む（net.js の昼連鎖・cpu.js の昼連鎖から呼ばれる。届けるのは drainDay） */
  function pendingDay(g, graves) {
    const gs = [...new Set((graves || []).filter((x) => Number.isInteger(x) && x >= 0))].sort((a, b) => a - b);
    if (!gs.length) return;
    (g.hakamoriDayPending = g.hakamoriDayPending || []).push(gs);
  }
  /** 積まれた昼の荒らされを、いまの保持者へ届ける分に変換する（戻り値: [{ to, graves, text }]。配信記録にも残す） */
  function drainDay(g) {
    const pend = g.hakamoriDayPending || [];
    if (!pend.length) return [];
    const hs = holdersNow(g);
    // 知らないうちに墓守になった保持者には届けない（クライアントの墓守はエージェントへ）。届け先が無い間は未配信のまま残し、知ったあと・代行できるようになったあとに届ける
    const seats = [...new Set(hs.map((id) => ONW.roleNoticeSeat(g, id, ID)).filter(Boolean))];
    if (!seats.length) return [];
    g.hakamoriDayPending = [];
    const out = [];
    pend.forEach((gs) => {
      const text = disturbText(countsOf(gs), "day");
      if (!text) return;
      seats.forEach((to) => { (g.hakamoriDayLog = g.hakamoriDayLog || []).push({ to, graves: gs.slice() }); out.push({ to, graves: gs.slice(), text }); });
    });
    return out;
  }
  /** 再入室した保持者へ、昼の荒らされ通知を作り直す（演出なし） */
  function dayMsgsFor(g, seat) {
    if (!seat || !seat.id) return [];
    return (g.hakamoriDayLog || []).filter((e) => e.to === seat.id).map((e) => ({ t: "hakamoriday", text: disturbText(countsOf(e.graves), "day"), quiet: true })).filter((m) => m.text);
  }

  /** 結果発表の「役職情報」の行（最終役職が墓守の人だけ。「していました」形で、情報確認とは別版）。
   *  保持者ごとに自分の情報（自分のめくれた墓地・自分が知った荒らされ）だけを出す */
  function lines(g, nm2) {
    return (g.players || []).filter((p) => (g.currentRoles || {})[p.id] === ID).map((p) => {
      const out = [];
      const peek = peekOf(g, p.id);
      if (peek) {
        out.push(`墓守 ${nm2(p.id)} は墓地${peek.idx + 1}が${rn(peek.role)}だったと知っていました。`);
        const nc = nightCounts(g);
        if (Object.keys(nc).length) out.push(`墓守 ${nm2(p.id)} は${disturbText(nc, "result")}`);
      }
      const dc = {};
      (g.hakamoriDayLog || []).filter((e) => e.to === p.id).forEach((e) => (e.graves || []).forEach((gi) => { dc[gi] = (dc[gi] || 0) + 1; }));
      if (Object.keys(dc).length) out.push(`墓守 ${nm2(p.id)} は昼に${disturbText(dc, "result")}`);
      return out;
    }).flat();
  }

  /** 結果開示の文（人間のフォーム co.js と CPU が共用し、同じ形で言う）: 公開した墓地とその役職 */
  function peekClaim(idx, role) {
    return { text: peekText(idx, role), claim: { kind: "hakamori", idx, role }, short: `墓地${idx + 1} → ${rn(role)}` };
  }
  /** 結果開示で公開した役職を伏せる場合（見張り番の「結果は伏せます」と同じ形） */
  function peekHideClaim(idx) {
    return { text: `墓地${idx + 1}を公開しました。結果は伏せます。`, claim: { kind: "hakamori", idx, role: "hide" }, short: `墓地${idx + 1} → 伏せ` };
  }
  /** 結果開示の文: 荒らされていた墓地（回数つき。無ければ無いことが分かる文） */
  function disturbedClaim(counts) {
    const t = disturbText(counts, "settle");
    if (!t) return { text: "荒らされた墓地はありませんでした。", claim: { kind: "hakamori", disturbed: {} }, short: "荒らされなし" };
    return { text: t, claim: { kind: "hakamori", disturbed: counts }, short: t.replace(/。$/, "") };
  }
  /** 本物の保持者が知っている荒らされ情報（夜・朝の分＋昼に自分へ届いた分の合算） */
  function knownDisturbed(g, id) {
    const counts = nightCounts(g);
    (g.hakamoriDayLog || []).filter((e) => e.to === id).forEach((e) => (e.graves || []).forEach((gi) => { counts[gi] = (counts[gi] || 0) + 1; }));
    return counts;
  }
  /** 本物の保持者CPUの発言: 墓守CO → 公開した墓地 → 荒らされ情報、の順に開示する */
  function cpuClaim(k, g, p, r, i, c) {
    if (g.smokeOn && !g.smokeLate) return false;   // 煙幕（待機時間から）: 墓守本人にも情報が届かないので、CPUも知った墓地を開示しない（2026-12-22作者訂正。昼に焚かれた煙幕は待機時間の分が届いたあとなので除く）
    const peek = peekOf(g, p.id);
    if (!peek) return false;   // 待機時間に保持者でなかった（封印・酔い等で情報が無い）: COだけの通常扱いに任せる
    c.co = ID;
    c.result = peekClaim(peek.idx, peek.role);
    c.extra = disturbedClaim(knownDisturbed(g, p.id));
  }
  /** 墓荒らし・ドッペル・コスプレで墓守を手にしたCPUが続けて言う結果（公開した墓地 → 荒らされ情報） */
  function cpuChainResult(k, g, p, i) {
    if (g.smokeOn) return null;   // 煙幕中は墓守の情報が本人にも届かないので、連鎖で手にしたCPUも開示しない（2026-12-22作者訂正）
    const peek = peekOf(g, p.id);
    if (!peek) return null;
    const first = peekClaim(peek.idx, peek.role);
    first.next = disturbedClaim(knownDisturbed(g, p.id));
    return first;
  }

  /** 実績（見張り番と同じ作法: 初めてなった時 / その役職で勝利 / 敗北） */
  function achievements(g, id, won) {
    const out = [], ini = (g.initialRoles || {})[id], fin = (g.currentRoles || {})[id];
    if (ini === ID || fin === ID) out.push("first_hakamori");
    if (fin !== ID) return out;
    out.push(won ? "win_hakamori" : "lose_hakamori");
    return out;
  }

  const H = (ONW.hakamori = { holders, holdersNow, pubText, peekText, disturbText, nightCounts, decidePeeks, decideOne, peekOf, pendingDay, drainDay, dayMsgsFor, lines, achievements, peekClaim, peekHideClaim, disturbedClaim, knownDisturbed });

  ONW.defineRole(ID, {
    info: { sealTarget: true, deck: 183, name: "墓守", team: ONW.TEAM.VILLAGE, wakeOrder: null, sort: 67,
      desc: "待機時間のはじめに、ランダムな墓地1枚の役職を知ります。その役職は他の全員にも知らされます。\n墓地に能力が使われると、自分にだけ知らされます。" },
    groups: { "transform:light_apostle": 182 },   // 光の使徒の変化先（村人系）。並びは ROLE_ORDER で決まる（番号は所属を表すだけ）
    achievements,
    // 結果開示(COボタン)の流れ: 公開した墓地を選ぶ → その役職を選ぶ → 荒らされていた墓地（回数つき）を選ぶ（co.js の hakamori フォーム）
    coResult: { kind: "hakamori", peekClaim, peekHideClaim, disturbedClaim },
    cpuClaim,   // CPUの昼の発言(CO・結果開示)
    cpuChainResult,   // 墓荒らし・ドッペル・コスプレで墓守を手にしたCPUが続けて言う結果
    /** 待機時間のはじめ: めくる墓地を保持者ごとに決めきる（抹消の人狼の settlePre order 1 より後＝待機時間開始時点の盤面で判定） */
    settlePre: { order: 50, run(c) { decidePeeks(c.g); } },
    /** 待機時間の知らせ: 全体公開（本人以外へ）＋墓守本人へのめくれ・荒らされ通知。封印・酔い・ハッキングの扱いは見張り番と同じ作法 */
    settleMsg(c, p, mode) {
      const g = c.g, out = { logs: [] };
      if (!p || !p.id) return out;
      if (!p.isCpu && ONW.hack && ONW.hack.isFakeUi(g, p.id)) {   // 銀狼にハッキングされた人: 本物の情報は出ず、墓守と思い込んでいれば偽の情報（その人にだけ）
        if ((g.hackRole || {})[p.id] !== ID || (ONW.seal && ONW.seal.is(g, p.id))) return out;
        const f = fakeData(g, p.id, mode);
        if (!f) return out;
        out.logs.push(peekText(f.idx, f.role));   // 思い込んでいる本人にも、自分の公開文は出ない（本物の保持者と同じ）
        out.hakamori = [{ kind: "peek", idx: f.idx, role: f.role }];
        if (f.disturbed && f.disturbed.length) { const t = disturbText(countsOf(f.disturbed), "settle"); if (t) { out.logs.push(t); out.hakamori.push({ kind: "note", text: t }); } }
        return out;
      }
      const peeks = decidePeeks(g);
      if (mode === "settle") Object.keys(peeks).forEach((id) => markAnnounced(g, id));   // 待機時間に全体公開した分は、酔い覚めで二重に公開しない
      const ids = Object.keys(peeks);
      if (!ids.length) return out;
      const ev = [];
      ids.filter((id) => id !== p.id && ONW.roleNoticeSeat(g, id, ID) !== p.id).forEach((id) => {   // 他の保持者の公開分: 本人以外の全員にバナー＋情報確認で届く（知らない保持者の分も公開される。クライアント分の公開文は、本人通知を受けるエージェントには出さない）
        out.logs.push(pubText(peeks[id].role));
        ev.push({ kind: "pub", text: pubText(peeks[id].role) });
      });
      const client = ONW.proxyAgent && ONW.proxyAgent.active(g, p.id) ? ONW.proxyAgent.clientOf(g, p.id) : null;
      const mineId = [p.id, client].filter(Boolean).find((id) => peeks[id] && ONW.roleNoticeSeat(g, id, ID) === p.id);   // 知らないうちに墓守になった本人には、めくれも荒らされ通知も出さない
      const mine = mineId ? peeks[mineId] : null;
      if (mine) {   // 待機時間開始時点の保持者本人（クライアント分はエージェント）: めくれ演出＋荒らされ通知（自分の公開文は本人には出ない）
        out.logs.push(peekText(mine.idx, mine.role));
        ev.push({ kind: "peek", idx: mine.idx, role: mine.role });
        const note = disturbText(nightCounts(g), "settle");
        if (note) { out.logs.push(note); ev.push({ kind: "note", text: note }); }
      }
      if (ev.length) out.hakamori = ev;
      return out;
    },
    /** 酔い覚め: 墓守本人の文（めくれた墓地＋夜・朝の荒らされ通知）。クライアントの墓守分はエージェントへ回すので、クライアント本人の酔い覚め文には入れない */
    soberLines(c, id) {
      const g = c.g;
      if (!soberHolder(g, id)) return [];
      const agent = ONW.proxyAgent && ONW.proxyAgent.agentOf ? ONW.proxyAgent.agentOf(g, id) : null;
      if (agent && ONW.proxyAgent.active(g, agent)) return [];
      const peek = decideOne(g, id);
      if (!peek) return [];
      return [peekText(peek.idx, peek.role), disturbText(nightCounts(g), "settle")].filter(Boolean);
    },
    /** 酔い覚めの公開: 酔いが覚めた人（と、その人がエージェントならクライアント）が墓守なら、その場で
     *  本人へのめくれ・荒らされ通知と、本人以外の全員への全体公開を出す（作者指示 2026-12-20）。
     *  CPUの墓守でも全体公開は出る。封印・ハッキング中は出ない。待機時間に公開済みの分は二重に出さない */
    soberReveal(c, ids) {
      const g = c.g, targets = new Set();
      (ids || []).forEach((id) => {
        targets.add(id);
        const client = ONW.proxyAgent && ONW.proxyAgent.active(g, id) ? ONW.proxyAgent.clientOf(g, id) : null;
        if (client) targets.add(client);
      });
      targets.forEach((holder) => {
        if (!soberHolder(g, holder) || announced(g, holder)) return;
        const peek = decideOne(g, holder);
        if (!peek) return;
        markAnnounced(g, holder);
        const seat = ONW.roleNoticeSeat(g, holder, ID);
        const note = disturbText(nightCounts(g), "settle");
        const seatP = seat && (g.players || []).find((q) => q.id === seat);
        if (seatP && !seatP.isCpu) {   // 本人（クライアント分はエージェント）: めくれ演出＋荒らされ通知。文は酔い覚め文と重なっても受信側で1つに絞る
          const events = [{ kind: "peek", idx: peek.idx, role: peek.role }];
          if (note) events.push({ kind: "note", text: note });
          c.send(seat, { t: "hakamorinews", lines: [peekText(peek.idx, peek.role), note].filter(Boolean), events });
        }
        const pub = pubText(peek.role);
        (g.players || []).forEach((p) => {   // 全体公開: 本人と本人通知の受け手以外へ（ハッキング思い込みの人には本物の公開を出さない。待機時間と同じ）
          if (p.id === holder || p.id === seat || p.isCpu) return;
          if (ONW.hack && ONW.hack.isFakeUi(g, p.id)) return;
          c.send(p.id, { t: "hakamorinews", lines: [pub], events: [{ kind: "pub", text: pub }] });
        });
        if (c.sendSpec) c.sendSpec({ t: "hakamorinews", lines: [pub], events: [{ kind: "pub", text: pub }] });
      });
    },
    /** 酔い覚めの演出: 本人の画面では墓地カードがめくれ、公開・通知は待機時間と同じバナーで出す */
    stageFlash: {
      field: "hakamoriFlash", when: "late",
      run(events, SK) {
        const peeks = (events || []).filter((e) => e && e.kind === "peek");
        const pubs = (events || []).filter((e) => e && e.kind === "pub").map((e) => e.text);
        const notes = (events || []).filter((e) => e && e.kind === "note").map((e) => e.text);
        peeks.forEach((e) => SK.later(() => SK.show("g:" + e.idx, e.role), 700));
        if (pubs.length && ONW.stage && ONW.stage.observe) SK.later(() => ONW.stage.observe(pubs, { title: "🪦 墓守" }), 600);
        if (notes.length && ONW.stage && ONW.stage.observe) SK.later(() => ONW.stage.observe(notes, { title: "🪦 墓守通知" }), peeks.length ? 1700 : 600);
      },
    },
    /** 待機時間の演出: 保持者の画面では墓地カードがめくれ、公開・通知は観測通知と同じ受け皿で出す */
    stageSettle: {
      field: "settleHakamori", shown: "settleHakamoriShown",
      run: { order: 30, run(events, SK) {
        const peeks = (events || []).filter((e) => e && e.kind === "peek");
        const pubs = (events || []).filter((e) => e && e.kind === "pub").map((e) => e.text);
        const notes = (events || []).filter((e) => e && e.kind === "note").map((e) => e.text);
        peeks.forEach((e) => SK.show("g:" + e.idx, e.role));
        if (pubs.length && ONW.stage && ONW.stage.observe) SK.later(() => ONW.stage.observe(pubs, { title: "🪦 墓守" }), 600);
        if (notes.length && ONW.stage && ONW.stage.observe) SK.later(() => ONW.stage.observe(notes, { title: "🪦 墓守通知" }), peeks.length ? 1500 : 600);
      } },
    },
  });
})(window.ONW = window.ONW || {});
