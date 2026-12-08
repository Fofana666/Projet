import { getDb } from './store.js';
import { thresholdOf, saleTotals } from './logic.js';

/* =================================================================
   Moteur d'intelligence — 100 % local par défaut, sans dépendance
   -----------------------------------------------------------------
   1. Prévision de la demande (moyenne mobile pondérée + tendance)
   2. Rupture prévue (date estimée) et plan de réapprovisionnement
   3. Détection d'anomalies (annulations, remises, stock négatif,
      écarts d'inventaire, ventes inhabituelles)
   4. Scoring produits (marge, rotation, immobilisation du capital)
   5. Meilleur jour / heure, fidélité clients, objectifs
   6. Assistant en langage naturel (réponses calculées localement)
   Les modèles d'IA génératifs sont optionnels : le moteur local
   fonctionne hors ligne et ne coûte rien.
   ================================================================= */

const DAY = 86400000;

const sum = (arr, f = (x) => x) => arr.reduce((a, b) => a + (Number(f(b)) || 0), 0);
const round = (n, d = 0) => {
  const p = 10 ** d;
  return Math.round((Number(n) || 0) * p) / p;
};
const dayKey = (d) => new Date(d).toISOString().slice(0, 10);
const startOfDay = (d = new Date()) => {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
};

/* ------------------------------------------------------------------ */
/*  Périmètre des données                                              */
/* ------------------------------------------------------------------ */
export function scopeData(storeId = '') {
  const db = getDb();
  const keep = (row) => !storeId || (row.storeId || storeId) === storeId;
  return {
    db,
    products: db.products.filter((p) => keep(p) && p.active !== false),
    allProducts: db.products.filter(keep),
    sales: db.sales.filter((s) => keep(s) && !s.cancelled),
    allSales: db.sales.filter(keep),
    movements: db.movements.filter(keep),
    expenses: db.expenses.filter(keep),
    clients: db.clients.filter(keep),
    purchases: db.purchases.filter(keep),
  };
}

/* ------------------------------------------------------------------ */
/*  1. Prévision de la demande                                         */
/* ------------------------------------------------------------------ */
/** Ventes quotidiennes d'un produit sur N jours (tableau de longueur N) */
function dailySeries(sales, productId, days) {
  const buckets = new Array(days).fill(0);
  const today = startOfDay();
  for (const s of sales) {
    const d = startOfDay(s.createdAt);
    const idx = Math.floor((today - d) / DAY);
    if (idx < 0 || idx >= days) continue;
    for (const it of s.items || []) {
      if (it.productId === productId) buckets[days - 1 - idx] += Number(it.qty) || 0;
    }
  }
  return buckets;
}

/** Moyenne mobile pondérée : les 7 derniers jours pèsent plus lourd */
export function forecastDemand(series) {
  const n = series.length;
  if (!n) return { daily: 0, weekly: 0, trend: 0 };
  const weightedAvg = (values) => {
    // poids croissants vers le présent (1, 2, 3 … n)
    const totalW = (values.length * (values.length + 1)) / 2;
    if (!totalW) return 0;
    const weighted = values.reduce((acc, v, i) => acc + (Number(v) || 0) * (i + 1), 0);
    return weighted / totalW;
  };
  const last14 = series.slice(-14);
  const last7 = series.slice(-7);
  const previous7 = series.slice(-14, -7);
  const base = weightedAvg(last14);
  const avg7 = sum(last7) / Math.max(1, last7.length);
  const avgPrev = sum(previous7) / Math.max(1, previous7.length);
  const trend = avgPrev > 0 ? (avg7 - avgPrev) / avgPrev : (avg7 > 0 ? 1 : 0);
  // prévision : moyenne pondérée, corrigée par la tendance (bornée à ±40 %)
  const daily = Math.max(0, base * (1 + Math.max(-0.4, Math.min(0.4, trend)) * 0.5));
  return {
    daily: round(daily, 2),
    weekly: round(daily * 7, 1),
    trend: round(trend * 100, 0),
  };
}

