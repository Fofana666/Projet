-- GestiStock : miroir relationnel PostgreSQL (priorité 3 de la feuille de route).
-- Schéma privé `gestistock`, préfixé et isolé des autres applications du projet.
-- Le document JSON (public.gestistock_state) reste la source de vérité tant
-- qu’un seul serveur écrit ; ces tables en sont le miroir typé, indexé et
-- interrogeable en SQL (rapports, sauvegardes, analyses), alimenté par
-- server/supabase-relational.js après chaque écriture confirmée.

CREATE SCHEMA IF NOT EXISTS gestistock;
COMMENT ON SCHEMA gestistock IS 'Miroir relationnel privé GestiStock (alimenté par le serveur, jamais par le navigateur).';

REVOKE ALL ON SCHEMA gestistock FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA gestistock TO service_role;

-- ------------------------------------------------------------------ --
-- Entreprise (instance GestiStock) : racine des clés étrangères
-- ------------------------------------------------------------------ --
CREATE TABLE IF NOT EXISTS gestistock.tenants (
  instance_id text PRIMARY KEY CHECK (instance_id ~ '^[A-Za-z0-9_-]{1,80}$'),
  name text NOT NULL DEFAULT 'GestiStock',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS gestistock.settings (
  instance_id text PRIMARY KEY REFERENCES gestistock.tenants(instance_id) ON DELETE CASCADE,
  document jsonb NOT NULL DEFAULT '{}'::jsonb,
  online_payments_enabled boolean,
  push_enabled boolean,
  currency text,
  daily_report_hour text,
  updated_at timestamptz
);

CREATE TABLE IF NOT EXISTS gestistock.stores (
  instance_id text NOT NULL REFERENCES gestistock.tenants(instance_id) ON DELETE CASCADE,
  id text NOT NULL,
  name text,
  address text,
  phone text,
  manager text,
  activity text,
  active boolean DEFAULT true,
  created_at timestamptz,
  PRIMARY KEY (instance_id, id)
);

CREATE TABLE IF NOT EXISTS gestistock.users (
  instance_id text NOT NULL REFERENCES gestistock.tenants(instance_id) ON DELETE CASCADE,
  id text NOT NULL,
  name text,
  role text NOT NULL CHECK (role IN ('owner', 'gerant', 'caissier', 'magasinier', 'developer')),
  phone text,
  active boolean DEFAULT true,
  store_ids text[] NOT NULL DEFAULT '{}',
  created_at timestamptz,
  PRIMARY KEY (instance_id, id)
);

CREATE TABLE IF NOT EXISTS gestistock.categories (
  instance_id text NOT NULL REFERENCES gestistock.tenants(instance_id) ON DELETE CASCADE,
  id text NOT NULL,
  store_id text,
  name text,
  color text,
  PRIMARY KEY (instance_id, id)
);

CREATE TABLE IF NOT EXISTS gestistock.suppliers (
  instance_id text NOT NULL REFERENCES gestistock.tenants(instance_id) ON DELETE CASCADE,
  id text NOT NULL,
  name text,
  phone text,
  note text,
  PRIMARY KEY (instance_id, id)
);

CREATE TABLE IF NOT EXISTS gestistock.clients (
  instance_id text NOT NULL REFERENCES gestistock.tenants(instance_id) ON DELETE CASCADE,
  id text NOT NULL,
  store_id text,
  name text,
  phone text,
  debt numeric(14, 2) NOT NULL DEFAULT 0,
  points numeric(14, 2) NOT NULL DEFAULT 0,
  note text,
  created_at timestamptz,
  PRIMARY KEY (instance_id, id)
);

CREATE TABLE IF NOT EXISTS gestistock.products (
  instance_id text NOT NULL REFERENCES gestistock.tenants(instance_id) ON DELETE CASCADE,
  id text NOT NULL,
  store_id text,
  name text NOT NULL,
  sku text,
  barcode text,
  kind text NOT NULL DEFAULT 'product' CHECK (kind IN ('product', 'service')),
  category_id text,
  supplier_id text,
  unit text,
  price numeric(14, 2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  cost numeric(14, 2) NOT NULL DEFAULT 0 CHECK (cost >= 0),
  stock numeric(14, 3) NOT NULL DEFAULT 0,
  alert_threshold numeric(14, 3),
  active boolean DEFAULT true,
  created_at timestamptz,
  updated_at timestamptz,
  PRIMARY KEY (instance_id, id)
);

-- Variantes (taille, couleur, contenance…) : prix et stock propres
CREATE TABLE IF NOT EXISTS gestistock.variants (
  instance_id text NOT NULL,
  id text NOT NULL,
  product_id text NOT NULL,
  store_id text,
  name text NOT NULL,
  sku text,
  barcode text,
  price numeric(14, 2) CHECK (price IS NULL OR price >= 0),
  cost numeric(14, 2),
  stock numeric(14, 3),
  active boolean DEFAULT true,
  PRIMARY KEY (instance_id, id),
  FOREIGN KEY (instance_id, product_id)
    REFERENCES gestistock.products(instance_id, id) ON DELETE CASCADE
);

-- Lots de marchandises et dates de péremption
CREATE TABLE IF NOT EXISTS gestistock.lots (
  instance_id text NOT NULL REFERENCES gestistock.tenants(instance_id) ON DELETE CASCADE,
  id text NOT NULL,
  product_id text NOT NULL,
  store_id text,
  number text,
  expires_at date,
  qty numeric(14, 3) NOT NULL DEFAULT 0,
  remaining_qty numeric(14, 3) NOT NULL DEFAULT 0,
  cost numeric(14, 2),
  supplier_name text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'disposed')),
  received_at timestamptz,
  dispose_reason text,
  PRIMARY KEY (instance_id, id)
);

