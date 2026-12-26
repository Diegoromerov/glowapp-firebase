// backend/src/tests/auraSalonRoutes.test.js
//
// Configuración de la superficie HTTP de «Aura en el salón»: interruptor de
// emergencia (feature flag) en las 4 rutas y rate limit por usuario en ask y
// confirm. Sin esto la barra no se puede apagar sin desplegar ni tiene tope.

'use strict';

jest.mock('../routes/configRoutes', () => ({
  requireFlag: (nombre) => {
    const fn = (req, res, next) => next();
    fn.__flag = nombre;
    return fn;
  },
}));

jest.mock('../middleware/rateLimiter', () => ({
  rateLimitByUser: (opts) => {
    const fn = (req, res, next) => next();
    fn.__rate = opts;
    return fn;
  },
}));

jest.mock('../controllers/auraSalonController', () => ({
  askAura: function askAura() {},
  confirmAura: function confirmAura() {},
  getFaq: function getFaq() {},
  putFaq: function putFaq() {},
}));

const router = require('../routes/salonRoutes');

function capaDe(path, method) {
  const capa = router.stack.find(
    (l) => l.route && l.route.path === path && l.route.methods[method]
  );
  expect(capa).toBeTruthy();
  return capa.route.stack.map((s) => s.handle);
}

describe('Rutas de Aura del salón — flag y rate limit', () => {
  test('POST ask: flag aura_salon primero, rate limit 30/min y handler de Aura', () => {
    const handles = capaDe('/:salonId/aura/ask', 'post');
    expect(handles[0].__flag).toBe('aura_salon');
    const rate = handles.find((h) => h.__rate);
    expect(rate.__rate).toMatchObject({ windowMs: 60000, max: 30 });
    expect(handles[handles.length - 1].name).toBe('askAura');
  });

  test('POST confirm: flag aura_salon y rate limit 20/min', () => {
    const handles = capaDe('/:salonId/aura/confirm', 'post');
    expect(handles[0].__flag).toBe('aura_salon');
    const rate = handles.find((h) => h.__rate);
    expect(rate.__rate).toMatchObject({ windowMs: 60000, max: 20 });
    expect(handles[handles.length - 1].name).toBe('confirmAura');
  });

  test('GET y PUT faq: flag aura_salon presente sin rate limit extra', () => {
    const getHandles = capaDe('/:salonId/aura/faq', 'get');
    const putHandles = capaDe('/:salonId/aura/faq', 'put');
    expect(getHandles[0].__flag).toBe('aura_salon');
    expect(putHandles[0].__flag).toBe('aura_salon');
    expect(getHandles.some((h) => h.__rate)).toBe(false);
    expect(putHandles.some((h) => h.__rate)).toBe(false);
  });
});
