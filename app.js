import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js?v=16";

const APP_VERSION = 16;
const ST = ["Не начато", "Запрошено", "В работе", "Готово"];
const PR = ["Высокий", "Средний", "Низкий"];
const TYPES = ["Личный", "Координация", "Помощь"];
const TC = { "Личный": "#2fae62", "Координация": "#ff8a1f", "Помощь": "#ffc933" };
const tcol = (p) => TC[(p && p.type) || "Личный"] || TC["Личный"];
const MON = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const WD = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];

const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const parse = (s) => { if (!s || !/^\d{4}-\d{2}-\d{2}/.test(s)) return null; const [y, m, d] = s.slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d); };
let T0;
const setToday = () => { const n = new Date(); T0 = new Date(n.getFullYear(), n.getMonth(), n.getDate()); $("#today").textContent = WD[n.getDay()] + ", " + n.getDate() + " " + MON[n.getMonth()] + " " + n.getFullYear(); };
const days = (s) => { const d = parse(s); return d ? Math.round((d - T0) / 864e5) : null; };
const fmt = (s) => { const d = parse(s); return d ? d.getDate() + " " + MON[d.getMonth()] : ""; };
const plural = (n, a, b, c) => { n = Math.abs(n); const m = n % 10, h = n % 100; return m == 1 && h != 11 ? a : m >= 2 && m <= 4 && (h < 10 || h >= 20) ? b : c; };
const dn = (n) => n + " " + plural(n, "день", "дня", "дней");
function toast(m) { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => (t.hidden = true), 3500); }

if (SUPABASE_URL.startsWith("PASTE")) {
  document.body.innerHTML = '<p style="padding:24px;font:16px system-ui">Приложение ещё не подключено к базе: заполни config.js.</p>';
  throw new Error("config");
}
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });

let tasks = [], projects = [], view = "projects", channel = null;
const PN = (id) => projects.find((p) => p.id === id);
// проект «живой», пока не прошла его дата окончания (или начала); без даты — живой
const live = (p) => { if (!p) return false; const e = days(p.end_date || p.date); return e === null || e >= 0; };
const open = (t) => t.status !== "Готово";
const effDue = (t) => t.due || (PN(t.project_id) || {}).date || "";

/* ---------- вход ---------- */
async function showAuth() { $("#app").hidden = true; $("#auth").hidden = false; }
$("#authForm").addEventListener("submit", async (e) => {
  e.preventDefault(); $("#aMsg").textContent = "Вхожу…";
  const { error } = await sb.auth.signInWithPassword({ email: $("#aEmail").value.trim(), password: $("#aPass").value });
  $("#aMsg").textContent = error ? (error.message.includes("Invalid") ? "Неверная почта или пароль." : error.message.includes("confirm") ? "Подтверди почту по ссылке из письма, потом войди." : error.message) : "";
});
$("#aReg").addEventListener("click", async () => {
  const email = $("#aEmail").value.trim(), password = $("#aPass").value;
  if (!email || password.length < 6) { $("#aMsg").textContent = "Введи почту и пароль от 6 символов."; return; }
  $("#aMsg").textContent = "Создаю…";
  const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.href.split("#")[0] } });
  $("#aMsg").textContent = error ? error.message : data.session ? "" : "Готово. Подтверди почту по ссылке из письма и войди.";
});
$("#outBtn").addEventListener("click", async () => { await sb.auth.signOut(); });

// вызовы базы внутри этого колбэка вешают supabase-js, поэтому откладываем
sb.auth.onAuthStateChange((_ev, session) => { setTimeout(() => (session ? start() : stop()), 0); });

/* ---------- данные ---------- */
async function load() {
  const [p, t, dz] = await Promise.all([sb.from("projects").select("*").order("created_at"), sb.from("tasks").select("*").order("created_at"), sb.from("dismissed").select("key,until")]);
  if (!dz.error) dismissed = dz.data;
  if (p.error || t.error) { $("#sync").className = "sync err"; toast("Нет связи с базой: " + (p.error || t.error).message); return; }
  projects = p.data; tasks = t.data; $("#sync").className = "sync ok"; render(); if (!curP && location.hash.startsWith("#p-")) route();
}
let started = false;
async function start() {
  if (started) return; started = true;
  $("#auth").hidden = true; $("#app").hidden = false; setToday();
  await load();
  channel = sb.channel("pult").on("postgres_changes", { event: "*", schema: "public", table: "tasks" }, sched)
    .on("postgres_changes", { event: "*", schema: "public", table: "projects" }, sched).on("postgres_changes", { event: "*", schema: "public", table: "dismissed" }, sched).subscribe();
}
function stop() { started = false; if (channel) sb.removeChannel(channel); channel = null; tasks = []; projects = []; showAuth(); }
let rt; function sched() { clearTimeout(rt); rt = setTimeout(load, 300); }
document.addEventListener("visibilitychange", () => { if (!document.hidden && started) { setToday(); load(); } });

