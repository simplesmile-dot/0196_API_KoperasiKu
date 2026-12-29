const express = require('express');
const bcrypt = require('bcrypt');
const pool = require('../config/db');
const { authenticateToken, requireRole } = require('../middleware/authMiddleware');
const { ok, fail } = require('../utils/response');

const router = express.Router();
router.use(authenticateToken, requireRole('pengurus'));

async function generateNoAnggota(conn) {
  const [rows] = await conn.query(
    "SELECT no_anggota FROM users WHERE no_anggota REGEXP '^KP-[0-9]+$' ORDER BY CAST(SUBSTRING(no_anggota, 4) AS UNSIGNED) DESC LIMIT 1"
  );
  let nextNum = 1;
  if (rows.length && rows[0].no_anggota) {
    nextNum = Number(rows[0].no_anggota.slice(3)) + 1;
  }
  return `KP-${String(nextNum).padStart(4, '0')}`;
}

router.get('/', async (req, res) => {
  const search = (req.query.search || '').trim();
  const status = (req.query.status || '').trim();
  const page = Math.max(1, Number(req.query.page || 1));
  const perPage = 15;
  const offset = (page - 1) * perPage;

  const where = ["role = 'anggota'"];
  const params = [];

  if (search) {
    where.push('(nama_lengkap LIKE ? OR email LIKE ? OR no_anggota LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  if (status) {
    where.push('status = ?');
    params.push(status);
  }

  const whereSql = where.join(' AND ');
  const [countRows] = await pool.query(`SELECT COUNT(*) AS total FROM users WHERE ${whereSql}`, params);
  const totalItems = Number(countRows[0].total);
  const totalPages = Math.max(1, Math.ceil(totalItems / perPage));

  const [items] = await pool.query(
    `SELECT id, no_anggota, nama_lengkap, email, no_hp, alamat, nik, tanggal_bergabung, role, status
     FROM users WHERE ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`,
    [...params, perPage, offset]
  );

  return ok(res, 'Daftar anggota berhasil diambil', { items, page, perPage, totalItems, totalPages });
});

router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const [rows] = await pool.query(
    `SELECT id, no_anggota, nama_lengkap, email, no_hp, alamat, nik, tanggal_bergabung, role, status
     FROM users WHERE id = ? AND role = 'anggota' LIMIT 1`,
    [id]
  );
  if (!rows.length) return fail(res, 'Anggota tidak ditemukan', 404);

  const [saldoRows] = await pool.query(
    `SELECT COALESCE(SUM(CASE WHEN tipe = 'setor' THEN jumlah ELSE -jumlah END), 0) AS saldo
     FROM simpanan WHERE anggota_id = ?`,
    [id]
  );
  const [loanRows] = await pool.query(
    `SELECT COUNT(*) AS aktif FROM pinjaman WHERE anggota_id = ? AND status = 'disetujui'`,
    [id]
  );

  return ok(res, 'Detail anggota berhasil diambil', {
    ...rows[0],
    total_saldo_simpanan: Number(saldoRows[0].saldo || 0),
    jumlah_pinjaman_aktif: Number(loanRows[0].aktif || 0),
  });
});

router.post('/', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { nama_lengkap, email, no_hp, alamat, nik, tanggal_bergabung, password, status = 'aktif' } = req.body;
    if (!nama_lengkap || !email || !no_hp || !nik || !tanggal_bergabung || !password) {
      return fail(res, 'Nama, email, no HP, NIK, tanggal bergabung, dan kata sandi wajib diisi', 400);
    }
    if (String(nik).length !== 16) {
      return fail(res, 'NIK harus 16 digit', 400);
    }

    const [dupEmail] = await conn.query('SELECT id FROM users WHERE email = ? LIMIT 1', [String(email).trim().toLowerCase()]);
    if (dupEmail.length) return fail(res, 'Email sudah digunakan', 409);

    const [dupNik] = await conn.query('SELECT id FROM users WHERE nik = ? LIMIT 1', [String(nik).trim()]);
    if (dupNik.length) return fail(res, 'NIK sudah terdaftar', 409);

    await conn.beginTransaction();
    const noAnggota = await generateNoAnggota(conn);
    const hash = await bcrypt.hash(String(password), 10);

    const [ins] = await conn.query(
      `INSERT INTO users (no_anggota, nama_lengkap, email, no_hp, alamat, nik, tanggal_bergabung, password_hash, role, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'anggota', ?)`,
      [noAnggota, String(nama_lengkap).trim(), String(email).trim().toLowerCase(), String(no_hp).trim(), (alamat || '').trim(), String(nik).trim(), tanggal_bergabung, hash, status]
    );
    await conn.commit();

    const [created] = await pool.query(
      'SELECT id, no_anggota, nama_lengkap, email, no_hp, alamat, nik, tanggal_bergabung, role, status FROM users WHERE id = ?',
      [ins.insertId]
    );
    return ok(res, 'Anggota berhasil ditambahkan', created[0], 201);
  } catch (err) {
    await conn.rollback();
    return fail(res, err.message || 'Gagal menambah anggota', 500);
  } finally {
    conn.release();
  }
});

