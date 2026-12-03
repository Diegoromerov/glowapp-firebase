const { pool } = require('../config/db');

// Tablas validadas en el inventario QA de la tarea 12. Solo se consultan estas
// relaciones y solo con columnas que representan una relación directa con el
// titular. No se enumeran tablas arbitrarias del esquema.
const EXPORT_MANIFEST = Object.freeze({
  usuarios: { section: 'account', owner: ['id'] },
  usuario_auth_identities: { section: 'identity', owner: ['user_id'] },
  user_consents: { section: 'consents', owner: ['user_id'] },
  user_activity_logs: { section: 'activity', owner: ['user_id'] },
  user_social_accounts: { section: 'identity', owner: ['user_id'] },
  usuario_notificaciones_prefs: { section: 'preferences', owner: ['usuario_id'] },
  biometric_consents: { section: 'biometrics', owner: ['user_id'] },
  biometric_consent_audit: { section: 'biometrics', owner: ['user_id'] },
  auditoria_consentimiento_biometrico: { section: 'consents', owner: ['user_id'] },
  biometric_access_log: { section: 'biometrics', owner: ['user_id'] },
  beauty_profiles: { section: 'biometrics', owner: ['user_id'] },
  ai_diagnostics: { section: 'biometrics', owner: ['user_id'] },
  user_biometrics: { section: 'biometrics', owner: ['user_id'] },
  biometric_history: { section: 'biometrics', owner: ['user_id'] },
  skin_profiles: { section: 'biometrics', owner: ['user_id'] },
  bookings: { section: 'bookings', owner: ['client_id'] },
  business_documents: { section: 'business', owner: ['provider_id', 'signed_by'] },
  business_profiles: { section: 'business', owner: ['provider_id'] },
  creditos: { section: 'commerce', owner: ['usuario_id'] },
  creditos_movimientos: { section: 'commerce', owner: ['usuario_id'] },
  detalles_pedido_tienda: { section: 'commerce', owner: [] },
  devoluciones: { section: 'commerce', owner: ['solicitante_id', 'receptor_id'] },
  disputa_mensajes: { section: 'disputes', owner: ['remitente_id'] },
  disputa_workflow_audit: { section: 'disputes', owner: ['actor_id'] },
  disputas: { section: 'disputes', owner: ['iniciado_por', 'resuelto_por', 'workflow_actor_id'] },
  envios: { section: 'commerce', owner: ['prestador_id'] },
  estado_operativo_historial: { section: 'activity', owner: ['cambiado_por', 'usuario_id'] },
  fraud_flags: { section: 'commerce', owner: ['client_id'] },
  guardarropa_outfits: { section: 'preferences', owner: ['user_id'] },
  guardarropa_prendas: { section: 'preferences', owner: ['user_id'] },
  memberships: { section: 'identity', owner: ['user_id', 'invited_by', 'created_by_user_id', 'removed_by'] },
  messages: { section: 'messages', owner: ['sender_id', 'receiver_id'] },
  nail_tryon_jobs: { section: 'biometrics', owner: ['user_id'] },
  notificaciones_log: { section: 'preferences', owner: ['usuario_id'] },
  pedidos_tienda: { section: 'commerce', owner: ['comprador_id', 'prestador_comisionado_id'] },
  perfiles_prestador: { section: 'business', owner: ['id'] },
  points_lots: { section: 'commerce', owner: ['user_id'] },
  points_movements: { section: 'commerce', owner: ['user_id'] },
  propinas: { section: 'commerce', owner: ['client_id', 'provider_id'] },
  provider_fiscal_change_requests: { section: 'business', owner: ['provider_id', 'solicitado_por'] },
  provider_loyalty: { section: 'commerce', owner: ['provider_id'] },
  provider_wallet: { section: 'commerce', owner: ['provider_id'] },
  payout_account_change_challenges: { section: 'commerce', owner: ['provider_id'] },
  payout_account_flow_sessions: { section: 'commerce', owner: ['provider_id'] },
  payout_account_review_evidence: { section: 'commerce', owner: ['provider_id'] },
  payout_withdrawal_challenges: { section: 'commerce', owner: ['provider_id'] },
  productos: { section: 'commerce', owner: ['proveedor_id'] },
  reembolsos: { section: 'commerce', owner: ['client_id'] },
  referidos: { section: 'referrals', owner: ['referidor_user_id'] },
  referral_conversions: { section: 'referrals', owner: ['invitee_user_id', 'referrer_user_id'] },
  retiros: { section: 'commerce', owner: ['provider_id'] },
  reviews: { section: 'reviews', owner: ['client_id'] },
  salon_loyalty_accounts: { section: 'commerce', owner: ['customer_user_id'] },
  services: { section: 'business', owner: ['provider_id'] },
  social_shares_log: { section: 'activity', owner: ['user_id'] },
  sos_alerts: { section: 'activity', owner: ['user_id'] },
  transactions: { section: 'commerce', owner: [] },
  user_loyalty: { section: 'commerce', owner: ['user_id'] },
  user_loyalty_ledger: { section: 'commerce', owner: ['user_id'] },
  wallet_transactions: { section: 'commerce', owner: ['provider_id'] },
});

