let staffLoggedIn = false;
let userRole = 'cashier';
let staffName = '';
const receiptsByMethod = {};   // method -> { id, previewUrl } for the receipt photos uploaded in the open payment popup
const rcUploading = {};        // method -> true while its photo is being sent
let isSuperAdmin = false;
let pollingStarted = false;
let publicTick = false;
let cachedMenu = [];
let cachedOrders = [];
let manualCart = [];
let waiters = [];
let manualWaiterId = 0;
let cachedCompleted = [];
let knownCompletedIds = null;
let addItemCart = [];
let addItemModalOrderId = null;
let paymentModalOrder = null;
let selectedPayments = [];
let knownPendingIds = new Set();
let firstOrderPoll = true;
let knownKitchenDone = new Set();
let kitchenPollSeen = false;
let knownReceiptSent = null;     // Map: order id -> receipt_sent_at (null until the first poll)
let receiptPopupQueue = [];      // orders whose receipt the waitress just sent, waiting to pop up on the cashier's screen
const WAITER_NAMES_KEY = 'originWaiterNames';
const WAITER_LAST_KEY = 'originLastWaiter';
function getWaiterNames() {
try { return JSON.parse(localStorage.getItem(WAITER_NAMES_KEY)) || []; }
catch (e) { return []; }
}
function getLastWaiter() {
try { return localStorage.getItem(WAITER_LAST_KEY) || ''; }
catch (e) { return ''; }
}
function rememberWaiter(name) {
name = (name || '').trim();
if (!name) return;
try {
let names = getWaiterNames().filter(n => n.toLowerCase() !== name.toLowerCase());
names.unshift(name);
names = names.slice(0, 8);
localStorage.setItem(WAITER_NAMES_KEY, JSON.stringify(names));
localStorage.setItem(WAITER_LAST_KEY, name);
} catch (e) { /* localStorage unavailable - chips just won't persist */ }
}
function forgetWaiter(name) {
try {
const names = getWaiterNames().filter(n => n.toLowerCase() !== name.toLowerCase());
localStorage.setItem(WAITER_NAMES_KEY, JSON.stringify(names));
} catch (e) {}
renderWaiterChips();
}
window.renderWaiterChips = () => {
const box = document.getElementById('waiterChips');
if (!box) return;
const current = document.getElementById('tipWaiterInput').value.trim().toLowerCase();
const names = getWaiterNames();
if (!names.length) { box.innerHTML = ''; return; }
box.innerHTML = names.map(n => {
const isActive = n.toLowerCase() === current;
return `<span class="waiter-chip${isActive ? ' active' : ''}" data-waiter-pick="${escapeAttr(n)}">`
+ `<i class="fas fa-user"></i>${escapeHtml(n)} `
+ `<i class="fas fa-times" style="opacity:.5;" title="Remove" data-waiter-forget="${escapeAttr(n)}"></i></span>`;
}).join('');
};
// Names go in data-* attributes and are read back here. Putting a name inside an inline onclick string broke on
// an apostrophe: the HTML parser turns &#39; back into ' before the JavaScript is read (audit A14).
document.addEventListener('click', e => {
const el = e.target instanceof Element ? e.target.closest('[data-menu-add], [data-cart-act], [data-waiter-forget], [data-waiter-pick]') : null;
if (!el) return;
const call = (fnName, ...args) => { if (typeof window[fnName] === 'function') window[fnName](...args); };
if (el.dataset.menuAdd) {
const item = cachedMenu.find(m => String(m.id) === el.dataset.menuId);
if (item) call(el.dataset.menuAdd, item.id, item.name, item.price);
} else if (el.dataset.cartAct) {
call(el.dataset.cartAct, el.dataset.cartKey);
} else if (el.dataset.waiterForget !== undefined) {
forgetWaiter(el.dataset.waiterForget);
} else if (el.dataset.waiterPick !== undefined) {
selectWaiterChip(el.dataset.waiterPick);
}
});
window.selectWaiterChip = (name) => {
document.getElementById('tipWaiterInput').value = name;
renderWaiterChips();
};
document.getElementById('report-date-start').valueAsDate = new Date();
document.getElementById('report-date-end').valueAsDate = new Date();
const USER_FRIENDLY_ERRORS = {
not_authenticated: 'Your session expired - please log in again.',
admin_required: 'Only the Super Admin can do that.',
admin_pin_required: 'A Super Admin PIN is needed to reject this order.',
wrong_admin_pin: 'Wrong Super Admin PIN.',
too_many_attempts: 'Too many wrong attempts. Please wait a few minutes.',
order_not_found_or_completed: 'That order was already completed or removed.',
order_not_editable: 'That order can no longer be edited (already completed or removed).',
empty_cart: 'Add at least one item first.',
not_allowed: 'You are not allowed to do that.',
waitress_cannot_order: 'Placing orders is switched off for waitresses right now - ask the cashier to enter the order.',
waiter_required: 'Choose the waitress who took this order.',
table_in_use: 'This table still has an open order. It can only be used again after that table pays and the payment is confirmed.',
waiter_invalid: 'That waitress is not available. Pick another one.',
receipt_required: 'A photo of the receipt is required for CBE, Telebirr and Hiyaw payments.',
waitress_cannot_complete: 'Waitresses send the receipt photo to the cashier - the cashier completes the order.',
receipt_photo_missing: 'Take the photo of the receipt first, then send it to the cashier.',
receipt_not_needed: 'This order does not need a payment receipt - the cashier completes it.',
list_too_long: 'That list is too long.',
upload_failed: 'The photo could not be uploaded. Please try again.',
image_required: 'No photo was received. Please try again.',
image_too_large: 'That photo is too large. Try again.',
bad_image_type: 'The photo must be a JPG, PNG or WEBP image.',
upload_dir_unwritable: 'The server cannot save photos right now. Please tell the admin.',
tip_waiter_required: 'You entered a tip - please write the waiter\'s name who received it.',
db_connection_failed: 'Could not reach the database. Please tell the admin and try again.',
invalid_request: 'Something in that request was not right. Refresh the page and try again.',
invalid_item: 'One of those items is no longer on the menu or is out of stock. Refresh the page and try again.',
table_required: 'Write the table number or name first.',
invalid_quantity: 'The quantity must be a whole number from 1 to 99, and lower than before when reducing.',
invalid_payment_method: 'Choose one or two of the payment methods shown.',
invalid_amount: 'The amounts and the tip must be numbers of 0 or more.',
payment_mismatch: 'The two payment amounts must add up to the total to collect.',
not_a_kitchen_item: 'That item does not go to the kitchen.',
not_found: 'That item could not be found. It may have been removed - refresh the page.',
bad_color: 'Pick a colour from the list.',
missing_fields: 'Please fill in the name and a price (0 is allowed for a free item).',
bad_dates: 'Choose a valid start and end date.',
range_too_long: 'Choose a date range of at most 366 days.',
bad_origin: 'This request came from an unexpected page. Open the cashier page again and retry.',
snapshot_failed: 'The backup could not be saved, so nothing was changed. Please tell the admin.',
reset_not_configured: 'No master reset PIN is set up on the server yet. Nothing was changed.',
method_not_allowed: 'That action is not available. Refresh the page and try again.',
server_error: 'Something went wrong on the server. Please try again.'
};
function friendlyError(data, res) {
if (data && data.error === 'table_in_use') {
return 'Table ' + (data.table_no || '') + ' still has an open order' + (data.waiter_name ? ' (waitress: ' + data.waiter_name + ')' : '') +
'. Add the new items to that order with its "Add Item" button, or finish its payment first.';
}
if (data && data.error && USER_FRIENDLY_ERRORS[data.error]) return USER_FRIENDLY_ERRORS[data.error];
if (data && data.error) return data.error;
if (res && !res.ok) return 'Server error (status ' + res.status + ').';
return 'Something went wrong. Please try again.';
}
async function apiPost(url, body) {
let res;
try {
res = await fetch(url, { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body ?? {}) });
} catch (e) {
alert('Network error - could not reach the server. Check your connection and try again.');
return { ok: false, error: 'network_error' };
}
let data;
try {
data = await res.json();
} catch (e) {
alert('Server error (status ' + res.status + '). Please tell the admin and try again.');
return { ok: false, error: 'bad_response' };
}
if (data && data.ok === false) {
if (data.error === 'not_authenticated') {
alert(friendlyError(data, res));
location.reload();
}
}
return data ?? { ok: false, error: 'bad_response' };
}
async function apiGet(url) {
try {
const res = await fetch(url);
return await res.json();
} catch (e) {
console.error('Polling request failed:', url, e);
return { ok: false, error: 'network_error' };
}
}
window.checkLogin = async () => {
const username = document.getElementById('user-input').value.trim();
const pin = document.getElementById('pass-input').value;
const errBox = document.getElementById('login-error');
errBox.textContent = '';
try {
const res = await fetch('api/login.php', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ username, pin }) });
const data = await res.json();
if (data.ok) {
enterApp(data);
} else {
errBox.textContent = ({ too_many_attempts: 'Too many wrong attempts. Please wait a few minutes.',
username_and_pin_required: 'Enter your username and PIN',
invalid_login: 'Incorrect username or PIN' }[data.error]) || ('Server problem (' + (data.error || res.status) + ') - the database may need updating');
document.getElementById('pass-input').value = '';
}
} catch (e) { errBox.textContent = 'Connection error'; }
};
// Signed-in setup, shared by the login form and by resuming a session that already exists.
function enterApp(data) {
staffLoggedIn = true;
isSuperAdmin = data.role === 'admin';
userRole = data.role;
staffName = data.name;
document.body.classList.toggle('role-waitress', data.role === 'waitress');
document.body.classList.toggle('role-cashier', !isSuperAdmin);
document.body.classList.toggle('role-admin', isSuperAdmin);
document.getElementById('login-overlay').style.display = 'none';
document.getElementById('pass-input').value = '';
document.getElementById('main-app').style.display = 'flex';
document.getElementById('staff-name-tag').textContent = data.name + ' (' + (isSuperAdmin ? 'SUPER ADMIN' : (userRole === 'waitress' ? 'WAITRESS - MY ORDERS' : 'CASHIER')) + ')';
if (!pollingStarted) { pollingStarted = true; startPolling(); } else { fetchMenu(); fetchOrders(); fetchRequests(); fetchWaiters(); fetchCompleted(); }
}
// A session started on /login or another screen opens this page without a second sign-in.
(async function resumeSession() {
const data = await apiGet('api/whoami.php');
if (!data.ok) return;
if (data.role === 'kitchen') { location.replace('kds.html'); return; }
enterApp(data);
})();
window.doLogout = async () => {
try { await fetch('api/logout.php', { method: 'POST' }); } catch (e) { /* reloading anyway */ }
location.reload();
};
let audioEnabled = false;
const alertSound = new Audio('https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3');
window.enableAudio = function() {
audioEnabled = true;
alertSound.play().then(() => { alertSound.pause(); alertSound.currentTime = 0; });
const btn = document.getElementById('sound-gate');
btn.innerHTML = '<i class="fas fa-check"></i> NOTIFICATIONS ACTIVE';
btn.classList.add('active');
};
function triggerAlert() {
if (audioEnabled) {
alertSound.currentTime = 0; alertSound.play().catch(()=>{});
const btn = document.getElementById('sound-gate');
btn.classList.add('ringing');
setTimeout(() => btn.classList.remove('ringing'), 1500);
}
}
function startPolling() {
fetchMenu(); fetchOrders(); fetchRequests(); fetchWaiters(); fetchCompleted();
setInterval(fetchMenu, 6000);
setInterval(fetchOrders, 4000);
setInterval(fetchCompleted, 5000);
setInterval(fetchWaiters, 30000);
setInterval(fetchRequests, 5000);
}
async function fetchMenu() {
const data = await apiGet('api/get_menu.php');
if (!data.ok) return;
cachedMenu = data.items;
renderMenuManagerList();
renderManualBuilder();
renderAddItemBuilder();
}
let waitressManualOn = false;
function setWaitressManual(on) {
waitressManualOn = on;
document.body.classList.toggle('waitress-manual-on', on);
const b = document.getElementById('waitressManualBtn');
if (b) b.classList.toggle('on', on);
const l = document.getElementById('waitressManualLabel');
if (l) l.textContent = on ? 'WAITRESS ORDERS: ON' : 'WAITRESS ORDERS: OFF';
}
window.toggleWaitressManual = async () => {
const data = await apiPost('api/waitress_manual_toggle.php', { enabled: !waitressManualOn });
if (data.ok) setWaitressManual(!!data.enabled);
else if (data.error !== 'not_authenticated') alert('Could not change the setting: ' + friendlyError(data));
};
async function fetchOrders() {
const data = await apiGet('api/get_orders.php');
if (!data.ok) return;
const fetchedAt = Date.now();
cachedOrders = data.orders.map(o => ({ ...o, _fetchedAt: fetchedAt }));
setWaitressManual(!!data.waitress_manual);
const currentIds = new Set(cachedOrders.map(o => o.id));
if (!firstOrderPoll) {
for (const id of currentIds) { if (!knownPendingIds.has(id)) { triggerAlert(); break; } }
}
firstOrderPoll = false;
knownPendingIds = currentIds;
const doneNow = new Set(cachedOrders.filter(o => kitchenState(o).done).map(o => o.id));
if (kitchenPollSeen) {
for (const id of doneNow) { if (!knownKitchenDone.has(id)) { triggerAlert(); break; } }
}
kitchenPollSeen = true;
knownKitchenDone = doneNow;
detectReceiptsSent();
renderOrders();
processReceiptQueue();
}
function detectReceiptsSent() {
if (userRole === 'waitress') return;
const now = new Map(cachedOrders.filter(o => o.receipt_sent_at).map(o => [Number(o.id), String(o.receipt_sent_at)]));
if (knownReceiptSent !== null) {
let fresh = false;
for (const [id, at] of now) {
if (knownReceiptSent.get(id) !== at) { if (!receiptPopupQueue.includes(id)) receiptPopupQueue.push(id); fresh = true; }
}
if (fresh) triggerAlert();
}
knownReceiptSent = now;
}
function processReceiptQueue() {
if (!staffLoggedIn || userRole === 'waitress' || !receiptPopupQueue.length) return;
if (document.querySelector('.modal-overlay.active')) return;   // never interrupt something the cashier is doing
while (receiptPopupQueue.length) {
const id = receiptPopupQueue.shift();
const o = cachedOrders.find(x => Number(x.id) === Number(id));
if (o && o.receipts && o.receipts.length) { openPaymentModal(id); return; }
}
}
function showToast(msg) {
const t = document.getElementById('toast');
t.textContent = msg; t.style.display = 'block';
clearTimeout(showToast._t);
showToast._t = setTimeout(() => { t.style.display = 'none'; }, 3500);
}
window.editNoReceiptNames = async () => {
const cur = await apiGet('api/no_receipt_names.php');
if (!cur.ok) { if (cur.error !== 'not_authenticated') alert(friendlyError(cur)); return; }
const v = prompt('Orders whose table name is one of these never ask for a payment receipt (delivery companies like Beu, Lomi).\nWrite the names separated by commas:', cur.names || '');
if (v === null) return;
const data = await apiPost('api/no_receipt_names.php', { names: v });
if (data.ok) { showToast('Saved: ' + (data.names || '(empty list - every order needs a receipt)')); fetchOrders(); }
else if (data.error !== 'not_authenticated') alert('Could not save: ' + friendlyError(data));
};
async function fetchWaiters() {
if (!staffLoggedIn || userRole === 'waitress') return;
const data = await apiGet('api/get_waiters.php');
if (!data.ok) return;
waiters = data.waiters || [];
if (manualWaiterId && !waiters.some(w => w.id == manualWaiterId)) manualWaiterId = 0;
renderManualWaiters();
}
async function fetchCompleted() {
if (!staffLoggedIn) return;
const data = await apiGet('api/get_completed.php');
if (!data.ok) return;
cachedCompleted = data.orders || [];
const ids = new Set(cachedCompleted.map(o => o.id));
if (knownCompletedIds !== null && userRole !== 'waitress') {
for (const o of cachedCompleted) {
if (!knownCompletedIds.has(o.id) && o.waiter_name) { triggerAlert(); break; }
}
}
knownCompletedIds = ids;
}
function renderManualWaiters() {
const box = document.getElementById('manualWaiterChips');
const pick = document.getElementById('manualWaiterPick');
if (!box) return;
pick.style.display = userRole === 'waitress' ? 'none' : '';
if (userRole === 'waitress') { pick.classList.remove('needs-attention'); return; }
if (!waiters.length) {
pick.classList.remove('needs-attention');
box.innerHTML = '<span style="color:#777; font-size:0.78rem;">No waitress accounts yet - add them in Staff &amp; Access (role: Waitress). The order will have no waitress.</span>';
return;
}
pick.classList.toggle('needs-attention', !manualWaiterId);
box.innerHTML = waiters.map(w => `<span class="waiter-chip${w.id == manualWaiterId ? ' active' : ''}" onclick="selectManualWaiter(${w.id})"><i class="fas fa-user"></i>${escapeHtml(w.name)}</span>`).join('');
}
window.selectManualWaiter = (id) => { manualWaiterId = id; renderManualWaiters(); };
async function fetchRequests() {
const data = await apiGet('api/get_requests.php');
if (!data.ok) return;
document.getElementById('request-area').innerHTML = data.requests.map(r => `
<div class="request-pill ${r.type === 'The Bill' ? 'bill' : ''}">
${r.type.toUpperCase()} - TABLE ${escapeHtml(r.table_no)}
<span class="clear-req" onclick="clearRequest(${r.id})"><i class="fas fa-check"></i></span>
</div>`).join('');
}
window.clearRequest = async (id) => {
await apiPost('api/clear_request.php', { id });
fetchRequests();
};
function renderMenuManagerList() {
const sorted = [...cachedMenu].sort((a, b) => b.id - a.id);
document.getElementById('currentMenuItems').innerHTML = sorted.map(item => `
<div class="menu-list-item">
<div class="mi-row">
${item.image
? `<img class="mi-thumb" src="${escapeAttr(item.image)}" alt="">`
: `<div class="mi-thumb none"><i class="fas fa-image"></i></div>`}
<div class="mi-body">
<div style="display:flex; justify-content:space-between; gap:8px;">
<span style="font-weight:bold; color:var(--brand-tan);">${escapeHtml(item.name)}</span>
<span style="flex:none; display:flex; gap:12px;">
<i class="fas fa-pen" style="color:var(--brand-tan); cursor:pointer;" title="Edit" onclick="editMenuItem(${item.id})"></i>
<i class="fas fa-trash" style="color:var(--danger); cursor:pointer;" title="Delete" onclick="deleteMenuItem(${item.id})"></i>
</span>
</div>
<div style="font-size:0.7rem; color:#888;">${escapeHtml(item.category)} | ${Number(item.price)} Br ${item.image ? '' : '<span class="mi-nophoto">&nbsp;NO PHOTO - tap edit to add</span>'}</div>
<div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:5px;">
<div class="stock-toggle ${item.in_stock == 0 ? 'out' : ''}" onclick="toggleStock(${item.id})">
${item.in_stock == 0 ? 'OUT OF STOCK' : 'IN STOCK'}
</div>
<div class="stock-toggle ${item.show_public == 0 ? 'manual-only' : 'pub'}" onclick="togglePublic(${item.id})" title="Click to change where this item is visible">
${item.show_public == 0 ? 'MANUAL ORDER ONLY' : '<i class=\"fas fa-check\"></i> ON PUBLIC MENU'}
</div>
</div>
<div class="kds-row">
${/drink|beverage/i.test(item.category || '') ? `<div class="stock-toggle" style="cursor:default; opacity:.7;" title="Drinks are never sent to the kitchen screen">NOT SENT TO KITCHEN (DRINK)</div>` : `<div class="stock-toggle ${item.kds_enabled == 0 ? '' : 'kds-on'}" onclick="toggleKds(${item.id}, ${item.kds_enabled == 0 ? 1 : 0})" title="Send this item to the kitchen screen?">
${item.kds_enabled == 0 ? 'NOT SENT TO KITCHEN' : '<i class=\"fas fa-fire-burner\"></i> SENT TO KITCHEN'}
</div>`}
${(item.kds_enabled == 0 || /drink|beverage/i.test(item.category || '')) ? '' : `<label style="display:flex; align-items:center; gap:6px;">Kitchen colour
<input type="color" class="kds-swatch" value="${escapeAttr(item.kds_color || '#4a4a4a')}" onchange="setKdsColor(${item.id}, this.value)">
</label>`}
</div>
</div>
</div>
</div>`).join('');
}
let editingMenuId = null;
let editingHadImage = false;
function setMenuPreview(src) {
const img = document.getElementById('menuImgPreview');
const ph = document.getElementById('menuImgPreviewPh');
if (src) { img.src = src; img.style.display = ''; ph.style.display = 'none'; }
else { img.removeAttribute('src'); img.style.display = 'none'; ph.style.display = 'flex'; }
}
window.onMenuImagePicked = (input) => {
const f = input.files && input.files[0];
if (!f) return;
document.getElementById('menuImageLabel').textContent = f.name;
setMenuPreview(URL.createObjectURL(f));
};
function resetMenuForm() {
editingMenuId = null; editingHadImage = false;
['menuName','menuPrice','menuCategory','menuDesc'].forEach(id => document.getElementById(id).value = '');
document.getElementById('menuImage').value = '';
document.getElementById('menuImageLabel').textContent = 'Choose item photo (optional)';
setMenuPreview(null);
publicTick = false; document.getElementById('menuPublicTick').classList.remove('on');
document.getElementById('menuEditBanner').classList.remove('on');
document.getElementById('menuSaveBtn').textContent = 'ADD TO DIGITAL MENU';
}
window.cancelMenuEdit = () => resetMenuForm();
window.editMenuItem = (id) => {
const item = cachedMenu.find(i => i.id == id);
if (!item) return;
resetMenuForm();
editingMenuId = item.id;
editingHadImage = !!item.image;
document.getElementById('menuName').value = item.name;
document.getElementById('menuPrice').value = Number(item.price);
document.getElementById('menuCategory').value = item.category;
document.getElementById('menuDesc').value = item.description || '';
publicTick = item.show_public == 1;
document.getElementById('menuPublicTick').classList.toggle('on', publicTick);
setMenuPreview(item.image || null);
document.getElementById('menuImageLabel').textContent = item.image ? 'Change photo (optional)' : 'Choose item photo (optional)';
document.getElementById('menuEditName').textContent = item.name;
document.getElementById('menuEditBanner').classList.add('on');
document.getElementById('menuSaveBtn').textContent = 'SAVE CHANGES';
document.querySelector('#menuManagerModal .modal-box').scrollIntoView({ behavior: 'smooth', block: 'start' });
document.getElementById('menuManagerModal').scrollTop = 0;
};
window.addNewMenuItem = async () => {
const name = document.getElementById('menuName').value.trim();
const price = document.getElementById('menuPrice').value;
const category = document.getElementById('menuCategory').value.trim();
const description = document.getElementById('menuDesc').value.trim();
const file = document.getElementById('menuImage').files[0];
if (!name || !category || price === '' || isNaN(Number(price))) return alert('Required fields missing');
if (Number(price) < 0) return alert('Price cannot be negative (use 0 for a free item).');
const fd = new FormData();
if (editingMenuId) fd.append('id', editingMenuId);
fd.append('name', name); fd.append('price', price); fd.append('category', category);
fd.append('description', description); fd.append('show_public', publicTick ? '1' : '0');
if (file) fd.append('image', file);
const btn = document.getElementById('menuSaveBtn');
btn.disabled = true;
let data;
try {
const res = await fetch('api/save_menu_item.php', { method: 'POST', body: fd });
data = await res.json();
} catch (e) {
data = { ok: false, error: 'network_error' };
}
btn.disabled = false;
if (data.ok) {
resetMenuForm();
fetchMenu();
} else if (data.error === 'not_authenticated') {
alert('Session expired. Please log in again.'); location.reload();
} else {
const msgs = {
image_required: 'Please choose a photo for this item.',
image_too_large: 'That photo is too large (max 8 MB).',
bad_image_type: 'Photo must be a JPG, PNG, WEBP or GIF image.',
upload_dir_unwritable: 'The server cannot save photos right now. Please tell the admin.',
upload_failed: 'Photo upload failed. Try again.',
missing_fields: 'Please fill in the name and a price (0 is allowed for a free item).',
network_error: 'Network error - could not reach the server.'
};
alert('Could not save item: ' + (msgs[data.error] || friendlyError(data)));
}
};
window.togglePublicTick = () => {
publicTick = !publicTick;
document.getElementById('menuPublicTick').classList.toggle('on', publicTick);
};
window.togglePublic = async (id) => {
await apiPost('api/toggle_public.php', { id });
fetchMenu();
};
window.setKdsColor = async (id, color) => {
const data = await apiPost('api/kds_menu_settings.php', { id, color });
if (data.ok) { const m = cachedMenu.find(i => i.id == id); if (m) m.kds_color = color; }
fetchMenu();
};
window.toggleKds = async (id, enabled) => {
await apiPost('api/kds_menu_settings.php', { id, enabled: !!enabled });
fetchMenu();
};
window.toggleStock = async (id) => {
await apiPost('api/toggle_stock.php', { id });
fetchMenu();
};
window.deleteMenuItem = async (id) => {
if (!confirm('Delete this item permanently from the menu?')) return;
await apiPost('api/delete_menu_item.php', { id });
if (editingMenuId == id) resetMenuForm();
fetchMenu();
};
function cartAddMenuItem(cartArr, id, name, price) {
const key = 'menu:' + id;
const existing = cartArr.find(c => c.key === key);
if (existing) existing.quantity += 1;
else cartArr.push({ key, menu_item_id: id, name, price, quantity: 1 });
}
function cartAddCustomItem(cartArr, name, price, qty) {
const key = 'custom:' + name.trim().toLowerCase();
const existing = cartArr.find(c => c.key === key);
if (existing) existing.quantity += qty;
else cartArr.push({ key, menu_item_id: null, name: name.trim(), price, quantity: qty });
}
function cartDecrement(cartArr, key) {
const idx = cartArr.findIndex(c => c.key === key);
if (idx === -1) return;
cartArr[idx].quantity -= 1;
if (cartArr[idx].quantity <= 0) cartArr.splice(idx, 1);
}
function cartRemoveLine(cartArr, key) {
const idx = cartArr.findIndex(c => c.key === key);
if (idx !== -1) cartArr.splice(idx, 1);
}
const CATEGORY_ORDER = ['Chaofan', 'Hotdog & Steak', 'Drinks', 'Extras'];
function sortCategories(cats) {
return cats.sort((a, b) => {
const ra = CATEGORY_ORDER.indexOf(a), rb = CATEGORY_ORDER.indexOf(b);
const ra2 = ra === -1 ? 999 : ra, rb2 = rb === -1 ? 999 : rb;
return ra2 !== rb2 ? ra2 - rb2 : a.localeCompare(b);
});
}
function renderMenuBrowserHtml(cartArr, addFnName) {
const grouped = {};
cachedMenu.filter(i => i.in_stock == 1).forEach(i => {
(grouped[i.category] = grouped[i.category] || []).push(i);
});
const cats = sortCategories(Object.keys(grouped));
if (!cats.length) return '<div class="cart-empty">No menu items available.</div>';
return cats.map(cat => {
const boxes = grouped[cat].map(i => {
const key = 'menu:' + i.id;
const inCart = cartArr.find(c => c.key === key);
const indicator = inCart
? `<span class="mb-qty-badge">${inCart.quantity}x added</span>`
: `<span class="mb-add-indicator"><i class="fas fa-plus"></i> add</span>`;
return `<button type="button" class="mb-item ${inCart ? 'in-cart' : ''}" data-menu-add="${escapeAttr(addFnName)}" data-menu-id="${i.id}">
<span class="mb-item-name">${escapeHtml(i.name)}</span>
<span class="mb-item-price">${Number(i.price)} Br</span>
${indicator}
</button>`;
}).join('');
return `<div class="mb-category"><div class="mb-cat">${escapeHtml(cat.toUpperCase())}</div><div class="mb-grid">${boxes}</div></div>`;
}).join('');
}
function renderCartLinesHtml(cartArr, decFnName, removeFnName) {
if (!cartArr.length) return '<div class="cart-empty">No items added yet.</div>';
return cartArr.map(c => `
<div class="cart-line">
<span>${c.quantity}x ${escapeHtml(c.name)}</span>
<div class="cart-line-controls">
<span>${c.price * c.quantity} Br</span>
<button type="button" data-cart-act="${escapeAttr(decFnName)}" data-cart-key="${escapeAttr(c.key)}"><i class="fas fa-minus"></i></button>
<i class="fas fa-times" style="color:var(--danger); cursor:pointer;" data-cart-act="${escapeAttr(removeFnName)}" data-cart-key="${escapeAttr(c.key)}"></i>
</div>
</div>`).join('');
}
window.openManualOrderModal = () => {
if (userRole === 'waitress' && !waitressManualOn) return;
renderManualBuilder();
fetchWaiters();
renderManualWaiters();
document.getElementById('manualOrderModal').classList.add('active');
const t = document.getElementById('manualTable');
markTableFilled();
setTimeout(() => { t.focus(); t.select(); }, 60);
};
window.markTableFilled = () => {
const t = document.getElementById('manualTable');
const empty = t.value.trim() === '';
t.classList.toggle('needs-attention', empty);
document.getElementById('manualTableHint').style.display = empty ? '' : 'none';
};
function renderManualBuilder() {
document.getElementById('manualMenuBrowser').innerHTML = renderMenuBrowserHtml(manualCart, 'manualAddMenuItem');
document.getElementById('manualCartList').innerHTML = renderCartLinesHtml(manualCart, 'manualDecrement', 'manualRemoveLine');
document.getElementById('manualCartTotal').textContent = manualCart.reduce((a, c) => a + c.price * c.quantity, 0);
}
window.manualAddMenuItem = (id, name, price) => { cartAddMenuItem(manualCart, id, name, price); renderManualBuilder(); };
window.manualDecrement = (key) => { cartDecrement(manualCart, key); renderManualBuilder(); };
window.manualRemoveLine = (key) => { cartRemoveLine(manualCart, key); renderManualBuilder(); };
window.manualAddCustom = (name, price) => { cartAddCustomItem(manualCart, name, price, 1); renderManualBuilder(); };
window.submitManualOrder = async () => {
const table = document.getElementById('manualTable').value.trim();
if (!table) { alert('Enter a table number or name.'); const t = document.getElementById('manualTable'); t.focus(); markTableFilled(); return; }
if (!manualCart.length) return alert('Add at least one item.');
if (userRole !== 'waitress' && waiters.length && !manualWaiterId) { alert('Choose the waitress who took this order.'); renderManualWaiters(); return; }
const btn = document.getElementById('manualSubmitBtn');
btn.disabled = true; btn.textContent = 'SUBMITTING...';
const data = await apiPost('api/manual_order.php', { table_no: table, items: manualCart, waiter_id: userRole === 'waitress' ? 0 : (manualWaiterId || 0) });
btn.disabled = false; btn.textContent = 'SUBMIT ORDER';
if (data.ok) {
manualCart = []; renderManualBuilder();
manualWaiterId = 0; renderManualWaiters();
document.getElementById('manualTable').value = '';
markTableFilled();
closeModal('manualOrderModal');
fetchOrders();
} else if (data.error !== 'not_authenticated') {
alert('Could not submit order: ' + friendlyError(data));
}
};
function renderOrders() {
const grid = document.getElementById('grid');
const visibleOrders = cachedOrders.filter(o => o.items && o.items.length);
if (!visibleOrders.length) { grid.innerHTML = `<div style="color:#444; padding:20px;">${userRole === 'waitress' ? 'No orders assigned to you right now' : 'No Active Orders'}</div>`; return; }
grid.innerHTML = visibleOrders.map(o => {
const total = o.items.reduce((a,i) => a + (i.price * i.quantity), 0);
const time = new Date(o.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
const k = kitchenState(o);
const isW = userRole === 'waitress';
const needsRc = orderNeedsReceipt(o);
const sentMethods = (o.receipts || []).map(r => r.method).join(' + ');
let rcBanner = '';
if (!needsRc) rcBanner = '<div class="receipt-banner none"><i class="fas fa-ban"></i> No payment receipt needed for this order</div>';
else if (o.receipt_sent_at) rcBanner = `<div class="receipt-banner"><i class="fas fa-receipt"></i> ${isW ? 'RECEIPT SENT - waiting for the cashier' : 'RECEIPT RECEIVED' + (o.receipt_sent_by ? ' from ' + escapeHtml(o.receipt_sent_by) : '')} (${escapeHtml(sentMethods)})</div>`;
const actionBtn = isW
? (needsRc ? `<button class="btn-main" style="background:#5bc0de; color:black;" onclick="openPaymentModal(${o.id})"><i class="fas fa-camera"></i> ${o.receipt_sent_at ? 'Change Receipt' : 'Send Receipt'}</button>` : '')
: `<button class="btn-main" style="background:var(--ready-green); color:black;" onclick="openPaymentModal(${o.id})">Complete</button>`;
return `
<div class="card ${o.source === 'manual' ? 'manual' : ''} ${k.done ? 'kitchen-done' : ''} ${(!isW && o.receipt_sent_at) ? 'has-receipt' : ''}">
<div class="order-id">
<span>TABLE ${escapeHtml(o.table_no)}</span>
${o.waiter_name && userRole !== 'waitress' ? `<span class="tag-waiter"><i class="fas fa-user"></i> ${escapeHtml(o.waiter_name)}</span>` : ''}
${o.source === 'manual' ? '<span class="tag-manual">MANUAL</span>' : ''}
</div>
<span class="order-time">Sent at: ${time}</span>
${k.banner}
${rcBanner}
<ul class="items">
${o.items.map(i => `<li><span>${kitchenDot(i)}${i.quantity}x ${escapeHtml(i.item_name)}</span><span>${i.price * i.quantity} Br ${isSuperAdmin ? `<i class="fas fa-minus del-item" title="Reduce quantity by 1" onclick="decrementOrderItem(${i.id}, ${i.quantity})"></i>` : ''} ${(userRole !== 'waitress' && (isSuperAdmin || rejectSecondsLeft(o) > 0)) ? `<i class="fas fa-times del-item" data-xoid="${o.id}" onclick="removeOrderItem(${i.id})"></i>` : ''}</span></li>`).join('') || '<li style="color:#555;">No items</li>'}
</ul>
<div style="text-align:right; font-weight:bold;">TOTAL: ${total} Br</div>
<div class="btn-row">
<button class="btn-main btn-secondary add-item-btn" onclick="openAddItemModal(${o.id})"><i class="fas fa-plus"></i> Add Item</button>
${actionBtn}
</div>
${userRole === 'waitress' ? '' : rejectButtonHtml(o)}
</div>`;
}).join('');
}
function kitchenState(o) {
const kitchen = (o.items || []).filter(i => i.kds_status === 'pending' || i.kds_status === 'ready');
const ready = kitchen.filter(i => i.kds_status === 'ready').length;
if (!kitchen.length) return { has: false, done: false, banner: '' };
if (ready === kitchen.length) {
return { has: true, done: true, banner: '<div class="kitchen-banner done"><i class="fas fa-circle-check"></i> KITCHEN FINISHED - you can press Complete</div>' };
}
return { has: true, done: false, banner: `<div class="kitchen-banner cooking"><i class="fas fa-fire-burner"></i> IN THE KITCHEN - ${ready}/${kitchen.length} ready</div>` };
}
function kitchenDot(i) {
if (i.kds_status === 'ready') return '<span class="k-dot ready" title="Ready"></span>';
if (i.kds_status === 'pending') return '<span class="k-dot cooking" title="Cooking"></span>';
return '';
}
const REJECT_WINDOW_SECONDS = 300; // 5 minutes
function rejectSecondsLeft(o) {
const age = Number(o.age_seconds || 0) + (Date.now() - (o._fetchedAt || Date.now())) / 1000;
return Math.max(0, Math.ceil(REJECT_WINDOW_SECONDS - age));
}
function rejectLabel(o) {
if (isSuperAdmin) return { text: 'Reject Order', locked: false };
const left = rejectSecondsLeft(o);
if (left > 0) return { text: 'Reject Order (' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0') + ')', locked: false };
return { text: 'Reject locked - needs Super Admin PIN', locked: true };
}
function rejectButtonHtml(o) {
const l = rejectLabel(o);
return `<button class="btn-deny ${l.locked ? 'locked' : ''}" data-reject-oid="${o.id}" onclick="rejectOrder(${o.id})">${l.text}</button>`;
}
setInterval(() => {
if (!staffLoggedIn || isSuperAdmin) return;
document.querySelectorAll('[data-reject-oid]').forEach(btn => {
const o = cachedOrders.find(x => String(x.id) === btn.dataset.rejectOid);
if (!o) return;
const l = rejectLabel(o);
if (btn.textContent !== l.text) btn.textContent = l.text;
btn.classList.toggle('locked', l.locked);
});
document.querySelectorAll('[data-xoid]').forEach(x => {
const o = cachedOrders.find(z => String(z.id) === x.dataset.xoid);
if (o && rejectSecondsLeft(o) <= 0) x.remove();
});
}, 1000);
window.rejectOrder = async (id) => {
const o = cachedOrders.find(x => x.id == id);
if (!isSuperAdmin && o && rejectSecondsLeft(o) <= 0) { openOverrideModal(id); return; }
if (!confirm('Reject and remove this order?')) return;
const data = await apiPost('api/delete_order.php', { order_id: id });
if (!data.ok && data.error === 'admin_pin_required') { openOverrideModal(id); return; }
if (!data.ok && data.error !== 'not_authenticated') {
alert('Could not reject order: ' + friendlyError(data));
}
fetchOrders();
};
let overrideOrderId = null;
window.openOverrideModal = (id) => {
overrideOrderId = id;
document.getElementById('overridePin').value = '';
document.getElementById('overrideError').textContent = '';
document.getElementById('overrideModal').classList.add('active');
setTimeout(() => document.getElementById('overridePin').focus(), 60);
};
window.submitOverride = async () => {
const pin = document.getElementById('overridePin').value.trim();
const err = document.getElementById('overrideError');
if (!pin) { err.textContent = 'Enter the Super Admin PIN.'; return; }
const data = await apiPost('api/delete_order.php', { order_id: overrideOrderId, admin_pin: pin });
if (data.ok) { closeModal('overrideModal'); fetchOrders(); return; }
document.getElementById('overridePin').value = '';
err.textContent = data.error === 'wrong_admin_pin' ? 'Wrong Super Admin PIN.' : friendlyError(data);
};
window.decrementOrderItem = async (orderItemId, currentQty) => {
if (currentQty <= 1) return removeOrderItem(orderItemId);
if (!confirm('Reduce quantity from ' + currentQty + ' to ' + (currentQty - 1) + '? This will be recorded in the reports.')) return;
const data = await apiPost('api/update_order.php', { action: 'update_qty', order_item_id: orderItemId, quantity: currentQty - 1 });
if (!data.ok && data.error !== 'not_authenticated') {
alert('Could not reduce quantity: ' + friendlyError(data));
}
fetchOrders();
};
window.removeOrderItem = async (orderItemId) => {
if (!confirm('Remove this item? This will be recorded in the reports.')) return;
const data = await apiPost('api/update_order.php', { action: 'remove_item', order_item_id: orderItemId });
if (!data.ok && data.error !== 'not_authenticated') {
alert('Could not remove item: ' + friendlyError(data));
}
fetchOrders();
};
window.openMenuManagerModal = () => {
renderMenuManagerList();
document.getElementById('menuManagerModal').classList.add('active');
};
window.openAddItemModal = (orderId) => {
if (userRole === 'waitress' && !waitressManualOn) return;
addItemModalOrderId = orderId;
addItemCart = [];
renderAddItemBuilder();
document.getElementById('addItemModal').classList.add('active');
};
function renderAddItemBuilder() {
document.getElementById('addItemMenuBrowser').innerHTML = renderMenuBrowserHtml(addItemCart, 'addItemAddMenuItem');
document.getElementById('addItemCartList').innerHTML = renderCartLinesHtml(addItemCart, 'addItemDecrement', 'addItemRemoveLine');
document.getElementById('addItemCartTotal').textContent = addItemCart.reduce((a, c) => a + c.price * c.quantity, 0);
}
window.addItemAddMenuItem = (id, name, price) => { cartAddMenuItem(addItemCart, id, name, price); renderAddItemBuilder(); };
window.addItemDecrement = (key) => { cartDecrement(addItemCart, key); renderAddItemBuilder(); };
window.addItemRemoveLine = (key) => { cartRemoveLine(addItemCart, key); renderAddItemBuilder(); };
window.addItemAddCustom = (name, price) => { cartAddCustomItem(addItemCart, name, price, 1); renderAddItemBuilder(); };
window.submitAddItemCart = async () => {
if (!addItemCart.length) return alert('Add at least one item first.');
const data = await apiPost('api/update_order.php', { action: 'add_items', order_id: addItemModalOrderId, items: addItemCart });
if (data.ok) {
closeModal('addItemModal');
fetchOrders();
} else if (data.error !== 'not_authenticated') {
alert('Could not add items: ' + friendlyError(data));
}
};
window.openPaymentModal = (orderId) => {
paymentModalOrder = cachedOrders.find(o => Number(o.id) === Number(orderId));
if (!paymentModalOrder) { alert('That order is no longer available - it may have just been completed or removed.'); return; }
if (userRole === 'waitress' && !orderNeedsReceipt(paymentModalOrder)) {
alert('This order does not need a payment receipt - the cashier completes it.');
paymentModalOrder = null;
return;
}
const waitressMode = userRole === 'waitress';
document.getElementById('paymentModal').classList.toggle('waitress-mode', waitressMode);
document.getElementById('payModalTitle').textContent = waitressMode ? 'Send Receipt To Cashier' : 'Complete Order';
document.getElementById('completeOrderBtn').textContent = completeBtnLabel();
selectedPayments = [];
document.querySelectorAll('.pay-option').forEach(el => el.classList.remove('selected'));
document.getElementById('tipInput').value = '';
document.getElementById('tipWaiterInput').value = userRole === 'waitress' ? staffName : (paymentModalOrder.waiter_name || '');
document.getElementById('tipWaiterInput').style.borderColor = '';
rcClearReceipts();
(paymentModalOrder.receipts || []).forEach(r => {
if (selectedPayments.length >= 2 || !isBankMethod(r.method) || selectedPayments.includes(r.method)) return;
selectedPayments.push(r.method);
const el = document.querySelector(`.pay-option[data-method="${r.method}"]`);
if (el) el.classList.add('selected');
receiptsByMethod[r.method] = { id: r.id, previewUrl: 'api/receipt_image.php?id=' + r.id };
});
renderPayOrderBox();
renderReceiptChips();
renderWaiterChips();
updateSplitAmountsUI();
refreshPaymentSummary();
document.getElementById('paymentModal').classList.add('active');
};
function completeBtnLabel() { return userRole === 'waitress' ? 'SEND TO CASHIER' : 'COMPLETE & SAVE'; }
function orderNeedsReceipt(o) { return !o || o.needs_receipt !== false; }
function receiptRequired(o) { return orderNeedsReceipt(o) && !isSuperAdmin; }
function renderPayOrderBox() {
const box = document.getElementById('payOrderBox');
const o = paymentModalOrder;
if (!box || !o) return;
const total = (o.items || []).reduce((a, i) => a + i.price * i.quantity, 0);
const lines = (o.items || []).map(i => `<li><span>${i.quantity}x ${escapeHtml(i.item_name)}</span><span>${i.price * i.quantity} Br</span></li>`).join('');
let sent = '';
if (userRole !== 'waitress' && o.receipt_sent_at) {
const t = new Date(String(o.receipt_sent_at).replace(' ', 'T')).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
sent = `<div class="pob-sent"><i class="fas fa-receipt"></i> Receipt sent${o.receipt_sent_by ? ' by ' + escapeHtml(o.receipt_sent_by) : ''} at ${t}</div>`;
}
box.innerHTML = `<div class="pay-order-box">
<div class="pob-head"><span>TABLE ${escapeHtml(o.table_no)}</span>${o.waiter_name && userRole !== 'waitress' ? `<span class="tag-waiter"><i class="fas fa-user"></i> ${escapeHtml(o.waiter_name)}</span>` : ''}</div>
<ul>${lines}</ul>
<div class="pob-total">TOTAL: ${total} Br</div>${sent}
</div>`;
}
window.togglePayment = (method) => {
const el = document.querySelector(`.pay-option[data-method="${method}"]`);
let justAddedBank = false;
if (selectedPayments.includes(method)) {
selectedPayments = selectedPayments.filter(m => m !== method);
el.classList.remove('selected');
if (receiptsByMethod[method]) { URL.revokeObjectURL(receiptsByMethod[method].previewUrl); delete receiptsByMethod[method]; }
} else {
if (selectedPayments.length >= 2) { alert('You can select up to 2 payment methods.'); return; }
selectedPayments.push(method);
el.classList.add('selected');
justAddedBank = isBankMethod(method) && receiptRequired(paymentModalOrder);
}
updateSplitAmountsUI();
refreshPaymentSummary();
renderReceiptChips();
if (justAddedBank) pickReceiptPhoto(method);
};
function currentPaymentTotal() {
if (!paymentModalOrder) return 0;
const itemsTotal = paymentModalOrder.items.reduce((a,i) => a + (i.price * i.quantity), 0);
const tip = parseFloat(document.getElementById('tipInput').value) || 0;
return round2(itemsTotal + tip);
}
function round2(n) { return Math.round(n * 100) / 100; }
function updateSplitAmountsUI() {
const box = document.getElementById('splitAmountsBox');
if (selectedPayments.length === 2) {
box.style.display = 'block';
document.getElementById('splitLabel1').textContent = 'Paid with ' + selectedPayments[0] + ' (Br)';
document.getElementById('splitLabel2').textContent = 'Paid with ' + selectedPayments[1] + ' (Br)';
const total = currentPaymentTotal();
document.getElementById('splitAmount1').value = total;
document.getElementById('splitAmount2').value = 0;
} else {
box.style.display = 'none';
document.getElementById('splitAmount1').value = '';
document.getElementById('splitAmount2').value = '';
}
}
window.onSplitAmountInput = (which) => {
const total = currentPaymentTotal();
const a1 = document.getElementById('splitAmount1');
const a2 = document.getElementById('splitAmount2');
if (which === 1) {
let v = parseFloat(a1.value); if (isNaN(v) || v < 0) v = 0; if (v > total) v = total;
a1.value = v;
a2.value = round2(total - v);
} else {
let v = parseFloat(a2.value); if (isNaN(v) || v < 0) v = 0; if (v > total) v = total;
a2.value = v;
a1.value = round2(total - v);
}
};
window.refreshPaymentSummary = () => {
if (!paymentModalOrder) return;
const itemsTotal = paymentModalOrder.items.reduce((a,i) => a + (i.price * i.quantity), 0);
const tip = parseFloat(document.getElementById('tipInput').value) || 0;
document.getElementById('paySummaryItems').textContent = itemsTotal + ' Br';
document.getElementById('paySummaryTip').textContent = tip + ' Br';
document.getElementById('paySummaryTotal').textContent = round2(itemsTotal + tip) + ' Br';
if (selectedPayments.length === 2) {
const total = round2(itemsTotal + tip);
const a1 = document.getElementById('splitAmount1');
let v1 = parseFloat(a1.value); if (isNaN(v1) || v1 < 0) v1 = 0; if (v1 > total) v1 = total;
a1.value = v1;
document.getElementById('splitAmount2').value = round2(total - v1);
}
};
window.confirmCompleteOrder = async () => {
const btn = document.getElementById('completeOrderBtn');
try {
if (!paymentModalOrder) {
alert('This order popup went stale (it may have just been completed elsewhere). Closing it - please tap Complete again.');
closeModal('paymentModal');
fetchOrders();
return;
}
if (!selectedPayments.length) { alert(userRole === 'waitress' ? 'Choose how the client paid (Telebirr, CBE or Hiyaw) and take a photo of the receipt.' : 'Select at least one payment method.'); return; }
if (Object.keys(rcUploading).length) { alert('The receipt photo is still uploading - wait a moment.'); return; }
const noPhoto = receiptRequired(paymentModalOrder) ? selectedPayments.find(m => isBankMethod(m) && !receiptsByMethod[m]) : null;
if (noPhoto) {
alert('Take a photo of the ' + noPhoto + ' receipt first - it is required for ' + noPhoto + ' payments.');
return;
}
if (userRole === 'waitress') {
const bank = selectedPayments.filter(isBankMethod);
if (!bank.length) { alert('Choose Telebirr, CBE or Hiyaw and take a photo of the receipt.'); return; }
if (btn) { btn.disabled = true; btn.textContent = 'SENDING...'; }
const sent = await apiPost('api/receipt_submit.php', { order_id: paymentModalOrder.id, methods: bank });
if (sent.ok) {
closeModal('paymentModal');
rcClearReceipts();
showToast('Receipt sent to the cashier');
fetchOrders();
} else if (sent.error !== 'not_authenticated') {
alert('Could not send the receipt: ' + friendlyError(sent));
}
return;
}
const tipRaw = document.getElementById('tipInput').value.trim();
const tip = parseFloat(tipRaw) || 0;
const tipWaiter = document.getElementById('tipWaiterInput').value.trim();
if (tip > 0 && tipWaiter === '') {
alert("You entered a tip - please write the waiter's name who received it.");
const wi = document.getElementById('tipWaiterInput');
wi.focus();
wi.style.borderColor = '#e74c3c';
return;
}
const total = currentPaymentTotal();
let amounts;
if (selectedPayments.length === 1) {
amounts = [total];
} else {
const a1 = parseFloat(document.getElementById('splitAmount1').value) || 0;
const a2 = parseFloat(document.getElementById('splitAmount2').value) || 0;
if (Math.abs((a1 + a2) - total) > 0.5) {
alert('The two payment amounts must add up to the total (' + total + ' Br).');
return;
}
amounts = [a1, a2];
}
if (btn) { btn.disabled = true; btn.textContent = 'SAVING...'; }
const data = await apiPost('api/complete_order.php', {
order_id: paymentModalOrder.id, payment_methods: selectedPayments, payment_amounts: amounts, tip, tip_note: tipRaw, tip_waiter: tipWaiter
});
if (data.ok) {
rememberWaiter(tipWaiter);
closeModal('paymentModal');
rcClearReceipts();
fetchOrders();
} else if (data.error !== 'not_authenticated') {
alert('Could not complete order: ' + friendlyError(data));
}
} catch (e) {
console.error('confirmCompleteOrder failed:', e);
alert('Something went wrong completing this order. Please try again, and tell the admin if it keeps happening.');
} finally {
if (btn) { btn.disabled = false; btn.textContent = completeBtnLabel(); }
}
};
function isBankMethod(m) { return m === 'CBE' || m === 'Telebirr' || m === 'Hiyaw'; }
function renderReceiptChips() {
const box = document.getElementById('receiptChips');
if (!box) return;
if (!orderNeedsReceipt(paymentModalOrder)) {
box.innerHTML = selectedPayments.some(isBankMethod)
? `<div class="receipt-chip ok"><span><i class="fas fa-circle-check"></i> No payment receipt needed for ${escapeHtml(paymentModalOrder.table_no)}</span></div>` : '';
return;
}
box.innerHTML = selectedPayments.filter(isBankMethod).map(m => {
const r = receiptsByMethod[m];
if (rcUploading[m]) {
return `<div class="receipt-chip need"><span><i class="fas fa-spinner fa-spin"></i> Uploading ${escapeHtml(m)} receipt...</span></div>`;
}
return r
? `<div class="receipt-chip ok"><span class="rc-left"><img class="receipt-thumb" src="${r.previewUrl}" alt="Receipt" onclick="rcZoom(true, '${m}')"><span><i class="fas fa-circle-check"></i> ${escapeHtml(m)} receipt uploaded</span></span><button type="button" onclick="pickReceiptPhoto('${m}')">Retake</button></div>`
: `<div class="receipt-chip need"><span><i class="fas fa-camera"></i> ${escapeHtml(m)}: ${isSuperAdmin ? 'receipt photo optional' : 'photo of the receipt required'}</span><button type="button" onclick="pickReceiptPhoto('${m}')">Take photo</button></div>`;
}).join('');
}
let camCtx = null;   // { method, order, stream, blob }
window.pickReceiptPhoto = (method) => {
if (!paymentModalOrder) return;
camCtx = { method, order: paymentModalOrder, stream: null, blob: null };
document.getElementById('camTitle').textContent = 'Photograph ' + method + ' receipt';
camShow('live');
document.getElementById('cameraModal').classList.add('active');
camStart();
};
function camShow(step) {
const live = step === 'live';
document.getElementById('camLive').style.display = live ? '' : 'none';
document.getElementById('camReview').style.display = live ? 'none' : '';
document.getElementById('camVideo').style.display = live ? '' : 'none';
document.getElementById('camShot').style.display = live ? 'none' : '';
}
async function camStart() {
const err = document.getElementById('camError');
const btn = document.getElementById('camSnapBtn');
err.style.display = 'none'; btn.disabled = false;
if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
err.textContent = 'This browser cannot open the camera here. Open the system in Chrome or Safari over https, then try again.';
err.style.display = 'block'; btn.disabled = true; return;
}
try {
const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1920 } }, audio: false });
if (!camCtx) { stream.getTracks().forEach(t => t.stop()); return; }
camCtx.stream = stream;
const v = document.getElementById('camVideo');
v.srcObject = stream;
await v.play().catch(() => {});
} catch (e) {
err.textContent = 'The camera could not be opened. Allow camera access for this site (browser settings -> Site permissions -> Camera), then tap TAKE PHOTO again.';
err.style.display = 'block';
}
}
function camStop() {
if (camCtx && camCtx.stream) camCtx.stream.getTracks().forEach(t => t.stop());
const v = document.getElementById('camVideo'); if (v) v.srcObject = null;
}
window.camSnap = async () => {
const v = document.getElementById('camVideo');
if (!camCtx || !camCtx.stream || !v.videoWidth) {
camStart(); return;
}
const scale = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight));
const c = document.createElement('canvas');
c.width = Math.round(v.videoWidth * scale); c.height = Math.round(v.videoHeight * scale);
c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.65));
if (!blob) { alert('Could not take the photo. Please try again.'); return; }
camCtx.blob = blob;
const img = document.getElementById('camShot');
if (img.dataset.url) URL.revokeObjectURL(img.dataset.url);
img.dataset.url = URL.createObjectURL(blob); img.src = img.dataset.url;
camShow('review');
};
window.camRetake = () => { if (camCtx) camCtx.blob = null; camShow('live'); };
window.camClose = () => {
camStop();
camCtx = null;
document.getElementById('cameraModal').classList.remove('active');
};
window.camUse = async () => {
const ctx = camCtx;
if (!ctx || !ctx.blob) return;
const { method, order, blob } = ctx;
camClose();
if (!paymentModalOrder || Number(paymentModalOrder.id) !== Number(order.id) || !selectedPayments.includes(method)) return;
rcUploading[method] = true;
renderReceiptChips();
try {
const fd = new FormData();
fd.append('order_id', order.id);
fd.append('method', method);
fd.append('image', blob, 'receipt.jpg');
let data = null;
try {
const res = await fetch('api/receipt_upload.php', { method: 'POST', body: fd });
data = await res.json();
} catch (e) { data = { ok: false, error: 'network_error' }; }
if (!paymentModalOrder || Number(paymentModalOrder.id) !== Number(order.id)) return;
if (data && data.ok) {
if (receiptsByMethod[method]) URL.revokeObjectURL(receiptsByMethod[method].previewUrl);
receiptsByMethod[method] = { id: data.receipt.id, previewUrl: URL.createObjectURL(blob) };
} else if (data && data.error === 'not_authenticated') {
alert(friendlyError(data)); location.reload();
} else {
alert('Receipt photo not saved: ' + (data && data.error === 'network_error' ? 'could not reach the server - check the connection and try again.' : friendlyError(data)));
}
} finally {
delete rcUploading[method];
renderReceiptChips();
}
};
window.rcZoom = (on, method) => {
const box = document.getElementById('rcZoom');
if (on) {
const r = receiptsByMethod[method];
if (!r) return;
document.getElementById('rcZoomImg').src = r.previewUrl;
}
box.classList.toggle('on', !!on);
};
function rcClearReceipts() {
for (const k of Object.keys(receiptsByMethod)) { URL.revokeObjectURL(receiptsByMethod[k].previewUrl); delete receiptsByMethod[k]; }
for (const k of Object.keys(rcUploading)) delete rcUploading[k];
}
function reportRange() {
let start = document.getElementById('report-date-start').value;
let end = document.getElementById('report-date-end').value;
if (!start) start = end;
if (!end) end = start;
if (start > end) { const t = start; start = end; end = t; }
return { start, end };
}
window.downloadReport = () => {
const { start, end } = reportRange();
// The export opens as a file download, so a refused range would show raw JSON: check it here first.
if (!start) { alert(USER_FRIENDLY_ERRORS.bad_dates); return; }
if ((Date.parse(end) - Date.parse(start)) / 86400000 + 1 > 366) { alert(USER_FRIENDLY_ERRORS.range_too_long); return; }
window.location.href = 'api/export_csv.php?start=' + encodeURIComponent(start) + '&end=' + encodeURIComponent(end);
};
window.viewFullReport = () => {
const { start, end } = reportRange();
window.open('report.html?start=' + encodeURIComponent(start) + '&end=' + encodeURIComponent(end), '_blank');
};
window.secureClearOrders = async () => {
const pin = prompt('Enter ADMIN PIN to MASTER RESET:');
if (pin === null) return;
if (!confirm('DANGER: This permanently deletes ALL orders, order history, and table requests. The server automatically saves a full backup snapshot right before wiping (see the Backup page), but make sure you already downloaded today\'s CSV report too. Proceed?')) return;
const data = await apiPost('api/reset.php', { pin });
if (data.ok) { alert('System wiped. Reloading...'); location.reload(); }
else if (data.error !== 'not_authenticated') alert('Reset failed: ' + friendlyError(data));
};
window.closeModal = (id) => {
document.getElementById(id).classList.remove('active');
setTimeout(processReceiptQueue, 400);   // a receipt the waitress sent meanwhile pops up now
};
function escapeHtml(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function escapeAttr(s) { return escapeHtml(s); }