/**
 * wiki.js
 * ------------------------------------------------------------
 * ワンナイト人狼ガイド「全役職」ページ(wiki/index.html)の表示ロジック。
 * データは js/wiki-data.js の window.ONW_WIKI_ROLES を使う。
 * 元データ(アドオンの state.js)から機械的に転記したものなので、
 * ここでは表示・検索・絞り込み・並び替えだけを行い、内容の書き換えはしない。
 * ------------------------------------------------------------
 */
(function () {
  const roles = window.ONW_WIKI_ROLES || [];

  const TEAM_LABEL = {
    village: "村人陣営",
    wolf: "人狼陣営",
    third: "第三陣営",
    dup: "重複役職",
  };

  const SORT_LABEL = {
    kana: "五十音順",
    impl: "ゲーム内順",
  };

  const SEARCH_SCOPE_DEFS = [
    { id: "name", label: "役職名・読み" },
    { id: "desc", label: "役職説明" },
    { id: "achievement", label: "実績名" },
  ];

  /** カタカナをひらがなに寄せる(読み検索で「いかろす」でも「イカロス」に当てるため) */
  function toHira(str) {
    return String(str).replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  }

  // ゲーム内順での大分類: 村人 → 人狼 → 狂人 → 第三陣営 → 重複役職（一番下）。
  // (「陣営なし」は廃止。ドッペルゲンガーは第三陣営として扱う)
  // team="wolf" の中で「人狼」と「狂人」をさらに分けるための一覧
  // (アドオン utils.js の isRealWolfRole / isMadRole と同じ内訳)。
  const REAL_WOLF_KEYS = new Set([
    "WEREWOLF", "BIG_WOLF", "LONE_WOLF", "WHITE_WOLF", "TOFU_WOLF", "NEGI_WOLF", "FORGETFUL_WOLF",
    "ASSASSIN", "WOLF_KING", "MAPO_WOLF", "CAT_PUMPKIN", "OBSERVER_WOLF", "MIND_WOLF", "MIMIC_WOLF",
    "ERASER_WOLF", "MIRAGE_WOLF", "SILVER_WOLF", "COMMAND_WOLF", "CURSE_WOLF", "SAM", "PATCH",
  ]);
  const MAD_KEYS = new Set([
    "MADMAN", "MAD_SEER", "CULTIST", "BLACK_CAT", "CRAZY_DONUT_SHOP", "EXPOSED_MADMAN", "MUZZLE_MADMAN",
    "REBEL_MADMAN", "MAD_QUEEN", "BLACK_WOLF_MADMAN", "MAD_MAYOR", "SEAL_MADMAN", "RAT_MADMAN", "OX_MADMAN",
    "TIGER_MADMAN", "RABBIT_MADMAN", "DRAGON_MADMAN", "SNAKE_MADMAN", "HORSE_MADMAN", "SHEEP_MADMAN",
    "MONKEY_MADMAN", "ROOSTER_MADMAN", "DOG_MADMAN", "BOAR_MADMAN", "MAD_EXCHANGER", "TENACIOUS_MADMAN",
    "JESTER_MADMAN", "SMOKE_MADMAN", "MAD_PRIEST", "MAD_AGITATOR",
  ]);

  function implCategoryOf(role) {
    if (role.team === "dup") return 4; // 重複役職はゲーム内順では一番下（作者指示 2026-12-12）
    if (role.team === "village") return 0;
    if (role.key === "SAM") return 3; // サムは人狼陣営だが特殊: 実装順ではホタルの直後(第三と同じ並びに入れる)
    if (role.team === "wolf") return MAD_KEYS.has(role.key) ? 2 : 1; // 1:人狼 2:狂人
    return 3; // third（ドッペルゲンガーもここに含まれる）
  }

  // --- 変化候補（バッジ・絞り込み・候補リスト共用）----------------------
  // 判定は手書き一覧ではなく、ゲーム本体の実データから引く（二重管理にしない）:
  //   光の使徒・闇の化身・銀色の影 … ONW.TRANSFORM_GROUPS（役職ファイルの groups から集まる）
  //   ペルソナ・コスプレイヤー・シャッフラー・ラッキーブロック・模倣・クローン
  //     … ONW.candList.listOf()（js/candlist.js が各役職のプール定義から引く）
  // 本体のスクリプトは loadGameDefs() が ../index.html の script 一覧から必要な分だけ
  // 読み込む（役職ファイルが増えても wiki 側の並びを直す必要はない）。
  // wiki は資料なので、ベータ役職は ON 扱いで候補に入れる（βマーク・絞り込みと同じ前提）。
  // バッジの表示範囲（作者指定 2026-12-25）: teams がある変化役職はその陣営の役職にだけ出す
  // （銀=第三のみ、闇=人狼のみ、光・コスプレ・クローン=村人のみ、模倣=村人・人狼のみ）。
  // ペルソナ・シャッフラー・ラッキーブロックは全陣営（重複役職含む）に表示する。
  const TRANSFORM_DEFS = [
    { id: "light_apostle", label: "光の使徒", short: "光", teams: ["village"] },
    { id: "dark_avatar", label: "闇の化身", short: "闇", teams: ["wolf"] },
    { id: "silver_shadow", label: "銀色の影", short: "銀", teams: ["third"] },
    { id: "persona", label: "ペルソナ", short: "ペルソナ" },
    { id: "cosplayer", label: "コスプレイヤー", short: "コスプレ", teams: ["village"] },
    { id: "shuffler", label: "シャッフラー", short: "シャッフラー" },
    { id: "lucky_block", label: "ラッキーブロック", short: "ラッキー" },
    { id: "mimic_wolf", label: "模倣の人狼", short: "模倣", teams: ["village", "wolf"] },
    { id: "clone", label: "クローン", short: "クローン", teams: ["village"] },
  ];
  const candSets = new Map();   // 変化役職ID -> 候補の役職ID Set（読み込み後に埋まる）
  let candLoaded = false;
  // コピリストだけ wiki-data の id が copyist でゲーム内IDが copylist（synergy.js と同じ対応）。
  // 吸収しないと候補バッジ・絞り込み・候補リストからコピリストだけ漏れる。
  const gameIdOf = (role) => (role.id === "copyist" ? "copylist" : role.id);
  const isCandidateOf = (defId, role) => candLoaded && candSets.has(defId) && candSets.get(defId).has(gameIdOf(role));
  const isShuffleCandidate = (role) => isCandidateOf("shuffler", role);
  const isMimicCandidate = (role) => isCandidateOf("mimic_wolf", role);
  const isCosplayCandidate = (role) => isCandidateOf("cosplayer", role);
  const isLuckyCandidate = (role) => isCandidateOf("lucky_block", role);

  // --- 候補リスト（役職詳細の「○○候補リスト」ボタン → 背景透過の重ねメニュー）---
  const CAND_LIST_DEFS = Object.fromEntries(TRANSFORM_DEFS.map((d) => [d.id, { label: `${d.label}候補リスト` }]));

  /** ゲーム本体の定義（役職ファイル等）を読み込んで候補集合を埋める。失敗したらバッジは出さない */
  async function loadGameDefs() {
    try {
      const res = await fetch("../index.html", { cache: "no-cache" });
      if (!res.ok) return;
      const html = await res.text();
      const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1])
        .filter((src) => /^(js\/(state|roleorder|utils|roles|candlist)\.js|js\/roles\/)/.test(src));
      // 役職ファイルは200本近くある。1本ずつ順番に待つとスマホ回線では
      // バッジが出るまで20秒以上かかり、出ていないように見える（作者報告 2026-12-25）。
      // async=false で並行ダウンロードしつつ、実行順は index.html の並びのまま保つ。
      // 1本失敗しても全体を諦めず、読めた分で候補を出す。
      await Promise.all(srcs.map((src) => new Promise((resolve) => {
        const el = document.createElement("script");
        el.async = false;
        el.src = "../" + src;
        el.onload = resolve;
        el.onerror = resolve;
        document.head.appendChild(el);
      })));
      const ONW = window.ONW || {};
      if (ONW.addons) ONW.game = { addonsOn: ONW.addons.betaRoles().map((r) => "beta:" + r) };
      for (const d of TRANSFORM_DEFS) {
        const list = (ONW.TRANSFORM_GROUPS && ONW.TRANSFORM_GROUPS[d.id])
          || (ONW.candList ? ONW.candList.listOf(d.id) : []);
        candSets.set(d.id, new Set(list));
      }
      candLoaded = true;
      buildFilters();
      render();
    } catch (e) { /* 読み込めなければバッジなしで表示する */ }
  }

  // --- ベータ役職の判定（絞り込み・βマーク共用）--------------------------
  // 情報源はゲーム本体のアドオン登録表(../js/addons.js の ONW.addons)に一本化する。
  // wiki の key はゲームの役職IDの大文字形なので、登録表の役職IDを大文字化して照合する。
  // ベータ役職が増えたら登録表に自動で追随し、wiki 側に一覧を持つ必要はない。
  const BETA_KEYS = new Set(
    ((window.ONW && window.ONW.addons && window.ONW.addons.betaRoles()) || []).map((id) => String(id).toUpperCase())
  );
  function isBetaRole(role) { return BETA_KEYS.has(role.key); }

  const FILTER_DEFS = [
    { id: "all", label: "すべて", test: () => true },
    { id: "village", label: TEAM_LABEL.village, test: (r) => r.team === "village" },
    { id: "wolf", label: TEAM_LABEL.wolf, test: (r) => r.team === "wolf" },
    { id: "third", label: TEAM_LABEL.third, test: (r) => r.team === "third" },
    { id: "dup", label: TEAM_LABEL.dup, test: (r) => r.team === "dup" },
    { id: "beta", label: "ベータ役職", test: isBetaRole },
    { id: "shuffle", label: "シャッフル候補", test: isShuffleCandidate },
    { id: "mimic", label: "模倣候補", test: isMimicCandidate },
    { id: "cosplay", label: "コスプレ候補", test: isCosplayCandidate },
    { id: "lucky", label: "ラッキーブロック候補", test: isLuckyCandidate },
  ];
  const FILTER_BY_ID = Object.fromEntries(FILTER_DEFS.map((f) => [f.id, f]));

  // ゲーム内オーバーレイ(?embed=1)として開かれている時の見た目調整 + Escで閉じる合図
  const isEmbed = /[?&]embed=1(&|$)/.test(location.search);
  if (isEmbed) {
    document.body.classList.add("is-embed");
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (isCandOpen()) { closeCandList(); return; }   // 候補リストが開いている間は、まずそちらだけ閉じる
      if (window.parent !== window) window.parent.postMessage({ onwWiki: "close" }, "*");
    });
  }

  // --- 候補リストの重ねメニュー（背景透過。×・背景タップ・Escで閉じる） ---
  let candOverlay = null;
  function isCandOpen() { return !!candOverlay && !candOverlay.hidden; }
  function ensureCandOverlay() {
    if (candOverlay) return candOverlay;
    candOverlay = document.createElement("div");
    candOverlay.className = "cand-overlay";
    candOverlay.hidden = true;
    candOverlay.innerHTML = `
      <div class="cand-box" role="dialog" aria-modal="true" aria-label="候補リスト">
        <div class="cand-head">
          <span class="cand-title"></span>
          <button class="cand-close" type="button" aria-label="閉じる">✕</button>
        </div>
        <div class="cand-body"></div>
      </div>`;
    candOverlay.querySelector(".cand-close").addEventListener("click", closeCandList);
    candOverlay.addEventListener("click", (e) => { if (e.target === candOverlay) closeCandList(); });
    document.body.appendChild(candOverlay);
    return candOverlay;
  }
  function openCandList(key) {
    const def = CAND_LIST_DEFS[key];
    if (!def) return;
    const ov = ensureCandOverlay();
    const set = candSets.get(key) || new Set();
    const list = sortRoles(roles.filter((r) => set.has(gameIdOf(r))));
    ov.querySelector(".cand-title").textContent = `${def.label}（${list.length}）`;
    ov.querySelector(".cand-body").innerHTML = ["village", "wolf", "third"].map((t) => {
      const rs = list.filter((r) => r.team === t);
      if (!rs.length) return "";
      return `<section class="cand-group">
        <h3 class="cand-team cand-team--${t}">${TEAM_LABEL[t]}（${rs.length}）</h3>
        <div class="cand-chips">${rs.map((r) => `<button class="cand-chip cand-chip--${t}" type="button" data-jump="${r.key}">${escapeHtml(r.name)}</button>`).join("")}</div>
      </section>`;
    }).join("") || `<p class="wiki-empty">候補はありません。</p>`;
    ov.querySelectorAll("[data-jump]").forEach((btn) => {
      btn.addEventListener("click", () => { closeCandList(); jumpToRole(btn.dataset.jump, (roles.find((r) => r.id === key) || {}).key); });
    });
    ov.hidden = false;
    document.body.style.overflow = "hidden";
  }
  function closeCandList() {
    if (!candOverlay) return;
    candOverlay.hidden = true;
    document.body.style.overflow = "";
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isCandOpen()) closeCandList();
  });

  const state = {
    query: "",
    filter: "all",
    sort: "impl",
    sortPanelOpen: false,
    filterPanelOpen: false,
    openKeys: new Set(),
    openAchievements: new Set(),
    searchScopes: new Set(["name"]),
  };

  // 「五十音順」= wiki-data.js の元々の並び順(配列インデックス)。
  // 「ゲーム内順」= アドオンのROLE_ORDER(役職選択画面の並び)を示すorderフィールド。
  const kanaIndexByKey = {};
  roles.forEach((r, i) => { kanaIndexByKey[r.key] = i; });

  // --- 役職名リンク(Wikipedia式): 説明文中の他役職の名前を、その役職のカードへ飛べるリンクにする ---
  // 名前が長い順に並べて正規表現にする(「封印の狂人」が「狂人」より先に一致するように)。
  const ROLE_KEY_BY_NAME = new Map(roles.map((r) => [r.name, r.key]));
  const ROLE_NAMES_BY_LEN = [...ROLE_KEY_BY_NAME.keys()].sort((a, b) => b.length - a.length);
  const ROLE_NAME_RE = new RegExp(ROLE_NAMES_BY_LEN.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");

  // 複合語の一部になっている役職名はリンクしない(「妖狐投票」の妖狐、「人狼判定」の人狼など、
  // 一つの単語の途中を割ってしまうため)。判定は2段構え:
  // (1) 複合語そのもの(前置きの修飾語と一体のもの・固有のゲーム用語)
  const COMPOUND_WORDS = ["精神", "壊滅開拓者", "模倣保安官", "昇格狂人", "魔界公爵追放会議"];
  // (2) 役職名に直結すると一語になる接尾辞(「〜以外」「〜本人」「〜自身」のような
  //     後置きの言い回しは一語ではないので対象にしない)
  const COMPOUND_SUFFIXES = ["陣営", "投票", "判定", "結果", "状態", "系", "役", "能力", "側", "目線", "勝利", "執行死"];
  function isEmbeddedInCompound(src, start, end) {
    for (const w of COMPOUND_WORDS) {
      let i = src.indexOf(w);
      while (i !== -1) {
        if (start >= i && end <= i + w.length) return true;
        i = src.indexOf(w, i + 1);
      }
    }
    return COMPOUND_SUFFIXES.some((s) => src.startsWith(s, end));
  }

  /** 説明文をHTML化する。他役職の名前はリンク、自分の名前と複合語の一部は素のまま */
  function linkifyDesc(text, selfKey) {
    const src = String(text);
    let out = "", last = 0;
    for (const m of src.matchAll(ROLE_NAME_RE)) {
      const key = ROLE_KEY_BY_NAME.get(m[0]);
      if (key === selfKey) continue; // 自分の名前はリンクにしない
      if (m[0] === "神" && src[m.index - 1] === "精") continue; // 「精神」の神は役職ではない
      if (src[m.index + m[0].length] === "陣") continue; // 「村人陣営」「人狼陣営」の陣営名は役職ではない（2026-11-28 作者報告）
      if (isEmbeddedInCompound(src, m.index, m.index + m[0].length)) continue; // 複合語の一部はリンクにしない（2026-12-10 作者報告「妖狐投票」）
      out += escapeHtml(src.slice(last, m.index));
      out += `<a class="wiki-role-link" href="#role-${key}" data-role-link="${key}">${escapeHtml(m[0])}</a>`;
      last = m.index + m[0].length;
    }
    return out + escapeHtml(src.slice(last));
  }

  // 役職リンクで移動した履歴(戻るボタン用)。リンクで飛んだときだけ積む
  const navStack = [];
  const $back = document.getElementById("wiki-back");
  function syncBackBtn() { if ($back) $back.hidden = navStack.length === 0; }
  if ($back) {
    $back.addEventListener("click", () => {
      const prev = navStack.pop();
      syncBackBtn();
      if (prev) jumpToRole(prev);
    });
  }

  /** 役職リンクの飛び先: 検索・絞り込みを解除してカードを開き、スクロールして光らせる。fromKey は移動元の役職(戻る用) */
  function jumpToRole(key, fromKey) {
    if (!roles.some((r) => r.key === key)) return;
    if (fromKey && fromKey !== key) { navStack.push(fromKey); syncBackBtn(); }
    state.query = "";
    $search.value = "";
    if (state.filter !== "all") { state.filter = "all"; buildFilters(); }
    state.openKeys.add(key);
    render();
    const el = document.getElementById(`role-${key}`);
    if (el) {
      // 飛び先のカードの一番上が、画面の一番上(固定バーのすぐ下)に来る位置まで滑らかに移動する
      const bar = document.querySelector(".wiki-controls");
      const barH = bar ? bar.getBoundingClientRect().height : 0;
      const y = el.getBoundingClientRect().top + window.scrollY - barH;
      window.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
      // 光らせるのはスクロールが着いてから(着く前に始めると見えないうちに終わる)
      let flashed = false;
      const flash = () => {
        if (flashed) return;
        flashed = true;
        el.classList.add("wiki-card--flash");
        setTimeout(() => el.classList.remove("wiki-card--flash"), 2500);
      };
      window.addEventListener("scrollend", flash, { once: true });
      setTimeout(flash, 900);
    }
    if (window.history && history.replaceState) history.replaceState(null, "", `#role-${key}`);
  }

  const $list = document.getElementById("wiki-list");
  const $empty = document.getElementById("empty-state");
  const $count = document.getElementById("role-count");
  const $filters = document.getElementById("team-filters");
  const $sortToggle = document.getElementById("sort-toggle");
  const $search = document.getElementById("search-input");
  const $searchScope = document.getElementById("search-scope");
  const $sortPanelToggle = document.getElementById("sort-panel-toggle");
  const $sortPanel = document.getElementById("sort-panel");
  const $filterPanelToggle = document.getElementById("filter-panel-toggle");
  const $filterPanel = document.getElementById("filter-panel");

  function buildFilters() {
    // 該当役職が無くなる絞り込み(例: 候補が1役もいない候補系)は出さない。
    // ただしベータ役職は、登録がまだ無くても入口として常に出す(選ぶと「該当なし」になる)
    const visible = FILTER_DEFS.filter((f) => f.id === "all" || f.id === "beta" || roles.some((r) => f.test(r)));
    if (!visible.some((f) => f.id === state.filter)) state.filter = "all";
    $filters.innerHTML = visible
      .map((f) => `<button class="wiki-filter ${f.id === state.filter ? "active" : ""}" data-filter="${f.id}">${f.label}</button>`)
      .join("");

    $filters.querySelectorAll(".wiki-filter").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.filter = btn.dataset.filter;
        buildFilters();
        render();
      });
    });
  }

  function buildControlsToggle() {
    if ($sortPanelToggle && $sortPanel) {
      $sortPanelToggle.setAttribute("aria-expanded", String(state.sortPanelOpen));
      $sortPanelToggle.textContent = `並び替え ${state.sortPanelOpen ? "▲" : "▼"}`;
      $sortPanel.hidden = !state.sortPanelOpen;
    }
    if ($filterPanelToggle && $filterPanel) {
      $filterPanelToggle.setAttribute("aria-expanded", String(state.filterPanelOpen));
      $filterPanelToggle.textContent = `絞り込み ${state.filterPanelOpen ? "▲" : "▼"}`;
      $filterPanel.hidden = !state.filterPanelOpen;
    }
  }

  function buildSearchScope() {
    $searchScope.innerHTML = SEARCH_SCOPE_DEFS
      .map((s) => `<button class="wiki-filter ${state.searchScopes.has(s.id) ? "active" : ""}" data-scope="${s.id}">${s.label}</button>`)
      .join("");

    $searchScope.querySelectorAll("[data-scope]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.scope;
        if (state.searchScopes.has(id)) {
          if (state.searchScopes.size > 1) state.searchScopes.delete(id);
        } else {
          state.searchScopes.add(id);
        }
        buildSearchScope();
        render();
      });
    });
  }

  function buildSortToggle() {
    const modes = ["kana", "impl"];
    $sortToggle.innerHTML = modes
      .map((m) => `<button class="wiki-filter ${m === state.sort ? "active" : ""}" data-sort="${m}">${SORT_LABEL[m]}</button>`)
      .join("");

    $sortToggle.querySelectorAll(".wiki-filter").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.sort = btn.dataset.sort;
        buildSortToggle();
        render();
      });
    });
  }

  function matches(role) {
    const def = FILTER_BY_ID[state.filter] ?? FILTER_BY_ID.all;
    if (!def.test(role)) return false;
    if (!state.query) return true;
    const q = state.query.toLowerCase();
    const scopes = state.searchScopes;
    if (scopes.has("name") && (role.name.toLowerCase().includes(q) || toHira((role.kana || "").toLowerCase()).includes(toHira(q)))) return true;
    if (scopes.has("desc") && role.desc.toLowerCase().includes(q)) return true;
    if (scopes.has("achievement") && (role.achievements || []).some((a) => a.name.toLowerCase().includes(q))) return true;
    return false;
  }

  function sortRoles(list) {
    const sorted = [...list];
    if (state.query) {
      // 検索中は「名前が一致する役職」を優先度順に先頭へ。
      // 0:名前完全一致 1:名前前方一致 2:名前部分一致
      const q = state.query.toLowerCase();
      const relevanceOf = (role) => {
        const name = role.name.toLowerCase();
        const kana = toHira((role.kana || "").toLowerCase());
        const hq = toHira(q);
        if (name === q || kana === hq) return 0;
        if (name.startsWith(q) || kana.startsWith(hq)) return 1;
        return 2;
      };
      sorted.sort((a, b) => {
        const diff = relevanceOf(a) - relevanceOf(b);
        if (diff !== 0) return diff;
        return sortComparator(a, b);
      });
      return sorted;
    }
    sorted.sort(sortComparator);
    return sorted;
  }

  function sortComparator(a, b) {
    if (state.sort === "impl") {
      const diff = implCategoryOf(a) - implCategoryOf(b);
      if (diff !== 0) return diff;
      return (a.order ?? 9999) - (b.order ?? 9999);
    }
    return kanaIndexByKey[a.key] - kanaIndexByKey[b.key];
  }

  /**
   * 役職名にふりがなを振る(2026-12-12 作者指示)。
   * 漢字・アルファベットの部分だけに、その部分の読みを上に振る。
   * カタカナ・ひらがなだけの名前には振らない。
   * 読み(kana)全体から、名前中のかな部分を手がかりに対応を割る。
   */
  function rubyNameHtml(role) {
    const name = String(role.name || "");
    const isKana = (c) => /[ぁ-んァ-ヶー]/.test(c);
    const segs = [];
    for (const c of name) {
      const t = isKana(c) ? "kana" : "ruby";
      if (segs.length && segs[segs.length - 1].t === t) segs[segs.length - 1].s += c;
      else segs.push({ t, s: c });
    }
    if (!segs.some((s) => s.t === "ruby") || !role.kana) return escapeHtml(name);
    const read = toHira(String(role.kana));
    const align = (i, pos, acc) => {
      if (i === segs.length) return pos === read.length ? acc : null;
      const seg = segs[i];
      if (seg.t === "kana") {
        const lit = toHira(seg.s);
        return read.startsWith(lit, pos) ? align(i + 1, pos + lit.length, acc.concat([{ s: seg.s }])) : null;
      }
      for (let end = read.length; end > pos; end--) {
        const r = align(i + 1, end, acc.concat([{ s: seg.s, r: read.slice(pos, end) }]));
        if (r) return r;
      }
      return null;
    };
    const parts = align(0, 0, []);
    if (!parts) return escapeHtml(name);
    return parts.map((p) => p.r
      ? `<ruby>${escapeHtml(p.s)}<rt>${escapeHtml(p.r)}</rt></ruby>`
      : escapeHtml(p.s)).join("");
  }

  function render() {
    const filtered = sortRoles(roles.filter(matches));
    $count.textContent = `${filtered.length}件`;
    $empty.hidden = filtered.length !== 0;
    $empty.textContent = "該当する役職が見つかりませんでした。";

    $list.innerHTML = filtered
      .map((role) => {
        const open = state.openKeys.has(role.key);
        return `
        <article class="wiki-card" id="role-${role.key}" data-card="${role.key}" data-team="${role.team}">
          <button class="wiki-card__head" type="button" data-toggle="${role.key}" aria-expanded="${open}">
            <span class="wiki-card__name-wrap">
              <span class="wiki-card__name">${rubyNameHtml(role)}</span>
            </span>
            <span class="wiki-card__head-right">
              ${isBetaRole(role) ? `<span class="tag-beta" title="ベータ役職">β</span>` : ""}
              <span class="tag-team tag-team--${role.team}">${TEAM_LABEL[role.team] ?? role.team}</span>
              <span class="wiki-card__arrow">${open ? "▲" : "▼"}</span>
            </span>
          </button>
          ${renderMatchHits(role)}
          ${open ? `
          <div class="wiki-card__body">
            <p class="wiki-card__desc">${linkifyDesc(role.desc, role.key)}</p>
            ${renderCandButton(role)}
            ${renderCandBadges(role)}
            ${renderAchievements(role)}
          </div>` : ""}
        </article>
      `;
      })
      .join("");

    $list.querySelectorAll("[data-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.toggle;
        if (state.openKeys.has(key)) {
          state.openKeys.delete(key);
        } else {
          state.openKeys.add(key);
        }
        render();
      });
    });

    $list.querySelectorAll("[data-cand]").forEach((btn) => {
      btn.addEventListener("click", () => openCandList(btn.dataset.cand));
    });

    $list.querySelectorAll("[data-ach-toggle]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const achKey = btn.dataset.achToggle;
        if (state.openAchievements.has(achKey)) {
          state.openAchievements.delete(achKey);
        } else {
          state.openAchievements.add(achKey);
        }
        render();
      });
    });
  }

  function renderMatchHits(role) {
    if (!state.query) return "";
    const q = state.query.toLowerCase();
    const scopes = state.searchScopes;
    const parts = [];

    if (scopes.has("achievement")) {
      const achHits = (role.achievements || []).filter((a) => a.name.toLowerCase().includes(q));
      if (achHits.length > 0) {
        parts.push(`
          <div class="wiki-card__hit">
            <span class="wiki-card__hit-label">ヒットした実績:</span>
            <ul class="wiki-card__hit-list">
              ${achHits.map((a) => `<li>${escapeHtml(a.name)}</li>`).join("")}
            </ul>
          </div>
        `);
      }
    }

    if (scopes.has("desc")) {
      const lines = role.desc.split("\n");
      const descHits = lines.filter((line) => line.toLowerCase().includes(q));
      if (descHits.length > 0) {
        parts.push(`
          <div class="wiki-card__hit">
            <span class="wiki-card__hit-label">ヒットした説明:</span>
            <ul class="wiki-card__hit-list">
              ${descHits.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}
            </ul>
          </div>
        `);
      }
    }

    return parts.join("");
  }

  /** 説明文の下・実績の上の変化候補バッジ: 候補は色付きで○、除外は灰色で× */
  function renderCandBadges(role) {
    if (!candLoaded) return "";
    const badges = TRANSFORM_DEFS.filter((d) => !d.teams || d.teams.includes(role.team)).map((d) => {
      const ok = isCandidateOf(d.id, role);
      return `<span class="cand-badge cand-badge--${d.id} ${ok ? "is-ok" : "is-ng"}" title="${d.label}候補${ok ? "" : "ではない"}">${d.short}${ok ? "○" : "×"}</span>`;
    }).join("");
    return `<div class="cand-badges" aria-label="変化候補">${badges}</div>`;
  }

  /** 候補リストを持つ変化役職だけ、詳細の中に「○○候補リスト」ボタンを出す */
  function renderCandButton(role) {
    const def = candLoaded ? CAND_LIST_DEFS[role.id] : null;
    return def ? `<button class="wiki-cand-btn" type="button" data-cand="${role.id}">${def.label}</button>` : "";
  }

  /** お知らせ（ゲーム内と同じ js/news.js の ITEMS をそのまま出す） */
  function renderNews() {
    const box = document.getElementById("wiki-news");
    const items = (window.ONW && window.ONW.news && window.ONW.news.ITEMS) || [];
    if (!box || !items.length) return;
    const dateLabel = (date) => { const p = String(date || "").split("-"); return p.length === 3 ? `${p[0]}/${Number(p[1])}/${Number(p[2])}` : escapeHtml(date); };
    const row = (it) => `<li class="wiki-news__item"><time class="wiki-news__date">${dateLabel(it.date)}</time><span class="wiki-news__text">${window.ONW.news.richText(it.text)}</span></li>`;
    box.innerHTML = `
      <h2 class="wiki-news__title">お知らせ</h2>
      <ul class="wiki-news__list">${items.slice(0, 3).map(row).join("")}</ul>
      ${items.length > 3 ? `<details class="wiki-news__more"><summary>過去のお知らせ（${items.length - 3}件）</summary><ul class="wiki-news__list">${items.slice(3).map(row).join("")}</ul></details>` : ""}`;
    box.hidden = false;
    box.querySelectorAll(".news-allroles-link").forEach((el) => {
      el.addEventListener("click", () => window.ONW.news.openAllRoles());
    });
    box.querySelectorAll(".news-role-link").forEach((el) => {
      el.addEventListener("click", () => {
        const key = ROLE_KEY_BY_NAME.get(el.dataset.role);
        if (key) jumpToRole(key);
      });
    });
  }

  function renderAchievements(role) {
    const achievements = role.achievements || [];
    if (achievements.length === 0) {
      return "";
    }
    return `
      <div class="wiki-card__achievements">
        <p class="wiki-card__ach-heading">実績</p>
        <ul class="wiki-ach-list">
          ${achievements
            .map((ach) => {
              const achKey = `${role.key}::${ach.id}`;
              const achOpen = state.openAchievements.has(achKey);
              return `
              <li class="wiki-ach">
                <button class="wiki-ach__head" type="button" data-ach-toggle="${achKey}" aria-expanded="${achOpen}">
                  <span class="wiki-ach__name">${escapeHtml(ach.name)}</span>
                  <span class="wiki-ach__arrow">${achOpen ? "▲" : "▼"}</span>
                </button>
                ${achOpen ? `<p class="wiki-ach__desc">${linkifyDesc(ach.desc, role.key)}</p>` : ""}
              </li>
            `;
            })
            .join("")}
        </ul>
      </div>
    `;
  }

  function escapeHtml(str) {
    return str.replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }

  $search.addEventListener("input", () => {
    state.query = $search.value.trim();
    render();
  });

  if ($sortPanelToggle) {
    $sortPanelToggle.addEventListener("click", () => {
      state.sortPanelOpen = !state.sortPanelOpen;
      buildControlsToggle();
    });
  }

  if ($filterPanelToggle) {
    $filterPanelToggle.addEventListener("click", () => {
      state.filterPanelOpen = !state.filterPanelOpen;
      buildControlsToggle();
    });
  }

  // 役職名リンクのクリック(カード再描画でも効くよう一覧側で受ける)
  $list.addEventListener("click", (e) => {
    const a = e.target && e.target.closest ? e.target.closest("[data-role-link]") : null;
    if (!a) return;
    e.preventDefault();
    const card = a.closest("[data-card]");
    jumpToRole(a.dataset.roleLink, card ? card.dataset.card : null);
  });

  buildFilters();
  buildSearchScope();
  buildSortToggle();
  buildControlsToggle();
  renderNews();
  render();
  loadGameDefs();

  // URLの #role-<key> で開いたときは、その役職を開いて出す
  if (location.hash.startsWith("#role-")) jumpToRole(location.hash.slice("#role-".length));
})();

/* 画像の保存ブロック（右クリック・長押しメニュー・ドラッグ） */
document.addEventListener("contextmenu", (e) => { if (e.target && e.target.closest && e.target.closest("img")) e.preventDefault(); });
document.addEventListener("dragstart", (e) => { if (e.target && e.target.tagName === "IMG") e.preventDefault(); });
