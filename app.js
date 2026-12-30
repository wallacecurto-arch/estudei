/* Motor: tokenização, localização de trechos, correção, validação, repetição espaçada e fila da sessão. */
(function (root) {
  "use strict";

  const CLS = ["su", "vb", "cp", "pr", "aj", "nm", "ag", "ap", "or", "cj", "ms"];
  const TRILHA = ["classe", "que", "se", "como", "locucao", "sujeito", "predicado", "transitividade", "predicativo", "adjuntos", "cn", "aposto", "voz", "coordenacao", "substantivas", "adjetivas", "adverbiais"];
  const INT = [1, 2, 4, 7, 14, 30];

  const norm = (s) => s.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

  function tokenize(f) {
    const out = [];
    const re = /\S+/g;
    let m;
    while ((m = re.exec(f))) out.push({ t: m[0], n: norm(m[0]), i: m.index });
    return out;
  }

  function findSpan(f, span, from) {
    const tk = tokenize(f);
    const sp = tokenize(String(span)).map((x) => x.n);
    if (!sp.length) return null;
    for (let i = from || 0; i + sp.length <= tk.length; i++) {
      let ok = true;
      for (let j = 0; j < sp.length; j++) if (tk[i + j].n !== sp[j]) { ok = false; break; }
      if (ok) return [i, i + sp.length - 1];
    }
    return null;
  }

  function spanSet(f, spans) {
    const set = new Set();
    for (const s of spans) {
      const r = findSpan(f, s, 0);
      if (!r) return null;
      for (let i = r[0]; i <= r[1]; i++) set.add(i);
    }
    return set;
  }

  const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

  function gradeTap(f, st, sel) {
    const exp = spanSet(f, st.r);
    if (exp && sameSet(exp, sel)) return { ok: true, exp: exp };
    let hint = null;
    for (const alt of st.alt || []) {
      const s = spanSet(f, alt.r);
      if (s && sameSet(s, sel)) { hint = alt.h; break; }
    }
    return { ok: false, exp: exp, hint: hint };
  }

  function layout(f, a) {
    const tk = tokenize(f);
    const used = new Array(tk.length).fill(false);
    const segs = [];
    const errors = [];
    let ptr = 0;
    for (const row of a || []) {
      const span = row[0], label = row[1], cls = row[2];
      const r = findSpan(f, span, ptr) || findSpan(f, span, 0);
      if (!r) { errors.push("trecho não encontrado: " + span); continue; }
      let clash = false;
      for (let i = r[0]; i <= r[1]; i++) if (used[i]) clash = true;
      if (clash) { errors.push("sobreposição: " + span); continue; }
      for (let i = r[0]; i <= r[1]; i++) used[i] = true;
      segs.push({ from: r[0], to: r[1], label: label, cls: cls });
      ptr = r[1] + 1;
    }
    segs.sort((x, y) => x.from - y.from);
    return { tk: tk, segs: segs, errors: errors };
  }

  function validateItem(it, B, opts) {
    const er = [];
    const o = opts || {};
    const mods = new Set(B.mods.map((m) => m.id));
    const cons = new Set(B.concepts.map((c) => c.id));
    if (!it || typeof it.id !== "string" || !/^[A-Za-z0-9_-]+$/.test(it.id)) er.push("id inválido");
    if (!it || typeof it.f !== "string" || it.f.trim().length < 8 || it.f.length > 260) { er.push("frase inválida"); return er; }
    if (!(mods.has(it.m) || (o.ai && it.m === "ia"))) er.push("módulo inválido");
    if (!cons.has(it.c)) er.push("conceito inválido: " + it.c);
    if (!Array.isArray(it.s) || !it.s.length || it.s.length > 4) { er.push("passos inválidos"); return er; }
    it.s.forEach((st, k) => {
      const p = "passo " + (k + 1) + ": ";
      if (typeof st.q !== "string" || !st.q) er.push(p + "pergunta");
      if (typeof st.e !== "string" || st.e.length < 10) er.push(p + "explicação");
      if (st.g && !cons.has(st.g)) er.push(p + "tag inválida");
      if (st.t === "tap") {
        if (!Array.isArray(st.r) || !st.r.length || !spanSet(it.f, st.r)) er.push(p + "trecho da resposta não encontrado");
        (st.alt || []).forEach((al) => { if (!spanSet(it.f, al.r || []) || typeof al.h !== "string") er.push(p + "alt inválida"); });
      } else if (st.t === "mc") {
        if (!Array.isArray(st.o) || st.o.length !== 4 || st.o.some((x) => typeof x !== "string" || !x || x.length > 90)) er.push(p + "4 alternativas");
        else if (new Set(st.o.map((x) => x.trim().toLowerCase())).size !== 4) er.push(p + "alternativas repetidas");
        if (!Number.isInteger(st.k) || st.k < 0 || st.k > 3) er.push(p + "gabarito");
        if (st.p) {
          Object.keys(st.p).forEach((key) => {
            const n = Number(key);
            if (!Number.isInteger(n) || n < 0 || n > 3 || n === st.k || typeof st.p[key] !== "string") er.push(p + "feedback inválido (" + key + ")");
          });
          if (Number.isInteger(st.k) && !o.ai) for (let n = 0; n < 4; n++) if (n !== st.k && !st.p[n]) er.push(p + "falta feedback da alternativa " + n);
        } else if (!o.ai) er.push(p + "sem feedback das erradas");
        if (st.x && !spanSet(it.f, st.x)) er.push(p + "destaque não encontrado");
      } else er.push(p + "tipo");
    });
    if (!Array.isArray(it.a) || !it.a.length) er.push("sem análise");
    else {
      it.a.forEach((row) => {
        if (!Array.isArray(row) || row.length < 3 || typeof row[1] !== "string" || !CLS.includes(row[2])) er.push("análise: linha inválida");
      });
      if (!er.length) layout(it.f, it.a).errors.forEach((e) => er.push("análise: " + e));
    }
    return er;
  }

  /* Item vindo da IA: formato simples (1 passo de múltipla escolha). */
  function fromAI(raw, id, B) {
    try {
      if (!raw || typeof raw !== "object") return null;
      const p = {};
      if (raw.p && typeof raw.p === "object") for (const k of Object.keys(raw.p)) p[k] = String(raw.p[k]).slice(0, 300);
      const it = {
        id: id, m: "ia", c: String(raw.c), f: String(raw.f).trim(), ai: true,
        s: [{ t: "mc", q: String(raw.q), o: (raw.o || []).map((x) => String(x).trim()), k: raw.k, e: String(raw.e), p: p, x: raw.x && raw.x.length ? raw.x.map(String) : undefined }],
        a: (raw.a || []).map((r) => [String(r[0]), String(r[1]).slice(0, 60), String(r[2])]),
        n: raw.n ? [String(raw.n).slice(0, 200)] : []
      };
      if (!it.s[0].x) delete it.s[0].x;
      return validateItem(it, B, { ai: true }).length ? null : it;
    } catch (e) { return null; }
  }

  function addDays(ds, n) {
    const d = new Date(ds + "T12:00:00");
    d.setDate(d.getDate() + n);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function review(rec, ok, today) {
    const r = rec ? Object.assign({}, rec) : { b: -1, t: 0, e: 0 };
    if (ok) r.b = Math.min((r.b < 0 ? 0 : r.b) + 1, 5);
    else { r.b = 0; r.e = (r.e || 0) + 1; }
    r.t = (r.t || 0) + 1;
    r.d = addDays(today, INT[r.b]);
    r.l = today;
    return r;
  }

  const accOf = (s) => (s && s.n ? s.ok / s.n : null);

  function pickConcept(P, today) {
    const stats = P.stats || {};
    const weak = TRILHA.filter((id) => stats[id] && stats[id].n >= 3 && accOf(stats[id]) < 0.7)
      .sort((a, b) => accOf(stats[a]) - accOf(stats[b]));
    if (weak.length) return weak[0];
    const unseen = TRILHA.find((id) => !(P.cartoes || {})[id]);
    if (unseen) return unseen;
    return TRILHA.slice().sort((a, b) => ((P.cartoes || {})[a] || "") < ((P.cartoes || {})[b] || "") ? -1 : 1)[0];
  }

  function buildQueue(P, items, o) {
    const today = o.today;
    const recs = P.items || {};
    const q = [];
    const used = new Set();
    const cid = o.focus || pickConcept(P, today);
    const reviews = o.focus || o.extra ? [] : items.filter((it) => recs[it.id] && recs[it.id].d <= today)
      .sort((a, b) => (recs[a.id].d < recs[b.id].d ? -1 : 1)).slice(0, 5);
    reviews.forEach((it) => { q.push({ k: "item", id: it.id }); used.add(it.id); });
    if (!o.extra && cid && (o.focus || (P.cartoes || {})[cid] !== today)) q.push({ k: "card", cid: cid });
    const total = o.focus ? 8 : 9;
    const need = Math.max(4, total - reviews.length);
    const tri = (c) => { const i = TRILHA.indexOf(c); return i < 0 ? 99 : i; };
    const idx = new Map(items.map((it, i) => [it.id, i]));
    const rank = (it) => (it.c === cid ? 0 : 1000) + tri(it.c) * 10 + (it.ai ? 0 : 5);
    const unseen = items.filter((it) => !recs[it.id] && !used.has(it.id))
      .sort((a, b) => rank(a) - rank(b) || idx.get(a.id) - idx.get(b.id));
    const pick = [];
    unseen.forEach((it) => { if (pick.length < need) pick.push(it); });
    if (pick.length < need) {
      const seen = items.filter((it) => recs[it.id] && !used.has(it.id) && !pick.includes(it))
        .sort((a, b) => (a.c === cid ? 0 : 1) - (b.c === cid ? 0 : 1) || recs[a.id].b - recs[b.id].b || (recs[a.id].l < recs[b.id].l ? -1 : 1));
      seen.forEach((it) => { if (pick.length < need) pick.push(it); });
    }
    pick.forEach((it) => q.push({ k: "item", id: it.id }));
    return q;
  }

  const api = { CLS: CLS, TRILHA: TRILHA, INT: INT, tokenize: tokenize, findSpan: findSpan, spanSet: spanSet, sameSet: sameSet, gradeTap: gradeTap, layout: layout, validateItem: validateItem, fromAI: fromAI, addDays: addDays, review: review, pickConcept: pickConcept, buildQueue: buildQueue, accOf: accOf };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Engine = api;
})(typeof window !== "undefined" ? window : globalThis);

;
/* Interface do treino diário de Português (25 min). */
(function () {
  "use strict";
  const B = window.BANK, E = window.Engine, DEC = window.DEC;
  const root = document.getElementById("app");
  const GOAL = 25 * 60;
  const STREAK_MIN = 10 * 60;
  const CAUSES = { regra: "Não sabia a regra", confusao: "Confundi conceitos parecidos", atencao: "Falta de atenção", chute: "Chutei" };
  const CLSNAME = { su: "sujeito", vb: "verbo", cp: "complemento", pr: "predicativo", aj: "adjunto", nm: "compl. nominal", ag: "agente", ap: "aposto/vocativo", or: "oração", cj: "conjunção", ms: "morfologia" };
  const CONC = Object.fromEntries(B.concepts.map((c) => [c.id, c]));
  const MOD = Object.fromEntries(B.mods.map((m) => [m.id, m]));

  /* ---------- utilidades ---------- */
  function h(tag, a) {
    const el = document.createElement(tag);
    if (a) for (const k in a) {
      const v = a[k];
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "on") for (const ev in v) el.addEventListener(ev, v[ev]);
      else if (k === "text") el.textContent = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (let i = 2; i < arguments.length; i++) {
      const kids = [].concat(arguments[i]);
      for (const c of kids) { if (c == null || c === false) continue; el.append(c.nodeType ? c : document.createTextNode(String(c))); }
    }
    return el;
  }
  const todayStr = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
  const fmt = (s) => { s = Math.max(0, Math.floor(s)); return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0"); };
  const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const pct = (x) => Math.round(x * 100) + "%";

  /* ---------- persistência ---------- */
  const LS = "ptfoco:v1";
  const DEF = () => ({ v: 1, stats: {}, erros: [], cartoes: {}, items: {}, days: {}, ai: [], fc: {} });
  let P = DEF();
  const Store = {
    mode: "local", ref: null, timer: null, chain: Promise.resolve(), failed: false,
    async init() {
      let local = null;
      try { const raw = localStorage.getItem(LS); if (raw) local = JSON.parse(raw); } catch (e) { /* sem storage */ }
      try {
        if (window.claude && claude.use) {
          const db = await claude.use("db");
          const user = await claude.use("user");
          if (db && user) {
            const uid = await user.id();
            this.ref = db.doc("data/users/" + uid + "/profile");
            const snap = await this.ref.get();
            const ex = typeof snap.exists === "function" ? snap.exists() : snap.exists;
            const data = ex ? JSON.parse(JSON.stringify(snap.data())) : null;
            this.mode = "db";
            if (data) P = Object.assign(DEF(), data);
            else if (local) { P = Object.assign(DEF(), local); this.touch(); }
            return;
          }
        }
      } catch (e) { this.ref = null; this.mode = "local"; }
      if (local) P = Object.assign(DEF(), local);
    },
    touch() { clearTimeout(this.timer); this.timer = setTimeout(() => this.flush(), 700); },
    flush() {
      clearTimeout(this.timer);
      const keys = Object.keys(P.days).sort();
      while (keys.length > 150) delete P.days[keys.shift()];
      P.erros = P.erros.slice(0, 60);
      const snapshot = JSON.parse(JSON.stringify(P));
      try { localStorage.setItem(LS, JSON.stringify(snapshot)); } catch (e) { /* ignora */ }
      if (this.ref) {
        this.chain = this.chain.then(() => this.ref.set(snapshot)).then(() => { this.failed = false; }).catch(() => { this.failed = true; });
      }
    },
    label() { return "Progresso salvo neste aparelho. Faça backup de vez em quando (Backup e app)."; }
  };
  document.addEventListener("visibilitychange", () => { if (document.hidden) Store.flush(); });
  window.addEventListener("pagehide", () => Store.flush());

  const day = () => { const d = todayStr(); if (!P.days[d]) P.days[d] = [0, 0, 0, 0]; return P.days[d]; }; /* [segundos, frases, passos certos, passos] */
  function streak() {
    let n = 0, d = todayStr();
    if (((P.days[d] || [0])[0]) < STREAK_MIN) d = E.addDays(d, -1);
    while (((P.days[d] || [0])[0]) >= STREAK_MIN) { n++; d = E.addDays(d, -1); }
    return n;
  }

  /* ---------- relógio ---------- */
  const Tm = { on: false, last: Date.now(), n: 0 };
  setInterval(() => {
    const now = Date.now();
    if (Tm.on && !document.hidden) {
      day()[0] += Math.min(5, (now - Tm.last) / 1000);
      if (++Tm.n % 20 === 0) Store.touch();
      paintClock();
    }
    Tm.last = now;
  }, 1000);
  function paintClock() {
    const c = document.getElementById("clk"), m = document.getElementById("mt"), g = document.getElementById("goal");
    const s = day()[0];
    if (c) c.textContent = fmt(s);
    if (m) m.style.width = Math.min(100, (s / GOAL) * 100) + "%";
    if (g) g.textContent = s >= GOAL ? "meta de hoje cumprida" : "/ 25:00";
  }

  /* ---------- IA (opcional) ---------- */
  let sampleFn = null;
  async function loadSample() { try { if (window.claude && claude.use) sampleFn = (await claude.use("sample")) || null; } catch (e) { sampleFn = null; } }
  function aiErr(e) {
    const c = e && e.code;
    if (c === "not_granted") { sampleFn = null; return "Sem permissão para usar a IA nesta página."; }
    if (c === "rate_limited") return "Muitos pedidos seguidos. Tente de novo em alguns minutos.";
    return "A IA não respondeu agora. O treino continua com o banco de frases.";
  }

  /* ---------- itens ---------- */
  const allItems = () => B.items.concat(P.ai || []);
  const getItem = (id) => allItems().find((x) => x.id === id);

  /* ---------- peças de tela ---------- */
  function show() { root.replaceChildren.apply(root, arguments); window.scrollTo(0, 0); }

  function topbar(o) {
    o = o || {};
    return h("header", { class: "top" },
      o.back ? h("button", { class: "ghost", on: { click: o.back } }, "← Início") : h("div", { class: "brand" }, "Estudo Focado"),
      o.clock ? h("div", { class: "clock", "aria-live": "off" }, h("span", { id: "clk" }, fmt(day()[0])), h("span", { id: "goal", class: "goal" }, day()[0] >= GOAL ? "meta de hoje cumprida" : "/ 25:00"), h("div", { class: "meter" }, h("i", { id: "mt" }))) : null,
      o.end ? h("button", { class: "ghost", on: { click: o.end } }, "Encerrar") : null);
  }

  function analysisEl(f, a) {
    const L = E.layout(f, a);
    const box = h("p", { class: "ana" });
    let i = 0;
    const word = (t) => h("span", { class: "plain" }, h("span", { class: "w" }, t), h("span", { class: "lb" }, "."));
    L.segs.forEach((s) => {
      for (; i < s.from; i++) box.append(word(L.tk[i].t));
      const txt = L.tk.slice(s.from, s.to + 1).map((t) => t.t).join(" ");
      box.append(h("span", { class: "seg c-" + s.cls }, h("span", { class: "w" }, txt), h("span", { class: "lb" }, s.label)));
      i = s.to + 1;
    });
    for (; i < L.tk.length; i++) box.append(word(L.tk[i].t));
    return box;
  }

  function sentEl(f, o) {
    o = o || {};
    const tk = E.tokenize(f);
    const p = h("p", { class: "sent" });
    tk.forEach((t, i) => {
      const cls = ["tok"];
      if (o.hl && o.hl.has(i)) cls.push("hl");
      if (o.state && o.state[i]) cls.push(o.state[i]);
      if (o.tap) {
        const b = h("button", { class: cls.join(" ") + (o.sel && o.sel.has(i) ? " sel" : ""), type: "button", "aria-pressed": o.sel && o.sel.has(i) ? "true" : "false", on: { click: () => o.tap(i) } }, t.t);
        p.append(b, " ");
      } else p.append(h("span", { class: cls.join(" ") }, t.t), " ");
    });
    return p;
  }

  /* ---------- início ---------- */
  function home() {
    Tm.on = false;
    Store.flush();
    const d = day(), today = todayStr();
    const due = allItems().filter((it) => P.items[it.id] && P.items[it.id].d <= today).length;
    const seen = allItems().filter((it) => P.items[it.id]).length;
    const mins = Math.floor(d[0] / 60);
    show(topbar(),
      h("main", { class: "col" },
        h("h1", null, "25 minutos por dia"),
        h("p", { class: "lead" }, "Morfologia e sintaxe: um conceito, frases novas, correção de cada erro e revisão do que você errou."),
        h("section", { class: "card today" },
          h("div", { class: "row between" }, h("strong", null, "Hoje"), h("span", { class: "muted" }, mins + " de 25 min")),
          h("div", { class: "meter big", role: "img", "aria-label": mins + " de 25 minutos" }, h("i", { style: "width:" + Math.min(100, (d[0] / GOAL) * 100) + "%" })),
          h("div", { class: "stats" },
            h("div", null, h("b", null, String(streak())), h("span", null, "dias seguidos")),
            h("div", null, h("b", null, String(due)), h("span", null, "revisões vencidas")),
            h("div", null, h("b", null, seen + "/" + allItems().length), h("span", null, "frases vistas"))),
          h("button", { class: "primary", on: { click: () => startSession({}) } }, d[0] > 60 ? "Continuar a sessão de hoje" : "Começar a sessão")),
        h("div", { class: "grid" },
          h("button", { class: "tile", on: { click: mapa } }, h("b", null, "Mapa de erros"), h("span", null, "Onde você mais erra")),
          h("button", { class: "tile", on: { click: caderno } }, h("b", null, "Caderno de erros"), h("span", null, P.erros.length + " registrados")),
          h("button", { class: "tile", on: { click: conceitos } }, h("b", null, "Conceitos"), h("span", null, B.concepts.length + " fichas de regra")),
          h("button", { class: "tile", on: { click: decoreba } }, h("b", null, "Decoreba"), h("span", null, fcDue() + " flashcards para hoje")),
          h("button", { class: "tile", on: { click: backupScreen } }, h("b", null, "Backup e app"), h("span", null, "Salvar progresso · versão " + (window.APP_VERSION || "dev"))),
          sampleFn ? h("button", { class: "tile", on: { click: genScreen } }, h("b", null, "Frases novas com IA"), h("span", null, "Foco nos conceitos fracos")) : null),
        backupNag(),
        h("p", { class: "foot" }, Store.label())));
  }

  /* ---------- backup, restauração e atualização ---------- */
  function hasProgress() { return Object.keys(P.items || {}).length + Object.keys(P.fc || {}).length > 0; }
  function backupNag() {
    const last = P.bk || 0;
    if (!hasProgress() || Date.now() - last < 7 * 864e5) return null;
    return h("button", { class: "ghost wide", on: { click: backupScreen } }, last ? "Faz mais de 7 dias do último backup. Salvar agora" : "Você ainda não fez backup. Salvar agora");
  }
  function downloadBackup() {
    Store.flush();
    const data = JSON.stringify({ app: "trilha-portugues", appVersion: window.APP_VERSION || "dev", exportedAt: new Date().toISOString(), progress: P }, null, 0);
    const name = "trilha-portugues-backup-" + todayStr() + ".json";
    const blob = new Blob([data], { type: "application/json" });
    const a = h("a", { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    P.bk = Date.now(); Store.touch();
  }
  function mergeProgress(into, from) {
    /* Une dois progressos sem perder nada: vale o registro de revisão mais recente em cada item/card. */
    const out = Object.assign(DEF(), into);
    const newer = (a, b) => (!a ? b : !b ? a : ((a.l || "") >= (b.l || "") ? a : b));
    ["items", "fc"].forEach((k) => { out[k] = Object.assign({}, into[k]); Object.keys(from[k] || {}).forEach((id) => { out[k][id] = newer(out[k][id], from[k][id]); }); });
    out.days = Object.assign({}, into.days);
    Object.keys(from.days || {}).forEach((d) => { const a = out.days[d] || [0, 0, 0, 0], b = from.days[d]; out.days[d] = a.map((v, i) => Math.max(v, b[i] || 0)); });
    out.stats = Object.assign({}, into.stats);
    Object.keys(from.stats || {}).forEach((c) => { const a = out.stats[c], b = from.stats[c]; out.stats[c] = !a || (b.n || 0) > (a.n || 0) ? b : a; });
    out.cartoes = Object.assign({}, from.cartoes, into.cartoes);
    out.erros = (into.erros || []).concat(from.erros || []).slice(0, 60);
    out.fcSel = into.fcSel || from.fcSel; out.fcN = into.fcN || from.fcN;
    return out;
  }
  async function readBackup(file, mode, msg) {
    try {
      const j = JSON.parse(await file.text());
      const pr = j && j.progress;
      if (!j || j.app !== "trilha-portugues" || !pr || typeof pr !== "object" || !pr.items || !pr.days) throw new Error("formato");
      const add = Object.assign(DEF(), pr);
      P = mode === "replace" ? add : mergeProgress(P, add);
      P.bk = Date.now(); Store.touch(); Store.flush();
      msg.className = "note ok"; msg.textContent = "Backup restaurado: " + Object.keys(P.items).length + " frases e " + Object.keys(P.fc).length + " cards com histórico.";
    } catch (e) { msg.className = "note bad"; msg.textContent = "Esse arquivo não parece um backup válido desta app."; }
  }
  function backupScreen() {
    Tm.on = false; Store.flush();
    const msg = h("p", { class: "note", role: "status" });
    const pick = (mode) => { const inp = h("input", { type: "file", accept: "application/json,.json" }); inp.addEventListener("change", () => { if (inp.files[0]) readBackup(inp.files[0], mode, msg); }); inp.click(); };
    const upd = h("p", { class: "muted" }, "Versão do app: " + (window.APP_VERSION || "dev") + " · conteúdo: " + B.items.length + " frases, " + fcAll().length + " flashcards.");
    const chk = h("button", { class: "ghost wide", on: { click: async () => {
      if (!("serviceWorker" in navigator)) { upd.textContent = "Este navegador não permite atualização automática."; return; }
      try { const reg = await navigator.serviceWorker.getRegistration(); if (!reg) { upd.textContent = "Modo offline ainda não ativado. Recarregue a página uma vez."; return; } upd.textContent = "Procurando atualização…"; await reg.update(); setTimeout(() => { if (!document.getElementById("upd")) upd.textContent = "Você já está na versão mais recente (" + (window.APP_VERSION || "dev") + ")."; }, 1500); } catch (e) { upd.textContent = "Sem internet agora. O app continua funcionando offline."; }
    } } }, "Verificar atualização");
    show(topbar({ back: home }),
      h("main", { class: "col" },
        h("h1", null, "Backup e app"),
        h("p", { class: "lead" }, "Seu progresso fica salvo só neste aparelho. Se limpar os dados do navegador ou trocar de celular, ele se perde: o backup resolve."),
        h("button", { class: "primary", on: { click: () => { downloadBackup(); msg.className = "note ok"; msg.textContent = "Backup baixado. Guarde o arquivo no Drive ou envie para você mesmo."; } } }, "Baixar backup do progresso"),
        h("button", { class: "ghost wide", on: { click: () => pick("merge") } }, "Restaurar backup (somar ao que já existe)"),
        h("button", { class: "ghost wide", on: { click: () => { if (confirm("Substituir TODO o progresso deste aparelho pelo do backup?")) pick("replace"); } } }, "Restaurar backup (substituir tudo)"),
        msg,
        h("h2", null, "Atualizações"),
        upd, chk,
        h("p", { class: "foot" }, "Instalar: no iPhone, Compartilhar > Adicionar à Tela de Início. No Android/Chrome, menu ⋮ > Instalar app. Depois de aberto uma vez com internet, funciona sem sinal.")));
  }
  function updateBanner(reg) {
    if (document.getElementById("upd")) return;
    const b = h("div", { id: "upd", class: "updbar", role: "status" }, h("span", null, "Nova versão disponível."),
      h("button", { class: "primary sm", on: { click: () => { const w = reg.waiting; if (w) w.postMessage("SKIP_WAITING"); else location.reload(); } } }, "Atualizar"));
    document.body.append(b);
  }
  function setupSW() {
    if (!("serviceWorker" in navigator) || location.protocol === "file:") return;
    navigator.serviceWorker.register("sw.js").then((reg) => {
      const watch = (r) => { if (r.waiting && navigator.serviceWorker.controller) updateBanner(r); r.addEventListener("updatefound", () => { const n = r.installing; if (n) n.addEventListener("statechange", () => { if (n.state === "installed" && navigator.serviceWorker.controller) updateBanner(r); }); }); };
      watch(reg);
      let reloaded = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => { if (reloaded) return; reloaded = true; Store.flush(); location.reload(); });
      document.addEventListener("visibilitychange", () => { if (!document.hidden) reg.update().catch(() => {}); });
    }).catch(() => {});
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* sem persist */ }
  }

  /* ---------- sessão ---------- */
  let S = null, cur = null;

  function startSession(o) {
    const q = E.buildQueue(P, allItems(), { today: todayStr(), focus: o.focus, extra: o.extra });
    S = { q: q, i: 0, items: 0, ok: 0, steps: 0, stepsOk: 0, tags: {}, errs: [], t0: day()[0] };
    Tm.on = true; Tm.last = Date.now();
    next();
  }

  function next() {
    if (!S || S.i >= S.q.length) return summary();
    const e = S.q[S.i];
    if (e.k === "card") return cardScreen(e.cid, () => { S.i++; next(); }, true);
    const it = getItem(e.id);
    if (!it) { S.i++; return next(); }
    cur = { it: it, e: e, si: 0, allOk: true, order: null, sel: new Set(), done: false };
    stepScreen();
  }

  const progress = () => h("div", { class: "prog" }, "Passo " + Math.min(S.i + 1, S.q.length) + " de " + S.q.length);

  function cardScreen(cid, onDone, inSession) {
    const c = CONC[cid];
    if (inSession) { P.cartoes[cid] = todayStr(); Store.touch(); }
    show(topbar(inSession ? { clock: true, end: summary } : { back: conceitos }),
      h("main", { class: "col" },
        inSession ? progress() : null,
        h("div", { class: "kicker" }, MOD[c.m].n),
        h("h1", null, c.t),
        h("p", { class: "rule" }, c.um),
        h("h2", null, "Como reconhecer"),
        h("ul", { class: "list" }, c.como.map((x) => h("li", null, x))),
        h("h2", null, "Exemplo resolvido"),
        h("div", { class: "card flat" }, analysisEl(c.ex.f, c.ex.a)),
        h("div", { class: "pegadinha" }, h("b", null, "Pegadinha. "), c.peg),
        h("button", { class: "primary", on: { click: onDone } }, inSession ? "Entendi, vamos praticar" : "Voltar")));
    if (inSession) paintClock();
  }

  function tagOf() { return cur.it.s[cur.si].g || cur.it.c; }

  function stepScreen() {
    const it = cur.it, st = it.s[cur.si];
    cur.done = false; cur.sel = new Set();
    const qEl = h("p", { class: "q" }, st.q);
    const area = h("div", { class: "area" });
    const fb = h("div", { class: "fb", "aria-live": "polite" });
    const sentHost = h("div");
    const head = h("div", { class: "chips" },
      h("span", { class: "chip" }, it.ai ? "IA" : MOD[it.m].n),
      h("span", { class: "chip alt" }, CONC[tagOf()].t),
      it.s.length > 1 ? h("span", { class: "chip alt" }, "Parte " + (cur.si + 1) + " de " + it.s.length) : null,
      S.q[S.i].requeue ? h("span", { class: "chip warn" }, "Segunda chance") : null);
    show(topbar({ clock: true, end: summary }),
      h("main", { class: "col" }, progress(), head, sentHost, qEl, area, fb));
    paintClock();

    if (st.t === "tap") {
      const draw = (state) => {
        sentHost.replaceChildren(sentEl(it.f, {
          sel: cur.sel, state: state,
          tap: state ? null : (i) => { cur.sel.has(i) ? cur.sel.delete(i) : cur.sel.add(i); draw(null); btn.disabled = !cur.sel.size; }
        }));
      };
      const btn = h("button", { class: "primary", disabled: true, on: { click: () => {
        const g = E.gradeTap(it.f, st, cur.sel);
        const state = {}; const tk = E.tokenize(it.f);
        tk.forEach((t, i) => {
          const sel = cur.sel.has(i), exp = g.exp && g.exp.has(i);
          if (sel && exp) state[i] = "ok"; else if (sel) state[i] = "bad"; else if (exp) state[i] = "miss";
        });
        draw(state);
        const mine = [...cur.sel].sort((a, b) => a - b).map((i) => tk[i].t).join(" ");
        const right = st.r.join(" … ");
        btn.remove();
        grade(g.ok, mine, right, st, g.hint, fb, area);
      } } }, "Confirmar seleção");
      area.append(h("p", { class: "hint" }, "Toque nas palavras que formam a resposta e confirme."), btn);
      draw(null);
    } else {
      cur.order = shuffle([0, 1, 2, 3]);
      const hl = st.x ? E.spanSet(it.f, st.x) : null;
      sentHost.append(sentEl(it.f, { hl: hl }));
      const opts = cur.order.map((idx) => h("button", { class: "opt", type: "button", on: { click: () => {
        opts.forEach((b) => { b.disabled = true; });
        const ok = idx === st.k;
        opts[cur.order.indexOf(idx)].classList.add(ok ? "ok" : "bad");
        if (!ok) opts[cur.order.indexOf(st.k)].classList.add("miss");
        grade(ok, st.o[idx], st.o[st.k], st, st.p && st.p[idx], fb, area);
      } } }, st.o[idx]));
      area.append(h("div", { class: "opts" }, opts));
    }
  }

  function grade(ok, mine, right, st, why, fb, area) {
    const tag = tagOf();
    const s = P.stats[tag] || (P.stats[tag] = { n: 0, ok: 0, recent: [] });
    s.n++; if (ok) s.ok++;
    s.recent = (s.recent || []).concat(ok ? 1 : 0).slice(-10);
    S.steps++; if (ok) S.stepsOk++;
    const d = day(); d[3]++; if (ok) d[2]++;
    S.tags[tag] = S.tags[tag] || [0, 0]; S.tags[tag][0]++; if (ok) S.tags[tag][1]++;
    let rec = null;
    if (!ok) {
      cur.allOk = false;
      rec = { id: cur.it.id, f: cur.it.f, q: st.q, mine: mine, right: right, e: st.e, tag: tag, cause: null, d: todayStr(), ts: Date.now() };
      P.erros.unshift(rec); P.erros = P.erros.slice(0, 60);
      S.errs.push(rec);
    }
    Store.touch();
    fb.replaceChildren(
      h("div", { class: "verdict " + (ok ? "ok" : "bad") }, ok ? "Certo." : "Não foi dessa vez."),
      !ok ? h("p", null, h("b", null, "Você marcou: "), mine) : null,
      !ok && why ? h("p", { class: "why" }, why) : null,
      !ok ? h("p", null, h("b", null, "Resposta correta: "), right) : null,
      h("p", { class: "exp" }, st.e));
    if (!ok) {
      const causeRow = h("div", { class: "causes" }, h("span", { class: "muted" }, "Por que errou? (opcional)"));
      Object.keys(CAUSES).forEach((k) => {
        const b = h("button", { class: "chipbtn", type: "button", "aria-pressed": "false", on: { click: () => {
          rec.cause = k; Store.touch();
          causeRow.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", "false"));
          b.setAttribute("aria-pressed", "true");
        } } }, CAUSES[k]);
        causeRow.append(b);
      });
      fb.append(causeRow);
      if (sampleFn) {
        const out = h("p", { class: "ai-out" });
        const bt = h("button", { class: "ghost wide", type: "button", on: { click: () => explain(bt, out, st, mine, right) } }, "Explicar de outro jeito");
        fb.append(bt, out);
      }
    }
    const last = cur.si >= cur.it.s.length - 1;
    fb.append(h("button", { class: "primary", on: { click: () => { if (last) finishItem(); else { cur.si++; stepScreen(); } } } }, last ? "Ver análise da frase" : "Próxima parte"));
  }

  async function explain(btn, out, st, mine, right) {
    btn.disabled = true; out.textContent = "Pensando…";
    const c = CONC[tagOf()];
    const prompt = [
      "Você é professor de Língua Portuguesa para concursos fiscais (gramática tradicional).",
      "Explique de outro jeito, em português do Brasil, em até 90 palavras, sem markdown e sem listas, por que a resposta correta está certa e onde o aluno se confundiu.",
      "Termine com um teste prático de reconhecimento que ele possa repetir na prova.",
      "Frase: " + cur.it.f,
      "Pergunta: " + st.q,
      "Resposta do aluno: " + mine,
      "Resposta correta: " + right,
      "Regra do conceito (" + c.t + "): " + c.um + " " + c.como.join(" ")
    ].join("\n");
    try {
      const r = await sampleFn(prompt);
      out.textContent = String((r && r.text) || "").trim() || "Sem resposta da IA.";
    } catch (e) { out.textContent = aiErr(e); }
    btn.disabled = false;
  }

  function finishItem() {
    const it = cur.it, e = cur.e;
    P.items[it.id] = E.review(P.items[it.id], cur.allOk, todayStr());
    S.items++; if (cur.allOk) S.ok++;
    day()[1]++;
    if (!cur.allOk && !e.requeue) S.q.push({ k: "item", id: it.id, requeue: true });
    Store.touch();
    show(topbar({ clock: true, end: summary }),
      h("main", { class: "col" }, progress(),
        h("div", { class: "kicker" }, "Análise completa"),
        h("div", { class: "card flat" }, analysisEl(it.f, it.a)),
        it.n && it.n.length ? h("ul", { class: "list" }, it.n.map((x) => h("li", null, x))) : null,
        it.ai ? h("button", { class: "ghost wide", on: { click: () => { P.ai = P.ai.filter((x) => x.id !== it.id); Store.touch(); S.i++; next(); } } }, "Esta frase tem problema: descartar") : null,
        h("button", { class: "primary", on: { click: () => { S.i++; next(); } } }, S.i + 1 >= S.q.length ? "Concluir sessão" : "Próxima frase")));
    paintClock();
  }

  /* ---------- resumo ---------- */
  function summary() {
    Tm.on = false; Store.flush();
    const s = S || { items: 0, ok: 0, steps: 0, stepsOk: 0, tags: {}, errs: [], t0: day()[0] };
    const spent = day()[0] - s.t0;
    const weakest = Object.keys(s.tags).filter((t) => s.tags[t][0] >= 1 && s.tags[t][1] < s.tags[t][0])
      .sort((a, b) => s.tags[a][1] / s.tags[a][0] - s.tags[b][1] / s.tags[b][0])[0];
    show(topbar({ back: home }),
      h("main", { class: "col" },
        h("h1", null, s.steps ? "Sessão encerrada" : "Nada praticado ainda"),
        s.steps ? h("div", { class: "card" },
          h("div", { class: "stats" },
            h("div", null, h("b", null, pct(s.stepsOk / s.steps)), h("span", null, "acertos")),
            h("div", null, h("b", null, String(s.items)), h("span", null, "frases")),
            h("div", null, h("b", null, fmt(spent)), h("span", null, "nesta sessão"))),
          h("p", { class: "muted" }, "Hoje: " + fmt(day()[0]) + (day()[0] >= GOAL ? ". Meta de 25 minutos cumprida." : " de 25:00."))) : null,
        weakest ? h("p", null, "Conceito mais frágil hoje: ", h("b", null, CONC[weakest].t), ". Ele volta nas revisões de amanhã.") : null,
        s.errs.length ? h("div", null, h("h2", null, "Erros desta sessão"), h("ul", { class: "list" }, s.errs.map((r) => h("li", null, h("span", { class: "sentmini" }, r.f), " ", h("span", { class: "muted" }, "Correto: " + r.right))))) : null,
        h("div", { class: "stack" },
          h("button", { class: "primary", on: { click: () => startSession({ extra: true }) } }, "Praticar mais frases"),
          weakest ? h("button", { class: "ghost wide", on: { click: () => startSession({ focus: weakest }) } }, "Treinar " + CONC[weakest].t) : null,
          h("button", { class: "ghost wide", on: { click: home } }, "Voltar ao início"))));
  }

  /* ---------- mapa ---------- */
  function mapa() {
    Tm.on = false;
    const rows = E.TRILHA.map((id) => ({ id: id, s: P.stats[id] })).sort((a, b) => {
      const x = a.s && a.s.n >= 1 ? E.accOf(a.s) : 2, y = b.s && b.s.n >= 1 ? E.accOf(b.s) : 2;
      return x - y;
    });
    const causes = {}; P.erros.forEach((r) => { if (r.cause) causes[r.cause] = (causes[r.cause] || 0) + 1; });
    const ctot = Object.values(causes).reduce((a, b) => a + b, 0);
    show(topbar({ back: home }),
      h("main", { class: "col" },
        h("h1", null, "Mapa de erros"),
        h("p", { class: "lead" }, "Do conceito mais fraco ao mais firme. Os quadradinhos mostram as últimas 10 respostas: cheio é acerto, vazio é erro."),
        h("div", { class: "maplist" }, rows.map((r) => {
          const n = r.s ? r.s.n : 0, acc = n ? E.accOf(r.s) : null;
          const status = !n ? "Sem dados" : n >= 5 && acc >= 0.85 ? "Firme" : acc < 0.6 ? "Fraco" : "Em progresso";
          return h("div", { class: "mrow" },
            h("div", { class: "row between" }, h("b", null, CONC[r.id].t), h("span", { class: "tag " + (status === "Fraco" ? "bad" : status === "Firme" ? "ok" : "") }, status)),
            h("div", { class: "meter big" }, h("i", { style: "width:" + (n ? Math.round(acc * 100) : 0) + "%" })),
            h("div", { class: "row between" },
              h("span", { class: "muted" }, n ? pct(acc) + " em " + n + " respostas" : "Ainda não praticado"),
              h("span", { class: "dots", "aria-hidden": "true" }, ((r.s && r.s.recent) || []).map((v) => h("i", { class: v ? "d1" : "d0" })))),
            h("div", { class: "row" },
              h("button", { class: "ghost sm", on: { click: () => cardScreen(r.id, mapa, false) } }, "Ver regra"),
              h("button", { class: "ghost sm", on: { click: () => startSession({ focus: r.id }) } }, "Treinar")));
        })),
        h("h2", null, "Por que você erra"),
        ctot ? h("div", null, Object.keys(CAUSES).map((k) => h("div", { class: "mrow" },
          h("div", { class: "row between" }, h("span", null, CAUSES[k]), h("span", { class: "muted" }, (causes[k] || 0) + " de " + ctot)),
          h("div", { class: "meter" }, h("i", { style: "width:" + Math.round(((causes[k] || 0) / ctot) * 100) + "%" }))))) :
          h("p", { class: "muted" }, "Depois de um erro, marque o motivo. Com alguns registros, o padrão aparece aqui."),
        h("p", { class: "foot" }, "Causa mais comum de erro de prova: confundir conceitos parecidos. Se for a sua, treine os pares lado a lado (que × se × como).")));
  }

  /* ---------- caderno ---------- */
  function caderno() {
    Tm.on = false;
    show(topbar({ back: home }),
      h("main", { class: "col" },
        h("h1", null, "Caderno de erros"),
        h("p", { class: "lead" }, "Seus últimos erros, com a análise completa. Leia antes de dormir ou antes da próxima sessão."),
        P.erros.length ? P.erros.map((r) => {
          const it = getItem(r.id);
          return h("details", { class: "card flat err" },
            h("summary", null, h("span", { class: "sentmini" }, r.f), h("span", { class: "muted" }, " · " + CONC[r.tag].t + " · " + r.d.split("-").reverse().join("/"))),
            h("p", { class: "q" }, r.q),
            h("p", null, h("b", null, "Você marcou: "), r.mine),
            h("p", null, h("b", null, "Correto: "), r.right),
            r.cause ? h("p", { class: "muted" }, "Motivo: " + CAUSES[r.cause]) : null,
            h("p", { class: "exp" }, r.e),
            it ? analysisEl(it.f, it.a) : null);
        }) : h("p", { class: "muted" }, "Nenhum erro registrado ainda."),
        P.erros.length > 0 ? h("button", { class: "primary", on: { click: () => startSession({ extra: true }) } }, "Praticar de novo") : null));
  }

  /* ---------- conceitos ---------- */
  function conceitos() {
    Tm.on = false;
    show(topbar({ back: home }),
      h("main", { class: "col" },
        h("h1", null, "Conceitos"),
        B.mods.map((m) => h("section", null,
          h("h2", null, m.n),
          h("p", { class: "muted" }, m.d),
          B.concepts.filter((c) => c.m === m.id).map((c) => h("button", { class: "row-btn", on: { click: () => cardScreen(c.id, conceitos, false) } },
            h("span", null, c.t), h("span", { class: "muted" }, (P.stats[c.id] && P.stats[c.id].n ? pct(E.accOf(P.stats[c.id])) : "novo"))))))));
  }


  /* ---------- decoreba: quadros e flashcards ---------- */
  const h32 = (str) => { let x = 2166136261; for (let i = 0; i < str.length; i++) { x ^= str.charCodeAt(i); x = Math.imul(x, 16777619); } return (x >>> 0).toString(36); };
  const fcId = (d, i) => d.id + "-" + h32(d.cards[i][0]);
  const fcCards = (deck) => deck.cards.map((c, i) => ({ id: fcId(deck, i), f: c[0], b: c[1], deck: deck }));
  const fcAll = () => [].concat.apply([], DEC.decks.map(fcCards));
  function fcDue() { const t = todayStr(); return fcAll().filter((c) => P.fc[c.id] && P.fc[c.id].d <= t).length; }
  function fcStats(deck) {
    const t = todayStr(), cs = fcCards(deck);
    return { n: cs.length, nov: cs.filter((c) => !P.fc[c.id]).length, due: cs.filter((c) => P.fc[c.id] && P.fc[c.id].d <= t).length, firm: cs.filter((c) => P.fc[c.id] && P.fc[c.id].b >= 3).length };
  }

  function decoreba() {
    Tm.on = false; Store.flush();
    show(topbar({ back: home }),
      h("main", { class: "col" },
        h("h1", null, "Decoreba"),
        h("p", { class: "lead" }, "O que não tem raciocínio: listas e quadros que precisam estar na memória. Leia o quadro, esconda e teste, depois fixe nos flashcards."),
        h("button", { class: "tile wide", on: { click: quadrosList } }, h("b", null, "Quadros para decorar"), h("span", null, DEC.quadros.length + " quadros: conjunções, preposições, pronomes, crase e mais")),
        h("button", { class: "tile wide", on: { click: fcHome } }, h("b", null, "Flashcards"), h("span", null, fcAll().length + " cards · " + fcDue() + " para revisar hoje"))));
  }

  function quadrosList() {
    Tm.on = false;
    show(topbar({ back: decoreba }),
      h("main", { class: "col" },
        h("h1", null, "Quadros para decorar"),
        DEC.quadros.map((q) => h("button", { class: "row-btn", on: { click: () => quadro(q.id) } }, h("span", null, q.t), h("span", { class: "muted" }, q.rows.length + " linhas")))));
  }

  function quadro(id) {
    Tm.on = false;
    const q = DEC.quadros.find((x) => x.id === id);
    const idx = DEC.quadros.indexOf(q);
    const wrap = h("div", { class: "tblwrap" });
    const tbl = h("table", { class: "tbl" },
      h("thead", null, h("tr", null, q.cols.map((c) => h("th", null, c)))),
      h("tbody", null, q.rows.map((r) => h("tr", null, r.map((c, i) => {
        const td = h("td", { class: i === 0 ? "first" : "", "data-l": i === 0 ? null : q.cols[i] }, c);
        if (i > 0) td.addEventListener("click", () => { if (wrap.classList.contains("test")) td.classList.toggle("rv"); });
        return td;
      })))));
    wrap.append(tbl);
    const tg = h("button", { class: "ghost wide", "aria-pressed": "false", on: { click: () => {
      const on = wrap.classList.toggle("test");
      tg.setAttribute("aria-pressed", on ? "true" : "false");
      tg.textContent = on ? "Sair do modo teste" : "Modo teste: esconder respostas";
      wrap.querySelectorAll("td.rv").forEach((x) => x.classList.remove("rv"));
    } } }, "Modo teste: esconder respostas");
    const deck = DEC.decks.find((d) => d.id === ({ contr: "prep", pessoais: "pron", relativos: "pron", demonstr: "pron" }[id] || id));
    show(topbar({ back: quadrosList }),
      h("main", { class: "col" },
        h("div", { class: "kicker" }, "Quadro " + (idx + 1) + " de " + DEC.quadros.length),
        h("h1", null, q.t),
        h("p", { class: "lead" }, q.sub),
        wrap,
        h("p", { class: "hint" }, "No modo teste, toque numa célula escondida para revelar."),
        tg,
        h("div", { class: "pegadinha" }, h("b", null, "Macete. "), q.dica),
        deck ? h("button", { class: "primary", on: { click: () => fcStudy(deck.id) } }, "Fixar em flashcards") : null,
        h("div", { class: "row between navq" },
          idx > 0 ? h("button", { class: "ghost", on: { click: () => quadro(DEC.quadros[idx - 1].id) } }, "← Anterior") : h("span"),
          idx < DEC.quadros.length - 1 ? h("button", { class: "ghost", on: { click: () => quadro(DEC.quadros[idx + 1].id) } }, "Próximo →") : h("span"))));
  }

  const FGROUPS = [
    ["Morfologia e verbos", ["conj-coord", "conj-sub", "conj-um", "prep", "pron", "tratamento", "adv", "plural-genero", "plural-esp", "genero", "tempos", "fut-subj", "verbos-esp", "verb-irr"]],
    ["Sintaxe e concordância", ["termos", "orac", "def-sint", "reg", "reg-verb", "reg-nom", "conc-verbal", "conc-nominal", "conc-casos", "coloc", "coloc-casos", "crase", "crase-casos", "virgula", "pontuacao", "pont-casos"]],
    ["Ortografia e léxico", ["acento", "acent-pal", "ortografia", "ortog-par", "hifen", "confusos", "paronimos", "semantica", "vocab", "vicios"]],
    ["Texto e estilo", ["figuras", "coesao", "funcoes", "tipologia", "redacao", "interp"]]
  ];

  function fcHome() {
    Tm.on = false; Store.flush();
    const sel = new Set(P.fcSel || []);
    const save = () => { P.fcSel = [...sel]; Store.touch(); };
    const go = h("button", { class: "primary" });
    const count = h("span", { class: "muted" });
    const nOf = () => P.fcN || 15;
    const refresh = () => {
      const t = todayStr();
      const cs = fcAll().filter((c) => sel.has(c.deck.id));
      const due = cs.filter((c) => P.fc[c.id] && P.fc[c.id].d <= t).length;
      go.textContent = sel.size ? "Estudar " + sel.size + (sel.size === 1 ? " assunto" : " assuntos") + " (" + cs.length + " cards, " + due + " vencidos)" : "Escolha ao menos um assunto";
      go.disabled = !sel.size;
      count.textContent = sel.size + " de " + DEC.decks.length + " assuntos marcados";
    };
    go.addEventListener("click", () => fcStudy([...sel]));
    const boxes = {};
    const row = (d) => {
      const s = fcStats(d);
      const cb = h("input", { type: "checkbox", id: "fc-" + d.id });
      cb.checked = sel.has(d.id);
      cb.addEventListener("change", () => { cb.checked ? sel.add(d.id) : sel.delete(d.id); save(); refresh(); });
      boxes[d.id] = cb;
      return h("label", { class: "deckrow", for: "fc-" + d.id }, cb,
        h("span", { class: "dr" }, h("b", null, d.t), h("span", { class: "muted" }, s.n + " cards · " + s.nov + " novos · " + s.due + " vencidos · " + s.firm + " firmes")));
    };
    const setMany = (ids, on) => { ids.forEach((id) => { on ? sel.add(id) : sel.delete(id); if (boxes[id]) boxes[id].checked = on; }); save(); refresh(); };
    const nChips = h("div", { class: "causes" }, h("span", { class: "muted" }, "Cards por rodada"));
    [10, 15, 25, 40].forEach((n) => {
      const b = h("button", { class: "chipbtn", type: "button", "aria-pressed": String(nOf() === n), on: { click: () => {
        P.fcN = n; Store.touch(); nChips.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", "false")); b.setAttribute("aria-pressed", "true");
      } } }, String(n));
      nChips.append(b);
    });
    const known = new Set(DEC.decks.map((d) => d.id));
    const groups = FGROUPS.map(([t, ids]) => [t, ids.filter((id) => known.has(id))]);
    const listed = new Set([].concat.apply([], groups.map((g) => g[1])));
    const rest = DEC.decks.map((d) => d.id).filter((id) => !listed.has(id));
    if (rest.length) groups.push(["Outros", rest]);
    const total = fcAll().length, due = fcDue();
    show(topbar({ back: decoreba }),
      h("main", { class: "col" },
        h("h1", null, "Flashcards"),
        h("p", { class: "lead" }, "Marque os assuntos que quer testar. O que você não sabia volta amanhã; o que sabia volta em intervalos cada vez maiores."),
        h("div", { class: "row between" }, count,
          h("span", { class: "row" },
            h("button", { class: "ghost sm", on: { click: () => setMany(DEC.decks.map((d) => d.id), true) } }, "Marcar todos"),
            h("button", { class: "ghost sm", on: { click: () => setMany(DEC.decks.map((d) => d.id), false) } }, "Limpar"))),
        nChips,
        go,
        due ? h("button", { class: "ghost wide", on: { click: () => fcStudy(null, true) } }, "Revisar todos os vencidos (" + due + ")") : null,
        groups.map(([t, ids]) => h("section", null,
          h("div", { class: "row between" }, h("h2", null, t),
            h("button", { class: "ghost sm", on: { click: () => setMany(ids, !ids.every((id) => sel.has(id))) } }, "Marcar grupo")),
          ids.map((id) => row(DEC.decks.find((d) => d.id === id))))),
        h("p", { class: "foot" }, total + " cards no total.")));
    refresh();
  }

  let F = null;
  function fcStudy(sel, onlyDue) {
    const t = todayStr();
    const ids = sel == null ? DEC.decks.map((d) => d.id) : typeof sel === "string" ? [sel] : sel;
    const cs = fcAll().filter((c) => ids.indexOf(c.deck.id) >= 0);
    const N = P.fcN || 15;
    const due = cs.filter((c) => P.fc[c.id] && P.fc[c.id].d <= t).sort((a, b) => (P.fc[a.id].d < P.fc[b.id].d ? -1 : 1));
    const robin = (list) => {
      const by = {}; list.forEach((c) => { (by[c.deck.id] = by[c.deck.id] || []).push(c); });
      const lists = Object.keys(by).map((k) => by[k]); const out = [];
      for (let i = 0; lists.some((l) => i < l.length); i++) lists.forEach((l) => { if (i < l.length) out.push(l[i]); });
      return out;
    };
    const nov = onlyDue ? [] : robin(cs.filter((c) => !P.fc[c.id]));
    const minNew = nov.length ? Math.ceil(N * 0.3) : 0;
    const q = due.slice(0, N - minNew);
    nov.slice(0, N - q.length).forEach((c) => q.push(c));
    due.forEach((c) => { if (q.length < N && q.indexOf(c) < 0) q.push(c); });
    if (!q.length) {
      /* nada novo nem vencido: reforço dos menos firmes */
      cs.filter((c) => P.fc[c.id]).sort((a, b) => P.fc[a.id].b - P.fc[b.id].b).slice(0, N).forEach((c) => q.push(c));
    }
    F = { q: shuffle(q), i: 0, known: 0, miss: 0, again: new Set(), sel: ids, shown: false };
    Tm.on = true; Tm.last = Date.now();
    fcNext();
  }

  function fcNext() {
    if (!F || F.i >= F.q.length) return fcDone();
    const c = F.q[F.i];
    const back = h("div", { class: "fcback", hidden: true }, h("p", { class: "fcans" }, c.b));
    const act = h("div", { class: "fcact" });
    const reveal = h("button", { class: "primary", on: { click: () => {
      back.hidden = false; reveal.remove();
      act.append(
        h("button", { class: "primary bad2", on: { click: () => fcRate(c, false) } }, "Não sabia"),
        h("button", { class: "primary", on: { click: () => fcRate(c, true) } }, "Sabia"));
    } } }, "Mostrar resposta");
    act.append(reveal);
    show(topbar({ clock: true, end: fcDone }),
      h("main", { class: "col" },
        h("div", { class: "prog" }, "Card " + (F.i + 1) + " de " + F.q.length),
        h("div", { class: "chips" }, h("span", { class: "chip alt" }, c.deck.t)),
        h("div", { class: "card fcfront" }, h("p", { class: "fcq" }, c.f)),
        back, act));
    paintClock();
  }

  function fcRate(c, ok) {
    P.fc[c.id] = E.review(P.fc[c.id], ok, todayStr());
    if (ok) F.known++; else { F.miss++; if (!F.again.has(c.id)) { F.again.add(c.id); F.q.push(c); } }
    Store.touch();
    F.i++; fcNext();
  }

  function fcDone() {
    Tm.on = false; Store.flush();
    const tot = F ? F.known + F.miss : 0;
    show(topbar({ back: fcHome }),
      h("main", { class: "col" },
        h("h1", null, tot ? "Rodada concluída" : "Nada estudado ainda"),
        tot ? h("div", { class: "card" }, h("div", { class: "stats" },
          h("div", null, h("b", null, pct(F.known / tot)), h("span", null, "sabia")),
          h("div", null, h("b", null, String(F.known)), h("span", null, "acertos")),
          h("div", null, h("b", null, String(F.miss)), h("span", null, "voltam amanhã"))),
          h("p", { class: "muted" }, "Hoje: " + fmt(day()[0]) + " de 25:00 somando o treino.")) : null,
        h("div", { class: "stack" },
          h("button", { class: "primary", on: { click: () => fcStudy(F && F.sel) } }, "Mais uma rodada"),
          h("button", { class: "ghost wide", on: { click: fcHome } }, "Baralhos"),
          h("button", { class: "ghost wide", on: { click: home } }, "Voltar ao início"))));
  }

  /* ---------- geração com IA ---------- */
  function weakIds() {
    const ranked = E.TRILHA.filter((id) => P.stats[id] && P.stats[id].n >= 2).sort((a, b) => E.accOf(P.stats[a]) - E.accOf(P.stats[b])).slice(0, 3);
    if (ranked.length >= 2) return ranked;
    return E.TRILHA.slice(0, 4);
  }
  function genScreen() {
    Tm.on = false;
    const ids = weakIds();
    const status = h("p", { class: "muted", "aria-live": "polite" });
    const btn = h("button", { class: "primary", on: { click: async () => {
      btn.disabled = true; status.textContent = "Gerando frases novas… leva alguns segundos.";
      try {
        const n = await genAI(ids);
        status.textContent = n ? n + " frases novas entraram na sua fila. Elas aparecem nas próximas sessões." : "A IA devolveu frases fora do padrão. Tente de novo.";
      } catch (e) { status.textContent = aiErr(e); if (!sampleFn) { home(); return; } }
      btn.disabled = false;
    } } }, "Gerar 6 frases");
    show(topbar({ back: home }),
      h("main", { class: "col" },
        h("h1", null, "Frases novas com IA"),
        h("p", { class: "lead" }, "A IA cria frases inéditas, de tema contábil e tributário, para os conceitos em que você mais erra. Cada frase passa por uma checagem automática antes de entrar."),
        h("div", { class: "card flat" }, h("b", null, "Foco desta rodada"), h("ul", { class: "list" }, ids.map((id) => h("li", null, CONC[id].t)))),
        h("p", { class: "muted" }, "Frases geradas por IA podem ter erros. Se achar algo estranho, use o botão de descartar na tela da análise e confira na regra do conceito."),
        btn, status));
  }

  async function genAI(ids) {
    const list = ids.map((id) => id + " = " + CONC[id].t + " (" + CONC[id].um + ")").join("\n");
    const avoid = allItems().slice(-12).map((x) => x.f).join(" | ");
    const prompt = [
      "Você é professor de Língua Portuguesa para concursos fiscais, na gramática tradicional (NGB).",
      "Crie 6 frases NOVAS, inéditas, em português do Brasil, com tema contábil, tributário ou administrativo, de 8 a 16 palavras, cada uma com um exercício de múltipla escolha de gabarito inequívoco.",
      "Conceitos em foco (use o id em \"c\"):",
      list,
      "Responda SOMENTE com um array JSON, sem texto fora dele. Cada elemento:",
      "{\"f\": frase completa, \"c\": id do conceito, \"q\": pergunta sobre um termo da frase, \"o\": [4 alternativas curtas e distintas], \"k\": índice (0 a 3) da correta, \"e\": explicação de 1 ou 2 frases, \"p\": {\"índice de cada errada\": \"por que está errada\"}, \"x\": [trecho exato da frase que a pergunta analisa], \"a\": [[trecho exato da frase, rótulo curto, classe]], \"n\": observação opcional}",
      "Classes válidas em \"a\": su (sujeito), vb (verbo), cp (complemento ou objeto), pr (predicativo), aj (adjunto), nm (complemento nominal), ag (agente da passiva), ap (aposto ou vocativo), or (oração), cj (conjunção), ms (morfologia).",
      "Os trechos de \"x\" e de \"a\" devem aparecer exatamente como estão na frase, na ordem, sem sobreposição, e \"a\" deve cobrir os termos principais.",
      "Não repita estas frases: " + avoid
    ].join("\n");
    let arr;
    if (typeof sampleFn.json === "function") arr = await sampleFn.json(prompt);
    else { const r = await sampleFn(prompt); const m = String(r.text).match(/\[[\s\S]*\]/); arr = JSON.parse(m ? m[0] : r.text); }
    if (!Array.isArray(arr)) return 0;
    const stamp = Date.now().toString(36);
    const ok = [];
    arr.slice(0, 8).forEach((raw, i) => {
      const it = E.fromAI(raw, "ia-" + stamp + "-" + i, B);
      if (it && !allItems().some((x) => x.f === it.f)) ok.push(it);
    });
    if (!ok.length) return 0;
    const unseen = P.ai.filter((x) => !P.items[x.id]);
    P.ai = P.ai.filter((x) => P.items[x.id]).slice(-10).concat(unseen.slice(-20), ok).slice(-40);
    Store.touch();
    return ok.length;
  }

  /* ---------- início do app ---------- */
  (async function boot() {
    root.replaceChildren(h("main", { class: "col" }, h("p", { class: "muted" }, "Carregando…")));
    await Store.init();
    await loadSample();
    home();
    setupSW();
  })();
})();
