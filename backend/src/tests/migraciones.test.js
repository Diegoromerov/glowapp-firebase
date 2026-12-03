// Ítem 78 — las migraciones fallidas dejan de ser invisibles.
//
// Antes, un fallo se registraba con `warn` («ya existía o error idempotente») y
// no se contaba: una migración rota se reintentaba en cada arranque sin alarma.
// Aquí se fija el estado que ahora se publica en /api/health y la invariante que
// ya causó un incidente: los `.down.sql` nunca se aplican en un arranque.
const {
  obtenerEstadoMigraciones,
  esMigracionAplicable,
} = require('../config/migrationRunner');
const fs = require('fs');
const path = require('path');

describe('estado de migraciones', () => {
  test('expone los contadores y la marca de tiempo', () => {
    const e = obtenerEstadoMigraciones();
    expect(e).toEqual(
      expect.objectContaining({
        aplicadas: expect.any(Number),
        omitidas: expect.any(Number),
        fallidas: expect.any(Number),
        archivos_fallidos: expect.any(Array),
      }),
    );
    expect(Object.keys(e)).toEqual(
      expect.arrayContaining(['ejecutada_en', 'aplicadas', 'omitidas', 'fallidas', 'archivos_fallidos']),
    );
  });

  test('devuelve una copia: mutar el resultado no altera el estado real', () => {
    const a = obtenerEstadoMigraciones();
    a.archivos_fallidos.push('inventada.sql');
    a.fallidas = 99;
    const b = obtenerEstadoMigraciones();
    expect(b.archivos_fallidos).not.toContain('inventada.sql');
    expect(b.fallidas).not.toBe(99);
  });

  test('los rollbacks .down.sql nunca son aplicables en un arranque', () => {
    expect(esMigracionAplicable('035_algo.sql')).toBe(true);
    expect(esMigracionAplicable('035_algo.down.sql')).toBe(false);
    expect(esMigracionAplicable('notas.txt')).toBe(false);
  });

  test('la migración que rechaza sesiones de usuarios inactivos forma parte del arranque', () => {
    const filename = '210_reject_inactive_users_for_existing_tokens.sql';
    const filepath = path.join(__dirname, '../../migrations', filename);
    expect(esMigracionAplicable(filename)).toBe(true);
    const sql = fs.readFileSync(filepath, 'utf8');
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION app_usuario_identidad/i);
    expect(sql).toMatch(/u\.is_active\s+IS NOT FALSE/i);
  });

  test('la migración Firebase usa una identidad externa aislada y solo expone resolución limitada', () => {
    const filename = '212_firebase_identity_resolution.sql';
    const filepath = path.join(__dirname, '../../migrations', filename);
    expect(esMigracionAplicable(filename)).toBe(true);
    const sql = fs.readFileSync(filepath, 'utf8');
    expect(sql).toMatch(/UNIQUE\s*\(issuer,\s*subject\)/i);
    expect(sql).toMatch(/SECURITY DEFINER/i);
    expect(sql).toMatch(/REVOKE ALL ON TABLE public\.usuario_auth_identities FROM PUBLIC/i);
    expect(sql).toMatch(/identity\.subject = p_subject/i);
    expect(sql).toMatch(/u\.is_active IS NOT FALSE/i);
    expect(sql).not.toMatch(/lower\s*\(\s*u\.email|WHERE\s+.*email\s*=/i);
  });

  test('la migración de alta Firebase es transaccional por UID y no enlaza por correo', () => {
    const filename = '213_firebase_client_registration.sql';
    const filepath = path.join(__dirname, '../../migrations', filename);
    expect(esMigracionAplicable(filename)).toBe(true);
    const sql = fs.readFileSync(filepath, 'utf8');
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.app_register_firebase_client/i);
    expect(sql).toMatch(/SECURITY DEFINER/i);
    expect(sql).toMatch(/WHERE ai\.provider = 'FIREBASE'/i);
    expect(sql).toMatch(/ai\.subject = p_subject/i);
    expect(sql).toMatch(/lower\(u\.email\) = lower\(p_email\)/i);
    expect(sql).toMatch(/INSERT INTO public\.user_consents/i);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.app_register_firebase_client/i);
    expect(sql).not.toMatch(/UPDATE\s+public\.usuario_auth_identities[\s\S]*email_snapshot\s*=\s*p_email/i);
  });

  test('la outbox del borrado Firebase es privada y reintentable', () => {
    const filename = '214_firebase_account_deletion_outbox.sql';
    const filepath = path.join(__dirname, '../../migrations', filename);
    expect(esMigracionAplicable(filename)).toBe(true);
    const sql = fs.readFileSync(filepath, 'utf8');
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.firebase_account_deletion_outbox/i);
    expect(sql).toMatch(/firebase_uid VARCHAR\(128\) NOT NULL UNIQUE/i);
    expect(sql).toMatch(/REVOKE ALL ON TABLE public\.firebase_account_deletion_outbox FROM PUBLIC/i);
    expect(sql).toMatch(/GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.firebase_account_deletion_outbox TO app_system/i);
  });
});
