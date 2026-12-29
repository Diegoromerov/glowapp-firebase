const crypto = require('crypto');
const { pool } = require('../config/db');
const tenantRouting = require('../config/tenantRouting');
const emailService = require('./emailService');
const usageMeteringService = require('./usageMeteringService');
const { roleForSubRol } = require('./salonMembership');
const { hasEntitlement } = require('../config/saasEntitlements');

const VALID_ROLES = new Set(['ADMIN', 'MANAGER', 'MEMBER', 'VIEWER']);
const TOKEN_TTL_DAYS = 7;

function seatLimitError(current, limit, plan, message = 'Límite de asientos alcanzado') {
  const error = new Error(message);
  error.status = 403;
  error.details = {
    code: 'SAAS_QUOTA_EXCEEDED',
    feature: 'TEAM_SEATS',
    current,
    limit,
    plan,
    upgradeUrl: '/api/saas/billing/checkout',
  };
  return error;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

const ROLE_LABELS = Object.freeze({
  OWNER: 'Dueño', ADMIN: 'Administrador', MANAGER: 'Recepción',
  MEMBER: 'Empleado', VIEWER: 'Solo lectura',
});
const SUB_ROL_LABELS = Object.freeze({
  'DUEÑO': 'Dueño', ADMINISTRADOR: 'Administrador', RECEPCIONISTA: 'Recepción',
  EMPLEADO: 'Empleado', PRESTADOR_INDEPENDIENTE: 'Prestador independiente',
});

/** Nombre legible en español del rol/sub-rol (correos y respuestas de invitación). */
function roleLabel(role, subRol) {
  const s = String(subRol || '').trim().toUpperCase();
  if (s && SUB_ROL_LABELS[s]) return SUB_ROL_LABELS[s];
  const r = String(role || '').trim().toUpperCase();
  return ROLE_LABELS[r] || 'Miembro del equipo';
}

function maskEmail(email) {
  const raw = String(email || '').trim();
  const at = raw.indexOf('@');
  if (at <= 0) return raw;
  const local = raw.slice(0, at);
  const domain = raw.slice(at);
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(1, local.length - visible.length))}${domain}`;
}

async function setMembershipContext(client, tenantId, actorId) {
  await client.query("SELECT set_config('app.user_id', $1, true)", [String(actorId)]);
  if (tenantId !== null && tenantId !== undefined && tenantId !== '') {
    await client.query("SELECT set_config('app.business_profile_id', $1, true)", [String(tenantId)]);
  }
}

async function lockTenant(client, tenantId) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [String(tenantId)]);
}

async function readCurrentPlan(client, tenantId) {
  const { rows } = await client.query(
    'SELECT saas_plan FROM business_profiles WHERE id = $1', [tenantId]
  );
  if (!rows.length) {
    const error = new Error('No se encontró el plan vigente del negocio.'); error.status = 404; throw error;
  }
  return String(rows[0].saas_plan || 'FREEMIUM').toUpperCase();
}

function requireTeamManagement(plan, message = 'El plan actual no permite gestionar el equipo.') {
  if (hasEntitlement(plan, 'TEAM_MANAGEMENT')) return;
  const error = new Error(message);
  error.status = 403;
  error.details = { code: 'TEAM_MANAGEMENT_NOT_INCLUDED', currentPlan: plan };
  throw error;
}

function audit(client, { tenantId, membershipId, actorId, event, previousRole, newRole, previousStatus, newStatus, metadata = {} }) {
  return client.query(
    `INSERT INTO membership_audit_logs
       (business_profile_id, membership_id, actor_user_id, event_type, previous_role, new_role, previous_status, new_status, metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
    [tenantId, membershipId || null, actorId || null, event, previousRole || null, newRole || null,
      previousStatus || null, newStatus || null, JSON.stringify(metadata)]
  );
}

async function expireInvitations(client, tenantId, actorId) {
  await client.query(
    `WITH candidates AS MATERIALIZED (
       SELECT id, role, status FROM memberships
        WHERE business_profile_id = $1 AND status IN ('PENDING','INVITED')
          AND invite_expires_at IS NOT NULL AND invite_expires_at <= NOW()
        FOR UPDATE
     ), expired AS (
       UPDATE memberships m SET status = 'EXPIRED', invite_token = NULL, invite_token_hash = NULL,
         invite_expires_at = NULL, updated_at = NOW()
         FROM candidates c WHERE m.id = c.id
       RETURNING m.id, m.role, c.status AS previous_status
     )
     INSERT INTO membership_audit_logs
       (business_profile_id, membership_id, actor_user_id, event_type, previous_role, new_role, previous_status, new_status, metadata)
     SELECT $1, id, $2, 'INVITATION_EXPIRED', role, role, previous_status, 'EXPIRED', '{}'::jsonb FROM expired`, [tenantId, actorId]
  );
}

