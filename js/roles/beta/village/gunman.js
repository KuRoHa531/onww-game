/**
 * gunman.js — ガンマン（ベータ役職・村人陣営）
 * ・夜に自分以外の1人を狙撃選択。朝に自身だけ狙撃演出（スコープ）。
 * ・昼時間のランダムなタイミングで0.5秒だけ、対象の本当の役職と属性・付与状態が全員に公開される。
 *   結果は情報欄に残らない（見逃したら終わり）。
 * ・ケミカル対象は1枚のカードで半分反転（優先度が高い方が上、反転時は逆）。
 *   重複バッジ（恋人❤・酔っ払い🍺/🍸・記憶喪失？）はそのバッジで、反転状態は反転した状態で表示。
 * ・上書きなどでガンマンがいなくなっても、狙撃した履歴があれば開示される。
 * ・墓荒らし・コスプレ・ドッペル・酔い覚め・ラッキーブロック経由でも発動する（連鎖）。
 *   昼に夜能力を使った場合でも、使ってから昼が終わるまでに必ず開示発動する。
 * ・デバッグモードオンのとき、ホストがガンマンの人のカードをダブルタップすると開示が即発動する。
 */
(function () {
  "use strict";
  const ID = "gunman";
  const DESC = "夜に自分以外の1人を狙撃します。昼時間のランダムなタイミングで、その人の本当の役職と属性、付与されている状態が0.5秒だけ全員に公開されます。結果は情報欄に残りません。";

  const shots = (g) => (g.gunmanShots = g.gunmanShots || []);
  const nameOf = (g, id) => ((g.players || []).find((p) => p.id === id) || {}).name || "?";
  const isCpu = (g, id) => !!((g.players || []).find((p) => p.id === id) || {}).isCpu;

  /** 開示時刻（昼の残り秒数）を決める。昼の10%〜90%経過のどこか。昼の途中で撃った場合は今から終わるまでの間 */
  function schedule(g, shot) {
    const total = (g.timers && g.timers.day) || 300;
    if (g.phase === ONW.PHASE.ONLINE_DAY && typeof g.remain === "number") {
      const remain = Math.max(1, g.remain);
      shot.fireRemain = Math.max(1, Math.floor(remain * (0.05 + Math.random() * 0.85)));
    } else {
      const elapsed = total * (0.1 + Math.random() * 0.8);   // 経過10%〜90%
      shot.fireRemain = Math.max(1, Math.floor(total - elapsed));
    }
    return shot;
  }

  /** 狙撃を記録する（履歴は上書き・死亡でも残る）。同じ人の未発動分は新しい狙撃に置き換える */
  function record(g, by, target, opts) {
    if (!by || !target || by === target) return null;
    const list = shots(g);
    const old = list.find((s) => s.by === by && !s.fired && !s.fake);
    if (old) { old.target = target; old.scopeShown = !!(opts && opts.scopeShown); return schedule(g, old); }
    const shot = { by, target, fired: false, fireRemain: null, scopeShown: !!(opts && opts.scopeShown) };
    list.push(shot);
    return schedule(g, shot);
  }

  /** 対象の「本当の役職と属性・付与状態」の開示ペイロード（発動時点の盤面で作る） */
  function payloadOf(g, target) {
    let roles = [g.currentRoles[target]];
    if (ONW.chemical && ONW.chemical.is(g, target)) {
      const rs = ONW.chemical.rolesOf(g, target);   // [優先カード, もう1枚]
      if (rs && rs.length > 1) roles = rs.slice(0, 2);
    }
    roles = roles.filter(Boolean);
    const revCount = ONW.reverser ? ONW.reverser.count(g, target) : 0;
    const badges = [];
    if (ONW.isLover && ONW.isLover(g, target)) badges.push("❤");
    if (g.drunkOverlay && g.drunkOverlay[target] && !(g.drunkRevealed && g.drunkRevealed[target])) badges.push(g.cocktailDrunk && g.cocktailDrunk[target] ? "🍸" : "🍺");
    if (g.amnesiaOverlay && g.amnesiaOverlay[target]) badges.push("？");
    const chips = [];
    if (revCount > 0) chips.push(revCount % 2 === 1 ? "反転中" : "反転" + revCount + "回");
    if (ONW.seal && ONW.seal.is(g, target)) chips.push("封印");
    if (g.keyLocks && g.keyLocks[target]) chips.push("ロック");
    if (Object.values(g.muzzleTargets || {}).includes(target)) chips.push("口封じ");
    if (ONW.shuffler && ONW.shuffler.tagged && ONW.shuffler.tagged(g, target)) chips.push("シャッフル済み");
    if (g.hackRole && g.hackRole[target]) chips.push("ハッキング");
    if (roles.includes("persona") && ONW.persona && ONW.persona.maskOf) { const m = ONW.persona.maskOf(g, target); if (m) chips.push("仮面:" + ONW.roles.getInfo(m).name); }
    if (roles.includes("clone") && ONW.clone && ONW.clone.thoughtOf) { const t = ONW.clone.thoughtOf(g, target); if (t) chips.push("思い込み:" + ONW.roles.getInfo(t).name); }
    if (roles.includes("mimic_wolf") && g.mimicRole && g.mimicRole[target]) chips.push("模倣:" + ONW.roles.getInfo(g.mimicRole[target]).name);
    return { target, roles, reversed: revCount % 2 === 1, badges, chips };
  }

  /** 1件開示する（全員へ。情報欄には残さない）。煙幕中は見えないまま消費される */
  function fire(ctx, shot) {
    if (!shot || shot.fired) return false;
    shot.fired = true;
    const g = ctx.g;
    if (shot.fake) {
      if (!isCpu(g, shot.by)) ctx.send(shot.by, { t: "gunmanreveal", ...shot.fakePayload });
      return true;
    }
    const payload = payloadOf(g, shot.target);
    ctx.sendAll(() => ({ t: "gunmanreveal", ...payload }));
    if (ctx.sendSpec) ctx.sendSpec({ t: "gunmanreveal", ...payload });
    return true;
  }

  /** 昼の毎秒: 時刻が来た狙撃を開示する。未設定（引き継ぎ・デバッグジャンプ）はここで時刻を決める */
  function tick(ctx, remain) {
    const g = ctx.g;
    shots(g).forEach((s) => { if (!s.fired && s.fireRemain == null) schedule(g, s); });
    // 複数同時は少しずらして1件ずつ（クライアント側でも順番に表示する）
    shots(g).filter((s) => !s.fired && remain <= s.fireRemain).forEach((s) => fire(ctx, s));
  }

  /** 昼が終わる直前: 未発動を全部開示する（昼に使った分も必ず発動させる保証） */
  function flush(ctx) {
    shots(ctx.g).filter((s) => !s.fired).forEach((s) => fire(ctx, s));
  }

  /** 朝の狙撃演出（自身だけ）。未表示の狙撃についてスコープを送る */
  function sendScopes(ctx) {
    const g = ctx.g;
    shots(g).forEach((s) => {
      if (s.fired || s.scopeShown) return;
      s.scopeShown = true;
      if (!isCpu(g, s.by)) ctx.send(s.by, { t: "gunmanscope", target: s.target });
    });
  }

  /** デバッグ: ガンマンの人のカードをダブルタップ → その人の未発動の狙撃を即開示 */
  function debugFire(ctx, by) {
    const s = shots(ctx.g).find((x) => x.by === by && !x.fired && !x.fake);
    return s ? fire(ctx, s) : false;
  }

  /** ハッキング思い込みの偽ガンマン: 本人の画面にだけ偽の開示が出る */
  function fakeRecord(g, by, target) {
    if (!by || !target) return;
    const list = shots(g);
    const pool = [...new Set([...Object.values(g.currentRoles || {}), ...(g.center || []).map((c) => (c && typeof c === "object" ? c.role : c))])].filter(Boolean);
    const role = pool.length ? pool[Math.floor(Math.random() * pool.length)] : "villager";
    const old = list.find((s) => s.by === by && !s.fired && s.fake);
    const shot = old || { by, fake: true };
    shot.target = target; shot.fired = false; shot.scopeShown = false;
    shot.fakePayload = { target, roles: [role], reversed: false, badges: [], chips: [] };
    if (!old) list.push(shot);
    schedule(g, shot);
  }

  ONW.gunman = { record, payloadOf, fire, tick, flush, sendScopes, debugFire, fakeRecord, shots };

  ONW.defineRole(ID, {
    info: { observe: "player", sealTarget: true, deck: 196, name: "ガンマン", team: ONW.TEAM.VILLAGE, wakeOrder: 44, sort: 79, desc: DESC },
    groups: { "transform:light_apostle": 196 },   // 光の使徒の変化候補○（作者決定 2026-12-27）
    uiNight: {
      action(X) {
        const { later, nowSel } = X;
        return `<p class="night-step__hint">上のテーブルから、狙撃する人の<strong>カード</strong>を押してください。（自分以外）<br>昼時間のランダムなタイミングで、その人の本当の役職が0.5秒だけ全員に公開されます。${later}</p>${nowSel("")}`;
      },
      chainReady: (np) => np === 1,
      chainHow: () => "狙撃する人の<strong>カード</strong>を押して（自分以外）",
    },
    stagePick: {},
    night: {
      kind: "seer", order: 61,   // 暴露狂人(60)のあと。狙撃を履歴に記録するだけ（開示は昼のランダムな時刻）
      complete: (np) => np === 1,
      normalize: (c, players) => ({ players: players.slice(0, 1), graves: [] }),
      resolve(c, p) {
        const g = c.g, target = c.selOf(p).players[0];
        if (!target) return;
        record(g, p.id, target);
        g.nightLogsAll.push(`${c.rn(c.eff(p))} ${p.name} は ${c.nameOf(target)} を狙撃しました。`);
        c.hold(p.id, `${c.nameOf(target)} を狙撃しました。`);
        ONW.observeNote(g, p.id, [target], null, c.eff(p));
        ONW.newsNote(g, c.eff(p));
      },
    },
    // 朝の連鎖（墓荒らし・コスプレ・ドッペル・酔い覚め・ラッキーブロック経由）でも同じ夜能力を使う。
    // 昼に使った場合もここを通る（開示は昼が終わるまでに必ず発動する）
    morning: {
      run(c) {
        const target = (c.players || [])[0];
        if (!target) return null;
        record(c.g, c.id, target, { scopeShown: true });
        if (!isCpu(c.g, c.id)) c.send(c.id, { t: "gunmanscope", target });
        return { lines: [`${nameOf(c.g, target)} を狙撃しました。`] };
      },
    },
    cpuNight: {
      order: 61, stage: "seer", chain: true,
      run(n, p, label, cur, rid) {
        const g = n.g, f = n.forced(p);
        const t = n.validPlayer(p, f.player) ? g.players.find((q) => q.id === f.player) : n.pick(g.players.filter((q) => q.id !== p.id));
        if (!t) return;
        record(g, p.id, t.id, { scopeShown: true });
        g.nightLogsAll.push(`${label} ${p.name} は ${t.name} を狙撃しました。`);
        n.hold(p.id, `${t.name} を狙撃しました。`);
        n.ob(p.id, [t.id]);
        n.nn(rid);
      },
    },
    // 結果開示は狙撃した相手だけ（役職は開示の瞬間に全員が見たものが全て。情報欄には残らない）
    coResult: {
      kind: "gunman", form: "target", targetLabel: "狙撃した相手",
      pickPlayer: (id, K) => [K.nameOf(id) + "を狙撃しました。", { kind: "gunman", target: id }, null, "disclose", K.nameOf(id) + "を狙撃"],
    },
    cpuClaim(k, g, p, r, i, c) {
      const s = shots(g).filter((x) => x.by === p.id && !x.fake).pop();
      if (!s) return false;
      c.co = ID;
      c.result = { short: nameOf(g, s.target) + "を狙撃", text: nameOf(g, s.target) + "を狙撃しました。", claim: { kind: ID, target: s.target } };
    },
    cpuLie: {
      role: ID, weight: 20, order: 79,
      claim(kit, g, p, others) {
        others = others || (g.players || []).filter((q) => q.id !== p.id);
        const t = others.length ? others[Math.floor(Math.random() * others.length)] : null;
        return t ? { co: ID, result: { short: t.name + "を狙撃", text: t.name + "を狙撃しました。", claim: { kind: ID, target: t.id } } } : { co: ID };
      },
    },
    achievements(g, id, won) {
      const fin = (g.currentRoles || {})[id];
      const chemSub = ONW.chemical && ONW.chemical.is(g, id) && ONW.chemical.rolesOf(g, id).includes(ID);
      if (fin !== ID && !chemSub) return [];
      return won ? [] : ["lose_gunman"];   // 初めて・勝利は共通判定（achievements-data の r/k）
    },
  });
})();