async function upd(table, id, fields) {
  const list = table === "tasks" ? tasks : projects; const o = list.find((x) => x.id === id); if (o) Object.assign(o, fields); render();
  const { error } = await sb.from(table).update(fields).eq("id", id);
  if (error) { toast("Не сохранилось: " + error.message); load(); }
}
async function ins(table, row) {
  const { data, error } = await sb.from(table).insert(row).select().single();
  if (error) { toast("Не сохранилось: " + error.message); return; }
  (table === "tasks" ? tasks : projects).push(data); render(); return data;
}
async function del(table, id) {
  if (table === "tasks") tasks = tasks.filter((x) => x.id !== id); else projects = projects.filter((x) => x.id !== id);
  render(); const { error } = await sb.from(table).delete().eq("id", id); if (error) { toast("Не удалилось: " + error.message); load(); }
}

/* ---------- радар ---------- */
function signals() {
  const out = [];
  tasks.filter(open).forEach((t) => { const d = days(t.due); if (d === null) return; const k = "due:" + t.id + ":" + t.due, pn = (PN(t.project_id) || {}).name || "";
    if (d < 0) out.push([3, d, "Просрочено на " + dn(-d) + ": " + t.title, pn, k]);
    else if (d <= 1) out.push([3, d, (d === 0 ? "Сегодня" : "Завтра") + " дедлайн: " + t.title, pn, k]);
    else if (d <= 2) out.push([2, d, "Послезавтра дедлайн: " + t.title, pn, k]); });
  const byDate = {};
  projects.filter(live).forEach((p) => { const d = days(p.date);
    if (d === null) { out.push([1, 999, p.name + ": нет даты", p.next || "Без даты радар не видит, когда дедлайн", "nodate:" + p.id]); return; }
    if (d < 0) return; (byDate[p.date] = byDate[p.date] || []).push(p);
    const ot = tasks.filter((t) => open(t) && t.project_id === p.id), ns = ot.filter((t) => t.status === "Не начато").length;
    if (d <= 30 && !tasks.some((t) => t.project_id === p.id)) out.push([d <= 7 ? 3 : 2, d, p.name + ": до события " + dn(d) + ", а задач нет", "Либо проект ведётся в голове, либо он брошен", "empty:" + p.id + ":" + p.date]);
    else if (d <= 7 && ot.length && (ns >= 3 || d <= 3)) out.push([3, d, p.name + ": " + dn(d) + ", открыто " + ot.length + ", не начато " + ns, "", "proj:" + p.id + ":" + p.date + ":3"]);
    else if (d <= 14 && ot.length) out.push([2, d, p.name + ": " + dn(d) + ", открыто " + ot.length, ns ? "Не начато: " + ns : "", "proj:" + p.id + ":" + p.date + ":2"]); });
  Object.values(byDate).filter((a) => a.length > 1).forEach((a) => out.push([3, days(a[0].date), "Два события в один день, " + fmt(a[0].date) + ": " + a.map((p) => p.name).join(" и "), "Нужен второй ответственный на площадку", "clash:" + a[0].date]));
  return out.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
}
/* скрытые оповещения */
let dismissed = [], showHidden = false;
const isHidden = (k) => dismissed.some((x) => x.key === k && (!x.until || x.until >= iso(T0)));
const visibleSignals = () => signals().filter((x) => !isHidden(x[4]));

