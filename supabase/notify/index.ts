// Пульт → Telegram. Режимы: setup (найти чат после /start), digest (утренняя сводка), alerts (всё, что горит).
// Вызывается только по расписанию из базы: проверяем секрет из notify_config.
import { createClient } from "jsr:@supabase/supabase-js@2";
import ICAL from "npm:ical.js@2.2.1";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") || "";
const ICS_URL = Deno.env.get("GCAL_ICS_URL") || "";
const APP = "https://effremvibe.github.io/tasks/";
const MON = ["янв","фев","мар","апр","мая","июн","июл","авг","сен","окт","ноя","дек"];
const WD = ["воскресенье","понедельник","вторник","среда","четверг","пятница","суббота"];

const esc = (s: string) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));
const plural = (n: number, a: string, b: string, c: string) => { n = Math.abs(n); const m = n % 10, h = n % 100; return m == 1 && h != 11 ? a : m >= 2 && m <= 4 && (h < 10 || h >= 20) ? b : c; };
const dn = (n: number) => n + " " + plural(n, "день", "дня", "дней");
// сегодня по Алматы
function todayAlmaty() { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Almaty", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }
const T = () => { const [y, m, d] = todayAlmaty().split("-").map(Number); return Date.UTC(y, m - 1, d); };
const days = (s: string | null) => { if (!s) return null; const [y, m, d] = s.slice(0, 10).split("-").map(Number); return Math.round((Date.UTC(y, m - 1, d) - T()) / 864e5); };
const fmt = (s: string) => { const [, m, d] = s.split("-").map(Number); return d + " " + MON[m - 1]; };

/* ---------- календарь (секретная iCal-ссылка Google Calendar) ---------- */
type Ev = { title: string; start: number; end: number; allDay: boolean; location: string };
const dayStart = (iso: string) => Date.parse(iso + "T00:00:00+05:00");
const hhmm = (ms: number) => new Date(ms + 5 * 3600e3).toISOString().slice(11, 16);
const addDays = (iso: string, n: number) => new Date(dayStart(iso) + n * 864e5 + 5 * 3600e3).toISOString().slice(0, 10);
async function calendarEvents(fromISO: string, toISO: string): Promise<Ev[] | null> {
  if (!ICS_URL) return null;
  try {
    const r = await fetch(ICS_URL); if (!r.ok) return null;
    const comp = new ICAL.Component(ICAL.parse(await r.text()));
    const from = dayStart(fromISO), to = dayStart(toISO), out: Ev[] = [];
    const ms = (t: any) => (t.isDate ? dayStart(t.toString()) : t.toJSDate().getTime());
    for (const ve of comp.getAllSubcomponents("vevent")) {
      if (ve.getFirstPropertyValue("status") === "CANCELLED") continue;
      const ev = new ICAL.Event(ve);
      const push = (st: any, en: any) => { const s = ms(st), e = en ? ms(en) : s + 3600e3; if (e > from && s < to) out.push({ title: ev.summary || "Без названия", start: s, end: e, allDay: !!st.isDate, location: ev.location || "" }); };
      if (ev.isRecurring()) { const it = ev.iterator(); let n, g = 0; while ((n = it.next()) && g++ < 3000) { const d = ev.getOccurrenceDetails(n); if (ms(d.startDate) >= to) break; push(d.startDate, d.endDate); } }
      else push(ev.startDate, ev.endDate);
    }
    return out.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start);
  } catch (_e) { return null; }
}
function dayLines(evs: Ev[], iso: string) {
  const s = dayStart(iso), e = s + 864e5;
  return evs.filter((x) => x.end > s && x.start < e).map((x) => {
    let when = x.allDay ? "весь день" : x.start < s ? (x.end < e ? "до " + hhmm(x.end) : "весь день") : hhmm(x.start) + (x.end > x.start && x.end <= e ? "–" + hhmm(x.end) : "");
    return "• <b>" + when + "</b> " + esc(x.title) + (x.location ? " · " + esc(x.location) : "");
  });
}

