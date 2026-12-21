const DEFAULT_COLOR = '#4a4a4a';
const FLASH_MS = 3500;          // how long "COMPLETED" stays on screen before the ticket disappears
const LATE_MIN = 10, VERY_LATE_MIN = 20;
let serverOrders = [];          // last list from the server
let flashes = {};               // orderId -> { order, until }  (finished tickets still showing COMPLETED)
let knownIds = new Set();
let firstLoad = true;
let inFlight = 0;
let lastRenderKey = '';
let pollTimer = null;
function escapeHtml(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function textOn(hex) {
const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
if (!m) return '#fff';
const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#111' : '#fff';
}
function fmtTimer(sec) {
sec = Math.max(0, Math.floor(sec));
const m = Math.floor(sec / 60), s = sec % 60;
return m + ':' + String(s).padStart(2, '0');
}
function toast(msg) {
const t = document.getElementById('toast');
t.textContent = msg; t.style.display = 'block';
clearTimeout(toast._t); toast._t = setTimeout(() => t.style.display = 'none', 4000);
}
const API_TIMEOUT_MS = 8000;      // a hung request must not freeze the screen: fetchOrders skips while inFlight > 0 (audit A17)
async function api(url, body) {
const ctrl = new AbortController();
const timer = setTimeout(() => ctrl.abort(), API_TIMEOUT_MS);
try {
const res = await fetch(url, body === undefined ? { signal: ctrl.signal } : { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body), signal: ctrl.signal });
return await res.json();
} catch (e) { return { ok: false, error: 'network_error' };
} finally { clearTimeout(timer); }
}
let audioOn = false;
const dingSound = new Audio('https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3');
window.enableAudio = () => {
audioOn = true;
dingSound.play().then(() => { dingSound.pause(); dingSound.currentTime = 0; }).catch(() => {});
const b = document.getElementById('sound-gate');
b.innerHTML = '<i class="fas fa-check"></i> SOUND ON'; b.classList.add('active');
};
function ding() {
if (!audioOn) return;
dingSound.currentTime = 0; dingSound.play().catch(() => {});
const b = document.getElementById('sound-gate');
b.classList.add('ringing'); setTimeout(() => b.classList.remove('ringing'), 1500);
}
let fsIntentionalExit = false, fsBackTimer = null;
window.goFullscreen = () => {
document.getElementById('fs-back').style.display = 'none';
const el = document.documentElement;
const req = el.requestFullscreen || el.webkitRequestFullscreen;
if (req) { try { const p = req.call(el, { navigationUI: 'hide' }); if (p && p.catch) p.catch(() => {}); } catch (e) {} }
try { if (navigator.keyboard && navigator.keyboard.lock) navigator.keyboard.lock(['Escape']).catch(() => {}); } catch (e) {}
};
window.exitFullscreenNow = () => {
fsIntentionalExit = true;
try { if (navigator.keyboard && navigator.keyboard.unlock) navigator.keyboard.unlock(); } catch (e) {}
const ex = document.exitFullscreen || document.webkitExitFullscreen;
if (ex && (document.fullscreenElement || document.webkitFullscreenElement)) ex.call(document);
};
window.toggleFullscreen = () => {
if (document.fullscreenElement || document.webkitFullscreenElement) exitFullscreenNow(); else goFullscreen();
};
document.addEventListener('keydown', e => { if (e.key === 'Escape') { fsIntentionalExit = true; if (document.fullscreenElement) { try { navigator.keyboard && navigator.keyboard.unlock && navigator.keyboard.unlock(); } catch (x) {} document.exitFullscreen(); } } });
function onFsChange() {
const inFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
document.body.classList.toggle('is-fs', inFs);
const back = document.getElementById('fs-back');
if (inFs) { back.style.display = 'none'; fsIntentionalExit = false; return; }
if (!fsIntentionalExit) {            // dragged / swiped out by accident
back.style.display = 'block';
clearTimeout(fsBackTimer); fsBackTimer = setTimeout(() => back.style.display = 'none', 15000);
}
fsIntentionalExit = false;
}
document.addEventListener('fullscreenchange', onFsChange);
document.addEventListener('webkitfullscreenchange', onFsChange);
function showLogin() {
document.getElementById('login-overlay').style.display = 'flex';
document.getElementById('app').style.display = 'none';
}
window.doLogin = async () => {
const username = document.getElementById('user-input').value.trim();
const pin = document.getElementById('pass-input').value;
const err = document.getElementById('login-error'); err.textContent = '';
const data = await api('api/login.php', { username, pin });
if (data.ok) {
document.getElementById('pass-input').value = '';
document.getElementById('who').textContent = data.name;
document.getElementById('login-overlay').style.display = 'none';
document.getElementById('app').style.display = 'block';
startPolling();
} else {
err.textContent = ({ too_many_attempts: 'Too many wrong attempts. Please wait a few minutes.', invalid_login: 'Incorrect username or PIN',
username_and_pin_required: 'Enter your username and PIN', network_error: 'Connection error' })[data.error] || ('Server problem (' + data.error + ')');
document.getElementById('pass-input').value = '';
}
};
window.doLogout = async () => {
await api('api/logout.php', {});
location.reload();
};
function startPolling() {
if (pollTimer) return;
fetchOrders();
pollTimer = setInterval(fetchOrders, 3000);
setInterval(tick, 1000);
}
async function fetchOrders() {
if (inFlight > 0) return;                   // never overwrite a tap that is still being saved
const data = await api('api/kds_orders.php');
if (!data.ok) {
if (data.error === 'not_authenticated') { clearInterval(pollTimer); pollTimer = null; showLogin(); }
return;
}
const at = Date.now();
serverOrders = data.orders.map(o => ({ ...o, _at: at }));
const ids = new Set(serverOrders.map(o => o.id));
if (!firstLoad) {
let fresh = false;
for (const id of ids) if (!knownIds.has(id) && !flashes[id]) { fresh = true; markNew(id); }
if (fresh) ding();
}
firstLoad = false;
knownIds = ids;
render();
}
const newIds = new Set();
function markNew(id) { newIds.add(id); setTimeout(() => { newIds.delete(id); }, 2600); }
function currentTickets() {
const list = serverOrders.map(o => ({ order: o, flash: false }));
const now = Date.now();
for (const [id, f] of Object.entries(flashes)) {
if (f.until <= now) { delete flashes[id]; continue; }
if (!serverOrders.some(o => String(o.id) === String(id))) list.push({ order: f.order, flash: true });
}
list.sort((a, b) => Number(a.order.id) - Number(b.order.id));
return list;
}
function render() {
const tickets = currentTickets();
const key = JSON.stringify(tickets.map(t => [t.order.id, t.flash, t.order.items.map(i => [i.id, i.kds_status, i.quantity, i.kds_color])]));
const openCount = tickets.filter(t => !t.flash).length;
document.getElementById('countPill').textContent = openCount + ' open';
if (key === lastRenderKey) return;          // nothing changed - don't touch the DOM (keeps taps smooth)
lastRenderKey = key;
const grid = document.getElementById('grid');
if (!tickets.length) { grid.innerHTML = '<div class="empty">NO OPEN ORDERS</div>'; return; }
grid.innerHTML = tickets.map(({ order: o, flash }) => {
const dishes = o.items.map(i => {
const ready = i.kds_status === 'ready' || flash;
const color = i.kds_color || DEFAULT_COLOR;
const fg = textOn(color);
return `<div class="dish ${ready ? 'ready' : ''}" style="background:${escapeHtml(color)}; color:${fg};">
<div class="dish-top">
<div class="dish-qty">${Number(i.quantity)}x</div>
<div>
<div class="dish-name">${escapeHtml(i.item_name)}</div>
${ready ? '' : `<div class="dish-wait" data-wait-item="${i.id}" data-wait-base="${Number(i.wait_seconds || 0)}" data-wait-at="${o._at || Date.now()}">Waiting ${fmtTimer(i.wait_seconds || 0)}</div>`}
</div>
</div>
<button class="ready-btn" ${flash ? 'disabled' : ''} onclick="toggleReady(${i.id}, ${ready ? 'false' : 'true'}, ${o.id}, this)">
${ready ? '<i class="fas fa-check"></i> READY - tap to undo' : 'READY'}
</button>
</div>`;
}).join('');
return `<div class="ticket ${newIds.has(o.id) ? 'is-new' : ''}" data-oid="${o.id}" data-age="${Number(o.age_seconds || 0)}" data-at="${o._at || Date.now()}">
<div class="ticket-head">
<span class="ticket-table">TABLE ${escapeHtml(o.table_no)}</span>
<span class="ticket-timer" data-timer>${fmtTimer(o.age_seconds || 0)}</span>
</div>
<div class="ticket-meta">sent ${new Date(String(o.created_at).replace(' ', 'T')).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}${o.waiter_name ? ' &middot; ' + escapeHtml(o.waiter_name) : ''}</div>
${dishes}
${flash ? '<div class="done-overlay"><i class="fas fa-circle-check"></i>COMPLETED<small>Cashier has been notified</small></div>' : ''}
</div>`;
}).join('');
tick();
}
function tick() {
const now = Date.now();
document.querySelectorAll('.ticket').forEach(t => {
const age = Number(t.dataset.age) + (now - Number(t.dataset.at)) / 1000;
const el = t.querySelector('[data-timer]'); if (el) el.textContent = fmtTimer(age);
t.classList.toggle('late', age >= LATE_MIN * 60 && age < VERY_LATE_MIN * 60);
t.classList.toggle('very-late', age >= VERY_LATE_MIN * 60);
});
document.querySelectorAll('[data-wait-item]').forEach(w => {
w.textContent = 'Waiting ' + fmtTimer(Number(w.dataset.waitBase) + (now - Number(w.dataset.waitAt)) / 1000);
});
let expired = false;
for (const [id, f] of Object.entries(flashes)) if (f.until <= now) { delete flashes[id]; expired = true; }
if (expired) { lastRenderKey = ''; render(); }
}
window.toggleReady = async (itemId, makeReady, orderId, btn) => {
if (btn) btn.disabled = true;
inFlight++;
const data = await api('api/kds_ready.php', { order_item_id: itemId, ready: makeReady });
inFlight--;
if (!data.ok) {
if (data.error === 'not_authenticated') { showLogin(); return; }
toast(({ order_not_editable: 'That order was already closed by the cashier.', not_a_kitchen_item: 'That item does not go to the kitchen.', not_allowed: 'This account cannot mark items ready.', too_many_attempts: 'Too many requests. Wait a moment and tap again.' })[data.error] || 'Could not save - check the connection and tap again.');
lastRenderKey = ''; fetchOrders();
return;
}
if (data.order_done) {
const o = serverOrders.find(x => Number(x.id) === Number(orderId));
if (o) {
const copy = JSON.parse(JSON.stringify(o));
copy.items.forEach(i => { i.kds_status = 'ready'; });
flashes[orderId] = { order: copy, until: Date.now() + FLASH_MS };
}
}
lastRenderKey = '';
await fetchOrders();
if (data.order_done) setTimeout(() => { lastRenderKey = ''; render(); }, FLASH_MS + 100);
};
let recentTimer = null;
window.openRecent = () => {
document.body.classList.add('recent-open');
loadRecent();
clearInterval(recentTimer); recentTimer = setInterval(loadRecent, 5000);
};
window.closeRecent = () => {
document.body.classList.remove('recent-open');
clearInterval(recentTimer); recentTimer = null;
};
function fmtAgo(sec) {
sec = Math.max(0, Math.floor(sec));
if (sec < 60) return 'just now';
if (sec < 3600) return Math.floor(sec / 60) + ' min ago';
return Math.floor(sec / 3600) + ' h ' + Math.floor((sec % 3600) / 60) + ' min ago';
}
async function loadRecent() {
const data = await api('api/kds_recent.php');
const box = document.getElementById('recent-list');
if (!data.ok) {
if (data.error === 'not_authenticated') { closeRecent(); showLogin(); }
return;
}
if (!data.orders.length) { box.innerHTML = '<div class="r-empty">NOTHING SERVED YET</div>'; return; }
box.innerHTML = data.orders.map(o => {
const t = o.ready_at ? new Date(String(o.ready_at).replace(' ', 'T')).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
const items = o.items.map(i => `<div class="r-item"><b>${Number(i.quantity)}x</b>${escapeHtml(i.item_name)}</div>`).join('');
return `<div class="r-card">
<div class="r-head"><span class="r-table">TABLE ${escapeHtml(o.table_no)}</span><span class="r-ago">${fmtAgo(o.ago_seconds)}${t ? ' &middot; ' + t : ''}</span></div>
<div class="r-meta">${o.waiter_name ? escapeHtml(o.waiter_name) : ''}</div>
${items}
${o.can_undo
? `<button class="r-undo" onclick="recallOrder(${o.id}, this)"><i class="fas fa-rotate-left"></i> BRING BACK TO SCREEN</button>`
: '<div class="r-closed"><i class="fas fa-check"></i> PAID &amp; CLOSED BY CASHIER</div>'}
</div>`;
}).join('');
window._recent = data.orders;
}
window.recallOrder = async (orderId, btn) => {
const o = (window._recent || []).find(x => Number(x.id) === Number(orderId));
if (!o || !confirm('Bring TABLE ' + o.table_no + ' back to the kitchen screen?')) return;
if (btn) btn.disabled = true;
inFlight++;
// One request puts the whole order back, all or nothing (A16).
const r = await api('api/kds_ready.php', { order_id: orderId, ready: false });
const failed = !r.ok;
inFlight--;
if (failed) toast('Could not bring the whole order back - check and try again.');
closeRecent();
lastRenderKey = ''; fetchOrders();
};
(async function boot() {
const data = await api('api/whoami.php');
if (data.ok && data.role !== 'waitress') {
document.getElementById('login-overlay').style.display = 'none';
document.getElementById('app').style.display = 'block';
document.getElementById('who').textContent = data.name;
startPolling();
} else {
showLogin();
}
})();