/* ------------------------------------------------------------------ */
/*  2. Rupture prévue + plan de réapprovisionnement                    */
/* ------------------------------------------------------------------ */
export function reorderPlan(storeId = '', settings = null) {
  const db = getDb();
  const s = settings || db.settings;
  const { sales, products, expenses, db: full } = scopeData(storeId);
  const coverageDays = Number(s.aiCoverageDays || 14);
  const safetyDays = Number(s.aiSafetyDays || 3);
  const horizon = 30;
  const cur = s.currency || 'FCFA';

  const rows = products.map((p) => {
    const series = dailySeries(sales, p.id, horizon);
    const f = forecastDemand(series);
    const last30 = sum(series);
    const daily = f.daily;
    const stock = Number(p.stock || 0);
    const daysLeft = daily > 0 ? stock / daily : Infinity;
    const targetStock = Math.ceil(daily * (coverageDays + safetyDays));
    const suggestedQty = Math.max(0, targetStock - stock);
    let urgency = 'ok';
    if (stock <= 0) urgency = 'rupture';
    else if (daysLeft <= 3) urgency = 'critique';
    else if (daysLeft <= 7) urgency = 'bientot';
    else if (stock < thresholdOf(p)) urgency = 'bas';
    const capital = Math.max(0, stock) * Number(p.cost || 0);
    return {
      id: p.id,
      name: p.name,
      unit: p.unit || '',
      image: p.image || '',
      price: Number(p.price || 0),
      cost: Number(p.cost || 0),
      stock,
      threshold: thresholdOf(p),
      sold30: last30,
      dailyForecast: f.daily,
      weeksForecast: f.weekly,
      trend: f.trend,
      daysLeft: Number.isFinite(daysLeft) ? round(daysLeft, 1) : null,
      ruptureDate: Number.isFinite(daysLeft) && daily > 0
        ? new Date(Date.now() + daysLeft * DAY).toISOString()
        : null,
      targetStock,
      suggestedQty,
      suggestedCost: suggestedQty * Number(p.cost || 0),
      capital,
      urgency,
      marginPct: Number(p.price) > 0
        ? round(((Number(p.price) - Number(p.cost || 0)) / Number(p.price)) * 100, 0)
        : 0,
      score: round(scoreProduct({ p, series, sales }), 1),
    };
  }).sort((a, b) => {
    const rank = { rupture: 0, critique: 1, bientot: 2, bas: 3, ok: 4 };
    return rank[a.urgency] - rank[b.urgency]
      || b.suggestedCost - a.suggestedCost
      || b.sold30 - a.sold30;
  });

  const toOrder = rows.filter((r) => r.suggestedQty > 0);
  return {
    generatedAt: new Date().toISOString(),
    currency: cur,
    horizonDays: horizon,
    coverageDays,
    safetyDays,
    rows,
    alerts: rows.filter((r) => ['rupture', 'critique', 'bientot'].includes(r.urgency)),
    toOrder,
    investment: Math.round(sum(toOrder, (r) => r.suggestedCost)),
    potentialRevenue: Math.round(sum(toOrder, (r) => r.suggestedQty * r.price)),
    deadStock: rows
      .filter((r) => r.stock > 0 && r.sold30 === 0 && r.capital > 0)
      .sort((a, b) => b.capital - a.capital),
    deadCapital: Math.round(sum(rows.filter((r) => r.stock > 0 && r.sold30 === 0), (r) => r.capital)),
  };
}

