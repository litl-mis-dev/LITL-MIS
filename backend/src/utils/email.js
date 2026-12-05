const path = require('path')
const nodemailer = require('nodemailer')

// Hostinger email over SMTP. Port 465 uses implicit TLS; 587 upgrades with STARTTLS.
const SMTP_PORT = Number(process.env.SMTP_PORT || 465)

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'smtp.hostinger.com',
  port: SMTP_PORT,
  secure: SMTP_PORT === 465,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
})

// Where members can actually reach someone; the sender address is no-reply.
// LITL's own inbox, which officers read; same as the Privacy Notice and Terms.
const CONTACT_EMAIL = 'cvsu13.litl@gmail.com'

// Every email opens with the LITL logo so members can tell it's genuine. The
// image travels inside the email (a CID attachment), so it shows without the
// "display images" prompt that linked images get.
const LOGO_CID = 'litl-logo'
const LOGO_PATH = path.join(__dirname, '../../assets/email-logo.png')
const LOGO_HEADER = `<div style="text-align: center; margin-bottom: 16px;">`
  + `<img src="cid:${LOGO_CID}" alt="LITL" width="64" height="64" style="display: inline-block; width: 64px; height: 64px;" />`
  + `</div>`

// Closes every email sent to members, advisers and students: who it is from,
// that replies go nowhere, and where to write instead.
const SIGN_OFF = `
      <p style="color: #444; font-size: 14px; margin-top: 24px;">
        Thank you,<br /><strong>League of Information Technology Leaders</strong>
      </p>`
const NO_REPLY_FOOTER = `
      <hr style="border: none; border-top: 1px solid #e4e4e7; margin: 24px 0 12px;" />
      <p style="color: #888; font-size: 12px;">
        This is an automated message from LITL MIS. Please do not reply to this email.
        For questions, email us at <a href="mailto:${CONTACT_EMAIL}" style="color: #ef8315;">${CONTACT_EMAIL}</a>.
      </p>`

// Puts the logo at the top of the email's content (right after its first tag)
// and, for automated emails, the sign-off and no-reply footer at its end.
function withLayout(html, automated) {
  const firstTagEnd = html.indexOf('>')
  let out = firstTagEnd === -1 ? LOGO_HEADER + html : html.slice(0, firstTagEnd + 1) + LOGO_HEADER + html.slice(firstTagEnd + 1)
  if (automated) {
    const lastClose = out.lastIndexOf('</div>')
    out = lastClose === -1 ? out + SIGN_OFF + NO_REPLY_FOOTER : out.slice(0, lastClose) + SIGN_OFF + NO_REPLY_FOOTER + out.slice(lastClose)
  }
  return out
}

// The opening line of every email to a person.
const greeting = (name) => `<p style="color: #444; font-size: 14px;">Greetings${name ? `, ${name}` : ''}!</p>`

