const express = require('express');
const fs = require('fs');
const path = require('path');
const pool = require('../config/db');
const { authenticateToken, requireRole } = require('../middleware/authMiddleware');
const { createProofUploader } = require('../middleware/uploadMiddleware');
const { ok, fail, todayJakarta } = require('../utils/response');

const router = express.Router();
const uploadBukti = createProofUploader('angsuran');

router.use(authenticateToken);

async function recalculateLoanAfterInstallmentChange(conn, pinjamanId) {
  const [allAng] = await conn.query('SELECT status, total_tagihan FROM angsuran WHERE pinjaman_id = ?', [pinjamanId]);
  const sisa = allAng
    .filter((a) => a.status !== 'lunas')
    .reduce((sum, a) => sum + Number(a.total_tagihan || 0), 0);
  const semuaLunas = allAng.length > 0 && allAng.every((a) => a.status === 'lunas');

  await conn.query(
    'UPDATE pinjaman SET sisa_tagihan = ?, status = ? WHERE id = ?',
    [sisa, semuaLunas ? 'lunas' : 'disetujui', pinjamanId]
  );
}

router.get('/', async (req, res) => {
  const search = (req.query.search || '').trim();
  const status = (req.query.status || '').trim();
  const page = Math.max(1, Number(req.query.page || 1));
  const perPage = 15;
  const offset = (page - 1) * perPage;

  const where = [];
  const params = [];

  if (req.user.role === 'anggota') {
    where.push('p.anggota_id = ?');
    params.push(req.user.id);
  }
  if (status) {
    where.push('a.status = ?');
    params.push(status);
  }
  if (search) {
    where.push('(p.no_pinjaman LIKE ? OR u.nama_lengkap LIKE ?)');
    params.push(`%${search}%`, `%${search}%`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [countRows] = await pool.query(
    `SELECT COUNT(*) AS total FROM angsuran a JOIN pinjaman p ON p.id = a.pinjaman_id JOIN users u ON u.id = p.anggota_id ${whereSql}`,
    params
  );
  const totalItems = Number(countRows[0].total);
  const totalPages = Math.max(1, Math.ceil(totalItems / perPage));

  const [items] = await pool.query(
    `SELECT a.*, p.no_pinjaman, u.nama_lengkap AS nama_anggota
     FROM angsuran a JOIN pinjaman p ON p.id = a.pinjaman_id JOIN users u ON u.id = p.anggota_id
     ${whereSql} ORDER BY a.jatuh_tempo ASC, a.angsuran_ke ASC LIMIT ? OFFSET ?`,
    [...params, perPage, offset]
  );

  return ok(res, 'Daftar angsuran berhasil diambil', { items, page, perPage, totalItems, totalPages });
});

router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const [rows] = await pool.query(
    `SELECT a.*, p.no_pinjaman, p.anggota_id, u.nama_lengkap AS nama_anggota
     FROM angsuran a JOIN pinjaman p ON p.id = a.pinjaman_id JOIN users u ON u.id = p.anggota_id
     WHERE a.id = ? LIMIT 1`,
    [id]
  );
  if (!rows.length) return fail(res, 'Angsuran tidak ditemukan', 404);
  if (req.user.role === 'anggota' && rows[0].anggota_id !== req.user.id) {
    return fail(res, 'Akses ditolak', 403);
  }
  return ok(res, 'Detail angsuran berhasil diambil', rows[0]);
});

router.post('/:id/bayar', requireRole('anggota'), uploadBukti, async (req, res) => {
  const id = Number(req.params.id);
  if (!req.file) return fail(res, 'Foto bukti pembayaran wajib diunggah', 400);

  const [rows] = await pool.query(
    `SELECT a.*, p.anggota_id FROM angsuran a JOIN pinjaman p ON p.id = a.pinjaman_id WHERE a.id = ? LIMIT 1`,
    [id]
  );
  if (!rows.length) return fail(res, 'Angsuran tidak ditemukan', 404);
  if (rows[0].anggota_id !== req.user.id) return fail(res, 'Akses ditolak', 403);

  const buktiPath = `/uploads/angsuran/${req.file.filename}`;
  await pool.query(
    "UPDATE angsuran SET status = 'menunggu_verifikasi', metode = 'transfer', bukti_path = ?, catatan_verifikasi = NULL WHERE id = ?",
    [buktiPath, id]
  );

  const [updated] = await pool.query('SELECT * FROM angsuran WHERE id = ?', [id]);
  return ok(res, 'Bukti pembayaran berhasil dikirim', updated[0]);
});

