// backend/src/tests/testAuthHelpers.js
// Helpers de autenticación para tests unitarios
const jwt = require('jsonwebtoken');
const { getJwtSecret } = require('../config/jwt');

/**
 * Genera un JWT de acceso para tests.
 * @param {number} userId
 * @param {'client'|'provider'|'salon'|'admin'} role
 * @returns {string}
 */
function generateToken(userId, role) {
  const payload = { id: userId, role };
  return jwt.sign(payload, getJwtSecret(), { expiresIn: '1h' });
}

/**
 * Genera un JWT de admin para tests.
 * @param {number} adminId
 * @returns {string}
 */
function generateAdminToken(adminId) {
  const payload = { id: adminId, email: 'admin@test.com', role: 'admin' };
  return jwt.sign(payload, getJwtSecret(), { expiresIn: '1h' });
}

module.exports = { generateToken, generateAdminToken };