/* ---------- отрисовка ---------- */
function header() {
  const up = projects.filter((p) => live(p) && days(p.date) !== null && days(p.date) >= 0).sort((a, b) => days(a.date) - days(b.date)); const n = up[0];
  if (!n) { $("#cnum").textContent = "—"; $("#ccap").innerHTML = "Ближайших событий нет<small>Добавь дату проекту</small>"; }
  else { const d = days(n.date), same = up.filter((p) => p.date === n.date);
    const ot = tasks.filter((t) => open(t) && same.some((p) => p.id === t.project_id)).length;
    $("#cnum").textContent = d;
    $("#ccap").innerHTML = (d === 0 ? "Сегодня: " : plural(d, "день", "дня", "дней") + " до: ") + esc(same.map((p) => p.name).join(" + ")) + "<small>" + fmt(n.date) + " · открытых задач: " + ot + (same.length > 1 ? " · две площадки в один день" : "") + "</small>"; }
  let h = ""; for (let i = 0; i < 14; i++) { const d = new Date(T0); d.setDate(d.getDate() + i); const s = iso(d);
    const ev = projects.filter((p) => live(p) && (p.date === s || (p.date && p.end_date && p.date < s && p.end_date >= s)));
    const due = tasks.filter((t) => open(t) && t.due === s).length;
    h += '<div class="day' + (d.getDay() % 6 === 0 ? " we" : "") + (i === 0 ? " now" : "") + '"><div class="dn"><span>' + WD[d.getDay()] + "</span><b>" + d.getDate() + "</b></div>" + ev.map((p) => '<div class="ev' + (ev.length > 1 ? " clash" : "") + '" data-open="' + esc(p.id) + '" style="background:' + tcol(p) + '">' + esc(p.name) + "</div>").join("") + (due ? '<div class="td">' + due + " " + plural(due, "дедлайн", "дедлайна", "дедлайнов") + "</div>" : "") + "</div>"; }
  $("#strip").innerHTML = h;
}
function radar() {
  const all = signals(), s = all.filter((x) => !isHidden(x[4])), hid = all.filter((x) => isHidden(x[4]));
  const lim = document.body.classList.contains("mini") ? 6 : 99, mini = document.body.classList.contains("mini");
  const item = (x, h) => '<div class="sig s' + x[0] + (h ? " hid" : "") + '" data-k="' + esc(x[4]) + '"><i></i><div><b>' + esc(x[2]) + "</b>" + (x[3] ? "<span>" + esc(x[3]) + "</span>" : "") + '</div>' +
    (mini ? "" : h ? '<button class="sx back" data-un="' + esc(x[4]) + '">Вернуть</button>' : '<button class="sx" data-dis="' + esc(x[4]) + '" aria-label="Скрыть">×</button>') + "</div>";
  $("#radar").innerHTML = (s.length ? s.slice(0, lim).map((x) => item(x, false)).join("") : '<div class="muted">Ничего не горит' + (hid.length ? "." : ". Проверь, что у задач стоят дедлайны — без них радар слепой.") + "</div>") +
    (hid.length && !mini ? '<button class="hidtoggle" id="hidT">' + (showHidden ? "Свернуть скрытые" : "Скрыто: " + hid.length + " · показать") + "</button>" + (showHidden ? hid.map((x) => item(x, true)).join("") : "") : "");
  const red = s.filter((x) => x[0] === 3).length;
  try { navigator.setAppBadge && (red ? navigator.setAppBadge(red) : navigator.clearAppBadge()); } catch (e) {}
  if (window.pultNative) { const n = $("#ccap").firstChild; window.pultNative.setStatus({ red, items: s.map((x) => ({ s: x[0], t: x[2] + (x[3] ? " — " + x[3] : "") })), next: $("#cnum").textContent + " " + (n ? n.textContent : "") }); }
}
// меню «скрыть»
let disMenu = null;
function closeDis() { if (disMenu) { disMenu.remove(); disMenu = null; } }
$("#radar").addEventListener("click", async (e) => {
  if (e.target.id === "hidT") { showHidden = !showHidden; radar(); return; }
  const un = e.target.closest("[data-un]"); if (un) { const k = un.dataset.un; dismissed = dismissed.filter((x) => x.key !== k); radar(); const { error } = await sb.from("dismissed").delete().eq("key", k); if (error) toast("Не сохранилось: " + error.message); return; }
  const b = e.target.closest("[data-dis]"); if (!b) return; closeDis();
  const k = b.dataset.dis; const m = document.createElement("div"); m.className = "dismenu";
  m.innerHTML = '<button data-u="day">Скрыть на сегодня</button><button data-u="week">Скрыть на неделю</button><button data-u="ever">Больше не показывать</button>';
  b.closest(".sig").appendChild(m); disMenu = m;
  m.addEventListener("click", async (ev) => { const u = ev.target.dataset.u; if (!u) return; ev.stopPropagation(); closeDis();
    let until = null; if (u === "day") until = iso(T0); if (u === "week") { const d = new Date(T0); d.setDate(d.getDate() + 6); until = iso(d); }
    dismissed = dismissed.filter((x) => x.key !== k).concat([{ key: k, until }]); radar();
    const { error } = await sb.from("dismissed").upsert({ key: k, until }, { onConflict: "user_id,key" }); if (error) { toast("Не сохранилось: " + error.message); load(); }
    else toast(u === "ever" ? "Скрыто насовсем — вернуть можно в «Скрыто»" : "Скрыто " + (u === "day" ? "до завтра" : "на неделю")); });
});
document.addEventListener("click", (e) => { if (disMenu && !e.target.closest(".dismenu") && !e.target.closest("[data-dis]")) closeDis(); });

