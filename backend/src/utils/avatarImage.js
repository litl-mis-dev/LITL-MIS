const sharp = require('sharp')

// Profile pictures are stored at a public R2 URL (officers' photos also show
// on the landing page), so the uploaded file is never kept as is: phone
// photos carry EXIF data such as the GPS location they were taken at. The
// image is turned upright (EXIF orientation), shrunk to fit 512 × 512 and
// re-encoded as WebP, which drops all metadata. Animated GIFs keep their
// first frame.
const AVATAR_MAX_SIZE = 512

async function normalizeAvatar(buffer) {
  return sharp(buffer)
    .rotate()
    .resize(AVATAR_MAX_SIZE, AVATAR_MAX_SIZE, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 85 })
    .toBuffer()
}

module.exports = { normalizeAvatar, AVATAR_MAX_SIZE }
