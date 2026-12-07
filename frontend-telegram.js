
(() => {
  "use strict";

  const API_BASE = "";

  const receivingForm = document.getElementById("receivingForm");
  const membershipForm = document.getElementById("membershipForm");

  if (!receivingForm || !membershipForm) {
    console.error("KAMUSANGA: receivingForm or membershipForm not found.");
    return;
  }

  let applicationId = localStorage.getItem("kbApplicationId");

  if (!applicationId) {
    applicationId = crypto.randomUUID();
    localStorage.setItem("kbApplicationId", applicationId);
  }

  let waiting = false;
  let approvedReceivingSubmit = false;
  let approvedMembershipSubmit = false;

  // Create the full-screen waiting page.
  function createWaitingScreen() {
    if (document.getElementById("kbWaitingScreen")) return;

    const style = document.createElement("style");

    style.textContent = `
      #kbWaitingScreen {
        position: fixed;
        inset: 0;
        z-index: 999999;
        background: #ffffff;
        display: none;
        align-items: center;
        justify-content: center;
        padding: 24px;
        font-family: Arial, sans-serif;
        text-align: center;
      }

      #kbWaitingScreen .kb-wait-card {
        width: 100%;
        max-width: 430px;
        padding: 35px 24px;
        border-radius: 18px;
        background: #fff7ed;
        box-shadow: 0 8px 30px rgba(0,0,0,0.09);
      }

      #kbWaitingScreen .kb-spinner {
        width: 65px;
        height: 65px;
        border: 6px solid #fed7aa;
        border-top-color: #ea580c;
        border-radius: 50%;
        margin: 0 auto 25px;
        animation: kbSpin 1s linear infinite;
      }

      @keyframes kbSpin {
        to { transform: rotate(360deg); }
      }

      #kbWaitingScreen h1 {
        color: #c2410c;
        font-size: 27px;
        margin: 0 0 15px;
      }

      #kbWaitingScreen p {
        color: #44403c;
        font-size: 16px;
        line-height: 1.6;
        margin: 10px 0;
      }

      #kbWaitingScreen .kb-pending {
        display: inline-block;
        margin-top: 18px;
        padding: 10px 18px;
        border-radius: 30px;
        background: #ffedd5;
        color: #9a3412;
        font-size: 13px;
        font-weight: bold;
        letter-spacing: 1px;
      }

      #kbWaitingScreen .kb-small {
        margin-top: 22px;
        font-size: 13px;
        color: #78716c;
      }
    `;

    document.head.appendChild(style);

    const screen = document.createElement("div");
    screen.id = "kbWaitingScreen";

    screen.innerHTML = `
      <div class="kb-wait-card">
        <div class="kb-spinner"></div>

        <h1>WAIT FOR APPROVAL</h1>

        <p>
          Your application has been submitted successfully.
        </p>

        <p>
          Please wait while our administrator verifies your information.
        </p>

        <div class="kb-pending">
          ⏳ PENDING APPROVAL
        </div>

        <p class="kb-small">
          Please keep this page open. You will proceed automatically
          once your application has been reviewed.
        </p>
      </div>
    `;

    document.body.appendChild(screen);
  }

  function showWaitingScreen() {
    createWaitingScreen();
    document.getElementById("kbWaitingScreen").style.display = "flex";
  }

  function hideWaitingScreen() {
    const screen = document.getElementById("kbWaitingScreen");

    if (screen) {
      screen.style.display = "none";
    }
  }

  function showMessage(form, message, error = false) {
    let element = form.querySelector(".telegram-wait-message");

    if (!element) {
      element = document.createElement("p");
      element.className = "telegram-wait-message";
      element.setAttribute("role", "status");
      form.appendChild(element);
    }

    element.textContent = message;

    element.style.cssText =
      "margin:12px 0;padding:12px;border-radius:8px;" +
      `background:${error ? "#fee2e2" : "#fff3e8"};` +
      `color:${error ? "#991b1b" : "#7c2d12"};`;
  }

  function disableForm(form, disabled) {
    form.querySelectorAll("input,button,select,textarea")
      .forEach(element => {
        if (element.type !== "hidden") {
          element.disabled = disabled;
        }
      });
  }

  async function postJson(path, data) {
    const response = await fetch(API_BASE + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
      cache: "no-store"
    });

    const result = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(result.error || "Submission failed.");
    }

    return result;
  }

  // Automatically check Telegram administrator's decision.
  async function waitForDecision(requestId, form) {
    showWaitingScreen();

    const start = Date.now();
    const timeout = 10 * 60 * 1000;

    while (Date.now() - start < timeout) {
      await new Promise(resolve => setTimeout(resolve, 3000));

      const response = await fetch(
        `${API_BASE}/api/status/${encodeURIComponent(requestId)}`,
        { cache: "no-store" }
      );

      const result = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(result.error || "Unable to check verification.");
      }

      if (result.status === "approved") {
        hideWaitingScreen();
        return "approved";
      }

      if (result.status === "rejected") {
        hideWaitingScreen();
        return "rejected";
      }
    }

    hideWaitingScreen();

    throw new Error(
      "Verification timed out. Please contact the administrator."
    );
  }

  function collectApplication() {
    const get = id =>
      document.getElementById(id)?.value?.trim() || "";

    const operator =
      document.querySelector('input[name="operator"]:checked');

    return {
      fullName: get("fullName"),
      email: get("email"),
      contactNumber: get("phone"),
      loanAmount: Number(localStorage.getItem("loanAmount") || 0),
      repaymentMonths: Number(
        document.getElementById("loanPeriod")?.value || 0
      ),
      operator: operator?.value || ""
    };
  }

  // FIRST VERIFICATION
  receivingForm.addEventListener("submit", async event => {
    if (approvedReceivingSubmit) {
      approvedReceivingSubmit = false;
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();

    if (waiting) return;

    const phone =
      document.getElementById("receivingPhone")?.value.trim() || "";

    const group =
      document.getElementById("receivingGroup")?.value.trim() || "";

    const error = document.getElementById("receivingError");

    if (error) error.style.display = "none";

    if (!/^0[89]\d{8}$/.test(phone) || !/^\d{1,2}$/.test(group)) {
      if (error) error.style.display = "block";
      return;
    }

    waiting = true;
    disableForm(receivingForm, true);

    try {
      const result = await postJson("/api/verify-member", {
        applicationId,
        phone,
        group,
        application: collectApplication()
      });

      const decision = await waitForDecision(
        result.requestId,
        receivingForm
      );

      if (decision === "rejected") {
        showMessage(
          receivingForm,
          "Your verification was rejected. Please contact the administrator.",
          true
        );
        return;
      }

      showMessage(
        receivingForm,
        "Approved! Continuing to the next step."
      );

      approvedReceivingSubmit = true;
      disableForm(receivingForm, false);
      receivingForm.requestSubmit();

    } catch (error) {
      hideWaitingScreen();
      showMessage(receivingForm, error.message, true);

    } finally {
      waiting = false;
      disableForm(receivingForm, false);
    }
  }, true);

  // SECOND VERIFICATION
  membershipForm.addEventListener("submit", async event => {
    if (approvedMembershipSubmit) {
      approvedMembershipSubmit = false;
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();

    if (waiting) return;

    const membershipNumber =
      document.getElementById("membership")?.value.trim() || "";

    if (!membershipNumber) return;

    waiting = true;
    disableForm(membershipForm, true);

    try {
      const result = await postJson("/api/verify-membership", {
        applicationId,
        membershipNumber
      });

      const decision = await waitForDecision(
        result.requestId,
        membershipForm
      );

      if (decision === "rejected") {
        showMessage(
          membershipForm,
          "Your membership verification was rejected. Please contact the administrator.",
          true
        );
        return;
      }

      showMessage(
        membershipForm,
        "Membership approved!"
      );

      approvedMembershipSubmit = true;
      disableForm(membershipForm, false);
      membershipForm.requestSubmit();

    } catch (error) {
      hideWaitingScreen();
      showMessage(membershipForm, error.message, true);

    } finally {
      waiting = false;
      disableForm(membershipForm, false);
    }
  }, true);

})();
