const express = require('express');
const pool = require('../config/db');
const { authenticateToken, requireRole } = require('../middleware/authMiddleware');
const { buildFlatInstallmentSchedule } = require('../utils/finance');
const { ok, fail, todayJakarta } = require('../utils/response');

const router = express.Router();
router.use(authenticateToken);

async function generateNoPinjaman(conn) {
  const now = new Date();
  const ym = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
  }).format(now).replace('-', '');

  const prefix = `PJ-${ym}-`;
  const [rows] = await conn.query(
    'SELECT no_pinjaman FROM pinjaman WHERE no_pinjaman LIKE ? ORDER BY id DESC LIMIT 1',
    [`${prefix}%`]
  );
  let seq = 1;
  if (rows.length) {
    const lastPart = Number(rows[0].no_pinjaman.slice(prefix.length));
    if (!Number.isNaN(lastPart)) seq = lastPart + 1;
  }
  return `${prefix}${String(seq).padStart(4, '0')}`;
}

async function getTotalSaldoAnggota(conn, anggotaId) {
  const [rows] = await conn.query(
    `SELECT COALESCE(SUM(CASE WHEN tipe = 'setor' THEN jumlah ELSE -jumlah END), 0) AS total
     FROM simpanan WHERE anggota_id = ?`,
    [anggotaId]
  );
  return Number(rows[0].total || 0);
}

router.get('/', async (req, res) => {
  const search = (req.query.search || '').trim();
  const status = (req.query.status || '').trim();
  const tanggalMulai = (req.query.tanggal_mulai || '').trim();
  const tanggalSelesai = (req.query.tanggal_selesai || '').trim();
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
    where.push('p.status = ?');
    params.push(status);
  }
  if (tanggalMulai) {
    where.push('p.tanggal_pengajuan >= ?');
    params.push(tanggalMulai);
  }
  if (tanggalSelesai) {
    where.push('p.tanggal_pengajuan <= ?');
    params.push(tanggalSelesai);
  }
  if (search) {
    where.push('(p.no_pinjaman LIKE ? OR u.nama_lengkap LIKE ? OR p.tujuan LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [countRows] = await pool.query(
    `SELECT COUNT(*) AS total FROM pinjaman p JOIN users u ON u.id = p.anggota_id ${whereSql}`,
    params
  );
  const totalItems = Number(countRows[0].total);
  const totalPages = Math.max(1, Math.ceil(totalItems / perPage));

  const [items] = await pool.query(
    `SELECT p.*, u.nama_lengkap AS nama_anggota, u.no_anggota
     FROM pinjaman p JOIN users u ON u.id = p.anggota_id
     ${whereSql} ORDER BY p.id DESC LIMIT ? OFFSET ?`,
    [...params, perPage, offset]
  );

  return ok(res, 'Daftar pinjaman berhasil diambil', { items, page, perPage, totalItems, totalPages });
});

router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const [rows] = await pool.query(
    `SELECT p.*, u.nama_lengkap AS nama_anggota, u.no_anggota
     FROM pinjaman p JOIN users u ON u.id = p.anggota_id
     WHERE p.id = ? LIMIT 1`,
    [id]
  );
  if (!rows.length) return fail(res, 'Pinjaman tidak ditemukan', 404);
  if (req.user.role === 'anggota' && rows[0].anggota_id !== req.user.id) {
    return fail(res, 'Akses ditolak', 403);
  }

  const [jadwal] = await pool.query(
    'SELECT * FROM angsuran WHERE pinjaman_id = ? ORDER BY angsuran_ke ASC',
    [id]
  );

  return ok(res, 'Detail pinjaman berhasil diambil', { ...rows[0], jadwal_angsuran: jadwal });
});