router.put('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const { nama_lengkap, email, no_hp, alamat, nik, tanggal_bergabung, status } = req.body;
  if (!nama_lengkap || !email || !no_hp || !nik || !tanggal_bergabung) {
    return fail(res, 'Field wajib belum lengkap', 400);
  }

  const [dupEmail] = await pool.query('SELECT id FROM users WHERE email = ? AND id <> ? LIMIT 1', [String(email).trim().toLowerCase(), id]);
  if (dupEmail.length) return fail(res, 'Email sudah dipakai pengguna lain', 409);

  const [dupNik] = await pool.query('SELECT id FROM users WHERE nik = ? AND id <> ? LIMIT 1', [String(nik).trim(), id]);
  if (dupNik.length) return fail(res, 'NIK sudah dipakai pengguna lain', 409);

  await pool.query(
    `UPDATE users SET nama_lengkap = ?, email = ?, no_hp = ?, alamat = ?, nik = ?, tanggal_bergabung = ?, status = ?
     WHERE id = ? AND role = 'anggota'`,
    [String(nama_lengkap).trim(), String(email).trim().toLowerCase(), String(no_hp).trim(), (alamat || '').trim(), String(nik).trim(), tanggal_bergabung, status || 'aktif', id]
  );

  const [rows] = await pool.query(
    'SELECT id, no_anggota, nama_lengkap, email, no_hp, alamat, nik, tanggal_bergabung, role, status FROM users WHERE id = ?',
    [id]
  );
  if (!rows.length) return fail(res, 'Anggota tidak ditemukan', 404);
  return ok(res, 'Data anggota berhasil diperbarui', rows[0]);
});

router.patch('/:id/status', async (req, res) => {
  const id = Number(req.params.id);
  const { status } = req.body;
  if (!['menunggu', 'aktif', 'nonaktif'].includes(status)) {
    return fail(res, 'Status tidak valid', 400);
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query('SELECT * FROM users WHERE id = ? AND role = "anggota" LIMIT 1', [id]);
    if (!rows.length) {
      await conn.rollback();
      return fail(res, 'Anggota tidak ditemukan', 404);
    }

    let noAnggota = rows[0].no_anggota;
    if (status === 'aktif' && !noAnggota) {
      noAnggota = await generateNoAnggota(conn);
    }

    await conn.query('UPDATE users SET status = ?, no_anggota = ? WHERE id = ?', [status, noAnggota, id]);
    await conn.commit();

    const [updated] = await pool.query(
      'SELECT id, no_anggota, nama_lengkap, email, no_hp, alamat, nik, tanggal_bergabung, role, status FROM users WHERE id = ?',
      [id]
    );
    return ok(res, 'Status anggota berhasil diperbarui', updated[0]);
  } catch (err) {
    await conn.rollback();
    return fail(res, err.message || 'Gagal memperbarui status', 500);
  } finally {
    conn.release();
  }
});

router.delete('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const [trx] = await pool.query('SELECT id FROM simpanan WHERE anggota_id = ? LIMIT 1', [id]);
  const [loans] = await pool.query('SELECT id FROM pinjaman WHERE anggota_id = ? LIMIT 1', [id]);

  if (trx.length || loans.length) {
    return fail(res, 'Anggota memiliki riwayat transaksi simpanan atau pinjaman. Silakan nonaktifkan akun saja.', 409);
  }

  const [del] = await pool.query("DELETE FROM users WHERE id = ? AND role = 'anggota'", [id]);
  if (!del.affectedRows) return fail(res, 'Anggota tidak ditemukan', 404);
  return ok(res, 'Anggota berhasil dihapus');
});

module.exports = router;