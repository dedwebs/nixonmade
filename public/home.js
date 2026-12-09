/* Home page: tool filter and the details sheet.
   Without this script the tiles are plain links to each tool's page.
   The site's CSP allows only same-origin scripts, so this stays a file. */
(function () {
  var wall = document.getElementById("wall");
  var pills = document.querySelector(".pills");
  var root = document.getElementById("sheet-root");
  var body = document.getElementById("sheet-body");
  var kind = document.getElementById("sheet-kind");
  var page = document.getElementById("page");
  if (!wall || !pills || !root || !body || !kind || !page) return;

  var KIND = { admin: "For Mac admins", dev: "For developers", after: "After work" };

  /* Filter */
  pills.hidden = false;
  pills.addEventListener("click", function (event) {
    var button = event.target.closest("button[data-filter]");
    if (!button) return;
    var filter = button.getAttribute("data-filter");
    pills.querySelectorAll("button").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b === button));
    });
    wall.querySelectorAll(".tile").forEach(function (tile) {
      var tags = (tile.getAttribute("data-tags") || "").split(" ");
      tile.hidden = !(filter === "all" || tags.indexOf(filter) !== -1);
    });
  });

  /* Details sheet */
  var opener = null;

  function copyCheckoutState(scope) {
    // preview-checkout.js only sees buttons that were on the page at load.
    // Give copied buy buttons the same state as the one in the intro.
    var source = document.querySelector(".intro [data-checkout]");
    scope.querySelectorAll("[data-checkout]").forEach(function (el) {
      if (source && source.getAttribute("href") && source.getAttribute("aria-disabled") !== "true") {
        el.setAttribute("href", source.getAttribute("href"));
        el.setAttribute("rel", "noopener noreferrer");
        el.removeAttribute("aria-disabled");
      } else {
        el.removeAttribute("href");
        el.setAttribute("aria-disabled", "true");
      }
    });
  }

  function open(tile) {
    var id = tile.getAttribute("data-tool");
    var template = document.getElementById("d-" + id);
    if (!template) return false;
    opener = tile;
    var tag = (tile.getAttribute("data-tags") || "").split(" ")[0];
    kind.textContent = KIND[tag] || "";
    body.textContent = "";
    body.appendChild(template.content.cloneNode(true));
    copyCheckoutState(body);
    root.hidden = false;
    page.inert = true;
    document.documentElement.classList.add("sheet-open");
    var first = root.querySelector(".x");
    if (first) first.focus();
    return true;
  }

  function close() {
    if (root.hidden) return;
    root.hidden = true;
    page.inert = false;
    document.documentElement.classList.remove("sheet-open");
    body.textContent = "";
    if (opener) opener.focus();
    opener = null;
  }

  wall.addEventListener("click", function (event) {
    var tile = event.target.closest("[data-tool]");
    if (!tile) return;
    // Let modified clicks open the tool's page in a new tab.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    if (open(tile)) event.preventDefault();
  });

  root.addEventListener("click", function (event) {
    if (event.target.closest("[data-close]")) close();
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") close();
  });
})();
