import { useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import logo from "../assets/images/LogoAndText.png";
import "../assets/styles/LandingPage.css";

// The public Privacy Notice (Data Privacy Act of 2012, RA 10173) and Terms and
// Conditions. Both describe what the system actually does: keep them in step
// when that changes, and update the page's "Last updated" date. The "Page not
// found" page shares their frame.
const CONTACT_EMAIL = "cvsu13.litl@gmail.com";

function ContactEmail() {
  return <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;
}

// Shared page frame: the certificate verification page's header and layout.
function LegalPage({ title, updated, children }) {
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
          <h1>{title}</h1>
          {updated && <p>Last updated: {updated}</p>}
        </div>

        <article className="privacy-page__content">{children}</article>
      </main>
    </div>
  );
}

// Any address the site doesn't have. The host serves the app for every path,
// so the page can't answer with a real 404; it asks search engines not to
// index it instead.
export function NotFound() {
  useEffect(() => {
    document.title = "Page not found | LITL MIS";
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex";
    document.head.appendChild(robots);
    return () => robots.remove();
  }, []);

  return (
    <LegalPage title="Page not found">
      <p>The page you are looking for does not exist or has moved. Check the address, or go to the home page.</p>
      <p><Link to="/">Go to the home page</Link></p>
    </LegalPage>
  );
}

export function PrivacyNotice() {
  return (
    <LegalPage title="Privacy Notice" updated="December 5, 2026">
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

      <h2>7. Cookies</h2>
      <p>LITL MIS uses only the cookies it needs to work. There are no advertising, analytics or tracking cookies.</p>
      <ul>
        <li><strong>Sign-in cookie:</strong> keeps you signed in. It ends when you sign out, or after 30 days without use.</li>
        <li><strong>Registration cookie:</strong> lets you continue verifying your email if you refresh the page. It ends when the verification code expires.</li>
      </ul>
      <p>
        Your browser also remembers two settings on your device: whether the side menu is collapsed and whether you
        closed the notifications banner. Because the cookies are needed to sign in, there is no option to turn them off.
      </p>

      <h2>8. Your rights</h2>
      <p>Under the Data Privacy Act, you have the right to:</p>
      <ul>
        <li>be informed about how your data is used;</li>
        <li><strong>access</strong> your data and get a <strong>copy</strong> of it;</li>
        <li><strong>correct</strong> data that is wrong or out of date;</li>
        <li><strong>object</strong> to how your data is used;</li>
        <li>ask for your data to be <strong>deleted or blocked</strong>;</li>
        <li><strong>file a complaint</strong> with the National Privacy Commission (<a href="https://privacy.gov.ph" target="_blank" rel="noopener noreferrer">privacy.gov.ph</a>).</li>
      </ul>

      <h2>9. Contact us</h2>
      <p>
        For privacy questions or requests (to see, correct or delete your data), email <ContactEmail />.
        See also the <Link to="/terms">Terms and Conditions</Link>.
      </p>
    </LegalPage>
  );
}

export function TermsAndConditions() {
  return (
    <LegalPage title="Terms and Conditions" updated="December 5, 2026">
      <p>
        These terms explain the rules for using the LITL Management Information System (LITL MIS) of the League of
        Information Technology Leaders, Cavite State University – Trece Martires City Campus. By creating an account or
        using the system, you agree to them.
      </p>

      <h2>1. Who can use LITL MIS</h2>
      <ul>
        <li>Students who register as LITL members and are approved by an officer, or who are added by the President or Vice President.</li>
        <li>LITL officers and the organization&apos;s adviser, for their LITL work.</li>
        <li>Anyone may use the public pages, such as the home page, the contact form and certificate verification.</li>
      </ul>

      <h2>2. Your account</h2>
      <ul>
        <li>Give accurate, up-to-date information. Ask an officer to correct anything that is wrong.</li>
        <li>Each student may have only one account.</li>
        <li>Keep your password private and do not let anyone else use your account. You are responsible for what is done with it.</li>
        <li>If you think someone else has used your account, change your password and tell an LITL officer right away.</li>
      </ul>

      <h2>3. Acceptable use</h2>
      <p>You must not:</p>
      <ul>
        <li>sign in as someone else or share another person&apos;s account;</li>
        <li>forge, alter or misuse certificates, membership cards or QR codes, or check in to an event for someone else;</li>
        <li>try to get into parts of the system you are not allowed to use, or to break, overload or disrupt it;</li>
        <li>upload anything offensive, harmful, or that you do not have the right to share.</li>
      </ul>

      <h2>4. Officers and the adviser</h2>
      <ul>
        <li>Use members&apos; personal information only for LITL work, and keep it confidential.</li>
        <li>Do not copy, download or share member data outside LITL except when your role requires it.</li>
        <li>Record payments, attendance and other records honestly. Important actions are logged in the Activity Logs.</li>
        <li>When your term ends, your officer access is removed.</li>
      </ul>

      <h2>5. Records and certificates</h2>
      <p>
        Payments, attendance and certificates recorded in LITL MIS are LITL&apos;s official records. Certificates can be
        checked by anyone on the certificate verification page.
      </p>

      <h2>6. If these terms are broken</h2>
      <p>
        LITL may reject a registration, set a membership to inactive, remove an officer&apos;s role, or report serious
        cases to the university.
      </p>

      <h2>7. Your personal information</h2>
      <p>
        How LITL collects, uses and protects your information is explained in the <Link to="/privacy">Privacy Notice</Link>.
      </p>

      <h2>8. Changes to these terms</h2>
      <p>
        LITL may update these terms. The &quot;Last updated&quot; date above shows when they last changed, and using the
        system after a change means you accept the new terms.
      </p>

      <h2>9. Contact us</h2>
      <p>For questions about these terms, email <ContactEmail />.</p>
    </LegalPage>
  );
}
