import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

const ST = ["Не начато", "Запрошено", "В работе", "На согласовании", "Готово"];
const PR = ["Высокий", "Средний", "Низкий"];
const TYPES = ["Координация", "Помощь", "Личный"];
const TC = { "Личный": "#2fae62", "Координация": "#ff8a1f", "Помощь": "#ffc933" };
const tcol = (p) => TC[(p && p.type) || "Координация"] || TC["Координация"];
const STG = ["Заявка/Обновления", "КП в процессе", "Обратная связь", "Подготовка", "Закрытие", "Проведено"];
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

let tasks = [], projects = [], view = "tasks", channel = null;
const PN = (id) => projects.find((p) => p.id === id);
const live = (p) => p && p.stage !== "Проведено";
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
  const [p, t] = await Promise.all([sb.from("projects").select("*").order("created_at"), sb.from("tasks").select("*").order("created_at")]);
  if (p.error || t.error) { $("#sync").className = "sync err"; toast("Нет связи с базой: " + (p.error || t.error).message); return; }
  projects = p.data; tasks = t.data; $("#sync").className = "sync ok"; render();
}
let started = false;
async function start() {
  if (started) return; started = true;
  $("#auth").hidden = true; $("#app").hidden = false; setToday();
  await load();
  channel = sb.channel("pult").on("postgres_changes", { event: "*", schema: "public", table: "tasks" }, sched)
    .on("postgres_changes", { event: "*", schema: "public", table: "projects" }, sched).subscribe();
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
  (table === "tasks" ? tasks : projects).push(data); render();
}
async function del(table, id) {
  if (table === "tasks") tasks = tasks.filter((x) => x.id !== id); else projects = projects.filter((x) => x.id !== id);
  render(); const { error } = await sb.from(table).delete().eq("id", id); if (error) { toast("Не удалилось: " + error.message); load(); }
}

/* ---------- радар ---------- */
function signals() {
  const out = [];
  tasks.filter(open).forEach((t) => { const d = days(t.due); if (d === null) return;
    if (d < 0) out.push([3, d, "Просрочено на " + dn(-d) + ": " + t.title, (PN(t.project_id) || {}).name || ""]);
    else if (d <= 1) out.push([3, d, (d === 0 ? "Сегодня" : "Завтра") + " дедлайн: " + t.title, (PN(t.project_id) || {}).name || ""]);
    else if (d <= 2) out.push([2, d, "Послезавтра дедлайн: " + t.title, (PN(t.project_id) || {}).name || ""]); });
  const byDate = {};
  projects.filter(live).forEach((p) => { const d = days(p.date);
    if (d === null) { if (p.stage === "Подготовка") out.push([1, 999, p.name + ": нет даты", p.next || "Проект в подготовке без даты"]); return; }
    if (d < 0) return; (byDate[p.date] = byDate[p.date] || []).push(p);
    const ot = tasks.filter((t) => open(t) && t.project_id === p.id), ns = ot.filter((t) => t.status === "Не начато").length;
    if (d <= 30 && !tasks.some((t) => t.project_id === p.id)) out.push([d <= 7 ? 3 : 2, d, p.name + ": до события " + dn(d) + ", а задач нет", "Либо проект ведётся в голове, либо он брошен"]);
    else if (d <= 7 && ot.length && (ns >= 3 || d <= 3)) out.push([3, d, p.name + ": " + dn(d) + ", открыто " + ot.length + ", не начато " + ns, ""]);
    else if (d <= 14 && ot.length) out.push([2, d, p.name + ": " + dn(d) + ", открыто " + ot.length, ns ? "Не начато: " + ns : ""]); });
  Object.values(byDate).filter((a) => a.length > 1).forEach((a) => out.push([3, days(a[0].date), "Два события в один день, " + fmt(a[0].date) + ": " + a.map((p) => p.name).join(" и "), "Нужен второй ответственный на площадку"]));
  return out.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
}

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
    h += '<div class="day' + (d.getDay() % 6 === 0 ? " we" : "") + (i === 0 ? " now" : "") + '"><div class="dn"><span>' + WD[d.getDay()] + "</span><b>" + d.getDate() + "</b></div>" + ev.map((p) => '<div class="ev' + (ev.length > 1 ? " clash" : "") + '" style="background:' + tcol(p) + '">' + esc(p.name) + "</div>").join("") + (due ? '<div class="td">' + due + " " + plural(due, "дедлайн", "дедлайна", "дедлайнов") + "</div>" : "") + "</div>"; }
  $("#strip").innerHTML = h;
}
function radar() { const s = signals(); const lim = document.body.classList.contains("mini") ? 6 : 99;
  $("#radar").innerHTML = s.length ? s.slice(0, lim).map((x) => '<div class="sig s' + x[0] + '"><i></i><div><b>' + esc(x[2]) + "</b>" + (x[3] ? "<span>" + esc(x[3]) + "</span>" : "") + "</div></div>").join("") : '<div class="muted">Ничего не горит. Проверь, что у задач стоят дедлайны — без них радар слепой.</div>';
  const red = s.filter((x) => x[0] === 3).length;
  try { navigator.setAppBadge && (red ? navigator.setAppBadge(red) : navigator.clearAppBadge()); } catch (e) {}
  if (window.pultNative) { const n = $("#ccap").firstChild; window.pultNative.setStatus({ red, items: s.map((x) => ({ s: x[0], t: x[2] + (x[3] ? " — " + x[3] : "") })), next: $("#cnum").textContent + " " + (n ? n.textContent : "") }); } }