router.post('/', requireRole('anggota'), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const jumlah = Number(req.body.jumlah_pinjaman);
    const tenor = Number(req.body.tenor_bulan);
    const tujuan = String(req.body.tujuan || '').trim();

    if (!(jumlah > 0) || !(tenor >= 1 && tenor <= 36) || !tujuan) {
      return fail(res, 'Jumlah pinjaman (> 0), tenor (1-36 bulan), dan tujuan wajib diisi', 400);
    }

    await conn.beginTransaction();
    const totalSaldo = await getTotalSaldoAnggota(conn, req.user.id);
    const plafon = totalSaldo * 3;
    if (jumlah > plafon) {
      await conn.rollback();
      return fail(res, `Jumlah pinjaman melebihi batas plafon maksimal (Rp${plafon.toLocaleString('id-ID')})`, 400);
    }

    const [activeLoans] = await conn.query(
      "SELECT id FROM pinjaman WHERE anggota_id = ? AND status IN ('diajukan', 'disetujui') LIMIT 1",
      [req.user.id]
    );
    if (activeLoans.length) {
      await conn.rollback();
      return fail(res, 'Anda masih memiliki pinjaman berstatus diajukan atau disetujui', 400);
    }

    const noPinjaman = await generateNoPinjaman(conn);
    const tglPengajuan = todayJakarta();

    const [ins] = await conn.query(
      `INSERT INTO pinjaman (no_pinjaman, anggota_id, jumlah_pinjaman, tenor_bulan, tujuan, sisa_tagihan, status, tanggal_pengajuan)
       VALUES (?, ?, ?, ?, ?, ?, 'diajukan', ?)`,
      [noPinjaman, req.user.id, jumlah, tenor, tujuan, jumlah, tglPengajuan]
    );
    await conn.commit();

    const [rows] = await pool.query('SELECT * FROM pinjaman WHERE id = ?', [ins.insertId]);
    return ok(res, 'Pengajuan pinjaman berhasil dikirim', rows[0], 201);
  } catch (err) {
    await conn.rollback();
    return fail(res, err.message || 'Gagal mengajukan pinjaman', 500);
  } finally {
    conn.release();
  }
});

router.put('/:id', requireRole('anggota'), async (req, res) => {
  const id = Number(req.params.id);
  const jumlah = Number(req.body.jumlah_pinjaman);
  const tenor = Number(req.body.tenor_bulan);
  const tujuan = String(req.body.tujuan || '').trim();

  const [rows] = await pool.query('SELECT * FROM pinjaman WHERE id = ? AND anggota_id = ? LIMIT 1', [id, req.user.id]);
  if (!rows.length) return fail(res, 'Pinjaman tidak ditemukan', 404);
  if (rows[0].status !== 'diajukan') return fail(res, 'Hanya pinjaman berstatus diajukan yang dapat diubah', 400);

  const totalSaldo = await getTotalSaldoAnggota(pool, req.user.id);
  if (jumlah > totalSaldo * 3) {
    return fail(res, 'Jumlah pinjaman melebihi batas plafon maksimal', 400);
  }

  await pool.query(
    'UPDATE pinjaman SET jumlah_pinjaman = ?, tenor_bulan = ?, tujuan = ?, sisa_tagihan = ? WHERE id = ?',
    [jumlah, tenor, tujuan, jumlah, id]
  );

  const [updated] = await pool.query('SELECT * FROM pinjaman WHERE id = ?', [id]);
  return ok(res, 'Pengajuan pinjaman berhasil diperbarui', updated[0]);
});