/* ------------------------------------------------------------------ */
/*  4. Score produit (marge × rotation, pénalisé par l'immobilisation) */
/* ------------------------------------------------------------------ */
function scoreProduct({ p, series, sales }) {
  const sold = sum(series);
  const margin = (Number(p.price) - Number(p.cost || 0)) * sold;
  const capital = Math.max(0, Number(p.stock || 0)) * Number(p.cost || 0);
  if (sold === 0) return Math.max(0, 30 - Math.min(30, capital / 5000));
  const velocity = sold / Math.max(1, series.length);
  const base = 40 + Math.min(40, margin / 2500) + Math.min(20, velocity * 4);
  return Math.max(0, Math.min(100, base - Math.min(25, capital / 20000)));
}

/* ------------------------------------------------------------------ */
/*  3. Détection d'anomalies                                          */
/* ------------------------------------------------------------------ */
export function detectAnomalies(storeId = '', sinceDays = 14) {
  const { db, allSales, sales, movements, products } = scopeData(storeId);
  const s = db.settings;
  const from = Date.now() - sinceDays * DAY;
  const recent = allSales.filter((x) => new Date(x.createdAt).getTime() >= from);
  const anomalies = [];

  const push = (o) => anomalies.push({
    severity: 'warning', ...o,
  });

  // a) taux d'annulation par caissier
  const byCashier = new Map();
  for (const sale of recent) {
    const key = sale.cashierId || sale.cashierName;
    const rec = byCashier.get(key) || { name: sale.cashierName, total: 0, cancelled: 0, sum: 0 };
    rec.total += 1;
    rec.sum += Number(sale.total || 0);
    if (sale.cancelled) rec.cancelled += 1;
    byCashier.set(key, rec);
  }
  for (const rec of byCashier.values()) {
    const rate = rec.total ? rec.cancelled / rec.total : 0;
    if (rec.cancelled >= 2 && rate >= 0.15) {
      push({
        code: 'cancellations',
        severity: 'danger',
        title: `Annulations inhabituelles — ${rec.name}`,
        detail: `${rec.cancelled} annulation(s) sur ${rec.total} ventes (${Math.round(rate * 100)} %) en ${sinceDays} jours.`,
        advice: 'Vérifiez les motifs et activez le code propriétaire pour annuler.',
        actor: rec.name,
      });
    }
  }

  // b) remises excessives
  const discounts = sales.filter((x) => Number(x.discount || 0) > 0
    && new Date(x.createdAt).getTime() >= from);
  const discountTotal = sum(discounts, (x) => x.discount);
  if (discountTotal > 0) {
    const ratio = discountTotal / Math.max(1, sum(sales, (x) => x.subtotal));
    if (ratio > 0.05) {
      push({
        code: 'discounts',
        title: 'Remises élevées',
        detail: `${Math.round(discountTotal)} de remises (${Math.round(ratio * 100)} % du chiffre d'affaires) sur ${discounts.length} vente(s).`,
        advice: 'Limitez le pourcentage de remise autorisé aux caissiers.',
      });
    }
  }

  // c) stock négatif ou incohérent
  const negative = products.filter((p) => Number(p.stock) < 0);
  if (negative.length) {
    push({
      code: 'negative_stock',
      severity: 'danger',
      title: 'Stock négatif détecté',
      detail: negative.slice(0, 5).map((p) => `${p.name} : ${p.stock}`).join(' · '),
      advice: 'Corrigez la quantité réelle puis désactivez les stocks négatifs.',
    });
  }

  // d) écarts d'inventaire importants
  const adjusts = movements.filter((m) => m.type === 'adjust'
    && new Date(m.createdAt).getTime() >= from
    && Math.abs(Number(m.qty)) >= 5
    && /inventaire|perte|casse|erreur/i.test(m.reason || ''));
  if (adjusts.length >= 3) {
    push({
      code: 'inventory_gap',
      severity: 'warning',
      title: 'Écarts d’inventaire répétés',
      detail: `${adjusts.length} corrections de stock de 5 unités ou plus (${adjusts.slice(0, 3).map((m) => m.productName).join(', ')}).`,
      advice: 'Un écart répété peut signaler une perte, un vol ou une erreur de saisie.',
    });
  }

  // e) ventes à crédit non réglées trop anciennes
  const old = allSales.filter((x) => !x.cancelled && saleTotals(x).due > 0
    && Date.now() - new Date(x.createdAt).getTime() > 21 * DAY);
  if (old.length) {
    push({
      code: 'old_credit',
      severity: old.length >= 5 ? 'danger' : 'warning',
      title: 'Crédits anciens non réglés',
      detail: `${old.length} vente(s) à crédit de plus de 21 jours, ${Math.round(sum(old, (x) => saleTotals(x).due))} ${s.currency || 'FCFA'} à recouvrer.`,
      advice: 'Relancez les clients par WhatsApp depuis l’onglet Clients & crédits.',
    });
  }

  // f) vente inhabituellement grosse (au-delà de 4× la moyenne)
  const avgSale = sales.length ? sum(sales, (x) => x.total) / sales.length : 0;
  if (avgSale > 0) {
    const big = sales.filter((x) => Number(x.total) > avgSale * 4
      && new Date(x.createdAt).getTime() >= from);
    for (const b of big.slice(0, 3)) {
      push({
        code: 'big_sale',
        severity: 'info',
        title: `Vente inhabituelle — ${Math.round(b.total)} ${s.currency || 'FCFA'}`,
        detail: `${b.number} par ${b.cashierName} (moyenne ${Math.round(avgSale)}). Vérifiez qu'il ne s'agit pas d'une erreur de saisie.`,
        actor: b.cashierName,
      });
    }
  }

  // g) dépenses hors norme
  const expenses = db.expenses.filter((e) => (e.storeId || storeId) === (storeId || e.storeId)
    && new Date(e.createdAt).getTime() >= from);
  const avgExpense = expenses.length ? sum(expenses, (e) => e.amount) / expenses.length : 0;
  for (const e of expenses.filter((x) => avgExpense > 0 && x.amount > avgExpense * 3)) {
    push({
      code: 'big_expense',
      severity: 'info',
      title: `Dépense inhabituelle — ${Math.round(e.amount)}`,
      detail: `${e.label} (${e.category}) par ${e.createdBy}.`,
    });
  }

  return anomalies;
}

