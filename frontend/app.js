const API = "/api";
const STANDARD_SIZES = ["S", "M", "L", "XL", "XXL"];
const PAGE_SIZE = 6;

const $ = (id) => document.getElementById(id);

// A saved image can become unavailable if its file was removed or the hosting
// service lost its local image directory. Keep the product visible and show a
// clear fallback instead of leaving an empty/broken image area.
document.addEventListener("error", (event) => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement)) return;
  if (image.classList.contains("pcard-photo")) {
    const placeholder = document.createElement("div");
    placeholder.className = "pcard-photo-ph image-unavailable";
    placeholder.innerHTML = '<i class="fa-solid fa-image" aria-hidden="true"></i><span>Photo unavailable</span>';
    image.replaceWith(placeholder);
  } else if (image.matches(".detail-photo-box img")) {
    image.hidden = true;
    const fallback = image.parentElement.querySelector('.detail-photo-placeholder');
    if (fallback) { fallback.hidden = false; fallback.querySelector('small').textContent = 'Photo unavailable · click to replace'; }
  } else if (image.classList.contains("detail-photo-thumb-image")) {
    const button = image.closest("button");
    if (button) {
      button.disabled = true;
      button.classList.add("is-unavailable");
      image.remove();
      button.append("Unavailable");
    }
  } else if (image.classList.contains("thumb")) {
    const placeholder = document.createElement("div");
    placeholder.className = "thumb-placeholder";
    image.replaceWith(placeholder);
  } else if (image.classList.contains("trash-photo")) {
    const placeholder = document.createElement("div");
    placeholder.className = "trash-photo placeholder";
    placeholder.innerHTML = '<i class="fa-solid fa-image" aria-hidden="true"></i><span>No photo</span>';
    image.replaceWith(placeholder);
  }
}, true);

// Preserve successful mutation sound feedback without a global loading overlay.
const nativeFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  let isAppApi = false;
  try {
    const url = new URL(typeof input === "string" ? input : input.url, window.location.href);
    isAppApi = url.origin === window.location.origin && url.pathname.startsWith("/api/");
  } catch {}
  if (!isAppApi) return nativeFetch(input, init);
  return nativeFetch(input, init).then((response) => {
    // Signal only successfully completed stock/catalog/invoice mutations.
    // In particular exclude Clerk login, image matching (a read-only POST),
    // exports, scanning, lookups and navigation from auditory feedback.
    const url = new URL(typeof input === "string" ? input : input.url, window.location.href);
    const method = String(init?.method || (typeof input !== "string" ? input.method : "GET") || "GET").toUpperCase();
    const isCrud = /^(POST|PUT|PATCH|DELETE)$/.test(method)
      && /^\/api\/(?:products|variants|inventory|orders|purchase-challans|purchase-returns|challans|bulk|reorder|alerts|costing)\b/.test(url.pathname)
      && !/\/(?:visual-match|search|preview|match|lookup|export|status|download|scan)(?:\/|$)/.test(url.pathname);
    if (response.ok && isCrud) window.myraaSound?.success?.();
    return response;
  });
};

// Theme choice is local to this browser and is restored before the page paints.
function setTheme(theme) {
  const isDark = theme === "dark";
  document.documentElement.dataset.theme = isDark ? "dark" : "light";
  try { localStorage.setItem("inventoryTheme", isDark ? "dark" : "light"); } catch (e) {}
  document.querySelectorAll("[data-theme-toggle]").forEach((button) => {
    const label = isDark ? "Switch to light mode" : "Switch to dark mode";
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
    button.setAttribute("aria-pressed", String(isDark));
    button.innerHTML = `<i class="fa-solid ${isDark ? "fa-sun" : "fa-moon"}" aria-hidden="true"></i>${button.classList.contains("rail-link") ? `<span class="rail-label">${isDark ? "Light mode" : "Dark mode"}</span>` : ""}`;
  });
}
setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
document.querySelectorAll("[data-theme-toggle]").forEach((button) => button.addEventListener("click", () => {
  setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
}));

const assistantProductNameBySku = new Map();
function registerAssistantProducts(items = []) {
  items.forEach((product) => {
    if (product?.sku && product?.name) assistantProductNameBySku.set(String(product.sku).toUpperCase(), String(product.name));
  });
}
function makeSpeechFriendly(message) {
  let speech = String(message);
  // Replace known codes with the design name, then make catalog-style names
  // readable for speech (for example KIDS_NK_101 -> KIDS NK 101).
  [...assistantProductNameBySku.entries()]
    .sort((a, b) => b[0].length - a[0].length)
    .forEach(([sku, name]) => {
      const escapedSku = sku.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const spokenName = name.replace(/[_-]+/g, " ");
      speech = speech.replace(new RegExp(`(^|[^a-z0-9])${escapedSku}(?![a-z0-9])`, "gi"), (_match, prefix) => `${prefix}${spokenName}`);
    });
  [...new Set(assistantProductNameBySku.values())]
    .sort((a, b) => b.length - a.length)
    .forEach((name) => {
      const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      speech = speech.replace(new RegExp(`(^|[^a-z0-9])${escapedName}(?![a-z0-9])`, "gi"), (_match, prefix) => `${prefix}${name.replace(/[_-]+/g, " ")}`);
    });
  // Do not read any remaining SKU-like code aloud; keep product names spoken
  // as words instead of announcing underscores or hyphens.
  return speech
    .replace(/\b[A-Z0-9]+(?:[_-][A-Z0-9]+)+\b/gi, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

// Keep the page behind dialogs still; touch scrolling stays inside the modal.
const modalScrollObserver = new MutationObserver(() => {
  document.body.classList.toggle("modal-open", Boolean(document.querySelector(".modal-backdrop:not([hidden])")));
});
document.querySelectorAll(".modal-backdrop").forEach((modal) => modalScrollObserver.observe(modal, { attributes: true, attributeFilter: ["hidden"] }));
function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function debounce(fn, ms = 300) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
async function getJSON(url) { const r = await fetch(url); if (!r.ok) throw new Error(String(r.status)); return r.json(); }
async function apiDelete(url) { const r = await fetch(url, { method: "DELETE" }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.detail || `HTTP ${r.status}`); return d; }
async function apiPost(url, body) {
  const r = await fetch(url, { method: "POST", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const error = new Error(typeof d.detail === "string" ? d.detail : `HTTP ${r.status}`); error.status = r.status; throw error; }
  return d;
}
async function apiPatch(url, body) {
  const r = await fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const error = new Error(typeof d.detail === "string" ? d.detail : `HTTP ${r.status}`); error.status = r.status; throw error; }
  return d;
}

// ---------------- Toast ----------------
function showToast(message, type = "success", duration = undefined) {
  // Backward compatible: showToast("msg", true), showToast("msg", "alert").
  window.MYRAAUI.notify(message, {type: type === true ? 'error' : type, ...(duration ? {duration:Math.max(duration, 2800)} : {})});
}

// ---------------- Success sound ----------------
let audioCtx = null;
function playSuccessSound() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const now = audioCtx.currentTime;
    [659.25, 783.99, 1046.5].forEach((frequency, index) => {
      const oscillator = audioCtx.createOscillator(), gain = audioCtx.createGain();
      const start = now + index * 0.1;
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      oscillator.connect(gain); gain.connect(audioCtx.destination);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.085, start + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.2);
      oscillator.start(start); oscillator.stop(start + 0.21);
    });
  } catch (e) { /* sound is optional when the browser blocks audio */ }
}
let lastAlertCount = null;
function noteAlertCount(n) {
  if (lastAlertCount !== null && n > lastAlertCount) {
    showToast("New inventory alert — check Alerts", "alert", 2200);
    window.myraaSound?.alert?.();
  }
  lastAlertCount = n;
  setAlertBadge(n);
}

let assistantCurrentPhotoProduct = null;
let assistantPhotoZoom = 1;
function setAlertBadge(n) {
  [$("alert-count"), $("alert-count-mobile")].forEach((el) => { if (el) { el.textContent = n; el.hidden = !(n > 0); } });
}

// ---------------- Confirm modal ----------------
function askConfirm(title, body, action, okLabel = "Delete") {
  window.MYRAAUI.confirm(body, {title, confirmText:okLabel, variant:'danger'})
    .then(accepted => { if (accepted) return action(); })
    .catch(error => window.MYRAAUI.error(error.message || String(error)));
}

// ---------------- Nav: drawer + view switching ----------------
const drawerViewport = window.matchMedia("(max-width: 1023px)");
function openDrawer() {
  if (!drawerViewport.matches) return;
  $("sidebar").classList.add("is-open");
  $("nav-backdrop").hidden = false;
  document.body.classList.add("myraa-drawer-open");
  $("stage").inert = true;
  $("menu-toggle")?.setAttribute("aria-expanded", "true");
  $("sidebar-collapse")?.setAttribute("aria-label", "Close menu");
  $("sidebar-collapse")?.setAttribute("title", "Close menu");
  $("sidebar-collapse")?.focus({preventScroll:true});
}
function closeDrawer() {
  const wasOpen = $("sidebar").classList.contains("is-open");
  $("sidebar").classList.remove("is-open");
  $("nav-backdrop").hidden = true;
  document.body.classList.remove("myraa-drawer-open");
  $("stage").inert = false;
  $("menu-toggle")?.setAttribute("aria-expanded", "false");
  const collapsed = $("shell").classList.contains("sidebar-collapsed");
  $("sidebar-collapse")?.setAttribute("aria-label", drawerViewport.matches ? "Close menu" : collapsed ? "Expand sidebar" : "Collapse sidebar");
  $("sidebar-collapse")?.setAttribute("title", drawerViewport.matches ? "Close menu" : collapsed ? "Expand sidebar" : "Collapse sidebar");
  if (wasOpen && drawerViewport.matches) $("menu-toggle")?.focus({preventScroll:true});
}
drawerViewport.addEventListener("change", closeDrawer);
$("menu-toggle").addEventListener("click", () => {
  if ($("sidebar").classList.contains("is-open")) closeDrawer();
  else openDrawer();
});
$("sidebar-collapse").addEventListener("click", () => {
  if (drawerViewport.matches) { closeDrawer(); return; }
  const collapsed = $("shell").classList.toggle("sidebar-collapsed");
  localStorage.setItem("sidebarCollapsed", String(collapsed));
  $("sidebar-collapse").setAttribute("aria-label", collapsed ? "Expand sidebar" : "Collapse sidebar");
  $("sidebar-collapse").setAttribute("aria-expanded", String(!collapsed));
  $("sidebar-collapse").title = collapsed ? "Expand sidebar" : "Collapse sidebar";
});
if (localStorage.getItem("sidebarCollapsed") === "true") $("shell").classList.add("sidebar-collapsed");
$("sidebar-collapse").setAttribute("aria-expanded", String(!$('shell').classList.contains('sidebar-collapsed')));
$("sidebar-collapse").setAttribute("aria-label", $('shell').classList.contains('sidebar-collapsed') ? 'Expand sidebar' : 'Collapse sidebar');
$("nav-backdrop").addEventListener("click", closeDrawer);
document.addEventListener("keydown", (event) => { if (event.key === "Escape" && $("sidebar").classList.contains("is-open")) closeDrawer(); });
$("topbar-alerts").addEventListener("click", () => switchView("alerts"));

document.querySelectorAll(".rail-link[data-view]").forEach((btn) => btn.addEventListener("click", () => switchView(btn.dataset.view)));

const APP_VIEW_NAMES = new Set([...document.querySelectorAll(".view")].map((view) => view.id.replace(/^view-/, "")));
// Route identity must include the product, not just the visible section. Only
// the SKU is stored in the URL; drafts and private product data are not stored.
let activeRoute = null;
let navigationVersion = 0;
function routeFromLocation() {
  const raw = window.location.hash.replace(/^#\/?/, "");
  const separator = raw.indexOf("?");
  const path = separator < 0 ? raw : raw.slice(0, separator);
  let name = "";
  try { name = decodeURIComponent(path); } catch { /* invalid hash */ }
  if (!APP_VIEW_NAMES.has(name)) return { name: "dashboard", sku: "" };
  if (name !== "detail") return { name, sku: "" };
  const sku = new URLSearchParams(separator < 0 ? "" : raw.slice(separator + 1)).get("sku")?.trim() || "";
  // Old #detail links had no product identity; never guess which product.
  return sku ? { name, sku } : { name: "products", sku: "" };
}
function routeHash(route) {
  return `#${encodeURIComponent(route.name)}${route.name === "detail" ? `?sku=${encodeURIComponent(route.sku)}` : ""}`;
}
function sameRoute(a, b) { return a?.name === b?.name && a?.sku === b?.sku; }
function writeRoute(route, replace = false) {
  const hash = routeHash(route);
  if (window.location.hash !== hash) window.history[replace ? "replaceState" : "pushState"]({ view: route.name, sku: route.sku }, "", hash);
}

function switchView(name, { updateUrl = true, sku = "" } = {}) {
  if (!APP_VIEW_NAMES.has(name)) name = "dashboard";
  sku = name === "detail" ? String(sku || "").trim() : "";
  if (name === "detail" && !sku) name = "products";
  const route = { name, sku };
  const changed = !sameRoute(activeRoute, route);
  if (updateUrl) writeRoute(route);
  if (!changed && !updateUrl) return;
  const version = ++navigationVersion;
  activeRoute = route;
  // A new route invalidates older product requests and unsaved gallery drafts.
  // Keep no previous product editor in the DOM while loading another product.
  const detail = $("detail-content");
  if (changed || name !== "detail") {
    discardDetailPhotos(detail);
    detail.replaceChildren();
    detail.removeAttribute("aria-busy");
    detail.inert = false;
    if (pendingAddSize?.container === detail) closeAddSizeModal();
  }
  if (changed) {
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    $("stage")?.scrollTo?.({ top: 0, left: 0, behavior: "instant" });
  }
  document.querySelectorAll(".rail-link").forEach((b) => b.classList.toggle("is-active", b.dataset.view === (name === "detail" ? "products" : name)));
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("is-active", v.id === `view-${name}`));
  closeDrawer();
  if (name !== "scan") stopCamera();
  if (name !== "visual") stopVisualCamera();
  if (name === "dashboard") { loadSummary(); loadInventory(); loadMoversChart(); }
  if (name === "products" && !window.__keepProductSearch) {
    $("product-search").value = "";
    loadLatestProducts();
  }
  window.__keepProductSearch = false;
  if (name === "challans") window.myraaLoadChallans?.();
  if (name === "orders") loadOrderHistory();
  if (name === "reorder") loadReorderList();
  if (name === "alerts") loadAlerts();
  if (name === "trash") { loadTrash(); }
  if (name === "visual") loadVisualSearchStatus();
  if (name === "history") { history.offset = 0; loadHistory(true); }
  window.dispatchEvent(new CustomEvent("myraa:view", {detail:name}));
  if (name === "detail") return loadProductDetail(route, version);
}

function restoreRouteFromLocation() {
  const route = routeFromLocation();
  writeRoute(route, true);
  if (!sameRoute(activeRoute, route)) return switchView(route.name, { updateUrl: false, sku: route.sku });
}
// Browser Back/Forward and manually opened hash links use the same router.
// Some browsers emit both events; sameRoute prevents double requests.
window.addEventListener("popstate", restoreRouteFromLocation);
window.addEventListener("hashchange", restoreRouteFromLocation);

// Keep dashboard counters and alert state fresh without creating a new timer
// every time the user changes sidebar pages.
setInterval(() => {
  loadSummary();
}, 30000);

// ================================================================ //
// DASHBOARD
// ================================================================ //
const inv = { q: "", status: "", offset: 0, total: 0 };
const STATUS_LABEL = { UNCOUNTED: "Not counted", OUT: "Out of stock", LOW: "Low stock", OK: "In stock" };

async function loadSummary() {
  try {
    const s = await getJSON(`${API}/summary`);
    const chips = [
      { key: "products", label: "Total Products", n: s.products, icon:"fa-box" },
      { key: "", label: "Total Stock", n: s.stock_units ?? 0, icon:"fa-layer-group" },
      { key: "LOW", label: "Low Stock Sizes", n: s.low, icon:"fa-cart-shopping" },
      { key: "OUT", label: "Out of Stock", n: s.out, icon:"fa-arrow-rotate-left" },
    ];
    $("summary-row").innerHTML = chips.map((c) => `
      <button type="button" class="chip ${(inv.status === c.key && c.key !== "products") ? "is-on" : ""}" data-status="${c.key}">
        <span class="chip-icon"><i class="fa-solid ${c.icon}"></i></span>
        <span class="chip-n">${Number(c.n || 0).toLocaleString()}</span><span class="chip-l">${c.label}</span>
      </button>`).join("");
    $("summary-row").querySelectorAll(".chip").forEach((btn) => btn.addEventListener("click", () => {
      if (btn.dataset.status === "products") { switchView("products"); return; }
      inv.status = btn.dataset.status; $("status-filter").value = inv.status; inv.offset = 0;
      loadSummary(); loadInventory();
    }));
    noteAlertCount(s.open_alerts);
  } catch (e) { /* decorative */ }
}

