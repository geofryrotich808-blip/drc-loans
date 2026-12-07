# KAMUSANGA BLOCK — Telegram integration (separate backend)

This package adds a Node.js + PostgreSQL backend and a separate browser connector.
It does not replace or redesign the existing KAMUSANGA BLOCK HTML pages.

## Files
- `server.js` — API, Telegram bot polling, admin inline buttons.
- `package.json` — dependencies and Render start command.
- `schema.sql` — PostgreSQL tables.
- `.env.example` — environment variable names only; no secrets.
- `.gitignore` — prevents secrets and dependencies from being committed.
- `frontend-telegram.js` — separate browser connector for Page 4 and Page 5.
- `registered_members_template.csv` — optional template for organizing the existing member register offline.

## Admin workflow
1. Customer submits receiving phone and group number on Page 4.
2. Telegram sends details to the admin with ALLOW, REJECT NUMBER, REJECT GROUP NUMBER.
3. REJECT NUMBER returns the customer to the phone number field; REJECT GROUP NUMBER returns them to the group number field. The other field remains unchanged.
4. ALLOW continues to the existing membership number page.
5. Customer submits membership number.
6. Telegram sends a second message with ALLOW and REJECT.
7. REJECT returns the customer to the membership number field; ALLOW continues to the existing final page.

The admin must compare the submitted details with the group's own records. This starter does not automatically certify membership or approve a loan.

## Render setup
1. Create a PostgreSQL database in Render.
2. Open its connection details and copy the **Internal Database URL** when the web service and database are in the same Render region.
3. Create a Render Web Service from the GitHub repository containing these files.
4. Set Build Command: `npm install`
5. Set Start Command: `npm start`
6. In Render > Environment, add:
   - `TELEGRAM_BOT_TOKEN` — token from BotFather
   - `TELEGRAM_ADMIN_CHAT_ID` — numeric chat ID of the admin
   - `DATABASE_URL` — Render PostgreSQL Internal Database URL
7. Run `schema.sql` once against the database using Render's database shell or a PostgreSQL client.
8. Start the bot by opening Telegram and sending `/start` to it from the admin account.

## Find the admin chat ID
1. Deploy the bot service first with a temporary numeric value in `TELEGRAM_ADMIN_CHAT_ID` if the environment field is required.
2. Open your bot in Telegram and send `/myid`.
3. The bot replies with your numeric Telegram chat ID.
4. Copy that number into Render > Environment as `TELEGRAM_ADMIN_CHAT_ID`, then redeploy.
5. Send `/start` to the bot. Verification messages will be sent to this admin chat.

Never share your bot token in chat or commit it to GitHub.

## Keep the original HTML file unchanged
Place your existing website file in the repository root and name it `index.html`. Put the files in this package beside it in the same GitHub repository. The included `server.js` serves the existing HTML and injects the separate `frontend-telegram.js` reference into the page response at runtime. It does not edit or overwrite your original HTML file.

The connector expects these existing form IDs:
`receivingForm`, `membershipForm`, `receivingPhone`, `receivingGroup`, and `membership`.

Deploy the project as a Render **Web Service**, not a Static Site, because the Node.js server must run to receive Telegram callbacks and customer verification requests.

Important: if the site is deployed from a separate static host/domain rather than this Render web service, configure the connector's `API_BASE` in `frontend-telegram.js` to the backend URL and configure appropriate CORS restrictions on the backend before launch. Do not use `*` CORS in production.

## Important production notes
- This is a starter integration. Test with dummy applications before real customer use.
- Protect the admin Telegram account with two-step verification.
- Keep `.env` private. Only use Render Environment variables in production.
- The database stores personal application details. Restrict database access and establish a lawful retention and privacy policy.
- Add stricter authentication, CSRF/origin controls, audit logs, and abuse protection before public production use.
- A browser must remain open on the application page while waiting for the admin decision.
- The one-minute membership countdown in the existing page may need adjustment because an admin may take longer than one minute to respond. Test this interaction before launch.
- Loan approval is not automatic; Telegram verification only checks the submitted member details.
