/**
 * candlist.js — 候補リスト表示（人狼ガイド「現在の配役」・役職確認で共用）
 * ------------------------------------------------------------
 * シャッフラー／コスプレイヤー／クローン／ペルソナ／ラッキーブロック／模倣の人狼の
 * 役職詳細に「○○候補リスト」ボタンを出し、押すと背景透過の重ねメニューで
 * その役職の候補を陣営ごとに表示する。
 *
 * 候補は実行時の定義から直接引く（二重管理にしない）:
 *   シャッフラー     … ONW.shuffler.pool()（山札。BLOCKED・重複役職・OFFのベータ役職を除いた定義そのまま）
 *   コスプレイヤー   … ONW.cosplayer.pool()（山札。ELIGIBLE のうち Web版にある役職）
 *   クローン         … 思い込み候補の定義（js/roles/village/clone.js の isVillageRole:
 *                      村人陣営の全役職・クローン自身を除く。OFFのベータ役職は除く）
 *   ペルソナ         … 仮面候補の定義（js/roles/neutral/persona.js: 全役職から EXCLUDED を除く。
 *                      OFFのベータ役職は除く）
 *   ラッキーブロック … ONW.luckyBlock.candidates()（静的な候補プール。部屋ごとの変化先OFFまでは
 *                      絞らない。OFFのベータ役職は除く）
 *   模倣の人狼       … 模倣先の定義（js/roles/wolf/wolf/mimic_wolf.js: 村人・人狼陣営で
 *                      NON_MIMICABLE に無く、isSupported な役職。OFFのベータ役職は除く）
 *
 *   ONW.candList.buttonHtml(role) … その役職に候補リストがあればボタンHTML（ガイド・役職確認が使う）
 *   ONW.candList.open(role)       … 重ねメニューを開く
 *   ONW.candList.close()          … 閉じる（背景タップ・閉じるボタン・Esc）
 * ------------------------------------------------------------
 */
window.ONW = window.ONW || {};
(function (ONW) {
  const C = (ONW.candList = {});
  const esc = (s) => ONW.utils.esc(s);
  const info = (r) => ONW.roles.getInfo(r);
  /** OFFのベータ役職（アドオン設定）は候補に出さない（本体の各プールと同じ判定） */
  const betaOk = (r) => !ONW.addons || ONW.addons.roleEnabled(ONW.game, r);
  const TEAM_ORDER = ["village", "wolf", "third"];
  const TEAM_TITLE = { village: "村人陣営", wolf: "人狼陣営", third: "第三陣営", dup: "重複役職" };

  const DEFS = {
    shuffler: { label: "シャッフラー候補", list: () => (ONW.shuffler ? ONW.shuffler.pool() : []) },
    cosplayer: { label: "コスプレイヤー候補", list: () => (ONW.cosplayer ? ONW.cosplayer.pool() : []) },
    clone: { label: "クローン候補", list: () => ONW.roleIds().filter((r) => info(r).team === ONW.TEAM.VILLAGE && r !== "clone" && betaOk(r)) },
    persona: { label: "ペルソナ候補", list: () => (ONW.persona ? ONW.roleIds().filter((r) => !ONW.persona.EXCLUDED.has(r) && betaOk(r)) : []) },
    lucky_block: { label: "ラッキーブロック候補", list: () => (ONW.luckyBlock ? ONW.luckyBlock.candidates().filter(betaOk) : []) },
    mimic_wolf: {
      label: "模倣候補",
      list: () => (ONW.mimic ? ONW.roleIds().filter((r) => { const t = info(r).team; return (t === ONW.TEAM.VILLAGE || t === ONW.TEAM.WOLF) && !ONW.mimic.NON_MIMICABLE.has(r) && ONW.mimic.isSupported(r) && betaOk(r); }) : []),
    },
  };
  C.defs = DEFS;

  /** その役職に候補リストがあるか */
  C.has = (role) => !!DEFS[role];

  /** 候補の役職ID一覧（重複を除き、ゲーム内順に並べる） */
  C.listOf = (role) => {
    const d = DEFS[role];
    if (!d) return [];
    const seen = new Set();
    return ONW.sortByRoleOrder(d.list().filter((r) => ONW.ROLE_INFO[r] && !seen.has(r) && seen.add(r)));
  };

  /** 役職詳細に出すボタン（候補リストが無い役職では空文字） */
  C.buttonHtml = (role) => {
    const d = DEFS[role];
    return d ? `<button type="button" class="cand-btn" onclick="ONW.candList.open('${role}')">${d.label}リスト</button>` : "";
  };

  /** 候補リストの重ねメニューを開く（陣営ごとに候補名を並べる） */
  C.open = function (role) {
    const d = DEFS[role];
    if (!d) return;
    C.close();
    const list = C.listOf(role);
    const groups = TEAM_ORDER.map((t) => {
      const rs = list.filter((r) => info(r).team === t);
      if (!rs.length) return "";
      return `<section class="cand-group"><h4 class="cand-team t-${t}">${TEAM_TITLE[t]}（${rs.length}）</h4>
        <div class="cand-chips">${rs.map((r) => `<span class="cand-chip t-${t}">${esc(info(r).name)}</span>`).join("")}</div></section>`;
    }).join("");
    const wrap = document.createElement("div");
    wrap.id = "cand-overlay";
    wrap.innerHTML = `
      <div class="cand-box" role="dialog" aria-modal="true" aria-label="${d.label}リスト">
        <div class="cand-head"><span class="cand-title">${d.label}リスト（${list.length}）</span><button type="button" class="btn" onclick="ONW.candList.close()">閉じる</button></div>
        <div class="cand-body">${groups || `<p class="gd-empty">候補はありません。</p>`}</div>
      </div>`;
    wrap.addEventListener("click", (e) => { if (e.target === wrap) C.close(); });
    document.body.appendChild(wrap);
  };
  C.close = function () {
    const w = document.getElementById("cand-overlay");
    if (w) w.remove();
  };
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && document.getElementById("cand-overlay")) { C.close(); e.stopImmediatePropagation(); }
  }, true);
})(window.ONW);
