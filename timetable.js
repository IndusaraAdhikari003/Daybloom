// Timetable: a weekly, repeating schedule.
// Stored in data.timetable, one entry per weekday:
//   { id, group, day (0=Mon..6=Sun), start:"HH:MM", end:"HH:MM", title, place, color }
// Entries created together share a `group`, so one slot on Mon+Wed edits/deletes as one.
const TT_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const TT_COLORS = ["#3b82f6", "#22c55e", "#f59e0b", "#f43f5e", "#8b5cf6", "#14b8a6"];
let ttDay = (new Date().getDay() + 6) % 7;
let ttEditGroup = null;
let ttTimerStarted = false;

const ttMin = (t) => { const [h, m] = String(t).split(":").map(Number); return h * 60 + (m || 0); };
const ttFmt = (t) => { const [h, m] = String(t).split(":").map(Number); return new Date(2000, 0, 1, h, m || 0).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); };
const ttHour = (h) => new Date(2000, 0, 1, h % 24).toLocaleTimeString([], { hour: "numeric" });
const ttColor = (c) => (TT_COLORS.includes(c) ? c : TT_COLORS[0]);
const ttToday = () => (new Date().getDay() + 6) % 7;
const ttNowMin = () => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); };
function ttSlots(day) {
  return (data.timetable || []).filter((s) => s.day === day)
    .sort((a, b) => ttMin(a.start) - ttMin(b.start) || ttMin(a.end) - ttMin(b.end));
}

function ttBadge(s, nextId) {
  if (s.day !== ttToday()) return "";
  const now = ttNowMin();
  if (ttMin(s.start) <= now && now < ttMin(s.end)) return `<span class="tt-badge">NOW</span>`;
  if (s.id === nextId) return `<span class="tt-badge next">NEXT</span>`;
  return "";
}
function ttNextId(day) {
  if (day !== ttToday()) return null;
  const now = ttNowMin();
  const n = ttSlots(day).find((s) => ttMin(s.start) > now);
  return n ? n.id : null;
}
function ttSlotInner(s, nextId) {
  return `<div class="tt-slot-title">${escapeHtml(s.title)}${ttBadge(s, nextId)}</div>` +
    (s.place ? `<div class="tt-slot-meta">📍 ${escapeHtml(s.place)}</div>` : "");
}
function ttRows(list, emptyMsg, day) {
  if (!list.length) return `<div class="tt-empty">${emptyMsg}</div>`;
  const nextId = ttNextId(day);
  return list.map((s) => `<div class="tt-row">
      <div class="tt-time"><b>${ttFmt(s.start)}</b>${ttFmt(s.end)}</div>
      <button type="button" class="tt-slot" data-tt="${escapeHtml(s.group)}" style="--c:${ttColor(s.color)}">${ttSlotInner(s, nextId)}</button>
    </div>`).join("");
}

function renderTimetable() {
  if (!data || !$("#ttDays")) return;
  if (!data.timetable) data.timetable = [];
  const today = ttToday();

  // day pills (phone / tablet)
  const monday = new Date(); monday.setDate(monday.getDate() - today);
  $("#ttDays").innerHTML = TT_DAYS.map((d, i) => {
    const dt = new Date(monday); dt.setDate(monday.getDate() + i);
    const has = ttSlots(i).length ? " has" : "";
    return `<button type="button" role="tab" aria-selected="${i === ttDay}" class="tt-day${i === ttDay ? " active" : ""}${i === today ? " today" : ""}${has}" data-day="${i}">${d}<small>${dt.getDate()}</small><i class="dot"></i></button>`;
  }).join("");

  $("#ttDayList").innerHTML = ttRows(ttSlots(ttDay),
    "No classes or plans on this day.<br>Tap <b>＋ Add slot</b> to build your timetable.", ttDay);

  renderTtWeek();

  // home card
  const t = ttSlots(today);
  if ($("#ttHomeList")) {
    $("#ttHomeSub").textContent = t.length ? `${t.length} slot${t.length === 1 ? "" : "s"} today` : "Nothing scheduled";
    const now = ttNowMin();
    const upcoming = t.filter((s) => ttMin(s.end) > now);
    $("#ttHomeList").innerHTML = ttRows(upcoming.slice(0, 4),
      t.length ? "All done for today 🎉" : "Nothing scheduled today.<br>Open the timetable to add your classes.", today);
  }
}