let inventoryRequestId = 0;
async function loadInventory() {
  const requestId = ++inventoryRequestId;
  const params = new URLSearchParams({ limit: PAGE_SIZE, offset: inv.offset });
  if (inv.q) params.set("q", inv.q);
  if (inv.status) params.set("status", inv.status);
  const body = $("inventory-body");
  try {
    const page = await getJSON(`${API}/variants?${params}`);
    if (requestId !== inventoryRequestId) return;
    inv.total = page.total;
    if (page.total && inv.offset >= page.total) { inv.offset = Math.floor((page.total - 1) / PAGE_SIZE) * PAGE_SIZE; return loadInventory(); }
    renderInventory(page.items);
    const from = page.total ? page.offset + 1 : 0, to = Math.min(page.offset + page.limit, page.total);
    $("pg-info").textContent = `${from.toLocaleString()}–${to.toLocaleString()} of ${page.total.toLocaleString()}`;
    $("pg-prev").disabled = page.offset === 0;
    $("pg-next").disabled = page.offset + page.limit >= page.total;
  } catch (e) { if (requestId === inventoryRequestId) body.innerHTML = `<tr><td colspan="7" class="empty">Could not load inventory.</td></tr>`; }
}

function renderInventory(items) {
  const body = $("inventory-body");
  if (!items.length) { body.innerHTML = `<tr><td colspan="7" class="empty">Nothing matches these filters.</td></tr>`; return; }
  body.innerHTML = items.map((v) => `
    <tr>
      <td class="col-img">${v.image_path ? `<img class="thumb" src="${esc(v.image_path)}" alt="">` : `<div class="thumb-placeholder"></div>`}</td>
      <td class="sku-tag">${esc(v.sku)}</td>
      <td class="name-cell" title="${esc(v.product_name)}">${esc(v.product_name)}</td>
      <td><span class="size-chip">${esc(v.size)}</span></td>
      <td class="num">${v.status === "UNCOUNTED" ? "—" : v.current_stock}</td>
      <td class="num hide-sm">${v.reorder_threshold}</td>
      <td><span class="status-pill status-${v.status}">${STATUS_LABEL[v.status] || v.status}</span></td>
    </tr>`).join("");
}

$("search-box").addEventListener("input", debounce((e) => { inv.q = e.target.value.trim(); inv.offset = 0; loadInventory(); }));
$("status-filter").addEventListener("change", (e) => { inv.status = e.target.value; inv.offset = 0; loadSummary(); loadInventory(); });
$("pg-prev").addEventListener("click", () => { inv.offset = Math.max(0, inv.offset - PAGE_SIZE); loadInventory(); });
$("pg-next").addEventListener("click", () => { inv.offset += PAGE_SIZE; loadInventory(); });

// ---------------- Movers chart (hand-drawn bars, no chart library needed) ----------------
$("movers-days").addEventListener("change", loadMoversChart);
$("movers-export")?.addEventListener("click", async () => {
  const button = $("movers-export");
  if (button.disabled) return;
  const days = $("movers-days").value;
  button.disabled = true;
  try {
    const response = await fetch(`${API}/analytics/movers/export?days=${encodeURIComponent(days)}&limit=8`);
    if (!response.ok) throw new Error((await response.json().catch(()=>({}))).detail || `HTTP ${response.status}`);
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a'); link.href=url; link.download=`MYRAA_Top_Movers_${days}d.xlsx`;
    document.body.append(link); link.click(); link.remove(); setTimeout(()=>URL.revokeObjectURL(url), 30000);
  } catch (error) { showToast("Could not download Top Movers: " + error.message, true); }
  finally { button.disabled=false; }
});
// Keep the on-screen list compact; the export still contains all eight ranked designs.
const MOVERS_PAGE_SIZE = 4;
let moversRows = [], moversPage = 0, moversRequest = 0;
function renderMoversPage() {
  const box = $("movers-chart"), pager = $("movers-pagination");
  const total = moversRows.length;
  moversPage = Math.max(0, Math.min(moversPage, Math.ceil(total / MOVERS_PAGE_SIZE) - 1));
  pager.hidden = total <= MOVERS_PAGE_SIZE;
  if (!total) { box.innerHTML = `<p class="hint movers-empty">No orders processed yet in this period.</p>`; return; }
  const max = Math.max(...moversRows.map(m => Number(m.units_moved) || 0), 1);
  const offset = moversPage * MOVERS_PAGE_SIZE;
  box.innerHTML = moversRows.slice(offset, offset + MOVERS_PAGE_SIZE).map((m, index) => `
    <div class="chart-row">
      <div class="movers-rank">${offset + index + 1}</div>
      <div class="movers-design"><div class="chart-label" title="${esc(m.sku)}">${esc(m.name || m.sku)}</div><div class="chart-bar-track"><div class="chart-bar" style="width:${Math.min(100, Math.max(0, (Number(m.units_moved) || 0) / max * 100))}%"></div></div></div>
      <div class="chart-val">${esc(m.units_moved)}</div>
    </div>`).join("");
  $("movers-page").textContent = `${offset + 1}–${Math.min(offset + MOVERS_PAGE_SIZE,total)} of ${total}`;
  $("movers-prev").disabled = moversPage === 0;
  $("movers-next").disabled = offset + MOVERS_PAGE_SIZE >= total;
}
$("movers-prev").addEventListener("click", () => { if (moversPage > 0) { moversPage--; renderMoversPage(); } });
$("movers-next").addEventListener("click", () => { if ((moversPage + 1) * MOVERS_PAGE_SIZE < moversRows.length) { moversPage++; renderMoversPage(); } });
async function loadMoversChart() {
  const box = $("movers-chart"), request = ++moversRequest;
  try {
    const days = $("movers-days").value;
    const movers = await getJSON(`${API}/analytics/movers?days=${days}&limit=8`);
    if (request !== moversRequest) return;
    moversRows = Array.isArray(movers) ? movers.slice(0,8) : [];
    moversPage = 0; renderMoversPage();
  } catch (e) { if (request === moversRequest) { moversRows=[]; moversPage=0; $("movers-pagination").hidden=true; box.innerHTML = `<p class="hint movers-empty">Could not load chart.</p>`; } }
}

// ================================================================ //
// PRODUCTS (search) -> PRODUCT DETAIL
// ================================================================ //
$("product-search").addEventListener("input", debounce((e) => {
  productPage.q = e.target.value.trim();
  productPage.offset = 0;
  loadProductsPage();
}, 300));

const productPage = { q: "", offset: 0, limit: 12, requestId: 0 };
async function loadLatestProducts() {
  productPage.q = "";
  productPage.offset = 0;
  $("product-search").value = "";
  await loadProductsPage();
}

async function loadProductsPage() {
  const grid = $("product-cards"), hint = $("product-search-hint");
  const requestId = ++productPage.requestId;
  try {
    const params = new URLSearchParams({ limit: productPage.limit, offset: productPage.offset, paged: "true" });
    if (productPage.q) params.set("q", productPage.q);
    const page = await getJSON(`${API}/products?${params}`);
    if (requestId !== productPage.requestId) return;
    const products = page.items;
    if (!products.length) {
      grid.innerHTML = "";
      hint.hidden = false;
      hint.textContent = productPage.q ? `No design matches "${productPage.q}".` : "No products yet. Add your first product.";
      $("product-result-count").textContent = "";
      $("products-page-info").textContent = "";
      $("products-prev").disabled = $("products-next").disabled = true;
      return;
    }
    hint.hidden = true;
    $("product-result-count").textContent = productPage.q ? `Search results · ${page.total} designs` : `${page.total} designs`;
    $("products-page-info").textContent = `${productPage.offset + 1}–${Math.min(productPage.offset + products.length, page.total)} of ${page.total}`;
    $("products-prev").disabled = productPage.offset === 0;
    $("products-next").disabled = productPage.offset + products.length >= page.total;
    grid.innerHTML = products.map(productCardHTML).join("");
    grid.querySelectorAll(".pcard").forEach((card) => card.addEventListener("click", () => openProductDetail(card.dataset.sku)));
  } catch (e) {
    if (requestId !== productPage.requestId) return;
    grid.innerHTML = "";
    hint.hidden = false;
    hint.textContent = "Could not load products right now.";
  }
}

async function searchProducts(q) {
  productPage.q = q;
  productPage.offset = 0;
  await loadProductsPage();
}
$("products-prev").addEventListener("click", () => { productPage.offset = Math.max(0, productPage.offset - productPage.limit); loadProductsPage(); });
$("products-next").addEventListener("click", () => { productPage.offset += productPage.limit; loadProductsPage(); });

function productCardHTML(p) {
  const sizes = p.variants.map((v) => `<span class="size-chip status-${v.status}">${esc(v.size)}: ${v.status === "UNCOUNTED" ? "—" : v.current_stock}</span>`).join("");
  return `
    <article class="pcard" data-sku="${esc(p.sku)}">
      <div class="pcard-photo-wrap">
        ${p.image_path ? `<img class="pcard-photo" src="${esc(p.image_path)}?v=${Date.now()}" alt="${esc(p.name)}" loading="lazy">` : `<div class="pcard-photo-ph"><i class="fa-solid fa-image"></i><span>No image</span></div>`}
      </div>
      <div class="pcard-body">
        <div class="pcard-name" title="${esc(p.name)}">${esc(p.name)}</div>
        <div class="pcard-meta"><span class="sku-tag">${esc(p.sku)}</span>${p.category ? " · " + esc(p.category) : ""}</div>
        <div class="pcard-sizes">${sizes || '<span class="hint">No sizes</span>'}</div>
      </div>
    </article>`;
}

$("detail-back").addEventListener("click", () => switchView("products"));

function openProductDetail(sku) {
  const route = { name: "detail", sku: String(sku ?? "").trim() };
  if (route.sku && sameRoute(activeRoute, route)) return;
  return switchView("detail", { sku: route.sku });
}

async function loadProductDetail(route, version) {
  const container = $("detail-content");
  const isCurrent = () => version === navigationVersion && sameRoute(activeRoute, route);
  container.setAttribute("aria-busy", "true");
  container.innerHTML = '<div class="panel"><p class="hint" role="status">Opening product…</p></div>';
  try {
    const response = await fetch(`${API}/products/${encodeURIComponent(route.sku)}`);
    if (!isCurrent()) return;
    if (!response.ok) {
      const error = new Error("Could not open product");
      error.status = response.status;
      throw error;
    }
    const product = await response.json();
    if (!isCurrent()) return;
    if (!product?.sku || !Array.isArray(product.variants)) throw new Error("Invalid product response");
    // Normalize the URL to the actual registered SKU (e.g. lowercase links).
    activeRoute = { name: "detail", sku: product.sku };
    writeRoute(activeRoute, true);
    renderDetail(product, container, { showDelete: true });
  } catch (error) {
    if (version !== navigationVersion) return;
    container.innerHTML = `<div class="panel" role="alert"><h2>${error.status === 404 ? "Product not available" : "Could not open product"}</h2><p class="hint">${error.status === 404 ? "This product may have been renamed, deleted or is not in your current workspace." : "Check your connection and try again."}</p><button type="button" class="btn-secondary" data-detail-retry>Try again</button></div>`;
    container.querySelector("[data-detail-retry]").addEventListener("click", () => switchView("detail", { sku: route.sku }));
  } finally {
    if (version === navigationVersion) container.removeAttribute("aria-busy");
  }
}

// Gallery drafts never mutate the server until the main Save Changes action.
const detailPhotoDrafts = new WeakMap();
function discardDetailPhotos(container) {
  const draft = detailPhotoDrafts.get(container);
  if (draft) for (const item of draft.items) if (item.file) URL.revokeObjectURL(item.url);
  detailPhotoDrafts.delete(container);
}
function getDetailPhotoDraft(product, container) {
  const previous = detailPhotoDrafts.get(container);
  const identity = product.id ?? product.sku;
  if (previous && previous.identity === identity) return previous;
  discardDetailPhotos(container);
  const baseline = [...new Set([product.image_path, ...(product.images || [])].filter(Boolean))];
  const draft = {identity, baseline, items:baseline.map(path=>({path,url:path})), selected:0, dirty:false};
  detailPhotoDrafts.set(container,draft);
  return draft;
}
function renderDetailPhotos(product, container) {
  const host = container.querySelector('.detail-photo-editor');
  if (!host) return;
  const draft = getDetailPhotoDraft(product,container);
  const photos = draft.items;
  const src = item => item.file ? item.url : `${item.path}?v=${Date.now()}`;
  host.innerHTML = `<div class="detail-photo-stage">
    <label class="detail-photo-box" id="detail-photo-box" role="button" tabindex="0" aria-label="Add or replace selected product photo">
      <span class="detail-photo-placeholder"><i class="fa-solid fa-image"></i><small>Add photo</small></span>
      <img alt="${esc(product.name)}" hidden><input type="file" accept="image/jpeg,image/png,image/webp" id="detail-photo-input" hidden>
    </label>
    <button class="detail-photo-remove" type="button" title="Remove selected photo" aria-label="Remove selected photo" hidden><i class="fa-solid fa-trash-can" aria-hidden="true"></i></button>
  </div>${photos.length ? `<div class="detail-photo-thumbnails" aria-label="All product photos">${photos.map((item,i)=>`<div class="detail-photo-thumb-item"><button type="button" class="detail-photo-thumb" data-photo-index="${i}" aria-label="Show photo ${i+1}"><img class="detail-photo-thumb-image" src="${esc(src(item))}" alt="" loading="lazy"></button><button type="button" class="detail-thumb-remove" data-remove-index="${i}" title="Remove photo ${i+1}" aria-label="Remove photo ${i+1}"><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div>`).join('')}</div>` : ''}
  <label class="business-gallery-quick-add"><i class="fa-solid fa-plus"></i> Add photos <input type="file" accept="image/jpeg,image/png,image/webp" multiple class="detail-photos-add" hidden></label>
  <div class="detail-photo-draft-meta"><span>${photos.length} photos</span>${draft.dirty ? '<strong role="status">Unsaved photo changes</strong>' : ''}</div>
  <p class="detail-photo-draft-note">${draft.dirty?'Click Save Changes to apply your photo edits.':'Photo edits are saved with Save Changes.'}</p>`;
  const photoBox = host.querySelector('#detail-photo-box');
  const photoInput = host.querySelector('#detail-photo-input');
  const image = photoBox.querySelector('img');
  const placeholder = host.querySelector('.detail-photo-placeholder');
  const remove = host.querySelector('.detail-photo-remove');
  function select(index) {
    draft.selected=index;
    const item=photos[index]; image.hidden=!item; placeholder.hidden=!!item; remove.hidden=!item;
    placeholder.querySelector('small').textContent='Add photo';
    if(item)image.src=src(item); else image.removeAttribute('src');
    host.querySelectorAll('.detail-photo-thumb').forEach(btn=>btn.classList.toggle('is-active', Number(btn.dataset.photoIndex)===index));
  }
  select(Math.min(draft.selected,Math.max(0,photos.length-1)));
  function stageFiles(files,replace=false) {
    if(!files.length)return;
    const replacing=replace&&photos.length>0;
    if(photos.filter(p=>p.file).length+files.length-(replacing&&photos[draft.selected]?.file?1:0)>8){showToast('Save up to 8 new photos at a time; then add more. Existing photos have no fixed limit.',true);return;}
    if(files.some(f=>!['image/jpeg','image/png','image/webp'].includes(f.type)||!f.size||f.size>10*1024*1024)){showToast('Choose a valid JPG, PNG or WEBP photo up to 10 MB.',true);return;}
    const added=files.map(file=>({file,url:URL.createObjectURL(file)}));
    if(replacing){const old=photos[draft.selected];if(old.file)URL.revokeObjectURL(old.url);photos.splice(draft.selected,1,...added);}
    else {draft.selected=photos.length;photos.push(...added);}
    draft.dirty=true;renderDetailPhotos(product,container);
  }
  let confirming=false;
  async function removePhoto(index) {
    if(confirming||!photos[index])return;
    const item=photos[index];confirming=true;
    try {
      if(!await window.MYRAAUI.confirm('Remove this photo from the pending gallery? The saved product will only change after Save Changes.',{title:'Remove product photo?',confirmText:'Remove photo',variant:'danger'}))return;
      if(detailPhotoDrafts.get(container)!==draft||!container.contains(host))return;
      const i=photos.indexOf(item);if(i<0)return;
      if(item.file)URL.revokeObjectURL(item.url);photos.splice(i,1);
      if(draft.selected>i)draft.selected--;draft.selected=Math.max(0,Math.min(draft.selected,photos.length-1));
      draft.dirty=true;renderDetailPhotos(product,container);
    }finally{confirming=false;}
  }
  photoBox.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();photoInput.click();}});
  host.querySelectorAll('.detail-photo-thumb').forEach(btn=>btn.addEventListener('click',()=>select(Number(btn.dataset.photoIndex))));
  remove.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();void removePhoto(draft.selected);});
  host.querySelectorAll('.detail-thumb-remove').forEach(btn=>btn.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();void removePhoto(Number(btn.dataset.removeIndex));}));
  photoInput.addEventListener('change',()=>{stageFiles(Array.from(photoInput.files||[]),true);photoInput.value='';});
  const add=host.querySelector('.detail-photos-add');add.addEventListener('change',()=>{stageFiles(Array.from(add.files||[]));add.value='';});
}