const SENSITIVE_KEY = /(password|passwd|secret|token|credential|private.?key|api.?key|authorization)/i;
const MAX_ROWS_PER_TABLE = 5000;
const RELATED_TABLES = Object.freeze([
  { parent: 'pedidos_tienda', child: 'detalles_pedido_tienda', foreignKey: 'pedido_id' },
  { parent: 'pedidos_tienda', child: 'envios', foreignKey: 'pedido_id' },
  { parent: 'bookings', child: 'booking_productos', foreignKey: 'booking_id' },
  { parent: 'bookings', child: 'booking_reminder_deliveries', foreignKey: 'booking_id' },
  { parent: 'bookings', child: 'transactions', foreignKey: 'booking_id' },
  { parent: 'bookings', child: 'reembolsos', foreignKey: 'booking_id' },
  { parent: 'bookings', child: 'reviews', foreignKey: 'booking_id' },
  { parent: 'bookings', child: 'disputas', foreignKey: 'booking_id' },
  { parent: 'disputas', child: 'disputa_mensajes', foreignKey: 'disputa_id' },
]);

function redactSecrets(value) {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !SENSITIVE_KEY.test(key))
    .map(([key, item]) => [key, redactSecrets(item)]));
}

async function exportUserData(userId, query = pool.query.bind(pool)) {
  const sections = {};
  const coverage = [];
  const recordsByTable = new Map();
  const loadedRelations = new Set();

  for (const [table, spec] of Object.entries(EXPORT_MANIFEST)) {
    // Existence/column discovery usa exclusivamente catálogo; si una tabla
    // opcional no está instalada en QA, se registra como no disponible.
    const metadata = await query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = $1`, [table]
    );
    const columns = new Set(metadata.rows.map((row) => row.column_name));
    if (!columns.size) {
      coverage.push({ table, status: 'not_installed' });
      continue;
    }

    const ownerColumns = spec.owner.filter((column) => columns.has(column));
    if (table !== 'usuarios' && ownerColumns.length === 0) {
      coverage.push({ table, status: 'no_direct_owner_column' });
      continue;
    }

    const predicates = (table === 'usuarios' ? ['id'] : ownerColumns)
      .map((column) => `"${column}"::text = $1`);
    const sensitiveColumns = [...columns].filter((column) => SENSITIVE_KEY.test(column));
    const result = await query(
      `SELECT to_jsonb(t) - $2::text[] AS record FROM "public"."${table}" AS t
       WHERE ${predicates.join(' OR ')} LIMIT ${MAX_ROWS_PER_TABLE + 1}`,
      [String(userId), sensitiveColumns]
    );
    if (result.rows.length > MAX_ROWS_PER_TABLE) {
      throw new Error(`privacy_export_limit:${table}`);
    }

    if (!sections[spec.section]) sections[spec.section] = [];
    const records = result.rows.map((row) => redactSecrets(row.record));
    recordsByTable.set(table, records);
    sections[spec.section].push(...records);
    coverage.push({ table, status: 'exported', records: result.rows.length });
  }

  // Incluye detalles transaccionales por relaciones FK predefinidas. No se
  // deriva un grafo libre desde todo el esquema: estas son las únicas aristas
  // aprobadas por la matriz para extender reservas/órdenes/disputas.
  for (let index = 0; index < RELATED_TABLES.length; index += 1) {
    const relation = RELATED_TABLES[index];
    const parentRecords = recordsByTable.get(relation.parent) || [];
    const parentIds = [...new Set(parentRecords.map((record) => record.id).filter((id) => id != null).map(String))];
    const relationKey = `${relation.parent}:${relation.child}:${parentIds.join(',')}`;
    if (!parentIds.length || loadedRelations.has(relationKey)) continue;
    loadedRelations.add(relationKey);

    const metadata = await query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = $1`, [relation.child]
    );
    const columns = new Set(metadata.rows.map((row) => row.column_name));
    if (!columns.has(relation.foreignKey) || !columns.has('id')) continue;
    const sensitiveColumns = [...columns].filter((column) => SENSITIVE_KEY.test(column));

    const result = await query(
      `SELECT to_jsonb(t) - $2::text[] AS record FROM "public"."${relation.child}" AS t
       WHERE "${relation.foreignKey}"::text = ANY($1::text[])
       LIMIT ${MAX_ROWS_PER_TABLE + 1}`,
      [parentIds, sensitiveColumns]
    );
    if (result.rows.length > MAX_ROWS_PER_TABLE) {
      throw new Error(`privacy_export_limit:${relation.child}`);
    }
    const records = result.rows.map((row) => redactSecrets(row.record));
    const prior = recordsByTable.get(relation.child) || [];
    const seenIds = new Set(prior.map((record) => String(record.id)));
    const newRecords = records.filter((record) => !seenIds.has(String(record.id)));
    recordsByTable.set(relation.child, [...prior, ...newRecords]);
    if (newRecords.length) {
      const section = EXPORT_MANIFEST[relation.child]?.section || 'commerce';
      if (!sections[section]) sections[section] = [];
      sections[section].push(...newRecords);
    }
    coverage.push({ table: relation.child, status: 'related_exported', records: newRecords.length });
  }

  return {
    schema_version: '1.0',
    exported_at: new Date().toISOString(),
    subject: { user_id: String(userId) },
    sections,
    coverage,
    limitations: [
      'Firestore no se incluye: no se hallaron lecturas de perfil de cliente desde Firestore en el código auditado.',
      'No instaladas en QA: biometric_scan_sessions, biometric_scan_comparisons, user_photos, user_biometrics, analytics_events, marketing_consent_audit, ticket_workflow_audit y newsletter_deliveries.',
      'Las tablas de terceros/proveedores y las relaciones sin FK en el esquema auditado requieren reconciliación adicional.',
      'Se omiten campos de autenticación, credenciales, tokens y secretos.',
      'La exportación no elimina ni modifica los datos incluidos.'
    ],
  };
}

module.exports = { exportUserData, EXPORT_MANIFEST, RELATED_TABLES, redactSecrets, MAX_ROWS_PER_TABLE };
