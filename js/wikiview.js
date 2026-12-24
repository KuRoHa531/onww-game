/**
 * wikiview.js
 * ------------------------------------------------------------
 * 「ワンナイト人狼ガイド」を「ゲーム画面に重ねて」表示するオーバーレイ。
 * 本家(マイクラ版)の「ワンナイト人狼ガイド」と同じく、ゲーム中でも見られる。
 *
 *   ルーム設定  … 今のルームの設定(人数・タイマー・役職の詳細設定・システム設定・変化先の有無)。見るだけ
 *   現在の配役  … 今のルームに入っている役職と枚数(本家の「配役役職の説明」と同じ考え方)
 *   全役職      … 全役職の一覧(同梱している wiki/index.html?embed=1 を iframe で表示)
 *   シナジー    … 闇鍋シナジーの一覧(wiki/synergy.html?embed=1 を iframe で表示。ゲーム本体の最新のルールを直接読む)
 *
 * 画面(#app)は再描画されても、これは body 直下にあるので消えない。
 *
 *   ONW.wikiView.open(tab?)  … 開く(tab: "room" | "deck" | "all" | "synergy")
 *   ONW.wikiView.close()     … 閉じる(×ボタン / 外側タップ / Esc)
 *
 * 「全役職」側にあった「ウェブ版」絞り込みは、全役職の移植完了に伴い廃止した。
 * ------------------------------------------------------------
 */
window.ONW = window.ONW || {};

