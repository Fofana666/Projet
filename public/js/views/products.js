import { api, state, loadProducts, loadSuppliers } from '../api.js';
import {
  icon, money, num, esc, toast, openModal, confirmDialog, emptyState,
  statePill, downloadText, toCSV, debounce, fmtDate, timeAgo,
  withOwnerPin,
} from '../ui.js';

export async function renderProducts(root, ctx) {
  const canManage = ['owner', 'magasinier', 'gerant'].includes(state.user.role) && state.user.role !== 'caissier';
  const simpleBack = ctx.params?.advanced && state.user.role === 'gerant';
  let products = [];
  let filter = 'all';
  let search = '';
  let sort = 'name';

  root.innerHTML = `<div class="center"><div class="spinner"></div></div>`;

  try {
    products = await loadProducts();
    const archived = await api.get('/api/products?active=0');
    products = [...products, ...archived.filter((a) => !products.some((p) => p.id === a.id))];
    if (!state.categories.length) state.categories = await api.get('/api/categories');
  } catch (err) {
    root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    return;
  }

  const alertCount = products.filter((p) => p.state !== 'ok').length;
  const stockValue = products.reduce((s, p) => s + Math.max(0, Number(p.stock || 0)) * Number(p.cost || 0), 0);

  root.innerHTML = `
    <div class="stack">
      ${simpleBack ? `<button class="btn" id="product-simple-back">← Retour à la liste simple</button>` : ''}
      ${state.stores.length > 1 ? `<div class="insight info"><span class="ii">🏪</span>
        <div>Stock de la boutique <strong>${esc(state.stores.find((st) => st.id === state.store)?.name || '')}</strong>.
        Changez de boutique en haut de l'écran.</div></div>` : ''}
      <div class="stats-grid">
        <div class="stat">
          <div class="stat-icon">📦</div>
          <div class="stat-label">Produits actifs</div>
          <div class="stat-value">${num(products.filter((p) => p.active !== false).length)}</div>
          <div class="stat-hint">${num(products.reduce((s, p) => s + Number(p.stock || 0), 0))} unités en stock</div>
        </div>
        <div class="stat">
          <div class="stat-icon">🏷️</div>
          <div class="stat-label">Valeur du stock</div>
          <div class="stat-value sm">${money(stockValue)}</div>
          <div class="stat-hint">Au prix d'achat</div>
        </div>
        <div class="stat">
          <div class="stat-icon">⚠️</div>
          <div class="stat-label">À réapprovisionner</div>
          <div class="stat-value" style="color:${alertCount ? 'var(--amber-600)' : 'inherit'}">${num(alertCount)}</div>
          <div class="stat-hint">Dont ${products.filter((p) => p.state === 'out').length} rupture(s)</div>
        </div>
        <div class="stat">
          <div class="stat-icon">🔔</div>
          <div class="stat-label">Stock minimum par défaut</div>
          <div class="stat-value">${num(state.settings.defaultAlertThreshold ?? 5)}</div>
          <div class="stat-hint">Sous ce niveau : alerte</div>
        </div>
        <div class="stat">
          <div class="stat-icon">🩺</div>
          <div class="stat-label">En rupture</div>
          <div class="stat-value" style="color:${products.filter((p) => p.state === 'out').length ? 'var(--red-600)' : 'inherit'}">${num(products.filter((p) => p.state === 'out').length)}</div>
          <div class="stat-hint">À recommander d'urgence</div>
        </div>
      </div>

      <div class="card">
        <div class="card-head" style="flex-wrap:wrap;gap:9px">
          <div class="search-wrap" style="min-width:200px">
            ${icon('search')}
            <input class="input" id="p-search" placeholder="Rechercher un produit…" value="${esc(search)}" />
          </div>
          <select class="select" id="p-filter" style="width:auto">
            <option value="all">Tous les produits</option>
            <option value="low">Stock bas & ruptures</option>
            <option value="out">Ruptures seulement</option>
            <option value="inactive">Archivés</option>
          </select>
          <div class="spacer"></div>
          <button class="btn btn-sm" id="p-export">${icon('download')} Exporter</button>
          ${canManage ? `
            <button class="btn btn-sm" id="p-import">${icon('download')} Importer</button>
            <button class="btn btn-sm" id="p-inventory">📋 Ajuster le stock</button>
            <button class="btn btn-primary btn-sm" id="p-add">${icon('plus')} Nouveau produit</button>` : ''}
        </div>
        <div class="table-wrap" id="p-table"></div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${icon('clock')} Derniers mouvements de stock</h3></div>
        <div class="table-wrap" id="mvt-table"><div class="empty"><div class="spinner" style="margin:0 auto"></div></div></div>
      </div>
    </div>`;

  const table = root.querySelector('#p-table');
  root.querySelector('#product-simple-back')?.addEventListener('click', () => ctx.navigate('products'));

  async function refreshProducts() {
    const actifs = await api.get('/api/products');
    const archives = await api.get('/api/products?active=0');
    products = [...actifs, ...archives.filter((a) => !actifs.some((p) => p.id === a.id))];
    return products;
  }

  function renderTable() {
    let list = products.slice();
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((p) => p.name.toLowerCase().includes(q)
        || (p.sku || '').toLowerCase().includes(q)
        || (p.barcode || '').includes(q)
        || (p.brand || '').toLowerCase().includes(q)
        || (p.packaging || '').toLowerCase().includes(q));
    }
    if (filter === 'low') list = list.filter((p) => p.active !== false && p.state !== 'ok');
    else if (filter === 'out') list = list.filter((p) => p.active !== false && p.state === 'out');
    else if (filter === 'inactive') list = list.filter((p) => p.active === false);
    else list = list.filter((p) => p.active !== false);

    if (sort === 'stock') list.sort((a, b) => a.stock - b.stock);
    else if (sort === 'value') list.sort((a, b) => (b.stock * b.cost) - (a.stock * a.cost));
    else list.sort((a, b) => a.name.localeCompare(b.name, 'fr'));

    if (!list.length) {
      table.innerHTML = emptyState('📦', 'Aucun produit', canManage ? 'Cliquez sur « Nouveau produit » pour commencer.' : '');
      return;
    }

    table.innerHTML = `
      <table>
        <thead><tr>
          <th>Produit</th>
          <th class="hide-mobile">Catégorie</th>
          <th class="num">Prix de vente</th>
          <th class="num hide-mobile">Prix d'achat</th>
          <th class="num" data-sort="stock" style="cursor:pointer">Disponible ⇅</th>
          <th class="num hide-mobile">Minimum</th>
          <th>État</th>
          <th class="num hide-mobile" data-sort="value" style="cursor:pointer">Valeur ⇅</th>
          <th style="width:1%"></th>
        </tr></thead>
        <tbody>
          ${list.map((p) => {
    const cat = state.categories.find((c) => c.id === p.categoryId);
    const value = Math.max(0, p.stock) * Number(p.cost || 0);
    return `<tr data-pid="${esc(p.id)}">
              <td>
                <div class="row" style="gap:9px;flex-wrap:nowrap">
                  ${p.image
    ? `<img src="${esc(p.image)}" alt="" style="width:38px;height:38px;border-radius:9px;object-fit:cover;border:1px solid var(--border);flex:0 0 38px" />`
    : `<div style="width:38px;height:38px;border-radius:9px;background:var(--bg-soft);display:grid;place-items:center;font-size:16px;flex:0 0 38px">📦</div>`}
                  <div style="min-width:0">
                    <div class="strong small truncate">${esc(p.name)} ${p.active === false ? '<span class="pill">archivé</span>' : ''} ${(p.variants || []).length ? `<span class="pill pill-info" style="font-size:.62rem">${(p.variants || []).length} variante(s)</span>` : ''}</div>
                    <div class="muted" style="font-size:.71rem">${esc([p.sku, p.barcode, p.brand, p.packaging].filter(Boolean).join(' · '))}</div>
                  </div>
                </div>
              </td>
              <td class="hide-mobile soft small">
                ${cat ? `<span class="pill" style="background:${esc(cat.color)}22;color:${esc(cat.color)}">${esc(cat.name)}</span>` : '<span class="muted">—</span>'}
              </td>
              <td class="num strong">${money(p.price)}</td>
              <td class="num muted hide-mobile">${money(p.cost)}</td>
              <td class="num">
                <strong>${num(p.stock)}</strong> <span class="muted small">${esc(p.unit || '')}</span>
              </td>
              <td class="num muted hide-mobile">${num(p.stockMinimum ?? p.alertThreshold ?? state.settings.defaultAlertThreshold ?? 5)}</td>
              <td>${statePill(p.state)}</td>
              <td class="num muted hide-mobile">${money(value)}</td>
              <td style="text-align:right;white-space:nowrap">
                ${canManage ? `
                <button class="btn btn-ghost btn-sm" data-act="stock" title="Ajuster le stock">${icon('box')}</button>
                <button class="btn btn-ghost btn-sm" data-act="edit" title="Modifier">${icon('edit')}</button>
                <button class="btn btn-ghost btn-sm" data-act="variants" title="Variantes (taille, couleur…)">🏷️</button>` : ''}
                ${p.barcode ? '<button class="btn btn-ghost btn-sm" data-act="public" title="Données produit et prix publics gratuits" aria-label="Données publiques">🌍</button>' : ''}
                <button class="btn btn-ghost btn-sm" data-act="history" title="Historique">${icon('clock')}</button>
              </td>
            </tr>`;
  }).join('')}
        </tbody>
      </table>`;

    table.querySelectorAll('[data-act]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const pid = btn.closest('tr').dataset.pid;
        const p = products.find((x) => x.id === pid);
        if (btn.dataset.act === 'edit') openProductForm(p);
        if (btn.dataset.act === 'variants') openVariants(p);
        if (btn.dataset.act === 'stock') openStockAdjust(p);
        if (btn.dataset.act === 'history') openHistory(p);
        if (btn.dataset.act === 'public') openPublicDataModal({ barcode: p.barcode, productName: p.name });
      });
    });
    table.querySelectorAll('[data-sort]').forEach((th) => th.addEventListener('click', () => {
      sort = th.dataset.sort;
      renderTable();
    }));
  }

  /* --------- Recherche dans les catalogues/prix publics gratuits -------- */
  function openPublicDataModal({ barcode = '', productName = '', onApply = null } = {}) {
    const m = openModal({
      title: productName ? `Données publiques — ${productName}` : 'Sources publiques gratuites',
      wide: true,
      body: `
        <div class="stack">
          <div class="insight info"><span class="ii">🌍</span><div>
            Consultation par code-barres des catalogues <strong>Open Food Facts, Open Beauty Facts,
            Open Pet Food Facts et Open Products Facts</strong>, puis des relevés de prix communautaires
            <strong>Open Prices</strong>. Aucun prix n'est importé dans votre caisse automatiquement.
          </div></div>
          <div class="form-grid">
            <div class="field">
              <label>Code-barres EAN / UPC</label>
              <input class="input" id="public-barcode" inputmode="numeric" maxlength="20"
                value="${esc(barcode)}" placeholder="Ex. 3017620422003" />
            </div>
            <div class="field">
              <label>Pays des prix (code ISO à 2 lettres)</label>
              <input class="input" id="public-country" maxlength="2" autocapitalize="characters"
                value="${esc(state.settings.marketCountryCode || state.settings.ownerPhoneCountry || '')}" placeholder="CI, ES, FR…" />
              <span class="help">Prérempli avec le pays du numéro propriétaire. Effacez pour consulter tous les pays.</span>
            </div>
          </div>
          <div class="row" style="gap:9px;flex-wrap:wrap">
            <button type="button" class="btn btn-primary" id="public-search">🔎 Rechercher dans les sources gratuites</button>
            <span class="small muted" id="public-status" aria-live="polite"></span>
          </div>
          <div id="public-results"><div class="insight info"><span class="ii">ℹ️</span><div>
            Saisissez ou scannez un code-barres, puis lancez la recherche. Les sources peuvent ne pas connaître
            un produit ou ne pas avoir de relevé de prix dans votre pays.
          </div></div></div>
          <div class="small muted">Pour les produits bruts sans code-barres (riz en vrac, manioc…), consultez aussi les séries de marché
            <a href="https://data.humdata.org/dataset/wfp-food-prices" target="_blank" rel="noopener noreferrer">WFP / HDX</a> ou
            <a href="https://www.fao.org/giews/food-prices/home/en/" target="_blank" rel="noopener noreferrer">FAO / FPMA</a>.
            Certaines données WFP sont historiques : vérifiez toujours la date. Ce ne sont pas des cotations fournisseurs par article.
          </div>
        </div>`,
      footer: `<button class="btn" data-close>Fermer</button>
        ${onApply ? '<button class="btn btn-primary" id="public-apply" disabled>Compléter les champs vides</button>' : ''}`,
    });
    const codeInput = m.overlay.querySelector('#public-barcode');
    const countryInput = m.overlay.querySelector('#public-country');
    const searchButton = m.overlay.querySelector('#public-search');
    const status = m.overlay.querySelector('#public-status');
    const results = m.overlay.querySelector('#public-results');
    const applyButton = m.overlay.querySelector('#public-apply');
    let latestProduct = null;

    const renderResult = (data) => {
      const product = data.product || {};
      const prices = data.prices || {};
      let productCard;
      if (!product.available) {
        productCard = `<div class="insight warning"><span class="ii">⚠️</span><div>${esc(product.error || 'Catalogue produit momentanément indisponible.')}</div></div>`;
      } else if (!product.found) {
        productCard = `<div class="insight warning"><span class="ii">🔎</span><div>Aucune fiche produit trouvée pour ce code dans les catalogues ouverts. Le code reste utilisable dans GestiStock.</div></div>`;
      } else {
        productCard = `<div class="card">
          <div class="card-head"><h3>📦 ${esc(product.name || 'Fiche produit trouvée')}</h3>
            <div class="spacer"></div><span class="pill pill-info">${esc(product.productTypeLabel || product.sourceName || 'Open Facts')}</span></div>
          <div class="card-pad stack" style="gap:10px">
            <div class="row" style="gap:12px;align-items:flex-start">
              ${product.image ? `<img src="${esc(product.image)}" alt="" loading="lazy" style="width:76px;height:76px;object-fit:cover;border-radius:10px;border:1px solid var(--border)" />` : ''}
              <div class="stack" style="gap:4px">
                ${product.brand ? `<div><span class="muted">Marque :</span> <strong>${esc(product.brand)}</strong></div>` : ''}
                ${product.packaging ? `<div><span class="muted">Format :</span> ${esc(product.packaging)}</div>` : ''}
                ${product.categories?.length ? `<div><span class="muted">Catégories :</span> ${esc(product.categories.join(', '))}</div>` : ''}
                ${(product.nutriScore || product.ecoScore) ? `<div class="small">${product.nutriScore ? `Nutri-Score : <strong>${esc(product.nutriScore)}</strong>` : ''}${product.nutriScore && product.ecoScore ? ' · ' : ''}${product.ecoScore ? `Éco-Score : <strong>${esc(product.ecoScore)}</strong>` : ''}</div>` : ''}
                <a href="${esc(product.sourceUrl || 'https://world.openfoodfacts.org/')}" target="_blank" rel="noopener noreferrer" class="small">Voir la fiche source ↗</a>
              </div>
            </div>
            ${product.ingredients ? `<details><summary class="small strong">Ingrédients publiés</summary><p class="small muted" style="margin-top:6px">${esc(product.ingredients)}</p></details>` : ''}
            <div class="small muted">Les fiches sont contributives : vérifiez les informations. L’image reste une prévisualisation avec son lien source et n’est pas copiée dans votre fiche. Les prix de vente, coûts d’achat et stocks restent toujours à saisir par vous.</div>
          </div>
        </div>`;
      }

      let pricesCard;
      if (!prices.available) {
        pricesCard = `<div class="insight warning"><span class="ii">⚠️</span><div>${esc(prices.error || 'Les relevés de prix sont momentanément indisponibles.')}</div></div>`;
      } else if (!prices.observations?.length) {
        pricesCard = `<div class="insight info"><span class="ii">🏷️</span><div>Aucun prix public enregistré pour ce code${prices.countryCode ? ` en ${esc(prices.countryCode)}` : ''}. Cela ne signifie pas que le produit n'existe pas : les relevés dépendent des contributions et la couverture varie selon les pays.</div></div>`;
      } else {
        const rows = prices.observations.map((item) => {
          const amount = Number(item.price).toLocaleString('fr-FR', { maximumFractionDigits: 2 });
          const unit = item.pricePer === 'UNIT' ? 'par unité'
            : item.pricePer === 'KILOGRAM' ? 'par kg'
              : item.pricePer === 'LITER' ? 'par litre' : (item.pricePer || '—');
          const place = [item.locationName, item.city, item.countryCode].filter(Boolean).join(' · ') || 'Lieu non précisé';
          return `<tr>
            <td class="strong">${amount} ${esc(item.currency || '')}${item.discounted ? ' <span class="pill">promo</span>' : ''}</td>
            <td class="small">${esc(unit)}</td>
            <td class="small">${esc(fmtDate(item.date, false))}</td>
            <td class="small muted">${esc(place)}</td>
          </tr>`;
        }).join('');
        pricesCard = `<div class="card">
          <div class="card-head"><h3>🏷️ Prix observés par la communauté</h3><div class="spacer"></div><span class="pill">${num(prices.observations.length)} affiché(s) / ${num(prices.total || prices.observations.length)} relevé(s)</span></div>
          <div class="table-wrap"><table><thead><tr><th>Prix observé</th><th>Base</th><th>Date</th><th>Magasin / lieu</th></tr></thead><tbody>${rows}</tbody></table></div>
          <div class="card-pad small muted">Au maximum 20 relevés les plus récents sont affichés. Ce ne sont ni des prix fournisseurs ni une promesse de prix local. Comparez uniquement des relevés récents, dans la même monnaie et la même unité. <a href="https://prices.openfoodfacts.org/" target="_blank" rel="noopener noreferrer">Source Open Prices ↗</a></div>
        </div>`;
      }
      results.innerHTML = `<div class="stack">${productCard}${pricesCard}</div>`;
      latestProduct = product.available && product.found ? product : null;
      if (applyButton) applyButton.disabled = !latestProduct;
    };

    async function searchPublicSources() {
      const code = codeInput.value.trim();
      const country = countryInput.value.trim();
      if (!code) {
        m.setError('Saisissez le code-barres du produit.');
        codeInput.focus();
        return;
      }
      searchButton.disabled = true;
      searchButton.textContent = 'Recherche en cours…';
      status.textContent = 'Consultation des catalogues et des prix publics…';
      results.innerHTML = '<div class="center"><div class="spinner"></div></div>';
      if (applyButton) applyButton.disabled = true;
      latestProduct = null;
      try {
        const data = await api.get(`/api/public-data/${encodeURIComponent(code)}?country=${encodeURIComponent(country)}`);
        renderResult(data);
        status.textContent = `Résultats reçus · ${fmtDate(data.generatedAt)}`;
      } catch (err) {
        results.innerHTML = `<div class="insight danger"><span class="ii">⚠️</span><div>${esc(err.message)}</div></div>`;
        status.textContent = '';
      } finally {
        searchButton.disabled = false;
        searchButton.textContent = '🔎 Rechercher dans les sources gratuites';
      }
    }

    searchButton.addEventListener('click', searchPublicSources);
    codeInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') searchPublicSources();
    });
    countryInput.addEventListener('input', () => {
      countryInput.value = countryInput.value.replace(/[^a-z]/gi, '').slice(0, 2).toUpperCase();
    });
    applyButton?.addEventListener('click', () => {
      if (!latestProduct || !onApply) return;
      onApply(latestProduct);
      m.close();
    });
    if (barcode) setTimeout(() => searchPublicSources(), 80);
  }

  /* --------------------- Formulaire produit -------------------- */
  function openProductForm(p = null) {
    const isEdit = !!p;
    const m = openModal({
      title: isEdit ? `Modifier ${p.name}` : 'Nouveau produit',
      wide: true,
      body: `
        <div class="form-grid">
          <div class="field" style="grid-column:1/-1">
            <label>Photo de l'article</label>
            <div class="row" style="gap:12px;align-items:flex-start">
              <div id="photo-box" style="width:74px;height:74px;border-radius:12px;border:1px dashed var(--border-strong);display:grid;place-items:center;overflow:hidden;flex:0 0 74px;background:var(--bg-soft)">
                ${p?.image ? `<img src="${esc(p.image)}" style="width:100%;height:100%;object-fit:cover" />` : '<span style="font-size:24px">📷</span>'}
              </div>
              <div style="flex:1;min-width:0">
                <div class="row" style="gap:6px;flex-wrap:wrap">
                  <label class="btn btn-sm" style="cursor:pointer;margin:0">
                    📷 Prendre / choisir une photo
                    <input type="file" id="f-photo" accept="image/*" capture="environment" hidden />
                  </label>
                  <button type="button" class="btn btn-sm btn-ghost" id="f-photo-clear">Retirer</button>
                </div>
                <span class="help" style="margin-top:4px;display:block">
                  Recommandée : elle part avec l'alerte WhatsApp. Photo compressée automatiquement.
                </span>
                <input class="input" id="f-image-url" placeholder="ou collez un lien https://…" value="${p?.image && !p.image.startsWith('data:') ? esc(p.image) : ''}" style="margin-top:6px;font-size:.8rem;padding:6px 9px" />
              </div>
            </div>
          </div>
          <div class="field" style="grid-column:1/-1">
            <label>Nom du produit *</label>
            <input class="input" id="f-name" placeholder="Ex : Riz parfumé 5 kg" value="${esc(p?.name || '')}" />
          </div>
          <div class="field">
            <label>Marque (facultatif)</label>
            <input class="input" id="f-brand" maxlength="120" placeholder="Ex. marque commerciale" value="${esc(p?.brand || '')}" />
          </div>
          <div class="field">
            <label>Conditionnement / format (facultatif)</label>
            <input class="input" id="f-packaging" maxlength="120" placeholder="Ex. 500 g, 1,5 L, carton de 12" value="${esc(p?.packaging || '')}" />
          </div>
          <div class="field">
            <label>Catégorie</label>
            <select class="select" id="f-cat">
              <option value="">— Aucune —</option>
              ${state.categories.map((c) => `<option value="${esc(c.id)}" ${p?.categoryId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label>Unité</label>
            <select class="select" id="f-unit">
              ${['pièce', 'sac', 'paquet', 'bouteille', 'boîte', 'carton', 'kg', 'litre', 'mètre', 'sachet']
    .map((u) => `<option ${p?.unit === u ? 'selected' : ''}>${u}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label>Prix de vente *</label>
            <input class="input" id="f-price" inputmode="numeric" placeholder="0" value="${p?.price ?? ''}" />
          </div>
          <div class="field">
            <label>Prix d'achat</label>
            <input class="input" id="f-cost" inputmode="numeric" placeholder="0" value="${p?.cost ?? ''}" />
            <span class="help" id="f-margin"></span>
          </div>
          ${isEdit ? `
          <div class="field">
            <label>Stock actuel</label>
            <input class="input" id="f-stock" inputmode="numeric" value="${p.stock}" />
            <span class="help">Toute modification est tracée dans l'historique.</span>
          </div>` : `
          <div class="field">
            <label>Stock initial</label>
            <input class="input" id="f-stock" inputmode="numeric" placeholder="0" value="0" />
          </div>`}
          <div class="field">
            <label>Stock minimum (alerte)</label>
            <input class="input" id="f-threshold" inputmode="numeric" placeholder="défaut : ${state.settings.defaultAlertThreshold ?? 5}" value="${p?.alertThreshold ?? ''}" />
            <span class="help">Sous ce niveau, le produit est signalé « sous le minimum » et vous êtes alerté.</span>
          </div>
          <div class="field">
            <label>Code-barres</label>
            <div class="row" style="gap:6px;flex-wrap:nowrap">
              <input class="input" id="f-barcode" inputmode="numeric" placeholder="Optionnel" value="${esc(p?.barcode || '')}" />
              <button type="button" class="btn btn-sm" id="f-public-data" title="Chercher des informations gratuites">🌍</button>
            </div>
            <span class="help">Le bouton 🌍 consulte les catalogues ouverts et les prix observés par code-barres.</span>
          </div>
          <div class="field">
            <label>Référence / SKU</label>
            <input class="input" id="f-sku" placeholder="Auto si vide" value="${esc(p?.sku || '')}" />
          </div>
        </div>`,
      footer: `
        ${isEdit ? `<button class="btn btn-danger btn-sm" id="f-archive" style="margin-right:auto">${icon('trash')} ${p.active === false ? 'Réactiver' : 'Archiver'}</button>` : ''}
        <button class="btn" data-close>Annuler</button>
        <button class="btn btn-primary" id="f-save">${isEdit ? 'Enregistrer' : 'Créer le produit'}</button>`,
    });

    /* ----- Photo de l'article (compression côté téléphone) ----- */
    let photoData = p?.image || '';
    const photoBox = m.overlay.querySelector('#photo-box');
    const fileInput = m.overlay.querySelector('#f-photo');
    const urlInput = m.overlay.querySelector('#f-image-url');

    const paintPhoto = () => {
      if (!photoBox) return;
      photoBox.innerHTML = photoData
        ? `<img src="${esc(photoData)}" style="width:100%;height:100%;object-fit:cover" />`
        : '<span style="font-size:24px">📷</span>';
    };

    fileInput?.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        photoData = await compressImage(file, 900, 0.72);
        paintPhoto();
        if (urlInput) urlInput.value = '';
        toast('Photo prête', { type: 'success' });
      } catch (err) {
        toast(`Photo refusée : ${err.message}`, { type: 'danger' });
      }
    });

    m.overlay.querySelector('#f-photo-clear')?.addEventListener('click', () => {
      photoData = '';
      if (fileInput) fileInput.value = '';
      if (urlInput) urlInput.value = '';
      paintPhoto();
    });

    urlInput?.addEventListener('input', () => {
      if (urlInput.value.trim()) {
        photoData = urlInput.value.trim();
        paintPhoto();
      }
    });

    const priceEl = m.overlay.querySelector('#f-price');
    const costEl = m.overlay.querySelector('#f-cost');
    const marginEl = m.overlay.querySelector('#f-margin');
    const updateMargin = () => {
      const price = Number(priceEl.value) || 0;
      const cost = Number(costEl.value) || 0;
      if (!price) { marginEl.textContent = ''; return; }
      const gain = price - cost;
      const pct = cost > 0 ? Math.round((gain / cost) * 100) : null;
      marginEl.innerHTML = gain > 0
        ? `Marge : <strong style="color:var(--brand-600)">${money(gain)}</strong>${pct !== null ? ` (${pct}%)` : ''} par unité`
        : `<span style="color:var(--red-500)">Marge négative ou nulle — vérifiez le prix</span>`;
    };
    priceEl.addEventListener('input', updateMargin);
    costEl.addEventListener('input', updateMargin);
    updateMargin();

    m.overlay.querySelector('#f-public-data').addEventListener('click', () => openPublicDataModal({
      barcode: m.overlay.querySelector('#f-barcode').value,
      productName: m.overlay.querySelector('#f-name').value,
      onApply: (info) => {
        const nameInput = m.overlay.querySelector('#f-name');
        const brandInput = m.overlay.querySelector('#f-brand');
        const packagingInput = m.overlay.querySelector('#f-packaging');
        const barcodeInput = m.overlay.querySelector('#f-barcode');
        if (!nameInput.value.trim() && info.name) nameInput.value = info.name;
        if (!brandInput.value.trim() && info.brand) brandInput.value = info.brand;
        if (!packagingInput.value.trim() && info.packaging) packagingInput.value = info.packaging;
        if (!barcodeInput.value.trim() && info.barcode) barcodeInput.value = info.barcode;
        toast('Champs vides complétés. Vérifiez-les avant d’enregistrer.', { type: 'success' });
      },
    }));

    m.overlay.querySelector('#f-save').addEventListener('click', async () => {
      const payload = {
        name: m.overlay.querySelector('#f-name').value.trim(),
        categoryId: m.overlay.querySelector('#f-cat').value,
        unit: m.overlay.querySelector('#f-unit').value,
        brand: m.overlay.querySelector('#f-brand').value.trim(),
        packaging: m.overlay.querySelector('#f-packaging').value.trim(),
        price: Number(priceEl.value) || 0,
        cost: Number(costEl.value) || 0,
        stock: Number(m.overlay.querySelector('#f-stock').value) || 0,
        alertThreshold: m.overlay.querySelector('#f-threshold').value,
        barcode: m.overlay.querySelector('#f-barcode').value.trim(),
        sku: m.overlay.querySelector('#f-sku').value.trim(),
        image: photoData,
      };
      if (!payload.name) return m.setError('Le nom du produit est obligatoire');
      try {
        await withOwnerPin((pin) => (isEdit
          ? api.put(`/api/products/${p.id}`, { ...payload, ownerPin: pin })
          : api.post('/api/products', { ...payload, ownerPin: pin })),
        { action: isEdit ? 'product_update' : 'product_create' });
        m.close();
        await refreshProducts();
        renderTable();
        toast(isEdit ? 'Produit mis à jour' : 'Produit créé', { type: 'success' });
      } catch (err) { m.setError(err.message); }
    });

    m.overlay.querySelector('#f-archive')?.addEventListener('click', async () => {
      if (p.active === false) {
        try {
          await api.put(`/api/products/${p.id}`, { active: true });
          m.close();
          await refreshProducts();
          renderTable();
          toast('Produit réactivé', { type: 'success' });
        } catch (err) { m.setError(err.message); }
        return;
      }
      m.close();
      const ok = await confirmDialog({
        title: 'Archiver ce produit ?',
        message: `« ${p.name} » sera retiré de la caisse mais l'historique des ventes est conservé.`,
        confirmLabel: 'Archiver', danger: true,
      });
      if (!ok) return;
      try {
        await withOwnerPin((pin) => api.del(`/api/products/${p.id}`, { body: { ownerPin: pin } }),
          { action: 'product_delete' });
        await refreshProducts();
        renderTable();
        toast('Produit archivé', { type: 'info' });
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
  }

  /* --------------------- Ajustement stock ---------------------- */
  /* --------------------- Variantes du produit ------------------- */
  function openVariants(p) {
    const cur = () => state.settings.currency || 'FCFA';
    const m = openModal({
      title: `Variantes — ${p.name}`,
      wide: true,
      body: '<div id="var-body"><div class="center"><div class="spinner"></div></div></div>',
      footer: `<button class="btn" data-close>Fermer</button>`,
    });
    const body = m.overlay.querySelector('#var-body');
    function paint() {
      const variants = p.variants || [];
      body.innerHTML = `
        <div class="insight info"><span class="ii">🏷️</span><div>
          Déclinez ce produit (taille, couleur, contenance…). Chaque variante peut avoir son propre prix,
          son code-barres et son stock. Le stock global du produit reste la référence en caisse.
        </div></div>
        ${variants.length ? `<div class="table-wrap" style="margin-top:12px"><table>
          <thead><tr><th>Variante</th><th class="num">Prix</th><th class="num">Stock suivi</th><th>Code-barres / SKU</th><th></th></tr></thead>
          <tbody>${variants.map((v) => `<tr data-vid="${esc(v.id)}">
            <td><strong>${esc(v.name)}</strong>${v.active === false ? ' <span class="pill">inactive</span>' : ''}</td>
            <td class="num">${v.price !== null && v.price !== undefined ? money(v.price) : `<span class="muted small">prix du produit</span>`}</td>
            <td class="num">${v.stock !== null && v.stock !== undefined ? num(v.stock) : '<span class="muted small">non suivi</span>'}</td>
            <td class="small muted">${esc([v.sku, v.barcode].filter(Boolean).join(' · ') || '—')}</td>
            <td style="text-align:right;white-space:nowrap">
              <button class="btn btn-ghost btn-sm" data-vact="edit" data-vid="${esc(v.id)}" title="Modifier">${icon('edit')}</button>
              <button class="btn btn-ghost btn-sm" data-vact="del" data-vid="${esc(v.id)}" title="Retirer">${icon('trash')}</button>
            </td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<p class="muted small" style="margin-top:12px">Aucune variante pour ce produit.</p>'}
        <div class="form-grid" style="margin-top:14px">
          <div class="field"><label>Nom de la variante *</label><input class="input" id="var-name" placeholder="Ex : Taille L, Rouge, 1,5 L" /></div>
          <div class="field"><label>Prix propre (${esc(cur())})</label><input class="input" id="var-price" inputmode="decimal" placeholder="Vide = prix du produit" /></div>
          <div class="field"><label>Stock suivi</label><input class="input" id="var-stock" type="number" min="0" step="any" placeholder="Vide = non suivi" /></div>
          <div class="field"><label>Code-barres</label><input class="input" id="var-barcode" placeholder="Facultatif" /></div>
        </div>
        <button class="btn btn-primary" id="var-add" style="margin-top:10px">${icon('plus')} Ajouter la variante</button>`;
      body.querySelectorAll('[data-vact="edit"]').forEach((b) => b.addEventListener('click', () => {
        const v = variants.find((x) => x.id === b.dataset.vid);
        if (v) openVariantEdit(v);
      }));
      body.querySelectorAll('[data-vact="del"]').forEach((b) => b.addEventListener('click', async () => {
        const ok = await confirmDialog({ title: 'Retirer cette variante ?', message: 'Le stock restant de la variante est reversé au stock global du produit.', confirmLabel: 'Retirer', danger: true });
        if (!ok) return;
        try {
          const res = await api.del(`/api/products/${encodeURIComponent(p.id)}/variants/${encodeURIComponent(b.dataset.vid)}`);
          p.variants = res.product?.variants || [];
          p.stock = res.product?.stock ?? p.stock;
          paint();
          toast('Variante retirée', { type: 'info' });
          await refreshProducts();
          renderTable();
        } catch (err) { toast(err.message, { type: 'danger' }); }
      }));
      body.querySelector('#var-add').addEventListener('click', async () => {
        const name = body.querySelector('#var-name').value.trim();
        if (!name) return toast('Nom de la variante requis', { type: 'warning' });
        const payload = { name };
        const price = body.querySelector('#var-price').value.trim();
        const stock = body.querySelector('#var-stock').value.trim();
        if (price !== '') payload.price = Number(price) || 0;
        if (stock !== '') payload.stock = Number(stock) || 0;
        const barcode = body.querySelector('#var-barcode').value.trim();
        if (barcode) payload.barcode = barcode;
        try {
          const res = await api.post(`/api/products/${encodeURIComponent(p.id)}/variants`, payload);
          p.variants = res.product?.variants || [];
          p.stock = res.product?.stock ?? p.stock;
          paint();
          toast('Variante ajoutée', { type: 'success' });
          await refreshProducts();
          renderTable();
        } catch (err) { toast(err.message, { type: 'danger' }); }
      });
    }
    function openVariantEdit(v) {
      const em = openModal({
        title: `Modifier « ${v.name} »`,
        narrow: true,
        body: `
          <div class="field"><label>Nom</label><input class="input" id="ve-name" value="${esc(v.name)}" /></div>
          <div class="field"><label>Prix propre (vide = prix du produit)</label><input class="input" id="ve-price" inputmode="decimal" value="${v.price !== null && v.price !== undefined ? v.price : ''}" /></div>
          <div class="field"><label>Stock suivi (vide = non suivi)</label><input class="input" id="ve-stock" type="number" min="0" step="any" value="${v.stock !== null && v.stock !== undefined ? v.stock : ''}" /></div>
          <div class="field"><label>Code-barres</label><input class="input" id="ve-barcode" value="${esc(v.barcode || '')}" /></div>`,
        footer: `<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="ve-save">Enregistrer</button>`,
      });
      em.overlay.querySelector('#ve-save').addEventListener('click', async () => {
        const priceRaw = em.overlay.querySelector('#ve-price').value.trim();
        const stockRaw = em.overlay.querySelector('#ve-stock').value.trim();
        try {
          const res = await api.put(`/api/products/${encodeURIComponent(p.id)}/variants/${encodeURIComponent(v.id)}`, {
            name: em.overlay.querySelector('#ve-name').value.trim(),
            price: priceRaw === '' ? null : Number(priceRaw) || 0,
            stock: stockRaw === '' ? null : Number(stockRaw) || 0,
            barcode: em.overlay.querySelector('#ve-barcode').value.trim(),
          });
          p.variants = res.product?.variants || [];
          p.stock = res.product?.stock ?? p.stock;
          em.close();
          paint();
          toast('Variante mise à jour', { type: 'success' });
          await refreshProducts();
          renderTable();
        } catch (err) { em.setError(err.message); }
      });
    }
    paint();
  }

  function openStockAdjust(p) {
    const m = openModal({
      title: `Ajuster le stock — ${p.name}`,
      narrow: true,
      body: `
        <div class="insight info" style="margin-bottom:14px">
          <span class="ii">📦</span>
          <div>Stock actuel : <strong>${num(p.stock)} ${esc(p.unit || '')}</strong></div>
        </div>
        <div class="field">
          <label>Nouvelle quantité réelle</label>
          <input class="input" id="s-qty" inputmode="numeric" value="${p.stock}" />
        </div>
        <div class="field">
          <label>Motif</label>
          <select class="select" id="s-reason">
            <option>Inventaire</option>
            <option>Marchandise reçue</option>
            <option>Casse / perte</option>
            <option>Erreur de saisie</option>
            <option>Retour client</option>
            <option>Don / échantillon</option>
          </select>
        </div>`,
      footer: `<button class="btn" data-close>Annuler</button>
        <button class="btn btn-primary" id="s-save">Enregistrer l'ajustement</button>`,
    });
    m.overlay.querySelector('#s-save').addEventListener('click', async () => {
      const newQty = Number(m.overlay.querySelector('#s-qty').value);
      if (!Number.isFinite(newQty) || newQty < 0) return m.setError('Quantité invalide');
      try {
        await withOwnerPin((pin) => api.post('/api/stock/adjust', {
          productId: p.id, newQty, reason: m.overlay.querySelector('#s-reason').value, ownerPin: pin,
        }), { action: 'stock_adjust' });
        m.close();
        await refreshProducts();
        renderTable();
        loadMovements();
        toast(`Stock de ${p.name} ajusté`, { type: 'success' });
      } catch (err) { m.setError(err.message); }
    });
  }

  /* ------------------- Historique produit ---------------------- */
  async function openHistory(p) {
    const m = openModal({
      title: `Historique — ${p.name}`,
      wide: true,
      body: `<div class="empty"><div class="spinner" style="margin:0 auto"></div></div>`,
    });
    try {
      const mvt = await api.get(`/api/movements?productId=${encodeURIComponent(p.id)}&limit=120`);
      m.body.innerHTML = mvt.length ? `
        <table>
          <thead><tr><th>Date</th><th>Type</th><th class="num">Qté</th><th class="num">Avant → Après</th><th>Motif</th><th>Par</th></tr></thead>
          <tbody>
            ${mvt.map((x) => `<tr>
              <td class="small">${fmtDate(x.createdAt)}</td>
              <td>${x.type === 'in' ? '<span class="pill pill-success">Entrée</span>'
    : x.type === 'out' ? '<span class="pill pill-warning">Sortie</span>'
      : x.type === 'loss' ? '<span class="pill pill-danger">Écart transfert</span>'
        : '<span class="pill pill-info">Ajustement</span>'}</td>
              <td class="num strong">${x.type === 'out' || x.type === 'loss' ? '−' : '+'}${num(Math.abs(x.qty))}</td>
              <td class="num small muted">${x.type === 'loss' ? '—' : `${num(x.before)} → ${num(x.after)}`}</td>
              <td class="small soft">${esc(x.reason)}</td>
              <td class="small muted">${esc(x.actor || '—')}</td>
            </tr>`).join('')}
          </tbody>
        </table>` : emptyState('📋', 'Aucun mouvement', 'Les entrées et sorties apparaîtront ici.');
    } catch (err) {
      m.body.innerHTML = `<div class="insight danger">${esc(err.message)}</div>`;
    }
  }

  /* ----------------------- Inventaire ------------------------- */
  function openInventory() {
    let mvt;
    const active = products.filter((p) => p.active !== false);
    mvt = openModal({
      title: 'Inventaire rapide',
      wide: true,
      body: `
        <p class="soft small" style="margin-bottom:12px">
          Saisissez les quantités comptées. Seules les différences seront enregistrées comme ajustements.
        </p>
        <div class="table-wrap" style="max-height:56vh;overflow-y:auto">
          <table>
            <thead><tr><th>Produit</th><th class="num">Théorique</th><th class="num" style="width:130px">Compté</th><th class="num">Écart</th></tr></thead>
            <tbody>
              ${active.map((p) => `<tr data-inv="${esc(p.id)}">
                <td class="small strong">${esc(p.name)}</td>
                <td class="num muted">${num(p.stock)}</td>
                <td class="num"><input class="input" data-qty="${esc(p.id)}" inputmode="numeric" value="${p.stock}" style="padding:5px 8px;text-align:right;font-size:.85rem" /></td>
                <td class="num" data-diff="${esc(p.id)}">0</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>`,
      footer: `<button class="btn" data-close>Annuler</button>
        <button class="btn btn-primary" id="inv-save">Valider l'inventaire</button>`,
    });
    mvt.overlay.querySelectorAll('[data-qty]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const p = products.find((x) => x.id === inp.dataset.qty);
        const diff = (Number(inp.value) || 0) - Number(p.stock || 0);
        const cell = mvt.overlay.querySelector(`[data-diff="${p.id}"]`);
        cell.textContent = diff === 0 ? '0' : `${diff > 0 ? '+' : ''}${diff}`;
        cell.style.color = diff === 0 ? 'var(--text-mute)' : diff > 0 ? 'var(--brand-600)' : 'var(--red-500)';
        cell.style.fontWeight = diff === 0 ? '400' : '700';
      });
    });
    mvt.overlay.querySelector('#inv-save').addEventListener('click', async () => {
      const changes = [];
      mvt.overlay.querySelectorAll('[data-qty]').forEach((inp) => {
        const p = products.find((x) => x.id === inp.dataset.qty);
        const qty = Number(inp.value);
        if (Number.isFinite(qty) && qty >= 0 && qty !== Number(p.stock || 0)) {
          changes.push({ productId: p.id, newQty: qty });
        }
      });
      if (!changes.length) {
        mvt.close();
        toast('Aucun écart détecté', { type: 'info' });
        return;
      }
      const btn = mvt.overlay.querySelector('#inv-save');
      btn.disabled = true;
      btn.textContent = 'Enregistrement…';
      for (const c of changes) {
        try {
          await withOwnerPin((pin) => api.post('/api/stock/adjust', { ...c, reason: 'Inventaire', ownerPin: pin }),
            { action: 'stock_adjust' });
        } catch (err) { toast(err.message, { type: 'danger' }); }
      }
      mvt.close();
      await refreshProducts();
      renderTable();
      loadMovements();
      toast(`${changes.length} ajustement(s) enregistré(s)`, { type: 'success' });
    });
  }

  /* ---------------------- Mouvements -------------------------- */
  async function loadMovements() {
    const box = root.querySelector('#mvt-table');
    if (!box) return;
    try {
      const mvt = await api.get('/api/movements?limit=25');
      if (!mvt.length) {
        box.innerHTML = emptyState('📋', 'Aucun mouvement enregistré');
        return;
      }
      box.innerHTML = `
        <table>
          <thead><tr><th>Date</th><th>Produit</th><th>Type</th><th class="num">Qté</th><th>Motif</th><th class="hide-mobile">Par</th></tr></thead>
          <tbody>
            ${mvt.map((x) => `<tr>
              <td class="small muted">${fmtDate(x.createdAt)}</td>
              <td class="small strong">${esc(x.productName)}</td>
              <td>${x.type === 'in' ? '<span class="pill pill-success">Entrée</span>'
    : x.type === 'out' ? '<span class="pill pill-warning">Sortie</span>'
      : x.type === 'loss' ? '<span class="pill pill-danger">Écart transfert</span>'
        : '<span class="pill pill-info">Ajustement</span>'}</td>
              <td class="num strong">${x.type === 'out' || x.type === 'loss' ? '−' : '+'}${num(Math.abs(x.qty))}</td>
              <td class="small soft">${esc(x.reason)}</td>
              <td class="small muted hide-mobile">${esc(x.actor || '—')}</td>
            </tr>`).join('')}
          </tbody>
        </table>`;
    } catch (err) {
      box.innerHTML = `<div class="insight danger" style="margin:14px">${esc(err.message)}</div>`;
    }
  }

  /* ------------------------ Écouteurs ------------------------- */
  root.querySelector('#p-search').addEventListener('input', debounce((e) => {
    search = e.target.value;
    renderTable();
  }, 180));
  root.querySelector('#p-filter').addEventListener('change', (e) => {
    filter = e.target.value;
    renderTable();
  });
  root.querySelector('#p-add')?.addEventListener('click', () => openProductForm());
  root.querySelector('#p-import')?.addEventListener('click', openImport);
  root.querySelector('#p-inventory')?.addEventListener('click', openInventory);
  root.querySelector('#p-export')?.addEventListener('click', () => {
    const rows = [['Nom', 'Marque', 'Conditionnement', 'Code-barres', 'SKU', 'Catégorie', 'Prix vente', 'Prix achat', 'Stock', 'Unité', 'Seuil', 'Valeur stock']];
    for (const p of products.filter((x) => x.active !== false)) {
      const cat = state.categories.find((c) => c.id === p.categoryId);
      rows.push([p.name, p.brand || '', p.packaging || '', p.barcode || '', p.sku, cat?.name || '', p.price, p.cost, p.stock, p.unit || '',
        p.alertThreshold, Math.max(0, p.stock) * Number(p.cost || 0)]);
    }
    downloadText(`stock-${new Date().toISOString().slice(0, 10)}.csv`, `\uFEFF${toCSV(rows)}`, 'text/csv;charset=utf-8');
    toast('Export du stock téléchargé', { type: 'success' });
  });

  function openImport() {
    const m = openModal({
      title: 'Importer mon catalogue',
      wide: true,
      body: `
        <div class="insight info"><span class="ii">📋</span>
          <div>Copiez vos lignes depuis <strong>Excel</strong> ou un cahier numérique, puis collez-les ici.
            Une ligne = un produit : <strong>nom ; prix de vente ; prix d'achat ; stock ; catégorie ; unité</strong>.
            Les lignes déjà existantes sont signalées, sans rien écraser.</div></div>
        <div class="field" style="margin-top:12px">
          <label>Votre liste</label>
          <textarea class="input" id="imp-text" rows="10" style="font-family:ui-monospace,monospace;font-size:.82rem"
            placeholder="Savon VIP 250g;600;450;24;Hygiène;pièce
Sucre 1kg;900;750;12;Épicerie;kg
Eau minérale 1,5L;500;350;30;Boissons;bouteille"></textarea>
        </div>
        <div class="hint">Le séparateur peut être le point-virgule (Excel français), la tabulation (copier-coller)
          ou la virgule. Les prix et le stock sont facultatifs (0 par défaut) ; le nom est obligatoire.</div>
        <div id="imp-result"></div>`,
      footer: `<button class="btn" data-close>Fermer</button>
        <button class="btn" data-template>Modèle à remplir</button>
        <button class="btn btn-primary" data-ok>Importer</button>`,
    });
    m.overlay.querySelector('[data-close]').addEventListener('click', () => m.close());
    m.overlay.querySelector('[data-template]').addEventListener('click', () => {
      downloadText('modele-produits.csv',
        '\uFEFFNom;Prix vente;Prix achat;Stock;Catégorie;Unité\nSavon VIP 250g;600;450;24;Hygiène;pièce\nSucre 1kg;900;750;12;Épicerie;kg\n',
        'text/csv;charset=utf-8');
      toast('Modèle téléchargé : remplissez-le puis recollez les lignes ici', { type: 'info' });
    });
    m.overlay.querySelector('[data-ok]').addEventListener('click', async () => {
      const btn = m.overlay.querySelector('[data-ok]');
      btn.disabled = true; btn.textContent = 'Import…';
      try {
        const res = await api.post('/api/products/import', { text: m.overlay.querySelector('#imp-text').value });
        m.overlay.querySelector('#imp-result').innerHTML = `<div class="insight success" style="margin-top:12px">
          <span class="ii">✅</span><div><strong>${res.created} produit(s) importés.</strong>
          ${res.errors?.length ? `<br/><span class="small">Ignorés : ${esc(res.errors.join(' · '))}</span>` : ''}</div></div>`;
        btn.textContent = 'Terminer';
        btn.disabled = false;
        products = await loadProducts();
        const archived = await api.get('/api/products?active=0');
        products = [...products, ...archived.filter((a) => !products.some((p) => p.id === a.id))];
        state.categories = await api.get('/api/categories');
        renderTable();
        btn.onclick = () => { m.close(); };
        renderTable();
      } catch (err) {
        toast(err.message, { type: 'danger' });
        btn.disabled = false; btn.textContent = 'Importer';
      }
    });
  }

  renderTable();
  loadMovements();
}


/* ------------------------------------------------------------------ */
/*  Compression d'image côté navigateur (canvas)                       */
/*  Réduit une photo de téléphone à ~900 px et 72 % de qualité.        */
/* ------------------------------------------------------------------ */
function compressImage(file, maxSize = 900, quality = 0.72) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('le fichier n’est pas une image'));
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      reject(new Error('fichier trop lourd (12 Mo maximum)'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('lecture impossible'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('image illisible'));
      img.onload = () => {
        const ratio = Math.min(1, maxSize / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * ratio));
        const h = Math.max(1, Math.round(img.height * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx2 = canvas.getContext('2d');
        ctx2.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
