# LITL-MIS server runbook (Hostinger)

How to run database maintenance on the live API (`api.litltrece.me`). These are
the steps that are known to work on Hostinger's shared hosting. Never put real
passwords or secrets in this file.

## Things that are different on this host

- **Migrations don't run on deploy.** A redeploy builds and restarts the app
  but never touches the database. New migrations must be applied by hand
  (see "Apply new migrations").
- **Node isn't on the SSH `PATH`.** Turn it on for the session:
  `export PATH=/opt/alt/alt-nodejs22/root/usr/bin:$PATH`
- **The running app's `node_modules` isn't reachable over SSH.** The latest
  build's source is in `~/domains/api.litltrece.me/hbuilds/last-source`
  without packages, so work in a temporary copy (below).
- **Never run bare `npx prisma ...` on the server.** With no local Prisma it
  downloads the newest Prisma (8+), which doesn't match this project
  (5.22.0). Always use `node_modules/.bin/prisma`.
- **The Prisma engine can panic in SSH sessions** with
  `PANIC: timer has gone away` (account thread limits). Schema commands
  (`migrate deploy` / `migrate reset`) worked; `npm run seed:permissions` did
  not. Use `prisma/seed-permissions.sql` in phpMyAdmin instead.
- **The app connects to MySQL at `127.0.0.1:3306`**, never `localhost` or
  the `srvNNNN.hstgr.io` address (that one is only for Remote MySQL).
- **The database takes only a few connections per account.** The API uses at
  most 5 (`src/lib/prisma.js`) and tries a query again when the database
  briefly refuses it. With more, a burst of notifications got "Can't reach
  database server". To change the number, add `?connection_limit=N` to
  `DATABASE_URL`; that wins over the default.
- **Rate limits and sign-in lockouts are kept in the API's memory.** That is
  fine while the API runs as one process, but every deploy or restart resets
  them. Running several API processes would need them stored in the database.

## Prepare a maintenance copy (every time)

```
ssh -p 65002 u757713338@SERVER_IP          # from your computer
export PATH=/opt/alt/alt-nodejs22/root/usr/bin:$PATH
cp -r ~/domains/api.litltrece.me/hbuilds/last-source ~/litl-maint
cd ~/litl-maint
ls prisma/migrations                       # check the expected migrations are there
npm ci
node_modules/.bin/prisma -v                # must say prisma : 5.22.0
export DATABASE_URL='mysql://DB_USER:DB_PASSWORD@127.0.0.1:3306/DB_NAME'
```

Encode special characters in the password: `@` → `%40`, `#` → `%23`,
`:` → `%3A`, `/` → `%2F`, `?` → `%3F`, `%` → `%25`.

When finished:

```
unset DATABASE_URL
cd ~ && rm -rf ~/litl-maint
history -c
exit
```

## Deploy checklist

1. Merge the pull request; wait for the API and website builds to finish.
2. If the release adds a folder under `backend/prisma/migrations`, apply it
   (next section) right away.
3. Open `https://api.litltrece.me/api/health/ready`. It must say
   `{"status":"ready"}`. `"reason":"database migrations pending"` means
   step 2 is still needed; plain `unavailable` means the database can't be
   reached. The uptime monitor watches this same address.
4. Open the site and sign in once to check it loads.

## Apply new migrations (keeps all data)

After deploying code that adds a migration:

```
node_modules/.bin/prisma migrate deploy
```

It lists the migrations it applied. "No pending migrations" means the database
was already up to date.

## Fresh start (deletes ALL data)

The migrations were squashed into one (`20261116130000_initial_schema`) on
2026-11-16. A database created before that must go through this fresh start
once: `migrate deploy` on it fails because its tables already exist.

1. **Back up first** unless the data is disposable: phpMyAdmin → Export.
2. Note the current highest user ID: `SELECT MAX(id) FROM User;`
3. In the maintenance copy:
   ```
   node_modules/.bin/prisma migrate reset
   ```
   Check it names your database at `127.0.0.1:3306` before typing `y`.
