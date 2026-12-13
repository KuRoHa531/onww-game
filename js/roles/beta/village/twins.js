/** 双子（ベータ役職・村人陣営）: 必ず2人1組で存在し、お互いが分かる。現世/墓地は一緒。片方が死亡すると後追いし、片方が別の役職に上書きされると相方も同じ役職になる。コピーされると三つ子・四つ子のように増える（人数で役職ID自体が変わる。模倣・クローン等の実効保持者はカードが変わらないので (+三つ子) 表記側で扱う）。
 *  グループは g.twinGroup に永続記録し、役職が動く主要経路の末尾から ONW.twins.sync(g) を呼んで連動させる（上書きされたメンバーは双子でなくなるため、実効役職からの毎回導出では連動先を失う）。 */
(function (ONW) {
  const NAMES = { 2: "双子", 3: "三つ子", 4: "四つ子", 5: "五つ子", 6: "六つ子", 7: "七つ子", 8: "八つ子", 9: "九つ子", 10: "十つ子", 11: "十一つ子", 12: "十二つ子" };
  const IDS = { 2: "twins", 3: "twins3", 4: "twins4", 5: "twins5", 6: "twins6", 7: "twins7", 8: "twins8", 9: "twins9", 10: "twins10", 11: "twins11", 12: "twins12" };
  const FAMILY = new Set(Object.values(IDS));
  const DESC = "必ず2人1組で存在し、お互いが分かります。\n現世にいるときは2人とも現世、墓地にいるときは2人とも墓地にいます。\n片方が死亡すると、もう片方も後追いします。\n片方が別の役職に上書きされると、もう片方も同じ役職に変化します。\n墓荒らしとパッチでは盗めません。\nコピーされると三つ子・四つ子のように増え、全員お互いが分かります。\n片方が酔っ払うともう片方も酔っ払います。\n片方が恋人になると、もう片方も同じ恋人になります。";
  const T = {};
  ONW.twins = T;
  T.FAMILY = FAMILY;
  T.isFamily = (r) => FAMILY.has(r);
  T.nameFor = (n) => NAMES[Math.max(2, Math.min(12, n || 2))];
  T.idForCount = (n) => IDS[Math.max(2, Math.min(12, n || 2))];
  const nm = (g, id) => ((g.players || []).find((q) => q.id === id) || {}).name || "?";
  T.nm = nm;

  /** 実効双子保持者（現世）: 双子系カード / 双子を模倣した模倣の人狼 / 双子と思い込んだクローン / ケミカル2枚目が双子。ペルソナ仮面は演じているだけなので含めない */
  function holders(g) {
    if (!g || !g.players || !g.currentRoles) return [];
    return g.players.filter((p) => {
      const eff = ONW.chemical ? ONW.chemical.effRoles(g, p.id) : [ONW.mimic ? ONW.mimic.eff(g, p.id) : g.currentRoles[p.id]];
      return eff.some((r) => FAMILY.has(r));
    }).map((p) => p.id);
  }
  T.holders = holders;
  T.group = (g) => ((g && g.twinGroup) || []).slice();
  T.mates = (g, id) => T.group(g).filter((x) => x !== id);
  T.isMember = (g, id) => T.group(g).includes(id);
  /** 後追い対象（死亡した人の双子相方） */
  T.followersOf = (g, id) => (T.isMember(g, id) ? T.mates(g, id) : []);
  /** 墓地のそのカードを墓荒らし・パッチで盗めないか（双子本人・双子を模倣した模倣の人狼） */
  T.graveBlocked = (g, idx) => {
    const r = ((g && g.center) || [])[idx];
    if (FAMILY.has(r)) return true;
    return r === "mimic_wolf" && FAMILY.has(((g && g.mimicRole) || {})["g:" + idx]);
  };
  /** 結果履歴の (+三つ子) 札の名前（模倣・クローン等の実効保持者用。双子カード保持者には付けない） */
  T.tagName = (g, id) => {
    const n = T.group(g).length;
    return n >= 3 && T.isMember(g, id) ? T.nameFor(n) : null;
  };

  /** 双子カードの枚数に合わせて役職IDを改名する（2枚=双子、3枚=三つ子…）。initial=true は配役直後（初期役職自体を書き換え、履歴の段階を積まない）。
   *  countOverride は配役直後に模倣・クローン等を含めた人数で改名するとき（最初から三つ子として出す。作者仕様 2026-12-13） */
  function renameCards(g, initial, countOverride) {
    const seats = (g.players || []).filter((p) => FAMILY.has(g.currentRoles[p.id]));
    const graves = (g.center || []).map((r, i) => (FAMILY.has(r) ? i : -1)).filter((i) => i >= 0);
    const count = Math.max(seats.length + graves.length, countOverride || 0);
    if (!count) return;
    const target = T.idForCount(Math.max(2, count));
    seats.forEach((p) => {
      if (g.currentRoles[p.id] === target) return;
      g.currentRoles[p.id] = target;
      if (initial) { if (FAMILY.has(g.initialRoles[p.id])) g.initialRoles[p.id] = target; }
      else { (g.roleTrail = g.roleTrail || {}); (g.roleTrail[p.id] = g.roleTrail[p.id] || []).push(target); }
    });
    graves.forEach((i) => {
      g.center[i] = target;
      if (g.center0 && FAMILY.has(g.center0[i])) g.center0[i] = target;
    });
    // ケミカル2枚目の双子も同じ名前にそろえる
    if (g.chemicalOverlay) Object.keys(g.chemicalOverlay).forEach((id) => {
      const ov = g.chemicalOverlay[id];
      if (ov && FAMILY.has(ov.current) && ov.current !== target) {
        ov.current = target;
        if (initial) { if (FAMILY.has(ov.initial)) ov.initial = target; }
        else (ov.trail = ov.trail || []).push(target);
      }
    });
  }
  T.renameCards = renameCards;

  /** 相方を役職 X に上書きする（模倣先・思い込み・ケミカル2枚目も含め、双子の実効役職を全部 X にする） */
  function applyRole(g, id, X, source) {
    const ov = g.chemicalOverlay && g.chemicalOverlay[id];
    if (ov && FAMILY.has(ov.current)) { ov.current = X; (ov.trail = ov.trail || []).push(X); }
    if (g.currentRoles[id] === "mimic_wolf" && FAMILY.has((g.mimicRole || {})[id])) g.mimicRole[id] = X;
    else if (g.currentRoles[id] === "clone" && FAMILY.has((g.cloneThoughtRole || {})[id])) g.cloneThoughtRole[id] = X;
    else if (FAMILY.has(g.currentRoles[id])) {
      g.currentRoles[id] = X;
      (g.roleTrail = g.roleTrail || {}); (g.roleTrail[id] = g.roleTrail[id] || []).push(X);
      // シャッフラーで上書きされた場合は相方にも同じ印を付ける（同じ上書きを受けた扱い）
      if (source && g.shufflerMarks && ONW.cardAt) {
        const srcMarks = g.shufflerMarks[ONW.cardAt(g, source)];
        if (srcMarks && (!Array.isArray(srcMarks) || srcMarks.length)) {
          const card = ONW.cardAt(g, id);
          const list = (g.shufflerMarks[card] = (Array.isArray(g.shufflerMarks[card]) ? g.shufflerMarks[card] : g.shufflerMarks[card] ? [g.shufflerMarks[card]] : []));
          (Array.isArray(srcMarks) ? srcMarks : [srcMarks]).forEach((e) => { if (e && typeof e === "object") list.push({ ...e, to: id }); });
          (g.shufflerStamp = g.shufflerStamp || {})[id + "|" + (g.roleTrail[id].length - 1)] = true;
        }
      }
    }
    if (ONW.chemical) ONW.chemical.normalize(g, id);
  }

  /** 酔い・記憶喪失・ケミカルの同期（グループ全員に広げる） */
  function stateSync(g) {
    const G = T.group(g);
    if (G.length < 2) return;
    // 酔い: 片方が酔っていれば全員酔う（エージェントも酔う。作者仕様 2026-12-13）
    if (G.some((id) => (g.drunkOverlay || {})[id])) {
      g.drunkOverlay = g.drunkOverlay || {};
      G.forEach((id) => { g.drunkOverlay[id] = true; });
    }
    // 記憶喪失: 片方が記憶喪失なら全員（知っている2人は新しく作る）
    if (G.some((id) => (g.amnesiaOverlay || {})[id])) {
      g.amnesiaOverlay = g.amnesiaOverlay || {}; g.amnesiaInfo = g.amnesiaInfo || {};
      G.forEach((id) => {
        if (g.amnesiaOverlay[id]) return;
        g.amnesiaOverlay[id] = true;
        if (!g.amnesiaInfo[id]) {
          const others = ONW.utils.shuffle((g.players || []).filter((q) => q.id !== id)).slice(0, 2);
          g.amnesiaInfo[id] = others.map((q) => ({ id: q.id, role: (g.initialRoles || {})[q.id] }));
        }
      });
    }
    // ケミカル: 片方がケミカル（もう1枚が双子以外）なら、相方にも同じもう1枚を渡す（配役は増やさない。エージェントは1人までなので複製しない）
    if (g.chemicalOverlay) {
      const src = G.find((id) => {
        const ov = g.chemicalOverlay[id];
        if (!ov) return false;
        const other = FAMILY.has(g.currentRoles[id]) ? ov.current : g.currentRoles[id];
        return other && !FAMILY.has(other) && other !== "proxy_agent";
      });
      if (src) {
        const ov0 = g.chemicalOverlay[src];
        const other = FAMILY.has(g.currentRoles[src]) ? ov0.current : g.currentRoles[src];
        G.forEach((id) => {
          if (id === src || g.chemicalOverlay[id]) return;
          g.chemicalOverlay[id] = { initial: other, current: other, from: undefined, trail: [], bound: {}, state: {}, tieKey: null };
          if (ONW.chemical) ONW.chemical.normalize(g, id);
        });
      }
    }
  }
  T.stateSync = stateSync;

  /** 恋人の複製: 純愛者・悪女・キューピッド・配布時恋人の組で、片方が双子メンバーなら相方分の組も足す（pure_lover.allPairs から呼ばれる。元の組が存続している間は、双子関係が消えても追加組を保持する） */
  T.loverExtra = function (g, basePairs) {
    if (!g || !g.players) return [];
    const dealt = ONW.dealtPairs ? ONW.dealtPairs(g).filter(([a, b]) => !ONW.brokenDealt(g, a, b)) : [];
    const base = [...(basePairs || []), ...dealt];
    const sigOf = (pr) => pr.join(">");
    const baseSigs = new Set(base.map(sigOf));
    const stored = (g.twinLoverExtra = (g.twinLoverExtra || []).filter((e) => baseSigs.has(e.sig)));
    const G = T.group(g);
    if (G.length >= 2) {
      base.forEach((pr) => {
        const [a, b, o] = pr;
        [[a, b], [b, a]].forEach(([x, y]) => {
          if (!G.includes(x) || G.includes(y)) return;
          G.filter((m) => m !== x).forEach((m) => {
            const pair = o ? [m, y, o] : [m, y];
            if (pair[0] === pair[1]) return;
            if (!stored.some((e) => e.sig === sigOf(pr) && sigOf(e.pair) === sigOf(pair))) stored.push({ sig: sigOf(pr), pair });
          });
        });
      });
    }
    return stored.map((e) => e.pair.slice());
  };

  /** 反転の複製記録（reverser.assign から呼ばれる）: 双子片方が反転されたら相方分も記録し、reverser.pairs が展開する */
  T.reverserExtra = function (g, holder, target) {
    const G = T.group(g);
    if (G.length < 2 || !G.includes(target)) return;
    g.twinReverserExtra = g.twinReverserExtra || [];
    G.filter((m) => m !== target).forEach((m) => {
      if (!g.twinReverserExtra.some((e) => e.card === holder && e.target === m)) g.twinReverserExtra.push({ card: holder, target: m });
      // 結果履歴の (+反転N) 用の段階も相方分を積む
      const hist = (g.reverserHist = g.reverserHist || {});
      (hist[m] = hist[m] || []).push(((g.roleTrail || {})[m] || []).length);
    });
  };

  /** 中央同期: 役職が動く主要経路の末尾から呼ぶ。
   *  新規保持者だけ増えた＝コピー等で増えた / 離脱者だけ＝上書きされたので相方も同じ役職に / 両方＝入れ替わり（メンバーシップがカードについて移動） */
  T.sync = function (g, opts) {
    if (!g || !g.players || !g.currentRoles || g._twinSync) return;
    g._twinSync = true;
    try {
      const H = holders(g);
      let G = T.group(g);
      if (!G.length) {
        if (H.length) { g.twinGroup = H.slice(); renameCards(g, !!(opts && opts.initial)); stateSync(g); }
        return;
      }
      const N = H.filter((id) => !G.includes(id));
      const L = G.filter((id) => !H.includes(id));
      if (N.length && L.length) {
        // 入れ替わり: 離脱者の枠を新規保持者に置き換える（余った新規は増えた分、余った離脱は上書きとして扱う）
        const pairs = Math.min(N.length, L.length);
        for (let i = 0; i < pairs; i++) G[G.indexOf(L[i])] = N[i];
        const restN = N.slice(pairs), restL = L.slice(pairs);
        g.twinGroup = G.filter((id) => !restL.includes(id)).concat(restN);
        if (restL.length) overwrite(g, restL);
        else { renameCards(g); if (restN.length) queueNotice(g); stateSync(g); }
      } else if (N.length) {
        g.twinGroup = G.concat(N);
        renameCards(g);
        queueNotice(g);
        stateSync(g);
      } else if (L.length) {
        overwrite(g, L);
      } else {
        stateSync(g);
      }
    } finally { g.twinMax = Math.max(g.twinMax || 0, T.group(g).length); g._twinSync = false; }   // リザルト札 (+三つ子) 用に最大人数を残す
  };
  function overwrite(g, leavers) {
    const G = T.group(g).filter((id) => !leavers.includes(id));
    // 離脱者の新しい実効役職（複数離脱して食い違う場合は先頭を採用）
    let X = null;
    for (const id of leavers) {
      const eff = ONW.chemical ? ONW.chemical.effRoles(g, id) : [g.currentRoles[id]];
      X = eff.find((r) => r && !FAMILY.has(r)) || null;
      if (X) break;
    }
    if (X && X !== "proxy_agent") {
      G.forEach((id) => applyRole(g, id, X, leavers[0]));
      // 狂人系に上書きされた元双子は全員で昇格する（片方だけ (+人狼) にならない。作者仕様 2026-12-13）。
      // 関係は解散するので、昇格判定（vote.updatePromotion）用に元メンバーを記録しておく
      if ((ONW.MAD_KIND || []).includes(X)) g.twinMadGroup = [...new Set([...leavers, ...G])];
      g.twinGroup = [];
    } else if (X === "proxy_agent") {
      // エージェントは1人まで: 相方までエージェントにはしない（相方は双子のまま残る）
      g.twinGroup = G;
      renameCards(g);
      stateSync(g);
    } else {
      g.twinGroup = G;
    }
  }
  function queueNotice(g) {
    const n = T.group(g).length;
    g.twinPending = g.twinPending || {};
    T.group(g).forEach((id) => { if (((g.twinTold || {})[id] || 0) < n) g.twinPending[id] = n; });
  }
  /** 三つ子化などの知らせ文（まだ知らされていないメンバー分） */
  function noticeFor(g, id) {
    const n = (g.twinPending || {})[id];
    if (!n || !T.isMember(g, id) || ONW.hiddenDrunk(g, id) || (ONW.hack && ONW.hack.isFakeUi(g, id))) return null;   // ハッキング中は本物の相方を漏らさない
    const mates = T.mates(g, id).map((m) => nm(g, m)).join("、");
    return { n, text: `あなたは${T.nameFor(n)}になりました。相方は${mates}です。`, mates: T.mates(g, id) };
  }
  function markTold(g, id, n) {
    g.twinTold = g.twinTold || {}; g.twinTold[id] = Math.max(g.twinTold[id] || 0, n);
    if (g.twinPending) delete g.twinPending[id];
  }
  /** 恋人になった知らせ（双子由来の追加恋人分。純愛者等の通常通知とは別に、相方へ出す） */
  function loverNotices(g, id) {
    if (ONW.hiddenDrunk(g, id) || (ONW.hack && ONW.hack.isFakeUi(g, id))) return [];   // ハッキング中は本物の恋人関係を漏らさない
    const mates = ONW.loverMates ? ONW.loverMates(g, id) : [];
    const told = (g.twinLoverTold = g.twinLoverTold || {});
    const seen = told[id] || [];
    const fresh = mates.filter((m) => !seen.includes(m) && !T.isMember(g, m));
    // 配布時恋人・純愛者で直接選ばれた分は通常経路で知らされるので、双子相方経由で増えた分だけを出す
    const extra = fresh.filter((m) => (g.twinLoverExtra || []).some((e) => e.pair.includes(id) && e.pair.includes(m)));
    if (extra.length) told[id] = [...seen, ...extra];
    return extra.map((m) => ({ mate: m, text: `あなたは ${nm(g, m)} と恋人になりました。` }));
  }

  /** 双子カードを全部現世か全部墓地へ寄せる。decide=true は配布直後（模倣・クローン・ケミカル等の割り当て前）に
   *  寄せる側を確率比で決めて必ず寄せる。decide=false は開始時初期化用で、分かれている場合と、
   *  実効保持者（模倣・クローン・ケミカル2枚目）が現世にいてカードが墓地にある場合だけ寄せる。
   *  入れ替え相手の候補は、付随記録の少ない席・墓地を優先し、尽きたら条件を緩めてでも寄せる
   *  （以前は厳しい候補条件で尽きると分かれたままになっていた。作者報告 2026-12-13）。
   *  固定席・固定墓地の双子がある側へ寄せる。両側とも固定されている場合は固定を優先して寄せない。 */
  function gatherCards(g, opts) {
    const decide = !!(opts && opts.decide), early = !!(opts && opts.early);
    const famSeats = () => g.players.filter((p) => FAMILY.has(g.currentRoles[p.id]));
    const famGraves = () => (g.center || []).map((r, i) => (FAMILY.has(r) ? i : -1)).filter((i) => i >= 0);
    const total = famSeats().length + famGraves().length;
    if (total < 2) return;
    const H = holders(g);
    const cardHolders = famSeats().map((p) => p.id);
    const derived = H.filter((id) => !cardHolders.includes(id));
    const split = famSeats().length > 0 && famGraves().length > 0;
    if (!decide && !split && !(derived.length && famGraves().length)) return;
    const locked = (key) => !!(g.debugOn && g.dbg && g.dbg.roles && g.dbg.roles[key]);
    const lockedSeat = famSeats().some((p) => locked(p.id)), lockedGrave = famGraves().some((i) => locked("center:" + i));
    if (lockedSeat && lockedGrave) return;
    let toPlayers, forced = false;
    if (derived.length || lockedSeat) { toPlayers = true; forced = true; }
    else if (lockedGrave) { toPlayers = false; forced = true; }
    else {
      const L = g.players.length, Gc = (g.center || []).length, k = total;
      const comb = (n, r) => { if (r < 0 || r > n) return 0; let v = 1; for (let i = 0; i < r; i++) v = v * (n - i) / (i + 1); return v; };
      const pp = comb(L, k), pg = comb(Gc, k);
      toPlayers = pp + pg === 0 ? true : Math.random() < pp / (pp + pg);
    }
    const swapSeatGrave = (pid, gi) => {
      const cur = g.currentRoles[pid], ini = g.initialRoles[pid], graveRole = g.center[gi];
      g.currentRoles[pid] = graveRole; g.center[gi] = cur;
      g.initialRoles[pid] = !early && (g.center0 || [])[gi] != null ? g.center0[gi] : graveRole;
      if (!early && g.center0) g.center0[gi] = ini;
      g.transformFrom = g.transformFrom || {}; g.centerTransformFrom = g.centerTransformFrom || {};
      const tf = g.transformFrom[pid]; if (g.centerTransformFrom[gi] != null) g.transformFrom[pid] = g.centerTransformFrom[gi]; else delete g.transformFrom[pid];
      if (tf != null) g.centerTransformFrom[gi] = tf; else delete g.centerTransformFrom[gi];
      if (g.cards && g.cards.at) { const a = g.cards.at[pid]; g.cards.at[pid] = g.cards.at["G:" + gi]; g.cards.at["G:" + gi] = a; }
      // カードに付随する記録をカード側へ寄せる（従者・処刑人は墓地では未割り当て、現世ではその場で割り当てる）
      const others = g.players.map((p) => p.id).filter((x) => x !== pid);
      if (cur === "servant") { if (g.servantMasters) delete g.servantMasters[pid]; if (g.servantNotified) delete g.servantNotified[pid]; }
      if (graveRole === "servant" && others.length) {
        const forcedMaster = ONW.debug && ONW.debug.servantMaster ? ONW.debug.servantMaster(g, pid) : null;
        (g.servantMasters = g.servantMasters || {})[pid] = forcedMaster && others.includes(forcedMaster) ? forcedMaster : others[Math.floor(Math.random() * others.length)];
      }
      if (cur === "executioner" && g.execTargets) delete g.execTargets[pid];
      if (graveRole === "executioner" && others.length) {
        const forcedTarget = ONW.debug && ONW.debug.randTarget ? ONW.debug.randTarget(g, "exec", pid) : null;
        (g.execTargets = g.execTargets || {})[pid] = forcedTarget && others.includes(forcedTarget) ? forcedTarget : others[Math.floor(Math.random() * others.length)];
      }
      if (cur === "mimic_wolf" && (g.mimicRole || {})[pid]) { (g.mimicRole = g.mimicRole || {})["g:" + gi] = g.mimicRole[pid]; delete g.mimicRole[pid]; }
      if (graveRole === "mimic_wolf" && (g.mimicRole || {})["g:" + gi]) { (g.mimicRole = g.mimicRole || {})[pid] = g.mimicRole["g:" + gi]; delete g.mimicRole["g:" + gi]; }
      if (cur === "clone") { if (g.cloneThoughtRole) delete g.cloneThoughtRole[pid]; if (g.initialCloneThoughtRole) delete g.initialCloneThoughtRole[pid]; }
      if (graveRole === "clone" && !early && ONW.clone) ONW.clone.ensure(g, pid);
      if (cur === "persona" && g.personaMaskRole) delete g.personaMaskRole[pid];
      if (graveRole === "persona" && !early && ONW.persona) ONW.persona.ensure(g, pid);
      if (g.chemicalOverlay && g.chemicalOverlay[pid] && ONW.chemical) ONW.chemical.normalize(g, pid);
    };
    const villageFirstSeat = (x, y) => ((ONW.ROLE_INFO[g.currentRoles[y.id]] || {}).team === "village") - ((ONW.ROLE_INFO[g.currentRoles[x.id]] || {}).team === "village");
    const villageFirstGrave = (x, y) => ((ONW.ROLE_INFO[g.center[y]] || {}).team === "village") - ((ONW.ROLE_INFO[g.center[x]] || {}).team === "village");
    // 入れ替え相手の候補（厳しい順）。エージェントの席・墓地だけは最後まで使わない（クライアント関係が壊れるため。エージェントは1人まで）
    const seatTiers = [
      (p) => !FAMILY.has(g.currentRoles[p.id]) && !locked(p.id) && !H.includes(p.id)
        && !(g.chemicalOverlay && g.chemicalOverlay[p.id]) && g.currentRoles[p.id] !== "proxy_agent"
        && g.currentRoles[p.id] !== "servant" && g.currentRoles[p.id] !== "executioner"
        && !((g.mimicRole || {})[p.id]) && !((g.cloneThoughtRole || {})[p.id]) && !((g.personaMaskRole || {})[p.id]),
      (p) => !FAMILY.has(g.currentRoles[p.id]) && !locked(p.id) && !H.includes(p.id) && g.currentRoles[p.id] !== "proxy_agent",
      (p) => !FAMILY.has(g.currentRoles[p.id]) && !locked(p.id) && g.currentRoles[p.id] !== "proxy_agent",
    ];
    const graveTiers = [
      (i) => !FAMILY.has(g.center[i]) && !locked("center:" + i) && g.center[i] !== "proxy_agent"
        && g.center[i] !== "servant" && g.center[i] !== "executioner" && !((g.mimicRole || {})["g:" + i]),
      (i) => !FAMILY.has(g.center[i]) && !locked("center:" + i) && g.center[i] !== "proxy_agent",
    ];
    const attempt = (toP) => {
      if (toP) {
        famGraves().forEach((gi) => {
          for (const ok of seatTiers) {
            const cand = g.players.filter(ok).sort(villageFirstSeat)[0];
            if (cand) { swapSeatGrave(cand.id, gi); break; }
          }
        });
        return famGraves().length === 0;
      }
      famSeats().forEach((p) => {
        for (const ok of graveTiers) {
          const gi = (g.center || []).map((r, i) => i).filter(ok).sort(villageFirstGrave)[0];
          if (gi != null) { swapSeatGrave(p.id, gi); break; }
        }
      });
      return famSeats().length === 0;
    };
    if (!attempt(toPlayers) && !forced) attempt(!toPlayers);   // 選んだ側へ寄せ切れなければ反対側へ寄せる
    // 墓地の模倣の人狼: 双子が墓地にあるときは模倣先を双子に決めておく（墓荒らし・パッチで取れないように）
    if (famGraves().length) {
      (g.center || []).forEach((r, i) => {
        if (r === "mimic_wolf" && !((g.mimicRole || {})["g:" + i])) (g.mimicRole = g.mimicRole || {})["g:" + i] = "twins";
      });
    }
  }
  T.gatherCards = gatherCards;

  /** 配役直後の安全網: 双子がちょうど1枚だけなら、他カード1枚を双子に置き換えて必ずペアにする（変化で1枚だけ出た場合など）。
   *  ペアがそろったら、その場で現世/墓地へ寄せる（模倣・クローン・ケミカル等の割り当て前なので入れ替え相手が最も多い） */
  T.fixDeck = function (g) {
    if (!g || !g.players || !g.currentRoles) return;
    const seatFam = g.players.filter((p) => FAMILY.has(g.currentRoles[p.id]));
    const graveFam = (g.center || []).filter((r) => FAMILY.has(r));
    if (seatFam.length + graveFam.length !== 1) { gatherCards(g, { decide: true, early: true }); return; }
    const locked = (key) => !!(g.debugOn && g.dbg && g.dbg.roles && g.dbg.roles[key]);
    const okRole = (r) => r && !FAMILY.has(r) && r !== "servant" && r !== "executioner" && r !== "proxy_agent";
    const villageFirst = (a, b) => ((ONW.ROLE_INFO[b] || {}).team === "village") - ((ONW.ROLE_INFO[a] || {}).team === "village");
    // 墓地カードを優先して置き換える（現世の配役をなるべく動かさない）
    const graveCands = (g.center || []).map((r, i) => [r, i]).filter(([r, i]) => okRole(r) && !locked("center:" + i)).sort((x, y) => villageFirst(x[0], y[0]));
    let replaced = null;
    if (graveCands.length) {
      const [r, i] = graveCands[0];
      replaced = r; g.center[i] = "twins"; if (g.center0) g.center0[i] = "twins";
      if (g.centerTransformFrom) delete g.centerTransformFrom[i];
    } else {
      const seatCands = g.players.filter((p) => okRole(g.currentRoles[p.id]) && !locked(p.id) && !(g.chemicalOverlay && g.chemicalOverlay[p.id]))
        .sort((x, y) => villageFirst(g.currentRoles[x.id], g.currentRoles[y.id]));
      if (!seatCands.length) return;
      const p = seatCands[0];
      replaced = g.currentRoles[p.id];
      g.currentRoles[p.id] = "twins"; g.initialRoles[p.id] = "twins";
      if (g.transformFrom) delete g.transformFrom[p.id];
    }
    if (Array.isArray(g.selectedRoles) && replaced) {
      const ix = g.selectedRoles.indexOf(replaced);
      if (ix >= 0) g.selectedRoles[ix] = "twins"; else g.selectedRoles.push("twins");
    }
    gatherCards(g, { decide: true, early: true });
  };

  /** 試合開始時の寄せと初期化（模倣・クローン・ケミカル・バーテンダー・エージェント確定後）:
   *  配布直後の fixDeck で寄せ済みなので、ここでは分かれている場合と、実効保持者（模倣・クローン・
   *  ケミカル2枚目）が現世にいてカードが墓地にある場合だけ寄せ直す */
  T.setup = function (g) {
    if (!g || !g.players || !g.currentRoles) return;
    g.twinGroup = []; g.twinMax = 0; g.twinTold = {}; g.twinPending = {}; g.twinLoverExtra = []; g.twinReverserExtra = []; g.twinLoverTold = {}; g.twinMadGroup = [];
    const total = g.players.filter((p) => FAMILY.has(g.currentRoles[p.id])).length + (g.center || []).filter((r) => FAMILY.has(r)).length;
    if (!total && !holders(g).length) return;
    gatherCards(g, {});
    g.twinGroup = holders(g); g.twinMax = Math.max(g.twinMax || 0, g.twinGroup.length);
    renameCards(g, true, g.twinGroup.length);
    // 模倣・クローンで最初から三つ子以上の場合: 模倣先・思い込みも人数に合わせ、配布時点から
    // 「双子」ではなく「三つ子」として出る形にする（作者仕様 2026-12-13。模倣・クローンの
    // 割り当ては setup より前なので、ここで記録をそろえる。役職情報の行も同じ名前へ）
    if (g.twinGroup.length >= 2) {
      const target = T.idForCount(g.twinGroup.length);
      g.twinGroup.forEach((id) => {
        if (g.mimicRole && FAMILY.has(g.mimicRole[id])) g.mimicRole[id] = target;
        if (g.cloneThoughtRole && FAMILY.has(g.cloneThoughtRole[id])) g.cloneThoughtRole[id] = target;
        if (g.initialCloneThoughtRole && FAMILY.has(g.initialCloneThoughtRole[id])) g.initialCloneThoughtRole[id] = target;
      });
      const memberNames = new Set(g.twinGroup.map((id) => nm(g, id)));
      [g.mimicInfo, g.cloneInfo].forEach((list) => (list || []).forEach((x) => { if (memberNames.has(x.by) && FAMILY.has(x.role)) x.role = target; }));
    }
    stateSync(g);
    if (ONW.pureLover) ONW.pureLover.sync(g);   // 配布時恋人の複製を確定する
    g.twinGroup.forEach((id) => { g.twinTold[id] = g.twinGroup.length; });
  };

  // ---- 相方表示（共有者と同じ型） ----
  const mateNames = (g, id) => T.mates(g, id).map((m) => (ONW.chemical && ONW.chemical.tagName ? ONW.chemical.tagName(g, m, nm(g, m)) : nm(g, m)));
  const mateLine = (g, id) => {
    const mates = mateNames(g, id), n = T.group(g).length;
    if (!mates.length) return `他の${T.nameFor(n)}はいません。`;
    return n <= 2 ? `もう一人の双子: ${mates.join("、")}` : `${T.nameFor(n)}の相方: ${mates.join("、")}`;
  };
  const cpuMates = (g, id, k) => T.mates(g, id).forEach((m) => { k.infoOf(g, id).known[m] = T.idForCount(T.group(g).length); });
  const matesResult = (g, mates) => {
    const n = mates.length + 1, name = T.nameFor(n);
    // 相方を伏せる開示はあってよいが、「私だけでした」という一人だけの開示は出さない（作者指示 2026-12-13）
    return { short: mates.length ? `相方: ${mates.map((q) => q.name).join("、")}` : "相方: 伏せる", text: mates.length ? `${name}は 私と ${mates.map((q) => q.name).join("、")} でした。` : `${name}は 私と相方がいました。`, claim: { kind: "twins" } };
  };

  const def = {
    stageNight: {
      order: 41, field: "twinReveal",
      run(ids, SK) {
        const { later, paint, G } = SK;
        ids.forEach((id, i) => later(() => { const k = `p:${id}`; if (G().phase !== ONW.PHASE.ONLINE_NIGHT) return; SK.up[k] = G().twinRevealRole || "twins"; SK.glow[k] = true; if (SK.loveMate && id === SK.loveMate.id) SK.lov[k] = true; if (!SK.nightKeys.includes(k)) SK.nightKeys.push(k); paint(G()); }, i * 380));
      },
    },
    stageSober: { list: { order: 11, run(sp, list) { (sp.twins || []).forEach((id) => list.push([`p:${id}`, sp.twinsRole || "twins", true])); } } },
    coResult: {
      kind: "twins",
      twinsDone: (sel, K) => [sel.length ? `${T.nameFor(sel.length + 1)}は 自分と ${sel.map((id) => K.nameOf(id)).join("、")} でした。` : "双子は 自分と相方がいました。", { kind: "twins" }, null, "disclose", sel.length ? `相方: ${sel.map((id) => K.nameOf(id)).join("、")}` : "相方: 伏せる"],
    },
    cpuLie: { role: "twins", weight: 9, order: 6, claim: (k, g, p) => ({ co: "twins", result: { short: "相方: 伏せる", text: "双子は 私と相方がいました。", claim: { kind: "twins" } } }) },
    cpuClaim(k, g, p, r, i, c) {
      c.co = "twins";
      c.result = matesResult(g, g.players.filter((q) => q.id !== p.id && FAMILY.has(i.known[q.id])));
    },
    cpuChainResult(k, g, p, i) { return matesResult(g, g.players.filter((q) => q.id !== p.id && FAMILY.has(i.known[q.id]))); },
    cpuVoteExclude: (k, g, p, q, i) => FAMILY.has(i.known[q.id]),
    cpuInit: cpuMates, cpuLearn: cpuMates,
    nightMsg(c, p) {
      const g = c.g, mates = T.mates(g, p.id);
      return { text: mateLine(g, p.id), twinMates: mates.length ? mates : null, twinRole: T.idForCount(T.group(g).length) };
    },
    nightMsgAct(c, p) { return def.nightMsg(c, p); },   // 模倣・クローンで双子になっている人の夜の表示
    got(c, p, got, rev, opts) {
      const t = ONW.roleKit.gotTools(c, p, rev, opts), g = c.g;
      const ids = T.mates(g, p.id);
      c.hold(p.id, ids.length ? mateLine(g, p.id) : "他の双子はいません。");
      t.both(t.eff());
      t.setPeek(ids.map((id) => ({ k: `p:${id}`, role: T.idForCount(T.group(g).length) })), 380);
    },
    soberLines(c, id) { return [mateLine(c.g, id)]; },
    soberPeek(c, id) {
      const ids = T.mates(c.g, id);
      return ids.length ? { twins: ids, twinsRole: T.idForCount(T.group(c.g).length) } : {};
    },
    // 待機時間: 三つ子化・追加恋人の知らせ（自身が三つ子等でめくれて分かる）
    settleMsg: { order: 26, run(c, p) {
      const g = c.g, logs = [], items = [];
      const nt = noticeFor(g, p.id);
      if (nt) { logs.push(nt.text); items.push({ id: p.id, role: T.idForCount(nt.n) }); nt.mates.forEach((m) => items.push({ id: m, role: T.idForCount(nt.n) })); markTold(g, p.id, nt.n); }
      loverNotices(g, p.id).forEach((x) => { logs.push(x.text); items.push({ id: x.mate, role: "__love" }); });
      return logs.length ? { logs, twinSettle: items } : {};
    } },
    stageSettle: {
      field: "settleTwins", shown: "settleTwinsShown",
      run: { order: 36, run(items, SK) {
        SK.later(() => { items.forEach((it, i) => SK.later(() => { SK.show(`p:${it.id}`, it.role, true); SK.paint(SK.G()); }, i * 380)); }, 900);
      } },
      end: { order: 36, run() {} },
    },
    // 昼に増えた場合（グレムリン・昼能力コピー等）: 昼直後に知らせる
    dayCheck(c) {
      const g = c.g;
      if (g.phase !== c.PH.ONLINE_DAY) return;
      (g.players || []).forEach((p) => {
        if (c.isDead && c.isDead(p.id)) return;
        const nt = noticeFor(g, p.id);
        if (nt) {
          markTold(g, p.id, nt.n);
          if (!p.isCpu) { c.hold(p.id, nt.text); c.send(p.id, { t: "jobday", id: nt.mates[0] || p.id, text: nt.text, role: T.idForCount(nt.n) }); }
        }
        loverNotices(g, p.id).forEach((x) => {
          if (!p.isCpu) { c.hold(p.id, x.text); c.send(p.id, { t: "jobday", id: x.mate, text: x.text, role: "__love" }); }
        });
      });
    },
    daySober(c) { def.dayCheck(c); },
  };

  ONW.defineRole("twins", {
    ...def,
    info: { deck: 190, name: "双子", team: ONW.TEAM.VILLAGE, wakeOrder: 30, sort: 73, desc: DESC },
    groups: { "transform:light_apostle": 190 },
  });
  // 三つ子以上は内部専用役職（直接配役できない。人数で役職IDが変わる）
  [3, 4, 5, 6, 7, 8, 9, 10, 11, 12].forEach((n) => {
    ONW.defineRole(IDS[n], {
      ...def,
      info: { deck: 190, name: NAMES[n], team: ONW.TEAM.VILLAGE, wakeOrder: 30, sort: 73, desc: DESC },
    });
  });
})(window.ONW);