router.post('/:id/tunai', requireRole('pengurus'), async (req, res) => {
  const id = Number(req.params.id);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query('SELECT * FROM angsuran WHERE id = ? LIMIT 1', [id]);
    if (!rows.length) {
      await conn.rollback();
      return fail(res, 'Angsuran tidak ditemukan', 404);
    }
    const ang = rows[0];
    const tglBayar = todayJakarta();

    await conn.query(
      "UPDATE angsuran SET status = 'lunas', metode = 'tunai', tanggal_bayar = ?, diverifikasi_oleh = ? WHERE id = ?",
      [tglBayar, req.user.id, id]
    );
    await recalculateLoanAfterInstallmentChange(conn, ang.pinjaman_id);
    await conn.commit();

    const [updated] = await pool.query('SELECT * FROM angsuran WHERE id = ?', [id]);
    return ok(res, 'Pembayaran tunai dicatat dan angsuran lunas', updated[0]);
  } catch (err) {
    await conn.rollback();
    return fail(res, err.message || 'Gagal mencatat pembayaran tunai', 500);
  } finally {
    conn.release();
  }
});

router.patch('/:id/verifikasi', requireRole('pengurus'), async (req, res) => {
  const id = Number(req.params.id);
  const aksi = String(req.body.aksi || '');
  const catatan = req.body.catatan_verifikasi ? String(req.body.catatan_verifikasi).trim() : null;

  if (!['terima', 'tolak'].includes(aksi)) return fail(res, 'Aksi verifikasi harus terima atau tolak', 400);
  if (aksi === 'tolak' && !catatan) return fail(res, 'Catatan penolakan bukti wajib diisi', 400);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query('SELECT * FROM angsuran WHERE id = ? LIMIT 1', [id]);
    if (!rows.length) {
      await conn.rollback();
      return fail(res, 'Angsuran tidak ditemukan', 404);
    }
    const ang = rows[0];

    if (aksi === 'terima') {
      await conn.query(
        "UPDATE angsuran SET status = 'lunas', tanggal_bayar = ?, diverifikasi_oleh = ?, catatan_verifikasi = NULL WHERE id = ?",
        [todayJakarta(), req.user.id, id]
      );
    } else {
      await conn.query(
        "UPDATE angsuran SET status = 'belum_bayar', tanggal_bayar = NULL, diverifikasi_oleh = ?, catatan_verifikasi = ? WHERE id = ?",
        [req.user.id, catatan, id]
      );
    }

    await recalculateLoanAfterInstallmentChange(conn, ang.pinjaman_id);
    await conn.commit();

    const [updated] = await pool.query('SELECT * FROM angsuran WHERE id = ?', [id]);
    return ok(res, 'Verifikasi angsuran berhasil diproses', updated[0]);
  } catch (err) {
    await conn.rollback();
    return fail(res, err.message || 'Gagal memverifikasi angsuran', 500);
  } finally {
    conn.release();
  }
});

router.delete('/:id/pembayaran', requireRole('pengurus'), async (req, res) => {
  const id = Number(req.params.id);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query('SELECT * FROM angsuran WHERE id = ? LIMIT 1', [id]);
    if (!rows.length) {
      await conn.rollback();
      return fail(res, 'Angsuran tidak ditemukan', 404);
    }
    const ang = rows[0];

    if (ang.bukti_path) {
      const fullPath = path.join(process.cwd(), ang.bukti_path.replace(/^\/+/, ''));
      if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
      }
    }

    await conn.query(
      "UPDATE angsuran SET status = 'belum_bayar', metode = NULL, tanggal_bayar = NULL, bukti_path = NULL, catatan_verifikasi = NULL, diverifikasi_oleh = NULL WHERE id = ?",
      [id]
    );
    await recalculateLoanAfterInstallmentChange(conn, ang.pinjaman_id);
    await conn.commit();

    const [updated] = await pool.query('SELECT * FROM angsuran WHERE id = ?', [id]);
    return ok(res, 'Catatan pembayaran dihapus', updated[0]);
  } catch (err) {
    await conn.rollback();
    return fail(res, err.message || 'Gagal menghapus pembayaran', 500);
  } finally {
    conn.release();
  }
});

module.exports = router;