// Reference numbers like DIS-2026-11-30-3: the date recorded (Philippine
// time) and a number that restarts each month, with no padding. A Return
// Fund shares its disbursement's date and number, and an audit ID follows
// the record it reviews. Runs against a fake Prisma; no database, email or
// network. Run with: npm test
const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')

const backend = path.resolve(__dirname, '..')
require.cache[require.resolve(path.join(backend, 'src/lib/prisma.js'))] = { exports: {} }
const { generateReference, returnFundReference, auditDisplayId } = require(path.join(backend, 'src/services/calculations.service'))

// A fake database holding these disbursement references.
const db = (references) => ({
  disbursement: {
    findMany: async ({ where }) => references
      .filter((reference) => reference.startsWith(where.reference.startsWith))
      .map((reference) => ({ reference })),
  },
})

// 2026-11-30 10:00 in the Philippines.
const NOV_30 = new Date('2026-11-30T02:00:00Z')

test('the first disbursement of a month is number 1, dated the day it is recorded', async () => {
  assert.equal(await generateReference(db([]), NOV_30), 'DIS-2026-11-30-1')
})

test('numbers count up within the month, whatever day each was recorded', async () => {
  const november = ['DIS-2026-11-02-1', 'DIS-2026-11-15-2']
  assert.equal(await generateReference(db(november), NOV_30), 'DIS-2026-11-30-3')
})

test('the number restarts in a new month', async () => {
  const november = ['DIS-2026-11-02-1', 'DIS-2026-11-15-2', 'DIS-2026-11-30-3']
  assert.equal(await generateReference(db(november), new Date('2026-12-01T02:00:00Z')), 'DIS-2026-12-01-1')
})

test('no padding and no upper limit: 9, 10 and beyond compare as numbers', async () => {
  const many = Array.from({ length: 10 }, (_, i) => `DIS-2026-11-0${(i % 9) + 1}-${i + 1}`)
  assert.equal(await generateReference(db(many), NOV_30), 'DIS-2026-11-30-11')
  assert.equal(await generateReference(db(['DIS-2026-11-20-149']), NOV_30), 'DIS-2026-11-30-150')
})

test('the date and month follow Philippine time, not the server clock (UTC)', async () => {
  // 11:59 PM on Nov 30 in the Philippines (3:59 PM UTC).
  assert.equal(await generateReference(db([]), new Date('2026-11-30T15:59:00Z')), 'DIS-2026-11-30-1')
  // 12:30 AM on Dec 1 in the Philippines, still Nov 30 in UTC: December's first.
  assert.equal(await generateReference(db(['DIS-2026-11-30-7']), new Date('2026-11-30T16:30:00Z')), 'DIS-2026-12-01-1')
})

test('references in the old DIS-001 style are ignored', async () => {
  assert.equal(await generateReference(db(['DIS-001', 'DIS-002']), NOV_30), 'DIS-2026-11-30-1')
})

test('a Return Fund shares its disbursement date and number', () => {
  assert.equal(returnFundReference('DIS-2026-11-30-3'), 'RET-2026-11-30-3')
  assert.equal(returnFundReference('DIS-2026-12-01-12'), 'RET-2026-12-01-12')
})

test('audit IDs follow the record they review', () => {
  assert.equal(auditDisplayId('DIS-2026-11-30-3'), 'AUD-DIS-2026-11-30-3')
  assert.equal(auditDisplayId('RET-2026-11-30-3'), 'AUD-RET-2026-11-30-3')
  assert.equal(auditDisplayId(undefined), '')
})
