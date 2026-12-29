/**
 * 黒鳥の狂人（こくちょうのきょうじん）: 狂人系・人狼陣営・ベータ役職（提案: 狐娃さん、調整: くろはっち 2026-12-28）。
 *   ・占い結果は人狼（seerSees: "werewolf"。黒子の狂人と同じ）。自認は黒鳥の狂人そのもの。
 *   ・夜に1人を選ぶ。対象の陣営は待機時間時点の最終盤面（優先カードの役職）で判定する。
 *     人狼陣営なら麻婆豆腐を付与して通常投票の票数を2票にし、村人陣営ならペンギンを付与して
 *     通常投票で票が滑る状態にする。第三陣営なら待機時間に本人へ失敗が通知される。
 *   ・付与は役職履歴に (+麻婆豆腐) / (+ペンギン) として付く（作者指定 2026-12-28:
 *     光の使徒→人狼→人狼(+麻婆豆腐)）。対象の役職が変わった場合は現時点の陣営に合わせた
 *     付与に切り替わる（人狼(+麻婆豆腐)→占い師(+ペンギン)。切り替えの通知は出さない）。
 *     昼中に付与した相手が途中で第三陣営になった場合は、その時点で失敗通知が全体に届く。
 *   ・黄泉で解除できる（付与された人を断ち切ると (+麻婆豆腐) / (+ペンギン) が消える）。
 *   ・渡せたかどうか（村人か人狼か）は黒鳥の狂人にも分からず、付与された側にも投票後まで届かない
 *     （結果発表の役職情報・夜行動結果で分かる）。付与は「人」につき、黒鳥の狂人が死亡・変化しても残る。
 *   ・通常投票でのみ動作する（妖狐投票・魔界公爵追放会議では2票もペンギンの滑りもしない。
 *     js/vote.js の weightOf / penguinOn が vote.mainVote とこの記録を見る）。
 *   ・麻婆豆腐の2票はメイヤー等と同じく「大きいほう」を取る（重なっても加算しない）。
 *     ペンギン付与は本物のペンギンと同じ滑り方（封印・酔い中は滑らない）。
 *   ・変化候補: 闇の化身○（groups）／模倣・ペルソナ・シャッフラー・ラッキーブロック○（除外登録なし）／
 *     光の使徒・銀色の影・コスプレ・クローン×。封印対象○（info.sealTarget）。
 *   ・墓荒らし・ドッペル・酔い覚め経由は morning.run（昼に使った場合はその場で判定し、
 *     第三陣営なら失敗文がその場で返る。村人・人狼の区別は返さない）。
 * 状態: g.blackBirdGrants = [{ by, target, kind: null（判定前）|"mapo"|"penguin"|"failed"|"cut", told,
 *   hist: [{ role, kind }]（役職履歴の付与イベント。kind null = 解除・失敗で札が消えた段階）, lastRole, cutKind, failedPublic }]
 */