const opts = (arr, sel) => arr.map((o) => "<option" + (o === sel ? " selected" : "") + ">" + esc(o) + "</option>").join("");
function rowHtml(t, withProj) {
  const e = effDue(t), d = days(e), cls = d === null || !open(t) ? "" : d <= 1 ? "r" : d <= 3 ? "a" : "", P = PN(t.project_id);
  const label = withProj ? (P ? '<button class="plink" data-open="' + esc(P.id) + '"><i class="tdot" style="background:' + tcol(P) + '"></i>' + esc(P.name) + "</button>" : "без проекта") : "";
  const hint = t.due ? "" : e ? (withProj ? " · " : "") + "по дате события" : "";
  return '<div class="row' + (open(t) ? "" : " done") + '" data-id="' + esc(t.id) + '"><input type="checkbox" data-f="done"' + (open(t) ? "" : " checked") + ' aria-label="Готово"><div><input class="tt" data-f="title" value="' + esc(t.title) + '"><span class="pj">' + label + esc(hint) + '</span></div><select data-f="status">' + opts(ST, t.status) + '</select><select data-f="priority">' + opts(PR, t.priority) + '</select><input type="date" data-f="due" value="' + esc(t.due || "") + '" aria-label="Дедлайн"><span class="dl ' + cls + '">' + (d === null || !open(t) ? "" : d < 0 ? "−" + -d + " дн" : d === 0 ? "сегодня" : d + " дн") + '</span><button class="x" data-f="del" aria-label="Удалить">×</button>' + (t.note || t._n ? '<textarea class="note" data-f="note" rows="1" placeholder="Заметка">' + esc(t.note || "") + "</textarea>" : "") + "</div>";
}
const pr = (t) => PR.indexOf(t.priority);
const sortTasks = (l) => l.sort((a, b) => (open(b) - open(a)) || ((days(effDue(a)) ?? 9999) - (days(effDue(b)) ?? 9999)) || pr(a) - pr(b));
/* ---------- доска (канбан) ---------- */
const colOf = (t) => (ST.includes(t.status) ? t.status : t.status === "На согласовании" ? "В работе" : "Не начато");
function cardHtml(t, withProj) {
  const e = effDue(t), d = days(e), P = PN(t.project_id), isOpen = open(t);
  const cls = d === null || !isOpen ? "" : d <= 1 ? "r" : d <= 3 ? "a" : "";
  const due = t.due ? (d < 0 ? "просрочено " + -d + " дн" : d === 0 ? "сегодня" : d === 1 ? "завтра" : fmt(t.due)) : "";
  return '<div class="card' + (isOpen ? "" : " cdone") + '" data-id="' + esc(t.id) + '"><div class="ct">' + esc(t.title) + "</div>" +
    '<div class="cm">' + (withProj && P ? '<span class="cp"><i class="tdot" style="background:' + tcol(P) + '"></i>' + esc(P.name) + "</span>" : "") +
    (due ? '<span class="cdue ' + cls + '">' + esc(due) + "</span>" : !isOpen || d === null ? "" : '<span class="cdue soft ' + cls + '">' + (d === 0 ? "день события" : d < 0 ? "" : "до события " + d + " дн") + "</span>") +
    (t.priority === "Высокий" && isOpen ? '<span class="chi">высокий</span>' : "") + (t.note ? '<span class="cnote">✎</span>' : "") + "</div></div>";
}
function boardHtml(list, withProj, projId) {
  return '<div class="board">' + ST.map((st) => {
    let l = sortTasks(list.filter((t) => colOf(t) === st)); const total = l.length;
    if (st === "Готово") l = l.sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || ""))).slice(0, 15);
    return '<div class="col" data-st="' + esc(st) + '"><div class="colh"><b>' + esc(st) + "</b><span>" + total + '</span></div><div class="cards">' +
      (l.length ? l.map((t) => cardHtml(t, withProj)).join("") : '<div class="cempty">Перетащи сюда</div>') +
      (st === "Готово" && total > l.length ? '<div class="cmore">и ещё ' + (total - l.length) + "</div>" : "") +
      "</div>" + (st === "Не начато" ? '<button class="cadd" data-add="' + esc(projId || "") + '">+ Задача</button>' : "") + "</div>";
  }).join("") + "</div>";
}