/* ------------------------------------------------------------------ */
/*  5. Rythme d'activité, fidélité, objectifs                          */
/* ------------------------------------------------------------------ */
export function rhythmAnalysis(storeId = '') {
  const { sales } = scopeData(storeId);
  const byHour = new Array(24).fill(0);
  const byDow = Array.from({ length: 7 }, () => ({ total: 0, count: 0 }));
  const byDay = new Map();
  for (const s of sales) {
    const d = new Date(s.createdAt);
    byHour[d.getHours()] += Number(s.total || 0);
    byDow[d.getDay()].total += Number(s.total || 0);
    byDow[d.getDay()].count += 1;
    const k = dayKey(d);
    byDay.set(k, (byDay.get(k) || 0) + Number(s.total || 0));
  }
  const names = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  const bestDow = byDow.map((v, i) => ({ ...v, name: names[i], i }))
    .sort((a, b) => b.total - a.total);
  const bestHour = byHour.map((v, i) => ({ hour: i, total: v })).sort((a, b) => b.total - a.total);
  const values = [...byDay.values()];
  const avgDay = values.length ? sum(values) / values.length : 0;
  const std = values.length > 1
    ? Math.sqrt(sum(values, (v) => (v - avgDay) ** 2) / values.length) : 0;
  return {
    byDow: byDow.map((v, i) => ({ ...v, name: names[i] })),
    bestDay: bestDow[0],
    worstDay: bestDow[bestDow.length - 1],
    byHour,
    peakHour: bestHour[0],
    averageDailyRevenue: Math.round(avgDay),
    volatility: avgDay ? Math.round((std / avgDay) * 100) : 0,
    activeDays: values.filter((v) => v > 0).length,
  };
}

