const TENANT_ID_PATTERN = /^[A-Za-z0-9_-]{3,100}$/;

/**
 * For single-tenant deployments, fail closed on every API request unless the
 * configured tenant matches the tenant marker on the loaded data directory.
 * This is a deployment boundary, not a shared-database row-level tenancy layer.
 */
export function createTenantBoundary({
  expectedTenantId = process.env.GESTISTOCK_TENANT_ID,
  requireTenantId = process.env.GESTISTOCK_REQUIRE_TENANT_ID,
  getDb,
} = {}) {
  const expected = String(expectedTenantId || '').trim();
  const required = String(requireTenantId || '').toLowerCase() === 'true';

  return (req, res, next) => {
    if (!expected) {
      if (required) {
        return res.status(503).json({ error: 'Cette instance n’est pas associée à une entreprise.' });
      }
      return next();
    }
    if (!TENANT_ID_PATTERN.test(expected) || typeof getDb !== 'function') {
      return res.status(503).json({ error: 'La vérification de l’instance est indisponible.' });
    }

    let actual;
    try {
      actual = String(getDb()?.meta?.tenantId || '').trim();
    } catch {
      return res.status(503).json({ error: 'Les données de cette instance ne peuvent pas être vérifiées.' });
    }
    if (actual !== expected) {
      return res.status(503).json({ error: 'Les données ne correspondent pas à cette instance; accès refusé.' });
    }
    req.tenantId = actual;
    next();
  };
}
