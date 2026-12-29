// src/app.js
const path = require('path');
const express = require('express');
const cors = require('cors');
require('dotenv').config();

const authRoutes = require('./routes/authRoutes');
const profileRoutes = require('./routes/profileRoutes');
const anggotaRoutes = require('./routes/anggotaRoutes');
const jenisSimpananRoutes = require('./routes/jenisSimpananRoutes');
const simpananRoutes = require('./routes/simpananRoutes');
const pinjamanRoutes = require('./routes/pinjamanRoutes');
const angsuranRoutes = require('./routes/angsuranRoutes');
const dashboardRoutes = require('./routes/dashboardRoutes');
const laporanRoutes = require('./routes/laporanRoutes');
const { fail } = require('./utils/response');

const app = express();
const port = Number(process.env.PORT || 3000);

app.use(cors());
app.use(express.json());
app.use('/uploads', express.static(path.join(process.cwd(), 'uploads')));

app.get('/api/health', (_req, res) => {
  res.json({ success: true, message: 'KoperasiKu API berjalan', timestamp: new Date().toISOString() });
});

app.use('/api/auth', authRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/anggota', anggotaRoutes);
app.use('/api/jenis-simpanan', jenisSimpananRoutes);
app.use('/api/simpanan', simpananRoutes);
app.use('/api/pinjaman', pinjamanRoutes);
app.use('/api/angsuran', angsuranRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/laporan', laporanRoutes);

app.use((_req, res) => fail(res, 'Endpoint tidak ditemukan', 404));
app.use((err, _req, res, _next) => fail(res, err.message || 'Kesalahan internal server', 500));

app.listen(port, '0.0.0.0', () => {
  console.log(`KoperasiKu API berjalan di http://0.0.0.0:${port}`);
});