function inviteUrl(token) {
  const base = (process.env.GLOW_PROVIDER_URL || 'https://glowapp-provider.web.app').replace(/\/$/, '');
  return `${base}/#/auth/accept-invitation?token=${encodeURIComponent(token)}`;
}

async function sendInvitation({ email, token, tenantName, role }) {
  if (!process.env.BREVO_API_KEY && !(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS)) {
    return { devMode: true };
  }
  const link = inviteUrl(token);
  const safeName = String(tenantName || 'tu salón').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const label = roleLabel(role);
  const html = `<div style="font-family:Arial,sans-serif;color:#251f1a;max-width:560px;margin:auto"><h2>Invitación al equipo de GlowApp</h2><p>Te invitaron a unirte a <strong>${safeName}</strong> como <strong>${label}</strong>.</p><p>La invitación vence en ${TOKEN_TTL_DAYS} días. Para aceptarla entra con la cuenta de este correo; si aún no tienes cuenta GlowApp, créala con este mismo correo (botón «Crear cuenta» en el enlace).</p><p><a href="${link}" style="display:inline-block;background:#c5a052;color:#201a15;padding:12px 20px;border-radius:8px;text-decoration:none">Aceptar invitación</a></p><p>Si no esperabas este correo, puedes ignorarlo.</p></div>`;
  return emailService.sendEmail({
    to: email,
    subject: `Invitación para unirte a ${tenantName || 'un salón'} en GlowApp`,
    data: { html, text: `Te invitaron a ${tenantName || 'un salón'} como ${label}. Acepta la invitación aquí: ${link}` }
  });
}

