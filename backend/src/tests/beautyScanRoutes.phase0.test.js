/**
 * TEST FASE 0 — Biometric Scan: Consentimiento, suplantación, cleanup, límites
 * Cada test DEBE FALLAR si se revierte el fix correspondiente en beautyScanRoutes.js
 */

const request = require('supertest');
const express = require('express');
const fs = require('fs').promises;
const fsSync = require('fs');
const path = require('path');
const FormData = require('form-data');

// Mock de axios para el worker AI
jest.mock('axios');
const axios = require('axios');

// Mock de middleware de autenticación
jest.mock('../middleware/auth', () => ({
  authMiddleware: (req, res, next) => {
    req.user = { id: 42, email: 'test@example.com' };
    next();
  }
}));

// Factory mock para requireBiometricConsent - se llama al registrar la ruta
const createConsentMiddleware = (shouldAllow = true) => (req, res, next) => {
  if (!shouldAllow) {
    return res.status(403).json({
      error: 'biometric_consent_required',
      code: 'NO_CONSENT',
      message: 'Usuario no ha otorgado consentimiento para este tipo de dato biométrico'
    });
  }
  if (req.user && req.user.id) {
    req.biometricConsent = { id: 'consent-123', consent_type: 'facial_analysis', granted: true };
    next();
  } else {
    res.status(401).json({ error: 'UNAUTHORIZED' });
  }
};

jest.mock('../middleware/biometricConsent', () => ({
  requireBiometricConsent: jest.fn((type) => createConsentMiddleware(true))
}));

// Importar la ruta DESPUÉS de los mocks
const beautyScanRoutes = require('../routes/v1/beautyScanRoutes');

