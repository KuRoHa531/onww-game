/**
 * matchlog.js — デバッグできるホストだけに「試合ログ出力」ボタンを出す試合全体のコードログ。
 * デバッグモードでなくても、デバッグできるホストなら記録し、リザルト画面（廃村のリザルトを含む）からテキストファイルを保存できる。
 * 記録するのは試合全体の操作・送信・状態・例外で、デバッグできない人の画面では記録も表示もしない。
 */
window.ONW = window.ONW || {};
(function (ONW) {
  const ml = {};
  const MAX_EVENTS = 6000;
  const SKIP_SEND = new Set(["tick", "snap", "succ", "hb"]);
  const isSecretKey = (k) => {
    const n = String(k).replace(/[^a-z0-9]/gi, "").toLowerCase();
    return ["uid", "email", "password", "passwd", "token", "secret", "session", "cookie", "apikey", "accesskey", "privatekey", "mykey", "hostkey", "seatkey", "roomkey"].some((x) => n === x || n.endsWith(x));
  };
  let session = null;
  let consoleHooked = false;

  const nowIso = () => new Date().toISOString();
  const pad = (n) => String(n).padStart(2, "0");
  const localStamp = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const game = () => ONW.game || null;
  const isHost = () => !!(ONW.net && ONW.net.isHost);
  const debugCapable = () => !!(ONW.debug && ONW.debug.allowed && ONW.debug.allowed());
  const canUse = (g) => !!(g && isHost() && (g.debugOn || debugCapable()));
  const roleName = (r) => {
    if (!r) return null;
    try { return ONW.roles && ONW.roles.getInfo(r) ? ONW.roles.getInfo(r).name : r; } catch (e) { return r; }
  };
  const playerName = (g, id) => {
    const p = g && Array.isArray(g.players) ? g.players.find((q) => q.id === id) : null;
    return p ? p.name : id;
  };

  function clean(value, depth, seen) {
    depth = depth || 0;
    seen = seen || new WeakSet();
    if (value == null || typeof value === "boolean" || typeof value === "number") return value;
    if (typeof value === "string") return value.length > 4000 ? value.slice(0, 4000) + "…[省略]" : value;
    if (typeof value === "bigint") return String(value);
    if (typeof value !== "object") return undefined;
    if (value instanceof Error) return { name: value.name, message: value.message, stack: value.stack || null };
    if (typeof Node !== "undefined" && value instanceof Node) return "[DOM]";
    if (seen.has(value)) return "[循環参照]";
    if (depth >= 9) return "[深すぎるため省略]";
    seen.add(value);
    let out;
    if (Array.isArray(value)) {
      out = value.slice(0, 500).map((v) => clean(v, depth + 1, seen));
      if (value.length > 500) out.push(`…[残り${value.length - 500}件省略]`);
    } else {
      out = {};
      Object.keys(value).slice(0, 500).forEach((k) => {
        if (isSecretKey(k)) { out[k] = "[伏せ字]"; return; }
        const v = clean(value[k], depth + 1, seen);
        if (v !== undefined) out[k] = v;
      });
      const keys = Object.keys(value);
      if (keys.length > 500) out.__omittedKeys = keys.length - 500;
    }
    seen.delete(value);
    return out;
  }

  function digest(g) {
    if (!g) return null;
    const roles = {};
    (g.players || []).forEach((p) => {
      roles[p.name] = {
        initial: roleName((g.initialRoles || {})[p.id]),
        current: roleName((g.currentRoles || {})[p.id]),
        initialId: (g.initialRoles || {})[p.id] || null,
        currentId: (g.currentRoles || {})[p.id] || null,
      };
    });
    return clean({
      phase: g.phase,
      remain: g.remain,
      settling: !!g.settling,
      abandoned: !!g.abandoned,
      roles,
      center: (g.center || []).map((r) => ({ id: r, name: roleName(r) })),
      center0: (g.center0 || []).map((r) => ({ id: r, name: roleName(r) })),
      dead: (g.deadIds || []).map((id) => playerName(g, id)),
      deadKind: g.deadKind || {},
      votes: g.votes || {},
      nightSels: g.nightSels || {},
      coBoard: g.coBoard || {},
      winTitle: g.winTitle || null,
      winnerIds: g.winnerIds || [],
    });
  }

  function stateSnapshot(g) {
    if (!g) return null;
    const skip = new Set(["tickId", "tickCb", "pumpId", "dayStartId", "dayBegin", "allDeadSkip", "cpuQueue"]);
    const out = {};
    Object.keys(g).forEach((k) => {
      if (skip.has(k) || typeof g[k] === "function") return;
      if (isSecretKey(k)) { out[k] = "[伏せ字]"; return; }
      const v = clean(g[k]);
      if (v !== undefined) out[k] = v;
    });
    return out;
  }

  function settingsSummary(g) {
    if (!g) return null;
    return clean({
      debugOn: !!g.debugOn,
      gameMode: g.gameMode || "onw",
      villageSize: g.villageSize,
      cpuCount: g.cpuCount,
      graveCount: g.graveCount,
      roleCounts: g.roleCounts || {},
      selectedRoles: g.selectedRoles || [],
      missingRoles: g.missingRoles || [],
      timers: g.timers || {},
      addonsOn: g.addonsOn || [],
      drunkCount: g.drunkCount || 0,
      loverCount: g.loverCount || 0,
      amnesiaCount: g.amnesiaCount || 0,
      chemicalCount: g.chemicalCount || 0,
      assignOn: !!g.assignOn,
      transformCandidates: g.transformCandidates !== false,
      transformOff: g.transformOff || [],
      transformWeights: g.transformWeights || {},
      transformWeightsOld: g.transformWeightsOld || {},
      transformWeightMode: g.transformWeightMode || "new",
      transformMax: g.transformMax || {},
      debugSettings: g.dbg || null,
      debugWarnings: g.dbgWarn || [],
    });
  }

  function hookConsole() {
    if (consoleHooked || typeof console === "undefined") return;
    consoleHooked = true;
    ["error", "warn"].forEach((level) => {
      const orig = console[level];
      if (typeof orig !== "function") return;
      console[level] = function () {
        try {
          if (session && session.active) {
            ml.record("console." + level, { args: Array.from(arguments).map((a) => clean(a)) });
          }
        } catch (e) {}
        return orig.apply(console, arguments);
      };
    });
    window.addEventListener("error", (ev) => {
      if (!session || !session.active) return;
      ml.record("window.error", {
        message: ev.message || null,
        filename: ev.filename || null,
        lineno: ev.lineno || null,
        colno: ev.colno || null,
        error: clean(ev.error),
      });
    });
    window.addEventListener("unhandledrejection", (ev) => {
      if (!session || !session.active) return;
      ml.record("window.unhandledrejection", { reason: clean(ev.reason) });
    });
  }

  ml.start = function (g, reason) {
    try { return ml.__start(g, reason); } catch (e) { session = null; return false; }
  };
  ml.__start = function (g, reason) {
    if (!canUse(g)) { session = null; return false; }
    hookConsole();
    session = {
      active: true,
      reason: reason || "match-start",
      startedAt: Date.now(),
      startedIso: nowIso(),
      dealStart: g.dealStart || null,
      incomplete: reason !== "match-start",
      events: [],
      dropped: 0,
      initialDigest: digest(g),
      initialState: stateSnapshot(g),
      settings: settingsSummary(g),
    };
    ml.record("matchlog.start", { reason: session.reason, incomplete: session.incomplete, digest: session.initialDigest });
    return true;
  };

  ml.ensure = function (g, reason) {
    if (!canUse(g) || !g.inGame) return false;
    if (!session || (g.dealStart && session.dealStart && g.dealStart !== session.dealStart)) {
      return ml.start(g, reason || "host-takeover");
    }
    session.active = true;
    return true;
  };

  ml.stop = function (reason) {
    if (!session) return;
    ml.record("matchlog.stop", { reason: reason || null });
    session.active = false;
  };

  ml.clear = function () { session = null; };
  ml.hasSession = function () { return !!session; };

  ml.record = function (kind, data) {
    try { ml.__record(kind, data); } catch (e) { session = null; }   // ログ記録の例外で入室・進行を止めない（記録は諦める）
  };
  ml.__record = function (kind, data) {
    if (!session || !session.active) return;
    if (session.events.length >= MAX_EVENTS && kind !== "console.error" && kind !== "window.error" && kind !== "matchlog.stop") {
      session.dropped++;
      return;
    }
    const g = game();
    session.events.push(clean({
      seq: session.events.length + 1,
      at: nowIso(),
      elapsedMs: Date.now() - session.startedAt,
      phase: g ? g.phase : null,
      kind,
      data: data || null,
    }));
  };

  ml.inbound = function (id, msg) {
    if (!session || !session.active || !msg || msg.t === "hb") return;
    const g = game();
    ml.record("host.recv", { from: id, fromName: playerName(g, id), msg });
  };

  ml.inboundDone = function (id, msg, error) {
    if (!session || !session.active || !msg || msg.t === "hb") return;
    const g = game();
    ml.record(error ? "host.recv.error" : "host.recv.done", {
      from: id,
      fromName: playerName(g, id),
      type: msg.t || null,
      kind: msg.kind || null,
      error: error ? clean(error) : null,
      digest: digest(g),
    });
  };

  ml.outbound = function (id, msg) {
    if (!session || !session.active || !msg || SKIP_SEND.has(msg.t)) return;
    const g = game();
    ml.record("host.send", { to: id, toName: playerName(g, id), msg });
  };

  ml.canIssue = function (g) {
    if (!canUse(g)) return false;
    const P = ONW.PHASE || {};
    const resultPhase = g.phase === P.ONLINE_RESULT || (g.phase === P.LOBBY && g.viewResult && g.result);
    return !!(resultPhase && (g.result || g.resultObj || session));
  };

  function versionText() {
    const footer = document.getElementById("footer-note");
    const script = document.querySelector('script[src*="js/matchlog.js"]');
    return {
      footer: footer ? footer.textContent : null,
      script: script ? script.getAttribute("src") : null,
    };
  }

  ml.build = function (g) {
    g = g || game();
    if (!ml.canIssue(g)) return null;
    if (!session) ml.start(g, "result-screen");
    const issuedAt = new Date();
    const result = g.result || g.resultObj || null;
    const payload = {
      format: "onww-debug-match-log",
      formatVersion: 1,
      issuedAt: issuedAt.toISOString(),
      scope: "whole-match",
      outputButton: "host-only-debug-capable",
      debugMode: !!g.debugOn,
      debugCapable: debugCapable(),
      capture: session ? {
        reason: session.reason,
        incomplete: session.incomplete,
        startedAt: session.startedIso,
        dealStart: session.dealStart,
        droppedEvents: session.dropped,
        eventCount: session.events.length,
      } : null,
      version: versionText(),
      environment: {
        userAgent: navigator.userAgent,
        language: navigator.language,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
        viewport: { width: window.innerWidth, height: window.innerHeight, devicePixelRatio: window.devicePixelRatio || 1 },
        urlPath: location.pathname,
      },
      settings: settingsSummary(g),
      players: (g.players || []).map((p, i) => ({
        seat: i + 1,
        id: p.id,
        name: p.name,
        isCpu: !!p.isCpu,
        status: p.status || null,
        initialRole: (g.initialRoles || {})[p.id] || null,
        initialRoleName: roleName((g.initialRoles || {})[p.id]),
        currentRole: (g.currentRoles || {})[p.id] || null,
        currentRoleName: roleName((g.currentRoles || {})[p.id]),
      })),
      spectators: clean(g.specRoster || []),
      initialDigest: session ? session.initialDigest : null,
      finalDigest: digest(g),
      result: clean(result),
      nightLogsAll: clean(g.nightLogsAll || []),
      dayLogsAll: clean(g.dayLogsAll || []),
      chatLog: clean(g.chatLog || []),
      ghostLog: clean(g.ghostLog || []),
      whisperLog: clean(g.whisperLog || []),
      deathNotes: clean(g.deathNotes || []),
      infoDay: clean(g.infoDay || {}),
      events: session ? session.events : [],
      initialMatchState: session ? session.initialState : null,
      finalMatchState: stateSnapshot(g),
    };
    const lines = [];
    lines.push("OneNightWerewolf 試合ログ");
    lines.push("================================");
    lines.push(`出力: ${issuedAt.toLocaleString("ja-JP")}`);
    lines.push(`結果: ${result ? (result.abandoned ? "廃村" : (result.title || "不明")) : "結果なし"}`);
    lines.push(`記録開始: ${payload.capture ? payload.capture.reason : "なし"}${payload.capture && payload.capture.incomplete ? "（途中から記録）" : ""}`);
    lines.push(`イベント数: ${payload.capture ? payload.capture.eventCount : 0}`);
    lines.push("");
    lines.push("このファイルは、デバッグできるホストの画面で記録した試合全体のコードログです。「試合ログ出力」ボタンはホストだけに出ます。");
    lines.push("バグ調査では、まず events の console.error / window.error / host.recv.error を確認し、");
    lines.push("その直前の host.recv と host.send、initialMatchState と finalMatchState の差分を見てください。");
    lines.push("アカウントID・メール・認証情報・ルームコードは含めていません。");
    lines.push("");
    lines.push("参加者");
    lines.push("------");
    payload.players.forEach((p) => {
      lines.push(`${p.seat}. ${p.name}${p.isCpu ? "（CPU）" : ""}: ${p.initialRoleName || "?"}（${p.initialRole || "?"}）→ ${p.currentRoleName || "?"}（${p.currentRole || "?"}）`);
    });
    lines.push("");
    lines.push("JSON");
    lines.push("----");
    lines.push(JSON.stringify(payload, null, 2));
    lines.push("");
    return {
      filename: `onw-match-log-${localStamp(issuedAt)}.txt`,
      text: lines.join("\n"),
      payload,
    };
  };

  ml.download = function () {
    const g = game();
    const built = ml.build(g);
    if (!built) return false;
    const blob = new Blob([built.text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = built.filename;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    ml.record("matchlog.download", { filename: built.filename, bytes: blob.size });
    return true;
  };

  ml.__test = {
    session: () => session,
    clean,
    digest,
  };

  ONW.matchLog = ml;
})(window.ONW);