async function list(tenantId, actorId) {
  const client = await pool.connect();
  let rows;
  try {
    await client.query('BEGIN');
    await setMembershipContext(client, tenantId, actorId);
    const result = await client.query(
    `SELECT m.id, m.user_id, m.role,
            CASE WHEN m.status IN ('PENDING','INVITED') AND m.invite_expires_at <= NOW() THEN 'EXPIRED' ELSE m.status END AS status,
            m.invited_at, m.accepted_at, m.invite_expires_at,
            COALESCE(u.email, m.invite_email) AS email, u.nombre AS full_name, u.foto_url AS avatar_url
       FROM memberships m
       LEFT JOIN LATERAL (
         SELECT info.email, info.nombre, info.foto_url
           FROM app_saas_team_user_info($1) info
          WHERE info.user_id = m.user_id
       ) u ON TRUE
      WHERE m.business_profile_id = $1
      ORDER BY CASE m.role WHEN 'OWNER' THEN 1 WHEN 'ADMIN' THEN 2 WHEN 'MANAGER' THEN 3 WHEN 'MEMBER' THEN 4 WHEN 'VIEWER' THEN 5 ELSE 6 END,
               m.accepted_at DESC NULLS LAST, m.invited_at DESC`, [tenantId]
    );
    rows = result.rows;
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  return rows;
}

async function invite({ tenantId, tenantName, actorId, email, role, subRole }) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) || normalizedEmail.length > 254) {
    const error = new Error('Email inválido'); error.status = 400; throw error;
  }
  const normalizedRole = String(role || 'MEMBER').toUpperCase();
  if (!VALID_ROLES.has(normalizedRole)) {
    const error = new Error('Rol inválido'); error.status = 400; error.details = { validRoles: [...VALID_ROLES] }; throw error;
  }

  const client = await pool.connect();
  let membership;
  let token;
  let event = 'INVITED';
  try {
    await client.query('BEGIN');
    await setMembershipContext(client, tenantId, actorId);
    await lockTenant(client, tenantId);
    const currentPlan = await readCurrentPlan(client, tenantId);
    requireTeamManagement(currentPlan, 'El plan actual no permite enviar invitaciones al equipo.');
    await expireInvitations(client, tenantId, actorId);
    const { rows: userRows } = await client.query('SELECT user_id AS id, email FROM app_saas_find_user_by_email($1)', [normalizedEmail]);
    // La invitación también puede ir a un correo que aún no tiene cuenta
    // GlowApp: la membresía queda PENDING con user_id NULL y se reclama al
    // aceptarla con la sesión del correo invitado (migración 242).
    const userId = userRows[0]?.id || null;
    const { rows: existingRows } = await client.query(
      `SELECT * FROM memberships WHERE business_profile_id = $1 AND
        (($2::integer IS NOT NULL AND user_id = $2) OR lower(invite_email) = $3)
       ORDER BY CASE WHEN status = 'ACTIVE' THEN 0 ELSE 1 END LIMIT 1 FOR UPDATE`,
      [tenantId, userId, normalizedEmail]
    );
    const existing = existingRows[0];
    if (existing?.status === 'ACTIVE') {
      const error = new Error('El usuario ya es miembro activo'); error.status = 409; throw error;
    }

    const { rows: countRows } = await client.query(
      `SELECT COUNT(*)::int AS count FROM memberships WHERE business_profile_id = $1 AND status IN ('ACTIVE', 'PENDING', 'INVITED')`, [tenantId]
    );
    const maxSeats = usageMeteringService.getLimit(currentPlan, 'TEAM_SEATS');
    const occupiesSeat = !existing || !['PENDING', 'INVITED'].includes(existing.status);
    if (occupiesSeat && maxSeats !== null && countRows[0].count >= maxSeats) {
      throw seatLimitError(countRows[0].count, maxSeats, currentPlan);
    }

    token = crypto.randomBytes(16).toString('hex');
    const expiresAt = new Date(Date.now() + TOKEN_TTL_DAYS * 86400000);
    if (existing) {
      event = 'INVITATION_RESENT';
      const result = await client.query(
        `UPDATE memberships SET user_id = COALESCE(user_id, $1), invite_email = $2, role = $3, sub_rol = COALESCE($8, sub_rol), status = 'PENDING',
             invite_token = NULL, invite_token_hash = $4, invite_expires_at = $5, invited_at = NOW(), invited_by = $6,
             accepted_at = NULL, removed_at = NULL, removed_by = NULL, updated_at = NOW()
          WHERE id = $7 RETURNING *`,
        [userId, normalizedEmail, normalizedRole, hashToken(token), expiresAt, actorId, existing.id, subRole || null]
      );
      membership = result.rows[0];
    } else {
      const result = await client.query(
        `INSERT INTO memberships
           (id, business_profile_id, user_id, invite_email, role, sub_rol, status, invited_by, invited_at, invite_token_hash, invite_expires_at)
         VALUES ($1,$2,$3,$4,$5,$9,'PENDING',$6,NOW(),$7,$8) RETURNING *`,
        [crypto.randomUUID(), tenantId, userId, normalizedEmail, normalizedRole, actorId,
          hashToken(token), expiresAt, subRole || null]
      );
      membership = result.rows[0];
    }
    await audit(client, { tenantId, membershipId: membership.id, actorId, event, previousRole: existing?.role, newRole: normalizedRole,
      previousStatus: existing?.status, newStatus: 'PENDING', metadata: { email: normalizedEmail } });
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') { error.status = 409; error.message = 'Ya existe una invitación pendiente para este correo'; }
    throw error;
  } finally { client.release(); }

  let emailSent = false;
  try {
    const result = await sendInvitation({ email: normalizedEmail, token, tenantName, role: normalizedRole });
    emailSent = !result?.devMode;
  } catch (error) {
    console.error('[saasMembershipService] invitation email failed:', error.message);
  }
  return { membershipId: membership.id, email: normalizedEmail, role: normalizedRole, expiresAt: membership.invite_expires_at, emailSent };
}