// Shared renderer: used by both the Product Detail page and the Scan result
// panel, so updating a size works identically everywhere.
function renderDetail(product, container, opts = {}) {
  const savedDraft=detailPhotoDrafts.get(container);
  const sameEditor=opts.preserveDraft && savedDraft?.identity===(product.id??product.sku);
  const fields=sameEditor?Object.fromEntries(['detail-name','detail-sku','detail-category'].map(id=>[id,container.querySelector('#'+id)?.value])):null;
  if(!sameEditor)discardDetailPhotos(container);
  else if(!savedDraft.dirty)discardDetailPhotos(container);
  const seats = product.variants.map((v) => `
    <div class="seat" data-code="${esc(v.variant_code)}">
      <div class="seat-size">${esc(v.size)}</div>
      <div class="seat-status"><span class="status-pill status-${v.status}">${STATUS_LABEL[v.status] || v.status}</span></div>
      <div class="seat-row">
        <input type="number" min="0" class="input seat-count" placeholder="${v.status === "UNCOUNTED" ? "count" : v.current_stock}">
        <button class="btn-secondary seat-save" type="button">Save</button>
      </div>
      <button class="seat-del" type="button"><i class="fa-solid fa-trash-can"></i> Delete size</button>
    </div>`).join("");

  container.innerHTML = `
    <div class="detail-head">
      <div class="detail-photo-gallery">
        <div class="detail-photo-editor"></div>
      </div>
      <div class="detail-info">
        <input class="input" id="detail-name" value="${esc(product.name)}" placeholder="Product name">
        <div class="detail-info-row">
          <label class="detail-master-field"><span>Master SKU</span><input class="input" id="detail-sku" value="${esc(product.sku)}" placeholder="Master SKU"></label>
          <label class="detail-master-field"><span>Category</span><input class="input" id="detail-category" placeholder="Category" value="${esc(product.category || "")}"></label>
        </div>
        <div class="detail-actions">
          <button class="btn-secondary" id="detail-save" type="button"><i class="fa-solid fa-floppy-disk"></i> Save Changes</button>
          <div class="product-label-actions" aria-label="Product labels">
            <a class="btn-ghost product-label-link" href="${API}/products/${encodeURIComponent(product.sku)}/qr?v=nov25-r14" target="_blank" rel="noopener" title="Open product QR label"><i class="fa-solid fa-qrcode"></i><span>QR code</span></a>
          </div>
          <span class="sku-tag" style="align-self:center;">${esc(product.sku)}</span>
          ${opts.showDelete ? `<button class="btn-danger" id="detail-delete" type="button" style="margin-left:auto;"><i class="fa-solid fa-trash-can"></i> Delete Product</button>` : ""}
        </div>
        <div id="detail-msg" class="msg"></div>
      </div>
    </div>
    <h3 class="sub-head">Sizes</h3>
    <div class="seat-grid">
      ${seats || '<div class="myraa-no-sizes" role="status"><i class="fa-solid fa-box-open" aria-hidden="true"></i><strong>No sizes</strong><span class="hint">Product is saved. Add a size whenever needed.</span></div>'}
      <div class="seat-add" id="seat-add"><i class="fa-solid fa-plus"></i> Add size</div>
    </div>`;

  if(fields)for(const [id,value] of Object.entries(fields))if(value!==undefined)container.querySelector('#'+id).value=value;
  window.myraaEnhanceProductDetail?.(product, container, opts);
  container.querySelectorAll(".seat").forEach((seat) => {
    const code = seat.dataset.code;
    seat.querySelector(".seat-save").addEventListener("click", async () => {
      const input = seat.querySelector(".seat-count");
      if (input.value === "") { showToast("Enter a count first", true); return; }
      const button=seat.querySelector(".seat-save");if(button.disabled)return;button.disabled=true;
      try {
        const updated = await apiPost(`${API}/inventory/adjust`, { variant_code: code, new_count: Number(input.value), expected_current_stock: product.variants.find(v=>v.variant_code===code)?.current_stock, note: "manual update" });
        input.value = ""; input.placeholder = updated.current_stock;
        seat.querySelector(".seat-status").innerHTML = `<span class="status-pill status-${updated.status}">${STATUS_LABEL[updated.status]}</span>`;
        showToast(`${code} set to ${updated.current_stock}`);
        const localVariant=product.variants.find(v=>v.variant_code===code);if(localVariant)Object.assign(localVariant,updated);
        const grid=seat.parentElement;const revision=(grid.myraaValuationRevision||0)+1;grid.myraaValuationRevision=revision;
        const fresh=await getJSON(`${API}/products/${encodeURIComponent(product.sku)}`);
        if(grid.myraaValuationRevision===revision && container.querySelector(".seat-grid")===grid){Object.assign(product,fresh);window.myraaRefreshDetailValuation?.(fresh,container);}
        await refreshInventoryViews();
      } catch (err) { showToast("Update failed: " + err.message, true); } finally {button.disabled=false;}
    });
    seat.querySelector(".seat-del").addEventListener("click", () => {
      askConfirm(`Delete size ${code}?`, "Remove only this size. The product stays saved even when no sizes remain.", async () => {
        const grid = seat.parentElement;
        if (!grid || grid.dataset.deletingSize) return;
        grid.dataset.deletingSize = "1";
        grid.querySelectorAll(".seat-del").forEach(b => b.disabled = true);
        try {
          const r = await apiDelete(`${API}/variants/${encodeURIComponent(code)}`);
          if (r.product_also_deleted) {
            showToast("Server is running an older release. Restore the product from Trash and update before deleting sizes.", true);
            switchView(opts.showDelete ? "products" : "scan");
          } else {
            const fresh = await getJSON(`${API}/products/${encodeURIComponent(product.sku)}`);
            if (container.contains(seat)) {
              // Preserve the user's unsaved product metadata and other size counts.
              Object.assign(product, fresh);
              seat.remove();
              if (!product.variants.length && !grid.querySelector('.myraa-no-sizes')) {
                const empty = document.createElement('div'); empty.className = 'myraa-no-sizes'; empty.setAttribute('role','status');
                empty.innerHTML = '<i class="fa-solid fa-box-open" aria-hidden="true"></i><strong>No sizes</strong><span class="hint">Product is saved. Add a size whenever needed.</span>';
                grid.prepend(empty);
              }
              window.myraaRefreshDetailValuation?.(fresh, container);
            }
            showToast(`${code} deleted`);
          }
          await refreshInventoryViews();
        } catch (err) { showToast("Could not delete: " + err.message, true); }
        finally { delete grid.dataset.deletingSize; grid.querySelectorAll(".seat-del").forEach(b => b.disabled = false); }
      });
    });
  });

  // Fast warehouse counting: Enter saves and moves to the next size; Tab keeps
  // the browser's natural next-field behavior. ArrowUp/ArrowDown also move.
  const seatInputs = Array.from(container.querySelectorAll(".seat-count"));
  seatInputs.forEach((input, idx) => input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      input.closest(".seat")?.querySelector(".seat-save")?.click();
      setTimeout(() => seatInputs[idx + 1]?.focus(), 80);
    } else if (e.key === "ArrowDown") {
      e.preventDefault(); seatInputs[idx + 1]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault(); seatInputs[idx - 1]?.focus();
    }
  }));

  container.querySelector("#seat-add").addEventListener("click", () => openAddSizeModal(product, container, opts));

  renderDetailPhotos(product, container);

  container.querySelector("#detail-save").addEventListener("click", async () => {
    const button=container.querySelector('#detail-save');if(button.disabled)return;
    const msg = container.querySelector("#detail-msg");
    const draft=detailPhotoDrafts.get(container);
    const metadata={sku:container.querySelector("#detail-sku").value.trim().toUpperCase(),name:container.querySelector("#detail-name").value,category:container.querySelector("#detail-category").value};
    const saveNavigation = navigationVersion;
    button.disabled=true;container.inert=true;
    try {
      let res;
      const endpoint=`${API}/products/${encodeURIComponent(product.sku)}`;
      if(draft?.dirty){
        const body=new FormData();let index=0;
        const entries=draft.items.map(item=>{if(!item.file)return item.path;body.append('files',item.file);return index++;});
        body.append('metadata',JSON.stringify(metadata));body.append('expected',JSON.stringify(draft.baseline));body.append('gallery',JSON.stringify(entries));
        res=await fetch(endpoint+'/editor-save',{method:'POST',body});
      }else{res=await fetch(endpoint,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(metadata)});}
      if (!res.ok) { const err = new Error((await res.json()).detail); err.status = res.status; throw err; }
      const saved=await res.json();
      if(container.contains(button)){
        // Rename the current history entry after a successful save. Refresh
        // must use the new registered SKU, never the old one or a draft value.
        if (container === $("detail-content") && activeRoute?.name === "detail" && saved?.sku) {
          activeRoute = { name: "detail", sku: saved.sku };
          writeRoute(activeRoute, true);
        }
        discardDetailPhotos(container);renderDetail(saved,container,opts);
      }
      showToast('Product changes saved');
      if(opts.showDelete){window.__keepProductSearch=true;loadLatestProducts();}
    } catch(err){msg.textContent=err.message||'Could not save';msg.className='msg error';if(err.status===409)await window.MYRAAUI.alert(err.message,{title:'Could not save product',variant:'warning'});}
    finally{button.disabled=false;if (saveNavigation === navigationVersion) container.inert=false;}
  });

  const delBtn = container.querySelector("#detail-delete");
  if (delBtn) delBtn.addEventListener("click", () => {
    askConfirm(`Delete ${product.name}?`, `Moves ${product.sku} and all its sizes to Trash. You can restore it from the Trash tab.`, async () => {
      try { await apiDelete(`${API}/products/${encodeURIComponent(product.sku)}`); showToast(`${product.sku} moved to Trash`); if (container.contains(delBtn)) switchView("products"); loadSummary(); }
      catch (err) { showToast("Could not delete: " + err.message, true); }
    });
  });
}

let pendingAddSize = null;
function openAddSizeModal(product, container, opts) {
  pendingAddSize = { product, container, opts, editor: container.querySelector(".detail-head") };
  $("add-size-product-name").textContent = `${product.name} · ${product.sku}`;
  $("add-size-form").reset();
  $("new-size-stock").value = "0";
  $("new-size-threshold").value = "5";
  $("new-size-target").value = "20";
  $("add-size-msg").textContent = "";
  $("add-size-msg").className = "msg";
  $("submit-add-size").disabled = false;
  $("add-size-modal").hidden = false;
  setTimeout(() => $("new-size-value").focus(), 0);
}
function closeAddSizeModal() {
  $("add-size-modal").hidden = true;
  pendingAddSize = null;
}
$("close-add-size")?.addEventListener("click", closeAddSizeModal);
$("cancel-add-size")?.addEventListener("click", closeAddSizeModal);
$("add-size-modal")?.addEventListener("click", (event) => {
  if (event.target.id === "add-size-modal") closeAddSizeModal();
});
$("add-size-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const pending = pendingAddSize;
  const size = $("new-size-value").value.trim();
  const message = $("add-size-msg"), button = $("submit-add-size");
  if (!pending || !size) return;
  button.disabled = true;
  button.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Adding…';
  message.textContent = "Saving this size and its stock settings…";
  message.className = "msg";
  try {
    const updated = await apiPost(`${API}/products/${encodeURIComponent(pending.product.sku)}/variants`, {
      size,
      initial_stock: Number($("new-size-stock").value) || 0,
      reorder_threshold: $("new-size-threshold").value === "" ? 5 : Number($("new-size-threshold").value),
      target_stock_level: $("new-size-target").value === "" ? 20 : Number($("new-size-target").value),
    });
    if (pendingAddSize === pending) closeAddSizeModal();
    if (pending.container.contains(pending.editor)) renderDetail(updated, pending.container, {...pending.opts,preserveDraft:true});
    showToast(`Size ${size.toUpperCase()} added`, "success");
    await refreshInventoryViews();
  } catch (error) {
    message.textContent = error.message || "Could not add this size.";
    message.className = "msg error";
  } finally {
    button.disabled = false;
    button.innerHTML = '<i class="fa-solid fa-plus"></i> Add size';
  }
});

// ---------------- Add Product modal ----------------
let addPhotoFiles = [];
let addPhotoSlots = { front: null, back: null, closeup: null, extra: [] };
let addPhotoObjectUrls = new Map();
function selectAddMode(mode) {
  const bulk = mode === "bulk";
  $("bulk-product-panel").hidden = !bulk;
  $("add-product-form").hidden = bulk;
  document.querySelectorAll(".add-mode-tab").forEach((button) => {
    const selected = button.dataset.addMode === mode;
    button.classList.toggle("is-active", selected);
    button.setAttribute("aria-selected", String(selected));
  });
}
document.querySelectorAll(".add-mode-tab").forEach((button) => button.addEventListener("click", () => selectAddMode(button.dataset.addMode)));
$("open-add-product").addEventListener("click", () => {
  if (bulkProductBusy) { $("add-product-modal").hidden = false; selectAddMode("bulk"); return; }
  $("add-product-form").reset();
  resetAddForm();
  selectAddMode("single");
  $("add-product-msg").textContent = "";
  $("add-product-msg").className = "msg";
  $("bulk-product-file").value = "";
  bulkProductFile = null;
  $("bulk-product-file-title").textContent = "Choose your filled Excel file";
  $("bulk-product-file-meta").textContent = ".xlsx, .xls or .csv · 12 MB · up to 20,000 rows";
  $("bulk-product-submit").disabled = true;
  $("bulk-product-result").innerHTML = "";
  $("add-product-modal").hidden = false;
  setTimeout(() => $("add-product-form").querySelector('input[name="sku"]')?.focus(), 0);
});
$("close-add-product").addEventListener("click", () => { $("add-product-modal").hidden = true; });
$("add-product-modal").addEventListener("click", (e) => { if (e.target.id === "add-product-modal") $("add-product-modal").hidden = true; });

$("add-photo-box").addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  $("add-photo-input").click();
});
function selectedProductPhotos() {
  return [...new Set([addPhotoSlots.front, addPhotoSlots.back, addPhotoSlots.closeup, ...addPhotoSlots.extra].filter(Boolean))];
}
function makePhotoPreviewUrl(file) {
  if (!addPhotoObjectUrls.has(file)) addPhotoObjectUrls.set(file, URL.createObjectURL(file));
  const url = addPhotoObjectUrls.get(file);
  return url;
}
function releaseUnusedPhotoPreviewUrls() {
  const selected = new Set(addPhotoFiles);
  for (const [file, url] of addPhotoObjectUrls) {
    if (selected.has(file)) continue;
    URL.revokeObjectURL(url);
    addPhotoObjectUrls.delete(file);
  }
}
function updatePhotoAngle(role, file) {
  const key = role === "closeup" ? "closeup" : role;
  const thumb = $(`add-${key}-photo-thumb`);
  const label = $(`add-${key}-photo-label`);
  if (!thumb || !label) return;
  thumb.replaceChildren();
  if (file) {
    const image = document.createElement("img");
    image.src = makePhotoPreviewUrl(file);
    image.alt = `${role} product photo preview`;
    image.onerror = () => { image.remove(); thumb.innerHTML = '<i class="fa-solid fa-image"></i>'; };
    thumb.appendChild(image);
    label.textContent = file.name;
  } else {
    const icon = document.createElement("i");
    icon.className = role === "back" ? "fa-solid fa-shirt" : "fa-solid fa-magnifying-glass-plus";
    thumb.appendChild(icon);
    label.textContent = role === "back" ? "Add back view" : "Fabric or detail";
  }
}
function refreshProductPhotoSelection() {
  addPhotoFiles = selectedProductPhotos();
  releaseUnusedPhotoPreviewUrls();
  $("photo-selection-count").textContent = `${addPhotoFiles.length} photos`;
  const mainPhoto = addPhotoSlots.front || addPhotoFiles[0] || null;
  $("add-photo-preview").hidden = !mainPhoto;
  $("add-photo-placeholder").hidden = Boolean(mainPhoto);
  if (mainPhoto) {
    const preview = $("add-photo-preview");
    preview.onerror = () => {
      preview.hidden = true;
      $("add-photo-placeholder").hidden = false;
      $("add-photo-placeholder").querySelector("strong").textContent = "Preview unavailable";
    };
    preview.src = makePhotoPreviewUrl(mainPhoto);
  } else {
    $("add-photo-preview").removeAttribute("src");
    $("add-photo-placeholder").querySelector("strong").textContent = "Select product photos";
  }
  updatePhotoAngle("back", addPhotoSlots.back);
  updatePhotoAngle("closeup", addPhotoSlots.closeup);
  const thumbnailStrip = $("add-photo-thumbnails");
  thumbnailStrip.replaceChildren();
  for (const [index, file] of addPhotoFiles.entries()) {
    const role = file === addPhotoSlots.front ? "Main" : file === addPhotoSlots.back ? "Back" : file === addPhotoSlots.closeup ? "Close-up" : "Other";
    const card = document.createElement("div");
    card.className = "add-photo-thumbnail";
    const image = document.createElement("img");
    image.src = makePhotoPreviewUrl(file);
    image.alt = `${role} photo preview ${index + 1}`;
    image.onerror = () => { image.replaceWith(Object.assign(document.createElement("span"), { className: "add-photo-thumbnail-fallback", textContent: "Preview unavailable" })); };
    const caption = document.createElement("span");
    caption.textContent = `${role} · ${file.name}`;
    caption.title = file.name;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "add-photo-remove";
    remove.setAttribute("aria-label", `Remove ${file.name}`);
    remove.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
    remove.addEventListener("click", () => removeProductPhoto(file));
    card.append(image, caption, remove);
    thumbnailStrip.appendChild(card);
  }
  $("add-extra-photo-label").textContent = addPhotoSlots.extra.length ? `${addPhotoSlots.extra.length} selected` : "Add more views";
}
function removeProductPhoto(file) {
  for (const role of ["front", "back", "closeup"]) {
    if (addPhotoSlots[role] === file) addPhotoSlots[role] = null;
  }
  addPhotoSlots.extra = addPhotoSlots.extra.filter((photo) => photo !== file);
  refreshProductPhotoSelection();
}
function handleProductPhotoInput(event, role) {
  const files = Array.from(event.target.files || []);
  if (!files.length) return;
  if (role === "front") {
    addPhotoSlots.front = files[0];
    addPhotoSlots.extra = [...addPhotoSlots.extra, ...files.slice(1)];
  } else if (role === "extra") {
    const isAlreadySelected = (file) => [addPhotoSlots.front, addPhotoSlots.back, addPhotoSlots.closeup, ...addPhotoSlots.extra].some((selected) =>
      selected && selected.name === file.name && selected.size === file.size && selected.lastModified === file.lastModified
    );
    addPhotoSlots.extra = [...addPhotoSlots.extra, ...files.filter(file => !isAlreadySelected(file))];
  } else {
    addPhotoSlots[role] = files[0];
  }
  event.target.value = "";
  refreshProductPhotoSelection();
}
$("add-photo-input").addEventListener("change", (event) => handleProductPhotoInput(event, "front"));
$("add-back-photo-input").addEventListener("change", (event) => handleProductPhotoInput(event, "back"));
$("add-closeup-photo-input").addEventListener("change", (event) => handleProductPhotoInput(event, "closeup"));
$("add-extra-photo-input").addEventListener("change", (event) => handleProductPhotoInput(event, "extra"));

