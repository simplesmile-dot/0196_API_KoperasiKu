const express = require('express');
const pool = require('../config/db');
const { authenticateToken, requireRole } = require('../middleware/authMiddleware');
const { createProofUploader } = require('../middleware/uploadMiddleware');
const { ok, fail } = require('../utils/response');

const router = express.Router();
const uploadBukti = createProofUploader('simpanan');

router.use(authenticateToken);

async function getSaldoPerJenis(conn, anggotaId) {
  const [rows] = await conn.query(
    `SELECT js.id AS jenis_simpanan_id, js.kode, js.nama, js.dapat_ditarik,
            COALESCE(SUM(CASE WHEN s.tipe = 'setor' THEN s.jumlah ELSE -s.jumlah END), 0) AS saldo
     FROM jenis_simpanan js
     LEFT JOIN simpanan s ON s.jenis_simpanan_id = js.id AND s.anggota_id = ?
     GROUP BY js.id, js.kode, js.nama, js.dapat_ditarik
     ORDER BY js.id ASC`,
    [anggotaId]
  );
  return rows.map((r) => ({ ...r, saldo: Number(r.saldo || 0) }));
}

router.get('/saldo', async (req, res) => {
  const targetAnggotaId = req.user.role === 'pengurus' && req.query.anggota_id
    ? Number(req.query.anggota_id)
    : req.user.id;
  const saldos = await getSaldoPerJenis(pool, targetAnggotaId);
  return ok(res, 'Saldo simpanan berhasil diambil', saldos);
});