(function (ONW) {

  const wikiView = {};
  const WIKI_URL = "wiki/index.html?embed=1";
  const SYNERGY_URL = "wiki/synergy.html?embed=1";
  const RULES_URL = "wiki/rules.html?embed=1";
  const TABS = [["rules", "ルールまとめ"], ["room", "ルーム設定"], ["deck", "現在の配役"], ["all", "全役職"], ["synergy", "全シナジー"]];
  let root = null, frame = null, frame2 = null, frame3 = null, lastFocus = null, tab = null;
  const openRoles = new Set();   // 「現在の配役」で説明を開いている役職(再描画しても開いたままにする)

  const esc = (s) => ONW.utils.esc(s);
  const info = (r) => ONW.roles.getInfo(r);

  // ---------------------------------------------------------
  // 状態の判定
  // ---------------------------------------------------------
  const phase = () => ONW.game.phase;
  /** ルームの中(ロビー or オンラインの試合中)にいるか */
  const inRoom = () => { const p = phase(); return p === ONW.PHASE.LOBBY || String(p).indexOf("online_") === 0; };
  /** 昼の開始以降か(本家の canRevealTransformGuideDetails: 昼 or 終了後) */
  function afterDayStart() {
    const g = ONW.game, P = ONW.PHASE;
    if ([P.ONLINE_DAY, P.ONLINE_VOTE, P.ONLINE_RESULT].includes(g.phase)) return true;
    return g.phase === P.ONLINE_SPECTATE && [P.ONLINE_DAY, P.ONLINE_VOTE, P.ONLINE_RESULT].includes(g.specPhase);
  }

  // ---------------------------------------------------------
  // ルーム設定(見るだけ)
  // ---------------------------------------------------------
  const onoff = (v) => `<span class="gd-v ${v ? "gd-on" : "gd-off"}">${v ? "ON" : "OFF"}</span>`;
  const line = (label, value) => `<div class="gd-row"><span class="gd-l">${label}</span><span class="gd-r">${value}</span></div>`;
  const sec = (title, inner) => `<section class="gd-sec"><h3 class="gd-h">${title}</h3>${inner}</section>`;

  /** 重複役職の設定表示: 「2人（確率100%）」/ 0なら「なし」 */
  const dupText = (n, unit, kind) => (n > 0 ? `${n}${unit}（${unit === "組" ? "恋人になる" : "酔っ払いになる"}${ONW.assign.dupText(ONW.game, kind, n)}）` : "なし");
  /** ルーム設定タブ: アサイン設定の表示（ONなら、陣営の人数の範囲と、100%でない役職の確率） */
  function asgLines(g) {
    const A = ONW.assign, R = A.ranges(g), on = !!g.assignOn;
    if (!on) return line("アサイン設定", onoff(false));
    const circ = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩"];
    const ch = ONW.sortByRoleOrder(Object.keys(g.roleCounts || {}).filter((r) => (g.roleCounts[r] || 0) > 0 && Array.from({ length: g.roleCounts[r] }, (_, k) => A.chance(g, r, k)).some((v) => v !== 100)));
    return line("アサイン設定", onoff(true)) + A.TEAMS.map((t) => line(A.TEAM_NAME[t], `${R[t][0]}〜${R[t][1]}人`)).join("")
      + ch.map((r) => line(`${esc(info(r).name)}の出る確率`, Array.from({ length: g.roleCounts[r] }, (_, k) => `${circ[k] || k + 1}${A.chance(g, r, k)}%`).join(" "))).join("");
  }
  function roomHtml() {
    const g = ONW.game, P = ONW.PHASE;
    const cpu = g.cpuCount || 0;
    const humans = g.phase === P.LOBBY
      ? (g.lobbyPlayers || []).filter((p) => !p.spec).length
      : (g.players || []).filter((p) => !p.isCpu).length;
    const total = g.phase === P.LOBBY ? humans + cpu : (g.players || []).length;
    const t = g.timers || {};
    const off = g.transformOff || [];
    const TG = ONW.TRANSFORM_GROUPS;
    // 闇の化身の変化先は、人狼系と狂人系に分けて並べる（ルーム設定画面の「変化先の有無」と同じ）
    const MAD = ONW.MAD_KIND || [];
    const usable = (list) => (list || []).filter((r) => !ONW.addons || ONW.addons.roleEnabled(g, r));   // OFFのベータ役職はガイドの変化先にも出さない（本体の変化候補設定 ui.tfChipsHtml と同じ判定。js/addons.js）
    const tfBlocks = [
      { b: "light_apostle", label: "", list: usable(TG.light_apostle) },
      { b: "dark_avatar", label: "（人狼系）", list: usable(TG.dark_avatar).filter((r) => !MAD.includes(r)) },
      { b: "dark_avatar", label: "（狂人系）", list: usable(TG.dark_avatar).filter((r) => MAD.includes(r)) },
      { b: "silver_shadow", label: "", list: usable(TG.silver_shadow) },
      { b: "lucky_block", label: "", list: usable(ONW.luckyBlock ? ONW.luckyBlock.candidates() : []) },   // ラッキーブロック候補は独自プール（TRANSFORM_GROUPS に無い）
    ].filter((x) => x.list && x.list.length && (x.b !== "lucky_block" || !ONW.addons || ONW.addons.roleEnabled(g, "lucky_block")));   // ベータOFFのときはラッキーブロックのブロック自体を出さない
    // ガイドの変化候補は、陣営ごとに3列で「役職名 x1, 80%」と羅列する形（作者指示 2026-12-25。設定画面の変化候補一覧とは別で、こちらは見るだけ）。
    // 並びは%の高い順・同じ%はwiki順、OFFは0%で一番下。%ごとの区切り見出しはガイドだけに入れる（作者指示 2026-12-25）
    const tfRow = (b, r) => {
      const on = !off.includes(`${b}:${r}`);
      const weighted = ONW.roles && ONW.roles.TF_WEIGHT_BASES.includes(b);
      if (!weighted) return `<div class="gd-tf__row${on ? "" : " is-off"}"><span class="t-${info(r).team}">${esc(info(r).name)}</span> <span class="gd-tf__val">${on ? "ON" : "OFF"}</span></div>`;   // ラッキーブロックは確率・最大人数の設定が無いので有無だけ
      const pct = on ? ONW.roles.tfAdj(g, b, r) : 0;
      const mx = ONW.roles.tfMax(g, b, r);
      return `<div class="gd-tf__row${pct > 0 ? "" : " is-off"}"><span class="t-${info(r).team}">${esc(info(r).name)}</span> <span class="gd-tf__val">x${mx === Infinity ? "∞" : mx}, ${pct * 10}%</span></div>`;
    };
    const tfSub = (b, label, list) => {
      const weighted = ONW.roles && ONW.roles.TF_WEIGHT_BASES.includes(b);
      const pct = (r) => off.includes(`${b}:${r}`) ? 0 : ONW.roles.tfAdj(g, b, r);
      const sorted = weighted ? list.slice().sort((x, y) => pct(y) - pct(x) || ONW.roleRank(x) - ONW.roleRank(y)) : list;
      let prevPct = null;
      const rows = sorted.map((r) => {
        if (!weighted) return tfRow(b, r);   // ラッキーブロックは%が無いので区切りも入れない
        const p = pct(r);
        const head = p === prevPct ? "" : `<div class="gd-tf__pct">-${p * 10}%-</div>`;
        prevPct = p;
        return head + tfRow(b, r);
      }).join("");
      return `${label ? `<div class="gd-tf__sub">-${label}-</div>` : ""}${rows}`;
    };
    const tfCol = (team, title, base, subs) => {
      const inner = subs.map(([b, label, list]) => list && list.length ? tfSub(b, label, list) : "").join("");
      return inner ? `<div class="gd-tf__col"><div class="gd-tf__team t-${team}">${title}</div><div class="gd-tf__base">-${esc(info(base).name)}の変化先-</div>${inner}</div>` : "";
    };
    const blockOf = (b, label) => { const x = tfBlocks.find((y) => y.b === b && y.label === label); return x ? x.list : []; };
    const tf = `<div class="gd-tf__cols">${[
      tfCol("village", "村人陣営", "light_apostle", [["light_apostle", "", blockOf("light_apostle", "")]]),
      tfCol("wolf", "人狼陣営", "dark_avatar", [["dark_avatar", "人狼系", blockOf("dark_avatar", "（人狼系）")], ["dark_avatar", "狂人系", blockOf("dark_avatar", "（狂人系）")]]),
      tfCol("third", "第三陣営", "silver_shadow", [["silver_shadow", "", blockOf("silver_shadow", "")], ["lucky_block", "ラッキーブロックの変化先", blockOf("lucky_block", "")]]),
    ].join("")}</div>`;
    const seerMax = g.seerGraveCount ?? 2, fakeSeerMax = g.fakeSeerGraveCount ?? seerMax, madSeerMax = g.madSeerGraveCount ?? seerMax;
    return `
      <p class="gd-note">${g.phase === P.LOBBY ? "設定の変更はホストが、ロビーの「ルーム設定」から行います。" : "試合中は設定を変更できません(確認のみ)。"}</p>
      ${sec("人数設定", line("参加人数", `${total}人${cpu ? `（CPU ${cpu}人を含む）` : ""}`) + line("墓地の枚数", `${g.graveCount ?? 0}枚`) + line("CPU人数", `${cpu}人`))}
      ${sec("タイマー設定", line("役職配布(演出のあとの待ち)", `${t.deal ?? 5}秒`) + line("夜時間", `${t.night ?? "―"}秒`) + line("朝時間", `${t.morning ?? "―"}秒`) + line("待機時間", `${t.settle ?? 5}秒`) + line("昼・議論", `${t.day ?? "―"}秒`) + line("夕方・投票", `${t.vote ?? "―"}秒`))}
      ${sec("重複役職設定", ((!ONW.addons || ONW.addons.roleEnabled(g, "chemical")) ? line("ケミカル", dupText(g.chemicalCount, "人", "chemical")) : "") + ((!ONW.addons || ONW.addons.roleEnabled(g, "amnesia")) ? line("記憶喪失", dupText(g.amnesiaCount, "人", "amnesia")) : "") + line("酔っ払い", dupText(g.drunkCount, "人", "drunk")) + line("恋人", dupText(g.loverCount, "組", "lover")))}
      ${sec("役職設定（アサイン設定）", asgLines(g))}
      ${sec("役職設定（詳細設定）", line("占い師が占える墓地の枚数", `${seerMax}枚`) + line("偽占い師が占える墓地の枚数", `${fakeSeerMax}枚`) + line("狂った占い師が占える墓地の枚数", `${madSeerMax}枚`) + line("メイヤーの投票数", `${g.mayorVoteCount ?? 2}票`) + line("狂ったメイヤーの投票数", `${g.madMayorVoteCount ?? 2}票`) + line("煙幕: 能力対象のプレイヤー名を隠す", onoff(g.smokeHideAbility === true)) + line("煙幕: 投票対象のプレイヤー名を隠す", onoff(g.smokeHideVote === true)))}
      ${sec("システム設定", line("狂人昇格", onoff(g.fakeWolfWhenNoWolf)) + line("変化公開", onoff(g.revealTransforms)) + line("手動配役を変化公開に表示", onoff(g.revealManualRoles)) + line("勝利の乗っ取り演出", onoff(g.winLadderFx !== false)) + line("吹き出しチャット", onoff(g.bubbleChat === true)) + line("行動完了ボタン", onoff(g.actionDoneBtn === true)) + line("CPU AI議論(β版)", onoff(g.cpuAi === true)) + line("デバッグモード", onoff(g.debugOn)))}
      <section class="gd-sec gd-sec--tf"><h3 class="gd-h">変化候補一覧</h3>${tf}</section>`;
  }

  // ---------------------------------------------------------
  // 現在の配役(本家の「配役役職の説明」= getCurrentRoleDescriptionCounts と同じ考え方)
  //   ・配役設定の枚数を並べる
  //   ・変化公開ONで昼の開始以降なら、変化後の役職で数え直す
  //   ・変化公開OFFなら、光の使徒・闇の化身・銀色の影がいるとき「変化候補」も並べる
  // ---------------------------------------------------------
  const ORDER = {
    village: ONW.sortByRoleOrder(["light_apostle", "villager", "seer", "robber", "relic_robber", "troublemaker", "insomniac", "mason", "merlin", "wolf_dreamer", "spy", "cosplayer", "wolf_marked", "fox_marked", "keymaster", "straw_doll", "cat_sidhe", "baker", "star", "newspaper", "chicken", "mayor", "visitor", "queen", "tough_guy", "dictator", "exchanger", "penguin", "watchdog", "sheriff", "cursed_one", "thief", "sense_seer", "princess", "libra", "fake_seer", "poet", "major", "finger_reader", "gambler", "priest", "fairy", "aa", "goranshin", "steve", "icarus", "election_manager", "moses", "yomi", "carmen", "knight", "trailblazer", "hokma", "bartender", "psychologist", "clone", "whimsical_seer", "medium", "apprentice_seer", "lookout", "agitator", "bell_miko", "donut_shop", "hayatochiri", "screw_gum", "hunter", "necromancer", "counselor", "ren", "trap_master"]),
    wolf: ONW.sortByRoleOrder(["dark_avatar", "werewolf", "big_wolf", "lone_wolf", "white_wolf", "tofu_wolf", "forgetful_wolf", "assassin", "wolf_king", "mapo_wolf", "observer_wolf", "mind_wolf", "mimic_wolf", "eraser_wolf", "mirage_wolf", "silver_wolf", "command_wolf", "curse_wolf", "negi_wolf", "patch", "cat_pumpkin", "madman", "mad_seer", "cultist", "black_cat", "rebel_madman", "mad_queen", "black_wolf_madman", "mad_mayor", "seal_madman", "mad_exchanger", "tenacious_madman", "jester_madman", "smoke_madman", "mad_priest", "rat_madman", "ox_madman", "tiger_madman", "rabbit_madman", "dragon_madman", "snake_madman", "horse_madman", "sheep_madman", "monkey_madman", "rooster_madman", "dog_madman", "boar_madman", "mad_agitator", "crazy_donut_shop"]),
    third: ONW.sortByRoleOrder(["silver_shadow", "tanner", "love_tanner", "god", "opportunist", "amanojaku", "freeter", "servant", "winner", "loser", "doppelganger", "schrodinger_cat", "executioner", "gremlin", "pure_lover", "evil_woman", "cupid", "heartbreaker", "shuffler", "bounty_hunter", "fox", "fanatic", "balancer", "avenger", "prankster", "jester_bomber", "detective", "demon_duke", "martyr", "predictor", "reverser", "lawyer", "watcher", "vanity", "beggar", "magical_girl", "matthias", "chesed", "yokai_tanuki", "nanoka", "agent", "elfrinde", "hotaru", "mercenary", "thread_spinner", "magician", "wagerer", "persona", "multi_personality", "odd_one", "even_one", "jester_ghost", "telepathist", "copylist", "detective_ghost"]),
  };
  const TEAM_TITLE = { village: "村人陣営", wolf: "人狼陣営", third: "第三陣営", dup: "重複役職" };

  /** 観戦者（観戦ホスト含む）には全員の役職が specInfo で出ている。その場合は「現在の配役」も実際の役職で数える（作者指示 2026-12-06: 誰がどの役職か出た時点で、光の使徒などの変化後の役も見れてよい）。
   *  夜が明けて cur が出ていれば変化・交換後の役職、出ていなければ配られた役職（変化後の姿）で数える。参加者には specInfo が届かないので影響しない */
  function specActualCounts() {
    const g = ONW.game, info = g.specInfo;
    if (!info || !Array.isArray(info.players) || !info.players.length || !Array.isArray(info.center)) return null;
    const useCur = info.players.every((p) => p.cur) && info.center.every((c) => c.cur);
    const counts = {};
    const add = (r) => { if (r) counts[r] = (counts[r] || 0) + 1; };
    info.players.forEach((p) => { add(useCur ? p.cur : p.ini); if (p.chem) add(useCur ? p.chem.cur : p.chem.ini); });   // 観戦者の実配役: ケミカル2枚目も数える
    info.center.forEach((c) => add(useCur ? c.cur : c.ini));
    return Object.keys(counts).length ? { counts, cur: useCur } : null;
  }

  function deckCounts() {
    const g = ONW.game; let counts = {};
    const spec = specActualCounts();
    if (spec) return spec.counts;   // 観戦者: 実際の役職で数える（変化役へのまとめ・変化公開の組での数え直しはしない）
    // アサイン設定ON: ロビーでは「候補」（配役設定の枚数）、試合中は抽選後の枚数（候補全部を出すと、欠けた役職が分かってしまう）
    const inGame = g.phase !== ONW.PHASE.LOBBY, src = (inGame && (g.deckCnt || (g.specInfo && g.specInfo.dcnt))) || g.roleCounts || {};
    Object.entries(src).forEach(([r, n]) => { if (n > 0) counts[r] = n; });
    // 手動配役を変化公開に表示(マイクラ版 roleCountsForPreGameDisplay): 変化役でない役職は、陣営の変化役にまとめて数える。昼の開始後は変化公開の組(tfPairs)で本当の役職に数え直す
    if (g.revealTransforms && g.revealManualRoles) {
      const BASE = { village: "light_apostle", wolf: "dark_avatar", third: "silver_shadow" }, folded = {};
      Object.entries(counts).forEach(([r, n]) => { const k = ONW.TRANSFORM_GROUPS[r] ? r : (BASE[info(r).team] || BASE.village); folded[k] = (folded[k] || 0) + n; });
      counts = folded;
    }
    const tf = g.tfView;
    if (g.revealTransforms && afterDayStart() && tf && tf.mode === "reveal" && Array.isArray(tf.pairs)) {
      tf.pairs.forEach(({ b, a }) => {
        if (counts[b] > 0) { counts[b] -= 1; if (counts[b] <= 0) delete counts[b]; }
        counts[a] = (counts[a] || 0) + 1;
      });
    }
    return counts;
  }

  /** 「現在の配役」が本当の役職で数えられているか（変化公開ON かつ 昼の開始以降）。シナジー欄はこのときだけ出す（変化候補を並べている間に出すと、変化の結果が透けるため） */
  function deckIsRevealed() {
    const g = ONW.game, tf = g.tfView;
    const spec = specActualCounts();
    if (spec) return spec.cur;   // 観戦者: 夜明け後（cur が出ている）なら実際の配役で数えているので、シナジー欄も出す
    return !!(g.revealTransforms && afterDayStart() && tf && tf.mode === "reveal" && Array.isArray(tf.pairs));
  }
  /** 発動している闇鍋シナジー（現在の配役 counts に「出たら」の役職がいるもの）。新しい通信は作らず、画面に出している配役と ONW.roles.synergyRules() / ONW.SYNERGY_COUNT_RULES から計算する。
   *  プレイヤー名・「実際に足されたか」は出さない。そのかわり、いまの配役に出ている対象の役職（✔/✘・枚数）は出す */
  function synergyHtml(counts) {
    if (!ONW.roles || !ONW.roles.synergyRules || !ONW.SYNERGY_COUNT_RULES) return "";
    const g = ONW.game, revealed = deckIsRevealed(), lobby = phase() === ONW.PHASE.LOBBY;   // 通常のシナジーは変化の結果が透けないよう判明後だけ出すが、確率系（ONW.SYNERGY_SPECIAL）はロビー（配役設定を見ている段階）でも「抽選前」として出す（追加指示 2026-12-10）。試合中の未公開段階では出さない
    if (!revealed && !lobby) return "";
    const has = (r) => counts[r] > 0, tm = (r) => info(r).team;
    const chip = (r, extra) => `<span class="gd-syn-chip t-${tm(r)}">${esc(info(r).name)}${extra || ""}</span>`;
    const rows = [];
    if (revealed) ONW.roles.synergyRules().filter((r) => has(r.trigger)).forEach((r) => {
      const m = new Map(); r.required.forEach((id) => m.set(id, (m.get(id) || 0) + 1));
      const req = ONW.sortByRoleOrder([...m.keys()]).map((id) => { const n = counts[id] || 0, ok = n >= m.get(id); return `<span style="${ok ? "" : "opacity:.4"}">${chip(id, (m.get(id) > 1 ? ` ×${m.get(id)}` : "") + (ok ? " ✔" : " ✘"))}</span>`; }).join("");   // いまの配役に出ているか（✔=出ている / ✘=出ていない）
      rows.push({ key: r.trigger, html: `<div class="gd-syn-row"><div class="gd-syn-lh"><small>出たら</small>${chip(r.trigger)}</div><span class="gd-syn-ar">→</span><div class="gd-syn-rh">${req}</div></div>` });
    });
    if (revealed) ONW.SYNERGY_COUNT_RULES.filter((c) => c.always ? (c.anyOf || []).some(has) : has(c.trigger)).forEach((c) => {
      const txt = [c.min > 0 ? `合計${c.min}枚以上` : "", c.max != null ? `${c.max}枚まで` : ""].filter(Boolean).join("・");
      const chips = ONW.sortByRoleOrder((c.anyOf || []).slice()).map((id) => chip(id)).join("");
      const key = c.trigger || (c.anyOf || [])[0];
      const presentIds = ONW.sortByRoleOrder((c.anyOf || []).filter((id) => counts[id] > 0));   // 現在の配役にいる対象の役職（トリガー本人は数えない）
      const total = presentIds.reduce((a, id) => a + counts[id], 0);
      const presentHtml = `<div class="gd-syn-now"><span class="gd-syn-lab">現在の配役にいる対象: 計${total}枚${c.min > 0 ? `（最低${c.min}枚${total >= c.min ? " ✔" : " ✘"}）` : ""}</span><div>${presentIds.length ? presentIds.map((id) => chip(id, counts[id] > 1 ? ` ×${counts[id]}` : "")).join("") : "<small>なし</small>"}</div></div>`;
      const when = c.always ? `<small>常に</small><span class="gd-syn-always">適用</span>` : `<small>出たら</small>${chip(c.trigger)}`;
      rows.push({ key, html: `<div class="gd-syn-row"><div class="gd-syn-lh">${when}</div><span class="gd-syn-ar">→</span><div class="gd-syn-rh"><span class="gd-syn-lab">${esc(c.label)}（${esc(txt)}）</span>${presentHtml}${(c.anyOf || []).length > 8 ? `<details class="gd-syn-more"><summary>対象の役職（${c.anyOf.length}）</summary><div>${chips}</div></details>` : `<div>${chips}</div>`}</div></div>` });
    });
    // 確率・専用ステップのシナジー（ONW.SYNERGY_SPECIAL）。この試合で発動したかどうかは game.synLottery の記録から出す（ロビーでは抽選前と分かる表示にする）
    const LOTKEY = { medium_pack: "medium", hakamori_pair: "hakamori", silver_gum: "silverGum", seer_whim_sub: "seerSub", black_fox_hunter: "blackFoxHunter", cinderella_magician: "cinderellaMagician" };
    const badge = (sp) => {
      if (sp.id === "seer_exclusive" || sp.id === "black_fox_exclusive") return "";   // 同居不可・排他は抽選ではなく常時のルールなので、発動/未発動の区別は付けない
      if (lobby && !revealed) return `<span class="gd-syn-state is-pend">抽選前（試合開始時に抽選）</span>`;
      const rec = (g.synLottery || {})[LOTKEY[sp.id]];
      if (!rec) return `<span class="gd-syn-state is-na">この試合では対象外</span>`;
      if (sp.id === "medium_pack" && rec.kind === "already") return `<span class="gd-syn-state is-off">未発動（最初から成立していた）</span>`;
      if (!rec.fired) return `<span class="gd-syn-state is-off">未発動</span>`;
      const det = sp.id === "hakamori_pair" ? (rec.mode === "one" ? `（${esc(info(rec.role).name)}だけ出た）` : "（どちらも出なかった）") : sp.id === "medium_pack" && rec.kind === "fate" ? "（開拓者の運命を固定）" : "";
      return `<span class="gd-syn-state is-on">発動${det}</span>`;
    };
    (ONW.SYNERGY_SPECIAL || []).filter((sp) => has(sp.trigger) || (sp.anyOf || []).some(has)).forEach((sp) => {
      const trig = [sp.trigger, ...(sp.anyOf || [])].filter((r, i, a) => a.indexOf(r) === i), bd = badge(sp);
      rows.push({ key: sp.trigger, html: `<div class="gd-syn-row"><div class="gd-syn-lh"><small>出たら</small>${trig.map((r) => chip(r)).join("")}</div><span class="gd-syn-ar">→</span><div class="gd-syn-rh"><span class="gd-syn-lab">${esc(sp.label)}</span>${bd ? ` ${bd}` : ""}<div class="gd-syn-note">${esc(sp.text)}</div></div></div>` });
    });
    if (!rows.length) return "";   // 発動しているシナジーが無ければ、見出しごと出さない
    const order = ONW.sortByRoleOrder([...new Set(rows.map((x) => x.key))]);
    const body = ["village", "wolf", "third"].map((t) => {
      const list = rows.filter((x) => (info(x.key).team === t || (t === "third" && !["village", "wolf"].includes(info(x.key).team)))).sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
      return list.length ? `<h4 class="gd-syn-t t-${t}">${TEAM_TITLE[t]}</h4>${list.map((x) => x.html).join("")}` : "";
    }).join("");
    return `<section class="gd-sec gd-syn"><h3 class="gd-h">${revealed ? "発動した闇鍋シナジー" : "闇鍋シナジー（確率系）"}</h3>${body}</section>`;
  }

  function deckHtml() {
    const g = ONW.game, counts = deckCounts();
    const baseCounts = { ...counts };   // 酔っ払い・恋人（重複役職）を足す前の、役職だけの配役
    const totalRoles = Object.values(counts).reduce((a, b) => a + b, 0);
    if (g.chemicalCount > 0 && (!ONW.addons || ONW.addons.roleEnabled(g, "chemical"))) counts.chemical = g.chemicalCount;
    if (g.amnesiaCount > 0 && (!ONW.addons || ONW.addons.roleEnabled(g, "amnesia"))) counts.amnesia = g.amnesiaCount;
    if (g.drunkCount > 0) counts.drunk = g.drunkCount;
    if (g.loverCount > 0) counts.lover = g.loverCount;   // 重複役職（配役の枚数には数えないが、構成には出す）
    const grave = Math.max(0, Number(g.graveCount) || 0);
    if (totalRoles <= 0) return `<p class="gd-empty">現在配役されている役職はありません。</p>`;

    // 変化候補(変化公開OFFのとき。すでに配役にいる役職は除く)
    const cands = [];
    if (!g.revealTransforms) {
      ["light_apostle", "dark_avatar", "silver_shadow"].forEach((b) => {
        if (!(counts[b] > 0)) return;
        ONW.roles.enabledTargets(g, b).forEach((r) => { if (!counts[r] && !cands.includes(r)) cands.push(r); });
      });
    }

    const rowOf = (r, tagHtml) => {
      const i = info(r);
      return `<details class="gd-role" ${openRoles.has(r) ? "open" : ""} ontoggle="ONW.wikiView._tg('${r}',this.open)">
        <summary><span class="gd-name t-${i.team}">${esc(i.name)}</span>${tagHtml}</summary>
        <div class="gd-desc">${esc(ONW.roleDesc(r, g) || i.desc || "説明はありません。")}</div>${ONW.candList ? ONW.candList.buttonHtml(r) : ""}</details>`;
    };
    const teamBlock = (team) => {
      const list0 = [...ORDER[team]];
      Object.keys(ONW.ROLE_INFO).forEach((r) => { if (info(r).team === team && r !== "drunk" && r !== "lover" && r !== "amnesia" && r !== "chemical" && !list0.includes(r)) list0.push(r); });   // 重複役職は別枠
      const list = ONW.sortByRoleOrder(list0);   // 全部、基準の並び(ONW.ROLE_ORDER)
      const have = list.filter((r) => counts[r] > 0);
      const cand = list.filter((r) => cands.includes(r));
      if (!have.length && !cand.length) return "";
      return `<section class="gd-team t-${team}"><h3 class="gd-h">${TEAM_TITLE[team]}</h3>
        ${have.map((r) => rowOf(r, `<span class="gd-n">×${counts[r]}</span>`)).join("")}
        ${cand.map((r) => rowOf(r, `<span class="gd-n gd-n--cand">変化候補</span>`)).join("")}</section>`;
    };
    // 重複役職（第三陣営の外に、独立したグループとして出す）
    const dupBlock = () => (counts.chemical > 0 || counts.amnesia > 0 || counts.drunk > 0 || counts.lover > 0) ? `<section class="gd-team t-dup"><h3 class="gd-h">重複役職</h3>
        ${counts.chemical > 0 ? rowOf("chemical", `<span class="gd-n">×${counts.chemical}人</span><span class="gd-n gd-n--cand">${ONW.assign.dupText(g, "chemical", counts.chemical)}</span>`) : ""}${counts.amnesia > 0 ? rowOf("amnesia", `<span class="gd-n">×${counts.amnesia}人</span><span class="gd-n gd-n--cand">${ONW.assign.dupText(g, "amnesia", counts.amnesia)}</span>`) : ""}${counts.drunk > 0 ? rowOf("drunk", `<span class="gd-n">×${counts.drunk}人</span><span class="gd-n gd-n--cand">${ONW.assign.dupText(g, "drunk", counts.drunk)}</span>`) : ""}${counts.lover > 0 ? rowOf("lover", `<span class="gd-n">×${counts.lover}組</span><span class="gd-n gd-n--cand">${ONW.assign.dupText(g, "lover", counts.lover)}</span>`) : ""}</section>` : "";
    return `
      <p class="gd-summary">${g.assignOn && g.phase === ONW.PHASE.LOBBY ? `アサイン設定ON <b>候補${totalRoles}枚 → ${Math.max(0, (g.villageSize || 0))}人村 / 墓地${grave}枚の${Math.max(0, (g.villageSize || 0)) + grave}枚を抽選</b>` : `現在の配役設定 <b>${Math.max(0, totalRoles - grave)}人村 / 墓地${grave}枚 / 役職${totalRoles}枚</b>`}</p>
      <p class="gd-note">${g.assignOn && g.phase === ONW.PHASE.LOBBY ? "アサイン設定がONなので、ここに出ているのは配役の「候補」です（ゲーム開始のときに抽選され、選ばれなかった役職は結果で「欠け」になります）。" : "現在の配役に含まれる役職です。"}役職名を押すと説明が開きます。${!g.revealTransforms && cands.length ? "「変化候補」は、変化役の変化先として出る可能性がある役職です。" : ""}${g.revealTransforms && !afterDayStart() && !specActualCounts() ? (g.revealManualRoles ? "手動配役を変化公開に表示する設定がONなので、各役職は変化役にまとめて表示しています。本当の役職は昼の開始時に反映されます。" : "変化公開がONなので、変化後の役職は昼の開始時に反映されます。") : ""}</p>
      ${["village", "wolf", "third"].map(teamBlock).join("")}${dupBlock()}${synergyHtml(baseCounts)}`;
  }

  // ---------------------------------------------------------
  // 画面の組み立て
  // ---------------------------------------------------------
  function build() {
    root = document.createElement("div");
    root.className = "wikiv";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-label", "ワンナイト人狼ガイド");
    root.innerHTML = `
      <div class="wikiv__box">
        <div class="wikiv__bar">
          <span class="wikiv__title">📖 ワンナイト人狼ガイド</span>
          <button class="wikiv__close" type="button" aria-label="閉じる" title="閉じる">✕</button>
        </div>
        <div class="wikiv__tabs wikiv__tabs--top" role="tablist">
          ${TABS.filter(([k]) => k === "rules").map(([k, l]) => `<button class="wikiv__tab" type="button" role="tab" data-tab="${k}">${l}</button>`).join("")}
        </div>
        <div class="wikiv__tabs" role="tablist">
          ${TABS.filter(([k]) => k !== "rules").map(([k, l]) => `<button class="wikiv__tab" type="button" role="tab" data-tab="${k}">${l}</button>`).join("")}
        </div>
        <div class="wikiv__body">
          <iframe class="wikiv__frame" data-pane="rules" title="ルールまとめ"></iframe>
          <div class="wikiv__pane" data-pane="room"></div>
          <div class="wikiv__pane" data-pane="deck"></div>
          <iframe class="wikiv__frame" data-pane="all" title="全役職"></iframe>
          <iframe class="wikiv__frame" data-pane="synergy" title="全シナジー"></iframe>
        </div>
      </div>`;
    document.body.appendChild(root);
    frame = root.querySelector('.wikiv__frame[data-pane="all"]');
    frame2 = root.querySelector('.wikiv__frame[data-pane="synergy"]');
    frame3 = root.querySelector('.wikiv__frame[data-pane="rules"]');

    root.querySelector(".wikiv__close").addEventListener("click", wikiView.close);
    root.querySelectorAll(".wikiv__tab").forEach((b) => b.addEventListener("click", () => wikiView.setTab(b.getAttribute("data-tab"))));

    // 外側(暗い部分)をタップで閉じる。中で押してから外で離しただけでは閉じない
    let downOnBackdrop = false;
    root.addEventListener("pointerdown", (e) => { downOnBackdrop = e.target === root; });
    root.addEventListener("click", (e) => { if (e.target === root && downOnBackdrop) wikiView.close(); });

    // Esc(ゲーム側にフォーカスがある時 / iframe 内で押された時の通知)
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && wikiView.isOpen()) wikiView.close(); });
    window.addEventListener("message", (e) => {
      if (((frame && e.source === frame.contentWindow) || (frame2 && e.source === frame2.contentWindow) || (frame3 && e.source === frame3.contentWindow)) && e.data && e.data.onwWiki === "close") wikiView.close();
    });
  }

  function paint() {
    if (!root) return;
    root.querySelectorAll(".wikiv__tab").forEach((b) => {
      const on = b.getAttribute("data-tab") === tab;
      b.classList.toggle("on", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    root.querySelectorAll("[data-pane]").forEach((p) => p.classList.toggle("on", p.getAttribute("data-pane") === tab));
    if (tab === "rules") {
      if (!frame3.getAttribute("src")) frame3.setAttribute("src", RULES_URL);   // 初回だけ読み込む
      return;
    }
    if (tab === "all") {
      if (!frame.getAttribute("src")) frame.setAttribute("src", WIKI_URL);   // 初回だけ読み込む
      return;
    }
    if (tab === "synergy") {
      if (!frame2.getAttribute("src")) frame2.setAttribute("src", SYNERGY_URL);   // 初回だけ読み込む
      return;
    }
    const pane = root.querySelector(`[data-pane="${tab}"]`);
    const html = inRoom()
      ? (tab === "room" ? roomHtml() : deckHtml())
      : `<p class="gd-empty">${tab === "room" ? "ルーム設定" : "現在の配役"}は、ルームに入ると見られます。<br>役職の一覧は「全役職」で確認できます。</p>`;
    if (pane.__html === html) return;   // 変わっていなければ触らない(スクロール位置を保つ)
    pane.__html = html;
    pane.innerHTML = html;
  }

  wikiView.setTab = function (t) {
    if (!TABS.some(([k]) => k === t)) return;
    tab = t;
    paint();
  };
  wikiView._tg = (r, open) => { if (open) openRoles.add(r); else openRoles.delete(r); };

  wikiView.isOpen = () => !!root && root.classList.contains("open");

  wikiView.open = function (t) {
    if (!root) build();
    if (t && TABS.some(([k]) => k === t)) tab = t;
    else if (!tab) tab = inRoom() ? "deck" : "all";
    if (!inRoom() && tab !== "all" && tab !== "synergy" && tab !== "rules") tab = "all";   // ルームの外では「ルールまとめ」「全役職」「全シナジー」から
    paint();
    lastFocus = document.activeElement;
    root.classList.add("open");
    root.querySelector(".wikiv__close").focus({ preventScroll: true });
  };

  wikiView.close = function () {
    if (!root) return;
    root.classList.remove("open");
    if (lastFocus && lastFocus.focus) { try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* 無視 */ } }
    lastFocus = null;
  };

  // 開いている間に、設定・配役・変化公開が変わったら追従させる(ゲームの画面が更新されるたびに確認)
  if (ONW.ui && ONW.ui.render) {
    const baseRender = ONW.ui.render;
    ONW.ui.render = function () {
      const r = baseRender.apply(this, arguments);
      if (wikiView.isOpen()) paint();
      return r;
    };
  }
  // 変化公開や配役の更新(コボード等)は ui.render を通らないことがあるので、開いている間だけ軽く見張る
  setInterval(() => { if (wikiView.isOpen() && tab !== "all" && tab !== "synergy") paint(); }, 1000);

  wikiView.__deckCounts = deckCounts;   // テスト用に公開
  ONW.wikiView = wikiView;

})(window.ONW);