router.patch('/:id/setujui', requireRole('pengurus'), async (req, res) => {
  const id = Number(req.params.id);
  const bungaPersen = Number(req.body.bunga_persen);
  if (Number.isNaN(bungaPersen) || bungaPersen < 0) {
    return fail(res, 'Bunga per bulan harus valid (0 atau lebih)', 400);
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query('SELECT * FROM pinjaman WHERE id = ? LIMIT 1', [id]);
    if (!rows.length) {
      await conn.rollback();
      return fail(res, 'Pinjaman tidak ditemukan', 404);
    }
    const p = rows[0];
    if (p.status !== 'diajukan') {
      await conn.rollback();
      return fail(res, 'Hanya pinjaman berstatus diajukan yang dapat disetujui', 400);
    }

    const tglSetuju = todayJakarta();
    const calc = buildFlatInstallmentSchedule(p.jumlah_pinjaman, p.tenor_bulan, bungaPersen, tglSetuju);

    await conn.query(
      `UPDATE pinjaman
       SET diproses_oleh = ?, bunga_persen = ?, total_bunga = ?, total_tagihan = ?, sisa_tagihan = ?,
           status = 'disetujui', tanggal_persetujuan = ?
       WHERE id = ?`,
      [req.user.id, bungaPersen, calc.total_bunga, calc.total_tagihan, calc.total_tagihan, tglSetuju, id]
    );

    for (const item of calc.jadwal) {
      await conn.query(
        `INSERT INTO angsuran (pinjaman_id, angsuran_ke, jatuh_tempo, jumlah_pokok, jumlah_bunga, total_tagihan, status)
         VALUES (?, ?, ?, ?, ?, ?, 'belum_bayar')`,
        [id, item.angsuran_ke, item.jatuh_tempo, item.jumlah_pokok, item.jumlah_bunga, item.total_tagihan]
      );
    }

    await conn.commit();
    const [updated] = await pool.query('SELECT * FROM pinjaman WHERE id = ?', [id]);
    const [jadwal] = await pool.query('SELECT * FROM angsuran WHERE pinjaman_id = ? ORDER BY angsuran_ke ASC', [id]);
    return ok(res, 'Pinjaman disetujui dan jadwal angsuran dibuat', { ...updated[0], jadwal_angsuran: jadwal });
  } catch (err) {
    await conn.rollback();
    return fail(res, err.message || 'Gagal menyetujui pinjaman', 500);
  } finally {
    conn.release();
  }
});

router.patch('/:id/tolak', requireRole('pengurus'), async (req, res) => {
  const id = Number(req.params.id);
  const catatan = String(req.body.catatan_pengurus || '').trim();
  if (!catatan) return fail(res, 'Catatan penolakan wajib diisi', 400);

  const [rows] = await pool.query('SELECT * FROM pinjaman WHERE id = ? LIMIT 1', [id]);
  if (!rows.length) return fail(res, 'Pinjaman tidak ditemukan', 404);
  if (rows[0].status !== 'diajukan') return fail(res, 'Hanya pinjaman berstatus diajukan yang dapat ditolak', 400);

  await pool.query(
    "UPDATE pinjaman SET diproses_oleh = ?, status = 'ditolak', catatan_pengurus = ? WHERE id = ?",
    [req.user.id, catatan, id]
  );

  const [updated] = await pool.query('SELECT * FROM pinjaman WHERE id = ?', [id]);
  return ok(res, 'Pengajuan pinjaman ditolak', updated[0]);
});

router.delete('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const [rows] = await pool.query('SELECT * FROM pinjaman WHERE id = ? LIMIT 1', [id]);
  if (!rows.length) return fail(res, 'Pinjaman tidak ditemukan', 404);

  const p = rows[0];
  if (req.user.role === 'anggota' && (p.anggota_id !== req.user.id || p.status !== 'diajukan')) {
    return fail(res, 'Anggota hanya dapat membatalkan pengajuan milik sendiri yang masih diajukan', 403);
  }
  if (req.user.role === 'pengurus' && !['diajukan', 'ditolak'].includes(p.status)) {
    return fail(res, 'Pengurus hanya dapat menghapus pinjaman berstatus diajukan atau ditolak', 400);
  }

  await pool.query('DELETE FROM pinjaman WHERE id = ?', [id]);
  return ok(res, 'Pinjaman berhasil dihapus');
});

module.exports = router;