CREATE TABLE IF NOT EXISTS gestistock.sales (
  instance_id text NOT NULL REFERENCES gestistock.tenants(instance_id) ON DELETE CASCADE,
  id text NOT NULL,
  store_id text,
  number text,
  client_id text,
  client_name text,
  cashier_id text,
  cashier_name text,
  payment_method text,
  subtotal numeric(14, 2) NOT NULL DEFAULT 0,
  discount numeric(14, 2) NOT NULL DEFAULT 0,
  tax numeric(14, 2) NOT NULL DEFAULT 0,
  total numeric(14, 2) NOT NULL DEFAULT 0,
  paid numeric(14, 2) NOT NULL DEFAULT 0,
  due numeric(14, 2) NOT NULL DEFAULT 0,
  cancelled boolean NOT NULL DEFAULT false,
  created_at timestamptz,
  online_order_id text,
  returned_total numeric(14, 2) NOT NULL DEFAULT 0,
  PRIMARY KEY (instance_id, id)
);

CREATE TABLE IF NOT EXISTS gestistock.sale_items (
  instance_id text NOT NULL,
  sale_id text NOT NULL,
  line_no integer NOT NULL CHECK (line_no > 0),
  product_id text,
  variant_id text,
  name text,
  qty numeric(14, 3) NOT NULL DEFAULT 0,
  price numeric(14, 2) NOT NULL DEFAULT 0,
  cost numeric(14, 2) NOT NULL DEFAULT 0,
  line_total numeric(14, 2) NOT NULL DEFAULT 0,
  PRIMARY KEY (instance_id, sale_id, line_no),
  FOREIGN KEY (instance_id, sale_id)
    REFERENCES gestistock.sales(instance_id, id) ON DELETE CASCADE
);

-- Commandes de paiement en ligne (distinctes des ventes caisse)
CREATE TABLE IF NOT EXISTS gestistock.payment_orders (
  instance_id text NOT NULL REFERENCES gestistock.tenants(instance_id) ON DELETE CASCADE,
  id text NOT NULL,
  store_id text,
  number text,
  token text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'paid', 'failed', 'expired', 'refunded')),
  provider text,
  provider_ref text,
  customer_name text,
  customer_phone text,
  customer_email text,
  currency text,
  total numeric(14, 2) NOT NULL DEFAULT 0,
  reserved_qty numeric(14, 3) NOT NULL DEFAULT 0,
  sale_id text,
  sale_number text,
  created_at timestamptz,
  paid_at timestamptz,
  expires_at timestamptz,
  refunded_at timestamptz,
  PRIMARY KEY (instance_id, id)
);

-- Retours et échanges (lignes conservées en JSONB : quantité, remise en stock, motif)
CREATE TABLE IF NOT EXISTS gestistock.returns (
  instance_id text NOT NULL REFERENCES gestistock.tenants(instance_id) ON DELETE CASCADE,
  id text NOT NULL,
  store_id text,
  number text,
  sale_id text,
  sale_number text,
  type text NOT NULL DEFAULT 'retour' CHECK (type IN ('retour', 'echange')),
  refund_amount numeric(14, 2) NOT NULL DEFAULT 0,
  refund_method text,
  reason text,
  created_by text,
  created_at timestamptz,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  PRIMARY KEY (instance_id, id)
);

