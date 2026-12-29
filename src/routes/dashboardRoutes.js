// src/routes/dashboardRoutes.js
const express = require('express');
const pool = require('../config/db');
const { authenticateToken } = require('../middleware/authMiddleware');
const { ok, todayJakarta } = require('../utils/response');

const router = express.Router();
router.use(authenticateToken);

router.get('/', async (req, res) => {
  const today = todayJakarta();

  if (req.user.role === 'pengurus') {
    const [anggotaAktif] = await pool.query("SELECT COUNT(*) AS cnt FROM users WHERE role = 'anggota' AND status = 'aktif'");
    const [saldoSimpanan] = await pool.query("SELECT COALESCE(SUM(CASE WHEN tipe = 'setor' THEN jumlah ELSE -jumlah END), 0) AS total FROM simpanan");
    const [pinjamanJalan] = await pool.query("SELECT COUNT(*) AS cnt FROM pinjaman WHERE status = 'disetujui'");
    const [menungguVerif] = await pool.query("SELECT COUNT(*) AS cnt FROM angsuran WHERE status = 'menunggu_verifikasi'");
    const [terlambat] = await pool.query("SELECT COUNT(*) AS cnt FROM angsuran WHERE status <> 'lunas' AND jatuh_tempo < ?", [today]);

    return ok(res, 'Dashboard pengurus berhasil diambil', {
      role: 'pengurus',
      jumlah_anggota_aktif: Number(anggotaAktif[0].cnt || 0),
      total_saldo_simpanan: Number(saldoSimpanan[0].total || 0),
      jumlah_pinjaman_berjalan: Number(pinjamanJalan[0].cnt || 0),
      jumlah_angsuran_menunggu_verifikasi: Number(menungguVerif[0].cnt || 0),
      jumlah_angsuran_terlambat: Number(terlambat[0].cnt || 0),
    });
  }

  const [saldoAnggota] = await pool.query(
    "SELECT COALESCE(SUM(CASE WHEN tipe = 'setor' THEN jumlah ELSE -jumlah END), 0) AS total FROM simpanan WHERE anggota_id = ?",
    [req.user.id]
  );
  const [sisaPinjaman] = await pool.query(
    "SELECT COALESCE(SUM(sisa_tagihan), 0) AS sisa FROM pinjaman WHERE anggota_id = ? AND status = 'disetujui'",
    [req.user.id]
  );
  const [nextAng] = await pool.query(
    `SELECT a.jatuh_tempo, a.total_tagihan
     FROM angsuran a JOIN pinjaman p ON p.id = a.pinjaman_id
     WHERE p.anggota_id = ? AND p.status = 'disetujui' AND a.status <> 'lunas'
     ORDER BY a.jatuh_tempo ASC, a.angsuran_ke ASC LIMIT 1`,
    [req.user.id]
  );

  return ok(res, 'Dashboard anggota berhasil diambil', {
    role: 'anggota',
    total_saldo_simpanan: Number(saldoAnggota[0].total || 0),
    pinjaman_aktif_sisa_tagihan: Number(sisaPinjaman[0].sisa || 0),
    angsuran_berikutnya_jatuh_tempo: nextAng.length ? nextAng[0].jatuh_tempo : null,
    angsuran_berikutnya_nominal: nextAng.length ? Number(nextAng[0].total_tagihan || 0) : null,
  });
});

module.exports = router;