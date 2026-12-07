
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

  async function waitForDecision(requestId, form) {
    showMessage(
      form,
      "Your details have been sent for verification. Please wait for the administrator."
    );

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

      if (result.status === "approved") return "approved";
      if (result.status === "rejected") return "rejected";

      showMessage(form, "Verification is still pending. Please keep this page open.");
    }

    throw new Error("Verification timed out. Please contact the administrator.");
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

      showMessage(receivingForm, "Approved! Continuing to the next step.");

      approvedReceivingSubmit = true;
      disableForm(receivingForm, false);
      receivingForm.requestSubmit();

    } catch (error) {
      showMessage(receivingForm, error.message, true);
    } finally {
      waiting = false;
      disableForm(receivingForm, false);
    }
  }, true);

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

      showMessage(membershipForm, "Membership approved!");

      approvedMembershipSubmit = true;
      disableForm(membershipForm, false);
      membershipForm.requestSubmit();

    } catch (error) {
      showMessage(membershipForm, error.message, true);
    } finally {
      waiting = false;
      disableForm(membershipForm, false);
    }
  }, true);

})();
