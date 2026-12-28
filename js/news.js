/**
 * news.js — お知らせ（アップデート情報）
 * ------------------------------------------------------------
 * タイトル画面（メイン画面）とルームロビーから開けるお知らせモーダル。
 * 一覧は「日付＋NEWバッジ＋文章」で、下の ITEMS に1件足せば増える（docs/news.md）。
 *
 * 導線はヘッダーのお知らせバナー（#news-banner。「ルーム待機」の横）に一本化。
 * タイトル画面とロビーのときだけ出し、一番新しいお知らせの本文を表示する。
 * タップで一覧モーダルが開く（js/ui.js の render から syncBanner が呼ばれる）。
 *
 * 新着の扱い: ITEMS の id が端末の既読リスト（localStorage の onw.newsSeen.v1）に
 * 無いものを「新着」とする。新着がある間は、一覧のその件に NEW バッジが付き、
 * バナーに未読件数のバッジが出る。モーダルを開くと、その時点で載っている全件が
 * 既読になり、NEW とバナーのバッジは消える（端末ごとの扱いで、アカウントとは連動しない）。
 * ただし、あとから過去の日付で付けたお知らせには未読マークを付けない（作者指示
 * 2026-12-25）: noUnread: true の件と、既読にした一番新しい日付より古い日付の件は
 * 新着にしない。
 *
 * 役職リンク: 本文中の〈役職名〉は、wiki役職データ（window.ONW_WIKI_ROLES。
 * index.html が wiki/js/wiki-data.js を読み込む）に同名の役職があれば、その役職の
 * 陣営の色で表示される。一覧モーダルの中ではタップ可能で、その役職の wiki 役職情報が
 * 背景透過オーバーレイ（#news-role-overlay。候補リストの重ねメニューと同じ作法）で開く。
 * バナーでは役職名をタップしても説明は開かず、他の部分と同じく一覧モーダルが開く
 * （お知らせを開くまでは説明を開かない。作者指示 2026-12-10）。
 * 役職情報オーバーレイには、候補リストのある6役職（シャッフラー等）について
 * ガイド・役職確認と同じ「○○候補リスト」ボタン（ONW.candList.buttonHtml）も出す。
 * 候補リストは役職情報の上に重なって開き、閉じると役職情報に戻る。
 * ------------------------------------------------------------
 */
