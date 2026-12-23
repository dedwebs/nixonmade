/**
 * Fleet Sheets support address, for the earlier buyers' thank-you page.
 * SUPPORT_EMAIL lives only in this object.
 */
const FLEET_SHEETS = Object.freeze({
  SUPPORT_EMAIL: "hello@nixonmade.com",
});

function fleetSheetsIsEmail(value) {
  return (
    typeof value === "string" &&
    /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(value)
  );
}

function fleetSheetsApply() {
  document.querySelectorAll("[data-fleet]").forEach((el) => {
    const key = el.getAttribute("data-fleet");
    if (!Object.prototype.hasOwnProperty.call(FLEET_SHEETS, key)) return;
    const value = FLEET_SHEETS[key];
    if (key === "SUPPORT_EMAIL") {
      if (!fleetSheetsIsEmail(value)) {
        el.removeAttribute("href");
        el.setAttribute("aria-disabled", "true");
        return;
      }
      el.textContent = value;
      el.setAttribute("href", "mailto:" + value);
      el.removeAttribute("aria-disabled");
    }
  });
}

document.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const link = target.closest("a[data-fleet][aria-disabled='true']");
  if (!link) return;
  event.preventDefault();
});

fleetSheetsApply();