// The plain-text copy sent alongside the HTML, for text-only mail apps and
// spam filters that expect one. Links become "label: address".
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' }
function htmlToText(html) {
  const KEEP_BREAK = '\u0001' // a line break someone typed (the contact form message)
  return html
    .replace(/(<p[^>]*white-space:\s*pre-wrap[^>]*>)([\s\S]*?)(<\/p>)/gi, (_, open, body, close) => open + body.replace(/\n/g, KEEP_BREAK) + close)
    .replace(/\s+/g, ' ')
    .replace(/<a\s[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href, label) => {
      const text = label.replace(/<[^>]+>/g, '').trim()
      const target = href.replace(/^mailto:/i, '')
      return text === target || text === href ? text : `${text}: ${target}`
    })
    .replace(/<hr[^>]*>/gi, '\n---\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h[1-6]|div|tr|table)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (e) => ENTITIES[e])
    .split('\n').map((line) => line.trim()).join('\n')
    .replaceAll(KEEP_BREAK, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// nodemailer throws on failure, so a failed send reaches the caller's try/catch.
// `automated: false` (the contact form) leaves out the sign-off and no-reply footer.
const sendMail = ({ automated = true, ...message }) => {
  const html = message.html && withLayout(message.html, automated)
  return transporter.sendMail({
    from: process.env.EMAIL_FROM,
    ...message,
    ...(html && {
      html,
      text: htmlToText(html.replace(LOGO_HEADER, '')),
      attachments: [...(message.attachments ?? []), { filename: 'litl-logo.png', path: LOGO_PATH, cid: LOGO_CID }],
    }),
  })
}

const PURPOSES = {
  EMAIL_VERIFICATION: {
    subject: 'Verify your LITL account',
    heading: 'Verify your email address',
    body:    'Use the code below to complete your registration. It expires in 10 minutes.',
  },
  PASSWORD_RESET: {
    subject: 'Reset your LITL password',
    heading: 'Reset your password',
    body:    'Use the code below to reset your password. It expires in 10 minutes.',
  },
  EMAIL_CHANGE: {
    subject: 'Confirm your new email — LITL',
    heading: 'Confirm your email change',
    body:    'Use the code below to confirm your new email address. It expires in 10 minutes.',
  },
}

const sendOtpEmail = async (toEmail, otp, purpose) => {
  const { subject, heading, body } = PURPOSES[purpose] ?? {
    subject: 'Your LITL verification code',
    heading: 'Verification code',
    body:    'Use the code below. It expires in 10 minutes.',
  }

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
      <h2 style="color: #1a1a1a;">${heading}</h2>
      ${greeting()}
      <p style="color: #444; font-size: 14px;">${body}</p>
      <div style="background: #f4f4f5; padding: 16px; border-radius: 8px; text-align: center; margin: 20px 0;">
        <span style="font-size: 28px; font-weight: bold; letter-spacing: 4px; color: #1a1a1a;">${otp}</span>
      </div>
      <p style="color: #888; font-size: 12px;">
        Never share this code with anyone, including LITL officers. If you did not request it,
        you can safely ignore this email.
      </p>
    </div>
  `

  await sendMail({
    to: toEmail,
    subject,
    html,
  })
}

// Membership fee payment reminder — sent to members who are unpaid/have an
// unsettled obligation for the current active semester.
const sendPaymentReminderEmail = async (toEmail, firstName, semesterLabel) => {
  const name = escapeHtml(firstName || '')
  const semester = escapeHtml(semesterLabel)
  const membershipUrl = `${(process.env.FRONTEND_URL || '').replace(/\/$/, '')}/members/membership`
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
      <h2 style="color: #1a1a1a;">Membership Fee Not Yet Paid</h2>
      ${greeting(name)}
      <p style="color: #444; font-size: 14px;">
        Your membership fee for the <strong>${semester}</strong> is <strong>still unpaid</strong>.
        Please pay it to an LITL officer to keep your membership active and in good standing.
      </p>
      <div style="background: #fef2f2; border: 1px solid #fecaca; padding: 14px 16px; border-radius: 8px; margin: 20px 0;">
        <span style="font-size: 14px; color: #b91c1c; font-weight: 600;">
          Status: Unpaid for ${semester}
        </span>
      </div>
      ${emailButton(escapeHtml(membershipUrl), 'View my membership')}
      <p style="color: #888; font-size: 12px;">
        Already paid? Your payment may not have been recorded yet. Please contact an LITL
        officer so they can record it.
      </p>
    </div>
  `

  await sendMail({
    to: toEmail,
    subject: `Membership Fee Not Yet Paid — ${semesterLabel}`,
    html,
  })
}

const AFFILIATION_LABELS = {
  member: 'LITL Member',
  faculty: 'Faculty / Instructor',
  inside_org: 'Inside Organization',
  outside_org: 'Outside Organization',
}

// Escape untrusted user input before interpolating into the email HTML.
const escapeHtml = (value = '') =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

// "Bulletproof" email button: an orange table cell with the link inside, all
// inline styles. Gmail, Apple Mail, Yahoo and Outlook (desktop, which ignores
// padding/background on links but honours bgcolor on table cells) all show a
// solid orange, fully clickable button. Expects an already-escaped href/label.
const BRAND_ORANGE = '#ef8315'
const emailButton = (href, label) => `
      <table role="presentation" border="0" cellspacing="0" cellpadding="0" style="margin: 24px 0; border-collapse: separate;">
        <tr>
          <td align="center" bgcolor="${BRAND_ORANGE}" style="border-radius: 8px; background-color: ${BRAND_ORANGE};">
            <a href="${href}" target="_blank" rel="noopener"
               style="display: inline-block; padding: 13px 28px; border: 1px solid ${BRAND_ORANGE}; border-radius: 8px; background-color: ${BRAND_ORANGE}; color: #ffffff; font-family: Arial, Helvetica, sans-serif; font-size: 16px; font-weight: bold; line-height: 20px; text-decoration: none;">${label}</a>
          </td>
        </tr>
      </table>`

// Landing page "Contact" form submission — forwarded to the organization
// inbox. Reply-To is set to the sender's own email so officers can reply
// directly from their email client.
const sendContactFormEmail = async ({ name, email, affiliation, organization, subject, message }) => {
  const affiliationLabel = AFFILIATION_LABELS[affiliation] || 'Not specified'

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
      <h2 style="color: #1a1a1a;">New Contact Form Message</h2>
      <p style="color: #444; font-size: 14px;">
        <strong>From:</strong> ${escapeHtml(name)} (${escapeHtml(email)})<br/>
        <strong>Affiliation:</strong> ${escapeHtml(affiliationLabel)}${organization ? `<br/><strong>Organization / Department:</strong> ${escapeHtml(organization)}` : ''}
      </p>
      <div style="background: #f4f4f5; padding: 16px; border-radius: 8px; margin: 20px 0;">
        <p style="margin: 0 0 8px 0; font-size: 14px; color: #1a1a1a;"><strong>Subject:</strong> ${escapeHtml(subject)}</p>
        <p style="margin: 0; font-size: 14px; color: #444; white-space: pre-wrap;">${escapeHtml(message)}</p>
      </div>
      <p style="color: #888; font-size: 12px;">
        Sent via the LITL MIS public contact form. Reply directly to this email to respond to ${escapeHtml(name)}.
      </p>
    </div>
  `

  await sendMail({
    to: process.env.ORGANIZATION_EMAIL || process.env.EMAIL_FROM,
    replyTo: email,
    subject: `[Contact Form] ${subject}`,
    html,
    automated: false,
  })
}

// Registration decision — sent to the student right after an officer approves
// or rejects their registration. Students can't log in while pending/rejected,
// so they never subscribe to push; email is the one channel that always reaches them.
const sendRegistrationStatusEmail = async (toEmail, firstName, approved) => {
  const name = escapeHtml(firstName || '')
  const loginUrl = `${(process.env.FRONTEND_URL || '').replace(/\/$/, '')}/login`

  const html = approved
    ? `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
      <h2 style="color: #1a1a1a;">Registration Approved</h2>
      ${greeting(name)}
      <p style="color: #444; font-size: 14px;">
        Congratulations! Your LITL membership registration has been <strong>approved</strong>
        and your account is now active. You can sign in using your email and password.
      </p>
      ${emailButton(escapeHtml(loginUrl), 'Sign in')}
    </div>
  `
    : `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
      <h2 style="color: #1a1a1a;">Registration Not Approved</h2>
      ${greeting(name)}
      <p style="color: #444; font-size: 14px;">
        We're sorry, but your LITL membership registration was <strong>not approved</strong>.
        If you think this is a mistake, please contact an LITL officer or email us at
        <a href="mailto:${CONTACT_EMAIL}" style="color: ${BRAND_ORANGE};">${CONTACT_EMAIL}</a>.
      </p>
    </div>
  `

  await sendMail({
    to: toEmail,
    subject: approved ? 'Your LITL registration was approved' : 'Update on your LITL registration',
    html,
  })
}

// Invitation from the President to become an Adviser or Department Chair.
// The link carries the one-time token in the URL fragment (#token=…), which
// browsers never send to the server, so it stays out of hosting access logs.
const sendAdviserInviteEmail = async ({ toEmail, firstName, titleLabel, link, expiresAt }) => {
  const name = escapeHtml(firstName || '')
  const title = escapeHtml(titleLabel)
  const expires = escapeHtml(new Date(expiresAt).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' }))
  const href = escapeHtml(link)

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
      <h2 style="color: #1a1a1a;">You're invited to LITL MIS</h2>
      ${greeting(name)}
      <p style="color: #444; font-size: 14px;">
        The LITL President has invited you to join LITL MIS as <strong>${title}</strong>.
        Open the link below to set your password and activate your account.
      </p>
      ${emailButton(href, 'Accept invitation')}
      <p style="color: #888; font-size: 12px; word-break: break-all;">
        Button not working? Copy this link into your browser:<br />
        <a href="${href}" style="color: ${BRAND_ORANGE};">${href}</a>
      </p>
      <p style="color: #888; font-size: 12px;">
        This link works once and expires on ${expires} (Philippine time). If you weren't expecting
        this invitation, you can ignore this email.
      </p>
    </div>
  `

  await sendMail({
    to: toEmail,
    subject: `Invitation: ${titleLabel} — LITL MIS`,
    html,
  })
}

// Sent when the President or VP adds a member who hasn't registered: the link
// lets them set a password and start using the account. The one-time token is
// in the URL fragment (#token=…), so it stays out of hosting access logs.
const sendMemberSetupEmail = async ({ toEmail, firstName, link, expiresAt }) => {
  const name = escapeHtml(firstName || '')
  const expires = escapeHtml(new Date(expiresAt).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' }))
  const href = escapeHtml(link)

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
      <h2 style="color: #1a1a1a;">Set up your LITL account</h2>
      ${greeting(name)}
      <p style="color: #444; font-size: 14px;">
        An LITL officer added you as a member of the League of Information Technology Leaders.
        Open the link below to set your password and start using your account.
      </p>
      ${emailButton(href, 'Set up my account')}
      <p style="color: #888; font-size: 12px; word-break: break-all;">
        Button not working? Copy this link into your browser:<br />
        <a href="${href}" style="color: ${BRAND_ORANGE};">${href}</a>
      </p>
      <p style="color: #888; font-size: 12px;">
        This link works once and expires on ${expires} (Philippine time). If you weren't expecting
        this email, you can ignore it or contact an LITL officer.
      </p>
    </div>
  `

  await sendMail({ to: toEmail, subject: 'Set up your LITL account', html })
}

// Sent to the old and the new address when an officer corrects a member's
// email, so a wrong change doesn't go unnoticed.
const sendEmailChangedByOfficerEmail = async (toEmail, { firstName, newEmail, isOldAddress }) => {
  const name = escapeHtml(firstName || '')
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
      <h2 style="color: #1a1a1a;">Your LITL email was updated</h2>
      ${greeting(name)}
      <p style="color: #444; font-size: 14px;">
        An LITL officer updated the email address on your account to <strong>${escapeHtml(newEmail)}</strong>.
        ${isOldAddress ? 'From now on, sign in and receive LITL emails with that address.' : 'You can now sign in with this address.'}
      </p>
      <p style="color: #888; font-size: 12px;">If you didn't ask for this change, please contact an LITL officer.</p>
    </div>
  `
  await sendMail({ to: toEmail, subject: 'Your LITL email address was updated', html })
}

module.exports = { sendEmailChangedByOfficerEmail, sendOtpEmail, sendPaymentReminderEmail, sendContactFormEmail, sendRegistrationStatusEmail, sendAdviserInviteEmail, sendMemberSetupEmail }
