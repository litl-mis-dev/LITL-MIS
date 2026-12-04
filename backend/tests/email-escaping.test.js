// SEC-09: values interpolated into the payment reminder email are HTML-escaped.
// Also: every email's greeting, sign-off, no-reply footer and plain-text copy.
// Run with: npm test
const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')

process.env.FRONTEND_URL = 'https://litltrece.me'
const sent = []
const nodemailer = require('nodemailer')
nodemailer.createTransport = () => ({ sendMail: async (m) => { sent.push(m) } })
const email = require(path.join(__dirname, '..', 'src', 'utils', 'email'))
const { sendPaymentReminderEmail } = email

const lastSent = async (send) => {
  sent.length = 0
  await send()
  return sent[0]
}

test('reminder email escapes the member name and semester label', async () => {
  const { html } = await lastSent(() => sendPaymentReminderEmail('m@cvsu.edu.ph', '<b>Juan</b> & Co', '1st <i>Sem</i>'))
  assert.ok(html.includes('&lt;b&gt;Juan&lt;/b&gt; &amp; Co'))
  assert.ok(html.includes('1st &lt;i&gt;Sem&lt;/i&gt;'))
  assert.ok(!html.includes('<b>Juan</b>'))
  assert.ok(!html.includes('<i>Sem</i>'))
})

const expiresAt = new Date('2026-12-11T09:30:00+08:00')
const AUTOMATED = {
  'verification code': () => email.sendOtpEmail('j@cvsu.edu.ph', '482913', 'EMAIL_VERIFICATION'),
  'registration approved': () => email.sendRegistrationStatusEmail('j@cvsu.edu.ph', 'Juan', true),
  'registration not approved': () => email.sendRegistrationStatusEmail('j@cvsu.edu.ph', 'Juan', false),
  'account setup link': () => email.sendMemberSetupEmail({ toEmail: 'j@cvsu.edu.ph', firstName: 'Juan', link: 'https://litltrece.me/set-up-account#token=t', expiresAt }),
  'adviser invitation': () => email.sendAdviserInviteEmail({ toEmail: 'm@cvsu.edu.ph', firstName: 'Juan', titleLabel: 'Adviser', link: 'https://litltrece.me/adviser-invite#token=t', expiresAt }),
  'payment reminder': () => sendPaymentReminderEmail('j@cvsu.edu.ph', 'Juan', '2026-2027 1st Semester'),
  'email changed by an officer': () => email.sendEmailChangedByOfficerEmail('j@cvsu.edu.ph', { firstName: 'Juan', newEmail: 'n@cvsu.edu.ph', isOldAddress: true }),
}

for (const [kind, send] of Object.entries(AUTOMATED)) {
  test(`${kind} email: greeting, sign-off, no-reply footer and a plain-text copy`, async () => {
    const { html, text } = await lastSent(send)
    assert.match(html, /Greetings(, Juan)?!/)
    assert.doesNotMatch(html, /Hello/)
    assert.match(html, /League of Information Technology Leaders/)
    assert.match(html, /Please do not reply to this email/)
    assert.match(html, /litl\.mis\.dev@gmail\.com/)
    assert.doesNotMatch(html, /LITL-MIS/)
    assert.ok(text, 'has a plain-text copy')
    assert.doesNotMatch(text, /<[a-z/][^>]*>/i)
    assert.match(text, /Greetings(, Juan)?!/)
    assert.match(text, /Please do not reply to this email/)
  })
}

test('names are greeted by first name only, and an unknown name gets a plain greeting', async () => {
  const named = await lastSent(() => email.sendRegistrationStatusEmail('j@cvsu.edu.ph', 'Juan', true))
  assert.match(named.html, /Greetings, Juan!/)
  const unnamed = await lastSent(() => email.sendRegistrationStatusEmail('j@cvsu.edu.ph', null, true))
  assert.match(unnamed.html, /Greetings!/)
})

test('verification codes warn never to share the code', async () => {
  const { html } = await lastSent(AUTOMATED['verification code'])
  assert.match(html, /Never share this code with anyone, including LITL officers/)
})

test('the reminder button opens the Membership tab, and links read "label: address" in plain text', async () => {
  const { html, text } = await lastSent(AUTOMATED['payment reminder'])
  assert.match(html, /href="https:\/\/litltrece\.me\/members\/membership"/)
  assert.match(text, /View my membership: https:\/\/litltrece\.me\/members\/membership/)
})

test('the contact form email keeps its layout, replies go to the visitor, and its text keeps line breaks', async () => {
  const { html, text, replyTo } = await lastSent(() => email.sendContactFormEmail({
    name: 'Ana', email: 'ana@example.com', affiliation: 'outside_org', subject: 'IT Week & more', message: 'Line one\nLine two',
  }))
  assert.equal(replyTo, 'ana@example.com')
  assert.doesNotMatch(html, /Please do not reply/)
  assert.doesNotMatch(html, /Greetings/)
  assert.match(text, /Subject: IT Week & more/)
  assert.match(text, /Line one\nLine two/)
})
