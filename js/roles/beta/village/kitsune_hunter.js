/**
 * キツネ狩り: 村人陣営・ベータ役職（作者仕様 2026-12-12）。
 * ・妖狐投票で妖狐・狐憑き・子狐・黒狐・狐狼に投票していた場合、最多得票でなくても
 *   その狐系を1票で追放できる（foxvote.js の resolve。子狐を妖狐投票で追放できるのは
 *   キツネ狩りのみで、通常の対象（foxVote.living）に子狐は入らない）。
 *   票の行き先は最終的な行き先で判定する（御乱心・羊の狂人・ペンギン・交換者・猪の強制で
 *   付け替わったあとの相手。妖精さんのバリア・番犬の無効化で得票数が0になった相手は追放できない）。
 * ・キツネ狩りの1票で吊られた狐系（最多得票ではなかった分）の死因は「狩猟」
 *   （foxvote.js の labelOf / plan / play の札、stats.js の死因「狩猟」）。
 * ・狐系への妖狐投票に成功した場合（投票先の狐系が実際に追放された場合。最多得票での追放も含む。
 *   従者の身代わりで狐系が生き残った場合は成功に数えない）、通常投票（vote.js の weightOf）と
 *   魔界公爵追放会議（demon_duke.js の resolve）で投票数が2票になる。
 * ・黒狐の黒魔術はキツネ狩りには必ず失敗し、黒狐が死亡する（黒狐側の実装が
 *   ONW.kitsuneHunter.isHolder / active で判定する。isHolder = カード／実効役職としての保持、
 *   active = 封印・酔い中を除いた「能力が働く」保持）。
 * ・保持者の判定はメイヤー・チキンと同じ作法: 実効役職（模倣の人狼の模倣先・クローンの思い込み込み）で見て、
 *   ケミカルはどちらかのカードがキツネ狩りなら保持者。墓荒らし・ドッペルゲンガー経由は最終盤面で同じ。
 *   酔いが覚めていない間と封印中は能力が働かない（info.sealTarget）。ハッキングでキツネ狩りと
 *   思い込んでいる人は保持者ではない（本物の保持者がハッキングされていても投票の効果は働く）。
 * ・対象の狐系の判定は妖狐投票の対象と同じ作法: カード（ケミカルはどちらか）で見る
 *   （模倣・クローン・ペルソナ仮面で狐系に見えるだけの人は対象にならない）。
 * ・変化候補（作者指定 2026-12-12）: 光の使徒○（groups の transform:light_apostle）／
 *   クローン○・ペルソナ○・模倣○（村人陣営なので構造的に候補。除外登録に無いことの確認は登録側）／
 *   シャッフラー×・ラッキーブロック×・コスプレ×・銀色の影×（除外登録は登録側）。
 * ・CPU: 妖狐投票では、狐系だと分かっている相手（子狐・黒狐・狐狼・狐憑きを含む）を狙う
 *   （foxvote.js の cpuTarget）。昼のCOは村人陣営の通常扱い（cpuClaim なし）。
 * ・実績: 作者指定が無いので追加しない。
 * 状態: g.kitsuneHunterHunt = { success: { キツネ狩りの席ID: 追放できた狐系の席ID },
 *        huntIds: [「狩猟」で死ぬ席ID], huntBy: { 狩猟の席ID: [キツネ狩りの席ID] } }
 *        （foxvote.js の resolve が記録する。ホスト引き継ぎキーへの登録は登録側）
 */
(function (ONW) {
  const ID = "kitsune_hunter";
  /** 妖狐投票でキツネ狩りが1票で追放できる狐系（黒狐は black_fox。ファイルが無くてもID文字列で判定する） */
  const TARGET_ROLES = ["fox", "fox_marked", "kogitsune", "black_fox", "kitsune_wolf"];

  /** カードとして role を持っているか（ケミカルはどちらかのカード。fox.js の isFoxLike と同じ作法） */
  const hasCard = (g, id, role) => (ONW.chemical ? ONW.chemical.hasRole(g, id, role) : (g.currentRoles || {})[id] === role);
  /** 実効役職としてキツネ狩りを持っているか（模倣先・クローンの思い込み込み。ケミカルはどちらか） */
  const isHolder = (g, id) => !!g && !!id && (ONW.chemical ? ONW.chemical.hasEff(g, id, ID) : (ONW.mimic ? ONW.mimic.eff(g, id) : (g.currentRoles || {})[id]) === ID);
  /** 能力が働く保持者か（酔いが覚めていない・封印中は働かない。メイヤーの票数と同じ作法） */
  const active = (g, id) => isHolder(g, id) && !(ONW.hiddenDrunk && ONW.hiddenDrunk(g, id)) && !(ONW.seal && ONW.seal.is(g, id));
  const holders = (g) => ((g && g.players) || []).filter((p) => isHolder(g, p.id)).map((p) => p.id);
  /** 対象の狐系か（カードで見る。ケミカルはどちらかのカードが狐系なら対象） */
  const isTarget = (g, id) => !!g && !!id && TARGET_ROLES.some((r) => hasCard(g, id, r));

  /** 妖狐投票の成功記録（foxvote.js の resolve が書く。無ければ空の形） */
  const record = (g) => (g && g.kitsuneHunterHunt) || { success: {}, huntIds: [], huntBy: {} };
  /** 狐系への妖狐投票に成功したキツネ狩りか（成功後は通常投票・魔界公爵追放会議で2票） */
  const hasSuccess = (g, id) => !!(record(g).success || {})[id];
  /** 成功後の投票数（成功していて能力が働く保持者なら2票、それ以外は1票。魔界公爵追放会議用） */
  const voteWeight = (g, id) => (hasSuccess(g, id) && active(g, id) ? 2 : 1);

  /** 結果発表の「役職情報」の行（成功したキツネ狩りだけ。「していました」形） */
  function lines(g, nm) {
    const rec = record(g);
    return Object.entries(rec.success || {}).map(([h, t]) =>
      `キツネ狩り ${nm(h)} は妖狐投票で ${nm(t)} の追放に成功し、投票数が2票になっていました。`);
  }

  ONW.kitsuneHunter = { ID, TARGET_ROLES, hasCard, isHolder, active, holders, isTarget, record, hasSuccess, voteWeight, lines };

  ONW.defineRole(ID, {
    info: { sealTarget: true, deck: 187, name: "キツネ狩り", team: ONW.TEAM.VILLAGE, wakeOrder: null, sort: 70,
      desc: "村人陣営。妖狐投票で妖狐・狐憑き・子狐・黒狐・狐狼に投票すると、1票で追放できます。\n妖狐投票で子狐を追放できるのはキツネ狩りのみです。\n黒狐の黒魔術はキツネ狩りには必ず失敗し、黒狐が死亡します。\n狐系の妖狐投票に成功すると、通常投票と魔界公爵追放会議で投票数が2票になります。" },
    groups: { "transform:light_apostle": 187 },   // 光の使徒の変化先（村人系）。並びは ROLE_ORDER で決まる（番号は所属を表すだけ）
  });
})(window.ONW = window.ONW || {});
