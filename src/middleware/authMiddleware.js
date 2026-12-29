const jwt = require('jsonwebtoken');
const pool = require('../config/db');
const { fail } = require('../utils/response');

async function authenticateToken(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!token) {
    return fail(res, 'Token autentikasi tidak ditemukan', 401);
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_ACCESS_SECRET);
    const [rows] = await pool.query(
      'SELECT id, no_anggota, nama_lengkap, email, role, status FROM users WHERE id = ? LIMIT 1',
      [payload.sub]
    );
    if (!rows.length) {
      return fail(res, 'Pengguna tidak ditemukan', 401);
    }
    if (rows[0].status !== 'aktif') {
      return fail(res, 'Akun pengguna belum aktif atau dinonaktifkan', 403);
    }

    req.user = rows[0];
    next();
  } catch (err) {
    return fail(res, 'Access token tidak valid atau sudah kedaluwarsa', 401);
  }
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return fail(res, 'Akses ditolak untuk peran Anda', 403);
    }
    next();
  };
}

module.exports = { authenticateToken, requireRole };