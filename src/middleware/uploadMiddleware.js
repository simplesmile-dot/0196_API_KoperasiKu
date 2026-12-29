const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { fail } = require('../utils/response');

function createProofUploader(subFolder) {
  const targetDir = path.join(process.cwd(), 'uploads', subFolder);
  fs.mkdirSync(targetDir, { recursive: true });

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, targetDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
      const unique = `${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`;
      cb(null, unique);
    },
  });

  const fileFilter = (_req, file, cb) => {
    const allowedMime = ['image/jpeg', 'image/jpg', 'image/png'];
    const ext = path.extname(file.originalname).toLowerCase();
    const allowedExt = ['.jpg', '.jpeg', '.png'];
    if (allowedMime.includes(file.mimetype.toLowerCase()) && allowedExt.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Format berkas bukti harus JPG atau PNG'));
    }
  };

  const uploader = multer({
    storage,
    fileFilter,
    limits: { fileSize: 2 * 1024 * 1024 }, // 2 MB
  });

  return (req, res, next) => {
    uploader.single('bukti')(req, res, (err) => {
      if (!err) return next();
      if (err.code === 'LIMIT_FILE_SIZE') {
        return fail(res, 'Ukuran berkas bukti maksimal 2 MB', 400);
      }
      return fail(res, err.message || 'Gagal mengunggah berkas bukti', 400);
    });
  };
}

module.exports = { createProofUploader };