/* перетаскивание: мышь — сразу, палец — долгое нажатие */
let drag = null;
function noScroll(e) { if (drag && drag.on) e.preventDefault(); }
document.addEventListener("touchmove", noScroll, { passive: false });
document.addEventListener("pointerdown", (e) => {
  const c = e.target.closest(".card"); if (!c || e.button > 0) return;
  drag = { el: c, id: c.dataset.id, x: e.clientX, y: e.clientY, on: false, touch: e.pointerType !== "mouse", pid: e.pointerId };
  if (drag.touch) drag.timer = setTimeout(() => startDrag(e.clientX, e.clientY), 280);
});
function startDrag(x, y) {
  if (!drag || drag.on) return; drag.on = true;
  const r = drag.el.getBoundingClientRect(); drag.dx = x - r.left; drag.dy = y - r.top;
  const g = drag.el.cloneNode(true); g.className = "card ghost"; g.style.width = r.width + "px"; document.body.appendChild(g); drag.ghost = g;
  drag.el.classList.add("dragging"); moveGhost(x, y); try { navigator.vibrate && navigator.vibrate(15); } catch (e) {}
}
function moveGhost(x, y) {
  drag.ghost.style.transform = "translate(" + (x - drag.dx) + "px," + (y - drag.dy) + "px) rotate(2deg)";
  document.querySelectorAll(".col.over").forEach((c) => c.classList.remove("over"));
  const under = document.elementFromPoint(x, y); const col = under && under.closest(".col"); drag.col = col; if (col) col.classList.add("over");
  const b = drag.el.closest(".board"); if (b && b.scrollWidth > b.clientWidth) { const br = b.getBoundingClientRect(); if (x > br.right - 40) b.scrollLeft += 14; else if (x < br.left + 40) b.scrollLeft -= 14; }
}
document.addEventListener("pointermove", (e) => {
  if (!drag || e.pointerId !== drag.pid) return;
  const moved = Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y);
  if (!drag.on) { if (drag.touch) { if (moved > 10) { clearTimeout(drag.timer); drag = null; } return; } if (moved > 6) startDrag(e.clientX, e.clientY); else return; }
  moveGhost(e.clientX, e.clientY);
});
function endDrag(e, cancel) {
  if (!drag || (e && e.pointerId !== drag.pid)) return; clearTimeout(drag.timer);
  const d = drag; drag = null;
  if (!d.on) { if (!cancel && e.type === "pointerup") openEditor(d.id); return; }
  d.ghost.remove(); d.el.classList.remove("dragging"); document.querySelectorAll(".col.over").forEach((c) => c.classList.remove("over"));
  const st = !cancel && d.col && d.col.dataset.st; const t = tasks.find((x) => x.id === d.id);
  if (st && t && colOf(t) !== st) upd("tasks", d.id, { status: st });
}
document.addEventListener("pointerup", (e) => endDrag(e, false));
document.addEventListener("pointercancel", (e) => endDrag(e, true));
document.addEventListener("contextmenu", (e) => { if (e.target.closest(".card")) e.preventDefault(); });

/* редактор задачи */
let edId = null;
function openEditor(id, preset) {
  const t = id ? tasks.find((x) => x.id === id) : null; if (id && !t) return; edId = id;
  $("#edTitle").value = t ? t.title : ""; $("#edDue").value = t ? t.due || "" : "";
  $("#edPr").value = t ? t.priority : "Средний"; $("#edSt").value = t ? colOf(t) : "Не начато"; $("#edNote").value = t ? t.note || "" : "";
  $("#edProj").innerHTML = '<option value="">Без проекта</option>' + projects.filter((p) => live(p) || (t && p.id === t.project_id)).map((p) => '<option value="' + esc(p.id) + '">' + esc(p.name) + "</option>").join("");
  $("#edProj").value = t ? t.project_id || "" : preset || "";
  syncAllQd(); $("#edDel").hidden = !t; $("#edH").textContent = t ? "Задача" : "Новая задача";
  $("#editor").hidden = false; if (!t) setTimeout(() => $("#edTitle").focus(), 50);
}
const closeEditor = () => { $("#editor").hidden = true; edId = null; };
$("#editor").addEventListener("click", (e) => { if (e.target.id === "editor") closeEditor(); });
$("#edCancel").addEventListener("click", closeEditor);
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#editor").hidden) closeEditor(); });
$("#edForm").addEventListener("submit", (e) => { e.preventDefault(); const title = $("#edTitle").value.trim(); if (!title) return;
  const row = { title, due: $("#edDue").value || null, priority: $("#edPr").value, status: $("#edSt").value, note: $("#edNote").value.trim(), project_id: $("#edProj").value || null };
  if (edId) upd("tasks", edId, row); else ins("tasks", row); closeEditor(); });
