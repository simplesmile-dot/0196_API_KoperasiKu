const express = require('express');
const bcrypt = require('bcrypt');
const pool = require('../config/db');
const { authenticateToken } = require('../middleware/authMiddleware');
const { ok, fail } = require('../utils/response');

const router = express.Router();
router.use(authenticateToken);

router.get('/', async (req, res) => {
  const [rows] = await pool.query(
    'SELECT id, no_anggota, nama_lengkap, email, no_hp, alamat, nik, tanggal_bergabung, role, status FROM users WHERE id = ? LIMIT 1',
    [req.user.id]
  );
  return ok(res, 'Profil berhasil diambil', rows[0]);
});

router.put('/', async (req, res) => {
  const { nama_lengkap, no_hp, alamat } = req.body;
  if (!nama_lengkap || !no_hp || !alamat) {
    return fail(res, 'Nama lengkap, no HP, dan alamat wajib diisi', 400);
  }

  await pool.query(
    'UPDATE users SET nama_lengkap = ?, no_hp = ?, alamat = ? WHERE id = ?',
    [String(nama_lengkap).trim(), String(no_hp).trim(), String(alamat).trim(), req.user.id]
  );

  const [rows] = await pool.query(
    'SELECT id, no_anggota, nama_lengkap, email, no_hp, alamat, nik, tanggal_bergabung, role, status FROM users WHERE id = ? LIMIT 1',
    [req.user.id]
  );
  return ok(res, 'Profil berhasil diperbarui', rows[0]);
});

router.put('/password', async (req, res) => {
  const { password_lama, password_baru } = req.body;
  if (!password_lama || !password_baru || String(password_baru).length < 8) {
    return fail(res, 'Kata sandi lama wajib diisi dan kata sandi baru minimal 8 karakter', 400);
  }

  const [rows] = await pool.query('SELECT password_hash FROM users WHERE id = ? LIMIT 1', [req.user.id]);
  const valid = await bcrypt.compare(String(password_lama), rows[0].password_hash);
  if (!valid) {
    return fail(res, 'Kata sandi lama tidak sesuai', 400);
  }

  const newHash = await bcrypt.hash(String(password_baru), 10);
  await pool.query('UPDATE users SET password_hash = ? WHERE id = ?', [newHash, req.user.id]);
  await pool.query('UPDATE refresh_tokens SET revoked = 1 WHERE user_id = ?', [req.user.id]);

  return ok(res, 'Kata sandi berhasil diperbarui dan sesi lama dicabut');
});

module.exports = router;