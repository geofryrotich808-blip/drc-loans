frequire("dotenv").config();

const express = require("express");
const TelegramBot = require("node-telegram-bot-api");
const { Pool } = require("pg");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const rateLimit = require("express-rate-limit");

const app = express();
app.use(express.json({ limit: "100kb" }));

const PORT = process.env.PORT || 3000;
const DATABASE_URL = process.env.DATABASE_URL;
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const ADMIN_CHAT_ID = process.env.TELEGRAM_ADMIN_CHAT_ID;

if (!DATABASE_URL || !BOT_TOKEN || !ADMIN_CHAT_ID) {
  console.error("Missing DATABASE_URL, TELEGRAM_BOT_TOKEN, or TELEGRAM_ADMIN_CHAT_ID.");
  process.exit(1);
}

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: process.env.PGSSLMODE === "disable" ? false : { rejectUnauthorized: false }
});

const bot = new TelegramBot(BOT_TOKEN, { polling: true });

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false
});

app.use("/api/", apiLimiter);

function newId() {
  return crypto.randomBytes(24).toString("hex");
}
function clean(value, max = 500) {
  return String(value ?? "").trim().slice(0, max);
}
function validPhone(phone) {
  return /^0[89]\d{8}$/.test(phone);
}
function validGroup(group) {
  return /^\d$/.test(group);
}

function adminOptions(stage, id) {
  if (stage === "membership") {
    return [[
      { text: "ALLOW", callback_data: `ma:${id}` },
      { text: "REJECT", callback_data: `mr:${id}` }
    ]];
  }

  return [[
    { text: "ALLOW", callback_data: `va:${id}` }
  ], [
    { text: "REJECT NUMBER", callback_data: `rn:${id}` },
    { text: "REJECT GROUP NUMBER", callback_data: `rg:${id}` }
  ]];
}
async function sendAdminMessage(text, keyboard) {
  return bot.sendMessage(ADMIN_CHAT_ID, text, {
    reply_markup: { inline_keyboard: keyboard }
  });
}
async function createRequest(stage, applicationId, details) {
  const id = newId();
  await pool.query(
    `INSERT INTO verification_requests
      (id, application_id, stage, status, submitted_details)
     VALUES ($1, $2, $3, 'pending', $4::jsonb)`,
    [id, applicationId, stage, JSON.stringify(details)]
  );
  return id;
}
async function getRequest(id) {
  const result = await pool.query(
    "SELECT * FROM verification_requests WHERE id = $1",
    [id]
  );
  return result.rows[0] || null;
}
function adminOptions(stage, id) {
  return [[
    {
      text: "ALLOW",
      callback_data: stage === "membership" ? `ma:${id}` : `va:${id}`
    },
    {
      text: "REJECT",
      callback_data: stage === "membership" ? `mr:${id}` : `rn:${id}`
    }
  ]];
}

bot.onText(/^\/myid(?:@\w+)?$/, async (msg) => {
  bot.sendMessage(msg.chat.id, `Your Telegram chat ID is: ${msg.chat.id}`);
});

bot.onText(/^\/start(?:@\w+)?$/, async (msg) => {
  if (String(msg.chat.id) !== String(ADMIN_CHAT_ID)) {
    return bot.sendMessage(msg.chat.id, "This bot is for KAMUSANGA BLOCK application administration.");
  }
  bot.sendMessage(msg.chat.id, "KAMUSANGA BLOCK bot is connected. New application verification requests will appear here.");
});

bot.on("callback_query", async (query) => {
  try {
    if (String(query.message.chat.id) !== String(ADMIN_CHAT_ID)) {
      await bot.answerCallbackQuery(query.id, { text: "Not authorized." });
      return;
    }
    const [action, id] = String(query.data || "").split(":");
    const request = await getRequest(id);
    if (!request || request.status !== "pending") {
      await bot.answerCallbackQuery(query.id, { text: "This request is no longer pending." });
      return;
    }

    const decisions = {
      va: "approved",
      rn: "rejected_number",
      rg: "rejected_group",
      ma: "approved",
      mr: "rejected_membership"
    };
    const decision = decisions[action];
    if (!decision) {
      await bot.answerCallbackQuery(query.id, { text: "Unknown action." });
      return;
    }

    const expectedStage = action === "ma" || action === "mr" ? "membership" : "member";
    if (request.stage !== expectedStage) {
      await bot.answerCallbackQuery(query.id, { text: "This button does not match the verification stage." });
      return;
    }

    await setDecision(id, decision);
    await bot.answerCallbackQuery(query.id, { text: "Decision saved." });

    const labels = {
      approved: "APPROVED",
      rejected_number: "PHONE NUMBER REJECTED",
      rejected_group: "GROUP NUMBER REJECTED",
      rejected_membership: "MEMBERSHIP NUMBER REJECTED"
    };
    await bot.editMessageReplyMarkup(
      { inline_keyboard: [] },
      { chat_id: query.message.chat.id, message_id: query.message.message_id }
    );
    await bot.sendMessage(ADMIN_CHAT_ID, `Decision recorded: ${labels[decision]}\nReference: ${id}`);
  } catch (error) {
    console.error("Telegram callback error:", error);
    try { await bot.answerCallbackQuery(query.id, { text: "Could not save decision. Try again." }); } catch {}
  }
});

app.get("/health", (_req, res) => res.json({ ok: true }));

