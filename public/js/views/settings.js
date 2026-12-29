import { api, state, loadSettings, setToken } from '../api.js';
import {
  icon, money, num, esc, toast, openModal, confirmDialog, emptyState,
  fmtDate, initials, timeAgo,
} from '../ui.js';
import { ACTIVITIES, ACTIVITY_IDS, DEFAULT_ACTIVITY, activityOf, isSimpleShop } from '../activities.js';
import { ROLE_INFO, generateAccessCode } from '../roles.js';
import { APP_VERSION } from '../version.js';
import { checkForAppUpdate } from '../updates.js';

export async function renderSettings(root, ctx) {
  const isOwner = state.user.role === 'owner';
  const cur = () => state.settings.currency || 'FCFA';
  const simple = isSimpleShop(state);
  const activity = activityOf(state.settings, state.stores, state.store);

  root.innerHTML = `<div class="center"><div class="spinner"></div></div>`;

  if (isOwner) {
    try { state.settings = await api.get('/api/settings'); } catch { /* ignore */ }
    try { state.subscription = await api.get('/api/subscription'); } catch { /* ignore */ }
  }

  const UI = {
    thermal: [
      switchRow('thermalEnabled', 'Activer le ticket thermique', 'Afficher le bouton « Ticket 58 mm » après chaque vente.'),
      switchRow('autoPrintThermal', 'Imprimer automatiquement le ticket thermique', 'Ouvre le ticket 58/80 mm après la vente — uniquement si la facture A4 automatique est désactivée.'),
      switchRow('printQrReceipt', 'Ajouter un QR code sur le ticket', 'Permet de retrouver la vente depuis un téléphone.'),
    ].join(''),
  };

  const subscriptionPill = describeSubscription(state.subscription);

  root.innerHTML = `
    <div class="stack">
      <div class="card card-pad">
        <div class="row" style="gap:14px">
          <div class="avatar lg">${esc(initials(state.user.name))}</div>
          <div style="flex:1;min-width:0">
            <div style="font-size:1.1rem;font-weight:750">${esc(state.user.name)}</div>
            <div class="small muted">${esc(roleLabel(state.user.role))} · ${esc(state.settings.businessName || '')} · ${ACTIVITIES[activity].icon} ${esc(ACTIVITIES[activity].label)}</div>
          </div>
          <button class="btn btn-sm" id="switch-user">${icon('logout')} Changer de compte</button>
        </div>
      </div>

      ${isOwner ? `
      <div class="card">
        <div class="card-head"><h3>${icon('home')} Ma boutique</h3></div>
        <div class="card-pad">
          <form id="shop-form" class="form-grid">
            <fieldset class="activity-fieldset" style="grid-column:1/-1">
              <legend>Activité principale du commerce</legend>
              <div class="activity-options">
                ${ACTIVITY_IDS.map((id) => { const item = ACTIVITIES[id]; return `
                  <label class="activity-option">
                    <input type="radio" name="activity" value="${id}" ${(state.settings.defaultActivity || state.settings.activity || DEFAULT_ACTIVITY) === id ? 'checked' : ''} required />
                    <span class="activity-icon" aria-hidden="true">${item.icon}</span>
                    <span><strong>${esc(item.label)}</strong><small>${esc(item.description)}</small></span>
                  </label>`; }).join('')}
              </div>
              <p class="help">Change aussi l’interface de la boutique principale. Chaque autre boutique peut choisir sa propre activité ci-dessous.</p>
            </fieldset>
            <div class="field"><label>Nom du commerce</label>
              <input class="input" name="businessName" value="${esc(state.settings.businessName || '')}" /></div>
            <div class="field"><label>Propriétaire</label>
              <input class="input" name="ownerName" value="${esc(state.settings.ownerName || '')}" /></div>
            <div class="field"><label>Adresse</label>
              <input class="input" name="address" value="${esc(state.settings.address || '')}" /></div>
            <div class="field"><label>Téléphone</label>
              <input class="input" name="phone" value="${esc(state.settings.phone || '')}" /></div>
            <div class="field"><label>Bas de reçu</label>
              <input class="input" name="receiptFooter" value="${esc(state.settings.receiptFooter || '')}" /></div>
            <div class="field"><label>Préfixe des reçus</label>
              <input class="input" name="receiptPrefix" value="${esc(state.settings.receiptPrefix || 'VT')}" maxlength="6" /></div>
            <div class="field"><label>Monnaie</label>
              <select class="select" name="currency">
                ${['FCFA', '€', '$', 'MAD', 'GNF', 'CDF', 'NGN', 'GHS'].map((c) =>
    `<option ${state.settings.currency === c ? 'selected' : ''}>${c}</option>`).join('')}
              </select></div>
            <div class="field"><label>TVA (% optionnelle)</label>
              <input class="input" name="taxRate" inputmode="decimal" value="${state.settings.taxRate || 0}" /></div>
            <div style="grid-column:1/-1">
              <button class="btn btn-primary" type="submit">${icon('check')} Enregistrer</button>
            </div>
          </form>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${icon('bell')} Alertes & notifications</h3>
          <div class="spacer"></div>
          <span class="pill pill-success"><span class="dot-live"></span> temps réel</span>
        </div>
        <div class="card-pad" id="notif-settings">
          ${switchRow('notifyOnEverySale', 'Alerte à chaque vente', 'Recevoir une notification pour chaque encaissement.')}
          ${switchRow('notifyOnCredit', 'Alertes ventes à crédit', 'Savoir immédiatement quand un client part sans payer.')}
          ${switchRow('notifyOnExpense', 'Alertes dépenses', 'Être informé de chaque sortie de caisse.')}
          ${switchRow('lowStockAlerts', 'Alertes de stock bas', 'Prévenu quand un produit passe sous son seuil.')}
          ${switchRow('notifyOnLogin', 'Ouverture de caisse', 'Savoir quand un caissier se connecte.')}
          ${switchRow('dailyReportEnabled', 'Rappel du rapport du soir', 'Une notification récapitulative en fin de journée.')}
          <div class="form-grid" style="margin-top:14px">
            <div class="field"><label>Montant « grosse vente » (${cur()})</label>
              <input class="input" name="largeSaleThreshold" inputmode="numeric" value="${num(state.settings.largeSaleThreshold || 0)}" />
              <span class="help">Alerte supplémentaire au-delà de ce montant. 0 = désactivé.</span></div>
            <div class="field"><label>Seuil d'alerte par défaut</label>
              <input class="input" name="defaultAlertThreshold" inputmode="numeric" value="${state.settings.defaultAlertThreshold ?? 5}" />
              <span class="help">Utilisé quand un produit n'a pas de seuil propre.</span></div>
            <div class="field"><label>Numéro WhatsApp du propriétaire</label>
              <input class="input" name="whatsappNumber" value="${esc(state.settings.whatsappNumber || '')}" placeholder="+225 …" />
              <span class="help">Affiché pour partager un rapport rapidement.</span></div>
          </div>
          <button class="btn btn-primary" style="margin-top:14px" id="save-notifs">${icon('check')} Enregistrer les alertes</button>
        </div>
      </div>

      <div class="card" id="alerts-card">
        <div class="card-head"><h3>${icon('phone')} Alertes WhatsApp / SMS</h3>
          <div class="spacer"></div>
          <span class="pill ${state.settings.ownerPhone ? 'pill-success' : 'pill-warning'}" id="phone-status">
            ${state.settings.ownerPhone ? `📱 ${state.settings.ownerPhone}` : 'numéro non renseigné'}
          </span>
        </div>
        <div class="card-pad">
          <div class="insight info" style="margin-bottom:14px">
            <span class="ii">💡</span>
            <div>Le numéro du propriétaire est <strong>saisi à l'installation</strong> : c'est lui qui reçoit les alertes.
            En mode <strong>WhatsApp</strong>, l'application prépare le message : vous l'envoyez d'un geste depuis votre
            téléphone (gratuit, sans crédit SMS). En mode <strong>SMS</strong> automatique (Twilio ou webhook), tout
            part sans intervention.</div>
          </div>
          <div class="form-grid">
            <div class="field">
              <label>Numéro du propriétaire *</label>
              <div class="row" style="gap:6px">
                <select class="select" id="a-country" style="width:auto;min-width:100px">
                  ${[['CI', '🇨🇮 +225'], ['SN', '🇸🇳 +221'], ['ML', '🇲🇱 +223'], ['BF', '🇧🇫 +226'],
    ['GN', '🇬🇳 +224'], ['TG', '🇹🇬 +228'], ['BJ', '🇧🇯 +229'], ['CM', '🇨🇲 +237'],
    ['CD', '🇨🇩 +243'], ['NG', '🇳🇬 +234'], ['GH', '🇬🇭 +233'], ['FR', '🇫🇷 +33']]
    .map(([v, l]) => `<option value="${v}" ${state.settings.ownerPhoneCountry === v ? 'selected' : ''}>${l}</option>`).join('')}
                </select>
                <input class="input" id="a-phone" inputmode="tel"
                  value="${esc(localNumber(state.settings.ownerPhone, state.settings.ownerPhoneCountry))}"
                  placeholder="07 00 00 00 00" style="flex:1" />
              </div>
              <span class="help">Ce numéro reçoit les ventes, crédits, dépenses et ruptures.</span>
            </div>
            <div class="field">
              <label>Canal d'alerte</label>
              <select class="select" id="a-channel">
                ${[['app', '📱 Application uniquement (gratuit)'],
    ['whatsapp', '💬 WhatsApp'],
    ['sms', '✉️ SMS'],
    ['both', '🔔 WhatsApp + SMS']]
    .map(([v, l]) => `<option value="${v}" ${state.settings.alertsChannel === v ? 'selected' : ''}>${l}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>Envoi automatique</label>
              <select class="select" id="a-provider">
                <option value="simule" ${state.settings.smsProvider === 'simule' ? 'selected' : ''}>Préparer le message (gratuit)</option>
                <option value="cloud" ${state.settings.smsProvider === 'cloud' ? 'selected' : ''}>API WhatsApp Business (Cloud API)</option>
                <option value="twilio" ${state.settings.smsProvider === 'twilio' ? 'selected' : ''}>Twilio (SMS automatique)</option>
                <option value="webhook" ${state.settings.smsProvider === 'webhook' ? 'selected' : ''}>Webhook / passerelle locale</option>
              </select>
            </div>
            <div class="field">
              <label>N'alerter par message qu'au-delà de</label>
              <input class="input" id="a-min" inputmode="numeric" value="${num(state.settings.alertMinAmount || 0)}" />
              <span class="help">0 = toutes les alertes. Ex. 10 000 → seulement les grosses ventes.</span>
            </div>
          </div>

          <div style="margin-top:16px;padding:14px;border-radius:12px;background:var(--bg-soft);border:1px solid var(--border)">
            <div class="row" style="gap:8px;margin-bottom:10px">
              <strong style="font-size:.9rem">💬 API WhatsApp Business (Cloud API)</strong>
              <div class="spacer"></div>
              <span class="pill" id="wa-status-pill">${state.settings.waProvider === 'cloud' ? 'activée' : 'non branchée'}</span>
            </div>
            <p class="small muted" style="margin-bottom:12px">
              Envoi <strong>100 % automatique</strong> vers le numéro du propriétaire, avec la photo de l'article.
              Créez une application sur <a href="https://developers.facebook.com/apps" target="_blank" rel="noopener">developers.facebook.com</a> →
              WhatsApp → « API Setup », puis copiez le <em>Phone number ID</em> et le jeton permanent.
            </p>
            <div class="form-grid">
              <div class="field">
                <label>Mode d'envoi WhatsApp</label>
                <select class="select" id="wa-provider">
                  <option value="link" ${state.settings.waProvider !== 'cloud' ? 'selected' : ''}>Lien wa.me (manuel, gratuit)</option>
                  <option value="cloud" ${state.settings.waProvider === 'cloud' ? 'selected' : ''}>Cloud API (automatique)</option>
                </select>
              </div>
              <div class="field">
                <label>Phone number ID</label>
                <input class="input" id="wa-phone-id" value="${esc(state.settings.waPhoneNumberId || '')}" placeholder="109xxxxxxxxxxxx" />
              </div>
              <div class="field" style="grid-column:1/-1">
                <label>Jeton d'accès permanent</label>
                <input class="input" id="wa-token" type="password" value="${esc(state.settings.waToken || '')}" placeholder="EAAG…" />
                <span class="help">Généré dans Meta → Paramètres de l'application → Utilisateurs système (jeton permanent).</span>
              </div>
              <div class="field">
                <label>Jeton de vérification du webhook</label>
                <input class="input" id="wa-verify" value="${esc(state.settings.waVerifyToken || '')}" placeholder="ex : gestistock-2026" />
              </div>
              <div class="field">
                <label>App Secret (optionnel)</label>
                <input class="input" id="wa-secret" type="password" value="${esc(state.settings.waAppSecret || '')}" placeholder="vérifie la signature" />
              </div>
              <div class="field">
                <label>Version de l'API</label>
                <input class="input" id="wa-version" value="${esc(state.settings.waApiVersion || 'v20.0')}" placeholder="v20.0" />
              </div>
              <div class="field">
                <label>Modèle approuvé (hors 24 h)</label>
                <input class="input" id="wa-template" value="${esc(state.settings.waTemplateName || '')}" placeholder="alerte_vente" />
              </div>
              <div class="field">
                <label>Langue du modèle</label>
                <input class="input" id="wa-lang" value="${esc(state.settings.waTemplateLang || 'fr')}" placeholder="fr" />
              </div>
            </div>
            <div style="margin-top:10px">
              ${switchRow('waUseTemplate', 'Utiliser le modèle approuvé', 'Obligatoire si le propriétaire n’a pas écrit au numéro dans les 24 h.')}
              ${switchRow('waSendPhoto', 'Envoyer la photo de l’article', 'L’image part avec la légende (date, heure, quantité, prix, stock).')}
            </div>
            <div class="field" style="margin-top:12px">
              <label>URL à coller dans Meta → WhatsApp → Configuration → Webhook</label>
              <div class="row" style="gap:6px">
                <input class="input mono" id="wa-webhook-url" readonly
                  value="${esc(`${location.origin}/api/whatsapp/webhook`)}" style="font-size:.78rem" />
                <button class="btn btn-sm" id="copy-webhook">Copier</button>
              </div>
              <span class="help">Abonnez-vous au champ « messages » pour recevoir les accusés de livraison.</span>
            </div>
            <div class="row" style="gap:8px;margin-top:12px;flex-wrap:wrap">
              <button class="btn btn-primary btn-sm" id="wa-save">${icon('check')} Enregistrer l'API</button>
              <button class="btn btn-sm" id="wa-test">🔌 Tester la connexion</button>
              <button class="btn btn-sm" id="wa-send-test">💬 Envoyer un message test</button>
              <button class="btn btn-sm btn-ghost" id="wa-deliver">📤 Envoyer les alertes en attente</button>
            </div>
            <div id="wa-result" class="small" style="margin-top:10px"></div>
          </div>

          <div class="card-pad" style="border-top:1px solid var(--border);margin-top:14px">
            <div class="row" style="gap:9px;align-items:flex-start">
              <div style="font-size:1.4rem">🤖</div>
              <div style="flex:1;min-width:0">
                <strong style="font-size:.9rem">Intelligence — prévisions & réappro</strong>
                <div class="muted" style="font-size:.76rem;margin-top:2px">
                  Le moteur local calcule tout sur votre serveur, sans Internet ni abonnement.
                </div>
              </div>
              <span class="pill" id="ai-provider-pill">
                ${state.settings.aiProvider === 'openai' ? 'IA en ligne' : 'moteur local'}
              </span>
            </div>
            <div class="form-grid" style="margin-top:10px">
              <div class="field"><label>Couverture du stock (jours)</label>
                <input class="input" type="number" min="1" max="120" id="ai-coverage"
                  value="${Number(state.settings.aiCoverageDays || 14)}" />
                <div class="hint">Combien de jours de vente vous voulez avoir d’avance.</div></div>
              <div class="field"><label>Marge de sécurité (jours)</label>
                <input class="input" type="number" min="0" max="60" id="ai-safety"
                  value="${Number(state.settings.aiSafetyDays || 3)}" />
                <div class="hint">Stock tampon en cas de forte demande.</div></div>
              <div class="field"><label>Heure du briefing WhatsApp</label>
                <input class="input" type="time" id="ai-hour" value="${esc(typeof state.settings.aiBriefingHour === 'number' ? `${state.settings.aiBriefingHour}:00` : (state.settings.aiBriefingHour || '07:00'))}" />
                <div class="hint">Envoyé une fois par jour à cette heure (si le téléphone est joignable).</div></div>
              <div class="field"><label>Moteur</label>
                <select class="select" id="ai-provider">
                  <option value="local" ${state.settings.aiProvider !== 'openai' ? 'selected' : ''}>Local (gratuit, hors ligne)</option>
                  <option value="openai" ${state.settings.aiProvider === 'openai' ? 'selected' : ''}>IA générative (clé API)</option>
                </select></div>
            </div>
            <div class="field" style="margin-top:8px">
              <label>Clé API (optionnelle — jamais nécessaire)</label>
              <input class="input" id="ai-key" type="password" value="${esc(state.settings.aiApiKey || '')}"
                placeholder="sk-… (laissez vide pour le moteur local)" />
              <div class="hint">Si vous la renseignez, l’assistant reformule ses réponses. Vos chiffres restent sur votre serveur.</div>
            </div>
            <label class="row" style="gap:10px;margin-top:8px;cursor:pointer">
              <input type="checkbox" id="ai-auto-brief" ${state.settings.aiBriefingEnabled !== false ? 'checked' : ''}
                style="width:20px;height:20px;accent-color:var(--brand-600)" />
              <span class="small">Recevoir le briefing automatiquement chaque matin sur WhatsApp</span>
            </label>
            <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
              <button class="btn btn-sm btn-primary" id="ai-save">${icon('check')} Enregistrer l'IA</button>
              <button class="btn btn-sm" id="ai-test">🔌 Tester</button>
            </div>
            <div id="ai-result" class="small" style="margin-top:8px"></div>
          </div>

          <details style="margin-top:6px">
            <summary style="cursor:pointer;font-size:.85rem;font-weight:650;color:var(--text-soft);padding:6px 0">
              Paramètres avancés du fournisseur SMS
            </summary>
            <div class="form-grid" style="margin-top:8px">
              <div class="field"><label>Twilio — Account SID</label>
                <input class="input" id="a-sid" value="${esc(state.settings.twilioSid || '')}" placeholder="ACxxxxxxxx" /></div>
              <div class="field"><label>Twilio — Auth Token</label>
                <input class="input" id="a-token" type="password" value="${esc(state.settings.twilioToken || '')}" placeholder="••••••" /></div>
              <div class="field"><label>Twilio — numéro expéditeur</label>
                <input class="input" id="a-from" value="${esc(state.settings.twilioFrom || '')}" placeholder="+12025550123" /></div>
              <div class="field"><label>URL du webhook</label>
                <input class="input" id="a-webhook" value="${esc(state.settings.smsWebhookUrl || '')}" placeholder="https://…" /></div>
              <div class="field"><label>Heures calmes — de</label>
                <input class="input" id="a-quiet-start" inputmode="numeric" value="${Number(state.settings.alertQuietStart || 0)}" />
                <span class="help">0 = désactivé. Ex. 22 pour 22 h.</span></div>
              <div class="field"><label>Heures calmes — à</label>
                <input class="input" id="a-quiet-end" inputmode="numeric" value="${Number(state.settings.alertQuietEnd || 0)}" />
                <span class="help">Ex. 7 pour 7 h du matin.</span></div>
            </div>
          </details>

          <div class="row" style="gap:8px;margin-top:14px;flex-wrap:wrap">
            <button class="btn btn-primary" id="save-alerts">${icon('check')} Enregistrer le numéro</button>
            <button class="btn" id="test-alert">${icon('phone')} Envoyer un test</button>
            <button class="btn btn-ghost" id="open-outbox">Journal d'envoi</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${icon('cart')} Règles de caisse</h3></div>
        <div class="card-pad" id="pos-settings">
          ${switchRow('allowNegativeStock', 'Autoriser les stocks négatifs', 'Déconseillé : permet de vendre sans stock disponible.')}
          ${switchRow('requirePinForCancel', 'Code propriétaire pour annuler', 'Un caissier ne peut pas annuler seul une vente.')}
          ${switchRow('requirePinForDiscount', 'Code propriétaire pour forte remise', 'Au-delà du pourcentage autorisé ci-dessous.')}
          ${switchRow('autoPrintReceipt', 'Imprimer automatiquement la facture A4', 'Après chaque vente, ouvre la facture grand format (A4) prête pour l’imprimante classique — c’est le document remis au client par défaut.')}
          <div class="form-grid" style="margin-top:14px">
            <div class="field"><label>Remise max. sans validation (%)</label>
              <input class="input" id="max-discount" inputmode="numeric" value="${state.settings.maxDiscountPercent ?? 20}" /></div>
          </div>
          <button class="btn btn-primary" style="margin-top:14px" id="save-pos">${icon('check')} Enregistrer</button>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${icon('print')} Imprimante thermique</h3>
          <div class="spacer"></div>
          <span class="pill pill-info">58 / 80 mm</span>
        </div>
        <div class="card-pad">
          <div class="insight info" style="margin-bottom:12px">
            <span class="ii">🖨️</span>
            <div>Compatible avec les imprimantes de tickets 58 mm et 80 mm (Xprinter, Epson TM, etc.).
            Le ticket s'ouvre dans le navigateur : utilisez « Imprimer » puis choisissez l'imprimante.</div>
          </div>
          ${UI.thermal}
          <div class="form-grid" style="margin-top:12px">
            <div class="field">
              <label>Largeur du papier</label>
              <select class="select" id="thermal-width">
                <option value="58" ${state.settings.thermalWidth !== '80' ? 'selected' : ''}>58 mm (portable, le plus courant)</option>
                <option value="80" ${state.settings.thermalWidth === '80' ? 'selected' : ''}>80 mm (comptoir)</option>
              </select>
            </div>
            <div class="field">
              <label>Nombre de copies</label>
              <input class="input" id="thermal-copies" inputmode="numeric" value="${Number(state.settings.thermalCopies || 1)}" />
            </div>
          </div>
          <div class="row" style="gap:8px;margin-top:12px">
            <button class="btn btn-primary" id="save-thermal">${icon('check')} Enregistrer</button>
            <button class="btn" id="demo-ticket">${icon('print')} Voir un ticket d'exemple</button>
          </div>
        </div>
      </div>

      <div class="card" id="online-payments-card">
        <div class="card-head"><h3>${icon('bill')} Paiements en ligne</h3>
          <div class="spacer"></div>
          <span class="pill ${state.settings.onlinePaymentsEnabled ? 'pill-success' : ''}" id="op-status-pill">
            ${state.settings.onlinePaymentsEnabled ? 'activés' : 'désactivés'}
          </span>
        </div>
        <div class="card-pad">
          <div class="insight info" style="margin-bottom:12px">
            <span class="ii">💳</span>
            <div>Envoyez à vos clients un lien de paiement sécurisé (carte bancaire, Mobile Money) hébergé par le prestataire.
            La commande réserve le stock, puis devient une vente automatiquement dès que le paiement est confirmé.</div>
          </div>
          ${switchRow('onlinePaymentsEnabled', 'Activer les paiements en ligne', 'Affiche l’écran Paiements en ligne et permet de créer des liens de paiement.')}
          ${switchRow('paymentReserveStock', 'Réserver le stock pendant l’attente', 'Bloque les articles de la commande jusqu’au paiement ou à l’expiration du lien.')}
          ${switchRow('demoPaymentsEnabled', '⚠️ Autoriser les paiements simulés (mode démo)', 'TEST UNIQUEMENT : la page de démonstration peut alors valider une commande de VOTRE BOUTIQUE sans aucun encaissement réel. À ne jamais activer en production. Ne concerne jamais l’abonnement GestiStock (celui-ci exige un vrai paiement à l’éditeur).')}
          <div class="form-grid" style="margin-top:14px">
            <div class="field">
              <label>Prestataire</label>
              <select class="select" id="op-provider">
                <option value="auto" ${state.settings.paymentProvider === 'auto' || !state.settings.paymentProvider ? 'selected' : ''}>Automatique selon le pays et la devise</option>
                <option value="stripe" ${state.settings.paymentProvider === 'stripe' ? 'selected' : ''}>Stripe (carte — Europe, Amérique du Nord)</option>
                <option value="mollie" ${state.settings.paymentProvider === 'mollie' ? 'selected' : ''}>Mollie (carte — Europe)</option>
                <option value="paystack" ${state.settings.paymentProvider === 'paystack' ? 'selected' : ''}>Paystack (carte & Mobile Money — Afrique)</option>
                <option value="demo" ${state.settings.paymentProvider === 'demo' ? 'selected' : ''}>Démonstration SIMULÉE (test uniquement — aucun encaissement réel)</option>
              </select>
              <span class="help" id="op-provider-hint">Le pays et la devise de la boutique déterminent le prestataire par défaut.</span>
            </div>
            <div class="field">
              <label>Pays du commerce (code ISO)</label>
              <input class="input" id="op-country" maxlength="2" placeholder="${esc(state.settings.ownerPhoneCountry || 'CI')}" value="${esc(state.settings.paymentCountry || '')}" />
              <span class="help">Ex : CI (Côte d’Ivoire), FR (France), NG (Nigéria). Vide = pays du numéro du propriétaire.</span>
            </div>
            <div class="field">
              <label>Durée de réservation du stock (minutes)</label>
              <input class="input" id="op-expire" inputmode="numeric" value="${Number(state.settings.paymentAutoExpireMinutes || 30)}" />
              <span class="help">Au-delà, la commande expire et le stock est libéré (5 à 1440 minutes).</span>
            </div>
            <div class="field">
              <label>URL publique de l’application (liens de retour)</label>
              <input class="input" id="op-base" placeholder="${esc(location.origin)}" value="${esc(state.settings.paymentPublicBaseUrl || '')}" />
              <span class="help">Laissez vide pour utiliser l’adresse actuelle. Obligatoire si l’application tourne derrière un tunnel.</span>
            </div>
          </div>
          <details style="margin-top:12px">
            <summary style="cursor:pointer;font-weight:600">Clés des prestataires (conservées sur votre serveur)</summary>
            <div class="form-grid" style="margin-top:10px">
              <div class="field"><label>Stripe — clé secrète</label>
                <input class="input" id="op-stripe-key" type="password" autocomplete="off" value="${esc(state.settings.stripeSecretKey ? '••••••••' : '')}" placeholder="sk_live_… ou sk_test_…" />
                <span class="help">Laissez tel quel pour conserver la clé enregistrée.</span></div>
              <div class="field"><label>Stripe — secret du webhook</label>
                <input class="input" id="op-stripe-wh" type="password" autocomplete="off" value="${esc(state.settings.stripeWebhookSecret ? '••••••••' : '')}" placeholder="whsec_…" />
                <span class="help">Webhook : ${esc(location.origin)}/api/payments/webhook/stripe</span></div>
              <div class="field"><label>Mollie — clé API</label>
                <input class="input" id="op-mollie-key" type="password" autocomplete="off" value="${esc(state.settings.mollieApiKey ? '••••••••' : '')}" placeholder="live_… ou test_…" />
                <span class="help">Webhook : ${esc(location.origin)}/api/payments/webhook/mollie</span></div>
              <div class="field"><label>Paystack — clé secrète</label>
                <input class="input" id="op-paystack-key" type="password" autocomplete="off" value="${esc(state.settings.paystackSecretKey ? '••••••••' : '')}" placeholder="sk_live_…" />
                <span class="help">Webhook : ${esc(location.origin)}/api/payments/webhook/paystack</span></div>
            </div>
          </details>
          <div class="row" style="gap:8px;margin-top:14px;flex-wrap:wrap">
            <button class="btn btn-primary" id="op-save">${icon('check')} Enregistrer les paiements en ligne</button>
            <button class="btn" id="op-test">${icon('search')} Vérifier le prestataire</button>
          </div>
          <div id="op-result" aria-live="polite" style="margin-top:8px"></div>
        </div>
      </div>

      <div class="card" id="push-card">
        <div class="card-head"><h3>${icon('bell')} Notifications push & résumé quotidien</h3></div>
        <div class="card-pad" id="push-settings">
          ${switchRow('pushEnabled', 'Notifications push sur cet appareil', 'Recevoir les alertes de GestiStock même quand l’application est fermée (navigateur compatible).')}
          <div class="form-grid" style="margin-top:12px">
            <div class="field"><label>Heure du résumé quotidien</label>
              <input class="input" type="time" id="daily-report-hour" value="${esc(typeof state.settings.dailyReportHour === 'number' ? `${String(state.settings.dailyReportHour).padStart(2, '0')}:00` : (state.settings.dailyReportHour || '20:00'))}" /></div>
            <div class="field"><label>Alerte de péremption des lots (jours avant)</label>
              <input class="input" id="expiry-alert-days" inputmode="numeric" value="${Number(state.settings.expiryAlertDays ?? 7)}" /></div>
          </div>
          <div class="row" style="gap:8px;margin-top:12px;flex-wrap:wrap">
            <button class="btn btn-primary" id="push-save">${icon('check')} Enregistrer</button>
            <button class="btn" id="push-enable">🔔 Activer les notifications sur cet appareil</button>
            <button class="btn btn-ghost" id="push-test">Tester</button>
          </div>
          <p class="help" id="push-help" style="margin-top:8px"></p>
        </div>
      </div>

      <div class="card" id="subscription-card">
        <div class="card-head"><h3>${icon('credit')} Abonnement</h3>
          <div class="spacer"></div>
          <span class="pill ${subscriptionPill.tone}" id="sub-pill">${subscriptionPill.label}</span>
        </div>
        <div class="card-pad">
          <p class="small soft" id="sub-summary">${esc(subscriptionPill.text)}</p>
          <div class="row" style="gap:8px;margin-top:12px;flex-wrap:wrap">
            <button class="btn btn-primary" id="sub-open">${icon('credit')} Gérer l’abonnement</button>
            <button class="btn btn-ghost" id="sub-refresh" type="button">${icon('refresh')} Actualiser l’état</button>
          </div>
          <div id="sub-card-result" class="small" aria-live="polite" style="margin-top:8px"></div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${icon('home')} Mes boutiques</h3><div class="spacer"></div>
          <button class="btn btn-primary btn-sm" id="add-store">${icon('plus')} Nouvelle boutique</button></div>
        <div class="table-wrap" id="stores-table"></div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${icon('users')} Équipe & accès</h3><div class="spacer"></div>
          <button class="btn btn-primary btn-sm" id="add-user">${icon('plus')} Ajouter un membre</button></div>
        <div class="card-pad" style="padding-bottom:0">
          <div class="insight info"><span class="ii">🔑</span><div>
            <strong>Comment donner accès à vos employés :</strong> créez un compte par personne (bouton ci-dessus), choisissez son rôle — <strong>Propriétaire</strong> (tout), <strong>Gérant</strong> (caisse + suivi de sa boutique), <strong>Caissier</strong> (caisse seulement) ou <strong>Magasinier</strong> (stock seulement) — puis générez son <strong>code d’accès</strong> et communiquez-le-lui : il se connecte avec son nom + ce code. Le code peut être régénéré à tout moment avec le bouton 🔑 ; l’ancien cesse alors de fonctionner.
          </div></div>
        </div>
        <div class="table-wrap" id="users-table"></div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${icon('shield')} Sauvegardes & données</h3></div>
        <div class="card-pad">
          <div class="insight info" style="margin-bottom:14px">
            <span class="ii">💾</span>
            <div>Toutes les données sont enregistrées sur votre serveur (journal de ventes, stock, clients). Faites une sauvegarde chaque semaine : c'est votre sécurité en cas de panne de téléphone.</div>
          </div>
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <button class="btn" id="make-backup">${icon('download')} Créer une sauvegarde</button>
            <button class="btn" id="export-json">${icon('file')} Exporter toutes les données</button>
            <button class="btn" id="show-backups">${icon('clock')} Voir les sauvegardes</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${icon('tag')} Catégories de produits</h3><div class="spacer"></div>
          <button class="btn btn-sm" id="add-cat">${icon('plus')} Catégorie</button></div>
        <div class="card-pad row" style="gap:8px" id="cats"></div>
      </div>
      ` : `
      <div class="card">
        <div class="card-head"><h3>${icon('shield')} Mon compte</h3></div>
        <div class="card-pad">
          <p class="soft ${simple ? '' : 'small'}" style="margin-bottom:12px">
            ${simple ? 'Vous pouvez vendre et voir les produits et les ventes. Pour changer un prix ou une quantité, demandez au propriétaire.'
    : `Vous êtes connecté(e) en tant que <strong>${esc(roleLabel(state.user.role))}</strong>. Seul le propriétaire peut modifier les paramètres de la boutique.`}
          </p>
          <button class="btn ${simple ? 'btn-primary btn-lg' : ''}" id="change-pin">${icon('shield')} ${simple ? 'Changer mon code' : 'Changer mon code PIN'}</button>
          ${simple ? `<button class="btn btn-lg" id="shop-messages" style="margin-left:8px">${icon('bell')} Messages</button>` : ''}
        </div>
      </div>`}

      <div class="card card-pad" style="text-align:center">
        <div class="brand" style="justify-content:center;padding:0 0 8px">
          <div class="brand-logo" style="width:32px;height:32px;font-size:16px">📦</div>
          <div class="brand-name" style="font-size:.95rem">GestiStock</div>
        </div>
        <p class="small muted">Gestion de stock & caisse avec notifications en direct · version ${esc(APP_VERSION)}</p>
        <p class="small muted" style="margin-top:4px">Fait pour les commerçants qui veulent garder l'œil sur tout.</p>
        ${!window.__GESTISTOCK_DEMO__ ? `<button class="btn btn-sm" id="check-updates" type="button" style="margin-top:10px">${icon('refresh')} Appliquer les mises à jour</button><p class="small muted" id="update-status" style="margin-top:6px">Version installée : ${esc(APP_VERSION)}</p><p class="small muted" style="margin-top:2px">Les nouvelles versions en ligne s’installent et s’appliquent automatiquement dans l’application, sans perdre vos données. Le rechargement attend simplement la fin de votre saisie ou de votre panier en cours.</p>` : ''}
      </div>
    </div>`;

  /* ---------------------- Actions ------------------------- */
  const updateStatusEl = root.querySelector('#update-status');
  async function refreshUpdateStatus() {
    if (!updateStatusEl) return;
    try {
      const data = await api.get('/api/version');
      if (typeof data?.version !== 'string' || !data.version) return;
      updateStatusEl.textContent = data.version === APP_VERSION
        ? `Version installée : ${APP_VERSION} — à jour`
        : `Version installée : ${APP_VERSION} · nouvelle version en ligne : ${data.version} (application automatique en cours)`;
    } catch { /* version installée déjà affichée */ }
  }
  refreshUpdateStatus();
  root.querySelector('#check-updates')?.addEventListener('click', async (event) => {
    const button = event.currentTarget; button.disabled = true;
    try {
      const result = await checkForAppUpdate();
      const messages = { available: 'Mise à jour détectée : elle va s’appliquer automatiquement — l’application se rechargera dès que votre saisie en cours sera terminée.', checked: 'Application à jour : aucune nouvelle version en ligne pour le moment.', offline: 'Aucune connexion : la mise à jour s’appliquera automatiquement au retour du réseau.', unavailable: 'Vérification impossible pour le moment. Réessayez plus tard.', unsupported: 'Les mises à jour automatiques ne sont pas disponibles dans ce navigateur.' };
      toast(messages[result] || messages.unavailable, { type: ['offline', 'unavailable'].includes(result) ? 'warning' : 'info', duration: 6500 });
      refreshUpdateStatus();
    } finally { button.disabled = false; }
  });
  root.querySelector('#switch-user').addEventListener('click', async () => {
    if (['caissier', 'gerant', 'magasinier'].includes(state.user.role)) {
      setToken('');
      state.user = null;
      location.reload();
      return;
    }
    try { await api.post('/api/auth/logout'); } catch { /* ignore */ }
    setToken('');
    state.user = null;
    /* La page peut intercepter la déconnexion (démo publique) */
    const ev = new CustomEvent('gestistock:logout', { cancelable: true });
    if (!window.dispatchEvent(ev)) return;
    location.reload();
  });

  if (!isOwner) {
    root.querySelector('#change-pin')?.addEventListener('click', () => openPinChange(state.user));
    root.querySelector('#shop-messages')?.addEventListener('click', () => ctx.navigate('notifications'));
    return;
  }

  root.querySelector('#shop-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target).entries());
    fd.taxRate = Number(fd.taxRate) || 0;
    try {
      const previous = activity;
      const response = await api.put('/api/settings', fd);
      state.settings = { ...state.settings, ...response };
      window.__gsCurrency = state.settings.currency;
      const stores = await api.get('/api/stores').catch(() => null);
      if (stores) state.stores = stores.stores.map((store) => ({ id: store.id, name: store.name, address: store.address, activity: store.activity }));
      toast(previous !== activityOf(state.settings, state.stores, state.store)
        ? `Interface ${ACTIVITIES[activityOf(state.settings, state.stores, state.store)].label} activée` : 'Informations du commerce enregistrées', { type: 'success' });
      if (typeof ctx.refreshActivity === 'function') ctx.refreshActivity({ reset: previous !== activityOf(state.settings, state.stores, state.store) });
      else ctx.setSub('Boutique, équipe et alertes');
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });

  root.querySelector('#save-notifs').addEventListener('click', async () => {
    const box = root.querySelector('#notif-settings');
    const payload = {};
    box.querySelectorAll('input[type=checkbox]').forEach((i) => { payload[i.dataset.key] = i.checked; });
    payload.largeSaleThreshold = Number(box.querySelector('[name=largeSaleThreshold]').value.replace(/[^0-9]/g, '')) || 0;
    payload.defaultAlertThreshold = Number(box.querySelector('[name=defaultAlertThreshold]').value) || 5;
    payload.whatsappNumber = box.querySelector('[name=whatsappNumber]').value;
    try {
      state.settings = await api.put('/api/settings', payload);
      toast('Préférences d’alertes enregistrées', { type: 'success' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });

  root.querySelector('#save-pos').addEventListener('click', async () => {
    const box = root.querySelector('#pos-settings');
    const payload = {};
    box.querySelectorAll('input[type=checkbox]').forEach((i) => { payload[i.dataset.key] = i.checked; });
    payload.maxDiscountPercent = Number(box.querySelector('#max-discount').value) || 0;
    try {
      state.settings = await api.put('/api/settings', payload);
      toast('Règles de caisse enregistrées', { type: 'success' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });

  /* ------------------------- Intelligence ----------------------- */
  const aiResult = root.querySelector('#ai-result');
  root.querySelector('#ai-save')?.addEventListener('click', async () => {
    try {
      const saved = await api.put('/api/ai/settings', {
        aiEnabled: true,
        aiProvider: root.querySelector('#ai-provider').value,
        aiApiKey: root.querySelector('#ai-key').value.trim(),
        aiCoverageDays: Number(root.querySelector('#ai-coverage').value || 14),
        aiSafetyDays: Number(root.querySelector('#ai-safety').value || 3),
        aiBriefingHour: root.querySelector('#ai-hour').value || '07:00',
        aiBriefingEnabled: root.querySelector('#ai-auto-brief')?.checked !== false,
      });
      state.settings = { ...state.settings, ...(saved.settings || saved) };
      aiResult.innerHTML = '<span style="color:var(--brand-600);font-weight:600">✅ Réglages IA enregistrés.</span>';
      toast('Intelligence configurée', { type: 'success' });
    } catch (err) {
      aiResult.innerHTML = `<span style="color:var(--red-500)">${esc(err.message)}</span>`;
    }
  });
  root.querySelector('#ai-test')?.addEventListener('click', async () => {
    aiResult.textContent = 'Analyse en cours…';
    try {
      const r = await api.post('/api/ai/test');
      aiResult.innerHTML = `<span style="color:var(--brand-600);font-weight:600">✅ ${esc(r.message)}</span>`;
    } catch (err) {
      aiResult.innerHTML = `<span style="color:var(--red-500)">${esc(err.message)}</span>`;
    }
  });

  /* ------------------- API WhatsApp Business -------------------- */
  const waResult = root.querySelector('#wa-result');
  const showWaResult = (ok, html) => {
    if (!waResult) return;
    waResult.innerHTML = `<div class="insight ${ok ? 'success' : 'danger'}" style="margin-top:4px">
      <span class="ii">${ok ? '✅' : '⛔'}</span><div>${html}</div></div>`;
  };
  const openExternal = (url) => {
    const w = window.open(url, '_blank');
    if (!w) toast('Autorisez les fenêtres surgissantes pour WhatsApp', { type: 'warning' });
  };

  root.querySelector('#wa-save').addEventListener('click', async () => {
    const payload = {
      waProvider: root.querySelector('#wa-provider').value,
      waPhoneNumberId: root.querySelector('#wa-phone-id').value.trim(),
      waToken: root.querySelector('#wa-token').value.trim(),
      waVerifyToken: root.querySelector('#wa-verify').value.trim(),
      waAppSecret: root.querySelector('#wa-secret').value.trim(),
      waApiVersion: root.querySelector('#wa-version').value.trim() || 'v20.0',
      waTemplateName: root.querySelector('#wa-template').value.trim(),
      waTemplateLang: root.querySelector('#wa-lang').value.trim() || 'fr',
    };
    const box = root.querySelector('#wa-save').closest('div[style*="background"]');
    box?.querySelectorAll('input[type=checkbox]').forEach((i) => { payload[i.dataset.key] = i.checked; });
    payload.smsProvider = root.querySelector('#wa-provider').value === 'cloud' ? 'cloud' : state.settings.smsProvider;
    try {
      state.settings = await api.put('/api/settings', payload);
      const pill = root.querySelector('#wa-status-pill');
      if (pill) {
        const on = state.settings.waProvider === 'cloud';
        pill.className = `pill ${on ? 'pill-success' : ''}`;
        pill.textContent = on ? 'activée' : 'non branchée';
      }
      showWaResult(true, 'Configuration WhatsApp enregistrée.'
        + (state.settings.waProvider === 'cloud'
          ? ' Les alertes partiront automatiquement.'
          : ' Mode lien wa.me : envoi manuel.'));
      toast('API WhatsApp enregistrée', { type: 'success' });
    } catch (err) { showWaResult(false, esc(err.message)); }
  });

  root.querySelector('#wa-test').addEventListener('click', async () => {
    showWaResult(true, 'Test de connexion en cours…');
    try {
      const r = await api.post('/api/whatsapp/test');
      showWaResult(true, `Connexion réussie.<br/>
        Numéro : <strong>${esc(r.displayPhoneNumber || '—')}</strong><br/>
        Nom vérifié : <strong>${esc(r.verifiedName || '—')}</strong><br/>
        Qualité : <strong>${esc(r.quality || '—')}</strong>`);
    } catch (err) { showWaResult(false, esc(err.message)); }
  });

  root.querySelector('#wa-send-test').addEventListener('click', async () => {
    showWaResult(true, 'Envoi du message de test…');
    try {
      const r = await api.post('/api/whatsapp/test-message');
      showWaResult(true, `Message envoyé à <strong>${esc(state.settings.ownerPhone || '')}</strong>.
        ${r.entry?.providerMessageId ? `<br/><span class="mono">id : ${esc(r.entry.providerMessageId)}</span>` : ''}`);
      toast('Message test envoyé sur WhatsApp', { type: 'success' });
    } catch (err) { showWaResult(false, esc(err.message)); }
  });

  root.querySelector('#wa-deliver').addEventListener('click', async () => {
    try {
      const r = await api.post('/api/alerts/deliver');
      showWaResult(r.failed === 0, `${r.sent} alerte(s) envoyée(s)${r.failed ? `, ${r.failed} échec(s)` : ''}.
        ${r.errors?.length ? `<br/><span class="small">${esc(r.errors[0])}</span>` : ''}`);
      toast(`${r.sent} alerte(s) envoyée(s)`, { type: r.failed ? 'warning' : 'success' });
    } catch (err) { showWaResult(false, esc(err.message)); }
  });

  root.querySelector('#copy-webhook').addEventListener('click', async () => {
    const value = root.querySelector('#wa-webhook-url').value;
    try {
      await navigator.clipboard.writeText(value);
      toast('URL du webhook copiée', { type: 'success' });
    } catch {
      root.querySelector('#wa-webhook-url').select();
      toast('Sélectionnez puis copiez l’URL', { type: 'info' });
    }
  });

  /* ------------------- Alertes WhatsApp / SMS ------------------ */
  root.querySelector('#save-alerts').addEventListener('click', async () => {
    const phoneRaw = root.querySelector('#a-phone').value.replace(/[^0-9]/g, '');
    if (!phoneRaw) {
      root.querySelector('#a-phone').focus();
      return toast('Renseignez le numéro du propriétaire', { type: 'warning' });
    }
    const payload = {
      ownerPhone: phoneRaw,
      ownerPhoneCountry: root.querySelector('#a-country').value,
      alertsChannel: root.querySelector('#a-channel').value,
      smsProvider: root.querySelector('#a-provider').value,
      alertMinAmount: Number(root.querySelector('#a-min').value.replace(/[^0-9]/g, '')) || 0,
      twilioSid: root.querySelector('#a-sid').value.trim(),
      twilioToken: root.querySelector('#a-token').value.trim(),
      twilioFrom: root.querySelector('#a-from').value.trim(),
      smsWebhookUrl: root.querySelector('#a-webhook').value.trim(),
      alertQuietStart: Number(root.querySelector('#a-quiet-start').value) || 0,
      alertQuietEnd: Number(root.querySelector('#a-quiet-end').value) || 0,
    };
    try {
      state.settings = await api.put('/api/settings', payload);
      const badge = root.querySelector('#phone-status');
      if (badge) {
        badge.className = 'pill pill-success';
        badge.textContent = `📱 ${state.settings.ownerPhone}`;
      }
      toast('Numéro et canal d’alerte enregistrés', { type: 'success' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });

  root.querySelector('#test-alert').addEventListener('click', async () => {
    /* Cloud API branchée : on envoie réellement */
    if (state.settings.waProvider === 'cloud') {
      try {
        const r = await api.post('/api/whatsapp/test-message');
        toast('Message de test envoyé sur WhatsApp', { type: 'success' });
        return r;
      } catch (err) {
        toast(`Envoi impossible : ${err.message}`, { type: 'danger' });
        return null;
      }
    }
    try {
      const res = await api.post('/api/alerts/test');
      openAlertActions(res, 'Test d’alerte');
      toast('Alerte de test préparée — choisissez WhatsApp ou SMS', { type: 'success' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });

  root.querySelector('#open-outbox').addEventListener('click', openOutbox);

  function openAlertActions(res, title) {
    const entry = res.entry || {};
    const wa = res.whatsapp || (entry.whatsapp);
    const sms = res.sms;
    const m2 = openModal({
      title,
      narrow: true,
      body: `
        <div class="insight info" style="margin-bottom:12px">
          <span class="ii">📱</span>
          <div>Destinataire : <strong>${esc(displayPhone(res.phone || entry.to || ''))}</strong><br/>
          Statut : <strong>${esc(entry.status || 'ready')}</strong></div>
        </div>
        <div class="receipt" style="white-space:pre-wrap;font-size:.78rem">${esc(entry.message || '')}</div>`,
      footer: `${wa ? `<a class="btn btn-primary" href="${esc(wa)}" target="_blank" rel="noopener">💬 Ouvrir WhatsApp</a>` : ''}
        ${sms ? `<a class="btn" href="${esc(sms)}">✉️ SMS</a>` : ''}
        <button class="btn" data-close>Fermer</button>`,
    });
    return m2;
  }

  async function openOutbox() {
    const m2 = openModal({
      title: 'Journal des alertes envoyées', wide: true,
      body: `<div class="empty"><div class="spinner" style="margin:0 auto"></div></div>`,
    });
    try {
      const data = await api.get('/api/alerts/status');
      m2.body.innerHTML = `
        <div class="row" style="gap:8px;margin-bottom:12px;flex-wrap:wrap">
          <span class="pill pill-success">${data.counts.sent} envoyée(s)</span>
          <span class="pill pill-info">${data.counts.ready} à envoyer</span>
          <span class="pill pill-danger">${data.counts.failed} échec(s)</span>
          <span class="pill">${esc(data.ownerPhoneDisplay || 'aucun numéro')}</span>
          <div style="flex:1"></div>
          ${state.settings.waProvider === 'cloud'
    ? '<button class="btn btn-sm btn-primary" id="outbox-send-all">📤 Tout envoyer</button>' : ''}
        </div>
        ${data.outbox.length ? `<div class="table-wrap" style="max-height:52vh;overflow-y:auto"><table>
          <thead><tr><th>Date</th><th>Type</th><th>Message</th><th>Statut</th><th></th></tr></thead>
          <tbody>${data.outbox.map((o) => `<tr>
            <td class="small muted" style="white-space:nowrap">${fmtDate(o.createdAt)}</td>
            <td><span class="pill">${esc(o.type)}</span></td>
            <td class="small soft" style="max-width:280px;white-space:pre-wrap">${esc((o.message || '').slice(0, 160))}</td>
            <td>${o.status === 'sent' ? '<span class="pill pill-success">envoyé</span>'
    : o.status === 'failed' ? `<span class="pill pill-danger">échec</span><div class="muted" style="font-size:.66rem;max-width:130px">${esc(o.lastError || '')}</div>`
      : '<span class="pill pill-info">prêt</span>'}</td>
            <td style="text-align:right">${o.status !== 'pending' ? `<button class="btn btn-sm" data-resend="${esc(o.id)}">Renvoyer</button>` : ''}</td>
          </tr>`).join('')}</tbody></table></div>`
    : emptyState('📭', 'Aucune alerte pour le moment', 'Les messages préparés apparaîtront ici.')}`;
      m2.body.querySelector('#outbox-send-all')?.addEventListener('click', async () => {
        try {
          const r = await api.post('/api/alerts/deliver');
          toast(`${r.sent} alerte(s) envoyée(s)${r.failed ? ` · ${r.failed} échec(s)` : ''}`,
            { type: r.failed ? 'warning' : 'success' });
          m2.close();
          openOutbox();
        } catch (err) { toast(err.message, { type: 'danger' }); }
      });
      m2.body.querySelectorAll('[data-resend]').forEach((b) => b.addEventListener('click', async () => {
        try {
          await api.post(`/api/alerts/${b.dataset.resend}/resend`);
          toast('Alerte renvoyée', { type: 'success' });
          m2.close();
          openOutbox();
        } catch (err) { toast(err.message, { type: 'danger' }); }
      }));
    } catch (err) {
      m2.body.innerHTML = `<div class="insight danger">${esc(err.message)}</div>`;
    }
  }

  /* ------------------- Impression thermique -------------------- */
  root.querySelector('#save-thermal').addEventListener('click', async () => {
    const payload = {};
    const card = root.querySelector('#save-thermal').closest('.card');
    card.querySelectorAll('input[type=checkbox]').forEach((i) => { payload[i.dataset.key] = i.checked; });
    payload.thermalWidth = root.querySelector('#thermal-width').value;
    payload.thermalCopies = Number(root.querySelector('#thermal-copies').value) || 1;
    try {
      state.settings = await api.put('/api/settings', payload);
      toast('Réglages d’impression enregistrés', { type: 'success' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });

  /* ------------------- Paiements en ligne ---------------------- */
  const opResult = root.querySelector('#op-result');
  const showOp = (ok, html) => {
    if (!opResult) return;
    opResult.innerHTML = `<div class="insight ${ok ? 'success' : 'warning'}" style="margin-top:4px"><span class="ii">${ok ? '✅' : '⚠️'}</span><div>${html}</div></div>`;
  };
  root.querySelector('#op-save').addEventListener('click', async () => {
    const secretOrKeep = (selector) => {
      const input = root.querySelector(selector);
      const v = input.value.trim();
      if (!v || /^•+$/.test(v)) return undefined;
      return v;
    };
    const payload = {
      onlinePaymentsEnabled: root.querySelector('#online-payments-card input[data-key="onlinePaymentsEnabled"]')?.checked ?? false,
      paymentReserveStock: root.querySelector('#online-payments-card input[data-key="paymentReserveStock"]')?.checked ?? true,
      demoPaymentsEnabled: root.querySelector('#online-payments-card input[data-key="demoPaymentsEnabled"]')?.checked ?? false,
      paymentProvider: root.querySelector('#op-provider').value,
      paymentCountry: root.querySelector('#op-country').value.trim().toUpperCase(),
      paymentAutoExpireMinutes: Number(root.querySelector('#op-expire').value) || 30,
      paymentPublicBaseUrl: root.querySelector('#op-base').value.trim(),
    };
    const sk = secretOrKeep('#op-stripe-key'); if (sk !== undefined) payload.stripeSecretKey = sk;
    const wh = secretOrKeep('#op-stripe-wh'); if (wh !== undefined) payload.stripeWebhookSecret = wh;
    const mk = secretOrKeep('#op-mollie-key'); if (mk !== undefined) payload.mollieApiKey = mk;
    const pk = secretOrKeep('#op-paystack-key'); if (pk !== undefined) payload.paystackSecretKey = pk;
    try {
      state.settings = await api.put('/api/settings', payload);
      const pill = root.querySelector('#op-status-pill');
      pill.className = `pill ${state.settings.onlinePaymentsEnabled ? 'pill-success' : ''}`;
      pill.textContent = state.settings.onlinePaymentsEnabled ? 'activés' : 'désactivés';
      let prov = null;
      try { prov = await api.get('/api/payments/providers'); } catch { /* ignore */ }
      const label = prov?.label || state.settings.paymentProvider;
      showOp(prov?.ready !== false, `Réglages enregistrés. Prestataire actif : <strong>${esc(label)}</strong>${prov && !prov.ready ? ` — clés manquantes (${esc((prov.missing || []).join(', '))}).` : '.'}`);
      toast('Paiements en ligne enregistrés', { type: 'success' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });
  root.querySelector('#op-test').addEventListener('click', async () => {
    try {
      const prov = await api.get('/api/payments/providers');
      const labels = { stripe: 'Stripe', mollie: 'Mollie', paystack: 'Paystack', demo: 'Démonstration (simulé)' };
      const lines = (prov.patterns || []).map((p) => `• ${esc(p.zone)} : <strong>${esc(p.provider)}</strong> (${esc(p.methods)})`).join('<br/>');
      if (prov.ready) showOp(true, `Prestataire ${esc(prov.label)} prêt${prov.enabled ? '' : ' — activez les paiements en ligne pour l’utiliser'}.`);
      else showOp(false, `Le prestataire <strong>${esc(labels[prov.provider] || prov.provider)}</strong> attend ses clés : ${esc((prov.missing || []).join(', '))}.<br/>${lines}`);
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });

  /* ------------------- Push PWA & résumé quotidien -------------- */
  const pushHelp = root.querySelector('#push-help');
  async function refreshPushState() {
    if (!pushHelp) return;
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      pushHelp.textContent = 'Ce navigateur ne gère pas les notifications push (elles restent disponibles dans l’application).';
      root.querySelector('#push-enable').disabled = true;
      return;
    }
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager?.getSubscription();
      pushHelp.textContent = sub ? '✅ Cet appareil reçoit les notifications push.' : 'Cet appareil n’est pas encore abonné aux notifications push.';
    } catch { pushHelp.textContent = ''; }
  }
  refreshPushState();
  root.querySelector('#push-save').addEventListener('click', async () => {
    const payload = {
      pushEnabled: root.querySelector('#push-settings input[data-key="pushEnabled"]')?.checked ?? true,
      dailyReportHour: root.querySelector('#daily-report-hour').value || '20:00',
      expiryAlertDays: Number(root.querySelector('#expiry-alert-days').value) || 7,
    };
    try {
      state.settings = await api.put('/api/settings', payload);
      toast('Notifications push et résumé quotidien enregistrés', { type: 'success' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });
  root.querySelector('#push-enable').addEventListener('click', async () => {
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) return toast('Notifications push non prises en charge par ce navigateur', { type: 'warning' });
      const { subscribePush } = await import('../push.js');
      const ok = await subscribePush((msg) => toast(msg, { type: 'success' }));
      if (ok) { toast('Notifications push activées sur cet appareil', { type: 'success' }); refreshPushState(); }
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });
  root.querySelector('#push-test').addEventListener('click', async () => {
    try {
      const res = await api.post('/api/push/test', {});
      toast(res.devices ? `Test envoyé à ${res.devices} appareil(s) abonné(s)` : 'Aucun appareil abonné aux notifications push pour le moment', { type: res.devices ? 'success' : 'info' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });

  root.querySelector('#demo-ticket').addEventListener('click', async () => {
    try {
      const sales = await api.get('/api/sales?limit=1');
      if (!sales.length) return toast('Encaissez d’abord une vente pour voir un ticket', { type: 'info' });
      const width = state.settings.thermalWidth || '58';
      window.open(`/api/print/thermal/${sales[0].id}?width=${width}&token=${state.token}`, '_blank');
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });

  /* ------------------------ Boutiques ------------------------- */
  async function loadStores() {
    const box = root.querySelector('#stores-table');
    if (!box) return;
    try {
      const { stores, current } = await api.get('/api/stores');
      state.stores = stores.map((st) => ({ id: st.id, name: st.name, address: st.address, activity: st.activity }));
      box.innerHTML = `
        <table>
          <thead><tr><th>Boutique</th><th class="hide-mobile">Responsable</th>
            <th class="num">Produits</th><th class="num">Ventes</th><th>Statut</th><th></th></tr></thead>
          <tbody>${stores.map((st) => `<tr>
            <td>
              <div class="strong small">${esc(st.name)} ${st.id === current ? '<span class="pill pill-success">active</span>' : ''}</div>
              <div class="muted" style="font-size:.71rem">${esc(st.address || '')}${st.activity ? ` · ${ACTIVITIES[st.activity]?.icon || ''} ${esc(ACTIVITIES[st.activity]?.label || '')}` : ''}</div>
            </td>
            <td class="small hide-mobile">${esc(st.manager || '—')}</td>
            <td class="num small">${num(st.products || 0)}</td>
            <td class="num small">${num(st.sales || 0)}</td>
            <td>${st.active !== false ? '<span class="pill pill-success">ouverte</span>' : '<span class="pill pill-danger">fermée</span>'}</td>
            <td style="text-align:right;white-space:nowrap">
              <button class="btn btn-sm" data-switch="${esc(st.id)}">Ouvrir</button>
              <button class="btn btn-ghost btn-sm" data-edit-store="${esc(st.id)}">${icon('edit')}</button>
            </td>
          </tr>`).join('')}</tbody>
        </table>`;
      box.querySelectorAll('[data-switch]').forEach((b) => b.addEventListener('click', async () => {
        try {
          const { switchStore } = await import('../api.js');
          await switchStore(b.dataset.switch);
          const { renderShell } = await import('../app.js');
          document.getElementById('app').innerHTML = '<div class="center"><div class="spinner"></div></div>';
          renderShell({ reset: true });
          toast('Boutique changée', { type: 'info' });
        } catch (err) { toast(err.message, { type: 'danger' }); }
      }));
      box.querySelectorAll('[data-edit-store]').forEach((b) => b.addEventListener('click', () => {
        openStoreForm(stores.find((st) => st.id === b.dataset.editStore));
      }));
    } catch (err) {
      box.innerHTML = `<div class="insight danger" style="margin:14px">${esc(err.message)}</div>`;
    }
  }

  function openStoreForm(store = null) {
    const isEdit = !!store;
    const m2 = openModal({
      title: isEdit ? `Modifier ${store.name}` : 'Nouvelle boutique',
      narrow: true,
      body: `
        <div class="field"><label>Nom de la boutique *</label>
          <input class="input" id="st-name" value="${esc(store?.name || '')}" placeholder="Ex : Boutique Yopougon" /></div>
        <div class="field"><label>Activité</label>
          <select class="select" id="st-activity">${ACTIVITY_IDS.map((id) => `<option value="${id}" ${(store?.activity || state.settings.defaultActivity || state.settings.activity || DEFAULT_ACTIVITY) === id ? 'selected' : ''}>${ACTIVITIES[id].icon} ${esc(ACTIVITIES[id].label)}</option>`).join('')}</select></div>
        <div class="field"><label>Adresse</label>
          <input class="input" id="st-address" value="${esc(store?.address || '')}" /></div>
        <div class="field"><label>Téléphone</label>
          <input class="input" id="st-phone" value="${esc(store?.phone || '')}" /></div>
        <div class="field"><label>Responsable</label>
          <input class="input" id="st-manager" value="${esc(store?.manager || '')}" placeholder="Qui gère cette boutique ?" /></div>
        ${isEdit ? `<div class="field"><label>Statut</label>
          <select class="select" id="st-active">
            <option value="1" ${store.active !== false ? 'selected' : ''}>Ouverte</option>
            <option value="0" ${store.active === false ? 'selected' : ''}>Fermée</option>
          </select></div>` : ''}`,
      footer: `<button class="btn" data-close>Annuler</button>
        <button class="btn btn-primary" id="st-save">${isEdit ? 'Enregistrer' : 'Créer la boutique'}</button>`,
    });
    m2.overlay.querySelector('#st-save').addEventListener('click', async () => {
      const payload = {
        name: m2.overlay.querySelector('#st-name').value.trim(),
        address: m2.overlay.querySelector('#st-address').value.trim(),
        phone: m2.overlay.querySelector('#st-phone').value.trim(),
        manager: m2.overlay.querySelector('#st-manager').value.trim(),
        activity: m2.overlay.querySelector('#st-activity').value,
      };
      if (isEdit) payload.active = m2.overlay.querySelector('#st-active').value === '1';
      if (!payload.name) return m2.setError('Le nom est obligatoire');
      try {
        const previous = store?.activity;
        if (isEdit) await api.put(`/api/stores/${store.id}`, payload);
        else await api.post('/api/stores', payload);
        m2.close();
        await loadStores();
        if (isEdit && store.id === state.store) {
          await loadSettings();
          if (typeof ctx.refreshActivity === 'function') ctx.refreshActivity({ reset: previous !== payload.activity });
        }
        toast(isEdit ? 'Boutique modifiée' : 'Boutique créée', { type: 'success' });
      } catch (err) { m2.setError(err.message); }
    });
  }

  root.querySelector('#sub-open')?.addEventListener('click', () => ctx.navigate('subscription'));
  const refreshSubCard = async (announce = false) => {
    const result = root.querySelector('#sub-card-result');
    try {
      const sub = await api.get('/api/subscription');
      state.subscription = sub;
      if (sub.settings) {
        state.settings = {
          ...state.settings,
          subscriptionEnabled: sub.settings.subscriptionEnabled,
          subscriptionGraceDays: sub.settings.subscriptionGraceDays,
          subscriptionReminderDays: sub.settings.subscriptionReminderDays,
          subscriptionMonthlyPrice: sub.settings.subscriptionMonthlyPrice,
          subscriptionAnnualPrice: sub.settings.subscriptionAnnualPrice,
        };
      }
      const pill = describeSubscription(sub);
      const pillEl = root.querySelector('#sub-pill');
      if (pillEl) { pillEl.className = `pill ${pill.tone}`; pillEl.textContent = pill.label; }
      const summary = root.querySelector('#sub-summary');
      if (summary) summary.textContent = pill.text;
      if (result) result.textContent = announce ? 'État de l’abonnement actualisé.' : '';
    } catch (err) {
      if (result) result.textContent = err.message;
    }
  };
  root.querySelector('#sub-refresh')?.addEventListener('click', () => refreshSubCard(true));
  refreshSubCard();

  root.querySelector('#add-store').addEventListener('click', () => openStoreForm());

  root.querySelector('#add-user').addEventListener('click', () => openUserForm());
  root.querySelector('#add-cat').addEventListener('click', async () => {
    const m = openModal({
      title: 'Nouvelle catégorie', narrow: true,
      body: `<div class="field"><label>Nom</label><input class="input" id="nc-name" placeholder="Ex : Électronique" /></div>
        <div class="field"><label>Couleur</label><input class="input" type="color" id="nc-color" value="#0d9488" style="height:44px;padding:4px" /></div>`,
      footer: `<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="nc-save">Créer</button>`,
    });
    m.overlay.querySelector('#nc-save').addEventListener('click', async () => {
      const name = m.overlay.querySelector('#nc-name').value.trim();
      if (!name) return m.setError('Nom requis');
      try {
        await api.post('/api/categories', { name, color: m.overlay.querySelector('#nc-color').value });
        m.close();
        state.categories = await api.get('/api/categories');
        renderCats();
        toast('Catégorie créée', { type: 'success' });
      } catch (err) { m.setError(err.message); }
    });
  });

  root.querySelector('#make-backup').addEventListener('click', async () => {
    try {
      const res = await api.post('/api/backups');
      toast(`Sauvegarde créée : ${res.file}`, { type: 'success' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });

  root.querySelector('#export-json').addEventListener('click', async () => {
    try {
      const data = await api.get('/api/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `gestistock-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast('Données exportées', { type: 'success' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });

  root.querySelector('#show-backups').addEventListener('click', async () => {
    const m = openModal({
      title: 'Sauvegardes', wide: true,
      body: `<div class="empty"><div class="spinner" style="margin:0 auto"></div></div>`,
    });
    try {
      const { backups, dataDir } = await api.get('/api/backups');
      m.body.innerHTML = `
        <div class="insight info" style="margin-bottom:12px"><span class="ii">📍</span>
          <div>Dossier des données : <code class="mono">${esc(dataDir)}</code></div></div>
        ${backups.length ? `<div class="table-wrap"><table>
          <thead><tr><th>Fichier</th><th>Date</th><th class="num">Taille</th><th></th></tr></thead>
          <tbody>${backups.map((b) => `<tr>
            <td class="small mono">${esc(b.file)}</td>
            <td class="small muted">${fmtDate(b.date)}</td>
            <td class="num small">${(b.size / 1024).toFixed(0)} Ko</td>
            <td style="text-align:right"><button class="btn btn-sm" data-restore="${esc(b.file)}">Restaurer</button></td>
          </tr>`).join('')}</tbody></table></div>`
    : emptyState('💾', 'Aucune sauvegarde', 'Cliquez sur « Créer une sauvegarde ».')}`;
      m.body.querySelectorAll('[data-restore]').forEach((b) => b.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Restaurer cette sauvegarde ?',
          message: 'Les données actuelles seront remplacées par celles de la sauvegarde.',
          confirmLabel: 'Restaurer', danger: true,
        });
        if (!ok) return;
        try {
          await api.post('/api/backups/restore', { file: b.dataset.restore });
          toast('Sauvegarde restaurée, rechargement…', { type: 'success' });
          setTimeout(() => location.reload(), 900);
        } catch (err) { toast(err.message, { type: 'danger' }); }
      }));
    } catch (err) {
      m.body.innerHTML = `<div class="insight danger">${esc(err.message)}</div>`;
    }
  });

  /* ---------------------- Équipe -------------------------- */
  async function loadUsers() {
    const box = root.querySelector('#users-table');
    if (!box) return;
    try {
      const users = await api.get('/api/users');
      box.innerHTML = `
        <table>
          <thead><tr><th>Membre</th><th>Rôle</th><th class="hide-mobile">Dernière connexion</th>
            <th class="num hide-mobile">Ventes</th><th>Statut</th><th></th></tr></thead>
          <tbody>
            ${users.map((u) => `<tr>
              <td><div class="row" style="gap:9px">
                <div class="avatar" style="width:30px;height:30px;flex-basis:30px;font-size:.72rem">${esc(initials(u.name))}</div>
                <div><div class="strong small">${esc(u.name)}</div>
                ${u.phone ? `<div class="muted" style="font-size:.71rem">${esc(u.phone)}</div>` : ''}</div>
              </div></td>
              <td><span class="pill ${u.role === 'owner' ? 'pill-success' : ''}">${esc(roleLabel(u.role))}</span>
                ${u.storeNames?.length ? `<div class="muted" style="font-size:.66rem;margin-top:2px">${esc(u.storeNames.join(' · '))}</div>` : ''}</td>
              <td class="small muted hide-mobile">${u.lastLoginAt ? timeAgo(u.lastLoginAt) : 'jamais'}</td>
              <td class="num small hide-mobile">${num(u.sales)}</td>
              <td>${u.active !== false ? '<span class="pill pill-success">actif</span>' : '<span class="pill pill-danger">désactivé</span>'}</td>
              <td style="text-align:right;white-space:nowrap">
                ${u.id !== state.user.id ? `<button class="btn btn-ghost btn-sm" data-ucode="${esc(u.id)}" title="Générer un nouveau code d’accès">🔑</button>` : ''}
                <button class="btn btn-ghost btn-sm" data-uedit="${esc(u.id)}" title="Modifier">${icon('edit')}</button>
                ${u.id !== state.user.id ? `<button class="btn btn-ghost btn-sm" data-udel="${esc(u.id)}" title="Supprimer">${icon('trash')}</button>` : ''}
              </td>
            </tr>`).join('')}
          </tbody>
        </table>`;
      box.querySelectorAll('[data-uedit]').forEach((b) => b.addEventListener('click', () => {
        openUserForm(users.find((u) => u.id === b.dataset.uedit));
      }));
      box.querySelectorAll('[data-ucode]').forEach((b) => b.addEventListener('click', async () => {
        const u = users.find((x) => x.id === b.dataset.ucode);
        if (!u) return;
        const ok = await confirmDialog({
          title: `Nouveau code pour ${u.name} ?`,
          message: `Un nouveau code d’accès (${roleLabel(u.role)}) va être généré. L’ancien code cessera de fonctionner immédiatement, et ${esc(u.name)} devra se reconnecter avec le nouveau. Pensez à le lui communiquer.`,
          confirmLabel: 'Générer le code', danger: true,
        });
        if (!ok) return;
        try {
          const res = await api.post(`/api/users/${u.id}/access-code`, {});
          openAccessCodeModal({ name: u.name, role: u.role, phone: u.phone, code: res.code });
        } catch (err) { toast(err.message, { type: 'danger' }); }
      }));
      box.querySelectorAll('[data-udel]').forEach((b) => b.addEventListener('click', async () => {
        const u = users.find((x) => x.id === b.dataset.udel);
        const ok = await confirmDialog({
          title: `Supprimer ${u.name} ?`,
          message: 'Ce compte ne pourra plus se connecter. Les ventes déjà réalisées restent dans l’historique.',
          confirmLabel: 'Supprimer', danger: true,
        });
        if (!ok) return;
        try {
          await api.del(`/api/users/${u.id}`);
          loadUsers();
          toast('Compte supprimé', { type: 'info' });
        } catch (err) { toast(err.message, { type: 'danger' }); }
      }));
    } catch (err) {
      box.innerHTML = `<div class="insight danger" style="margin:14px">${esc(err.message)}</div>`;
    }
  }

  function openUserForm(user = null) {
    const isEdit = !!user;
    const m = openModal({
      title: isEdit ? `Modifier ${user.name}` : 'Ajouter un membre',
      narrow: true,
      body: `
        <div class="field"><label>Nom *</label>
          <input class="input" id="uf-name" value="${esc(user?.name || '')}" placeholder="Ex : Koffi" /></div>
        <div class="field"><label>Téléphone</label>
          <input class="input" id="uf-phone" value="${esc(user?.phone || '')}" placeholder="+225 …" /></div>
        <div class="field"><label>Rôle</label>
          <select class="select" id="uf-role">
            <option value="caissier" ${user?.role === 'caissier' ? 'selected' : ''}>Caissier — encaisse les ventes</option>
            <option value="gerant" ${user?.role === 'gerant' ? 'selected' : ''}>Gérant — caisse + suivi de sa boutique</option>
            <option value="magasinier" ${user?.role === 'magasinier' ? 'selected' : ''}>Magasinier — stock & réceptions (pas de caisse)</option>
            <option value="owner" ${user?.role === 'owner' ? 'selected' : ''}>Propriétaire — accès complet</option>
          </select>
          <div class="insight info" id="uf-role-help" style="margin-top:8px"></div></div>
        <div class="field"><label>${isEdit ? 'Nouveau code d’accès (laisser vide pour ne pas changer)' : 'Code d’accès *'}</label>
          <div class="row" style="gap:6px">
            <input class="input" id="uf-pin" type="password" inputmode="numeric" maxlength="8" placeholder="4 à 8 chiffres" style="flex:1" />
            <button class="btn btn-ghost" id="uf-genpin" type="button" title="Générer un code à 6 chiffres">🎲 Générer</button>
            <button class="btn btn-ghost" id="uf-showpin" type="button" title="Afficher / masquer le code">👁</button>
          </div>
          <span class="help">L’employé se connectera avec son nom + ce code. Après l’enregistrement, le code s’affichera pour que vous puissiez le lui communiquer.</span></div>
        ${isEdit ? `<div class="field"><label>Statut</label>
          <select class="select" id="uf-active">
            <option value="1" ${user.active !== false ? 'selected' : ''}>Actif</option>
            <option value="0" ${user.active === false ? 'selected' : ''}>Désactivé</option>
          </select></div>` : ''}
        ${state.stores.length > 1 ? `
        <div class="field">
          <label>Boutiques autorisées</label>
          <div class="stack" style="gap:5px">
            ${state.stores.map((st) => `<label class="checkbox">
              <input type="${user?.role === 'gerant' ? 'radio' : 'checkbox'}" name="ustore" data-store="${esc(st.id)}"
                ${(!isEdit ? st.id === state.store : (user.storeIds || []).includes(st.id)) ? 'checked' : ''}/>
              <span>${esc(st.name)}</span>
            </label>`).join('')}
          </div>
          <span class="help">Le <strong>gérant</strong> est rattaché à une seule boutique (la boutique courante) :
            il encaisse et suit les ventes de cette boutique, sans accès aux marges, dépenses ni comptabilité.</span>
        </div>` : ''}`,
      footer: `<button class="btn" data-close>Annuler</button>
        <button class="btn btn-primary" id="uf-save">${isEdit ? 'Enregistrer' : 'Créer le compte'}</button>`,
    });
    const roleSelect = m.overlay.querySelector('#uf-role');
    const pinInput = m.overlay.querySelector('#uf-pin');
    function updateRoleHelp() {
      const info = ROLE_INFO[roleSelect.value];
      const help = m.overlay.querySelector('#uf-role-help');
      if (help && info) {
        help.innerHTML = `<span class="ii">${roleSelect.value === 'magasinier' ? '📦' : roleSelect.value === 'owner' ? '👑' : '🧾'}</span><div><strong>${esc(info.label)}.</strong> ${esc(info.description)}
          <div style="margin-top:5px">${info.can.map((c) => `✓ ${esc(c)}`).join('<br/>')}</div></div>`;
      }
      /* Le gérant est rattaché à une seule boutique (radio), les autres rôles à plusieurs (cases). */
      const boxes = [...m.overlay.querySelectorAll('[data-store]')];
      const single = roleSelect.value === 'gerant';
      boxes.forEach((b) => { b.type = single ? 'radio' : 'checkbox'; });
      if (single) {
        const checked = boxes.filter((b) => b.checked);
        if (checked.length > 1) checked.slice(1).forEach((b) => { b.checked = false; });
        if (!checked.length && boxes.length) boxes[0].checked = true;
      }
    }
    roleSelect?.addEventListener('change', updateRoleHelp);
    updateRoleHelp();
    m.overlay.querySelector('#uf-genpin')?.addEventListener('click', () => {
      if (pinInput) { pinInput.value = generateAccessCode(); pinInput.type = 'text'; }
      const toggle = m.overlay.querySelector('#uf-showpin');
      if (toggle) toggle.textContent = '🙈';
    });
    m.overlay.querySelector('#uf-showpin')?.addEventListener('click', (e) => {
      if (!pinInput) return;
      pinInput.type = pinInput.type === 'password' ? 'text' : 'password';
      e.currentTarget.textContent = pinInput.type === 'password' ? '👁' : '🙈';
    });
    m.overlay.querySelector('#uf-save').addEventListener('click', async () => {
      const payload = {
        name: m.overlay.querySelector('#uf-name').value.trim(),
        phone: m.overlay.querySelector('#uf-phone').value.trim(),
        role: m.overlay.querySelector('#uf-role').value,
      };
      const pin = m.overlay.querySelector('#uf-pin').value;
      if (pin) payload.pin = pin;
      const storeBoxes = [...m.overlay.querySelectorAll('[data-store]')];
      if (storeBoxes.length) {
        payload.storeIds = storeBoxes.filter((i) => i.checked).map((i) => i.dataset.store);
        if (!payload.storeIds.length) return m.setError('Cochez au moins une boutique');
      }
      if (isEdit) payload.active = m.overlay.querySelector('#uf-active').value === '1';
      if (!payload.name) return m.setError('Le nom est obligatoire');
      if (!isEdit && !pin) return m.setError('Un code PIN est obligatoire');
      try {
        if (isEdit) await api.put(`/api/users/${user.id}`, payload);
        else await api.post('/api/users', payload);
        m.close();
        loadUsers();
        if (pin) {
          openAccessCodeModal({ name: payload.name, role: payload.role, phone: payload.phone, code: pin });
        } else {
          toast(isEdit ? 'Compte mis à jour' : 'Compte créé', { type: 'success' });
        }
      } catch (err) { m.setError(err.message); }
    });
  }

  /* Affiche le code d’accès nouvellement généré, à communiquer à l’employé. */
  function openAccessCodeModal({ name, role, phone, code }) {
    const digits = String(phone || '').replace(/[^0-9]/g, '');
    const waText = encodeURIComponent(`Bonjour ${name}, ton code d’accès GestiStock (${roleLabel(role)}) est : ${code}. Connecte-toi avec ton nom et ce code.`);
    const m = openModal({
      title: `Code d’accès de ${name}`,
      narrow: true,
      body: `
        <div class="insight success"><span class="ii">🔑</span><div>
          Voici le code d’accès <strong>${esc(roleLabel(role))}</strong> de <strong>${esc(name)}</strong>. Communiquez-le-lui : il se connectera avec son nom + ce code.
        </div></div>
        <input class="input" id="ac-code" readonly value="${esc(code)}"
          style="margin-top:14px;text-align:center;font-size:1.7rem;font-weight:800;letter-spacing:.35em" />
        <p class="small muted" style="margin-top:8px">Ne le partagez qu’avec ${esc(name)}. En cas de perte ou de départ, régénérez un code avec le bouton 🔑 de la liste : l’ancien cessera de fonctionner.</p>`,
      footer: `
        ${digits ? `<a class="btn" href="https://wa.me/${digits}?text=${waText}" target="_blank" rel="noopener">${icon('whatsapp')} Envoyer par WhatsApp</a>` : ''}
        <button class="btn" id="ac-copy">Copier le code</button>
        <button class="btn btn-primary" data-close>C’est noté</button>`,
    });
    m.overlay.querySelector('#ac-copy')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(code);
        toast('Code copié', { type: 'success' });
      } catch {
        const input = m.overlay.querySelector('#ac-code');
        input?.select();
        toast('Code sélectionné : copiez-le manuellement', { type: 'info' });
      }
    });
    m.overlay.querySelector('#ac-code')?.addEventListener('click', (e) => e.currentTarget.select());
  }

  function openPinChange(user) {
    const m = openModal({
      title: 'Changer mon code PIN', narrow: true,
      body: `<div class="field"><label>Nouveau code PIN</label>
        <input class="input" id="pc-pin" type="password" inputmode="numeric" maxlength="8" placeholder="4 à 8 chiffres" /></div>`,
      footer: `<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="pc-save">Enregistrer</button>`,
    });
    m.overlay.querySelector('#pc-save').addEventListener('click', async () => {
      const pin = m.overlay.querySelector('#pc-pin').value;
      if (pin.length < 4) return m.setError('4 chiffres minimum');
      try {
        await api.put(`/api/users/${user.id}`, { pin });
        m.close();
        toast('Code PIN modifié', { type: 'success' });
      } catch (err) { m.setError(err.message); }
    });
  }

  function renderCats() {
    const box = root.querySelector('#cats');
    if (!box) return;
    box.innerHTML = state.categories.map((c) => `
      <span class="pill" style="background:${esc(c.color)}22;color:${esc(c.color)};padding:6px 12px">
        ${esc(c.name)}
        <button data-cat-del="${esc(c.id)}" style="border:0;background:none;color:inherit;cursor:pointer;font-size:1rem;line-height:1;padding:0 0 0 4px">×</button>
      </span>`).join('') || '<span class="muted small">Aucune catégorie</span>';
    box.querySelectorAll('[data-cat-del]').forEach((b) => b.addEventListener('click', async () => {
      try {
        await api.del(`/api/categories/${b.dataset.catDel}`);
        state.categories = await api.get('/api/categories');
        renderCats();
        toast('Catégorie supprimée', { type: 'info' });
      } catch (err) { toast(err.message, { type: 'danger' }); }
    }));
  }

  loadUsers();
  loadStores();
  if (!state.categories.length) {
    try { state.categories = await api.get('/api/categories'); } catch { /* ignore */ }
  }
  renderCats();
}

