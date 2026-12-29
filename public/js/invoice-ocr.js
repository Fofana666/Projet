/* ==================================================================
   Capture de facture : lecture optique (OCR) + extraction des lignes
   ------------------------------------------------------------------
   - Le moteur OCR (Tesseract.js, français) est chargé à la demande
     depuis /vendor/ocr (fichiers embarqués, aucun envoi de la photo
     vers un service externe : tout se passe dans le navigateur).
   - parseInvoiceText() transforme le texte lu en client, numéro,
     date, totaux et articles éditables avant émission de la facture.
   ================================================================== */

const OCR_BASE = '/vendor/ocr';

const fold = (s = '') => String(s)
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase();

const cleanSpaces = (s = '') => String(s)
  .replace(/[\u00a0\u202f\u2009]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

/** « 25 000 », « 1.234,56 », « 25000 » → nombre entier (FCFA). */
export function parseMoneyFr(token) {
  const s = String(token ?? '').replace(/[^\d.,]/g, '');
  if (!s) return NaN;
  if (s.includes(',')) {
    const [intPart = '', decPart = ''] = s.split(',');
    const cleanInt = intPart.replace(/\./g, '').replace(/^0+(?=\d)/, '') || '0';
    return Math.round(Number(`${cleanInt}.${decPart || '0'}`));
  }
  if (/^\d{1,3}(\.\d{3})+$/.test(s) || (s.match(/\./g) || []).length > 1) {
    return Math.round(Number(s.replace(/\./g, '')));
  }
  return Math.round(Number(s));
}

function parseQty(token) {
  const n = Number(String(token ?? '').replace(/\s+/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}

const NUM_SRC = String.raw`(?:\d{1,3}(?:[ \u00A0\u202F]\d{3})+(?:,\d{1,2})?|\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)`;
const QTY_SRC = String.raw`(\d+(?:[.,]\d{1,3})?)`;

function moneyTokens(line) {
  return [...String(line).matchAll(new RegExp(NUM_SRC, 'g'))]
    .map((m) => ({ raw: m[0], value: parseMoneyFr(m[0]) }))
    .filter((t) => Number.isFinite(t.value));
}

function stripCurrency(line) {
  return cleanSpaces(String(line)
    .replace(/\b(FCFA|F\s*CFA|XOF|EUR|USD)\b/gi, ' ')
    .replace(/[€$]/g, ' '));
}

function cleanName(name) {
  return cleanSpaces(String(name || ''))
    .replace(/^[\s\-•*·]+/, '')
    .replace(/[\s\-–—:x×]+$/i, '')
    .trim();
}

function validItemName(name) {
  const clean = cleanName(name);
  if (clean.length < 2) return null;
  const f = fold(clean);
  if (/^(total|sous-total|tva|taxe|remise|paiement|paye|reste|client|facture|date|adresse|t[eé]l|n°|ref|reference)\b/.test(f)) return null;
  if (!/[a-zà-ÿ0-9]/i.test(clean)) return null;
  return clean;
}

function buildItem(name, qtyRaw, priceRaw, totalRaw) {
  const clean = validItemName(name);
  if (!clean) return null;
  const qty = parseQty(qtyRaw ?? 1);
  if (!(qty > 0) || qty > 100000) return null;
  let price = priceRaw === null || priceRaw === undefined || priceRaw === ''
    ? NaN
    : parseMoneyFr(priceRaw);
  let total = totalRaw === null || totalRaw === undefined || totalRaw === ''
    ? NaN
    : parseMoneyFr(totalRaw);
  if (Number.isFinite(total) && total <= 0) return null;
  if (!Number.isFinite(price)) {
    if (!Number.isFinite(total)) return null;
    price = Math.round(total / qty);
  }
  if (!Number.isFinite(total)) total = Math.round(qty * price);
  if (price < 0 || total < 0) return null;
  const computed = Math.round(qty * price);
  /* Si quantité × prix ne colle pas avec le total lu, on fait confiance
     au total et on recalcule le prix unitaire (l'utilisateur vérifie). */
  if (total > 0 && Math.abs(computed - total) > Math.max(2, total * 0.02)) {
    price = Math.round(total / qty);
  }
  return { name: clean, qty, price: Math.round(price), lineTotal: Math.round(total) };
}

/* ------------------------------------------------------------------ */
/*  Découpage de la fin de ligne : « 2 450 000 900 000 » doit devenir  */
/*  quantité 2, prix 450 000, total 900 000. Les montants à groupes de */
/*  trois chiffres sont ambigus pour une regex : on essaie toutes les */
/*  segmentations et on garde celle où quantité × prix = total.       */
/* ------------------------------------------------------------------ */

const isPureNumberToken = (t) => /^\d+(?:[.,]\d+)?$/.test(t);
const isTailSeparator = (t) => /^(x|×|=)$/i.test(t);
/** Ligne composée uniquement de chiffres et de séparateurs (« 3 x 1 500 4 500 »). */
function isNumericTailLine(line) {
  const toks = cleanSpaces(line).split(' ').filter(Boolean);
  return toks.length > 0 && toks.every((t) => isPureNumberToken(t) || isTailSeparator(t));
}

function moneySegmentValue(tokens) {
  if (!tokens.length) return NaN;
  if (tokens.length === 1) return parseMoneyFr(tokens[0]);
  if (!/^\d{1,3}$/.test(tokens[0]) || /^0+$/.test(tokens[0])) return NaN;
  for (let i = 1; i < tokens.length; i++) {
    const last = i === tokens.length - 1;
    const ok = last
      ? /^\d{3}(?:[.,]\d{1,2})?$/.test(tokens[i])
      : /^\d{3}$/.test(tokens[i]);
    if (!ok) return NaN;
  }
  return parseMoneyFr(tokens.join(' '));
}

function qtySegmentValue(tokens) {
  if (!tokens.length) return NaN;
  if (tokens.length === 1) return parseQty(tokens[0]);
  const grouped = moneySegmentValue(tokens);
  return Number.isFinite(grouped) && grouped >= 1000 ? grouped : NaN;
}

/**
 * Découpe la queue numérique d'une ligne en candidats
 * { kind: 'A' (qté+prix+total) | 'B' (qté+total) | 'C' (total seul) },
 * classés : arithmetic exacte d'abord, puis B, puis C.
 */
export function tailCandidates(line) {
  /* L'OCR colle souvent quantité et prix : « 3x1 » ou « 2x25000 ». */
  const tokens = cleanSpaces(line).split(' ').filter(Boolean).flatMap((t) => {
    const m = t.match(/^(\d+(?:[.,]\d+)?)[x×](\d+(?:[.,]\d+)?)$/i);
    return m ? [m[1], 'x', m[2]] : [t];
  });
  let end = tokens.length;
  while (end > 0 && isTailSeparator(tokens[end - 1])) end--;
  let start = end;
  while (start > 0 && (isPureNumberToken(tokens[start - 1]) || isTailSeparator(tokens[start - 1]))) start--;
  const namePart = tokens.slice(0, start).join(' ');
  const nums = tokens.slice(start, end).filter((t) => !isTailSeparator(t));
  const candidates = [];
  if (!nums.length) return { namePart, candidates };

  const push = (kind, qty, unit, total) => {
    if (!(qty > 0) || qty > 100000 || !(total > 0)) return;
    if (kind === 'A' && !(unit >= 0)) return;
    let score = kind === 'A' ? 5 : (kind === 'B' ? 3 : 4);
    if (kind === 'A') {
      const diff = Math.abs(Math.round(qty * unit) - total);
      if (diff === 0) score = 0;
      else if (diff <= Math.max(2, total * 0.02)) score = 1;
    }
    candidates.push({ kind, qty, unit: kind === 'A' ? unit : null, total, score });
  };

  /* A : quantité + prix unitaire + total */
  for (let qEnd = 1; qEnd <= Math.min(2, nums.length - 2); qEnd++) {
    const qty = qtySegmentValue(nums.slice(0, qEnd));
    if (!Number.isFinite(qty)) continue;
    for (let uEnd = qEnd + 1; uEnd <= nums.length - 1; uEnd++) {
      const unit = moneySegmentValue(nums.slice(qEnd, uEnd));
      if (!Number.isFinite(unit)) continue;
      const total = moneySegmentValue(nums.slice(uEnd));
      if (Number.isFinite(total)) push('A', qty, unit, total);
    }
  }
  /* B : quantité + total */
  for (let qEnd = 1; qEnd <= Math.min(2, nums.length - 1); qEnd++) {
    const qty = qtySegmentValue(nums.slice(0, qEnd));
    if (!Number.isFinite(qty)) continue;
    const total = moneySegmentValue(nums.slice(qEnd));
    if (Number.isFinite(total)) push('B', qty, null, total);
  }
  /* C : total seul */
  const totalOnly = moneySegmentValue(nums);
  if (Number.isFinite(totalOnly)) push('C', 1, totalOnly, totalOnly);

  candidates.sort((a, b) => a.score - b.score);
  return { namePart, candidates };
}

function parseItemLine(line) {
  const clean = String(line || '').trim().replace(/[=:\-–—]\s*$/, '');
  const { namePart, candidates } = tailCandidates(clean);
  for (const cand of candidates) {
    const item = buildItem(namePart, cand.qty, cand.unit, cand.total);
    if (item) return item;
  }
  return null;
}

const MONTHS_FR = {
  janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6,
  juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12,
};

function pad2(n) { return String(n).padStart(2, '0'); }

function extractDate(lines) {
  const text = lines.join('\n');
  let m = text.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (m) {
    const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return { date: `${pad2(d)}/${pad2(mo)}/${y}`, dateISO: `${y}-${pad2(mo)}-${pad2(d)}` };
    }
  }
  m = text.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/);
  if (m) {
    let d = Number(m[1]); let mo = Number(m[2]); let y = Number(m[3]);
    if (y < 100) y += 2000;
    if (mo > 12 && d <= 12) { const t = d; d = mo; mo = t; }
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return { date: `${pad2(d)}/${pad2(mo)}/${y}`, dateISO: `${y}-${pad2(mo)}-${pad2(d)}` };
    }
  }
  const folded = fold(text);
  m = folded.match(/\b(\d{1,2})\s+(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)\s+(\d{4})\b/);
  if (m) {
    const d = Number(m[1]); const mo = MONTHS_FR[m[2]]; const y = Number(m[3]);
    if (mo && d >= 1 && d <= 31) {
      return { date: `${pad2(d)}/${pad2(mo)}/${y}`, dateISO: `${y}-${pad2(mo)}-${pad2(d)}` };
    }
  }
  return { date: '', dateISO: '' };
}

