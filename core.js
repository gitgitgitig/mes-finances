const CORE = (() => {
  const HB_DEFAULT = "Hors budget (virement / exceptionnel)";
  const A_CLASSER = "À classer";
  const AUTRE = "Autre compte (ignoré)";
  const ABO_POSTE = "Abonnements (streaming, sport…)";
  const FREQ = { "Mensuel": 1, "Hebdomadaire": 52 / 12, "Trimestriel": 1 / 3, "Semestriel": 1 / 6, "Annuel": 1 / 12 };
  const r2 = x => Math.round(x * 100) / 100;
  const up = s => String(s == null ? "" : s).toUpperCase();
  const pad = n => String(n).padStart(2, "0");
  const ym = d => d.slice(0, 7);

  function aboMensuel(abos) {
    let t = 0;
    for (const a of abos || []) if (a.actif) t += (Number(a.prix) || 0) * (FREQ[a.freq] ?? 1);
    return r2(t);
  }

  function compileRules(rules) {
    return (rules || []).filter(r => r && String(r.kw || "").trim()).map(r => ({ kw: up(r.kw), poste: r.poste }));
  }

  function posteAuto(txt, crules) {
    const t = up(txt);
    for (let i = crules.length - 1; i >= 0; i--) if (t.includes(crules[i].kw)) return crules[i].poste;
    return A_CLASSER;
  }

  // Returns array of retained postes, aligned with S.ops
  function classify(S) {
    const crules = compileRules(S.rules);
    const types = {};
    for (const p of S.postes) types[p.nom] = p.type;
    const hb = S.hb || HB_DEFAULT, seuil = Number(S.settings.seuil) || 0, compte = up(S.settings.compte);
    return S.ops.map(o => {
      if (up(o.acc) !== compte) return AUTRE;
      if (o.forced) return o.forced;
      const a = posteAuto(o.txt || o.lib, crules);
      if (types[a] === "epa" && seuil > 0 && Math.abs(o.amt) >= seuil) return hb;
      return a;
    });
  }

  function prevuOf(S, year, nom) {
    const p = (S.prevu[year] || {})[nom];
    if (nom === ABO_POSTE && (p === undefined || p === null || p === "")) return aboMensuel(S.abos);
    return Number(p) || 0;
  }

  // Budget grid for one year. today: "YYYY-MM-DD"
  function budget(S, year, cls, today) {
    year = String(year);
    const idx = {}; S.postes.forEach((p, i) => idx[p.nom] = i);
    const sums = S.postes.map(() => Array(12).fill(0));
    const nops = Array(12).fill(0);
    const compte = up(S.settings.compte);
    S.ops.forEach((o, k) => {
      if (o.d.slice(0, 4) !== year || up(o.acc) !== compte) return;
      const m = +o.d.slice(5, 7) - 1;
      nops[m]++;
      const i = idx[cls[k]];
      if (i !== undefined) sums[i][m] += o.amt;
    });
    const rows = S.postes.map((p, i) => {
      const prevu = prevuOf(S, year, p.nom);
      const m = sums[i].map((s, j) => {
        if (nops[j] > 0) return r2(p.type === "rev" ? s : -s);
        if (p.type === "fix" && prevu !== 0 && `${year}-${pad(j + 1)}-01` <= today) return prevu;
        return null;
      });
      return { nom: p.nom, type: p.type, prevu, m };
    });
    const tot = {};
    for (const t of ["rev", "fix", "var", "epa"]) {
      tot[t] = Array(12).fill(0);
      rows.filter(r => r.type === t).forEach(r => r.m.forEach((v, j) => tot[t][j] += v || 0));
      tot[t] = tot[t].map(r2);
    }
    const filled = tot.rev.map((_, j) => (tot.rev[j] || tot.fix[j] || tot.var[j] || tot.epa[j]) ? 1 : 0);
    const dep = tot.fix.map((v, j) => r2(v + tot.var[j]));
    const solde = tot.rev.map((v, j) => r2(v - dep[j] - tot.epa[j]));
    const prevTot = {};
    for (const t of ["rev", "fix", "var", "epa"]) prevTot[t] = r2(rows.filter(r => r.type === t).reduce((a, r) => a + r.prevu, 0));
    return { year, rows, tot, dep, solde, filled, nops, prevTot };
  }

  // Patrimoine
  function releveMonths(S) { return Object.keys(S.releves || {}).sort(); }
  function patri(S, month) {
    const v = (S.releves || {})[month] || {};
    const t = { liq: 0, pla: 0, bie: 0, det: 0 };
    for (const it of S.items) t[it.cat] += Number(v[it.id]) || 0;
    for (const k in t) t[k] = r2(t[k]);
    return { ...t, net: r2(t.liq + t.pla + t.bie - t.det), fin: r2(t.liq + t.pla - t.det), actifs: r2(t.liq + t.pla + t.bie) };
  }
  function patriSerie(S) {
    const ms = releveMonths(S);
    return ms.map((m, i) => {
      const p = patri(S, m);
      const prev = i > 0 ? patri(S, ms[i - 1]) : null;
      return { m, ...p, epargne: prev ? r2(p.fin - prev.fin) : null };
    });
  }
  function peaSerie(S, peaId) {
    const ms = Array.from(new Set([...releveMonths(S), ...Object.keys(S.peaVers || {})])).sort();
    let pv = null, pvalo = null;
    return ms.map(m => {
      const valo = (S.releves[m] || {})[peaId];
      const vers = (S.peaVers || {})[m];
      const has = valo !== undefined && valo !== null && valo !== "";
      const hv = vers !== undefined && vers !== null && vers !== "";
      const o = { m, valo: has ? Number(valo) : null, vers: hv ? Number(vers) : null };
      o.pv = has && hv ? r2(o.valo - o.vers) : null;
      o.perf = has && hv && o.vers ? o.pv / o.vers : null;
      o.versMois = hv && pv !== null ? r2(o.vers - pv) : null;
      o.bourse = has && hv && pvalo !== null && pv !== null ? r2(o.valo - pvalo - (o.vers - pv)) : null;
      if (hv) pv = o.vers;
      if (has) pvalo = o.valo;
      return o;
    });
  }

  // CSV
  function parseCSV(text) {
    text = text.replace(/^﻿/, "");
    const first = text.split(/\r?\n/, 1)[0] || "";
    const delim = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ";" : ",";
    const rows = []; let row = [], f = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
        else f += c;
      } else if (c === '"') q = true;
      else if (c === delim) { row.push(f); f = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(f); rows.push(row); row = []; f = "";
      } else f += c;
    }
    if (f !== "" || row.length) { row.push(f); rows.push(row); }
    return { delim, rows: rows.filter(r => r.some(x => x.trim() !== "")) };
  }

  const H = {
    date: ["booking date", "date", "date d'opération", "date operation", "date de l'opération"],
    lib: ["partner name", "payee", "bénéficiaire", "beneficiaire", "libellé", "libelle", "label"],
    type: ["type", "transaction type"],
    ref: ["payment reference", "reference", "référence", "communication"],
    acc: ["account name", "compte"],
    amt: ["amount (eur)", "amount", "montant", "montant (eur)"]
  };
  function toISO(s) {
    s = String(s).trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = s.match(/^(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})/); if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
    return null;
  }
  function toNum(s, delim) {
    s = String(s).replace(/[\s €]/g, "");
    if (delim === ";" || /^-?\d{1,3}(\.\d{3})*,\d+$/.test(s) || /^-?\d+,\d+$/.test(s)) s = s.replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".");
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  function csvToOps(text, defaultAcc) {
    const { delim, rows } = parseCSV(text);
    if (!rows.length) return { ops: [], bad: 0 };
    const head = rows[0].map(h => h.trim().toLowerCase());
    const find = k => head.findIndex(h => H[k].includes(h));
    let col = { date: find("date"), lib: find("lib"), type: find("type"), ref: find("ref"), acc: find("acc"), amt: find("amt") };
    let start = 1;
    if (col.date < 0 || col.amt < 0) {
      if (toISO(rows[0][0])) start = 0;
      col = { date: 0, lib: 2, type: 4, ref: 5, acc: 6, amt: 7 };
    }
    const ops = []; let bad = 0;
    for (let i = start; i < rows.length; i++) {
      const r = rows[i], g = j => (j >= 0 && r[j] != null ? r[j] : "");
      const d = toISO(g(col.date)), amt = toNum(g(col.amt), delim);
      if (!d || amt === null) { bad++; continue; }
      const lib = g(col.lib).trim(), acc = (g(col.acc).trim() || defaultAcc);
      const ty = g(col.type).trim(), ref = g(col.ref).trim();
      ops.push({ d, lib, amt, acc, txt: "," + [lib, g(col.type), g(col.ref), acc].join(",") + ",", ty, ref });
    }
    return { ops, bad };
  }
  const opKey = o => `${o.d}|${up(o.lib)}|${up(o.acc)}|${(Math.round(o.amt * 100) / 100).toFixed(2)}`;
  function dedupe(existing, incoming) {
    const have = new Map();
    for (const o of existing) { const k = opKey(o); have.set(k, (have.get(k) || 0) + 1); }
    const seen = new Map(), fresh = []; let dup = 0;
    for (const o of incoming) {
      const k = opKey(o), n = (seen.get(k) || 0) + 1; seen.set(k, n);
      if (n <= (have.get(k) || 0)) dup++; else fresh.push(o);
    }
    return { fresh, dup };
  }

  // "23 104,46 + 150 - 20" -> 23234.46 ; null if invalid
  function evalExpr(s) {
    s = String(s == null ? "" : s).replace(/[\s\u00a0\u202f€]/g, "").replace(/[−–]/g, "-");
    if (s === "") return null;
    if (!/^[-+]?\d+(?:[.,]\d+)?(?:[-+]\d+(?:[.,]\d+)?)*$/.test(s)) return null;
    let t = 0;
    for (const m of s.matchAll(/([-+]?)(\d+(?:[.,]\d+)?)/g)) t += (m[1] === "-" ? -1 : 1) * Number(m[2].replace(",", "."));
    return r2(t);
  }
  // Type and payment reference of an operation (kept separately since v2, rebuilt from txt before)
  function opParts(o) {
    if (o.ty !== undefined || o.ref !== undefined) return { ty: o.ty || "", ref: o.ref || "" };
    const p = "," + o.lib + ",", q = "," + o.acc + ",", t = o.txt || "";
    if (t.startsWith(p) && t.endsWith(q) && t.length >= p.length + q.length - 1) {
      const mid = t.slice(p.length, t.length - q.length), i = mid.indexOf(",");
      return i < 0 ? { ty: mid, ref: "" } : { ty: mid.slice(0, i), ref: mid.slice(i + 1) };
    }
    return { ty: "", ref: "" };
  }
  // N26-format CSV, readable by the ImporterCSV macro of the Excel file (duplicates are skipped there)
  function toN26(ops, cls) {
    const q = v => { const t = String(v == null ? "" : v).replace(/[\r\n]+/g, " "); return /[",]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
    const head = ["Booking Date", "Value Date", "Partner Name", "Partner Iban", "Type", "Payment Reference", "Account Name", "Amount (EUR)", "Original Amount", "Original Currency", "Exchange Rate", "Poste (appli)", "Poste force (appli)"];
    const rows = ops.map((o, i) => { const p = opParts(o); return [o.d, o.d, o.lib, "", p.ty, p.ref, o.acc, o.amt.toFixed(2), "", "", "", cls ? cls[i] : "", o.forced || ""].map(q).join(","); });
    return head.map(q).join(",") + "\r\n" + rows.join("\r\n") + "\r\n";
  }

  return { evalExpr, opParts, toN26, HB_DEFAULT, A_CLASSER, AUTRE, ABO_POSTE, FREQ, r2, up, pad, ym, aboMensuel, compileRules, posteAuto, classify, prevuOf, budget, releveMonths, patri, patriSerie, peaSerie, parseCSV, csvToOps, opKey, dedupe };
})();
if (typeof module !== "undefined") module.exports = CORE;
