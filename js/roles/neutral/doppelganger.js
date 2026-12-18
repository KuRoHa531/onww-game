/** ドッペルゲンガー: 夜に1人を選び、朝の処理でその人の「その時点の役職」をコピーする(選ばれた人は変化しない) */
(function (ONW) {
  /** 双子の重複を共有する特殊ルール（作者決定 2026-12-19）: 酔っ払い・記憶喪失の双子をコピーしたら、
   *  コピーしたとき酔っ払い／「？？？」と出て、実際に酔っ払い・記憶喪失になる（相方は知らされない。
   *  選んだ人のカードは双子でめくれるので「あ、この人双子だ」とは気付ける） */
  const dupOf = (g, id) => (g.drunkOverlay && g.drunkOverlay[id] && !(g.drunkRevealed && g.drunkRevealed[id]) ? "drunk"
    : ONW.amnesia && ONW.amnesia.is(g, id) ? "amnesia" : null);
  const dupName = (dup) => dup === "drunk" ? "酔っ払い" : "？？？";
  const dupCard = (dup) => dup === "drunk" ? "drunk" : "__amn";   // 自分のカードのめくれ（記憶喪失は「？？？」）

  // ---- CPUの夜の行動(もとは cpu.js の runNight にあったもの。中身は変更なし) ----
  // ドッペルゲンガー: 選んだ人のその時点の役職をコピーする（選ばれた人は動かない）。コピーした役職の夜の情報も、その場で知る（朝に分かる）。能力は朝に使う
  function run(n, p, label, cur, rid) {
    const g = n.g;
    const f = n.forced(p), i = n.infoOf(p.id);
    const t = n.validPlayer(p, f.player) ? g.players.find((q) => q.id === f.player) : n.pick(g.players.filter((q) => q.id !== p.id));
    if (!t) return;
    if (ONW.keymaster.aaBlocks(g, t.id)) {   // A.A.: 選んだ席がロックされていないA.A.ならコピーに失敗（ロックされたA.A.はコピーできる。マイクラ版は自分のロック判定より先）
      i.mode = "doppel"; i.target = t.id; i.keyFail = { kind: "aa", target: t.id };
      n.hold(p.id, ONW.keymaster.fail(g, p.id, "aa", "コピー", [t.id], `${label} ${p.name}`));
      return;
    }
    if (ONW.keymaster.gate(g, p.id, [])) {   // 鍵師のロック: 自分の席がロック中ならコピーに失敗（選ばれた人の役職はコピーするだけで動かないので、相手がロック中でもコピーできる）
      i.mode = "doppel"; i.target = t.id; i.keyFail = { kind: "self", target: t.id };
      n.hold(p.id, ONW.keymaster.fail(g, p.id, "self", "コピー", [], `${label} ${p.name}`));
      return;
    }
    const ch = ONW.watcher.shiftChain(g, p.id, t.id), ta = ch.to;   // 静観者を選んだら、実際にコピーする相手は別の人（ずれた先がまた静観者ならさらに別の人。選んだ本人には静観者を選んだように見える。docs/watcher.md）
    if (!ta) {   // 移す先がなければコピーできない（静観者を選んだことは「能力を使われた」に数える）
      i.mode = "doppel"; i.target = t.id; i.keyFail = { kind: "shift", target: t.id };
      n.hold(p.id, ONW.watcher.noneLine("コピー"));
      return;
    }
    if (g.currentRoles[ta] === "proxy_agent") {   // エージェントはコピーできない（1人まで。作者指示 2026-12-12。交換は成功してよい）
      i.mode = "doppel"; i.target = t.id; i.keyFail = { kind: "proxy", target: t.id };
      n.hold(p.id, `${t.name} をコピーしようとしましたが、コピーできませんでした。`);
      return;
    }
    if (ONW.hack && ONW.hack.blocks(g.currentRoles[ta])) {   // 銀狼のハッキングに阻まれてコピーできない（役職は変わらない。docs/silver-wolf.md）
      i.mode = "doppel"; i.target = t.id; i.keyFail = { kind: "hack", target: t.id };
      n.hold(p.id, ONW.hack.fail(g, "doppel", `${label} ${p.name}`, t.name));
      return;
    }
    if (ONW.moses) ONW.moses.before(g, p.id, [ta], [t.id]);
    if (ONW.dragonMadman) ONW.dragonMadman.before(g, p.id, [ta], [t.id]);   // 龍の狂人: 役職が変わる前に、実際に効く席で逆鱗を判定する   // モーゼス: コピー元に使われた回数 +1 してからコピー（コピー先にもその票数が入る）
    const seen = g.currentRoles[ta], got = ONW.copyRole(g, ta, p.id), shown = ONW.shownRole(got);
    (g.doppelCopy = g.doppelCopy || {})[p.id] = seen;   // 実績用: コピーしようとした役職（追加記録のみ）
    const stolen = ONW.magician ? ONW.magician.trySteal(g, p.id, got, "doppelganger", "night") : false;   // 魔法使い: 変化後の役職を奪われる（奪われたら連鎖能力は使えない。見た役職はコピーした役職のまま。docs/magician.md）
    const dup = stolen ? null : dupOf(g, p.id);   // 酔っ払い・記憶喪失の双子をコピーした: 自認は酔っ払い／？？？（相方は知らない）
    i.mode = "doppel"; i.target = t.id; i.newRole = dup || shown; i.known[p.id] = dup || shown; i.known[t.id] = ONW.shownRole(seen);
    i.doppel = { target: t.id, newRole: dup || shown };
    g.nightLogsAll.push(ONW.watcher.hopLine(ch, `${n.rn("doppelganger")} ${p.name}`, (id) => (g.players.find((q) => q.id === id) || {}).name || "?", (x) => `${x} をコピーしよう`, (x) => `${x} の役職をコピーしよう`, (x) => `${x} の役職をコピーし、${n.rn(got)} になりました。`) || `${n.rn("doppelganger")} ${p.name} は ${t.name} をコピーし、${n.rn(got)} になりました。`);   // 静観者にずれたときは「〇〇をコピーしようとしましたが、静観者だったため△△の役職をコピーし、…になりました。」
    n.hold(p.id, `${t.name} をコピーしました。あなたの新しい役職は「${dup ? dupName(dup) : n.rn(shown)}」です。${seen === "doppelganger" ? "（ドッペルゲンガーをコピーしたので村人になります）" : ""}`);
    if (!stolen && !dup) ONW.cpu.learnInfo(g, p.id, got);   // 魔法使いに奪われたときは村人なので、コピー先の情報は知らない。酔っ払い・記憶喪失になったときも相方等の情報は知らない
    const ga = ONW.mimic.gotAct(g, p.id, got);   // 模倣の人狼をコピーしたら、模倣先の能力を使う
    i.pendingChain = !stolen && !dup && ONW.cpu.chainRoles("doppelganger").includes(ga) ? ga : null;
    n.ob(p.id, [t.id]);
    n.nn("doppelganger");
  }

  // ---- CPUの発言(もとは cpu.js。中身は変更なし) ----
  function cpuClaim(k, g, p, r, i, c) {   // ドッペルゲンガー: 選んだ人と、コピーして手にした役職を開示（人外を手にしたら村人役を騙る）
    const { rn, nameOf, isNonVillage, nonVillageLie } = k;
    c.co = "doppelganger";
    if (i.keyFail && i.keyFail.kind === "shift") { c.result = { short: "コピーできず", text: "コピーできる相手がおらず、コピーできませんでした。", claim: null }; return; }
    if (i.keyFail && i.keyFail.kind === "hack") { c.result = { short: "ハッキングで失敗", text: ONW.hack.failLine("doppel"), claim: null }; return; }   // 銀狼に阻まれて失敗した: 正直に言う
    if (i.keyFail && i.keyFail.kind === "proxy") { c.result = { short: "コピー失敗", text: "コピーしようとしましたが、コピーできませんでした。", claim: null }; return; }   // エージェントはコピーできない（役職名は言わない）
    if (i.keyFail && i.keyFail.kind === "aa") { c.result = { short: "ロックで失敗", text: "選んだプレイヤーの役職がロックされていたためコピーに失敗しました。", claim: null }; return; }   // A.A.に弾かれた（ロックと同じ文）
    if (i.keyFail) { c.result = { short: "ロックで失敗", text: "自身の役職がロックされていたためコピーに失敗しました。", claim: null }; return; }   // ロックされてコピーに失敗した: 正直に言う
    if (!i.doppel) return;   // コピー情報なし: COだけする
    const dt = nameOf(g, i.doppel.target), dn = i.doppel.newRole;
    if (isNonVillage(dn)) { const lie = nonVillageLie(g, p, "doppelganger", i, dn); c.co = lie.co; c.result = lie.result; }
    else {
      c.result = { short: `${dt} → ${rn(dn)}`, text: `${dt} をコピーして ${rn(dn)} になりました。`, claim: { kind: "doppel", target: i.doppel.target, role: dn } };
      if ((dn === "seer" || dn === "mad_seer" || dn === "fake_seer") && i.mode === "player") c.extra = { short: `${nameOf(g, i.target)} → ${rn(i.known[i.target])}`, text: `${nameOf(g, i.target)} を占って ${rn(i.known[i.target])} でした。`, claim: { kind: "seer", target: i.target, role: i.known[i.target] } };   // コピーした占い師の結果も続けて言う
    }
  }
  function fakeGot(k, g, i, role) {
    const { rn, nameOf } = k;
    return { co: "doppelganger", result: { short: `${nameOf(g, i.doppel.target)} → ${rn(role)}`, text: `${nameOf(g, i.doppel.target)} をコピーして ${rn(role)} になりました。`, claim: { kind: "doppel", target: i.doppel.target, role } } };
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
    // コピーした役職はコピー時点の記録 g.doppelCopy で判定する（マイクラ版 doppelCopiedRole。最終役職での近似はしない）
    if (ini === "doppelganger" && (g.doppelCopy || {})[id]) {
      out.push("doppel_copy_" + teamKey((g.doppelCopy || {})[id]));
      if ((g.doppelCopy || {})[id] === "doppelganger" && fin === "villager") out.push("doppel_copy_doppel_to_villager");
    }
    return out;
  }

  ONW.defineRole("doppelganger", {
    achievements,   // 実績
    // 夜の画面(ui.js の renderOnlineNight / chainBlock が引く): 夜に選ぶときの説明文(action)と、朝/昼の連鎖で「確定」できる条件(chainReady)・「押して」の文言(chainHow)
    uiNight: {
      action(X) {
        const { later, nowSel } = X;
        return `<p class="night-step__hint">上のテーブルから、<strong>コピーしたい人</strong>のカードを1人分押してください。<br>朝になると、その人の<strong>その時点の役職</strong>をコピーして、あなたがその役職になります（選んだ人の役職は変わりません）。ドッペルゲンガーをコピーすると村人になります。${later}</p>${nowSel("")}`;
      },
      chainReady: (np, ng) => np === 1,
      chainHow: () => "<strong>コピーしたい人</strong>のカードを押して",
    },
    // 結果開示(COボタン)の流れ(co.js が kind で引く): コピーした相手を選ぶ → コピーして新しくなった役職を選ぶ
    coResult: {
      kind: "doppel", targetLabel: "コピーした相手", roleHint: "をコピーして、新しくなった役職",
      pickRole(role, who, s, K) {
        if (role === "hide") return [`${who} をコピーしました。役職は伏せます。`, null, null, "disclose", `${who} → 伏せ`];
        return [`${who} をコピーして ${K.rn(role)} になりました。`, { kind: "doppel", target: s.target, role }, null, "disclose", `${who} → ${K.rn(role)}`];
      },
    },
    // 夜(と朝の連鎖)にカードを押して行動する: プレイヤー1人
    stagePick: {},
    // 朝の演出(stage.js の playMorning / morningDur が、reveal.kind === "doppel" のときに呼ぶ): 選んだ人のカードがめくれる → そのコピーが自分の席へ飛ぶ → 自分のカードが新しい役職で表になる(選んだ人のカードは動かない)
    stageMorning: {
      kind: "doppel", dur: () => 900 + 950 + 200 + 750,
      play(r, SK) {
        const { later } = SK;
        const mine = `p:${ONW.net.myId()}`, theirs = `p:${r.target}`, el = SK.$t();
        const a = el.querySelector(`[data-k="${theirs}"] .tb-card`), b = el.querySelector(`[data-k="${mine}"] .tb-card`);
        if (!a || !b || !a.animate) { SK.show(mine, r.role); return; }
        SK.show(theirs, r.seen);                                    // 選ばれた人のカードがめくれる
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
            { transform: "translate(0,0) scale(1)", opacity: 0.55 },
            { transform: `translate(${dx / 2}px,${dy / 2 - 26}px) scale(1.22)`, opacity: 0.9, offset: 0.5 },
            { transform: `translate(${dx}px,${dy}px) scale(1)`, opacity: 0.8 },
          ], { duration: 900, easing: "ease-in-out", fill: "forwards" });
          later(() => {
            A.cancel(); ghost.remove();
            if (ONW.sound) ONW.sound.se("deal");                    // SE: コピーが自分の席に置かれる（着地の瞬間）
            delete SK.up[theirs]; delete SK.glow[theirs];              // 選ばれた人のカードは伏せて元のまま（その人が相方・ご主人などなら、この後の peek で相方として改めてめくれる）
            SK.show(mine, r.role);                                  // 自分のカードが、コピーした役職で表になる
          }, 950);
        }, 900);
      },
    },
    cpuClaim,
    cpuFakeGot: { kind: "doppel", make: fakeGot },
    cpuNight: { order: 60, stage: "doppel", chain: true, chainEnd: true, run },   // CPUの夜の行動(order が小さいほど先 / chain: 墓荒らし・ドッペル・酔い覚めの後に朝のうちに使える)
    info: { observe: "player", sealTarget: true, deck: 38, name: "ドッペルゲンガー", team: ONW.TEAM.THIRD, wakeOrder: 52, sort: 45,
      desc: "夜に1人を選び、朝の処理でその人の「その時点の役職」をコピーして、その役職になります（選ばれた人の役職は変わりません）。ドッペルゲンガーをコピーした場合は村人になります。コピーした役職に夜の能力があれば朝のうちに使え、マーリン・共有者などの夜の情報も朝に分かります。コピーした後の陣営・勝利条件はコピーした役職に従い、誰もコピーできなかったときは勝利できません。恋人はコピーできません（役職ではないため）。悪女・純愛者をコピーしたときも、相手の選択はコピーされず、あなた自身が選びます。" },
    groups: { "transform:silver_shadow": 10 },
    night: {
      kind: "doppel", order: 10,
      complete: (np) => np === 1,
      normalize: (c, players) => ({ players: players.slice(0, 1), graves: [] }),
      // 墓荒らしのあと・怪盗の前。コピーした役職の夜の能力は朝のうちに使え、マーリン・共有者などの夜の情報も朝に分かる（墓荒らしと同じ）
      resolve(c, p) {
        const g = c.g, rn = c.rn, nameOf = c.nameOf, rev = c.rev;
        const t = c.selOf(p).players[0]; if (!t || t === p.id || !g.players.some((q) => q.id === t)) return;
        if (ONW.keymaster.aaBlocks(g, t)) { c.hold(p.id, ONW.keymaster.fail(g, p.id, "aa", "コピー", [t], `${rn(c.eff(p))} ${p.name}`)); c.rev[p.id] = ONW.keymaster.failRev(g, p.id, p.id); return; }   // A.A.: 選んだ席がロックされていないA.A.ならコピー失敗（ロックされたA.A.はコピーできる）。新聞・観測にも載らない
        if (ONW.keymaster.gate(g, p.id, [])) { c.hold(p.id, ONW.keymaster.fail(g, p.id, "self", "コピー", [], `${rn(c.eff(p))} ${p.name}`)); c.rev[p.id] = ONW.keymaster.failRev(g, p.id, p.id); return; }   // 鍵師のロック: 自分の席がロック中ならコピー失敗。新聞・観測にも載らない
        const ch = ONW.watcher.shiftChain(g, p.id, t), ta = ch.to;   // 静観者を選んだら、実際にコピーする相手は別の人（ずれた先がまた静観者ならさらに別の人。選んだ本人には静観者を選んだように見える。文章・演出は選んだ席 t で出す。ログだけ「静観者だったため」を書く。docs/watcher.md）
        if (!ta) { c.hold(p.id, ONW.watcher.noneLine("コピー")); return; }   // 移す先がなければコピーできない（新聞・観測にも載らない）
        if (g.currentRoles[ta] === "proxy_agent") { c.hold(p.id, `${nameOf(t)} をコピーしようとしましたが、コピーできませんでした。`); return; }   // エージェントはコピーできない（1人まで。役職名は出さない）
        if (ONW.hack && ONW.hack.blocks(g.currentRoles[ta])) { c.hold(p.id, ONW.hack.fail(g, "doppel", `${rn(c.eff(p))} ${p.name}`, nameOf(t))); c.rev[p.id] = ONW.hack.failRev("p:" + t); return; }   // 銀狼のハッキングに阻まれてコピーできない。新聞・観測にも載らない
        if (ONW.moses) ONW.moses.before(g, p.id, [ta], [t]);
        if (ONW.dragonMadman) ONW.dragonMadman.before(g, p.id, [ta], [t]);   // 龍の狂人: 役職が変わる前に、実際に効く席で逆鱗を判定する   // モーゼス: コピー元に +1 してからコピー
        const seen = g.currentRoles[ta], got = ONW.copyRole(g, ta, p.id);   // コピーするのはその時点の役職（墓荒らしの後・怪盗の前）
        (g.doppelCopy = g.doppelCopy || {})[p.id] = seen;   // 実績用: コピーしようとした役職（追加記録のみ）
        const stolen = ONW.magician ? ONW.magician.trySteal(g, p.id, got, "doppelganger", "night") : false;   // 魔法使い: 変化後の役職を奪われる（奪われたら朝の連鎖能力は使えない。見た役職・演出はコピーした役職のまま。docs/magician.md）
        ONW.observeNote(g, p.id, [t], null, "doppelganger");
        ONW.newsNote(g, "doppelganger");
        g.nightLogsAll.push(ONW.watcher.hopLine(ch, `${rn(c.eff(p))} ${p.name}`, nameOf, (x) => `${x} をコピーしよう`, (x) => `${x} の役職をコピーしよう`, (x) => `${x} の役職をコピーし、${rn(got)} になりました。`) || `${rn(c.eff(p))} ${p.name} は ${nameOf(t)} をコピーし、${rn(got)} になりました。`);
        const dup = stolen ? null : dupOf(g, p.id);   // 酔っ払い・記憶喪失の双子をコピーした: 酔っ払い／「？？？」と出て実際にそうなる（相方は知らされない）
        c.hold(p.id, `${nameOf(t)} をコピーしました。あなたの新しい役職は「${dup ? dupName(dup) : rn(ONW.shownRole(got))}」です。${seen === "doppelganger" ? "（ドッペルゲンガーをコピーしたので村人になります）" : ""}`);
        const ga = ONW.mimic.gotAct(g, p.id, got);   // 模倣の人狼をコピーしたら、模倣先の能力を朝のうちに使える（「〜を模倣しました」の文は下の gotInfo → mimic_wolf.got が出す）
        if (!stolen && !dup && ONW.roleIsActive(ga)) { g.morningAct[p.id] = ga; }
        rev[p.id] = ONW.mimic.tag(g, p.id, got, { kind: "doppel", target: t, seen: ONW.shownRole(seen), role: dup ? dupCard(dup) : ONW.shownRole(got), dup });   // 選ばれた人のカードが双子でめくれ（気付ける）、自分のカードは酔っ払い／？？？で表になる
        if (!stolen && !dup) c.gotInfo(g, p, got, rev, { skipGrave: null, both: false, via: "コピーした従者" });   // 奪われたときは村人なので、変化後の役職の知らせは出さない。酔っ払い・記憶喪失になったときも相方の知らせは出さない
      },
    },
    morning: {
      run(c) {   // 墓荒らしが墓地から引いたドッペルゲンガー: 朝にコピーする（その時点の役職）
        if (!c.players.length) return null;
        const g = c.g, rn = c.rn, id = c.id, t = c.players[0];
        if (ONW.keymaster.aaBlocks(g, t)) return { lines: [ONW.keymaster.fail(g, id, "aa", "コピー", [t], `${c.label} ${c.me.name}`)], reveal: ONW.keymaster.failRev(g, id, id), nextChain: null, failed: true };   // A.A.: 朝のうち・酔い覚めも同じ
        if (ONW.keymaster.gate(g, id, [])) return { lines: [ONW.keymaster.fail(g, id, "self", "コピー", [], `${c.label} ${c.me.name}`)], reveal: ONW.keymaster.failRev(g, id, id), nextChain: null, failed: true };   // 朝のうち・酔い覚めにもロックは効く
        const ch = ONW.watcher.shiftChain(g, id, t), ta = ch.to;   // 静観者を選んだら、実際にコピーする相手は別の人（ずれた先がまた静観者ならさらに別の人。墓荒らしが引いたドッペル・酔い覚めでも同じ）
        if (!ta) return { lines: [ONW.watcher.noneLine("コピー")], reveal: null, nextChain: null, failed: true };
        if (g.currentRoles[ta] === "proxy_agent") return { lines: [`${c.nameOf(t)} をコピーしようとしましたが、コピーできませんでした。`], reveal: null, nextChain: null, failed: true };   // エージェントはコピーできない（1人まで。役職名は出さない）
        if (ONW.hack && ONW.hack.blocks(g.currentRoles[ta])) return { lines: [ONW.hack.fail(g, "doppel", `${c.label} ${c.me.name}`, c.nameOf(t))], reveal: ONW.hack.failRev("p:" + t), nextChain: null, failed: true };   // 銀狼のハッキングに阻まれてコピーできない（墓荒らしが引いたドッペル・酔い覚めでも同じ）
        if (ONW.moses) ONW.moses.before(g, id, [ta], [t]);
        if (ONW.dragonMadman) ONW.dragonMadman.before(g, id, [ta], [t]);   // 龍の狂人: 役職が変わる前に、実際に効く席で逆鱗を判定する   // モーゼス: コピー元に +1 してからコピー
        const seen = g.currentRoles[ta], got = ONW.copyRole(g, ta, id);
        (g.doppelCopy = g.doppelCopy || {})[id] = seen;   // 実績用: コピーしようとした役職（追加記録のみ）
        const stolen = ONW.magician ? ONW.magician.trySteal(g, id, got, "doppelganger", "auto") : false;   // 魔法使い: 変化後の役職を奪われる（奪われたら連鎖能力は使えない。docs/magician.md）
        const dup = stolen ? null : dupOf(g, id);   // 酔っ払い・記憶喪失の双子をコピーした: 酔っ払い／「？？？」と出て実際にそうなる
        const lines = [`${c.nameOf(t)} をコピーしました。あなたの新しい役職は「${dup ? dupName(dup) : rn(ONW.shownRole(got))}」です。${seen === "doppelganger" ? "（ドッペルゲンガーをコピーしたので村人になります）" : ""}`];
        g.nightLogsAll.push(ONW.watcher.hopLine(ch, `${c.label} ${c.me.name}`, c.nameOf, (x) => `${x} をコピーしよう`, (x) => `${x} の役職をコピーしよう`, (x) => `${x} の役職をコピーし、${rn(got)} になりました。`) || `${c.label} ${c.me.name} は ${c.nameOf(t)} をコピーし、${rn(got)} になりました。`);
        if (!dup) lines.push(...c.soberInfoLines(g, id, got, { via: "chain" }));   // 模倣の人狼をコピーしたら「〜を模倣しています。」もここに入る（mimic_wolf.soberLines）。バーテンダーをコピーしてもカクテルは渡らない。酔っ払い・記憶喪失になったときは相方の文を出さない
        const reveal = ONW.mimic.tag(g, id, got, { kind: "doppel", target: t, seen: ONW.shownRole(seen), role: dup ? dupCard(dup) : ONW.shownRole(got), dup });   // コピー演出（朝も、昼に酔いが覚めたときも出す）
        if (got === "persona" && ONW.persona) reveal.persona = ONW.persona.maskOf(g, id);   // ペルソナをコピーしたら、自分のカードに仮面が見えるように
        const ga = ONW.mimic.gotAct(g, id, got);   // 模倣の人狼をコピーしたら、模倣先の能力を使える
        return { lines, reveal, nextChain: !stolen && !dup && ONW.roleIsActive(ga) ? ga : null };
      },
      peek: (c) => c.soberPeek(c.g, c.id, c.g.currentRoles[c.id]),   // 昼に使った(墓荒らしが引いたドッペルを昼にコピーした)とき: コピーして手にした役職の演出（口封じの狂人なら対象のカードにミュートマーク など）
      after(c, res) {
        const g = c.g, id = c.id;
        if (res.nextChain) { g.morningAct[id] = res.nextChain; g.morningDone[id] = false; }
      },
    },
  });
})(window.ONW);