function extractInvoiceNumber(lines) {
  for (const line of lines) {
    if (!/facture|invoice/i.test(line)) continue;
    const m = line.match(/([A-Za-z]{1,6}[-_/ ]?\d[\w\-/]{1,}\d|\d[\w\-/]{3,}\d)/);
    /* Évite de prendre une date (12/05/2026) pour un numéro de facture. */
    if (m && !/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(m[1].trim())) return cleanSpaces(m[1]);
  }
  const m = lines.join('\n').match(/(?:facture|invoice)\s*(?:n°|no\.?|num[eé]ro)?\s*[:#\-]?\s*([A-Za-z0-9][A-Za-z0-9\-_/]{2,}\d)/i);
  return m ? cleanSpaces(m[1]) : '';
}

const CLIENT_LINE_RE = /(?:factur[eé]\s*(?:à|a)\s*(?:au nom de\s*)?|bill\s*to|client(?:\s+nom)?)\s*[:\-]?\s*(.+)$/i;
const LABEL_LINE_RE = /^(factur[eé]\s*(à|a)|client|date|adresse|t[eé]l|telephone|mobile|ifu|rccm|n°|no\b|ref\b|r[eé]f[eé]rence|fournisseur|[eé]metteur|vendeur|conditions|merci|page|signature)\b/i;
const ADDRESS_HINT_RE = /(rue|avenue|boulevard|quartier|commune|abidjan|cocody|plateau|yopougon|marcory|treichville|koumassi|adjam|attecoube|immeuble|lot\b|porte|carrefour|march[eé])/i;

function extractClient(lines) {
  let clientName = '';
  let clientAddress = '';
  let clientPhone = '';
  let clientIndex = -1;
  let addressIndex = -1;
  let phoneIndex = -1;

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(CLIENT_LINE_RE);
    if (!m) continue;
    const value = cleanSpaces(m[1]).replace(/[:\-–—]+$/, '').trim();
    if (value && !/^(date|facture|t[eé]l)/i.test(value)) {
      clientName = value.slice(0, 90);
      clientIndex = i;
      break;
    }
    if (!value && lines[i + 1] && !LABEL_LINE_RE.test(lines[i + 1])) {
      clientName = cleanSpaces(lines[i + 1]).slice(0, 90);
      clientIndex = i + 1;
      break;
    }
  }

  if (clientIndex >= 0) {
    for (let i = clientIndex + 1; i < Math.min(lines.length, clientIndex + 4); i++) {
      const line = lines[i];
      if (/t[eé]l|telephone|mobile/i.test(line)) break;
      if (LABEL_LINE_RE.test(line) || moneyTokens(line).length) continue;
      if (ADDRESS_HINT_RE.test(line) || line.includes(',')) {
        clientAddress = cleanSpaces(line).slice(0, 120);
        addressIndex = i;
      }
      break;
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!/t[eé]l|telephone|mobile|portable|phone/i.test(line)) continue;
    const m = line.match(/(\+?\d[\d\s]{7,}\d)/);
    if (m) {
      clientPhone = cleanSpaces(m[1]).slice(0, 40);
      phoneIndex = i;
      break;
    }
  }
  return { clientName, clientAddress, clientPhone, lineIndexes: [clientIndex, addressIndex, phoneIndex].filter((i) => i >= 0) };
}

function extractIssuer(lines) {
  for (const line of lines) {
    const m = line.match(/(?:fournisseur|[eé]metteur|vendeur|raison sociale)\s*[:\-]?\s*(.+)$/i);
    if (m && cleanSpaces(m[1])) return cleanSpaces(m[1]).slice(0, 90);
  }
  return '';
}

function extractTotals(lines) {
  const totals = {
    subtotalHt: null, vatAmount: null, vatRate: null, totalTtc: null, discount: null, otherTaxes: [],
  };
  for (const line of lines) {
    const f = fold(line);
    const tokens = moneyTokens(line);
    if (!tokens.length) continue;
    const last = tokens[tokens.length - 1].value;
    if (/\bsous[-\s]?total\b|\btotal\s*ht\b|\bmontant\s*ht\b/.test(f)) {
      totals.subtotalHt = last;
    } else if (/\btva\b/.test(f)) {
      const rateMatch = line.match(/(\d+(?:[.,]\d+)?)\s*%/);
      if (rateMatch) totals.vatRate = parseQty(rateMatch[1]);
      if (tokens.length > 1) totals.vatAmount = last;
      else if (!rateMatch) totals.vatAmount = last;
    } else if (/\bremise\b|\bdiscount\b/.test(f)) {
      totals.discount = last;
    } else if (/\btotal\s*ttc\b|\bnet\s*a\s*payer\b|\btotal\s*general\b|\bmontant\s*ttc\b|\btotal\s*a\s*payer\b/.test(f)) {
      totals.totalTtc = last;
    } else if (/\btaxe\b|\bdroits?\b|\bredevance\b/.test(f)) {
      const rateMatch = line.match(/(\d+(?:[.,]\d+)?)\s*%/);
      let name = cleanSpaces(line.split(/[:%]/)[0]).replace(/\b\d+(?:[.,]\d+)?\s*$/, '').trim();
      if (!name || /^(taxe|droits?|redevance)$/i.test(name)) name = 'Taxe';
      const entry = { name: name.slice(0, 40), rate: rateMatch ? parseQty(rateMatch[1]) : null, amount: last };
      if (!totals.otherTaxes.some((t) => t.name.toLowerCase() === entry.name.toLowerCase() && t.amount === entry.amount)) {
        totals.otherTaxes.push(entry);
      }
    }
  }
  return totals;
}

/**
 * Transforme le texte OCR d'une facture en données prêtes à vérifier :
 * client, téléphone, numéro, date, totaux lus et lignes d'articles.
 * Fonction pure (testable sans navigateur).
 */
export function parseInvoiceText(text) {
  const rawText = String(text || '');
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => cleanSpaces(l.replace(/’/g, "'")))
    .filter(Boolean);

  const client = extractClient(lines);
  /* Les lignes du client (nom, adresse, téléphone) ne sont pas des articles. */
  const skipLineIndexes = new Set(client.lineIndexes || []);
  const { date, dateISO } = extractDate(lines);
  const totals = extractTotals(lines);

  const items = [];
  let inTotals = false;
  /* Désignation lue seule sur une ligne, en attente de ses chiffres
     (l'OCR sépare souvent le nom des colonnes quantité/prix/total). */
  let pendingName = '';

  const numericCandidate = (name, noCurrency) => {
    for (const cand of tailCandidates(noCurrency).candidates) {
      const item = buildItem(name, cand.qty, cand.unit, cand.total);
      if (item) return item;
    }
    return null;
  };

  for (let idx = 0; idx < lines.length; idx++) {
    if (skipLineIndexes.has(idx)) continue;
    const line = lines[idx];
    const f = fold(line);
    if (/\b(sous[-\s]?total|total\s*ht|total\s*ttc|net\s*a\s*payer|total\s*general|montant\s*(ht|ttc))\b/.test(f)) {
      inTotals = true;
      pendingName = '';
      continue;
    }
    if (inTotals) continue;
    /* En-tête du tableau des articles */
    if (((f.includes('designation') || f.includes('description') || f.includes('article'))
      && (f.includes('prix') || f.includes('montant') || f.includes('total')))
      || /^(designation|description|article)\b.*\b(qte|quantite|prix|total|montant)\b/.test(f)) { pendingName = ''; continue; }
    if (LABEL_LINE_RE.test(line)) { pendingName = ''; continue; }
    if (/^(remise|paiement|paye|mode de paiement|reste|reglement|conditions|merci|page|signature)\b/.test(f)) {
      if (/^(remise|reste)\b/.test(f)) inTotals = true;
      pendingName = '';
      continue;
    }
    if (/\btva\b/.test(f)) { pendingName = ''; continue; }

    const noCurrency = stripCurrency(line).replace(/[=:\-–—]\s*$/, '').trim();
    if (!noCurrency) continue;

    /* Ligne de chiffres sans désignation : elle appartient soit à la
       désignation en attente, soit au dernier article lu. */
    if (isNumericTailLine(noCurrency)) {
      let handled = false;
      if (pendingName) {
        const candidate = numericCandidate(pendingName, noCurrency);
        if (candidate) {
          items.push(candidate);
          pendingName = '';
          handled = true;
          if (items.length >= 50) break;
        }
      }
      if (!handled) {
        const lastItem = items[items.length - 1];
        if (lastItem) {
          const candidate = numericCandidate(lastItem.name, noCurrency);
          const computed = Math.round(lastItem.qty * lastItem.price);
          if (candidate && (lastItem.lineTotal === 0
            || Math.abs(computed - lastItem.lineTotal) > Math.max(2, lastItem.lineTotal * 0.02))) {
            items[items.length - 1] = candidate;
          }
        }
      }
      continue;
    }

    const item = parseItemLine(noCurrency);
    if (item) {
      if (pendingName && !fold(item.name).startsWith(fold(pendingName))) {
        item.name = cleanName(`${pendingName} ${item.name}`);
      }
      pendingName = '';
      items.push(item);
      if (items.length >= 50) break;
      continue;
    }

    /* Ligne de mots sans montant : suite de la désignation précédente,
       ou désignation en attente de ses chiffres (cf. ligne suivante). */
    if (!tailCandidates(noCurrency).candidates.length && f.length <= 90 && !f.includes(':')
      && !/^(merci|conditions|paiement|signature)/.test(f)) {
      const nextRaw = idx + 1 < lines.length ? stripCurrency(lines[idx + 1]).trim() : '';
      const nextIsNumeric = !!nextRaw && isNumericTailLine(nextRaw);
      const nextF = fold(nextRaw);
      const nextIsStandalone = !!nextRaw && /[a-zà-ÿ]/i.test(nextRaw)
        && !tailCandidates(nextRaw).candidates.length && !LABEL_LINE_RE.test(nextRaw)
        && !/\b(sous[-\s]?total|total\s*ht|total\s*ttc|net\s*a\s*payer)\b/.test(nextF);
      const lastItem = items[items.length - 1];
      if (lastItem && !pendingName && !nextIsNumeric && !nextIsStandalone) {
        lastItem.name = cleanName(`${lastItem.name} ${noCurrency}`);
      } else {
        pendingName = cleanName(`${pendingName} ${noCurrency}`);
      }
    }
  }

  return {
    clientName: client.clientName,
    clientAddress: client.clientAddress,
    clientPhone: client.clientPhone,
    issuerName: extractIssuer(lines),
    invoiceNumber: extractInvoiceNumber(lines),
    date,
    dateISO,
    items,
    totals,
    rawText,
    confidence: null,
  };
}

