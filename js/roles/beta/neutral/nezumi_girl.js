/**
 * ねずみ娘（ねずみむすめ）: 第三陣営のベータ役職（作者仕様 2026-12-17。元ネタは人狼ジャッジメント）。
 *   ・初期役職時点で単独第三陣営のプレイヤーを全員知る（夜にその人のカードがめくれる。
 *     酔い覚め・墓荒らし・ドッペルゲンガー・コスプレイヤー経由で手にしたときは、その直後にめくれる）。
 *   ・単独第三陣営が勝利すると追加勝利する（vote.js）。
 *   ・単独第三陣営は上書きされない（グレムリン・抹消・少佐・マティアス・乞食・冒涜者・黒狐など。
 *     入れ替えは行われる。シャッフラー変化は上書きだが失敗しない＝作者仕様）。
 *     上書き失敗の文言は「ねずみ娘に守られていて、失敗しました。」で、対象のカードが
 *     ねずみ耳の女の子の面（stage.js の __nezumi）でめくれる。少佐だけは通知なし。
 *   ・現世に単独第三陣営がいないとき、墓地のねずみ娘は墓荒らし・パッチで盗めない（同じ文言で失敗）。
 *   ・シナジー: ねずみ娘が現世にいるとき、単独第三が必ず現世にいる（roles.js の個数ルール。
 *     冒涜者→妖狐と同じ playersOnly + swapFromGrave）。
 *   ・変化候補（作者指定 2026-12-17）: 銀色の影○（groups）・ペルソナ○（第三陣営の構造）／
 *     シャッフラー×（shuffler.js の BLOCKED）・ラッキーブロック×（lucky_block.js の NAMED_EXCLUDED）。
 *   ・「単独第三陣営」の定義は天啓者の単独勝利リスト（17役職。作者確定 2026-12-13）と同じにする
 *     （案として報告済み。妖狐陣営・恋人陣営の相方役職は含めない）。
 *   ・守りの判定は「ねずみ娘のカードが盤面（現世・墓地）に残っている間」有効（案として報告済み。
 *     ねずみ娘自身が上書きされて消えたら守りも終わる）。
 *   ・実績: 作者指定が無いので追加しない。
 */
