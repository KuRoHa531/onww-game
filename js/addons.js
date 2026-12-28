/**
 * addons.js — アドオンシステムの基盤（docs/addon.md）
 * ------------------------------------------------------------
 * ルーム設定の「アドオン設定」に出る項目は、すべてここの登録表（カテゴリと項目）から描く。
 * 項目の ON/OFF は g.addonsOn（有効なアドオンIDの配列）に持ち、ルーム設定と同じ経路で
 * 保存・同期される（端末保存・マイルール・ルールコード・ロビー同期・ホスト引き継ぎ）。
 *
 * いまあるカテゴリは「ベータ役職」(beta_roles) だけ。今後の新役職はベータ役職として
 * 実装し（役職ファイルは js/roles/beta/<陣営>/<役職ID>.js に置き、index.html の
 * 「ベータ役職」の並びに script を1行足す）、下の登録欄に1行足す。ON のときだけ通常の
 * 役職と同じに扱われ、OFF（初期値）のときは配役・変化候補・変化先の有無設定・
 * デッキ外から役職が湧く経路のすべてから外れる。
 * 役職以外のアドオンを足すときは、カテゴリを registerCategory で足し、項目を register で足す。
 */
window.ONW = window.ONW || {};
(function (ONW) {
  const A = { categories: [], defs: [] };
  const byId = (id) => A.defs.find((d) => d.id === id) || null;
  const catById = (id) => A.categories.find((c) => c.id === id) || null;

  /** カテゴリの登録（id は重複不可。name はアドオン設定の見出し、desc はその下の説明） */
  A.registerCategory = function (c) {
    if (!c || !c.id || catById(c.id)) return;
    A.categories.push({ id: c.id, name: c.name || c.id, desc: c.desc || "" });
  };
  /** 項目の登録（id は重複不可。role は対象の役職ID（役職と結びつかない項目は null）。
   *  group はベータ役職の階層メニューでの振り分け（未指定 = 役職定義の陣営で振り分け。
   *  "dup" = 重複役職（(+〇〇) として付くタイプ）として陣営とは別の並びに出す） */
  A.register = function (d) {
    if (!d || !d.id || byId(d.id)) return null;
    const def = { id: d.id, category: d.category || "", name: d.name || "", role: d.role || null, group: d.group || null, desc: d.desc || "" };
    A.defs.push(def);
    return def;
  };
  /** ベータ役職の登録（カテゴリは beta_roles 固定、ID は "beta:<役職ID>" になる。
   *  重複役職は opts.group = "dup" を付けて登録する） */
  A.registerBetaRole = function (role, opts) {
    opts = opts || {};
    return A.register({ id: "beta:" + role, category: "beta_roles", name: opts.name || "", role, group: opts.group || null, desc: opts.desc || "" });
  };
  A.byId = byId;
  A.catById = catById;
  A.defsIn = (catId) => A.defs.filter((d) => d.category === catId);
  /** ベータ役職として登録された役職IDの一覧 */
  A.betaRoles = () => A.defs.filter((d) => d.category === "beta_roles" && d.role).map((d) => d.role);
  A.isBetaRole = (role) => A.defs.some((d) => d.category === "beta_roles" && d.role === role);
  /** ベータ役職の振り分けグループ（"dup" = 重複役職。それ以外は null で、役職定義の陣営で振り分ける） */
  A.betaGroupOf = (role) => { const d = A.defs.find((x) => x.category === "beta_roles" && x.role === role); return d ? d.group : null; };
  /** そのアドオンIDが ON か（ids = 有効なアドオンIDの配列。未登録のIDは常に OFF） */
  A.isOnIn = (ids, id) => !!byId(id) && Array.isArray(ids) && ids.includes(id);
  A.isOn = (g, id) => A.isOnIn(g && g.addonsOn, id);
  /** いま有効なアドオンID（g.addonsOn のうち登録済みのものだけ） */
  A.enabledIds = (g) => A.defs.filter((d) => A.isOn(g, d.id)).map((d) => d.id);
  /** その役職をいまの設定で使えるか（ベータ役職でなければ常に true。ベータ役職はアドオン ON のときだけ true） */
  A.roleEnabledIn = (ids, role) => { const d = A.defs.find((x) => x.category === "beta_roles" && x.role === role); return !d || A.isOnIn(ids, d.id); };
  A.roleEnabled = (g, role) => A.roleEnabledIn(g && g.addonsOn, role);
  /** アドオン設定に出す名前（役職と結びつく項目は役職名を優先する） */
  A.label = (d) => (d.role && ONW.ROLE_INFO && ONW.ROLE_INFO[d.role] ? ONW.ROLE_INFO[d.role].name : d.name || d.id);
  ONW.addons = A;

  // ---- カテゴリ ----
  A.registerCategory({ id: "beta_roles", name: "ベータ役職", desc: "新しく追加された役職です。ONにした役職だけが、配役や変化の候補に入ります。" });

  // ---- ベータ役職の登録（今後の新役職は、役職ファイル js/roles/beta/<陣営>/<役職ID>.js と
  //      index.html の「ベータ役職」の並びへの script 追加に加えて、ここへ1行足す） ----
  A.registerBetaRole("hakamori");   // 墓守（ベータ役職1つ目。js/roles/beta/village/hakamori.js）
  A.registerBetaRole("lucky_block");   // ラッキーブロック（ベータ役職2つ目。js/roles/beta/neutral/lucky_block.js）
  A.registerBetaRole("kitsune_wolf");   // 狐狼（ベータ役職3つ目。js/roles/beta/wolf/wolf/kitsune_wolf.js）
  A.registerBetaRole("kogitsune");   // 子狐（ベータ役職4つ目。js/roles/beta/neutral/kogitsune.js）
  A.registerBetaRole("amnesia", { group: "dup" });   // 記憶喪失（ベータ役職5つ目・重複役職。js/roles/beta/dup/amnesia.js）
  A.registerBetaRole("chemical", { group: "dup" });   // ケミカル（ベータ役職6つ目・重複役職。js/roles/beta/dup/chemical.js）
  A.registerBetaRole("kitsune_hunter");   // キツネ狩り（ベータ役職7つ目。js/roles/beta/village/kitsune_hunter.js）
  A.registerBetaRole("black_fox");   // 黒狐（ベータ役職8つ目。js/roles/beta/neutral/black_fox.js）
  A.registerBetaRole("proxy_agent");   // エージェント（ベータ役職9つ目。js/roles/beta/neutral/proxy_agent.js）
  A.registerBetaRole("twins");   // 双子（ベータ役職10つ目。js/roles/beta/village/twins.js）
  A.registerBetaRole("blasphemer");   // 冒涜者（ベータ役職11つ目。js/roles/beta/neutral/blasphemer.js）
  A.registerBetaRole("oracle");   // 天啓者（ベータ役職12つ目。js/roles/beta/village/oracle.js）
  A.registerBetaRole("whisper_madman");   // 囁やく狂人（ベータ役職13つ目。js/roles/beta/wolf/mad/whisper_madman.js）
  A.registerBetaRole("nezumi_girl");   // ねずみ娘（ベータ役職14つ目。js/roles/beta/neutral/nezumi_girl.js）
  A.registerBetaRole("cinderella");   // シンデレラ（ベータ役職15つ目。js/roles/beta/neutral/cinderella.js）
  A.registerBetaRole("gunman");   // ガンマン（ベータ役職16つ目。js/roles/beta/village/gunman.js）
  A.registerBetaRole("black_bird");   // 黒鳥の狂人（ベータ役職17つ目。js/roles/beta/wolf/mad/black_bird.js）
  A.registerBetaRole("crazy_wolf");   // 狂った狼（ベータ役職18つ目。js/roles/beta/wolf/wolf/crazy_wolf.js）
})(window.ONW);
