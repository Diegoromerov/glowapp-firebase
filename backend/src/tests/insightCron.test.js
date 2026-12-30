'use strict';

// backend/src/tests/insightCron.test.js
// Tests para endpoints internos de jobs (pg_cron)

const request = require('supertest');
const express = require('express');

// Mock COMPLETO de todos los módulos ANTES de importar routes
jest.mock('../services/insightOrchestrator', () => ({
  generateInsights: jest.fn().mockResolvedValue([
    { id: 1, tipo: 'revenue', severidad: 'oportunidad', hallazgo: 'Test insight' }
  ]),
  getReports: jest.fn().mockResolvedValue([]),
  generateReport: jest.fn().mockResolvedValue({ reportId: 1, pdfPath: '/tmp/test.pdf' }),
  closeLoop: jest.fn().mockResolvedValue(3),
}));

jest.mock('../services/pushNotificationService', () => ({
  pushNotificationService: {
    enviarATodosDelSalon: jest.fn().mockResolvedValue({ enviados: 2 }),
  },
}));

jest.mock('../services/whatsappOutboxService', () => ({
  whatsappOutboxService: {
    encolarPlantilla: jest.fn().mockResolvedValue({ success: true }),
  },
}));

jest.mock('../services/salonAnalyticsService', () => ({
  runGetRevenueBreakdown: jest.fn().mockResolvedValue({}),
  runGetOccupancyHeatmap: jest.fn().mockResolvedValue({}),
  runGetStaffPerformance: jest.fn().mockResolvedValue({}),
  runGetClientRetention: jest.fn().mockResolvedValue({}),
  runGetInventoryHealth: jest.fn().mockResolvedValue({}),
  runGetCashFlow: jest.fn().mockResolvedValue({}),
  runGetServiceProfitability: jest.fn().mockResolvedValue({}),
  runGetGapAnalysis: jest.fn().mockResolvedValue({}),
  runGetCrossSellMetrics: jest.fn().mockResolvedValue({}),
}));

jest.mock('../config/db', () => ({
  pool: {
    query: jest.fn().mockResolvedValue({ rows: [] }),
  },
  systemPool: {},
}));

jest.mock('../config/tenantRouting', () => ({
  runAsSystem: jest.fn((opts, fn) => fn({ query: jest.fn().mockResolvedValue({ rows: [] }) })),
}));

// Mock de los jobs para que no fallen
jest.mock('../jobs/insightCron', () => ({
  insightDailyJob: jest.fn().mockResolvedValue({
    procesados: 5,
    insightsGenerados: 12,
    notificacionesEnviadas: 8,
    duracion: '2.3',
  }),
  insightWeeklyJob: jest.fn().mockResolvedValue({
    procesados: 5,
    reportesGenerados: 5,
    whatsappsEnviados: 5,
    emailsEnviados: 5,
    duracion: '5.1',
  }),
  insightMonthlyJob: jest.fn().mockResolvedValue({
    procesados: 5,
    duracion: '3.2',
  }),
  loopClosureJob: jest.fn().mockResolvedValue({
    cerrados: 3,
    duracion: '1.5',
  }),
  cleanupExpiredInsightsJob: jest.fn().mockResolvedValue({
    expirados: 2,
    duracion: '0.5',
  }),
}));

const salonRoutes = require('../routes/salonRoutes');

const app = express();
app.use(express.json());
app.use('/api', salonRoutes);

describe('Internal Job Endpoints', () => {
  const CRON_SECRET = 'test-secret';

  beforeAll(() => {
    process.env.CRON_SECRET = CRON_SECRET;
    process.env.JWT_SECRET = 'test-secret';
    process.env.BIOMETRIC_ENCRYPTION_KEY = 'test-key-32-chars-long-enough';
  });

  test('POST /internal/jobs/insight-daily sin auth → 401', async () => {
    const res = await request(app).post('/api/internal/jobs/insight-daily').send({});
    expect(res.status).toBe(401);
    expect(res.body.error).toContain('Invalid cron secret');
  });

  test('POST /internal/jobs/insight-daily con secret correcto → 200', async () => {
    const res = await request(app)
      .post('/api/internal/jobs/insight-daily')
      .set('Authorization', `Bearer ${CRON_SECRET}`)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body).toHaveProperty('procesados');
    expect(res.body).toHaveProperty('insightsGenerados');
    expect(res.body).toHaveProperty('notificacionesEnviadas');
  });

  test('POST /internal/jobs/insight-weekly con secret correcto → 200', async () => {
    const res = await request(app)
      .post('/api/internal/jobs/insight-weekly')
      .set('Authorization', `Bearer ${CRON_SECRET}`)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  test('POST /internal/jobs/insight-monthly con secret correcto → 200', async () => {
    const res = await request(app)
      .post('/api/internal/jobs/insight-monthly')
      .set('Authorization', `Bearer ${CRON_SECRET}`)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  test('POST /internal/jobs/insight-loop con diasAtras personalizado → 200', async () => {
    const res = await request(app)
      .post('/api/internal/jobs/insight-loop')
      .set('Authorization', `Bearer ${CRON_SECRET}`)
      .send({ diasAtras: 30 });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  test('POST /internal/jobs/insight-cleanup → 200', async () => {
    const res = await request(app)
      .post('/api/internal/jobs/insight-cleanup')
      .set('Authorization', `Bearer ${CRON_SECRET}`)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });
});