(function (ONW) {
  const ID = "black_bird";
  const DESC = "夜に1人を選びます。\n対象が人狼陣営なら麻婆豆腐を付与して票数を2票にし、村人陣営ならペンギンを付与します。\n対象の役職が変わった場合は、現時点の陣営に合わせた付与に切り替わります。\n第三陣営の場合は失敗が通知されます。\n渡せたかどうかは分からず、付与は投票後に届きます。\n通常投票でのみ動作します。";
  const FAIL_TEXT = "第三陣営だったため、付与に失敗しました。";
  const nm = (g, id) => ((g.players || []).find((q) => q.id === id) || {}).name || "?";
  const grants = (g) => (g.blackBirdGrants = g.blackBirdGrants || []);

  /** 対象の現在の役職（優先カード） */
  const roleOf = (g, id) => (ONW.chemical && ONW.chemical.visibleRole ? ONW.chemical.visibleRole(g, id) : (g.currentRoles || {})[id]);
  /** 対象の陣営（優先カードの役職の陣営）: "wolf" | "village" | "third" */
  function teamOf(g, id) {
    const role = roleOf(g, id);
    const team = role && ONW.ROLE_INFO[role] && ONW.ROLE_INFO[role].team;
    return team === ONW.TEAM.WOLF ? "wolf" : team === ONW.TEAM.THIRD ? "third" : "village";
  }
  const kindOfTeam = (t) => (t === "wolf" ? "mapo" : t === "third" ? "failed" : "penguin");
  /** 役職履歴の付与イベントを積む（同じ役職・同じ札の連続は積まない） */
  function pushHist(g, grant, role, kind) {
    grant.hist = grant.hist || [];
    const last = grant.hist[grant.hist.length - 1];
    if (last && last.role === role && last.kind === kind) return;
    // at: その時点の役職履歴（roleTrail）の長さ。結果発表で段階の位置を合わせるのに使う
    grant.hist.push({ role, kind, at: (((g || {}).roleTrail || {})[grant.target] || []).length });
    grant.lastRole = role;
  }
  /** 付与の判定（待機時間・昼の使用時）。判定済みはそのまま。成功したら履歴に (+麻婆豆腐) / (+ペンギン) の段階を積む */
  function judge(g, grant) {
    if (!grant || grant.kind) return grant;
    // 実績「異物混入」: 対象が既に麻婆/ペンギン状態だった（本物のペンギン・麻婆の人狼・豆腐の人狼・別の黒鳥の狂人の付与済み）
    const trole = roleOf(g, grant.target);
    grant.contaminated = trole === "penguin" || trole === "mapo_wolf" || trole === "tofu_wolf"
      || grants(g).some((x) => x !== grant && x.target === grant.target && (x.kind === "mapo" || x.kind === "penguin"));
    grant.kind = kindOfTeam(teamOf(g, grant.target));
    if (grant.kind === "mapo" || grant.kind === "penguin") pushHist(g, grant, trole, grant.kind);
    return grant;
  }
  /**
   * 付与を現時点の対象に合わせ直す（作者指定 2026-12-28）。
   * 役職が変わっていたら履歴に新しい段階を積み、陣営が変わっていたら付与を切り替える（通知は出さない）。
   * 第三陣営になっていたら失敗にし、{ failed: true } を返す（昼中なら呼び出し側が全体へ失敗通知を出す）。
   * 黄泉で解除済み（cut）・失敗済みはそのまま。
   */
  function refresh(g, grant) {
    if (!grant || !grant.kind || grant.kind === "failed" || grant.kind === "cut") return null;
    const role = roleOf(g, grant.target), t = teamOf(g, grant.target);
    if (t === "third") {
      grant.kind = "failed";
      pushHist(g, grant, role, null);   // 札が消えた段階（履歴は …→第三陣営の役職。札なし）
      return { failed: true, grant };
    }
    const kind = kindOfTeam(t);
    if (role !== grant.lastRole || kind !== grant.kind) { grant.kind = kind; pushHist(g, grant, role, kind); }
    return null;
  }
  /** 全付与を合わせ直す。戻り値: 今回第三陣営になって失敗した付与の配列（全体通知用） */
  function refreshAll(g) {
    const failed = [];
    grants(g).forEach((x) => { const r = refresh(g, x); if (r && r.failed && !x.failedPublic) { x.failedPublic = true; failed.push(x); } });
    return failed;
  }
  /** 黄泉で解除: target に付いている付与を断ち切る。履歴は 人狼→人狼(+麻婆豆腐)→人狼 の形（札なしの段階を積む）。断ち切れたら true */
  function cutByYomi(g, target) {
    let hit = false;
    grants(g).forEach((x) => {
      if (x.target !== target || (x.kind !== "mapo" && x.kind !== "penguin")) return;
      x.cutKind = x.kind; x.kind = "cut";
      pushHist(g, x, roleOf(g, target), null);
      hit = true;
    });
    return hit;
  }
  /** 対象を選んだ記録（同じ人の未判定分は新しい対象に置き換える）。immediate ならその場で判定する */
  function record(g, by, target, immediate) {
    if (!by || !target || by === target) return null;
    const list = grants(g);
    let grant = list.find((x) => x.by === by && !x.kind);
    if (grant) grant.target = target;
    else { grant = { by, target, kind: null, told: false }; list.push(grant); }
    if (immediate) judge(g, grant);
    return grant;
  }
  /** 待機時間: 未判定分を判定する（失敗通知は settleMsg が出す）。判定済みは現時点に合わせ直す */
  function judgeAll(g) { grants(g).forEach((x) => { if (x.kind) refresh(g, x); else judge(g, x); }); }
  /** この人が麻婆豆腐を付与されているか（通常投票で2票。判定は vote.js が通常投票かどうかを見る。現時点の陣営で見る） */
  const hasMapo = (g, id) => grants(g).some((x) => x.target === id && (refresh(g, x), x.kind === "mapo"));
  /** この人がペンギンを付与されているか（通常投票で票が滑る。現時点の陣営で見る） */
  const hasPenguin = (g, id) => grants(g).some((x) => x.target === id && (refresh(g, x), x.kind === "penguin"));
  const kindLabel = (kind) => (kind === "mapo" ? "麻婆豆腐" : "ペンギン");
  /** 結果発表の役職情報の行 */
  function lines(g, nm2) {
    judgeAll(g);
    return grants(g).map((x) => x.kind === "mapo" || x.kind === "penguin"
      ? `${nm2(x.by)} は ${nm2(x.target)} に${kindLabel(x.kind)}を付与していました。`
      : x.kind === "cut"
        ? `${nm2(x.by)} は ${nm2(x.target)} に${kindLabel(x.cutKind)}を付与していましたが、黄泉に断ち切られました。`
        : `${nm2(x.by)} は ${nm2(x.target)} への付与に失敗していました。`);
  }
  /**
   * 結果発表の役職履歴へ付与の段階を入れる（作者指定 2026-12-28）。
   * 光の使徒→人狼→人狼(+麻婆豆腐) / 人狼(+麻婆豆腐)→占い師(+ペンギン) / 外れたら 人狼→人狼(+麻婆豆腐)→人狼。
   * segs は net.js buildResultObj の履歴段階（{ name, team, tags }）。rn = 役職名、teamOfRole = 役職の陣営。
   */
  function tagSegs(segs, g, id, rn, teamOfRole) {
    grants(g).filter((x) => x.target === id && (x.hist || []).length).forEach((x) => {
      let at = 0;   // 次のイベントを探し始める段階の位置
      x.hist.forEach((ev, i) => {
        const name = rn(ev.role), team = teamOfRole(ev.role);
        const tag = ev.kind ? { t: `(+${kindLabel(ev.kind)})`, k: ev.kind === "mapo" ? "blackbirdmapo" : "blackbirdpenguin" } : null;
        if (i === 0) {
          // 付与が付いた段階: 同じ役職の段階の直後に「役職(+麻婆豆腐)」を1段足す
          const base = (g.transformFrom || {})[id] ? 1 : 0;   // segs の先頭が変化前の役職かどうか
          let pos = typeof ev.at === "number" ? Math.min(base + ev.at, segs.length - 1) : -1;
          if (pos < 0 || segs[pos].name !== name) { pos = -1; for (let k = segs.length - 1; k >= 0; k--) if (segs[k].name === name) { pos = k; break; } }
          if (pos < 0) pos = segs.length - 1;
          const seg = { name, team, tags: tag ? [tag] : [] };
          segs.splice(pos + 1, 0, seg);
          at = pos + 2;
          return;
        }
        // 役職が変わった・外れた段階: その役職の段階を探して札を付け替える。無ければ足す
        let pos = -1;
        for (let k = at; k < segs.length; k++) if (segs[k].name === name) { pos = k; break; }
        if (pos < 0) {
          // 同じ役職のまま外れた場合もここに来る（人狼(+麻婆豆腐)→人狼）
          segs.splice(at, 0, { name, team, tags: tag ? [tag] : [] });
          at += 1;
          return;
        }
        if (tag && !(segs[pos].tags || []).some((t) => t.t === tag.t)) segs[pos].tags = [...(segs[pos].tags || []), tag];
        at = pos + 1;
      });
    });
    return segs;
  }

  /** 結果発表の付与演出用: 成功した付与だけ [{ id: 渡される人, name, kind: "mapo"|"penguin" }]（失敗・解除は演出なし） */
  function fxView(g, nm2) {
    judgeAll(g);
    return grants(g).filter((x) => x.kind === "mapo" || x.kind === "penguin").map((x) => ({ id: x.target, name: nm2(x.target), kind: x.kind }));
  }
  ONW.blackBird = { ID, DESC, FAIL_TEXT, record, judge, judgeAll, refresh, refreshAll, cutByYomi, teamOf, hasMapo, hasPenguin, lines, grants, fxView, tagSegs };

  ONW.defineRole(ID, {
    info: { observe: "player", sealTarget: true, deck: 197, name: "黒鳥の狂人", team: ONW.TEAM.WOLF, wakeOrder: 47, sort: 80, desc: DESC },
    seerSees: "werewolf",   // 占われたときに見える役職（人狼。黒子の狂人と同じ）
    groups: { mad: 3.02, "transform:dark_avatar": 40 },   // 狂人系（人狼判定には数えない。昇格はあり）・闇の化身の変化先
    uiNight: {
      action(X) {
        const { later, nowSel } = X;
        return `<p class="night-step__hint">上のテーブルから、付与する相手の<strong>カード</strong>を1人分押してください。（自分以外）<br>人狼陣営なら麻婆豆腐で2票、村人陣営ならペンギンで票が滑ります。第三陣営なら待機時間に失敗が通知されます。${later}</p>${nowSel("")}`;
      },
      chainReady: (np) => np === 1,
      chainHow: () => "付与する相手の<strong>カード</strong>を押して（自分以外）",
    },
    stagePick: {},
    night: {
      kind: "seer", order: 62,   // ガンマン(61)のあと。記録だけし、陣営の判定は待機時間（最終盤面）で行う
      complete: (np) => np === 1,
      normalize: (c, players) => ({ players: players.slice(0, 1), graves: [] }),
      resolve(c, p) {
        const g = c.g, target = c.selOf(p).players[0];
        if (!target || target === p.id) return;
        record(g, p.id, target);
        g.nightLogsAll.push(`${c.rn(c.eff(p))} ${p.name} は ${c.nameOf(target)} を選びました。`);
        c.hold(p.id, `${c.nameOf(target)} を選びました。`);
        ONW.observeNote(g, p.id, [target], null, c.eff(p));
        ONW.newsNote(g, c.eff(p));
      },
    },
    /** 朝の連鎖・酔い覚め: 昼に使った場合はその場で判定する（第三陣営の失敗だけ本人に分かる） */
    morning: {
      run(c) {
        const target = (c.players || [])[0];
        if (!target || target === c.id) return null;
        const day = c.g.phase === ONW.PHASE.ONLINE_DAY;
        const grant = record(c.g, c.id, target, day);
        const lines2 = [`${nm(c.g, target)} を選びました。`];
        if (day && grant && grant.kind === "failed") { grant.told = true; lines2.push(FAIL_TEXT); }
        return { lines: lines2 };
      },
    },
    /** 待機時間の判定（最終盤面で陣営を見る） */
    settlePre: { order: 65, run(c) { judgeAll(c.g); } },
    /** 待機時間: 第三陣営で失敗した本人にだけ失敗を通知する。エージェント代行のときは結果はエージェントだけが得るので、通知もエージェント側へ出す（クライアントには出さない） */
    settleMsg: { order: 65, run(c, p) {
      const g = c.g;
      judgeAll(g);
      if (!p || p.isCpu) return {};
      const P = ONW.proxyAgent;
      if (P && P.agentOf(g, p.id) && P.active(g, P.agentOf(g, p.id))) return {};   // クライアント本人には出さない（エージェント側で出す）
      const client = P && P.active(g, p.id) ? P.clientOf(g, p.id) : null;
      const byIds = client ? [p.id, client] : [p.id];
      const failed = grants(g).some((x) => byIds.includes(x.by) && x.kind === "failed" && !x.told);
      if (!failed) return {};
      grants(g).forEach((x) => { if (byIds.includes(x.by) && x.kind === "failed") x.told = true; });
      return { logs: [FAIL_TEXT], blackBirdFail: true };   // 待機時間に本人へ失敗バナーも出す（作者指定 2026-12-28。情報欄の文も残す）
    } },
    cpuNight: {
      order: 62, stage: "seer", chain: true,
      run(n, p, label, cur, rid) {
        const g = n.g, f = n.forced(p);
        const t = n.validPlayer(p, f.player) && f.player !== p.id ? g.players.find((q) => q.id === f.player) : n.pick(g.players.filter((q) => q.id !== p.id));
        if (!t) return;
        record(g, p.id, t.id, g.phase === ONW.PHASE.ONLINE_DAY);
        g.nightLogsAll.push(`${label} ${p.name} は ${t.name} を選びました。`);
        n.hold(p.id, `${t.name} を選びました。`);
        n.ob(p.id, [t.id]);
        n.nn(rid);
      },
    },
    coResult: {
      kind: "black_bird", form: "target", targetLabel: "選んだ相手",
      pickPlayer: (id, K) => [K.nameOf(id) + "を選びました。", { kind: "black_bird", target: id }, null, "disclose", K.nameOf(id) + "を選択"],
    },
    // 結果発表の演出（作者指定 2026-12-28）: 票数が出る前に、渡される人のカードのところに
    //   ペンギン（村人陣営・手を振る）か麻婆豆腐（人狼陣営）が現れる。スキップ時は clear で消え、最終形（票数バッジ）は通常どおり
    stageResult: {
      preCounts: { order: 5, run(R) {
        const fx = (R.res && R.res.blackBirdFx) || [];
        fx.forEach((f) => {
          const t0 = R.t;
          R.later(() => {
            R.setCap(`<div class="res-cap__t t-wolf">黒鳥の狂人</div><div>${R.esc(f.name)} に${f.kind === "mapo" ? "麻婆豆腐" : "ペンギン"}が渡されました</div>`);
            const t = R.$t && R.$t(), card = t && t.querySelector(`.tb-seat[data-k="p:${f.id}"] .tb-card`);
            if (!card || typeof document === "undefined") return;
            const r = card.getBoundingClientRect();
            const el = document.createElement("div");
            el.className = "bb-fx";
            el.style.left = `${r.left + r.width / 2}px`;
            el.style.top = `${r.top - 6}px`;
            el.innerHTML = f.kind === "mapo"
              ? `<div class="bb-fx__mapo"><em>🌶️</em><span>麻婆豆腐</span></div>`
              : `<div class="bb-fx__peng">${ONW.penguin && ONW.penguin.svg ? ONW.penguin.svg() : "🐧"}</div>`;
            document.body.appendChild(el);
            setTimeout(() => el.remove(), 2100);
          }, t0);
          R.t = t0 + 2200;
        });
      } },
      clear() { if (typeof document !== "undefined") document.querySelectorAll(".bb-fx").forEach((e) => e.remove()); },
    },
    achievements(g, id, won) {
      const out = [];
      if (grants(g).some((x) => x.by === id && x.contaminated && (x.kind === "mapo" || x.kind === "penguin" || x.kind === "cut"))) out.push("special_black_bird");   // 異物混入（黄泉で解除されても付与自体は成功していた）
      const fin = (g.currentRoles || {})[id];
      const chemSub = ONW.chemical && ONW.chemical.is(g, id) && ONW.chemical.rolesOf(g, id).includes(ID);
      if ((fin === ID || chemSub) && !won) out.push("lose_black_bird");   // 初めて・勝利は共通判定（achievements-data の r/k）
      return out;
    },
  });
})(window.ONW = window.ONW || {});
