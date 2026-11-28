<?php
/* ============================================================
 *  Live Location Tracker — dashboard
 *  Shows every app user (name from the Android app) with their
 *  live position on a map. Auto-refreshes every few seconds.
 * ============================================================ */
require_once __DIR__ . '/config.php';
$S = dashboard_settings();
?>
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Live Location Tracker</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: "Segoe UI", Arial, sans-serif; background: #0f172a; color: #e2e8f0; height: 100vh; display: flex; flex-direction: column; }
  header { padding: 12px 20px; background: #1e293b; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #334155; }
  header h1 { font-size: 18px; font-weight: 600; }
  header .clock { font-size: 13px; color: #94a3b8; }
  .settings-link { color: #7dd3fc; margin-left: 16px; font-size: 13px; text-decoration: none; }
  .settings-link:hover { text-decoration: underline; }
  #app { display: flex; flex: 1; min-height: 0; }
  #sidebar { width: 330px; background: #1e293b; border-right: 1px solid #334155; overflow-y: auto; padding: 14px; }
  #stats { display: flex; gap: 10px; margin-bottom: 14px; }
  .stat { flex: 1; background: #0f172a; border: 1px solid #334155; border-radius: 10px; padding: 10px; text-align: center; }
  .stat b { display: block; font-size: 22px; }
  .stat span { font-size: 11px; color: #94a3b8; text-transform: uppercase; letter-spacing: .5px; }
  .stat.live b { color: #22c55e; }
  .user-card { background: #0f172a; border: 1px solid #334155; border-radius: 10px; padding: 12px; margin-bottom: 10px; cursor: pointer; transition: border-color .15s; }
  .user-card:hover { border-color: #38bdf8; }
  .user-head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
  .dot { width: 10px; height: 10px; border-radius: 50%; display: inline-block; }
  .user-name { font-weight: 600; font-size: 15px; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .badge { font-size: 10px; font-weight: 700; padding: 2px 7px; border-radius: 20px; }
  .badge.live    { background: rgba(34,197,94,.15);  color: #22c55e; }
  .badge.idle    { background: rgba(245,158,11,.15); color: #f59e0b; }
  .badge.offline { background: rgba(100,116,139,.2); color: #94a3b8; }
  .user-meta { font-size: 12px; color: #94a3b8; margin-top: 2px; }
  .user-actions { margin-top: 9px; display: flex; gap: 8px; }
  .btn { background: #1e293b; color: #7dd3fc; border: 1px solid #38bdf8; border-radius: 6px; font-size: 12px; padding: 4px 12px; cursor: pointer; }
  .btn:hover { background: #38bdf8; color: #0f172a; }
  .empty { text-align: center; color: #64748b; font-size: 13px; padding: 30px 10px; }
  #map { flex: 1; min-width: 0; }
  @media (max-width: 700px) {
    #app { flex-direction: column; }
    #sidebar { width: 100%; max-height: 45%; border-right: none; border-bottom: 1px solid #334155; }
  }
</style>
</head>
<body>

<header>
  <h1>📍 <?php echo htmlspecialchars($S['title']); ?></h1>
  <div>
    <span class="clock">Server time: <span id="serverTime">—</span></span>
    <a class="settings-link" href="settings.php">⚙️ Settings</a>
  </div>
</header>

<div id="app">
  <aside id="sidebar">
    <div id="stats">
      <div class="stat"><b id="totalCount">0</b><span>Users</span></div>
      <div class="stat live"><b id="liveCount">0</b><span>Live now</span></div>
    </div>
    <div id="userList"><div class="empty">Waiting for devices…</div></div>
  </aside>
  <main id="map"></main>
</div>

<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
/* ---------- settings (from the Settings page) ---------- */
const REFRESH_MS   = <?php echo (int)$S['refresh_ms']; ?>;
const DEFAULT_VIEW = [<?php echo $S['center_lat']; ?>, <?php echo $S['center_lng']; ?>];
const DEFAULT_ZOOM = <?php echo (int)$S['zoom']; ?>;

/* ---------- map ---------- */
const map = L.map('map').setView(DEFAULT_VIEW, DEFAULT_ZOOM);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, attribution: '&copy; OpenStreetMap contributors'
}).addTo(map);

const markers = {};   // user_id -> L.circleMarker
const trails  = {};   // user_id -> L.polyline
let firstFit = true;

/* ---------- helpers ---------- */
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function fmtAge(age) {
  if (age < 60)   return age + 's ago';
  if (age < 3600) return Math.floor(age / 60) + 'm ago';
  return Math.floor(age / 3600) + 'h ago';
}
function statusColor(s) {
  return s === 'live' ? '#22c55e' : s === 'idle' ? '#f59e0b' : '#64748b';
}

/* ---------- data refresh ---------- */
async function refresh() {
  try {
    const res  = await fetch('api/get_locations.php', {cache: 'no-store'});
    const data = await res.json();
    if (!data.success) return;
    document.getElementById('serverTime').textContent = data.server_time;
    renderUsers(data.users);
    updateMap(data.users);
  } catch (e) { console.error('refresh failed', e); }
}

function renderUsers(users) {
  document.getElementById('totalCount').textContent = users.length;
  document.getElementById('liveCount').textContent =
    users.filter(u => u.status === 'live').length;

  const list = document.getElementById('userList');
  list.innerHTML = '';

  if (users.length === 0) {
    list.innerHTML = '<div class="empty">No devices yet.<br>Install the app, enter a name and press Start.</div>';
    return;
  }

  users.forEach(u => {
    const card = document.createElement('div');
    card.className = 'user-card';
    card.innerHTML = `
      <div class="user-head">
        <span class="dot" style="background:${statusColor(u.status)}"></span>
        <span class="user-name">${escapeHtml(u.name)}</span>
        <span class="badge ${u.status}">${u.status.toUpperCase()}</span>
      </div>
      <div class="user-meta">📌 ${u.latitude.toFixed(6)}, ${u.longitude.toFixed(6)}</div>
      <div class="user-meta">🕒 Last update: ${fmtAge(u.age_seconds)} (${u.recorded_at})</div>
      <div class="user-meta">🔋 ${u.battery ?? '—'}% &nbsp; 🚗 ${((u.speed ?? 0) * 3.6).toFixed(1)} km/h &nbsp; 🎯 ±${Math.round(u.accuracy ?? 0)} m</div>
      <div class="user-actions">
        <button class="btn focus">Focus</button>
        <button class="btn trail">Trail (24h)</button>
      </div>`;
    card.querySelector('.focus').onclick = (e) => {
      e.stopPropagation();
      map.setView([u.latitude, u.longitude], 17);
      if (markers[u.id]) markers[u.id].openPopup();
    };
    card.querySelector('.trail').onclick = (e) => {
      e.stopPropagation();
      toggleTrail(u);
    };
    card.onclick = () => map.setView([u.latitude, u.longitude], 16);
    list.appendChild(card);
  });
}

function updateMap(users) {
  users.forEach(u => {
    const color = statusColor(u.status);
    const popup = `<b>${escapeHtml(u.name)}</b><br>` +
      `${u.latitude.toFixed(6)}, ${u.longitude.toFixed(6)}<br>` +
      `${fmtAge(u.age_seconds)} • ${u.status}`;

    if (markers[u.id]) {
      markers[u.id].setLatLng([u.latitude, u.longitude])
                   .setStyle({color: color, fillColor: color})
                   .setPopupContent(popup);
    } else {
      markers[u.id] = L.circleMarker([u.latitude, u.longitude], {
        radius: 9, color: color, weight: 3,
        fillColor: color, fillOpacity: 0.8
      }).addTo(map).bindPopup(popup);
    }
  });

  if (firstFit && users.length > 0) {
    const bounds = L.latLngBounds(users.map(u => [u.latitude, u.longitude]));
    map.fitBounds(bounds.pad(0.3));
    firstFit = false;
  }
}

/* ---------- 24h trail ---------- */
async function toggleTrail(user) {
  if (trails[user.id]) {
    map.removeLayer(trails[user.id]);
    delete trails[user.id];
    return;
  }
  try {
    const res  = await fetch('api/get_history.php?user_id=' + user.id, {cache: 'no-store'});
    const data = await res.json();
    if (data.success && data.points.length > 1) {
      trails[user.id] = L.polyline(
        data.points.map(p => [p.latitude, p.longitude]),
        {color: '#38bdf8', weight: 3, opacity: 0.8, dashArray: '6 6'}
      ).addTo(map);
      map.fitBounds(trails[user.id].getBounds().pad(0.2));
    } else {
      alert('No history available for ' + user.name + ' yet.');
    }
  } catch (e) { console.error(e); }
}

/* ---------- start ---------- */
refresh();
setInterval(refresh, REFRESH_MS);
</script>
</body>
</html>
