/**
 * 天啓者（てんけいしゃ）: 村人陣営・ベータ役職（作者仕様 2026-12-13）。
 * ・待機時間に、現世（プレイヤーの席）にいる単独勝利の可能性がある第三陣営を1つ知る。
 *   墓地は数えない。知らせるのは陣営名で、背徳者・子狐・黒狐・冒涜者は「妖狐陣営」、
 *   純愛者・悪女は「恋人陣営」として知らせる（妖狐自身も「妖狐陣営」）。
 *   複数いる場合はランダムで1つ。いない場合は「いないようです」と知る。
 * ・判定は待機時間開始時点の盤面（カードで見る。ケミカルはどちらかのカード。
 *   模倣・クローン・ペルソナ仮面で単独役職に見えるだけの人は数えない）。
 *   保持者ごとに独立に決めて g.oracleSeen に固定する（再入室でも同じ内容）。
 * ・保持者の判定は墓守・パン屋と同じ作法: 実効役職（模倣先・クローンの思い込み込み、
 *   ケミカルはどちらか）で見て、酔いが覚めていない間・封印中は知ることができない
 *   （info.sealTarget）。知らないうちに天啓者になった人には出さない
 *   （ONW.roleNoticeSeat。クライアントの天啓者はエージェントへ）。
 * ・ハッキング: 本物の天啓者がハッキングされている間は本物の情報は出ない。
 *   天啓者と思い込んでいる人には、偽の天啓（ランダムな陣営名）を出す
 *   （g.hackPub に1回だけ決めて保存し、再入室でも同じ）。
 * ・酔い覚め・昼に役職が動いて天啓者になった人は、その時点で知る
 *   （その時点の盤面で判定し、g.oracleSeen に固定する）。クライアント本人の
 *   酔い覚め文には天啓を入れず、エージェントへだけバナーで届ける。
 *   CPUの保持者も酔い覚め時点で天啓を固定し、結果開示できるようにする。
 * ・シナジー: 天啓者が出る闇鍋には、単独勝利リストの役職が1人以上必ず出現する
 *   （墓地・現世は問わない。roles.js の SYNERGY_COUNT_RULES）。
 * ・変化候補（作者指定 2026-12-13）: 光の使徒○（groups の transform:light_apostle）／
 *   模倣○・ペルソナ○・クローン○（村人陣営なので構造的に候補）／
 *   シャッフラー×（shuffler.js の BLOCKED）・ラッキーブロック×（lucky_block.js の NAMED_EXCLUDED）／
 *   銀・闇・コスプレ×（村人陣営の構造）。
 * ・実績: 作者指定が無いので追加しない。
 * 状態: g.oracleSeen = { 保持者ID: 陣営名 | null }（null = 現世にいない。ホスト引き継ぎキーに登録）
 */
