/**
 * profile.js — プロフィール画面（アイコンを押すと開く重ね表示）
 * ------------------------------------------------------------
 * ・ロビーの参加者 / フレンド一覧のアイコンから開く。通常モードでログイン中のみ閲覧できる（ゲストモード中は不可）
 * ・表示: アイコン・表示名・@ID・ひとこと・戦績（総合 / 陣営別 / 役職別 / 直近10戦）
 * ・#profile-overlay は #app の外なので、ロビーが再描画されても閉じない
 */
window.ONW = window.ONW || {};
(function (ONW) {
  const pf = {};
  const esc = (s) => ONW.utils.esc(s);
  const TEAM = { village: ["村人陣営", "t-village"], wolf: ["人狼陣営", "t-wolf"], third: ["第三陣営", "t-third"], dup: ["重複役職", "t-dup"] };
  /** 重複役職の疑似IDと表示名・並び順。加算・表示するのは恋人・酔っ払い・記憶喪失・ケミカルだけ（作者指示 2026-12-14）。
   *  クライアント・反転・シャッフラー・キープは出さない（旧カウンタに残っていても表示しない）。酔っ払い・記憶喪失・ケミカルは経験だけ */
  const DUP_NAMES = { dup_lover: "恋人", dup_drunk: "酔っ払い", dup_amnesia: "記憶喪失", dup_chemical: "ケミカル" };
  const DUP_ORDER = Object.keys(DUP_NAMES);
  /** 追加勝利の専用カウント（作者指示 2026-12-09）: 経路つきで勝った回数だけを別に数える。勝率は出さない（勝利率外）。
   *  その役職としての戦績は経験のみに入り、勝利はこちらのカウンタが担う（docs/stats.md / setup.sql「13.」）。
   *  表示は独立カテゴリにせず、元の役（経路の役）の勝率とかの下に出す（作者指示 2026-12-14）。
   *  付ける場所は重複役職の方ではなく第三陣営の役の方（シャッフラー・反転者。作者訂正 2026-12-14）。
   *  無理心中は一目惚れしてるてるの下。恋人の追加勝利は無いので xwin_lover は出さない（作者訂正 2026-12-14）。
   *  書き方は「追加勝利」ではなく役ごとに言う（作者指示 2026-12-14） */
  const XWIN_PARENT = { xwin_shuffled: "shuffler", xwin_reversed: "reverser", xwin_love: "love_tanner", xwin_rasetsu: "rasetsu", xwin_shoe: "cinderella" };
  const XWIN_LABEL = { shuffler: "シャッフルさせられて勝利", reverser: "反転させられて勝利", love_tanner: "心中させられて勝利", rasetsu: "愛する人として勝利", cinderella: "ガラスの靴を返して勝利" };
  let token = 0, cur = null, frMsg = "", lastSt = null, openTeam = null; let openDeaths = false;   // 死亡回数セクションの開閉（役職別と同じ押して開く式。作者要望 2026-11-29）   // openTeam: 戦績で開いている陣営（village / wolf / third / null=閉じている）
  let pfTab = "stats";   // プロフィールのタブ（stats=戦績 / achv=実績）。別の人を開いたら戦績に戻す。同じ人の開き直し（実績の装備など）では維持する

  /** 役職ID→表示名。古い記録の別名（teruteru 等）や事典にしか無いIDでも英語IDのまま出さない（作者指摘 2026-12-14） */
  const ROLE_ALIAS = { teruteru: "tanner" };
  const rn = (r) => {
    if (!r) return "";
    if (DUP_NAMES[r]) return DUP_NAMES[r];
    const id = ROLE_ALIAS[r] || r;
    const inf = (ONW.ROLE_INFO || {})[id];
    if (inf && inf.name) return inf.name;
    const wk = (window.ONW_WIKI_ROLES || []).find((x) => x.id === id || x.key === String(id).toUpperCase());
    return (wk && wk.name) || "不明な役職";
  };
  const pct = (v) => `${v.toFixed(1)}%`;

  /** フレンド申請の欄（相手と自分の関係に合わせて表示を変える） */
  function friendHtml() {
    if (!cur || !ONW.friends) return "";
    const rel = ONW.friends.relation(cur.id), id = esc(cur.id);
    const body = {
      self: "",
      friend: `<span class="st st-ready">フレンドです</span>`,
      sent: `<span class="st st-wait">フレンド申請中</span>`,
      incoming: `<button class="btn btn--primary" onclick="ONW.profile.addFriend()">申請を承認する</button><span class="rs-dim">この人から申請が届いています</span>`,
      none: `<button class="btn btn--primary" onclick="ONW.profile.addFriend()">フレンド申請</button>`,
    }[rel];
    if (!body && !frMsg) return "";
    return `<div id="pf-fr" class="pf-fr">${body}${frMsg ? `<span class="pf-fr__msg">${esc(frMsg)}</span>` : ""}</div>`;
  }
  function paintFriend() { const el = document.getElementById("pf-fr"); if (el) el.outerHTML = friendHtml() || `<div id="pf-fr"></div>`; }
  pf.addFriend = async function () {
    if (!cur || pf.busy) return;
    pf.busy = true;
    const r = await ONW.friends.requestTo(cur);
    pf.busy = false;
    frMsg = r.msg;
    paintFriend();
  };

  // お気に入りの試合（js/replay.js）。fav.error = setup.sql「15.」未実行などで読めない（欄自体を出さない）
  let fav = { list: [], pending: [], error: true, mine: false }, replayCur = null, favMsg = "", favEditKey = null;
  const favKey = (k) => esc(String(k || "")).replace(/'/g, "&#39;");
  const fmtDate = (t) => { const d = t ? new Date(t) : null; return d && !isNaN(d) ? `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : ""; };

  pf.close = function () { token++; cur = null; replayCur = null; ["profile-overlay", "replay-overlay", "rchat-overlay"].forEach((id) => { const w = document.getElementById(id); if (w) w.remove(); }); };

  function shell(inner) {
    let w = document.getElementById("profile-overlay");
    if (!w) {
      w = document.createElement("div");
      w.id = "profile-overlay";
      w.onclick = (e) => { if (e.target === w) pf.close(); };
      document.body.appendChild(w);
    }
    w.innerHTML = `<div class="pf-card" role="dialog" aria-modal="true"><button class="pf-x" aria-label="閉じる" onclick="ONW.profile.close()">×</button>${inner}</div>`;
  }

  /** uid: 相手のユーザーUUID / name: 表示名（読み込み中の仮表示） */
  pf.open = async function (uid, name) {
    const A = ONW.account, me = ++token;
    if (!cur || cur.id !== uid) pfTab = "stats";   // 別の人のプロフィールを開いたら戦績タブから（戦績・実績はすべて「見ている相手」のデータで描く）
    if (!A || !A.enabled) return;
    if (!A.user) { shell(`<p class="lede">プロフィールを見るにはログインが必要です。</p>`); return; }
    if (A.isGuestMode && A.isGuestMode()) { shell(`<p class="lede">ゲストモード中はプロフィールを見られません。</p>`); return; }
    if (!uid) { shell(`<p class="lede">ゲストのプレイヤーにはプロフィールがありません。</p>`); return; }
    shell(`<div class="pf-head">${A.avatarHtml(name, null, "av--lg")}<div><div class="pf-name">${esc(name || "")}</div></div></div><p class="rs-dim">読み込み中…</p>`);
    const sel = "id,user_id,display_name,avatar_updated_at";
    let r = await A.sb.from("profiles").select(sel + ",bio").eq("id", uid).maybeSingle();
    if (r.error) r = await A.sb.from("profiles").select(sel).eq("id", uid).maybeSingle();   // bio列が無い古いDB
    const [prof, st] = [r.data, await ONW.stats.load(uid)];
    if (me !== token) return;                       // 読み込み中に閉じた / 別の人を開いた
    if (!prof) { shell(`<p class="lede">プロフィールが見つかりませんでした。</p>`); return; }
    const mine = prof.id === A.user.id;
    const ach = ONW.achievements ? await ONW.achievements.loadFor(prof.id) : { error: true };   // 実績（解除済み・装備中）
    const fv = ONW.replay ? await ONW.replay.listFavorites(prof.id) : { error: true, list: [] };   // お気に入りの試合
    if (me !== token) return;
    fav = { list: fv.list || [], pending: fv.pending || [], error: !!fv.error, mine }; favMsg = ""; favEditKey = null;
    cur = prof; frMsg = "";
    const av = A.avatarHtml(prof.display_name, { uid: prof.id, v: A.avatarVersion(prof) }, "av--lg");
    shell(`
      <div class="pf-head">${av}<div><div class="pf-name">${esc(prof.display_name)}</div><div class="rs-dim">@${esc(prof.user_id)}</div></div></div>
      ${friendHtml() || `<div id="pf-fr"></div>`}
      <div class="pf-bio ${prof.bio ? "" : "pf-bio--empty"}">${prof.bio ? esc(prof.bio) : "ひとこと未設定"}</div>
      ${mine ? `<div class="btn-row" style="justify-content:center;margin:8px 0 4px;">
        <button class="btn" onclick="ONW.profile.edit()">プロフィールを編集</button>
      </div>` : ""}
      <div class="pf-tabs" role="tablist">
        <button type="button" class="pf-tab${pfTab === "stats" ? " on" : ""}" data-pftab="stats" onclick="ONW.profile.tab('stats')">戦績</button>
        <button type="button" class="pf-tab${pfTab === "achv" ? " on" : ""}" data-pftab="achv" onclick="ONW.profile.tab('achv')">実績</button>
      </div>
      <div id="pf-pane-stats"${pfTab === "stats" ? "" : " hidden"}>${statsHtml(st, mine)}</div>
      <div id="pf-pane-achv"${pfTab === "achv" ? "" : " hidden"}>${ONW.achievements ? ONW.achievements.profileHtml(ach, mine) : ""}</div>
      `);
  };

  // ---------------------------------------------------------
  // ルームを抜けずにその場で編集（表示名・ひとこと・アイコン）
  //  タイトル画面のときだけ、従来どおりアカウント画面へ移動する
  // ---------------------------------------------------------
  const em = { msg: "", ok: false, busy: false };
  const emsg = (t, ok) => {
    em.msg = t || ""; em.ok = !!ok;
    const el = document.getElementById("pfe-msg");
    if (el) { el.textContent = em.msg; el.className = "acct-msg" + (ok ? " ok" : ""); }
  };
  const editVal = (id) => (document.getElementById(id) ? document.getElementById(id).value : "");
  const refreshChip = () => { try { ONW.accountUi.updateFixed(); } catch (e) {} };

  function editHtml() {
    const A = ONW.account, u = A.user;
    return `
      <div class="pf-head">${A.myAvatarHtml("av--lg")}<div><div class="pf-name">${esc(u.display_name)}</div><div class="rs-dim">@${esc(u.user_id)}</div></div></div>
      <div class="field-row"><label>表示名（1〜12文字）</label>
        <div class="chat-input"><input id="pfe-name" class="onw-input" maxlength="12" value="${esc(u.display_name)}" onkeydown="if(event.key==='Enter')ONW.profile.saveName()">
        <button class="btn" onclick="ONW.profile.saveName()">保存</button></div></div>
      <div class="field-row"><label>ひとこと（200文字まで）</label>
        <textarea id="pfe-bio" class="onw-input pf-bio-in" maxlength="200" rows="3">${esc(u.bio || "")}</textarea>
        <div class="btn-row" style="margin:6px 0 0;justify-content:flex-start;"><button class="btn" onclick="ONW.profile.saveBio()">ひとことを保存</button></div></div>
      <div class="field-row"><label>アイコン画像</label>
        <div class="btn-row" style="margin:0;">
          <label class="btn">画像を選ぶ<input type="file" accept="image/png,image/jpeg,image/webp" hidden onchange="ONW.profile.pickAvatar(this)"></label>
          ${u.avatar_updated_at ? `<button class="btn" onclick="ONW.profile.removeAvatar()">アイコンを削除</button>` : ""}
        </div></div>
      <p class="night-step__hint">PNG / JPEG / WebP。中央が正方形に切り抜かれ、256×256・100KB以下に縮小されます。</p>
      <p id="pfe-msg" class="acct-msg${em.ok ? " ok" : ""}">${esc(em.msg)}</p>
      <div class="btn-row" style="justify-content:center;margin-top:14px;">
        <button class="btn btn--primary" onclick="ONW.profile.open('${esc(u.id)}','${esc(u.display_name).replace(/'/g, "&#39;")}')">プロフィールに戻る</button>
      </div>`;
  }

  pf.edit = function () {
    const A = ONW.account;
    if (!A || !A.activeUser || !A.activeUser()) return;   // ゲストモード中はプロフィール編集も開かない
    if (ONW.game.phase === ONW.PHASE.TITLE) { ONW.accountUi.leaveToAccount("account"); return; }   // タイトルなら退出の心配なし
    token++; cur = null; em.msg = ""; em.ok = false;
    shell(editHtml());
  };

  pf.saveName = async function () {
    if (em.busy) return;
    em.busy = true;
    const r = await ONW.account.setDisplayName(editVal("pfe-name"));
    em.busy = false;
    if (r.ok) { refreshChip(); em.msg = "表示名を変更しました。"; em.ok = true; shell(editHtml()); } else emsg(r.msg);
  };
  pf.saveBio = async function () {
    if (em.busy) return;
    em.busy = true;
    const r = await ONW.account.setBio(editVal("pfe-bio"));
    em.busy = false;
    emsg(r.ok ? "ひとことを保存しました。" : r.msg, r.ok);
  };
  pf.pickAvatar = async function (input) {
    const file = input.files && input.files[0];
    input.value = "";
    if (!file || em.busy) return;
    em.busy = true; emsg("画像を処理しています…", true);
    const r = await ONW.account.uploadAvatar(file);
    em.busy = false;
    if (r.ok) { refreshChip(); em.msg = "アイコンを変更しました。"; em.ok = true; shell(editHtml()); } else emsg(r.msg);
  };
  pf.removeAvatar = async function () {
    if (em.busy || !window.confirm("アイコン画像を削除しますか？")) return;
    em.busy = true;
    const r = await ONW.account.removeAvatar();
    em.busy = false;
    if (r.ok) { refreshChip(); em.msg = "アイコンを削除しました。"; em.ok = true; shell(editHtml()); } else emsg(r.msg);
  };

  /** 役職IDが属する区分: village / wolf(人狼系) / mad(狂人系) / third / dup / xwin（追加勝利の専用カウント。役職グループには混ぜない） */
  function kindOf(r) {
    if (String(r).indexOf("xwin_") === 0) return "xwin";
    if (String(r).indexOf("dup_") === 0) return "dup";
    let team = "village"; try { team = ONW.roles.getInfo(r).team; } catch (e) {}
    if (team !== "wolf") return team === "third" ? "third" : "village";
    return (ONW.MAD_KIND || []).includes(r) ? "mad" : "wolf";   // 人狼陣営のうち groups.mad の役職が狂人系、それ以外は人狼系
  }
  const row = (cls, name, x, rateOf, r, xwin) => {
    const xw = xwin > 0 ? `<div class="pf-row pf-row--xwin"><span>└ ${esc(XWIN_LABEL[r] || "追加勝利")}</span><span><span class="pf-win">${xwin}回</span></span><b></b></div>` : "";
    const lose = (x.fin || 0) - (x.w || 0);   // 敗北は fin - w で自動算出（旧データもそのまま変換できる）
    const xp = `<span class="pf-xp">経験${x.play}回</span>`, wn = `<span class="pf-win">勝利${x.w}回</span>`, ls = `<span class="pf-lose">敗北${lose}回</span>`;
    if (r === "light_apostle" || r === "dark_avatar" || r === "silver_shadow" || r === "dup_drunk" || r === "dup_amnesia" || r === "dup_chemical")
      return `<div class="pf-row"><span class="${cls}">${esc(name)}</span><span>${xp}</span><b></b></div>` + xw;   // 変化の素は、その役職のまま試合が終わることはあり得ないので経験のみ（作者決定 2026-11-29）。酔っ払い・記憶喪失・ケミカルも経験だけ（作者指示 2026-12-14）
    if (r === "doppelganger" || r === "loser" || r === "nanoka")
      return `<div class="pf-row"><span class="${cls}">${esc(name)}</span><span>${xp} ・ ${ls}</span><b>${pct(rateOf(x.w, x.fin))}</b></div>` + xw;   // ドッペルゲンガーのままでは勝てない／負け組は最終役職だと必ず敗北するので、勝利は出さない（作者決定 2026-11-29）。なのかも、なのかのまま勝つことはないので同じ扱い（作者指示 2026-12-08）
    if (r === "winner" || r === "lucky_block")
      return `<div class="pf-row"><span class="${cls}">${esc(name)}</span><span>${xp} ・ ${wn}</span><b>${pct(rateOf(x.w, x.fin))}</b></div>` + xw;   // 勝ち組は最終役職だと必ず追加勝利するので、敗北は出さない（作者決定 2026-11-29）。ラッキーブロックも敗北は出さない（作者指示 2026-12-29「ラキブロのままだと勝てるからね」）
    return `<div class="pf-row"><span class="${cls}">${esc(name)}</span><span>${xp} ・ ${wn} ・ ${ls}</span><b>${pct(rateOf(x.w, x.fin))}</b></div>` + xw;   // それ以外の役職は0回でも全部出す（作者決定 2026-11-29）
  };
  const sum = (list) => list.reduce((a, [, x]) => ({ n: a.n + (x.fin || 0), w: a.w + (x.w || 0) }), { n: 0, w: 0 });

  /** 陣営ボタン + 押した陣営の役職別の戦績。人狼陣営は「人狼系」「狂人系」に分けて見せる */
  function teamsHtml(st) {
    const groups = { village: [], wolf: [], mad: [], third: [], dup: [] };
    // 内部専用役職（配役されず、なることでのみ現れる形態）は、まだ記録が無くても戦績の行を常時出す（作者指示 2026-12-08）
    const roles = { sam: { play: 0, fin: 0, w: 0 }, daughter: { play: 0, fin: 0, w: 0 }, mitsuki_nanoka: { play: 0, fin: 0, w: 0 }, long_night_moon: { play: 0, fin: 0, w: 0 }, rasetsu: { play: 0, fin: 0, w: 0 }, ...(st.roles || {}) };
    // 追加勝利がある経路は、元の役の行が無くても行を作ってその下に出す（無理心中で巻き込まれた人は一目惚れしてるてる自体の戦績が無いことがある）
    Object.entries(XWIN_PARENT).forEach(([xk, parent]) => { if (((st.roles || {})[xk] || {}).w > 0 && !roles[parent]) roles[parent] = { play: 0, fin: 0, w: 0 }; });
    Object.entries(roles).forEach(([r, x]) => {
      const k = kindOf(r);
      if (k === "xwin") return;   // xwin_* 自体は行にせず、元の役の下に出す
      if (k === "dup" && !DUP_NAMES[r]) return;   // 恋・酔・記・ケ以外の重複（旧カウンタのクライアント・反転・シャッフラー・キープ）は出さない
      if (r !== "dup_lover" && k === "dup") x = { play: x.play || 0, fin: 0, w: 0 };   // 酔っ払い・記憶喪失・ケミカルは経験だけ（旧カウンタの勝利・敗北も数えない。タブ合計にも入れない）
      if (r === "lucky_block") x = { play: x.play || 0, fin: x.w || 0, w: x.w || 0 };   // ラッキーブロックは敗北を記録しない（作者指示 2026-12-29。旧カウンタの敗北分も行・タブ合計に入れない）
      groups[k].push([r, x]);
    });
    Object.values(groups).forEach((g) => g.sort((a, b) => (b[1].fin || 0) - (a[1].fin || 0) || (b[1].play || 0) - (a[1].play || 0) || ONW.roleRank(a[0]) - ONW.roleRank(b[0])));
    groups.dup.sort((a, b) => DUP_ORDER.indexOf(a[0]) - DUP_ORDER.indexOf(b[0]));   // 重複役職は固定の並び（恋人/酔っ払い/記憶喪失/ケミカル）
    const TABS = [["village", "村人陣営", ["village"]], ["wolf", "人狼陣営", ["wolf", "mad"]], ["third", "第三陣営", ["third"]], ["dup", "重複役職", ["dup"]]];
    const list = (k) => groups[k].length
      ? groups[k].map(([r, x]) => row(TEAM[k === "mad" ? "wolf" : k][1], DUP_NAMES[r] || rn(r), x, st.rateOf, r, xwinOf(st, r))).join("")
      : `<p class="night-step__hint" style="margin:4px 0;">まだ戦績がありません。</p>`;
    const tabs = TABS.map(([t, label, kinds]) => {
      const tot = sum(kinds.flatMap((k) => groups[k])), on = openTeam === t;
      return `<button type="button" class="pf-team ${TEAM[t][1]}${on ? " on" : ""}" aria-expanded="${on}" onclick="ONW.profile.toggleTeam('${t}')">
        <span>${label}</span><small>${tot.n}戦 ${tot.w}勝</small><b>${pct(st.rateOf(tot.w, tot.n))}</b></button>`;
    }).join("");
    let body = "";
    if (openTeam) {
      const kinds = TABS.find((x) => x[0] === openTeam)[2];
      body = `<div class="pf-roles">` + kinds.map((k) => {
        if (kinds.length === 1) return list(k);
        const t = sum(groups[k]);
        return `<div class="pf-sub"><span>${k === "wolf" ? "人狼系" : "狂人系"}</span><small>${t.n}戦 ${t.w}勝 ${pct(st.rateOf(t.w, t.n))}</small></div>${list(k)}`;
      }).join("") + `</div>`;
    }
    return `<div class="pf-teams">${tabs}</div>${body}`;
  }
  /** 元の役 r の下に出す追加勝利回数（経路カウンタ xwin_* の w） */
  function xwinOf(st, r) {
    const xk = Object.keys(XWIN_PARENT).find((k) => XWIN_PARENT[k] === r);
    return xk ? (((st.roles || {})[xk] || {}).w || 0) : 0;
  }

  /** 死亡回数（マイクラ版 showDeathStats と同じ: 生存 / 全体死亡回数 / 死因別をマイクラ版の並びで全種出す）。
   *  集計カウンタ（setup.sql「11.」）が無いDBでは st.deaths が null なので、その間はセクション自体を出さない */
  function deathsHtml(st) {
    if (!st.deaths) return "";
    const reasons = (ONW.stats && ONW.stats.DEATH_REASONS) || [];
    const cnt = (label) => (st.deaths.reasons || {})[label] || 0;
    const rows = reasons.map((label) =>
      `<div class="pf-row"><span>${esc(label)}</span><span></span><b>${cnt(label)}回</b></div>`).join("");
    const extra = Object.keys(st.deaths.reasons || {}).filter((k) => !reasons.includes(k))
      .map((label) => `<div class="pf-row"><span>${esc(label)}</span><span></span><b>${cnt(label)}回</b></div>`).join("");
    const body = openDeaths ? `
      <div class="pf-sum">
        <div><b>${st.deaths.survive}</b><span>生存</span></div><div><b>${st.deaths.total}</b><span>全体死亡回数</span></div>
      </div>
      <div class="pf-roles">${rows}${extra}</div>` : "";
    return `<button type="button" class="pf-team${openDeaths ? " on" : ""}" style="width:100%" aria-expanded="${openDeaths}" onclick="ONW.profile.toggleDeaths()">
        <span>死亡回数</span><small>死亡 ${st.deaths.total}回</small><b>生存 ${st.deaths.survive}回</b></button>${body}`;
  }

  pf.toggleDeaths = function () {
    if (!lastSt) return;
    openDeaths = !openDeaths;
    const el = document.getElementById("pf-deaths");
    if (el) el.innerHTML = deathsHtml(lastSt);
  };

  /** 戦績/実績タブの切り替え（表示中の相手のデータはそのまま。ペインの表示だけ切り替える） */
  pf.tab = function (t) {
    pfTab = t === "achv" ? "achv" : "stats";
    const s = document.getElementById("pf-pane-stats"), a = document.getElementById("pf-pane-achv");
    if (s) s.hidden = pfTab !== "stats";
    if (a) a.hidden = pfTab !== "achv";
    document.querySelectorAll("[data-pftab]").forEach((b) => b.classList.toggle("on", b.getAttribute("data-pftab") === pfTab));
  };

  pf.toggleTeam = function (t) {
    if (!lastSt) return;
    openTeam = openTeam === t ? null : t;
    const el = document.getElementById("pf-teams");
    if (el) el.innerHTML = teamsHtml(lastSt);
  };

  /** 直近の戦いの下のお気に入り欄。何も保存していないときは「お気に入りを追加」ボタンだけ（作者指定 2026-12-23） */
  function favSectionHtml() {
    if (fav.error) return "";   // setup.sql「15.」未実行の間は出さない
    if (!fav.list.length && !(fav.mine && fav.pending.length)) return fav.mine
      ? `<div class="btn-row pf-fav-row"><button class="btn" onclick="ONW.profile.favAddView()">お気に入りを追加</button></div>` : "";
    return `<div class="btn-row pf-fav-row">
      <button class="btn" onclick="ONW.profile.favListView()">お気に入りの試合（${fav.list.length}）</button>
      ${fav.mine ? `<button class="btn" onclick="ONW.profile.favAddView()">お気に入りを追加</button>` : ""}
    </div>`;
  }

  function statsHtml(st, mine) {
    lastSt = st && !st.error ? st : null; openTeam = null; openDeaths = false;
    if (!st || st.error) return `<h2>戦績</h2><p class="night-step__hint">戦績を読み込めませんでした。（管理者向け: setup.sql の「8.」を実行してください）</p>`;
    if (!st.total) return `<h2>戦績</h2><p class="night-step__hint">まだ戦績がありません。</p>${favSectionHtml()}`;
    // 自分の直近の戦いは押すとリザルトが見れる（他人の分は参加者本人だけなので押せない）
    const recent = st.recent.map((r) => {
      const inner = `${r.won ? "勝" : "負"}<small>${esc(rn(r.final_role || r.initial_role))}</small>`;
      const cls = `pf-chip ${r.won ? "win" : "lose"}`;
      return mine && r.match_key
        ? `<button type="button" class="${cls} pf-chip--btn" title="${esc(rn(r.final_role || r.initial_role))}" onclick="ONW.profile.openMatch('${favKey(r.match_key)}')">${inner}</button>`
        : `<span class="${cls}" title="${esc(rn(r.final_role || r.initial_role))}">${inner}</span>`;
    }).join("");
    return `
      <h2>戦績</h2>
      <div class="pf-sum">
        <div><b>${st.total}</b><span>試合</span></div><div><b>${st.wins}</b><span>勝利</span></div>
        <div><b>${st.losses}</b><span>敗北</span></div><div><b>${pct(st.rate)}</b><span>勝率</span></div>
      </div>
      <h2>陣営別・役職別（最終役職）</h2>
      <div id="pf-teams">${teamsHtml(st)}</div>
      <div id="pf-deaths">${deathsHtml(st)}</div>
      <h2>直近の戦い</h2><div class="pf-recent">${recent}</div>
      ${favSectionHtml()}`;
  }

  const backBtn = `<div class="btn-row" style="justify-content:center;margin-top:14px;"><button class="btn btn--primary" onclick="ONW.profile.backToProfile()">プロフィールに戻る</button></div>`;
  pf.backToProfile = function () { if (cur) pf.open(cur.id, cur.display_name); };

  /** お気に入りの試合の一覧。他人のプロフィールでも見れる（タイトル変更・解除は自分のときだけ）。
   *  タイトルはお気に入りした人が付けたもの。無ければ今までどおり勝敗タイトル＋日付 */
  pf.favListView = function () {
    if (!cur) return;
    const rows = fav.list.map((f) => {
      const sub = [f.title ? (f.result_title || "") : "", fmtDate(f.played_at)].filter(Boolean).join("・");
      const head = `<b>${esc(f.title || f.result_title || "試合")}</b>${sub ? `<small>${esc(sub)}</small>` : ""}`;
      if (fav.mine && favEditKey === f.match_key) return `<div class="pf-fav-item pf-fav-item--edit">
        <span class="pf-fav-item__main">${head}
          <input id="fav-title-edit" class="onw-input pf-fav-title-in" maxlength="${ONW.replay.FAV_TITLE_MAX}" placeholder="タイトル（任意・${ONW.replay.FAV_TITLE_MAX}文字まで）" value="${esc(f.title || "")}"
            onkeydown="if(event.key==='Enter')ONW.profile.saveFavTitle('${favKey(f.match_key)}')"></span>
        <button class="btn" onclick="ONW.profile.saveFavTitle('${favKey(f.match_key)}')">保存</button>
        <button class="btn" onclick="ONW.profile.cancelFavTitle()">取消</button>
      </div>`;
      return `<div class="pf-fav-item">
      <span class="pf-fav-item__main">${head}</span>
      <button class="btn" onclick="ONW.profile.openMatch('${favKey(f.match_key)}')">開く</button>
      ${fav.mine ? `<button class="btn" onclick="ONW.profile.editFavTitle('${favKey(f.match_key)}')">タイトル</button>
      <button class="btn" onclick="ONW.profile.removeFav('${favKey(f.match_key)}')">解除</button>` : ""}
    </div>`;
    }).join("");
    const pendingRows = fav.mine ? fav.pending.map((f) => {
      const sub = [f.title ? (f.result_title || "") : "", fmtDate(f.played_at)].filter(Boolean).join("・");
      return `<div class="pf-fav-item pf-fav-item--pending">
        <span class="pf-fav-item__main"><b>${esc(f.title || f.result_title || "試合")}</b>${sub ? `<small>${esc(sub)}</small>` : ""}
        <small>解除済み（次の試合が始まるまで戻せます）</small></span>
        <button class="btn" onclick="ONW.profile.cancelRemoveFav('${favKey(f.match_key)}')">解除をキャンセル</button>
      </div>`;
    }).join("") : "";
    shell(`<h2>お気に入りの試合</h2>${favMsg ? `<p class="pf-fr__msg">${esc(favMsg)}</p>` : ""}
      ${pendingRows}${rows || (pendingRows ? "" : `<p class="night-step__hint">まだ保存されていません。</p>`)}${backBtn}`);
  };

  /** お気に入り追加: 直近30戦から選ぶ。試合データが保存されている分だけ選べる */
  pf.favAddView = async function () {
    if (!cur || !fav.mine) return;
    const me = ++token;
    shell(`<h2>お気に入りを追加</h2><p class="rs-dim">読み込み中…</p>`);
    const rows = await ONW.replay.recentMatches(cur.id, ONW.replay.RECENT_KEEP);
    const saved = await ONW.replay.savedKeys(rows.map((r) => r.match_key).filter(Boolean));
    if (me !== token) return;
    const favKeys = new Set(fav.list.map((f) => f.match_key));
    const full = fav.list.length >= ONW.replay.FAV_MAX;
    const items = rows.map((r, i) => {
      const has = saved.has(r.match_key), already = favKeys.has(r.match_key);
      const canAdd = has && !already && !full;
      const btn = already ? `<button class="btn" disabled>お気に入り済み</button>`
        : !has ? `<button class="btn" disabled>保存なし</button>`
        : full ? `<button class="btn" disabled>上限です</button>`
        : `<button class="btn" onclick="ONW.profile.addFav('${favKey(r.match_key)}',${i})">追加</button>`;
      const titleIn = canAdd ? `<input id="fav-title-${i}" class="onw-input pf-fav-title-in" maxlength="${ONW.replay.FAV_TITLE_MAX}" placeholder="タイトル（任意・${ONW.replay.FAV_TITLE_MAX}文字まで）">` : "";
      // お気に入りする前でも、役職名を押せばその試合のリザルトが見れる（保存がある分だけ。作者確認 2026-12-27）
      const head = `<b class="${r.won ? "pf-win" : "pf-lose"}">${r.won ? "勝" : "負"}</b> ${esc(rn(r.final_role || r.initial_role))}<small>${esc(fmtDate(r.played_at))}・${r.players || "?"}人</small>`;
      return `<div class="pf-fav-item">
        <span class="pf-fav-item__main">${has && r.match_key ? `<button type="button" class="pf-fav-open" title="リザルトを見る" onclick="ONW.profile.openMatch('${favKey(r.match_key)}')">${head}</button>` : head}${titleIn}</span>
        ${btn}</div>`;
    }).join("");
    shell(`<h2>お気に入りを追加</h2>
      <p class="night-step__hint">直近${ONW.replay.RECENT_KEEP}戦から選べます。お気に入りは${ONW.replay.FAV_MAX}件までです（現在${fav.list.length}件）。</p>
      ${favMsg ? `<p class="pf-fr__msg">${esc(favMsg)}</p>` : ""}
      ${items || `<p class="night-step__hint">まだ戦績がありません。</p>`}${backBtn}`);
  };

  pf.addFav = async function (key, idx) {
    if (pf.busy) return; pf.busy = true;
    const inp = idx != null ? document.getElementById(`fav-title-${idx}`) : null;
    const r = await ONW.replay.addFavorite(key, inp ? inp.value : "");
    pf.busy = false;
    favMsg = r.ok ? "お気に入りに追加しました。" : r.msg;
    if (r.ok && !fav.list.some((f) => f.match_key === key)) {
      const pend = fav.pending.find((f) => f.match_key === key);
      fav.pending = fav.pending.filter((f) => f.match_key !== key);
      if (pend) { pend.title = r.title || pend.title || ""; fav.list.unshift(pend); }
      else {
        const rep = await ONW.replay.get(key);
        fav.list.unshift({ match_key: key, title: r.title || "", result_title: rep && rep.title, played_at: rep && rep.played_at });
      }
    }
    pf.favAddView();
  };

  pf.editFavTitle = function (key) {
    favEditKey = key; favMsg = ""; pf.favListView();
    const inp = document.getElementById("fav-title-edit"); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  };
  pf.cancelFavTitle = function () { favEditKey = null; pf.favListView(); };
  pf.saveFavTitle = async function (key) {
    if (pf.busy) return; pf.busy = true;
    const inp = document.getElementById("fav-title-edit");
    const r = await ONW.replay.setFavoriteTitle(key, inp ? inp.value : "");
    pf.busy = false;
    if (r.ok) {
      const f = fav.list.find((x) => x.match_key === key); if (f) f.title = r.title;
      favEditKey = null; favMsg = r.title ? "タイトルを保存しました。" : "タイトルを消しました。";
    } else favMsg = r.msg;
    pf.favListView();
  };

  pf.removeFav = async function (key) {
    if (pf.busy) return; pf.busy = true;
    const item = fav.list.find((f) => f.match_key === key);
    const r = await ONW.replay.removeFavorite(key);
    pf.busy = false;
    if (r.ok) {
      fav.list = fav.list.filter((f) => f.match_key !== key);
      if (r.undoable && item) fav.pending.unshift(item);   // 次の試合が始まるまでキャンセルできる
      favMsg = r.undoable ? "お気に入りを解除しました。次の試合が始まるまでは戻せます。" : "お気に入りを解除しました。";
    } else favMsg = "解除できませんでした。";
    pf.favListView();
  };

  pf.cancelRemoveFav = async function (key) {
    if (pf.busy) return; pf.busy = true;
    const r = await ONW.replay.cancelRemoveFavorite(key);
    pf.busy = false;
    if (r.ok) {
      const item = fav.pending.find((f) => f.match_key === key);
      fav.pending = fav.pending.filter((f) => f.match_key !== key);
      if (item && !fav.list.some((f) => f.match_key === key)) fav.list.unshift(item);
      favMsg = "解除をキャンセルしました。";
    } else favMsg = r.msg || "戻せませんでした。";
    pf.favListView();
  };

  /** 保存した試合のリザルトを開く（直近の戦い・お気に入りの両方から） */
  pf.openMatch = async function (key) {
    if (!ONW.replay || pf.busy) return;
    pf.busy = true;
    const rep = await ONW.replay.get(key);
    pf.busy = false;
    let w = document.getElementById("replay-overlay");
    if (!w) {
      w = document.createElement("div");
      w.id = "replay-overlay";
      w.onclick = (e) => { if (e.target === w) pf.closeReplay(); };
      document.body.appendChild(w);
    }
    if (!rep || !rep.payload || !rep.payload.result) {
      replayCur = null;
      w.innerHTML = `<div class="pf-card" role="dialog" aria-modal="true">
        <p class="lede">この試合のデータは保存されていません。</p>
        <div class="btn-row" style="justify-content:center;"><button class="btn btn--primary" onclick="ONW.profile.closeReplay()">閉じる</button></div></div>`;
      return;
    }
    replayCur = { key, res: rep.payload.result, chat: rep.payload.chat || [] };
    w.innerHTML = `<div class="replay-box" role="dialog" aria-modal="true">
      <div class="rchat-head"><span>${esc(rep.title || replayCur.res.title || "試合")} <small class="rs-dim">${esc(fmtDate(rep.played_at))}</small></span>
      <span class="rchat-btns"><button class="btn" onclick="ONW.profile.replayPng()">PNGで保存</button><button class="btn" onclick="ONW.profile.closeReplay()">閉じる</button></span></div>
      <div class="replay-body">${ONW.ui.resultSheetHtml({ debugOn: false }, replayCur.res, { replay: true })}</div></div>`;
    const body = w.querySelector(".replay-body"); if (body) body.scrollTop = 0;
  };
  pf.closeReplay = function () { replayCur = null; const w = document.getElementById("replay-overlay"); if (w) w.remove(); };
  pf.replayChat = function () { if (replayCur) ONW.ui.openReplayChat(replayCur.chat, replayCur.res); };
  pf.replayPng = function () { if (replayCur) ONW.png.save(replayCur.res); };

  /** アイコン+名前を押せるリンクにして返す（uid が無いゲストは普通の表示） */
  pf.link = (uid, name, inner) => uid && !(ONW.account && ONW.account.isGuestMode && ONW.account.isGuestMode())
    ? `<span class="pf-link" role="button" tabindex="0" onclick="ONW.profile.open('${esc(uid)}','${esc(name).replace(/'/g, "&#39;")}')">${inner}</span>`
    : inner;

  document.addEventListener("keydown", (e) => { if (e.key === "Escape") pf.close(); });
  ONW.profile = pf;
})(window.ONW);