(function (ONW) {
  const ID = "nezumi_girl";
  const SOLO_ROLES = (ONW.oracle && ONW.oracle.SOLO_ROLES) || ["prankster", "wagerer", "shuffler", "watcher", "detective", "predictor", "demon_duke", "bounty_hunter", "balancer", "tanner", "love_tanner", "executioner", "thread_spinner", "god", "lawyer", "yokai_tanuki", "fox"];
  const FAIL_TEXT = "ねずみ娘に守られていて、失敗しました。";
  const rn = (r) => (ONW.ROLE_INFO[r] || {}).name || "?";
  const nm = (g, id) => ((g.players || []).find((q) => q.id === id) || {}).name || "?";
  const cardsOf = (g, id, initial) => (ONW.chemical ? ONW.chemical.rolesOf(g, id, !!initial) : [(initial ? (g.initialRoles || {}) : (g.currentRoles || {}))[id]]);
  const hasCard = (g, id, r) => cardsOf(g, id, false).includes(r);

  /** 初期役職時点で単独第三陣営だったプレイヤー [{ id, role }]（ケミカルはどちらかのカード。自分は除く） */
  const initialSolo = (g, selfId) => (g.players || []).filter((p) => p.id !== selfId)
    .map((p) => ({ id: p.id, role: cardsOf(g, p.id, true).find((r) => SOLO_ROLES.includes(r)) }))
    .filter((x) => x.role);
  const textOf = (g, list) => (list.length
    ? `単独第三陣営: ${list.map((x) => `${nm(g, x.id)}（${rn(x.role)}）`).join("、")}`
    : "単独第三陣営はいません。");

  /** ねずみ娘のカードが盤面に残っているか（現世の席・墓地のどちらか） */
  const exists = (g) => !!g && ((g.players || []).some((p) => hasCard(g, p.id, ID)) || (g.center || []).includes(ID));
  /** その席がいま単独第三陣営を持っているか（ケミカルはどちらかのカード） */
  const isSoloSeat = (g, id) => !!g && !!id && cardsOf(g, id, false).some((r) => SOLO_ROLES.includes(r));
  /** 現世に単独第三陣営がいるか */
  const soloPresent = (g) => (g.players || []).some((p) => isSoloSeat(g, p.id));
  /**
   * 上書きがねずみ娘に守られて失敗するか。newRole がいまのカードと同じなら上書きにならないので失敗しない。
   * シャッフラー変化（shufflerPlace）はここを通さない（作者仕様: 失敗しない）。
   */
  const protects = (g, id, newRole) => exists(g) && isSoloSeat(g, id) && !(newRole && cardsOf(g, id, false).includes(newRole));
  /** 墓地のねずみ娘が盗めないか（現世に単独第三がいないときだけ。作者仕様） */
  const graveBlocked = (g, idx) => !!g && (g.center || [])[idx] === ID && !soloPresent(g);
  /** 上書き失敗の演出（対象のカードがねずみ耳の女の子の面でめくれる） */
  const failRev = (key) => ({ kind: "peek", items: [{ k: key, role: "__nezumi" }] });

  const cpuLearn = (g, id, k) => initialSolo(g, id).forEach((x) => { k.infoOf(g, id).known[x.id] = x.role; });

  ONW.nezumiGirl = { ID, SOLO_ROLES, FAIL_TEXT, initialSolo, textOf, exists, isSoloSeat, soloPresent, protects, graveBlocked, failRev };

  ONW.defineRole(ID, {
    info: { deck: 194, name: "ねずみ娘", team: ONW.TEAM.THIRD, wakeOrder: null, sort: 77,
      desc: "初期役職時点で単独第三陣営のプレイヤーが全員分かります。\n単独第三陣営が勝利すると追加勝利します。\nねずみ娘がいるとき単独第三陣営は上書きされず\n単独第三陣営がいないときねずみ娘は墓地から盗られません。" },
    groups: { "transform:silver_shadow": 21.6 },   // 銀色の影の変化先（冒涜者21.5の直後。作者指定 2026-12-17）
    uiNight: {
      idle(X) {
        if (X.logs) return null;
        return `<p class="night-step__hint">あなたに夜の行動はありません。<br>初期役職時点で単独第三陣営のプレイヤーが全員分かります。</p>`;
      },
    },
    // 夜の演出(stage.js が g.nezumiReveal を受け取って 700ms 後に呼ぶ): 単独第三の人のカードが順に表になる → 夜時間の間ずっと開いたまま（背徳者・共有者と同じ）
    stageNight: {
      order: 32, field: "nezumiReveal",
      run(list, SK) {
        const { later, paint, G } = SK;
        (list || []).forEach((x, i) => later(() => {
          const k = `p:${x.id}`;
          if (G().phase !== ONW.PHASE.ONLINE_NIGHT) return;
          SK.up[k] = x.role; SK.glow[k] = true;
          if (SK.loveMate && SK.loveMate.id === x.id) SK.lov[k] = true;
          if (!SK.nightKeys.includes(k)) SK.nightKeys.push(k);
          paint(G());
        }, i * 380));
      },
    },
    // 昼に酔いが覚めたねずみ娘: 単独第三の人のカードがめくれて、しばらくして裏に戻る
    stageSober: { list: { order: 6, run(sp, list) { (sp.nezumi || []).forEach((x) => list.push([`p:${x.id}`, x.role, true])); } } },
    cpuInit: cpuLearn, cpuLearn,
    cpuVoteExclude: (k, g, p, q, i) => SOLO_ROLES.includes(i.known[q.id]),   // CPU: 知っている単独第三には投票しない（背徳者が妖狐に入れないのと同じ）
    cpuClaim(k, g, p, r, i, c) { const pl = k.coverLie(g, p, r); c.co = pl.co; c.result = pl.result; },
    nightMsg(c, p) {
      const g = c.g, list = initialSolo(g, p.id);
      return { text: textOf(g, list), nezumiMates: list.length ? list : null };   // 夜の始まりに、単独第三の人のカードが表になる
    },
    got(c, p, got, rev, opts) {
      const t = ONW.roleKit.gotTools(c, p, rev, opts), g = c.g, list = initialSolo(g, p.id);
      c.hold(p.id, textOf(g, list));
      t.both(t.eff());
      t.setPeek(list.map((x) => ({ k: `p:${x.id}`, role: x.role })), 380);   // 手にした直後に、単独第三の人のカードがめくれる（作者仕様）
    },
    soberLines(c, id) { return [textOf(c.g, initialSolo(c.g, id))]; },
    soberPeek(c, id) {
      const list = initialSolo(c.g, id);
      return list.length ? { nezumi: list } : {};
    },
    // 結果開示(COボタン): 知っている単独第三を選んで確定する（背徳者と同じ形）
    coResult: { kind: ID, form: "partners", partnerHint: "単独第三陣営を選んでください。いなければそのまま確定します。", noneLabel: "単独第三はいないで確定",
      partnersDone: (sel, K) => [sel.length ? "単独第三陣営は " + sel.map((id) => K.nameOf(id)).join("、") + " でした。" : "単独第三陣営はいませんでした。", { kind: ID, targets: sel }, null, "disclose", sel.length ? sel.map((id) => K.nameOf(id) + " → 単独第三").join("、") : "単独第三なし"] },
  });
})(window.ONW = window.ONW || {});
