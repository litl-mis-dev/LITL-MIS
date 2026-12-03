import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import logo from "../assets/images/LogoAndText.png";
import "../assets/styles/LandingPage.css";

// The Privacy Notice (Data Privacy Act of 2012, RA 10173) that Registration
// and the account setup page ask students to agree to. It describes what the
// system actually stores: keep it in step when that changes.
const CONTACT_EMAIL = "litl.mis.dev@gmail.com";

export default function PrivacyNotice() {
  const navigate = useNavigate();

  // Opened from the bottom of the landing page: start at the top.
  useEffect(() => { window.scrollTo(0, 0); }, []);

  return (
    <div className="landing-page verification-page">
      <header className="verification-page__header">
        <button type="button" className="landing-brand" onClick={() => navigate("/")} aria-label="Return to landing page">
          <img src={logo} alt="League of Information Technology Leaders" />
        </button>
        <button type="button" className="verification-page__back" onClick={() => navigate("/")}>← Back to home</button>
      </header>

      <main className="verification-page__main privacy-page__main">
        <div className="verification-page__intro">
          <p className="landing-kicker">League of Information Technology Leaders</p>
          <h1>Privacy Notice</h1>
          <p>Last updated: December 3, 2026</p>
        </div>

        <article className="privacy-page__content">
          <p>
            LITL respects your privacy and follows the <strong>Data Privacy Act of 2012 (Republic Act No. 10173)</strong>.
            This notice explains what the LITL Management Information System (LITL MIS) collects, why, who can see it,
            and what your rights are.
          </p>

          <h2>1. What we collect</h2>
          <ul>
            <li><strong>Account details:</strong> name, student number, email address (CvSU or personal), sex, year level, section, and your password. Passwords are stored scrambled, so no one can read them.</li>
            <li><strong>Accounts added by an officer:</strong> the President or Vice President enters your name, student number, sex, year level, section and email. You then set your own password through a link sent to your email.</li>
            <li><strong>Profile photo (optional):</strong> location and other hidden photo data are removed when you upload it.</li>
            <li><strong>Membership records:</strong> membership fee payments, membership status, membership card and certificates.</li>
            <li><strong>Event records:</strong> event attendance (QR check-ins) and event certificates.</li>
            <li><strong>Notifications:</strong> in-app notifications and, if you turn them on, browser push notification settings.</li>
            <li><strong>Activity records:</strong> important actions in the system (for example sign-ins, approvals and recorded payments) are logged for security and accountability.</li>
            <li><strong>Members List:</strong> officers may upload the list of students allowed to join. It keeps only student numbers and last names, which are used to approve matching registrations.</li>
            <li><strong>Contact form:</strong> your name, email and message are sent to LITL&apos;s email and are not stored in the system.</li>
          </ul>

          <h2>2. Why we use it</h2>
          <ul>
            <li>To confirm that you are a student and approve your membership.</li>
            <li>To record membership fees, event attendance and certificates.</li>
            <li>To send you account emails, announcements and reminders.</li>
            <li>To keep the system secure and the organization&apos;s records accurate and accountable.</li>
          </ul>
          <p>We do <strong>not</strong> sell your information or use it for advertising.</p>

          <h2>3. Who can see it</h2>
          <ul>
            <li><strong>You:</strong> your own profile, payments, attendance and certificates.</li>
            <li><strong>LITL officers:</strong> only the parts their role needs (for example, the Finance officer sees payments). Every officer&apos;s access is limited by role.</li>
            <li><strong>The public:</strong> officers&apos; names, positions and photos on the home page, and a certificate&apos;s holder name and details when someone verifies it.</li>
          </ul>

          <h2>4. Service providers</h2>
          <p>
            The system runs on <strong>Hostinger</strong> (website, database and email) and <strong>Cloudflare R2</strong> (file storage).
            Push notifications are delivered by your browser&apos;s push service (Google, Apple or Mozilla).
            These providers only store or deliver the data for LITL.
          </p>

          <h2>5. How long we keep it</h2>
          <ul>
            <li>Unfinished registrations are deleted automatically once their verification code expires.</li>
            <li>One-time codes are deleted automatically after they expire.</li>
            <li>Notifications you have read are deleted after 90 days. Unread ones are kept.</li>
            <li>Documents moved to trash are deleted permanently after 30 days.</li>
            <li>Membership, payment and attendance records are kept for LITL&apos;s financial and audit records.</li>
          </ul>

          <h2>6. How we protect it</h2>
          <p>
            Encrypted connections (HTTPS), scrambled passwords, role-based access, limits on sign-in attempts,
            file links that expire after a few minutes, and a tamper-evident record of financial actions.
          </p>

          <h2>7. Your rights</h2>
          <p>Under the Data Privacy Act, you have the right to:</p>
          <ul>
            <li>be informed about how your data is used;</li>
            <li><strong>access</strong> your data and get a <strong>copy</strong> of it;</li>
            <li><strong>correct</strong> data that is wrong or out of date;</li>
            <li><strong>object</strong> to how your data is used;</li>
            <li>ask for your data to be <strong>deleted or blocked</strong>;</li>
            <li><strong>file a complaint</strong> with the National Privacy Commission (<a href="https://privacy.gov.ph" target="_blank" rel="noopener noreferrer">privacy.gov.ph</a>).</li>
          </ul>

          <h2>8. Contact us</h2>
          <p>
            For privacy questions or requests (to see, correct or delete your data), email{" "}
            <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
          </p>
        </article>
      </main>
    </div>
  );
}