/* ------------------------------------------------------------------ */
/*  Rapprochement des désignations lues avec le catalogue              */
/* ------------------------------------------------------------------ */

/** Normalise un nom d'article pour comparaison (accents, casse, ponctuation). */
export function normalizeArticleName(s = '') {
  let out = fold(String(s || '')).replace(/[^a-z0-9]+/g, ' ');
  /* « 5kg » / « 550w » deviennent « 5 kg » / « 550 w » pour comparer aux fiches. */
  out = out.replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2');
  return out.replace(/\s+/g, ' ').trim();
}

function levenshtein(a, b) {
  const al = a.length; const bl = b.length;
  if (!al) return bl;
  if (!bl) return al;
  let prev = Array.from({ length: bl + 1 }, (_, i) => i);
  for (let i = 1; i <= al; i++) {
    const cur = [i];
    for (let j = 1; j <= bl; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = cur;
  }
  return prev[bl];
}

/**
 * Trouve le produit du catalogue le plus proche d'une désignation lue.
 * Retourne { product, score } (score 0..1) ou null si rien de plausible.
 */
export function findProductByName(name, products = []) {
  const target = normalizeArticleName(name);
  if (!target) return null;
  const targetTokens = new Set(target.split(' '));
  let best = null;
  let bestScore = 0;
  for (const p of products || []) {
    if (!p || p.active === false) continue;
    const pn = normalizeArticleName(p.name);
    if (!pn) continue;
    let score;
    if (pn === target) {
      score = 1;
    } else if (pn.includes(target) || target.includes(pn)) {
      score = Math.min(pn.length, target.length) / Math.max(pn.length, target.length) + 0.25;
    } else {
      const pTokens = pn.split(' ');
      const inter = pTokens.filter((t) => targetTokens.has(t)).length;
      const tokenScore = inter / Math.max(targetTokens.size, pTokens.length);
      const charScore = 1 - levenshtein(target, pn) / Math.max(target.length, pn.length);
      score = Math.max(tokenScore, charScore);
    }
    if (score > bestScore) { best = p; bestScore = score; }
  }
  return best && bestScore >= 0.65 ? { product: best, score: Math.min(1, bestScore) } : null;
}

/* ------------------------------------------------------------------ */
/*  OCR navigateur (chargé à la demande, fichiers embarqués)           */
/* ------------------------------------------------------------------ */

function loadTesseract() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('La lecture de capture est disponible dans le navigateur (téléphone ou ordinateur).'));
  }
  if (window.Tesseract?.createWorker) return Promise.resolve(window.Tesseract);
  if (loadTesseract._promise) return loadTesseract._promise;
  loadTesseract._promise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `${OCR_BASE}/tesseract.min.js`;
    script.async = true;
    script.onload = () => (window.Tesseract?.createWorker
      ? resolve(window.Tesseract)
      : reject(new Error('Moteur OCR introuvable après chargement.')));
    script.onerror = () => reject(new Error('Impossible de charger le moteur de lecture. Vérifiez la connexion puis réessayez.'));
    document.head.appendChild(script);
  });
  return loadTesseract._promise;
}