// Called after the customer enters the receiving phone and group number.
// The admin compares these details with the group's existing member records.
app.post("/api/verify-member", async (req, res) => {
  try {
    const body = req.body || {};
    const phone = clean(body.phone, 10);
    const group = clean(body.group, 1);
    const applicationId = clean(body.applicationId, 80) || newId();
    const details = body.application || {};

    if (!validPhone(phone)) return res.status(400).json({ error: "Enter a valid 10-digit registered phone number." });
    if (!validGroup(group)) return res.status(400).json({ error: "Group number must be one digit." });

    const applicant = {
      applicationId,
      name: clean(details.fullName, 100),
      email: clean(details.email, 120),
      contactNumber: clean(details.contactNumber, 10),
      loanAmount: Number(details.loanAmount || 0),
      repaymentMonths: Number(details.repaymentMonths || 0),
      operator: clean(details.operator, 30),
      receivingPhone: phone,
      groupNumber: group
    };

    const appInsert = await pool.query(
      `INSERT INTO applications
       (id, full_name, email, contact_number, loan_amount, repayment_months,
        operator, receiving_phone, group_number, application_data)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)
       ON CONFLICT (id) DO UPDATE SET
         full_name = EXCLUDED.full_name,
         email = EXCLUDED.email,
         contact_number = EXCLUDED.contact_number,
         loan_amount = EXCLUDED.loan_amount,
         repayment_months = EXCLUDED.repayment_months,
         operator = EXCLUDED.operator,
         receiving_phone = EXCLUDED.receiving_phone,
         group_number = EXCLUDED.group_number,
         application_data = EXCLUDED.application_data,
         updated_at = NOW()
       RETURNING id`,
      [
        applicationId, applicant.name, applicant.email, applicant.contactNumber,
        Number.isFinite(applicant.loanAmount) ? applicant.loanAmount : 0,
        Number.isFinite(applicant.repaymentMonths) ? applicant.repaymentMonths : 0,
        applicant.operator, phone, group, JSON.stringify(details)
      ]
    );

    const requestId = await createRequest("member", appInsert.rows[0].id, applicant);
    const message =
      `KAMUSANGA BLOCK — REGISTERED MEMBER CHECK\n\n` +
      `Name: ${applicant.name || "Not provided"}\n` +
      `Contact: ${applicant.contactNumber || "Not provided"}\n` +
      `Loan: $${applicant.loanAmount.toLocaleString("en-US")}\n` +
      `Period: ${applicant.repaymentMonths || "Not provided"} months\n` +
      `Operator: ${applicant.operator || "Not provided"}\n` +
      `Registered phone submitted: ${phone}\n` +
      `Group number submitted: ${group}\n\n` +
      `Compare the phone number and group number with your existing records.`;
    await sendAdminMessage(message, adminOptions("member", requestId));
    res.json({ requestId, status: "pending" });
  } catch (error) {
    console.error("verify-member error:", error);
    res.status(500).json({ error: "Could not submit member verification. Please try again." });
  }
});

// Called after the customer enters their membership number.
app.post("/api/verify-membership", async (req, res) => {
  try {
    const body = req.body || {};
    const applicationId = clean(body.applicationId, 80);
    const membershipNumber = clean(body.membershipNumber, 40);
    if (!applicationId || !membershipNumber) {
      return res.status(400).json({ error: "Application reference and membership number are required." });
    }

    const application = await pool.query(
      "SELECT * FROM applications WHERE id = $1",
      [applicationId]
    );
    if (!application.rows[0]) return res.status(404).json({ error: "Application not found. Please restart the application." });

    await pool.query(
      "UPDATE applications SET membership_number = $2, updated_at = NOW() WHERE id = $1",
      [applicationId, membershipNumber]
    );

    const details = {
      fullName: application.rows[0].full_name,
      receivingPhone: application.rows[0].receiving_phone,
      groupNumber: application.rows[0].group_number,
      membershipNumber
    };
    const requestId = await createRequest("membership", applicationId, details);
    const message =
      `KAMUSANGA BLOCK — MEMBERSHIP NUMBER CHECK\n\n` +
      `Name: ${details.fullName || "Not provided"}\n` +
      `Registered phone: ${details.receivingPhone}\n` +
      `Group number: ${details.groupNumber}\n` +
      `Membership number: ${membershipNumber}\n\n` +
      `Compare the membership number with your records.`;
    await sendAdminMessage(message, adminOptions("membership", requestId));
    res.json({ requestId, status: "pending" });
  } catch (error) {
    console.error("verify-membership error:", error);
    res.status(500).json({ error: "Could not submit membership verification. Please try again." });
  }
});

// Customer browser polls this endpoint while waiting for the admin decision.
app.get("/api/status/:requestId", async (req, res) => {
  try {
    const request = await getRequest(clean(req.params.requestId, 100));
    if (!request) return res.status(404).json({ error: "Verification request not found." });
    res.set("Cache-Control", "no-store");
    res.json({ status: request.status, stage: request.stage });
  } catch (error) {
    console.error("status error:", error);
    res.status(500).json({ error: "Could not check verification status." });
  }
});

// Serve the existing website without editing its original HTML file.
// The browser connector is injected into the response at runtime only.
app.get("/", (_req, res) => {
  const indexPath = path.join(__dirname, "index.html");
  fs.readFile(indexPath, "utf8", (error, html) => {
    if (error) {
      console.error("Could not read index.html:", error);
      return res.status(500).send("Website page not found. Place your existing website file in the repository root as index.html.");
    }
    const connectorTag = '<script src="/frontend-telegram.js" defer></script>';
    const servedHtml = html.includes("</body>")
      ? html.replace("</body>", `${connectorTag}\\n</body>`)
      : `${html}\\n${connectorTag}`;
    res.type("html").send(servedHtml);
  });
});
app.use(express.static(__dirname, { index: false }));

app.listen(PORT, () => console.log(`KAMUSANGA BLOCK server listening on ${PORT}`));