function renderTtWeek() {
  const el = $("#ttWeek");
  const all = data.timetable;
  let minH = 8, maxH = 18;
  if (all.length) {
    minH = Math.floor(Math.min(...all.map((s) => ttMin(s.start))) / 60);
    maxH = Math.ceil(Math.max(...all.map((s) => ttMin(s.end))) / 60);
    if (maxH - minH < 6) maxH = Math.min(24, minH + 6);
  }
  const rows = maxH - minH, today = ttToday(), now = ttNowMin();
  const monday = new Date(); monday.setDate(monday.getDate() - today);
  let html = `<div class="tt-week" style="--rows:${rows}"><div></div>`;
  TT_DAYS.forEach((d, i) => {
    const dt = new Date(monday); dt.setDate(monday.getDate() + i);
    html += `<div class="tt-head${i === today ? " today" : ""}">${d}<small>${dt.getDate()}</small></div>`;
  });
  html += `<div class="tt-gutter">`;
  for (let i = 0; i < rows; i++) html += `<span style="top:calc(var(--hr)*${i})${i === 0 ? ";transform:none" : ""}">${ttHour(minH + i)}</span>`;
  html += `</div>`;
  for (let d = 0; d < 7; d++) {
    const items = ttSlots(d).map((s) => ({ s, a: ttMin(s.start), b: ttMin(s.end) }));
    const placed = []; let cluster = [], end = -1;
    const flush = () => {
      const lanes = [];
      cluster.forEach((it) => { let l = lanes.findIndex((e) => e <= it.a); if (l < 0) { l = lanes.length; lanes.push(0); } lanes[l] = it.b; it.lane = l; });
      cluster.forEach((it) => { it.lanes = lanes.length; placed.push(it); });
      cluster = []; end = -1;
    };
    items.forEach((it) => { if (cluster.length && it.a >= end) flush(); cluster.push(it); end = Math.max(end, it.b); });
    flush();
    const nextId = ttNextId(d);
    html += `<div class="tt-col${d === today ? " today" : ""}" data-day="${d}">`;
    placed.forEach(({ s, a, b, lane, lanes }) => {
      html += `<button type="button" class="tt-slot" data-tt="${escapeHtml(s.group)}" style="--c:${ttColor(s.color)};top:calc(var(--hr)*${(a - minH * 60) / 60});height:calc(var(--hr)*${(b - a) / 60} - 2px);left:calc(${lane / lanes * 100}% + 2px);width:calc(${100 / lanes}% - 4px)" title="${escapeHtml(s.title)} · ${ttFmt(s.start)}–${ttFmt(s.end)}">${ttSlotInner(s, nextId)}</button>`;
    });
    if (d === today && now >= minH * 60 && now <= maxH * 60) html += `<div class="tt-now" style="top:calc(var(--hr)*${(now - minH * 60) / 60})"></div>`;
    html += `</div>`;
  }
  el.innerHTML = html + `</div>`;
  el.dataset.minh = minH; el.dataset.rows = rows;
}