/** Prépare l'image pour l'OCR : taille raisonnable, niveaux de gris, contraste. */
export async function prepareInvoiceImage(input) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return input;
  const isBlob = typeof Blob !== 'undefined' && input instanceof Blob;
  const src = typeof input === 'string' ? input : (isBlob ? URL.createObjectURL(input) : input);
  const revoke = isBlob && typeof src === 'string' && src.startsWith('blob:');
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image illisible : choisissez une autre photo ou une capture plus nette.'));
      el.src = String(src);
    });
    const w0 = img.naturalWidth || img.width || 0;
    const h0 = img.naturalHeight || img.height || 0;
    if (!w0 || !h0) return input;
    const maxDim = Math.max(w0, h0);
    let scale = 1;
    if (maxDim > 2200) scale = 2200 / maxDim;
    else if (maxDim < 1500) scale = Math.min(1.8, 1500 / Math.max(1, maxDim));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w0 * scale));
    canvas.height = Math.max(1, Math.round(h0 * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return input;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    try { ctx.filter = 'grayscale(1) contrast(1.12) brightness(1.02)'; } catch { /* filtre non supporté */ }
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.92);
  } finally {
    if (revoke) URL.revokeObjectURL(src);
  }
}

/**
 * Lit une photo/capture de facture et renvoie les données structurées.
 * input : File, Blob ou data-URL. onProgress reçoit {status, progress}.
 */
export async function recognizeInvoiceImage(input, { onProgress } = {}) {
  const Tesseract = await loadTesseract();
  onProgress?.({ status: 'preparation', progress: 0 });
  const prepared = await prepareInvoiceImage(input).catch(() => input);
  const worker = await Tesseract.createWorker('fra', 1, {
    workerPath: `${OCR_BASE}/worker.min.js`,
    corePath: `${OCR_BASE}/tesseract-core-lstm.wasm.js`,
    langPath: OCR_BASE,
    cacheMethod: 'write',
    logger: (m) => { if (m && m.status) onProgress?.(m); },
  });
  try {
    const { data } = await worker.recognize(prepared);
    const parsed = parseInvoiceText(data?.text || '');
    parsed.confidence = typeof data?.confidence === 'number' ? data.confidence : null;
    return parsed;
  } finally {
    try { await worker.terminate(); } catch { /* déjà arrêté */ }
  }
}
