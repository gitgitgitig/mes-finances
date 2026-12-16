/* Mes finances : version 20261216-123621 (fichier unique : moteur, chiffrement, interface) */
{
const BUILD = "20261216-123621";
const CORE = (() => {
  const HB_DEFAULT = "Hors budget (virement / exceptionnel)";
  const A_CLASSER = "Sans catégorie";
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
    const rows = ops.map((o, i) => { const p = opParts(o); return [o.d, o.d, o.lib, "", p.ty, p.ref, o.acc, o.amt.toFixed(2), "", "", "", cls ? (cls[i] === A_CLASSER ? "À classer" : cls[i]) : "", o.forced || ""].map(q).join(","); });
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

  /* ---------- classement assisté (local) ---------- */
  const deacc = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
  const STOPW = new Set("CB CARTE CARD PAIEMENT PAIEMT PAYMENT ACHAT ACHATS PRLV PRELEVEMENT PRELEVMT SEPA VIR VIREMENT VIRT INST INSTANTANE RECU EMIS RETRAIT DAB FACTURE FACT EUR EURO EUROS SARL SAS SASU EURL SA SNC SCI ETS STE SOC M MR MME MLLE MM DE DU DES LA LE LES L D ET AU AUX EN SUR PAR POUR A THE OF AND PAYPAL SUMUP ZETTLE IZETTLE SQ STRIPE LYF PAYLIB".split(" "));
  const GENERIC = new Set("SUPER HYPER MARCHE CAFE BAR RESTAURANT RESTO BOULANGERIE PATISSERIE PHARMACIE STATION GARAGE HOTEL CHEZ BRASSERIE PIZZERIA CABINET DR DOCTEUR AGENCE SOCIETE BOUCHERIE TABAC EPICERIE MAISON SAINT ST PARKING CENTRE MAGASIN BOUTIQUE AUTO LAVAGE CAVE BISTRO".split(" "));
  // Tokens of a label: original (for rules) + normalized (for matching)
  function libToks(lib) {
    const raw = up(lib).replace(/\d{1,2}[\/.-]\d{1,2}([\/.-]\d{2,4})?/g, " ").split(/[^\p{L}\p{N}&'*]+/u);
    const out = [];
    for (const w of raw) {
      if (!w) continue;
      const n = deacc(w).replace(/[^A-Z&]/g, "");
      if (/\d/.test(w) || n.length < 2 || STOPW.has(n)) continue;
      out.push({ w, n });
    }
    return out;
  }
  function merchantKey(o) {
    const t = libToks(o.lib);
    if (!t.length) return up(o.lib).trim() || "(SANS LIBELLÉ)";
    const n = t.map(x => x.n);
    for (const [ws] of DICO_ENTRIES) if (ws.length > 1 && matchAt(n, ws, 0)) return ws.join(" ");
    let k = (GENERIC.has(n[0]) || n[0].length < 4) && n[1] ? n[0] + " " + n[1] : n[0];
    const cat = n.slice(k.split(" ").length).find(w => ANYWHERE.has(w));
    return cat ? k + " " + cat : k;
  }
  const opKind = o => { const p = String(o.txt || "").split(","); return deacc(up(p[2] || "")).replace(/[^A-Z ]/g, "").trim(); };

  // Built-in list of common French merchants → kind of poste
  const DICO = {
    courses: "LIDL ALDI CRF LECLERC CARREFOUR AUCHAN INTERMARCHE ITM SUPER_U HYPER_U MARCHE_U SYSTEME_U U_EXPRESS CASINO MONOPRIX FRANPRIX NETTO LEADER_PRICE CORA MATCH SIMPLY SPAR VIVAL PICARD GRAND_FRAIS BIOCOOP NATURALIA LA_VIE_CLAIRE NORMA PROXI COCCINELLE METRO KAUFLAND REWE EDEKA PENNY BOUCHERIE FROMAGERIE PRIMEUR EPICERIE SUPERMARCHE HYPERMARCHE BOULANGERIE PATISSERIE BIOMONDE THIRIET",
    carbu: "TOTAL TOTALENERGIES UBR ESSO SHELL BP AVIA AGIP ENI DYNEFF STATION CARBURANT CARBURANTS SNCF OUIGO TRAINLINE RATP NAVIGO TRANSDEV KEOLIS CTS BLABLACAR UBER BOLT FREENOW TAXI PEAGE SANEF APRR VINCI ASF AUTOROUTE AUTOROUTES PARKING INDIGO EFFIA Q_PARK LIME DOTT IONITY FASTNED ALLEGO CHARGEMAP ELECTRA",
    vehicule: "NORAUTO FEU_VERT SPEEDY MIDAS POINT_S EUROMASTER CARGLASS SECURITEST AUTOSUR DEKRA OSCARO AUTODOC GARAGE ELEPHANT_BLEU CARROSSERIE PNEUS CONTROLE_TECHNIQUE",
    resto: "RESTAURANT RESTO BRASSERIE PIZZA PIZZERIA BURGER KEBAB TACOS SUSHI MCDONALD MCDONALDS MC_DONALD MCDO BURGER_KING KFC QUICK SUBWAY DOMINOS PIZZA_HUT FIVE_GUYS STARBUCKS COLUMBUS BRIOCHE_DOREE DELIVEROO UBER_EATS UBEREATS JUST_EAT BAR PUB CAFE BISTRO WINSTUB TRAITEUR CREPERIE FLUNCH BUFFALO_GRILL HIPPOPOTAMUS COURTEPAILLE DEL_ARTE LA_PATACHE",
    loisirs: "CINEMA PATHE GAUMONT UGC CGR KINEPOLIS FNAC CULTURA DECATHLON INTERSPORT GO_SPORT STEAM PLAYSTATION NINTENDO XBOX EPIC_GAMES BOWLING ESCAPE MUSEE TICKETMASTER LUDOTHEQUE MICROMANIA",
    vetements: "ZARA H&M KIABI CELIO JULES PRIMARK UNIQLO C&A BERSHKA PULL&BEAR MANGO ZALANDO SHEIN ASOS JD_SPORTS FOOT_LOCKER COURIR SNIPES GEMO LA_HALLE BRICE DEVRED PROMOD NIKE ADIDAS CHAUSSURES BOCAGE ERAM",
    sante: "PHARMACIE PHARMA DOCTEUR MEDECIN DENTISTE DENTAIRE OPTICIEN OPTIQUE KRYS AFFLELOU OPTICAL_CENTER GRANDOPTICAL LABORATOIRE CLINIQUE HOPITAL KINE KINESITHERAPEUTE OSTEOPATHE DOCTOLIB",
    abo: "NETFLIX SPOTIFY DEEZER DISNEY CANAL PRIME_VIDEO AMAZON_PRIME APPLE_COM ITUNES YOUTUBE AUDIBLE BASIC_FIT FITNESS_PARK OPENAI CHATGPT ANTHROPIC CLAUDE ADOBE DROPBOX ICLOUD CRUNCHYROLL MOLOTOV",
    telecom: "ORANGE SOSH SFR RED BOUYGUES BOUYGUES_TELECOM FREE FREE_MOBILE FREEBOX NRJ_MOBILE PRIXTEL CORIOLIS SYMA",
    energie: "EDF ENGIE ES_ENERGIES VIALIS EKWATEUR ILEK MINT_ENERGIE OHM_ENERGIE VEOLIA SUEZ SAUR GRDF ELECTRICITE",
    assur: "AXA MAIF MACIF MAAF MATMUT GMF ALLIANZ GROUPAMA GENERALI MMA AVIVA ABEILLE DIRECT_ASSURANCE OLIVIER LEOCARE LUKO ALAN HARMONIE MGEN MUTUELLE ASSURANCE ASSURANCES AG2R MALAKOFF APRIL SWISSLIFE PACIFICA",
    impots: "DGFIP IMPOT IMPOTS TRESOR_PUBLIC FINANCES_PUBLIQUES AMENDE ANTAI",
    loyer: "LOYER FONCIA NEXITY CITYA ORPI BAILLEUR",
    credits: "CETELEM COFIDIS SOFINCO FLOA ONEY FRANFINANCE ECHEANCE_PRET",
    salaire: "SALAIRE PAIE",
    aides: "CAF APL POLE_EMPLOI FRANCE_TRAVAIL",
    rembours: "CPAM AMELI REMBOURSEMENT",
    cadeaux: "FLEURISTE INTERFLORA SMARTBOX WONDERBOX",
    voyage: "AIRBNB BOOKING HOTEL IBIS CAMPANILE ACCOR EXPEDIA RYANAIR EASYJET AIR_FRANCE TRANSAVIA VUELING LUFTHANSA EUROWINGS CAMPING CENTER_PARCS EUROPCAR HERTZ SIXT AVIS GITE",
    divers: "AMAZON AMZN CDISCOUNT ALIEXPRESS TEMU WISH IKEA LEROY_MERLIN CASTORAMA BRICOMARCHE BRICORAMA MR_BRICOLAGE ACTION GIFI NOZ CONFORAMA DARTY BOULANGER LA_POSTE COLISSIMO MONDIAL_RELAY MAXI_ZOO ANIMALIS ZOOPLUS TRUFFAUT JARDILAND BOTANIC MAISONS_DU_MONDE"
  };
  const SLOT = { courses: /course|aliment/i, carbu: /carbur|transport/i, vehicule: /entretien|v[ée]hicule/i, resto: /restau|sortie/i, loisirs: /loisir|hobb/i, vetements: /v[êe]tement/i, sante: /sant[ée]/i, abo: /abonnement/i, telecom: /internet|t[ée]l[ée]phone/i, energie: /charges|[ée]lectri|[ée]nergie/i, assur: /assurance/i, impots: /imp[ôo]t/i, loyer: /loyer/i, credits: /cr[ée]dit/i, salaire: /salaire/i, aides: /aide|apl/i, rembours: /rembours/i, cadeaux: /cadeau/i, voyage: /vacances|voyage/i, divers: /divers|impr[ée]vu/i };
  const DICO_ENTRIES = []; // [tokens[], slot]
  for (const [slot, s] of Object.entries(DICO)) for (const e of s.split(" ")) DICO_ENTRIES.push([e.replace(/_/g, " ").split(" "), slot]);
  DICO_ENTRIES.sort((a, b) => b[0].length - a[0].length);
  function slotPostes(postes) {
    const m = {};
    for (const [slot, re] of Object.entries(SLOT)) {
      const p = postes.find(p => re.test(p.nom) && (slot !== "assur" || p.type === "fix") && (slot !== "credits" || p.type === "fix"));
      if (p) m[slot] = p.nom;
    }
    return m;
  }
  // Generic words can be anywhere in the label (or in the reference); brand names must open it
  const ANYWHERE = new Set("RESTAURANT RESTO BRASSERIE PIZZA PIZZERIA BURGER KEBAB TACOS SUSHI BAR PUB CAFE BISTRO WINSTUB TRAITEUR CREPERIE BOULANGERIE PATISSERIE BOUCHERIE FROMAGERIE PRIMEUR EPICERIE SUPERMARCHE HYPERMARCHE STATION CARBURANT CARBURANTS PEAGE PARKING AUTOROUTE AUTOROUTES TAXI GARAGE CARROSSERIE PNEUS CINEMA BOWLING ESCAPE MUSEE PHARMACIE MEDECIN DOCTEUR DENTISTE DENTAIRE OPTICIEN OPTIQUE LABORATOIRE CLINIQUE HOPITAL KINE KINESITHERAPEUTE OSTEOPATHE MUTUELLE ASSURANCE ASSURANCES IMPOT IMPOTS AMENDE LOYER SALAIRE PAIE REMBOURSEMENT FLEURISTE HOTEL CAMPING GITE CHAUSSURES ELECTRICITE".split(" "));
  const matchAt = (src, ws, i) => { for (let j = 0; j < ws.length; j++) if (src[i + j] !== ws[j]) return false; return true; };
  function dicoSlot(o) {
    const t = libToks(o.lib).map(x => x.n);
    const ref = libToks(String(o.txt || "").split(",")[3] || "").map(x => x.n);
    const head = deacc(up(o.lib)).replace(/\d{1,2}[\/.-]\d{1,2}([\/.-]\d{2,4})?/g, " ").replace(/[^A-Z&]+/g, " ").split(" ").filter(w => w && !STOPW.has(w) || w === "LA" || w === "U");
    const brand = ws => matchAt(head, ws, 0) || ws.length === 1 && t[0] === ws[0];
    for (const [ws, slot] of DICO_ENTRIES) if (ws.length > 1 && brand(ws)) return slot;
    for (const [ws, slot] of DICO_ENTRIES) if (ws.length === 1 && ANYWHERE.has(ws[0]) && (t.includes(ws[0]) || ref.includes(ws[0]))) return slot;
    for (const [ws, slot] of DICO_ENTRIES) if (ws.length === 1 && !ANYWHERE.has(ws[0]) && brand(ws)) return slot;
    return null;
  }

  // Learns from already classified ops (naive Bayes on words + exact merchant memory)
  function learn(S, cls) {
    const comp = up(S.settings.compte), docs = {}, byKey = {};
    S.ops.forEach((o, i) => {
      const p = cls[i]; if (!p || p === A_CLASSER || p === AUTRE || up(o.acc) !== comp) return;
      const k = merchantKey(o) + (o.amt > 0 ? "+" : "");
      (byKey[k] = byKey[k] || {})[p] = (byKey[k][p] || 0) + 1;
      const id = p + "\u0001" + up(o.lib) + "\u0001" + (o.amt > 0);
      (docs[id] = docs[id] || { p, o, n: 0 }).n++;
    });
    const cnt = {}, tot = {}, nd = {}, vocab = new Set();
    for (const d of Object.values(docs)) {
      const w = 1 + Math.log(d.n), p = d.p;
      cnt[p] = cnt[p] || {}; nd[p] = (nd[p] || 0) + w;
      for (const f of feats(d.o)) { cnt[p][f] = (cnt[p][f] || 0) + w; tot[p] = (tot[p] || 0) + w; if (f[0] === "w") vocab.add(f); }
    }
    return { cnt, tot, nd, vocab, byKey, V: vocab.size + 50, slots: slotPostes(S.postes), types: Object.fromEntries(S.postes.map(p => [p.nom, p.type])) };
  }
  function feats(o) {
    const f = libToks(o.lib).map(x => "w:" + x.n);
    f.push("k:" + opKind(o), "s:" + (o.amt > 0 ? "+" : "-"), "a:" + Math.round(Math.log2(Math.abs(o.amt) + 1)));
    return f;
  }
  const signOk = (M, p, amt) => (M.types[p] === "rev") === (amt > 0) || (M.types[p] !== "rev" && amt > 0 && M.types[p] !== "epa");
  let NBMIN = 0.6;
  function suggest(M, o) {
    const k = merchantKey(o) + (o.amt > 0 ? "+" : ""), seen = M.byKey[k];
    if (seen) {
      const e = Object.entries(seen).filter(([p]) => signOk(M, p, o.amt)).sort((a, b) => b[1] - a[1]), n = e.reduce((s, x) => s + x[1], 0);
      if (e.length && e[0][1] / n >= 0.75) return { p: e[0][0], c: 0.95, src: "appris" };
    }
    const sl = dicoSlot(o);
    if (sl && M.slots[sl] && signOk(M, M.slots[sl], o.amt)) return { p: M.slots[sl], c: o.amt > 0 && M.types[M.slots[sl]] !== "rev" ? 0.6 : 0.85, src: "connu" };
    const F = feats(o);
    if (!F.some(f => M.vocab.has(f))) return null;
    let best = null, sc = [];
    for (const p in M.cnt) {
      if (!signOk(M, p, o.amt)) continue;
      let s = 0.5 * Math.log(M.nd[p]);
      for (const f of F) if (f[0] !== "w" || M.vocab.has(f)) s += Math.log(((M.cnt[p][f] || 0) + 0.3) / (M.tot[p] + 0.3 * M.V));
      sc.push([p, s]);
    }
    if (!sc.length) return null;
    const mx = Math.max(...sc.map(x => x[1])), z = sc.reduce((a, x) => a + Math.exp(x[1] - mx), 0);
    sc.sort((a, b) => b[1] - a[1]); best = sc[0];
    const pr = 1 / z;
    return pr >= NBMIN ? { p: best[0], c: Math.min(0.8, pr * 0.85), src: "proche" } : null;
  }
  // Groups ops still "À classer" by merchant, with a suggested poste and a rule keyword
  function groupsToClassify(S, cls, M) {
    const g = {}, pend = [];
    cls.forEach((p, i) => { if (p === A_CLASSER) pend.push({ i, t: up(S.ops[i].txt || S.ops[i].lib) }); });
    S.ops.forEach((o, i) => {
      if (cls[i] !== A_CLASSER) return;
      const k = merchantKey(o) + (o.amt > 0 ? " +" : "");
      (g[k] = g[k] || { key: k, idx: [], tot: 0 }).idx.push(i); g[k].tot += o.amt;
    });
    const out = Object.values(g).map(G => {
      const ops = G.idx.map(i => S.ops[i]), votes = {};
      let srcs = {};
      for (const o of ops) { const s = suggest(M, o); if (s) { votes[s.p] = (votes[s.p] || 0) + s.c; srcs[s.p] = srcs[s.p] || s.src; } }
      const e = Object.entries(votes).sort((a, b) => b[1] - a[1]);
      if (e.length && e[0][1] / ops.length >= 0.4) { G.p = e[0][0]; G.c = e[0][1] / ops.length; G.src = srcs[G.p]; }
      const ds = ops.map(o => o.d).sort(); G.from = ds[0]; G.to = ds[ds.length - 1]; G.lib = ops[0].lib; G.kind = opKind(ops[0]);
      // the rule must not catch other unclassified ops (supermarket vs its fuel station, salary vs canteen)
      const mine = new Set(G.idx);
      G.kw = ruleKw(ops, pend.filter(x => !mine.has(x.i)).map(x => x.t));
      return G;
    });
    return out.sort((a, b) => b.idx.length - a.idx.length || Math.abs(b.tot) - Math.abs(a.tot));
  }
  // Keyword that every op of the group contains (anchored at label start, ended by a separator when possible)
  function ruleKw(ops, others) {
    const t = libToks(ops[0].lib); if (!t.length) return null;
    const lib0 = up(ops[0].lib), s0 = lib0.indexOf(t[0].w), e0 = s0 + t[0].w.length;
    const one = t[0].w;
    let two = null;
    if (t[1]) { const s1 = lib0.indexOf(t[1].w, e0); if (s1 > 0 && s1 - e0 <= 5) two = lib0.slice(s0, s1 + t[1].w.length); }
    const brand = !GENERIC.has(t[0].n) && t[0].n.length >= 4;
    const all = kw => ops.every(o => up(o.txt || o.lib).includes(kw));
    for (const c of brand ? [one, two] : [two, one]) {
      if (!c || c === one && !brand && !ANYWHERE.has(t[0].n)) continue;
      const pre = s0 === 0 ? "," : "";
      for (const suf of [" ", ",", "-", ""]) {
        const kw = pre + c + suf;
        if (!suf && c.length < 6 && !(pre && two === c)) continue;
        if (kw.replace(/[ ,-]/g, "").length < (pre ? 3 : 4)) continue;
        if (all(kw) && !(others || []).some(x => x.includes(kw))) return kw;
      }
    }
    return null;
  }
  return { addMonth, addDays, suggestPrevus, detectAbos, evalExpr, opParts, toN26, HB_DEFAULT, A_CLASSER, AUTRE, ABO_POSTE, FREQ, r2, up, pad, ym, aboMensuel, compileRules, posteAuto, classify, prevuOf, budget, releveMonths, patri, patriSerie, peaSerie, parseCSV, csvToOps, opKey, dedupe, merchantKey, learn, suggest, groupsToClassify, dicoSlot, libToks, ruleKw };
})();


const VAULT = (() => {
  const ALPH = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const AAD = new TextEncoder().encode("mes-finances/v1");
  function genKey(n = 50) {
    const out = [];
    while (out.length < n) for (const x of crypto.getRandomValues(new Uint8Array(64))) if (x < 248 && out.length < n) out.push(ALPH[x % 62]);
    return out.join("");
  }
  function b64(u8) { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
  function unb64(s) { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
  const newSalt = () => b64(crypto.getRandomValues(new Uint8Array(16)));
  const clean = k => String(k || "").replace(/\s+/g, "");
  async function derive(keyStr, saltB64, it) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(clean(keyStr)), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: unb64(saltB64), iterations: it }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async function pipe(u8, stream) { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(stream)).arrayBuffer()); }
  async function seal(key, obj) {
    let u8 = new TextEncoder().encode(JSON.stringify(obj)), z = 0;
    if (typeof CompressionStream !== "undefined") { try { u8 = await pipe(u8, new CompressionStream("gzip")); z = 1; } catch (e) { } }
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: AAD }, key, u8));
    return { iv: b64(iv), z, ct: b64(ct) };
  }
  async function open(key, ivB64, z, ctB64) {
    let pt;
    try { pt = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(ivB64), additionalData: AAD }, key, unb64(ctB64))); }
    catch (e) { const er = new Error("Clé incorrecte"); er.code = "badkey"; throw er; }
    if (z) pt = await pipe(pt, new DecompressionStream("gzip"));
    return JSON.parse(new TextDecoder().decode(pt));
  }
  return { genKey, derive, seal, open, newSalt, clean, IT: 310000 };
})();