async function accept({ token, user }) {
  if (!/^[0-9a-f]{32}$/i.test(String(token || ''))) {
    const error = new Error('Token de invitación inválido'); error.status = 400; throw error;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await setMembershipContext(client, null, user.id);
    const userEmail = String((user && user.email) || '').trim().toLowerCase();
    const { rows: lookupRows } = await client.query(
      `SELECT business_profile_id FROM memberships
        WHERE (invite_token_hash = $1 OR invite_token = $2) AND status IN ('PENDING','INVITED')
          AND (user_id = $3 OR (user_id IS NULL AND lower(invite_email) = $4)) LIMIT 1`,
      [hashToken(token), token, user.id, userEmail]
    );
    const tenantId = lookupRows[0]?.business_profile_id;
    if (!tenantId) { const error = new Error('La invitación no existe o ya fue aceptada'); error.status = 404; throw error; }
    await setMembershipContext(client, tenantId, user.id);
    await lockTenant(client, tenantId);
    const { rows } = await client.query(
      `SELECT m.*, bp.saas_plan, bp.provider_id AS tenant_owner_id FROM memberships m
         JOIN business_profiles bp ON bp.id = m.business_profile_id
        WHERE m.business_profile_id = $3 AND (m.invite_token_hash = $1 OR m.invite_token = $2) AND m.status IN ('PENDING','INVITED')
        FOR UPDATE OF m, bp`, [hashToken(token), token, tenantId]
    );
    const membership = rows[0];
    if (!membership || (membership.invite_expires_at && new Date(membership.invite_expires_at) <= new Date())) {
      const error = new Error('La invitación no existe, venció o ya fue aceptada'); error.status = 404; throw error;
    }
    const invitedEmail = String(membership.invite_email || '').toLowerCase();
    const currentEmail = String(user.email || '').trim().toLowerCase();
    if (invitedEmail && invitedEmail !== currentEmail) {
      const error = new Error('Inicia sesión con el correo al que se envió la invitación'); error.status = 403; throw error;
    }
    if (membership.user_id && Number(membership.user_id) !== Number(user.id)) {
      const error = new Error('Esta invitación pertenece a otra cuenta'); error.status = 403; throw error;
    }
    const { rows: duplicate } = await client.query(
      `SELECT id FROM memberships WHERE business_profile_id = $1 AND user_id = $2 AND id <> $3 AND status = 'ACTIVE' FOR UPDATE`,
      [membership.business_profile_id, user.id, membership.id]
    );
    if (duplicate.length) {
      const error = new Error('Ya tienes una membresía activa para este negocio'); error.status = 409; throw error;
    }
    const plan = String(membership.saas_plan || 'FREEMIUM').toUpperCase();
    if (!hasEntitlement(plan, 'TEAM_MANAGEMENT')) {
      const error = new Error('El plan actual no permite activar nuevos miembros del equipo.');
      error.status = 403;
      error.details = { code: 'TEAM_MANAGEMENT_NOT_INCLUDED', currentPlan: plan };
      throw error;
    }
    const maxSeats = usageMeteringService.getLimit(plan, 'TEAM_SEATS');
    if (maxSeats !== null) {
      // RLS intentionally hides the rest of the team from a pending invitee.
      // Count under the tenant owner's context, then restore the invitee before self-accept.
      await client.query("SELECT set_config('app.user_id', $1, true)", [String(membership.tenant_owner_id)]);
      const { rows: countRows } = await client.query(
        `SELECT COUNT(*)::int AS count FROM memberships
          WHERE business_profile_id = $1
            AND status IN ('ACTIVE','PENDING','INVITED')
            AND id <> $2`, [membership.business_profile_id, membership.id]
      );
      await client.query("SELECT set_config('app.user_id', $1, true)", [String(user.id)]);
      const current = Number(countRows[0]?.count || 0);
      if (current >= maxSeats) throw seatLimitError(current, maxSeats, plan);
    }
    await client.query("SELECT set_config('app.membership_accepting_id', $1, true)", [String(membership.id)]);
    const updated = await client.query(
      `UPDATE memberships SET user_id = $1, invite_email = lower($2), status = 'ACTIVE', accepted_at = NOW(),
           invite_token = NULL, invite_token_hash = NULL, invite_expires_at = NULL, updated_at = NOW()
        WHERE id = $3 RETURNING *`, [user.id, currentEmail, membership.id]
    );
    if (!updated.rows.length) {
      const error = new Error('No se pudo activar la invitación. Inicia sesión con el correo invitado e inténtalo de nuevo.');
      error.status = 403;
      throw error;
    }
    await audit(client, { tenantId: membership.business_profile_id, membershipId: membership.id, actorId: user.id,
      event: 'INVITATION_ACCEPTED', previousRole: membership.role, newRole: membership.role,
      previousStatus: membership.status, newStatus: 'ACTIVE' });
    await client.query('COMMIT');
    return updated.rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') { error.status = 409; error.message = 'Ya tienes una membresía en este negocio'; }
    throw error;
  } finally { client.release(); }
}

