/** グレムリン: 夜に2人(コピー元 → コピー先)を選び、その時点のコピー元の役職をコピー先にコピーする */
(function (ONW) {
  // ---- 役職固有の補助関数(もとは state.js にあったもの。中身は変更なし) ----
  /** グレムリンの選択 [コピー元, コピー先]。最終盤面でその人がグレムリンを持っていて、選択が記録されているときだけ（選択は役職の持ち主に記録され、カードについて動く） */
  ONW.gremlinPick = (g, id) => (g && g.currentRoles && g.currentRoles[id] === ONW.ROLE.GREMLIN && (g.gremlinPicks || {})[id]) || null;
  ONW.gremlinPairs = (g) => (g.players || []).map((p) => [p.id, ONW.gremlinPick(g, p.id)]).filter(([, pk]) => pk && pk.length === 2);
  // ---- ここまで ----


  // ---- CPUの夜の行動(もとは cpu.js の runNight にあったもの。中身は変更なし) ----
  // グレムリン: 2人（コピー元 → コピー先）を選び、その時点のコピー元の役職をコピー先にコピーする。コピー元の役職は本人が知る（朝に分かる）
  function run(n, p, label, cur, rid) {
    const g = n.g;
    const f = n.forced(p), i = n.infoOf(p.id);
    const all = g.players;
    if (all.length < 2) return;
    let pair = (f.players || []).filter((id, k, arr) => n.validPlayer(p, id) && arr.indexOf(id) === k).slice(0, 2);
    if (pair.length < 2) pair = [...pair, ...ONW.utils.shuffle(g.players.filter((q) => q.id !== p.id && !pair.includes(q.id))).slice(0, 2 - pair.length).map((q) => q.id)];
    if (pair.length < 2) return;
    const [a, b] = pair;   // a, b = 選んだ2人（文章・ログ・記録はこの2人で出す）
    const sp = ONW.watcher.shiftPair(g, p.id, a, b);   // 静観者を選んだら、実際にコピー元・コピー先になる席は別の人（選んだ本人には静観者を選んだように見える。docs/watcher.md）
    if (!sp.ok) {   // 移す先が足りなければコピーしない（静観者を選んだことは「能力を使われた」に数える）
      i.mode = "gremlin"; i.keyFail = { kind: "shift", from: a, to: b };
      n.hold(p.id, ONW.watcher.noneLine("入れ替え"));
      return;
    }
    if (ONW.keymaster.blocks(g, sp.b)) {   // 鍵師のロック: コピー先の席がロック中（A.A.なら逆に、ロックされていない）なら弾かれて失敗（コピーしない・追加勝利の記録もしない）
      (g.gremlinSourceTarget = g.gremlinSourceTarget || {})[p.id] = sp.a;   // 実績用: ロックで失敗してもコピー元の記録は残す（マイクラ版準拠。コピー系の実績は成否を問わない）
      i.mode = "gremlin"; i.keyFail = { kind: ONW.keymaster.kindOf(g, sp.b), from: a, to: b };
      n.hold(p.id, ONW.keymaster.fail(g, p.id, ONW.keymaster.kindOf(g, sp.b), "コピー", [b], `${label} ${p.name}`));
      ONW.watcher.keyFailShown(g, p.id, [b], [sp.b]);
      return;
    }
    if ((ONW.chemical ? ONW.chemical.visibleRole(g, sp.a) : g.currentRoles[sp.a]) === "proxy_agent") {   // エージェントはコピーできない（1人まで。作者指示 2026-12-12。交換は成功してよい）
      (g.gremlinSourceTarget = g.gremlinSourceTarget || {})[p.id] = sp.a;
      i.mode = "gremlin"; i.keyFail = { kind: "proxy", from: a, to: b };
      n.hold(p.id, `${n.nameOf(a)} の役職を ${n.nameOf(b)} にコピーしようとしましたが、コピーできませんでした。`);
      return;
    }
    if (ONW.nezumiGirl && ONW.nezumiGirl.protects(g, sp.b, g.currentRoles[sp.a])) {   // ねずみ娘: 単独第三へのコピー（上書き）は守られて失敗する（作者仕様 2026-12-17。追加勝利の記録もしない）
      (g.gremlinSourceTarget = g.gremlinSourceTarget || {})[p.id] = sp.a;
      i.mode = "gremlin"; i.keyFail = { kind: "nezumi", from: a, to: b };
      n.hold(p.id, ONW.nezumiGirl.FAIL_TEXT);
      return;
    }
    if (ONW.moses) ONW.moses.before(g, p.id, [sp.a], [a, b]);   // モーゼス: コピー元に使われた回数 +1 してからコピー
    if (ONW.dragonMadman) ONW.dragonMadman.before(g, p.id, [sp.a, sp.b], [a, b]);   // 龍の狂人: 役職が変わる前に、実際に効く席で逆鱗を判定する（コピー元・コピー先の両方）
    const seen = ONW.chemical ? ONW.chemical.visibleRole(g, sp.a) : g.currentRoles[sp.a], got = ONW.chemical ? ONW.chemical.withVisible(g, sp.a, () => ONW.chemical.withVisible(g, sp.b, () => ONW.gremlinCopy(g, sp.a, sp.b))) : ONW.gremlinCopy(g, sp.a, sp.b), shown = got, sa = seen;   // グレムリン目線では相手の役職は自認ではなく本来の役職で知る（作者決定 2026-12-08。呪われし者が「村人」に見えていた）
    ONW.setRoleBound(g, "gremlinPicks", p.id, [a, b]);
        (g.gremlinCopiedRole = g.gremlinCopiedRole || {})[p.id] = got; (g.gremlinSourceTarget = g.gremlinSourceTarget || {})[p.id] = sp.a; (g.gremlinSuccess = g.gremlinSuccess || {})[p.id] = true;   // 実績用（追加記録のみ）
    i.mode = "gremlin"; i.gremlin = { from: a, to: b, role: sa };
    i.known[a] = sa; i.known[b] = shown;
    g.nightLogsAll.push(ONW.watcher.pairLine(sp, `${label} ${p.name}`, n.nameOf, a, b, (x, y) => `${x} の役職を ${y} にコピーしよう`, (x, y) => `${x} の役職を ${y} にコピーしました（${n.rn(got)}）。`) || `${label} ${p.name} は ${n.nameOf(a)} の役職を ${n.nameOf(b)} にコピーしました（${n.rn(got)}）。`);   // 静観者にずれたときは「〇〇の役職を△△にコピーしようとしましたが、〇〇は静観者だったため□□に変わり、…にコピーしました。」
    n.hold(p.id, `${n.nameOf(a)} の役職「${n.rn(sa)}」を ${n.nameOf(b)} にコピーしました。${seen === "doppelganger" ? "（ドッペルゲンガーをコピーしたので村人になります）" : ""}`);
    n.ob(p.id, [a, b]);
    n.nn(rid);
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
    if (fin === "gremlin") {
      const src = (g.gremlinSourceTarget || {})[id];
      if (src) {   // コピー系は成否を問わず、コピー元の「最終役職」で判定（マイクラ版 gremlinCopiedRole 準拠。ロックで失敗しても付く）
        const copied = roleOf(src);
        if (copied) {
          out.push("gremlin_copy_" + teamKey(copied));
          if (["freeter", "servant", "reverser"].includes(copied)) out.push("gremlin_copy_dependency_despair");
          if (copied === "loser") out.push("gremlin_copy_loser");
        }
      }
      if (src && (g.doppelCopy || {})[src]) out.push("gremlin_copy_copied_doppel");
    }
    return out;
  }

  ONW.defineRole("gremlin", {
    achievements,   // 実績
    // 夜の画面(ui.js の renderOnlineNight / chainBlock が引く): 夜に選ぶときの説明文(action)と、朝/昼の連鎖で「確定」できる条件(chainReady)・「押して」の文言(chainHow)
    uiNight: {
      action(X) {
        const { later, nm, sel, esc } = X;
        const gl = sel.players.map((id) => esc(nm(id)));
        return `<p class="night-step__hint">上のテーブルから、<strong>コピー元 → コピー先</strong>の順に2人のカードを押してください。（自分以外）<br>朝になると、その時点のコピー元の役職がコピー先にコピーされ、コピー元の役職があなたに分かります。コピー元は変化しません。選んだ2人のどちらかが勝利すれば、あなたも追加で勝利します。${later}</p><p class="night-step__hint">選択中: <strong>コピー元: ${gl[0] || "未選択"} → コピー先: ${gl[1] || "未選択"}</strong></p>`;
      },
      chainReady: (np, ng) => np === 2,
      chainHow: () => "<strong>コピー元 → コピー先</strong>の順に2人のカードを押して（自分以外）",
    },
    // 結果開示(COボタン)の流れ(co.js が kind で引く): コピー元 → コピー先の順に2人を選ぶ(1人目がコピー元、2人目がコピー先)
    coResult: {
      kind: "gremlin", twoHint: "コピー元 → コピー先の順に2人を選んでください。",
      pickTwo: (sel, K) => [`${K.nameOf(sel[0])} の役職を ${K.nameOf(sel[1])} にコピーしました。`, { kind: "gremlin", from: sel[0], to: sel[1] }, null, "disclose", `${K.nameOf(sel[0])} → ${K.nameOf(sel[1])}`],
      // 2人を選んだあと、コピーした役職を選ぶ（「伏せる」も言える。マイクラ版 main.js のグレムリンCO と同じ）。role: 役職ID または "hide"
      pickRole(role, sel, K) {
        const a = K.nameOf(sel[0]), b = K.nameOf(sel[1]);
        if (role === "hide") return [`${a} の役職を ${b} にコピーしました。役職は伏せます。`, { kind: "gremlin", from: sel[0], to: sel[1] }, null, "disclose", `${a} → ${b}（伏せ）`];
        return [`${a} の役職を ${b} にコピーして ${K.rn(role)} をコピーしました。`, { kind: "gremlin", from: sel[0], to: sel[1], role }, null, "disclose", `${a} → ${b}（${K.rn(role)}）`];
      },
    },
    // 夜(と朝の連鎖)にカードを押して行動する: プレイヤー2人
    stagePick: { players: 2 },
    // 朝の演出(stage.js の playMorning / morningDur が、reveal.kind === "gremlin" のときに呼ぶ): コピー元のカードが表になる → そのコピーがコピー先へ飛んでいく → コピー先のカードが表になる(コピー元は動かない。どちらも朝のあいだ表のまま)
    stageMorning: {
      kind: "gremlin", dur: () => 900 + 950 + 200 + 750,
      play(r, SK) {
        const { later } = SK;
        const from = `p:${r.from}`, to = `p:${r.to}`, el = SK.$t();
        const a = el.querySelector(`[data-k="${from}"] .tb-card`), b = el.querySelector(`[data-k="${to}"] .tb-card`);
        const landed = () => { SK.show(to, r.copied || r.role); };   // コピー先が、コピーされた役職で表になる
        if (!a || !b || !a.animate) { SK.show(from, r.role); landed(); return; }
        SK.show(from, r.role);                                      // コピー元のカードがめくれる
        later(() => {
          const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
          const ghost = document.createElement("div");           // めくれたカードのコピー（表向き）
          ghost.className = "tb-seat up";
          ghost.style.cssText = `position:fixed;left:${ra.left}px;top:${ra.top}px;width:${ra.width}px;height:${ra.height}px;margin:0;padding:0;pointer-events:none;z-index:60;`;
          const c = a.cloneNode(true);
          c.style.cssText = `width:${ra.width}px;height:${ra.height}px;`;
          c.classList.remove("pick", "sel");
          ghost.appendChild(c);
          document.body.appendChild(ghost);
          const dx = rb.left - ra.left, dy = rb.top - ra.top;
          const A = ghost.animate([
            { transform: "translate(0,0) scale(1) rotate(0deg)", opacity: 0.6 },
            { transform: `translate(${dx / 2}px,${dy / 2 - 30}px) scale(1.25) rotate(-6deg)`, opacity: 0.95, offset: 0.5 },
            { transform: `translate(${dx}px,${dy}px) scale(1) rotate(0deg)`, opacity: 0.85 },
          ], { duration: 900, easing: "ease-in-out", fill: "forwards" });
          later(() => { A.cancel(); ghost.remove(); if (ONW.sound) ONW.sound.se("deal"); landed(); }, 950);   // SE: コピーがコピー先の席に置かれる（着地の瞬間）
        }, 900);
      },
    },
    cpuNight: { order: 80, stage: "gremlin", chain: true, run },   // CPUの夜の行動(order が小さいほど先 / chain: 墓荒らし・ドッペル・酔い覚めの後に朝のうちに使える)
    info: { observe: "player", sealTarget: true, deck: 41, name: "グレムリン", team: ONW.TEAM.THIRD, wakeOrder: 54, sort: 40,
      desc: "夜に2人を「コピー元 → コピー先」の順に選びます。朝の処理（墓荒らし → ドッペルゲンガー → シャッフラー → グレムリン → 怪盗 → いたずらっ子の順）で、その時点のコピー元の役職がコピー先にコピーされます（コピー元は変化しません）。コピー元の役職は朝に分かります。フリーター・従者などは就職先・ご主人ごとコピーされ、ドッペルゲンガーをコピーすると村人になります。コピー先は酔っ払いでない限りコピーされた役職の能力を使えないため、コピー元の選択（就職先・本命/キープなど）もそのままコピーされます。コピー先が酔っ払いのときは、酔いが覚めてから自分で能力を使えるので、選択はコピーされません。選んだ2人のどちらかが最終的に勝利すれば、あなたも追加で勝利します。" },
    groups: { "transform:silver_shadow": 13 },
    night: {
      kind: "gremlin", order: 10,
      complete: (np) => np === 2,
      normalize: (c, players) => ({ players: players.slice(0, 2), graves: [] }),
      resolve(c, p) {   // その時点のコピー元の役職を、コピー先にコピーする（コピー元は動かない）。いたずらっ子の前
        const g = c.g, rn = c.rn, nameOf = c.nameOf;
        const [a, b] = c.selOf(p).players; if (!a || !b || a === b) return;   // a, b = 選んだ2人（文章・演出・ログ・記録はこの2人で出す）
        const sp = ONW.watcher.shiftPair(g, p.id, a, b);   // 静観者を選んだら、実際にコピー元・コピー先になる席は別の人（選んだ本人には静観者を選んだように見える。docs/watcher.md）
        if (!sp.ok) { c.hold(p.id, ONW.watcher.noneLine("入れ替え")); return; }   // 移す先が足りなければコピーしない（新聞・観測にも載らない）
        if (ONW.keymaster.blocks(g, sp.b)) { (g.gremlinSourceTarget = g.gremlinSourceTarget || {})[p.id] = sp.a; c.hold(p.id, ONW.keymaster.fail(g, p.id, ONW.keymaster.kindOf(g, sp.b), "コピー", [b], `${rn(c.eff(p))} ${p.name}`)); ONW.watcher.keyFailShown(g, p.id, [b], [sp.b]); c.rev[p.id] = ONW.keymaster.failRev(g, p.id, p.id); return; }   // 鍵師のロック: コピー先の席がロック中なら失敗。コピーせず、追加勝利の記録・新聞・観測にも載らない（実績用にコピー元の記録だけ残す）
        if ((ONW.chemical ? ONW.chemical.visibleRole(g, sp.a) : g.currentRoles[sp.a]) === "proxy_agent") {   // エージェントはコピーできない（1人まで。作者指示 2026-12-12。交換は成功してよい）
      (g.gremlinSourceTarget = g.gremlinSourceTarget || {})[p.id] = sp.a;
      i.mode = "gremlin"; i.keyFail = { kind: "proxy", from: a, to: b };
      n.hold(p.id, `${n.nameOf(a)} の役職を ${n.nameOf(b)} にコピーしようとしましたが、コピーできませんでした。`);
      return;
    }
        if (ONW.nezumiGirl && ONW.nezumiGirl.protects(g, sp.b, g.currentRoles[sp.a])) { (g.gremlinSourceTarget = g.gremlinSourceTarget || {})[p.id] = sp.a; c.hold(p.id, ONW.nezumiGirl.FAIL_TEXT); c.rev[p.id] = ONW.nezumiGirl.failRev(`p:${b}`); return; }   // ねずみ娘: 単独第三へのコピーは守られて失敗（対象のカードがねずみ耳の女の子でめくれる）
    if (ONW.moses) ONW.moses.before(g, p.id, [sp.a], [a, b]);   // モーゼス: コピー元に +1 してからコピー
        if (ONW.dragonMadman) ONW.dragonMadman.before(g, p.id, [sp.a, sp.b], [a, b]);   // 龍の狂人: 役職が変わる前に、実際に効く席で逆鱗を判定する（コピー元・コピー先の両方）
        const seen = ONW.chemical ? ONW.chemical.visibleRole(g, sp.a) : g.currentRoles[sp.a], got = ONW.chemical ? ONW.chemical.withVisible(g, sp.a, () => ONW.chemical.withVisible(g, sp.b, () => ONW.gremlinCopy(g, sp.a, sp.b))) : ONW.gremlinCopy(g, sp.a, sp.b);
        ONW.setRoleBound(g, "gremlinPicks", p.id, [a, b]);   // 選択は役職の持ち主に記録（カードについていく）
        (g.gremlinCopiedRole = g.gremlinCopiedRole || {})[p.id] = got; (g.gremlinSourceTarget = g.gremlinSourceTarget || {})[p.id] = sp.a; (g.gremlinSuccess = g.gremlinSuccess || {})[p.id] = true;   // 実績用（追加記録のみ）
        ONW.observeNote(g, p.id, [a, b], null, "gremlin");
        ONW.newsNote(g, "gremlin");
        g.nightLogsAll.push(ONW.watcher.pairLine(sp, `${rn(c.eff(p))} ${p.name}`, nameOf, a, b, (x, y) => `${x} の役職を ${y} にコピーしよう`, (x, y) => `${x} の役職を ${y} にコピーしました（${rn(got)}）。`) || `${rn(c.eff(p))} ${p.name} は ${nameOf(a)} の役職を ${nameOf(b)} にコピーしました（${rn(got)}）。`);
        c.hold(p.id, `${nameOf(a)} の役職「${rn(seen)}」を ${nameOf(b)} にコピーしました。${seen === "doppelganger" ? "（ドッペルゲンガーをコピーしたので村人になります）" : ""}`);
        c.rev[p.id] = { kind: "gremlin", from: a, to: b, role: seen, copied: got };   // コピー元のカードが表になり、コピー先にコピーされていく（グレムリン目線は本来の役職。作者決定 2026-12-08）
      },
    },
    morning: {
      run(c) {
        if (c.players.length < 2) return null;
        const g = c.g, rn = c.rn, id = c.id, nameOf = c.nameOf;
        const [a, b] = c.players;   // a, b = 選んだ2人（文章・演出はこの2人）
        const sp = ONW.watcher.shiftPair(g, id, a, b);   // 静観者を選んだら、実際にコピー元・コピー先になる席は別の人（墓荒らし・ドッペル・酔い覚め経由でも同じ）
        if (!sp.ok) return { lines: [ONW.watcher.noneLine("入れ替え")], reveal: null, nextChain: null, failed: true };
        if (ONW.keymaster.blocks(g, sp.b)) { (g.gremlinSourceTarget = g.gremlinSourceTarget || {})[id] = sp.a; const fl = ONW.keymaster.fail(g, id, ONW.keymaster.kindOf(g, sp.b), "コピー", [b], `${c.label} ${c.me.name}`); ONW.watcher.keyFailShown(g, id, [b], [sp.b]); return { lines: [fl], reveal: ONW.keymaster.failRev(g, id, id), nextChain: null, failed: true }; }   // 朝のうち・酔い覚めにもロックは効く（実績用にコピー元の記録だけ残す）
        if ((ONW.chemical ? ONW.chemical.visibleRole(g, sp.a) : g.currentRoles[sp.a]) === "proxy_agent") { (g.gremlinSourceTarget = g.gremlinSourceTarget || {})[id] = sp.a; return { lines: [`${c.nameOf(a)} の役職を ${c.nameOf(b)} にコピーしようとしましたが、コピーできませんでした。`], reveal: null, nextChain: null, failed: true }; }   // エージェントはコピーできない（1人まで。役職名は出さない）
        if (ONW.nezumiGirl && ONW.nezumiGirl.protects(g, sp.b, g.currentRoles[sp.a])) { (g.gremlinSourceTarget = g.gremlinSourceTarget || {})[id] = sp.a; return { lines: [ONW.nezumiGirl.FAIL_TEXT], reveal: ONW.nezumiGirl.failRev(`p:${b}`), nextChain: null, failed: true }; }   // ねずみ娘: 単独第三へのコピーは守られて失敗
        if (ONW.moses) ONW.moses.before(g, id, [sp.a], [a, b]);   // モーゼス: コピー元に +1 してからコピー
        if (ONW.dragonMadman) ONW.dragonMadman.before(g, id, [sp.a, sp.b], [a, b]);   // 龍の狂人: 役職が変わる前に、実際に効く席で逆鱗を判定する（コピー元・コピー先の両方）
        const seen = ONW.chemical ? ONW.chemical.visibleRole(g, sp.a) : g.currentRoles[sp.a], got = ONW.chemical ? ONW.chemical.withVisible(g, sp.a, () => ONW.chemical.withVisible(g, sp.b, () => ONW.gremlinCopy(g, sp.a, sp.b))) : ONW.gremlinCopy(g, sp.a, sp.b);   // 朝の時点のコピー元の役職を、コピー先にコピー
        ONW.setRoleBound(g, "gremlinPicks", id, [a, b]);
        (g.gremlinCopiedRole = g.gremlinCopiedRole || {})[id] = got; (g.gremlinSourceTarget = g.gremlinSourceTarget || {})[id] = sp.a; (g.gremlinSuccess = g.gremlinSuccess || {})[id] = true;   // 実績用（追加記録のみ）
        const lines = [`${nameOf(a)} の役職「${rn(seen)}」を ${nameOf(b)} にコピーしました。${seen === "doppelganger" ? "（ドッペルゲンガーをコピーしたので村人になります）" : ""}`];
        g.nightLogsAll.push(ONW.watcher.pairLine(sp, `${c.label} ${c.me.name}`, nameOf, a, b, (x, y) => `${x} の役職を ${y} にコピーしよう`, (x, y) => `${x} の役職を ${y} にコピーしました（${rn(got)}）。`) || `${c.label} ${c.me.name} は ${nameOf(a)} の役職を ${nameOf(b)} にコピーしました（${rn(got)}）。`);
        return { lines, reveal: { kind: "gremlin", from: a, to: b, role: seen, copied: got }, nextChain: null };   // グレムリン目線は本来の役職（作者決定 2026-12-08）
      },
    },
  });
})(window.ONW);