function addSizeRow(size = "") {
  const row = document.createElement("div");
  row.className = "size-row";
  row.innerHTML = `
    <input class="input sz size-size" value="${esc(size)}" placeholder="Size">
    <div><div class="lbl">Stock</div><input class="input num-in size-stock" type="number" value="" placeholder="0" min="0" inputmode="numeric"></div>
    <details class="size-advanced-settings"><summary>Alert & target</summary><div class="size-advanced-inputs"><label><small>Alert below</small><input class="input num-in size-threshold" type="number" value="5" min="0"></label><label><small>Target stock</small><input class="input num-in size-target" type="number" value="20" min="0"></label></div></details>
    <button type="button" class="row-remove" aria-label="Remove size"><i class="fa-solid fa-trash-can"></i></button>`;
  row.querySelector(".row-remove").addEventListener("click", () => row.remove());
  row.querySelectorAll("input").forEach((input) => input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const rows = Array.from(document.querySelectorAll("#size-rows .size-row"));
    const index = rows.indexOf(row);
    if (input.classList.contains("size-stock")) {
      const next = rows[index + 1]?.querySelector(".size-stock");
      if (next) { next.focus(); next.scrollIntoView({ block: "nearest", behavior: "smooth" }); }
      else $("add-product-form").querySelector('button[type="submit"]')?.focus();
    } else if (input.classList.contains("size-size")) {
      row.querySelector(".size-stock")?.focus();
    } else if (input.classList.contains("size-threshold")) {
      row.querySelector(".size-target")?.focus();
    } else if (input.classList.contains("size-target")) {
      const next = rows[index + 1]?.querySelector(".size-size");
      if (next) { next.focus(); next.scrollIntoView({ block: "nearest", behavior: "smooth" }); }
      else $("add-product-form").querySelector('button[type="submit"]')?.focus();
    }
  }));
  $("size-rows").appendChild(row);
  if (!size) window.requestAnimationFrame(() => { row.scrollIntoView({ block: "nearest", behavior: "smooth" }); row.querySelector(".size-size")?.focus(); });
}
function resetAddForm() {
  $("size-rows").innerHTML = "";
  STANDARD_SIZES.forEach((s) => addSizeRow(s));
  window.myraaResetProductAliases?.();
  addPhotoFiles = [];
  addPhotoSlots = { front: null, back: null, closeup: null, extra: [] };
  addPhotoObjectUrls.forEach((url) => URL.revokeObjectURL(url));
  addPhotoObjectUrls = new Map();
  $("add-photo-preview").src = "";
  $("add-photo-preview").hidden = true;
  $("add-photo-placeholder").hidden = false;
  $("add-photo-placeholder").querySelector("strong").textContent = "Select product photos";
  $("add-photo-input").value = "";
  $("add-back-photo-input").value = "";
  $("add-closeup-photo-input").value = "";
  $("add-extra-photo-input").value = "";
  updatePhotoAngle("back", null);
  updatePhotoAngle("closeup", null);
  $("add-extra-photo-label").textContent = "Add more views";
  $("add-photo-thumbnails").replaceChildren();
  $("photo-selection-count").textContent = "0 photos";
}
resetAddForm();
$("add-size-row").addEventListener("click", () => addSizeRow());

$("add-product-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target, msg = $("add-product-msg");
  const submitButton = form.querySelector('button[type="submit"]');
  if (submitButton.disabled) return;
  const variants = Array.from(document.querySelectorAll("#size-rows .size-row")).map((row) => ({
    size: row.querySelector(".size-size").value.trim(),
    initial_stock: Number(row.querySelector(".size-stock").value) || 0,
    reorder_threshold: Number(row.querySelector(".size-threshold").value) || 5,
    target_stock_level: Number(row.querySelector(".size-target").value) || 20,
  })).filter((v) => v.size);
  if (!variants.length) { msg.textContent = "Add at least one size."; msg.className = "msg error"; return; }

  submitButton.disabled = true;
  submitButton.dataset.originalText = submitButton.textContent;
  submitButton.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving product…';
  try {
    const marketplace_aliases = window.myraaCollectNewProductAliases?.() || [];
    const data = await apiPost(`${API}/products`, {
      unit_cost: form.elements.namedItem("unit_cost").value === "" ? null : Number(form.elements.namedItem("unit_cost").value),
      marketplace_aliases,
      sku: form.elements.namedItem("sku").value,
      name: form.elements.namedItem("name").value,
      category: form.elements.namedItem("category").value,
      variants,
    });
    let photoWarning = "";
    if (addPhotoFiles.length) {
      try {
        const fd = new FormData(); fd.append("file", addPhotoFiles[0]);
        submitButton.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving main photo…';
        const imageResponse = await fetch(`${API}/products/${encodeURIComponent(data.sku)}/image`, { method: "POST", body: fd });
        if (!imageResponse.ok) {
          const imageError = await imageResponse.json().catch(() => ({}));
          throw new Error(imageError.detail || `Photo upload failed (${imageResponse.status})`);
        }
        for (let offset = 1; offset < addPhotoFiles.length; offset += 8) {
          const extras = new FormData();
          const batch = addPhotoFiles.slice(offset, offset + 8);
          batch.forEach((file) => extras.append("files", file));
          submitButton.textContent = `Saving photos ${offset + 1}–${offset + batch.length} of ${addPhotoFiles.length}…`;
          const extraResponse = await fetch(`${API}/products/${encodeURIComponent(data.sku)}/images`, { method: "POST", body: extras });
          if (!extraResponse.ok) {
            const imageError = await extraResponse.json().catch(() => ({}));
            throw new Error(imageError.detail || `Additional photo upload failed (${extraResponse.status})`);
          }
        }
      } catch (error) {
        photoWarning = ` Some product photos may not have uploaded: ${error.message || "retry them from Edit"}.`;
      }
    }
    const newSku = data.sku;
    form.reset(); resetAddForm(); msg.textContent = "";
    $("add-product-modal").hidden = true;
    showToast(photoWarning ? `Product added — ${newSku}.${photoWarning}` : `Product added successfully — ${newSku}`, photoWarning ? "info" : "success", photoWarning ? 4200 : 1500);
    window.__keepProductSearch = true;
    switchView("products");
    $("product-search").value = "";
    await Promise.allSettled([loadLatestProducts(), loadSummary(), loadAlerts(), loadReorderList()]);
  } catch (err) { msg.textContent = err.message; msg.className = "msg error";
    if (err.status === 409 || /already exists|duplicate/i.test(err.message)) await window.MYRAAUI.alert(err.message, {title:"Duplicate product or SKU",variant:"warning"});
    else showToast(err.message || "Could not add product", "error", 2200);
  }
  finally { submitButton.disabled = false; submitButton.textContent = submitButton.dataset.originalText || "Save Product"; }
});

// ---------------- Bulk product import ----------------
let bulkProductFile = null;
let bulkProductBusy = false;
const bulkProductInput = $("bulk-product-file");
const bulkProductDropzone = $("bulk-product-dropzone");
function showBulkProductFile(file) {
  if (bulkProductBusy) return;
  bulkProductFile = file || null;
  const submit = $("bulk-product-submit");
  if (!file) {
    $("bulk-product-file-title").textContent = "Choose your filled Excel file";
    $("bulk-product-file-meta").textContent = ".xlsx, .xls or .csv · 12 MB · up to 20,000 rows";
    submit.disabled = true;
    return;
  }
  const size = file.size < 1024 * 1024 ? `${Math.max(1, Math.round(file.size / 1024))} KB` : `${(file.size / 1024 / 1024).toFixed(1)} MB`;
  $("bulk-product-file-title").textContent = file.name;
  $("bulk-product-file-meta").textContent = `${size} · Ready to import`;
  submit.disabled = false;
}
bulkProductInput.addEventListener("change", () => showBulkProductFile(bulkProductInput.files[0]));
bulkProductDropzone.addEventListener("dragover", (event) => { event.preventDefault(); bulkProductDropzone.classList.add("is-dragover"); });
bulkProductDropzone.addEventListener("dragleave", () => bulkProductDropzone.classList.remove("is-dragover"));
bulkProductDropzone.addEventListener("drop", (event) => {
  event.preventDefault(); bulkProductDropzone.classList.remove("is-dragover");
  const file = event.dataTransfer.files[0];
  if (!file) return;
  try { bulkProductInput.files = event.dataTransfer.files; } catch (e) {}
  showBulkProductFile(file);
});

