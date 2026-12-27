/**
 * settings.js — ルームのルールの保存（localStorage）と「マイルール」プリセット
 * ・ホストが変更するたびに自動保存し、次にルームを作るときに復元する
 * ・名前を付けて何個でも（最大20件）プリセット保存できる
 */
window.ONW = window.ONW || {};
(function (ONW) {
  const KEY = "onw.rules.v1", PKEY = "onw.presets.v1";
  const ROLES_V2 = ["werewolf", "dark_avatar", "madman", "villager", "seer", "robber", "light_apostle", "tanner", "silver_shadow"];   // 旧コード(ONW2)の並び
  const ROLES_V3 = [...ROLES_V2, "big_wolf", "mad_seer", "cultist", "relic_robber", "troublemaker", "insomniac"];                   // 旧コード(ONW3)の並び
  const ROLES_V4 = [...ROLES_V3, "mason"];                                                                                           // 旧コード(ONW4)の並び
  const ROLES_V5 = [...ROLES_V4, "love_tanner", "god", "opportunist"];                                                                // 旧コード(ONW5)の並び
  const ROLES_V6 = [...ROLES_V5, "straw_doll", "cat_sidhe", "black_cat"];                                                            // 旧コード(ONW6)の並び
  const ROLES_V7 = [...ROLES_V6, "amanojaku"];                                                                                      // 旧コード(ONW7)の並び
  const ROLES_V8 = [...ROLES_V7, "lone_wolf", "white_wolf", "tofu_wolf"];                                                       // 旧コード(ONW8)の並び
  const ROLES_V9 = [...ROLES_V8, "forgetful_wolf"];                                                                                  // 旧コード(ONW9)の並び
  const ROLES_V10 = [...ROLES_V9, "merlin", "assassin"];                                                                           // 旧コード(ONW10)の並び
  const ROLES_V11 = [...ROLES_V10, "wolf_dreamer", "wolf_marked"];                                                                 // 旧コード(ONW11)の並び
  const ROLES_V12 = [...ROLES_V11, "baker", "star"];                                                                               // 旧コード(ONW12)の並び
  const ROLES_V13 = [...ROLES_V12, "freeter"];                                                                                 // 旧コード(ONW13)の並び
  const ROLES_V14 = [...ROLES_V13, "servant"];                                                                                 // 旧コード(ONW14)の並び
  const ROLES_V15 = [...ROLES_V14, "winner", "loser"];                                                                         // 旧コード(ONW15)の並び
  const ROLES_V16 = [...ROLES_V15, "doppelganger"];                                                                            // 旧コード(ONW16)の並び
  const ROLES_V17 = [...ROLES_V16, "executioner"];                                                                             // 旧コード(ONW17)の並び
  const ROLES_V18 = [...ROLES_V17, "gremlin"];
  const ROLES_V19 = [...ROLES_V18, "chicken"];                                                                                 // 旧コード(ONW19)の並び
  const ROLES_V20 = [...ROLES_V19, "newspaper"];                                                                              // 旧コード(ONW20)の並び
  const ROLES_V21 = [...ROLES_V20, "mayor"];                                                                                    // 旧コード(ONW21)の並び
  const ROLES_V22 = [...ROLES_V21, "visitor"];                                                                                 // 旧コード(ONW22)の並び
  const ROLES_V23 = [...ROLES_V22, "schrodinger_cat"];                                                                       // 旧コード(ONW23)の並び
  const ROLES_V24 = [...ROLES_V23, "queen"];                                                                                    // 旧コード(ONW24)の並び
  const ROLES_V25 = [...ROLES_V24, "tough_guy"];                                                                                 // 旧コード(ONW25)の並び
  const ROLES_V26 = [...ROLES_V25, "wolf_king"];                                                                                // 旧コード(ONW26)の並び
  const ROLES_V27 = [...ROLES_V26, "cat_pumpkin"];                                                                                    // 旧コード(ONW27)の並び
  const ROLES_V28 = [...ROLES_V27, "mapo_wolf"];                                                                                    // 旧コード(ONW28)の並び
  const ROLES_V29 = [...ROLES_V28, "observer_wolf"];                                                                                 // 旧コード(ONW29)の並び
  const ROLES_V30 = [...ROLES_V29, "exposed_madman"];                                                                          // 旧コード(ONW30)の並び
  const ROLES_V31 = [...ROLES_V30, "muzzle_madman"];                                                                          // 旧コード(ONW31)の並び
  const ROLES_V32 = [...ROLES_V31, "pure_lover"];                                                                                    // 旧コード(ONW32)の並び
  const ROLES_V33 = [...ROLES_V32, "evil_woman"];                                                                                    // 旧コード(ONW33)の並び
  const ROLES_V34 = [...ROLES_V33, "cupid"];                                                                                    // 旧コード(ONW34)の並び
  const ROLES_V35 = [...ROLES_V34, "heartbreaker"];                                                                                     // 旧コード(ONW35)の並び
  const ROLES_V36 = [...ROLES_V35, "shuffler"];                                                                                    // 旧コード(ONW36)の並び
  const ROLES_V37 = [...ROLES_V36, "bounty_hunter"];                                                                                    // 旧コード(ONW37)の並び
  const ROLES_V38 = [...ROLES_V37, "fox"];                                                                                      // 旧コード(ONW38)の並び
  const ROLES_V39 = [...ROLES_V38, "fanatic"];                                                                                    // 旧コード(ONW39)の並び
  const ROLES_V40 = [...ROLES_V39, "fox_marked"];                                                                                    // 旧コード(ONW40)の並び
  const ROLES_V41 = [...ROLES_V40, "keymaster"];                                                                                    // 旧コード(ONW41)の並び
  const ROLES_V42 = [...ROLES_V41, "dictator"];                                                                                    // 旧コード(ONW42)の並び
  const ROLES_V43 = [...ROLES_V42, "exchanger"];                                                                                    // 旧コード(ONW43)の並び
  const ROLES_V44 = [...ROLES_V43, "watchdog"];                                                                                    // 旧コード(ONW44)の並び
  const ROLES_V45 = [...ROLES_V44, "sheriff"];                                                                                        // 旧コード(ONW45)の並び
  const ROLES_V46 = [...ROLES_V45, "mind_wolf"];                                                                                      // 旧コード(ONW46)の並び
  const ROLES_V47 = [...ROLES_V46, "mimic_wolf"];                                                                                    // 旧コード(ONW47)の並び
  const ROLES_V48 = [...ROLES_V47, "eraser_wolf"];                                                                                   // 旧コード(ONW48)の並び
  const ROLES_V49 = [...ROLES_V48, "mirage_wolf"];                                                                                   // 旧コード(ONW49)の並び
  const ROLES_V50 = [...ROLES_V49, "mad_queen"];                                                                                     // 旧コード(ONW50)の並び
  const ROLES_V51 = [...ROLES_V50, "black_wolf_madman"];                                                                             // 旧コード(ONW51)の並び
  const ROLES_V52 = [...ROLES_V51, "rebel_madman"];                                                                                // 旧コード(ONW52)の並び
  const ROLES_V53 = [...ROLES_V52, "mad_mayor"];                                                                                   // 旧コード(ONW53)の並び
  const ROLES_V54 = [...ROLES_V53, "seal_madman"];                                                                               // 旧コード(ONW54)の並び
  const ROLES_V55 = [...ROLES_V54, "mad_exchanger"];                                                                               // 旧コード(ONW55)の並び
  const ROLES_V56 = [...ROLES_V55, "penguin"];                                                                                // 旧コード(ONW56)の並び
  const ROLES_V57 = [...ROLES_V56, "cursed_one"];                                                                                // 旧コード(ONW57)の並び
  const ROLES_V58 = [...ROLES_V57, "thief"];                                                                                    // 旧コード(ONW58)の並び
  const ROLES_V59 = [...ROLES_V58, "balancer"];                                                                                // 旧コード(ONW59)の並び
  const ROLES_V60 = [...ROLES_V59, "avenger"];                                                                                 // 旧コード(ONW60)の並び
  const ROLES_V61 = [...ROLES_V60, "prankster"];                                                                              // 旧コード(ONW61)の並び
  const ROLES_V62 = [...ROLES_V61, "detective"];                                                                              // 旧コード(ONW62)の並び
  const ROLES_V63 = [...ROLES_V62, "jester_bomber"];                                                                      // 旧コード(ONW63)の並び
  const ROLES_V64 = [...ROLES_V63, "sense_seer"];                                                                         // 旧コード(ONW64)の並び
  const ROLES_V65 = [...ROLES_V64, "princess"];                                                                          // 旧コード(ONW65)の並び
  const ROLES_V66 = [...ROLES_V65, "libra"];                                                                           // 旧コード(ONW66)の並び
  const ROLES_V67 = [...ROLES_V66, "fake_seer"];                                                                       // 旧コード(ONW67)の並び
  const ROLES_V68 = [...ROLES_V67, "poet"];                                                                          // 旧コード(ONW68)の並び
  const ROLES_V69 = [...ROLES_V68, "tenacious_madman"];                                                                 // 旧コード(ONW69)の並び
  const ROLES_V70 = [...ROLES_V69, "jester_madman"];                                                                 // 旧コード(ONW70)の並び
  const ROLES_V71 = [...ROLES_V70, "demon_duke"];                                                                 // 旧コード(ONW71)の並び
  const ROLES_V72 = [...ROLES_V71, "martyr"];                                                                    // 旧コード(ONW72)の並び
  const ROLES_V73 = [...ROLES_V72, "predictor"];                                                                 // 旧コード(ONW73)の並び
  const ROLES_V74 = [...ROLES_V73, "reverser"];                                                                 // 旧コード(ONW74)の並び
  const ROLES_V75 = [...ROLES_V74, "lawyer"];                                                                         // 旧コード(ONW75)の並び
  const ROLES_V76 = [...ROLES_V75, "spy"];                                                                       // 旧コード(ONW76)の並び
  const ROLES_V77 = [...ROLES_V76, "cosplayer"];                                                                  // 旧コード(ONW77)の並び
  const ROLES_V78 = [...ROLES_V77, "smoke_madman"];                                                              // 旧コード(ONW78)の並び
  const ROLES_V79 = [...ROLES_V78, "watcher"];                                                                     // 旧コード(ONW79)の並び
  const ROLES_V80 = [...ROLES_V79, "major"];                                                                        // 旧コード(ONW80)の並び
  const ROLES_V81 = [...ROLES_V80, "finger_reader"];                                                              // 旧コード(ONW81)の並び
  const ROLES_V82 = [...ROLES_V81, "gambler"];                                                                    // 旧コード(ONW82)の並び
  const ROLES_V83 = [...ROLES_V82, "priest"];                                                                      // 旧コード(ONW83)の並び
  const ROLES_V84 = [...ROLES_V83, "fairy"];                                                                    // 旧コード(ONW84)の並び
  const ROLES_V85 = [...ROLES_V84, "aa"];                                                                      // 旧コード(ONW85)の並び
  const ROLES_V86 = [...ROLES_V85, "goranshin"];                                                               // 旧コード(ONW86)の並び
  const ROLES_V87 = [...ROLES_V86, "steve"];                                                                  // 旧コード(ONW87)の並び
  const ROLES_V88 = [...ROLES_V87, "icarus"];                                                                  // 旧コード(ONW88)の並び
const ROLES_V89 = [...ROLES_V88, "election_manager"];                                                      // 旧コード(ONW89)の並び
const ROLES_V90 = [...ROLES_V89, "moses"];                                                                // 旧コード(ONW90)の並び
const ROLES_V91 = [...ROLES_V90, "yomi"];                                                                // 旧コード(ONW91)の並び
const ROLES_V92 = [...ROLES_V91, "carmen"];                                                              // 旧コード(ONW92)の並び
const ROLES_V93 = [...ROLES_V92, "knight"];                                                              // 旧コード(ONW93)の並び
const ROLES_V94 = [...ROLES_V93, "trailblazer"];                                                          // 旧コード(ONW94)の並び
const ROLES_V95 = [...ROLES_V94, "silver_wolf"];                                                          // 旧コード(ONW95)の並び
const ROLES_V96 = [...ROLES_V95, "mad_priest"];                                                          // 旧コード(ONW96)の並び
const ROLES_V97 = [...ROLES_V96, "vanity"];                                                                  // 旧コード(ONW97)の並び
const ROLES_V98 = [...ROLES_V97, "beggar"];   // 旧コード(ONW98)の並び
const ROLES_V99 = [...ROLES_V98, "magical_girl"];   // 旧コード(ONW99)の並び
const ROLES_V100 = [...ROLES_V99, "matthias", "daughter"];   // 旧コード(ONW100)の並び
const ROLES_V101 = [...ROLES_V100, "chesed"];   // 旧コード(ONW101)の並び
const ROLES_V102 = [...ROLES_V101, "yokai_tanuki"];   // 旧コード(ONW102)の並び
const ROLES_V103 = [...ROLES_V102, "nanoka", "mitsuki_nanoka", "long_night_moon", "rasetsu"];   // 旧コード(ONW103)の並び
const ROLES_V104 = [...ROLES_V103, "hokma"];   // 旧コード(ONW104)の並び
const ROLES_V105 = [...ROLES_V104, "command_wolf"];   // 旧コード(ONW105)の並び
const ROLES_V106 = [...ROLES_V105, "curse_wolf"];   // 旧コード(ONW106)の並び
const ROLES_V107 = [...ROLES_V106, "agent"];   // 旧コード(ONW107)の並び
const ROLES_V108 = [...ROLES_V107, "elfrinde"];   // 旧コード(ONW108)の並び
const ROLES_V109 = [...ROLES_V108, "hotaru", "sam"];   // 旧コード(ONW109)の並び
const ROLES_V110 = [...ROLES_V109, "mercenary"];   // 旧コード(ONW110)の並び
const ROLES_V111 = [...ROLES_V110, "bartender"];   // 旧コード(ONW111)の並び
const ROLES_V112 = [...ROLES_V111, "clone"];   // 旧コード(ONW112)の並び
const ROLES_V113 = [...ROLES_V112, "negi_wolf"];   // 旧コード(ONW113)の並び
const ROLES_V114 = [...ROLES_V113, "thread_spinner"];   // 旧コード(ONW114)の並び
const ROLES_V115 = [...ROLES_V114, "magician"];   // 旧コード(ONW115)の並び
const ROLES_V116 = [...ROLES_V115, "rat_madman"];   // 旧コード(ONW116)の並び
const ROLES_V117 = [...ROLES_V116, "ox_madman"];   // 旧コード(ONW117)の並び
const ROLES_V118 = [...ROLES_V117, "tiger_madman"];   // 旧コード(ONW118)の並び
const ROLES_V119 = [...ROLES_V118, "rabbit_madman"];   // 旧コード(ONW119)の並び
const ROLES_V120 = [...ROLES_V119, "dragon_madman"];   // 旧コード(ONW120)の並び
const ROLES_V121 = [...ROLES_V120, "snake_madman"];   // 旧コード(ONW121)の並び
const ROLES_V122 = [...ROLES_V121, "horse_madman"];   // 旧コード(ONW122)の並び
const ROLES_V123 = [...ROLES_V122, "sheep_madman"];   // 旧コード(ONW123)の並び
const ROLES_V124 = [...ROLES_V123, "monkey_madman"];   // 旧コード(ONW124)の並び
const ROLES_V125 = [...ROLES_V124, "rooster_madman"];   // 旧コード(ONW125)の並び
const ROLES_V126 = [...ROLES_V125, "dog_madman"];   // 旧コード(ONW126)の並び
const ROLES_V127 = [...ROLES_V126, "boar_madman"];   // 旧コード(ONW127)の並び
const ROLES_V128 = [...ROLES_V127, "wagerer"];   // 旧コード(ONW128)の並び
const ROLES_V129 = [...ROLES_V128, "whimsical_seer"];   // 旧コード(ONW129)の並び
const ROLES_V130 = [...ROLES_V129, "medium"];   // 旧コード(ONW130)の並び
const ROLES_V131 = [...ROLES_V130, "persona"];   // 旧コード(ONW131)の並び
const ROLES_V132 = [...ROLES_V131, "apprentice_seer"];   // 旧コード(ONW132)の並び
const ROLES_V133 = [...ROLES_V132, "lookout"];   // 旧コード(ONW133)の並び
const ROLES_V134 = [...ROLES_V133, "agitator"];   // 旧コード(ONW134)の並び
const ROLES_V135 = [...ROLES_V134, "bell_miko"];   // 旧コード(ONW135)の並び
const ROLES_V136 = [...ROLES_V135, "donut_shop"];   // 旧コード(ONW136)の並び
const ROLES_V137 = [...ROLES_V136, "hayatochiri"];   // 旧コード(ONW137)の並び
const ROLES_V138 = [...ROLES_V137, "screw_gum"];   // 旧コード(ONW138)の並び
const ROLES_V139 = [...ROLES_V138, "hunter"];   // 旧コード(ONW139)の並び
const ROLES_V140 = [...ROLES_V139, "necromancer", "wraith"];   // 旧コード(ONW140)の並び
const ROLES_V141 = [...ROLES_V140, "counselor"];   // 旧コード(ONW141)の並び
const ROLES_V142 = [...ROLES_V141, "ren"];   // 旧コード(ONW142)の並び
const ROLES_V143 = [...ROLES_V142, "trap_master"];   // 旧コード(ONW143)の並び
const ROLES_V144 = [...ROLES_V143, "patch"];   // 旧コード(ONW144)の並び
const ROLES_V145 = [...ROLES_V144, "mad_agitator"];   // 旧コード(ONW145)の並び
const ROLES_V146 = [...ROLES_V145, "crazy_donut_shop"];   // 旧コード(ONW146)の並び
const ROLES_V147 = [...ROLES_V146, "multi_personality"];   // 旧コード(ONW147)の並び
const ROLES_V148 = [...ROLES_V147, "odd_one"];   // 旧コード(ONW148)の並び
const ROLES_V149 = [...ROLES_V148, "even_one"];   // 旧コード(ONW149)の並び
const ROLES_V150 = [...ROLES_V149, "jester_ghost"];   // 旧コード(ONW150)の並び
const ROLES_V151 = [...ROLES_V150, "telepathist"];   // 旧コード(ONW151)の並び
const ROLES_V152 = [...ROLES_V151, "copylist"];   // 旧コード(ONW152)の並び
const ROLES_V153 = [...ROLES_V152, "detective_ghost"];   // 旧コード(ONW153)の並び
const ROLES_V154 = [...ROLES_V153, "psychologist"];   // 旧コード(ONW154)の並び
const ROLES_V155 = [...ROLES_V154, "hakamori"];   // 旧コード(ONW155)の並び
const ROLES_V156 = [...ROLES_V155, "lucky_block"];   // 旧コード(ONW156)の並び
const ROLES_V157 = [...ROLES_V156, "kitsune_wolf"];   // 旧コード(ONW157)の並び
const ROLES_V158 = [...ROLES_V157, "kogitsune"];   // 旧コード(ONW158)の並び
const ROLES_V159 = [...ROLES_V158, "kitsune_hunter", "black_fox"];   // 旧コード(ONW159)の並び
const ROLES_V160 = [...ROLES_V159, "proxy_agent"];   // 旧コード(ONW160)の並び
const ROLES_V161 = [...ROLES_V160, "twins"];   // 旧コード(ONW161)の並び
const ROLES_V162 = [...ROLES_V161, "blasphemer"];   // 旧コード(ONW162)の並び
const ROLES_V163 = [...ROLES_V162, "oracle"];   // 旧コード(ONW163)の並び
const ROLES_V164 = [...ROLES_V163, "whisper_madman"];   // 旧コード(ONW164)の並び
const ROLES_V165 = [...ROLES_V164, "nezumi_girl"];   // 旧コード(ONW165)の並び
  const ROLES = [...ROLES_V165, "cinderella"];   // 現在(ONW166)。末尾に足していく（画面の並びはui.jsの方で、コードの並びとは別）。daughter と形態3種（mitsuki_nanoka / long_night_moon / rasetsu）と sam と wraith は内部専用役職（マティアスに選ばれた人・なのかが変化した人・ホタルが変身した人・ネクロマンサーに死霊化された人だけがなる）で、直接配役はできない（sanitize で必ず0枚にし、配役の展開でも除く）
  const ROLES_V1 = ["werewolf", "madman", "villager", "robber", "seer"];   // 旧コード(ONW1)の並び
  const clamp = (v, a, b, d) => (Number.isFinite(+v) && v !== null && v !== "" ? Math.max(a, Math.min(b, Math.round(+v))) : d);
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
  };
  const S = {};

  S.ROLES = ROLES;
  // ---- 人数設定・タイマー設定のモード別保存 ----
  // 人数（何人村・墓地・CPU人数）とタイマーは、ワンナイト人狼と人狼モードで別々に覚える。
  // 保存データには modeSaved: { onw: スロット, ww: スロット } を持ち、今のモードのスロットは現在の値と常に一致させる。
  // スロットが無いモードは「まだそのモードで保存していない」= 初回切替時に現在の値をコピーして始める。
  const sanTimers = (t) => { t = t && typeof t === "object" ? t : {}; return { deal: clamp(t.deal, 0, 600, 5), night: clamp(t.night, 5, 600, 45), morning: clamp(t.morning, 5, 600, 10), settle: clamp(t.settle, 1, 60, 5), day: clamp(t.day, 5, 600, 120), vote: clamp(t.vote, 5, 600, 30) }; };   // 起こる順（役職配布 → 夜 → 朝 → 待機時間 → 昼 → 投票）
  const sanSlot = (s, mode) => (!s || typeof s !== "object" ? null : { villageSize: mode === "ww" ? clamp(s.villageSize, 5, 15, 9) : clamp(s.villageSize, 3, 10, 4), graveCount: clamp(s.graveCount, 0, 10, 2), cpuCount: mode === "ww" ? clamp(s.cpuCount, 0, 14, 0) : clamp(s.cpuCount, 0, 10, 0), timers: sanTimers(s.timers) });
  const cloneSlot = (s) => (s ? { villageSize: s.villageSize, graveCount: s.graveCount, cpuCount: s.cpuCount, timers: { ...s.timers } } : null);
  const numsOf = (villageSize, graveCount, cpuCount, timers) => ({ villageSize, graveCount, cpuCount, timers: { ...timers } });

  S.snapshot = (g) => {
    const snapMode = g.gameMode === "ww" ? "ww" : "onw", prevMs = g.modeSaved && typeof g.modeSaved === "object" ? g.modeSaved : {};
    const curNums = numsOf(g.villageSize, g.graveCount, g.cpuCount, g.timers);
    return { roleCounts: { ...g.roleCounts }, villageSize: g.villageSize, graveCount: g.graveCount, seerGrave: g.seerGraveCount, fakeSeerGrave: g.fakeSeerGraveCount ?? g.seerGraveCount, madSeerGrave: g.madSeerGraveCount ?? g.seerGraveCount, mayorVote: g.mayorVoteCount ?? 2, madMayorVote: g.madMayorVoteCount ?? 2, drunk: g.drunkCount || 0, drunkp: g.drunkChance ?? 100, drunkps: [...(g.drunkChances || [])], lover: g.loverCount || 0, loverp: g.loverChance ?? 100, loverps: [...(g.loverChances || [])], amnesia: g.amnesiaCount || 0, amnesiap: g.amnesiaChance ?? 100, amnesiaps: [...(g.amnesiaChances || [])], chemical: g.chemicalCount || 0, chemicalp: g.chemicalChance ?? 100, chemicalps: [...(g.chemicalChances || [])], cpuCount: g.cpuCount, timers: { ...g.timers }, fake: !!g.fakeWolfWhenNoWolf, turn: g.turnRelay === "metered" ? "metered" : "cf", reveal: g.revealTransforms !== false, revm: !!g.revealManualRoles, wlf: g.winLadderFx !== false, acd: g.actionDoneBtn === true, smkA: g.smokeHideAbility === true, smkV: g.smokeHideVote === true, cand: g.transformCandidates !== false, off: [...(g.transformOff || [])], tfw: ONW.roles && ONW.roles.sanitizeTfWeights ? ONW.roles.sanitizeTfWeights(g.transformWeights) : {}, tfwo: ONW.roles && ONW.roles.sanitizeTfWeightsOld ? ONW.roles.sanitizeTfWeightsOld(g.transformWeightsOld) : {}, tfmode: g.transformWeightMode === "old" ? "old" : "new", tfm: ONW.roles && ONW.roles.sanitizeTfMax ? ONW.roles.sanitizeTfMax(g.transformMax) : {}, tfwv: 3, adn: ONW.addons ? ONW.addons.enabledIds(g) : [], cpuNames: [...(g.cpuNames || [])], asg: ONW.assign ? ONW.assign.pack(g) : undefined, mode: g.gameMode === "ww" ? "ww" : "onw", ww: { comm: g.wwComm !== false, selfBite: g.wwSelfBite === true, noBite: g.wwNoBite !== false, firstDivine: ["none", "normal", "random"].includes(g.wwFirstDivine) ? g.wwFirstDivine : "random", repeatGuard: g.wwRepeatGuard === true, runoff: g.wwRunoff !== false, runoffSpeech: g.wwRunoffSpeech === true, defenseStyle: g.wwDefenseStyle === "all" ? "all" : "solo", tieLimit: clamp(g.wwTieLimit, 1, 5, 2), tieAction: g.wwTieAction === "random" ? "random" : "none", voteReveal: g.wwVoteReveal !== false, voteStyle: ["simul", "handFree", "handOrder", "maxTournament"].includes(g.wwVoteStyle) ? g.wwVoteStyle : "simul", voteReason: g.wwVoteReason === true }, modeSaved: { onw: snapMode === "onw" ? curNums : cloneSlot(prevMs.onw), ww: snapMode === "ww" ? curNums : cloneSlot(prevMs.ww) } };
  };

  /** 壊れた/古いデータでも安全な値に直す */
  S.sanitize = function (raw) {
    if (!raw || typeof raw !== "object") return null;
    const rc = {}, t = raw.timers || {};
    ROLES.forEach((r) => { rc[r] = clamp(raw.roleCounts && raw.roleCounts[r], 0, 10, 0); });
    if ("daughter" in rc) rc.daughter = 0;   // 娘ちゃんは内部専用役職: ルールコード・保存データで枚数が入っていても直接配役はしない
    ["mitsuki_nanoka", "long_night_moon", "rasetsu"].forEach((r) => { if (r in rc) rc[r] = 0; });   // なのかの形態3種も内部専用役職: 同じく直接配役はしない
    if ("sam" in rc) rc.sam = 0;   // サムも内部専用役職（ホタルが変身した人だけがなる）: 同じく直接配役はしない
    if ("wraith" in rc) rc.wraith = 0;
    if ("proxy_agent" in rc) rc.proxy_agent = Math.min(1, rc.proxy_agent);   // エージェントは1人まで（作者指示 2026-12-12。配役でも2枚目を入れない）   // 死霊も内部専用役職（ネクロマンサーに死霊化された人だけがなる）: 同じく直接配役はしない
    const adn = ONW.addons ? [...new Set((Array.isArray(raw.adn) ? raw.adn : []).filter((id) => typeof id === "string" && ONW.addons.byId(id)))] : [];   // アドオン設定: ONにしたアドオンID（未登録のIDは捨てる。アドオン項目の無い古いデータは全アドオンOFF）
    if (ONW.addons) ONW.addons.betaRoles().forEach((r) => { if (r in rc && !ONW.addons.roleEnabledIn(adn, r)) rc[r] = 0; });   // OFFのベータ役職は配役に入れない（枚数が残っていても0枚にする）
    const wwRaw = raw.ww && typeof raw.ww === "object" ? raw.ww : {}, mode = raw.mode === "ww" ? "ww" : "onw";
    const timers = sanTimers(raw.timers);
    const flatNums = { villageSize: mode === "ww" ? clamp(raw.villageSize, 5, 15, 9) : clamp(raw.villageSize ?? (Object.values(rc).reduce((a, b) => a + b, 0) - clamp(raw.graveCount, 0, 10, 2)), 3, 10, 4), graveCount: clamp(raw.graveCount, 0, 10, 2), cpuCount: mode === "ww" ? clamp(raw.cpuCount, 0, 14, 0) : clamp(raw.cpuCount, 0, 10, 0), timers };
    const msRaw = raw.modeSaved && typeof raw.modeSaved === "object" ? raw.modeSaved : {};
    let msOnw = sanSlot(msRaw.onw, "onw"), msWw = sanSlot(msRaw.ww, "ww");
    if (mode === "ww") msWw = numsOf(flatNums.villageSize, flatNums.graveCount, flatNums.cpuCount, timers); else msOnw = numsOf(flatNums.villageSize, flatNums.graveCount, flatNums.cpuCount, timers);   // 今のモードの保存値は flat の値と一致させる
    if (!msOnw) msOnw = sanSlot(flatNums, "onw");   // 移行: モード別保存が無い旧データは、共有されていた値をONW側が引き継ぐ（人狼モード側は初回切替時に現在の値をコピーして始める）
    // 人狼モードへの切替を隠している間（ONW.WW_LOCKED）は、ww で保存されたデータも ONW として読み込む。
    // 人数・タイマーは ONW 側の保存スロットの値を使い、ww 側のスロットと ww 設定は消さずに残す（再開したときに戻せるように）
    const lockedWw = !!ONW.WW_LOCKED && mode === "ww";
    const outNums = lockedWw ? msOnw : flatNums;
    // 変化率: tfwv:3 は新方式%（tfw）と旧方式の重み（tfwo）を別々に持ち、tfmode で切り替える。
    // tfwv:2 は新方式だけなので旧方式は寄せて作る。印が無い保存は旧方式の値として旧側へそのまま残し、新方式は80%中心に読み替える。
    const tfNew = ONW.roles ? ONW.roles.sanitizeTfWeights(raw.tfw, !(raw.tfwv >= 2)) : {};
    const tfOld = !ONW.roles ? {} : raw.tfwv >= 3 ? ONW.roles.sanitizeTfWeightsOld(raw.tfwo) : raw.tfwv === 2 ? ONW.roles.tfOldFromNew(raw.tfw) : ONW.roles.sanitizeTfWeightsOld(raw.tfw);
    const tfMode = raw.tfmode === "old" ? "old" : "new";
    return {
      mode: lockedWw ? "onw" : mode, modeSaved: { onw: msOnw, ww: msWw }, ww: { comm: wwRaw.comm !== false, selfBite: wwRaw.selfBite === true, noBite: wwRaw.noBite !== false, firstDivine: ["none", "normal", "random"].includes(wwRaw.firstDivine) ? wwRaw.firstDivine : "random", repeatGuard: wwRaw.repeatGuard === true, runoff: wwRaw.runoff !== false, runoffSpeech: wwRaw.runoffSpeech === true, defenseStyle: wwRaw.defenseStyle === "all" ? "all" : "solo", tieLimit: clamp(wwRaw.tieLimit, 1, 5, 2), tieAction: wwRaw.tieAction === "random" ? "random" : "none", voteReveal: wwRaw.voteReveal !== false, voteStyle: ["simul", "handFree", "handOrder", "maxTournament"].includes(wwRaw.voteStyle) ? wwRaw.voteStyle : "simul", voteReason: wwRaw.voteReason === true },
      roleCounts: rc, villageSize: outNums.villageSize, graveCount: outNums.graveCount, seerGrave: clamp(raw.seerGrave, 0, 10, 2), fakeSeerGrave: clamp(raw.fakeSeerGrave ?? raw.seerGrave, 0, 10, 2), madSeerGrave: clamp(raw.madSeerGrave ?? raw.seerGrave, 0, 10, 2), mayorVote: clamp(raw.mayorVote, 2, 10, 2), madMayorVote: clamp(raw.madMayorVote, 2, 10, 2), drunk: clamp(raw.drunk, 0, 10, 0), drunkp: clamp(raw.drunkp, 0, 100, 100), drunkps: ONW.assign.sanitizeDup(raw.drunkps, "drunk"), lover: clamp(raw.lover, 0, 5, 0), loverp: clamp(raw.loverp, 0, 100, 100), loverps: ONW.assign.sanitizeDup(raw.loverps, "lover"), amnesia: clamp(raw.amnesia, 0, 10, 0), amnesiap: clamp(raw.amnesiap, 0, 100, 100), amnesiaps: ONW.assign.sanitizeDup(raw.amnesiaps, "amnesia"), chemical: clamp(raw.chemical, 0, 10, 0), chemicalp: clamp(raw.chemicalp, 0, 100, 100), chemicalps: ONW.assign.sanitizeDup(raw.chemicalps, "chemical"), cpuCount: outNums.cpuCount, fake: raw.fake !== false, turn: raw.turn === "metered" ? "metered" : "cf", reveal: raw.reveal !== false, revm: raw.revm === true, acd: raw.acd === true, smkA: raw.smkA === true, smkV: raw.smkV === true, cand: raw.cand !== false,
      adn, cpuNames: (Array.isArray(raw.cpuNames) ? raw.cpuNames : []).slice(0, 10).map((n) => (typeof n === "string" ? n.trim().slice(0, 12) : "")),
      off: (Array.isArray(raw.off) ? raw.off : []).filter((k) => typeof k === "string" && (Object.keys(ONW.TRANSFORM_GROUPS).some((b) => (ONW.TRANSFORM_GROUPS[b] || []).some((t) => k === `${b}:${t}`)) || (ONW.luckyBlock && k.startsWith("lucky_block:") && ONW.luckyBlock.candidates().includes(k.slice(12))))),   // ラッキーブロック候補は TRANSFORM_GROUPS に無い独自プール（lucky_block.js）なので別枠で通す
      tfw: tfNew, tfwo: tfOld, tfmode: tfMode, tfwv: 3,
      tfm: ONW.roles && ONW.roles.sanitizeTfMax ? ONW.roles.sanitizeTfMax(raw.tfm) : {},   // 変化候補ごとの最大人数（光・闇・銀だけ。上限を付けた役職だけ差分で持つ）
      asg: ONW.assign.sanitize(raw.asg, (k) => ROLES.includes(k)),   // アサイン設定（古いルール・ルールコードには無いので、無ければOFF）
      timers: outNums.timers,   // 起こる順（役職配布 → 夜 → 朝 → 待機時間 → 昼 → 投票）
    };
  };

  S.apply = function (g, x) {
    g.roleCounts = { ...x.roleCounts }; g.villageSize = x.villageSize; g.graveCount = x.graveCount; g.seerGraveCount = x.seerGrave; g.fakeSeerGraveCount = x.fakeSeerGrave ?? x.seerGrave; g.madSeerGraveCount = x.madSeerGrave ?? x.seerGrave; g.mayorVoteCount = x.mayorVote ?? 2; g.madMayorVoteCount = x.madMayorVote ?? 2; g.drunkCount = x.drunk || 0; g.drunkChance = x.drunkp ?? 100; g.drunkChances = [...(x.drunkps || [])]; g.loverCount = x.lover || 0; g.loverChance = x.loverp ?? 100; g.loverChances = [...(x.loverps || [])]; g.amnesiaCount = x.amnesia || 0; g.amnesiaChance = x.amnesiap ?? 100; g.amnesiaChances = [...(x.amnesiaps || [])]; g.chemicalCount = x.chemical || 0; g.chemicalChance = x.chemicalp ?? 100; g.chemicalChances = [...(x.chemicalps || [])]; g.cpuCount = x.cpuCount;
    g.timers = { ...x.timers }; g.fakeWolfWhenNoWolf = x.fake; g.turnRelay = x.turn === "metered" ? "metered" : "cf"; g.revealTransforms = x.reveal; g.revealManualRoles = !!x.revm; g.winLadderFx = x.wlf !== false; g.actionDoneBtn = x.acd === true; g.smokeHideAbility = x.smkA === true; g.smokeHideVote = x.smkV === true; g.transformCandidates = x.cand; g.transformOff = [...(x.off || [])]; g.transformWeights = { ...(x.tfw || {}) }; g.transformWeightsOld = { ...(x.tfwo || {}) }; g.transformWeightMode = x.tfmode === "old" ? "old" : "new"; g.transformMax = { ...(x.tfm || {}) }; g.addonsOn = [...(x.adn || [])]; g.cpuNames = [...(x.cpuNames || [])];
    { const a = x.asg || ONW.assign.defaults(); g.assignOn = a.on === true; g.assignRange = JSON.parse(JSON.stringify(a.range)); g.assignChance = JSON.parse(JSON.stringify(a.chance)); }   // アサイン設定（sanitize の形: { on, range, chance }）
    g.gameMode = x.mode === "ww" ? "ww" : "onw";   // ゲームモードと人狼モードの設定（sanitize の形: mode / ww{...}）
    { const w = x.ww || {}; g.wwComm = w.comm !== false; g.wwSelfBite = w.selfBite === true; g.wwNoBite = w.noBite !== false; g.wwFirstDivine = ["none", "normal", "random"].includes(w.firstDivine) ? w.firstDivine : "random"; g.wwRepeatGuard = w.repeatGuard === true; g.wwRunoff = w.runoff !== false; g.wwRunoffSpeech = w.runoffSpeech === true; g.wwDefenseStyle = w.defenseStyle === "all" ? "all" : "solo"; g.wwTieLimit = clamp(w.tieLimit, 1, 5, 2); g.wwTieAction = w.tieAction === "random" ? "random" : "none"; g.wwVoteReveal = w.voteReveal !== false; g.wwVoteStyle = ["simul", "handFree", "handOrder", "maxTournament"].includes(w.voteStyle) ? w.voteStyle : "simul"; g.wwVoteReason = w.voteReason === true; }
    { const ms = x.modeSaved && typeof x.modeSaved === "object" ? x.modeSaved : {};   // モード別の人数・タイマー保存。読み込む側に無いモード分は、今の端末に残っている保存値を消さない（ルールコード読み込み時など）
      g.modeSaved = { onw: ms.onw ? cloneSlot(ms.onw) : numsOf(x.villageSize, x.graveCount, x.cpuCount, x.timers), ww: ms.ww ? cloneSlot(ms.ww) : (g.modeSaved && g.modeSaved.ww ? cloneSlot(g.modeSaved.ww) : null) }; }
  };

  /** モードを切り替える前に、今のモードの人数設定・タイマー設定をそのモードの保存スロットへしまっておく */
  S.stashMode = function (g) {
    if (!g.modeSaved || typeof g.modeSaved !== "object") g.modeSaved = { onw: null, ww: null };
    g.modeSaved[g.gameMode === "ww" ? "ww" : "onw"] = numsOf(g.villageSize, g.graveCount, g.cpuCount, g.timers);
  };
  /** g.gameMode のモードで最後に使った人数設定・タイマー設定を復元する。そのモードの保存がまだ無い場合は、現在の値をコピーして始める（人数がそのモードの範囲外なら既定値に寄せる） */
  S.restoreMode = function (g) {
    const mode = g.gameMode === "ww" ? "ww" : "onw";
    if (!g.modeSaved || typeof g.modeSaved !== "object") g.modeSaved = { onw: null, ww: null };
    let s = g.modeSaved[mode];
    if (!s) {
      s = numsOf(g.villageSize, g.graveCount, g.cpuCount, g.timers);
      if (mode === "ww" && (s.villageSize < 5 || s.villageSize > 15)) s.villageSize = 9;
      if (mode === "onw" && (s.villageSize < 3 || s.villageSize > 10)) s.villageSize = 4;
      g.modeSaved[mode] = s;
    }
    g.villageSize = s.villageSize; g.graveCount = s.graveCount; g.cpuCount = s.cpuCount; g.timers = { ...s.timers };
  };

  // ---- ルールコード（共有用の文字列）----
  const b64 = { enc: (s) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""), dec: (s) => atob(s.replace(/-/g, "+").replace(/_/g, "/")) };
  const chk = (s) => { let n = 0; for (const c of s) n = (n * 31 + c.charCodeAt(0)) % 1296; return n.toString(36).toUpperCase().padStart(2, "0"); };
  S.encode = function (rules) {
    const r = S.sanitize(rules), t = r.timers;
    const body = b64.enc(JSON.stringify([ROLES.map((k) => r.roleCounts[k]), r.graveCount, r.cpuCount, r.fake ? 1 : 0, [t.night, t.morning, t.day, t.vote, t.deal, t.settle], r.reveal ? 1 : 0, r.cand ? 1 : 0, r.off, r.seerGrave, r.villageSize, r.drunk, r.drunkp, r.lover, r.loverp, r.mayorVote, r.madMayorVote, r.revm ? 1 : 0, r.fakeSeerGrave, r.madSeerGrave, [r.asg.on ? 1 : 0, [...r.asg.range.village, ...r.asg.range.wolf, ...r.asg.range.third], r.asg.chance], [r.smkA ? 1 : 0, r.smkV ? 1 : 0], [r.drunkps || [], r.loverps || []], r.adn || [], [r.amnesia || 0, r.amnesiap ?? 100, r.amnesiaps || []], [r.chemical || 0, r.chemicalp ?? 100, r.chemicalps || []], r.tfw || {}, r.acd ? 1 : 0, r.tfm || {}, 3, r.tfmode === "old" ? "old" : "new", r.tfwo || {}]));   // 最後 = 行動完了ボタン（古いコードには無い＝OFF。2026-12-18）   // 末尾 = [アサイン設定, 煙幕の狂人の詳細設定（能力対象名隠し・投票対象名隠し）]（どちらも古いコードには無い＝OFF）。さらにその後ろ = [酔っ払いの枠ごとの確率, 恋人の組ごとの確率]（古いコードには無い＝空。1つだけの確率 drunkp/loverp が使われる）。その後ろ = ONにしたアドオンIDの一覧（古いコードには無い＝全アドオンOFF）。最後 = [記憶喪失の人数, 確率, 枠ごとの確率]（古いコードには無い＝0人）
    return `ONW166-${body}-${chk(body)}`;
  };
  /** 正しいコードならルールを返す。壊れていれば null（旧形式 ONW1 も読める） */
  S.decode = function (code) {
    try {
      const m = /^(ONW(?:166|165|164|163|162|161|160|159|158|157|156|155|154|153|152|151|150|149|148|147|146|145|144|143|142|141|140|139|138|137|136|135|134|133|132|131|130|129|128|127|126|125|124|123|122|121|120|119|118|117|116|115|114|113|112|111|110|109|10[0-9]|9[0123456789]|8[0123456789]|7[0123456789]|6[0123456789]|5[0123456789]|4[0123456789]|3[0123456789]|2[0123456789]|1[0123456789]|[123456789]))-([A-Za-z0-9_-]+)-([0-9A-Z]{2})$/.exec(String(code || "").replace(/\s+/g, ""));
      if (!m || chk(m[2]) !== m[3]) return null;
      const v2 = m[1] !== "ONW1", names = m[1] === "ONW166" ? ROLES : m[1] === "ONW165" ? ROLES_V165 : m[1] === "ONW164" ? ROLES_V164 : m[1] === "ONW163" ? ROLES_V163 : m[1] === "ONW162" ? ROLES_V162 : m[1] === "ONW161" ? ROLES_V161 : m[1] === "ONW160" ? ROLES_V160 : m[1] === "ONW159" ? ROLES_V159 : m[1] === "ONW158" ? ROLES_V158 : m[1] === "ONW157" ? ROLES_V157 : m[1] === "ONW156" ? ROLES_V156 : m[1] === "ONW155" ? ROLES_V155 : m[1] === "ONW154" ? ROLES_V154 : m[1] === "ONW153" ? ROLES_V153 : m[1] === "ONW152" ? ROLES_V152 : m[1] === "ONW151" ? ROLES_V151 : m[1] === "ONW150" ? ROLES_V150 : m[1] === "ONW149" ? ROLES_V149 : m[1] === "ONW148" ? ROLES_V148 : m[1] === "ONW147" ? ROLES_V147 : m[1] === "ONW146" ? ROLES_V146 : m[1] === "ONW145" ? ROLES_V145 : m[1] === "ONW144" ? ROLES_V144 : m[1] === "ONW143" ? ROLES_V143 : m[1] === "ONW142" ? ROLES_V142 : m[1] === "ONW141" ? ROLES_V141 : m[1] === "ONW140" ? ROLES_V140 : m[1] === "ONW139" ? ROLES_V139 : m[1] === "ONW138" ? ROLES_V138 : m[1] === "ONW137" ? ROLES_V137 : m[1] === "ONW136" ? ROLES_V136 : m[1] === "ONW135" ? ROLES_V135 : m[1] === "ONW134" ? ROLES_V134 : m[1] === "ONW133" ? ROLES_V133 : m[1] === "ONW132" ? ROLES_V132 : m[1] === "ONW131" ? ROLES_V131 : m[1] === "ONW130" ? ROLES_V130 : m[1] === "ONW129" ? ROLES_V129 : m[1] === "ONW128" ? ROLES_V128 : m[1] === "ONW127" ? ROLES_V127 : m[1] === "ONW126" ? ROLES_V126 : m[1] === "ONW125" ? ROLES_V125 : m[1] === "ONW124" ? ROLES_V124 : m[1] === "ONW123" ? ROLES_V123 : m[1] === "ONW122" ? ROLES_V122 : m[1] === "ONW121" ? ROLES_V121 : m[1] === "ONW120" ? ROLES_V120 : m[1] === "ONW119" ? ROLES_V119 : m[1] === "ONW118" ? ROLES_V118 : m[1] === "ONW117" ? ROLES_V117 : m[1] === "ONW116" ? ROLES_V116 : m[1] === "ONW115" ? ROLES_V115 : m[1] === "ONW114" ? ROLES_V114 : m[1] === "ONW113" ? ROLES_V113 : m[1] === "ONW112" ? ROLES_V112 : m[1] === "ONW111" ? ROLES_V111 : m[1] === "ONW110" ? ROLES_V110 : m[1] === "ONW109" ? ROLES_V109 : m[1] === "ONW108" ? ROLES_V108 : m[1] === "ONW107" ? ROLES_V107 : m[1] === "ONW106" ? ROLES_V106 : m[1] === "ONW105" ? ROLES_V105 : m[1] === "ONW104" ? ROLES_V104 : m[1] === "ONW103" ? ROLES_V103 : m[1] === "ONW102" ? ROLES_V102 : m[1] === "ONW101" ? ROLES_V101 : m[1] === "ONW100" ? ROLES_V100 : m[1] === "ONW99" ? ROLES_V99 : m[1] === "ONW98" ? ROLES_V98 : m[1] === "ONW97" ? ROLES_V97 : m[1] === "ONW96" ? ROLES_V96 : m[1] === "ONW95" ? ROLES_V95 : m[1] === "ONW94" ? ROLES_V94 : m[1] === "ONW93" ? ROLES_V93 : m[1] === "ONW92" ? ROLES_V92 : m[1] === "ONW91" ? ROLES_V91 : m[1] === "ONW90" ? ROLES_V90 : m[1] === "ONW89" ? ROLES_V89 : m[1] === "ONW88" ? ROLES_V88 : m[1] === "ONW87" ? ROLES_V87 : m[1] === "ONW86" ? ROLES_V86 : m[1] === "ONW85" ? ROLES_V85 : m[1] === "ONW84" ? ROLES_V84 : m[1] === "ONW83" ? ROLES_V83 : m[1] === "ONW82" ? ROLES_V82 : m[1] === "ONW81" ? ROLES_V81 : m[1] === "ONW80" ? ROLES_V80 : m[1] === "ONW79" ? ROLES_V79 : m[1] === "ONW78" ? ROLES_V78 : m[1] === "ONW77" ? ROLES_V77 : m[1] === "ONW76" ? ROLES_V76 : m[1] === "ONW75" ? ROLES_V75 : m[1] === "ONW74" ? ROLES_V74 : m[1] === "ONW73" ? ROLES_V73 : m[1] === "ONW72" ? ROLES_V72 : m[1] === "ONW71" ? ROLES_V71 : m[1] === "ONW70" ? ROLES_V70 : m[1] === "ONW69" ? ROLES_V69 : m[1] === "ONW68" ? ROLES_V68 : m[1] === "ONW67" ? ROLES_V67 : m[1] === "ONW66" ? ROLES_V66 : m[1] === "ONW65" ? ROLES_V65 : m[1] === "ONW64" ? ROLES_V64 : m[1] === "ONW63" ? ROLES_V63 : m[1] === "ONW62" ? ROLES_V62 : m[1] === "ONW61" ? ROLES_V61 : m[1] === "ONW60" ? ROLES_V60 : m[1] === "ONW59" ? ROLES_V59 : m[1] === "ONW58" ? ROLES_V58 : m[1] === "ONW57" ? ROLES_V57 : m[1] === "ONW56" ? ROLES_V56 : m[1] === "ONW55" ? ROLES_V55 : m[1] === "ONW54" ? ROLES_V54 : m[1] === "ONW53" ? ROLES_V53 : m[1] === "ONW52" ? ROLES_V52 : m[1] === "ONW51" ? ROLES_V51 : m[1] === "ONW50" ? ROLES_V50 : m[1] === "ONW49" ? ROLES_V49 : m[1] === "ONW48" ? ROLES_V48 : m[1] === "ONW47" ? ROLES_V47 : m[1] === "ONW46" ? ROLES_V46 : m[1] === "ONW45" ? ROLES_V45 : m[1] === "ONW44" ? ROLES_V44 : m[1] === "ONW43" ? ROLES_V43 : m[1] === "ONW42" ? ROLES_V42 : m[1] === "ONW41" ? ROLES_V41 : m[1] === "ONW40" ? ROLES_V40 : m[1] === "ONW39" ? ROLES_V39 : m[1] === "ONW38" ? ROLES_V38 : m[1] === "ONW37" ? ROLES_V37 : m[1] === "ONW36" ? ROLES_V36 : m[1] === "ONW35" ? ROLES_V35 : m[1] === "ONW34" ? ROLES_V34 : m[1] === "ONW33" ? ROLES_V33 : m[1] === "ONW32" ? ROLES_V32 : m[1] === "ONW31" ? ROLES_V31 : m[1] === "ONW30" ? ROLES_V30 : m[1] === "ONW29" ? ROLES_V29 : m[1] === "ONW28" ? ROLES_V28 : m[1] === "ONW27" ? ROLES_V27 : m[1] === "ONW26" ? ROLES_V26 : m[1] === "ONW25" ? ROLES_V25 : m[1] === "ONW24" ? ROLES_V24 : m[1] === "ONW23" ? ROLES_V23 : m[1] === "ONW22" ? ROLES_V22 : m[1] === "ONW21" ? ROLES_V21 : m[1] === "ONW20" ? ROLES_V20 : m[1] === "ONW19" ? ROLES_V19 : m[1] === "ONW18" ? ROLES_V18 : m[1] === "ONW17" ? ROLES_V17 : m[1] === "ONW16" ? ROLES_V16 : m[1] === "ONW15" ? ROLES_V15 : m[1] === "ONW14" ? ROLES_V14 : m[1] === "ONW13" ? ROLES_V13 : m[1] === "ONW12" ? ROLES_V12 : m[1] === "ONW11" ? ROLES_V11 : m[1] === "ONW10" ? ROLES_V10 : m[1] === "ONW9" ? ROLES_V9 : m[1] === "ONW8" ? ROLES_V8 : m[1] === "ONW7" ? ROLES_V7 : m[1] === "ONW6" ? ROLES_V6 : m[1] === "ONW5" ? ROLES_V5 : m[1] === "ONW4" ? ROLES_V4 : m[1] === "ONW3" ? ROLES_V3 : v2 ? ROLES_V2 : ROLES_V1;
      const a = JSON.parse(b64.dec(m[2]));
      if (!Array.isArray(a) || !Array.isArray(a[0]) || a[0].length !== names.length || !Array.isArray(a[4])) return null;
      const rc = {}; names.forEach((k, i) => { rc[k] = a[0][i]; });
      return S.sanitize({ roleCounts: rc, graveCount: a[1], cpuCount: a[2], fake: a[3] === 1, timers: { night: a[4][0], morning: a[4][1], day: a[4][2], vote: a[4][3], deal: a[4][4], settle: a[4][5] }, reveal: v2 ? a[5] === 1 : true, cand: v2 ? a[6] === 1 : true, off: v2 && Array.isArray(a[7]) ? a[7] : [], seerGrave: a[8], villageSize: a[9], drunk: a[10], drunkp: a[11], lover: a[12], loverp: a[13], mayorVote: a[14], madMayorVote: a[15], revm: a[16] === 1, fakeSeerGrave: a[17] ?? a[8], madSeerGrave: a[18] ?? a[8], asg: Array.isArray(a[19]) && Array.isArray(a[19][1]) ? { on: a[19][0] === 1, r: { village: a[19][1].slice(0, 2), wolf: a[19][1].slice(2, 4), third: a[19][1].slice(4, 6) }, ch: a[19][2] } : undefined, smkA: Array.isArray(a[20]) && a[20][0] === 1, smkV: Array.isArray(a[20]) && a[20][1] === 1, drunkps: Array.isArray(a[21]) ? a[21][0] : undefined, loverps: Array.isArray(a[21]) ? a[21][1] : undefined, adn: Array.isArray(a[22]) ? a[22] : [], amnesia: Array.isArray(a[23]) ? a[23][0] : undefined, amnesiap: Array.isArray(a[23]) ? a[23][1] : undefined, amnesiaps: Array.isArray(a[23]) ? a[23][2] : undefined, chemical: Array.isArray(a[24]) ? a[24][0] : undefined, chemicalp: Array.isArray(a[24]) ? a[24][1] : undefined, chemicalps: Array.isArray(a[24]) ? a[24][2] : undefined, tfw: a[25], acd: a[26] === 1, tfm: a[27], tfwv: a[28], tfmode: a[29], tfwo: a[30] });   // 末尾の2 = 変化率が%方式（無い旧コードは旧方式として読み替える）
    } catch (e) { return null; }
  };

  S.save = (g) => store.set(KEY, S.snapshot(g));
  S.load = () => S.sanitize(store.get(KEY));

  S.listPresets = function () {
    const a = store.get(PKEY);
    return (Array.isArray(a) ? a : []).map((p) => ({ name: String((p && p.name) || "").slice(0, 20), rules: S.sanitize(p && p.rules) })).filter((p) => p.name && p.rules);
  };
  S.addPreset = function (name, g) {
    const list = S.listPresets().filter((p) => p.name !== name);          // 同名は上書き
    list.push({ name, rules: S.snapshot(g) });
    return store.set(PKEY, list.slice(-20));
  };
  /** 保存済みルールを、今のルールで上書きする（名前はそのまま） */
  S.updatePreset = function (i, g) {
    const list = S.listPresets();
    if (!list[i]) return false;
    list[i].rules = S.snapshot(g);
    return store.set(PKEY, list);
  };
  /** 保存済みルールの名前を変える（同じ名前が他にあれば false） */
  S.renamePreset = function (i, name) {
    const list = S.listPresets();
    name = String(name || "").trim().slice(0, 20);
    if (!list[i] || !name) return false;
    if (list.some((p, j) => j !== i && p.name === name)) return false;
    list[i].name = name;
    return store.set(PKEY, list);
  };
  S.removePreset = function (i) {
    const list = S.listPresets();
    list.splice(i, 1);
    return store.set(PKEY, list);
  };

  ONW.settings = S;
})(window.ONW);