const opts = (arr, sel) => arr.map((o) => "<option" + (o === sel ? " selected" : "") + ">" + esc(o) + "</option>").join("");
function taskList() {
  const fp = $("#fP").value, fd = $("#fDone").checked, pr = (t) => PR.indexOf(t.priority);
  const l = tasks.filter((t) => (fd || open(t)) && (!fp || t.project_id === fp));
  l.sort((a, b) => (open(b) - open(a)) || ((days(effDue(a)) ?? 9999) - (days(effDue(b)) ?? 9999)) || pr(a) - pr(b));
  if (!l.length) { $("#tasks").innerHTML = '<div class="empty">' + (tasks.length ? "По этому фильтру задач нет." : "Задач пока нет. Добавь первую сверху.") + "</div>"; return; }
  $("#tasks").innerHTML = l.map((t) => { const e = effDue(t), d = days(e), cls = d === null || !open(t) ? "" : d <= 1 ? "r" : d <= 3 ? "a" : "";
    return '<div class="row' + (open(t) ? "" : " done") + '" data-id="' + esc(t.id) + '"><input type="checkbox" data-f="done"' + (open(t) ? "" : " checked") + ' aria-label="Готово"><div><input class="tt" data-f="title" value="' + esc(t.title) + '"><span class="pj">' + (PN(t.project_id) ? '<i class="tdot" style="background:' + tcol(PN(t.project_id)) + '"></i>' : "") + esc(PN(t.project_id) ? PN(t.project_id).name + " · " + (PN(t.project_id).type || "Координация") : "без проекта") + (t.due ? "" : e ? " · по дате события" : "") + '</span></div><select data-f="status">' + opts(ST, t.status) + '</select><select data-f="priority">' + opts(PR, t.priority) + '</select><input type="date" data-f="due" value="' + esc(t.due || "") + '" aria-label="Дедлайн"><span class="dl ' + cls + '">' + (d === null ? "" : d < 0 ? "−" + -d + " дн" : d === 0 ? "сегодня" : d + " дн") + '</span><button class="x" data-f="del" aria-label="Удалить">×</button>' + (t.note || t._n ? '<textarea class="note" data-f="note" rows="1" placeholder="Заметка">' + esc(t.note || "") + "</textarea>" : "") + "</div>"; }).join("");
}
function projList() {
  const l = [...projects].sort((a, b) => (live(b) - live(a)) || ((days(a.date) ?? 9999) - (days(b.date) ?? 9999)));
  $("#plist").innerHTML = l.length ? l.map((p) => '<div class="pf" data-id="' + esc(p.id) + '"><input class="tt" data-f="name" value="' + esc(p.name) + '"><input type="date" data-f="date" value="' + esc(p.date || "") + '" aria-label="Дата начала" title="Дата начала"><input type="date" data-f="end_date" value="' + esc(p.end_date || "") + '" aria-label="Дата окончания" title="Дата окончания (если больше одного дня)"><select data-f="type" aria-label="Тип" class="tsel" style="border-left:6px solid ' + tcol(p) + '">' + opts(TYPES, p.type) + '</select><select data-f="stage">' + opts(STG, p.stage) + '</select><input data-f="next" value="' + esc(p.next || "") + '" placeholder="Следующий шаг"><button class="x" data-f="del" aria-label="Удалить">×</button></div>').join("") : '<div class="empty">Проектов пока нет.</div>';
}
function selects() {
  const a = $("#aP").value, f = $("#fP").value;
  $("#aP").innerHTML = '<option value="">Без проекта</option>' + projects.filter(live).map((p) => '<option value="' + esc(p.id) + '"' + (p.id === a ? " selected" : "") + ">" + esc(p.name) + "</option>").join("");
  $("#fP").innerHTML = '<option value="">Все проекты</option>' + projects.map((p) => '<option value="' + esc(p.id) + '"' + (p.id === f ? " selected" : "") + ">" + esc(p.name) + "</option>").join("");
}
function render() {
  const ae = document.activeElement; if (ae && ae.dataset && ae.dataset.dirty) return;
  header(); radar(); selects(); taskList(); projList();
  $("#foot").textContent = "Открыто задач: " + tasks.filter(open).length + " · проектов: " + projects.filter(live).length;
}

