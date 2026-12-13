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
    const firsts = text.split(/\r?\n/, 15).join("\n");
    const delim = (firsts.match(/;/g) || []).length > (firsts.match(/,/g) || []).length ? ";" : ",";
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
    date: ["booking date", "date", "date d'opération", "date d'operation", "date operation", "date opération", "date de l'opération", "date de l'operation", "dateop", "date op", "date comptable", "date de comptabilisation", "transaction date", "completed date", "started date"],
    lib: ["partner name", "payee", "bénéficiaire", "beneficiaire", "libellé", "libelle", "label", "description", "libellé simplifié", "libelle simplifie", "merchant", "nom"],
    type: ["type", "transaction type", "category", "catégorie", "categorie", "type d'opération", "type operation"],
    ref: ["payment reference", "reference", "référence", "communication", "comment", "commentaire", "détail de l'écriture", "detail de l'ecriture", "détail", "detail", "informations complémentaires", "libellé opération"],
    acc: ["account name", "compte", "accountlabel", "account", "nom du compte", "account label"],
    amt: ["amount (eur)", "amount", "montant", "montant (eur)", "montant(eur)", "montant de l'opération", "montant de l'operation", "montant en euros"],
    deb: ["débit", "debit", "débit euros", "debit euros", "débit (€)", "debit (eur)", "débit (eur)"],
    cre: ["crédit", "credit", "crédit euros", "credit euros", "crédit (€)", "credit (eur)", "crédit (eur)"]
  };
  const hnorm = h => String(h || "").replace(/^\uFEFF/, "").trim().toLowerCase().replace(/\s+/g, " ");
  function dateParts(s) {
    s = String(s || "").trim();
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return { y: +m[1], a: +m[2], b: +m[3], iso: true };
    m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})(?!\d)/); if (m) return { y: m[3].length === 2 ? 2000 + +m[3] : +m[3], a: +m[1], b: +m[2], iso: false };
    return null;
  }
  function toISO(s, order) {
    const p = dateParts(s); if (!p) return null;
    let y = p.y, mo, d;
    if (p.iso) { mo = p.a; d = p.b; } else if (order === "mdy") { mo = p.a; d = p.b; } else { d = p.a; mo = p.b; }
    if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return `${y}-${pad(mo)}-${pad(d)}`;
  }
  function toNum(s, delim) {
    s = String(s == null ? "" : s).replace(/[\s\u00a0\u202f€]/g, "").replace(/^\+/, "");
    if (s === "" || s === "-") return null;
    if (/^\(.*\)$/.test(s)) s = "-" + s.slice(1, -1);
    if (delim === ";" || /^-?\d{1,3}(\.\d{3})*,\d+$/.test(s) || /^-?\d+,\d+$/.test(s)) s = s.replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".");
    const n = Number(s);
    return Number.isFinite(n) ? r2(n) : null;
  }
  // Reads a bank CSV export (N26, BoursoBank and most French banks: one amount column, or Débit/Crédit columns)
  function csvToOps(text, defaultAcc) {
    const { delim, rows } = parseCSV(text);
    if (!rows.length) return { ops: [], bad: 0, format: "vide" };
    let hi = -1, head = [], find = () => -1;
    for (let r = 0; r < Math.min(rows.length, 15); r++) {
      const h = rows[r].map(hnorm), f = k => h.findIndex(x => H[k].includes(x));
      if (f("date") >= 0 && (f("amt") >= 0 || (f("deb") >= 0 && f("cre") >= 0))) { hi = r; head = h; find = f; break; }
    }
    let col, start, format;
    if (hi >= 0) {
      col = { date: find("date"), lib: find("lib"), type: find("type"), ref: find("ref"), acc: find("acc"), amt: find("amt"), deb: find("deb"), cre: find("cre") };
      if (col.lib < 0) col.lib = col.ref >= 0 ? col.ref : -1;
      start = hi + 1; format = head.includes("partner name") ? "N26" : head.includes("dateop") ? "BoursoBank" : "colonnes reconnues";
    } else if (rows[0].length >= 8) {
      col = { date: 0, lib: 2, type: 4, ref: 5, acc: 6, amt: 7, deb: -1, cre: -1 };
      start = dateParts(rows[0][0]) ? 0 : 1; format = "N26 (sans en-tête)";
    } else return { ops: [], bad: rows.length, format: "non reconnu", head: rows[0] };
    // day/month order for dates like 03/04/2026
    let order = "dmy", aBig = 0, bBig = 0;
    for (let r = start; r < rows.length; r++) { const p = dateParts((rows[r] || [])[col.date]); if (p && !p.iso) { if (p.a > 12) aBig++; if (p.b > 12) bBig++; } }
    if (bBig > 0 && aBig === 0) order = "mdy";
    const ops = []; let bad = 0;
    for (let i = start; i < rows.length; i++) {
      const r = rows[i], g = j => (j >= 0 && r[j] != null ? String(r[j]) : "");
      const d = toISO(g(col.date), order);
      let amt = col.amt >= 0 ? toNum(g(col.amt), delim) : null;
      if (amt === null && col.deb >= 0) { const db = toNum(g(col.deb), delim), cr = toNum(g(col.cre), delim); if (db !== null || cr !== null) amt = r2((cr || 0) - Math.abs(db || 0)); }
      if (!d || amt === null) { bad++; continue; }
      const lib = g(col.lib).trim(), acc = (g(col.acc).trim() || defaultAcc);
      const ty = g(col.type).trim(), ref = g(col.ref).trim();
      ops.push({ d, lib, amt, acc, txt: "," + [lib, g(col.type), g(col.ref), acc].join(",") + ",", ty, ref });
    }
    return { ops, bad, format, order };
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

  const addMonth = (m, k) => { let y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + k; y += Math.floor(mo / 12); mo = ((mo % 12) + 12) % 12; return y + "-" + pad(mo + 1); };
  const addDays = (d, n) => { const t = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + n)); return t.toISOString().slice(0, 10); };
  const clampDay = (m, day) => { const last = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate(); return m + "-" + pad(Math.min(day, last)); };
  const roundNice = v => v <= 0 ? 0 : v < 20 ? Math.round(v) : v < 200 ? Math.round(v / 5) * 5 : Math.round(v / 10) * 10;

  // Suggested monthly amounts per poste from the last n months that have operations (current month excluded)
  function suggestPrevus(S, cls, today, n, mode) {
    const cache = {}, bud = y => cache[y] || (cache[y] = budget(S, y, cls, today));
    const months = []; let m = addMonth(today.slice(0, 7), -1);
    for (let k = 0; k < 48 && months.length < n; k++, m = addMonth(m, -1)) if (bud(m.slice(0, 4)).nops[+m.slice(5, 7) - 1]) months.push(m);
    const rows = S.postes.map(p => {
      const vals = months.map(mm => { const r = bud(mm.slice(0, 4)).rows.find(x => x.nom === p.nom); return r ? (r.m[+mm.slice(5, 7) - 1] || 0) : 0; });
      let v = 0;
      if (vals.length && mode === "med") { const t = [...vals].sort((a, b) => a - b), h = t.length >> 1; v = t.length % 2 ? t[h] : (t[h - 1] + t[h]) / 2; }
      else if (vals.length) v = vals.reduce((a, b) => a + b, 0) / vals.length;
      return { nom: p.nom, type: p.type, vals, raw: r2(v), sugg: roundNice(v) };
    });
    return { months: months.reverse(), rows };
  }

  // Recurring monthly debits that look like subscriptions, and price changes on known ones
  const STOP = new Set(["THE", "FOR", "AND", "LES", "DES", "PAR", "AVEC", "COM", "WWW", "SARL", "SAS", "BILL", "PAYMENT", "PAYMENTS"]);
  const toks = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim().split(" ").filter(t => t && !/^\d+$/.test(t));
  const sig = s => toks(s).filter(t => t.length >= 3 && !STOP.has(t));
  const pretty = s => { s = String(s || "").trim(); return s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s/.-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : s; };
  function detectAbos(S, cls, today) {
    const comp = up(S.settings.compte), types = {}; S.postes.forEach(p => types[p.nom] = p.type);
    const from = addMonth(today.slice(0, 7), -6) + "-01", recent = addDays(today, -45);
    const okPoste = p => p === A_CLASSER || p === ABO_POSTE || types[p] === "var";
    const groups = {};
    S.ops.forEach((o, i) => { if (o.d < from || o.amt >= 0 || up(o.acc) !== comp || !okPoste(cls[i])) return; const k = toks(o.lib).join(" "); if (k) (groups[k] = groups[k] || []).push(Object.assign({ p: cls[i] }, o)); });
    const ignored = new Set(S.aboIgnored || []);
    const known = (k, amt) => S.abos.some(a => { const at = sig(a.nom), kt = new Set(sig(k)); const pr = Number(a.prix) || 0; return at.some(t => kt.has(t)) && Math.abs(amt - pr) <= Math.max(1.5, 0.3 * pr); });
    const fresh = [];
    for (const k in groups) {
      const arr = groups[k], amts = arr.map(o => -o.amt).sort((a, b) => a - b), med = amts[amts.length >> 1];
      const close = arr.filter(o => Math.abs(-o.amt - med) <= Math.max(1, med * 0.08)).sort((a, b) => a.d.localeCompare(b.d));
      const months = new Set(close.map(o => o.d.slice(0, 7)));
      if (months.size < 3 || close.length > months.size * 1.34) continue;
      const last = close[close.length - 1];
      if (last.d < recent || ignored.has(k) || known(k, -last.amt)) continue;
      let next = clampDay(addMonth(last.d.slice(0, 7), 1), +last.d.slice(8, 10));
      if (next < today) next = clampDay(addMonth(next.slice(0, 7), 1), +last.d.slice(8, 10));
      fresh.push({ key: k, nom: pretty(last.lib), prix: r2(-last.amt), freq: "Mensuel", echeance: next, poste: last.p, n: close.length, first: close[0].d, last: last.d });
    }
    const changes = [];
    S.abos.forEach((a, i) => {
      if (!a.actif) return;
      const at = sig(a.nom), prix = Number(a.prix) || 0; if (!at.length) return;
      const ops = S.ops.filter(o => o.amt < 0 && o.d >= addDays(today, -75) && up(o.acc) === comp && sig(o.lib).some(t => at.includes(t)) && Math.abs(-o.amt - prix) <= Math.max(1.5, 0.3 * prix)).sort((x, y) => x.d.localeCompare(y.d));
      if (!ops.length) return;
      const nw = r2(-ops[ops.length - 1].amt);
      const rival = S.abos.some((b, j) => j !== i && b.actif && sig(b.nom).some(t => at.includes(t)) && Math.abs(nw - Number(b.prix)) < Math.abs(nw - prix));
      if (!rival && Math.abs(nw - prix) > Math.max(0.5, 0.02 * prix)) changes.push({ i, nom: a.nom, old: prix, nw, d: ops[ops.length - 1].d });
    });
    return { fresh: fresh.sort((a, b) => b.prix - a.prix), changes };
  }

  return { addMonth, addDays, suggestPrevus, detectAbos, evalExpr, opParts, toN26, HB_DEFAULT, A_CLASSER, AUTRE, ABO_POSTE, FREQ, r2, up, pad, ym, aboMensuel, compileRules, posteAuto, classify, prevuOf, budget, releveMonths, patri, patriSerie, peaSerie, parseCSV, csvToOps, opKey, dedupe };
})();
if (typeof module !== "undefined") module.exports = CORE;