router.get('/', async (req, res) => {
  const search = (req.query.search || '').trim();
  const jenisSimpananId = req.query.jenis_simpanan_id ? Number(req.query.jenis_simpanan_id) : null;
  const tipe = (req.query.tipe || '').trim();
  const tanggalMulai = (req.query.tanggal_mulai || '').trim();
  const tanggalSelesai = (req.query.tanggal_selesai || '').trim();
  const page = Math.max(1, Number(req.query.page || 1));
  const perPage = 15;
  const offset = (page - 1) * perPage;

  const where = [];
  const params = [];

  if (req.user.role === 'anggota') {
    where.push('s.anggota_id = ?');
    params.push(req.user.id);
  }
  if (jenisSimpananId) {
    where.push('s.jenis_simpanan_id = ?');
    params.push(jenisSimpananId);
  }
  if (tipe && ['setor', 'tarik'].includes(tipe)) {
    where.push('s.tipe = ?');
    params.push(tipe);
  }
  if (tanggalMulai) {
    where.push('s.tanggal >= ?');
    params.push(tanggalMulai);
  }
  if (tanggalSelesai) {
    where.push('s.tanggal <= ?');
    params.push(tanggalSelesai);
  }
  if (search) {
    where.push('(u.nama_lengkap LIKE ? OR u.no_anggota LIKE ? OR s.keterangan LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [countRows] = await pool.query(
    `SELECT COUNT(*) AS total FROM simpanan s JOIN users u ON u.id = s.anggota_id ${whereSql}`,
    params
  );
  const totalItems = Number(countRows[0].total);
  const totalPages = Math.max(1, Math.ceil(totalItems / perPage));

  const [items] = await pool.query(
    `SELECT s.*, u.nama_lengkap AS nama_anggota, u.no_anggota, js.nama AS nama_jenis, js.kode AS kode_jenis
     FROM simpanan s
     JOIN users u ON u.id = s.anggota_id
     JOIN jenis_simpanan js ON js.id = s.jenis_simpanan_id
     ${whereSql}
     ORDER BY s.tanggal DESC, s.id DESC
     LIMIT ? OFFSET ?`,
    [...params, perPage, offset]
  );

  return ok(res, 'Riwayat simpanan berhasil diambil', { items, page, perPage, totalItems, totalPages });
});

router.post('/', requireRole('pengurus'), uploadBukti, async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const anggotaId = Number(req.body.anggota_id);
    const jenisId = Number(req.body.jenis_simpanan_id);
    const tipe = String(req.body.tipe || '');
    const jumlah = Number(req.body.jumlah);
    const tanggal = String(req.body.tanggal || '');
    const keterangan = req.body.keterangan ? String(req.body.keterangan).trim() : null;

    if (!anggotaId || !jenisId || !['setor', 'tarik'].includes(tipe) || !(jumlah > 0) || !tanggal) {
      return fail(res, 'Data transaksi simpanan belum valid', 400);
    }

    await conn.beginTransaction();
    const [anggotaRows] = await conn.query("SELECT id, status FROM users WHERE id = ? AND role = 'anggota' LIMIT 1", [anggotaId]);
    if (!anggotaRows.length || anggotaRows[0].status !== 'aktif') {
      await conn.rollback();
      return fail(res, 'Anggota tidak ditemukan atau belum berstatus aktif', 400);
    }

    const [jenisRows] = await conn.query('SELECT * FROM jenis_simpanan WHERE id = ? LIMIT 1', [jenisId]);
    if (!jenisRows.length || jenisRows[0].status !== 'aktif') {
      await conn.rollback();
      return fail(res, 'Jenis simpanan tidak ditemukan atau sedang nonaktif', 400);
    }

    const saldos = await getSaldoPerJenis(conn, anggotaId);
    const saldoJenis = saldos.find((x) => x.jenis_simpanan_id === jenisId)?.saldo || 0;

    if (tipe === 'tarik') {
      if (!Number(jenisRows[0].dapat_ditarik)) {
        await conn.rollback();
        return fail(res, `Jenis simpanan ${jenisRows[0].nama} tidak dapat ditarik`, 400);
      }
      if (jumlah > saldoJenis) {
        await conn.rollback();
        return fail(res, 'Saldo simpanan tidak mencukupi untuk penarikan', 400);
      }
    }

    const buktiPath = req.file ? `/uploads/simpanan/${req.file.filename}` : null;
    const [ins] = await conn.query(
      `INSERT INTO simpanan (anggota_id, jenis_simpanan_id, dicatat_oleh, tipe, jumlah, tanggal, keterangan, bukti_path)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [anggotaId, jenisId, req.user.id, tipe, jumlah, tanggal, keterangan, buktiPath]
    );
    await conn.commit();

    const [rows] = await pool.query('SELECT * FROM simpanan WHERE id = ?', [ins.insertId]);
    return ok(res, 'Transaksi simpanan berhasil dicatat', rows[0], 201);
  } catch (err) {
    await conn.rollback();
    return fail(res, err.message || 'Gagal mencatat simpanan', 500);
  } finally {
    conn.release();
  }
});

router.delete('/:id', requireRole('pengurus'), async (req, res) => {
  const id = Number(req.params.id);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query('SELECT * FROM simpanan WHERE id = ? LIMIT 1', [id]);
    if (!rows.length) {
      await conn.rollback();
      return fail(res, 'Transaksi simpanan tidak ditemukan', 404);
    }

    const trx = rows[0];
    await conn.query('DELETE FROM simpanan WHERE id = ?', [id]);

    const saldos = await getSaldoPerJenis(conn, trx.anggota_id);
    const saldoJenis = saldos.find((x) => x.jenis_simpanan_id === trx.jenis_simpanan_id)?.saldo || 0;
    if (saldoJenis < 0) {
      await conn.rollback();
      return fail(res, 'Transaksi tidak dapat dihapus karena akan membuat saldo simpanan menjadi negatif', 400);
    }

    await conn.commit();
    return ok(res, 'Transaksi simpanan berhasil dihapus');
  } catch (err) {
    await conn.rollback();
    return fail(res, err.message || 'Gagal menghapus transaksi simpanan', 500);
  } finally {
    conn.release();
  }
});

module.exports = router;