export function clientLoyalty(storeId = '') {
  const { allSales, clients, db } = scopeData(storeId);
  const cur = db.settings.currency || 'FCFA';
  return clients.map((c) => {
    const mine = allSales.filter((s) => s.clientId === c.id && !s.cancelled);
    const total = sum(mine, (s) => s.total);
    const due = sum(mine, (s) => saleTotals(s).due);
    const last = mine.map((s) => new Date(s.createdAt).getTime()).sort((a, b) => b - a)[0];
    return {
      id: c.id,
      name: c.name,
      phone: c.phone || '',
      purchases: mine.length,
      total: Math.round(total),
      due: Math.round(due),
      lastPurchase: last ? new Date(last).toISOString() : null,
      daysSince: last ? Math.round((Date.now() - last) / DAY) : null,
      averageBasket: mine.length ? Math.round(total / mine.length) : 0,
      segment: due > 0 ? 'à recouvrer'
        : total >= 50000 ? 'fidèle'
          : mine.length >= 3 ? 'régulier' : 'occasionnel',
      currency: cur,
    };
  }).sort((a, b) => b.total - a.total);
}

/* ------------------------------------------------------------------ */
/*  Briefing du matin / du soir                                        */
/* ------------------------------------------------------------------ */
export function buildBriefing(storeId = '') {
  const db = getDb();
  const s = db.settings;
  const cur = s.currency || 'FCFA';
  const { sales, expenses, products } = scopeData(storeId);
  const today = sales.filter((x) => dayKey(x.createdAt) === dayKey(new Date()));
  const yesterday = sales.filter((x) => {
    const d = new Date(); d.setDate(d.getDate() - 1);
    return dayKey(x.createdAt) === dayKey(d);
  });
  const plan = reorderPlan(storeId, s);
  const anomalies = detectAnomalies(storeId, 7);
  const rhythm = rhythmAnalysis(storeId);
  const todayRevenue = Math.round(sum(today, (x) => x.total));
  const yesterdayRevenue = Math.round(sum(yesterday, (x) => x.total));
  const due = Math.round(sum(sales, (x) => saleTotals(x).due));

  const lines = [];
  lines.push(`Bonjour ${s.ownerName || ''}, voici la situation de ${new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}.`);
  lines.push('');
  lines.push(today.length
    ? `• Hier : ${yesterdayRevenue.toLocaleString('fr-FR')} ${cur} (${yesterday.length} ventes). Aujourd'hui : ${todayRevenue.toLocaleString('fr-FR')} ${cur} (${today.length} ventes).`
    : `• Aucune vente encore aujourd'hui. Hier : ${yesterdayRevenue.toLocaleString('fr-FR')} ${cur}.`);
  if (plan.alerts.length) {
    const r = plan.alerts[0];
    lines.push(`• ⚠️ ${plan.alerts.length} produit(s) à commander. Le plus urgent : ${r.name}`
      + (r.daysLeft !== null ? ` (rupture dans ${Math.max(0, Math.round(r.daysLeft))} jour(s)).` : '.')); 
    lines.push(`• 🛒 Réappro conseillé : ${plan.toOrder.slice(0, 5).map((x) => `${x.name} ×${x.suggestedQty}`).join(', ')} — budget ${plan.investment.toLocaleString('fr-FR')} ${cur}.`);
  } else {
    lines.push('• ✅ Aucune rupture prévue dans les 7 prochains jours.');
  }
  if (anomalies.length) lines.push(`• 🔍 ${anomalies.length} point(s) à vérifier (${anomalies[0].title}).`);
  if (due > 0) lines.push(`• 📝 ${due.toLocaleString('fr-FR')} ${cur} de crédits clients à recouvrer.`);
  if (rhythm.bestDay?.total) lines.push(`• 📅 Votre meilleur jour est le ${rhythm.bestDay.name} ; pic d'activité vers ${rhythm.peakHour.hour}h.`);
  lines.push('');
  lines.push('Bonne journée — GestiStock IA');

  return {
    text: lines.join('\n'),
    todayRevenue,
    yesterdayRevenue,
    due,
    at: new Date().toISOString(),
    alerts: plan.alerts.length,
    anomalies: anomalies.length,
    stockValue: Math.round(sum(products, (p) => Math.max(0, Number(p.stock || 0)) * Number(p.cost || 0))),
    expenseToday: Math.round(sum(expenses.filter((e) => dayKey(e.createdAt) === dayKey(new Date())), (e) => e.amount)),
    currency: cur,
  };
}