$("#edDel").addEventListener("click", (e) => { const b = e.currentTarget; if (!edId) return;
  if (b.dataset.c) { del("tasks", edId); closeEditor(); delete b.dataset.c; b.textContent = "Удалить"; } else { b.dataset.c = 1; b.textContent = "Точно удалить?"; setTimeout(() => { delete b.dataset.c; b.textContent = "Удалить"; }, 3000); } });
document.addEventListener("click", (e) => { const a = e.target.closest("[data-add]"); if (a) openEditor(null, a.dataset.add || curP || ""); });

function taskList() {
  const fp = $("#fP").value;
  $("#tasks").innerHTML = boardHtml(tasks.filter((t) => !fp || t.project_id === fp), !fp, fp);
}
function progress(p) { const all = tasks.filter((t) => t.project_id === p.id), done = all.filter((t) => !open(t)).length; return { all: all.length, done, open: all.length - done }; }
function dateRange(p) { return p.date ? fmt(p.date) + (p.end_date && p.end_date !== p.date ? " – " + fmt(p.end_date) : "") : "без даты"; }
function projList() {
  const l = [...projects].sort((a, b) => (live(b) - live(a)) || ((days(a.date) ?? 9999) - (days(b.date) ?? 9999)));
  $("#plist").innerHTML = l.length ? l.map((p) => { const g = progress(p), d = days(p.date);
    return '<div class="pcard' + (live(p) ? "" : " past") + '" data-open="' + esc(p.id) + '" role="button" tabindex="0" style="border-left-color:' + tcol(p) + '"><div class="pc1"><b>' + esc(p.name) + '</b><span>' + esc((p.type || "Личный") + " · " + dateRange(p)) + '</span></div><div class="pc2"><span class="pcnt">' + (g.all ? g.done + "/" + g.all : "нет задач") + '</span>' + (d !== null && d >= 0 && live(p) ? '<span class="pdays">' + (d === 0 ? "сегодня" : d + " дн") + "</span>" : "") + '<i class="pbar"><i style="width:' + (g.all ? Math.round((g.done / g.all) * 100) : 0) + '%"></i></i></div><span class="pgo">›</span></div>'; }).join("") : '<div class="empty">Проектов пока нет. Добавь первый ниже.</div>';
}