/* ---------- add / edit dialog ---------- */
function openTtDialog(group, preset = {}) {
  const entries = group ? data.timetable.filter((s) => s.group === group) : [];
  const first = entries[0];
  ttEditGroup = first ? group : null;
  $("#ttDialogTitle").textContent = first ? "🕒 Edit timetable slot" : "🕒 Add timetable slot";
  $("#ttTitle").value = first ? first.title : "";
  $("#ttPlace").value = first ? first.place || "" : "";
  $("#ttStart").value = first ? first.start : preset.start || "09:00";
  $("#ttEnd").value = first ? first.end : preset.end || "10:00";
  const days = first ? entries.map((s) => s.day) : [preset.day != null ? preset.day : ttDay];
  $$("#ttDayPick input").forEach((i) => (i.checked = days.includes(Number(i.value))));
  const groups = new Set(data.timetable.map((s) => s.group)).size;
  const color = first ? ttColor(first.color) : TT_COLORS[groups % TT_COLORS.length];
  $$("#ttColors input").forEach((i) => (i.checked = i.value === color));
  $("#ttDelete").style.display = first ? "" : "none";
  $("#ttDialog").showModal();
  if (!first) setTimeout(() => $("#ttTitle").focus(), 50);
}

async function saveTimetableSlot(e) {
  e.preventDefault();
  const title = $("#ttTitle").value.trim();
  const days = $$("#ttDayPick input:checked").map((i) => Number(i.value));
  const start = $("#ttStart").value, end = $("#ttEnd").value;
  if (!title) return toast("Please enter a title.");
  if (!days.length) return toast("Pick at least one day.");
  if (!start || !end || ttMin(end) <= ttMin(start)) return toast("End time must be after the start time.");
  const color = ttColor(($("#ttColors input:checked") || {}).value);
  const group = ttEditGroup || uid("ttg");
  data.timetable = data.timetable.filter((s) => s.group !== group);
  days.forEach((day) => data.timetable.push({ id: uid("tt"), group, day, start, end, title, place: $("#ttPlace").value.trim(), color }));
  if (days.length === 1) ttDay = days[0];
  await save();
  $("#ttDialog").close();
  renderTimetable();
  toast("Timetable saved 🕒");
}

function bindTimetable() {
  $("#ttDayPick").innerHTML = TT_DAYS.map((d, i) => `<label><input type="checkbox" value="${i}"><span>${d}</span></label>`).join("");
  $("#ttColors").innerHTML = TT_COLORS.map((c, i) => `<label><input type="radio" name="ttColor" value="${c}" aria-label="Colour ${i + 1}"><span style="--c:${c}"></span></label>`).join("");

  $("#ttAdd").onclick = () => openTtDialog(null);
  $("#openTimetable").onclick = () => goToView("timetable");
  $("#ttForm").addEventListener("submit", saveTimetableSlot);
  $("#ttDelete").onclick = async () => {
    if (!ttEditGroup || !confirm("Delete this slot on all of its days?")) return;
    data.timetable = data.timetable.filter((s) => s.group !== ttEditGroup);
    await save(); $("#ttDialog").close(); renderTimetable(); toast("Slot deleted.");
  };
  $("#ttDays").addEventListener("click", (e) => {
    const b = e.target.closest(".tt-day"); if (!b) return;
    ttDay = Number(b.dataset.day); renderTimetable();
  });
  const slotClick = (e) => { const b = e.target.closest(".tt-slot[data-tt]"); if (b) openTtDialog(b.dataset.tt); };
  $("#timetableView").addEventListener("click", slotClick);
  $("#ttHomeList").addEventListener("click", slotClick);
  // click an empty spot in the week grid to add a slot at that hour
  $("#ttWeek").addEventListener("click", (e) => {
    const col = e.target.closest(".tt-col"); if (!col || e.target.closest(".tt-slot")) return;
    const wrap = $("#ttWeek"), minH = Number(wrap.dataset.minh);
    const r = col.getBoundingClientRect();
    const h = Math.min(23, minH + Math.floor(((e.clientY - r.top) / r.height) * Number(wrap.dataset.rows)));
    const p = (n) => String(n).padStart(2, "0");
    openTtDialog(null, { day: Number(col.dataset.day), start: `${p(h)}:00`, end: `${p(Math.min(h + 1, 23))}:${h + 1 > 23 ? "59" : "00"}` });
  });
  if (!ttTimerStarted) { ttTimerStarted = true; setInterval(() => { if (data) renderTimetable(); }, 60000); }
}