4. Permissions: run `prisma/seed-permissions.sql` in phpMyAdmin → SQL tab
   (or `NODE_ENV=production npm run seed:permissions` if it doesn't panic).
   Expect `permissions: 171`.
5. **Stop old logins from matching new accounts.** User IDs restart at 1 but
   old login cookies stay valid for up to 30 days (a session renews itself
   while it's in use). Do one of these **before anyone registers**:
   - rotate `JWT_SECRET` (and `RESET_TOKEN_SECRET`) in hPanel, or
   - `ALTER TABLE User AUTO_INCREMENT = <old max + 1>;` (use 1000 if the old
     max was small).
6. Redeploy (or restart) the API, then check
   `https://api.litltrece.me/api/health/ready` → `{"status":"ready"}`.
7. The **first person to register and verify becomes the Developer**. It
   approves the future President's registration and assigns the President,
   then has no further powers.

## Changing the database password

The API reads the password from the `DATABASE_URL` environment variable, so
after changing it in **Databases → Management**, update `DATABASE_URL` in the
Node.js environment variables and redeploy. Until then
`/api/health/ready` returns `unavailable`.

## Backups and restore

Three things hold LITL's records. Keep a copy of each somewhere other than
Hostinger and Cloudflare, owned by the organization (not by one officer), and
remember the copies contain members' personal data: share them with as few
people as possible.

| What | Where it lives | How to copy it | How often |
| --- | --- | --- | --- |
| Database (members, payments, events, ledger) | Hostinger MySQL | phpMyAdmin → Export → Quick → SQL | Weekly, and before every migration |
| Files (documents, certificates, photos, templates, ledger copies) | Cloudflare R2 bucket | Download the bucket with rclone (`rclone copy r2:BUCKET ./litl-r2-YYYY-MM-DD`) | Monthly |
| Environment variable values | Hostinger Node.js settings | Keep them in a password manager the President and adviser can open | Whenever one changes |

Hostinger also keeps its own backups (hPanel → **Backups**; how many and how
often depends on the plan). They are a second line, not the plan: they live
with the thing that might fail.

### Restoring the database

1. Create a new, empty database in **Databases → Management** (never import
   over the live one).
2. phpMyAdmin → select the new database → **Import** → choose the `.sql` file.
3. Point `DATABASE_URL` at the new database in the Node.js environment
   variables and redeploy.
4. Check `/api/health/ready` says `{"status":"ready"}` and sign in once.
5. Open **Hash Chain** and run verification. A restored database is older
   than the copy of the chain saved in R2, so it reports that the chain does
   not match the outside copy. That is expected after a restore: once the
   records look right, delete `ledger-anchors/latest.json` from the R2 bucket
   and a new copy is saved within 15 minutes. (The dated copies in
   `ledger-anchors/` stay as history.)
6. Write down what was restored, from which date, and why.

### Restoring files

Upload the saved folder back to the bucket with rclone
(`rclone copy ./litl-r2-YYYY-MM-DD r2:BUCKET`). Files keep their paths, so
the database's links to them work again.

### Test it once

Restore the latest export into a local MariaDB (XAMPP) and start the API
against it. A backup that has never been restored is a guess.

## If student data leaks (data breach)

A data breach is any time members' personal data is seen, copied, changed or
lost by someone who shouldn't have it. For example: someone signs in to an
officer's account, a database export ends up somewhere public, an officer
shares member details outside LITL, or the server is broken into. Student
records count as sensitive personal information under the Data Privacy Act,
so treat any leak of member data seriously. Work through these steps in order
and **write down what you do and when** as you go.

1. **Stop the leak.**
   - An officer's account was misused: the President or VP removes the
     officer role in Manage Roles, and the officer changes their password
     (a new password signs that account out everywhere).
   - Many accounts, or unsure which: rotate `JWT_SECRET` in hPanel and
     redeploy. This signs **everyone** out.
   - A secret leaked: change it where it lives and update the Node.js
     environment variables. For the database password see "Changing the
     database password"; R2 keys are made in the Cloudflare dashboard (delete
     the old key once the new one works); a new `QR_SIGNING_SECRET` replaces
     every member's QR code.
   - A file was shared publicly: take it down or ask whoever has it to delete
     it.
2. **Find out what happened.** Check the **Activity Logs** in the officers'
   site (who did what, and when; download the PDF to keep a copy) and the
   API's logs in hPanel. Keep the evidence: don't delete logs or accounts yet.
3. **Write it down.** What data leaked, how many students, how it happened,
   when it started, when it was found, and what was done to stop it.
4. **Tell the adviser and the CvSU Data Protection Officer the same day.**
   They decide with you whether it must be reported.
5. **Report within 72 hours if students could be seriously harmed.** Under the
   National Privacy Commission's rules, a breach of sensitive personal
   information (or information that could be used for identity fraud) that is
   likely to cause real harm must be reported to the NPC **and** to the
   affected students within 72 hours of finding out. The NPC's website
   (privacy.gov.ph) explains how to file the report. Tell students in plain
   words: what happened, what data, what LITL has done, what they should do
   (for example, change their password), and who to contact
   (`cvsu13.litl@gmail.com`).
6. **Stop it happening again.** Fix the cause, then check that
   `/api/health/ready` is `ready` and that sign-in works. Keep the written
   record, even if the breach didn't need to be reported.

This is a practical checklist, not legal advice. If unsure, ask the CvSU Data
Protection Officer.

## Environment variables

The API (`backend/.env` locally, the Node.js environment variables on
Hostinger) needs:

```
NODE_ENV=production
DATABASE_URL=
JWT_SECRET=
RESET_TOKEN_SECRET=
QR_SIGNING_SECRET=
FRONTEND_URL=
TRUST_PROXY=1
SMTP_HOST=smtp.hostinger.com
SMTP_PORT=465
SMTP_USER=
SMTP_PASS=
EMAIL_FROM=
ORGANIZATION_EMAIL=
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=
R2_PUBLIC_URL=
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_CONTACT_EMAIL=

# Optional (defaults shown)
# PORT=5000
# DOCUMENTS_MAX_FILE_SIZE_MB=20
# CERTIFICATE_MAX_FILE_SIZE_MB=10
# CERTIFICATE_MAX_FILES=10
# Only for prisma/seed.permissions.js: "true" lets it overwrite existing levels in production
# SEED_RESET_PERMISSIONS=false
```

The frontend build (`frontend/.env`) needs the deployed API; production
builds refuse localhost:

```
VITE_API_URL=https://api.litltrece.me/api
VITE_SOCKET_URL=https://api.litltrece.me
```

Push notifications need
`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_CONTACT_EMAIL`
(`npx web-push generate-vapid-keys` on your own computer); without them the API
logs a warning at startup and push is off.

`QR_SIGNING_SECRET` signs member QR codes, so only codes made by the system
check members in. It is required (the API won't start without it), must be
at least 32 characters and different from `JWT_SECRET` and
`RESET_TOKEN_SECRET`. Make one with
`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`.
Changing it gives every member a new QR code: cards printed before stop
working, and members get the new code on their next sign-in.
