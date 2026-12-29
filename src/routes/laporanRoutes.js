// src/routes/laporanRoutes.js
const express = require('express');
const pool = require('../config/db');
const { authenticateToken, requireRole } = require('../middleware/authMiddleware');
const { ok } = require('../utils/response');

const router = express.Router();
router.use(authenticateToken);

router.get('/simpanan', async (req, res) => {
  const where = [];
  const params = [];

  if (req.user.role === 'anggota') {
    where.push('s.anggota_id = ?');
    params.push(req.user.id);
  } else if (req.query.anggota_id) {
    where.push('s.anggota_id = ?');
    params.push(Number(req.query.anggota_id));
  }
  if (req.query.tanggal_mulai) {
    where.push('s.tanggal >= ?');
    params.push(String(req.query.tanggal_mulai));
  }
  if (req.query.tanggal_selesai) {
    where.push('s.tanggal <= ?');
    params.push(String(req.query.tanggal_selesai));
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows] = await pool.query(
    `SELECT s.tanggal, u.no_anggota, u.nama_lengkap AS nama_anggota, js.nama AS jenis_simpanan, s.tipe, s.jumlah, s.keterangan
     FROM simpanan s
     JOIN users u ON u.id = s.anggota_id
     JOIN jenis_simpanan js ON js.id = s.jenis_simpanan_id
     ${whereSql}
     ORDER BY s.tanggal ASC, s.id ASC`,
    params
  );

  return ok(res, 'Data laporan simpanan berhasil diambil', rows);
});

router.get('/pinjaman', requireRole('pengurus'), async (req, res) => {
  const where = [];
  const params = [];

  if (req.query.tanggal_mulai) {
    where.push('p.tanggal_pengajuan >= ?');
    params.push(String(req.query.tanggal_mulai));
  }
  if (req.query.tanggal_selesai) {
    where.push('p.tanggal_pengajuan <= ?');
    params.push(String(req.query.tanggal_selesai));
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows] = await pool.query(
    `SELECT p.no_pinjaman, u.no_anggota, u.nama_lengkap AS nama_anggota, p.jumlah_pinjaman, p.tenor_bulan,
            p.bunga_persen, p.total_tagihan, p.sisa_tagihan, p.status,
            a.angsuran_ke, a.jatuh_tempo, a.status AS status_angsuran
     FROM pinjaman p
     JOIN users u ON u.id = p.anggota_id
     LEFT JOIN angsuran a ON a.pinjaman_id = p.id
     ${whereSql}
     ORDER BY p.id ASC, a.angsuran_ke ASC`,
    params
  );

  return ok(res, 'Data laporan pinjaman berhasil diambil', rows);
});

module.exports = router;