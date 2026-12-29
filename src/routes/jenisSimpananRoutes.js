const express = require('express');
const pool = require('../config/db');
const { authenticateToken, requireRole } = require('../middleware/authMiddleware');
const { ok, fail } = require('../utils/response');

const router = express.Router();
router.use(authenticateToken);

router.get('/', async (req, res) => {
  const search = (req.query.search || '').trim();
  const page = Math.max(1, Number(req.query.page || 1));
  const perPage = 20;
  const offset = (page - 1) * perPage;

  const where = [];
  const params = [];
  if (search) {
    where.push('(kode LIKE ? OR nama LIKE ?)');
    params.push(`%${search}%`, `%${search}%`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const [countRows] = await pool.query(`SELECT COUNT(*) AS total FROM jenis_simpanan ${whereSql}`, params);
  const totalItems = Number(countRows[0].total);
  const totalPages = Math.max(1, Math.ceil(totalItems / perPage));

  const [items] = await pool.query(
    `SELECT * FROM jenis_simpanan ${whereSql} ORDER BY id ASC LIMIT ? OFFSET ?`,
    [...params, perPage, offset]
  );

  return ok(res, 'Daftar jenis simpanan berhasil diambil', { items, page, perPage, totalItems, totalPages });
});

router.post('/', requireRole('pengurus'), async (req, res) => {
  const { kode, nama, nominal_default, dapat_ditarik = 0, keterangan = null, status = 'aktif' } = req.body;
  if (!kode || !nama) return fail(res, 'Kode dan nama jenis simpanan wajib diisi', 400);

  try {
    const [ins] = await pool.query(
      `INSERT INTO jenis_simpanan (kode, nama, nominal_default, dapat_ditarik, keterangan, status)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [String(kode).trim().toUpperCase(), String(nama).trim(), nominal_default ?? null, Number(dapat_ditarik) ? 1 : 0, keterangan, status]
    );
    const [rows] = await pool.query('SELECT * FROM jenis_simpanan WHERE id = ?', [ins.insertId]);
    return ok(res, 'Jenis simpanan berhasil dibuat', rows[0], 201);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return fail(res, 'Kode jenis simpanan sudah ada', 409);
    return fail(res, err.message || 'Gagal menambah jenis simpanan', 500);
  }
});

router.put('/:id', requireRole('pengurus'), async (req, res) => {
  const id = Number(req.params.id);
  const { kode, nama, nominal_default, dapat_ditarik = 0, keterangan = null, status = 'aktif' } = req.body;
  if (!kode || !nama) return fail(res, 'Kode dan nama jenis simpanan wajib diisi', 400);

  await pool.query(
    `UPDATE jenis_simpanan SET kode = ?, nama = ?, nominal_default = ?, dapat_ditarik = ?, keterangan = ?, status = ?
     WHERE id = ?`,
    [String(kode).trim().toUpperCase(), String(nama).trim(), nominal_default ?? null, Number(dapat_ditarik) ? 1 : 0, keterangan, status, id]
  );

  const [rows] = await pool.query('SELECT * FROM jenis_simpanan WHERE id = ?', [id]);
  if (!rows.length) return fail(res, 'Jenis simpanan tidak ditemukan', 404);
  return ok(res, 'Jenis simpanan berhasil diperbarui', rows[0]);
});

router.delete('/:id', requireRole('pengurus'), async (req, res) => {
  const id = Number(req.params.id);
  const [used] = await pool.query('SELECT id FROM simpanan WHERE jenis_simpanan_id = ? LIMIT 1', [id]);
  if (used.length) {
    return fail(res, 'Jenis simpanan sudah digunakan pada transaksi simpanan dan tidak dapat dihapus', 409);
  }

  const [del] = await pool.query('DELETE FROM jenis_simpanan WHERE id = ?', [id]);
  if (!del.affectedRows) return fail(res, 'Jenis simpanan tidak ditemukan', 404);
  return ok(res, 'Jenis simpanan berhasil dihapus');
});

module.exports = router;