async function acceptLegacySalonInvitation({ token, user }) {
  const cleanToken = String(token || '').trim().toLowerCase();
  if (!/^[0-9a-f]{32}$/i.test(cleanToken)) {
    const error = new Error('Token de invitación inválido'); error.status = 400; throw error;
  }
  if (!Number.isSafeInteger(Number(user?.id)) || Number(user.id) <= 0) {
    const error = new Error('La sesión no tiene un usuario válido'); error.status = 401; throw error;
  }
  const tokenHash = hashToken(cleanToken);
  const currentEmail = String(user?.email || '').trim().toLowerCase();
  if (!currentEmail) { const error = new Error('La sesión no tiene un correo válido'); error.status = 401; throw error; }

  return tenantRouting.runAsSystem({ pool }, async (client) => {
    await client.query("SELECT set_config('app.user_id', $1, true)", [String(user.id)]);
    const { rows: inviteRows } = await client.query(
      `SELECT si.id, si.salon_id, si.email, si.sub_rol, si.creado_por, si.creado_at,
              s.business_profile_id, bp.saas_plan, bp.name AS business_name
         FROM salon_invitaciones si
         JOIN salones s ON s.id = si.salon_id
         JOIN business_profiles bp ON bp.id = s.business_profile_id
        WHERE si.token_invitacion = $1 AND si.usado = false AND si.expires_at > NOW()
        LIMIT 1`, [tokenHash]
    );
    const invitationInicial = inviteRows[0];
    if (!invitationInicial) {
      const error = new Error('La invitación es inválida, ya fue usada o ha expirado.'); error.status = 400; throw error;
    }
    const invitedEmail = String(invitationInicial.email || '').trim().toLowerCase();
    if (invitedEmail && invitedEmail !== currentEmail) {
      const error = new Error('Esta invitación pertenece a otra cuenta. Inicia sesión con el correo invitado.');
      error.status = 403; error.code = 'INVITATION_EMAIL_MISMATCH'; throw error;
    }
    if (!invitationInicial.business_profile_id) {
      const error = new Error('El salón no está vinculado a un perfil SaaS.'); error.status = 409; throw error;
    }

    // Canonical invitations, seat changes and legacy invitation acceptance
    // serialize on the same advisory lock for this SaaS profile.
    await lockTenant(client, invitationInicial.business_profile_id);
    await setMembershipContext(client, invitationInicial.business_profile_id, user.id);
    const { rows: lockedInvites } = await client.query(
      `SELECT si.id, si.salon_id, si.email, si.sub_rol, si.creado_por, si.creado_at,
              s.business_profile_id, bp.saas_plan, bp.name AS business_name
         FROM salon_invitaciones si
         JOIN salones s ON s.id = si.salon_id
         JOIN business_profiles bp ON bp.id = s.business_profile_id
        WHERE si.id = $1 AND si.token_invitacion = $2 AND si.usado = false AND si.expires_at > NOW()
        FOR UPDATE OF si`, [invitationInicial.id, tokenHash]
    );
    const invitation = lockedInvites[0];
    if (!invitation) { const error = new Error('La invitación es inválida, ya fue usada o ha expirado.'); error.status = 400; throw error; }
    if (String(invitation.email || '').trim().toLowerCase() !== currentEmail) {
      const error = new Error('Esta invitación pertenece a otra cuenta. Inicia sesión con el correo invitado.');
      error.status = 403; error.code = 'INVITATION_EMAIL_MISMATCH'; throw error;
    }

    const normalizedSubRole = String(invitation.sub_rol || '').trim().toUpperCase();
    const legacyRoleMap = {
      ADMINISTRADOR: 'ADMIN', ADMIN: 'ADMIN',
      RECEPCIONISTA: 'MANAGER', MANAGER: 'MANAGER',
      PRESTADOR_INDEPENDIENTE: 'MEMBER', EMPLEADO: 'MEMBER', MEMBER: 'MEMBER', VIEWER: 'VIEWER',
    };
    const role = legacyRoleMap[normalizedSubRole];
    if (!role || role === 'OWNER' || roleForSubRol(normalizedSubRole) === 'OWNER') {
      const error = new Error('El rol de la invitación ya no es válido. Solicita una nueva invitación.'); error.status = 409; throw error;
    }

    const plan = invitation.saas_plan || 'FREEMIUM';
    if (!hasEntitlement(plan, 'TEAM_MANAGEMENT')) {
      const error = new Error('El plan actual no permite activar nuevos miembros del equipo.');
      error.status = 403;
      error.details = { code: 'TEAM_MANAGEMENT_NOT_INCLUDED', currentPlan: String(plan).toUpperCase() };
      throw error;
    }

    await expireInvitations(client, invitation.business_profile_id, user.id);
    const { rows: existingRows } = await client.query(
      `SELECT id, status FROM memberships
        WHERE business_profile_id = $1 AND user_id = $2
        FOR UPDATE`, [invitation.business_profile_id, user.id]
    );
    if (existingRows.length) {
      const error = new Error('Ya existe una membresía para este usuario. Pide al propietario que gestione el acceso desde Equipo.');
      error.status = 409; throw error;
    }

    const { rows: countRows } = await client.query(
      `SELECT COUNT(*)::int AS count FROM memberships
        WHERE business_profile_id = $1 AND status IN ('ACTIVE','PENDING','INVITED')`, [invitation.business_profile_id]
    );
    const current = Number(countRows[0]?.count || 0);
    const maxSeats = usageMeteringService.getLimit(plan, 'TEAM_SEATS');
    if (maxSeats !== null && current >= maxSeats) {
      throw seatLimitError(current, maxSeats, plan);
    }

    const { rows: membershipRows } = await client.query(
      `INSERT INTO memberships
         (id, user_id, business_profile_id, role, sub_rol, status, invite_email,
          invited_by, invited_at, accepted_at, created_by_user_id)
       VALUES ($1,$2,$3,$4,$5,'ACTIVE',$6,$7,COALESCE($8,NOW()),NOW(),$7)
       RETURNING *`,
      [crypto.randomUUID(), user.id, invitation.business_profile_id, role, normalizedSubRole,
        invitedEmail || currentEmail, invitation.creado_por || null, invitation.creado_at || null]
    );
    const membership = membershipRows[0];
    const { rowCount } = await client.query(
      `UPDATE salon_invitaciones SET usado = true, updated_at = NOW()
        WHERE id = $1 AND usado = false RETURNING id`, [invitation.id]
    );
    if (rowCount !== 1) {
      const error = new Error('La invitación ya fue aceptada por otra solicitud.'); error.status = 409; throw error;
    }
    await audit(client, { tenantId: invitation.business_profile_id, membershipId: membership.id, actorId: user.id,
      event: 'INVITATION_ACCEPTED', previousRole: membership.role, newRole: membership.role,
      previousStatus: 'PENDING', newStatus: 'ACTIVE',
      metadata: { legacySalonInvitationId: String(invitation.id), businessName: invitation.business_name } });
    return { ...membership, salon_id: invitation.salon_id, sub_rol: normalizedSubRole };
  });
}