/* ------------------------------------------------------------------ */
/*  Vue complète pour l'écran IA                                       */
/* ------------------------------------------------------------------ */
export function aiOverview(storeId = '') {
  const plan = reorderPlan(storeId);
  const anomalies = detectAnomalies(storeId, 14);
  const rhythm = rhythmAnalysis(storeId);
  const clients = clientLoyalty(storeId).slice(0, 8);
  const briefing = buildBriefing(storeId);
  const { db, products, sales } = scopeData(storeId);

  // ventes prévues sur 7 jours (quantités et chiffre d'affaires)
  const daily = sum(plan.rows, (r) => r.dailyForecast);
  const dailyRevenue = sum(plan.rows, (r) => r.dailyForecast * r.price);
  const weekForecast = Math.round(dailyRevenue * 7);
  const monthSold = sum(sales.filter((s) => Date.now() - new Date(s.createdAt).getTime() < 30 * DAY), (s) => s.total);

  return {
    enabled: db.settings.aiEnabled !== false,
    provider: db.settings.aiProvider || 'local',
    briefing,
    plan,
    anomalies,
    rhythm,
    clients,
    metrics: {
      skusTracked: products.length,
      dailyForecastUnits: round(daily, 1),
      weekForecastRevenue: weekForecast,
      last30Revenue: Math.round(monthSold),
      stockValue: Math.round(sum(products, (p) => Math.max(0, Number(p.stock || 0)) * Number(p.cost || 0))),
      routesToRupture: plan.alerts.filter((r) => r.urgency === 'rupture').length,
      soonToRupture: plan.alerts.length,
      deadCapital: plan.deadCapital,
      anomalies: anomalies.length,
    },
    generatedAt: new Date().toISOString(),
  };
}