async function tg(method: string, body: Record<string, unknown>) {
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return await r.json();
}
const send = (chat_id: number, text: string) => tg("sendMessage", { chat_id, text, parse_mode: "HTML", disable_web_page_preview: true });

type P = { id: string; name: string; date: string | null; end_date: string | null; type: string | null };
type Tk = { id: string; title: string; project_id: string | null; status: string; priority: string; due: string | null };

function analyse(projects: P[], tasks: Tk[]) {
  const PN = (id: string | null) => projects.find((p) => p.id === id);
  const open = (t: Tk) => t.status !== "Готово";
  const live = (p: P) => { const e = days(p.end_date || p.date); return e === null || e >= 0; };
  const sig: { s: number; d: number; key: string; text: string }[] = [];
  tasks.filter(open).forEach((t) => { const d = days(t.due); if (d === null) return; const pn = PN(t.project_id)?.name;
    const tail = pn ? ` <i>(${esc(pn)})</i>` : ""; const k = `due:${t.id}:${t.due}`;
    if (d < 0) sig.push({ s: 3, d, key: k, text: `Просрочено на ${dn(-d)}: ${esc(t.title)}${tail}` });
    else if (d === 0) sig.push({ s: 3, d, key: k, text: `Сегодня дедлайн: ${esc(t.title)}${tail}` });
    else if (d === 1) sig.push({ s: 3, d, key: k, text: `Завтра дедлайн: ${esc(t.title)}${tail}` });
    else if (d === 2) sig.push({ s: 2, d, key: k, text: `Послезавтра дедлайн: ${esc(t.title)}${tail}` }); });
  const byDate: Record<string, P[]> = {};
  projects.filter(live).forEach((p) => { const d = days(p.date); if (d === null || d < 0) return; (byDate[p.date!] ||= []).push(p);
    const ot = tasks.filter((t) => open(t) && t.project_id === p.id), ns = ot.filter((t) => t.status === "Не начато").length;
    if (d <= 30 && !tasks.some((t) => t.project_id === p.id)) sig.push({ s: d <= 7 ? 3 : 2, d, key: `empty:${p.id}:${p.date}`, text: `${esc(p.name)}: до события ${dn(d)}, а задач нет` });
    else if (d <= 7 && ot.length && (ns >= 3 || d <= 3)) sig.push({ s: 3, d, key: `proj:${p.id}:${p.date}:3`, text: `${esc(p.name)}: ${dn(d)}, открыто ${ot.length}, не начато ${ns}` });
    else if (d <= 14 && ot.length) sig.push({ s: 2, d, key: `proj:${p.id}:${p.date}:2`, text: `${esc(p.name)}: ${dn(d)}, открыто ${ot.length}` }); });
  Object.values(byDate).filter((a) => a.length > 1).forEach((a) => sig.push({ s: 3, d: days(a[0].date)!, key: `clash:${a[0].date}`, text: `Два события в один день, ${fmt(a[0].date!)}: ${a.map((p) => esc(p.name)).join(" и ")}` }));
  sig.sort((a, b) => b.s - a.s || a.d - b.d);
  const up = projects.filter((p) => live(p) && days(p.date) !== null && days(p.date)! >= 0).sort((a, b) => days(a.date)! - days(b.date)!);
  return { sig, up, open: tasks.filter(open), PN };
}

