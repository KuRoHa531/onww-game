/**
 * debug.js — 本家(マイクラ版)の「デバッグ」メニュー相当（ホスト専用）
 *   結果確認(その時点の最終結果・リアルタイム) / 投票先指定 / 固定役(参加者・墓地・変化後) / CPUの能力先指定 / CPU議論発言ON/OFF / 夜ログ
 * ルーム設定の「デバッグモード」をONにすると有効。ONの間は全員に「デバッグモード中」と表示する。
 * 固定役とCPU能力先は「次の試合」に反映され、「一斉解除」するかデバッグモードをOFFにするまで残る。端末側（localStorage）にも保存し、開き直してもその間は残る。デバッグモードをOFFにすると自動で全部リセットされる（作者指示 2026-12-30）。
 */
window.ONW = window.ONW || {};
(function (ONW) {
  const debug = {};
  const G = () => ONW.game;
  const PH = () => ONW.PHASE;
  const esc = (s) => ONW.utils.esc(s);
  const rn = (r) => ONW.roles.getInfo(r).name;
  const teamCls = (r) => "t-" + ONW.roles.getInfo(r).team;
  const ui = { open: false, tab: "roles", pick: null, sub: null };   // sub: さらに上に重ねる選択（変化後。"t:" + 席のキー）

  /** アドオンOFFのベータ役職は、デバッグの候補・指定にも出さない（判定は js/addons.js の roleEnabled が単一の情報源）。
   *  指定データ自体は消さないので、ONに戻せば以前の指定がそのまま使える */
  const roleOnIn = (game, r) => !ONW.addons || ONW.addons.roleEnabled(game, r);
  const roleOn = (r) => roleOnIn(G(), r);
  const tfGroup = (role) => (ONW.TRANSFORM_GROUPS[role] || []).filter(roleOn);   // 変化候補（OFFのベータ役職を除いた変化先リスト）

  /** 設定データ（固定役 / 変化後 / CPU能力先 / CPU発言OFF）。端末側に保存し、「一斉解除」するかデバッグモードをOFFにするまで開き直しても残る */
  const DBG_KEY = "onw.debugLocks.v1";
  const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
  const loadSaved = () => { try { const v = JSON.parse(localStorage.getItem(DBG_KEY) || "null"); return isObj(v) ? v : null; } catch (e) { return null; } };
  const hasAny = (v) => Array.isArray(v) ? v.some(hasAny) : isObj(v) ? Object.values(v).some(hasAny) : !!v;
  const save = () => { try { const d = G() && G().dbg; if (d && hasAny(d)) localStorage.setItem(DBG_KEY, JSON.stringify(d)); else localStorage.removeItem(DBG_KEY); } catch (e) {} };
  const data = () => { const g = G(); { const d = (g.dbg = isObj(g.dbg) ? g.dbg : loadSaved() || { roles: {}, tf: {}, cpu: {}, cpuTalkOff: false }); ["roles", "tf", "cpu", "master", "mimic", "trail", "chemRoles", "chemTf", "clone", "persona", "mp", "lucky", "luckyPub"].forEach((k) => { if (!isObj(d[k])) d[k] = {}; }); d.cpuTalkOff = !!d.cpuTalkOff; if (!isObj(d.rand)) d.rand = {}; ["cat", "freeter", "visitor", "straw", "exec", "muzzle", "hack", "rabbit", "client", "gw", "hackFake"].forEach((k) => { if (!isObj(d.rand[k])) d.rand[k] = {}; }); ["drunk", "lover", "amnesia", "chemical"].forEach((k) => { if (!Array.isArray(d.rand[k])) d.rand[k] = []; }); return d; } };

  /** 固定役・変化後・能力先・ランダム対象などを全部リセットする（端末側の保存も消える）。「一斉解除」と、デバッグモードをOFFにしたときの両方で使う */
  const clearLocks = (all) => { const d = data(); if (all) d.cpuTalkOff = false; d.roles = {}; d.tf = {}; d.chemRoles = {}; d.chemTf = {}; d.cpu = {}; d.master = {}; d.mimic = {}; d.trail = {}; d.clone = {}; d.persona = {}; d.mp = {}; d.lucky = {}; d.luckyPub = {}; delete d.hakamoriPeek; d.rand = { cat: {}, freeter: {}, visitor: {}, straw: {}, exec: {}, muzzle: {}, hack: {}, rabbit: {}, hackFake: {}, gw: {}, client: {}, drunk: [], lover: [], amnesia: [], chemical: [] }; const g = G(); g.dbgWarn = []; g.dbgVotes = {}; g.dbgFoxVotes = {}; g.dbgDukeVotes = {}; ui.pick = null; ui.sub = null; save(); };
  debug.clearLocks = clearLocks;

  // ---------------------------------------------------------
  // ゲーム側から呼ばれるフック
  // ---------------------------------------------------------
  /** 配役(シャッフル済みのdeck)に固定役を反映する。deckの並び = プレイヤー順 → 墓地 */
  debug.applyLocks = function (game, deck) {
    game.dbgWarn = [];
    if (!game.debugOn || !game.dbg) return;
    const n = game.players.length;
    const keys = [...game.players.map((p) => p.id), ...Array.from({ length: Math.max(0, deck.length - n) }, (_, i) => `center:${i}`)];
    const nameOfKey = (k) => (k.startsWith("center:") ? `墓地${Number(k.slice(7)) + 1}` : (game.players.find((p) => p.id === k) || {}).name || k);
    // 役職固定は絶対: 配役の枚数(設定の役職数)に関係なく、指定した役職をその席に必ず置く（マイクラ版の nextRoleLocks と同じ。山札に無ければ固定した役職をそのまま配る）。
    // 山札の内訳は、固定した役職が山札にある分については必ず保つ。固定席同士が互いの必要なカードを持っている場合
    // （例: 銀色の影固定の席に闇の化身、闇の化身固定の席に銀色の影）も、固定席のカードを交換材料に含めて回す。
    // 以前は固定席のカードを交換材料から外していたため、相手の固定席が持っているカードを取りに行けず、
    // 差し替えになって内訳が崩れていた（闇2・銀2・光4 が 銀3・闇1・光4 になる等。作者報告 2026-12-13）。
    // 山札に無い分だけ、その席のカードを固定役に差し替える（枚数の超過を許す）。
    const lockedIdx = new Set();
    const entries = Object.entries(game.dbg.roles || {}).map(([key, role]) => [keys.indexOf(key), role]).filter(([idx, role]) => idx >= 0 && role && idx < deck.length && roleOnIn(game, role));   // 参加していない人の固定は無視。アドオンOFFのベータ役職の固定も効かない
    entries.forEach(([idx]) => lockedIdx.add(idx));
    if (!entries.length) return;
    const pool = [...deck];   // 固定席に配る分を除いた、残りのカード
    const excess = [];
    entries.forEach(([idx, role]) => {
      const j = pool.indexOf(role);
      if (j >= 0) pool.splice(j, 1);
      else excess.push(idx);   // 山札に無い固定（超過分）
    });
    // 超過分だけ残りのカードを減らす（差し替えで消えるのは、超過した固定席に元々あったカードを優先）
    excess.forEach((idx) => {
      const j = pool.indexOf(deck[idx]);
      pool.splice(j >= 0 ? j : pool.length - 1, 1);
    });
    const out = [...deck];
    entries.forEach(([idx, role]) => { out[idx] = role; });
    // 固定していない席は、残りのカードの中に自分のカードがあればそのまま、無ければ残りから配る
    const rest = [];
    deck.forEach((role, idx) => {
      if (lockedIdx.has(idx)) return;
      const j = pool.indexOf(role);
      if (j >= 0) { pool.splice(j, 1); out[idx] = role; }
      else rest.push(idx);
    });
    rest.forEach((idx) => { out[idx] = pool.shift(); });
    out.forEach((role, idx) => { deck[idx] = role; });
  };
  /** 変化役の「変化後」固定。固定役が変化役のときだけ有効 */
  debug.forcedTransform = function (game, key, before) {
    if (!game.debugOn || !game.dbg) return null;
    const t = (game.dbg.tf || {})[key];
    if (!t || (game.dbg.roles || {})[key] !== before) return null;
    return (ONW.TRANSFORM_GROUPS[before] || []).includes(t) && roleOnIn(game, t) ? t : null;   // アドオンOFFのベータ役職への変化固定は効かない（通常の抽選に戻る）
  };
  /** 従者のご主人の指定（持ち主のID → ご主人のID）。従者を配られた人にだけ使われる。指定した人が参加していなければ無視（呼び出し側で確認） */
  debug.servantMaster = function (game, id) {
    if (!game.debugOn || !game.dbg) return null;
    return (game.dbg.master || {})[id] || null;
  };
  /** ランダムに決まる対象の指定（全プレイヤー対象）。kind: "cat"=猫又・黒猫・ネコカボチャ・虎の狂人の道連れ先 / "freeter"=就職先を選べなかったフリーターの就職先 / "straw"=わら人形の自動選択。
   *  持ち主のID → 対象のID（指定なしなら null。対象が使えない状況なら、呼び出し側でランダムに戻す） */
  /** 銀狼のハッキングで「何と思い込ませるか」の指定（銀狼のID → 役職ID）。指定なし・デバッグ中でないときは null（墓地からランダム） */
  debug.randHackFake = function (game, id) {
    if (!game.debugOn || !game.dbg || !game.dbg.rand) return null;
    const r = (game.dbg.rand.hackFake || {})[id];
    return r && ONW.ROLE_INFO[r] && roleOnIn(game, r) ? r : null;
  };
  debug.randTarget = function (game, kind, id) {
    if (!game.debugOn || !game.dbg || !game.dbg.rand) return null;
    return ((game.dbg.rand[kind] || {})[id]) || null;
  };
  /** ギャンブラーの票数の指定（0〜3）。指定がない人・デバッグ中でないときは undefined（通常の抽選）。ONW.gambler.reset が使う。
   *  指定する場所は「能力先」タブ（固定した人の「の能力先」パネルの「ギャンブラーの票数」）。ギャンブラー固定、または光の使徒固定で変化先がギャンブラーの人だけ（debug.gamblerWeightOk） */
  /** ギャンブラーの票数を指定できる人か: その人がギャンブラーで固定されている / 光の使徒で固定されていて変化先がギャンブラーに指定されているときだけ（それ以外の人には指定欄を出さない。前に指定した値が残っていても使わない） */
  debug.gamblerWeightOk = function (game, id) {
    const d = game && game.dbg; if (!d) return false;
    const r = (d.roles || {})[id];
    return r === "gambler" || (r === "light_apostle" && (d.tf || {})[id] === "gambler");
  };
  debug.gamblerWeight = function (game, id) {
    if (!game.debugOn || !game.dbg || !game.dbg.rand || !game.dbg.rand.gw) return undefined;
    if (!debug.gamblerWeightOk(game, id)) return undefined;
    const v = game.dbg.rand.gw[id];
    return Number.isFinite(v) && v >= 0 && v <= 3 ? v : undefined;
  };
  /** 酔っ払いにする人のID一覧（指定なしなら空）。呼び出し側で、指定した人を先に酔わせ、残りの枠はこれまで通りランダム */
  debug.drunkIds = function (game) {
    if (!game.debugOn || !game.dbg || !game.dbg.rand) return [];
    return (game.dbg.rand.drunk || []).filter((id) => game.players.some((p) => p.id === id));
  };
  /** 記憶喪失にする人のID一覧（指定なしなら空）。呼び出し側で、指定した人を先に付け、残りの枠はこれまで通りランダム */
  debug.amnesiaIds = function (game) {
    if (!game.debugOn || !game.dbg || !game.dbg.rand) return [];
    return (game.dbg.rand.amnesia || []).filter((id) => game.players.some((p) => p.id === id));
  };
  /** ケミカルにする人のID一覧（指定なしなら空。ロビーではCPU席 cpu_N も数える＝配役の必要枚数に反映する） */
  debug.chemicalIds = function (game) {
    if (!game.debugOn || !game.dbg || !game.dbg.rand) return [];
    if (ONW.addons && !ONW.addons.roleEnabled(game, "chemical")) return [];
    return (game.dbg.rand.chemical || []).filter((id) => game.players.some((p) => p.id === id) || /^cpu_\d+$/.test(id) && +id.slice(4) <= (game.cpuCount || 0));
  };
  /** ケミカルのもう1枚の固定（持ち主キー → 役職ID。ケミカル指定の人だけ有効。指定なしなら null） */
  debug.chemicalSubRole = function (game, id) {
    if (!game.debugOn || !game.dbg || !game.dbg.chemRoles) return null;
    if (!debug.chemicalIds(game).includes(id)) return null;
    const r = game.dbg.chemRoles[id];
    return r && ONW.ROLE_INFO[r] && roleOnIn(game, r) ? r : null;
  };
  /** ケミカルのもう1枚が変化役のときの「変化後」固定（指定なしなら null） */
  debug.chemicalSubTf = function (game, id) {
    const base = debug.chemicalSubRole(game, id);
    if (!base || !game.dbg.chemTf) return null;
    const t = game.dbg.chemTf[id];
    return t && (ONW.TRANSFORM_GROUPS[base] || []).includes(t) && roleOnIn(game, t) ? t : null;
  };
  /** 恋人にする組 [[a,b],...]（2人とも参加している組だけ）。呼び出し側で、指定した組を先に作り、残りの組はこれまで通りランダム */
  debug.loverPairs = function (game) {
    if (!game.debugOn || !game.dbg || !game.dbg.rand) return [];
    const ok = (id) => game.players.some((p) => p.id === id);
    return (game.dbg.rand.lover || []).filter((pr) => Array.isArray(pr) && pr.length === 2 && pr[0] !== pr[1] && ok(pr[0]) && ok(pr[1]));
  };
  /** 模倣の人狼の模倣先の指定（持ち主のID → 役職ID。指定なしなら null。8of9。mimic_wolf.js の choose が見る。模倣できない役職は choose 側で無視される） */
  debug.mimicRole = function (game, id) {
    if (!game.debugOn || !game.dbg) return null;
    const r = (game.dbg.mimic || {})[id];
    return r && roleOnIn(game, r) ? r : null;
  };
  /** 墓守がめくる墓地の指定（墓地の番号、または保持者ID→墓地の番号の対応表。指定なしなら null。hakamori.js の decidePeeks が保持者ごとに見る） */
  debug.hakamoriPeek = function (game, id) {
    if (!game || !game.debugOn || !game.dbg) return null;
    const v = game.dbg.hakamoriPeek;
    if (Number.isInteger(v) && v >= 0) return v;
    if (v && typeof v === "object") { const x = v[id]; return Number.isInteger(x) && x >= 0 ? x : null; }
    return null;
  };
  /** ラッキーブロックの抽選の指定（持ち主キー → "win" | "lose" | 変化先の役職ID。指定なしなら null。lucky_block.js の draw が見る） */
  debug.luckyBlock = function (game, key) {
    if (!game || !game.debugOn || !game.dbg) return null;
    const v = (game.dbg.lucky || {})[key];
    if (v === "win" || v === "lose") return { kind: v };
    if (typeof v === "string" && ONW.ROLE_INFO && ONW.ROLE_INFO[v] && roleOnIn(game, v)) return { kind: "change", role: v };
    return null;
  };
  /** ラッキーブロックの公開抽選の指定（保持者ID → "what" | "none" | "who"。指定なしなら null。lucky_block.js の pubDraw が見る） */
  debug.luckyBlockPub = function (game, id) {
    if (!game || !game.debugOn || !game.dbg) return null;
    const v = (game.dbg.luckyPub || {})[id];
    return v === "what" || v === "none" || v === "who" ? v : null;
  };
  /** クローンの思い込み役職の指定（持ち主のID → 役職ID。指定なしなら null。clone.js の ensure が見る。村人陣営・クローン以外だけ有効。マイクラ版の game.nextCloneThoughtRoles に相当） */
  debug.cloneRole = function (game, id) {
    if (!game.debugOn || !game.dbg) return null;
    const r = (game.dbg.clone || {})[id];
    return r && roleOnIn(game, r) ? r : null;
  };
  /** ペルソナの仮面役職の指定（持ち主のID → 役職ID。指定なしなら null。persona.js の drawMask が見る。仮面の除外リストに入っている役職は persona.js 側で無視される） */
  debug.personaMask = function (game, id) {
    if (!game.debugOn || !game.dbg) return null;
    const r = (game.dbg.persona || {})[id];
    return r && roleOnIn(game, r) ? r : null;
  };
  /** 多重人格の初期人格の指定（持ち主のID → "villager" / "madman"。指定なしなら null。multiple_personality.js の register が見る） */
  debug.mpPersona = function (game, id) {
    if (!game.debugOn || !game.dbg) return null;
    const v = (game.dbg.mp || {})[id];
    return v === "villager" || v === "madman" ? v : null;
  };
  /** 開拓者の運命の指定（持ち主のID → 運命 destruction / preservation / harmony / remembrance / elation。指定なしなら null。4of4-b。trailblazer.js の choose が見る）。
   *  配られた開拓者（最初に自分に配られたカード）だけに効く。墓荒らし・怪盗で手にしたときは、そのカードの運命を引き継ぐ（指定は見ない） */
  debug.trailFate = function (game, id) {
    if (!game || !game.debugOn || !game.dbg) return null;
    const f = (game.dbg.trail || {})[id];
    if (!f || !ONW.trailblazer || !ONW.trailblazer.FATES.includes(f)) return null;
    return game.initialRoles && game.initialRoles[id] === ONW.ROLE.TRAILBLAZER ? f : null;
  };
  /** CPUの夜の能力先指定 { player?, players?, graves?, cosRole?, nanokaMode?, hotaruChoice? }（cosRole: コスプレイヤーがコスプレする役職ID / "none"=コスプレしない。nanokaMode: なのかが変化する形態の役職ID。hotaruChoice: ホタルの変身の選択 "sam"=サムに変身する / "hotaru"=変身しない） */
  debug.cpuTarget = function (game, id) {
    if (!game.debugOn || !game.dbg) return null;
    return (game.dbg.cpu || {})[id] || null;
  };

  // ---------------------------------------------------------
  // ON/OFF
  // ---------------------------------------------------------
  /** デバッグモードをONにできる人か。HTMLを直接開いている(file:// や、AndroidのChromeの content://、127.0.0.1 や localhost・LAN内のIPで開いたとき)は誰でも。オンラインのサーバーでは、ログイン中で、アカウントのID(user_id)が下の2つのときだけ */
  const DEBUG_USER_IDS = ["kuroha_tofu", "crohavia_tofu"];
  debug.allowed = function () {
    try {
      const loc = window.location || {}, host = String(loc.hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
      if (!/^https?:$/.test(loc.protocol || "")) return true;   // file: / content:（AndroidのChromeでファイルを直接開いたとき）など、httpでもhttpsでもない＝HTMLを直接開いている
      if (host === "" || host === "localhost" || host.endsWith(".localhost") || host === "::1" || host === "0.0.0.0" || /^127\./.test(host)) return true;   // 自分のパソコン・端末の中のサーバー（127.0.0.1 など。ローカルのビューアで開いたとき）
      if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return true;   // 家やLANの中のサーバー（プライベートIP）
      const u = ONW.account && ONW.account.activeUser ? ONW.account.activeUser() : ONW.account && ONW.account.user;   // ゲストモード中はアカウント由来のデバッグ許可も使わない
      return !!(u && u.user_id && DEBUG_USER_IDS.includes(String(u.user_id).trim().toLowerCase()));
    } catch (e) { return false; }
  };

  debug.toggle = function () {
    const g = G();
    if (!ONW.net.isHost || g.inGame) return;
    if (!g.debugOn && !debug.allowed()) return;   // ONにできるのは許可された人だけ（OFFにするのは誰でもできる）
    if (!g.debugOn && !window.confirm("デバッグモードをONにします。\n参加者全員の画面に「デバッグモード中」と表示されます。")) return;
    g.debugOn = !g.debugOn;
    try { localStorage.setItem("onw.debugOn.v1", g.debugOn ? "1" : "0"); } catch (e) {}   // ブラウザを開き直してもON/OFFを維持（ルーム作成時に復元）
    if (!g.debugOn) { ui.open = false; clearLocks(true); }   // OFFにしたら変化先固定なども自動でリセット（端末側の保存も消える。作者指示 2026-12-30）
    ONW.net.syncLobby();
  };

  // ---------------------------------------------------------
  // 画面（#debug-root に描く。通常の画面の再描画には巻き込まれない）
  // ---------------------------------------------------------
  const attr = (s) => JSON.stringify(String(s)).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const b = (label, fn, args = [], cls = "", dis = false) =>
    `<button class="btn dbg-b ${cls}" ${dis ? "disabled" : ""} onclick="ONW.debug.${fn}(${args.map(attr).join(",")})">${label}</button>`;
  const hint = (t) => `<p class="night-step__hint">${t}</p>`;
  const cpuBadge = ' <small class="cb-cpu">CPU</small>';
  // 選択パネルは全部これで出す: 行をずらさず、デバッグパネルの上に重ねる。大きさと右上の×の位置は共通（背景の外側をタップしても閉じる）
  const ovl = (title, closeFn, closeArgs, body, cls = "") => { const ck = `ONW.debug.${closeFn}(${closeArgs.map(attr).join(",")})`; return `<div class="dbg-ovl ${cls}" onclick="${ck}"><div class="dbg-ovl__box" onclick="event.stopPropagation()"><div class="dbg-ovl__head"><span class="dbg-ovl__ttl">${title}</span><button class="btn dbg-ovl__x" aria-label="閉じる" onclick="${ck}">×</button></div><div class="dbg-ovl__body">${body}</div></div></div>`; };
  const row = (left, right) => `<div class="dbg-row"><span class="dbg-l">${left}</span><span class="dbg-r">${right}</span></div>`;

  function el(id, cls) {
    let e = document.getElementById(id);
    if (!e) { e = document.createElement("div"); e.id = id; if (cls) e.className = cls; document.body.appendChild(e); }
    return e;
  }
  const inGame = () => { const g = G(); return !!g.inGame && g.players.length > 0; };
  const inLobby = () => { const g = G(); return !g.inGame && g.phase === PH().LOBBY; };

  /** ロビーでの固定対象（参加者 + CPU / 墓地） */
  function slots() {
    const g = G();
    const humans = (g.players || []).filter((p) => !p.isCpu && !p.spectate).map((p) => ({ key: p.id, name: p.name }));
    const cpus = Array.from({ length: g.cpuCount || 0 }, (_, i) => ({ key: `cpu_${i + 1}`, name: (g.cpuNames && g.cpuNames[i]) || `CPU${i + 1}`, cpu: true }));
    const graves = Array.from({ length: g.graveCount || 0 }, (_, i) => ({ key: `center:${i}`, name: `墓地${i + 1}` }));
    return { players: [...humans, ...cpus], graves };
  }

  // ---- 結果確認（その時点での最終結果。試合中は状態が変わるたびに更新される）----
  /** 役職の流れ（最初の役職 → 入れ替わるたびの役職 → いまの役職）。最終結果の「役職の流れ」と同じ並び */
  function roleFlow(g, id) {
    const seg = (r, last) => `<span class="${teamCls(r)}">${esc(rn(r))}</span>`;
    const ini = g.initialRoles[id], fin = g.currentRoles[id], from = g.transformFrom && g.transformFrom[id];
    const trail = ((g.roleTrail || {})[id] || []).slice();
    const flow = [];
    if (from) flow.push(from);
    flow.push(ini);
    trail.forEach((r) => flow.push(r));
    if (flow[flow.length - 1] !== fin) flow.push(fin);
    let h = flow.map((r) => seg(r)).join(" → ");
    const tags = [];
    if (g.chemicalOverlay && g.chemicalOverlay[id]) { const o = g.chemicalOverlay[id];
      const hk = (r) => (r && ONW.ROLE_INFO[r] ? `<span class="${teamCls(r)}">(+${esc(ONW.chemical ? ONW.chemical.shortName(r) : rn(r))})</span>` : "");
      const segS = (r) => `<span class="${teamCls(r)}">${esc(ONW.chemical ? ONW.chemical.shortName(r) : rn(r))}</span>`;
      // 全ての段階にその時点のもう1枚を付ける（最終結果の履歴と同じ「2枚 → 2枚」。作者指摘 2026-12-12）
      const pairs = flow.map((r, k) => {
        const sub = k === flow.length - 1 ? o.current : (k === 0 && from && o.from ? o.from : o.initial);
        return `${segS(r)}${k === flow.length - 1 ? hk((g.hackRole || {})[id]) : ""}＆<span class="${teamCls(sub)}">${esc(ONW.chemical ? ONW.chemical.shortName(sub) : rn(sub))}</span>${k === flow.length - 1 ? hk(o.state && o.state.hackRole) : ""}`;
      });
      if (o.from && !from) pairs.unshift(`${segS(ini)}＆<span class="${teamCls(o.from)}">${esc(ONW.chemical ? ONW.chemical.shortName(o.from) : rn(o.from))}</span>`);
      else if (!o.from && o.initial !== o.current && flow.length === 1) pairs.unshift(`${segS(ini)}＆<span class="${teamCls(o.initial)}">${esc(ONW.chemical ? ONW.chemical.shortName(o.initial) : rn(o.initial))}</span>`);
      if (pairs.length > 1 && ONW.chemical && ONW.chemical.tagForRoles([flow[0], o.from || o.initial]) === "(+ケ)") pairs[0] += "(+ケ)";
      h = pairs.join(" → ") + "(+ケミカル)"; }
    if (g.amnesiaOverlay && g.amnesiaOverlay[id]) tags.push("記憶喪失");
    if (g.drunkOverlay && g.drunkOverlay[id]) tags.push("酔っ払い");
    if (ONW.isLover && ONW.isLover(g, id)) tags.push("恋人");
    if ((g.promotedWolfIds || []).includes(id)) tags.push("人狼");
    if (tags.length) h += ` <small class="dbg-val">(+${esc(tags.join("・"))})</small>`;
    return h;
  }
  /** その時点で試合を終えたとしたときの勝敗（試合の状態は書き換えず、コピーで判定する。投票が始まってから） */
  function previewWinners(g) {
    if (g.winTitle && g.phase === PH().ONLINE_RESULT) return { title: g.winTitle, winners: (g.winnerIds || []) };
    if (![PH().ONLINE_VOTE].includes(g.phase) || !Object.keys(g.votes || {}).length) return null;
    try {
      const c = JSON.parse(JSON.stringify(g));
      ONW.vote.determineWinners(c);
      return { title: c.winTitle, winners: c.winnerIds || c.players.filter((p) => (c.winners || []).includes(ONW.roles.getInfo(c.currentRoles[p.id]).team)).map((p) => p.id) };
    } catch (e) { return { error: true }; }
  }
  function tabResults() {
    const g = G();
    if (!inGame() || !Object.keys(g.initialRoles || {}).length) return hint("試合中に、その時点での最終結果（全員の役職の流れ・生死・墓地）がリアルタイムで表示されます。");
    // 最終結果と同じシート（勝敗・役職履歴・墓地・夜行動結果・昼行動結果・役職情報）を、いまの状態で試合が終わったとしたときのデータで出す。投票結果の欄は出さない
    let res = null;
    try { res = ONW.net.previewResult(); } catch (e) { res = null; }
    if (res) return `<div class="dbg-result">${ONW.ui.resultSheetHtml(g, res, { preview: true })}</div>${(res.info || []).length ? `<div class="dbg-h">情報確認（全員）</div><div class="dbg-rinfo">${ONW.ui.resultInfoHtml(res)}</div>` : ""}`;
    // 作れなかったとき（簡易表示。原因も出す）
    const why = ONW.net.previewError ? `<p class="night-step__hint">最終結果を作れなかったので簡易表示です（${esc(ONW.net.previewError)}）。</p>` : "";
    const dead = new Set([...(g.deadIds || []), ...(g.executed || []), ...(g.eliminated || [])]);
    const tally = (() => { try { return ONW.vote.tally(g) || {}; } catch (e) { return {}; } })();
    const pw = previewWinners(g), winSet = new Set(pw && pw.winners || []);
    const head = pw ? (pw.error ? hint("勝敗の仮判定はできませんでした。") : `<div class="dbg-h">勝敗（その時点）: ${esc(pw.title || "未定")}</div>`) : hint("勝敗は、投票が始まると仮判定が出ます。");
    const ps = g.players.map((p) => {
      const mark = dead.has(p.id) ? ' <span class="t-wolf">✕</span>' : "";
      const v = tally[p.id] ? ` <small class="dbg-val">${tally[p.id]}票</small>` : "";
      const win = pw && !pw.error ? (winSet.has(p.id) ? ' <span class="t-village">勝</span>' : ' <small class="dbg-val">負</small>') : "";
      return row(esc(p.name) + (p.isCpu ? cpuBadge : "") + mark + v + win, roleFlow(g, p.id));
    }).join("");
    const cs = (g.center || []).map((r, i) => {
      const from = (g.centerTransformFrom || [])[i];
      return row(`墓地${i + 1}`, (from ? `<span class="${teamCls(from)}">${esc(rn(from))}</span> → ` : "") + `<span class="${teamCls(r)}">${esc(rn(r))}</span>`);
    }).join("");
    return why + head + ps + cs;
  }
  let liveTimer = null;
  function liveTick() {
    clearTimeout(liveTimer); liveTimer = null;
    if (ui.open && ui.tab === "roles" && ONW.net && ONW.net.isHost) { debug.render(); liveTimer = setTimeout(liveTick, 1000); }   // 結果確認を開いている間は1秒ごとに見直す（中身が同じなら描き直さない）
  }

  // ---- 投票先指定 ----
  /** 投票の種類ごとに指定できる: 妖狐投票（妖狐がいるとき）/ 魔界公爵追放会議（魔界公爵がいるとき）/ 通常投票。どれもいないときは、今までどおり通常投票の指定だけ。
   *  入れ物は net.js の g.dbgFoxVotes / g.dbgDukeVotes / g.dbgVotes。魔界公爵追放会議は、会議が開かれたとき（人狼判定が死んだなど）にだけ使われる */
  function tabVotes() {
    const g = G();
    if (!inGame() || ![PH().ONLINE_DAY, PH().ONLINE_VOTE].includes(g.phase)) return hint("昼の議論〜投票の間に使えます。指定した票は、妖狐投票・魔界公爵追放会議・通常投票で別々に指定できます（妖狐や魔界公爵がいるとき）。");
    const nm = (id) => (g.players.find((p) => p.id === id) || {}).name || "?";
    const hasFox = !!(ONW.foxVote && (ONW.foxVote.triggers(g).length > 0 || (g.foxVote && g.foxVote.active)));   // 妖狐投票が発生する盤面だけ（狐狼単体では発生しないので対象集合 living ではなく発生条件 triggers で見る）
    const dukeNow = !!(g.dukeMeeting && g.dukeMeeting.active);
    const hasDuke = dukeNow || !!(ONW.demonDuke && g.players.some((p) => g.currentRoles && g.currentRoles[p.id] === ONW.ROLE.DEMON_DUKE));
    const foxNow = !!(g.foxVote && g.foxVote.active);
    const targets = () => g.players;   // 自分自身も選べる（自投票）
    // kind: "f" = 妖狐投票 / "d" = 魔界公爵追放会議 / "v" = 通常投票
    const section = (kind) => {
      const forced = (kind === "f" ? g.dbgFoxVotes : kind === "d" ? g.dbgDukeVotes : g.dbgVotes) || {};
      const live = g.phase === PH().ONLINE_VOTE && (kind === "f" ? foxNow : kind === "d" ? dukeNow : !foxNow && !dukeNow);   // いま行われている投票と同じ種類のときだけ「投票済」を出す
      const rows = g.players.map((p) => {
        const cur = forced[p.id] ? `指定: ${esc(nm(forced[p.id]))}` : (live && g.votes[p.id]) ? `投票済: ${esc(nm(g.votes[p.id]))}` : "未指定";
        let h = row(esc(p.name) + (p.isCpu ? cpuBadge : ""), `<span class="dbg-val">${cur}</span> ${b("変更", "pick", [kind + ":" + p.id])}`);
        if (ui.pick === kind + ":" + p.id) h += ovl(`${esc(p.name)}${p.isCpu ? cpuBadge : ""} <small class="dbg-dim">の投票先</small>`, "pick", [kind + ":" + p.id], `${targets().map((t) => b(esc(t.name) + (t.id === p.id ? "（自投票）" : ""), "voteSet", [p.id, t.id, kind])).join("")}${b("指定を解除", "voteSet", [p.id, "", kind], "dbg-clear")}`);
        return h;
      }).join("");
      const all = ui.pick === kind + "all" ? ovl("全員の投票先を一括指定", "pick", [kind + "all"], g.players.map((t) => b(esc(t.name), "voteAll", [t.id, kind])).join("")) : "";
      return rows + `<div class="dbg-actions">${b("自投票", "voteSelf", [kind])}${b("2/2", "voteTwo", [kind])}${b("全員の投票先を一括指定", "pick", [kind + "all"])}${b("全員の指定を解除", "voteClear", [kind])}</div>${all}`;
    };
    if (!hasFox && !hasDuke) return section("v");
    const now = (on) => (on ? "（いま行われています）" : "");
    return (hasFox ? `<div class="dbg-h">妖狐投票${now(foxNow)}</div>${section("f")}` : "") +
      `<div class="dbg-h">通常投票${now(g.phase === PH().ONLINE_VOTE && !foxNow && !dukeNow)}</div>${section("v")}` +
      (hasDuke ? `<div class="dbg-h">魔界公爵追放会議${now(dukeNow)}</div><div class="dbg-hint">会議が開かれたとき（人狼判定の死亡など）だけ使われます。会議では生存者だけが投票でき、死んだ人の指定は無視されます。</div>${section("d")}` : "");   // 並び: 妖狐投票 → 通常投票 → 魔界公爵追放会議（実際に行われる順）
  }

  // ---- 役職の検索（デバッグの役職選択グリッド用。入力しても再描画せず、その場でボタンの表示だけを切り替える＝入力欄のフォーカスが外れない） ----
  const normQ = (s) => String(s || "").replace(/[\s　]/g, "").replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).toLowerCase();   // 空白除去・カタカナ→ひらがな・小文字化（探偵の亡霊の入力正規化と同じ）
  const roleSearchKey = (r) => { const kana = (ONW.detectiveGhost && ONW.detectiveGhost.kanaOf) ? ONW.detectiveGhost.kanaOf(r) : ""; return normQ(`${rn(r)} ${kana || ""} ${r}`); };   // 役職名＋読み仮名（wiki-data の kana 転記）＋役職IDで引ける
  const withRq = (html, r) => html.replace("<button ", `<button data-rq="${esc(roleSearchKey(r))}" `);   // ボタンに検索キーを埋める
  const searchBox = () => `<div class="dbg-searchrow"><input class="dbg-search" type="search" placeholder="役職を検索（名前・読み）" oninput="ONW.debug.roleSearch(this)"></div>`;

  /** 役職ボタンを陣営ごとに見出し付きで並べる。人狼陣営は「変化役 / 人狼系 / 狂人系」に分ける。見出しが1つだけなら見出しは出さない。
   *  役職が多いとき（10以上）は先頭に検索ボックスを付け、グリッド（.dbg-rolegrid）にまとめる。検索は debug.roleSearch がDOMだけで処理する */
  function groupBtns(list0, mkBtn) {
    const list = ONW.sortByRoleOrder(list0);   // 役職の並びは基準(ONW.ROLE_ORDER)
    const teamOf = (r) => ONW.roles.getInfo(r).team, T = ONW.TEAM;
    const isMad = (r) => ONW.MAD_KIND.includes(r), isWolfKind = (r) => ONW.WOLF_KIND.includes(r);
    const wolfSide = list.filter((r) => teamOf(r) === T.WOLF);
    const sections = [
      ["村人陣営", "village", list.filter((r) => teamOf(r) === T.VILLAGE)],
      ["人狼陣営 ─ 変化役", "wolf", wolfSide.filter((r) => !isMad(r) && !isWolfKind(r))],
      ["人狼陣営 ─ 人狼系", "wolf", wolfSide.filter((r) => isWolfKind(r) && !isMad(r))],
      ["人狼陣営 ─ 狂人系", "wolf", wolfSide.filter(isMad)],
      ["第三陣営", "third", list.filter((r) => ![T.VILLAGE, T.WOLF].includes(teamOf(r)))],
    ].filter(([, , l]) => l.length);
    const btns = (l) => l.map((r) => withRq(mkBtn(r), r)).join("");
    const inner = sections.length <= 1 ? btns(list) : sections.map(([t, c, l]) => `<div class="dbg-grp t-${c}">${t}</div>${btns(l)}`).join("");
    const grid = `<div class="dbg-rolegrid">${inner}<div class="dbg-noresult" style="display:none">見つかりませんでした</div></div>`;
    return list.length >= 10 ? searchBox() + grid : grid;
  }

  // ---- 固定役 ----
  function tabLocks() {
    const g = G(), d = data();
    if (!inLobby()) return hint("固定役はルーム（ロビー）で設定します。次の試合に反映されます。");
    const { players, graves } = slots();
    const valid = new Set([...players, ...graves].map((s) => s.key));
    const nmOf = (k) => (players.find((s) => s.key === k) || {}).name || "?";
    const deckRoles = ONW.sortByRoleOrder(Object.keys(ONW.ROLE_INFO)).filter((r) => (g.roleCounts[r] || 0) > 0);
    const slotRow = (s) => {
      const role = d.roles[s.key] && roleOn(d.roles[s.key]) ? d.roles[s.key] : null;   // アドオンOFFのベータ役職の固定は表示もしない（データは残る）
      const isGrave = s.key.startsWith("center:");
      const myLv = isGrave ? -1 : (d.rand.lover || []).findIndex((pr) => (pr || []).includes(s.key));
      const mateNm = myLv >= 0 ? ((d.rand.lover[myLv] || []).filter((x) => x !== s.key && valid.has(x)).map(nmOf)[0]) : "";   // 相方がまだ選ばれていない（1人だけの組）なら、恋人にはならない
      const chemOn = !isGrave && (d.rand.chemical || []).includes(s.key) && roleOn("chemical");
      const chemSub = chemOn && d.chemRoles[s.key] && roleOn(d.chemRoles[s.key]) ? d.chemRoles[s.key] : null;
      const chemSubTf = chemSub && d.chemTf[s.key] && roleOn(d.chemTf[s.key]) ? d.chemTf[s.key] : null;
      const dupLab = (chemOn ? `${chemSub ? `＆${esc(ONW.chemical ? ONW.chemical.shortName(chemSub) : rn(chemSub))}${chemSubTf ? `→${esc(ONW.chemical ? ONW.chemical.shortName(chemSubTf) : rn(chemSubTf))}` : ""}` : ""}${ONW.chemical ? ONW.chemical.tagForRoles([chemSubTf || chemSub, d.tf[s.key] && roleOn(d.tf[s.key]) ? d.tf[s.key] : role]) : "(+ケミカル)"}` : "") + (!isGrave && (d.rand.amnesia || []).includes(s.key) ? "(+記憶喪失)" : "") + (!isGrave && (d.rand.drunk || []).includes(s.key) ? "(+酔っ払い)" : "") + (myLv >= 0 ? `(+恋人${myLv + 1}:${mateNm ? esc(mateNm) : "相方未選択"})` : "");
      const lab = (role ? esc(chemOn && ONW.chemical ? ONW.chemical.shortName(role) : rn(role)) + (d.tf[s.key] && roleOn(d.tf[s.key]) ? `→${esc(chemOn && ONW.chemical ? ONW.chemical.shortName(d.tf[s.key]) : rn(d.tf[s.key]))}` : "") : "固定なし") + dupLab;   // 例: 闇の化身→人狼(+恋人1) / 村人(+酔っ払い)(+恋人2)
      let h = row(esc(s.name) + (s.cpu ? cpuBadge : ""), `<span class="dbg-val">${lab}</span> ${b("変更", "pick", ["l:" + s.key])}`);
      if (ui.pick === "l:" + s.key) {
        const roleBtn = (r) => b(esc(rn(r)), "lockSet", [s.key, r], role === r ? "dbg-on" : "");   // 固定は配役の枚数を超えて指定できる（固定が最優先）
        // 陣営ごとに見出しを付けて並べる。人狼陣営は 変化役 / 人狼系 / 狂人系 に分ける（役職の選択も「変化後」の選択も同じ並べ方）
        const rb = groupBtns(deckRoles, roleBtn);
        const tfOn = !!(role && ONW.TRANSFORM_GROUPS[role]);
        const tfCur = d.tf[s.key] && roleOn(d.tf[s.key]) ? d.tf[s.key] : "";   // アドオンOFFのベータ役職が指定されていたら、変化後は未指定として見せる
        const tg = tfOn ? `<div class="dbg-sub">変化後</div>${b(tfCur ? `${esc(rn(tfCur))}（変更）` : "ランダム（変更）", "tfOpen", [s.key], tfCur ? "dbg-on" : "")}` : "";   // 変化後は、さらに上に重ねるメニューで選ぶ
        const tfSub = tfOn && ui.sub === "t:" + s.key ? ovl(`${esc(s.name)}${s.cpu ? cpuBadge : ""} <small class="dbg-dim">${esc(rn(role))} の変化後</small>`, "subClose", [], `${b("ランダム", "tfSet", [s.key, ""], !tfCur ? "dbg-on" : "")}${groupBtns(tfGroup(role), (t) => b(esc(rn(t)), "tfSet", [s.key, t], tfCur === t ? "dbg-on" : ""))}`, "dbg-ovl--2") : "";
        const maxPairs = Math.min(5, Math.floor(players.length / 2));
        const chemPick = chemOn ? `<div class="dbg-sub">ケミカルのもう1枚</div>${b(chemSub ? `${esc(rn(chemSub))}${chemSubTf ? `→${esc(rn(chemSubTf))}` : ""}（変更）` : "ランダム（変更）", "chemOpen", [s.key], chemSub ? "dbg-on" : "")}` : "";
        const chemSubOvl = chemOn && ui.sub === "chem:" + s.key ? ovl(`${esc(s.name)}${s.cpu ? cpuBadge : ""} <small class="dbg-dim">ケミカルのもう1枚</small>`, "subClose", [], `${b("ランダム", "chemSet", [s.key, ""], !chemSub ? "dbg-on" : "")}${groupBtns(deckRoles, (r) => b(esc(rn(r)), "chemSet", [s.key, r], chemSub === r ? "dbg-on" : ""))}`, "dbg-ovl--2") : "";
        const chemTfOvl = chemOn && chemSub && ONW.TRANSFORM_GROUPS[chemSub] && ui.sub === "chemtf:" + s.key ? ovl(`${esc(s.name)}${s.cpu ? cpuBadge : ""} <small class="dbg-dim">${esc(rn(chemSub))} の変化後</small>`, "subClose", [], `${b("ランダム", "chemTfSet", [s.key, ""], !chemSubTf ? "dbg-on" : "")}${groupBtns(tfGroup(chemSub), (t) => b(esc(rn(t)), "chemTfSet", [s.key, t], chemSubTf === t ? "dbg-on" : ""))}`, "dbg-ovl--2") : "";
        const dup = isGrave ? "" : `<div class="dbg-sub">重複役職（役職とは別に重ねて指定）</div>${roleOn("chemical") ? b("ケミカル", "randToggle", ["chemical", s.key], (d.rand.chemical || []).includes(s.key) ? "dbg-on" : "") : ""}${b("記憶喪失", "randToggle", ["amnesia", s.key], (d.rand.amnesia || []).includes(s.key) ? "dbg-on" : "")}${b("酔っ払い", "randToggle", ["drunk", s.key], (d.rand.drunk || []).includes(s.key) ? "dbg-on" : "")}${Array.from({ length: maxPairs }, (_, i) => b(`恋人${i + 1}`, "randLover", [String(i), s.key], ((d.rand.lover || [])[i] || []).includes(s.key) ? "dbg-on" : "")).join("")}`;
        h += ovl(`${esc(s.name)}${s.cpu ? cpuBadge : ""} <small class="dbg-dim">${isGrave ? "墓地の役職" : "固定役"}</small>`, "pick", ["l:" + s.key], `${rb}${b("固定なし", "lockSet", [s.key, ""], "dbg-clear")}${tg}${dup}${chemPick}`) + tfSub + chemSubOvl + chemTfOvl;
      }
      return h;
    };
    const warn = (g.dbgWarn || []).length ? `<div class="dbg-warn">前回の開始時の警告:${g.dbgWarn.map((w) => `<div>・${esc(w)}</div>`).join("")}</div>` : "";
    return warn +
      `<div class="dbg-h">参加者</div>${players.map(slotRow).join("") || hint("参加者がいません。")}` +
      `<div class="dbg-h">墓地</div>${graves.map(slotRow).join("") || hint("墓地がありません。")}` +
      `<div class="dbg-actions">${b("一斉解除（固定役・能力先・ランダム対象）", "lockClear", [], "dbg-clear")}</div>`;
  }

  // ---- CPUの能力先指定 ----
  /** そのCPUに固定した役職から、夜の能力で使える指定の種類を判断する（光の使徒などは「変化後」の指定まで見る） */
  const ABILITY = { cosplayer: "cos", seer: "seer", mad_seer: "seer", fake_seer: "seer", whimsical_seer: "seer", apprentice_seer: "seer", lookout: "rob", agitator: "rob", mad_agitator: "rob", robber: "rob", love_tanner: "rob", pure_lover: "rob", evil_woman: "tm", cupid: "tm", heartbreaker: "rob", keymaster: "rob", seal_madman: "rob", watchdog: "rob", dog_madman: "rob", boar_madman: "rob", shuffler: "rob", freeter: "rob", visitor: "rob", troublemaker: "tm", relic_robber: "rel", doppelganger: "rob", avenger: "rob", jester_ghost: "rob", telepathist: "rob", copylist: "cos", prankster: "rob", gremlin: "gr", eraser_wolf: "era", reverser: "one", exposed_madman: "one", major: "one", finger_reader: "tm", carmen: "one", matthias: "rob", chesed: "tm", elfrinde: "rob", mercenary: "rob", thread_spinner: "tm", blasphemer: "one", kogitsune: "seer", gunman: "one", black_bird: "one", crazy_wolf: "one", trap_master: "one", patch: "rel" };   // mercenary: 護衛対象を1人 / blasphemer・gunman・black_bird・crazy_wolf・trap_master: 能力先を1人（作者報告 2026-12-29。登録が無く「指定できる能力先がありません」になっていた）/ kogitsune: 占う相手・墓地（占い師と同じ形）/ patch: 奪う墓地1枚   // era: 抹消の人狼（抹消する相手を1人）/ matthias: 娘ちゃんにする相手を1人 / chesed: 占い先→コーヒーを渡す相手の2人（tm と同じ2人指定の形）/ thread_spinner: ペアにする2人（tm と同じ2人指定の形）
  function cpuRoles(key) {   // 固定役 → 変化後の指定があればその役職 / 変化後がランダムなら候補すべて / 固定なしなら null（ケミカルのもう1枚だけ固定でも、その分は返す）
    const d = data(), r = d.roles[key];
    if (!r) { const sub = (d.rand.chemical || []).includes(key) && roleOn("chemical") && d.chemRoles[key] && roleOn(d.chemRoles[key]) ? d.chemRoles[key] : null;
      if (!sub) return null;
      const grp2 = ONW.TRANSFORM_GROUPS[sub];
      return grp2 ? (d.chemTf[key] && roleOn(d.chemTf[key]) ? [d.chemTf[key]] : grp2.filter(roleOn)) : [sub]; }
    const grp = ONW.TRANSFORM_GROUPS[r];
    let out = grp ? (d.tf[key] && roleOn(d.tf[key]) ? [d.tf[key]] : grp.filter(roleOn)) : [r];
    if (out.includes("trailblazer") && ONW.trailblazer) { const T = ONW.trailblazer, f = (d.trail || {})[key]; out = [...out, ...(f ? [T.ROLE_OF[f]] : T.FATES.map((x) => T.ROLE_OF[x]))]; }   // 開拓者: 運命を固定したら、その運命の役職（調和=カルメン / 愉悦=いたずらっ子など）の能力先も指定できる。運命がランダムなら5つの役職すべて
    if (out.includes("mimic_wolf") && (d.mimic || {})[key] && roleOn(d.mimic[key])) out = [...out, d.mimic[key]];
    { const sub = (d.rand.chemical || []).includes(key) && roleOn("chemical") && d.chemRoles[key] && roleOn(d.chemRoles[key]) ? d.chemRoles[key] : null;
      if (sub) { const grp2 = ONW.TRANSFORM_GROUPS[sub]; out = [...out, ...(grp2 ? (d.chemTf[key] && roleOn(d.chemTf[key]) ? [d.chemTf[key]] : grp2.filter(roleOn)) : [sub])]; } }   // ケミカルのもう1枚（変化役なら変化後）の能力先も指定できる   // 模倣の人狼: 指定した模倣先の能力先（占う相手・墓地・口封じ先など）も同じパネルで指定できる
    return out;
  }
  /** 模倣の人狼を固定した人か（模倣先が未指定でも、能力先の行は出して案内する） */
  const isMimicFixed = (key) => { const d = data(); return d.roles[key] === "mimic_wolf" || (!!d.roles[key] && d.tf[key] === "mimic_wolf"); };
  /** そのCPUが占い系の能力を持ちうる役職のうち、墓地を占える枚数の最大（占い師・偽占い師・狂った占い師は別の設定） */
  const seerMaxOf = (key) => { const rs = (cpuRoles(key) || []).filter((r) => ABILITY[r] === "seer"); return rs.length ? Math.max(...rs.map((r) => ONW.seerGraveMax(G(), r))) : ONW.seerGraveMax(G()); };
  function cpuKinds(key) {
    const rs = cpuRoles(key), k = { seer: false, rob: false, tm: false, rel: false, gr: false, era: false, one: false, cos: false };
    if (!rs) return k;   // 固定なし: 能力先は指定できない
    rs.forEach((r) => { if (ABILITY[r]) k[ABILITY[r]] = true; });
    return k;
  }
  function cpuPart() {
    const g = G(), d = data();
    const { players } = slots();
    const nameOfKey = (k) => (players.find((s) => s.key === k) || {}).name || "?";
    const valid = new Set(players.map((x) => x.key));
    const rows = players.map((s) => {
      const t = d.cpu[s.key] || {}, role = d.roles[s.key], k = cpuKinds(s.key), rs = cpuRoles(s.key);
      const rk = rs ? RAND_KINDS.filter((x) => x.roles.some((r) => rs.includes(r)) && (!x.cpuOnly || s.cpu)) : [];   // 従者のご主人など（人間もCPUも）
      const gwOk = debug.gamblerWeightOk(g, s.key);   // ギャンブラー固定（または光の使徒→ギャンブラー固定）の人だけ票数を指定できる
      const gwRaw = Number.isFinite((d.rand.gw || {})[s.key]) ? d.rand.gw[s.key] : null;   // 残っている票数の指定（0〜3。固定役を外しても値は残る）
      const gwCur = gwOk ? gwRaw : null;   // 実際に効く指定（固定役が無い人の残った指定は使われない）
      if (!rs && gwRaw === null) return "";   // 固定役がなく、票数の指定（残っている分も含む）も無い人は出さない
      const mimicHint = isMimicFixed(s.key) && !(d.mimic || {})[s.key];   // 模倣の人狼で模倣先が未指定
      const parts = [];
      if (t.player) parts.push(esc(nameOfKey(t.player)));
      if ((t.players || []).length) parts.push(t.players.map((id) => esc(nameOfKey(id))).join(k.gr && !k.tm ? " → " : " と "));
      if ((t.graves || []).length) parts.push(t.graves.map((i) => `墓地${i + 1}`).join("・"));
      if (t.cosRole) parts.push(t.cosRole === "none" ? "コスプレしない" : `${esc(rn(t.cosRole))}にコスプレ`);
      if (t.nanokaMode) parts.push(`${esc(rn(t.nanokaMode))}になる`);
      if (t.hotaruChoice) parts.push(t.hotaruChoice === "sam" ? "サムに変身する" : "変身しない");
      if (gwRaw !== null) parts.push(`ギャンブラー票: ${gwRaw}`);
      rk.forEach((x) => { const st = x.kind === "master" ? d.master : d.rand[x.kind], cur = st && st[s.key] && valid.has(st[s.key]) ? st[s.key] : null; if (cur) parts.push(`${esc(x.label)}: ${esc(nameOfKey(cur))}`); });
      if (rk.some((x) => x.kind === "hack") && (d.rand.hackFake || {})[s.key] && roleOn(d.rand.hackFake[s.key])) parts.push(`思い込ませる役職: ${esc(rn(d.rand.hackFake[s.key]))}`);
      const lab = parts.length ? parts.join(" / ") : "指定なし";
      const mimT = isMimicFixed(s.key) && (d.mimic || {})[s.key] && roleOn(d.mimic[s.key]) ? d.mimic[s.key] : null;
      const fixed = role ? ` <small class="dbg-dim">(${esc(rn(role))}${d.tf[s.key] && roleOn(d.tf[s.key]) ? " → " + esc(rn(d.tf[s.key])) : ""}固定${mimT ? " / 模倣先: " + esc(rn(mimT)) : ""})</small>` : "";
      let h = row(esc(s.name) + (s.cpu ? cpuBadge : "") + fixed, `<span class="dbg-val">${lab}</span> ${b("変更", "pick", ["c:" + s.key])}`);
      if (ui.pick === "c:" + s.key) {
        const others = players.filter((o) => o.key !== s.key);
        const maxG = k.seer ? seerMaxOf(s.key) : 1;   // eslint-disable-line
        const sec = (title, inner) => `<div class="dbg-sub">${title}</div>${inner}`;
        const selfOk = !!rs && rs.some((r) => ((ONW.roleDef(r) || {}).stagePick || {}).self);   // 自分も対象にできる役職（鍵師・シャッフラー: stagePick.self）。変化後の候補に1つでもあれば自分も出す
        const pb = (fn, sel, list = others) => list.map((o) => b(esc(o.name) + (o.key === s.key ? "（自分）" : ""), fn, [s.key, o.key], sel(o.key) ? "dbg-on" : "")).join("");
        const gb = Array.from({ length: g.graveCount || 0 }, (_, i) => b(`墓地${i + 1}`, "cpuGrave", [s.key, String(i)], (t.graves || []).includes(i) ? "dbg-on" : "")).join("");
        let body = "";
        if (!s.cpu) body = "";
        else if (mimicHint) body = hint("模倣先を指定すると、その役職の能力先（占う相手・墓地・ご主人など）を指定できます。下の「模倣先の固定」で選んでください。");
        else if (rs && !Object.values(k).some(Boolean) && !rk.length && !rs.includes("nanoka") && !rs.includes("hotaru")) body = hint(`この役職（${esc(rs.map(rn).join("・"))}）には、指定できる能力先がありません。`);
        else if (s.cpu) {
          if (k.seer || k.rob) body += sec(k.seer && k.rob ? "プレイヤー（占う相手 / 交換・一目惚れの相手）" : k.seer ? "プレイヤー（占う相手）" : "プレイヤー（交換・一目惚れの相手）", pb("cpuPlayer", (id) => t.player === id, selfOk ? players : others));   // 自分も選べる役職は、自分も指定できる
          if (k.one) body += sec("プレイヤー（能力先）", pb("cpuPlayer", (id) => t.player === id));   // 反転者・暴露狂人・黒鳥の狂人・狂った狼など: 自分以外の1人
          if (k.era) body += sec("プレイヤー（抹消する相手）", pb("cpuPlayer", (id) => t.player === id));
          if (k.tm) body += sec("プレイヤー2人（入れ替える2人）", pb("cpuPlayers", (id) => (t.players || []).includes(id)));
          if (k.gr) body += sec("プレイヤー2人（コピー元 → コピー先の順に押す）", others.map((o) => { const ix = (t.players || []).indexOf(o.key); return b((ix >= 0 ? (ix === 0 ? "①元 " : "②先 ") : "") + esc(o.name), "cpuPlayers", [s.key, o.key], ix >= 0 ? "dbg-on" : ""); }).join(""));
          if (k.seer || k.rel) body += sec(k.seer ? `墓地（${seerMaxOf(s.key)}枚まで）` : "墓地（対象の1枚）", gb);
          if (k.cos) body += sec("コスプレする役職（山札の3枚に必ず入れて選ぶ）", searchBox() + `<div class="dbg-rolegrid">${ONW.sortByRoleOrder(ONW.cosplayer.pool()).map((r) => withRq(b(esc(rn(r)), "cpuCosRole", [s.key, r], t.cosRole === r ? "dbg-on" : ""), r)).join("")}<div class="dbg-noresult" style="display:none">見つかりませんでした</div></div>` + b("コスプレしない", "cpuCosRole", [s.key, "none"], t.cosRole === "none" ? "dbg-on" : ""));   // 山札(ELIGIBLE)の役職から。指定なしはランダム（夜に能力がある役職を好む）。役職グリッドは固定役と同じ検索が効く
          if (rs.includes("nanoka")) body += sec("なのかの形態（変化する形態。指定なしはランダム）", ["long_night_moon", "mitsuki_nanoka", "rasetsu"].map((r) => b(esc(rn(r)), "cpuNanokaMode", [s.key, r], t.nanokaMode === r ? "dbg-on" : "")).join(""));
          if (rs.includes("hotaru")) body += sec("ホタルの変身（指定なしはランダム）", [["sam", "サムに変身する"], ["hotaru", "変身しない"]].map(([v, lab]) => b(lab, "cpuHotaruChoice", [s.key, v], t.hotaruChoice === v ? "dbg-on" : "")).join(""));
        }
        rk.forEach((x) => {   // 固定した役職（変化後も含む）が従者などなら、同じパネルで対象（ご主人など）を指定できる
          const st = x.kind === "master" ? d.master : d.rand[x.kind], cur = st && st[s.key] && valid.has(st[s.key]) ? st[s.key] : null;
          body += sec(esc(x.label), players.filter((o) => x.self || o.key !== s.key).map((o) => b(esc(o.name) + (o.cpu ? cpuBadge : ""), "randSet", [x.kind, s.key, o.key], cur === o.key ? "dbg-on" : "")).join("") + b("指定なし", "randSet", [x.kind, s.key, ""], "dbg-clear"));
        });
        if (rk.some((x) => x.kind === "hack")) {   // 銀狼: ハッキングする相手に「何と思い込ませるか」も指定できる（指定なしは墓地からランダム）
          const fk = (d.rand.hackFake || {})[s.key] || "", noFake = (ONW.hack && ONW.hack.NO_FAKE) || [];
          const fl = ONW.sortByRoleOrder(Object.keys(ONW.ROLE_INFO).filter((r) => !noFake.includes(r) && roleOn(r)));
          body += sec("思い込ませる役職（指定なし＝墓地からランダム）", `<select onchange="ONW.debug.hackFakeSet(${attr(s.key)}, this.value)"><option value="">指定なし（墓地からランダム）</option>${fl.map((r) => `<option value="${r}"${r === fk ? " selected" : ""}>${esc(rn(r))}</option>`).join("")}</select>`);
        }
        // ギャンブラーの票数: その人がギャンブラー固定、または光の使徒固定で変化先がギャンブラーのときだけ出す（gwOk）。固定を外しても指定が残っている人にも出して、パネルから解除できるようにする
        if (gwOk || gwRaw !== null) body += sec("ギャンブラーの票数（抽選＝ふつうの確率で0〜3票）", b("抽選", "gwSet", [s.key, ""], gwRaw === null ? "dbg-on" : "") + [0, 1, 2, 3].map((n) => b(`${n}票`, "gwSet", [s.key, String(n)], gwRaw === n ? "dbg-on" : "")).join(""));
        h += ovl(`${esc(s.name)}${s.cpu ? cpuBadge : ""} <small class="dbg-dim">の能力先</small>`, "pick", ["c:" + s.key], `${body}${s.cpu ? b("能力先を全て解除", "cpuClear", [s.key], "dbg-clear") : ""}`);
      }
      return h;
    }).join("");
    return (rows || hint("役職を固定した人がいると、ここに出ます。"));
  }

  // ---- 模倣先の固定（固定した役職が模倣の人狼の人だけ。人間もCPUも）。盤面・墓地に無い役職も指定できる ----
  function mimicPart() {
    const d = data(), { players } = slots();
    const M = ONW.mimic, ok = (r) => ONW.ROLE_INFO[r] && !M.NON_MIMICABLE.has(r) && [ONW.TEAM.VILLAGE, ONW.TEAM.WOLF].includes(ONW.ROLE_INFO[r].team) && roleOn(r);
    const list = ONW.sortByRoleOrder(Object.keys(ONW.ROLE_INFO).filter(ok));
    const rows = players.filter((s) => d.roles[s.key] === "mimic_wolf" || (d.roles[s.key] && d.tf[s.key] === "mimic_wolf")).map((s) => {
      const cur = (d.mimic || {})[s.key] || "";
      const opts = `<option value="">指定なし（ランダム）</option>` + list.map((r) => `<option value="${r}"${r === cur ? " selected" : ""}>${esc(rn(r))}</option>`).join("");
      return row(esc(s.name) + (s.cpu ? cpuBadge : "") + ' <small class="dbg-dim">(模倣の人狼固定)</small>', `<select onchange="ONW.debug.mimicSet(${attr(s.key)}, this.value)">${opts}</select>`);
    }).join("");
    return rows ? `<div class="dbg-h">模倣先の固定</div>${rows}` : "";
  }

  // ---- 開拓者の運命の固定（固定した役職が開拓者の人だけ。人間もCPUも。4of4-b）。指定なしはランダム（5つの運命が等確率） ----
  function trailPart() {
    const d = data(), { players } = slots(), T = ONW.trailblazer;
    if (!T) return "";
    const rows = players.filter((s) => d.roles[s.key] === "trailblazer" || (!!d.roles[s.key] && d.tf[s.key] === "trailblazer")).map((s) => {   // 開拓者を固定した人 / 変化役(光の使徒)の変化後を開拓者にした人
      const cur = (d.trail || {})[s.key] || "";
      const opts = `<option value="">指定なし（ランダム）</option>` + T.FATES.map((f) => `<option value="${f}"${f === cur ? " selected" : ""}>${esc(T.fateName(f))}（${esc(rn(T.ROLE_OF[f]))}の能力）</option>`).join("");
      return row(esc(s.name) + (s.cpu ? cpuBadge : "") + ' <small class="dbg-dim">(開拓者固定)</small>', `<select onchange="ONW.debug.trailSet(${attr(s.key)}, this.value)">${opts}</select>`);
    }).join("");
    return rows ? `<div class="dbg-h">運命の固定</div>${rows}` : "";
  }

  // ---- ランダムに決まる対象の指定（固定した役職が従者・黒猫などの人だけ。人間もCPUも） ----
  const RAND_KINDS = [   // 役職 → 指定できる対象の種類
    { kind: "master", roles: ["servant"], label: "ご主人" },
    { kind: "freeter", roles: ["freeter"], label: "就職先（自動で決まるとき）" },
    { kind: "visitor", roles: ["visitor"], label: "訪問先（自動で決まるとき）" },
    { kind: "cat", roles: ["cat_sidhe", "black_cat", "cat_pumpkin", "tiger_madman"], label: "道連れ先" },
    { kind: "straw", roles: ["straw_doll"], label: "道連れ先（自動で選ぶとき）" },
    { kind: "hunter", roles: ["hunter"], label: "道連れ先（自動で選ぶとき）" },
    { kind: "detective_ghost", roles: ["detective_ghost"], label: "推理する相手（自動で決まるとき）" },
    { kind: "exec", roles: ["executioner"], label: "ターゲット" },
    { kind: "muzzle", roles: ["muzzle_madman"], label: "口封じ先", self: true },
    { kind: "hack", roles: ["silver_wolf"], label: "ハッキングする相手", self: false },   // 自分は対象外（ALLOW_SELF）。思い込ませる役職は墓地からランダム   // 自分自身も口封じ先になれる
    { kind: "rabbit", roles: ["rabbit_madman"], label: "隠れる相手", self: true },   // 兎の狂人: 草むらに隠れる人（自分も含む全員が対象）
    { kind: "client", roles: ["proxy_agent"], label: "クライアント（夜・昼能力持ちのみ）" },   // エージェントのクライアント指定（能力持ちでなければランダムに戻る）
  ];
  function tabCpu() {
    if (!inLobby()) return hint("能力先・ランダム対象はルーム（ロビー）で設定します。次の試合に反映されます。");
    return `<div class="dbg-h">夜の能力先・ランダムに決まる対象</div>` + cpuPart() + mimicPart() + trailPart();
  }

  // ---- 昼能力（CPUをリアルタイムで発動する）----
  /** 昼の議論中に、CPUの昼能力（独裁・交換・保安官・再就職）を「いま」使わせる。事前指定ではなく、押した瞬間に発動する（マイクラ版の能力先指定の昼版と同じ） */
  const DAY_KINDS = [
    { kind: "dictate", role: "dictator", label: "独裁", can: (g, id) => ONW.dictator.canUse(g, id), targets: (g, id) => ONW.dictator.targets(g, id) },
    { kind: "exchange", role: "exchanger", label: "交換", two: true, can: (g, id) => ONW.exchanger.canUse(g, id), targets: (g, id) => ONW.exchanger.targets(g, id) },
    { kind: "exchange", role: "mad_exchanger", label: "交換", two: true, can: (g, id) => ONW.exchanger.canUse(g, id), targets: (g, id) => ONW.exchanger.targets(g, id) },
    { kind: "sheriff", role: "sheriff", label: "撃つ", can: (g, id) => ONW.sheriff.canUse(g, id), targets: (g, id) => ONW.sheriff.targets(g, id) },
    { kind: "sheriff", role: "vanity", label: "撃つ", can: (g, id) => ONW.vanity.canUse(g, id), targets: (g, id) => ONW.vanity.targets(g, id) },
    { kind: "blackfox", role: "black_fox", label: "黒魔術", can: (g, id) => ONW.blackFox && ONW.blackFox.canUse(g, id), targets: (g, id) => ONW.blackFox.targets(g, id) },   // ヴァニティ: 保安官と同じ「撃つ」。debugDayAbility の sheriff 分岐が hostVanity を先に試す
    { kind: "steal", role: "thief", label: "盗む", can: (g, id) => ONW.thief.canUse(g, id), targets: (g, id) => ONW.thief.targets(g, id) },
    { kind: "barrier", role: "fairy", label: "バリア", can: (g, id) => ONW.fairy.canUse(g, id), targets: (g, id) => ONW.fairy.targets(g, id) },
    { kind: "hide", role: "rat_madman", label: "逃げ込む", can: (g, id) => ONW.ratMadman && ONW.ratMadman.canUse(g, id), targets: (g, id) => ONW.ratMadman.targets(g, id) },
    { kind: "sheep", role: "sheep_madman", label: "迷える子羊", can: (g, id) => ONW.sheepMadman && ONW.sheepMadman.canUse(g, id), targets: (g, id) => ONW.sheepMadman.targets(g, id) },
    { kind: "medium", role: "medium", label: "霊媒", can: (g, id) => ONW.medium && ONW.medium.canUse(g, id), targets: (g, id) => ONW.medium.targets(g, id) },
    { kind: "counsel", role: "counselor", label: "更生", can: (g, id) => ONW.counselor && ONW.counselor.canUse(g, id), targets: (g, id) => ONW.counselor.targets(g, id) },
    { kind: "ren", role: "ren", label: "変化調査", can: (g, id) => ONW.ren && ONW.ren.canUse(g, id), targets: (g, id) => ONW.ren.targets(g, id) },
    { kind: "psy", role: "psychologist", label: "検査", two: true, can: (g, id) => ONW.psychologist && ONW.psychologist.canUse(g, id), targets: (g, id) => ONW.psychologist.targets(g, id) },
    { kind: "yomi", role: "yomi", label: "断ち切る", can: (g, id) => ONW.yomi.canUse(g, id), targets: (g, id) => ONW.yomi.targets(g, id) },
    { kind: "icarus", role: "icarus", label: "票を分け与える", can: (g, id) => ONW.icarus.canUse(g, id), targets: (g, id) => ONW.icarus.targets(g, id) },
    { kind: "goranshin", role: "goranshin", label: "投票先ランダム", can: (g, id) => ONW.goranshin.canUse(g, id), targets: (g, id) => ONW.goranshin.targets(g, id) },
    { kind: "hokma", role: "hokma", label: "時間を短縮", none: true, can: (g, id) => ONW.hokma && ONW.hokma.canUse(g, id), targets: () => [] },   // ホクマー: 対象なし。その場で昼時間が10秒短くなる（何度でも使える）
    { kind: "agent", role: "agent", label: "指令対象を確認", none: true, can: (g, id) => ONW.agent && ONW.agent.canUse(g, id), targets: () => [] },   // 代行者: 対象なし。「対象を守れ」の指令のときだけ、その場で指令対象が分かる
    { kind: "rejob", role: "freeter", label: "再就職", can: (g, id) => ONW.freeter.canRejob(g, id), targets: (g, id) => ONW.freeter.targets(g, id) },
    { kind: "mind", role: "mind_wolf", label: "見抜く", can: (g, id) => ONW.mindWolf.canUse(g, id), targets: (g, id) => ONW.mindWolf.targets(g, id) },
    { kind: "sense", role: "sense_seer", label: "感じ取る", can: (g, id) => ONW.senseSeer.canUse(g, id), targets: (g, id) => ONW.senseSeer.targets(g, id) },
    { kind: "photo", role: "mitsuki_nanoka", label: "写真撮影", can: (g, id) => !!(ONW.nanoka && ONW.nanoka.photoCanUse(g, id)), targets: (g, id) => ONW.nanoka.photoTargets(g, id) },   // 三月なのか: 写真撮影（debugDayAbility の photo 分岐 → hostMind）
    { kind: "libra", role: "libra", label: "天秤", two: true, can: (g, id) => ONW.libra.canUse(g, id), targets: (g, id) => ONW.libra.targets(g) },
    { kind: "predict", role: "predictor", label: "予想", multi: true, can: (g, id) => ONW.predictor.canUse(g, id), targets: (g, id) => ONW.predictor.targets(g) },   // 予想屋: 死ぬと思う人を何人でも選んで「予想を決定」（multi）
    { kind: "wagerer", role: "wagerer", label: "予想", opts: true, can: (g, id) => ONW.wagerer && ONW.wagerer.canUse(g, id), targets: (g, id) => ONW.wagerer.options(g).map((o) => o.key), optLabel: (key) => ONW.wagerer.labelOf(key) + "の勝利" },   // 勝負師: 勝利する陣営の選択肢から1つ選ぶと、すぐに予想が決まる（opts。何度でも選び直せる）
  ];
  function tabDay() {
    const g = G();
    if (!inGame() || g.phase !== PH().ONLINE_DAY) return hint("昼の議論中に使えます。CPUの昼能力（独裁・交換・天秤・予想・保安官・フリーターの再就職・心眼の人狼・感覚の占い師）を、押した瞬間に発動します。");
    const nm = (id) => (g.players.find((p) => p.id === id) || {}).name || "?";
    const rows = g.players.filter((p) => p.isCpu).map((p) => {
      if (ONW.proxyAgent && ONW.proxyAgent.isClient(g, p.id)) return row(esc(p.name) + cpuBadge, `<span class="dbg-val">クライアント（エージェントが代行）</span>`);   // クライアントの昼能力はエージェントが代行する
      const k = DAY_KINDS.find((x) => g.currentRoles[p.id] === x.role);
      if (!k) return "";
      const dead = (g.deadIds || []).includes(p.id), ok = !dead && !!k.can(g, p.id);
      let h = row(esc(p.name) + cpuBadge + ` <small class="dbg-dim">(${esc(rn(k.role))})</small>`, ok ? b(`${k.label}を使う`, "pick", ["d:" + p.id]) : `<span class="dbg-val">${dead ? "死亡" : "今は使えません"}</span>`);
      if (ok && ui.pick === "d:" + p.id) {
        const first = ui.dayFirst && ui.dayFirst.id === p.id ? ui.dayFirst.t : null;
        if (k.multi) {   // 予想屋: 押した人を選ぶ/外す → 「予想を決定」（0人でも決定できる = 誰も死亡しない予想）。決定したあともう一度開いて選び直せる
          const sel = ui.dayMulti && ui.dayMulti.id === p.id ? ui.dayMulti.ids : (ONW.predictor.guessOf(g, p.id) || []);
          h += ovl(`${esc(p.name)}${cpuBadge} <small class="dbg-dim">${esc(k.label)}</small>`, "dayCancel", [], `<div class="dbg-sub">死亡すると予想する人を選びます（選択中: ${sel.length ? esc(sel.map(nm).join("、")) : "誰も選んでいません"}）</div>${k.targets(g, p.id).map((t) => b((sel.includes(t) ? "✓ " : "") + esc(nm(t)) + (t === p.id ? "（自分）" : ""), "dayUse", [p.id, k.kind, t])).join("")}${b("予想を決定", "dayDecide", [p.id])}`);
          return h;
        }
        if (k.none) {   // ホクマー: 対象を選ばず、その場で使う
          h += ovl(`${esc(p.name)}${cpuBadge} <small class="dbg-dim">${esc(k.label)}</small>`, "dayCancel", [], `<div class="dbg-sub">対象はありません。押すとすぐに昼時間が10秒短くなります（何度でも使えます）</div>${b("今すぐ使う", "dayUse", [p.id, k.kind, null])}`);
          return h;
        }
        if (k.opts) {   // 勝負師: 勝利する陣営の選択肢を選ぶと、すぐに発動する（選んだあともう一度開いて選び直せる）
          const cur = ONW.wagerer.predictionOf(g, p.id);
          h += ovl(`${esc(p.name)}${cpuBadge} <small class="dbg-dim">${esc(k.label)}</small>`, "dayCancel", [], `<div class="dbg-sub">勝利すると予想する陣営を選ぶと、すぐに発動します（選択中: ${cur ? esc(ONW.wagerer.labelOf(cur)) : "まだ選んでいません"}）</div>${k.targets(g, p.id).map((t) => b((cur === t ? "✓ " : "") + esc(k.optLabel(t)), "dayUse", [p.id, k.kind, t])).join("")}`);
          return h;
        }
        if (k.kind === "blackfox") {   // 黒魔術: 対象 → 結果 → 能力 → 2人目（2人選択能力のとき）を指定してから発動（指定なしはランダム。キツネ狩り相手は指定しても必ず失敗）
          const bf = ui.bf && ui.bf.id === p.id ? ui.bf : null;
          const head = `${esc(p.name)}${cpuBadge} <small class="dbg-dim">黒魔術</small>`;
          if (!bf || !bf.target) {
            h += ovl(head, "dayCancel", [], `<div class="dbg-sub">対象を選んでください（次に発動する内容を指定できます）</div>${k.targets(g, p.id).map((t) => b(esc(nm(t)), "bfSet", ["target", t])).join("")}`);
          } else if (!bf.outcome) {
            const outs = [["random", "ランダム"], ["village", "村人の昼能力"], ["wolf", "人狼の昼能力"], ["fanatic", "背徳者化"], ["kill", "対象死亡"], ["fail", "失敗（自身死亡）"]];
            h += ovl(head, "dayCancel", [], `<div class="dbg-sub">対象: ${esc(nm(bf.target))}。発動する内容を選んでください</div>${outs.map(([v, l]) => b(l, "bfSet", ["outcome", v])).join("")}`);
          } else if ((bf.outcome === "village" || bf.outcome === "wolf") && !bf.role) {
            const team = bf.outcome === "village" ? ONW.TEAM.VILLAGE : ONW.TEAM.WOLF;
            const roles = ONW.blackFox.pool(g, team);
            h += ovl(head, "dayCancel", [], `<div class="dbg-sub">対象: ${esc(nm(bf.target))}。発動する昼能力を選んでください（今の盤面で発動できない能力は不発になります）</div>${b("ランダム", "bfSet", ["role", "random"])}${roles.map((r) => b(esc(rn(r)), "bfSet", ["role", r])).join("")}`);
          } else if (bf.role && bf.role !== "random" && ONW.blackFox.needsTwo(bf.role) && !bf.second) {
            const others = k.targets(g, p.id).filter((t) => t !== bf.target);
            h += ovl(head, "dayCancel", [], `<div class="dbg-sub">対象: ${esc(nm(bf.target))}／能力: ${esc(rn(bf.role))}。2人目（片割れ）を選んでください</div>${b("ランダム", "bfSet", ["second", "random"])}${others.map((t) => b(esc(nm(t)), "bfSet", ["second", t])).join("")}`);
          } else {
            const desc = bf.outcome === "random" ? "ランダム" : bf.outcome === "fanatic" ? "背徳者化" : bf.outcome === "kill" ? "対象死亡" : bf.outcome === "fail" ? "失敗（自身死亡）"
              : `${bf.role && bf.role !== "random" ? rn(bf.role) : "ランダムな昼能力"}${bf.second && bf.second !== "random" ? `（2人目: ${nm(bf.second)}）` : ""}`;
            h += ovl(head, "dayCancel", [], `<div class="dbg-sub">対象: ${esc(nm(bf.target))}／内容: ${esc(desc)}</div>${b("黒魔術を発動", "bfFire", [])}${b("最初から選び直す", "bfSet", ["reset", ""])}`);
          }
          return h;
        }
        const lab = k.two ? (first ? `2人目（1人目: ${esc(nm(first))}）` : "1人目") : "対象";
        const ts = k.targets(g, p.id).filter((t) => t !== first);
        h += ovl(`${esc(p.name)}${cpuBadge} <small class="dbg-dim">${esc(k.label)}</small>`, "dayCancel", [], `<div class="dbg-sub">${lab}を選ぶと、すぐに発動します</div>${ts.map((t) => b(esc(nm(t)) + (t === p.id ? "（自分）" : ""), "dayUse", [p.id, k.kind, t])).join("")}`);
      }
      return h;
    }).join("");
    return rows || hint("昼能力を使えるCPU（独裁者・交換者・保安官・再就職できるフリーター・心眼の人狼）がいません。役職を固定したCPUに配ると出ます。");
  }

  // ---- その他（CPU議論発言 / 夜ログ）----
  function tabMisc() {
    const g = G(), d = data();
    const logs = inGame() ? ((g.nightLogsAll || []).length ? g.nightLogsAll.map((t) => `<div class="dbg-log">${esc(t)}</div>`).join("") : hint("まだ夜のログはありません。")) : hint("試合中に表示されます。");
    const canKill = inGame() && [PH().ONLINE_DAY, PH().ONLINE_VOTE].includes(g.phase);
    const kill = canKill
      ? g.players.map((p) => row(esc(p.name) + (p.isCpu ? cpuBadge : ""), (g.deadIds || []).includes(p.id) ? `<span class="dbg-val">死亡済み</span>` : b("死亡させる", "kill", [p.id]))).join("")
      : hint("昼の議論〜投票の間に使えます。死亡した人は投票・発言ができず、霊界チャットに入ります。");
    const A = ONW.cpuAi, ai = A && ONW.net && ONW.net.isHost
      ? row("CPU AI議論(β版)", `<span class="dbg-val">${g.cpuAi ? "ON" : "OFF"}</span> ${b("記録をリセット", "aiReset")}`) + A.debugLines().map((t) => `<div class="dbg-log">${esc(t)}</div>`).join("")
      : "";
    return row("CPU議論発言", `<span class="dbg-val">${d.cpuTalkOff ? "OFF" : "ON"}</span> ${b("切り替え", "talkToggle")}`) + ai +
      `<div class="dbg-h">昼中に死亡させる（霊界チャットの確認用）</div>${kill}<div class="dbg-h">夜ログ（GM用）</div>${logs}`;
  }

  const TABS = [["roles", "結果確認", tabResults], ["votes", "投票先", tabVotes], ["locks", "固定役", tabLocks], ["cpu", "能力先", tabCpu], ["day", "昼能力", tabDay], ["misc", "その他", tabMisc]];

  /** 🛠ボタンは右上の📖ガイドの横（.wiki-row の中）に置く。縦の列の一番下に置くと、
   *  スマホでは列がお知らせバナーの段まで伸びて重なるため、横並びにして列を短く保つ */
  function placeFab(show) {
    let fab = document.getElementById("debug-fab");
    if (!show) { if (fab) fab.remove(); return; }
    if (!fab) {
      fab = document.createElement("button");
      fab.id = "debug-fab"; fab.type = "button"; fab.className = "dbg-fab";
      fab.setAttribute("aria-label", "デバッグ"); fab.title = "デバッグ"; fab.textContent = "🛠";
      fab.addEventListener("click", () => ONW.debug.toggleOpen());
    }
    const ph = G().phase, float = ph === PH().ONLINE_VOTE || ph === PH().ONLINE_RESULT;   // 投票・結果発表は全画面の演出が上に出るので、🛠は右上の列から出して一番上に置く
    fab.classList.toggle("dbg-fab--float", float);
    const slot = float ? document.body : (document.querySelector(".wiki-row") || document.getElementById("top-right") || document.body);
    if (fab.parentNode !== slot) slot.appendChild(fab);
    fab.classList.toggle("dbg-fab--open", ui.open);
  }

  debug.render = function () {
    const g = G(), badge = el("debug-badge", "dbg-badge"), root = el("debug-root");
    const warn = (g.dbgWarn || []).length;
    const hd = document.querySelector(".onw-header");
    if (hd && badge.previousElementSibling !== hd) hd.after(badge);   // ヘッダーのすぐ下（流れの中）に置く＝タイトルと重ならない
    badge.style.display = g.debugOn ? "" : "none";
    badge.textContent = "🛠 デバッグモード中" + (warn ? " ⚠" : "");
    placeFab(!!g.debugOn && ONW.net.isHost);
    if (!g.debugOn || !ONW.net.isHost) { root.innerHTML = ""; delete root.dataset.sheet; delete root.dataset.tab; return; }
    const tab = TABS.find((t) => t[0] === ui.tab) || TABS[0];
    const sheet = ui.open ? `
      <div class="dbg-sheet">
        <div class="dbg-head"><strong>デバッグ</strong>${b("閉じる", "toggleOpen")}</div>
        <div class="dbg-tabs">${TABS.map((t) => b(t[1], "tab", [t[0]], t[0] === tab[0] ? "dbg-on" : "")).join("")}</div>
        <div class="dbg-body">${tab[2]()}</div>
      </div>` : "";
    // 中身が同じなら描き直さない（描き直すとボタンが入れ替わって、押している最中のタップが無効になる）。描き直すときはスクロール位置を保つ
    if (root.dataset.sheet === sheet) return;
    const bd = root.querySelector(".dbg-body"), keep = bd ? bd.scrollTop : 0, same = bd && root.dataset.tab === tab[0];
    const ob0 = root.querySelector(".dbg-ovl__body"), keepO = ob0 ? ob0.scrollTop : 0;   // 重ねて開いている選択パネルの中のスクロール位置も保つ（押すたびに一番上へ戻ってずれていた）
    const tb0 = root.querySelector(".dbg-tabs"), keepX = tb0 ? tb0.scrollLeft : 0;   // タブの横スクロール位置も保つ（結果確認は1秒ごとに描き直すため）
    root.dataset.sheet = sheet; root.dataset.tab = tab[0];
    root.innerHTML = sheet;
    if (same && keep) { const nb = root.querySelector(".dbg-body"); if (nb) nb.scrollTop = keep; }
    if (keepX) { const nt = root.querySelector(".dbg-tabs"); if (nt) nt.scrollLeft = keepX; }
    const nob = root.querySelector(".dbg-ovl__body");
    fitOvl(root);
    if (nob && keepO) nob.scrollTop = keepO;
  };
  /** 重ねて開く選択パネル（固定役・変化後・能力先など）が、スクロールなしで全部見えるようにする。
   *  パネルは中身の高さまで伸びる（最大で画面の96%）。それでも収まらなければ、ボタン・見出しの縮小率 --fit を 1 → 0.5 まで少しずつ下げて、収まる最大の大きさにする。
   *  役職数や画面サイズに依存せず、描き直しと画面サイズの変化のたびに計算するので、役職が増えても自動で調整される（最小まで縮めても収まらないときだけスクロール）。 */
  const fitOvl = (root) => {
    (root || document).querySelectorAll(".dbg-ovl__body").forEach((bd) => {
      bd.style.removeProperty("--fit");
      for (let f = 1; bd.scrollHeight > bd.clientHeight + 1 && f > 0.5; f = Math.round((f - 0.04) * 100) / 100) bd.style.setProperty("--fit", String(f));
    });
  };
  if (!debug._fitBound) { debug._fitBound = true; window.addEventListener("resize", () => { fitOvl(document.getElementById("debug-root") || document); }); }

  // ---- 操作 ----
  const refresh = () => { save(); debug.render(); };   // 固定などを変えるたび端末側へ保存（空になったら保存も消える）
  debug.toggleOpen = () => { ui.open = !ui.open; ui.pick = null; ui.sub = null; refresh(); liveTick(); };
  debug.tab = (t) => { ui.tab = t; ui.pick = null; ui.sub = null; refresh(); liveTick(); };
  debug.pick = (k) => { ui.pick = ui.pick === k ? null : k; ui.sub = null; refresh(); };
  debug.tfOpen = (key) => { ui.sub = "t:" + key; refresh(); };
  debug.chemOpen = (key) => { ui.sub = "chem:" + key; refresh(); };   // ケミカルのもう1枚の選択（さらに上に重ねる）      // 変化後の選択（さらに上に重ねる）
  /** 役職グリッドの検索: 入力欄と同じ選択パネル内の .dbg-rolegrid だけを対象に、検索キー（data-rq）に一致するボタンだけを出す。
   *  陣営見出し（.dbg-grp）は、その陣営に表示中のボタンが1つも無ければ隠す。空欄に戻せば全件表示に戻る。再描画はしない（入力のフォーカス維持） */
  debug.roleSearch = (input) => {
    const body = input && input.closest ? input.closest(".dbg-ovl__body") : null;
    const grid = body && body.querySelector(".dbg-rolegrid");
    if (!grid) return;
    const q = normQ(input.value);
    let any = false, head = null, headHit = false;
    const flush = () => { if (head) head.style.display = headHit ? "" : "none"; };
    [...grid.children].forEach((ch) => {
      if (ch.classList && ch.classList.contains("dbg-grp")) { flush(); head = ch; headHit = false; return; }
      if (ch.tagName !== "BUTTON") return;
      const hit = !q || (ch.getAttribute("data-rq") || "").indexOf(q) >= 0;
      ch.style.display = hit ? "" : "none";
      if (hit) { headHit = true; any = true; }
    });
    flush();
    const nr = grid.querySelector(".dbg-noresult");
    if (nr) nr.style.display = q && !any ? "" : "none";
  };
  debug.subClose = () => { ui.sub = null; refresh(); };
  debug.talkToggle = () => { const d = data(); d.cpuTalkOff = !d.cpuTalkOff; refresh(); };
  debug.aiReset = () => { if (ONW.cpuAi) ONW.cpuAi.clearStats(); refresh(); };

  debug.kill = (id) => { ONW.net.killPlayer(id); refresh(); };
  debug.voteSet = (vid, tid, kind) => { ui.pick = null; ONW.net.debugVote(vid, tid || null, kind); refresh(); };   // kind: "f" = 妖狐投票 / "d" = 魔界公爵追放会議 / "v" = 通常投票
  debug.voteAll = (tid, kind) => { ui.pick = null; ONW.net.debugVoteAll(tid, kind); refresh(); };
  debug.voteSelf = (kind) => { ui.pick = null; ONW.net.debugVoteSelf(kind); refresh(); };   // 全員が自分に入れる
  debug.voteTwo = (kind) => { ui.pick = null; ONW.net.debugVoteTwoTwo(kind); refresh(); };   // 2/2 自投票: 2人が2票ずつ
  debug.voteClear = (kind) => { ui.pick = null; ONW.net.debugVoteClearAll(kind); refresh(); };

  debug.lockSet = (key, role) => {
    const d = data();
    if (!role) { delete d.roles[key]; delete d.tf[key]; delete d.trail[key]; ui.pick = null; ui.sub = null; }
    else {
      d.roles[key] = role;
      if (role !== "trailblazer" && !(ONW.TRANSFORM_GROUPS[role] || []).includes("trailblazer")) delete d.trail[key];   // 開拓者にならない役職に変えたら、運命の指定も消す（光の使徒などの変化先に開拓者がいるときは残す）
      if (d.tf[key] && !(ONW.TRANSFORM_GROUPS[role] || []).includes(d.tf[key])) delete d.tf[key];
      if (!ONW.TRANSFORM_GROUPS[role] && !(d.rand.chemical || []).includes(key)) { ui.pick = null; ui.sub = null; }   // ケミカル指定中は、もう1枚も続けて固定できるよう閉じない
      else ui.sub = "t:" + key;       // 変化役なら続けて「変化後」を、さらに上に重ねたメニューで選ぶ
    }
    refresh();
  };
  debug.dayUse = (id, kind, t) => {   // 昼能力をいま発動（交換は1人目→2人目の順に選ぶ。選び終えた瞬間に使う）
    const k = DAY_KINDS.find((x) => x.kind === kind);
    if (!k) return;
    if (k.multi) {   // 予想屋: 押すたびに選択/解除（まだ発動しない）。「予想を決定」(dayDecide)で記録する
      const g = ONW.game, cur = ui.dayMulti && ui.dayMulti.id === id ? ui.dayMulti.ids.slice() : (ONW.predictor.guessOf(g, id) || []);
      const at = cur.indexOf(t); if (at >= 0) cur.splice(at, 1); else cur.push(t);
      ui.dayMulti = { id, ids: cur }; refresh(); return;
    }
    if (k.none) { ui.pick = null; ONW.net.debugDayAbility(id, kind); refresh(); return; }   // ホクマー: 対象なしでそのまま発動
    if (k.two) {
      if (!ui.dayFirst || ui.dayFirst.id !== id) { ui.dayFirst = { id, t }; refresh(); return; }
      const a = ui.dayFirst.t; ui.dayFirst = null; ui.pick = null;
      ONW.net.debugDayAbility(id, kind, a, t);
    } else { ui.pick = null; ONW.net.debugDayAbility(id, kind, t); }
    refresh();
  };
  debug.dayDecide = (id) => {   // 予想屋のCPU: 選んだ人で予想を記録する（0人も可）
    const g = ONW.game, ids = ui.dayMulti && ui.dayMulti.id === id ? ui.dayMulti.ids : (ONW.predictor.guessOf(g, id) || []);
    ui.pick = null; ui.dayMulti = null;
    ONW.net.debugDayAbility(id, "predict", ids);
    refresh();
  };
  debug.dayCancel = () => { ui.pick = null; ui.dayFirst = null; ui.dayMulti = null; ui.bf = null; refresh(); };
  debug.bfSet = (step, v) => {   // 黒魔術のデバッグ指定（対象→結果→能力→2人目）
    const id = ui.pick && ui.pick.startsWith("d:") ? ui.pick.slice(2) : (ui.bf && ui.bf.id);
    if (!id) return;
    if (step === "reset" || !ui.bf || ui.bf.id !== id) ui.bf = { id };
    if (step !== "reset") ui.bf[step] = v;
    refresh();
  };
  debug.bfFire = () => {
    const bf = ui.bf; if (!bf || !bf.target) return;
    const opts = {};
    if (bf.outcome && bf.outcome !== "random") opts.outcome = bf.outcome;
    if (bf.role && bf.role !== "random") opts.role = bf.role;
    if (bf.second && bf.second !== "random") opts.second = bf.second;
    ui.pick = null; ui.bf = null;
    ONW.net.debugDayAbility(bf.id, "blackfox", bf.target, opts);
    refresh();
  };
  debug.mimicSet = (key, role) => { const d = data(); if (role) d.mimic[key] = role; else delete d.mimic[key]; refresh(); };   // 模倣の人狼の模倣先の指定
  debug.trailSet = (key, fate) => { const d = data(); if (fate) d.trail[key] = fate; else delete d.trail[key]; refresh(); };   // 開拓者の運命の指定（空 = 指定なし）
  debug.masterSet = (key, t) => { const d = data(); if (t) d.master[key] = t; else delete d.master[key]; ui.pick = null; refresh(); };
  debug.randSet = (kind, key, t) => {   // kind: master / freeter / cat / straw / exec / muzzle（持ち主ごとに1人）
    const d = data(), store = kind === "master" ? d.master : d.rand[kind];
    if (!store) return;
    if (t) store[key] = t; else delete store[key];
    ui.pick = null; refresh();
  };
  debug.hackFakeSet = (key, role) => { const d = data(); if (role) d.rand.hackFake[key] = role; else delete d.rand.hackFake[key]; refresh(); };   // 銀狼の「思い込ませる役職」の指定（空 = 指定なし）
  debug.gwSet = (key, v) => {   // ギャンブラーの票数の指定（「能力先」タブ）: "" = 抽選（指定なし） / "0"〜"3" = その票数。押し直しで指定なしに戻る
    const d = data(), n = v === "" || v == null ? null : Number(v);
    if (n === null || !Number.isInteger(n) || n < 0 || n > 3 || d.rand.gw[key] === n) delete d.rand.gw[key]; else d.rand.gw[key] = n;
    ui.pick = null; refresh();
  };
  debug.randToggle = (kind, key) => {   // 酔っ払い・記憶喪失にする人（複数。kind = "drunk" / "amnesia"）
    const d = data();
    const arr = d.rand[kind] || (d.rand[kind] = []);
    d.rand[kind] = key ? (arr.includes(key) ? arr.filter((x) => x !== key) : [...arr, key]) : [];
    refresh();
  };
  debug.randLover = (idx, key) => {   // 恋人の組idx（2人まで。押し直しで解除・3人目で古い方が外れる）
    const d = data(), i = Number(idx), cur = d.rand.lover[i] || [];
    const next = !key ? [] : cur.includes(key) ? cur.filter((x) => x !== key) : [...cur, key].slice(-2);
    // 同じ人が別の組に入っていたら、そちらから外す
    d.rand.lover = d.rand.lover.map((pr, j) => (j === i ? pr : (pr || []).filter((x) => !next.includes(x))));
    d.rand.lover[i] = next;
    for (let j = 0; j < d.rand.lover.length; j++) if (!Array.isArray(d.rand.lover[j])) d.rand.lover[j] = [];   // 恋人2から先に指定したときの穴（undefined）を空の組にしておく
    while (d.rand.lover.length && !d.rand.lover[d.rand.lover.length - 1].length) d.rand.lover.pop();   // 末尾の空の組は捨てる
    refresh();
  };
  debug.tfSet = (key, t) => { const d = data(); if (t) d.tf[key] = t; else delete d.tf[key]; ui.sub = null; ui.pick = null; refresh(); };
  debug.chemSet = (key, role) => { const d = data();   // ケミカルのもう1枚の固定（変化役なら続けて「変化後」を選ぶ）
    if (!role) { delete d.chemRoles[key]; delete d.chemTf[key]; ui.sub = null; }
    else { d.chemRoles[key] = role; if (d.chemTf[key] && !(ONW.TRANSFORM_GROUPS[role] || []).includes(d.chemTf[key])) delete d.chemTf[key];
      ui.sub = ONW.TRANSFORM_GROUPS[role] ? "chemtf:" + key : null; }
    refresh(); };
  debug.chemTfSet = (key, t) => { const d = data(); if (t) d.chemTf[key] = t; else delete d.chemTf[key]; ui.sub = null; refresh(); };   // 変化後を選んだら、重ねたメニューを全部閉じる
  debug.lockClear = () => { clearLocks(); refresh(); };   // リセット（端末側の保存も消える）

  // 指定を書き換える（空になったら項目ごと消す）
  const setCpu = (id, f) => { const d = data(), c = { ...(d.cpu[id] || {}), ...f }; Object.keys(c).forEach((k) => { if (c[k] == null || (Array.isArray(c[k]) && !c[k].length)) delete c[k]; }); if (Object.keys(c).length) d.cpu[id] = c; else delete d.cpu[id]; };
  debug.cpuPlayer = (id, target) => {
    const k = cpuKinds(id), cur = data().cpu[id] || {};
    setCpu(id, { player: cur.player === target ? null : target, ...(k.seer && !k.rel ? { graves: null } : {}) });   // 占い師だけならプレイヤーと墓地は同時に指定できない
    refresh();
  };
  debug.cpuPlayers = (id, target) => {   // いたずらっ子: 入れ替える2人（押し直しで解除。3人目を押すと古い方が外れる）
    const cur = (data().cpu[id] || {}).players || [];
    setCpu(id, { players: cur.includes(target) ? cur.filter((x) => x !== target) : [...cur, target].slice(-2) });
    refresh();
  };
  debug.cpuGrave = (id, i) => {
    const k = cpuKinds(id), cur = data().cpu[id] || {}, n = Number(i), max = k.seer ? seerMaxOf(id) : 1;
    const gs = (cur.graves || []).includes(n) ? cur.graves.filter((x) => x !== n) : [...(cur.graves || []), n].slice(-max);
    setCpu(id, { graves: gs, ...(k.seer && !k.rob ? { player: null } : {}) });
    refresh();
  };
  debug.cpuCosRole = (id, role) => { setCpu(id, { cosRole: (data().cpu[id] || {}).cosRole === role ? null : role }); refresh(); };   // コスプレイヤー: コスプレする役職（押し直しで解除）
  debug.cpuNanokaMode = (id, mode) => { setCpu(id, { nanokaMode: (data().cpu[id] || {}).nanokaMode === mode ? null : mode }); refresh(); };   // なのか: 変化する形態（押し直しで解除）
  debug.cpuHotaruChoice = (id, ch) => { setCpu(id, { hotaruChoice: (data().cpu[id] || {}).hotaruChoice === ch ? null : ch }); refresh(); };   // ホタル: 変身の選択（"sam"=サムに変身する / "hotaru"=変身しない。押し直しで解除）
  debug.cpuClear = (id) => { delete data().cpu[id]; ui.pick = null; refresh(); };

  // 通常の再描画のあとに、デバッグ用の表示も追従させる
  // 設定ウィンドウ・デバッグ画面が開いている間は、右上の列を隠す（✕が覆われて押せなくなるのを防ぐ。:has非対応の古い端末用にクラスで切り替える）
  const syncOverlay = () => document.body.classList.toggle("ovl-open", !!document.querySelector(".settings-modal, .dbg-sheet"));
  const rawDebugRender = debug.render;
  debug.render = function () { const r = rawDebugRender.apply(this, arguments); syncOverlay(); return r; };
  const baseRender = ONW.ui.render;
  ONW.ui.render = function () { const r = baseRender.apply(this, arguments); debug.render(); return r; };

  if (G()) data();   // 端末側に保存した固定などを復元（パネルを開かなくても次の試合に反映される）
  ONW.debug = debug;
})(window.ONW);