async function changeRole({ tenantId, memberId, actorId, role, subRole }) {
  const nextRole = String(role || '').toUpperCase();
  if (!VALID_ROLES.has(nextRole)) { const error = new Error('Rol inválido'); error.status = 400; throw error; }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await setMembershipContext(client, tenantId, actorId);
    const currentPlan = await readCurrentPlan(client, tenantId);
    requireTeamManagement(currentPlan, 'El plan actual no permite gestionar el equipo.');
    const { rows } = await client.query('SELECT * FROM memberships WHERE id = $1 AND business_profile_id = $2 FOR UPDATE', [memberId, tenantId]);
    const target = rows[0];
    if (!target) { const error = new Error('Miembro no encontrado'); error.status = 404; throw error; }
    if (target.role === 'OWNER') { const error = new Error('No se puede cambiar el rol del propietario'); error.status = 400; throw error; }
    if (Number(target.user_id) === Number(actorId)) { const error = new Error('No puedes cambiar tu propio rol'); error.status = 400; throw error; }
    const defaultLegacyRole = ({ ADMIN: 'ADMINISTRADOR', MANAGER: 'RECEPCIONISTA', MEMBER: 'EMPLEADO', VIEWER: 'EMPLEADO' })[nextRole];
    const legacyRole = String(subRole || defaultLegacyRole).trim().toUpperCase();
    if (subRole && roleForSubRol(legacyRole) !== nextRole) {
      const error = new Error('El subrol no corresponde al rol SaaS solicitado'); error.status = 400; throw error;
    }
    const updated = await client.query('UPDATE memberships SET role = $1, sub_rol = $2, updated_at = NOW() WHERE id = $3 RETURNING *', [nextRole, legacyRole, memberId]);
    await audit(client, { tenantId, membershipId: memberId, actorId, event: 'ROLE_CHANGED', previousRole: target.role, newRole: nextRole,
      previousStatus: target.status, newStatus: target.status });
    await client.query('COMMIT');
    return updated.rows[0];
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}

