/** 占い師: プレイヤー1人か、墓地カード(設定枚数まで)を見る */
(function (ONW) {

  /** 実績用: 占い結果の記録（マイクラ版 game.seerData 相当）。占い師・狂った占い師・偽占い師が共用し、role に使った役職を残す。
   *  rec: { mode: "player"|"grave", targetId, seen, actualSeen, graves: [{idx, seen, actualSeen}] }
   *  actualSeen = 本物の占い師が見たはずの結果（偽占い師の「結果が一致したか」の判定用。占い師・狂った占い師では seen と同じ） */
  function noteSeer(g, actorId, roleUsed, rec) { (g.seerData = g.seerData || {})[actorId] = Object.assign({ role: roleUsed }, rec); }
  ONW.seerNote = noteSeer;
  /** 占い結果: 初期役職が基準だが、冒涜者に狐憑きにされた相手は妖狐と出る（処理順が鍵師→冒涜者→占いのため。呪殺は狐憑きとして既存経路） */
  const seenOf = (g, t) => (ONW.blasphemer && ONW.blasphemer.marked(g, t) ? "fox" : ONW.mimic.seerSeen(g, g.initialRoles[t], t));
  ONW.seerSeenOf = seenOf;

  /** 実績（マイクラ版 stats.js の占い系判定。狂った占い師は like でこの定義を継承するので、両方の分をここで判定する） */
  function achievements(g, id, won) {
    const out = [], ini = (g.initialRoles || {})[id], fin = (g.currentRoles || {})[id];
    const data = (g.seerData || {})[id];
    const actualOf = (pid) => (g.currentRoles || {})[pid] ?? (g.initialRoles || {})[pid];
    const teamKey = (r) => { const t = r && ONW.ROLE_INFO[r] && ONW.ROLE_INFO[r].team; return t === ONW.TEAM.WOLF ? "wolf" : t === ONW.TEAM.THIRD ? "third" : "village"; };
    if ((ini === "seer" || fin === "seer") && data && data.role === "seer") {
      if (data.targetId) out.push("seer_player_inspect");   // 初めての人物占い
      if (data.mode === "grave") out.push("seer_center_inspect");   // 墓地を覗く者
      const wolfShown = data.targetId ? (ONW.WOLF_KIND || []).includes(actualOf(data.targetId)) : (data.graves || []).some((x) => (ONW.WOLF_KIND || []).includes((g.center || [])[x.idx]));
      if (wolfShown) out.push("seer_find_wolf");   // 狼の影を見た（占った相手/墓地の実際の役職が人狼系）
      if (data.targetId && actualOf(data.targetId) === "fox" && (g.foxCursed || []).includes(data.targetId)) out.push("seer_curse_fox");
      if (data.targetId && actualOf(data.targetId) === "wolf_marked") out.push("seer_inspect_wolf_marked");
      if (data.targetId && actualOf(data.targetId) === "fox_marked") out.push("seer_inspect_fox_marked");
      const seerTargets = new Set(Object.values(g.seerData || {}).filter((d) => d && d.role === "seer" && d.targetId).map((d) => d.targetId));
      if (Object.values(g.seerData || {}).some((d) => d && d.role === "mad_seer" && d.targetId && seerTargets.has(d.targetId))) out.push("seer_mad_seer_same_target");
    }
    if (fin === "mad_seer" && data && data.role === "mad_seer" && data.targetId) {   // 狂った占い師の実績は最終役職が狂った占い師のときだけ（マイクラ版準拠）
      out.push("mad_seer_inspect_" + teamKey(actualOf(data.targetId)));
      if (actualOf(data.targetId) === "fox" && (g.foxCursed || []).includes(data.targetId)) out.push("mad_seer_curse_fox");
      if (actualOf(data.targetId) === "fox_marked" && (g.foxCursed || []).includes(data.targetId)) out.push("mad_seer_curse_fox_marked");
      if (actualOf(data.targetId) === "wolf_marked") out.push("mad_seer_inspect_wolf_marked");
    }
    return out;
  }

  // ---- CPUの夜の行動(もとは cpu.js の runNight にあったもの。中身は変更なし) ----
  function run(n, p, label, cur, rid) {
    const g = n.g;   // 占い結果は使うタイミングによらず初期役職で固定（マイクラ版 roleForPlayerSeerResult は夜・朝の連鎖・酔い覚めの全経路で常に initialRoles / initialCenterRole。2026-11-29 作者報告「占い結果が最終役職になってた」で修正。cur 引数は呼び出し側の互換のため残す）
    const rolesNow = g.initialRoles, graveNow = g.center0;
    const i = n.infoOf(p.id), f = n.forced(p);
    const lim = ONW.seerGraveMax(g, rid);   // 設定された「占える墓地の枚数」（rid: 使う役職。占い師・狂った占い師は別の設定）
    const fg = (f.graves || []).filter((k) => k >= 0 && k < g.center.length).slice(0, lim);
    const fp = n.validPlayer(p, f.player) ? f.player : null;
    i.grave = [];
    if (fg.length || (!fp && lim > 0 && g.center.length >= lim && Math.random() < 0.4)) {
      i.mode = "grave";
      const idxs = fg.slice(0, lim);
      ONW.utils.shuffle([...g.center.keys()].filter((k) => !idxs.includes(k))).forEach((k) => { if (idxs.length < lim) idxs.push(k); });
      idxs.slice(0, lim).forEach((k) => i.grave.push({ idx: k, role: ONW.mimic.seerSeen(g, graveNow[k], "g:" + k) }));   // 墓地の白狼も村人と出る（墓地の蜃気狼はランダム。1枚につき1回だけ引く）
      i.grave.forEach((x) => { g.nightLogsAll.push(`${label} ${p.name} は 墓地${x.idx + 1} を確認し、${n.rn(x.role)} でした。`); n.hold(p.id, `墓地${x.idx + 1}枚目は「${n.rn(x.role)}」でした。`); });
      n.ob(p.id, [], i.grave.map((x) => x.idx));
      noteSeer(g, p.id, rid, { mode: "grave", graves: i.grave.map((x) => ({ idx: x.idx, seen: x.role, actualSeen: x.role })) });
    } else {
      const t = fp ? g.players.find((q) => q.id === fp) : n.pick(g.players.filter((q) => q.id !== p.id));
      const seen = seenOf(g, t.id);   // 蜃気狼はランダムなので、1回の占いで1回だけ引く（ログ・本人の文・CPUの記憶を同じ結果にそろえる）
      i.mode = "player"; i.target = t.id; i.known[t.id] = seen;
      if (ONW.foxInspect) ONW.foxInspect(g, t.id);   // 妖狐: 占われた席を記録（呪殺の判定は最終盤面で）
      g.nightLogsAll.push(`${label} ${p.name} は ${t.name} を占い、${n.rn(seen)} でした。`);
      n.hold(p.id, `${t.name} の役職は「${n.rn(seen)}」でした。`);
      n.ob(p.id, [t.id]);
      noteSeer(g, p.id, rid, { mode: "player", targetId: t.id, seen, actualSeen: seen });
    }
    n.nn(rid);
  }

  // ---- CPUの発言(もとは cpu.js。中身は変更なし) ----
  /** 騙り占い: 偽の占い結果を言う(本家 chooseFakeSeerTarget / chooseFakeSeerResult) */
  function lieClaim(k, g, p, others, selfRole, co) {
    const { rn, fakeSeerTarget, fakeSeerResult, bareCo } = k;
    const t = fakeSeerTarget(g, p);
    if (!t) return { co: bareCo(g, co), result: null };
    const role = fakeSeerResult(g, p, t, selfRole);
    return { co, result: { short: `${t.name} → ${rn(role)}`, text: `${t.name} を占って ${rn(role)} でした。`, claim: { kind: "seer", target: t.id, role } } };
  }
  /** 本物の占い師の発言: 占った結果(人 or 墓地)を開示する */
  function cpuClaim(k, g, p, r, i, c) {
    const { rn, nameOf } = k;
    c.co = "seer";
    if (i.mode === "player") c.result = { short: `${nameOf(g, i.target)} → ${rn(i.known[i.target])}`, text: `${nameOf(g, i.target)} を占って ${rn(i.known[i.target])} でした。`, claim: { kind: "seer", target: i.target, role: i.known[i.target] } };
    else c.result = { short: i.grave.map((x) => `墓地${x.idx + 1} → ${rn(x.role)}`).join("、"), text: i.grave.map((x) => `墓地${x.idx + 1} を見て ${rn(x.role)}`).join("、") + " でした。", claim: { kind: "seer-grave" } };
  }

  ONW.defineRole("seer", {
    achievements,   // 実績（占い師・狂った占い師の分を判定。偽占い師は自分の定義で上書きする）
    // 夜の画面(ui.js の renderOnlineNight / chainBlock が引く): 夜に選ぶときの説明文(action)と、朝/昼の連鎖で「確定」できる条件(chainReady)・「押して」の文言(chainHow)
    uiNight: {
      action(X) {
        const { later, nowSel, gmax } = X;
        return `<p class="night-step__hint">上のテーブルから、${gmax > 0 ? `<strong>プレイヤー1人</strong>か<strong>墓地のカード（${gmax}枚まで）</strong>` : "<strong>プレイヤー1人</strong>"}を押してください。${gmax > 0 ? "<br>プレイヤーと墓地を同時に占うことはできません。" : ""}${later}</p>${nowSel("、")}`;
      },
      chainReady: (np, ng) => np === 1 || ng >= 1,
      chainHow: (gmax) => `${gmax > 0 ? `<strong>プレイヤー1人</strong>か<strong>墓地のカード（${gmax}枚まで）</strong>` : "<strong>プレイヤー1人</strong>"}を押して`,
    },
    // 結果開示(COボタン)の流れ(co.js が kind で引く): 占い先を選ぶ → 結果役職を選ぶ(墓地も選べる)。狂った占い師も like で同じ
    coResult: {
      kind: "seer", targetLabel: "占い先", graves: true,
      pickRole(role, who, s, K) {
        if (role === "hide") return [`${who} を占いました。結果は伏せます。`, null, null, "disclose", `${who} → 伏せ`];
        return [`${who} を占って ${K.rn(role)} でした。`, { kind: "seer", target: s.target, role }, null, "disclose", `${who} → ${K.rn(role)}`];
      },
    },
    // 夜(と朝の連鎖)にカードを押して行動する: 墓地も選べる(設定枚数まで)。プレイヤーを選ぶと墓地の選択は外れる(狂った占い師も同じ)
    stagePick: { graves: true, exclusive: true, graveMax: (g, role) => ONW.seerGraveMax(g, role) },
    cpuLie: { role: "seer", weight: 40, order: 1, claim: lieClaim },   // 騙りで名乗る確率の重み(order 順に抽選)と、騙りの結果開示
    cpuClaim,   // CPUの昼の発言(CO・結果開示)
    /** 墓荒らし・ドッペルゲンガーで占い師を手にしたCPUが、続けて言う結果: 朝のうちに占った相手（人 or 墓地） */
    cpuChainResult(k, g, p, i) {
      const c = {}; if (!(i.mode === "player" ? i.target && i.known && i.known[i.target] : i.mode === "grave" && i.grave && i.grave.length)) return null;
      cpuClaim(k, g, p, "seer", i, c); return c.result || null;
    },
    cpuNight: { order: 25, stage: "seer", chain: true, run },   // 鍵師(23)・冒涜者(24)のあと（冒涜者が狐憑きにした相手は占い結果が妖狐になる。作者確認 2026-12-12）   // CPUの夜の行動(order が小さいほど先 / chain: 墓荒らし・ドッペル・酔い覚めの後に朝のうちに使える)
    info: { observe: "player", sealTarget: true, deck: 8, count: 1, name: "占い師", team: ONW.TEAM.VILLAGE, wakeOrder: 40, sort: 23,
      desc: "プレイヤー1人を見るか、墓地カードを確認できます。" },
    groups: { "transform:light_apostle": 2 },
    night: {
      kind: "seer", order: 25,   // 鍵師(23)・冒涜者(24)のあと
      complete: (np, ng) => np === 1 || ng >= 1,
      normalize(c, players, graves, sel, id, role) {   // プレイヤー1人 か 墓地(設定枚数まで)。同時には選べない（role: 使っている役職。占い師・偽・狂で枚数が別）
        if (graves.length) { players = []; graves = graves.slice(0, ONW.seerGraveMax(c.g, role)); if (!graves.length) players = []; }
        else players = players.slice(0, 1);
        return { players, graves };
      },
      // 初期役職・配役直後の墓地を見る。順序の影響を受けない（占い師・狂った占い師の共通処理）
      resolve(c, p) {
        const g = c.g, rn = c.rn, hold = c.hold, nameOf = c.nameOf, rev = c.rev;
        const sel = c.selOf(p), label = rn(c.eff(p));
        if (sel.players.length === 1) {
          const t = sel.players[0], r = seenOf(g, t);   // 蜃気狼はランダム（1回だけ引く）。冒涜者に狐憑きにされた相手は妖狐
          if (ONW.foxInspect) ONW.foxInspect(g, t);   // 妖狐: 占われた席を記録
          g.nightLogsAll.push(`${label} ${p.name} は ${nameOf(t)} を占い、${rn(r)} でした。`);
          hold(p.id, `${nameOf(t)} の役職は「${rn(r)}」でした。`);
          noteSeer(g, p.id, c.eff(p), { mode: "player", targetId: t, seen: r, actualSeen: r });
          rev[p.id] = { kind: "peek", items: [{ k: `p:${t}`, role: r }] };
          ONW.observeNote(g, p.id, [t], null, c.eff(p));
          ONW.newsNote(g, c.eff(p));
        } else if (sel.graves.length) {
          const items = sel.graves.slice().sort((x, y) => x - y).map((i) => ({ k: `g:${i}`, role: ONW.mimic.seerSeen(g, g.center0[i], "g:" + i) }));   // 墓地の白狼も村人と出る
          items.forEach((it) => { const i = +it.k.slice(2); g.nightLogsAll.push(`${label} ${p.name} は 墓地${i + 1} を確認し、${rn(it.role)} でした。`); hold(p.id, `墓地${i + 1}枚目は「${rn(it.role)}」でした。`); });
          noteSeer(g, p.id, c.eff(p), { mode: "grave", graves: items.map((it) => ({ idx: +it.k.slice(2), seen: it.role, actualSeen: it.role })) });
          rev[p.id] = { kind: "peek", items };
          ONW.observeNote(g, p.id, [], items.map((it) => +it.k.slice(2)), c.eff(p));
          ONW.newsNote(g, c.eff(p));
        }
      },
    },
    // 朝(墓荒らし・ドッペルで手にした後)・昼(酔い覚め後)に使う占い
    morning: {
      run(c) {
        const g = c.g, rn = c.rn, nameOf = c.nameOf, me = c.me, label = c.label, players = c.players;
        let graves = c.graves, lines = null, reveal = null;
        if (graves.length) {
          graves = graves.slice(0, ONW.seerGraveMax(g, c.ar)).sort((x, y) => x - y);
          const seenG = graves.map((i) => ({ i, role: ONW.mimic.seerSeen(g, g.center0[i], "g:" + i) }));   // 墓地の白狼も村人と出る（墓地の蜃気狼はランダム。1枚につき1回だけ引く）。見るのは初期の墓地（center0。マイクラ版 initialCenterRole）
          lines = seenG.map((x) => `墓地${x.i + 1}枚目は「${rn(x.role)}」でした。`);
          seenG.forEach((x) => g.nightLogsAll.push(`${label} ${me.name} は 墓地${x.i + 1} を確認し、${rn(x.role)} でした。`));
          noteSeer(g, me.id, c.ar, { mode: "grave", graves: seenG.map((x) => ({ idx: x.i, seen: x.role, actualSeen: x.role })) });
          reveal = { kind: "peek", items: seenG.map((x) => ({ k: `g:${x.i}`, role: x.role })) };
        } else if (players.length) {
          const t = players[0], r = seenOf(g, t);   // 朝・昼の連鎖でも初期役職を見る（冒涜者に狐憑きにされた相手は妖狐）
          if (ONW.foxInspect) ONW.foxInspect(g, t);   // 妖狐: 占われた席を記録（朝・昼のうちの占い）
          lines = [`${nameOf(t)} の役職は「${rn(r)}」でした。`];
          g.nightLogsAll.push(`${label} ${me.name} は ${nameOf(t)} を占い、${rn(r)} でした。`);
          noteSeer(g, me.id, c.ar, { mode: "player", targetId: t, seen: r, actualSeen: r });
          reveal = { kind: "peek", items: [{ k: `p:${t}`, role: r }] };
        }
        return lines ? { lines, reveal, nextChain: null } : null;
      },
    },
  });
})(window.ONW);
