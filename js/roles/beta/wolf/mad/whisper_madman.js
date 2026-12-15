/**
 * 囁やく狂人（ささやくきょうじん）: 狂人系・人狼陣営・ベータ役職（作者仕様 2026-12-13）。
 * ・議論中だけ、囁やく狂人と人狼判定のプレイヤーだけに見えるメッセージを一方的に送信できる。
 *   誰が送信したかは分からない（名前なしで【囁き】として流れる）。
 * ・UIはテレパシストのように通常チャットと専用チャット（囁き）を切り替えて使う。
 *   切り替えボタンが出るのは送信できる囁やく狂人本人だけ。
 * ・見える人: 囁やく狂人・人狼判定のプレイヤーに加え、スパイ・妖狸・狼憑き・黒狐・
 *   狼夢人・黒子の狂人。テレパシストが囁やく狂人または人狼判定のプレイヤーに
 *   接続している場合も、そのテレパシストに見える。
 * ・見えない人: 忘却の人狼・白狼・一匹狼（人狼判定でも見えない）。
 * ・ハッキングやクローンで人狼系または見える役職と思い込んでいる場合も見える（作者仕様 2026-12-13）。
 *   思い込みが忘却の人狼・白狼・一匹狼の場合は見えない。
 *   ハッキングで囁やく狂人と思い込んでいる場合は送信できるが、自身にしか届かない。
 * ・記憶喪失・未覚醒の酔っ払いには見えない（酔い覚め後は見える）。
 *   見える役がケミカルの優先されてない方にある場合は見えない（作者訂正 2026-12-13）。
 *   優先されてる方が見える役なら、優先されてない方が見える役かどうかに関わらず見える。
 * ・変化候補（作者指定 2026-12-13）: 闇の化身○（groups の transform:dark_avatar）／
 *   模倣○・ペルソナ○（狂人系の構造）／シャッフラー○・ラッキーブロック○（除外登録なし）。
 * ・判断した未決点（既存のテレパシーの作りに合わせた）:
 *   送信できるのは議論中だけ（作者補足）。複数いる場合は同じ専用チャットに流れる。
 *   人狼判定は昇格した狂人・闇堕ちした魔法少女も含む（vote.wolfJudgeIds）。
 *   死亡者・未覚醒の酔っ払いには届かない。封印中・記憶喪失中は送信できない。
 *   口封じ・コーヒーの沈黙・代行者の沈黙は囁きには効かない（テレパシーと同じ）。
 *   観戦者（GM）には全部届く。CPUは囁きで発言しない。
 *   ハッキングで囁やく狂人と思い込んでいる人の送信は自身にだけ届く。
 * ・実績: 作者指定が無いので追加しない。
 * 状態: g.whisperLog = [{ text, kind:"whisper", at, members:[送信時点で見える人のID] }]
 *   （送信者名は記録しない。ホスト引き継ぎキーに登録）
 */
