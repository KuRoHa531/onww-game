/**
* 子狐（こぎつね）: 第三陣営・ベータ役職4つ目（作者仕様 2026-12-10。完全新役職）。
* ・占い能力を持つが、行動ごとに1回だけ引く 1/2 の抽選に外れると「失敗」になる。能力自体は通常の占い師と
* 同じ（初期役職を見る。気まぐれな占い師のように本当の役職を見るのではない）。失敗の見え方は
* 気まぐれな占い師と同じ（本人には失敗の文、対象のカードは「失敗」の面 FAIL_MARK でめくれる）。
* ・呪殺の例外: 子狐の占いに成功しても。ただし狐憑きと妖狸は呪殺する。
* 狐狼については作者未指定のため「例外は妖狐だけ」の読みで、子狐の占いでも狐狼は呪殺する
* （通常の占い師と同じく妖狐として呪殺される。作者確認待ち 2026-12-10）。
* 記録は fox.js の ONW.foxInspectKogitsune（g.foxInspectedKogi）に分け、fox.js の curseTargets と
* yokai_tanuki.js の curseTargets が「子狐に占われた席は、最終役職が妖狐のときだけ呪殺しない」で読む。
* 席単位の記録なので、通常の占い師も同じ席を占っていれば妖狐も従来どおり呪殺される。
* ・自身は占われても呪殺されない: 呪殺グループ（fox.js の isFoxLike）に子狐は入っていない。
* 占い結果は子狐そのもの（seerSees なし）。
* ・妖狐投票: 子狐しかいなくても妖狐投票は発動する（foxvote.js の triggers に子狐を追加）。
* ただし子狐自身は妖狐投票の対象（living = isFoxLike）に入らないので、妖狐投票では死亡しない。
* ・通常投票で1票でも入ると死亡する: vote.js の resolveElimination で、チキンのショック死と同じ位置に
* game.kogitsuneVoteIds として数え、最多得票でなくても追放集合に入る（騎士・傭兵の護衛と
* 従者・少佐の身代わりはチキンと同じく効く。実績の「追放」には数えない＝isVoteExiled から除外）。
* 結果発表では「子狐の弱点」の札・字幕で出る。
* ・知識の非対称: 子狐は妖狐を知らない（子狐の夜の表示は自分の占いだけ）。妖狐は子狐を知っている
* （fox.js の nightMsg / got / soberLines が、初期役職が子狐の参加者を🦊で知らせる。
* 狐狼の知識は従来どおり妖狐のみで変えていない）。
* ・後追い: 子狐が死亡すると、妖狐は後追いする（死因を問わない）。昼中死亡は state.js の
* deathFollowers、投票の連鎖は vote.js の kill() が、どちらも foxFollowers（最終盤面の妖狐。
* 酔いが覚めていない妖狐は fox.js の lateKogiFollow が酔い覚め・昼の入れ替わりで扱う）。
* ・妖狐陣営の勝利: 妖狐が死亡しても、子狐が生きていれば妖狐陣営は勝利する（fox.js の takeover。
* 勝者は生きている子狐。妖狐全員が生き残っている従来の乗っ取りでは、生きている子狐も一緒に勝つ）。
* ・闇鍋シナジー: 子狐が出る闇鍋には、妖狐も最低1枚出す（roles.js の SYNERGY_RULES。現世にいるとは
* 限らない＝通常の必須役職ルールどおり墓地等でも可）。
* ・変化候補（作者指定 2026-12-10 で確定）:
* 銀色の影○（groups の transform:silver_shadow）/ ペルソナ○（persona.js の EXCLUDED に無い）/
* シャッフラー×（shuffler.js の BLOCKED に追加）/ ラッキーブロック×（lucky_block.js の
* NAMED_EXCLUDED に追加）/ 光の使徒×・コスプレイヤー×・クローン×（村人陣営のみが対象なので
* 第三陣営の子狐は構造的に対象外）/ 闇の化身×（人狼陣営のみが対象）/ 模倣の人狼×（候補は
* 村人＋人狼陣営のみ＝mimic_wolf.js の teamOk で構造的に対象外）。
* ・封印対象ではない（妖狐・狐憑き・背徳者・狐狼と同じく、狐系の役職には info.sealTarget を付けない）。
* ・酔っ払い: 酔っている間は能力も情報もなく、酔い覚めで昼のうちに占える（morning。占い師と同じ作法）。
* ・墓荒らし・ドッペルゲンガーで子狐を手にしたときも、朝のうちに占える（morning。失敗抽選つき）。
* コスプレイヤーでは手にできない（村人陣営のみ）。
* ・ハッキング: 子狐と思い込んだ人には、銀狼の偽UIで1/2の偽の失敗か偽の占い結果が出る
* （silver_wolf.js の fakeResult の気まぐれな占い師と同じ分岐。本物の盤面・呪殺には影響しない）。
* 本物の子狐がハッキングされている間は本物の情報は出ない（共通仕組み）。
* ・CPU: 夜は占い師と同じ選び方で占い（失敗抽選つき）、妖狐を占っても呪殺しない記録になる。
* CO は第三陣営なので名乗らず、占い師としてCOして自分の結果（失敗なら失敗したこと）を開示する
* （狂った占い師と同じ作法）。妖狐が誰かは知らないので、投票は通常の第三陣営の動き。
* ・実績: 作者指定が無いので追加しない。
* 状態: g.foxInspectedKogi = { 子狐に占われた席ID: true}（fox.js の ONW.foxInspectKogitsune が記録。
* ホスト引き継ぎキーに登録）/ game.kogitsuneVoteIds = [1票以上入って死亡する子狐の席]（vote.js）。
*/
(function (ONW) {
const ID = "kogitsune";
const base = ONW.roleDef("seer");
if (!base) throw new Error("kogitsune requires seer");
const FAIL_MARK = "__seerfail"; // stage.js の FAIL_MARK と同じ文字列。失敗した占いで対象のカードがこの面でめくれる（気まぐれな占い師と同じ）
const succeed = () => Math.random() < 0.5; // 行動ごとに1回だけ引く（気まぐれな占い師と同じ作法）
const nm = (g, id) => (g.players.find((q) => q.id === id) || {}).name || "?";
/** 子狐の占いが成功したときの記録（妖狐だけ呪殺しない例外つき。fox.js の curseTargets / yokai_tanuki.js が読む） */
const inspect = (g, t) => { if (ONW.foxInspectKogitsune) ONW.foxInspectKogitsune(g, t);};

/** 最終盤面で子狐を持っている席 */
const holders = (g) => (g.players || []).filter((p) => (ONW.chemical ? ONW.chemical.hasRole(g, p.id, ID) : (g.currentRoles || {})[p.id] === ID)).map((p) => p.id);
/** 子狐が死んだとき後追いする妖狐の席（最終盤面の妖狐。酔いが覚めていない妖狐は、覚めたときに fox.js の lateKogiFollow が扱う＝背徳者の followersOf と同じ作法） */
const foxFollowers = (g) => (g.players || []).filter((q) => (ONW.chemical ? ONW.chemical.hasRole(g, q.id, ONW.ROLE.FOX) : (g.currentRoles || {})[q.id] === ONW.ROLE.FOX) && !ONW.hiddenDrunk(g, q.id)).map((q) => q.id);
/** 妖狐が知っている子狐: 初期役職が子狐の参加者（自分は除く）。子狐のカードが動いても、知っている相手は変わらない（狐狼の foxIds と同じ作法） */
const childIds = (g, self) => (g.players || []).filter((q) => q.id !== self && (ONW.chemical ? ONW.chemical.hasRole(g, q.id, ID, true) : (g.initialRoles || {})[q.id] === ID)).map((q) => q.id);
/** 妖狐本人への知識の文（情報確認に載る形） */
const childText = (g, self) => { const ids = childIds(g, self); return ids.length? `子狐は ${ids.map((id) => nm(g, id)).join("、")} です。`: null;};

/** 子狐がこの試合に出ていたか（配役にいた／銀色の影から変化して出た／盤面・墓地・ケミカル欠けにいた）。
* 子狐がそもそもいない試合では、妖狐の「子狐がいないと知っていました」はリザルトに出さない（作者指摘 2026-12-21） */
const appeared = (g) => (g.selectedRoles || []).includes(ID)
|| (g.players || []).some((p) => (g.initialRoles || {})[p.id] === ID)
|| (g.center0 || g.center || []).includes(ID)
|| (ONW.chemical && ONW.chemical.holders(g).some((id) => { const o = ONW.chemical.ov(g, id); return o && o.initial === ID; }))
|| (g.chemicalMissing || []).some((m) => m.role === ID);

/** 結果発表の「役職情報」の行（最終役職が妖狐の人だけ。「していました」形で、情報確認とは別版） */
function lines(g, nm2) {
return (g.players || []).filter((p) => ONW.chemical ? ONW.chemical.hasRole(g, p.id, ONW.ROLE.FOX) : (g.currentRoles || {})[p.id] === ONW.ROLE.FOX).flatMap((p) => {
const ids = childIds(g, p.id);
if (ids.length) return [`妖狐 ${nm2(p.id)} は ${ids.map((x) => nm2(x)).join("、")} が子狐だと知っていました。`];
return appeared(g) ? [`妖狐 ${nm2(p.id)} は子狐がいないと知っていました。`] : [];
});
}

ONW.kogitsune = { holders, foxFollowers, childIds, childText, lines};

// ---- CPUの夜の行動（占い師の run が土台。結果は通常の占い師と同じ＝seerSeen を通す。失敗抽選と子狐の記録つき） ----
function run(n, p, label, cur, rid) {
const g = n.g; // 占い結果は使うタイミングによらず初期役職で固定（占い師と同じ）
const rolesNow = g.initialRoles, graveNow = g.center0;
const i = n.infoOf(p.id), f = n.forced(p);
const lim = ONW.seerGraveMax(g, rid); // 墓地の枚数は占い師と共通設定
const fg = (f.graves || []).filter((k) => k >= 0 && k < g.center.length).slice(0, lim);
const fp = n.validPlayer(p, f.player)? f.player: null;
i.grave = []; i.failed = false;
const ok = succeed();
if (fg.length || (!fp && lim > 0 && g.center.length >= lim && Math.random() < 0.4)) {
i.mode = "grave";
const idxs = fg.slice(0, lim);
ONW.utils.shuffle([...g.center.keys()].filter((k) =>!idxs.includes(k))).forEach((k) => { if (idxs.length < lim) idxs.push(k);});
const picked = idxs.slice(0, lim);
if (ok) {
picked.forEach((k) => i.grave.push({ idx: k, role: ONW.mimic.seerSeen(g, graveNow[k], "g:" + k)}));
i.grave.forEach((x) => { g.nightLogsAll.push(`${label} ${p.name} は 墓地${x.idx + 1} を確認し、${n.rn(x.role)} でした。`); n.hold(p.id, `墓地${x.idx + 1}枚目は「${n.rn(x.role)}」でした。`);});
ONW.seerNote(g, p.id, rid, { mode: "grave", graves: i.grave.map((x) => ({ idx: x.idx, seen: x.role, actualSeen: x.role}))});
} else {
i.failed = true;
g.nightLogsAll.push(`${label} ${p.name} は墓地占いに失敗しました。`);
n.hold(p.id, "占いに失敗し、墓地の役職を確認できませんでした。");
ONW.seerNote(g, p.id, rid, { mode: "grave", graves: [], failed: true});
}
n.ob(p.id, [], picked);
} else {
const t = fp? g.players.find((q) => q.id === fp): n.pick(g.players.filter((q) => q.id!== p.id));
i.mode = "player"; i.target = t.id;
if (ok) {
const seen = ONW.seerSeenOf ? ONW.seerSeenOf(g, t.id) : ONW.mimic.seerSeen(g, rolesNow[t.id], t.id); // 通常の占い師と同じ結果（蜃気狼はランダム。1回の占いで1回だけ引く）
i.known[t.id] = seen;
inspect(g, t.id); // 子狐の占いの記録（妖狐は呪殺しない）
g.nightLogsAll.push(`${label} ${p.name} は ${t.name} を占い、${n.rn(seen)} でした。`);
n.hold(p.id, `${t.name} の役職は「${n.rn(seen)}」でした。`);
ONW.seerNote(g, p.id, rid, { mode: "player", targetId: t.id, seen, actualSeen: seen});
} else {
i.failed = true;
g.nightLogsAll.push(`${label} ${p.name} は ${t.name} の占いに失敗しました。`);
n.hold(p.id, `${t.name} の占いに失敗し、役職を確認できませんでした。`);
ONW.seerNote(g, p.id, rid, { mode: "player", targetId: t.id, failed: true});
}
n.ob(p.id, [t.id]);
}
n.nn(rid);
}

// ---- CPUの発言: 第三陣営なので子狐とは名乗らず、占い師としてCOして自分の結果を開示する（狂った占い師と同じ作法） ----
function cpuClaim(k, g, p, r, i, c) {
const { rn, nameOf} = k;
c.co = "seer";
if (i.failed) {
c.result = i.mode === "grave"
? { short: "墓地 → 失敗", text: "墓地を占いましたが失敗しました。", claim: null}
: { short: `${nameOf(g, i.target)} → 失敗`, text: `${nameOf(g, i.target)} を占いましたが失敗しました。`, claim: null};
} else if (i.mode === "player") c.result = { short: `${nameOf(g, i.target)} → ${rn(i.known[i.target])}`, text: `${nameOf(g, i.target)} を占って ${rn(i.known[i.target])} でした。`, claim: { kind: "seer", target: i.target, role: i.known[i.target]}};
else c.result = { short: i.grave.map((x) => `墓地${x.idx + 1} → ${rn(x.role)}`).join("、"), text: i.grave.map((x) => `墓地${x.idx + 1} を見て ${rn(x.role)}`).join("、") + " でした。", claim: { kind: "seer-grave"}};
}

ONW.defineRole(ID, {
like: "seer", // 夜の画面・選び方・夜の処理の枠組みは占い師の定義を土台にする（結果の出し方に関わる night.resolve / morning.run / cpuNight.run と、発言の cpuClaim は下で差し替え）
info: { observe: "player", deck: 186, name: "子狐", team: ONW.TEAM.THIRD, wakeOrder: 40, sort: 36.85,
desc: "50％で失敗する占い能力を持ち、占われても呪殺されません。\n子狐が妖狐の占い師成功しても呪殺しませんが、狐憑き、妖狸、狐狼は呪殺します。\n妖狐投票では死亡しませんが、通常投票で1票でも入ると死亡します。\n子狐が死亡すると妖狐は後追いします。\n子狐は妖狐を知りませんが、妖狐は子狐を知っています。\n現世に子狐だけでも妖狐投票は発動します。\n子狐さえ生きていれば妖狐が死亡しても妖狐陣営が勝利します。"},
groups: { "transform:silver_shadow": 22}, // 銀色の影の変化先（第三陣営の役職は必ずここに入れる）
// 結果開示(COボタン)の流れ: 占い師と同じフォーム（kind "seer"）。失敗の選択肢は co.js 側（子狐を名乗っているときも出る）
coResult: {
kind: "seer", targetLabel: "占い先", graves: true,
pickRole(role, who, s, K) {
if (role === "hide") return [`${who} を占いました。結果は伏せます。`, null, null, "disclose", `${who} → 伏せ`];
return [`${who} を占って ${K.rn(role)} でした。`, { kind: "seer", target: s.target, role}, null, "disclose", `${who} → ${K.rn(role)}`];
},
},
cpuClaim, // CPUの昼の発言(CO・結果開示)
/** 墓荒らし・ドッペルゲンガーで子狐を手にしたCPUが、続けて言う結果 */
cpuChainResult(k, g, p, i) {
const c = {}; if (!i.failed &&!(i.mode === "player"? i.target && i.known && i.known[i.target]: i.mode === "grave" && i.grave && i.grave.length)) return null;
cpuClaim(k, g, p, ID, i, c); return c.result || null;
},
cpuNight: Object.assign({}, base.cpuNight, { run}),
night: Object.assign({}, base.night, {
// 夜の終わり。成功すれば通常の占い師と同じ結果が見え（子狐の記録つき）、失敗すれば対象（または墓地全部）が「失敗」の面でめくれる
resolve(c, p) {
const g = c.g, rn = c.rn, hold = c.hold, nameOf = c.nameOf, rev = c.rev;
const sel = c.selOf(p), label = rn(c.eff(p)), ok = succeed();
if (sel.players.length === 1) {
const t = sel.players[0];
if (ok) {
const r = ONW.seerSeenOf ? ONW.seerSeenOf(g, t) : ONW.mimic.seerSeen(g, g.initialRoles[t], t); // 通常の占い師と同じ結果（蜃気狼はランダム。1回だけ引く）
inspect(g, t); // 子狐の占いの記録（妖狐は呪殺しない）
g.nightLogsAll.push(`${label} ${p.name} は ${nameOf(t)} を占い、${rn(r)} でした。`);
hold(p.id, `${nameOf(t)} の役職は「${rn(r)}」でした。`);
ONW.seerNote(g, p.id, c.eff(p), { mode: "player", targetId: t, seen: r, actualSeen: r});
rev[p.id] = { kind: "peek", items: [{ k: `p:${t}`, role: r}]};
} else {
g.nightLogsAll.push(`${label} ${p.name} は ${nameOf(t)} の占いに失敗しました。`);
hold(p.id, `${nameOf(t)} の占いに失敗し、役職を確認できませんでした。`);
ONW.seerNote(g, p.id, c.eff(p), { mode: "player", targetId: t, failed: true});
rev[p.id] = { kind: "peek", items: [{ k: `p:${t}`, role: FAIL_MARK}]}; // 「失敗」の文字でめくれる（気まぐれな占い師と同じ）
}
ONW.observeNote(g, p.id, [t], null, c.eff(p));
ONW.newsNote(g, c.eff(p));
} else if (sel.graves.length) {
const idxs = sel.graves.slice().sort((x, y) => x - y);
if (ok) {
const items = idxs.map((i) => ({ k: `g:${i}`, role: ONW.mimic.seerSeen(g, g.center0[i], "g:" + i)})); // 墓地の白狼も村人と出る（占い師と同じ）
items.forEach((it) => { const i = +it.k.slice(2); g.nightLogsAll.push(`${label} ${p.name} は 墓地${i + 1} を確認し、${rn(it.role)} でした。`); hold(p.id, `墓地${i + 1}枚目は「${rn(it.role)}」でした。`);});
ONW.seerNote(g, p.id, c.eff(p), { mode: "grave", graves: items.map((it) => ({ idx: +it.k.slice(2), seen: it.role, actualSeen: it.role}))});
rev[p.id] = { kind: "peek", items};
} else {
g.nightLogsAll.push(`${label} ${p.name} は墓地占いに失敗しました。`);
hold(p.id, "占いに失敗し、墓地の役職を確認できませんでした。");
rev[p.id] = { kind: "peek", items: idxs.map((i) => ({ k: `g:${i}`, role: FAIL_MARK}))};
}
ONW.observeNote(g, p.id, [], idxs, c.eff(p));
ONW.newsNote(g, c.eff(p));
}
},
}),
// 朝(墓荒らし・ドッペルで手にした後)・昼(酔い覚め後)に使う占い。初期役職を見る(占い師と同じ)。失敗の扱いは夜と同じ
morning: {
run(c) {
const g = c.g, rn = c.rn, nameOf = c.nameOf, me = c.me, label = c.label, players = c.players;
let graves = c.graves, lines = null, reveal = null;
const ok = succeed();
if (graves.length) {
graves = graves.slice(0, ONW.seerGraveMax(g, c.ar)).sort((x, y) => x - y);
if (ok) {
const seenG = graves.map((i) => ({ i, role: ONW.mimic.seerSeen(g, g.center0[i], "g:" + i)})); // 初期の墓地の役職（占い師と同じ）
lines = seenG.map((x) => `墓地${x.i + 1}枚目は「${rn(x.role)}」でした。`);
seenG.forEach((x) => g.nightLogsAll.push(`${label} ${me.name} は 墓地${x.i + 1} を確認し、${rn(x.role)} でした。`));
ONW.seerNote(g, me.id, c.ar, { mode: "grave", graves: seenG.map((x) => ({ idx: x.i, seen: x.role, actualSeen: x.role}))});
reveal = { kind: "peek", items: seenG.map((x) => ({ k: `g:${x.i}`, role: x.role}))};
} else {
lines = ["占いに失敗し、墓地の役職を確認できませんでした。"];
g.nightLogsAll.push(`${label} ${me.name} は墓地占いに失敗しました。`);
reveal = { kind: "peek", items: graves.map((i) => ({ k: `g:${i}`, role: FAIL_MARK}))};
}
} else if (players.length) {
const t = players[0];
if (ok) {
const r = ONW.seerSeenOf ? ONW.seerSeenOf(g, t) : ONW.mimic.seerSeen(g, g.initialRoles[t], t);
inspect(g, t); // 子狐の占いの記録（妖狐は呪殺しない。朝・昼の占いでも呪殺は fox.js / yokai_tanuki.js の dayCheck が処理する）
lines = [`${nameOf(t)} の役職は「${rn(r)}」でした。`];
g.nightLogsAll.push(`${label} ${me.name} は ${nameOf(t)} を占い、${rn(r)} でした。`);
ONW.seerNote(g, me.id, c.ar, { mode: "player", targetId: t, seen: r, actualSeen: r});
reveal = { kind: "peek", items: [{ k: `p:${t}`, role: r}]};
} else {
lines = [`${nameOf(t)} の占いに失敗し、役職を確認できませんでした。`];
g.nightLogsAll.push(`${label} ${me.name} は ${nameOf(t)} の占いに失敗しました。`);
reveal = { kind: "peek", items: [{ k: `p:${t}`, role: FAIL_MARK}]};
}
}
return lines? { lines, reveal, nextChain: null}: null;
},
},
});
})(window.ONW = window.ONW || {});
