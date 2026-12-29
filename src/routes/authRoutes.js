const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const pool = require('../config/db');
const { authenticateToken } = require('../middleware/authMiddleware');
const { ok, fail } = require('../utils/response');

const router = express.Router();

function signAccessToken(user) {
  return jwt.sign(
    { sub: user.id, role: user.role },
    process.env.JWT_ACCESS_SECRET,
    { expiresIn: process.env.JWT_ACCESS_EXPIRES || '1h' }
  );
}

function signRefreshToken(user) {
  return jwt.sign(
    { sub: user.id, role: user.role, nonce: `${Date.now()}-${Math.random()}` },
    process.env.JWT_REFRESH_SECRET,
    { expiresIn: `${process.env.JWT_REFRESH_EXPIRES_DAYS || 7}d` }
  );
}

router.post('/register', async (req, res) => {
  try {
    const { nama_lengkap, email, no_hp, alamat, password, password_confirmation } = req.body;
    if (!nama_lengkap || !email || !no_hp || !alamat || !password) {
      return fail(res, 'Nama lengkap, email, no HP, alamat, dan kata sandi wajib diisi', 400);
    }
    if (String(password).length < 8) {
      return fail(res, 'Kata sandi minimal 8 karakter', 400);
    }
    if (password_confirmation !== undefined && password !== password_confirmation) {
      return fail(res, 'Konfirmasi kata sandi tidak cocok', 400);
    }

    const [existing] = await pool.query('SELECT id FROM users WHERE email = ? LIMIT 1', [String(email).trim()]);
    if (existing.length) {
      return fail(res, 'Email sudah terdaftar', 409);
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    const [result] = await pool.query(
      `INSERT INTO users (nama_lengkap, email, no_hp, alamat, password_hash, role, status)
       VALUES (?, ?, ?, ?, ?, 'anggota', 'menunggu')`,
      [String(nama_lengkap).trim(), String(email).trim().toLowerCase(), String(no_hp).trim(), String(alamat).trim(), passwordHash]
    );

    return ok(res, 'Pendaftaran berhasil. Menunggu aktivasi Pengurus.', {
      id: result.insertId,
      nama_lengkap: String(nama_lengkap).trim(),
      email: String(email).trim().toLowerCase(),
      no_hp: String(no_hp).trim(),
      alamat: String(alamat).trim(),
      role: 'anggota',
      status: 'menunggu',
    }, 201);
  } catch (err) {
    return fail(res, err.message || 'Gagal mendaftar', 500);
  }
});

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return fail(res, 'Email dan kata sandi wajib diisi', 400);
    }

    const [rows] = await pool.query('SELECT * FROM users WHERE email = ? LIMIT 1', [String(email).trim().toLowerCase()]);
    if (!rows.length) {
      return fail(res, 'Email atau kata sandi salah', 401);
    }

    const user = rows[0];
    const match = await bcrypt.compare(String(password), user.password_hash);
    if (!match) {
      return fail(res, 'Email atau kata sandi salah', 401);
    }

    if (user.status === 'menunggu') {
      return fail(res, 'Akun Anda masih menunggu persetujuan Pengurus', 403);
    }
    if (user.status === 'nonaktif') {
      return fail(res, 'Akun Anda sedang nonaktif. Hubungi Pengurus', 403);
    }

    const accessToken = signAccessToken(user);
    const refreshToken = signRefreshToken(user);
    const expiresDays = Number(process.env.JWT_REFRESH_EXPIRES_DAYS || 7);

    await pool.query(
      `INSERT INTO refresh_tokens (user_id, token, expires_at, revoked)
       VALUES (?, ?, DATE_ADD(NOW(), INTERVAL ? DAY), 0)`,
      [user.id, refreshToken, expiresDays]
    );

    const safeUser = {
      id: user.id,
      no_anggota: user.no_anggota,
      nama_lengkap: user.nama_lengkap,
      email: user.email,
      no_hp: user.no_hp,
      alamat: user.alamat,
      nik: user.nik,
      tanggal_bergabung: user.tanggal_bergabung,
      role: user.role,
      status: user.status,
    };

    return ok(res, 'Login berhasil', {
      access_token: accessToken,
      refresh_token: refreshToken,
      user: safeUser,
    });
  } catch (err) {
    return fail(res, err.message || 'Gagal login', 500);
  }
});

router.post('/refresh', async (req, res) => {
  try {
    const { refresh_token } = req.body;
    if (!refresh_token) {
      return fail(res, 'Refresh token wajib dikirim', 400);
    }

    jwt.verify(refresh_token, process.env.JWT_REFRESH_SECRET);

    const [tokens] = await pool.query(
      'SELECT * FROM refresh_tokens WHERE token = ? AND revoked = 0 AND expires_at > NOW() LIMIT 1',
      [refresh_token]
    );
    if (!tokens.length) {
      return fail(res, 'Refresh token tidak valid atau sudah dicabut', 401);
    }

    const [users] = await pool.query('SELECT * FROM users WHERE id = ? AND status = "aktif" LIMIT 1', [tokens[0].user_id]);
    if (!users.length) {
      return fail(res, 'Pengguna tidak aktif', 401);
    }

    const user = users[0];
    await pool.query('UPDATE refresh_tokens SET revoked = 1 WHERE id = ?', [tokens[0].id]);

    const newAccessToken = signAccessToken(user);
    const newRefreshToken = signRefreshToken(user);
    const expiresDays = Number(process.env.JWT_REFRESH_EXPIRES_DAYS || 7);

    await pool.query(
      `INSERT INTO refresh_tokens (user_id, token, expires_at, revoked)
       VALUES (?, ?, DATE_ADD(NOW(), INTERVAL ? DAY), 0)`,
      [user.id, newRefreshToken, expiresDays]
    );

    return ok(res, 'Token berhasil diperbarui', {
      access_token: newAccessToken,
      refresh_token: newRefreshToken,
      user: {
        id: user.id,
        no_anggota: user.no_anggota,
        nama_lengkap: user.nama_lengkap,
        email: user.email,
        no_hp: user.no_hp,
        alamat: user.alamat,
        nik: user.nik,
        tanggal_bergabung: user.tanggal_bergabung,
        role: user.role,
        status: user.status,
      },
    });
  } catch (err) {
    return fail(res, 'Refresh token gagal diproses', 401);
  }
});

router.post('/logout', authenticateToken, async (req, res) => {
  try {
    const { refresh_token } = req.body;
    if (refresh_token) {
      await pool.query('UPDATE refresh_tokens SET revoked = 1 WHERE token = ? AND user_id = ?', [refresh_token, req.user.id]);
    }
    return ok(res, 'Logout berhasil');
  } catch (err) {
    return fail(res, err.message || 'Gagal logout', 500);
  }
});

module.exports = router;