/* ---------- события ---------- */
const nullify = (f, v) => (["due", "date", "end_date"].includes(f) && !v ? null : v);
$("#tasks").addEventListener("input", (e) => (e.target.dataset.dirty = 1));
$("#tasks").addEventListener("change", (e) => { const r = e.target.closest(".row"); if (!r) return; const f = e.target.dataset.f; delete e.target.dataset.dirty;
  if (f === "done") upd("tasks", r.dataset.id, { status: e.target.checked ? "Готово" : "В работе" });
  else if (f === "title" && !e.target.value.trim()) render();
  else if (f) upd("tasks", r.dataset.id, { [f]: nullify(f, e.target.value.trim()) }); });
$("#tasks").addEventListener("click", (e) => { const r = e.target.closest(".row"); if (!r || e.target.dataset.f !== "del") return; const b = e.target;
  if (b.dataset.c) del("tasks", r.dataset.id); else { b.dataset.c = 1; b.textContent = "?"; toast("Нажми ещё раз, чтобы удалить"); setTimeout(() => { delete b.dataset.c; b.textContent = "×"; }, 2500); } });
$("#tasks").addEventListener("dblclick", (e) => { const r = e.target.closest(".row"); if (!r || e.target.dataset.f !== "title") return; const t = tasks.find((x) => x.id === r.dataset.id); if (t && !t.note) { t._n = 1; taskList(); } });
$("#plist").addEventListener("input", (e) => (e.target.dataset.dirty = 1));
$("#plist").addEventListener("change", (e) => { const r = e.target.closest(".pf"); if (!r) return; const f = e.target.dataset.f; delete e.target.dataset.dirty; if (!f) return;
  const v = e.target.value.trim(); if (f === "name" && !v) { render(); return; } upd("projects", r.dataset.id, { [f]: nullify(f, v) }); });
$("#plist").addEventListener("click", (e) => { const r = e.target.closest(".pf"); if (!r || e.target.dataset.f !== "del") return; const b = e.target;
  if (b.dataset.c) del("projects", r.dataset.id); else { b.dataset.c = 1; b.textContent = "?"; toast("Ещё раз — удалить проект (задачи останутся)"); setTimeout(() => { delete b.dataset.c; b.textContent = "×"; }, 2500); } });
$("#addForm").addEventListener("submit", (e) => { e.preventDefault(); const title = $("#aT").value.trim(); if (!title) return;
  ins("tasks", { title, project_id: $("#aP").value || null, priority: $("#aPr").value, due: $("#aD").value || null }); $("#aT").value = ""; $("#aD").value = ""; $("#aT").focus(); });
$("#miniAdd").addEventListener("submit", (e) => { e.preventDefault(); const title = $("#mT").value.trim(); if (!title) return; ins("tasks", { title }); $("#mT").value = ""; });
$("#pAdd").addEventListener("submit", (e) => { e.preventDefault(); const name = $("#pN").value.trim(); if (!name) return; ins("projects", { name, type: $("#pT").value, date: $("#pD").value || null, end_date: $("#pE").value || null }); $("#pN").value = ""; $("#pD").value = ""; $("#pE").value = ""; });
$("#fP").addEventListener("change", taskList); $("#fDone").addEventListener("change", taskList);
document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => { view = b.dataset.v; document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("on", x === b)); $("#tasks").hidden = view !== "tasks"; $("#projects").hidden = view !== "projects"; $("#tf").style.visibility = view === "tasks" ? "visible" : "hidden"; }));

/* мини-режим (компактное окно-виджет) */
const setMini = (on) => { document.body.classList.toggle("mini", on); $("#miniBtn").textContent = on ? "Полный" : "Мини"; try { localStorage.setItem("pult-mini", on ? "1" : ""); } catch (e) {} if (started) radar(); };
let mini = new URLSearchParams(location.search).has("mini"); try { mini = mini || !!localStorage.getItem("pult-mini"); } catch (e) {}
setMini(mini);
$("#miniBtn").addEventListener("click", () => { const on = !document.body.classList.contains("mini"); setMini(on); if (window.pultNative) window.pultNative.setMini(on); else if (on) try { window.resizeTo(360, 520); } catch (e) {} });
if (window.pultNative) {
  document.body.classList.add("native"); $("#installBtn").remove();
  window.pultNative.onMini((on) => setMini(on));
  window.pultNative.onTick(() => { if (started) { setToday(); load(); } });
  if (document.body.classList.contains("mini")) window.pultNative.setMini(true);
}

/* установка */
let deferred = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e; $("#installBtn").hidden = false; });
$("#installBtn").addEventListener("click", async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $("#installBtn").hidden = true; });

setToday();
const { data: { session } } = await sb.auth.getSession();
session ? start() : showAuth();
setInterval(() => { if (started) { const d = T0.getDate(); setToday(); if (T0.getDate() !== d) render(); } }, 60000);
