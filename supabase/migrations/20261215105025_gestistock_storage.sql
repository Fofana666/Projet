-- GestiStock : objets préfixés, isolés des autres applications du projet.
-- Le serveur utilise une clé secrète ; aucun accès navigateur n’est accordé.

CREATE TABLE IF NOT EXISTS public.gestistock_state (
  instance_id text PRIMARY KEY CHECK (instance_id ~ '^[A-Za-z0-9_-]{1,80}$'),
  document jsonb NOT NULL CHECK (jsonb_typeof(document) = 'object'),
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.gestistock_backups (
  instance_id text NOT NULL CHECK (instance_id ~ '^[A-Za-z0-9_-]{1,80}$'),
  file text NOT NULL CHECK (file ~ '^db-[A-Za-z0-9_-]+[.]json$'),
  label text NOT NULL DEFAULT 'manuel',
  size bigint NOT NULL CHECK (size >= 0),
  document jsonb NOT NULL CHECK (jsonb_typeof(document) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (instance_id, file)
);

CREATE INDEX IF NOT EXISTS gestistock_backups_instance_date
  ON public.gestistock_backups (instance_id, created_at DESC, file DESC);

ALTER TABLE public.gestistock_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gestistock_backups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.gestistock_state, public.gestistock_backups FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.gestistock_state, public.gestistock_backups TO service_role;

CREATE OR REPLACE FUNCTION public.gestistock_save_state(
  p_instance_id text,
  p_expected_revision bigint,
  p_document jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_revision bigint;
BEGIN
  IF p_instance_id IS NULL OR p_instance_id !~ '^[A-Za-z0-9_-]{1,80}$' THEN
    RAISE EXCEPTION 'Identifiant GestiStock invalide' USING ERRCODE = '22023';
  END IF;
  IF p_expected_revision IS NULL OR p_expected_revision < 0 THEN
    RAISE EXCEPTION 'Révision GestiStock invalide' USING ERRCODE = '22023';
  END IF;
  IF p_document IS NULL OR jsonb_typeof(p_document) <> 'object' THEN
    RAISE EXCEPTION 'Document GestiStock invalide' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.gestistock_state (instance_id, document, revision, updated_at)
  VALUES (p_instance_id, p_document, 1, now())
  ON CONFLICT (instance_id) DO UPDATE
    SET document = EXCLUDED.document,
        revision = gestistock_state.revision + 1,
        updated_at = now()
    WHERE gestistock_state.revision = p_expected_revision
  RETURNING gestistock_state.revision INTO v_revision;

  IF v_revision IS NOT NULL THEN
    RETURN jsonb_build_object('conflict', false, 'revision', v_revision);
  END IF;

  SELECT revision INTO v_revision FROM public.gestistock_state WHERE instance_id = p_instance_id;
  RETURN jsonb_build_object('conflict', true, 'revision', v_revision);
END;
$$;

REVOKE ALL ON FUNCTION public.gestistock_save_state(text, bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gestistock_save_state(text, bigint, jsonb) TO service_role;

COMMENT ON TABLE public.gestistock_state IS 'État privé GestiStock, isolé par instance.';
COMMENT ON TABLE public.gestistock_backups IS 'Sauvegardes privées GestiStock, isolées par instance.';