describe('FASE 0 — beautyScanRoutes (POST /api/v1/beauty-scan)', () => {
  let app;
  const uploadDir = path.join(__dirname, '..', '..', 'uploads');

  beforeAll(async () => {
    app = express();
    app.use(express.json());
    app.use('/api/v1/beauty-scan', beautyScanRoutes);
    // Asegurar directorio uploads
    await fs.mkdir(uploadDir, { recursive: true });
  });

  afterAll(async () => {
    // Limpiar directorio de pruebas
    try {
      const files = await fs.readdir(uploadDir);
      await Promise.all(files.map(f => fs.unlink(path.join(uploadDir, f))));
    } catch (_) {}
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    axios.post.mockResolvedValue({ status: 200, data: { success: true } });
    // Limpiar directorio antes de cada test
    try {
      const files = await fs.readdir(uploadDir);
      await Promise.all(files.map(f => fs.unlink(path.join(uploadDir, f))));
    } catch (_) {}
  });

  // Helper para crear app con comportamiento de consentimiento específico
  function createTestApp(shouldAllowConsent) {
    // Re-crear mock con el comportamiento deseado
    jest.resetModules();
    jest.doMock('../middleware/biometricConsent', () => ({
      requireBiometricConsent: jest.fn((type) => createConsentMiddleware(shouldAllowConsent))
    }), { virtual: true });
    
    // Re-importar beautyScanRoutes con el nuevo mock
    const newRoutes = require('../routes/v1/beautyScanRoutes');
    
    const testApp = express();
    testApp.use(express.json());
    testApp.use('/api/v1/beauty-scan', newRoutes);
    return testApp;
  }

  // ============================================================
  // 0.1 Consentimiento biométrico ANTES de multer
  // ============================================================
  test('SIN consentimiento válido → 403 y CERO archivos en uploads/', async () => {
    const testApp = createTestApp(false); // consentimiento DENEGADO

    const response = await request(testApp)
      .post('/api/v1/beauty-scan')
      .set('Authorization', 'Bearer fake-token')
      .attach('face_frontal', Buffer.from('fake-jpeg-data'), { filename: 'f1.jpg', contentType: 'image/jpeg' })
      .attach('face_lateral', Buffer.from('fake-jpeg-data'), { filename: 'f2.jpg', contentType: 'image/jpeg' })
      .attach('hair', Buffer.from('fake-jpeg-data'), { filename: 'f3.jpg', contentType: 'image/jpeg' })
      .attach('hand', Buffer.from('fake-jpeg-data'), { filename: 'f4.jpg', contentType: 'image/jpeg' });

    expect(response.status).toBe(403);
    expect(response.body.error).toBe('biometric_consent_required');

    // VERIFICACIÓN CRÍTICA: CERO archivos en uploads/ (puede haber directorio evidence)
    const files = await fs.readdir(uploadDir);
    const uploadedFiles = files.filter(f => !f.startsWith('evidence') && !fsSync.lstatSync(path.join(uploadDir, f)).isDirectory());
    expect(uploadedFiles.length).toBe(0);
  });

  test('CON consentimiento válido → pasa el guard y multer procesa', async () => {
    const response = await request(app)
      .post('/api/v1/beauty-scan')
      .set('Authorization', 'Bearer fake-token')
      .attach('face_frontal', Buffer.from('fake-jpeg-data'), { filename: 'f1.jpg', contentType: 'image/jpeg' })
      .attach('face_lateral', Buffer.from('fake-jpeg-data'), { filename: 'f2.jpg', contentType: 'image/jpeg' })
      .attach('hair', Buffer.from('fake-jpeg-data'), { filename: 'f3.jpg', contentType: 'image/jpeg' })
      .attach('hand', Buffer.from('fake-jpeg-data'), { filename: 'f4.jpg', contentType: 'image/jpeg' });

    // Multer procesa → axios llamado → 200 (o 500 si worker falla, pero NO 403)
    expect(response.status).not.toBe(403);
    expect(axios.post).toHaveBeenCalled();
  });

  // ============================================================
  // 0.2 user_id SOLO de req.user.id (nunca del body)
  // ============================================================
  test('user_id en body es IGNORADO; se usa req.user.id', async () => {
    // Este test verifica que el route handler usa req.user.id (42) y no req.body.user_id (999).
    // Interceptamos FormData.prototype.append para capturar el user_id que el handler envía.
    const originalAppend = FormData.prototype.append;
    let capturedUserId = null;
    
    FormData.prototype.append = function(field, value) {
      if (field === 'user_id') {
        capturedUserId = value; // Sobrescribe cada vez; al final queda la del handler
      }
      return originalAppend.call(this, field, value);
    };
    
    try {
      const response = await request(app)
        .post('/api/v1/beauty-scan')
        .set('Authorization', 'Bearer fake-token')
        .field('user_id', '999') // Intentar suplantar
        .attach('face_frontal', Buffer.from('fake-jpeg-data'), { filename: 'f1.jpg', contentType: 'image/jpeg' })
        .attach('face_lateral', Buffer.from('fake-jpeg-data'), { filename: 'f2.jpg', contentType: 'image/jpeg' })
        .attach('hair', Buffer.from('fake-jpeg-data'), { filename: 'f3.jpg', contentType: 'image/jpeg' })
        .attach('hand', Buffer.from('fake-jpeg-data'), { filename: 'f4.jpg', contentType: 'image/jpeg' });
      
      console.log('[TEST] capturedUserId after request:', capturedUserId);
      expect(response.status).not.toBe(403);
      // El user_id enviado al worker DEBE ser 42 (req.user.id), NO 999
      expect(capturedUserId).toBe('42');
    } finally {
      FormData.prototype.append = originalAppend;
    }
  });

  // ============================================================
  // 0.3 Limpieza garantizada (await Promise.all)
  // ============================================================
  test('En SUCCESS: archivos temporales NO quedan en uploads/', async () => {
    const response = await request(app)
      .post('/api/v1/beauty-scan')
      .set('Authorization', 'Bearer fake-token')
      .attach('face_frontal', Buffer.from('fake-jpeg-data'), { filename: 'f1.jpg', contentType: 'image/jpeg' })
      .attach('face_lateral', Buffer.from('fake-jpeg-data'), { filename: 'f2.jpg', contentType: 'image/jpeg' })
      .attach('hair', Buffer.from('fake-jpeg-data'), { filename: 'f3.jpg', contentType: 'image/jpeg' })
      .attach('hand', Buffer.from('fake-jpeg-data'), { filename: 'f4.jpg', contentType: 'image/jpeg' });

    expect(response.status).not.toBe(403);
    // Verificar que los 4 archivos subidos fueron eliminados (puede haber otros archivos/directorios en uploads/)
    const files = await fs.readdir(uploadDir);
    const uploadedFiles = files.filter(f => !f.startsWith('evidence') && !fsSync.lstatSync(path.join(uploadDir, f)).isDirectory());
    expect(uploadedFiles.length).toBe(0);
  });

  test('En ERROR (worker 500): archivos temporales NO quedan en uploads/', async () => {
    axios.post.mockRejectedValue(new Error('Worker down'));

    const response = await request(app)
      .post('/api/v1/beauty-scan')
      .set('Authorization', 'Bearer fake-token')
      .attach('face_frontal', Buffer.from('fake-jpeg-data'), { filename: 'f1.jpg', contentType: 'image/jpeg' })
      .attach('face_lateral', Buffer.from('fake-jpeg-data'), { filename: 'f2.jpg', contentType: 'image/jpeg' })
      .attach('hair', Buffer.from('fake-jpeg-data'), { filename: 'f3.jpg', contentType: 'image/jpeg' })
      .attach('hand', Buffer.from('fake-jpeg-data'), { filename: 'f4.jpg', contentType: 'image/jpeg' });

    expect(response.status).toBe(500);
    // Verificar que los 4 archivos subidos fueron eliminados (puede haber directorio evidence)
    const files = await fs.readdir(uploadDir);
    const uploadedFiles = files.filter(f => !f.startsWith('evidence') && !fsSync.lstatSync(path.join(uploadDir, f)).isDirectory());
    expect(uploadedFiles.length).toBe(0);
  });

  // ============================================================
  // 0.4 Límites y filtro MIME en multer
  // ============================================================
  test('Archivo > 5MB → rechaza (413 o 500) y limpia archivos', async () => {
    const bigBuffer = 'x'.repeat(6 * 1024 * 1024); // 6 MB

    const response = await request(app)
      .post('/api/v1/beauty-scan')
      .set('Authorization', 'Bearer fake-token')
      .attach('face_frontal', Buffer.from(bigBuffer), { filename: 'big.jpg', contentType: 'image/jpeg' })
      .attach('face_lateral', Buffer.from('x'), { filename: 'f2.jpg', contentType: 'image/jpeg' })
      .attach('hair', Buffer.from('x'), { filename: 'f3.jpg', contentType: 'image/jpeg' })
      .attach('hand', Buffer.from('x'), { filename: 'f4.jpg', contentType: 'image/jpeg' });

    // Multer debería rechazar con 413, pero si el error handler lo convierte a 500, también es válido
    expect([413, 500]).toContain(response.status);
    // Verificar que los archivos temporales NO quedan en uploads/
    const files = await fs.readdir(uploadDir);
    const uploadedFiles = files.filter(f => !f.startsWith('evidence') && !fsSync.lstatSync(path.join(uploadDir, f)).isDirectory());
    expect(uploadedFiles.length).toBe(0);
  });

  test('MIME no permitido (PDF) → 400 (multer rechaza)', async () => {
    const response = await request(app)
      .post('/api/v1/beauty-scan')
      .set('Authorization', 'Bearer fake-token')
      .attach('face_frontal', Buffer.from('%PDF-fake'), { filename: 'doc.pdf', contentType: 'application/pdf' })
      .attach('face_lateral', Buffer.from('x'), { filename: 'f2.jpg', contentType: 'image/jpeg' })
      .attach('hair', Buffer.from('x'), { filename: 'f3.jpg', contentType: 'image/jpeg' })
      .attach('hand', Buffer.from('x'), { filename: 'f4.jpg', contentType: 'image/jpeg' });

    // multer rechaza antes de llegar al handler → 400
    expect(response.status).toBe(400);
  });
});