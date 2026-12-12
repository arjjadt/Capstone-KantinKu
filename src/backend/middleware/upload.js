const multer = require('multer');
const path = require('path');
const { randomUUID: uuidv4 } = require('crypto');

const storage = (folder) => multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, path.join(__dirname, '..', 'uploads', folder));
  },
  filename: function (req, file, cb) {
    cb(null, uuidv4() + path.extname(file.originalname));
  }
});

const fileFilter = (req, file, cb) => {
  if (file.mimetype.startsWith('image/')) {
    cb(null, true);
  } else {
    const err = new Error('Not an image! Please upload an image.');
    err.statusCode = 400;
    cb(err, false);
  }
};

const uploadAvatar = multer({ storage: storage('avatars'), fileFilter, limits: { fileSize: 20 * 1024 * 1024 } });
const uploadMenu = multer({ storage: storage('menus'), fileFilter, limits: { fileSize: 20 * 1024 * 1024 } });
const uploadUmkm = multer({ storage: storage('umkm'), fileFilter, limits: { fileSize: 20 * 1024 * 1024 } });
const uploadPayment = multer({ storage: storage('payments'), fileFilter, limits: { fileSize: 10 * 1024 * 1024 } });

module.exports = {
  uploadAvatar,
  uploadMenu,
  uploadUmkm,
  uploadPayment
};
