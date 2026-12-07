
const express = require("express");
const rateLimit = require("express-rate-limit");
const TelegramBot = require("node-telegram-bot-api");
const { Pool } = require("pg");
require("dotenv").config();

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const ADMIN_CHAT_ID = process.env.TELEGRAM_ADMIN_CHAT_ID;
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;

if (!process.env.DATABASE_URL || !ADMIN_CHAT_ID || !BOT_TOKEN) {
  throw new Error("Missing DATABASE_URL, TELEGRAM_ADMIN_CHAT_ID or TELEGRAM_BOT_TOKEN");
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes("localhost")
    ? false
    : { rejectUnauthorized: false }
});

const bot = new TelegramBot(BOT_TOKEN, { polling: true });

app.use("/api/", rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50
}));

function newId() {
  return require("crypto").randomUUID();
}

function clean(value, max = 120) {
  return String(value ?? "").trim().slice(0, max);
}

function validPhone(value) {
  return /^\d{10}$/.test(value);
}

function validGroup(value) {
  return /^\d{1,2}$/.test(value);
}

function adminOptions(stage, id) {
  const allowAction = stage === "member" ? "va" : "ma";
  const rejectAction = stage === "member" ? "vr" : "mr";

  return [[
    { text: "✅ ALLOW", callback_data: `${allowAction}:${id}` },
    { text: "❌ REJECT", callback_data: `${rejectAction}:${id}` }
  ]];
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

async function sendAdminMessage(message, stage, id) {
  return bot.sendMessage(ADMIN_CHAT_ID, message, {
    reply_markup: {
      inline_keyboard: adminOptions(stage, id)
    }
  });
}

async function getRequest(id) {
  const result = await pool.query(
    `SELECT * FROM verification_requests WHERE id = $1`,
    [id]
  );

  return result.rows[0] || null;
}

async function decideRequest(id, decision) {
  const result = await pool.query(
    `UPDATE verification_requests
     SET status = $2
     WHERE id = $1 AND status = 'pending'
     RETURNING *`,
    [id, decision]
  );

  return result.rows[0] || null;
}

async function notifyCustomer(applicationId, message) {
  const result = await pool.query(
    `SELECT application_data
     FROM applications
     WHERE id = $1`,
    [applicationId]
  );

  const data = result.rows[0]?.application_data || {};
  const chatId = data.telegramChatId;

  if (chatId) {
    await bot.sendMessage(chatId, message);
  }
}

bot.on("callback_query", async (query) => {
  try {
    if (String(query.message.chat.id) !== String(ADMIN_CHAT_ID)) {
      await bot.answerCallbackQuery(query.id, {
        text: "Not authorized."
      });
      return;
    }

    const [action, id] = String(query.data || "").split(":");

    const actions = {
      va: { stage: "member", decision: "approved" },
      vr: { stage: "member", decision: "rejected" },
      ma: { stage: "membership", decision: "approved" },
      mr: { stage: "membership", decision: "rejected" }
    };

    const selected = actions[action];

    if (!selected) {
      await bot.answerCallbackQuery(query.id, {
        text: "Unknown action."
      });
      return;
    }

    const request = await getRequest(id);

    if (!request || request.status !== "pending") {
      await bot.answerCallbackQuery(query.id, {
        text: "This request is no longer pending."
      });
      return;
    }

    if (request.stage !== selected.stage) {
      await bot.answerCallbackQuery(query.id, {
        text: "This button does not match the verification stage."
      });
      return;
    }

    const saved = await decideRequest(id, selected.decision);

    if (!saved) {
      await bot.answerCallbackQuery(query.id, {
        text: "This request has already been decided."
      });
      return;
    }

    await bot.answerCallbackQuery(query.id, {
      text: "Decision saved."
    });

    await bot.editMessageReplyMarkup(
      { inline_keyboard: [] },
      {
        chat_id: query.message.chat.id,
        message_id: query.message.message_id
      }
    );

    if (request.stage === "member" && selected.decision === "approved") {
      await bot.sendMessage(
        ADMIN_CHAT_ID,
        `PHONE AND GROUP APPROVED.\nApplication reference: ${request.application_id}\nCustomer can proceed to membership verification.`
      );
    } else {
      await bot.sendMessage(
        ADMIN_CHAT_ID,
        `Verification ${selected.decision.toUpperCase()}.\nStage: ${request.stage}\nReference: ${request.application_id}`
      );
    }

    if (request.stage === "membership" && selected.decision === "approved") {
      await notifyCustomer(request.application_id,
        "Your membership verification has been approved.");
    }

    if (selected.decision === "rejected") {
      await notifyCustomer(request.application_id,
        "Your verification was rejected. Please contact the administrator.");
    }

  } catch (error) {
    console.error("Telegram decision error:", error);

    try {
      await bot.answerCallbackQuery(query.id, {
        text: "Could not save decision."
      });
    } catch {}
  }
});
bot.onText(/\/start/, async (msg) => {
  if (String(msg.chat.id) === String(ADMIN_CHAT_ID)) {
    await bot.sendMessage(
      msg.chat.id,
      "KAMUSANGA BLOCK Telegram verification bot is connected successfully."
    );
  }
});
app.get("/", (req, res) => {
  res.sendFile(__dirname + "/index.html");
});
app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.post("/api/verify-member", async (req, res) => {
  try {
    const body = req.body || {};

    const phone = clean(body.phone, 10);
    const group = clean(body.group, 2);
    const details = body.application || {};
    const applicationId = clean(body.applicationId, 80) || newId();

    if (!validPhone(phone)) {
      return res.status(400).json({
        error: "Enter a valid 10-digit phone number."
      });
    }

    if (!validGroup(group)) {
      return res.status(400).json({
        error: "Enter a valid group number."
      });
    }

    const applicant = {
      fullName: clean(details.fullName, 100),
      email: clean(details.email, 120),
      contactNumber: clean(details.contactNumber, 20),
      loanAmount: Number(details.loanAmount || 0),
      repaymentMonths: Number(details.repaymentMonths || 0),
      operator: clean(details.operator, 30),
      receivingPhone: phone,
      groupNumber: group,
      telegramChatId: clean(body.telegramChatId, 40)
    };

    await pool.query(
      `INSERT INTO applications
       (id, full_name, email, contact_number, loan_amount,
        repayment_months, operator, receiving_phone,
        group_number, application_data)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)
       ON CONFLICT (id) DO UPDATE SET
       full_name = EXCLUDED.full_name,
       receiving_phone = EXCLUDED.receiving_phone,
       group_number = EXCLUDED.group_number,
       application_data = EXCLUDED.application_data,
       updated_at = NOW()`,
      [
        applicationId,
        applicant.fullName,
        applicant.email,
        applicant.contactNumber,
        Number.isFinite(applicant.loanAmount) ? applicant.loanAmount : 0,
        Number.isFinite(applicant.repaymentMonths) ? applicant.repaymentMonths : 0,
        applicant.operator,
        phone,
        group,
        JSON.stringify(applicant)
      ]
    );

    const requestId = await createRequest(
      "member",
      applicationId,
      applicant
    );

    await sendAdminMessage(
      `KAMUSANGA BLOCK — FIRST VERIFICATION\n\n` +
      `Name: ${applicant.fullName}\n` +
      `Contact: ${applicant.contactNumber}\n` +
      `Loan: $${applicant.loanAmount}\n` +
      `Period: ${applicant.repaymentMonths} months\n` +
      `Phone: ${phone}\n` +
      `Group: ${group}\n\n` +
      `Please verify the phone and group details.`,
      "member",
      requestId
    );

    res.json({
      success: true,
      status: "pending",
      applicationId
    });

  } catch (error) {
    console.error("First verification error:", error);
    res.status(500).json({
      error: "Could not submit verification."
    });
  }
});

app.post("/api/verify-membership", async (req, res) => {
  try {
    const body = req.body || {};
    const applicationId = clean(body.applicationId, 80);
    const membershipNumber = clean(body.membershipNumber, 80);

    if (!applicationId || !membershipNumber) {
      return res.status(400).json({
        error: "Application reference and membership number are required."
      });
    }

    const previous = await pool.query(
      `SELECT id FROM verification_requests
       WHERE application_id = $1
       AND stage = 'member'
       AND status = 'approved'
       ORDER BY created_at DESC LIMIT 1`,
      [applicationId]
    );

    if (!previous.rows.length) {
      return res.status(403).json({
        error: "First verification has not been approved."
      });
    }

    const application = await pool.query(
      `SELECT id FROM applications WHERE id = $1`,
      [applicationId]
    );

    if (!application.rows.length) {
      return res.status(404).json({
        error: "Application not found."
      });
    }

    await pool.query(
      `UPDATE applications
       SET membership_number = $2,
           updated_at = NOW()
       WHERE id = $1`,
      [applicationId, membershipNumber]
    );

    const requestId = await createRequest(
      "membership",
      applicationId,
      { membershipNumber }
    );

    await sendAdminMessage(
      `KAMUSANGA BLOCK — MEMBERSHIP VERIFICATION\n\n` +
      `Application: ${applicationId}\n` +
      `Membership number: ${membershipNumber}\n\n` +
      `Please verify the membership number.`,
      "membership",
      requestId
    );

    res.json({
      success: true,
      status: "pending",
      applicationId
    });

  } catch (error) {
    console.error("Membership verification error:", error);
    res.status(500).json({
      error: "Could not submit membership verification."
    });
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`KAMUSANGA BLOCK server running on port ${PORT}`);
});

process.on("SIGTERM", async () => {
  bot.stopPolling();
  await pool.end();
  process.exit(0);
});
