jest.mock('../config/db', () => ({ pool: { query: jest.fn() } }));

const { exportUserData, redactSecrets } = require('../services/privacyExportService');

describe('privacyExportService', () => {
  test('exports only rows linked directly to the authenticated subject', async () => {
    const calls = [];
    const query = jest.fn(async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('information_schema.columns')) {
        return { rows: [{ column_name: 'id' }, { column_name: 'email' }, { column_name: 'password_hash' }] };
      }
      return { rows: [{ record: { id: 41, email: 'qa@example.test', password_hash: 'must-not-export' } }] };
    });

    const result = await exportUserData(41, query);

    expect(result.subject.user_id).toBe('41');
    expect(result.sections.account).toEqual([{ id: 41, email: 'qa@example.test' }]);
    expect(JSON.stringify(result)).not.toContain('must-not-export');
    expect(calls[1].sql).toContain('"id"::text = $1');
    expect(calls[1].sql).toContain('to_jsonb(t) - $2::text[]');
    expect(calls[1].params).toEqual(['41', ['password_hash']]);
  });

  test('marks missing optional relations instead of querying them as data tables', async () => {
    const query = jest.fn(async () => ({ rows: [] }));
    const result = await exportUserData(41, query);

    expect(result.coverage[0]).toEqual({ table: 'usuarios', status: 'not_installed' });
    expect(query).toHaveBeenCalledTimes(Object.keys(require('../services/privacyExportService').EXPORT_MANIFEST).length);
  });

  test('includes allowlisted booking children through their foreign key', async () => {
    const query = jest.fn(async (sql, params) => {
      if (sql.includes('information_schema.columns')) {
        const table = params[0];
        const columns = {
          usuarios: ['id'],
          bookings: ['id', 'client_id', 'notes'],
          booking_productos: ['id', 'booking_id', 'api_token'],
        }[table] || [];
        return { rows: columns.map((column_name) => ({ column_name })) };
      }
      if (sql.includes('FROM "public"."usuarios"')) return { rows: [{ record: { id: 41 } }] };
      if (sql.includes('FROM "public"."bookings"')) return { rows: [{ record: { id: 88, client_id: 41, notes: 'QA booking' } }] };
      if (sql.includes('FROM "public"."booking_productos"')) {
        expect(params[0]).toEqual(['88']);
        expect(params[1]).toEqual(['api_token']);
        return { rows: [{ record: { id: 9, booking_id: 88, item: 'fixture' } }] };
      }
      return { rows: [] };
    });

    const result = await exportUserData(41, query);

    expect(result.sections.bookings).toEqual([{ id: 88, client_id: 41, notes: 'QA booking' }]);
    expect(result.sections.commerce).toEqual([{ id: 9, booking_id: 88, item: 'fixture' }]);
    expect(JSON.stringify(result)).not.toContain('api_token');
  });

  test('redacts nested credentials and tokens from exported JSON', () => {
    expect(redactSecrets({ profile: { name: 'QA', refresh_token: 'x' }, fcm_token: 'y' }))
      .toEqual({ profile: { name: 'QA' } });
  });
});