{
const C = CORE;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const F2 = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const F0 = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const FP = new Intl.NumberFormat("fr-FR", { style: "percent", maximumFractionDigits: 1 });
const eur = (v, d = 2) => v == null || v === "" || !isFinite(v) ? "–" : (d ? F2 : F0).format(Math.abs(v) < 0.005 ? 0 : v).replace("-", "−");
const sgn = (v, d = 0) => v == null || !isFinite(v) ? "–" : (v > 0 ? "+" : v < 0 ? "−" : "") + eur(Math.abs(v), d);
const FP2 = new Intl.NumberFormat("fr-FR", { style: "percent", maximumFractionDigits: 2 });
const pct = v => v == null || !isFinite(v) ? "–" : (Math.abs(v) < 0.1 ? FP2 : FP).format(v).replace("-", "−");
const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const MC = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const mName = m => cap(MOIS[+m.slice(5, 7) - 1]) + " " + m.slice(0, 4);
const pad = C.pad;
const todayISO = () => { const t = new Date(); return t.getFullYear() + "-" + pad(t.getMonth() + 1) + "-" + pad(t.getDate()); };
const thisMonth = () => todayISO().slice(0, 7);
const addM = (m, k) => { let y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + k; y += Math.floor(mo / 12); mo = ((mo % 12) + 12) % 12; return y + "-" + pad(mo + 1); };
const dFR = d => d.slice(8, 10) + "/" + d.slice(5, 7);
const dFull = d => d.slice(8, 10) + "/" + d.slice(5, 7) + "/" + d.slice(0, 4);
const num = s => C.evalExpr(s);
const TYPES = { rev: "Revenus", fix: "Charges fixes", var: "Dépenses variables", epa: "Épargne" };
const TCOL = { rev: "var(--rev)", fix: "var(--dep)", var: "var(--dep)", epa: "var(--epa)" };
const CATS = { liq: "Liquidités", pla: "Placements", bie: "Biens", det: "Dettes" };
const CCOL = { liq: "var(--rev)", pla: "var(--epa)", bie: "var(--bie)", det: "var(--neg)" };
const FREQS = Object.keys(C.FREQ);
const DEF_POSTES = [["Salaire net","rev"],["Primes / 13e mois / intéressement","rev"],["Aides (APL, prime d'activité…)","rev"],["Remboursements (frais pro, santé…)","rev"],["Autres revenus (ventes, cadeaux…)","rev"],["Loyer / crédit immobilier","fix"],["Charges logement (eau, électricité, chauffage)","fix"],["Assurances (habitation, auto, mutuelle)","fix"],["Internet / téléphone","fix"],["Abonnements (streaming, sport…)","fix"],["Crédits en cours (auto, conso…)","fix"],["Impôts et taxes (taxe foncière…)","fix"],["Courses alimentaires","var"],["Carburant / transports","var"],["Entretien véhicule","var"],["Restaurants / sorties","var"],["Loisirs / hobbies","var"],["Vêtements","var"],["Santé (reste à charge)","var"],["Cadeaux","var"],["Vacances / voyages","var"],["Divers / imprévus","var"],["Livret A / LDDS","epa"],["PEA","epa"],["Assurance-vie","epa"],["Épargne salariale (PEE…)","epa"],["Épargne projet (apport, voyage…)","epa"]];
const DEF_ITEMS = [["Compte(s) courant(s)","liq"],["Livret A","liq"],["LDDS","liq"],["Autres livrets (LEP, CEL…)","liq"],["PEA (valorisation)","pla"],["Assurance-vie","pla"],["PER","pla"],["Épargne salariale (PEE, PERCOL…)","pla"],["Crypto / autres placements","pla"],["Résidence principale (valeur estimée)","bie"],["Autre immobilier / terrain","bie"],["Véhicule (valeur estimée)","bie"],["Autres biens de valeur","bie"],["Crédit immobilier","det"],["Crédit auto","det"],["Prêt étudiant","det"],["Autres crédits","det"]];
const ICON = {
  warn: '<svg viewBox="0 0 20 20"><path d="M10 2 1.5 17h17z" fill="var(--dep)"/><path d="M10 7.5v4.5M10 14.2v.3" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg>',
  info: '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="8.5" fill="var(--rev)"/><path d="M10 9v5M10 6.2v.3" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg>',
  bad: '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="8.5" fill="var(--neg)"/><path d="M6.5 10h7" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/></svg>',
  ok: '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="8.5" fill="var(--epa)"/><path d="m6 10.2 2.6 2.6L14 7.5" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>'
};

function emptyState() {
  return { v: 2, clotures: {}, settings: { compte: "Compte courant", seuil: 1500 }, postes: DEF_POSTES.map(([nom, type]) => ({ nom, type })), hb: C.HB_DEFAULT, rules: [], ops: [], prevu: {}, overrides: {}, items: DEF_ITEMS.map(([nom, cat], i) => ({ id: "i" + (i + 1), nom, cat })), releves: {}, peaVers: {}, abos: [], objectifs: [] };
}
function normalize(d) {
  const b = emptyState(), S = Object.assign(b, d && typeof d === "object" ? d : {});
  S.settings = Object.assign({ compte: "Compte courant", seuil: 1500 }, S.settings || {});
  for (const k of ["postes", "rules", "ops", "items", "abos", "objectifs"]) if (!Array.isArray(S[k])) S[k] = emptyState()[k];
  for (const k of ["prevu", "overrides", "releves", "peaVers", "clotures"]) if (!S[k] || typeof S[k] !== "object" || Array.isArray(S[k])) S[k] = {};
  let fixed = 0, dropped = 0;
  S.ops = S.ops.filter(o => o && isFinite(o.amt)).map(o => {
    const m = String(o.d || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) { dropped++; return null; }
    let mo = +m[2], da = +m[3];
    if (mo > 12 && da >= 1 && da <= 12) { const t = mo; mo = da; da = t; fixed++; }
    if (mo < 1 || mo > 12 || da < 1 || da > 31) { dropped++; return null; }
    return { ...o, d: m[1] + "-" + pad(mo) + "-" + pad(da), lib: String(o.lib ?? ""), acc: String(o.acc ?? ""), txt: String(o.txt ?? "") };
  }).filter(Boolean);
  REPAIR = fixed || dropped ? { fixed, dropped } : null;
  S.hb = S.hb || C.HB_DEFAULT;
  if (!Array.isArray(S.aboIgnored)) S.aboIgnored = [];
  return S;
}
const looksLike = d => d && typeof d === "object" && Array.isArray(d.ops) && Array.isArray(d.postes);

/* ---------- state ---------- */
let S = null, CLS = [], BC = {}, MONTHS = [], AUTO = null, DET = null, REPAIR = null, HIDC = null;
const CFG = window.FIN_CONFIG || {};
let sb = null, user = null, remoteMeta = null, hasRow = false, lastRow = null;
let KEY = null, SALT = null, IT = VAULT.IT, baseRev = 0, REMEMBER = false;
let phase = "loading", dirty = false, ver = 0, saving = null, saveTimer = null, conflict = false, lastSaved = null, idleTimer = null;
const DEV = "d" + Math.random().toString(36).slice(2, 10);
const UI = { month: null, year: null, bm: undefined, editPrev: false, bopen: new Set(), amore: false, dmore: false, more: false, ops: { m: "", p: "", q: "", other: false, n: 80 }, rel: null, rq: "", cl: null, kpT: null };
let setupKey = "", setupData = null;
const TOUCH = matchMedia("(pointer:coarse)").matches;

function recompute() {
  CLS = C.classify(S); BC = {}; AUTO = null; DET = null; HIDC = null;
  const c = C.up(S.settings.compte), ms = new Set();
  for (const o of S.ops) if (C.up(o.acc) === c) ms.add(o.d.slice(0, 7));
  MONTHS = [...ms].sort();
}
const bud = y => BC[y] || (BC[y] = C.budget(S, String(y), CLS, todayISO()));
const ptype = nom => (S.postes.find(p => p.nom === nom) || {}).type;
const years = () => { const s = new Set([thisMonth().slice(0, 4), ...MONTHS.map(m => m.slice(0, 4)), ...Object.keys(S.prevu)]); return [...s].sort(); };
const defMonth = () => {
  const t = thisMonth(), p = addM(t, -1); if (!MONTHS.length) return t;
  if (MONTHS.includes(t) && (bud(t.slice(0, 4)).tot.rev[+t.slice(5, 7) - 1] > 0 || !MONTHS.includes(p))) return t;
  return MONTHS.includes(p) ? p : MONTHS[MONTHS.length - 1];
};
function autoOf(i) {
  if (!AUTO) AUTO = C.compileRules(S.rules);
  const o = S.ops[i];
  if (C.up(o.acc) !== C.up(S.settings.compte)) return C.AUTRE;
  return C.posteAuto(o.txt || o.lib, AUTO);
}
function changed(reclass) { if (reclass) recompute(); else { BC = {}; DET = null; HIDC = null; } markDirty(); render(); }
// Postes with no operation in the last 12 months and no planned amount from this year on are hidden from lists
const hidden = () => S.settings.allPostes ? new Set() : unused();
function unused() {
  if (HIDC) return HIDC;
  const set = new Set(); HIDC = set;
  const from = addM(thisMonth(), -11), y0 = thisMonth().slice(0, 4), used = new Set();
  S.ops.forEach((o, i) => { if (o.d.slice(0, 7) >= from) used.add(CLS[i]); });
  for (const y of Object.keys(S.prevu || {})) if (y >= y0) for (const [k, v] of Object.entries(S.prevu[y] || {})) if (v != null && v !== "" && Number(v)) used.add(k);
  if (S.abos.some(a => a.actif)) used.add(C.ABO_POSTE);
  for (const p of S.postes) if (!used.has(p.nom)) set.add(p.nom);
  return set;
}
/* ---------- small UI helpers ---------- */
let toastT;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), 2600); }
let MH = null;
function modal(html, handler) { $("#mbody").innerHTML = html; $("#modal").hidden = false; MH = handler || null; const f = $("#mbody").querySelector("[autofocus]"); if (f) f.focus(); }
function closeModal() { $("#modal").hidden = true; $("#mbody").innerHTML = ""; MH = null; }
function ask(title, text, ok, danger) {
  return new Promise(res => {
    modal(`<h2>${esc(title)}</h2><p>${text}</p><div class="foot"><button class="btn" data-m="no">Annuler</button><button class="btn p${danger ? " d" : ""}" data-m="yes" autofocus>${esc(ok)}</button></div>`,
      a => { if (a === "yes" || a === "no") { closeModal(); res(a === "yes"); } });
  });
}
function status(s, extra) {
  const el = $("#stat"); el.dataset.s = s;
  $("#statT").textContent = { saved: "Enregistré", saving: "Enregistrement…", pending: "Modifié", error: "Erreur d'enregistrement", conflict: "Conflit" }[s] || "";
  el.title = extra || (lastSaved ? "Dernier enregistrement : " + new Date(lastSaved).toLocaleString("fr-FR") : "");
}
function posteOpts(sel, withHB = true) {
  let h = "";
  for (const t of ["rev", "fix", "var", "epa"]) {
    h += `<optgroup label="${TYPES[t]}">` + S.postes.filter(p => p.type === t && (p.nom === sel || !hidden().has(p.nom))).map(p => `<option value="${esc(p.nom)}"${p.nom === sel ? " selected" : ""}>${esc(p.nom)}</option>`).join("") + "</optgroup>";
  }
  if (withHB) h += `<option value="${esc(S.hb)}"${sel === S.hb ? " selected" : ""}>${esc(S.hb)}</option>`;
  return h;
}

/* ---------- storage on this device (non-extractable key) ---------- */
const IDB = {
  db() { return new Promise((res, rej) => { let r; try { r = indexedDB.open("mes-finances", 1); } catch (e) { return rej(e); } r.onupgradeneeded = () => r.result.createObjectStore("k"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); setTimeout(() => rej(new Error("idb timeout")), 3000); }); },
  async get(k) { try { const d = await IDB.db(); return await new Promise(res => { const q = d.transaction("k").objectStore("k").get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(undefined); }); } catch (e) { return undefined; } },
  async set(k, v) { try { const d = await IDB.db(); await new Promise((res, rej) => { const t = d.transaction("k", "readwrite"); t.objectStore("k").put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); }); return true; } catch (e) { return false; } },
  async del(k) { try { const d = await IDB.db(); await new Promise(res => { const t = d.transaction("k", "readwrite"); t.objectStore("k").delete(k); t.oncomplete = res; t.onerror = res; }); } catch (e) { } }
};
const idbName = () => "vault:" + (user ? user.id : "");

/* ---------- vault I/O (Supabase: one encrypted row per user, optimistic versioning) ---------- */
const metaOf = row => row ? Object.assign({}, row.meta, { rev: row.rev, updated_at: row.updated_at }) : null;
async function fetchRow(full) {
  const { data, error } = await sb.from("vault").select(full ? "rev,meta,ct,updated_at" : "rev,meta,updated_at").eq("user_id", user.id).maybeSingle();
  if (error) throw error;
  if (full) lastRow = data;
  hasRow = !!data;
  return data;
}
async function readVault(key) {
  let row = lastRow;
  if (!row || !remoteMeta || row.rev !== remoteMeta.rev) row = await fetchRow(true);
  if (!row) { const e = new Error("missing"); e.code = "missing"; throw e; }
  remoteMeta = metaOf(row);
  return VAULT.open(key, row.meta.iv, row.meta.z, row.ct);
}
function markDirty() { dirty = true; ver++; status("pending"); clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 1200); }
async function saveNow() {
  clearTimeout(saveTimer);
  if (saving) { await saving.catch(() => { }); if (!dirty) return; }
  if (!KEY || !S) return;
  saving = (async () => {
    if (conflict) { status("conflict"); return; }
    const myVer = ver;
    status("saving");
    try {
      const sealed = await VAULT.seal(KEY, S);
      const meta = { v: 2, kdf: "PBKDF2-SHA256", it: IT, salt: SALT, iv: sealed.iv, z: sealed.z, at: new Date().toISOString(), dev: DEV };
      const rev = baseRev + 1;
      let res;
      if (!hasRow) res = await sb.from("vault").insert({ user_id: user.id, rev, meta, ct: sealed.ct }).select("rev,updated_at");
      else res = await sb.from("vault").update({ rev, meta, ct: sealed.ct, updated_at: meta.at }).eq("user_id", user.id).eq("rev", baseRev).select("rev,updated_at");
      if (res.error && res.error.code !== "23505") throw res.error;
      if (res.error || !res.data || !res.data.length) {
        const row = await fetchRow(false); remoteMeta = metaOf(row); showConflict(); return;
      }
      hasRow = true; baseRev = rev; lastSaved = meta.at; remoteMeta = Object.assign({}, meta, { rev });
      lastRow = { rev, meta, ct: sealed.ct, updated_at: meta.at };
      if (ver === myVer) dirty = false;
      status(dirty ? "pending" : "saved");
      if (dirty) saveTimer = setTimeout(saveNow, 1200);
    } catch (e) {
      const auth = e && (e.status === 401 || /jwt|token/i.test(e.message || ""));
      status("error", auth ? "Session expirée" : "Réessaie dans un instant");
      toast(auth ? "Session expirée : reconnecte-toi." : "Enregistrement impossible pour le moment, nouvel essai bientôt.");
      clearTimeout(saveTimer); if (!auth) saveTimer = setTimeout(saveNow, 15000);
      throw e;
    }
  })();
  try { await saving; } finally { saving = null; }
}
function showConflict() {
  conflict = true; status("conflict");
  $("#banner").innerHTML = `<div class="banner"><b>Tes données ont été modifiées sur un autre appareil.</b><span class="mut">Tes derniers changements ici ne sont pas enregistrés.</span><button class="btn" id="cfLoad">Charger la version de l'autre appareil</button><button class="btn" id="cfKeep">Garder la mienne</button></div>`;
}
async function onRemoteChange(m) {
  if (m.salt !== SALT) { await lock("La clé a été changée sur un autre appareil. Saisis la nouvelle clé."); return; }
  if (dirty || saving) { showConflict(); return; }
  try { const d = await readVault(KEY); S = normalize(d); baseRev = remoteMeta.rev; lastSaved = remoteMeta.at; recompute(); render(); toast("Mis à jour depuis un autre appareil"); }
  catch (e) { showConflict(); }
}
let lastCheck = 0;
async function checkRemote() {
  if (phase !== "app" || !sb || Date.now() - lastCheck < 20000) return;
  lastCheck = Date.now();
  try { const row = await fetchRow(false); const m = metaOf(row); if (m && m.rev !== baseRev && m.dev !== DEV) { remoteMeta = m; onRemoteChange(m); } } catch (e) { }
}
/* ---------- gate screens ---------- */
const LOCKART = '<svg class="lockart" viewBox="0 0 64 64" aria-hidden="true"><rect x="4" y="5" width="56" height="50" rx="13" fill="var(--ink)"/><rect x="10" y="11" width="44" height="38" rx="8" fill="none" stroke="var(--bg)" stroke-opacity=".22" stroke-width="2"/><circle cx="32" cy="30" r="11.5" fill="none" stroke="var(--bg)" stroke-width="3"/><circle cx="32" cy="30" r="3" fill="var(--bg)"/><path d="M32 18.5v4M32 37.5v4M20.5 30h4M39.5 30h4" stroke="var(--bg)" stroke-width="3" stroke-linecap="round"/><rect x="13" y="21" width="4" height="10" rx="2" fill="var(--rev)"/><rect x="47" y="26" width="4" height="10" rx="2" fill="var(--epa)"/><rect x="12" y="54" width="9" height="5" rx="2" fill="var(--ink)"/><rect x="43" y="54" width="9" height="5" rx="2" fill="var(--ink)"/></svg>';
function showGate(html) {
  document.body.classList.remove("in-app");
  $("#app").hidden = true; $("#bnav").hidden = true; $("#tabs").hidden = true; $("#stat").hidden = true; $("#lockB").hidden = true; if ($("#gearB")) $("#gearB").hidden = true;
  const g = $("#gate"); g.hidden = false; g.innerHTML = `<div class="gcard">${html}</div>`;
  const f = g.querySelector("[autofocus]"); if (f) f.focus();
}
function gateMsg(title, text) { phase = "msg"; showGate(`${LOCKART}<h1>${esc(title)}</h1><p class="lead">${text}</p>`); }
function gateLogin(msg, signup) {
  phase = "login";
  showGate(`${LOCKART}<h1>${signup ? "Créer ton compte" : "Connexion"}</h1>
  <p class="lead">${signup ? "Une seule fois. Tu recevras un e-mail pour confirmer ton adresse." : "Ton identifiant ouvre le stockage. Ta clé de 50 caractères déchiffrera ensuite tes données."}</p>
  <form id="lform" autocomplete="on">
   <label for="lmail" style="display:block;font-weight:600;margin-top:20px">E-mail</label><input class="in" id="lmail" name="email" type="email" autocomplete="username" autocapitalize="off" spellcheck="false" required autofocus>
   <label for="lpass" style="display:block;font-weight:600;margin-top:14px">Mot de passe</label><input class="in" id="lpass" name="password" type="password" autocomplete="${signup ? "new-password" : "current-password"}" minlength="${signup ? 10 : 1}" required>
   ${signup ? '<p class="mut" style="font-size:14px">10 caractères minimum. Ce mot de passe est différent de ta clé de chiffrement.</p>' : ""}
   <div class="row"><button class="btn p" type="submit" id="lgo" data-signup="${signup ? 1 : ""}">${signup ? "Créer le compte" : "Se connecter"}</button></div>
  </form>
  <p id="lerr" class="err">${msg ? esc(msg) : ""}</p>
  <p class="mut" style="font-size:14px;margin-top:18px">${signup ? '<button class="btn" type="button" id="lswitch" data-to="login">J\'ai déjà un compte</button>' : '<button class="btn" type="button" id="lswitch" data-to="signup">Créer mon compte</button>'}</p>`);
}
const authErr = e => {
  const m = (e && e.message) || "";
  if (/invalid login/i.test(m)) return "E-mail ou mot de passe incorrect.";
  if (/not confirmed/i.test(m)) return "Adresse pas encore confirmée : clique le lien reçu par e-mail.";
  if (/signups? not allowed|signup is disabled/i.test(m)) return "Les inscriptions sont fermées sur ce site.";
  if (/already registered/i.test(m)) return "Ce compte existe déjà : connecte-toi.";
  if (/rate limit/i.test(m)) return "Trop d'essais. Attends quelques minutes.";
  if (/password/i.test(m)) return "Mot de passe refusé : " + m;
  return "Connexion impossible pour le moment. Vérifie ton réseau.";
};
async function doLogin(signup) {
  const email = $("#lmail").value.trim(), password = $("#lpass").value, b = $("#lgo");
  b.disabled = true; b.innerHTML = '<span class="spin"></span>' + (signup ? "Création…" : "Connexion…");
  try {
    if (signup) {
      const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
      if (error) throw error;
      if (!data.session) return gateMsg("Vérifie ta boîte mail", `Un lien de confirmation a été envoyé à ${esc(email)}. Clique-le, puis reviens ici pour te connecter.`);
      user = data.session.user;
    } else {
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      user = data.user;
    }
    afterLogin();
  } catch (e) { b.disabled = false; b.textContent = signup ? "Créer le compte" : "Se connecter"; $("#lerr").textContent = authErr(e); }
}
function gateSetup(reset) {
  phase = "setup"; if (!setupKey) setupKey = VAULT.genKey(50);
  showGate(`${LOCKART}<h1>${reset ? "Recréer le coffre" : "Ton coffre financier"}</h1>
  <p class="lead">Tout est chiffré dans ce navigateur (AES-256) avant d'être envoyé. Sans la clé ci-dessous, personne ne peut lire tes données : ni Supabase, ni GitHub, ni Claude.</p>
  <h2>1. Ta clé de 50 caractères</h2>
  <div class="keybox" id="keybox">${esc(setupKey.match(/.{1,10}/g).join(" "))}</div>
  <div class="row"><button class="btn p" id="kcopy">Copier la clé</button><button class="btn" id="kregen">Générer une autre clé</button></div>
  <label class="chk"><input type="checkbox" id="kok"><span>J'ai rangé cette clé en lieu sûr (gestionnaire de mots de passe, trousseau iCloud…). Perdue, elle ne peut pas être récupérée.</span></label>
  <h2>2. Tes données de départ</h2>
  <div class="row"><label class="btn filebtn">Importer une sauvegarde (.json)<input type="file" id="sfile" accept=".json,application/json"></label></div>
  <p id="sinfo" class="mut">${setupData ? esc(dataInfo(setupData)) : "Aucun fichier choisi."}</p>
  <label class="chk"><input type="checkbox" id="sempty"><span>Commencer avec un coffre vide</span></label>
  <h2>3. Cet appareil</h2>
  <label class="chk"><input type="checkbox" id="srem"><span>Se souvenir de la clé sur cet appareil (seulement sur ton téléphone ou ton Mac perso)</span></label>
  ${reset ? '<p class="err">Le coffre actuel sera remplacé et ne pourra plus être lu.</p>' : ""}
  <div class="row"><button class="btn p" id="screate" disabled>Créer le coffre</button></div><p id="serr" class="err"></p>`);
}
const dataInfo = d => `${(d.ops || []).length.toLocaleString("fr-FR")} opérations, ${(d.rules || []).length} mots-clés, ${Object.keys(d.releves || {}).length} relevé(s) de patrimoine, ${(d.abos || []).length} abonnement(s)`;
function setupReady() { const ok = $("#kok")?.checked && (setupData || $("#sempty")?.checked); const b = $("#screate"); if (b) b.disabled = !ok; }
function gateUnlock(msg) {
  phase = "unlock";
  const at = remoteMeta && remoteMeta.at ? new Date(remoteMeta.at).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" }) : "";
  showGate(`${LOCKART}<h1>Mes finances</h1><p class="lead">Coffre chiffré${at ? ", modifié le " + esc(at) : ""}.</p>
  <form id="uform" autocomplete="on"><input type="text" name="username" autocomplete="username" value="Clé Mes finances" hidden>
  <label for="ukey" style="display:block;font-weight:600;margin-top:22px">Clé de déverrouillage</label>
  <div class="pw"><input class="in" id="ukey" name="password" type="password" autocomplete="current-password" spellcheck="false" autocapitalize="off" autocorrect="off" autofocus><button type="button" class="btn" id="ushow">Afficher</button></div>
  <label class="chk"><input type="checkbox" id="urem"><span>Se souvenir sur cet appareil (personnel uniquement)</span></label>
  <div class="row"><button class="btn p" id="uopen" type="submit">Déverrouiller</button>${REMEMBER ? '<button class="btn" type="button" id="uremb">Ouvrir avec la clé mémorisée</button>' : ""}</div></form>
  <p id="uerr" class="err">${msg ? esc(msg) : ""}</p>
  <details style="margin-top:18px"><summary class="mut">Clé perdue ? Autre compte ?</summary><p class="mut">Sans la clé, les données ne peuvent pas être déchiffrées. Tu peux recréer un coffre à partir d'une sauvegarde exportée.</p><div class="row"><button class="btn d" id="ureset" type="button">Recréer un coffre</button><button class="btn" id="ulogout" type="button">Se déconnecter</button></div></details>`);
}
async function doUnlock(keyStr, rem) {
  const k = VAULT.clean(keyStr);
  if (k.length < 10) { $("#uerr").textContent = "Colle ta clé de 50 caractères."; return; }
  const b = $("#uopen"); b.disabled = true; b.innerHTML = '<span class="spin"></span>Déverrouillage…';
  try {
    const m = remoteMeta, key = await VAULT.derive(k, m.salt, m.it || VAULT.IT);
    const d = await readVault(key);
    if (rem) { if (await IDB.set(idbName(), { salt: m.salt, key })) REMEMBER = true; }
    startApp(d, key, remoteMeta);
  } catch (e) {
    b.disabled = false; b.textContent = "Déverrouiller";
    $("#uerr").textContent = e.code === "badkey" ? "Clé incorrecte." : "Lecture impossible pour le moment. Réessaie.";
  }
}
async function tryRemembered() {
  const r = await IDB.get(idbName());
  if (r && r.key && remoteMeta && r.salt === remoteMeta.salt) {
    try { const d = await readVault(r.key); REMEMBER = true; return startApp(d, r.key, remoteMeta); }
    catch (e) { if (e.code === "badkey") await IDB.del(idbName()); }
  } else REMEMBER = false;
  gateUnlock();
}
async function createVault() {
  const b = $("#screate"); b.disabled = true; b.innerHTML = '<span class="spin"></span>Chiffrement…';
  try {
    const salt = VAULT.newSalt(), key = await VAULT.derive(setupKey, salt, VAULT.IT);
    S = normalize(setupData || emptyState()); delete S.source;
    KEY = key; SALT = salt; IT = VAULT.IT; conflict = false;
    const row = await fetchRow(false); baseRev = row ? row.rev : 0;
    dirty = true; ver++;
    await saveNow();
    if (conflict || dirty) throw new Error("not saved");
    if ($("#srem")?.checked && await IDB.set(idbName(), { salt, key })) REMEMBER = true;
    setupKey = ""; setupData = null;
    enterApp();
    toast("Coffre créé et chiffré");
  } catch (e) {
    clearTimeout(saveTimer); dirty = false; conflict = false; KEY = null; S = null;
    b.disabled = false; b.textContent = "Créer le coffre";
    $("#serr").textContent = "La création a échoué. Réessaie dans un instant.";
  }
}
function startApp(d, key, m) {
  S = normalize(d); KEY = key; SALT = m.salt; IT = m.it || VAULT.IT; baseRev = m.rev; lastSaved = m.at; dirty = false; conflict = false;
  enterApp();
  if (REPAIR) { const r = REPAIR; REPAIR = null; markDirty(); toast(`${r.fixed ? r.fixed + " date" + (r.fixed > 1 ? "s" : "") + " d'opération corrigée" + (r.fixed > 1 ? "s" : "") : ""}${r.fixed && r.dropped ? ", " : ""}${r.dropped ? r.dropped + " opération" + (r.dropped > 1 ? "s" : "") + " illisible" + (r.dropped > 1 ? "s" : "") + " retirée" + (r.dropped > 1 ? "s" : "") : ""}`); }
}
function enterApp() {
  recompute(); phase = "app";
  $("#gate").hidden = true; $("#gate").innerHTML = "";
  $("#app").hidden = false; $("#bnav").hidden = false; $("#tabs").hidden = false; $("#stat").hidden = false; $("#lockB").hidden = false; if ($("#gearB")) $("#gearB").hidden = false;
  document.body.classList.add("in-app"); $("#banner").innerHTML = "";
  status(dirty ? "pending" : "saved"); bumpIdle(); LASTV = null; render(); window.scrollTo(0, 0);
}
async function lock(msg) {
  if (dirty) { try { await saveNow(); } catch (e) { } }
  S = null; KEY = null; CLS = []; BC = {}; closeModal(); clearTimeout(idleTimer); UI.cl = null;
  gateUnlock(msg);
}
async function logout() {
  if (dirty) { try { await saveNow(); } catch (e) { } }
  await IDB.del(idbName()); REMEMBER = false;
  S = null; KEY = null; CLS = []; BC = {}; closeModal(); clearTimeout(idleTimer); lastRow = null; remoteMeta = null;
  try { await sb.auth.signOut(); } catch (e) { }
  user = null; gateLogin();
}
function bumpIdle() { clearTimeout(idleTimer); if (phase === "app" && !REMEMBER) idleTimer = setTimeout(() => lock("Verrouillé après 15 minutes d'inactivité."), 15 * 60 * 1000); }