/* Résumé lisible de l’abonnement pour la carte Paramètres */
function describeSubscription(sub) {
  if (!sub || !sub.enabled) {
    return { tone: 'pill-info', label: 'gratuit', text: 'L’abonnement est désactivé : toutes les fonctions sont utilisées gratuitement, sans échéance.' };
  }
  const required = sub.status === 'expired' && !sub.paidUntil && !sub.trialEndsAt;
  const date = (iso) => {
    const ms = Date.parse(iso || '');
    return Number.isFinite(ms) && ms ? new Date(ms).toLocaleDateString('fr-FR') : '—';
  };
  if (sub.status === 'trial') {
    return { tone: 'pill-info', label: 'période d’essai', text: `Période d’essai accordée par le concepteur : ${Number(sub.daysLeft || 0)} jour(s) restant(s) jusqu’au ${date(sub.trialEndsAt)}.` };
  }
  if (sub.status === 'active') {
    return {
      tone: sub.cancelAtPeriodEnd ? 'pill-warning' : 'pill-success', label: (sub.planName || 'actif').replace(/^Abonnement /, ''),
      text: `${sub.planName || 'Abonnement'} actif jusqu’au ${date(sub.paidUntil)} (${Number(sub.daysLeft || 0)} jour(s) restant(s))${sub.cancelAtPeriodEnd ? ' — renouvellement désactivé' : ''}.`,
    };
  }
  if (sub.status === 'grace') {
    return { tone: 'pill-warning', label: 'paiement en retard', text: `L’abonnement a expiré le ${date(sub.paidUntil)} : délai de grâce jusqu’au ${date(sub.graceEndsAt)} avant le blocage de l’application.` };
  }
  if (sub.status === 'expired') {
    if (required) return { tone: 'pill-danger', label: 'à payer', text: 'L’abonnement n’a pas encore été réglé : les menus de l’application restent fermés jusqu’au paiement.' };
    return { tone: 'pill-danger', label: 'expiré', text: `L’abonnement a expiré${sub.paidUntil ? ` le ${date(sub.paidUntil)}` : sub.trialEndsAt ? ` le ${date(sub.trialEndsAt)}` : ''} : l’application est bloquée jusqu’au renouvellement.` };
  }
  if (sub.status === 'cancelled') {
    return { tone: 'pill-danger', label: 'résilié', text: 'L’abonnement est résilié : l’application est bloquée jusqu’à une nouvelle souscription.' };
  }
  return { tone: '', label: sub.statusLabel || 'abonnement', text: 'Abonnement GestiStock.' };
}

function switchRow(key, label, desc) {
  const checked = state.settings[key] ? 'checked' : '';
  return `<div class="switch-row">
    <div><div class="lbl">${esc(label)}</div><div class="desc">${esc(desc)}</div></div>
    <label class="switch"><input type="checkbox" data-key="${key}" ${checked} /><span class="track"></span></label>
  </div>`;
}

function displayPhone(raw) {
  const s = String(raw || '');
  const m = s.match(/^(\+\d{1,3})(\d+)$/);
  if (!m) return s;
  return `${m[1]} ${m[2].replace(/(\d{2})(?=\d)/g, '$1 ').trim()}`;
}

const DIAL_CODES = {
  CI: '225', SN: '221', ML: '223', BF: '226', GN: '224', TG: '228',
  BJ: '229', CM: '237', CD: '243', NG: '234', GH: '233', FR: '33',
};

/* Retire l'indicatif du pays pour afficher un numéro local éditable */
function localNumber(phone, country = 'CI') {
  const digits = String(phone || '').replace(/\D/g, '');
  const dial = DIAL_CODES[country] || '225';
  return digits.startsWith(dial) ? digits.slice(dial.length) : digits;
}

function roleLabel(role) {
  return ROLE_INFO[role]?.label || role || '';
}
