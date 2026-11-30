// Audit round 7: profile photos lose their hidden data (GPS location) and
// are resized before they're stored, and a reminder run still sending when
// the server shuts down gets time to finish. Runs locally with no database,
// email or network. Run with: npm test
const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const sharp = require('sharp')

const backend = path.resolve(__dirname, '..')
const { normalizeAvatar } = require(path.join(backend, 'src/utils/avatarImage'))
const { waitForBackgroundWork } = require(path.join(backend, 'src/utils/backgroundWork'))

test('shutdown waits for reminders that are still sending', async () => {
  let sent = 0
  const run = (async () => { for (let i = 0; i < 5; i++) { await new Promise((r) => setTimeout(r, 20)); sent++ } })()
  assert.equal(await waitForBackgroundWork(run, 2000), 'finished')
  assert.equal(sent, 5, 'every email in the run went out before shutdown')
})

test('shutdown never waits longer than the limit, and copes with no work or a failed run', async () => {
  const started = Date.now()
  assert.equal(await waitForBackgroundWork(new Promise(() => {}), 50), 'timed out')
  assert.ok(Date.now() - started < 1000)
  assert.equal(await waitForBackgroundWork(Promise.resolve(), 50), 'finished')
  assert.equal(await waitForBackgroundWork(Promise.reject(new Error('SMTP down')), 50), 'finished')
})

// A 2000 × 1000 phone-style photo, stored sideways (EXIF orientation 6),
// with a GPS location and camera details.
const phonePhoto = () => sharp({ create: { width: 2000, height: 1000, channels: 3, background: '#c45a00' } })
  .jpeg()
  .withMetadata({ orientation: 6 })
  .withExifMerge({
    IFD0: { Make: 'PhoneMaker', Model: 'Phone 15' },
    IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '14/1 16/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '120/1 52/1 0/1' },
  })
  .toBuffer()

test('profile photo: GPS and camera data are removed', async () => {
  const before = await sharp(await phonePhoto()).metadata()
  assert.ok(before.exif, 'the test photo starts with EXIF data')
  assert.equal(before.orientation, 6, 'the test photo is stored sideways')
  assert.ok(before.exif.includes(Buffer.from('PhoneMaker')), 'the test photo names its camera')

  const after = await sharp(await normalizeAvatar(await phonePhoto())).metadata()
  assert.equal(after.exif, undefined)
  assert.equal(after.format, 'webp')
})

test('profile photo: turned upright and shrunk to fit 512 × 512', async () => {
  const after = await sharp(await normalizeAvatar(await phonePhoto())).metadata()
  // Orientation 6 means the camera was turned: the stored 2000 × 1000 image
  // is really 1000 × 2000, so upright and shrunk it's 256 × 512.
  assert.deepEqual([after.width, after.height], [256, 512])
  assert.equal(after.orientation, undefined)
})

test('profile photo: small images are not enlarged; transparency is kept', async () => {
  const small = await sharp({ create: { width: 120, height: 80, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer()
  const after = await sharp(await normalizeAvatar(small)).metadata()
  assert.deepEqual([after.width, after.height], [120, 80])
  assert.equal(after.hasAlpha, true)
})