/* ---------- карточка проекта ---------- */
let curP = null;
function projView() {
  const p = PN(curP); if (!p) { closeProject(); return; }
  const v = $("#pview"); v.dataset.id = p.id;
  const set = (sel, val) => { const el = v.querySelector(sel); if (el && document.activeElement !== el) el.value = val ?? ""; };
  set('[data-f="name"]', p.name); set('[data-f="type"]', p.type || "Личный"); set('[data-f="date"]', p.date); set('[data-f="end_date"]', p.end_date); set('[data-f="next"]', p.next);
  v.querySelector('[data-f="type"]').style.borderLeftColor = tcol(p);
  const g = progress(p), d = days(p.date);
  $("#pvMeta").innerHTML = '<span class="pvd">' + (d === null ? "Без даты" : d < 0 ? "Прошёл" : d === 0 ? "Сегодня" : "Через " + dn(d)) + '</span><span>Готово ' + g.done + " из " + g.all + '</span><i class="pbar"><i style="width:' + (g.all ? Math.round((g.done / g.all) * 100) : 0) + '%"></i></i>';
  $("#ptasks").innerHTML = boardHtml(tasks.filter((t) => t.project_id === p.id), false, p.id);
}
function openProject(id) { if (!PN(id)) return; curP = id; document.body.classList.add("inproj"); $("#pview").hidden = false; if (location.hash !== "#p-" + id) history.pushState(null, "", "#p-" + id); projView(); window.scrollTo(0, 0); }
function closeProject() { curP = null; document.body.classList.remove("inproj"); $("#pview").hidden = true; if (location.hash.startsWith("#p-")) history.pushState(null, "", location.pathname + location.search); render(); }
function route() { const m = location.hash.match(/^#p-([0-9a-f-]{36})$/); if (m && PN(m[1])) openProject(m[1]); else if (curP) closeProject(); }
window.addEventListener("popstate", route);

function selects() {
  const a = $("#aP").value, f = $("#fP").value;
  $("#aP").innerHTML = '<option value="">Без проекта</option>' + projects.filter(live).map((p) => '<option value="' + esc(p.id) + '"' + (p.id === a ? " selected" : "") + ">" + esc(p.name) + "</option>").join("");
  $("#fP").innerHTML = '<option value="">Все проекты</option>' + projects.map((p) => '<option value="' + esc(p.id) + '"' + (p.id === f ? " selected" : "") + ">" + esc(p.name) + "</option>").join("");
}
function render() {
  const ae = document.activeElement; if (ae && ae.dataset && ae.dataset.dirty) return;
  if (drag && drag.on) { setTimeout(render, 400); return; }
  header(); radar(); selects(); taskList(); projList(); if (curP) projView();
  $("#foot").textContent = "Открыто задач: " + tasks.filter(open).length + " · проектов: " + projects.filter(live).length + " · версия " + APP_VERSION;
}

/* ---------- события ---------- */
const nullify = (f, v) => (["due", "date", "end_date"].includes(f) && !v ? null : v);
function bindTasks(el) {
  el.addEventListener("input", (e) => (e.target.dataset.dirty = 1));
  el.addEventListener("change", (e) => { const r = e.target.closest(".row"); if (!r) return; const f = e.target.dataset.f; delete e.target.dataset.dirty;
    if (f === "done") upd("tasks", r.dataset.id, { status: e.target.checked ? "Готово" : "В работе" });
    else if (f === "title" && !e.target.value.trim()) render();
    else if (f) upd("tasks", r.dataset.id, { [f]: nullify(f, e.target.value.trim()) }); });
  el.addEventListener("click", (e) => { const o = e.target.closest("[data-open]"); if (o) { openProject(o.dataset.open); return; }
    const r = e.target.closest(".row"); if (!r || e.target.dataset.f !== "del") return; const b = e.target;
    if (b.dataset.c) del("tasks", r.dataset.id); else { b.dataset.c = 1; b.textContent = "?"; toast("Нажми ещё раз, чтобы удалить"); setTimeout(() => { delete b.dataset.c; b.textContent = "×"; }, 2500); } });
  el.addEventListener("dblclick", (e) => { const r = e.target.closest(".row"); if (!r || e.target.dataset.f !== "title") return; const t = tasks.find((x) => x.id === r.dataset.id); if (t && !t.note) { t._n = 1; render(); } });
}
bindTasks($("#tasks")); bindTasks($("#ptasks"));
$("#plist").addEventListener("click", (e) => { const c = e.target.closest("[data-open]"); if (c) openProject(c.dataset.open); });
$("#plist").addEventListener("keydown", (e) => { if (e.key === "Enter") { const c = e.target.closest("[data-open]"); if (c) openProject(c.dataset.open); } });
$("#strip").addEventListener("click", (e) => { const c = e.target.closest("[data-open]"); if (c) openProject(c.dataset.open); });
// поля карточки проекта
$("#pview").addEventListener("input", (e) => { if (e.target.closest(".pvhead")) e.target.dataset.dirty = 1; });
$("#pview").addEventListener("change", (e) => { if (!e.target.closest(".pvhead") || !curP) return; const f = e.target.dataset.f; delete e.target.dataset.dirty; if (!f) return;
  const v = e.target.value.trim(); if (f === "name" && !v) { projView(); return; } upd("projects", curP, { [f]: nullify(f, v) }); });
$("#pvBack").addEventListener("click", () => (history.length > 1 && location.hash.startsWith("#p-") ? history.back() : closeProject()));
$("#pvAdd").addEventListener("submit", (e) => { e.preventDefault(); const title = $("#pvT").value.trim(); if (!title || !curP) return;
  ins("tasks", { title, project_id: curP, priority: $("#pvPr").value, due: $("#pvD").value || null }); $("#pvT").value = ""; $("#pvT").focus(); });
$("#pvBulkGo").addEventListener("click", async () => { if (!curP) return; const lines = $("#pvBulk").value.split("\n").map((x) => x.replace(/^\s*([-•*–]|\d+[.)])\s*/, "").trim()).filter(Boolean);
  if (!lines.length) return; const rows = lines.map((title) => ({ title, project_id: curP, priority: $("#pvPr").value }));
  const { data, error } = await sb.from("tasks").insert(rows).select(); if (error) { toast("Не сохранилось: " + error.message); return; }
  tasks.push(...data); $("#pvBulk").value = ""; $("#pvBulkBox").open = false; toast("Добавлено задач: " + data.length); render(); });
$("#pvDel").addEventListener("click", (e) => { const b = e.currentTarget; if (!curP) return;
  if (b.dataset.c) { const id = curP; closeProject(); del("projects", id); } else { b.dataset.c = 1; b.textContent = "Точно удалить? Задачи останутся без проекта"; setTimeout(() => { delete b.dataset.c; b.textContent = "Удалить проект"; }, 3500); } });
$("#addForm").addEventListener("submit", (e) => { e.preventDefault(); const title = $("#aT").value.trim(); if (!title) return;
  ins("tasks", { title, project_id: $("#aP").value || null, priority: $("#aPr").value, due: $("#aD").value || null }); $("#aT").value = ""; $("#aD").value = ""; syncAllQd(); $("#aT").focus(); });
$("#miniAdd").addEventListener("submit", (e) => { e.preventDefault(); const title = $("#mT").value.trim(); if (!title) return; ins("tasks", { title }); $("#mT").value = ""; });
$("#pAdd").addEventListener("submit", (e) => { e.preventDefault(); const name = $("#pN").value.trim(); if (!name) return; ins("projects", { name, type: $("#pT").value, date: $("#pD").value || null, end_date: $("#pE").value || null }).then((p) => p && openProject(p.id)); $("#pN").value = ""; $("#pD").value = ""; $("#pE").value = ""; });
$("#fP").addEventListener("change", taskList);
document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => { view = b.dataset.v; document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("on", x === b)); $("#tasks").hidden = view !== "tasks"; $("#projects").hidden = view !== "projects"; $("#tf").hidden = view !== "tasks"; }));