/* ---------- boot ---------- */
async function afterLogin() {
  phase = "loading";
  showGate('<span class="spin"></span>Ouverture du coffre…');
  try { const row = await fetchRow(true); remoteMeta = metaOf(row); }
  catch (e) { return gateMsg("Stockage injoignable", "La lecture du coffre a échoué. Vérifie ton réseau. Si tu n'as pas ouvert l'appli depuis plus d'une semaine, ton projet Supabase gratuit est peut-être en pause : relance-le depuis supabase.com (Resume project), puis recharge la page."); }
  if (!remoteMeta) gateSetup(); else tryRemembered();
}
let SKEW = false, LASTUPD = 0;
const SITEDIR = location.pathname.replace(/[^/]*$/, "");
async function checkUpdate(manual) {
  LASTUPD = Date.now();
  try {
    const r = await fetch(SITEDIR + "index.html?nocache=" + Date.now(), { cache: "no-store" });
    const m = (await r.text()).match(/name="fin-build" content="([^"]+)"/);
    if (m && m[1] !== BUILD) { showUpdate(m[1]); return true; }
    if (manual) toast("Tu as déjà la dernière version");
  } catch (e) { if (manual) toast("Vérification impossible pour le moment"); }
  return false;
}
function showUpdate(nb) {
  if (document.getElementById("updbar")) return;
  const w = document.createElement("div"); w.id = "updbar"; w.className = "wrap"; w.style.paddingTop = "12px";
  w.innerHTML = '<p class="banner" style="display:flex;margin:0"><span style="flex:1;min-width:12em"><b>Nouvelle version disponible.</b> Tes données ne bougent pas.</span><button class="btn p" id="updgo">Mettre à jour</button></p>';
  document.querySelector(".top").after(w);
  w.querySelector("#updgo").addEventListener("click", () => doUpdate(nb));
}
async function doUpdate(nb) {
  const b = document.getElementById("updgo"); if (b) { b.disabled = true; b.textContent = "Mise à jour…"; }
  if (dirty) { try { await saveNow(); } catch (e) { } }
  try { await Promise.all([fetch(SITEDIR, { cache: "reload" }), fetch(SITEDIR + "index.html", { cache: "reload" }), fetch(SITEDIR + "app.js?v=" + encodeURIComponent(nb), { cache: "reload" })]); } catch (e) { }
  location.replace(SITEDIR + "?v=" + encodeURIComponent(nb) + location.hash);
}
function skewBanner() { return SKEW ? '<p class="banner" style="display:block;margin:0 0 16px"><b>Mise à jour incomplète.</b> La page (index.html) et le programme (app.js) ne sont pas de la même version. Renvoie ces deux fichiers sur GitHub, attends 2 minutes, puis recharge la page.</p>' : ""; }
async function boot() {
  const mb = document.querySelector('meta[name="fin-build"]');
  SKEW = !mb || mb.content !== BUILD;
  if (SKEW) { const w = document.createElement("div"); w.className = "wrap"; w.style.paddingTop = "12px"; w.innerHTML = skewBanner(); document.querySelector(".top").after(w); }
  setTimeout(() => checkUpdate(false), 2500);
  if (!(window.crypto && crypto.subtle && window.TextEncoder)) return gateMsg("Navigateur non compatible", "Ce navigateur ne permet pas le chiffrement. Ouvre la page en https dans Safari, Chrome ou Firefox à jour.");
  if (!CFG.url || !CFG.key || /VOTRE|YOUR/i.test(CFG.url + CFG.key)) return gateMsg("Configuration à compléter", "Renseigne l'adresse de ton projet Supabase et sa clé publishable dans le fichier config.js, puis recharge la page.");
  if (!window.supabase || !window.supabase.createClient) return gateMsg("Fichier manquant", "Le fichier supabase.js n'a pas été trouvé à côté de la page.");
  sb = window.supabase.createClient(CFG.url, CFG.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  sb.auth.onAuthStateChange((ev, session) => { if (ev === "SIGNED_OUT" && phase !== "login") { S = null; KEY = null; user = null; gateLogin("Session terminée : reconnecte-toi."); } });
  let session = null;
  try { session = (await sb.auth.getSession()).data.session; } catch (e) { }
  if (!session) return gateLogin();
  user = session.user;
  afterLogin();
}
/* ---------- routing ---------- */
const VIEWS = ["accueil", "budget", "operations", "patrimoine", "reglages", "cloture"];
const route = () => { const h = location.hash.slice(1); return VIEWS.includes(h) ? h : "accueil"; };
let LASTV = null, ANIMT = null;
const RO = new ResizeObserver(es => { for (const e of es) if (e.target._draw) { try { e.target._draw(); } catch (err) { console.error(err); } } });
function render() {
  if (phase !== "app" || !S) return;
  const v = route();
  for (const n of VIEWS) $("#v-" + n).hidden = n !== v;
  document.querySelectorAll(".tabs a,.bnav a,#gearB").forEach(a => a.setAttribute("aria-current", a.getAttribute("href") === "#" + (v === "cloture" ? "accueil" : v) ? "page" : "false"));
  RO.disconnect();
  if (v !== LASTV) { LASTV = v; document.body.classList.add("anim"); clearTimeout(ANIMT); ANIMT = setTimeout(() => document.body.classList.remove("anim"), 1100); }
  const el = $("#v-" + v);
  try { el.innerHTML = ({ accueil: vAccueil, budget: vBudget, operations: vOps, patrimoine: vPatri, reglages: vReglages, cloture: vCloture })[v](); }
  catch (err) { console.error(err); el.innerHTML = errBox(v, err); }
  el.querySelectorAll("svg[data-chart]").forEach(s => { s._draw = CHARTS[s.dataset.chart].bind(null, s); RO.observe(s); });
  if (v === "cloture") clAfterRender();
  if (UI.focus) { const id = UI.focus; UI.focus = null; setTimeout(() => { const t = document.getElementById(id); if (!t) return; t.scrollIntoView({ block: "center", behavior: "smooth" }); const box = t.closest(".fld,tr,.prow") || t; box.classList.remove("flash"); void box.offsetWidth; box.classList.add("flash"); if (!TOUCH) t.focus({ preventScroll: true }); }, 80); }
}
function go(v) { if (location.hash !== "#" + v) location.hash = v; else render(); window.scrollTo(0, 0); }

/* ---------- icons ---------- */
const IC = {
  briefcase: '<path d="M3 8h18v12H3zM8 8V5h8v3M3 13h18"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  umbrella: '<path d="M12 3a9 9 0 0 1 9 9H3a9 9 0 0 1 9-9zM12 12v7a2 2 0 0 0 4 0"/>',
  refund: '<path d="M4 4v6h6"/><path d="M5 15a8 8 0 1 0 1.8-8.3L4 10"/>',
  plus: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  home: '<path d="M3 11 12 4l9 7M5 10v10h14V10M10 20v-6h4v6"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  wifi: '<path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.5" r=".6"/>',
  repeat: '<path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/>',
  card: '<path d="M3 6h18v12H3zM3 10h18M7 15h4"/>',
  bank: '<path d="M3 10 12 4l9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"/>',
  cart: '<path d="M3 4h2l2.5 11h11L21 7H6.5"/><circle cx="9" cy="19.5" r="1.3"/><circle cx="17.5" cy="19.5" r="1.3"/>',
  fuel: '<path d="M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M4 10h10M14 8h2a2 2 0 0 1 2 2v6a1.5 1.5 0 0 0 3 0V9l-3-3"/>',
  wrench: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.2L3 17.8 6.2 21l6.3-6.3a4 4 0 0 0 5.2-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>',
  fork: '<path d="M6 3v6a2 2 0 0 0 4 0V3M8 11v10M16 3c-1.7 1.2-3 3.5-3 7h3v11"/>',
  ticket: '<path d="M3 7h18v3a2 2 0 0 0 0 4v3H3v-3a2 2 0 0 0 0-4zM14 7v10"/>',
  shirt: '<path d="M8 4 4 7l2 3 2-1v11h8V9l2 1 2-3-4-3a4 4 0 0 1-8 0z"/>',
  heart: '<path d="M12 20s-8-5-8-10.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.5C20 15 12 20 12 20z"/>',
  gift: '<path d="M4 10h16v4H4zM6 14v7h12v-7M12 10v11"/><path d="M12 10c-1.5-3.5-5.5-3.8-5.5-1.5 0 1.2 2 1.5 5.5 1.5zm0 0c1.5-3.5 5.5-3.8 5.5-1.5 0 1.2-2 1.5-5.5 1.5z"/>',
  plane: '<path d="M2.5 12.5 21 4l-6 16-3.5-6.5z"/><path d="M11.5 13.5 21 4"/>',
  dots: '<circle cx="5.5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18.5" cy="12" r="1.2"/>',
  piggy: '<path d="M5 11.5C5 8 8 6 12 6c2.2 0 3.8.7 5 1.8L19.5 7v3.2l1.5.8v3h-2a6 6 0 0 1-2.5 2.8V20h-3v-1.6h-3V20h-3v-3.2A5.5 5.5 0 0 1 5 11.5z"/><circle cx="15.5" cy="10.5" r=".6"/>',
  trend: '<path d="M3 17l6-6 4 4 8-8M15 7h6v6"/>',
  building: '<path d="M4 21V5h10v16M14 9h6v12M7 9h4M7 13h4M7 17h4M3 21h18"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  swap: '<path d="M4 8h15l-3-3M20 16H5l3 3"/>',
  ask: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .9-1 1.7"/><circle cx="12" cy="16.8" r=".6"/>',
  wallet: '<path d="M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 7l12-3v3M16 13.5h2"/>'
};
const ICMAP = [[/salaire/i, "briefcase"], [/aide|apl/i, "umbrella"], [/prime|13e/i, "star"], [/rembours/i, "refund"], [/autres revenus/i, "plus"], [/loyer|immobilier/i, "home"], [/charges|électricité/i, "bolt"], [/assurance-vie/i, "umbrella"], [/assurance/i, "shield"], [/internet|téléphone/i, "wifi"], [/abonnement/i, "repeat"], [/crédit/i, "card"], [/impôt|taxe/i, "bank"], [/course|aliment/i, "cart"], [/carburant|transport/i, "fuel"], [/entretien|véhicule/i, "wrench"], [/restaurant|sortie/i, "fork"], [/loisir|hobb/i, "ticket"], [/vêtement/i, "shirt"], [/santé/i, "heart"], [/cadeau/i, "gift"], [/livret|ldds/i, "piggy"], [/^pea/i, "trend"], [/salariale|pee/i, "building"], [/projet/i, "target"], [/vacance|voyage/i, "plane"], [/divers|imprévu/i, "dots"], [/hors budget|autre compte/i, "swap"], [/à classer|sans catégorie/i, "ask"]];
function posteIcon(nom) { for (const [re, k] of ICMAP) if (re.test(nom)) return k; return "wallet"; }
function posteColor(nom) {
  if (nom === C.A_CLASSER) return "var(--neg)";
  const t = ptype(nom);
  return t === "rev" ? "var(--rev)" : t === "fix" || t === "var" ? "var(--dep)" : t === "epa" ? "var(--epa)" : "var(--mut)";
}
const av = (nom, size) => `<span class="av${size ? " " + size : ""}" style="--c:${posteColor(nom)}" aria-hidden="true"><svg viewBox="0 0 24 24">${IC[posteIcon(nom)]}</svg></span>`;
function spark(vals, sel, color) {
  const pts = vals.map((v, k) => v == null ? null : [k, v]).filter(Boolean);
  if (pts.length < 2) return "";
  const lo = Math.min(0, ...pts.map(p => p[1])), hi = Math.max(...pts.map(p => p[1]), 1), X = k => (k / 11 * 116 + 2).toFixed(1), Y = v => (26 - (v - lo) / (hi - lo || 1) * 22).toFixed(1);
  const d = pts.map((p, i) => (i ? "L" : "M") + X(p[0]) + "," + Y(p[1])).join("");
  const area = d + `L${X(pts[pts.length - 1][0])},28L${X(pts[0][0])},28Z`;
  return `<svg class="spark" viewBox="0 0 120 28" preserveAspectRatio="none" aria-hidden="true"><path d="${area}" fill="${color}" opacity=".16"/><path d="${d}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/>${sel != null && vals[sel] != null ? `<path d="M${X(sel)},2V28" stroke="currentColor" stroke-opacity=".35" stroke-width="1" vector-effect="non-scaling-stroke" stroke-dasharray="2 2"/>` : ""}</svg>`;
}
const DAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const dayName = d => { const t = new Date(d + "T12:00"); return cap(DAYS[t.getDay()]) + " " + t.getDate() + " " + MOIS[t.getMonth()] + (d.slice(0, 4) !== thisMonth().slice(0, 4) ? " " + d.slice(0, 4) : ""); };

/* ---------- charts ---------- */
const kfmt = v => Math.abs(v) >= 1e6 ? (v / 1e6).toLocaleString("fr-FR", { maximumFractionDigits: 2 }) + " M" : Math.abs(v) >= 1000 ? (v / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " k" : Math.round(v).toLocaleString("fr-FR");
function nice(max) { if (max <= 0) return 100; const p = Math.pow(10, Math.floor(Math.log10(max))), f = max / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 4 ? 4 : f <= 5 ? 5 : f <= 6 ? 6 : f <= 8 ? 8 : 10) * p; }
const barPath = (x, y0, w, h, r) => { if (h < 0.5) return ""; r = Math.min(r, w / 2, h); const y = y0 - h; return `M${x},${y0}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y0}Z`; };
const CHARTS = {
  year(s) {
    const W = s.clientWidth, H = s.clientHeight; if (!W || !H) return;
    const B = bud(s.dataset.y), sel = +s.dataset.j;
    const rv = B.tot.rev, dp = B.dep, ml = 40, mr = 6, mt = 22, mb = 28, iw = W - ml - mr, ih = H - mt - mb;
    const top = nice(Math.max(...rv, ...dp, 1)), y = v => mt + ih - (Math.max(0, v) / top) * ih, gw = iw / 12;
    const bw = Math.max(3, Math.min(16, gw * 0.28)), narrow = W < 520;
    let h = `<rect x="${ml + gw * sel + 2}" y="${mt - 18}" width="${gw - 4}" height="${ih + 18}" rx="10" fill="var(--soft)"/>`;
    for (let k = 0; k <= 2; k++) { const v = top * k / 2, yy = y(v); h += `<line x1="${ml}" x2="${W - mr}" y1="${yy}" y2="${yy}" stroke="var(--line)"${k ? ' stroke-dasharray="3 4"' : ""}/><text x="${ml - 8}" y="${yy + 4}" text-anchor="end" font-size="12" fill="var(--mut)">${kfmt(v)}</text>`; }
    for (let j = 0; j < 12; j++) {
      const cx = ml + gw * j + gw / 2, base = y(0), on = j === sel;
      h += `<path class="gb" d="${barPath(cx - bw - 1.5, base, bw, base - y(rv[j]), 4)}" fill="var(--rev)" opacity="${on || B.nops[j] ? 1 : .35}"/><path class="gb" d="${barPath(cx + 1.5, base, bw, base - y(dp[j]), 4)}" fill="var(--dep)" opacity="${on || B.nops[j] ? 1 : .35}"/>`;
      if (on && !narrow && B.nops[j]) h += `<text x="${cx}" y="${Math.min(y(rv[j]), y(dp[j])) - 6}" text-anchor="middle" font-size="12" font-weight="700" fill="${B.solde[j] < 0 ? "var(--neg)" : "var(--ink)"}">${B.solde[j] < 0 ? "−" : "+"}${kfmt(Math.abs(B.solde[j]))}</text>`;
      h += `<text x="${cx}" y="${H - 9}" text-anchor="middle" font-size="12" fill="${on ? "var(--ink)" : "var(--mut)"}" font-weight="${on ? 800 : 500}">${narrow ? MOIS[j][0].toUpperCase() : MC[j]}</text>`;
      const tip = `${cap(MOIS[j])} ${B.year}\nRevenus ${eur(rv[j])}\nDépenses ${eur(dp[j])}\nÉpargne ${eur(B.tot.epa[j])}\nReste du mois ${eur(B.solde[j])}`;
      h += `<rect x="${ml + gw * j}" y="${mt - 18}" width="${gw}" height="${ih + mb + 18}" fill="transparent" data-tip="${esc(tip)}" data-pick="${j}" style="cursor:pointer"/>`;
    }
    s.innerHTML = h;
  },
  patri(s) {
    const W = s.clientWidth, H = s.clientHeight; if (!W || !H) return;
    const ser = C.patriSerie(S).slice(-24); if (!ser.length) { s.innerHTML = ""; return; }
    const ml = 44, mr = 8, mt = 26, mb = 26, iw = W - ml - mr, ih = H - mt - mb;
    const top = nice(Math.max(...ser.map(p => p.actifs), 1)), y = v => mt + ih - (v / top) * ih;
    const gw = iw / Math.max(ser.length, 6), bw = Math.min(46, gw * 0.62);
    let h = "";
    for (let k = 0; k <= 2; k++) { const v = top * k / 2, yy = y(v); h += `<line x1="${ml}" x2="${W - mr}" y1="${yy}" y2="${yy}" stroke="var(--line)"${k ? ' stroke-dasharray="3 4"' : ""}/><text x="${ml - 8}" y="${yy + 4}" text-anchor="end" font-size="12" fill="var(--mut)">${kfmt(v)}</text>`; }
    ser.forEach((p, i) => {
      const x = ml + gw * i + (gw - bw) / 2; let acc = 0; const segs = ["liq", "pla", "bie"].filter(c => p[c] > 0);
      segs.forEach((c, k) => { const v = p[c], y1 = y(acc + v), y0 = y(acc); h += k === segs.length - 1 ? `<path class="gb" d="${barPath(x, y0, bw, Math.max(0, y0 - y1), 6)}" fill="${CCOL[c]}"/>` : `<rect class="gb" x="${x}" y="${y1 + 2}" width="${bw}" height="${Math.max(0, y0 - y1 - 2)}" fill="${CCOL[c]}"/>`; acc += v; });
      h += `<text x="${x + bw / 2}" y="${y(acc) - 8}" text-anchor="middle" font-size="12" font-weight="700" fill="var(--ink)">${kfmt(p.net)}</text>`;
      h += `<text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle" font-size="12" fill="var(--mut)">${MC[+p.m.slice(5, 7) - 1]}${i === 0 || p.m.endsWith("-01") ? " " + p.m.slice(2, 4) : ""}</text>`;
      const tip = `${mName(p.m)}\nLiquidités ${eur(p.liq, 0)}\nPlacements ${eur(p.pla, 0)}\nBiens ${eur(p.bie, 0)}\nDettes ${eur(p.det, 0)}\nNet ${eur(p.net, 0)}`;
      h += `<rect x="${ml + gw * i}" y="${mt}" width="${gw}" height="${ih}" fill="transparent" data-tip="${esc(tip)}"/>`;
    });
    s.innerHTML = h;
  }
};
function compoBar(P) {
  const parts = ["liq", "pla", "bie"].map(c => [c, Math.max(0, P[c])]).filter(x => x[1] > 0), tot = parts.reduce((a, x) => a + x[1], 0);
  if (!tot) return "";
  return `<div class="compo" role="img" aria-label="Répartition des actifs">${parts.map(([c, v]) => `<i style="flex:${v};background:${CCOL[c]}" data-tip="${esc(CATS[c] + " : " + eur(v, 0) + " (" + pct(v / tot) + ")")}"></i>`).join("")}</div>
  <div class="compol">${parts.map(([c, v]) => `<span><span class="dot" style="background:${CCOL[c]}"></span>${CATS[c]} <b>${pct(v / tot)}</b></span>`).join("")}</div>`;
}

/* ---------- views: accueil ---------- */
function vAccueil() {
  const lastM0 = addM(thisMonth(), -1);
  const callout = S.ops.length && !(S.clotures || {})[lastM0] ? `<div class="callout"><span class="av lg" style="--c:var(--rev)" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9 11l3 3 8-8"/><path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/></svg></span><div style="flex:1;min-width:12em"><b>Clôturer ${MOIS[+lastM0.slice(5, 7) - 1]}</b><p>Import du relevé, classement, soldes et PEA : tout ton mois en une fois.</p></div><button class="btn p" data-clstart="${lastM0}">Commencer</button></div>` : "";
  if (!S.ops.length) return `<div class="empty"><h1>Importe ton premier relevé</h1><p>Tout se fait dans la clôture du mois : import du CSV, classement, soldes.</p><button class="btn p" data-clstart="">Commencer</button></div>`;
  const m = UI.month || defMonth(), y = m.slice(0, 4), j = +m.slice(5, 7) - 1, B = bud(y);
  const pm = addM(m, -1), PB = bud(pm.slice(0, 4)), pj = +pm.slice(5, 7) - 1;
  const rev = B.tot.rev[j], dep = B.dep[j], epa = B.tot.epa[j], sol = B.solde[j], has = B.nops[j] > 0;
  const title = !has ? `${mName(m)} : pas encore d'opérations importées` : sol >= 0 ? `${cap(MOIS[j])} : ${eur(sol, 0)} non affectés après dépenses et épargne` : `${cap(MOIS[j])} : ${eur(-sol, 0)} de plus que tes revenus`;
  const delta = (a, b, good) => { if (!PB.nops[pj] || a == null) return `<small>&nbsp;</small>`; const d = a - b; return `<small>vs ${MC[pj]} <span class="${d === 0 ? "" : (d > 0) === good ? "pos" : "neg"}">${sgn(d)}</span></small>`; };
  const opts = [...new Set([...MONTHS, thisMonth()])].sort().reverse().map(x => `<option value="${x}"${x === m ? " selected" : ""}>${mName(x)}</option>`).join("");
  const ser12 = a => a.map((v, k) => B.nops[k] ? v : null);
  const deps = B.rows.filter(r => (r.type === "fix" || r.type === "var") && r.m[j]).map(r => ({ nom: r.nom, v: r.m[j] || 0, p: r.prevu, t: r.type })).sort((a, b) => b.v - a.v);
  const mx = Math.max(1, ...deps.map(d => Math.max(d.v, d.p)));
  const depRows = deps.slice(0, UI.dmore ? 99 : 5).map(d => { const over = d.p > 0 && d.v > d.p; return `<button class="prow" data-filter="${esc(d.nom)}" data-fm="${m}">${av(d.nom)}<span class="pn">${esc(d.nom)}</span><span class="n"><b>${eur(d.v, 0)}</b> <span class="mut">/ ${d.p ? eur(d.p, 0) : "–"}</span>${over ? `<em class="chip neg">${sgn(d.p - d.v)}</em>` : ""}</span><span class="pbar"><i style="width:${(d.v / mx * 100).toFixed(1)}%;background:${over ? "var(--neg)" : d.p > 0 ? "var(--ok)" : "var(--dep)"}"></i>${d.p ? `<u style="left:${(d.p / mx * 100).toFixed(1)}%"></u>` : ""}</span></button>`; }).join("");
  const al = [];
  const nac = S.ops.reduce((n, o, i) => n + (CLS[i] === C.A_CLASSER && o.d.startsWith(m) ? 1 : 0), 0);
  const nacAll = CLS.filter(p => p === C.A_CLASSER).length;
  if (nacAll >= 10) al.push(["warn", `<b>${nacAll.toLocaleString("fr-FR")} opérations sans catégorie</b> : lance le classement assisté`, `data-tri="1"`]);
  else if (nac) al.push(["warn", `<b>${nac} opération${nac > 1 ? "s" : ""} sans catégorie</b> en ${MOIS[j]}`, `data-filter="${C.A_CLASSER}" data-fm="${m}"`]);
  else if (nacAll) al.push(["info", `<b>${nacAll} opération${nacAll > 1 ? "s" : ""} sans catégorie</b> sur d'autres mois`, `data-filter="${C.A_CLASSER}" data-fm=""`]);
  if (has && sol < 0) al.push(["bad", `<b>Mois dans le rouge</b> : reste du mois de ${sgn(sol, 2)}`, `data-budm="${m}"`]);
  deps.filter(d => d.t === "var" && d.p > 0 && d.v > d.p).slice(0, 3).forEach(d => al.push(["warn", `<b>${esc(d.nom)}</b> : ${eur(d.v, 0)} pour un budget de ${eur(d.p, 0)}`, `data-filter="${esc(d.nom)}" data-fm="${m}"`]));
  const lastRel = C.releveMonths(S).pop();
  if (lastRel && (S.releves[lastRel] || {}).i5 && S.peaVers[lastRel] == null) al.push(["info", `<b>Versements cumulés du PEA</b> à renseigner pour suivre ta plus-value`, `data-rel="${lastRel}" data-focus="peav"`]);
  const t0 = todayISO();
  S.abos.forEach((a, k) => { if (!a.actif || !a.echeance) return; const dd = (new Date(a.echeance + "T12:00") - new Date(t0 + "T12:00")) / 864e5; if (dd >= 0 && dd <= 30) al.push(["info", `<b>Échéance ${esc(a.nom)}</b> le ${dFull(a.echeance)} (${eur(a.prix)})`, `data-goto="reglages" data-focus="a-${k}"`]); });
  al.push(...aboAlerts());
  if (!al.length) al.push(["ok", "Rien à signaler ce mois-ci."]);
  const ser = C.patriSerie(S), lp = ser[ser.length - 1];
  const deps12 = []; for (let k = 0; k < 12; k++) { const mm = addM(m, -k), BB = bud(mm.slice(0, 4)), jj = +mm.slice(5, 7) - 1; if (BB.nops[jj]) deps12.push(BB.dep[jj]); }
  const avgDep = deps12.length ? deps12.reduce((a, b) => a + b, 0) / deps12.length : 0;
  const prec = lp && avgDep > 0 ? lp.liq / avgDep : null;
  const abo = C.aboMensuel(S.abos), nab = S.abos.filter(a => a.actif).length;
  const kpi = (lbl, col, v, d, sp, extra) => `<div class="kpi"><small>${col ? `<span class="dot" style="background:${col}"></span>` : ""}${lbl}${extra || ""}</small><b class="${has && v < 0 ? "neg" : ""}">${has ? eur(v, 0) : "–"}</b>${d}${sp}</div>`;
  const gauge = prec != null ? `<p style="margin:0"><b>${prec.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} mois</b> de dépenses couverts par tes liquidités <span class="mut">(objectif 3 à 6)</span></p><div class="gauge"><span style="left:25%;width:25%"></span><i style="left:calc(${Math.min(prec, 12) / 12 * 100}% - 2px)"></i></div><div class="mut" style="display:flex;justify-content:space-between;font-size:12px"><span>0</span><span>6 mois</span><span>12+</span></div>` : "";
  const alRows = al.slice(0, UI.amore ? 99 : 3).map(([i, t, act]) => act ? `<button class="alert go" ${act}>${ICON[i]}<span>${t}</span><svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button>` : `<div class="alert">${ICON[i]}<span>${t}</span></div>`).join("");
  const more = (n, key, what) => n > 0 ? `<button class="lk morelk" data-more="${key}">${UI[key] ? "Réduire" : `Voir ${n === 1 ? "l'autre" : `les ${n} autres`} ${what}`}</button>` : "";
  return `${callout}<section class="hero">
   <div class="hd"><h1 style="max-width:22ch">${esc(title)}</h1><div class="ctl"><button class="btn" data-mnav="-1" aria-label="Mois précédent">‹</button><select class="sel" id="amonth" aria-label="Mois">${opts}</select><button class="btn" data-mnav="1" aria-label="Mois suivant">›</button></div></div>
   <div class="kpis">
    ${kpi("Revenus", "var(--hrev)", rev, delta(rev, PB.tot.rev[pj], true), spark(ser12(B.tot.rev), j, "var(--hrev)"))}
    ${kpi("Dépenses", "var(--hdep)", dep, delta(dep, PB.dep[pj], false), spark(ser12(B.dep), j, "var(--hdep)"))}
    ${kpi("Épargne", "var(--hepa)", epa, delta(epa, PB.tot.epa[pj], true), spark(ser12(B.tot.epa), j, "var(--hepa)"), has && rev ? ` · ${pct(epa / rev)}` : "")}
    ${kpi("Reste du mois", "", sol, delta(sol, PB.solde[pj], true), spark(ser12(B.solde), j, "#e9edf2"))}
   </div></section>
  <div class="grid2">
   <div>
    <div class="blk"><h2>À regarder</h2>${alRows}${more(al.length - 3, "amore", "points")}</div>
    <div class="blk"><h2>Où est parti l'argent en ${MOIS[j]}</h2><p class="mut" style="margin:-6px 0 6px;font-size:14px">Réel / budget. Vert : dans le budget, rouge : dépassé.</p>${depRows || '<p class="mut">Aucune dépense.</p>'}${more(deps.length - 5, "dmore", "catégories")}</div>
   </div>
   <div>
    <div class="blk"><h2>Patrimoine</h2>${lp ? `<div class="kpis two"><div class="kpi"><small>Ce que je possède</small><b>${eur(lp.net, 0)}</b><small>fin ${MC[+lp.m.slice(5, 7) - 1]} ${lp.m.slice(0, 4)}</small></div><div class="kpi"><small>Argent disponible et placé</small><b>${eur(lp.fin, 0)}</b><small>sans les biens</small></div></div>${compoBar(lp)}` : `<p class="mut">Aucun relevé : il sera saisi pendant la clôture du mois.</p>`}</div>
   </div>
  </div>
  ${UI.more ? `<div class="blk"><h2>Revenus et dépenses en ${y}</h2><div class="legend" style="margin-top:0"><span><span class="dot" style="background:var(--rev)"></span>Revenus</span><span><span class="dot" style="background:var(--dep)"></span>Dépenses</span><span>Touche un mois pour l'ouvrir</span></div>
  <div class="fig" style="min-height:250px"><svg data-chart="year" data-y="${y}" data-j="${j}" role="img" aria-label="Revenus et dépenses par mois en ${y}"></svg></div></div>
  <div class="grid2" style="margin-top:0">${gauge ? `<div class="blk"><h2>Réserve de sécurité</h2>${gauge}</div>` : ""}<div class="blk"><h2>Abonnements</h2><div class="prow static">${av(C.ABO_POSTE)}<span class="pn"><b>${eur(abo)}</b> par mois</span><span class="n mut">${eur(abo * 12, 0)} / an</span></div><p class="mut" style="font-size:14px;margin:6px 0 0">${nab} abonnement${nab > 1 ? "s" : ""} actif${nab > 1 ? "s" : ""}</p></div></div>` : ""}
  <div class="row" style="justify-content:center;margin-top:8px"><button class="btn" data-more="more">${UI.more ? "Moins de détails" : "Plus de détails : année, réserve, abonnements"}</button></div>`;
}

/* ---------- views: budget ---------- */
function vBudget() {
  const ys = years(), y = UI.year && ys.includes(UI.year) ? UI.year : thisMonth().slice(0, 4), B = bud(y);
  let j = UI.bm;
  if (j === undefined) { const dm = defMonth(); j = dm.slice(0, 4) === y ? +dm.slice(5, 7) - 1 : null; }
  const nf = B.filled.reduce((a, b) => a + b, 0);
  const val = r => j == null ? r.m.reduce((a, v) => a + (v || 0), 0) : r.m[j];
  const good = (t, v, p) => (t === "rev" || t === "epa") ? v - p : p - v;
  const chips = `<button aria-pressed="${j == null}" data-bm="">Année</button>` + MC.map((c, k) => `<button aria-pressed="${j === k}" data-bm="${k}"${B.nops[k] ? "" : ' class="mut"'}>${c}</button>`).join("");
  const T = t => j == null ? B.tot[t].reduce((a, b) => a + b, 0) : B.tot[t][j];
  const rv = T("rev"), dp = T("fix") + T("var"), ep = T("epa"), so = rv - dp - ep;
  const pfac = j == null ? Math.max(nf, 1) : 1;
  const pr = B.prevTot, psol = pr.rev - pr.fix - pr.var - pr.epa, hasData = j == null ? nf > 0 : B.nops[j] > 0;
  let secs = "";
  for (const t of ["rev", "fix", "var", "epa"]) {
    const hid = hidden(), all = B.rows.filter(r => r.type === t && (UI.editPrev || !hid.has(r.nom) || val(r))), tv = T(t), tp = pr[t] * pfac, tg = tp && hasData ? good(t, tv, tp) : null;
    const open = UI.editPrev || UI.bopen.has(t);
    const flag = r => { const v = val(r) || 0, p = r.prevu * pfac; return (t === "fix" || t === "var") && hasData && v > 0.5 && (p > 0 ? v > p + 0.5 : true); };
    const rs = open ? all : all.filter(flag), rest = all.length - rs.length;
    secs += `<div class="bsec"><button class="bhead" data-bsec="${t}" aria-expanded="${open}"><span><span class="dot" style="background:${TCOL[t]}"></span>${TYPES[t]}<svg class="bchev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></span><span class="n"><b>${eur(tv, 0)}</b> <span class="mut">/ ${eur(tp, 0)}</span>${tg != null && Math.abs(tg) >= 0.5 ? `<em class="chip ${tg > 0 ? "pos" : "neg"}">${sgn(tg)}</em>` : ""}</span></button>`;
    secs += rs.map(r => {
      const i = B.rows.indexOf(r), v = val(r), p = r.prevu * pfac, g = v == null || !p || !hasData ? null : good(t, v, p);
      const isAbo = r.nom === C.ABO_POSTE, raw = (S.prevu[y] || {})[r.nom];
      const over = (t === "fix" || t === "var") && p > 0 && v > p;
      const w = p > 0 && v != null ? Math.min(100, Math.max(0, v) / p * 100) : (v ? 100 : 0);
      const right = UI.editPrev ? `<span class="n pvbox"><input class="in" inputmode="decimal" id="pv-${i}" data-pv="${esc(r.nom)}" value="${raw == null || raw === "" ? "" : String(raw).replace(".", ",")}" placeholder="${isAbo ? "auto " + C.aboMensuel(S.abos).toLocaleString("fr-FR") : "0"}" aria-label="Budget par mois ${esc(r.nom)}"> <span class="mut">€/mois</span></span>`
        : `<span class="n"><b>${eur(v, 0)}</b> <span class="mut">/ ${p ? eur(p, 0) : "–"}</span>${g != null && Math.abs(g) >= 0.5 ? `<em class="chip ${g > 0 ? "pos" : "neg"}">${sgn(g)}</em>` : ""}</span>`;
      return `<div class="prow b">${av(r.nom)}<span class="pn"><button class="lk" data-filter="${esc(r.nom)}" data-fm="${j == null ? y : y + "-" + pad(j + 1)}">${esc(r.nom)}</button>${isAbo ? ' <span class="tag">auto</span>' : ""}${UI.editPrev ? `<span class="mut sub" id="pvh-${i}">${raw != null && raw !== "" ? "soit " + eur(raw * 12, 0) + " sur l'année" : isAbo ? "calculé depuis tes abonnements" : ""}</span>` : j == null && nf ? `<span class="mut sub">${v ? eur(v / nf, 0) + " / mois en moyenne · " : ""}budget ${eur(r.prevu, 0)} / mois</span>` : ""}</span>${right}${UI.editPrev ? "" : `<span class="pbar"><i style="width:${w.toFixed(1)}%;background:${over ? "var(--neg)" : (t === "fix" || t === "var") && p > 0 ? "var(--ok)" : TCOL[t]}"></i></span>`}</div>`;
    }).join("") + (UI.editPrev ? "" : `<button class="lk morelk" data-bsec="${t}">${open ? "Replier" : rs.length ? `Voir ${rest === 1 ? "l'autre catégorie" : `les ${rest} autres catégories`}${t === "fix" || t === "var" ? ", dans le budget" : ""}` : `Voir ${rest === 1 ? "la catégorie" : `les ${rest} catégories`}`}</button>`) + "</div>";
  }
  const grid = `<details style="margin-top:28px"><summary style="cursor:pointer;font-weight:700">Grille mois par mois ${y}</summary><div class="scroll"><table class="t grid12"><thead><tr><th>Catégorie</th>${MC.map(c => `<th class="n">${c}</th>`).join("")}<th class="n">Total</th></tr></thead><tbody>${["rev", "fix", "var", "epa"].map(t => `<tr class="sec"><td colspan="14">${TYPES[t]}</td></tr>` + B.rows.filter(r => r.type === t && (!hidden().has(r.nom) || r.m.some(v => v))).map(r => `<tr><td style="white-space:nowrap">${esc(r.nom)}</td>${r.m.map(v => `<td class="n">${v == null ? "" : Math.round(v).toLocaleString("fr-FR")}</td>`).join("")}<td class="n"><b>${Math.round(r.m.reduce((a, v) => a + (v || 0), 0)).toLocaleString("fr-FR")}</b></td></tr>`).join("")).join("")}
   <tr class="sum"><td>Reste du mois</td>${B.solde.map((v, k) => `<td class="n ${v < 0 ? "neg" : ""}">${B.filled[k] ? Math.round(v).toLocaleString("fr-FR") : ""}</td>`).join("")}<td class="n">${Math.round(B.solde.reduce((a, b) => a + b, 0)).toLocaleString("fr-FR")}</td></tr></tbody></table></div></details>`;
  return `<div class="hd"><h1>Budget ${y}${j == null ? "" : " · " + MOIS[j]}</h1><div class="ctl"><select class="sel" id="byear" aria-label="Année">${ys.map(x => `<option${x === y ? " selected" : ""}>${x}</option>`).join("")}</select>
   ${UI.editPrev ? "" : '<button class="btn" id="bauto">Ajuster les budgets</button>'}<button class="btn${UI.editPrev ? " p" : ""}" id="bedit">${UI.editPrev ? "Terminer" : "Modifier à la main"}</button></div></div>
  <div class="chips" role="group" aria-label="Période">${chips}</div>
  <div class="kpis" style="margin-top:16px">
   <div class="kpi"><small><span class="dot" style="background:var(--rev)"></span>Revenus</small><b>${eur(rv, 0)}</b><small>budget ${eur(pr.rev * pfac, 0)}</small></div>
   <div class="kpi"><small><span class="dot" style="background:var(--dep)"></span>Dépenses</small><b>${eur(dp, 0)}</b><small>budget ${eur((pr.fix + pr.var) * pfac, 0)}</small></div>
   <div class="kpi"><small><span class="dot" style="background:var(--epa)"></span>Épargne · ${rv ? pct(ep / rv) : "–"}</small><b>${eur(ep, 0)}</b><small>budget ${eur(pr.epa * pfac, 0)}</small></div>
   <div class="kpi"><small>Reste du mois</small><b class="${so < 0 ? "neg" : ""}">${eur(so, 0)}</b><small>budget ${eur(psol * pfac, 0)}</small></div>
  </div>
  ${UI.editPrev ? `<p class="banner" style="display:block">Saisis des montants <b>par mois</b> pour ${y} : la vue Année les multiplie par le nombre de mois. Laisse Abonnements vide pour le calculer depuis tes abonnements actifs. Les totaux se mettent à jour en touchant Terminer. ${ys.includes(String(+y - 1)) ? `<button class="btn" id="bcopy">Reprendre les budgets de ${+y - 1}</button>` : ""}</p>` : ""}
  <div class="bgrid">${secs}</div>
  <p class="mut" style="font-size:14px">${j == null && nf ? `Budgets multipliés par ${nf} mois renseignés. ` : ""}Touche un groupe pour voir toutes ses catégories. Pastille verte = mieux que le budget.</p>
  ${grid}`;
}

/* ---------- views: opérations ---------- */
function opFiltered() {
  const f = UI.ops, q = f.q.trim().toUpperCase(), out = [];
  S.ops.forEach((o, i) => {
    if (f.m && !o.d.startsWith(f.m)) return;
    if (!f.other && CLS[i] === C.AUTRE && f.p !== C.AUTRE) return;
    if (f.p && CLS[i] !== f.p) return;
    if (q && !(o.lib.toUpperCase().includes(q) || o.txt.toUpperCase().includes(q) || String(o.amt).includes(q.replace(",", ".")))) return;
    out.push(i);
  });
  return out.sort((a, b) => S.ops[b].d.localeCompare(S.ops[a].d) || b - a);
}
function vOps() {
  const f = UI.ops, list = opFiltered();
  const nac = CLS.filter(p => p === C.A_CLASSER).length;
  const months = [...new Set(S.ops.map(o => o.d.slice(0, 7)))].sort().reverse();
  const yrs = [...new Set(months.map(m => m.slice(0, 4)))];
  const inS = list.reduce((a, i) => a + (S.ops[i].amt > 0 ? S.ops[i].amt : 0), 0), outS = list.reduce((a, i) => a + (S.ops[i].amt < 0 ? S.ops[i].amt : 0), 0);
  const shown = list.slice(0, f.n), dayTot = {};
  for (const i of list) { const d = S.ops[i].d; dayTot[d] = (dayTot[d] || 0) + S.ops[i].amt; }
  let rows = "", cur = "";
  for (const i of shown) {
    const o = S.ops[i], p = CLS[i];
    if (o.d !== cur) { cur = o.d; rows += `<div class="dayh"><span>${dayName(o.d)}</span><span class="n">${sgn(C.r2(dayTot[o.d]), 2)}</span></div>`; }
    rows += `<button class="op" data-op="${i}">${av(p)}<span class="l">${esc(o.lib || "(sans libellé)")}</span><span class="n a ${o.amt > 0 ? "pos" : ""}">${sgn(o.amt, 2)}</span><span class="c"><span class="pn">${esc(p)}${p === C.AUTRE ? " · " + esc(o.acc) : ""}</span>${o.forced ? '<span class="tag">manuel</span>' : ""}</span></button>`;
  }
  return `<div class="hd"><h1>Opérations</h1></div>
  ${nac ? `<p class="banner"><span><b>${nac} opération${nac > 1 ? "s" : ""} sans catégorie.</b> Le classement assisté les regroupe par marchand et te propose une catégorie.</span><button class="btn p" data-tri="1">Classement assisté</button>${f.p !== C.A_CLASSER ? '<button class="btn" id="showac">Les afficher</button>' : ""}</p>` : ""}
  <div class="filters">
   <select class="sel" id="fm" aria-label="Période"><option value="">Toutes dates</option>${yrs.map(y => `<option value="${y}"${f.m === y ? " selected" : ""}>Année ${y}</option>`).join("")}${months.map(m => `<option value="${m}"${f.m === m ? " selected" : ""}>${mName(m)}</option>`).join("")}</select>
   <select class="sel" id="fp" aria-label="Catégorie"><option value="">Toutes catégories</option><option value="${C.A_CLASSER}"${f.p === C.A_CLASSER ? " selected" : ""}>Sans catégorie (${nac})</option>${posteOpts(f.p)}<option value="${esc(C.AUTRE)}"${f.p === C.AUTRE ? " selected" : ""}>${esc(C.AUTRE)}</option></select>
   <input class="in q" id="fq" type="search" placeholder="Rechercher un libellé, un montant…" value="${esc(f.q)}" aria-label="Recherche">
   <label class="chk" style="margin:0;align-items:center"><input type="checkbox" id="fo"${f.other ? " checked" : ""}><span>Inclure les autres comptes</span></label>
  </div>
  <div class="sumline"><span><b style="color:var(--ink)">${list.length.toLocaleString("fr-FR")}</b> opérations</span><span>Entrées <b class="pos">${eur(inS)}</b></span><span>Sorties <b style="color:var(--ink)">${sgn(outS, 2)}</b></span>${f.m || f.p || f.q ? '<button class="btn" id="freset" style="min-height:32px;padding:0 10px">Effacer les filtres</button>' : ""}</div>
  ${(() => { const li = lastImport(); return li ? `<p class="mut" style="font-size:14px;margin:0 0 10px;display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center">Dernier import : ${li.n.toLocaleString("fr-FR")} opérations le ${dFull(li.at)} (${esc(li.file)})<button class="btn" id="bundo" style="min-height:34px;padding:0 10px">Annuler cet import</button></p>` : ""; })()}
  <div class="oplist">${rows || '<p class="empty">Aucune opération.</p>'}</div>
  ${list.length > f.n ? `<div class="row" style="justify-content:center"><button class="btn" id="more">Afficher ${Math.min(80, list.length - f.n)} de plus (${(list.length - f.n).toLocaleString("fr-FR")} restantes)</button></div>` : ""}`;
}
function opDialog(i) {
  const o = S.ops[i], other = CLS[i] === C.AUTRE, auto = autoOf(i);
  const kw = o.lib.toUpperCase().trim();
  modal(`<h2>${esc(o.lib || "(sans libellé)")}</h2><p class="mut" style="margin:0">${dFull(o.d)} · ${esc(o.acc)}</p>
  <p style="font-size:30px;font-weight:800;margin:10px 0 0" class="n ${o.amt > 0 ? "pos" : ""}" align="left">${sgn(o.amt, 2)}</p>
  ${other ? `<p class="banner">Compte non suivi : cette opération n'entre pas dans le budget (compte suivi : ${esc(S.settings.compte)}).</p>` : `
  <label for="opp">Catégorie</label><select class="sel" id="opp" style="width:100%"><option value="">Automatique : ${esc(auto)}</option>${posteOpts(o.forced)}</select>
  <h3>Classer automatiquement</h3><p class="mut" style="margin:0">Toutes les opérations dont le texte contient ce mot-clé iront dans la catégorie choisie. Le dernier mot-clé ajouté est prioritaire.</p>
  <label for="rkw">Mot-clé</label><input class="in" id="rkw" value="${esc(kw)}" autocapitalize="characters">
  <label for="rpo">Catégorie</label><select class="sel" id="rpo" style="width:100%">${posteOpts(o.forced || (auto !== C.A_CLASSER ? auto : ""))}</select>
  <p class="mut" id="rcount"></p><button class="btn" data-m="rule">Ajouter au classement automatique</button>`}
  <details style="margin-top:16px"><summary class="mut">Texte lu par le classement automatique</summary><code>${esc(o.txt)}</code></details>
  <div class="foot"><button class="btn d" data-m="del">Supprimer l'opération</button><button class="btn p" data-m="close">Fermer</button></div>`,
    async (a, el) => {
      if (a === "close") closeModal();
      else if (a === "change" && el.id === "opp") { if (el.value) o.forced = el.value; else delete o.forced; changed(true); toast("Catégorie mise à jour"); }
      else if (a === "input" && el.id === "rkw") ruleCount();
      else if (a === "rule") {
        const k = $("#rkw").value.trim(), p = $("#rpo").value;
        if (!k) return;
        S.rules.push({ kw: k.toUpperCase(), poste: p }); closeModal(); changed(true); toast("Ajouté au classement automatique");
      } else if (a === "del") {
        closeModal();
        if (await ask("Supprimer cette opération ?", `${esc(o.lib)} du ${dFull(o.d)} (${sgn(o.amt, 2)}). Un nouvel import du même CSV la recréera.`, "Supprimer", true)) { S.ops.splice(i, 1); changed(true); toast("Opération supprimée"); }
      }
    });
  if (!other) ruleCount();
}
function ruleCount() {
  const k = ($("#rkw")?.value || "").trim().toUpperCase(); if (!$("#rcount")) return;
  const c = C.up(S.settings.compte);
  const n = k ? S.ops.filter(o => C.up(o.acc) === c && C.up(o.txt || o.lib).includes(k)).length : 0;
  $("#rcount").textContent = k ? `${n} opération${n > 1 ? "s" : ""} du compte suivi contiennent « ${k} ».` : "";
}
/* ---------- views: patrimoine ---------- */
const relMonth = () => { const ms = C.releveMonths(S); return UI.rel || ms[ms.length - 1] || addM(thisMonth(), -1); };
function pHead(m) {
  const ms = C.releveMonths(S), P = C.patri(S, m), cur = C.patriSerie(S).find(x => x.m === m), prevM = ms.filter(x => x < m).pop();
  const nxt = ms.length ? addM(ms[ms.length - 1], 1) : null, opts = [...new Set([...ms, m, ...(nxt && nxt <= thisMonth() ? [nxt] : [])])].sort().reverse().map(x => `<option value="${x}"${x === m ? " selected" : ""}>${mName(x)}${S.releves[x] ? "" : " (nouveau)"}</option>`).join("");
  return `<div class="hd"><h1>Ce que je possède : ${eur(P.net, 0)}</h1><div class="ctl"><select class="sel" id="pmonth" aria-label="Relevé">${opts}</select><button class="btn p" data-clstart="">Assistant de clôture</button></div></div>
  <div class="kpis">
   <div class="kpi"><small><span class="dot" style="background:var(--rev)"></span>Liquidités</small><b>${eur(P.liq, 0)}</b><small>${mName(m)}</small></div>
   <div class="kpi"><small><span class="dot" style="background:var(--epa)"></span>Placements</small><b>${eur(P.pla, 0)}</b><small>dettes ${eur(P.det, 0)}</small></div>
   <div class="kpi"><small>Argent disponible et placé</small><b>${eur(P.fin, 0)}</b><small>hors biens</small></div>
   <div class="kpi"><small>Épargne constatée</small><b class="${cur && cur.epargne < 0 ? "neg" : ""}">${cur && cur.epargne != null ? sgn(cur.epargne) : "–"}</b><small>${prevM ? "depuis " + MOIS[+prevM.slice(5, 7) - 1] : "premier relevé"}</small></div>
  </div>${compoBar(P)}`;
}
function pPea(m) {
  const pea = C.peaSerie(S, "i5"), pm = pea.find(x => x.m === m) || {};
  const peaRows = pea.filter(x => x.valo != null || x.vers != null).slice(-12).reverse().map(x => `<tr><td>${mName(x.m)}</td><td class="n">${eur(x.vers, 0)}</td><td class="n">${eur(x.valo, 0)}</td><td class="n ${x.pv > 0 ? "pos" : x.pv < 0 ? "neg" : ""}">${x.pv == null ? "–" : sgn(x.pv)}</td><td class="n">${pct(x.perf)}</td><td class="n hide-s">${x.bourse == null ? "–" : sgn(x.bourse)}</td></tr>`).join("");
  return `<div class="kpis" style="grid-template-columns:repeat(2,minmax(0,1fr));border-top:0;border-bottom:0"><div class="kpi"><small>Plus-value</small><b class="${pm.pv < 0 ? "neg" : ""}">${pm.pv == null ? "–" : sgn(pm.pv)}</b><small>${pct(pm.perf)} des versements</small></div><div class="kpi"><small>Effet bourse du mois</small><b>${pm.bourse == null ? "–" : sgn(pm.bourse)}</b><small>versé ce mois ${pm.versMois == null ? "–" : eur(pm.versMois, 0)}</small></div></div>
  ${peaRows ? `<div class="scroll"><table class="t"><thead><tr><th>Mois</th><th class="n">Versé</th><th class="n">Valeur</th><th class="n">Plus-value</th><th class="n">Perf.</th><th class="n hide-s">Bourse</th></tr></thead><tbody>${peaRows}</tbody></table></div>` : ""}`;
}
function patriRefresh() {
  const m = relMonth(), P = C.patri(S, m);
  $("#phead").innerHTML = pHead(m); $("#peaout").innerHTML = pPea(m);
  for (const c in CATS) { const e = document.getElementById("ct-" + c); if (e) e.textContent = eur(P[c], 0); }
  const s = document.querySelector('svg[data-chart="patri"]'); if (s && s._draw) s._draw();
}
function vPatri() {
  const ms = C.releveMonths(S), m = relMonth();
  const v = S.releves[m] || {}, P = C.patri(S, m);
  const form = ["liq", "pla", "bie", "det"].map(c => `<div class="cat"><span><span class="dot" style="background:${CCOL[c]}"></span>${CATS[c]}</span><span class="n" id="ct-${c}">${eur(P[c], 0)}</span></div>` + S.items.filter(it => it.cat === c).map(it => `<div class="fld"><label for="r-${it.id}">${esc(it.nom)}</label><input class="in" inputmode="decimal" id="r-${it.id}" data-rel="${it.id}" value="${v[it.id] == null ? "" : String(v[it.id]).replace(".", ",")}" placeholder="0"></div>`).join("")).join("");
  const prevM = ms.filter(x => x < m).pop();
  const objs = S.objectifs.map((o, k) => {
    const p = o.cible ? Math.min(1, (o.deja || 0) / o.cible) : 0;
    let mois = null; if (o.date) { const [yy, mm] = o.date.split("-").map(Number); const [ty, tm] = thisMonth().split("-").map(Number); mois = (yy - ty) * 12 + (mm - tm); }
    const reste = Math.max(0, (o.cible || 0) - (o.deja || 0));
    return `<div class="obj"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><b>${esc(o.nom)}</b><span class="n">${eur(o.deja || 0, 0)} / ${eur(o.cible || 0, 0)}</span></div><div class="gauge" style="height:8px"><span style="left:0;width:${p * 100}%;background:var(--epa)"></span></div>
    <div class="mut" style="font-size:14px;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><span>${o.date ? `Pour ${MOIS[+o.date.slice(5, 7) - 1]} ${o.date.slice(0, 4)}` : "Sans date"}${mois > 0 && reste ? ` · ${eur(reste / mois, 0)} par mois` : ""}</span><span><button class="btn" style="min-height:34px" data-oedit="${k}">Modifier</button></span></div></div>`;
  }).join("");
  return `<div id="phead">${pHead(m)}</div>
  <p class="mut" style="font-size:14px;margin:18px 0 0">Évolution par relevé, chiffre au-dessus : ce que je possède</p>
  <div class="fig" style="min-height:230px"><svg data-chart="patri" role="img" aria-label="Évolution du patrimoine par relevé"></svg></div>
  ${ms.length < 2 ? '<p class="mut" style="font-size:14px">Saisis un relevé à chaque fin de mois pour voir l\'évolution et l\'épargne réellement constatée.</p>' : ""}
  <div class="grid2">
   <div class="blk"><h2>Relevé de ${mName(m)}</h2><div class="row" style="margin:0 0 4px">${prevM ? `<button class="btn" id="pcopy">Reprendre le relevé de ${MOIS[+prevM.slice(5, 7) - 1]}</button>` : ""}${S.releves[m] ? '<button class="btn d" id="pdel">Supprimer ce relevé</button>' : ""}</div><div class="form" style="grid-template-columns:minmax(0,1fr)">${form}</div>
     <div class="row"><button class="btn" id="iadd">Ajouter une ligne</button></div></div>
   <div>
    <div class="blk"><h2>PEA</h2><p class="mut" style="margin:-6px 0 8px;font-size:14px">Les versements cumulés séparent ce que tu as versé de l'effet de la bourse.</p>
     <div class="fld"><label for="peav">Versements cumulés fin ${MOIS[+m.slice(5, 7) - 1]}</label><input class="in" inputmode="decimal" id="peav" data-pea="${m}" value="${S.peaVers[m] == null ? "" : String(S.peaVers[m]).replace(".", ",")}" placeholder="0"></div>
     <div id="peaout">${pPea(m)}</div></div>
    <div class="blk"><h2>Objectifs</h2>${objs || '<p class="mut">Aucun objectif.</p>'}<div class="row"><button class="btn" data-oedit="-1">Ajouter un objectif</button></div></div>
   </div>
  </div>`;
}
function objDialog(k) {
  const o = k >= 0 ? S.objectifs[k] : { nom: "", cible: "", deja: "", date: "" };
  modal(`<h2>${k >= 0 ? "Modifier l'objectif" : "Nouvel objectif"}</h2>
  <label for="onom">Nom</label><input class="in" id="onom" value="${esc(o.nom)}" placeholder="Apport appartement" autofocus>
  <label for="ocib">Montant visé</label><input class="in" id="ocib" inputmode="decimal" value="${o.cible === "" ? "" : esc(String(o.cible).replace(".", ","))}">
  <label for="odej">Déjà mis de côté</label><input class="in" id="odej" inputmode="decimal" value="${o.deja === "" ? "" : esc(String(o.deja).replace(".", ","))}">
  <label for="odat">Pour quand</label><input class="in" id="odat" type="month" value="${esc(o.date || "")}">
  <div class="foot">${k >= 0 ? '<button class="btn d" data-m="del">Supprimer</button>' : ""}<button class="btn" data-m="no">Annuler</button><button class="btn p" data-m="ok">Enregistrer</button></div>`, a => {
    if (a === "no") closeModal();
    if (a === "del") { S.objectifs.splice(k, 1); closeModal(); changed(); }
    if (a === "ok") { const n = { nom: $("#onom").value.trim() || "Objectif", cible: num($("#ocib").value) || 0, deja: num($("#odej").value) || 0, date: $("#odat").value }; if (k >= 0) S.objectifs[k] = n; else S.objectifs.push(n); closeModal(); changed(); }
  });
}

/* ---------- views: réglages ---------- */
function vReglages() {
  const accs = [...new Set([S.settings.compte, ...S.ops.map(o => o.acc)])];
  const comp = C.up(S.settings.compte), q = UI.rq.trim().toUpperCase();
  const tracked = S.ops.filter(o => C.up(o.acc) === comp).map(o => C.up(o.txt || o.lib));
  const rules = S.rules.map((r, i) => ({ r, i })).filter(x => !q || C.up(x.r.kw).includes(q) || C.up(x.r.poste).includes(q)).reverse();
  const rrows = rules.map(({ r, i }) => { const n = tracked.reduce((a, t) => a + (t.includes(C.up(r.kw)) ? 1 : 0), 0); return `<tr><td class="mut n">${i + 1}</td><td><b>${esc(r.kw)}</b>${r.auto ? ' <span class="tag">auto</span>' : ""}</td><td>${esc(r.poste)}</td><td class="n">${n}</td><td class="n"><button class="btn" style="min-height:36px;padding:0 10px" data-rdel="${i}" aria-label="Supprimer le mot-clé ${esc(r.kw)}">Suppr.</button></td></tr>`; }).join("");
  const abos = S.abos.map((a, i) => `<tr><td><input class="in" id="a-${i}" data-abo="${i}" data-f="nom" value="${esc(a.nom)}" aria-label="Nom" style="min-width:8em"></td><td><input class="in" data-abo="${i}" data-f="prix" inputmode="decimal" value="${String(a.prix ?? "").replace(".", ",")}" style="width:6em;text-align:right" aria-label="Prix"></td><td><select class="sel" data-abo="${i}" data-f="freq" aria-label="Fréquence">${FREQS.map(f => `<option${f === a.freq ? " selected" : ""}>${f}</option>`).join("")}</select></td><td><input class="in" type="date" data-abo="${i}" data-f="echeance" value="${esc(a.echeance || "")}" aria-label="Échéance" style="width:auto"></td><td style="text-align:center"><input type="checkbox" data-abo="${i}" data-f="actif"${a.actif ? " checked" : ""} aria-label="Actif" style="width:20px;height:20px"></td><td><button class="btn" style="min-height:36px;padding:0 10px" data-adel="${i}">Suppr.</button></td></tr>`).join("");
  return `<div class="hd"><h1>Réglages</h1></div>
  <div class="grid2" style="margin-top:0">
   <div>
    <div class="blk"><h2>Classement automatique</h2><p class="mut" style="margin:-6px 0 10px;font-size:14px">Une opération va dans la catégorie du dernier mot-clé ajouté qui apparaît dans son texte. Les plus récents sont en haut. Ceux ajoutés par le classement assisté (auto) passent après les tiens.</p>
     <div class="form" style="grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:8px;align-items:center"><input class="in" id="nkw" placeholder="Mot-clé (ex. LIDL)" autocapitalize="characters" aria-label="Nouveau mot-clé"><select class="sel" id="npo" aria-label="Catégorie">${posteOpts("")}</select><button class="btn p" id="radd">Ajouter</button></div>
     <input class="in" type="search" id="rq" placeholder="Filtrer les ${S.rules.length} mots-clés" value="${esc(UI.rq)}" style="margin-top:10px" aria-label="Filtrer les mots-clés">
     <div class="scroll" style="max-height:520px;overflow-y:auto;margin-top:6px"><table class="t"><thead><tr><th class="n">#</th><th>Mot-clé</th><th>Catégorie</th><th class="n">Opér.</th><th></th></tr></thead><tbody>${rrows}</tbody></table></div></div>
    <div class="blk" id="abos"><h2>Abonnements</h2><p class="mut" style="margin:-6px 0 10px;font-size:14px"><span id="abotot">${eur(C.aboMensuel(S.abos))}</span> par mois en équivalent mensuel. Ce total sert de budget pour la catégorie Abonnements.</p>${aboSuggest()}
     <div class="scroll"><table class="t"><thead><tr><th>Nom</th><th class="n">Prix</th><th>Fréquence</th><th>Échéance</th><th>Actif</th><th></th></tr></thead><tbody>${abos}</tbody></table></div>
     <div class="row"><button class="btn" id="aadd">Ajouter un abonnement</button></div></div>
   </div>
   <div>
    <div class="blk"><h2>Compte et seuil</h2>
     <div class="fld" style="grid-template-columns:minmax(0,1fr) minmax(0,1fr)"><label for="scomp">Compte suivi par le budget</label><select class="sel" id="scomp" style="width:100%">${accs.map(a => `<option${a === S.settings.compte ? " selected" : ""}>${esc(a)}</option>`).join("")}</select></div>
     <div class="fld"><label for="sseuil">Mouvement d'épargne au-delà duquel c'est « hors budget »</label><input class="in" id="sseuil" inputmode="decimal" value="${S.settings.seuil}"></div></div>
    <div class="blk"><h2>Catégories</h2><p class="mut" style="margin:-6px 0 10px;font-size:14px">Les catégories sans opération depuis un an et sans budget sont masquées des listes et du Budget. Elles réapparaissent dès qu'elles servent.</p>
     <p style="margin:0 0 8px">${unused().size ? "Masquées : " + [...unused()].map(esc).join(", ") + "." : "Aucune catégorie masquée."}</p>
     <label class="chk" style="margin:0"><input type="checkbox" id="sallp"${S.settings.allPostes ? " checked" : ""}><span>Afficher toutes les catégories</span></label></div>
    <div class="blk"><h2>Sécurité</h2>
     <p style="margin:0 0 10px">Données chiffrées dans ce navigateur (AES-256-GCM, clé dérivée par PBKDF2). Supabase ne reçoit que du texte chiffré, accessible seulement avec ton compte.${REMEMBER ? " La clé est mémorisée sur cet appareil." : " Verrouillage automatique après 15 minutes sans activité."}</p>
     <div class="row"><button class="btn" id="block">Verrouiller</button>${REMEMBER ? '<button class="btn" id="bforget">Oublier la clé sur cet appareil</button>' : '<button class="btn" id="bremember">Mémoriser sur cet appareil</button>'}<button class="btn" id="bnewkey">Changer de clé</button><button class="btn" id="blogout">Se déconnecter</button></div>
     <p class="mut" style="font-size:14px">Compte : ${esc(user && user.email || "")}</p></div>
    <div class="blk"><h2>Sauvegarde</h2><p class="mut" style="margin:-6px 0 10px;font-size:14px">Le fichier exporté n'est pas chiffré : garde-le en lieu sûr, il sert à recréer le coffre en cas de clé perdue.</p>
     <div class="row"><button class="btn" id="bexp">Exporter la sauvegarde (.json)</button><button class="btn" id="bexcel">Exporter pour l'Excel (.csv)</button><button class="btn" id="bexpcsv">Opérations pour un tableur (.csv)</button></div>
     <p class="mut" style="font-size:14px">Le fichier « pour l'Excel » a le format N26 : la macro ImporterCSV de ton classeur le lit et ignore les opérations déjà présentes.</p>
     <div class="row"><button class="btn" id="bhist">Versions précédentes</button><label class="btn filebtn">Importer un ancien relevé (.csv)<input type="file" id="csvold" accept=".csv,text/csv,text/plain"></label><label class="btn filebtn">Restaurer une sauvegarde<input type="file" id="bimp" accept=".json,application/json"></label></div>
     <div class="row"><button class="btn" id="bupd">Vérifier les mises à jour</button><span class="mut" style="font-size:14px">Version ${esc(BUILD)}</span></div>
     <p class="mut" style="font-size:14px">${S.ops.length.toLocaleString("fr-FR")} opérations · ${S.rules.length} mots-clés · ${C.releveMonths(S).length} relevé(s)${lastSaved ? " · enregistré le " + new Date(lastSaved).toLocaleString("fr-FR") : ""}</p></div>
   </div>
  </div>`;
}
function keyDialog() {
  let nk = VAULT.genKey(50);
  const draw = () => modal(`<h2>Nouvelle clé</h2><p>Les données seront rechiffrées avec cette clé. L'ancienne ne fonctionnera plus, sur aucun appareil.</p>
   <div class="keybox">${esc(nk.match(/.{1,10}/g).join(" "))}</div>
   <div class="row"><button class="btn" data-m="copy">Copier</button><button class="btn" data-m="regen">Autre clé</button></div>
   <label class="chk"><input type="checkbox" id="nkok"><span>J'ai rangé la nouvelle clé en lieu sûr.</span></label>
   <div class="foot"><button class="btn" data-m="no">Annuler</button><button class="btn p" data-m="ok" id="nkgo" disabled>Rechiffrer</button></div>`, async (a, el) => {
    if (a === "no") closeModal();
    if (a === "regen") { nk = VAULT.genKey(50); draw(); }
    if (a === "copy") copyKey(nk);
    if (a === "change" && el.id === "nkok") $("#nkgo").disabled = !el.checked;
    if (a === "ok") {
      el.disabled = true; el.innerHTML = '<span class="spin"></span>Chiffrement…';
      try {
        const salt = VAULT.newSalt(), key = await VAULT.derive(nk, salt, VAULT.IT);
        const old = { KEY, SALT, IT }; KEY = key; SALT = salt; IT = VAULT.IT; dirty = true; ver++;
        try { await saveNow(); } catch (e) { KEY = old.KEY; SALT = old.SALT; IT = old.IT; throw e; }
        if (REMEMBER) await IDB.set(idbName(), { salt, key });
        closeModal(); toast("Clé changée"); render();
      } catch (e) { el.disabled = false; el.textContent = "Rechiffrer"; toast("Échec, la clé n'a pas changé"); }
    }
  });
  draw();
}
function copyKey(k) {
  const done = () => toast("Clé copiée");
  try { navigator.clipboard.writeText(k).then(done, () => toast("Copie refusée : sélectionne la clé et copie-la")); } catch (e) { toast("Sélectionne la clé et copie-la"); }
}
async function saveFile(filename, data, type) {
  const blob = new Blob([data], { type: type || "application/octet-stream" });
  try {
    const file = new File([blob], filename, { type: blob.type });
    if (TOUCH && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return; }
  } catch (e) { if (e && e.name === "AbortError") return; }
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
async function historyDialog() {
  modal(`<h2>Versions précédentes</h2><p class="mut"><span class="spin"></span>Chargement…</p>`, a => { if (a === "close") closeModal(); });
  const { data, error } = await sb.from("vault_history").select("id,rev,saved_at,meta").eq("user_id", user.id).order("id", { ascending: false }).limit(60);
  if (error) return modal(`<h2>Versions précédentes</h2><p>Historique indisponible. Vérifie que le script SQL complet a été exécuté dans Supabase.</p><div class="foot"><button class="btn p" data-m="close">Fermer</button></div>`, () => closeModal());
  const rows = (data || []).map(h => { const old = h.meta && h.meta.salt !== SALT; return `<div class="rec"><span>${esc(new Date(h.saved_at).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" }))}${old ? ' <span class="mut">(ancienne clé)</span>' : ""}</span><button class="btn" style="min-height:36px" data-m="r:${+h.id}"${old ? " disabled" : ""}>Restaurer</button></div>`; }).join("");
  modal(`<h2>Versions précédentes</h2><p class="mut" style="margin:0 0 8px">Une copie est gardée au plus toutes les 6 heures, sur les 60 dernières.</p>${rows || "<p class=\"mut\">Aucune version pour l'instant.</p>"}<div class="foot"><button class="btn p" data-m="close">Fermer</button></div>`, async a => {
    if (a === "close") return closeModal();
    if (!a.startsWith("r:")) return;
    const r = await sb.from("vault_history").select("meta,ct,saved_at").eq("id", +a.slice(2)).maybeSingle();
    if (r.error || !r.data) return toast("Lecture impossible");
    let d; try { d = await VAULT.open(KEY, r.data.meta.iv, r.data.meta.z, r.data.ct); } catch (e) { return toast("Cette version est chiffrée avec une autre clé."); }
    closeModal();
    if (await ask("Restaurer cette version ?", `Version du ${esc(new Date(r.data.saved_at).toLocaleString("fr-FR"))} : ${esc(dataInfo(d))}. L'état actuel sera remplacé, il restera dans l'historique.`, "Restaurer", true)) { S = normalize(d); changed(true); saveNow().catch(() => { }); toast("Version restaurée"); }
  });
}

const csvCell = v => { const s = String(v ?? ""); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

/* ---------- abonnements détectés ---------- */
const det = () => DET || (DET = C.detectAbos(S, CLS, todayISO()));
function aboSuggest() {
  const D = det();
  if (!D.fresh.length && !D.changes.length) return "";
  const fr = D.fresh.map(f => `<div class="prow static">${av(f.poste)}<span class="pn">${esc(f.nom)}<span class="mut sub">${eur(f.prix)} par mois · ${f.n} prélèvements depuis ${MC[+f.first.slice(5, 7) - 1]}</span></span><span class="row" style="margin:0;flex-wrap:nowrap"><button class="btn" style="min-height:38px" data-abign="${esc(f.key)}">Ignorer</button><button class="btn p" style="min-height:38px" data-abadd="${esc(f.key)}">Ajouter</button></span></div>`).join("");
  const ch = D.changes.map(c => `<div class="prow static">${av(C.ABO_POSTE)}<span class="pn">${esc(c.nom)} : nouveau prix<span class="mut sub">${eur(c.old)} → <b class="${c.nw > c.old ? "neg" : "pos"}">${eur(c.nw)}</b>, prélevé le ${dFull(c.d)}</span></span><button class="btn p" style="min-height:38px" data-abupd="${c.i}">Mettre à jour</button></div>`).join("");
  return `<div class="sugbox"><b>Repéré dans tes opérations</b>${fr}${ch}</div>`;
}
function aboAlerts() {
  const D = det(), out = [];
  if (D.fresh.length) out.push(["info", `<b>${D.fresh.length} abonnement${D.fresh.length > 1 ? "s" : ""} détecté${D.fresh.length > 1 ? "s" : ""}</b> dans tes opérations : ${D.fresh.slice(0, 2).map(f => esc(f.nom)).join(", ")}${D.fresh.length > 2 ? "…" : ""}`, `data-goto="reglages" data-focus="abos"`]);
  D.changes.forEach(c => out.push(["warn", `<b>${esc(c.nom)}</b> : prix passé de ${eur(c.old)} à ${eur(c.nw)}`, `data-goto="reglages" data-focus="abos"`]));
  return out;
}

/* ---------- prévus ajustés automatiquement ---------- */
function prevDialog() {
  const ys = years(), base = UI.year && ys.includes(UI.year) ? UI.year : thisMonth().slice(0, 4);
  const st = { y: base, n: 6, mode: "moy" };
  const draw = () => {
    const R = C.suggestPrevus(S, CLS, todayISO(), st.n, st.mode), y = st.y;
    if (!R.months.length) return modal(`<h2>Ajuster les budgets</h2><p>Il faut au moins un mois complet d'opérations importées.</p><div class="foot"><button class="btn p" data-m="close">Fermer</button></div>`, () => closeModal());
    const per = R.months.length > 1 ? `de ${MOIS[+R.months[0].slice(5, 7) - 1]} ${R.months[0].slice(0, 4)} à ${MOIS[+R.months[R.months.length - 1].slice(5, 7) - 1]} ${R.months[R.months.length - 1].slice(0, 4)}` : mName(R.months[0]).toLowerCase();
    let rows = "";
    for (const t of ["var", "fix", "rev", "epa"]) {
      rows += `<div class="sghead"><span class="dot" style="background:${TCOL[t]}"></span>${TYPES[t]}</div>`;
      rows += R.rows.filter(r => r.type === t).map(r => {
        const i = R.rows.indexOf(r), cur = C.prevuOf(S, y, r.nom);
        if (r.nom === C.ABO_POSTE) return `<div class="sg">${av(r.nom, "sm")}<span class="pn">${esc(r.nom)}</span><span class="vals mut">auto : ${eur(C.aboMensuel(S.abos), 0)}, calculé depuis tes abonnements</span></div>`;
        const diff = Math.abs(r.sugg - cur), on = t === "var" && diff >= Math.max(10, 0.1 * cur);
        const hist = r.vals.map((v, k) => `${MC[+R.months[k].slice(5, 7) - 1]} ${Math.round(v).toLocaleString("fr-FR")} €`).join(" · ");
        return `<div class="sg"><input type="checkbox" id="sgc-${i}" data-sg="${i}"${on ? " checked" : ""} aria-label="Appliquer pour ${esc(r.nom)}"><label for="sgc-${i}" class="pn">${esc(r.nom)}</label><span class="vals"><span class="mut">${eur(cur, 0)} →</span><input class="in" inputmode="decimal" id="sgv-${i}" value="${r.sugg}" aria-label="Nouveau budget ${esc(r.nom)}"> €</span><span class="hist mut">${hist}</span></div>`;
      }).join("");
    }
    modal(`<h2>Ajuster les budgets</h2>
    <p class="mut" style="margin:0">Calcul sur tes ${R.months.length} derniers mois complets, ${per}. Le mois en cours n'est pas compté.</p>
    <div class="chips" style="margin-top:12px">${[3, 6, 12].map(n => `<button data-m="n:${n}" aria-pressed="${st.n === n}">${n} mois</button>`).join("")}<button data-m="mode:moy" aria-pressed="${st.mode === "moy"}">Moyenne</button><button data-m="mode:med" aria-pressed="${st.mode === "med"}">Médiane</button></div>
    <p class="mut" style="font-size:13px;margin:8px 0 0">${st.mode === "moy" ? "La moyenne lisse aussi les gros mois (vacances, cadeaux) : c'est ce qu'il faut mettre de côté chaque mois." : "La médiane ignore les mois exceptionnels : elle reflète un mois ordinaire."}</p>
    <label for="sgy" style="margin-top:12px">Appliquer aux budgets de</label><select class="sel" id="sgy">${[...new Set([...ys, String(+thisMonth().slice(0, 4) + 1)])].sort().map(x => `<option${x === y ? " selected" : ""}>${x}</option>`).join("")}</select>
    <p class="mut" style="font-size:13px;margin:8px 0 0">Les dépenses variables qui s'écartent du budget sont cochées. Coche les autres si tu veux ; tu peux aussi corriger chaque montant.</p>
    <div class="sglist">${rows}</div>
    <div class="foot"><button class="btn" data-m="close">Annuler</button><button class="btn p" data-m="apply">Appliquer à ${esc(y)}</button></div>`, (a, el) => {
      if (a === "close") return closeModal();
      if (a.startsWith("n:")) { st.n = +a.slice(2); return draw(); }
      if (a.startsWith("mode:")) { st.mode = a.slice(5); return draw(); }
      if (a === "change" && el.id === "sgy") { st.y = el.value; return draw(); }
      if (a === "input" && el.id && el.id.startsWith("sgv-")) { const c = document.getElementById("sgc-" + el.id.slice(4)); if (c) c.checked = true; return; }
      if (a === "apply") {
        let n = 0; S.prevu[y] = S.prevu[y] || {};
        document.querySelectorAll("[data-sg]").forEach(c => { if (!c.checked) return; const r = R.rows[+c.dataset.sg], v = num(document.getElementById("sgv-" + c.dataset.sg).value); if (v == null) return; S.prevu[y][r.nom] = v; n++; });
        closeModal();
        if (!n) return toast("Aucun budget modifié");
        UI.year = y; changed(); toast(`${n} budget${n > 1 ? "s" : ""} ${y} ajusté${n > 1 ? "s" : ""}`);
      }
    });
  };
  draw();
}

/* ---------- import CSV : aperçu, étiquette d'import, annulation ---------- */
async function onCSV(file) {
  let text; try { text = await file.text(); } catch (e) { return toast("Fichier illisible"); }
  const r = C.csvToOps(text, S.settings.compte);
  if (!r.ops.length) return modal(`<h2>Format non reconnu</h2><p>Je n'ai trouvé aucune opération lisible dans <b>${esc(file.name)}</b>. Il faut un export CSV avec au moins une colonne de date et une colonne de montant (ou Débit / Crédit).</p>${r.head ? `<p class="mut" style="font-size:13px">Première ligne lue : <code>${esc(r.head.join(" | ").slice(0, 200))}</code></p>` : ""}<div class="foot"><button class="btn p" data-m="ok">OK</button></div>`, () => closeModal());
  const d = C.dedupe(S.ops, r.ops), fr = d.fresh;
  const cr = C.compileRules(S.rules), comp = C.up(S.settings.compte);
  const nac = fr.filter(o => C.up(o.acc) === comp && C.posteAuto(o.txt, cr) === C.A_CLASSER).length;
  const ds = fr.map(o => o.d).sort();
  const accs = {}; fr.forEach(o => accs[o.acc] = (accs[o.acc] || 0) + 1);
  const tracked = fr.filter(o => C.up(o.acc) === comp).length, zero = fr.filter(o => o.amt === 0).length;
  const sample = fr.slice(0, 4).map(o => `<div class="rec"><span>${dFull(o.d)} · ${esc(o.lib || "(sans libellé)")}<span class="mut sub" style="display:block;font-size:13px">${esc(o.acc)}</span></span><b class="n ${o.amt > 0 ? "pos" : ""}">${sgn(o.amt, 2)}</b></div>`).join("");
  const warn = [];
  if (fr.length && !tracked) warn.push(`Aucune de ces opérations n'est sur ton compte suivi (« ${esc(S.settings.compte)} ») : elles seront ignorées du budget.`);
  if (zero > fr.length * 0.2) warn.push(`${zero} opérations ont un montant de 0 € : vérifie que c'est le bon fichier.`);
  if (r.order === "mdy") warn.push("Dates lues au format américain (mois/jour/année).");
  modal(`<h2>Import du relevé</h2><p class="mut" style="margin:0">${esc(file.name)} · format ${esc(r.format)}</p>
  <div class="kpis" style="grid-template-columns:repeat(2,minmax(0,1fr));margin-top:14px"><div class="kpi"><small>Nouvelles opérations</small><b>${fr.length.toLocaleString("fr-FR")}</b></div><div class="kpi"><small>Doublons ignorés</small><b>${d.dup.toLocaleString("fr-FR")}</b></div></div>
  ${fr.length ? `<p>Du ${dFull(ds[0])} au ${dFull(ds[ds.length - 1])}. ${nac ? `<b>${nac}</b> ne sont pas reconnues par ton classement automatique : celles dont le marchand est sûr seront classées toutes seules.` : tracked ? "Toutes celles du compte suivi sont reconnues par ton classement automatique." : ""}</p>
  <p class="mut" style="font-size:14px;margin:0">Comptes : ${Object.entries(accs).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([a, n]) => `${esc(a)} (${n.toLocaleString("fr-FR")})`).join(", ")}${Object.keys(accs).length > 4 ? "…" : ""}</p>
  <h3>Aperçu</h3>${sample}` : "<p>Tout ce fichier est déjà importé.</p>"}
  ${warn.map(w => `<p class="banner" style="display:block;margin:10px 0 0">${w}</p>`).join("")}
  ${r.bad ? `<p class="mut">${r.bad} ligne(s) illisible(s) ignorée(s).</p>` : ""}
  <div class="foot"><button class="btn" data-m="no">Annuler</button>${fr.length ? `<button class="btn p" data-m="go" autofocus>Importer ${fr.length.toLocaleString("fr-FR")} opération${fr.length > 1 ? "s" : ""}</button>` : ""}</div>`,
    a => {
      if (a === "no") closeModal();
      if (a === "go") {
        const imp = Date.now().toString(36);
        fr.forEach(o => o.imp = imp);
        S.ops.push(...fr);
        S.imports = (S.imports || []).concat([{ id: imp, at: todayISO(), file: file.name, n: fr.length }]).slice(-20);
        closeModal();
        recompute();
        const na = autoSure(imp), left = S.ops.reduce((n, o, i) => n + (o.imp === imp && CLS[i] === C.A_CLASSER ? 1 : 0), 0);
        const inCl = route() === "cloture";
        if (!inCl) { UI.ops = { m: "", p: left ? C.A_CLASSER : "", q: "", other: false, n: 80 }; if (route() !== "operations") location.hash = "operations"; }
        if (inCl && UI.cl && (clSteps()[UI.cl.step] || [])[0] === "releve") { UI.cl.step++; UI.cl.i = 0; }
        changed(false); saveNow().catch(() => { });
        toast(`${fr.length.toLocaleString("fr-FR")} opération${fr.length > 1 ? "s" : ""} importée${fr.length > 1 ? "s" : ""}${na ? ` · ${na.toLocaleString("fr-FR")} classée${na > 1 ? "s" : ""} toute${na > 1 ? "s" : ""} seule${na > 1 ? "s" : ""}` : ""}`);
        if (left >= 5 && !inCl) { TRI.skip.clear(); triDialog(`Import terminé : ${fr.length.toLocaleString("fr-FR")} opérations ajoutées${na ? `, dont ${na.toLocaleString("fr-FR")} classées toutes seules` : ""}.`); }
      }
    });
}
// Applies the "sure" suggestions of the merchants present in an import, without asking
function autoSure(imp) {
  const M = C.learn(S, CLS), G = C.groupsToClassify(S, CLS, M);
  const sure = G.filter(g => g.p && g.c >= 0.84 && (g.src === "appris" || g.src === "connu") && g.idx.some(i => S.ops[i].imp === imp));
  if (!sure.length) return 0;
  const before = CLS.reduce((n, p) => n + (p === C.A_CLASSER ? 1 : 0), 0);
  for (const g of sure) {
    if (g.kw) S.rules.unshift({ kw: g.kw, poste: g.p, auto: 1, imp });
    for (const i of g.idx) if (S.ops[i].imp === imp && (!g.kw || !C.up(S.ops[i].txt || S.ops[i].lib).includes(g.kw))) S.ops[i].forced = g.p;
  }
  recompute();
  return before - CLS.reduce((n, p) => n + (p === C.A_CLASSER ? 1 : 0), 0);
}
function lastImport() { const l = (S.imports || []).slice(-1)[0]; return l && S.ops.some(o => o.imp === l.id) ? l : null; }
async function undoImport() {
  const l = lastImport(); if (!l) return toast("Aucun import à annuler");
  if (!(await ask("Annuler le dernier import ?", `${l.n.toLocaleString("fr-FR")} opérations importées le ${dFull(l.at)} depuis « ${esc(l.file)} » seront retirées. Les catégories choisies à la main sur ces opérations${S.rules.some(r => r.imp === l.id) ? " et les mots-clés ajoutés automatiquement à cet import" : ""} seront aussi retirés.`, "Retirer ces opérations", true))) return;
  const before = S.ops.length; S.ops = S.ops.filter(o => o.imp !== l.id); S.imports = S.imports.filter(x => x.id !== l.id); S.rules = S.rules.filter(r => r.imp !== l.id);
  UI.ops = { m: "", p: "", q: "", other: false, n: 80 }; UI.month = null;
  changed(true); saveNow().catch(() => { }); toast(`${before - S.ops.length} opérations retirées`);
}
let LASTERR = null;
function errBox(v, err) {
  LASTERR = `${v} : ${err && err.message}\n${err && err.stack || ""}`.slice(0, 2000);
  const li = S && lastImport();
  return `<div class="banner" style="display:block;margin-top:24px"><h2 style="margin-bottom:8px">Cet écran n'a pas pu s'afficher</h2><p style="margin:0 0 8px">Une donnée inattendue bloque l'affichage. Tes autres écrans restent utilisables et rien n'est perdu.</p><code>${esc(err && err.message)}</code>
  <div class="row">${li ? `<button class="btn p" id="bundo">Annuler le dernier import (${li.n.toLocaleString("fr-FR")} opérations)</button>` : ""}<button class="btn" id="bhist">Versions précédentes</button><button class="btn" id="errcopy">Copier le détail pour Claude</button></div></div>`;
}

/* ---------- classement assisté ---------- */
const TRI = { skip: new Set(), f: "all", n: 25, pick: {}, claude: {}, ask: null, mode: "list", head: "", imp: null };
const KIND_FR = { "PRESENTMENT": "carte", "DEBIT TRANSFER": "virement émis", "CREDIT TRANSFER": "virement reçu", "DIRECT DEBIT": "prélèvement", "MASTERCARD PAYMENT": "carte" };
const triLvl = g => !g.p ? "inc" : g.c >= 0.84 ? "sur" : "prob";
const nAC = () => CLS.reduce((n, p) => n + (p === C.A_CLASSER ? 1 : 0), 0);
function triGroups() {
  const M = C.learn(S, CLS);
  const G = C.groupsToClassify(S, CLS, M).filter(g => !TRI.skip.has(g.key));
  for (const g of G) {
    const cl = TRI.claude[g.key];
    if (cl && triLvl(g) !== "sur") { g.p = cl; g.c = 0.7; g.src = "claude"; }
  }
  return G;
}
function triApply(list) {
  const before = nAC();
  for (const [g, p] of list) {
    if (!p) continue;
    if (g.kw) S.rules.unshift({ kw: g.kw, poste: p, auto: 1 });
    for (const i of g.idx) if (!g.kw || !C.up(S.ops[i].txt || S.ops[i].lib).includes(g.kw)) S.ops[i].forced = p;
    delete TRI.pick[g.key]; delete TRI.claude[g.key];
  }
  recompute(); markDirty(); render();
  return before - nAC();
}
// Classe tout seul les marchands « sûrs » ; les règles/forçages portent l'id de l'import pour pouvoir annuler
function triAuto(imp) {
  TRI.skip.clear();
  const G = triGroups().filter(g => triLvl(g) === "sur" && g.src !== "claude");
  if (!G.length) return 0;
  const before = nAC();
  for (const g of G) {
    if (g.kw) S.rules.unshift({ kw: g.kw, poste: g.p, auto: 1, imp });
    for (const i of g.idx) if (!g.kw || !C.up(S.ops[i].txt || S.ops[i].lib).includes(g.kw)) { S.ops[i].forced = g.p; S.ops[i].fa = imp; }
  }
  recompute();
  const n = before - nAC(), li = (S.imports || []).find(x => x.id === imp);
  if (li && n) li.auto = n;
  return n;
}
function undoAuto(imp) {
  const li = (S.imports || []).find(x => x.id === imp), n = li && li.auto || 0;
  S.rules = S.rules.filter(r => r.imp !== imp);
  S.ops.forEach(o => { if (o.fa === imp) { delete o.forced; delete o.fa; } });
  if (li) delete li.auto;
  changed(true); toast(`Classement automatique annulé${n ? ` : ${n} opération${n > 1 ? "s" : ""} de nouveau sans catégorie` : ""}`);
}
function triPeriod(g) {
  const a = MC[+g.from.slice(5, 7) - 1] + " " + g.from.slice(0, 4), b = MC[+g.to.slice(5, 7) - 1] + " " + g.to.slice(0, 4);
  return a === b ? a : a + " → " + b;
}
function triWhy(g) {
  if (!g.p) return "Inconnu : choisis la catégorie";
  if (g.src === "claude") return "Proposé par Claude";
  if (g.src === "appris") return "Sûr : tu as déjà classé ce marchand ici";
  if (g.src === "connu") return g.c >= 0.84 ? "Sûr : commerce connu" : "Probable : commerce connu, mais c'est une entrée d'argent";
  return "Probable : ressemble à tes opérations de cette catégorie";
}
function triDialog(head, imp) {
  if (head != null) TRI.head = head;
  TRI.imp = imp || null;
  TRI.mode = "list";
  let cur = [];
  const draw = keepScroll => {
    const sh = $("#mbody"), top = keepScroll ? sh.scrollTop : 0;
    if (TRI.mode === "claude") return drawClaude();
    const G = triGroups(), cnt = { sur: 0, prob: 0, inc: 0 }, nops = G.reduce((s, g) => s + g.idx.length, 0);
    G.forEach(g => cnt[triLvl(g)]++);
    const ncl = G.filter(g => g.src === "claude").length;
    if (!G.length) {
      const sk = TRI.skip.size;
      return modal(`<h2>Tout est classé</h2><div class="todo">${ICON.ok}<div>${sk ? `Il reste ${nAC().toLocaleString("fr-FR")} opération(s) mise(s) de côté avec « Plus tard ».` : "Toutes les opérations du compte suivi ont une catégorie."}</div></div>
      <div class="foot">${sk ? '<button class="btn" data-m="unskip">Les revoir</button>' : ""}<button class="btn p" data-m="close">Fermer</button></div>`, a => { if (a === "unskip") { TRI.skip.clear(); return draw(); } closeModal(); });
    }
    if (TRI.f !== "all" && !cnt[TRI.f] && TRI.f !== "claude") TRI.f = "all";
    cur = G.filter(g => TRI.f === "all" || (TRI.f === "claude" ? g.src === "claude" : triLvl(g) === TRI.f));
    const chip = (f, label, n) => `<button data-m="f:${f}" aria-pressed="${TRI.f === f}">${label} (${n})</button>`;
    const card = (g, i) => {
      const p = TRI.pick[g.key] ?? g.p ?? "", lvl = triLvl(g), kind = KIND_FR[g.kind] || (g.kind ? g.kind.toLowerCase() : "");
      return `<div class="tri"><div class="trh">${av(p || C.A_CLASSER)}<span class="pn"><b>${esc(g.lib || "(sans libellé)")}</b><span class="mut sub">${g.idx.length} opération${g.idx.length > 1 ? "s" : ""} · ${triPeriod(g)}${kind ? " · " + esc(kind) : ""}</span></span><b class="n ${g.tot > 0 ? "pos" : ""}">${sgn(g.tot, 2)}</b></div>
      <div class="trs"><select class="sel" id="trp-${i}" aria-label="Catégorie pour ${esc(g.lib)}">${p ? "" : '<option value="">Choisir une catégorie…</option>'}${posteOpts(p)}</select><button class="btn p" data-m="ok:${i}">Valider</button></div>
      <div class="trf"><p class="trw ${TRI.pick[g.key] && TRI.pick[g.key] !== g.p ? "man" : g.src === "claude" ? "cl" : lvl}"><i></i>${TRI.pick[g.key] && TRI.pick[g.key] !== g.p ? "Choisi par toi" : triWhy(g)}</p><button class="trskip" data-m="skip:${i}">Plus tard</button></div></div>`;
    };
    modal(`<h2>Classement assisté</h2>
    ${TRI.head ? `<p style="margin:0 0 6px"><b>${esc(TRI.head)}</b>${TRI.imp && ((S.imports || []).find(x => x.id === TRI.imp) || {}).auto ? ` <button class="trskip" data-m="undoauto">Annuler le classement automatique</button>` : ""}</p>` : ""}
    <p class="mut" style="margin:0">${nops.toLocaleString("fr-FR")} opération${nops > 1 ? "s" : ""} sans catégorie, regroupée${nops > 1 ? "s" : ""} en ${G.length} marchand${G.length > 1 ? "s" : ""}. Les catégories sont devinées d'après tes classements et une liste de commerces connus, sans rien envoyer. Chaque validation enrichit le classement automatique pour les prochains imports.</p>
    ${cnt.sur ? `<button class="btn p" data-m="allsur" style="width:100%;margin-top:14px">Valider les ${cnt.sur} suggestion${cnt.sur > 1 ? "s" : ""} sûre${cnt.sur > 1 ? "s" : ""}</button>` : ""}
    ${ncl ? `<button class="btn" data-m="allcl" style="width:100%;margin-top:10px">Valider les ${ncl} proposition${ncl > 1 ? "s" : ""} de Claude</button>` : ""}
    <div class="chips" style="margin-top:14px">${chip("all", "Tous", G.length)}${cnt.sur ? chip("sur", "Sûrs", cnt.sur) : ""}${cnt.prob ? chip("prob", "Probables", cnt.prob) : ""}${cnt.inc ? chip("inc", "Inconnus", cnt.inc) : ""}${ncl ? chip("claude", "Claude", ncl) : ""}</div>
    <div class="trlist">${cur.slice(0, TRI.n).map(card).join("")}</div>
    ${cur.length > TRI.n ? `<div class="row" style="justify-content:center;margin-top:12px"><button class="btn" data-m="more">Afficher ${Math.min(25, cur.length - TRI.n)} de plus (${cur.length - TRI.n} restants)</button></div>` : ""}
    ${cnt.inc + cnt.prob ? `<div class="callout" style="margin-top:16px"><b>Il en reste beaucoup d'inconnus ?</b><p class="mut" style="margin:4px 0 10px;font-size:14px">Claude peut deviner les autres commerces. Tu copies la demande, tu la colles dans l'app Claude, puis tu colles sa réponse ici. Seuls les noms des marchands et leurs montants moyens sont copiés.</p><button class="btn" data-m="claude">Demander à Claude</button></div>` : ""}
    <div class="foot"><button class="btn p" data-m="close">Fermer</button></div>`, (a, el) => {
      if (a === "close") return closeModal();
      if (a === "undoauto") { undoAuto(TRI.imp); TRI.head = "Classement automatique annulé."; TRI.imp = null; return draw(); }
      if (a === "more") { TRI.n += 25; return draw(true); }
      if (a.startsWith("f:")) { TRI.f = a.slice(2); TRI.n = 25; return draw(); }
      if (a === "change" && el.id && el.id.startsWith("trp-")) { const g = cur[+el.id.slice(4)]; if (g) TRI.pick[g.key] = el.value; const w = el.closest(".tri").querySelector(".trw"); if (w && el.value !== g.p) { w.className = "trw man"; w.innerHTML = "<i></i>Choisi par toi"; } return; }
      if (a.startsWith("skip:")) { const g = cur[+a.slice(5)]; if (g) TRI.skip.add(g.key); return draw(true); }
      if (a.startsWith("ok:")) {
        const i = +a.slice(3), g = cur[i], p = document.getElementById("trp-" + i)?.value;
        if (!g) return;
        if (!p) { toast("Choisis d'abord une catégorie"); return document.getElementById("trp-" + i)?.focus(); }
        const n = triApply([[g, p]]); toast(`${n} opération${n > 1 ? "s" : ""} → ${p}`); return draw(true);
      }
      if (a === "allsur" || a === "allcl") {
        const L = G.filter(g => a === "allsur" ? triLvl(g) === "sur" && g.src !== "claude" : g.src === "claude").map(g => [g, TRI.pick[g.key] || g.p]);
        const n = triApply(L); toast(`${n.toLocaleString("fr-FR")} opération${n > 1 ? "s" : ""} classée${n > 1 ? "s" : ""}`); return draw();
      }
      if (a === "claude") { TRI.mode = "claude"; return draw(); }
    });
    if (keepScroll) sh.scrollTop = top;
  };
  const drawClaude = () => {
    const G = triGroups().filter(g => triLvl(g) !== "sur").slice(0, 150);
    TRI.ask = G.map(g => g.key);
    const postes = S.postes.filter(p => !hidden().has(p.nom)).map(p => `- ${p.nom} (${TYPES[p.type].toLowerCase()})`).concat([`- ${S.hb}`]).join("\n");
    const lines = G.map((g, k) => { const kind = KIND_FR[g.kind] || "opération"; return `${k + 1}. ${g.lib} — ${g.idx.length} × ${kind}, ${eur(g.tot / g.idx.length, 2)} en moyenne`; }).join("\n");
    const prompt = `Je classe les opérations de mon compte bancaire (France) dans mes catégories de budget. Pour chaque marchand ci-dessous, donne la catégorie la plus probable parmi ma liste.\n\nRéponds uniquement par une ligne par marchand, au format « numéro = catégorie », en recopiant exactement le nom de la catégorie. Mets « ? » si tu ne sais vraiment pas.\n\nMes catégories :\n${postes}\n\nMarchands (montant négatif = dépense) :\n${lines}`;
    modal(`<h2>Demander à Claude</h2>
    <p class="mut" style="margin:0">${G.length} marchand${G.length > 1 ? "s" : ""} non sûr${G.length > 1 ? "s" : ""}${triGroups().filter(g => triLvl(g) !== "sur").length > 150 ? " (les 150 plus fréquents)" : ""}.</p>
    <h3>1. Copie la demande</h3>
    <textarea class="in" id="clq" readonly rows="5" style="width:100%;font-size:13px;font-family:inherit">${esc(prompt)}</textarea>
    <div class="row" style="margin-top:8px"><button class="btn p" data-m="copy">Copier</button>${navigator.share ? '<button class="btn" data-m="share">Partager vers Claude</button>' : ""}</div>
    <h3>2. Colle-la dans l'app Claude, puis colle sa réponse ici</h3>
    <textarea class="in" id="cla" rows="6" style="width:100%;font-size:14px;font-family:inherit" placeholder="1 = Courses alimentaires&#10;2 = Restaurants / sorties&#10;…"></textarea>
    <p class="mut" id="clr" style="font-size:14px"></p>
    <div class="foot"><button class="btn" data-m="back">Retour</button><button class="btn p" data-m="read">Appliquer la réponse</button></div>`, async (a, el) => {
      if (a === "back") { TRI.mode = "list"; return draw(); }
      if (a === "copy") {
        try { await navigator.clipboard.writeText(prompt); toast("Demande copiée"); }
        catch (e) { const t = $("#clq"); t.focus(); t.select(); try { document.execCommand("copy"); toast("Demande copiée"); } catch (e2) { toast("Sélectionne le texte et copie-le"); } }
        return;
      }
      if (a === "share") { try { await navigator.share({ text: prompt }); } catch (e) { } return; }
      if (a === "input" && el.id === "cla") { const r = triParse(el.value); $("#clr").textContent = el.value.trim() ? `${r.ok} catégorie${r.ok > 1 ? "s" : ""} reconnue${r.ok > 1 ? "s" : ""}${r.bad ? `, ${r.bad} ligne${r.bad > 1 ? "s" : ""} non reconnue${r.bad > 1 ? "s" : ""}` : ""}.` : ""; return; }
      if (a === "read") {
        const r = triParse($("#cla").value);
        if (!r.ok) { $("#clr").textContent = "Aucune ligne « numéro = catégorie » reconnue. Colle la réponse complète de Claude."; return; }
        Object.assign(TRI.claude, r.map);
        TRI.mode = "list"; TRI.f = "claude"; TRI.n = 25; draw();
        toast(`${r.ok} proposition${r.ok > 1 ? "s" : ""} de Claude : vérifie puis valide`);
      }
    });
  };
  draw();
}
function triParse(txt) {
  const norm = s => C.up(s).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Z0-9]+/g, "");
  const names = S.postes.map(p => p.nom).concat([S.hb]).map(n => [n, norm(n)]);
  const map = {}; let ok = 0, bad = 0;
  for (const line of String(txt || "").split(/\r?\n/)) {
    const m = line.replace(/[*_`»«"]/g, "").match(/^\s*[-•]?\s*(\d{1,3})\s*[.):=–—\-]+\s*(.+?)\s*$/);
    if (!m) continue;
    const key = (TRI.ask || [])[+m[1] - 1], v = m[2].replace(/\s*\(.*$/, "").trim();
    if (!key) { bad++; continue; }
    if (/^\?+$/.test(v)) continue;
    const n = norm(v);
    const hit = names.find(x => x[1] === n) || (n.length >= 5 && names.find(x => x[1].startsWith(n) || n.startsWith(x[1].slice(0, Math.max(8, x[1].length - 6)))));
    if (hit) { map[key] = hit[0]; ok++; } else bad++;
  }
  return { map, ok, bad };
}

/* ---------- assistant de clôture du mois ---------- */
const PEA_ID = "i5";
const STEPS = [["releve", "Relevé bancaire"], ["classer", "Opérations sans catégorie"], ["soldes", "Soldes des comptes"], ["pea", "PEA"], ["autres", "Autres lignes"], ["recap", "Récapitulatif"]];
const fmtIn = v => v == null ? "" : String(C.r2(v)).replace(".", ",");
const prevRel = m => { const ms = C.releveMonths(S).filter(x => x < m); return ms.length ? ms[ms.length - 1] : null; };
const relVal = (m, id) => { const v = (S.releves[m] || {})[id]; return v == null || v === "" ? null : Number(v); };
const lastDay = m => { const d = new Date(+m.slice(0, 4), +m.slice(5, 7), 0); return d.getDate() + " " + MOIS[d.getMonth()]; };
function clMonthDefault() { const lm = addM(thisMonth(), -1); return (S.clotures || {})[lm] ? thisMonth() : lm; }
// Steps with nothing to do are left out: "classer" only while the month has unclassified operations
function clSteps() {
  const m = UI.cl && UI.cl.m, todo = m && S.ops.some((o, i) => CLS[i] === C.A_CLASSER && o.d.startsWith(m));
  return STEPS.filter(s => (s[0] !== "pea" || S.items.some(it => it.id === PEA_ID)) && (s[0] !== "classer" || todo));
}
const clImported = m => { const comp = C.up(S.settings.compte), end = m + "-" + String(new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate() - 2).padStart(2, "0"); return S.ops.some(o => C.up(o.acc) === comp && o.d >= end); };
function startCloture(m) { UI.cl = { m: m || clMonthDefault(), step: 0, i: 0, skip: [] }; go("cloture"); }
function askedItems(m) {
  const pm = prevRel(m);
  return S.items.filter(it => it.id !== PEA_ID && (it.ask === true || (it.ask !== false && (it.cat === "liq" || it.cat === "pla") && (relVal(pm || m, it.id) || 0) !== 0)));
}
const keypad = () => `<div class="kp" role="group" aria-label="Pavé numérique">${["7", "8", "9", "⌫", "4", "5", "6", "+", "1", "2", "3", "−", "C", "0", ",", "="].map(k => `<button type="button" data-kp="${k}" aria-label="${k === "⌫" ? "Effacer" : k === "C" ? "Tout effacer" : k}">${k}</button>`).join("")}</div>`;
const kin = (id, val, label) => `<input class="in big kpf" id="${id}" inputmode="${TOUCH ? "none" : "decimal"}" autocomplete="off" spellcheck="false" value="${esc(fmtIn(val))}" aria-label="${esc(label)}">`;
function clFoot(next, extra) {
  return `<div class="wzfoot"><button class="btn" data-clnav="-1"${UI.cl.step === 0 && !UI.cl.i ? " disabled" : ""}>Retour</button><span class="row" style="margin:0">${extra || ""}${next || '<button class="btn p" data-clnav="1">Suivant</button>'}</span></div>`;
}
function vCloture() {
  if (!UI.cl) UI.cl = { m: clMonthDefault(), step: 0, i: 0, skip: [] };
  const cl = UI.cl, m = cl.m, steps = clSteps(); cl.step = Math.max(0, Math.min(cl.step, steps.length - 1));
  const st = steps[cl.step][0], mn = MOIS[+m.slice(5, 7) - 1], comp = C.up(S.settings.compte), pm = prevRel(m);
  const months = []; for (let k = 6; k >= 0; k--) months.push(addM(thisMonth(), -k));
  if (!months.includes(m)) months.unshift(m);
  const opts = months.reverse().map(x => `<option value="${x}"${x === m ? " selected" : ""}>${mName(x)}${(S.clotures || {})[x] ? " ✓" : ""}</option>`).join("");
  let body = "";
  if (st === "releve") {
    const n = S.ops.filter(o => o.d.startsWith(m) && C.up(o.acc) === comp).length;
    const last = S.ops.reduce((a, o) => o.d > a ? o.d : a, "");
    const done = clImported(m);
    body = `<h2>${done ? "Relevé déjà importé" : "Importe ton relevé N26"}</h2><p>${done ? `Les opérations de ${mn} sont là jusqu'à la fin du mois. Tu peux passer à la suite.` : `Exporte depuis N26 le CSV qui couvre ${mn} jusqu'au ${lastDay(m)}, puis dépose-le ici. Les opérations déjà présentes sont ignorées, et celles dont le marchand est connu sont classées toutes seules.`}</p>
    <div class="card"><div class="rec"><span>Opérations de ${mn} déjà importées</span><b class="n">${n}</b></div><div class="rec" style="border:0"><span>Dernière opération connue</span><b class="n">${last ? dFull(last) : "–"}</b></div>
    <div class="row"><label class="btn${done ? "" : " p"} filebtn">${done ? "Importer un autre CSV" : "Importer le CSV"}<input type="file" id="csvf" accept=".csv,text/csv,text/plain"></label></div></div>${clFoot(done ? null : '<button class="btn" data-clnav="1">Passer</button>')}`;
  } else if (st === "classer") {
    const list = S.ops.map((o, i) => i).filter(i => CLS[i] === C.A_CLASSER && S.ops[i].d.startsWith(m) && !cl.skip.includes(i));
    if (!list.length) {
      const sk = cl.skip.filter(i => CLS[i] === C.A_CLASSER).length;
      body = `<h2>Tout est classé</h2><div class="todo">${ICON.ok}<div>Les opérations de ${mn} ont toutes une catégorie.${sk ? ` ${sk} passée${sk > 1 ? "s" : ""} reste${sk > 1 ? "nt" : ""} à classer plus tard.` : ""}</div></div>${clFoot()}`;
    } else {
      const i = list[0], o = S.ops[i], freq = {};
      S.ops.forEach((x, k) => { const p = CLS[k]; if (p && p !== C.A_CLASSER && p !== C.AUTRE && (x.amt > 0) === (o.amt > 0)) freq[p] = (freq[p] || 0) + 1; });
      const sg = C.suggest(C.learn(S, CLS), o);
      const top = [...new Set([...(sg ? [sg.p] : []), ...Object.entries(freq).sort((a, b) => b[1] - a[1]).map(x => x[0])])].slice(0, 8);
      body = `<h2>${list.length} opération${list.length > 1 ? "s" : ""} sans catégorie</h2>
      <div class="card"><div class="mut">${dFull(o.d)}</div><div style="font-size:20px;font-weight:700;margin-top:2px;overflow-wrap:anywhere">${esc(o.lib || "(sans libellé)")}</div><div class="big ${o.amt > 0 ? "pos" : ""}" style="text-align:left;min-height:0;margin-top:4px">${sgn(o.amt, 2)}</div>
      <details><summary class="mut" style="font-size:14px">Texte complet</summary><code>${esc(o.txt)}</code></details></div>
      <p style="margin:18px 0 0;font-weight:700">Dans quelle catégorie ?</p>
      <div class="pchips">${top.map(p => `<button data-clpick="${esc(p)}" data-cli="${i}"${sg && p === sg.p ? ' class="sugg"' : ""}>${av(p, "sm")}<span>${esc(p)}${sg && p === sg.p ? `<small>${sg.src === "appris" ? "Comme d'habitude" : sg.src === "connu" ? "Commerce connu" : "Suggestion"}</small>` : ""}</span></button>`).join("")}</div>
      <select class="sel" id="clother" data-cli="${i}" style="width:100%;margin-top:10px" aria-label="Autre catégorie"><option value="">Autre catégorie…</option>${posteOpts("")}</select>
      <label class="chk"><input type="checkbox" id="clrule" checked><span>Classer automatiquement les prochaines</span></label>
      <label for="clkw" class="mut" style="display:block;font-size:14px;margin:8px 0 4px">Mot-clé</label><input class="in" id="clkw" value="${esc(o.lib.toUpperCase().trim())}" autocapitalize="characters">
      ${clFoot('<button class="btn p" data-clnav="1">Suivant</button>', `<button class="btn" data-clskip="${i}">Passer</button>`)}`;
    }
  } else if (st === "soldes") {
    const items = askedItems(m);
    if (!items.length) body = `<h2>Aucun compte à mettre à jour</h2><p class="mut">Coche « chaque mois » sur une ligne à l'étape Autres lignes pour qu'elle soit demandée ici.</p>${clFoot()}`;
    else {
      cl.i = Math.min(cl.i, items.length - 1);
      const it = items[cl.i], prev = pm ? relVal(pm, it.id) : null, cur = relVal(m, it.id);
      body = `<h2>${esc(it.nom)}</h2><p class="mut" style="margin:6px 0 0">Solde au ${lastDay(m)} · ${cl.i + 1} sur ${items.length}</p>
      <div class="card"><div class="rec" style="border:0;padding-top:0"><span class="mut">${pm ? "Fin " + MOIS[+pm.slice(5, 7) - 1] : "Dernier relevé"}</span><b class="n">${prev == null ? "–" : eur(prev)}</b></div>
      ${kin("kv", cur != null ? cur : prev, "Solde " + it.nom)}<div class="live" id="kvlive" data-prev="${prev == null ? "" : prev}"></div>${keypad()}
      <p class="mut" style="font-size:13px;margin:10px 0 0">Tu peux taper un calcul : 23 104 + 150.</p></div>
      ${items.length - cl.i > 1 ? `<button class="btn wide" data-clsameall="1" style="width:100%;margin-top:12px">Inchangé pour ${cl.i ? "les" : "tous les"} ${items.length - cl.i} compte${items.length - cl.i > 1 ? "s" : ""} restant${items.length - cl.i > 1 ? "s" : ""}</button>` : ""}
      ${clFoot(`<button class="btn p" data-clset="${it.id}">Valider</button>`, `<button class="btn" data-clsame="${it.id}">Inchangé</button>`)}`;
    }
  } else if (st === "pea") {
    const prevVal = pm ? relVal(pm, PEA_ID) : null, cur = relVal(m, PEA_ID);
    const pk = Object.keys(S.peaVers || {}).filter(x => x < m && S.peaVers[x] != null).sort().pop(), prevCum = pk ? Number(S.peaVers[pk]) : null;
    const curCum = S.peaVers[m] != null ? Number(S.peaVers[m]) : null, first = prevCum == null;
    const vers = first ? curCum : (curCum != null ? C.r2(curCum - prevCum) : 0);
    body = `<h2>PEA</h2><p class="mut" style="margin:6px 0 0">Recopie la valeur affichée dans l'appli BoursoBank.</p>
    <div class="card"><label for="pv1" style="font-weight:700">Valeur totale (titres + espèces)</label><div class="mut" style="font-size:14px">${prevVal != null ? "Fin " + MOIS[+pm.slice(5, 7) - 1] + " : " + eur(prevVal) : ""}</div>${kin("pv1", cur != null ? cur : prevVal, "Valeur totale du PEA")}
    <label for="pv2" style="font-weight:700;display:block;margin-top:14px">${first ? "Total versé depuis l'ouverture" : "Versé ce mois-ci"}</label><div class="mut" style="font-size:14px">${first ? "À peu près le prix de revient des titres plus les espèces, si tu n'as rien vendu." : "Total versé fin " + MOIS[+pk.slice(5, 7) - 1] + " : " + eur(prevCum)}</div>${kin("pv2", vers, first ? "Total versé" : "Versé ce mois")}
    <div class="live" id="pealive" data-cum="${first ? "" : prevCum}"></div>${keypad()}</div>
    ${clFoot('<button class="btn p" data-clpea="1">Valider</button>')}`;
  } else if (st === "autres") {
    const asked = new Set(askedItems(m).map(it => it.id));
    let nrow = 0;
    const rows = ["liq", "pla", "bie", "det"].map(c => {
      const its = S.items.filter(it => it.cat === c && it.id !== PEA_ID && !asked.has(it.id)); if (!its.length) return ""; nrow += its.length;
      return `<div class="cat"><span><span class="dot" style="background:${CCOL[c]}"></span>${CATS[c]}</span></div>` + its.map(it => { const v = relVal(m, it.id), p = pm ? relVal(pm, it.id) : null; return `<div class="fld"><label for="ao-${it.id}">${esc(it.nom)}<br><span class="mut" style="font-size:13px"><input type="checkbox" data-ask="${it.id}" style="width:16px;height:16px;vertical-align:-2px"${it.ask === true ? " checked" : ""}> à demander chaque mois</span></label><input class="in" inputmode="decimal" id="ao-${it.id}" data-ao="${it.id}" value="${esc(fmtIn(v != null ? v : p))}" placeholder="0"></div>`; }).join("");
    }).join("");
    body = `<h2>Autres lignes</h2><p class="mut" style="margin:6px 0 0">Immobilier, véhicule, dettes… Elles sont reprises du relevé précédent.</p>${rows ? `<details class="card clmore"><summary>Voir ou modifier les ${nrow} lignes</summary>${rows}</details>` : '<p class="mut">Rien d\'autre.</p>'}${clFoot('<button class="btn p" data-clautres="1">Rien n\'a changé</button>')}`;
  } else {
    const y = m.slice(0, 4), j = +m.slice(5, 7) - 1, B = bud(y), has = B.nops[j] > 0;
    const P = C.patri(S, m), ser = C.patriSerie(S), cur = ser.find(x => x.m === m), PP = pm ? C.patri(S, pm) : null;
    const pea = C.peaSerie(S, PEA_ID).find(x => x.m === m) || {};
    const nac = S.ops.reduce((n, o, i) => n + (CLS[i] === C.A_CLASSER && o.d.startsWith(m) ? 1 : 0), 0);
    const row = (l, v, cls) => `<div class="rec"><span>${l}</span><b class="n ${cls || ""}">${v}</b></div>`;
    body = `<h2>Ton mois de ${mn}</h2>
    <div class="card"><h3 style="margin:0 0 4px">Budget</h3>${has ? row("Revenus", eur(B.tot.rev[j])) + row("Dépenses", eur(B.dep[j])) + row(`Épargne${B.tot.rev[j] ? " (" + pct(B.tot.epa[j] / B.tot.rev[j]) + ")" : ""}`, eur(B.tot.epa[j])) + row("Reste du mois", eur(B.solde[j]), B.solde[j] < 0 ? "neg" : "") : '<p class="mut">Aucune opération importée pour ce mois.</p>'}
    <h3 style="margin:18px 0 4px">Patrimoine</h3>${row("Ce que je possède", eur(P.net, 0) + (PP ? ` <span class="${P.net - PP.net < 0 ? "neg" : "pos"}" style="font-weight:600">${sgn(P.net - PP.net)}</span>` : ""))}${row("Argent disponible et placé", eur(P.fin, 0))}${row("Épargne constatée", cur && cur.epargne != null ? sgn(cur.epargne) : "–", cur && cur.epargne < 0 ? "neg" : "")}
    ${pea.valo != null ? `<h3 style="margin:18px 0 4px">PEA</h3>${row("Valeur", eur(pea.valo))}${row("Versé au total", eur(pea.vers))}${row("Plus-value", pea.pv == null ? "–" : sgn(pea.pv, 2) + " · " + pct(pea.perf), pea.pv < 0 ? "neg" : "pos")}` : ""}</div>
    ${nac ? `<div class="todo">${ICON.warn}<div>${nac} opération${nac > 1 ? "s" : ""} encore sans catégorie en ${mn}. <button class="btn" data-clgo="classer" style="min-height:36px">Les classer</button></div></div>` : ""}
    ${clFoot(`<button class="btn p" data-cldone="1">Clôturer ${mn}</button>`)}`;
  }
  return `<div class="wz"><div class="hd" style="margin-bottom:0"><h1 style="font-size:clamp(26px,5vw,36px)">Clôture de ${esc(mName(m).toLowerCase())}</h1><div class="ctl"><select class="sel" id="clm" aria-label="Mois à clôturer">${opts}</select><button class="btn" data-clquit="1">Quitter</button></div></div>
  <div class="steps">${steps.map((s, k) => `<i class="${k <= cl.step ? "on" : ""}"></i>`).join("")}</div><div class="stepname">Étape ${cl.step + 1} sur ${steps.length} : ${steps[cl.step][1]}</div>${body}</div>`;
}
function clLive() {
  const k = $("#kvlive");
  if (k) { const v = C.evalExpr($("#kv").value), p = k.dataset.prev === "" ? null : Number(k.dataset.prev); k.textContent = $("#kv").value.trim() === "" ? "" : v == null ? "Montant non reconnu" : "= " + eur(v) + (p != null ? "  ·  " + sgn(v - p, 2) + " sur le mois" : ""); }
  const pl = $("#pealive");
  if (pl) { const v = C.evalExpr($("#pv1").value), x = C.evalExpr($("#pv2").value), cum = pl.dataset.cum === "" ? x : (x == null ? null : Number(pl.dataset.cum) + x); pl.textContent = v != null && cum != null ? `Versé au total ${eur(cum)}  ·  plus-value ${sgn(v - cum, 2)}${cum ? " (" + pct((v - cum) / cum) + ")" : ""}` : ""; }
}
function clAfterRender() {
  if (route() !== "cloture") return;
  clLive();
  const f = $("#kv") || $("#pv1");
  if (f) { UI.kpT = f.id; if (!TOUCH) { f.focus(); f.select(); } }
}
function clNext() { UI.cl.step++; UI.cl.i = 0; render(); window.scrollTo(0, 0); }
function clPick(i, poste) {
  const o = S.ops[i], rule = $("#clrule")?.checked, kw = ($("#clkw")?.value || "").trim().toUpperCase();
  if (rule && kw) { S.rules.push({ kw, poste }); if (!C.up(o.txt || o.lib).includes(kw)) o.forced = poste; }
  else o.forced = poste;
  changed(true); toast(rule && kw ? `Ajouté au classement automatique : ${kw}` : "Opération classée");
}
function clKey(k) {
  const el = document.getElementById(UI.kpT || "kv"); if (!el) return;
  let v = el.value;
  if (k === "⌫") v = v.slice(0, -1);
  else if (k === "C") v = "";
  else if (k === "=") { const r = C.evalExpr(v); if (r != null) v = fmtIn(r); }
  else if (k === "−") v += " − ";
  else if (k === "+") v += " + ";
  else v += k;
  el.value = v; clLive();
}
function clSet(id, v, keep) {
  const m = UI.cl.m; S.releves[m] = S.releves[m] || {};
  if (v != null) S.releves[m][id] = v; else if (!keep) delete S.releves[m][id];
  BC = {}; markDirty();
  const n = askedItems(m).length;
  if (UI.cl.i + 1 < n) { UI.cl.i++; render(); } else clNext();
}

/* ---------- events ---------- */
$("#gate").addEventListener("click", e => {
  const id = e.target.closest("button")?.id;
  if (id === "kcopy") copyKey(setupKey);
  if (id === "kregen") { setupKey = VAULT.genKey(50); $("#keybox").textContent = setupKey.match(/.{1,10}/g).join(" "); }
  if (id === "screate") createVault();
  if (id === "lswitch") gateLogin(null, e.target.closest("button").dataset.to === "signup");
  if (id === "ulogout") logout();
  if (id === "uremb") tryRemembered();
  if (id === "ushow") { const k = $("#ukey"); k.type = k.type === "password" ? "text" : "password"; e.target.textContent = k.type === "password" ? "Afficher" : "Masquer"; }
  if (id === "ureset") ask("Recréer le coffre ?", "Le coffre actuel ne pourra plus être lu. Utilise ceci seulement si ta clé est perdue et que tu as une sauvegarde.", "Recréer", true).then(ok => { if (ok) { setupKey = ""; setupData = null; gateSetup(true); } });
});
$("#gate").addEventListener("submit", e => { e.preventDefault(); if (e.target.id === "lform") doLogin(!!$("#lgo").dataset.signup); else doUnlock($("#ukey").value, $("#urem").checked); });
$("#gate").addEventListener("change", async e => {
  const t = e.target;
  if (t.id === "sfile" && t.files[0]) {
    try { const d = JSON.parse(await t.files[0].text()); if (!looksLike(d)) throw 0; setupData = d; $("#sinfo").textContent = dataInfo(d); $("#sempty").checked = false; }
    catch (er) { setupData = null; $("#sinfo").textContent = "Ce fichier n'est pas une sauvegarde valide."; }
  }
  if (t.id === "sempty" && t.checked) { setupData = null; $("#sinfo").textContent = "Aucun fichier choisi."; const f = $("#sfile"); if (f) f.value = ""; }
  setupReady();
});
$("#lockB").addEventListener("click", () => lock());
$("#modal").addEventListener("click", e => { if (e.target.id === "modal") return closeModal(); const b = e.target.closest("[data-m]"); if (b && MH) MH(b.dataset.m, b); });
$("#modal").addEventListener("change", e => MH && MH("change", e.target));
$("#modal").addEventListener("input", e => MH && MH("input", e.target));
document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("#modal").hidden) closeModal(); bumpIdle(); });
document.addEventListener("pointerdown", bumpIdle, { passive: true });
$("#banner").addEventListener("click", async e => {
  if (e.target.id === "cfLoad") { try { const d = await readVault(KEY); S = normalize(d); baseRev = remoteMeta.rev; dirty = false; conflict = false; $("#banner").innerHTML = ""; recompute(); render(); status("saved"); } catch (er) { toast("Chargement impossible"); } }
  if (e.target.id === "cfKeep") { conflict = false; baseRev = remoteMeta.rev; $("#banner").innerHTML = ""; dirty = true; saveNow().catch(() => { }); }
});
$("#app").addEventListener("click", async e => {
  const b = e.target.closest("button,a,[data-pick]"); if (!b) return;
  const d = b.dataset;
  if (d.bsec) { if (UI.bopen.has(d.bsec)) UI.bopen.delete(d.bsec); else UI.bopen.add(d.bsec); return render(); }
  if (d.more) { UI[d.more] = !UI[d.more]; return render(); }
  if (d.pick != null) { const s = b.closest("svg"); UI.month = s.dataset.y + "-" + pad(+d.pick + 1); return render(); }
  if (d.go) return go(d.go);
  if (d.mnav) { const m = addM(UI.month || defMonth(), +d.mnav); UI.month = m; return render(); }
  if (d.tri != null) { e.preventDefault(); TRI.skip.clear(); return triDialog(""); }
  if (d.filter != null) { e.preventDefault(); UI.ops = { m: d.fm || "", p: d.filter, q: "", other: d.filter === C.AUTRE, n: 80 }; return go("operations"); }
  if (d.focus) UI.focus = d.focus;
  if (d.rel) { e.preventDefault(); UI.rel = d.rel; return go("patrimoine"); }
  if (d.budm) { UI.year = d.budm.slice(0, 4); UI.bm = +d.budm.slice(5, 7) - 1; return go("budget"); }
  if (d.goto) return go(d.goto);
  if (d.bm != null) { UI.bm = d.bm === "" ? null : +d.bm; return render(); }
  if (d.op != null) return opDialog(+d.op);
  if (d.oedit != null) return objDialog(+d.oedit);
  if (d.rdel != null) { const r = S.rules[+d.rdel]; if (await ask("Supprimer ce mot-clé ?", `« ${esc(r.kw)} » → ${esc(r.poste)}`, "Supprimer", true)) { S.rules.splice(+d.rdel, 1); changed(true); } return; }
  if (d.adel != null) { S.abos.splice(+d.adel, 1); return changed(); }
  if (d.abadd) { const f = det().fresh.find(x => x.key === d.abadd); if (!f) return; S.abos.push({ nom: f.nom, cat: "", prix: f.prix, freq: f.freq, echeance: f.echeance, actif: true }); toast(`${f.nom} ajouté aux abonnements`); return changed(); }
  if (d.abign) { S.aboIgnored = S.aboIgnored || []; if (!S.aboIgnored.includes(d.abign)) S.aboIgnored.push(d.abign); toast("Suggestion ignorée"); return changed(); }
  if (d.abupd != null) { const c = det().changes.find(x => x.i === +d.abupd); if (!c) return; S.abos[c.i].prix = c.nw; toast(`${c.nom} : prix mis à jour`); return changed(); }
  if (d.clstart != null) return startCloture(d.clstart || undefined);
  if (d.clquit) { UI.cl = null; return go("accueil"); }
  if (d.kp) return clKey(d.kp);
  if (d.clnav) { const cl = UI.cl, st = clSteps()[cl.step][0]; if (+d.clnav < 0 && st === "soldes" && cl.i > 0) { cl.i--; return render(); } cl.step = Math.max(0, cl.step + +d.clnav); cl.i = 0; render(); return window.scrollTo(0, 0); }
  if (d.clgo) { UI.cl.step = clSteps().findIndex(x => x[0] === d.clgo); UI.cl.i = 0; UI.cl.skip = []; return render(); }
  if (d.clpick) return clPick(+d.cli, d.clpick);
  if (d.clsameall) {
    const m = UI.cl.m, pm = prevRel(m), items = askedItems(m); S.releves[m] = S.releves[m] || {};
    for (const it of items.slice(UI.cl.i)) { const v = (pm ? relVal(pm, it.id) : null) ?? relVal(m, it.id); if (v != null) S.releves[m][it.id] = v; }
    BC = {}; markDirty(); toast("Soldes repris du mois précédent"); return clNext();
  }
  if (d.clskip != null) { UI.cl.skip.push(+d.clskip); return render(); }
  if (d.clsame) { const pm = prevRel(UI.cl.m), v = (pm ? relVal(pm, d.clsame) : null) ?? relVal(UI.cl.m, d.clsame); return clSet(d.clsame, v, true); }
  if (d.clset) { const v = C.evalExpr($("#kv").value); if (v == null && $("#kv").value.trim() !== "") return toast("Montant non reconnu"); return clSet(d.clset, v); }
  if (d.clpea) {
    const m = UI.cl.m, v = C.evalExpr($("#pv1").value), x = C.evalExpr($("#pv2").value), cumEl = $("#pealive");
    if (v == null) return toast("Indique la valeur du PEA");
    S.releves[m] = S.releves[m] || {}; S.releves[m][PEA_ID] = v;
    const cum = cumEl.dataset.cum === "" ? x : C.r2(Number(cumEl.dataset.cum) + (x || 0));
    if (cum == null) delete S.peaVers[m]; else S.peaVers[m] = cum;
    BC = {}; markDirty(); return clNext();
  }
  if (d.clautres) {
    const m = UI.cl.m; S.releves[m] = S.releves[m] || {};
    document.querySelectorAll("[data-ao]").forEach(inp => { const v = C.evalExpr(inp.value); if (v == null) delete S.releves[m][inp.dataset.ao]; else S.releves[m][inp.dataset.ao] = v; });
    BC = {}; markDirty(); return clNext();
  }
  if (d.cldone) { const m = UI.cl.m; S.clotures = S.clotures || {}; S.clotures[m] = todayISO(); UI.cl = null; UI.month = m; markDirty(); saveNow().catch(() => { }); toast(`${cap(MOIS[+m.slice(5, 7) - 1])} est clôturé`); return go("accueil"); }
  switch (b.id) {
    case "bedit": UI.editPrev = !UI.editPrev; return render();
    case "bauto": return prevDialog();
    case "bundo": return undoImport();
    case "bupd": return checkUpdate(true);
    case "errcopy": try { await navigator.clipboard.writeText(LASTERR || ""); toast("Détail copié : colle-le dans ta conversation avec Claude"); } catch (er) { toast("Copie refusée"); } return;
    case "bcopy": { const y = UI.year || thisMonth().slice(0, 4); S.prevu[y] = JSON.parse(JSON.stringify(S.prevu[String(+y - 1)] || {})); toast("Budgets repris"); return changed(); }
    case "showac": UI.ops = { m: "", p: C.A_CLASSER, q: "", other: false, n: 80 }; return render();
    case "freset": UI.ops = { m: "", p: "", q: "", other: UI.ops.other, n: 80 }; return render();
    case "more": UI.ops.n += 80; return render();
    case "pcopy": { const ms = C.releveMonths(S), m = relMonth(), pv = ms.filter(x => x < m).pop(); S.releves[m] = { ...(S.releves[pv] || {}) }; UI.rel = m; return changed(); }
    case "pdel": { const m = relMonth(); if (await ask("Supprimer ce relevé ?", mName(m), "Supprimer", true)) { delete S.releves[m]; UI.rel = null; changed(); } return; }
    case "iadd": return modal(`<h2>Nouvelle ligne de patrimoine</h2><label for="inom">Nom</label><input class="in" id="inom" autofocus><label for="icat">Catégorie</label><select class="sel" id="icat" style="width:100%">${Object.entries(CATS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select><div class="foot"><button class="btn" data-m="no">Annuler</button><button class="btn p" data-m="ok">Ajouter</button></div>`, a => { if (a === "no") closeModal(); if (a === "ok") { const n = $("#inom").value.trim(); if (!n) return; let k = S.items.length + 1; while (S.items.some(x => x.id === "i" + k)) k++; S.items.push({ id: "i" + k, nom: n, cat: $("#icat").value }); closeModal(); changed(); } });
    case "radd": { const k = $("#nkw").value.trim(); if (!k) return $("#nkw").focus(); S.rules.push({ kw: k.toUpperCase(), poste: $("#npo").value }); toast("Ajouté au classement automatique"); return changed(true); }
    case "aadd": S.abos.push({ nom: "Nouvel abonnement", cat: "", prix: 0, freq: "Mensuel", echeance: "", actif: true }); return changed();
    case "block": return lock();
    case "bforget": await IDB.del(idbName()); REMEMBER = false; bumpIdle(); toast("Clé oubliée sur cet appareil"); return render();
    case "bremember": if (await IDB.set(idbName(), { salt: SALT, key: KEY })) { REMEMBER = true; clearTimeout(idleTimer); toast("Clé mémorisée sur cet appareil"); } else toast("Mémorisation impossible dans ce navigateur"); return render();
    case "bnewkey": return keyDialog();
    case "bexp": return saveFile(`mes-finances-sauvegarde-${todayISO()}.json`, JSON.stringify(S), "application/json");
    case "bexcel": return saveFile(`mes-finances-pour-excel-${todayISO()}.csv`, C.toN26(S.ops, CLS), "text/csv");
    case "bhist": return historyDialog();
    case "blogout": if (await ask("Se déconnecter ?", "La clé mémorisée sur cet appareil sera aussi oubliée.", "Se déconnecter")) logout(); return;
    case "bexpcsv": { const head = "Date;Libellé;Montant;Compte;Poste;Manuel"; const lines = S.ops.map((o, i) => [o.d, o.lib, String(o.amt).replace(".", ","), o.acc, CLS[i], o.forced ? "oui" : ""].map(csvCell).join(";")); return saveFile(`mes-finances-operations-${todayISO()}.csv`, "﻿" + head + "\n" + lines.join("\n"), "text/csv"); }
  }
});
$("#app").addEventListener("change", async e => {
  const t = e.target, d = t.dataset;
  if (t.id === "amonth") { UI.month = t.value; return render(); }
  if (t.id === "clm") { UI.cl = { m: t.value, step: 0, i: 0, skip: [] }; return render(); }
  if (t.id === "clother" && t.value) return clPick(+d.cli, t.value);
  if (d.ask != null) { const it = S.items.find(x => x.id === d.ask); if (it) { it.ask = t.checked ? true : false; markDirty(); } return; }
  if (t.id === "byear") { UI.year = t.value; return render(); }
  if (t.id === "fm") { UI.ops.m = t.value; UI.ops.n = 80; return render(); }
  if (t.id === "fp") { UI.ops.p = t.value; UI.ops.n = 80; return render(); }
  if (t.id === "fo") { UI.ops.other = t.checked; return render(); }
  if ((t.id === "csvf" || t.id === "csvold") && t.files[0]) { const f = t.files[0]; t.value = ""; return onCSV(f); }
  if (t.id === "sallp") { S.settings.allPostes = t.checked; HIDC = null; return changed(); }
  if (t.id === "pmonth") { UI.rel = t.value; return render(); }
  if (t.id === "pnew" && t.value) { UI.rel = t.value; return render(); }
  if (d.pv != null) { const y = UI.year || thisMonth().slice(0, 4), v = num(t.value); S.prevu[y] = S.prevu[y] || {}; if (v == null) delete S.prevu[y][d.pv]; else S.prevu[y][d.pv] = v; BC = {}; return markDirty(); }
  if (d.rel != null) { const m = relMonth(), v = num(t.value); S.releves[m] = S.releves[m] || {}; if (v == null) delete S.releves[m][d.rel]; else S.releves[m][d.rel] = v; UI.rel = m; markDirty(); return patriRefresh(); }
  if (d.pea != null) { const v = num(t.value); if (v == null) delete S.peaVers[d.pea]; else S.peaVers[d.pea] = v; markDirty(); return patriRefresh(); }
  if (d.abo != null) { const a = S.abos[+d.abo]; if (d.f === "actif") a.actif = t.checked; else if (d.f === "prix") a.prix = num(t.value) || 0; else a[d.f] = t.value; BC = {}; markDirty(); const e2 = $("#abotot"); if (e2) e2.textContent = eur(C.aboMensuel(S.abos)); return; }
  if (t.id === "scomp") { S.settings.compte = t.value; return changed(true); }
  if (t.id === "sseuil") { S.settings.seuil = num(t.value) || 0; return changed(true); }
  if (t.id === "bimp" && t.files[0]) {
    let dd; try { dd = JSON.parse(await t.files[0].text()); if (!looksLike(dd)) throw 0; } catch (er) { t.value = ""; return toast("Ce fichier n'est pas une sauvegarde valide."); }
    t.value = "";
    if (await ask("Remplacer toutes les données ?", `La sauvegarde contient ${esc(dataInfo(dd))}. Tes données actuelles seront remplacées.`, "Remplacer", true)) { S = normalize(dd); delete S.source; UI.rel = null; UI.month = null; changed(true); saveNow().catch(() => { }); toast("Sauvegarde restaurée"); }
  }
});
let qT;
$("#app").addEventListener("focusin", e => { if (e.target.classList && e.target.classList.contains("kpf")) UI.kpT = e.target.id; });
$("#app").addEventListener("input", e => {
  if (e.target.classList && e.target.classList.contains("kpf")) clLive();
  if (e.target.dataset && e.target.dataset.ao != null) { const b = document.querySelector("[data-clautres]"); if (b) b.textContent = "Valider"; }
  if (e.target.dataset && e.target.dataset.pv != null) { const h = document.getElementById("pvh-" + e.target.id.slice(3)), v = num(e.target.value); if (h) h.textContent = v == null ? "" : "soit " + eur(v * 12, 0) + " sur l'année"; }
  if (e.target.id === "fq") { clearTimeout(qT); qT = setTimeout(() => { UI.ops.q = e.target.value; UI.ops.n = 80; const pos = e.target.selectionStart; render(); const n = $("#fq"); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (er) { } } }, 250); }
  if (e.target.id === "rq") { clearTimeout(qT); qT = setTimeout(() => { UI.rq = e.target.value; const pos = e.target.selectionStart; render(); const n = $("#rq"); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (er) { } } }, 250); }
});
$("#app").addEventListener("keydown", e => {
  if (e.key !== "Enter") return;
  if (e.target.id === "nkw") $("#radd").click();
  if (e.target.id === "kv") { e.preventDefault(); const b = document.querySelector("[data-clset]"); if (b) b.click(); }
  if (e.target.id === "pv1" || e.target.id === "pv2") { e.preventDefault(); const b = document.querySelector("[data-clpea]"); if (b) b.click(); }
});
window.addEventListener("hashchange", () => { render(); window.scrollTo(0, 0); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") { if (dirty) saveNow().catch(() => { }); } else { checkRemote(); if (Date.now() - LASTUPD > 10 * 60 * 1000) checkUpdate(false); } });
setInterval(() => { if (document.visibilityState === "visible") checkRemote(); }, 60000);
// tooltip
const tip = $("#tip"); let tipT;
function showTip(el, x, y) { tip.textContent = el.getAttribute("data-tip"); tip.style.opacity = 1; const r = tip.getBoundingClientRect(); tip.style.left = Math.max(8, Math.min(innerWidth - r.width - 8, x + 12)) + "px"; tip.style.top = Math.max(8, y - r.height - 12) + "px"; }
document.addEventListener("pointermove", e => { const el = e.target.closest && e.target.closest("[data-tip]"); if (el && e.pointerType === "mouse") showTip(el, e.clientX, e.clientY); else if (e.pointerType === "mouse") tip.style.opacity = 0; });
document.addEventListener("pointerdown", e => { const el = e.target.closest && e.target.closest("[data-tip]"); if (el && e.pointerType !== "mouse") { showTip(el, e.clientX, e.clientY); clearTimeout(tipT); tipT = setTimeout(() => tip.style.opacity = 0, 2500); } });

boot();
}

}
