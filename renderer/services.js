"use strict";
(() => {
  const api = window.api.services;
  const buttons = [...document.querySelectorAll("[data-service-option]")];
  const feedback = document.getElementById("service-feedback");
  let saving = false;
  function render(prefs) {
    for (const button of buttons) {
      const key = button.dataset.serviceOption;
      const unavailable = key === "login" && !prefs.canLogin;
      button.setAttribute("aria-checked", String(!!prefs[key]));
      button.disabled = unavailable;
      if (unavailable) button.title = window.t("serviceUnavailable");
    }
    feedback.textContent = prefs.logError || (prefs.awake ? window.t("serviceAwake") : "");
    feedback.hidden = !feedback.textContent;
  }
  async function refresh() {
    if (saving) return;
    try { render(await api.get()); }
    catch (e) { window.toast(e.message, "error"); }
  }
  for (const button of buttons) button.addEventListener("click", async () => {
    if (saving) return;
    saving = true;
    buttons.forEach(b => b.disabled = true);
    try {
      render(await api.set(button.dataset.serviceOption, button.getAttribute("aria-checked") !== "true"));
    } catch (e) {
      window.toast(e.message, "error");
      render(await api.get());
    } finally { saving = false; }
  });
  document.getElementById("settings-btn").addEventListener("click", refresh);
  document.getElementById("lang-select").addEventListener("change", refresh);
  document.getElementById("service-folder").addEventListener("click", async () => {
    try {
      const error = await api.logs();
      if (error) window.toast(error, "error");
    } catch (e) { window.toast(e.message, "error"); }
  });
  window.api.onStatus(() => {
    if (document.getElementById("settings-dialog").open) refresh();
  });
})();