window.ONW = window.ONW || {};
(function (ONW) {
  const N = (ONW.news = {});
  const SEEN_KEY = "onw.newsSeen.v1";   // localStorage: 既読にしたお知らせの id の配列

  /* お知らせのデータ（新しい順＝配列の順。新しいお知らせは先頭に足す。docs/news.md）
     id: 一度使った id は再利用しない（既読判定のキー）。date: "YYYY-MM-DD"。text: 本文
     noUnread: あとから過去の日付で付けた件に付ける（未読マークを付けない） */
  N.ITEMS = [
    { id: "20261228-crazy-wolf", date: "2026-12-28", text: "ベータ役職に人狼陣営〈狂った狼〉を追加しました。" },
    { id: "20261228-black-bird", date: "2026-12-28", text: "ベータ役職に人狼陣営〈黒鳥の狂人〉を追加しました。" },
    { id: "20261227-gunman", date: "2026-12-27", text: "ベータ役職に村人陣営〈ガンマン〉を追加しました。" },
    { id: "20261225-cinderella", date: "2026-12-25", text: "ベータ役職に第三陣営〈シンデレラ〉を追加しました。" },
    { id: "20261217-nezumi-girl", date: "2026-12-17", text: "ベータ役職に第三陣営〈ねずみ娘〉を追加しました。" },
    { id: "20261213-whisper-madman", date: "2026-12-13", text: "ベータ役職に人狼陣営〈囁やく狂人〉を追加しました。" },
    { id: "20261213-oracle", date: "2026-12-13", text: "ベータ役職に村人陣営〈天啓者〉を追加しました。" },
    { id: "20261212-blasphemer", date: "2026-12-12", text: "ベータ役職に第三陣営〈冒涜者〉を追加しました。" },
    { id: "20261212-twins", date: "2026-12-12", text: "ベータ役職に村人陣営〈双子〉を追加しました。" },
    { id: "20261212-proxy-agent", date: "2026-12-12", text: "ベータ役職に第三陣営〈エージェント〉と重複役職〈クライアント〉を追加しました。" },
    { id: "20261212-black-fox", date: "2026-12-12", text: "ベータ役職に第三陣営〈黒狐〉を追加しました。" },
    { id: "20261212-kitsune-hunter", date: "2026-12-12", text: "ベータ役職に村人陣営〈キツネ狩り〉を追加しました。" },
    { id: "20261211-chemical", date: "2026-12-11", text: "ベータ役職に重複役職〈ケミカル〉を追加しました。" },
    { id: "20261211-amnesia", date: "2026-12-11", text: "ベータ役職に重複役職〈記憶喪失〉を追加しました。" },
    { id: "20261210-kogitsune", date: "2026-12-10", text: "ベータ役職に第三陣営〈子狐〉を追加しました。" },
    { id: "20261210-kitsune-wolf", date: "2026-12-10", text: "ベータ役職に人狼陣営〈狐狼〉を追加しました。" },
    { id: "20261209-lucky-block", date: "2026-12-09", text: "ベータ役職に第三陣営〈ラッキーブロック〉を追加しました。" },
    { id: "20261209-hakamori", date: "2026-12-09", text: "ベータ役職に村人陣営〈墓守〉を追加しました。" },
    { id: "20261126-mc-port-complete", date: "2026-11-26", text: "マイクラ版の〈全役職〉の移植が完了しました。", noUnread: true },
    { id: "20261003-mc-port-start", date: "2026-10-03", text: "マイクラ版の役職の移植を開始しました。", noUnread: true },
    { id: "20261003-web-dev-start", date: "2026-10-03", text: "Web版の開発を正式に開始しました。", noUnread: true },
  ];

  const esc = (v) => String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const seenIds = () => { try { const a = JSON.parse(localStorage.getItem(SEEN_KEY) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; } };

  /** そのお知らせが新着（未読）か。あとから過去の日付で付けた件（noUnread）と、
   *  既読にした一番新しい日付より古い日付の件は未読にしない（作者指示 2026-12-25） */
  N.isNew = (item) => {
    if (!item || item.noUnread) return false;
    const seen = seenIds();
    if (seen.includes(item.id)) return false;
    const latestSeenDate = N.ITEMS.filter((it) => seen.includes(it.id)).reduce((m, it) => (it.date > m ? it.date : m), "");
    return !(latestSeenDate && item.date < latestSeenDate);
  };
  /** 未読の件数 */
  N.unreadCount = () => N.ITEMS.filter((it) => N.isNew(it)).length;
  /** 未読が1件でもあるか */
  N.hasUnread = () => N.unreadCount() > 0;

  /** バナーの中に出す未読バッジ（未読が無ければ空文字） */
  N.badgeHtml = () => (N.hasUnread() ? `<span class="news-badge">${N.unreadCount()}</span>` : "");

  /** 画面に出ている未読バッジを、いまの既読状態に合わせて直す（開いた直後に消す用。再描画はしない） */
  N.syncBadges = () => {
    const n = N.unreadCount();
    document.querySelectorAll(".news-badge").forEach((el) => {
      if (n > 0) { el.textContent = String(n); el.style.display = ""; }
      else el.style.display = "none";
    });
  };

  /** ヘッダーのお知らせバナー（#news-banner）を、いまの画面と既読状態に合わせて直す。
   *  タイトル画面とロビーのときだけ出し、本文は一番新しいお知らせにする。
   *  js/ui.js の render から呼ばれる（フェーズが変わるたびに追従する） */
  N.syncBanner = (game) => {
    const el = document.getElementById("news-banner");
    if (!el) return;
    const ph = game && game.phase;
    const showPhase = ph === (ONW.PHASE ? ONW.PHASE.TITLE : "title") || ph === (ONW.PHASE ? ONW.PHASE.LOBBY : "lobby");
    const latest = N.ITEMS[0];
    const show = !!(showPhase && latest);
    el.hidden = !show;
    if (!show) return;
    const t = el.querySelector(".news-banner__text");
    if (t && t.dataset.raw !== latest.text) { t.dataset.raw = latest.text; t.innerHTML = N.richText(latest.text); }
    const b = el.querySelector(".news-badge");
    if (b) { const n = N.unreadCount(); b.textContent = String(n); b.style.display = n > 0 ? "" : "none"; }
  };

  /** いま載っている全件を既読にする */
  N.markAllSeen = () => {
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(N.ITEMS.map((it) => it.id))); } catch (e) { /* 保存できなくてもよい */ }
    N.syncBadges();
  };

  const dateLabel = (date) => { const p = String(date || "").split("-"); return p.length === 3 ? `${p[0]}/${Number(p[1])}/${Number(p[2])}` : esc(date); };

  /** お知らせモーダルを開く（タイトル画面・ロビーの両方から同じものが開く。背景タップでも閉じる） */
  N.open = () => {
    if (document.getElementById("news-overlay")) return;
    const items = N.ITEMS.map((it) => `
      <article class="news-item">
        <div class="news-meta"><time class="news-date">${dateLabel(it.date)}</time>${N.isNew(it) ? `<span class="news-new">NEW</span>` : ""}</div>
        <p class="news-text">${N.richText(it.text)}</p>
      </article>`).join("");
    const wrap = document.createElement("div");
    wrap.id = "news-overlay";
    wrap.className = "news-overlay";
    wrap.innerHTML = `
      <div class="news-box" role="dialog" aria-modal="true" aria-label="お知らせ">
        <div class="news-head"><span class="news-head__left"><span class="news-title">お知らせ</span><button type="button" class="btn news-patch-btn" onclick="ONW.news.openPatchNotes()">パッチノート</button></span><button type="button" class="btn" onclick="ONW.news.close()">閉じる</button></div>
        <div class="news-list">${items || `<p class="news-text">お知らせはまだありません。</p>`}</div>
      </div>`;
    wrap.addEventListener("click", (e) => {
      if (e.target.closest && e.target.closest(".news-allroles-link")) { N.openAllRoles(); return; }
      const link = roleLinkOf(e);
      if (link) { N.openRole(link.dataset.role); return; }
      if (e.target === wrap) N.close();
    });
    document.body.appendChild(wrap);
    N.markAllSeen();   // 開いたら全件既読（このモーダル内の NEW 表示は開いた時点のまま残す）
  };
  N.close = () => {
    if (N.closePatchNotes) N.closePatchNotes();
    const w = document.getElementById("news-overlay");
    if (w && w.parentNode) w.parentNode.removeChild(w);
  };
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") N.close(); });

  /* ---- 役職リンク（本文の〈役職名〉→ wiki役職情報オーバーレイ） ---- */
  const TEAM_LABEL = { village: "村人陣営", wolf: "人狼陣営", third: "第三陣営", dup: "重複役職" };

  /** wiki役職データから表示名で引く（無ければ null） */
  N.roleEntry = (name) => (window.ONW_WIKI_ROLES || []).find((r) => r.name === name) || null;
  /** その wiki 役職がベータ役職か（βマークの判定は addons の登録を単一の情報源にする） */
  const isBetaEntry = (entry) => !!(ONW.addons && entry && entry.id && ONW.addons.betaRoles().includes(entry.id));

  /** 本文をHTMLにする: 〈役職名〉のうち wiki にある役職は、その陣営の色のリンク（.news-role-link）にし、
   *  それ以外はそのまま（記号も含め全部エスケープする）。リンクとして開くのは一覧モーダルの中だけ
   *  （バナーの中では、クリックはバナー全体の「一覧を開く」に流れる） */
  N.richText = (text) => String(text == null ? "" : text).split(/(〈[^〉]+〉)/).map((part) => {
    const m = /^〈([^〉]+)〉$/.exec(part);
    if (m && m[1] === "全役職") return `<span class="news-allroles-link" role="button" tabindex="0">全役職</span>`;
    const entry = m ? N.roleEntry(m[1]) : null;
    if (entry) return `<span class="news-role-link t-${esc(entry.team)}" data-role="${esc(m[1])}" role="button" tabindex="0">〈${esc(m[1])}〉</span>`;
    return esc(part);
  }).join("");

  /** クリックされた要素から、包んでいる役職リンクを引く */
  const roleLinkOf = (e) => (e.target && e.target.closest ? e.target.closest(".news-role-link") : null);

  /** wiki役職情報オーバーレイを開く（役職名・β・陣営・説明・実績。候補リストの重ねメニューと同じ作法） */
  N.openRole = (name, opts) => {
    const entry = N.roleEntry(name);
    if (!entry) return;
    N.closeRole();
    const ach = entry.achievements || [];
    const achHtml = ach.length ? `
      <div class="nr-ach">
        <p class="nr-ach-heading">実績</p>
        <ul class="nr-ach-list">${ach.map((a) => `<li class="nr-ach-item"><span class="nr-ach-name">${esc(a.name)}</span><span class="nr-ach-desc">${esc(a.desc)}</span></li>`).join("")}</ul>
      </div>` : "";
    const wrap = document.createElement("div");
    wrap.id = "news-role-overlay";
    wrap.innerHTML = `
      <div class="nr-box" role="dialog" aria-modal="true" aria-label="${esc(entry.name)}の役職情報">
        <div class="nr-head">
          ${opts && opts.back ? `<button type="button" class="btn nr-back" onclick="ONW.news.closeRole()">‹ 戻る</button>` : ""}
          <span class="nr-title">${esc(entry.name)}</span>
          ${isBetaEntry(entry) ? `<span class="nr-beta" title="ベータ役職">β</span>` : ""}
          <span class="nr-team t-${esc(entry.team)}">${esc(TEAM_LABEL[entry.team] || entry.team)}</span>
          <button type="button" class="btn nr-close" onclick="ONW.news.closeRole()">閉じる</button>
        </div>
        <div class="nr-body">
          <p class="nr-desc">${esc(entry.desc)}</p>
          ${ONW.candList && entry.id ? ONW.candList.buttonHtml(entry.id) : ""}
          ${achHtml}
        </div>
      </div>`;
    wrap.addEventListener("click", (e) => { if (e.target === wrap) N.closeRole(); });
    document.body.appendChild(wrap);
  };
  /* マイクラ版の全役職（移植完了時点。ベータ役職はWeb版追加なので除く。
     重複役職の恋人・酔っ払いは含む。作者指示 2026-12-25） */
  const BETA_IDS = ["hakamori","lucky_block","kitsune_wolf","kogitsune","amnesia","chemical","kitsune_hunter","black_fox","proxy_agent","twins","blasphemer","oracle","whisper_madman","nezumi_girl","cinderella","gunman"];
  // 配役に入らない内部・形態役職（サム・死霊・羅刹・三月なのか・長夜月・娘ちゃん）は一覧に入れない（作者指示 2026-12-25）
  const INTERNAL_IDS = ["sam","wraith","rasetsu","mitsuki_nanoka","long_night_moon","daughter"];
  N.mcRoles = () => (window.ONW_WIKI_ROLES || []).filter((r) => !BETA_IDS.includes(r.id) && !INTERNAL_IDS.includes(r.id));
  N.openAllRoles = () => {
    N.closeAllRoles();
    const roles = N.mcRoles();
    const groups = ["village","wolf","third","dup"].map((team) => {
      const list = roles.filter((r) => r.team === team).sort((a,b) => (a.order ?? 9999) - (b.order ?? 9999));   // wiki順（order）
      if (!list.length) return "";
      return `<section class="na-group"><h3 class="na-heading t-${team}">${esc(TEAM_LABEL[team] || team)}（${list.length}）</h3><p class="na-list">${list.map((r) => `<span class="news-role-link t-${esc(r.team)}" data-role="${esc(r.name)}" role="button" tabindex="0">${esc(r.name)}</span>`).join("、")}</p></section>`;
    }).join("");
    const wrap = document.createElement("div");
    wrap.id = "news-allroles-overlay";
    wrap.innerHTML = `<div class="nr-box" role="dialog" aria-modal="true" aria-label="マイクラ版の全役職"><div class="nr-head"><span class="nr-title">マイクラ版の全役職（${roles.length}）</span><button type="button" class="btn nr-close" onclick="ONW.news.closeAllRoles()">閉じる</button></div><div class="nr-body">${groups}</div></div>`;
    wrap.addEventListener("click", (e) => {
      const link = roleLinkOf(e);
      if (link) { N.openRole(link.dataset.role); return; }
      if (e.target === wrap) N.closeAllRoles();
    });
    document.body.appendChild(wrap);
  };
  N.closeAllRoles = () => { const w = document.getElementById("news-allroles-overlay"); if (w) w.remove(); };
  /* パッチノート（お知らせの「お知らせ」文字の横のボタンから開く。作者指示 2026-12-25）。
     データ（js/patchnotes.js の ONW.patchNotes）は古い順に書いてあり、表示は
     【仕様追加】【バグ修正】で分けず、新しい日付順・日付の中も新しい順で出す */
  N.openPatchNotes = () => {
    N.closePatchNotes();
    const days = (ONW.patchNotes || []).slice().reverse();
    const body = days.map((d) => {
      const items = (d.items || []).slice().reverse();
      return `
      <section class="pn-day">
        <h3 class="pn-date">${esc(d.date)}<span class="pn-ver">（${esc(d.ver)}）</span></h3>
        <ul class="pn-list">${items.map((it) => `<li class="pn-item">${esc(it)}</li>`).join("")}</ul>
      </section>`;
    }).join("");
    const wrap = document.createElement("div");
    wrap.id = "news-patch-overlay";
    wrap.innerHTML = `<div class="nr-box pn-box" role="dialog" aria-modal="true" aria-label="パッチノート"><div class="nr-head"><span class="nr-title">パッチノート</span><button type="button" class="btn nr-close" onclick="ONW.news.closePatchNotes()">閉じる</button></div><div class="nr-body pn-body"><p class="pn-intro">全役職移植完了の2026年11月26日以降の仕様追加・バグ修正です。</p>${body}</div></div>`;
    wrap.addEventListener("click", (e) => { if (e.target === wrap) N.closePatchNotes(); });
    document.body.appendChild(wrap);
  };
  N.closePatchNotes = () => { const w = document.getElementById("news-patch-overlay"); if (w) w.remove(); };
  N.closeRole = () => {
    const w = document.getElementById("news-role-overlay");
    if (w) w.remove();
  };
  // 役職情報が開いているときの Esc は、後ろのお知らせ一覧ではなく役職情報だけを閉じる（候補リストと同じくキャプチャ段階で拾う）。
  // 役職情報の上に候補リストが開いているときは、Esc は候補リスト側に譲る（このハンドラが先に登録されているため、
  // ここで閉じてしまうと候補リストでなく役職情報が閉じてしまう）
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && document.getElementById("cand-overlay")) return;
    if (e.key === "Escape" && document.getElementById("news-role-overlay")) { N.closeRole(); e.stopImmediatePropagation(); }
    else if (e.key === "Escape" && document.getElementById("news-allroles-overlay")) { N.closeAllRoles(); e.stopImmediatePropagation(); }
    else if (e.key === "Escape" && document.getElementById("news-patch-overlay")) { N.closePatchNotes(); e.stopImmediatePropagation(); }
  }, true);
  // 役職リンクをキーボード（Enter / Space）でも開けるようにする（一覧モーダルの中のリンクだけ。
  // バナーの中のリンクは、キー操作でも通常のボタンのクリック＝一覧を開く、に流す）
  document.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target && e.target.classList && e.target.classList.contains("news-allroles-link") && e.target.closest && (e.target.closest("#news-overlay") || e.target.closest("#wiki-news"))) { e.preventDefault(); N.openAllRoles(); return; }
    if ((e.key === "Enter" || e.key === " ") && e.target && e.target.classList && e.target.classList.contains("news-role-link") && e.target.closest && e.target.closest("#news-overlay")) {
      e.preventDefault();
      N.openRole(e.target.dataset.role);
    }
  });
})(ONW);