/* ------------------------------------------------------------------ */
/*  6. Assistant en langage naturel (local, sans coût)                 */
/* ------------------------------------------------------------------ */
const norm = (t) => String(t || '').toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export function answerQuestion(question, storeId = '') {
  const db = getDb();
  const s = db.settings;
  const cur = s.currency || 'FCFA';
  const q = norm(question);
  const { products, sales, clients } = scopeData(storeId);
  const fmt = (n) => `${Math.round(Number(n) || 0).toLocaleString('fr-FR')} ${cur}`;
  const has = (...words) => words.some((w) => q.includes(w));

  // --- produit précis : stock ? ---
  // On retient le produit dont le nom colle le mieux à la question
  // (« riz » doit trouver « Riz parfumé 5 kg »).
  let matched = null;
  let bestScore = 0;
  for (const p of products) {
    const name = norm(p.name);
    let score = 0;
    if (name.length > 2 && q.includes(name)) score = 100;
    else {
      const words = name.split(/[^a-z0-9]+/).filter((w) => w.length > 2);
      for (const w of words) if (q.includes(w)) score += Math.min(20, w.length * 3);
    }
    if (score > bestScore) { bestScore = score; matched = p; }
  }
  if (bestScore < 6) matched = null;

  if (matched && has('stock', 'reste', 'combien', 'disponible', 'rupture')) {
    const stock = Number(matched.stock || 0);
    const series = dailySeries(sales, matched.id, 30);
    const f = forecastDemand(series);
    const days = f.daily > 0 ? round(stock / f.daily, 1) : null;
    return {
      answer: stock <= 0
        ? `« ${matched.name} » est en RUPTURE (0 ${matched.unit || 'unité'}). Vendez-le à ${fmt(matched.price)} : commandez au moins ${Math.max(10, Math.ceil(f.daily * 14))} ${matched.unit || 'unités'}.`
        : `Il reste ${stock} ${matched.unit || ''} de « ${matched.name} » (prix ${fmt(matched.price)}). `
          + (days !== null ? `Au rythme actuel (${f.daily}/jour), vous serez en rupture dans ${Math.round(days)} jour(s).` : 'Aucune vente récente : surveillez ce produit.'),
      data: { productId: matched.id, stock, forecast: f },
    };
  }

  // --- meilleur produit / vente ---
  if (has('meilleur produit', 'plus vendu', 'top produit', 'best')) {
    const plan = reorderPlan(storeId);
    const top = [...plan.rows].sort((a, b) => b.sold30 - a.sold30).slice(0, 3);
    return {
      answer: top.map((p, i) => `${i + 1}. ${p.name} — ${p.sold30} vendus en 30 j (marge ${p.marginPct} %)`).join('\n'),
      data: top,
    };
  }

  // --- réappro / commander ---
  if (has('reappro', 'commander', 'acheter', 'rupture', 'manque')) {
    const plan = reorderPlan(storeId);
    if (!plan.toOrder.length) {
      return { answer: `Aucun réapprovisionnement nécessaire : tous vos produits couvrent au moins ${plan.coverageDays + plan.safetyDays} jours de vente.` };
    }
    return {
      answer: `À commander (${plan.toOrder.length} produits, budget ${fmt(plan.investment)}) :\n`
        + plan.toOrder.slice(0, 10).map((p) => `• ${p.name} : ${p.suggestedQty} ${p.unit}${p.daysLeft !== null ? ` (rupture dans ${Math.round(p.daysLeft)} j)` : ''}`).join('\n'),
      data: plan.toOrder.slice(0, 10),
    };
  }

  // --- crédits / dettes ---
  if (has('credit', 'dette', 'doit', 'recouvr', 'impaye')) {
    const withDue = clients.map((c) => {
      const mine = sales.filter((x) => x.clientId === c.id);
      return { name: c.name, due: sum(mine, (x) => saleTotals(x).due) };
    }).filter((x) => x.due > 0).sort((a, b) => b.due - a.due);
    const total = sum(withDue, (x) => x.due);
    return {
      answer: total > 0
        ? `${fmt(total)} à recouvrer sur ${withDue.length} client(s) :\n`
          + withDue.slice(0, 8).map((c) => `• ${c.name} : ${fmt(c.due)}`).join('\n')
        : 'Aucun crédit client en attente. Toutes les ventes sont réglées.',
      data: withDue,
    };
  }

  // --- chiffre d'affaires ---
  if (has('chiffre', 'recette', 'vente', 'gagn', 'benefice', 'marge', 'aujourd')) {
    const today = sales.filter((x) => dayKey(x.createdAt) === dayKey(new Date()));
    const y = new Date(); y.setDate(y.getDate() - 1);
    const yesterday = sales.filter((x) => dayKey(x.createdAt) === dayKey(y));
    const last30 = sales.filter((x) => Date.now() - new Date(x.createdAt).getTime() < 30 * DAY);
    const margin = sum(last30, (x) => sum(x.items || [], (it) => (Number(it.price) - Number(it.cost || 0)) * Number(it.qty)) - Number(x.discount || 0));
    return {
      answer: `📅 Aujourd'hui : ${fmt(sum(today, (x) => x.total))} (${today.length} ventes)\n`
        + `📆 Hier : ${fmt(sum(yesterday, (x) => x.total))} (${yesterday.length} ventes)\n`
        + `🗓️ 30 derniers jours : ${fmt(sum(last30, (x) => x.total))} de chiffre d'affaires, marge estimée ${fmt(margin)}.`,
      data: { today: Math.round(sum(today, (x) => x.total)), month: Math.round(sum(last30, (x) => x.total)) },
    };
  }

  // --- dépenses ---
  if (has('depense', 'charge', 'sortie')) {
    const month = db.expenses.filter((e) => (!storeId || (e.storeId || storeId) === storeId)
      && Date.now() - new Date(e.createdAt).getTime() < 30 * DAY);
    return {
      answer: `${fmt(sum(month, (e) => e.amount))} de dépenses ce mois-ci (${month.length} opérations). `
        + (month.length ? `Plus grosse : ${month.sort((a, b) => b.amount - a.amount)[0].label} (${fmt(month[0].amount)}).` : ''),
      data: month,
    };
  }

  // --- valeur du stock ---
  if (has('valeur', 'stock total', 'capital', 'inventaire')) {
    const value = sum(products, (p) => Math.max(0, Number(p.stock || 0)) * Number(p.cost || 0));
    const units = sum(products, (p) => Math.max(0, Number(p.stock || 0)));
    return {
      answer: `Votre stock vaut ${fmt(value)} au prix d'achat (${products.length} produits, ${units} unités). `
        + `Valeur de revente estimée : ${fmt(sum(products, (p) => Math.max(0, Number(p.stock || 0)) * Number(p.price || 0)))}.`,
      data: { value: Math.round(value) },
    };
  }

  // --- prévision ---
  if (has('prevision', 'va vendre', 'combien vais', 'semaine prochaine', 'futur')) {
    const plan = reorderPlan(storeId);
    const dailyUnits = sum(plan.rows, (r) => r.dailyForecast);
    const dailyRevenue = sum(plan.rows, (r) => r.dailyForecast * r.price);
    return {
      answer: `Prévision (tendance actuelle) : environ ${Math.round(dailyRevenue).toLocaleString('fr-FR')} ${cur} de ventes par jour, `
        + `soit ${fmt(dailyRevenue * 7)} la semaine prochaine (≈ ${Math.round(dailyUnits)} unités).`,
      data: { dailyRevenue: Math.round(dailyRevenue) },
    };
  }

  // --- aide ---
  return {
    answer: 'Je peux répondre à des questions comme :\n'
      + '• « Combien de stock reste-t-il pour le riz ? »\n'
      + '• « Quels produits dois-je commander ? »\n'
      + '• « Quel est mon meilleur produit ? »\n'
      + '• « Combien de crédits clients ? »\n'
      + '• « Quel est mon chiffre d’affaires aujourd’hui ? »\n'
      + '• « Quelle est la valeur de mon stock ? »\n'
      + '• « Que vais-je vendre la semaine prochaine ? »',
    suggestions: true,
  };
}

/* ------------------------------------------------------------------ */
/*  Option générative (si une clé API est fournie par le propriétaire) */
/* ------------------------------------------------------------------ */
export async function askGenerative(question, contextText, settings) {
  const key = settings.aiApiKey || process.env.OPENAI_API_KEY || process.env.AI_API_KEY;
  if (!key) return null;
  const base = String(settings.aiBaseUrl || process.env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: settings.aiModel || process.env.AI_MODEL || 'gpt-4o-mini',
        temperature: 0.2,
        max_tokens: 500,
        messages: [
          {
            role: 'system',
            content: 'Tu es l’assistant d’un logiciel de gestion de stock pour petits commerces en Afrique de l’Ouest. '
              + 'Réponds en français, de façon courte, concrète et chiffrée, uniquement à partir des données fournies. '
              + 'Si une donnée manque, dis-le. Ne propose jamais de modifier le logiciel.',
          },
          { role: 'user', content: `Données du commerce :\n${contextText}\n\nQuestion du propriétaire : ${question}` },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    return text ? String(text).slice(0, 2000) : null;
  } catch {
    return null;
  }
}
