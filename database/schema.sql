CREATE DATABASE IF NOT EXISTS koperasiku
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE koperasiku;

SET time_zone = '+07:00';

CREATE TABLE IF NOT EXISTS users (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  no_anggota VARCHAR(20) UNIQUE NULL,
  nama_lengkap VARCHAR(120) NOT NULL,
  email VARCHAR(120) NOT NULL UNIQUE,
  no_hp VARCHAR(25) NOT NULL,
  alamat TEXT NULL,
  nik VARCHAR(16) UNIQUE NULL,
  tanggal_bergabung DATE NULL,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('pengurus', 'anggota') NOT NULL DEFAULT 'anggota',
  status ENUM('menunggu', 'aktif', 'nonaktif') NOT NULL DEFAULT 'menunggu',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  token VARCHAR(512) NOT NULL UNIQUE,
  expires_at DATETIME NOT NULL,
  revoked TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_refresh_tokens_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS jenis_simpanan (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  kode VARCHAR(25) NOT NULL UNIQUE,
  nama VARCHAR(100) NOT NULL,
  nominal_default DECIMAL(15,2) NULL,
  dapat_ditarik TINYINT(1) NOT NULL DEFAULT 0,
  keterangan TEXT NULL,
  status ENUM('aktif', 'nonaktif') NOT NULL DEFAULT 'aktif',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS simpanan (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  anggota_id INT UNSIGNED NOT NULL,
  jenis_simpanan_id INT UNSIGNED NOT NULL,
  dicatat_oleh INT UNSIGNED NOT NULL,
  tipe ENUM('setor', 'tarik') NOT NULL,
  jumlah DECIMAL(15,2) NOT NULL,
  tanggal DATE NOT NULL,
  keterangan TEXT NULL,
  bukti_path VARCHAR(255) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_simpanan_anggota FOREIGN KEY (anggota_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_simpanan_jenis FOREIGN KEY (jenis_simpanan_id) REFERENCES jenis_simpanan(id) ON DELETE RESTRICT,
  CONSTRAINT fk_simpanan_pencatat FOREIGN KEY (dicatat_oleh) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS pinjaman (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  no_pinjaman VARCHAR(30) NOT NULL UNIQUE,
  anggota_id INT UNSIGNED NOT NULL,
  diproses_oleh INT UNSIGNED NULL,
  jumlah_pinjaman DECIMAL(15,2) NOT NULL,
  tenor_bulan INT NOT NULL,
  tujuan TEXT NOT NULL,
  bunga_persen DECIMAL(5,2) NULL,
  total_bunga DECIMAL(15,2) NULL,
  total_tagihan DECIMAL(15,2) NULL,
  sisa_tagihan DECIMAL(15,2) NULL,
  status ENUM('diajukan', 'disetujui', 'ditolak', 'lunas') NOT NULL DEFAULT 'diajukan',
  tanggal_pengajuan DATE NOT NULL,
  tanggal_persetujuan DATE NULL,
  catatan_pengurus TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_pinjaman_anggota FOREIGN KEY (anggota_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pinjaman_pemroses FOREIGN KEY (diproses_oleh) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS angsuran (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  pinjaman_id INT UNSIGNED NOT NULL,
  angsuran_ke INT NOT NULL,
  jatuh_tempo DATE NOT NULL,
  jumlah_pokok DECIMAL(15,2) NOT NULL,
  jumlah_bunga DECIMAL(15,2) NOT NULL,
  total_tagihan DECIMAL(15,2) NOT NULL,
  status ENUM('belum_bayar', 'menunggu_verifikasi', 'lunas') NOT NULL DEFAULT 'belum_bayar',
  metode ENUM('transfer', 'tunai') NULL,
  tanggal_bayar DATE NULL,
  bukti_path VARCHAR(255) NULL,
  catatan_verifikasi TEXT NULL,
  diverifikasi_oleh INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_angsuran_pinjaman FOREIGN KEY (pinjaman_id) REFERENCES pinjaman(id) ON DELETE CASCADE,
  CONSTRAINT fk_angsuran_verifikator FOREIGN KEY (diverifikasi_oleh) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- Seed awal Pengurus (password: Admin12345 -> ganti sesuai kebutuhan saat produksi)
INSERT INTO users (no_anggota, nama_lengkap, email, no_hp, alamat, nik, tanggal_bergabung, password_hash, role, status)
VALUES (
  'KP-0000',
  'Pengurus Utama KoperasiKu',
  'pengurus@koperasiku.local',
  '081234567890',
  'Kantor KoperasiKu',
  '3404010101900001',
  CURDATE(),
  '$2b$10$9CJ2bqTYT3ps5jYZi1BSp.RFouyhvzPQ0MwwvoiWTLajzDMXgmBkK',
  'pengurus',
  'aktif'
)
ON DUPLICATE KEY UPDATE email = VALUES(email);

INSERT INTO jenis_simpanan (kode, nama, nominal_default, dapat_ditarik, keterangan, status)
VALUES
  ('POKOK', 'Simpanan Pokok', 500000.00, 0, 'Simpanan awal keanggotaan', 'aktif'),
  ('WAJIB', 'Simpanan Wajib', 100000.00, 0, 'Simpanan rutin bulanan', 'aktif'),
  ('SUKARELA', 'Simpanan Sukarela', NULL, 1, 'Simpanan fleksibel dapat ditarik', 'aktif')
ON DUPLICATE KEY UPDATE nama = VALUES(nama);