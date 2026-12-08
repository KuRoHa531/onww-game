/**
 * roles_werewolf.js — 人狼モード専用の役職定義（ワンナイト人狼の js/roles/ とは分ける）
 * 役職は当面この6種だけ: 人狼・狂人・占い師・霊媒師・騎士・村人。
 * ONWの配役・シナジー・実績には一切混ぜない（ONW.wwRoles という別 namespace に置く）。
 */
window.ONW = window.ONW || {};
(function (ONW) {
  const ROLES = {
    werewolf: { name: "人狼", team: "wolf", desc: "夜に仲間と相談して、村人側の1人を襲撃します。人狼が全滅する前に、村人側の人数以下まで減らすのが目的です。" },
    madman: { name: "狂人", team: "wolf", desc: "人狼陣営です。占いでは「人狼ではない」と出ます。頭数の数え方では村人側に数えられます。" },
    seer: { name: "占い師", team: "village", desc: "夜に1人を占い、その人が人狼かどうかが分かります（狂人は「人狼ではない」と出ます）。" },
    medium: { name: "霊媒師", team: "village", desc: "夜に、前の昼に追放された人が人狼だったかどうかが分かります（狂人は「人狼ではない」と出ます）。" },
    knight: { name: "騎士", team: "village", desc: "夜に1人を護衛し、その人が襲撃されても死にません。自分は護衛できません。" },
    villager: { name: "村人", team: "village", desc: "特別な能力はありません。議論と投票で人狼を見つけましょう。" },
  };
  // 人数 → 配役（人狼 / 狂人 / 占い師 / 霊媒師 / 騎士 / 村人）。人狼モードは5〜15人
  const DECKS = {
    5: ["werewolf", "seer", "medium", "knight", "villager"],
    6: ["werewolf", "madman", "seer", "medium", "knight", "villager"],
    7: ["werewolf", "werewolf", "madman", "seer", "medium", "knight", "villager"],
    8: ["werewolf", "werewolf", "madman", "seer", "medium", "knight", "villager", "villager"],
    9: ["werewolf", "werewolf", "madman", "seer", "medium", "knight", "villager", "villager", "villager"],
    10: ["werewolf", "werewolf", "werewolf", "madman", "seer", "medium", "knight", "villager", "villager", "villager"],
    11: ["werewolf", "werewolf", "werewolf", "madman", "seer", "medium", "knight", "villager", "villager", "villager", "villager"],
    12: ["werewolf", "werewolf", "werewolf", "madman", "seer", "medium", "knight", "villager", "villager", "villager", "villager", "villager"],
    13: ["werewolf", "werewolf", "werewolf", "werewolf", "madman", "seer", "medium", "knight", "villager", "villager", "villager", "villager", "villager"],
    14: ["werewolf", "werewolf", "werewolf", "werewolf", "madman", "seer", "medium", "knight", "villager", "villager", "villager", "villager", "villager", "villager"],
    15: ["werewolf", "werewolf", "werewolf", "werewolf", "madman", "seer", "medium", "knight", "villager", "villager", "villager", "villager", "villager", "villager", "villager"],
  };
  ONW.wwRoles = ROLES;
  ONW.wwDeckFor = (n) => (DECKS[n] ? [...DECKS[n]] : null);
  ONW.wwRoleName = (id) => (ROLES[id] ? ROLES[id].name : id);
  ONW.wwRoleTeam = (id) => (ROLES[id] ? ROLES[id].team : "village");
})(window.ONW);