-- Demandes de réassort inter-boutiques (from = fournisseur, to = demandeur)
CREATE TABLE IF NOT EXISTS gestistock.replenishments (
  instance_id text NOT NULL REFERENCES gestistock.tenants(instance_id) ON DELETE CASCADE,
  id text NOT NULL,
  number text,
  from_store_id text,
  to_store_id text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  priority text,
  note text,
  transfer_id text,
  created_by text,
  created_at timestamptz,
  decided_at timestamptz,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  PRIMARY KEY (instance_id, id)
);

CREATE TABLE IF NOT EXISTS gestistock.transfers (
  instance_id text NOT NULL REFERENCES gestistock.tenants(instance_id) ON DELETE CASCADE,
  id text NOT NULL,
  number text,
  from_store_id text,
  to_store_id text,
  status text,
  created_by text,
  created_at timestamptz,
  sent_at timestamptz,
  received_at timestamptz,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  PRIMARY KEY (instance_id, id)
);

CREATE TABLE IF NOT EXISTS gestistock.expenses (
  instance_id text NOT NULL REFERENCES gestistock.tenants(instance_id) ON DELETE CASCADE,
  id text NOT NULL,
  store_id text,
  label text,
  category text,
  amount numeric(14, 2) NOT NULL DEFAULT 0,
  payment_method text,
  created_by text,
  created_at timestamptz,
  PRIMARY KEY (instance_id, id)
);

CREATE TABLE IF NOT EXISTS gestistock.movements (
  instance_id text NOT NULL REFERENCES gestistock.tenants(instance_id) ON DELETE CASCADE,
  id text NOT NULL,
  product_id text,
  store_id text,
  type text,
  qty numeric(14, 3) NOT NULL DEFAULT 0,
  reason text,
  actor text,
  ref text,
  created_at timestamptz,
  PRIMARY KEY (instance_id, id)
);

CREATE TABLE IF NOT EXISTS gestistock.notifications (
  instance_id text NOT NULL REFERENCES gestistock.tenants(instance_id) ON DELETE CASCADE,
  id text NOT NULL,
  store_id text,
  type text,
  title text,
  message text,
  actor text,
  severity text,
  created_at timestamptz,
  PRIMARY KEY (instance_id, id)
);

-- Abonnements aux notifications push PWA (l’adresse complète reste côté serveur)
CREATE TABLE IF NOT EXISTS gestistock.push_subscriptions (
  instance_id text NOT NULL REFERENCES gestistock.tenants(instance_id) ON DELETE CASCADE,
  id text NOT NULL,
  user_id text,
  store_id text,
  endpoint text NOT NULL,
  created_at timestamptz,
  updated_at timestamptz,
  PRIMARY KEY (instance_id, id)
);

CREATE TABLE IF NOT EXISTS gestistock.audit_log (
  instance_id text NOT NULL REFERENCES gestistock.tenants(instance_id) ON DELETE CASCADE,
  id text NOT NULL,
  action text,
  actor_name text,
  actor_role text,
  store_id text,
  target text,
  label text,
  severity text,
  created_at timestamptz,
  PRIMARY KEY (instance_id, id)
);