async function setStatus({ tenantId, memberId, actorId, status }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await setMembershipContext(client, tenantId, actorId);
    await lockTenant(client, tenantId);
    await expireInvitations(client, tenantId, actorId);
    const { rows } = await client.query('SELECT * FROM memberships WHERE id = $1 AND business_profile_id = $2 FOR UPDATE', [memberId, tenantId]);
    const target = rows[0];
    if (!target) { const error = new Error('Miembro o invitación no encontrados'); error.status = 404; throw error; }
    if (target.role === 'OWNER') { const error = new Error('No se puede suspender ni retirar al propietario'); error.status = 400; throw error; }
    if (Number(target.user_id) === Number(actorId)) { const error = new Error('No puedes retirarte desde esta pantalla'); error.status = 400; throw error; }
    const nextStatus = String(status || '').toUpperCase();
    if (!['ACTIVE', 'SUSPENDED', 'REMOVED'].includes(nextStatus)) {
      const error = new Error('Estado inválido. Usa ACTIVE, SUSPENDED o REMOVED.'); error.status = 400; throw error;
    }
    if (['PENDING', 'INVITED'].includes(target.status) && nextStatus !== 'REMOVED') {
      const error = new Error('Una invitación pendiente solo se puede cancelar.'); error.status = 409; throw error;
    }
    if (['REMOVED', 'REVOKED'].includes(target.status)) {
      const error = new Error('El miembro fue retirado; envía una nueva invitación para reactivarlo.'); error.status = 409; throw error;
    }
    if (target.status === nextStatus) {
      await client.query('COMMIT');
      return target;
    }
    if (nextStatus === 'ACTIVE' && target.status !== 'SUSPENDED') {
      const error = new Error('Solo se puede reactivar una membresía suspendida. Reenvía la invitación vencida o cancelada.');
      error.status = 409;
      throw error;
    }
    if (nextStatus === 'ACTIVE' && target.status === 'SUSPENDED') {
      const currentPlan = await readCurrentPlan(client, tenantId);
      requireTeamManagement(currentPlan, 'El plan actual no permite reactivar miembros del equipo.');
      const { rows: countRows } = await client.query(
        `SELECT COUNT(*)::int AS count FROM memberships WHERE business_profile_id = $1 AND status IN ('ACTIVE','PENDING','INVITED')`, [tenantId]
      );
      const maxSeats = usageMeteringService.getLimit(currentPlan, 'TEAM_SEATS');
      if (maxSeats !== null && countRows[0].count >= maxSeats) {
        throw seatLimitError(
          countRows[0].count,
          maxSeats,
          currentPlan,
          'Límite de asientos alcanzado para reactivar al miembro',
        );
      }
    }
    const updated = await client.query(
      `UPDATE memberships SET status = $1::text,
           invite_token = CASE WHEN $1::text = 'REMOVED' THEN NULL ELSE invite_token END,
           invite_token_hash = CASE WHEN $1::text = 'REMOVED' THEN NULL ELSE invite_token_hash END,
           invite_expires_at = CASE WHEN $1::text = 'REMOVED' THEN NULL ELSE invite_expires_at END,
           removed_at = CASE WHEN $1::text = 'REMOVED' THEN NOW() ELSE NULL END,
           removed_by = CASE WHEN $1::text = 'REMOVED' THEN $2::integer ELSE NULL END,
           updated_at = NOW() WHERE id = $3 RETURNING *`,
      [nextStatus, actorId, memberId]
    );
    const event = nextStatus === 'SUSPENDED' ? 'SUSPENDED'
      : nextStatus === 'ACTIVE' ? 'REACTIVATED'
      : ['PENDING', 'INVITED', 'EXPIRED'].includes(target.status) ? 'INVITATION_CANCELLED' : 'REMOVED';
    await audit(client, { tenantId, membershipId: memberId, actorId, event, previousRole: target.role, newRole: target.role,
      previousStatus: target.status, newStatus: nextStatus });
    await client.query('COMMIT');
    return updated.rows[0];
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}