Deno.serve(async (req) => {
  const { data: cfg } = await sb.from("notify_config").select("*").eq("id", 1).single();
  if (!cfg || req.headers.get("x-cron-secret") !== cfg.cron_secret) return new Response("forbidden", { status: 403 });
  if (!TOKEN) return Response.json({ ok: false, error: "TELEGRAM_BOT_TOKEN не задан" });
  const mode = new URL(req.url).searchParams.get("mode") || "alerts";

  if (mode === "setup") {
    const u = await tg("getUpdates", { limit: 50 });
    if (!u.ok) return Response.json({ ok: false, error: u.description });
    const msgs = (u.result || []).map((x: any) => x.message).filter((m: any) => m && m.chat && m.chat.type === "private");
    const last = msgs[msgs.length - 1];
    if (!last) return Response.json({ ok: false, error: "Нет сообщений боту — нажми Start в Telegram" });
    await sb.from("notify_config").update({ chat_id: last.chat.id, updated_at: new Date().toISOString() }).eq("id", 1);
    await send(last.chat.id, "Пульт подключён ✅\nСводка — в 10:00, напоминания о том, что горит, — каждый час днём.");
    return Response.json({ ok: true, chat: last.chat.first_name || last.chat.username || "ok" });
  }
  if (!cfg.chat_id) return Response.json({ ok: false, error: "чат не подключён" });

  if (!cfg.owner) return Response.json({ ok: false, error: "не задан владелец" });
  // только данные владельца бота: у других аккаунтов свои задачи, им в этот чат нельзя
  const [{ data: projects }, { data: tasks }, { data: dz }] = await Promise.all([sb.from("projects").select("id,name,date,end_date,type").eq("user_id", cfg.owner), sb.from("tasks").select("id,title,project_id,status,priority,due").eq("user_id", cfg.owner), sb.from("dismissed").select("key,until").eq("user_id", cfg.owner)]);
  const a = analyse((projects || []) as P[], (tasks || []) as Tk[]);
  const today = todayAlmaty();
  // то, что скрыто в радаре приложения, бот тоже не присылает
  const hidden = new Set((dz || []).filter((x: any) => !x.until || x.until >= today).map((x: any) => x.key));
  a.sig = a.sig.filter((x) => !hidden.has(x.key));

  if (mode === "digest") {
    const wd = WD[new Date(T()).getUTCDay()];
    const lines: string[] = [`<b>Доброе утро. ${wd[0].toUpperCase() + wd.slice(1)}, ${fmt(today)}</b>`];
    const evs = await calendarEvents(today, addDays(today, 2));
    if (evs) { const t0 = dayLines(evs, today), t1 = dayLines(evs, addDays(today, 1));
      lines.push("", "📅 <b>Сегодня</b>", ...(t0.length ? t0 : ["• встреч нет"]), "", "📅 <b>Завтра</b>", ...(t1.length ? t1 : ["• встреч нет"]), ""); }
    const n = a.up[0];
    if (n) { const d = days(n.date)!; const same = a.up.filter((p) => p.date === n.date); lines.push(`${d === 0 ? "Сегодня" : "Через " + dn(d)}: ${same.map((p) => esc(p.name)).join(" + ")}`); }
    const reds = a.sig.filter((x) => x.s === 3), ambers = a.sig.filter((x) => x.s === 2);
    if (reds.length) lines.push("", "🔴 <b>Горит</b>", ...reds.slice(0, 8).map((x) => "• " + x.text));
    if (ambers.length) lines.push("", "🟡 <b>Скоро</b>", ...ambers.slice(0, 6).map((x) => "• " + x.text));
    if (!reds.length && !ambers.length) lines.push("", "Ничего не горит.");
    const cnt = (st: string) => a.open.filter((t) => t.status === st).length;
    lines.push("", `Не начато ${cnt("Не начато")} · Запрошено ${cnt("Запрошено")} · В работе ${cnt("В работе")}`, `<a href="${APP}">Открыть Пульт</a>`);
    await send(cfg.chat_id, lines.join("\n"));
    return Response.json({ ok: true, reds: reds.length, calendar: evs ? evs.length : "нет ссылки или ошибка" });
  }

  // alerts: каждый запуск напоминает обо всём, что горит прямо сейчас (повторяет, пока не решено)
  const reds = a.sig.filter((x) => x.s === 3);
  if (!reds.length) return Response.json({ ok: true, sent: 0 });
  await send(cfg.chat_id, [`🔴 <b>Пульт: горит ${reds.length}</b>`, ...reds.slice(0, 10).map((x) => "• " + x.text), reds.length > 10 ? `и ещё ${reds.length - 10}` : "", `<a href="${APP}">Открыть</a>`].filter(Boolean).join("\n"));
  return Response.json({ ok: true, sent: reds.length });
});