-- ------------------------------------------------------------------ --
-- Index pour les lectures analytiques et les rapports
-- ------------------------------------------------------------------ --
CREATE INDEX IF NOT EXISTS gs_sales_instance_date ON gestistock.sales (instance_id, created_at DESC);
CREATE INDEX IF NOT EXISTS gs_sales_store_date ON gestistock.sales (instance_id, store_id, created_at DESC);
CREATE INDEX IF NOT EXISTS gs_sale_items_product ON gestistock.sale_items (instance_id, product_id);
CREATE INDEX IF NOT EXISTS gs_products_instance_store ON gestistock.products (instance_id, store_id);
CREATE INDEX IF NOT EXISTS gs_products_barcode ON gestistock.products (instance_id, barcode);
CREATE INDEX IF NOT EXISTS gs_variants_product ON gestistock.variants (instance_id, product_id);
CREATE INDEX IF NOT EXISTS gs_lots_expiry ON gestistock.lots (instance_id, expires_at) WHERE status <> 'disposed';
CREATE INDEX IF NOT EXISTS gs_lots_product ON gestistock.lots (instance_id, product_id);
CREATE INDEX IF NOT EXISTS gs_payment_orders_status ON gestistock.payment_orders (instance_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS gs_payment_orders_token ON gestistock.payment_orders (instance_id, token);
CREATE INDEX IF NOT EXISTS gs_returns_sale ON gestistock.returns (instance_id, sale_id);
CREATE INDEX IF NOT EXISTS gs_replenishments_status ON gestistock.replenishments (instance_id, status);
CREATE INDEX IF NOT EXISTS gs_transfers_status ON gestistock.transfers (instance_id, status);
CREATE INDEX IF NOT EXISTS gs_expenses_date ON gestistock.expenses (instance_id, created_at DESC);
CREATE INDEX IF NOT EXISTS gs_movements_product ON gestistock.movements (instance_id, product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS gs_notifications_date ON gestistock.notifications (instance_id, created_at DESC);
CREATE INDEX IF NOT EXISTS gs_audit_date ON gestistock.audit_log (instance_id, created_at DESC);
CREATE INDEX IF NOT EXISTS gs_push_subs_instance ON gestistock.push_subscriptions (instance_id);

-- ------------------------------------------------------------------ --
-- Vues de lecture (rapports SQL sans exposer les données brutes)
-- ------------------------------------------------------------------ --
CREATE OR REPLACE VIEW gestistock.v_sales_by_day AS
SELECT instance_id,
       store_id,
       (created_at AT TIME ZONE 'UTC')::date AS day,
       count(*) FILTER (WHERE NOT cancelled) AS sales_count,
       coalesce(sum(total) FILTER (WHERE NOT cancelled), 0) AS revenue,
       coalesce(sum(total - paid) FILTER (WHERE NOT cancelled), 0) AS due
FROM gestistock.sales
GROUP BY instance_id, store_id, (created_at AT TIME ZONE 'UTC')::date;

CREATE OR REPLACE VIEW gestistock.v_product_coverage AS
SELECT p.instance_id,
       p.store_id,
       p.id AS product_id,
       p.name,
       p.stock,
       coalesce(sum(si.qty) FILTER (WHERE s.created_at >= now() - interval '30 days' AND NOT s.cancelled), 0) AS sold_30d,
       CASE
         WHEN coalesce(sum(si.qty) FILTER (WHERE s.created_at >= now() - interval '30 days' AND NOT s.cancelled), 0) > 0
         THEN round((p.stock / (sum(si.qty) FILTER (WHERE s.created_at >= now() - interval '30 days' AND NOT s.cancelled) / 30.0))::numeric, 1)
         ELSE NULL
       END AS coverage_days
FROM gestistock.products p
LEFT JOIN gestistock.sale_items si ON si.instance_id = p.instance_id AND si.product_id = p.id
LEFT JOIN gestistock.sales s ON s.instance_id = si.instance_id AND s.id = si.sale_id
WHERE p.kind = 'product' AND p.active IS NOT FALSE
GROUP BY p.instance_id, p.store_id, p.id, p.name, p.stock;

CREATE OR REPLACE VIEW gestistock.v_lots_expiring AS
SELECT instance_id, store_id, id, product_id, number, expires_at, remaining_qty,
       (expires_at - (now() AT TIME ZONE 'UTC')::date) AS days_left
FROM gestistock.lots
WHERE status <> 'disposed' AND remaining_qty > 0 AND expires_at IS NOT NULL;

-- ------------------------------------------------------------------ --
-- Sécurité : RLS activée, aucun accès direct anon/authenticated,
-- lecture/écriture réservées au service_role (le serveur GestiStock).
-- ------------------------------------------------------------------ --
DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT tablename FROM pg_tables WHERE schemaname = 'gestistock'
  LOOP
    EXECUTE format('ALTER TABLE gestistock.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE gestistock.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE gestistock.%I TO service_role', t);
  END LOOP;
END $$;

REVOKE ALL ON ALL TABLES IN SCHEMA gestistock FROM PUBLIC, anon, authenticated;
GRANT SELECT ON gestistock.v_sales_by_day, gestistock.v_product_coverage, gestistock.v_lots_expiring TO service_role;

COMMENT ON TABLE gestistock.products IS 'Miroir GestiStock des produits (stock global, prix, seuils).';
COMMENT ON TABLE gestistock.sales IS 'Miroir GestiStock des ventes (caisse et en ligne).';
COMMENT ON TABLE gestistock.payment_orders IS 'Commandes de paiement en ligne : pending, paid, failed, expired, refunded.';
COMMENT ON TABLE gestistock.lots IS 'Lots de marchandises : quantités restantes et dates de péremption.';
COMMENT ON TABLE gestistock.returns IS 'Retours et échanges rattachés aux ventes.';
COMMENT ON TABLE gestistock.replenishments IS 'Demandes de réassort inter-boutiques (from = fournisseur, to = demandeur).';
COMMENT ON TABLE gestistock.push_subscriptions IS 'Abonnements push PWA (clés VAPID détenues côté serveur).';