(function (ONW) {
  const ID = "whisper_madman";
  /** 特殊に見える役職（作者指定） */
  const SPECIAL = ["spy", "yokai_tanuki", "wolf_marked", "black_fox", "wolf_dreamer", "black_wolf_madman"];
  /** 人狼判定でも見えない役職（作者指定） */
  const EXCLUDED = ["forgetful_wolf", "white_wolf", "lone_wolf"];

  const cardsOf = (g, id) => (ONW.chemical ? ONW.chemical.rolesOf(g, id, false) : [(g.currentRoles || {})[id]]);
  const effsOf = (g, id) => (ONW.chemical ? ONW.chemical.effRoles(g, id) : [(ONW.mimic ? ONW.mimic.eff(g, id) : (g.currentRoles || {})[id])]);
  const hasEff = (g, id, r) => effsOf(g, id).includes(r);
  /** 優先カードの実効役職だけ（見える判定用。ケミカルで優先されてない方の見える役では見えない） */
  const priEff = (g, id) => effsOf(g, id)[0];
  const isDead = (g, id) => (g.deadIds || []).includes(id) || (g.eliminated || []).includes(id);
  const sealed = (g, id) => !!(ONW.seal && ONW.seal.is(g, id));

  /** 囁やく狂人の保持者（実効役職。模倣先・クローンの思い込み・ケミカルのどちらか） */
  const holders = (g) => (g.players || []).filter((p) => hasEff(g, p.id, ID)).map((p) => p.id);
  /** ハッキングで囁やく狂人と思い込んでいるか（ケミカルは両スロット分） */
  function hackBelievesWhisper(g, id) {
    let hit = (g.hackRole || {})[id] === ID;
    if (!hit && ONW.chemical && ONW.chemical.is(g, id)) {
      ONW.chemical.withSlot(g, id, "sub", () => { hit = (g.hackRole || {})[id] === ID; });
    }
    return hit;
  }
  /** いま送信できるか（議論中かどうかは呼び出し側で見る） */
  function canSend(g, id) {
    if (!g || !id || isDead(g, id)) return false;
    if (ONW.hiddenDrunk(g, id) || sealed(g, id)) return false;   // 記憶喪失・未覚醒の酔っ払いは送信できない
    if (hackBelievesWhisper(g, id)) return true;   // 思い込み送信（自身にだけ届く）
    if (!hasEff(g, id, ID)) return false;
    if ((g.hackRole || {})[id]) return false;   // 被ハッキング中は本物の送信ができない
    return true;
  }
  /** 送信先（ハッキング思い込みの送信は自身だけ） */
  function recipients(g, id) {
    return hackBelievesWhisper(g, id) ? [id] : viewers(g);
  }
  /** 思い込んでいる役職（ハッキング思い込み・クローンの思い込み。ケミカルは両スロット分） */
  function beliefRoles(g, id) {
    const out = [];
    const push = (r) => { if (r && !out.includes(r)) out.push(r); };
    const one = () => {
      push((g.hackRole || {})[id]);
      if (ONW.hack && ONW.hack.actOf) push(ONW.hack.actOf(g, id));   // 模倣/クローン/エージェント思い込みの操作役職
      if (g.currentRoles && g.currentRoles[id] === "clone" && ONW.clone) push(ONW.clone.thoughtOf(g, id));
    };
    one();   // 思い込みも優先カード分だけ（優先されてない方では見えない）
    return out;
  }
  /** 思い込みで見えるか（人狼系または見える役職と思い込んでいる。忘却・白狼・一匹狼の思い込みは見えない） */
  const beliefSees = (g, id) => beliefRoles(g, id).some((r) =>
    !EXCLUDED.includes(r) && (r === ID || SPECIAL.includes(r) || (ONW.WOLF_KIND || []).includes(r)));
  /** いま囁きが見える人のID一覧（生存者・未覚醒の酔っ払いを除く） */
  function viewers(g) {
    const wolfJudge = ONW.vote && ONW.vote.wolfJudgeIds ? ONW.vote.wolfJudgeIds(g) : [];
    const holderIds = holders(g);
    const out = new Set();
    (g.players || []).forEach((p) => {
      if (isDead(g, p.id) || ONW.hiddenDrunk(g, p.id)) return;
      if (priEff(g, p.id) === ID) { out.add(p.id); return; }
      if (SPECIAL.includes(priEff(g, p.id))) { out.add(p.id); return; }
      if (wolfJudge.includes(p.id) && (ONW.WOLF_KIND || []).includes(priEff(g, p.id)) && !EXCLUDED.includes(priEff(g, p.id))) { out.add(p.id); return; }
      if (wolfJudge.includes(p.id) && !EXCLUDED.includes((g.currentRoles || {})[p.id]) && !(ONW.WOLF_KIND || []).includes(priEff(g, p.id))) { out.add(p.id); return; }   // 昇格した狂人・闇堕ち魔法少女（優先カード基準）
      if (beliefSees(g, p.id)) out.add(p.id);   // ハッキング・クローンの思い込みでも見える
    });
    // テレパシストが囁やく狂人または人狼判定のプレイヤーに接続している場合も見える
    if (ONW.telepathist && ONW.telepathist.picks) {
      const targets = new Set([...holderIds, ...wolfJudge]);
      ONW.telepathist.picks(g).forEach(([h, t]) => {
        if (!targets.has(t) || isDead(g, h) || ONW.hiddenDrunk(g, h)) return;
        if (sealed(g, h)) return;   // 封印されたテレパシストの辺は切れる（テレパシーと同じ）
        out.add(h);
      });
    }
    return [...out];
  }
  /** 送信可否を全員へ送り直す（昼に役職が動いた・酔いが覚めたとき） */
  function refresh(c) {
    const g = c.g;
    if (g.phase !== c.PH.ONLINE_DAY) return;
    (g.players || []).forEach((p) => { if (!p.isCpu) c.send(p.id, { t: "whisperset", can: canSend(g, p.id) }); });
  }

  ONW.whisperMadman = { ID, SPECIAL, EXCLUDED, holders, canSend, viewers, recipients, hackBelievesWhisper };

  ONW.defineRole(ID, {
    coResult: { kind: "whisper_madman", form: "fixed", fixedLabel: "囁きました",
      pickFixed: () => ["人狼判定のプレイヤーに囁きました。", { kind: "whisper_madman" }, null, "disclose", "囁いた"] },

    info: { deck: 193, name: "囁やく狂人", team: ONW.TEAM.WOLF, wakeOrder: null, sort: 76,
      desc: "人狼判定のプレイヤーだけに\n見えるメッセージを一方的に送信できます。\n誰が送信したかは分かりません。\nスパイ、妖狸、狼憑き、黒狐、狼夢人にも見えます。\n黒子の狂人と囁やく狂人は\n昇格しているかに関わらず見えます。\nケミカルの場合、優先されてる役職が\n見える役の時のみ見えます。\n忘却の人狼、白狼、一匹狼には見えません。" },
    groups: { mad: 3.01, "transform:dark_avatar": 39 },   // 狂人系（人狼判定には数えない）・闇の化身の変化先
    uiNight: {
      idle(X) {
        if (X.logs) return null;
        return `<p class="night-step__hint">あなたに夜の行動はありません。<br>議論中に、囁きチャットで人狼判定のプレイヤーへ一方的にメッセージを送れます。</p>`;
      },
    },
    /** 待機時間の知らせ: 送信できる本人にだけ、議論中の切り替えボタンを出すための印を送る */
    settleMsg: { order: 33, run(c, p) {
      if (!p || !p.id || p.isCpu) return {};
      return { whisperCan: canSend(c.g, p.id) };
    } },
    /** 昼に役職が動いた・酔いが覚めた: 送信可否を送り直す */
    dayCheck(c) { refresh(c); },
    daySober(c) { refresh(c); },
  });
})(window.ONW = window.ONW || {});