async function resend({ tenantId, memberId, actorId, tenantName }) {
  const client = await pool.connect();
  let token;
  let invite;
  try {
    await client.query('BEGIN');
    await setMembershipContext(client, tenantId, actorId);
    await lockTenant(client, tenantId);
    const currentPlan = await readCurrentPlan(client, tenantId);
    requireTeamManagement(currentPlan, 'El plan actual no permite reenviar invitaciones al equipo.');
    await expireInvitations(client, tenantId, actorId);
    const { rows } = await client.query(
      `SELECT m.*, COALESCE(u.email, m.invite_email) AS email FROM memberships m
        LEFT JOIN LATERAL (
          SELECT info.email FROM app_saas_team_user_info($2) info WHERE info.user_id = m.user_id
        ) u ON TRUE
        WHERE m.id = $1 AND m.business_profile_id = $2 AND m.status IN ('PENDING','INVITED','EXPIRED') FOR UPDATE OF m`, [memberId, tenantId]
    );
    const target = rows[0];
    if (!target) { const error = new Error('Invitación pendiente no encontrada'); error.status = 404; throw error; }
    if (!target.email) { const error = new Error('La invitación no tiene correo asociado'); error.status = 409; throw error; }
    if (target.status === 'EXPIRED') {
      const { rows: countRows } = await client.query(
        `SELECT COUNT(*)::int AS count FROM memberships WHERE business_profile_id = $1 AND status IN ('ACTIVE','PENDING','INVITED')`, [tenantId]
      );
      const maxSeats = usageMeteringService.getLimit(currentPlan, 'TEAM_SEATS');
      if (maxSeats !== null && countRows[0].count >= maxSeats) {
        throw seatLimitError(
          countRows[0].count,
          maxSeats,
          currentPlan,
          'Límite de asientos alcanzado para reenviar la invitación',
        );
      }
    }
    token = crypto.randomBytes(16).toString('hex');
    const expiresAt = new Date(Date.now() + TOKEN_TTL_DAYS * 86400000);
    await client.query(
      `UPDATE memberships SET status = 'PENDING', invite_token = NULL, invite_token_hash = $1, invite_expires_at = $2,
          accepted_at = NULL, removed_at = NULL, removed_by = NULL, invited_at = NOW(), invited_by = $3,
          updated_at = NOW() WHERE id = $4`, [hashToken(token), expiresAt, actorId, memberId]
    );
    await audit(client, { tenantId, membershipId: memberId, actorId, event: 'INVITATION_RESENT', previousRole: target.role,
      newRole: target.role, previousStatus: target.status, newStatus: 'PENDING', metadata: { email: target.email } });
    invite = { email: target.email, role: target.role };
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  try { const result = await sendInvitation({ ...invite, token, tenantName }); return { emailSent: !result?.devMode }; }
  catch (error) { console.error('[saasMembershipService] resend email failed:', error.message); return { emailSent: false }; }
}

/**
 * Vista previa pública de una invitación (sin sesión): permite que la pantalla
 * de aceptación muestre el salón, el rol y el correo invitado antes de pedir
 * iniciar sesión o crear cuenta. Solo conoce el token (capacidad no adivinable).
 */
async function previewInvitation(rawToken) {
  const token = String(rawToken || '').trim().toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(token)) {
    const error = new Error('Código de invitación inválido'); error.status = 400; throw error;
  }
  const result = await tenantRouting.runAsSystem({ pool }, (client) => client.query(
    `SELECT m.status, m.role, m.sub_rol, m.invite_email, m.invite_expires_at,
            COALESCE(s.nombre_salon, bp.business_name, 'tu salón') AS salon_nombre
       FROM memberships m
       LEFT JOIN business_profiles bp ON bp.id = m.business_profile_id
       LEFT JOIN LATERAL (
         SELECT nombre_salon FROM salones
          WHERE business_profile_id = m.business_profile_id ORDER BY id LIMIT 1
       ) s ON TRUE
      WHERE m.invite_token_hash = $1 AND m.status IN ('PENDING','INVITED')
      LIMIT 1`,
    [hashToken(token)]
  ));
  const row = result.rows[0];
  if (!row) return { valid: false, status: 'not_found' };
  if (row.invite_expires_at && new Date(row.invite_expires_at) <= new Date()) {
    return { valid: false, status: 'expired' };
  }
  return {
    valid: true,
    status: 'pending',
    salon_nombre: row.salon_nombre,
    role: row.role,
    sub_rol: row.sub_rol || null,
    role_label: roleLabel(row.role, row.sub_rol),
    invited_email: row.invite_email ? String(row.invite_email).trim().toLowerCase() : null,
    invited_email_masked: maskEmail(row.invite_email),
    expires_at: row.invite_expires_at,
  };
}

module.exports = { VALID_ROLES, list, invite, accept, acceptLegacySalonInvitation, changeRole, setStatus, resend, previewInvitation, roleLabel };
