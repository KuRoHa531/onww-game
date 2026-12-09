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
 * ------------------------------------------------------------
 */
window.ONW = window.ONW || {};
(function (ONW) {
  const N = (ONW.news = {});
  const SEEN_KEY = "onw.newsSeen.v1";   // localStorage: 既読にしたお知らせの id の配列

  /* お知らせのデータ（新しい順＝配列の順。新しいお知らせは先頭に足す。docs/news.md）
     id: 一度使った id は再利用しない（既読判定のキー）。date: "YYYY-MM-DD"。text: 本文 */
  N.ITEMS = [
    { id: "20261209-lucky-block", date: "2026-12-09", text: "ベータ役職に第三陣営〈ラッキーブロック〉を追加しました。" },
    { id: "20261209-hakamori", date: "2026-12-09", text: "ベータ役職に村人陣営〈墓守〉を追加しました。" },
  ];

  const esc = (v) => String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const seenIds = () => { try { const a = JSON.parse(localStorage.getItem(SEEN_KEY) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; } };

  /** そのお知らせが新着（未読）か */
  N.isNew = (item) => !seenIds().includes(item.id);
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
    if (t && t.textContent !== latest.text) t.textContent = latest.text;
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
        <p class="news-text">${esc(it.text)}</p>
      </article>`).join("");
    const wrap = document.createElement("div");
    wrap.id = "news-overlay";
    wrap.className = "news-overlay";
    wrap.innerHTML = `
      <div class="news-box" role="dialog" aria-modal="true" aria-label="お知らせ">
        <div class="news-head"><span class="news-title">お知らせ</span><button type="button" class="btn" onclick="ONW.news.close()">閉じる</button></div>
        <div class="news-list">${items || `<p class="news-text">お知らせはまだありません。</p>`}</div>
      </div>`;
    wrap.addEventListener("click", (e) => { if (e.target === wrap) N.close(); });
    document.body.appendChild(wrap);
    N.markAllSeen();   // 開いたら全件既読（このモーダル内の NEW 表示は開いた時点のまま残す）
  };
  N.close = () => {
    const w = document.getElementById("news-overlay");
    if (w && w.parentNode) w.parentNode.removeChild(w);
  };
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") N.close(); });
})(ONW);