function renderBulkProductResult(data) {
  const box = $("bulk-product-result");
  const hasErrors = data.errors.length > 0;
  const changed = data.variants_created || data.variants_merged;
  const title = changed
    ? (hasErrors ? "Import complete with a few rows to fix" : "Your products are ready!")
    : "No products were added";
  const summary = `${data.products_created} new designs; ${data.variants_created} sizes added. ${data.duplicate_rows_merged || 0} repeated listing rows consolidated without adding stock twice; ${data.free_size_rows || 0} blank-size rows interpreted as FREE SIZE. ${data.rows_skipped} rows skipped. ${data.duplicate_warnings || 0} design groups flagged for duplicate or SKU conflicts.`;
  const errors = data.errors.length ? `<div class="bulk-row-errors"><strong>Rows to review</strong>${data.errors.map((item) => `<div>Row ${item.row}${item.sku ? ` · ${esc(item.sku)}` : ""}: ${esc(item.message)}</div>`).join("")}${data.errors_truncated ? "<div>More row errors were omitted. Correct these and upload again.</div>" : ""}</div>` : "";
  box.innerHTML = `<div class="bulk-import-result ${hasErrors ? "has-errors" : ""}"><div class="bulk-result-mark"><i class="fa-solid ${changed ? "fa-check" : "fa-triangle-exclamation"}"></i></div><div class="bulk-result-copy"><strong>${title}</strong><p>${summary}</p><div class="bulk-result-numbers"><span class="bulk-result-pill">${data.products_created} new designs</span><span class="bulk-result-pill">${data.variants_created + (data.variants_merged || 0)} sizes grouped</span><span class="bulk-result-pill">${data.blank_rows} blank rows</span></div></div></div>${errors}`;
  box.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

$("bulk-product-submit").addEventListener("click", async () => {
  if (!bulkProductFile || bulkProductBusy) return;
  const button = $("bulk-product-submit"), box = $("bulk-product-result");
  if (bulkProductFile.size > 12 * 1024 * 1024) {
    box.innerHTML = `<div class="msg error">This file is over 12 MB. Split the workbook and upload it in smaller parts.</div>`;
    return;
  }
  bulkProductBusy = true;
  const workbookFile = bulkProductFile;
  bulkProductInput.disabled = true;
  button.disabled = true;
  const original = button.innerHTML;
  button.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Importing…`;
  bulkProductDropzone.classList.add("is-loading");
  box.innerHTML = `<p class="hint">Checking sizes and saving products safely…</p>`;
  try {
    const body = new FormData(); body.append("file", workbookFile);
    const response = await fetch(`${API}/products/bulk`, { method: "POST", body });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || `Import failed (HTTP ${response.status})`);
    renderBulkProductResult(data);
    if (data.duplicate_warnings) await window.MYRAAUI.alert(`${data.duplicate_warnings} design group(s) contain duplicate products, sizes or conflicting SKU mappings. Existing records were protected. See Rows to review for details.`,{title:"Duplicate catalog entries",variant:"warning"});
    bulkProductFile = null;
    bulkProductInput.value = "";
    $("bulk-product-file-title").textContent = "Import finished — choose another file";
    $("bulk-product-file-meta").textContent = "Select a new workbook to start the next import";
    if (data.variants_created || data.variants_merged) {
      showToast(`${data.products_created} new products; ${data.variants_created} sizes added and ${data.variants_merged || 0} grouped`, "success", 2600);
      $("product-search").value = "";
      window.__keepProductSearch = true;
      await refreshInventoryViews();
    }
  } catch (error) {
    box.innerHTML = `<div class="msg error">${esc(error.message || "Import failed. Check the file and try again.")}</div>`;
  } finally {
    button.innerHTML = original;
    button.disabled = !bulkProductFile;
    bulkProductDropzone.classList.remove("is-loading");
    bulkProductBusy = false; bulkProductInput.disabled = false;
  }
});

// ================================================================ //
// SCAN & RECOUNT  (html5-qrcode: reads both barcodes and QR codes)
// ================================================================ //
let html5QrCode = null;
let scanning = false;
let lastCameraCode = "";
let lastCameraScanAt = 0;

$("scan-toggle").addEventListener("click", () => { scanning ? stopCamera() : startCamera(); });

async function startCamera() {
  const msg = $("scan-msg");
  try {
    // Always cleanly stop an older scanner instance before starting again.
    if (html5QrCode && scanning) {
      await html5QrCode.stop().catch(() => {});
      scanning = false;
    }
    html5QrCode = html5QrCode || new Html5Qrcode("scan-reader");

    const formats = [];
    const F = window.Html5QrcodeSupportedFormats;
    if (F) ["QR_CODE", "CODE_128", "CODE_39", "EAN_13", "EAN_8", "UPC_A", "UPC_E"].forEach((k) => {
      if (F[k] !== undefined) formats.push(F[k]);
    });
    const config = {
      fps: 12,
      qrbox: (vw, vh) => ({
        width: Math.min(Math.floor(vw * 0.82), 420),
        height: Math.min(Math.floor(vh * 0.34), 220)
      }),
      ...(formats.length ? { formatsToSupport: formats } : {})
    };

    // Do NOT force a facingMode constraint. Some Android/Chrome devices
    // expose no "environment" camera and throw OverconstrainedError.
    // We first ask the browser for any usable camera, then give html5-qrcode
    // an actual deviceId when possible. This works with front/rear/USB cameras.
    let cameraCandidates = [];
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera API unavailable");
      const probe = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      probe.getTracks().forEach((track) => track.stop());
    } catch (probeErr) {
      // Permission/security errors are more useful than an opaque constraint error.
      const name = probeErr?.name || "CameraError";
      if (name === "NotAllowedError" || name === "SecurityError") {
        throw new Error("Camera permission denied. Allow camera access for this site and reload the page.");
      }
      if (name === "NotFoundError") {
        throw new Error("No camera was found on this device. You can use a scanner gun or Type Instead.");
      }
    }

    try {
      cameraCandidates = await Html5Qrcode.getCameras();
    } catch (_) {
      cameraCandidates = [];
    }

    const rear = cameraCandidates.find((c) => /back|rear|environment|world/i.test(c.label || ""));
    const ordered = [rear, ...cameraCandidates.filter((c) => c && c !== rear)].filter(Boolean);
    let lastErr = null;

    // Try every real camera ID. If a browser rejects one device constraint,
    // immediately try the next one instead of showing an OverconstrainedError.
    for (const cam of ordered) {
      try {
        await html5QrCode.start(
          cam.id,
          config,
          (decodedText) => {
            const code = decodedText.trim().toUpperCase();
            const now = Date.now();
            if (!code || (code === lastCameraCode && now - lastCameraScanAt < 1200)) return;
            lastCameraCode = code;
            lastCameraScanAt = now;
            handleScannedCode(code);
            showToast(`Scanned: ${code}`, "success", 900);
          },
          () => {}
        );
        scanning = true;
        $("scan-toggle").innerHTML = '<i class="fa-solid fa-stop"></i> Stop Camera';
        msg.textContent = `Camera ready — ${rear && cam.id === rear.id ? "rear camera" : "camera"} active. Keep scanning; camera stays on.`;
        msg.className = "msg success";
        return;
      } catch (err) {
        lastErr = err;
        await html5QrCode.stop().catch(() => {});
      }
    }

    // Last fallback: let the library/browser choose any camera without a
    // facingMode/device constraint. This avoids the common OverconstrainedError.
    for (const mode of ["user", "environment"]) {
      try {
        await html5QrCode.start(mode, config, (decodedText) => {
          const code = decodedText.trim().toUpperCase();
          const now = Date.now();
          if (!code || (code === lastCameraCode && now - lastCameraScanAt < 1200)) return;
          lastCameraCode = code;
          lastCameraScanAt = now;
          handleScannedCode(code);
          showToast(`Scanned: ${code}`, "success", 900);
        }, () => {});
        scanning = true;
        $("scan-toggle").innerHTML = '<i class="fa-solid fa-stop"></i> Stop Camera';
        msg.textContent = "Camera ready — keep scanning continuously.";
        msg.className = "msg success";
        return;
      } catch (err) {
        lastErr = err;
        await html5QrCode.stop().catch(() => {});
      }
    }

    throw lastErr || new Error("No compatible camera could be opened.");
  } catch (err) {
    scanning = false;
    const raw = String(err?.message || err || "Camera unavailable");
    const friendly = /OverconstrainedError|constraint/i.test(raw)
      ? "This camera does not support the requested camera mode. Try another camera, or use the scanner gun / Type Instead."
      : raw;
    msg.textContent = `Could not access the camera: ${friendly}`;
    msg.className = "msg error";
  }
}
function stopCamera() {
  if (html5QrCode && scanning) { html5QrCode.stop().catch(() => {}); }
  scanning = false;
  $("scan-toggle").textContent = "Start Camera";
}

// USB/Bluetooth barcode-gun support. Scanner guns behave like a very fast
// keyboard and normally finish with Enter. We only intercept fast input while
// the Scan screen is open, so normal typing elsewhere remains untouched.
let gunBuffer = "", gunStartedAt = 0, gunTimer = null;
document.addEventListener("keydown", (e) => {
  if (!$("view-scan")?.classList.contains("is-active")) return;
  const now = performance.now();
  if (e.key === "Enter") {
    const value = gunBuffer.trim();
    const elapsed = gunStartedAt ? now - gunStartedAt : Infinity;
    if (value && value.length >= 4 && elapsed < 1000) {
      e.preventDefault();
      handleScannedCode(value.toUpperCase());
      showToast(`Scanned: ${value}`, "success", 1000);
    }
    gunBuffer = ""; gunStartedAt = 0;
    return;
  }
  if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
    if (!gunBuffer) gunStartedAt = now;
    if (now - gunStartedAt > 1000) { gunBuffer = ""; gunStartedAt = now; }
    gunBuffer += e.key;
    clearTimeout(gunTimer);
    gunTimer = setTimeout(() => { gunBuffer = ""; gunStartedAt = 0; }, 1300);
  }
});
const manualProductSearch = $("manual-product-search");
const manualProductResults = $("manual-product-results");

function scanStockCard(product, onlyVariantCode = null, includeHeader = true) {
  const variants = (product.variants || []).filter((variant) => !onlyVariantCode || variant.variant_code.toUpperCase() === onlyVariantCode.toUpperCase());
  const photos = [...new Set([...(product.images || []), product.image_path].filter(Boolean))];
  return `<section class="scan-product-card">
    ${includeHeader ? `<header><strong>${esc(product.name)}</strong><span class="sku-tag">${esc(product.sku)}</span></header>` : ""}
    ${product.category ? `<small class="scan-product-category">${esc(product.category)}</small>` : ""}
    ${photos.length ? `<div class="scan-product-photos" aria-label="${esc(product.name)} catalog photos">${photos.map((path, index) => `<img src="${esc(path)}" alt="${esc(product.name)} photo ${index + 1}" loading="lazy">`).join("")}</div>` : ""}
    <div class="scan-size-list">${variants.map((variant) => `<form class="scan-stock-form" data-code="${esc(variant.variant_code)}" data-current="${Number(variant.current_stock)}">
      <span class="size-chip">${esc(variant.size)}</span>
      <span class="scan-current-stock">Current: <b>${Number(variant.current_stock)}</b></span>
      <div class="stock-stepper"><button class="stock-step" type="button" data-step="-1" aria-label="Decrease ${esc(product.name)} size ${esc(variant.size)} count">−</button><input class="input scan-new-count" type="number" min="0" step="1" inputmode="numeric" required value="${Number(variant.current_stock)}" aria-label="Final physical stock count for ${esc(product.name)} size ${esc(variant.size)}"><button class="stock-step" type="button" data-step="1" aria-label="Increase ${esc(product.name)} size ${esc(variant.size)} count">+</button></div>
      <button class="btn-primary scan-stock-save" type="submit">Update</button>
      <small class="scan-stock-feedback" aria-live="polite"></small>
    </form>`).join("") || '<p class="hint">No active sizes are available.</p>'}</div>
  </section>`;
}

function attachScanStockForms(container) {
  container.querySelectorAll(".scan-stock-form").forEach((form) => {
    const input = form.querySelector(".scan-new-count");
    form.querySelectorAll(".stock-step").forEach((step) => step.addEventListener("click", () => {
      const current = Number(input.value || 0), next = Math.max(0, current + Number(step.dataset.step));
      input.value = String(next);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }));
    form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector(".scan-stock-save"), feedback = form.querySelector(".scan-stock-feedback");
    const newCount = Number(input.value);
    if (!Number.isInteger(newCount) || newCount < 0) { feedback.textContent = "Enter a whole count of zero or more."; return; }
    const oldCount = Number(form.dataset.current);
    button.disabled = true;
    feedback.textContent = "Saving…";
    try {
      const updated = await apiPost(`${API}/inventory/adjust`, {
        variant_code: form.dataset.code, operation: "set", new_count: newCount,
        expected_current_stock: oldCount, note: "scan and recount"
      });
      form.dataset.current = String(updated.current_stock);
      form.querySelector(".scan-current-stock b").textContent = updated.current_stock;
      input.value = String(updated.current_stock);
      feedback.textContent = "Stock updated.";
      showToast(`${form.dataset.code}: stock updated to ${updated.current_stock}`, "success", 2200);
      await refreshInventoryViews();
    } catch (error) {
      feedback.textContent = error.message || "Update failed. Refresh and try again.";
    } finally { button.disabled = false; }
    });
  });
}

async function searchManualProducts() {
  const query = manualProductSearch.value.trim();
  manualProductResults.hidden = true;
  if (query.length < 2) return;
  manualProductResults.hidden = false;
  manualProductResults.innerHTML = '<div class="manual-product-empty">Searching designs…</div>';
  try {
    const params = new URLSearchParams({ q: query, limit: "12", paged: "true" });
    const page = await getJSON(`${API}/products?${params}`);
    // Ignore a response for an older input value if the user has kept typing.
    if (manualProductSearch.value.trim() !== query) return;
    if (!page.items.length) {
      manualProductResults.innerHTML = '<div class="manual-product-empty">No matching design. Try another name or colour.</div>';
      return;
    }
    manualProductResults.innerHTML = page.items.map((product) => scanStockCard(product)).join("");
    attachScanStockForms(manualProductResults);
  } catch (error) {
    if (manualProductSearch.value.trim() === query) manualProductResults.innerHTML = '<div class="manual-product-empty">Could not search products. Try again.</div>';
  }
}
manualProductSearch.addEventListener("input", debounce(searchManualProducts, 220));
manualProductSearch.addEventListener("focus", () => { if (manualProductSearch.value.trim().length >= 2) searchManualProducts(); });

async function lookupVariant(variantCode) {
  const msg = $("scan-msg"), box = $("scan-result");
  try {
    const product = await getJSON(`${API}/variants/${encodeURIComponent(variantCode)}/product`);
    msg.textContent = "";
    box.hidden = false;
    renderScanProduct(product, variantCode);
  } catch (e) {
    box.hidden = true;
    msg.textContent = `"${variantCode}" not found — check the SKU and size, or add it from Products first.`;
    msg.className = "msg error";
  }
}

function handleScannedCode(scannedValue) {
  const code = String(scannedValue || "").trim().toUpperCase();
  const productQr = code.match(/^(?:PRODUCT|DESIGN):(.+)$/);
  if (productQr) return lookupProduct(productQr[1]);
  return lookupVariant(code);
}

async function lookupProduct(sku) {
  const msg = $("scan-msg"), box = $("scan-result");
  try {
    const product = await getJSON(`${API}/products/${encodeURIComponent(sku)}`);
    msg.textContent = `Product code scanned: ${product.name} · ${product.variants.length} sizes`;
    msg.className = "msg success";
    renderScanProduct(product);
  } catch (error) {
    box.hidden = true;
    msg.textContent = `Product code “${sku}” not found. Check that the design is active.`;
    msg.className = "msg error";
  }
}

function renderScanProduct(product, onlyVariantCode = null) {
  const box = $("scan-result");
  const normalizedVariantCode = String(onlyVariantCode || "").toUpperCase();
  const variants = (product.variants || []).filter((variant) => !normalizedVariantCode || String(variant.variant_code || "").toUpperCase() === normalizedVariantCode);
  box.hidden = false;
  box.innerHTML = `<div class="scan-result-head"><div><h2>${esc(product.name)}</h2><span class="sku-tag">${esc(product.sku)}</span></div><span class="hint">${onlyVariantCode ? "Size barcode · one size" : "Product QR/barcode · all sizes"}</span></div>${scanStockCard({ ...product, variants }, null, false)}`;
  attachScanStockForms(box);
  box.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

// ================================================================ //
// VISUAL PRODUCT SEARCH — local catalog matching, never changes stock
// ================================================================ //
let visualCameraStream = null;
let visualSelectedFile = null;
let visualPreviewUrl = null;
let visualRequestController = null;
let visualRequestNumber = 0;

async function loadVisualSearchStatus() {
  const el = $("visual-runtime-status");
  const empty = $("visual-onboarding");
  if (!el) return;
  el.textContent = "Checking saved product photos…";
  el.className = "visual-runtime-status";
  try {
    const status = await getJSON(`${API}/visual-search/status`);
    const count = Number(status.catalog_photos || 0);
    const ready = status.index_ready === true && status.status === "ready";
    if (empty) empty.hidden = count > 0;
    if (count === 0) {
      el.textContent = "No product photos yet. Add reference photos, or use Master SKU / QR search.";
    } else if (ready && status.external_model_service_configured && !status.external_model_service_ready) {
      el.textContent = `${count} catalog photos available · AI temporarily unavailable; color/layout suggestions only`;
    } else if (ready && status.ann_index?.state === "indexed") {
      el.textContent = `${count} catalog photos available · ${status.semantic_matching_available ? "AI indexed search" : "indexed search"} configured (review matches)`;
    } else if (ready && status.ann_index?.state === "pending") {
      el.textContent = `${count} catalog photos available · index syncing; standard search available`;
    } else if (ready && status.semantic_matching_available) {
      el.textContent = `${count} catalog photos available · photo matching ready`;
    } else if (ready) {
      el.textContent = `${count} catalog photos available · similar-looking suggestions (review matches before opening)`;
    } else {
      el.textContent = `${count} catalog photos saved · photo search needs attention. Try again or contact support.`;
    }
    el.classList.toggle("is-ready", ready);
    el.classList.toggle("is-warning", !ready);
    // Do not expose database engine names, infrastructure limitations, model
    // URLs or internal indexing diagnostics in the seller interface.
    el.removeAttribute("title");
  } catch (_) {
    el.textContent = "Product photo status is temporarily unavailable. Please try again.";
    el.classList.add("is-warning");
  }
}

function setVisualMessage(message = "", kind = "") {
  const el = $("visual-scan-msg");
  if (!el) return;
  el.textContent = message;
  el.className = `msg ${kind}`.trim();
}

function stopVisualCamera() {
  visualCameraStream?.getTracks().forEach((track) => track.stop());
  visualCameraStream = null;
  const video = $("visual-camera");
  if (video) video.srcObject = null;
  if ($("visual-camera-wrap")) $("visual-camera-wrap").hidden = true;
  if ($("visual-camera-toggle")) $("visual-camera-toggle").innerHTML = '<i class="fa-solid fa-camera"></i> Open camera';
  if ($("visual-capture")) $("visual-capture").disabled = true;
}

function chooseVisualFile(file) {
  if (!file) return;
  if (!/^image\/(?:jpeg|png|webp)$/i.test(file.type) || file.size > 10 * 1024 * 1024) {
    setVisualMessage("Choose a clear JPG, PNG, or WEBP photo (maximum 10 MB).", "error");
    return;
  }
  if (visualRequestController) visualRequestController.abort();
  visualSelectedFile = file;
  if (visualPreviewUrl) URL.revokeObjectURL(visualPreviewUrl);
  visualPreviewUrl = URL.createObjectURL(file);
  $("visual-preview").src = visualPreviewUrl;
  $("visual-preview-wrap").hidden = false;
  $("visual-results").hidden = true;
  matchVisualProduct();
}

async function toggleVisualCamera() {
  if (visualCameraStream) { stopVisualCamera(); return; }
  if (!navigator.mediaDevices?.getUserMedia) { setVisualMessage("Camera access is unavailable in this browser. Upload a photo instead.", "error"); return; }
  try {
    visualCameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
    const video = $("visual-camera");
    video.srcObject = visualCameraStream;
    await video.play();
    $("visual-camera-wrap").hidden = false;
    $("visual-camera-toggle").innerHTML = '<i class="fa-solid fa-video-slash"></i> Close camera';
    $("visual-capture").disabled = false;
    setVisualMessage("Center one product in the frame and take a clear photo.");
  } catch (error) {
    stopVisualCamera();
    setVisualMessage(error?.name === "NotAllowedError" ? "Camera permission is blocked. Allow access in browser settings and try again." : "Camera did not start. Upload a photo to search instead.", "error");
  }
}

function captureVisualPhoto() {
  const video = $("visual-camera");
  if (!visualCameraStream || !video?.videoWidth) return;
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth; canvas.height = video.videoHeight;
  canvas.getContext("2d").drawImage(video, 0, 0);
  canvas.toBlob((blob) => { if (blob) chooseVisualFile(new File([blob], "visual-product.jpg", { type: "image/jpeg" })); }, "image/jpeg", 0.92);
  stopVisualCamera();
}

async function matchVisualProduct() {
  if (!visualSelectedFile) return;
  const results = $("visual-results");
  const sequence = ++visualRequestNumber;
  if (visualRequestController) visualRequestController.abort();
  visualRequestController = new AbortController();
  const controller = visualRequestController;
  const timeout = setTimeout(() => controller.abort(), 25000);
  setVisualMessage("Finding possible matches…");
  try {
    const data = new FormData(); data.append("file", visualSelectedFile);
    const response = await fetch(`${API}/products/visual-match?limit=5`, { method: "POST", body: data, signal: controller.signal });
    if (sequence !== visualRequestNumber) return;
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const details = typeof payload.detail === "string" ? payload.detail : "";
      const statusHint = response.status === 502 || response.status === 503
        ? " Check the app's Railway runtime logs and the photo-search setup status above."
        : "";
      if (response.status === 502 || response.status === 503) void loadVisualSearchStatus();
      throw new Error(`${details || `Photo search returned HTTP ${response.status}.`}${statusHint}`);
    }
    if (payload.status === "no_match" || !payload.matches?.length) {
      results.hidden = true;
      setVisualMessage(payload.message || "No reliable visual match. Try a clearer photo or use Master SKU / QR search.", "error");
      return;
    }
    results.hidden = false;
    const ambiguous = payload.status === "ambiguous";
    const title = ambiguous ? "Match is uncertain" : "Strong visual match";
    const hint = ambiguous ? "Suggestions only. Review the photo before opening a design." : "Product identity matched visually; stock is read live from the database.";
    results.innerHTML = `<h3>${title} <span class="hint">${hint}</span></h3><div class="visual-result-grid">${payload.matches.map((match, index) => {
      const product = match.product;
      const stock = (product.variants || []).map((variant) => `<span class="size-chip status-${variant.status}">${esc(variant.size)}: ${variant.status === "UNCOUNTED" ? "—" : esc(variant.current_stock)}</span>`).join("");
      const score = match.similarity === null || match.similarity === undefined ? NaN : Number(match.similarity);
      const matchPhoto = match.reference_image_path || product.image_path;
      return `<article class="visual-match-card"><div class="visual-match-photo">${matchPhoto ? `<img src="${esc(matchPhoto)}" alt="${esc(product.name)} reference photo">` : ""}</div><div class="visual-match-body"><div><span class="visual-rank">#${index + 1}</span><strong>${esc(product.name)}</strong></div><span class="visual-score">${Number.isFinite(score) ? `Cosine similarity ${score.toFixed(3)} · not a probability` : "Photo similarity suggestion · verify before acting"}</span><div class="pcard-sizes">${stock}</div><button type="button" class="btn-secondary visual-open-product" data-sku="${esc(product.sku)}">${ambiguous ? "Review this design" : "Open all sizes"}</button></div></article>`;
    }).join("")}</div>`;
    results.querySelectorAll(".visual-open-product").forEach((button) => button.addEventListener("click", async () => {
      try {
        const product = await getJSON(`${API}/products/${encodeURIComponent(button.dataset.sku)}`);
        switchView("scan");
        renderScanProduct(product);
      } catch (_) { setVisualMessage("Could not open that product.", "error"); }
    }));
    setVisualMessage(payload.message || (ambiguous ? "Review the candidates before opening sizes." : "Review the match before updating stock."), ambiguous ? "error" : "success");
  } catch (error) {
    if (sequence !== visualRequestNumber) return;
    results.hidden = true;
    setVisualMessage(error.name === "AbortError"
      ? "Search took too long. Try a smaller clear image or retry."
      : (error.message || "Photo search failed. Try another clear photo."), "error");
  } finally {
    clearTimeout(timeout);
    if (sequence === visualRequestNumber) visualRequestController = null;
  }
}

$("visual-camera-toggle")?.addEventListener("click", toggleVisualCamera);
$("visual-capture")?.addEventListener("click", captureVisualPhoto);
$("visual-upload")?.addEventListener("change", (event) => chooseVisualFile(event.target.files?.[0]));
$("visual-clear")?.addEventListener("click", () => {
  visualRequestNumber++;
  visualRequestController?.abort();
  visualSelectedFile = null;
  if (visualPreviewUrl) URL.revokeObjectURL(visualPreviewUrl);
  visualPreviewUrl = null;
  $("visual-preview").removeAttribute("src");
  $("visual-preview-wrap").hidden = true;
  $("visual-results").hidden = true;
  setVisualMessage("Choose a photo or take one with the camera.");
});

// ================================================================ //
// BULK STOCK COUNT
// ================================================================ //
function updateBulkDownloadLink() {
  const params = new URLSearchParams();
  if ($("bulk-only-uncounted").checked) params.set("only_uncounted", "true");
  $("bulk-download").href = `${API}/inventory/count-sheet?${params}`;
}
$("bulk-only-uncounted").addEventListener("change", updateBulkDownloadLink);

$("bulk-file-input").addEventListener("change", async () => {
  const input = $("bulk-file-input"), file = input.files[0];
  if (!file) return;
  const box = $("bulk-result");
  box.innerHTML = `<p class="hint">Loading ${esc(file.name)}…</p>`;
  const fd = new FormData(); fd.append("file", file);
  try {
    const res = await fetch(`${API}/inventory/bulk-set`, { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) { box.innerHTML = `<div class="msg error">${esc(data.detail)}</div>`; if (/duplicate design|already belongs/i.test(data.detail || "")) await window.MYRAAUI.alert(data.detail,{title:"Duplicate product or SKU",variant:"warning"}); return; }
    box.innerHTML = `
      <div class="stat-row">
        <div class="stat-card"><div class="n">${data.updated_count}</div><div class="l">Sizes updated</div></div>
        <div class="stat-card"><div class="n">${data.skipped_blank_count}</div><div class="l">Blank, skipped</div></div>
        <div class="stat-card"><div class="n">${data.not_found_count}</div><div class="l">Code not found</div></div>
        <div class="stat-card"><div class="n">${data.duplicate_rows_ignored}</div><div class="l">Repeat rows ignored</div></div>
      </div>
      ${data.not_found_count ? `<div class="msg error">Not found: ${data.not_found_sample.map(esc).join(", ")}${data.not_found_count > data.not_found_sample.length ? " …" : ""}</div>` : ""}`;
      await refreshInventoryViews();
    showToast(`${data.updated_count} sizes updated`);
  } catch (err) { box.innerHTML = `<div class="msg error">Upload failed: ${esc(err)}</div>`; }
  finally { input.value = ""; }
});

// ================================================================ //
// ORDERS
// ================================================================ //
const ordersPage = { offset: 0, limit: 25 };
const orderLinePageSize = 25;
const uploadResultPage = { offset: 0, limit: 25, data: null, notice: "" };
const orderLinePages = new Map();
const selectedOrderLineIdsByBatch = new Map();
let lastProcessedOrderUploadId = null;
$("refresh-order-readiness")?.addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    ordersPage.offset = 0;
    await loadOrderHistory();
    showToast("Dispatch readiness refreshed from current inventory.");
  } catch (error) {
    showToast(`Could not refresh dispatch readiness: ${error.message || error}`, true);
  } finally { button.disabled = false; }
});
$("retry-order-matches").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (button.disabled) return;
  button.disabled = true;
  try {
    const result = await apiPost(`${API}/orders/reconcile-unmapped`, {});
    showToast(`${result.matched_lines} order lines matched. Stock was not changed.`, "success", 3200);
    await Promise.all([loadOrderHistory(), loadReorderList(), loadSummary()]);
  } catch (error) {
    showToast(`SKU matching retry failed: ${error.message}`, true);
  } finally { button.disabled = false; }
});
$("orders-prev").addEventListener("click", () => { ordersPage.offset = Math.max(0, ordersPage.offset - ordersPage.limit); loadOrderHistory(); });
$("orders-next").addEventListener("click", () => { ordersPage.offset += ordersPage.limit; loadOrderHistory(); });
function orderBatchSelection(batchId) {
  const id = Number(batchId);
  if (!selectedOrderLineIdsByBatch.has(id)) selectedOrderLineIdsByBatch.set(id, new Set());
  return selectedOrderLineIdsByBatch.get(id);
}
function renderOrderBatchLines(batch) {
  const pageCount = Math.max(1, Math.ceil(batch.lines.length / orderLinePageSize));
  const linePage = Math.min(orderLinePages.get(batch.order_upload_id) || 0, pageCount - 1);
  orderLinePages.set(batch.order_upload_id, linePage);
  const start = linePage * orderLinePageSize;
  const visibleLines = batch.lines.slice(start, start + orderLinePageSize);
  const selection = orderBatchSelection(batch.order_upload_id);
  const selectableLines = visibleLines.filter((line) => line.pending_qty > 0 && line.dispatchable_qty > 0);
  const pageAllSelected = selectableLines.length > 0 && selectableLines.every((line) => selection.has(line.id));
  const rows = visibleLines.map((line) => {
    const canDispatch = line.pending_qty > 0 && line.dispatchable_qty > 0;
    let dispatchLabel = "";
    if (line.status === "SKU_NOT_FOUND") dispatchLabel = `<span class="dispatch-line-waiting">SKU not found · cannot dispatch</span>`;
    else if (line.pending_qty <= 0) dispatchLabel = `<span class="dispatch-line-done"><i class="fa-solid fa-circle-check"></i> Dispatched</span>`;
    else if (line.dispatchable_qty >= line.pending_qty) dispatchLabel = `<span class="dispatch-line-ready"><i class="fa-solid fa-circle-check"></i> Ready · ${line.pending_qty}</span>`;
    else if (line.dispatchable_qty > 0) dispatchLabel = `<span class="dispatch-line-partial">${line.dispatchable_qty} ready · ${line.pending_qty} pending</span>`;
    else dispatchLabel = `<span class="dispatch-line-waiting">Waiting for stock</span>`;
    const lineStatus = line.status === "PARTIALLY_DISPATCHED" ? "Partially dispatched" : line.status.replace(/_/g, " ");
    return `<tr>
      <td class="order-select-cell"><input class="order-line-select" type="checkbox" data-line-id="${line.id}" aria-label="Select ${esc(line.sku)} size ${esc(line.size || "—")}" ${canDispatch ? "" : "disabled"} ${selection.has(line.id) ? "checked" : ""}></td>
      <td class="sku-tag">${esc(line.sku)}</td><td><span class="size-chip">${esc(line.size || "—")}</span></td>
      <td class="hide-sm">${esc(line.product_name || "—")}</td><td class="num">${line.qty_ordered}</td>
      <td class="num">${line.qty_fulfilled || 0}</td><td class="num">${line.pending_qty || 0}</td>
      <td>${dispatchLabel}<div class="hint order-line-status">${esc(lineStatus)}</div></td>
    </tr>`;
  }).join("");
  return `<div class="table-wrap"><table class="grid"><thead><tr><th class="order-select-cell"><label class="order-page-select-label"><input class="order-page-select" type="checkbox" aria-label="Select all ready lines on this page" title="Select all ready lines on this page" ${selectableLines.length ? "" : "disabled"} ${pageAllSelected ? "checked" : ""}><span>All ready</span></label></th><th>SKU</th><th>Size</th><th class="hide-sm">Product</th><th class="num">Orders</th><th class="num">Dispatched</th><th class="num">Pending</th><th>Dispatch status</th></tr></thead><tbody>${rows}</tbody></table></div>
    ${pageCount > 1 ? `<div class="pager order-lines-pager"><button class="btn-secondary pager-btn order-line-prev" type="button" data-id="${batch.order_upload_id}" ${linePage === 0 ? "disabled" : ""}>← Previous</button><span>${start + 1}–${Math.min(start + orderLinePageSize, batch.lines.length)} of ${batch.lines.length}</span><button class="btn-secondary pager-btn order-line-next" type="button" data-id="${batch.order_upload_id}" ${linePage + 1 >= pageCount ? "disabled" : ""}>Next →</button></div>` : ""}`;
}
async function loadOrderHistory() {
  const box = $("order-history");
  if (!box) return;
  try {
    const page = await getJSON(`${API}/orders/history?limit=${ordersPage.limit}&offset=${ordersPage.offset}&paged=true`);
    const batches = page.items;
    const latestBatch = batches.find((batch) => batch.order_upload_id === lastProcessedOrderUploadId);
    if (latestBatch) refreshUploadResultFromHistory(latestBatch);
    if (!batches.length && page.total && ordersPage.offset >= page.total) {
      ordersPage.offset = Math.max(0, Math.floor((page.total - 1) / ordersPage.limit) * ordersPage.limit);
      return loadOrderHistory();
    }
    $("orders-page-info").textContent = batches.length ? `${ordersPage.offset + 1}–${Math.min(ordersPage.offset + batches.length, page.total)} of ${page.total}` : "";
    $("orders-prev").disabled = ordersPage.offset === 0;
    $("orders-next").disabled = ordersPage.offset + batches.length >= page.total;
    $("orders-pager").hidden = page.total <= ordersPage.limit;
    if (!batches.length) {
      box.innerHTML = `<div class="panel"><p class="hint center">No order batches processed yet.</p></div>`;
      return;
    }
    box.innerHTML = `<div class="section-title-row"><h2>Processed Order Batches</h2><span class="hint">Green tick = stock ready · partial dispatch leaves the balance pending</span></div>` + batches.map((b) => {
      const selection = orderBatchSelection(b.order_upload_id);
      const readyLineIds = new Set(b.lines.filter((line) => line.pending_qty > 0 && line.dispatchable_qty > 0).map((line) => line.id));
      for (const lineId of selection) if (!readyLineIds.has(lineId)) selection.delete(lineId);
      const selectedCount = selection.size;
      const readiness = b.pending_count
        ? (b.dispatch_state === "READY" ? "READY TO DISPATCH" : b.dispatch_state === "PARTIAL" ? `PARTIAL · ${b.dispatchable_units} READY` : "WAITING FOR STOCK")
        : b.status;
      const readinessClass = b.pending_count
        ? (b.dispatch_state === "READY" ? "batch-ready" : b.dispatch_state === "PARTIAL" ? "batch-partial" : "batch-waiting")
        : (b.status === "DISPATCHED" ? "batch-done" : "batch-warn");
      return `<div class="order-batch panel" data-upload-id="${b.order_upload_id}">
        <div class="order-batch-head">
          <div><strong>${esc(b.filename || "Order file")}</strong><div class="hint">${new Date(b.uploaded_at).toLocaleString()} · Batch #${b.order_upload_id}</div></div>
          <div class="order-batch-actions"><span class="status-pill ${readinessClass}">${readiness === "READY TO DISPATCH" ? '<i class="fa-solid fa-circle-check"></i> ' : ""}${esc(readiness)}</span><button class="btn-secondary select-all-ready" type="button" data-id="${b.order_upload_id}" ${readyLineIds.size ? "" : "disabled"}><i class="fa-regular fa-square-check"></i> Select All Ready (${readyLineIds.size})</button>${b.pending_count ? `<button class="btn-primary batch-dispatch" type="button" data-id="${b.order_upload_id}" ${b.dispatchable_units ? "" : "disabled"}><i class="fa-solid fa-truck-fast"></i> Dispatch Ready (${b.dispatchable_units})</button>` : ""}${b.pending_count ? `<button class="btn-secondary dispatch-selected" type="button" data-id="${b.order_upload_id}" ${selectedCount ? "" : "disabled"}><i class="fa-regular fa-square-check"></i> Dispatch Selected (${selectedCount})</button>` : ""}<button class="btn-danger batch-delete" type="button" data-id="${b.order_upload_id}" data-filename="${esc(b.filename || "Order file")}"><i class="fa-solid fa-trash-can"></i> Delete batch</button></div>
        </div>
        <div class="order-stats"><span>${b.total_rows} rows</span><span>${b.pending_units} pieces pending</span><span>${b.dispatched_units} pieces dispatched</span><span>${b.dispatchable_units} pieces ready</span><span>${b.not_found_count} not found</span></div>
        <div class="order-lines-content">${renderOrderBatchLines(b)}</div>
      </div>`;
    }).join("");
    box.querySelectorAll(".batch-dispatch").forEach((btn) => btn.addEventListener("click", () => dispatchOrderBatch(Number(btn.dataset.id), true)));
    box.querySelectorAll(".select-all-ready").forEach((btn) => btn.addEventListener("click", () => {
      const uploadId = Number(btn.dataset.id);
      const batch = batches.find((item) => item.order_upload_id === uploadId);
      if (!batch) return;
      const selection = orderBatchSelection(uploadId);
      const readyLines = batch.lines.filter((line) => line.pending_qty > 0 && line.dispatchable_qty > 0);
      const allReadySelected = readyLines.length > 0 && readyLines.every((line) => selection.has(line.id));
      if (allReadySelected) readyLines.forEach((line) => selection.delete(line.id));
      else readyLines.forEach((line) => selection.add(line.id));
      const card = btn.closest(".order-batch");
      if (card) syncBatchOrderSelection(card, card.querySelector(".order-lines-content"), batch);
    }));
    box.querySelectorAll(".dispatch-selected").forEach((btn) => btn.addEventListener("click", () => {
      const uploadId = Number(btn.dataset.id);
      dispatchOrderBatch(uploadId, true, [...orderBatchSelection(uploadId)]);
    }));
    const batchById = new Map(batches.map((batch) => [String(batch.order_upload_id), batch]));
    box.querySelectorAll(".order-batch").forEach((batchElement) => {
      const batch = batchById.get(batchElement.dataset.uploadId);
      if (batch) bindOrderLinePager(batchElement.querySelector(".order-lines-content"), batch, batchElement);
    });
    box.querySelectorAll(".batch-delete").forEach((btn) => btn.addEventListener("click", () => deleteOrderBatch(Number(btn.dataset.id), btn.dataset.filename || "Order file")));
  } catch (e) { box.innerHTML = `<div class="panel"><p class="hint">Could not load order history.</p></div>`; }
}

async function deleteOrderBatch(uploadId, filename) {
  if (!await window.MYRAAUI.confirm(`Delete batch “${filename}” and all its order lines? This removes its pending reorder demand. If it was dispatched, ${"\n"}the dispatched quantity will be restored to inventory so you can correct the file and process it again.`, {title:'Delete order batch?', confirmText:'Delete batch', variant:'danger'})) return;
  try {
    const result = await apiDelete(`${API}/orders/${uploadId}`);
    if (lastProcessedOrderUploadId === uploadId) {
      $("upload-result").innerHTML = "";
      lastProcessedOrderUploadId = null;
    }
    showToast(`Batch deleted · ${result.restored_units || 0} dispatched units restored`);
    await loadOrderHistory();
    await refreshInventoryViews();
  } catch (err) { showToast(`Could not delete batch: ${err.message || err}`, true); }
}

function syncBatchOrderSelection(card, content, batch) {
  const selection = orderBatchSelection(batch.order_upload_id);
  const readyLineIds = new Set(batch.lines.filter((line) => line.pending_qty > 0 && line.dispatchable_qty > 0).map((line) => line.id));
  for (const lineId of selection) if (!readyLineIds.has(lineId)) selection.delete(lineId);
  const visible = Math.min(orderLinePages.get(batch.order_upload_id) || 0, Math.max(0, Math.ceil(batch.lines.length / orderLinePageSize) - 1));
  const visibleLines = batch.lines.slice(visible * orderLinePageSize, (visible + 1) * orderLinePageSize);
  const eligible = visibleLines.filter((line) => readyLineIds.has(line.id));
  const selectedVisible = eligible.filter((line) => selection.has(line.id)).length;
  const pageCheckbox = content.querySelector(".order-page-select");
  if (pageCheckbox) {
    pageCheckbox.checked = eligible.length > 0 && selectedVisible === eligible.length;
    pageCheckbox.indeterminate = selectedVisible > 0 && selectedVisible < eligible.length;
  }
  content.querySelectorAll(".order-line-select").forEach((checkbox) => {
    checkbox.checked = selection.has(Number(checkbox.dataset.lineId));
  });
  const dispatchSelected = card.querySelector(".dispatch-selected");
  if (dispatchSelected) {
    dispatchSelected.disabled = selection.size === 0;
    dispatchSelected.innerHTML = `<i class="fa-regular fa-square-check"></i> Dispatch Selected (${selection.size})`;
  }
  const selectAllReady = card.querySelector(".select-all-ready");
  if (selectAllReady) {
    const allReadySelected = readyLineIds.size > 0 && [...readyLineIds].every((lineId) => selection.has(lineId));
    selectAllReady.disabled = readyLineIds.size === 0;
    selectAllReady.innerHTML = allReadySelected
      ? `<i class="fa-regular fa-square-check"></i> Clear Ready Selection`
      : `<i class="fa-regular fa-square-check"></i> Select All Ready (${readyLineIds.size})`;
  }
}

function bindOrderLinePager(content, batch, card) {
  content.querySelectorAll(".order-line-prev, .order-line-next").forEach((btn) => btn.addEventListener("click", () => {
    const delta = btn.classList.contains("order-line-next") ? 1 : -1;
    orderLinePages.set(batch.order_upload_id, Math.max(0, (orderLinePages.get(batch.order_upload_id) || 0) + delta));
    content.innerHTML = renderOrderBatchLines(batch);
    bindOrderLinePager(content, batch, card);
  }));
  const selection = orderBatchSelection(batch.order_upload_id);
  content.querySelector(".order-page-select")?.addEventListener("change", (event) => {
    const linePage = orderLinePages.get(batch.order_upload_id) || 0;
    const visibleLines = batch.lines.slice(linePage * orderLinePageSize, (linePage + 1) * orderLinePageSize);
    visibleLines.filter((line) => line.pending_qty > 0 && line.dispatchable_qty > 0).forEach((line) => {
      if (event.target.checked) selection.add(line.id);
      else selection.delete(line.id);
    });
    syncBatchOrderSelection(card, content, batch);
  });
  content.querySelectorAll(".order-line-select").forEach((checkbox) => checkbox.addEventListener("change", (event) => {
    const lineId = Number(event.target.dataset.lineId);
    if (event.target.checked) selection.add(lineId);
    else selection.delete(lineId);
    syncBatchOrderSelection(card, content, batch);
  }));
  syncBatchOrderSelection(card, content, batch);
}

const dropzone = $("dropzone"), fileInput = $("order-file-input");
dropzone.addEventListener("dragover", (e) => e.preventDefault());
dropzone.addEventListener("drop", (e) => { e.preventDefault(); if (e.dataTransfer.files.length) { fileInput.files = e.dataTransfer.files; handleOrderUpload(); } });
fileInput.addEventListener("change", handleOrderUpload);

async function handleOrderUpload() {
  const file = fileInput.files[0];
  if (!file) return;
  const box = $("upload-result");
  box.innerHTML = `<p class="hint">Processing ${esc(file.name)}…</p>`;
  const fd = new FormData(); fd.append("file", file);
  try {
    const res = await fetch(`${API}/orders/upload`, { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) { box.innerHTML = `<div class="msg error">${esc(data.detail)}</div>`; return; }
    lastProcessedOrderUploadId = data.order_upload_id;
    renderUploadResult(data);
    ordersPage.offset = 0;
    await refreshInventoryViews();
  } catch (err) { box.innerHTML = `<div class="msg error">Upload failed: ${esc(err)}</div>`; }
  finally { fileInput.value = ""; }
}

function renderUploadResult(data) {
  uploadResultPage.data = data;
  uploadResultPage.offset = 0;
  uploadResultPage.notice = "";
  renderUploadResultPage();
}

function refreshUploadResultFromHistory(batch) {
  if (!uploadResultPage.data || batch.order_upload_id !== uploadResultPage.data.order_upload_id) return;
  uploadResultPage.data = {
    ...uploadResultPage.data,
    total_rows: batch.total_rows,
    unique_skus: batch.lines.length,
    pending_count: batch.pending_count,
    not_found_count: batch.not_found_count,
    lines: batch.lines.map((line) => ({
      ...line,
      pending_qty: line.pending_qty,
      dispatchable_qty: line.dispatchable_qty,
    })),
  };
  renderUploadResultPage();
}

function renderUploadResultPage() {
  const data = uploadResultPage.data;
  if (!data) return;
  const lines = data.lines || [];
  const uploadId = Number(data.order_upload_id);
  const selection = orderBatchSelection(uploadId);
  const readyLines = lines.filter((line) => line.pending_qty > 0 && line.dispatchable_qty > 0);
  const readyIds = new Set(readyLines.map((line) => line.id));
  for (const lineId of selection) if (!readyIds.has(lineId)) selection.delete(lineId);
  const pageCount = Math.max(1, Math.ceil(lines.length / uploadResultPage.limit));
  uploadResultPage.offset = Math.min(uploadResultPage.offset, (pageCount - 1) * uploadResultPage.limit);
  const start = uploadResultPage.offset;
  const visibleLines = lines.slice(start, start + uploadResultPage.limit);
  const visibleReady = visibleLines.filter((line) => readyIds.has(line.id));
  const selectedCount = selection.size;
  const pageAllSelected = visibleReady.length > 0 && visibleReady.every((line) => selection.has(line.id));
  const rows = visibleLines.map((line) => {
    const canDispatch = line.pending_qty > 0 && line.dispatchable_qty > 0;
    const status = line.pending_qty <= 0
      ? "Dispatched"
      : line.dispatchable_qty >= line.pending_qty
        ? `Ready · ${line.pending_qty}`
        : line.dispatchable_qty > 0
          ? `${line.dispatchable_qty} ready · ${line.pending_qty} pending`
          : line.status === "SKU_NOT_FOUND" ? "SKU not found" : "Waiting for stock";
    const statusClass = line.pending_qty <= 0 ? "status-OK" : canDispatch ? "status-LOW" : "status-OUT";
    return `<tr>
      <td class="order-select-cell"><input class="upload-line-select" type="checkbox" data-line-id="${line.id}" aria-label="Select ${esc(line.sku)} size ${esc(line.size || "—")}" ${canDispatch ? "" : "disabled"} ${selection.has(line.id) ? "checked" : ""}></td>
      <td class="sku-tag">${esc(line.sku)}</td>
      <td><span class="size-chip">${esc(line.size || "—")}</span></td>
      <td class="name-cell hide-sm" title="${esc(line.product_name || "")}">${esc(line.product_name || "—")}</td>
      <td class="num">${line.qty_ordered}</td><td class="num">${line.qty_fulfilled || 0}</td>
      <td class="num">${line.pending_qty || 0}</td><td class="num">${line.dispatchable_qty || 0}</td>
      <td><span class="status-pill ${statusClass}">${esc(status)}</span></td>
    </tr>`;
  }).join("");
  const pendingUnits = lines.reduce((sum, line) => sum + (Number(line.pending_qty) || 0), 0);
  $("upload-result").innerHTML = `
    ${data.file_note ? `<div class="msg note" style="margin-bottom:10px;">${esc(data.file_note)}</div>` : ""}
    <div class="stat-row">
      <div class="stat-card"><div class="n">${data.unique_skus}</div><div class="l">Sizes in file</div></div>
      <div class="stat-card"><div class="n">${pendingUnits}</div><div class="l">Pieces pending</div></div>
      <div class="stat-card"><div class="n">${data.not_found_count}</div><div class="l">Not found</div></div>
    </div>
    ${uploadResultPage.notice ? `<div class="msg success" style="margin-bottom:10px;">Batch #${uploadId}: ${esc(uploadResultPage.notice)} Stock and readiness were refreshed.</div>` : ""}
    <div class="msg note" style="margin-bottom:10px;">Only checked, counted pieces can dispatch. Any remaining quantity stays pending; add stock and refresh readiness to dispatch again.</div>
    ${data.new_alerts?.length ? `<div class="msg error" style="margin-bottom:10px;">New low-stock alerts: ${data.new_alerts.map(esc).join(", ")}</div>` : ""}
    <div class="order-batch-actions upload-order-actions">
      <button class="btn-secondary upload-select-all-ready" type="button" ${readyLines.length ? "" : "disabled"}><i class="fa-regular fa-square-check"></i> ${selectedCount === readyLines.length && readyLines.length ? "Clear Ready Selection" : "Select All Ready (" + readyLines.length + ")"}</button>
      ${pendingUnits ? `<button class="btn-primary upload-dispatch-ready" type="button" ${readyLines.length ? "" : "disabled"}><i class="fa-solid fa-truck-fast"></i> Dispatch Ready (${readyLines.reduce((sum, line) => sum + line.dispatchable_qty, 0)})</button>` : ""}
      ${pendingUnits ? `<button class="btn-secondary upload-dispatch-selected" type="button" ${selectedCount ? "" : "disabled"}><i class="fa-regular fa-square-check"></i> Dispatch Selected (${selectedCount})</button>` : ""}
    </div>
    <div class="table-wrap"><table class="grid">
      <thead><tr><th class="order-select-cell"><label class="order-page-select-label"><input class="upload-page-select" type="checkbox" aria-label="Select all ready lines on this page" ${visibleReady.length ? "" : "disabled"} ${pageAllSelected ? "checked" : ""}><span>All ready</span></label></th><th>SKU</th><th>Size</th><th class="hide-sm">Product</th><th class="num">Ordered</th><th class="num">Dispatched</th><th class="num">Pending</th><th class="num">Ready</th><th>Dispatch status</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    ${pageCount > 1 ? `<div class="pager upload-result-pager"><button class="btn-secondary pager-btn upload-result-prev" type="button" ${start === 0 ? "disabled" : ""}>← Previous</button><span>${start + 1}–${Math.min(start + uploadResultPage.limit, lines.length)} of ${lines.length}</span><button class="btn-secondary pager-btn upload-result-next" type="button" ${start + uploadResultPage.limit >= lines.length ? "disabled" : ""}>Next →</button></div>` : ""}`;
  $("upload-result").querySelector(".upload-result-prev")?.addEventListener("click", () => {
    uploadResultPage.offset = Math.max(0, uploadResultPage.offset - uploadResultPage.limit);
    renderUploadResultPage();
  });
  $("upload-result").querySelector(".upload-result-next")?.addEventListener("click", () => {
    uploadResultPage.offset = Math.min((pageCount - 1) * uploadResultPage.limit, uploadResultPage.offset + uploadResultPage.limit);
    renderUploadResultPage();
  });
  $("upload-result").querySelector(".upload-select-all-ready")?.addEventListener("click", () => {
    const alreadySelected = readyLines.length > 0 && readyLines.every((line) => selection.has(line.id));
    readyLines.forEach((line) => alreadySelected ? selection.delete(line.id) : selection.add(line.id));
    renderUploadResultPage();
  });
  $("upload-result").querySelector(".upload-dispatch-ready")?.addEventListener("click", () => dispatchOrderBatch(uploadId));
  $("upload-result").querySelector(".upload-dispatch-selected")?.addEventListener("click", () => dispatchOrderBatch(uploadId, false, [...selection]));
  $("upload-result").querySelector(".upload-page-select")?.addEventListener("change", (event) => {
    visibleReady.forEach((line) => event.target.checked ? selection.add(line.id) : selection.delete(line.id));
    renderUploadResultPage();
  });
  $("upload-result").querySelectorAll(".upload-line-select").forEach((checkbox) => checkbox.addEventListener("change", (event) => {
    const lineId = Number(event.target.dataset.lineId);
    if (event.target.checked) selection.add(lineId);
    else selection.delete(lineId);
    renderUploadResultPage();
  }));
}

async function dispatchOrderBatch(uploadId, fromHistory = false, lineIds = null) {
  const selectedIds = Array.isArray(lineIds) ? [...new Set(lineIds.map(Number))] : null;
  const selectedOnly = selectedIds !== null;
  const question = selectedOnly
    ? `Dispatch the currently available stock for ${selectedIds.length} selected line(s)? Any unavailable quantity will remain pending.`
    : "Dispatch the counted stock currently available for this batch? Any unavailable quantity will remain pending.";
  if (!selectedIds?.length && selectedOnly) return;
  if (!await window.MYRAAUI.confirm(question, {title:'Confirm dispatch', confirmText:'Dispatch stock', variant:'warning'})) return;
  const batchCard = document.querySelector(`.order-batch[data-upload-id="${uploadId}"]`);
  const btn = fromHistory
    ? batchCard?.querySelector(selectedOnly ? ".dispatch-selected" : ".batch-dispatch")
    : $("upload-result")?.querySelector(selectedOnly ? ".upload-dispatch-selected" : ".upload-dispatch-ready");
  if (btn) { btn.disabled = true; btn.textContent = "Dispatching…"; }
  try {
    const request = { method: "POST" };
    if (selectedOnly) {
      request.headers = { "Content-Type": "application/json" };
      request.body = JSON.stringify({ line_ids: selectedIds });
    }
    const res = await fetch(`${API}/orders/${uploadId}/dispatch`, request);
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Dispatch failed");
    selectedOrderLineIdsByBatch.delete(uploadId);
    const resultMessage = `${data.dispatched_units} pieces dispatched. ${data.pending_units} pieces remain pending.`;
    showToast(resultMessage);
    if (!fromHistory && lastProcessedOrderUploadId === uploadId) uploadResultPage.notice = resultMessage;
    await refreshInventoryViews();
  } catch (err) {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = selectedOnly
        ? `<i class="fa-regular fa-square-check"></i> Dispatch Selected (${selectedIds.length})`
        : '<i class="fa-solid fa-truck-fast"></i> Dispatch Ready';
    }
    if (!fromHistory) $("upload-result").insertAdjacentHTML("afterbegin", `<div class="msg error" style="margin-bottom:10px;">${esc(err.message || err)}</div>`);
    else showToast(`Dispatch failed: ${err.message || err}`, true);
  }
}

// ================================================================ //
// REORDER LIST
// ================================================================ //
let reorderPart = "";
$("reorder-prev").addEventListener("click", () => { reorderPage.offset = Math.max(0, reorderPage.offset - reorderPage.limit); loadReorderList(); });
$("reorder-next").addEventListener("click", () => { reorderPage.offset += reorderPage.limit; loadReorderList(); });
$("reorder-part").addEventListener("input", debounce((e) => {
  reorderPart = e.target.value.trim().toUpperCase();
  reorderPage.offset = 0;
  loadReorderList();
}, 250));

const reorderPage = { offset: 0, limit: 6, requestId: 0 };
async function loadReorderList() {
  const body = $("reorder-body");
  const requestId = ++reorderPage.requestId;
  try {
    const params = new URLSearchParams();
    params.set("limit", reorderPage.limit);
    params.set("offset", reorderPage.offset);
    if (reorderPart) params.set("part", reorderPart);
    const page = await getJSON(`${API}/reorder-list?${params}`);
    if (requestId !== reorderPage.requestId) return;
    if (page.total && page.offset >= page.total) { reorderPage.offset = Math.floor((page.total-1)/reorderPage.limit)*reorderPage.limit; return loadReorderList(); }
    $("reorder-table").hidden = !page.items.length;
    $("reorder-empty").hidden = !!page.items.length;
    $("reorder-pager").hidden = page.total <= reorderPage.limit;
    $("reorder-note").hidden = !page.items.length;
    const exportUrl = `${API}/reorder-list/export${reorderPart ? `?part=${encodeURIComponent(reorderPart)}` : ""}`;
    $("export-reorder").href = exportUrl;
    $("reorder-page-info").textContent = page.total ? `${page.offset + 1}–${Math.min(page.offset + page.items.length, page.total)} of ${page.total} sizes` : "";
    $("reorder-prev").disabled = page.offset === 0;
    $("reorder-next").disabled = page.offset + page.limit >= page.total;
    if (!page.items.length) { body.replaceChildren(); $("reorder-empty").textContent = reorderPart ? `No pending orders match "${reorderPart}".` : "No pending orders to restock right now."; return; }
    $("reorder-note").textContent = `Restock = pending order quantity minus usable stock. Any existing negative balance is included in the required quantity.`;
    body.innerHTML = page.items.map((i) => `
      <tr class="${i.is_new ? "picklist-new-row" : ""}"><td class="sku-tag">${esc(i.sku)} ${i.is_new ? '<span class="picklist-new-badge">NEW</span>' : ""}</td><td><span class="size-chip">${esc(i.size)}</span></td><td class="num">${i.current_stock < 0 ? `<span class="negative-stock" title="Legacy stock deficit">${Math.abs(i.current_stock)} short</span>` : i.current_stock}</td><td class="num">${i.ordered_qty}</td><td class="num">${i.dispatched_qty || 0}</td><td class="num" style="font-weight:800;">${i.required_qty}</td></tr>`).join("");
  } catch (e) { if (requestId === reorderPage.requestId) { body.replaceChildren(); $("reorder-table").hidden = $("reorder-note").hidden = $("reorder-pager").hidden = true; $("reorder-empty").hidden = false; $("reorder-empty").textContent = "Could not load the picklist. Try again or refresh."; } }
}

// ================================================================ //
// ALERTS (with inline quick-update)
// ================================================================ //
async function refreshInventoryViews() {
  await Promise.allSettled([loadSummary(), loadInventory(), loadReorderList(), loadAlerts(), window.myraaLoadCosting?.()]);
  if ($("view-products")?.classList.contains("is-active")) await loadLatestProducts();
  if ($("view-dashboard")?.classList.contains("is-active")) await loadMoversChart();
  if ($("view-orders")?.classList.contains("is-active")) await loadOrderHistory();
}

// AI chat was retired. Inventory, scanning and reports remain available.
for (const id of ['hero-add-product']) document.getElementById(id)?.addEventListener('click',()=>switchView('products'));
for (const id of ['hero-photo-search','workspace-photo-search']) document.getElementById(id)?.addEventListener('click',()=>switchView('visual'));

// Authentication and redirects are exclusively managed by Clerk in
// clerk-auth.js. The retired session-status overlay was removed because
// its asynchronous response could flash an obsolete login screen even after
// a successful Clerk exchange. No legacy login UI is mounted on /app/.

async function loadAlerts() {
  const list = $("alerts-list");
  const requestId = ++alertPage.requestId;
  try {
    const q = $("alerts-search")?.value.trim() || "";
    const params = new URLSearchParams({ limit: String(alertPage.limit), offset: String(alertPage.offset) });
    if (q) params.set("q", q);
    const page = await getJSON(`${API}/alerts/groups?${params}`);
    if (requestId !== alertPage.requestId) return;
    const pageLimit = Math.max(1, Number(page.limit) || 30);
    const lastOffset = Math.max(0, Math.ceil(page.total / pageLimit) * pageLimit - pageLimit);
    if (alertPage.offset > lastOffset) {
      alertPage.offset = lastOffset;
      return loadAlerts();
    }
    $("alerts-note").textContent = page.total ? `${page.total.toLocaleString()} designs with alerts · grouped by design and sorted by severity` : "";
    const pageCount = Math.max(1, Math.ceil(page.total / pageLimit));
    const pageNumber = Math.floor(page.offset / pageLimit) + 1;
    const range = page.total ? ` · ${page.offset + 1}–${Math.min(page.offset + page.items.length, page.total)} of ${page.total}` : " · 0 designs";
    $("alerts-page-info").textContent = `Page ${pageNumber} of ${pageCount}${range}`;
    $("alerts-prev").disabled = page.offset <= 0;
    $("alerts-next").disabled = page.offset + page.items.length >= page.total || page.total === 0;
    if (!page.items.length) { list.innerHTML = `<p class="hint">${q ? "No matching alerts." : "No open alerts."}</p>`; return; }
    list.innerHTML = page.items.map((group) => `
      <section class="alert-design">
        <header class="alert-design-head"><div><div class="name">${esc(group.product_name)}</div><div class="sku-tag">${esc(group.sku)}</div></div><span class="alert-group-count">${group.alert_count} size alert${group.alert_count === 1 ? "" : "s"}</span></header>
        <div class="alert-design-sizes">${group.items.map((a) => {
          const current = Number(a.current_stock ?? a.stock_at_alert);
          const message = a.alert_type === "ORDER_SHORTAGE" ? `Order shortage · Orders ${a.ordered_qty} · Need ${a.required_qty}` : a.alert_type === "OUT_OF_STOCK" ? "Out of stock" : "Low stock";
          return `<form class="alert-row ${a.alert_type} alert-quick-form" data-code="${esc(a.variant_code)}" data-current="${current}">
            <div class="alert-size-label"><span class="size-chip">${esc(a.size)}</span><span class="meta">${message} · Current ${current}</span></div>
            <div class="alert-quick"><select class="input quick-mode" aria-label="Stock update mode for ${esc(group.sku)} size ${esc(a.size)}"><option value="add" selected>Add quantity</option><option value="remove">Remove quantity</option><option value="set">Set count</option></select><div class="stock-stepper alert-stepper"><button class="stock-step" type="button" data-step="-1" aria-label="Decrease quantity">−</button><input type="number" min="1" step="1" value="1" inputmode="numeric" class="input quick-count" aria-label="Quantity to add for ${esc(group.sku)} size ${esc(a.size)}"><button class="stock-step" type="button" data-step="1" aria-label="Increase quantity">+</button></div><button class="btn-secondary quick-save" type="submit">Update</button></div>
          </form>`;
        }).join("")}</div>
      </section>`).join("");
    list.querySelectorAll(".alert-quick-form").forEach((form) => form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const input = form.querySelector(".quick-count"), button = form.querySelector(".quick-save"), mode = form.querySelector(".quick-mode").value;
      if (input.value === "") { showToast("Enter a count first", true); input.focus(); return; }
      const value = Number(input.value), current = Number(form.dataset.current);
      if (!Number.isInteger(value) || value < (mode === "set" ? 0 : 1)) { showToast(mode === "set" ? "Enter a whole count of zero or more." : "Enter a whole quantity of one or more.", true); input.focus(); return; }
      if (button.disabled) return;
      button.disabled = true;
      try {
        const payload = mode === "set"
          ? { variant_code: form.dataset.code, operation: "set", new_count: value, expected_current_stock: current, note: "alert physical count" }
          : { variant_code: form.dataset.code, operation: "delta", delta: mode === "add" ? value : -value, expected_current_stock: current, note: mode === "add" ? "alert stock added" : "alert stock removed" };
        const r = await apiPost(`${API}/inventory/adjust`, payload);
        showToast(`${form.dataset.code}: ${current} → ${r.current_stock}`, "success", 2600);
        await refreshInventoryViews();
      } catch (err) { showToast("Update failed: " + err.message, true); }
      finally { button.disabled = false; }
    }));
    list.querySelectorAll(".alert-quick-form").forEach((form) => {
      const input = form.querySelector(".quick-count"), mode = form.querySelector(".quick-mode");
      mode.addEventListener("change", () => {
        const setCount = mode.value === "set";
        input.min = setCount ? "0" : "1";
        input.value = setCount ? form.dataset.current : "1";
        input.setAttribute("aria-label", setCount ? "Final physical stock count" : `${mode.value === "add" ? "Quantity to add" : "Quantity to remove"}`);
      });
      form.querySelectorAll(".stock-step").forEach((step) => step.addEventListener("click", () => {
        const min = Number(input.min || 0), next = Math.max(min, Number(input.value || 0) + Number(step.dataset.step));
        input.value = String(next);
      }));
    });
  } catch (e) { if (requestId === alertPage.requestId) list.innerHTML = `<p class="hint">Could not load alerts.</p>`; }
}
const alertPage = { offset: 0, limit: 30, requestId: 0 };
$("alerts-search").addEventListener("input", debounce(() => { alertPage.offset = 0; loadAlerts(); }, 220));
$("alerts-prev").addEventListener("click", () => { alertPage.offset = Math.max(0, alertPage.offset - alertPage.limit); loadAlerts(); });
$("alerts-next").addEventListener("click", () => { alertPage.offset += alertPage.limit; loadAlerts(); });

// ================================================================ //
// HISTORY
// ================================================================ //
const history = { q: "", offset: 0, limit: 50 };
$("history-search").addEventListener("input", debounce((e) => { history.q = e.target.value.trim(); history.offset = 0; loadHistory(true); }));
$("hist-prev").addEventListener("click", () => { history.offset = Math.max(0, history.offset - history.limit); loadHistory(true); });
$("hist-next").addEventListener("click", () => { history.offset += history.limit; loadHistory(true); });

async function loadHistory(reset) {
  const body = $("history-body");
  const params = new URLSearchParams({ limit: history.limit, offset: history.offset, paged: "true" });
  if (history.q) params.set("q", history.q);
  try {
    const page = await getJSON(`${API}/transactions?${params}`);
    const rows = page.items;
    const html = rows.map((t) => `
      <tr>
        <td style="white-space:nowrap;">${new Date(t.created_at).toLocaleString()}</td>
        <td class="sku-tag">${esc(t.sku)}</td>
        <td class="name-cell hide-sm" title="${esc(t.product_name)}">${esc(t.product_name)}</td>
        <td><span class="size-chip">${esc(t.size)}</span></td>
        <td class="num" style="color:${t.change_qty < 0 ? "var(--out)" : "var(--ok)"}">${t.change_qty > 0 ? "+" : ""}${t.change_qty}</td>
        <td class="num">${t.balance_after}</td>
        <td class="hide-sm">${esc((t.created_by === "supplier_return" ? "PURCHASE RETURN" : t.transaction_type.replace(/_/g, " ")))}</td>
        <td class="hide-sm hint">${esc(t.reference || "")}</td>
      </tr>`).join("");
    body.innerHTML = html || `<tr><td colspan="8" class="empty">No history yet.</td></tr>`;
    $("hist-page-info").textContent = rows.length ? `${history.offset + 1}–${Math.min(history.offset + rows.length, page.total)} of ${page.total}` : "0 of 0";
    $("hist-prev").disabled = history.offset === 0;
    $("hist-next").disabled = history.offset + rows.length >= page.total;
  } catch (e) { if (reset) body.innerHTML = `<tr><td colspan="8" class="empty">Could not load history.</td></tr>`; }
}

// ================================================================ //
// PRINT LABELS
// ================================================================ //
const labelPage = { q: "", offset: 0, limit: 15 };
$("label-search").addEventListener("input", debounce(async (e) => {
  labelPage.q = e.target.value.trim();
  labelPage.offset = 0;
  loadLabelResults();
}, 250));
$("labels-prev").addEventListener("click", () => { labelPage.offset = Math.max(0, labelPage.offset - labelPage.limit); loadLabelResults(); });
$("labels-next").addEventListener("click", () => { labelPage.offset += labelPage.limit; loadLabelResults(); });
async function loadLabelResults() {
  const q = labelPage.q, box = $("label-results");
  if (q.length < 2) { box.innerHTML = ""; $("labels-page-info").textContent = ""; $("labels-pager").hidden = true; $("labels-prev").disabled = $("labels-next").disabled = true; return; }
  try {
    const page = await getJSON(`${API}/products?q=${encodeURIComponent(q)}&limit=${labelPage.limit}&offset=${labelPage.offset}&paged=true`);
    const products = page.items;
    box.innerHTML = products.length ? products.map((p) => `<button type="button" class="result-row" data-sku="${esc(p.sku)}">${esc(p.sku)} — ${esc(p.name)}</button>`).join("") : `<p class="hint">No design matches "${esc(q)}".</p>`;
    $("labels-page-info").textContent = products.length ? `${labelPage.offset + 1}–${Math.min(labelPage.offset + products.length, page.total)} of ${page.total}` : "";
    $("labels-pager").hidden = page.total <= labelPage.limit;
    $("labels-prev").disabled = labelPage.offset === 0;
    $("labels-next").disabled = labelPage.offset + products.length >= page.total;
    box.querySelectorAll(".result-row").forEach((btn, i) => btn.addEventListener("click", () => selectLabelProduct(products[i])));
  } catch (err) { box.innerHTML = ""; }
}

function selectLabelProduct(product) {
  $("label-results").innerHTML = "";
  $("label-selected").hidden = false;
  $("label-selected-name").textContent = `${product.sku} — ${product.name}`;
  $("label-size-summary").textContent = `${product.variants.length} size${product.variants.length === 1 ? "" : "s"} · Compact QR sticker · opens all sizes`;
  const base = `${API}/products/${encodeURIComponent(product.sku)}`;
  $("product-qr-download").href = `${base}/qr?v=nov25-r14`;
  $("product-qr-download").download = `${product.sku}_qr.png`;
}

// ================================================================ //
// TRASH
// ================================================================ //
const trashPage = { offset: 0, limit: 24 };
$("trash-prev").addEventListener("click", () => { trashPage.offset = Math.max(0, trashPage.offset - trashPage.limit); loadTrash(); });
$("trash-next").addEventListener("click", () => { trashPage.offset += trashPage.limit; loadTrash(); });
async function loadTrash() {
  const grid = $("trash-list"), empty = $("trash-empty");
  try {
    const page = await getJSON(`${API}/trash?limit=${trashPage.limit}&offset=${trashPage.offset}`);
    const items = page.items;
    $("trash-page-info").textContent = page.total ? `${page.offset + 1}–${Math.min(page.offset + items.length, page.total)} of ${page.total} designs` : "";
    $("trash-prev").disabled = page.offset === 0;
    $("trash-next").disabled = page.offset + page.limit >= page.total;
    if (!items.length) { grid.innerHTML = ""; empty.hidden = false; return; }
    empty.hidden = true;
    grid.innerHTML = items.map((t) => `
      <article class="tcard" data-sku="${esc(t.sku)}">
        <div class="tcard-photo-wrap">
          ${t.image_path ? `<img class="trash-photo" src="${esc(t.image_path)}?v=${Date.now()}" alt="${esc(t.name)}">` : `<div class="trash-photo placeholder"><i class="fa-solid fa-image" aria-hidden="true"></i><span>No photo</span></div>`}
        </div>
        <div class="tcard-info">
          <div class="tcard-name" title="${esc(t.name)}">${esc(t.name)}</div>
          <div class="tcard-meta"><span class="sku-tag">${esc(t.sku)}</span></div>
          <div class="tcard-meta"><span class="trash-size-count">${t.variant_count} size${t.variant_count === 1 ? "" : "s"}</span></div>
          <div class="tcard-meta trash-deleted-date"><i class="fa-regular fa-calendar" aria-hidden="true"></i> Deleted ${esc(new Date(t.deleted_at).toLocaleDateString("en-IN"))}</div>
        </div>
        <div class="tcard-actions">
          <button class="btn-secondary trash-restore" type="button"><i class="fa-solid fa-rotate-left" aria-hidden="true"></i><span>Restore</span></button>
          <button class="btn-danger trash-delete" type="button"><i class="fa-solid fa-trash-can" aria-hidden="true"></i><span>Permanent Delete</span></button>
        </div>
      </article>`).join("");
    // One operation per card, including while the confirmation is open.
    // The API retains hidden records for private server-side recovery.
    grid.querySelectorAll('.tcard-actions button').forEach(btn => btn.addEventListener('click', async () => {
      const card = btn.closest('.tcard');
      if (card.dataset.busy === 'true') return;
      const sku = card.dataset.sku;
      const name = card.querySelector('.tcard-name').textContent;
      const removing = btn.classList.contains('trash-delete');
      const actions = [...card.querySelectorAll('.tcard-actions button')];
      card.dataset.busy = 'true';
      actions.forEach(action => { action.disabled = true; });
      try {
        const confirmed = await window.MYRAAUI.confirm(
          removing
            ? `Remove ${name} (${sku}) from your Trash permanently?\nYou will no longer be able to restore this product from your seller panel.`
            : `Restore ${name} (${sku}) to your product catalog?`,
          removing
            ? {title:'Permanently delete product?', confirmText:'Permanent Delete', variant:'danger', layout:'trash'}
            : {title:'Restore product?', confirmText:'Restore Product', layout:'trash'}
        );
        if (!confirmed) return;
        if (removing) {
          await apiDelete(`${API}/trash/${encodeURIComponent(sku)}`);
          showToast(`${sku} removed from seller Trash`, 'success');
        } else {
          await apiPost(`${API}/products/${encodeURIComponent(sku)}/restore`);
          showToast(`${sku} restored successfully`, 'success');
        }
        if (trashPage.offset && items.length === 1) trashPage.offset = Math.max(0, trashPage.offset - trashPage.limit);
        await loadTrash();
        if (!removing) loadSummary();
      } catch (error) {
        showToast(`${removing ? 'Delete' : 'Restore'} failed: ${error.message}`, 'error', 3000);
      } finally {
        delete card.dataset.busy;
        actions.forEach(action => { action.disabled = false; });
      }
    }));

  } catch (e) { grid.innerHTML = `<p class="hint">Could not load Trash.</p>`; }
}


// ---------------- Init ----------------
const initialRoute = routeFromLocation();
writeRoute(initialRoute, true);
switchView(initialRoute.name, { updateUrl: false, sku: initialRoute.sku });
if (initialRoute.name !== "dashboard") loadSummary();