(function (ONW) {
  const ID = "oracle";
  /** 単独勝利リスト（作者確定 2026-12-13。17役職） */
  const SOLO_ROLES = ["prankster", "wagerer", "shuffler", "watcher", "detective", "predictor", "demon_duke", "bounty_hunter", "balancer", "tanner", "love_tanner", "executioner", "thread_spinner", "god", "lawyer", "yokai_tanuki", "fox"];
  /** 陣営名で知らせる役職（妖狐陣営・恋人陣営） */
  const FACTION_OF = { fox: "妖狐陣営", fanatic: "妖狐陣営", kogitsune: "妖狐陣営", black_fox: "妖狐陣営", blasphemer: "妖狐陣営", pure_lover: "恋人陣営", evil_woman: "恋人陣営" };
  const rn = (r) => (ONW.ROLE_INFO[r] || {}).name || "?";
  /** 役職 → 知らせる陣営名（単独リストは役職名、陣営ものは陣営名。それ以外は null） */
  const factionOf = (r) => FACTION_OF[r] || (SOLO_ROLES.includes(r) ? rn(r) : null);
  /** 知らせうる陣営名の一覧（COの選択肢・偽の天啓用） */
  const NAMES = [...SOLO_ROLES.filter((r) => r !== "fox").map(rn), "妖狐陣営", "恋人陣営"];

  const hasCard = (g, id, r) => (ONW.chemical ? ONW.chemical.hasRole(g, id, r) : (g.currentRoles || {})[id] === r);
  const cardsOf = (g, id) => (ONW.chemical ? ONW.chemical.rolesOf(g, id, false) : [(g.currentRoles || {})[id]]);
  const isHolder = (g, id) => !!g && !!id && (ONW.chemical ? ONW.chemical.hasEff(g, id, ID) : (ONW.mimic ? ONW.mimic.eff(g, id) : (g.currentRoles || {})[id]) === ID);
  const sealed = (g, id) => !!(ONW.seal && ONW.seal.is(g, id));
  /** いま知ることができる保持者（実効役職が天啓者で、酔っておらず、封印されておらず、ハッキングされていない人） */
  const holders = (g) => (g.players || []).filter((p) => isHolder(g, p.id) && !ONW.hiddenDrunk(g, p.id) && !sealed(g, p.id) && !((g.hackRole || {})[p.id])).map((p) => p.id);

  /** 現世にいる単独勝利の可能性がある第三陣営の陣営名（重複なし。墓地は数えない） */
  function presentNames(g) {
    const out = [];
    (g.players || []).forEach((p) => cardsOf(g, p.id).forEach((r) => { const n = factionOf(r); if (n && !out.includes(n)) out.push(n); }));
    return out;
  }
  /** 保持者の天啓を決める（決まっていればそのまま。複数いればランダムで1つ、いなければ null） */
  function decide(g, id) {
    const seen = g.oracleSeen || (g.oracleSeen = {});
    if (id in seen) return seen[id];
    const names = presentNames(g);
    seen[id] = names.length ? names[Math.floor(Math.random() * names.length)] : null;
    return seen[id];
  }
  const textOf = (name) => (name ? `現世に${name}がいるようです。` : "現世に単独勝利の可能性がある第三陣営はいないようです。");

  /** ハッキングで天啓者と思い込んでいる人への偽の天啓（1回だけ決めて g.hackPub に保存。再入室でも同じ） */
  function fakeName(g, id, mode) {
    const pub = (g.hackPub = g.hackPub || {}), key = "oracleFake:" + id;
    if (!(key in pub)) {
      if (mode !== "settle") return undefined;
      pub[key] = Math.random() < 0.2 ? null : NAMES[Math.floor(Math.random() * NAMES.length)];
    }
    return pub[key];
  }

  /** 結果発表の「役職情報」の行（天啓を知った保持者だけ。「していました」形） */
  function lines(g, nm) {
    const seen = g.oracleSeen || {};
    return Object.keys(seen).filter((id) => (g.players || []).some((p) => p.id === id)).map((id) =>
      seen[id] ? `天啓者 ${nm(id)} は現世に${seen[id]}がいることを知っていました。` : `天啓者 ${nm(id)} は現世に単独勝利の可能性がある第三陣営がいないことを知っていました。`);
  }

  /** 本物の保持者CPUの発言: 天啓者CO → 知った陣営名を開示する */
  function cpuClaim(k, g, p, r, i, c) {
    if (g.smokeOn) return false;   // 煙幕中は天啓が出ないので、CPUも知った陣営名を開示しない（2026-12-21作者確認）
    if (!(p.id in (g.oracleSeen || {}))) return false;   // 待機時間に保持者でなかった（封印・酔い等で情報が無い）: COだけの通常扱いに任せる
    const name = g.oracleSeen[p.id];
    c.co = ID;
    c.result = { short: name || "単独第三なし", text: textOf(name), claim: { kind: ID, name } };
  }
  /** CPUの騙り: ランダムな陣営名（たまに「いない」）を開示する */
  function lieClaim() {
    const name = Math.random() < 0.2 ? null : NAMES[Math.floor(Math.random() * NAMES.length)];
    return { co: ID, result: { short: name || "単独第三なし", text: textOf(name), claim: { kind: ID, name } } };
  }

  ONW.oracle = { ID, SOLO_ROLES, FACTION_OF, NAMES, factionOf, presentNames, decide, textOf, holders, isHolder, lines };

  ONW.defineRole(ID, {
    info: { sealTarget: true, deck: 192, name: "天啓者", team: ONW.TEAM.VILLAGE, wakeOrder: null, sort: 75,
      desc: "待機時間に、現世にいる単独勝利の可能性がある第三陣営を1つ知ります。" },
    groups: { "transform:light_apostle": 192 },   // 光の使徒の変化先（村人系）。並びは ROLE_ORDER で決まる（番号は所属を表すだけ）
    uiNight: {
      idle(X) {
        if (X.logs) return null;
        return `<p class="night-step__hint">あなたに夜の行動はありません。<br>待機時間に、現世にいる単独勝利の可能性がある第三陣営を1つ知ります。</p>`;
      },
    },
    /** 待機時間のはじめ: 保持者ごとに天啓を決めきる（待機時間開始時点の盤面で判定） */
    settlePre: { order: 51, run(c) { holders(c.g).forEach((id) => decide(c.g, id)); } },
    /** 待機時間の知らせ: 本人（クライアント分はエージェント）だけにバナー＋情報確認で届く */
    settleMsg: { order: 32, run(c, p, mode) {
      const g = c.g, out = { logs: [] };
      if (!p || !p.id || p.isCpu) return out;
      if (ONW.hack && ONW.hack.isFakeUi(g, p.id)) {   // 銀狼にハッキングされた人: 本物の情報は出ず、天啓者と思い込んでいれば偽の天啓（その人にだけ）
        if ((g.hackRole || {})[p.id] !== ID || sealed(g, p.id)) return out;
        const name = fakeName(g, p.id, mode);
        if (name === undefined) return out;
        out.logs.push(textOf(name));
        out.oracle = [textOf(name)];
        return out;
      }
      const client = ONW.proxyAgent && ONW.proxyAgent.active(g, p.id) ? ONW.proxyAgent.clientOf(g, p.id) : null;
      for (const holder of [p.id, client].filter(Boolean)) {
        if (!isHolder(g, holder) || ONW.hiddenDrunk(g, holder) || sealed(g, holder)) continue;
        if (ONW.roleNoticeSeat(g, holder, ID) !== p.id) continue;   // 知らないうちに天啓者になった本人には出さない
        if (mode === "resync" && !(holder in (g.oracleSeen || {}))) continue;   // 再入室では、すでに伝えた分だけ同じ内容を返す
        const name = decide(g, holder);
        out.logs.push(textOf(name));
        out.oracle = [textOf(name)];
        return out;
      }
      return out;
    } },
    /** 待機時間の演出: 本人の画面でだけ、パン屋のようなバナーで天啓が出る */
    stageSettle: {
      field: "settleOracle", shown: "settleOracleShown",
      run: { order: 32, run(lines2, SK) {
        if (lines2 && lines2.length && ONW.stage && ONW.stage.observe && !(ONW.smoke && ONW.smoke.hiding(ONW.game))) SK.later(() => ONW.stage.observe(lines2, { title: "✨ 天啓" }), 600);   // 煙幕中は天啓バナーを出さない
      } },
    },
    /** 墓荒らし・ドッペルゲンガー・コスプレイヤー経由で手にしたとき: その場で天啓を知る */
    got(c, p) { if (!sealed(c.g, p.id)) c.hold(p.id, textOf(decide(c.g, p.id))); },
    /** 酔い覚めの情報: 酔っ払いだった天啓者も、覚めた時点で天啓を知る（バナーは soberReveal が出す）。
     *  クライアント分はエージェントへだけ届けるので、クライアント本人の文には入れない */
    soberLines(c, id) {
      const g = c.g;
      if (sealed(g, id)) return [];
      const agent = ONW.proxyAgent && ONW.proxyAgent.agentOf ? ONW.proxyAgent.agentOf(g, id) : null;
      if (agent && ONW.proxyAgent.active(g, agent)) return [];
      return [textOf(decide(g, id))];
    },
    /** 酔いが覚めた瞬間: 待機時間に出せなかった天啓をバナーで届ける（文は soberLines が情報確認に残す）。
     *  本人とエージェントが同時に覚めた場合・ケミカルの2枚目経由でも、保持者ごとに1回だけ。
     *  届け先がCPUでも天啓自体は固定する（CPUが結果開示できるように）。
     *  エージェントがまだ酔っている等で届け先が無い間は済みにせず、届けられるようになった時点で出す */
    soberReveal: { order: 32, run(c, ids) {
      const g = c.g, targets = new Set();
      (ids || []).forEach((id) => {   // 酔いが覚めた本人分＋、エージェントが覚めたときのクライアント分
        targets.add(id);
        const client = ONW.proxyAgent && ONW.proxyAgent.active(g, id) ? ONW.proxyAgent.clientOf(g, id) : null;
        if (client) targets.add(client);
      });
      targets.forEach((holder) => {
        if (!isHolder(g, holder) || sealed(g, holder)) return;
        if (ONW.hack && ONW.hack.isFakeUi(g, holder)) return;
        if ((g.oracleAnnounced || {})[holder]) return;
        const seat = ONW.roleNoticeSeat(g, holder, ID);
        if (!seat) return;
        const p = (g.players || []).find((q) => q.id === seat);
        if (!p) return;
        (g.oracleAnnounced = g.oracleAnnounced || {})[holder] = seat;
        const text = textOf(decide(g, holder));
        if (!p.isCpu) c.send(seat, { t: "oraclenews", text });
      });
    } },
    /** 昼に役職が動いて天啓者になった人: その場で天啓を知る（知らないうちになった人には出さない） */
    dayShift(c, before) {
      const g = c.g;
      g.players.forEach((p) => {
        if (ONW.mimic.beforeEff(before, p.id) === ONW.mimic.eff(g, p.id) || !isHolder(g, p.id)) return;
        if (c.isDead(p.id) || ONW.hiddenDrunk(g, p.id) || sealed(g, p.id) || (ONW.hack && ONW.hack.isFakeUi(g, p.id))) return;
        const seat = ONW.roleNoticeSeat(g, p.id, ID);
        if (!seat) return;
        const text = textOf(decide(g, p.id));
        c.hold(seat, text);
        if (g.soberLines && g.soberLines[seat]) g.soberLines[seat].push(text);
        const sp = g.players.find((q) => q.id === seat);
        if (sp && !sp.isCpu) c.send(seat, { t: "oraclenews", text });
      });
    },
    /** 待機時間: CPUの天啓者も天啓を覚える */
    settlePost: { order: 32, run(c) { holders(c.g).forEach((id) => { if (ONW.roleNoticeSeat(c.g, id, ID) === id) decide(c.g, id); }); } },
    // 結果開示(COボタン)の流れ: 知った陣営名（または「いない」）を選ぶ（co.js の oracle フォーム）
    coResult: { kind: ID },
    cpuClaim,
    cpuLie: { role: ID, weight: 20, order: 75, claim: lieClaim },
  });
})(window.ONW = window.ONW || {});
