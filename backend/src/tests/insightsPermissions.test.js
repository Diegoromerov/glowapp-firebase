'use strict';

// backend/src/tests/insightsPermissions.test.js
// Tests de permisos por rol en rutas BI (MANAGER vs DUEÑO)

const express = require('express');
const request = require('supertest');

let mockSubRol = 'MANAGER';

jest.mock('../routes/configRoutes', () => ({
  requireFlag: () => (_req, _res, next) => next(),
}));
jest.mock('../middleware/auth', () => ({
  authMiddleware: (req, _res, next) => {
    req.user = { id: 99, tenant_id: 't1' };
    next();
  },
}));
jest.mock('../middleware/ownerGuard', () => {
  const actual = jest.requireActual('../middleware/ownerGuard');
  return {
    ...actual,
    requireSalonRole: () => (req, _res, next) => {
      req.salonId = Number(req.params.salonId);
      req.salonMembership = { sub_rol: mockSubRol };
      next();
    },
  };
});

jest.mock('../services/insightOrchestrator', () => ({
  getActiveInsights: async () => [
    { id: 1, tipo: 'revenue', hallazgo: 'Financiero' },
    { id: 2, tipo: 'occupancy', hallazgo: 'Operativo' },
  ],
  getInsightDetail: async (id) => {
    if (id === 1) return { id: 1, tipo: 'revenue', hallazgo: 'Financiero' };
    if (id === 2) return { id: 2, tipo: 'occupancy', hallazgo: 'Operativo' };
    return null;
  },
  getReports: async () => [
    { id: 10, tipo: 'semanal' },
    { id: 11, tipo: 'mensual' },
  ],
}));

const salonRoutes = require('../routes/salonRoutes');

const app = express();
app.use(express.json());
app.use('/api/salon', salonRoutes);

describe('BI permissions — MANAGER vs DUENO', () => {
  test('MANAGER solo lista insights operativos y recibe 403 en detalle financiero', async () => {
    mockSubRol = 'MANAGER';

    const listRes = await request(app).get('/api/salon/21/insights');
    expect(listRes.status).toBe(200);
    expect(listRes.body.insights).toHaveLength(1);
    expect(listRes.body.insights[0].tipo).toBe('occupancy');

    const finRes = await request(app).get('/api/salon/21/insights/1');
    expect(finRes.status).toBe(403);

    const opRes = await request(app).get('/api/salon/21/insights/2');
    expect(opRes.status).toBe(200);
    expect(opRes.body.insight.tipo).toBe('occupancy');
  });

  test('DUENO accede a todos los insights (financieros y operativos)', async () => {
    mockSubRol = 'DUEÑO';

    const listRes = await request(app).get('/api/salon/21/insights');
    expect(listRes.status).toBe(200);
    expect(listRes.body.insights).toHaveLength(2);

    const finRes = await request(app).get('/api/salon/21/insights/1');
    expect(finRes.status).toBe(200);
  });
});