/* мини-режим (компактное окно-виджет) */
const setMini = (on) => { document.body.classList.toggle("mini", on); if ($("#miniBtn")) $("#miniBtn").textContent = on ? "Полный" : "Мини"; try { localStorage.setItem("pult-mini", on ? "1" : ""); } catch (e) {} if (started) radar(); };
let mini = new URLSearchParams(location.search).has("mini"); try { mini = mini || !!localStorage.getItem("pult-mini"); } catch (e) {}
// на телефоне мини-режим не нужен: экран и так маленький — всегда полный вид
const phone = matchMedia("(pointer: coarse) and (max-width: 900px)").matches;
if (phone) { mini = false; $("#miniBtn").remove(); }
setMini(mini);
$("#miniBtn") && $("#miniBtn").addEventListener("click", () => { const on = !document.body.classList.contains("mini"); setMini(on); if (window.pultNative) window.pultNative.setMini(on); else if (on) try { window.resizeTo(360, 520); } catch (e) {} });
if (window.pultNative) {
  document.body.classList.add("native"); $("#installBtn").remove();
  window.pultNative.onMini((on) => setMini(on));
  window.pultNative.onTick(() => { if (started) { setToday(); load(); } });
  if (document.body.classList.contains("mini")) window.pultNative.setMini(true);
}

/* установка */
let deferred = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e; if ($("#installBtn")) $("#installBtn").hidden = false; });
$("#installBtn") && $("#installBtn").addEventListener("click", async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $("#installBtn").hidden = true; });

setToday();
// без top-level await: если getSession задержится, остальной код всё равно должен работать
sb.auth.getSession().then(({ data: { session } }) => (session ? start() : showAuth())).catch(() => showAuth());
setInterval(() => { if (started) { const d = T0.getDate(); setToday(); if (T0.getDate() !== d) render(); } }, 60000);

/* быстрый выбор дедлайна: Сегодня / Завтра / дата */
function syncQd(box) { const v = box.querySelector('input[type="date"]').value; const t = iso(T0), d1 = new Date(T0); d1.setDate(d1.getDate() + 1); const tm = iso(d1);
  box.querySelectorAll("[data-d]").forEach((b) => b.classList.toggle("on", (b.dataset.d === "0" && v === t) || (b.dataset.d === "1" && v === tm)));
  box.classList.toggle("has", !!v); }
document.addEventListener("click", (e) => { const b = e.target.closest(".qd [data-d]"); if (!b) return; const box = b.closest(".qd"), inp = box.querySelector('input[type="date"]');
  if (b.dataset.d === "x") inp.value = ""; else { const d = new Date(T0); d.setDate(d.getDate() + Number(b.dataset.d)); inp.value = iso(d); }
  syncQd(box); });
document.addEventListener("input", (e) => { const box = e.target.closest(".qd"); if (box) syncQd(box); });
function syncAllQd() { document.querySelectorAll(".qd").forEach(syncQd); }
