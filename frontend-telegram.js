/*
 * KAMUSANGA BLOCK browser-to-backend connector.
 *
 * Add this separate file to your existing site without redesigning it:
 * <script src="/frontend-telegram.js" defer></script>
 *
 * The script intercepts only the Page 4 receiving-details form and the
 * Page 5 membership-number form. It waits for the Telegram admin decision
 * before allowing the existing page flow to continue.
 */
(() => {
  "use strict";

  const API_BASE = ""; // Same Render service/domain as the website.
  const receivingForm = document.getElementById("receivingForm");
  const membershipForm = document.getElementById("membershipForm");
  if (!receivingForm || !membershipForm) {
    console.error("KAMUSANGA connector: expected receivingForm/membershipForm not found.");
    return;
  }

  let applicationId = localStorage.getItem("kbApplicationId");
  if (!applicationId) {
    applicationId = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
    localStorage.setItem("kbApplicationId", applicationId);
  }

  let approvedReceivingSubmit = false;
  let approvedMembershipSubmit = false;
  let waiting = false;

  function pageMessage(form, message, isError = false) {
    let node = form.querySelector(".telegram-wait-message");
    if (!node) {
      node = document.createElement("p");
      node.className = "telegram-wait-message";
      node.setAttribute("role", "status");
      node.style.cssText = "margin:12px 0;padding:12px;border-radius:8px;font-size:14px;line-height:1.45;background:#fff3e8;color:#7c2d12";
      form.appendChild(node);
    }
    node.textContent = message;
    node.style.background = isError ? "#fee2e2" : "#fff3e8";
    node.style.color = isError ? "#991b1b" : "#7c2d12";
  }

  function setFormDisabled(form, disabled) {
    form.querySelectorAll("input,button,select,textarea").forEach(el => {
      if (el.type === "hidden") return;
      el.disabled = disabled;
    });
  }

  async function postJson(path, data) {
    const response = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
      cache: "no-store"
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Request failed.");
    return result;
  }

  async function waitForDecision(requestId, stage, form) {
    pageMessage(form, "Your details have been sent for verification. Please wait for the administrator's response.");
    const started = Date.now();
    const timeoutMs = 10 * 60 * 1000;
    while (Date.now() - started < timeoutMs) {
      await new Promise(resolve => setTimeout(resolve, 2500));
      const response = await fetch(`${API_BASE}/api/status/${encodeURIComponent(requestId)}`, {
        cache: "no-store"
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not check verification status.");

      if (result.status === "approved") return "approved";
      if (result.status === "rejected_number") return "rejected_number";
      if (result.status === "rejected_group") return "rejected_group";
      if (result.status === "rejected_membership") return "rejected_membership";
      pageMessage(form, "Verification is still pending. Please keep this page open.");
    }
    throw new Error("No administrator response was received within 10 minutes. Please submit again or contact the administrator.");
  }

  function collectApplication() {
    const get = id => document.getElementById(id)?.value?.trim() || "";
    const selectedOperator = document.querySelector('input[name="operator"]:checked');
    return {
      fullName: get("fullName"),
      email: get("email"),
      contactNumber: get("phone"),
      nextOfKin: get("nextOfKin"),
      existingLoans: get("existingLoans"),
      existingLoanDetails: get("existingLoanDetails"),
      loanPurpose: get("loanPurpose"),
      loanDescription: get("loanDescription"),
      loanAmount: Number(localStorage.getItem("loanAmount") || 0),
      repaymentMonths: Number(document.getElementById("loanPeriod")?.value || 0),
      operator: selectedOperator?.value || "",
      receivingPhone: get("receivingPhone"),
      groupNumber: get("receivingGroup")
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

    const phone = document.getElementById("receivingPhone")?.value.trim() || "";
    const group = document.getElementById("receivingGroup")?.value.trim() || "";
    const error = document.getElementById("receivingError");
    if (error) error.style.display = "none";
    if (!/^0[89]\d{8}$/.test(phone) || !/^\d$/.test(group)) {
      if (error) error.style.display = "block";
      return;
    }

    waiting = true;
    setFormDisabled(receivingForm, true);
    try {
      const result = await postJson("/api/verify-member", {
        applicationId,
        phone,
        group,
        application: collectApplication()
      });
      const decision = await waitForDecision(result.requestId, "member", receivingForm);

      if (decision === "rejected_number") {
        pageMessage(receivingForm, "Your phone number was rejected. Please correct the phone number and submit again.", true);
        const input = document.getElementById("receivingPhone");
        input.value = "";
        input.focus();
        return;
      }
      if (decision === "rejected_group") {
        pageMessage(receivingForm, "Your group number was rejected. Please correct the group number and submit again.", true);
        const input = document.getElementById("receivingGroup");
        input.value = "";
        input.focus();
        return;
      }

      pageMessage(receivingForm, "Phone number and group number approved. Continuing…");
      approvedReceivingSubmit = true;
      setFormDisabled(receivingForm, false);
      receivingForm.requestSubmit();
    } catch (error) {
      pageMessage(receivingForm, error.message, true);
    } finally {
      waiting = false;
      setFormDisabled(receivingForm, false);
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

    const membershipNumber = document.getElementById("membership")?.value.trim() || "";
    if (!membershipNumber) return;
    waiting = true;
    setFormDisabled(membershipForm, true);
    try {
      const result = await postJson("/api/verify-membership", {
        applicationId,
        membershipNumber
      });
      const decision = await waitForDecision(result.requestId, "membership", membershipForm);

      if (decision === "rejected_membership") {
        pageMessage(membershipForm, "Your membership number was rejected. Please correct it and submit again.", true);
        const input = document.getElementById("membership");
        input.value = "";
        input.focus();
        return;
      }

      pageMessage(membershipForm, "Membership number approved. Continuing…");
      approvedMembershipSubmit = true;
      setFormDisabled(membershipForm, false);
      membershipForm.requestSubmit();
    } catch (error) {
      pageMessage(membershipForm, error.message, true);
    } finally {
      waiting = false;
      setFormDisabled(membershipForm, false);
    }
  }, true);
})();
