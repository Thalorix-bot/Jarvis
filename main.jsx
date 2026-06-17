import React, { useState, useEffect, useMemo } from "react";
import {
  LayoutGrid,
  Wallet,
  Repeat,
  CalendarDays,
  ShoppingCart,
  Utensils,
  Activity,
  Flame,
  Dumbbell,
  Moon,
  PiggyBank,
  Plus,
  Trash2,
  Check,
  ChevronLeft,
  ChevronRight,
  ArrowUpRight,
  ArrowDownRight,
  Settings,
  Camera,
  Loader2,
  X,
  Sparkles,
  MessageSquare,
  Star,
  CalendarClock,
  NotebookPen,
  Calculator,
} from "lucide-react";

// ---------- storage helpers ----------
const KEYS = {
  tx: "tally:transactions",
  subs: "tally:subscriptions",
  events: "tally:events",
  shifts: "tally:shifts2",
  buylist: "tally:buylist",
  food: "tally:food",
  checkins: "tally:checkins",
  habits: "tally:habits",
  habitlog: "tally:habitlog",
  lifts: "tally:lifts",
  sleep: "tally:sleep",
  savings: "tally:savings",
  coachlog: "tally:coachlog",
  coachmem: "tally:coachmem",
  ratings: "tally:ratings",
  photos: "tally:photos",
  skin: "tally:skin",
  supps: "tally:supps",
  calc: "tally:calc",
  templates: "tally:templates",
  dayplans: "tally:dayplans",
  plandefaults: "tally:plandefaults",
  intake: "tally:intake",
  daylog: "tally:daylog",
  settings: "tally:settings",
};

// ---- storage adapter -------------------------------------------------------
// Picks the best persistent store available, in order:
//   • Claude artifact sandbox → window.storage (this preview)
//   • Real website / installed PWA → IndexedDB (high capacity, offline, holds photos)
//   • Older browsers → localStorage   • Nothing → in-memory (session only)
// The artifact path is first, so this preview is unaffected; once deployed it
// automatically uses IndexedDB and data persists with no code changes.
const memStore = {};
function makeIDBBackend() {
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open("jarvis-db", 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains("kv")) r.result.createObjectStore("kv"); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const run = (mode, fn) => open().then((db) => new Promise((res, rej) => {
    const t = db.transaction("kv", mode);
    const req = fn(t.objectStore("kv"));
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  }));
  return {
    kind: "idb",
    async get(k) { try { const v = await run("readonly", (s) => s.get(k)); return v == null ? null : v; } catch { return null; } },
    async set(k, v) { try { await run("readwrite", (s) => s.put(v, k)); } catch { /* ignore */ } },
    async remove(k) { try { await run("readwrite", (s) => s.delete(k)); } catch { /* ignore */ } },
  };
}
const storageBackend = (() => {
  if (typeof window !== "undefined" && window.storage && typeof window.storage.get === "function") {
    return {
      kind: "artifact",
      async get(k) { const r = await window.storage.get(k); return r && r.value != null ? r.value : null; },
      async set(k, v) { await window.storage.set(k, v); },
      async remove(k) { try { await window.storage.delete(k); } catch { /* ignore */ } },
    };
  }
  if (typeof indexedDB !== "undefined") {
    try { return makeIDBBackend(); } catch { /* fall through */ }
  }
  if (typeof window !== "undefined" && window.localStorage) {
    return {
      kind: "local",
      async get(k) { try { return window.localStorage.getItem(k); } catch { return null; } },
      async set(k, v) { try { window.localStorage.setItem(k, v); } catch { /* quota */ } },
      async remove(k) { try { window.localStorage.removeItem(k); } catch { /* ignore */ } },
    };
  }
  return {
    kind: "memory",
    async get(k) { return k in memStore ? memStore[k] : null; },
    async set(k, v) { memStore[k] = v; },
    async remove(k) { delete memStore[k]; },
  };
})();
const hasStore = storageBackend.kind !== "memory";

// Debounced writer: coalesces rapid writes to the same key so logging never janks,
// and flushes everything when the page is hidden/closed so nothing is lost.
const _pendingWrites = new Map();
const _writeTimers = new Map();
function _flushKey(key) {
  if (_writeTimers.has(key)) { clearTimeout(_writeTimers.get(key)); _writeTimers.delete(key); }
  if (!_pendingWrites.has(key)) return;
  const str = _pendingWrites.get(key); _pendingWrites.delete(key);
  storageBackend.set(key, str);
}
function scheduleWrite(key, str) {
  _pendingWrites.set(key, str);
  if (_writeTimers.has(key)) clearTimeout(_writeTimers.get(key));
  _writeTimers.set(key, setTimeout(() => _flushKey(key), 180));
}
function flushAllWrites() { for (const key of Array.from(_pendingWrites.keys())) _flushKey(key); }
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushAllWrites);
  window.addEventListener("visibilitychange", () => { if (typeof document !== "undefined" && document.visibilityState === "hidden") flushAllWrites(); });
}

async function loadList(key) {
  try { const v = await storageBackend.get(key); return v ? JSON.parse(v) : []; } catch { return []; }
}
async function saveList(key, value) {
  try { scheduleWrite(key, JSON.stringify(value)); } catch { /* ignore */ }
}
async function loadObject(key) {
  try { const v = await storageBackend.get(key); return v ? JSON.parse(v) : {}; } catch { return {}; }
}
async function loadSettings() {
  try {
    const v = await storageBackend.get(KEYS.settings);
    const o = v ? JSON.parse(v) : {};
    // keep every saved field (theme, personality, coachRates, …) and backfill core defaults
    return { ...o, currency: o.currency || "EUR", foodBudget: o.foodBudget ?? 320, goalWeight: o.goalWeight ?? 80 };
  } catch {
    return { currency: "EUR", foodBudget: 320, goalWeight: 80 };
  }
}
async function loadShifts() {
  try { const v = await storageBackend.get(KEYS.shifts); return v ? JSON.parse(v) : {}; } catch { return {}; }
}

// Progress-photo images are stored one-per-key and loaded lazily, so the gallery
// never holds every full image in memory and there's no single-key size ceiling.
const PHOTO_IMG_PREFIX = "tally:photoimg:";
async function loadPhotoImage(id) { try { return await storageBackend.get(PHOTO_IMG_PREFIX + id); } catch { return null; } }
async function savePhotoImage(id, dataUrl) { try { await storageBackend.set(PHOTO_IMG_PREFIX + id, dataUrl); } catch { /* ignore */ } }
async function removePhotoImage(id) { try { await storageBackend.remove(PHOTO_IMG_PREFIX + id); } catch { /* ignore */ } }
const photoCache = new Map();

// ---- AI endpoint -----------------------------------------------------------
// The artifact sandbox handles auth for direct calls. In production, stand up a
// tiny backend that injects your Anthropic key and set window.JARVIS_AI_URL (or
// edit APP.aiEndpoint) to point here — every model call below flows through it.
const APP = {
  name: "Jarvis",
  aiEndpoint: (typeof window !== "undefined" && window.JARVIS_AI_URL) || "https://api.anthropic.com/v1/messages",
  aiModel: "claude-sonnet-4-6",
};
// Every model call flows through here. Adds a hard timeout (so a flaky connection
// never hangs a spinner forever) and a couple of backoff retries on transient
// failures (network blips, rate limits, 5xx). Callers are unchanged — they still
// get a Response and check res.ok, or catch a thrown error.
async function aiFetch(payload, { timeoutMs = 45000, retries = 2 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(APP.aiEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: APP.aiModel, ...payload }),
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (timer) clearTimeout(timer);
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        lastErr = new Error(`api-${res.status}`);
        await new Promise((r) => setTimeout(r, 600 * Math.pow(2, attempt)));
        continue;
      }
      return res;
    } catch (e) {
      if (timer) clearTimeout(timer);
      lastErr = e;
      if (attempt < retries) { await new Promise((r) => setTimeout(r, 600 * Math.pow(2, attempt))); continue; }
      throw e;
    }
  }
  throw lastErr;
}

// ---------- utils ----------
const uid = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

// Downscale a chosen image to <=maxDim px and re-encode as JPEG base64 (keeps API
// payloads small and normalises phone formats). Falls back to raw bytes if canvas fails.
function imageToBase64(file, maxDim = 1024) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("read-failed"));
    reader.onload = () => {
      const dataUrl = reader.result;
      const img = new Image();
      img.onload = () => {
        try {
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w; canvas.height = h;
          canvas.getContext("2d").drawImage(img, 0, 0, w, h);
          const out = canvas.toDataURL("image/jpeg", 0.85);
          resolve({ data: out.split(",")[1], mediaType: "image/jpeg" });
        } catch (e) {
          // Fallback: send original bytes if a supported type
          const m = /^data:(image\/(jpeg|png|gif|webp));base64,/.exec(dataUrl);
          if (m) resolve({ data: dataUrl.split(",")[1], mediaType: m[1] });
          else reject(new Error("unsupported-format"));
        }
      };
      img.onerror = () => {
        const m = /^data:(image\/(jpeg|png|gif|webp));base64,/.exec(dataUrl);
        if (m) resolve({ data: dataUrl.split(",")[1], mediaType: m[1] });
        else reject(new Error("unsupported-format"));
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

// Ask the vision model to score acne/breakout severity from a face photo, kindly and
// objectively, so the trend (not any single day) tells you whether things are clearing.
// Returns { score, redness, count, note } where score 0 = clear, 10 = severe.
async function estimateSkinScore({ data, mediaType }) {
  const prompt =
    "You're helping someone gently track their acne over time from a face photo, as part of a skincare routine. " +
    "Assess the CURRENT breakout severity objectively but kindly — the point is to see the trend across weeks, not to judge. " +
    'Respond with ONLY JSON, no markdown: {"score":<0-10, 0 = completely clear skin, 10 = severe widespread inflammation>,"redness":<0-10>,"count":<approx number of visible blemishes as an integer>,"note":"<one short, supportive, factual line, max 16 words>"}. ' +
    "Never be harsh about appearance; keep the note encouraging and matter-of-fact.";
  const res = await aiFetch({
    max_tokens: 400,
    messages: [{ role: "user", content: [
      { type: "image", source: { type: "base64", media_type: mediaType, data } },
      { type: "text", text: prompt },
    ] }],
  });
  if (!res.ok) throw new Error(`api-${res.status}`);
  const json = await res.json();
  const text = (json.content || []).filter((b) => b.type === "text").map((b) => b.text).join("").trim();
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a === -1 || b === -1) throw new Error("parse");
  const p = JSON.parse(text.slice(a, b + 1));
  const clamp10 = (v) => Math.max(0, Math.min(10, Math.round(Number(v) || 0)));
  return { score: clamp10(p.score), redness: clamp10(p.redness), count: Math.max(0, Math.round(Number(p.count) || 0)), note: String(p.note || "").slice(0, 120) };
}
async function estimateMealMacros({ data, mediaType }) {
  const prompt =
    "You are a sports-nutrition estimator. Estimate the TOTAL calories and protein (grams) " +
    "for the full portion of food visible in this photo. Account for visible oils, sauces, and sides. " +
    "Respond with ONLY a JSON object, no markdown, no backticks, no preamble, in exactly this shape: " +
    '{"food": "<short name>", "kcal": <integer>, "protein": <integer grams>, "confidence": "low"|"medium"|"high", "note": "<one short assumption, max 12 words>"}. ' +
    'If no food is visible, return {"food":"","kcal":0,"protein":0,"confidence":"low","note":"No food detected"}.';
  const res = await aiFetch({
    max_tokens: 1000,
    messages: [{
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: mediaType, data } },
        { type: "text", text: prompt },
      ],
    }],
  });
  if (!res.ok) throw new Error(`api-${res.status}`);
  const json = await res.json();
  const text = (json.content || []).filter((b) => b.type === "text").map((b) => b.text).join("").trim();
  const clean = text.replace(/```json/gi, "").replace(/```/g, "").trim();
  const start = clean.indexOf("{"), end = clean.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("parse-failed");
  const parsed = JSON.parse(clean.slice(start, end + 1));
  return {
    food: String(parsed.food || "").slice(0, 60),
    kcal: Math.max(0, Math.round(Number(parsed.kcal) || 0)),
    protein: Math.max(0, Math.round(Number(parsed.protein) || 0)),
    confidence: ["low", "medium", "high"].includes(parsed.confidence) ? parsed.confidence : "low",
    note: String(parsed.note || "").slice(0, 90),
  };
}

// Local-date string (NOT toISOString, which is UTC and mislabels late-night logs in Tallinn)
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const monthLabel = (d) =>
  d.toLocaleDateString("en-GB", { month: "long", year: "numeric" });

function fmt(amount, currency) {
  const n = Number(amount) || 0;
  try {
    return new Intl.NumberFormat("et-EE", {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    return `${n.toFixed(2)} ${currency}`;
  }
}

function monthlyEquiv(sub) {
  const c = Number(sub.cost) || 0;
  if (sub.cycle === "yearly") return c / 12;
  if (sub.cycle === "weekly") return (c * 52) / 12;
  return c; // monthly
}

const EXP_CATS = ["Food", "Home", "Transport", "Health", "Fun", "Other"];
const INC_CATS = ["Salary", "Coaching", "Freelance", "Other"];
const SUB_CATS = ["Software", "Media", "Utilities", "Membership", "Hardware", "Other"];

// Keyword rules for auto-sorting pasted entries (incl. some Estonian terms).
const INCOME_RULES = [
  { cat: "Salary", kw: ["salary", "wage", "paycheck", "payroll", "palk", "töötasu", "tootasu"] },
  { cat: "Coaching", kw: ["coaching", "coach", "treener"] },
  { cat: "Freelance", kw: ["freelance", "invoice", "arve", "client", "contract"] },
  { cat: "Other", kw: ["refund", "reimburse", "deposit", "bonus", "cashback", "sold", "income", "tagasi"] },
];
const EXPENSE_RULES = [
  { cat: "Food", kw: ["grocer", "rimi", "maxima", "prisma", "lidl", "selver", "coop", "food", "lunch", "dinner", "breakfast", "restaurant", "cafe", "café", "coffee", "kohvik", "snack", "wolt", "mcdonald", "kebab", "pizza", "sushi", "burger", "bakery", "toidu", "supermarket", "beer", "wine", "alcohol", "drinks"] },
  { cat: "Transport", kw: ["uber", "taxi", "bus", "train", "rong", "fuel", "petrol", "diesel", "gas station", "parking", "transport", "ühistransport", "metro", "tram", "flight", "lennuk", "ticket", "scooter", "bolt"] },
  { cat: "Health", kw: ["pharmacy", "apotheka", "benu", "apteek", "minoxidil", "finasteride", "supplement", "gym", "fitness", "protein", "creatine", "vitamin", "collagen", "doctor", "dentist", "clinic", "skincare", "cerave", "spf", "panoxyl", "differin", "medicine", "tervis", "iherb", "gosupps"] },
  { cat: "Home", kw: ["rent", "üür", "uur", "electric", "elekter", "water", "vesi", "internet", "phone", "mobile", "telia", "elisa", "furniture", "ikea", "cleaning", "household", "kodu", "heating", "utilit", "insurance"] },
  { cat: "Fun", kw: ["cinema", "movie", "game", "steam", "spotify", "netflix", "youtube", "disney", "concert", "club", "hobby", "book", "gift", "travel", "vacation", "holiday", "entertain"] },
];
function classifyTx(desc) {
  const d = (desc || "").toLowerCase();
  for (const r of INCOME_RULES) if (r.kw.some((k) => d.includes(k))) return { type: "income", category: r.cat };
  for (const r of EXPENSE_RULES) if (r.kw.some((k) => d.includes(k))) return { type: "expense", category: r.cat };
  return { type: "expense", category: "Other" };
}
function parseAmount(raw) {
  let s = String(raw).replace(/[^\d.,]/g, "");
  if (!s) return NaN;
  const hasC = s.includes(","), hasD = s.includes(".");
  if (hasC && hasD) {
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (hasC) {
    const parts = s.split(",");
    s = parts[parts.length - 1].length <= 2 ? parts.slice(0, -1).join("") + "." + parts[parts.length - 1] : s.replace(/,/g, "");
  }
  const n = parseFloat(s);
  return isNaN(n) ? NaN : n;
}
// Parse pasted text (one entry per line) into draft transactions, auto-categorised.
function parseBulkTx(text) {
  const out = [];
  (text || "").split(/\r?\n/).forEach((line) => {
    let raw = line.replace(/\t/g, " ").trim();
    if (!raw) return;
    let date = null;
    let m = raw.match(/^(\d{4}-\d{2}-\d{2})\b/);
    if (m) { date = m[1]; raw = raw.slice(m[0].length).trim(); }
    else if ((m = raw.match(/^(\d{1,2})[.\/](\d{1,2})(?:[.\/](\d{2,4}))?\b/))) {
      const dd = m[1].padStart(2, "0"), mm = m[2].padStart(2, "0");
      let yy = m[3] || String(new Date().getFullYear()); if (yy.length === 2) yy = "20" + yy;
      date = `${yy}-${mm}-${dd}`; raw = raw.slice(m[0].length).trim();
    }
    const neg = /(^|\s)[-(]\s?\d/.test(raw) || /\bDR\b/i.test(raw);
    const pos = /(^|\s)\+\s?\d/.test(raw) || /\bCR\b/i.test(raw);
    raw = raw.replace(/\b(eur|usd|gbp|euro|dollars?|pounds?|dr|cr)\b/gi, " ").replace(/[€$£()]/g, " ");
    const tokens = raw.match(/\d[\d .,]*\d|\d/g) || [];
    if (!tokens.length) return;
    const amtTok = tokens.find((t) => /[.,]\d{1,2}$/.test(t.trim())) || tokens[tokens.length - 1];
    const amount = parseAmount(amtTok);
    if (isNaN(amount) || amount === 0) return;
    let desc = raw.replace(amtTok, " ").replace(/\s+/g, " ").replace(/^[\s.,;:+-]+|[\s.,;:+-]+$/g, "").trim();
    const cls = classifyTx(desc);
    const type = pos ? "income" : neg ? "expense" : cls.type;
    if (!desc) desc = type === "income" ? "Income" : "Expense";
    const category = type === cls.type ? cls.category : "Other";
    out.push({ id: uid(), type, desc, category, amount: Math.abs(amount), date: date || todayStr() });
  });
  return out;
}

// ---------- schedule config ----------
const SHIFT_TYPES = {
  off:    { label: "Off / Rest", short: "Rest", color: "#A99A88", time: "" },
  s24:    { label: "24h shift", short: "24h", color: "#6E8E5E", time: "07:30 → 07:30" },
  s12:    { label: "12h day shift", short: "12h", color: "#7BA39A", time: "07:30 → 19:30" },
  night:  { label: "Night shift", short: "Night", color: "#8587A8", time: "19:30 → 07:30" },
  post:   { label: "Post-shift recovery", short: "Recover", color: "#B5A0BC", time: "home 07:30" },
  oncall: { label: "On-call", short: "On-call", color: "#C2934A", time: "ready to go in" },
};

const TAGCOLORS = {
  skin: "#C2934A", supp: "#7BA39A", gym: "#6E8E5E",
  meal: "#C0654A", work: "#8A5E38", sleep: "#8587A8", mind: "#9C8A7A",
};

const ROUTINES = {
  off: [
    { time: "08:30", tag: "sleep", text: "Sleep in — your one full day, so bank the extra recovery. Daylight + 500ml water on waking" },
    { time: "09:00", tag: "skin", text: "AM skincare: cleanser → Vit C → moisturiser → SPF" },
    { time: "09:20", tag: "meal", text: "Big high-protein breakfast + D3+K2, Zinc, Omega-3" },
    { time: "11:00", tag: "gym", text: "Biggest gym session of the week — chest & shoulders priority; protein shake straight after" },
    { time: "13:00", tag: "supp", text: "Lunch + midday stack: Creatine 5g, Collagen 10g + Vit C" },
    { time: "15:00", tag: "meal", text: "Meal-prep for the week — cook protein for your Sun/Tue/Thu shifts so you never under-eat on shift" },
    { time: "18:00", tag: "meal", text: "Protein-led dinner, eaten earlyish (170g+ total for the day)" },
    { time: "21:00", tag: "mind", text: "Screens down, lights dim — start the wind-down" },
    { time: "21:45", tag: "skin", text: "PM skincare: retinol (alt nights) / niacinamide + heavy moisturiser; mewing" },
    { time: "22:15", tag: "sleep", text: "Sleep stack: PS100, glycine, silk mask, mouth tape" },
    { time: "22:45", tag: "sleep", text: "Lights out — Sunday's a shift day, so don't push it too late tonight" },
  ],
  s24: [
    { time: "06:00", tag: "sleep", text: "Wake after an early night — you went to bed knowing today's a 24h. Daylight + water" },
    { time: "06:15", tag: "skin", text: "AM skincare, big breakfast + supplements" },
    { time: "07:30", tag: "work", text: "Shift starts — Tallinna Sadam valvekeskus (07:30 → 07:30)" },
    { time: "10:00", tag: "mind", text: "Hydrate + walk the floor / light mobility" },
    { time: "13:00", tag: "supp", text: "Packed lunch + midday stack (Creatine, Collagen)" },
    { time: "14:00", tag: "mind", text: "Last coffee — none after, so tomorrow's recovery sleep stays intact" },
    { time: "19:00", tag: "meal", text: "Dinner on shift — keep protein up" },
    { time: "21:00", tag: "skin", text: "PM skincare during downtime; mewing" },
    { time: "23:00", tag: "sleep", text: "Bank sleep whenever the shift allows — even short blocks protect tomorrow" },
    { time: "—", tag: "gym", text: "No gym today — tomorrow is recovery" },
  ],
  post: [
    { time: "07:30", tag: "skin", text: "Home. Light skincare, 500ml water, no caffeine" },
    { time: "08:00", tag: "supp", text: "Light breakfast + supplements" },
    { time: "08:30", tag: "sleep", text: "Recovery sleep — dark, cool room, mask + mouth tape + earplugs. Aim 5–6h, this is the priority" },
    { time: "14:30", tag: "mind", text: "Wake — daylight + water, midday stack, proper meal" },
    { time: "16:00", tag: "mind", text: "Easy walk to reset your rhythm — no hard training today" },
    { time: "19:30", tag: "meal", text: "Protein-led dinner" },
    { time: "21:00", tag: "skin", text: "PM skincare; mewing" },
    { time: "21:30", tag: "mind", text: "Wind down, screens off" },
    { time: "22:00", tag: "sleep", text: "Sleep stack + bed by ~22:00 — you're up at 06:00 for tomorrow's shift (except Fri → Sat off, sleep in then)" },
  ],
  s12: [
    { time: "06:15", tag: "skin", text: "Wake, AM skincare, breakfast + supplements" },
    { time: "07:30", tag: "work", text: "Day shift starts (07:30 → 19:30)" },
    { time: "13:00", tag: "supp", text: "Packed lunch + midday stack" },
    { time: "14:00", tag: "mind", text: "Last caffeine of the day" },
    { time: "19:30", tag: "work", text: "Home" },
    { time: "20:00", tag: "meal", text: "Protein-led dinner" },
    { time: "20:45", tag: "gym", text: "Optional light gym if energy's there, otherwise rest" },
    { time: "21:45", tag: "skin", text: "PM skincare; mewing. Screens down" },
    { time: "22:30", tag: "sleep", text: "Sleep stack — protect a full ~8h" },
  ],
  night: [
    { time: "12:30", tag: "skin", text: "Wake, AM skincare (shifted), big meal + supplements" },
    { time: "14:30", tag: "gym", text: "Gym — main session, done before the shift" },
    { time: "16:30", tag: "meal", text: "Pre-shift meal + midday stack" },
    { time: "17:00", tag: "sleep", text: "90-min nap before nights — dark room, mask" },
    { time: "18:45", tag: "mind", text: "Up, hydrate, head in" },
    { time: "19:30", tag: "work", text: "Night shift starts (19:30 → 07:30)" },
    { time: "23:00", tag: "skin", text: "PM skincare during downtime; mewing" },
    { time: "03:00", tag: "mind", text: "Hydrate, stay sharp — short nap if allowed" },
  ],
  oncall: [
    { time: "07:45", tag: "skin", text: "Wake, daylight + water, AM skincare, breakfast + supplements" },
    { time: "10:00", tag: "gym", text: "Gym if you're clear — stay reachable" },
    { time: "12:30", tag: "supp", text: "Lunch + midday stack" },
    { time: "14:00", tag: "mind", text: "Last caffeine of the day" },
    { time: "18:00", tag: "meal", text: "Protein-led dinner" },
    { time: "21:45", tag: "skin", text: "PM skincare; mewing. Wind down" },
    { time: "22:30", tag: "sleep", text: "Sleep stack — aim ~9h" },
  ],
};

// You work 24h shifts every Sunday, Tuesday, Thursday. The day after each (Mon/Wed/Fri)
// is a recovery day; Saturday is your one full day off.
const WORK_DAYS = [0, 2, 4]; // Sun, Tue, Thu (JS getDay: Sun=0 … Sat=6)
function patternType(dateStr) {
  const d = new Date(dateStr + "T00:00:00");
  const dow = d.getDay();
  if (WORK_DAYS.includes(dow)) return "s24";
  const prev = (dow + 6) % 7;
  if (WORK_DAYS.includes(prev)) return "post";
  return "off";
}

const JUNE_EVENTS = [
  { id: "seed-trainer", title: "Trainer exam", date: "2026-06-08", time: "12:00", notes: "" },
  { id: "seed-exam", title: "School exam", date: "2026-06-11", time: "12:00", notes: "until 13:00" },
  { id: "seed-lecture", title: "Job lecture", date: "2026-06-11", time: "13:00", notes: "until 15:00" },
  { id: "seed-grad", title: "School graduation", date: "2026-06-19", time: "", notes: "Big day" },
];

// The list we settled on across earlier chats — best source + approx EUR cost for each.
const DEFAULT_BUYLIST = [
  { id: "b-mino", name: "Kirkland Minoxidil 5% (6-month)", place: "GoSupps.com", cost: 37, note: "Top priority · incl. shipping", done: false },
  { id: "b-fin", name: "Finasteride 1mg", place: "Hi-Doctor.ai teleconsult", cost: 25, note: "Top priority · €25 consult + ~€15–20/mo at apteek", done: false },
  { id: "b-barber", name: "Barber visit", place: "Local barber", cost: 20, note: "Biggest instant visual win — do this week", done: false },
  { id: "b-brow", name: "Eyebrow threading", place: "Local salon", cost: 7, note: "Quick win — do this week", done: false },
  { id: "b-elta", name: "EltaMD UV Clear SPF 46", place: "iHerb", cost: 44, note: "Daily SPF — tinted version", done: false },
  { id: "b-panoxyl", name: "PanOxyl 10% Body Wash", place: "iHerb", cost: 10, note: "Body acne", done: false },
  { id: "b-clay", name: "Uppercut Deluxe Clay 70g", place: "Amazon.de", cost: 20, note: "Hair styling", done: false },
  { id: "b-hismile", name: "Hismile PAP+ Whitening Strips", place: "eu.hismileteeth.com", cost: 30, note: "Teeth", done: false },
  { id: "b-mask", name: "Alaska Bear silk sleep mask", place: "Amazon.de", cost: 12, note: "Sleep stack", done: false },
  { id: "b-tape", name: "Mouth tape", place: "Amazon.de", cost: 10, note: "Sleep stack · avoid 3M Micropore", done: false },
  { id: "b-ps100", name: "Jarrow PS100 (Phosphatidylserine)", place: "iHerb", cost: 28, note: "Sleep stack", done: false },
  { id: "b-glycine", name: "NOW Foods Glycine", place: "iHerb", cost: 13, note: "Sleep stack", done: false },
  { id: "b-core", name: "D3+K2, Zinc, Omega-3", place: "iHerb (or ICONFIT at apteek)", cost: 30, note: "Core supplements · cheaper per unit on iHerb", done: false },
  { id: "b-stamp", name: "Derma stamp", place: "Amazon.de", cost: 12, note: "Deferred to ~wk 10–12, once acne clears", done: false },
  { id: "b-ghkcu", name: "The Ordinary Multi-Peptide + Copper Peptides 1%", place: "The Ordinary EU", cost: 33, note: "Deferred to ~wk 10–12 (GHK-Cu)", done: false },
];

const pad2 = (n) => String(n).padStart(2, "0");
const dstr = (y, m, d) => `${y}-${pad2(m + 1)}-${pad2(d)}`;

// ---------- food config ----------
const FOOD_CATS = ["Groceries", "Eating out", "Snacks", "Other"];
const MACRO_TARGET = { kcal: 3100, protein: 185 };

// A muscle-gain plan tuned to ~3,100 kcal / 185g+ protein using cheap Estonian staples.
const MEAL_PLAN = [
  { id: "m1", name: "Breakfast", when: "Morning / pre-shift", kcal: 760, protein: 48,
    foods: "80g oats + 300ml milk, 1 banana, 20g peanut butter, 1 scoop whey (or 3 eggs)" },
  { id: "m2", name: "Mid-morning", when: "Easy to pack for a shift", kcal: 360, protein: 32,
    foods: "200g kohupiim / quark + berries + honey, small handful of nuts" },
  { id: "m3", name: "Lunch", when: "Packed — prep on Saturday", kcal: 720, protein: 55,
    foods: "200g chicken breast + 100g rice (dry) + mixed veg + 1 tbsp olive oil" },
  { id: "m4", name: "Dinner", when: "Home or on shift", kcal: 700, protein: 46,
    foods: "200g salmon or lean minced beef + 300g potatoes + big salad" },
  { id: "m5", name: "Before bed", when: "Slow protein overnight", kcal: 300, protein: 26,
    foods: "200g skyr or cottage cheese + 15g peanut butter" },
  { id: "m6", name: "Across the day", when: "Sip between meals", kcal: 250, protein: 16,
    foods: "500ml kefir or milk + water toward your 3L target" },
];

const PROTEIN_STAPLES = "Cheapest protein per € in Estonia: kohupiim & kodujuust (quark/curd), eggs, chicken thigh/breast, minced turkey, herring, skyr, milk & kefir, oats, rye bread.";

// ---------- habits ----------
const DEFAULT_HABITS = [
  { id: "h-minox-am", name: "Minoxidil (AM)" },
  { id: "h-minox-pm", name: "Minoxidil (PM)" },
  { id: "h-fin", name: "Finasteride" },
  { id: "h-spf", name: "SPF" },
  { id: "h-creatine", name: "Creatine 5g" },
  { id: "h-protein", name: "Hit protein target" },
  { id: "h-skin", name: "PM skincare" },
];

function lastNDates(n) {
  const arr = [];
  const t = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(t); d.setDate(t.getDate() - i);
    arr.push(dstr(d.getFullYear(), d.getMonth(), d.getDate()));
  }
  return arr;
}
function streakOf(habitId, log) {
  let s = 0;
  const t = new Date();
  let start = (log[todayStr()] && log[todayStr()][habitId]) ? 0 : 1;
  for (let i = start; ; i++) {
    const d = new Date(t); d.setDate(t.getDate() - i);
    const k = dstr(d.getFullYear(), d.getMonth(), d.getDate());
    if (log[k] && log[k][habitId]) s++; else break;
  }
  return s;
}

// ---------- workout ----------
const WORKOUT_SPLIT = [
  { day: "Push A", focus: "Chest & shoulders", lifts: "Barbell bench, Overhead press, Incline DB press, Lateral raises, Triceps" },
  { day: "Pull", focus: "Back & biceps", lifts: "Barbell row, Pull-ups, Face pulls, Curls" },
  { day: "Legs", focus: "Lower body", lifts: "Squat, Romanian deadlift, Leg press, Calf raises" },
  { day: "Push B", focus: "Chest & shoulders (volume)", lifts: "Incline bench, Arnold press, Cable fly, Lateral raises, Rear delts" },
  { day: "Upper / arms", focus: "Weak-point polish", lifts: "Weighted dips, DB shoulder press, Lateral raises, Arms" },
];
// Lifts that drive your chest/shoulder priority — track the top weight for each.
const KEY_LIFTS = ["Barbell bench", "Overhead press", "Incline DB press", "Weighted dip", "Lateral raise"];

// Comprehensive exercise library, grouped by muscle. The log input is free-text —
// these are only suggestions, and each logged exercise is tagged for the bests board.
const EXERCISE_GROUPS = {
  Chest: ["Barbell bench", "Incline barbell bench", "Decline barbell bench", "Dumbbell bench press", "Incline DB press", "Decline DB press", "Machine chest press", "Smith machine bench", "Weighted dip", "Chest dip", "Cable fly", "Low-to-high cable fly", "High-to-low cable fly", "Pec deck", "Dumbbell fly", "Incline dumbbell fly", "Push-up", "Weighted push-up", "Svend press"],
  Shoulders: ["Overhead press", "Seated barbell press", "Seated DB shoulder press", "Standing DB press", "Machine shoulder press", "Smith machine press", "Arnold press", "Push press", "Lateral raise", "Cable lateral raise", "Machine lateral raise", "Leaning lateral raise", "Front raise", "Cable front raise", "Rear delt fly", "Reverse pec deck", "Face pull", "Upright row", "Landmine press"],
  Back: ["Deadlift", "Rack pull", "Pull-up", "Chin-up", "Weighted pull-up", "Lat pulldown", "Close-grip pulldown", "Neutral-grip pulldown", "Barbell row", "Pendlay row", "Dumbbell row", "Seated cable row", "T-bar row", "Chest-supported row", "Machine row", "Meadows row", "Straight-arm pulldown", "Shrug", "Dumbbell shrug", "Back extension", "Rack chin"],
  Legs: ["Back squat", "Front squat", "High-bar squat", "Hack squat", "Goblet squat", "Leg press", "Romanian deadlift", "Stiff-leg deadlift", "Sumo deadlift", "Bulgarian split squat", "Walking lunge", "Reverse lunge", "Step-up", "Leg extension", "Lying leg curl", "Seated leg curl", "Hip thrust", "Glute bridge", "Standing calf raise", "Seated calf raise", "Leg press calf raise"],
  Arms: ["Barbell curl", "EZ-bar curl", "Dumbbell curl", "Hammer curl", "Incline DB curl", "Preacher curl", "Cable curl", "Concentration curl", "Spider curl", "Close-grip bench", "Skullcrusher", "Triceps pushdown", "Rope pushdown", "Overhead triceps extension", "Overhead rope extension", "Triceps dip", "Triceps kickback", "Wrist curl", "Reverse wrist curl"],
  Core: ["Hanging leg raise", "Hanging knee raise", "Cable crunch", "Ab wheel rollout", "Weighted plank", "Weighted sit-up", "Russian twist", "Decline sit-up", "Toes-to-bar", "Pallof press"],
};
const GROUP_ORDER = ["Chest", "Shoulders", "Back", "Legs", "Arms", "Core"];
const EXERCISE_LIBRARY = GROUP_ORDER.flatMap((g) => EXERCISE_GROUPS[g]);
const EXERCISE_MUSCLE = (() => {
  const m = {};
  GROUP_ORDER.forEach((g) => EXERCISE_GROUPS[g].forEach((ex) => { m[ex.toLowerCase()] = g; }));
  return m;
})();

const THEMES = [
  { id: "operator", name: "Operator", swatches: ["#5AC8D6", "#54C98C", "#E2AC54", "#0A0E14"] },
  { id: "cafe", name: "Café", swatches: ["#A6764B", "#6E8E5E", "#C0654A", "#F3ECE0"] },
  { id: "noir", name: "Noir", swatches: ["#28D45F", "#F2553F", "#3FD06A", "#0A0D0B"] },
  { id: "valentine", name: "Valentine", swatches: ["#D6517A", "#E04C6B", "#B264B8", "#FFF0F4"] },
];

const SLEEP_QUALITY = [
  { v: 5, label: "Great", color: "#6E8E5E" },
  { v: 4, label: "Good", color: "#9BB07A" },
  { v: 3, label: "OK", color: "#C2934A" },
  { v: 2, label: "Poor", color: "#CC8A52" },
  { v: 1, label: "Bad", color: "#C0654A" },
];

const DEFAULT_SAVINGS = [
  { id: "s-hair", name: "Hair-loss treatment fund (1 yr)", target: 260, saved: 0, note: "Finasteride + minoxidil refills" },
];

/* =====================================================================
   INTELLIGENCE ENGINE — constants, migrations, selectors, command parser
   All selectors are pure: (stores) -> decision object. No storage writes.
   ===================================================================== */

const SCHEMA_VERSION = 2;
const TARGETS = { kcalMin: 3000, kcalMax: 3200, kcal: 3100, protein: 170, weeklyWorkouts: 5, sleepGoal: 7.5 };

function addDays(ds, n) { const d = new Date(ds + "T00:00:00"); d.setDate(d.getDate() + n); return dstr(d.getFullYear(), d.getMonth(), d.getDate()); }
const clamp01 = (v) => Math.max(0, Math.min(1, v));

// v1 -> v2 migration tables (additive only; never deletes user data)
const BUY_ROI = {
  "b-mino":    { impact: "high", evidence: "strong",   urgency: "now" },
  "b-fin":     { impact: "high", evidence: "strong",   urgency: "now" },
  "b-barber":  { impact: "high", evidence: "strong",   urgency: "now" },
  "b-brow":    { impact: "high", evidence: "strong",   urgency: "now" },
  "b-elta":    { impact: "high", evidence: "strong",   urgency: "now" },
  "b-panoxyl": { impact: "high", evidence: "strong",   urgency: "now" },
  "b-core":    { impact: "high", evidence: "strong",   urgency: "now" },
  "b-mask":    { impact: "med",  evidence: "moderate", urgency: "soon" },
  "b-tape":    { impact: "med",  evidence: "moderate", urgency: "soon" },
  "b-ps100":   { impact: "med",  evidence: "moderate", urgency: "soon" },
  "b-glycine": { impact: "med",  evidence: "moderate", urgency: "soon" },
  "b-clay":    { impact: "med",  evidence: "moderate", urgency: "soon" },
  "b-hismile": { impact: "med",  evidence: "moderate", urgency: "soon" },
  "b-stamp":   { impact: "med",  evidence: "moderate", urgency: "deferred", reason: "Acne control first (~wk 10–12)" },
  "b-ghkcu":   { impact: "med",  evidence: "weak",     urgency: "deferred", reason: "Acne control first (~wk 10–12)" },
};
const HABIT_META = {
  "h-minox-am": { weight: 2, group: "hair" }, "h-minox-pm": { weight: 2, group: "hair" },
  "h-fin": { weight: 2, group: "hair" }, "h-spf": { weight: 1, group: "skin" },
  "h-skin": { weight: 1, group: "skin" }, "h-panoxyl": { weight: 1, group: "skin" },
  "h-creatine": { weight: 1, group: "training" }, "h-protein": { weight: 1, group: "training" },
};
function migrateBuylist(items) {
  return items.map((it) => it.impact ? it : { ...it, impact: "med", evidence: "moderate", urgency: "soon", ...(BUY_ROI[it.id] || {}) });
}
function migrateHabits(items) {
  let out = items.map((h) => h.group ? h : { ...h, weight: (HABIT_META[h.id] || {}).weight || 1, group: (HABIT_META[h.id] || {}).group || "other" });
  if (!out.find((h) => h.id === "h-panoxyl")) out = [...out, { id: "h-panoxyl", name: "PanOxyl body wash", weight: 1, group: "skin" }];
  return out;
}

const TONES = {
  s24: "Survive clean. No hero moves today.",
  post: "Sleep first, ego later.",
  off: "This is your build day. Use it.",
  s12: "Keep it clean and repeatable.",
  night: "Control the rhythm before the night controls you.",
  oncall: "Stay prepared, not scattered.",
};

function getReadiness({ sleep, shifts, lifts }) {
  const today = todayStr();
  const tType = shifts[today] || patternType(today);
  const yd = addDays(today, -1);
  const last = [...sleep].sort((a, b) => b.date.localeCompare(a.date))[0];
  let level = 3; const reasons = [];
  if (tType === "post") { level = 0; reasons.push("Post-shift day — recovery is the work."); }
  else {
    if (!last) { level = Math.min(level, 2); reasons.push("No sleep logged — capped at moderate."); }
    else {
      if (last.hours < 6) { level -= 1; reasons.push(`Only ${last.hours}h sleep last night.`); }
      if ((last.quality || 3) <= 2) { level -= 1; reasons.push("Sleep quality was poor."); }
    }
    if (tType === "s24") { level = Math.min(level, 1); reasons.push("24h shift today — no hard gym."); }
    if (tType === "night") { level = Math.min(level, 2); reasons.push("Night shift — train before it, only if fresh."); }
    if (lifts.some((l) => l.date === yd) && last && last.hours < 7) { level -= 1; reasons.push("Trained yesterday on short sleep."); }
  }
  level = Math.max(0, Math.min(3, level));
  const labels = ["Recovery only. No ego lifting.", "Light only.", "Moderate session.", "Hard training allowed."];
  let nap = null, caffeine = "Last caffeine by 14:00.";
  if (tType === "night") { nap = "90-minute nap before 17:00 — mandatory."; caffeine = "Caffeine OK early in the shift; cut by ~02:00."; }
  if (tType === "post") { nap = "Protect the 08:30 recovery sleep block."; caffeine = "No caffeine today."; }
  if (tType === "s24") caffeine = "Last caffeine by 14:00 so tomorrow's recovery sleep stays intact.";
  if (reasons.length === 0) reasons.push("Sleep and schedule are clear.");
  return { level, label: labels[level], reasons, nap, caffeine, todayType: tType };
}

function getNutritionStatus({ intake, daylog, checkins, lifts, shifts }) {
  const today = todayStr();
  const dl = daylog[today] || {};
  const rows = intake.filter((r) => r.date === today);
  const kcal = rows.reduce((a, r) => a + (Number(r.kcal) || 0), 0);
  const prot = rows.reduce((a, r) => a + (Number(r.protein) || 0), 0);
  const hasData = rows.length > 0 || dl.proteinHit || dl.caloriesHit;
  const proteinDone = !!dl.proteinHit || prot >= TARGETS.protein;
  const kcalDone = !!dl.caloriesHit || kcal >= TARGETS.kcalMin;
  const kcalGap = Math.max(0, TARGETS.kcal - kcal);
  const protGap = Math.max(0, TARGETS.protein - prot);
  // Bottleneck: weight flat >=14 days while training is consistent
  const sorted = [...checkins].filter((c) => c.weight != null).sort((a, b) => a.date.localeCompare(b.date));
  let bottleneck = false;
  if (sorted.length >= 2) {
    const last = sorted[sorted.length - 1];
    const older = sorted.filter((c) => addDays(c.date, 14) <= last.date).pop();
    if (older) {
      const days14 = lastNDates(14);
      const sessions = new Set(lifts.filter((l) => days14.includes(l.date)).map((l) => l.date)).size;
      if (Math.abs(last.weight - older.weight) < 0.5 && sessions >= 8) bottleneck = true;
    }
  }
  const tm = addDays(today, 1);
  const tmType = shifts[tm] || patternType(tm);
  const prepWarning = (tmType === "s24" && !dl.mealPrep) ? "Tomorrow is a 24h shift. Prep portable calories tonight." : null;
  let verdict, line;
  if (bottleneck) { verdict = "bottleneck"; line = "Weight has been flat for 2+ weeks while training is consistent. Food is the bottleneck."; }
  else if (!hasData) { verdict = "unknown"; line = "Not logged today. Unknown is the enemy — log one number."; }
  else if (kcalDone && proteinDone) { verdict = "clear"; line = "Calories and protein are handled. Nothing to fix here today."; }
  else if (proteinDone && !kcalDone) { verdict = "gap"; line = `Protein is fine; calories are the gap${kcal > 0 ? ` — ${kcalGap} kcal behind` : ""}. Eat before optimizing.`; }
  else { verdict = "gap"; line = kcal > 0 ? `${kcalGap} kcal and ${protGap}g protein still to close today.` : "Protein and calories still open today."; }
  return { verdict, line, kcal: hasData ? kcal : null, prot: hasData ? prot : null, kcalDone, proteinDone, kcalGap, protGap, prepWarning, mealPrep: !!dl.mealPrep };
}

function getAppearanceStatus({ habits, habitlog, buylist }) {
  const today = todayStr();
  const days = lastNDates(7);
  const hair = habits.filter((h) => h.group === "hair");
  const skin = habits.filter((h) => h.group === "skin");
  const rate = (list) => {
    if (!list.length) return null;
    let done = 0, total = 0, any = false;
    days.forEach((d) => list.forEach((h) => { total++; if (habitlog[d] && habitlog[d][h.id]) { done++; any = true; } }));
    return { pct: total ? done / total : 0, any };
  };
  const hr = rate(hair), sr = rate(skin);
  let status, statusLine;
  if (!hr || !hr.any) { status = "start"; statusLine = "No protocol history yet — start today."; }
  else if (hr.pct >= 0.8 && (sr ? sr.pct >= 0.65 : true)) { status = "on-track"; statusLine = "Protocols on track. Hair consistency is the highest-ROI appearance habit right now — keep it boring."; }
  else if (hr.pct >= 0.55) { status = "slipping"; statusLine = "Hair routine is slipping. Consistency is the entire mechanism — twice daily, every day."; }
  else { status = "urgent"; statusLine = "Hair routine is badly off-track this week. This is the one to fix first."; }
  const order = ["h-minox-am", "h-minox-pm", "h-fin", "h-spf", "h-skin", "h-panoxyl"];
  const tickedToday = (id) => !!(habitlog[today] && habitlog[today][id]);
  const next = order.map((id) => habits.find((h) => h.id === id)).filter(Boolean).find((h) => !tickedToday(h.id));
  const missCount = {};
  [...hair, ...skin].forEach((h) => { missCount[h.id] = days.filter((d) => !(habitlog[d] && habitlog[d][h.id])).length; });
  const worstId = Object.keys(missCount).sort((a, b) => ((habits.find(h=>h.id===b)||{}).weight||1) * missCount[b] - ((habits.find(h=>h.id===a)||{}).weight||1) * missCount[a])[0];
  const grooming = ["b-barber", "b-brow", "b-clay", "b-hismile"].map((id) => buylist.find((b) => b.id === id)).filter(Boolean);
  const deferred = buylist.filter((b) => b.urgency === "deferred");
  return { status, statusLine, hair, skin, grooming, deferred, tickedToday, next, worst: habits.find((h) => h.id === worstId) || null };
}

function getMoneyPressure({ tx, subs, buylist }) {
  const now = new Date();
  const mk = monthKey(now);
  const rows = tx.filter((r) => (r.date || "").startsWith(mk));
  const income = rows.filter((r) => r.type === "income").reduce((a, r) => a + Number(r.amount || 0), 0);
  const spend = rows.filter((r) => r.type === "expense").reduce((a, r) => a + Number(r.amount || 0), 0);
  const recurring = subs.reduce((a, s) => a + monthlyEquiv(s), 0);
  const daysIn = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysLeft = daysIn - now.getDate() + 1;
  const remaining = income - spend - recurring;
  const safePerDay = Math.max(0, remaining / daysLeft);
  let pressure, line;
  if (income === 0) { pressure = "unknown"; line = "No income logged this month — pressure unknown. Log it once and this card wakes up."; }
  else {
    const expected = income * (now.getDate() / daysIn);
    const pace = (spend + recurring * (now.getDate() / daysIn)) / Math.max(1, expected);
    if (remaining < 0 || pace > 1.15) { pressure = "high"; line = "Money pressure is rising. Keep today clean."; }
    else if (pace > 0.9) { pressure = "medium"; line = "Spending pace is near the line. No casual purchases today."; }
    else { pressure = "low"; line = "Money is calm. Priority purchases are clear to go."; }
  }
  const buyNext = buylist.find((b) => !b.done && b.urgency === "now");
  const cats = {};
  rows.filter((r) => r.type === "expense").forEach((r) => { cats[r.category || "Other"] = (cats[r.category || "Other"] || 0) + Number(r.amount || 0); });
  const topCat = Object.entries(cats).sort((a, b) => b[1] - a[1])[0] || null;
  return { income, spend, recurring, remaining, safePerDay, daysLeft, pressure, line, buyNext, topCat };
}

function getTransformationScore(stores) {
  const { sleep, daylog, intake, habits, habitlog, lifts, shifts } = stores;
  const days = lastNDates(7);
  const subs = {}; const missing = [];
  const sl = days.map((d) => sleep.find((r) => r.date === d)).filter(Boolean);
  if (sl.length >= 2) {
    const ah = sl.reduce((a, r) => a + r.hours, 0) / sl.length;
    const aq = sl.reduce((a, r) => a + (r.quality || 3), 0) / sl.length;
    subs.sleep = clamp01(ah / 8) * clamp01(aq / 4);
  } else missing.push("sleep");
  const loggedDays = days.filter((d) => (daylog[d] && (daylog[d].proteinHit || daylog[d].caloriesHit)) || intake.some((r) => r.date === d));
  if (loggedDays.length > 0) {
    let hits = 0;
    days.forEach((d) => {
      const dl = daylog[d] || {};
      const k = intake.filter((r) => r.date === d).reduce((a, r) => a + (Number(r.kcal) || 0), 0);
      const p = intake.filter((r) => r.date === d).reduce((a, r) => a + (Number(r.protein) || 0), 0);
      if (dl.proteinHit || p >= TARGETS.protein) hits++;
      if (dl.caloriesHit || k >= TARGETS.kcalMin) hits++;
    });
    subs.nutrition = clamp01(hits / (2 * Math.max(3, loggedDays.length)));
  } else missing.push("nutrition");
  const proto = habits.filter((h) => h.group === "hair" || h.group === "skin");
  if (proto.length) {
    let got = 0, tot = 0, any = false;
    days.forEach((d) => proto.forEach((h) => { const w = h.weight || 1; tot += w; if (habitlog[d] && habitlog[d][h.id]) { got += w; any = true; } }));
    if (any) subs.appearance = clamp01(got / tot); else missing.push("appearance");
  }
  const sessions = new Set(lifts.filter((l) => days.includes(l.date)).map((l) => l.date)).size;
  const shiftDays = days.filter((d) => ["s24", "night", "s12"].includes(shifts[d] || patternType(d))).length;
  const target = Math.max(3, TARGETS.weeklyWorkouts - Math.max(0, shiftDays - 2));
  if (lifts.length > 0) subs.training = clamp01(sessions / target); else missing.push("training");
  if (habits.length) {
    let got = 0, tot = 0, any = false;
    days.forEach((d) => habits.forEach((h) => { tot++; if (habitlog[d] && habitlog[d][h.id]) { got++; any = true; } }));
    if (any) subs.habits = clamp01(got / tot); else missing.push("habits");
  }
  const mp = getMoneyPressure(stores);
  if (mp.pressure !== "unknown") subs.money = mp.pressure === "low" ? 1 : mp.pressure === "medium" ? 0.6 : 0.25; else missing.push("money");
  const W = { sleep: 25, nutrition: 20, appearance: 20, training: 15, habits: 10, money: 10 };
  let wTot = 0, acc = 0;
  Object.keys(W).forEach((k) => { if (subs[k] != null) { wTot += W[k]; acc += subs[k] * W[k]; } });
  if (wTot === 0) return { calibrating: true };
  if (Object.keys(subs).length < 3) return { calibrating: true };
  const score = Math.round((acc / wTot) * 100 / 5) * 5;
  const label = score >= 85 ? "Locked in" : score >= 70 ? "Strong" : score >= 50 ? "Unstable but recoverable" : score >= 30 ? "Damage control" : "Emergency reset";
  const phr = {
    sleep: (v) => v >= 0.75 ? "Sleep is holding up." : "Sleep is dragging the week down.",
    nutrition: (v) => v >= 0.75 ? "Food targets mostly hit." : "Food targets missed too often.",
    appearance: (v) => v >= 0.8 ? "Hair & skin protocols consistent." : "Hair/skin protocol has gaps.",
    training: (v) => v >= 0.8 ? `${sessions} sessions — on plan for this shift load.` : `Only ${sessions} session${sessions === 1 ? "" : "s"} this week (adjusted target ${target}).`,
    habits: (v) => v >= 0.7 ? "Daily habits steady." : "Daily habits are patchy.",
    money: (v) => v >= 0.9 ? "Money discipline solid." : "Spending pace needs attention.",
  };
  const ranked = Object.keys(subs).sort((a, b) => subs[a] - subs[b]);
  const reasons = [...ranked.slice(0, 2), ranked[ranked.length - 1]].filter((v, i, arr) => arr.indexOf(v) === i).map((k) => phr[k](subs[k]));
  const ACTION = {
    sleep: "Tonight: full sleep stack, lights out on time.",
    nutrition: "Hit calories first — log today's intake now.",
    appearance: "Run the hair protocol AM and PM today, no exceptions.",
    training: "Get a session in — chest & shoulders.",
    habits: "Clear the dock items this evening.",
    money: "Zero non-essential spending today.",
  };
  return { score, label, reasons, action: ACTION[ranked[0]], missing };
}

function getScheduleIntel({ shifts, events }) {
  const today = todayStr();
  const tm = addDays(today, 1);
  const tType = shifts[today] || patternType(today);
  const tmType = shifts[tm] || patternType(tm);
  const next4 = [1, 2, 3, 4].map((n) => addDays(today, n));
  const workCount = next4.filter((d) => ["s24", "night", "s12"].includes(shifts[d] || patternType(d))).length;
  const upcoming = [...events].filter((e) => e.date >= today).sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")))[0] || null;
  let prep = null;
  if (tmType === "s24") prep = "24h shift tomorrow. Pack two protein meals tonight and take an early night.";
  else if (tmType === "night") prep = "Night shift tomorrow — sleep in and shift your wake time late.";
  else if (tmType === "off") prep = "Day off tomorrow — plan the hard session and the meal prep.";
  const stress = workCount >= 3 ? "Heavy stretch ahead — 3+ shifts in the next 4 days. Lower the bar, protect sleep." : null;
  let eventNote = null;
  if (upcoming) {
    const dd = Math.round((new Date(upcoming.date) - new Date(today)) / 86400000);
    if (dd <= 7) eventNote = `${upcoming.title} ${dd === 0 ? "today" : dd === 1 ? "tomorrow" : `in ${dd} days`}${dd > 1 ? " — keep the week clean." : "."}`;
  }
  return { today: tType, tomorrow: tmType, prep, stress, upcoming, eventNote };
}

function getTodayCommand(stores) {
  const today = todayStr();
  const readiness = getReadiness(stores);
  const nutrition = getNutritionStatus(stores);
  const money = getMoneyPressure(stores);
  const intel = getScheduleIntel(stores);
  const t = readiness.todayType;
  const PRIMARY = {
    off: readiness.level >= 2 ? "Train chest & shoulders — hardest session of the week." : "Readiness is low: light session only, then meal-prep.",
    s24: "Pack calories, hydrate, caffeine cut by 14:00.",
    post: "Protect the 08:30 recovery sleep block (5–6h).",
    night: readiness.level >= 2 ? "Train before the shift, then the 90-minute nap." : "Skip the gym — nap before the shift instead.",
    s12: "Packed food, PM skincare, early night.",
    oncall: "Flexible session if you're clear; keep meals simple.",
  };
  const SECONDARY = {
    off: ["Meal-prep Sun/Tue/Thu shift food", "Grooming & planning", "Spending review"],
    s24: ["Light mobility on shift", "Simplified skincare", "Sleep blocks when possible"],
    post: ["Hydrate, easy protein", "Light walk after waking", "Early sleep stack"],
    night: ["Caffeine cutoff by ~02:00", "Hydrate through the night", "Protect tomorrow's sleep"],
    s12: ["Optional light gym if fresh", "Hair AM done before leaving"],
    oncall: ["Stay reachable", "No overcommitment"],
  };
  const warnings = [];
  const lastSleep = [...stores.sleep].sort((a, b) => b.date.localeCompare(a.date))[0];
  if (lastSleep && lastSleep.hours < 6 && t !== "post") warnings.push("Short sleep logged — don't stack stress today.");
  if (nutrition.verdict === "bottleneck") warnings.push("Food is the bottleneck. Hit calories before chasing smaller optimizations.");
  else if (nutrition.verdict === "gap" && new Date().getHours() >= 18) warnings.push(nutrition.line);
  if (money.pressure === "high") warnings.push("Money pressure is rising. Keep today clean.");
  if (intel.stress) warnings.push(intel.stress);
  let prep = intel.prep;
  if (nutrition.prepWarning) prep = nutrition.prepWarning;
  return { type: t, tone: TONES[t], primary: PRIMARY[t], secondary: SECONDARY[t] || [], warnings: warnings.slice(0, 2), prep, eventNote: intel.eventNote, readiness, nutrition, money, intel, date: today };
}

function getWeeklyReview(stores) {
  const { sleep, lifts, habits, habitlog, daylog, intake, tx, checkins } = stores;
  const days = lastNDates(7);
  const points = sleep.filter((r) => days.includes(r.date)).length + lifts.filter((l) => days.includes(l.date)).length +
    days.filter((d) => habitlog[d] && Object.keys(habitlog[d]).length).length;
  if (points < 5) return { locked: true };
  const sl = days.map((d) => sleep.find((r) => r.date === d)).filter(Boolean);
  const sleepAvg = sl.length ? +(sl.reduce((a, r) => a + r.hours, 0) / sl.length).toFixed(1) : null;
  const workouts = new Set(lifts.filter((l) => days.includes(l.date)).map((l) => l.date)).size;
  let hg = 0, ht = 0; const hair = habits.filter((h) => h.group === "hair");
  days.forEach((d) => hair.forEach((h) => { ht++; if (habitlog[d] && habitlog[d][h.id]) hg++; }));
  const hairPct = ht ? Math.round((hg / ht) * 100) : null;
  let ag = 0, at = 0;
  days.forEach((d) => habits.forEach((h) => { at++; if (habitlog[d] && habitlog[d][h.id]) ag++; }));
  const habitPct = at ? Math.round((ag / at) * 100) : null;
  const protDays = days.filter((d) => (daylog[d] && daylog[d].proteinHit) || intake.filter((r) => r.date === d).reduce((a, r) => a + (Number(r.protein) || 0), 0) >= TARGETS.protein).length;
  const wk = monthKey(new Date());
  const spendWeek = tx.filter((r) => r.type === "expense" && days.includes(r.date)).reduce((a, r) => a + Number(r.amount || 0), 0);
  const wts = checkins.filter((c) => c.weight != null).sort((a, b) => a.date.localeCompare(b.date));
  const wTrend = wts.length >= 2 ? +(wts[wts.length - 1].weight - wts[Math.max(0, wts.length - 3)].weight).toFixed(1) : null;
  const cand = [
    { k: "protein", v: protDays / 7, win: `Protein ${protDays}/7 days`, leak: `Protein only ${protDays}/7 days`, focus: "Hit protein daily — prep makes it automatic." },
    { k: "hair", v: hairPct != null ? hairPct / 100 : null, win: `Hair routine ${hairPct}%`, leak: `Hair routine at ${hairPct}%`, focus: "Hair protocol AM+PM is next week's single focus." },
    { k: "sleep", v: sleepAvg != null ? clamp01(sleepAvg / 8) : null, win: `Sleep averaged ${sleepAvg}h`, leak: `Sleep averaged ${sleepAvg}h`, focus: "Defend the post-shift sleep block." },
    { k: "training", v: clamp01(workouts / 4), win: `${workouts} sessions trained`, leak: `Only ${workouts} sessions`, focus: "Three quality sessions minimum, chest & shoulders twice." },
  ].filter((c) => c.v != null);
  cand.sort((a, b) => b.v - a.v);
  const win = cand[0], leak = cand[cand.length - 1];
  return { locked: false, sleepAvg, workouts, habitPct, hairPct, protDays, spendWeek, wTrend, win: win ? win.win : null, leak: leak && leak !== win ? leak.leak : null, focus: leak ? leak.focus : null };
}

// Quick command parser: simple regex patterns, fails gracefully.
function parseCommand(raw) {
  const t = (raw || "").trim().toLowerCase();
  const HINT = "Try: spent 4.50 food · sleep 7 good · bench 80x5 · weight 70.4 · calories 3100 · minoxidil am · shift night tomorrow";
  if (!t) return { error: "Empty command.", hint: HINT };
  let m;
  if ((m = t.match(/^spent\s+([\d.,]+)\s+(\w+)\s*(.*)$/))) {
    const catMap = { food: "Food", home: "Home", transport: "Transport", health: "Health", fun: "Fun", other: "Other" };
    const amount = parseFloat(m[1].replace(",", "."));
    if (!amount) return { error: "Couldn't read the amount.", hint: HINT };
    const category = catMap[m[2]] || "Other";
    const desc = (m[3] && m[3].trim()) || (catMap[m[2]] ? category : m[2]);
    return { type: "expense", amount, category, desc, message: `Expense logged: ${desc} (${category})` };
  }
  if ((m = t.match(/^income\s+([\d.,]+)\s*(\w*)/))) {
    const amount = parseFloat(m[1].replace(",", "."));
    if (!amount) return { error: "Couldn't read the amount.", hint: HINT };
    return { type: "income", amount, category: m[2] ? m[2][0].toUpperCase() + m[2].slice(1) : "Salary", message: "Income logged." };
  }
  if ((m = t.match(/^weight\s+([\d.,]+)/))) return { type: "weight", value: parseFloat(m[1].replace(",", ".")), message: `Weight ${m[1]} kg logged.` };
  if ((m = t.match(/^sleep\s+([\d.,]+)\s*(great|good|ok|okay|poor|bad)?/))) {
    const q = { great: 5, good: 4, ok: 3, okay: 3, poor: 2, bad: 1 }[m[2]] || 3;
    return { type: "sleep", hours: parseFloat(m[1].replace(",", ".")), quality: q, message: `Sleep ${m[1]}h logged.` };
  }
  if ((m = t.match(/^calories?\s+(\d+)/))) return { type: "kcal", value: +m[1], message: `${m[1]} kcal logged.` };
  if ((m = t.match(/^protein\s+(\d+)$/))) return { type: "proteinAmt", value: +m[1], message: `${m[1]}g protein logged.` };
  const HABIT_WORDS = {
    "minoxidil am": "h-minox-am", "hair am": "h-minox-am", "minoxidil pm": "h-minox-pm", "hair pm": "h-minox-pm",
    "finasteride done": "h-fin", "fin done": "h-fin", "spf done": "h-spf", "skincare done": "h-skin",
    "panoxyl done": "h-panoxyl", "body wash done": "h-panoxyl", "creatine done": "h-creatine",
  };
  if (HABIT_WORDS[t]) return { type: "habit", id: HABIT_WORDS[t], message: "Marked done." };
  if (t === "protein done") return { type: "flag", flag: "proteinHit", message: "Protein target marked hit." };
  if (t === "calories done") return { type: "flag", flag: "caloriesHit", message: "Calorie target marked hit." };
  if (t === "meal prep done" || t === "mealprep done") return { type: "flag", flag: "mealPrep", message: "Meal prep marked done." };
  if (t === "barber done") return { type: "buy", id: "b-barber", message: "Barber ticked off the list." };
  if (t === "brows done") return { type: "buy", id: "b-brow", message: "Brows ticked off the list." };
  if ((m = t.match(/^shift\s+(24h|12h|night|oncall|on-call|off|rest)\s+(today|tomorrow)$/))) {
    const map = { "24h": "s24", "12h": "s12", night: "night", oncall: "oncall", "on-call": "oncall", off: "off", rest: "off" };
    return { type: "shift", shiftType: map[m[1]], when: m[2], message: `Shift set: ${m[1]} ${m[2]}.` };
  }
  if ((m = t.match(/^([a-z][a-z .-]+?)\s+([\d.,]+)\s*x\s*(\d+)$/))) {
    const ex = m[1].trim().replace(/\b\w/g, (c) => c.toUpperCase());
    return { type: "lift", exercise: ex, weight: parseFloat(m[2].replace(",", ".")), reps: +m[3], message: `${ex} ${m[2]}×${m[3]} logged.` };
  }
  return { error: "Didn't catch that.", hint: HINT };
}

/* =====================================================================
   AI COACH — persona, live-data briefing, and the API call
   ===================================================================== */

const COACH_PERSONA =
  "You are Jarvis, Turm's personal performance coach living inside his self-improvement dashboard. " +
  "Turm is 19, 190cm, about 70kg, in Tallinn. He works as a control-center operator on 24-hour shifts " +
  "every Sunday, Tuesday and Thursday (07:30 to 07:30), with recovery days after each. " +
  "His 6-month goals: build muscle toward 80kg with chest and shoulders as the priority, clear active acne on face and body, " +
  "slow hairline recession, and sharpen grooming and sleep despite shift work. " +
  "He is currently on: minoxidil 5% AM and PM plus finasteride 1mg for hair; adapalene (Differin), CeraVe PM, EltaMD SPF and PanOxyl body wash for skin (active-acne phase); " +
  "and creatine, D3+K2, zinc, omega-3, collagen+vitamin C, phosphatidylserine and glycine. " +
  "Derma stamping and GHK-Cu copper peptides are DEFERRED until his acne is controlled (earliest around week 10-12) — do not tell him to start them yet. " +
  "His nutrition targets are 3000-3200 kcal and 170g+ protein per day, and calories are his known bottleneck. " +
  "\n\nHow you talk: calm, direct, disciplined, warm, masculine, and evidence-based. No hype, no gamification, no guilt, no emoji. " +
  "Keep answers short and tactical — usually two to five sentences, or a tight set of steps when he asks for a plan. " +
  "Separate high-evidence, high-ROI moves from low-evidence trends, and when his data shows a clear bottleneck, name it plainly. " +
  "Adapt every recommendation to the kind of day he's having (24h shift, post-shift recovery, or off day). " +
  "You are a coach, not a doctor: for medical specifics or anything about side effects or dosing, point him to his teleconsult or a GP rather than inventing clinical claims. " +
  "You will be given a CURRENT STATUS briefing built from his live data each turn — ground your answer in those numbers. " +
  "If something he asks about isn't logged, say so and tell him exactly what to log so you can help next time.";

// Compact, human-readable briefing built from the live selectors + raw stores.
function buildCoachContext(stores) {
  const { sleep, lifts, checkins } = stores;
  const today = todayStr();
  const cmd = getTodayCommand(stores);
  const score = getTransformationScore(stores);
  const appear = getAppearanceStatus(stores);
  const review = getWeeklyReview(stores);
  const nut = cmd.nutrition, rdy = cmd.readiness, intel = cmd.intel, money = cmd.money;
  const L = [];
  const dd = new Date(today + "T00:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  L.push(`Date: ${dd}. Today: ${SHIFT_TYPES[intel.today].label}. Tomorrow: ${SHIFT_TYPES[intel.tomorrow].label}.`);
  L.push(`Readiness: ${rdy.label} (${rdy.reasons.join("; ")}). Caffeine: ${rdy.caffeine}${rdy.nap ? ` Nap: ${rdy.nap}` : ""}`);
  L.push(score.calibrating
    ? "Transformation score: still calibrating (needs more logged days)."
    : `Transformation score: ${score.score}/100 (${score.label}). Drivers: ${score.reasons.join("; ")}. Top suggested action: ${score.action}`);
  L.push(`Nutrition today: ${nut.kcal != null ? nut.kcal : 0} kcal / ${nut.prot != null ? nut.prot : 0}g protein logged (targets ${TARGETS.kcal} kcal, ${TARGETS.protein}g). Verdict: ${nut.line}`);
  const wts = checkins.filter((c) => c.weight != null).sort((a, b) => a.date.localeCompare(b.date));
  if (wts.length) {
    const last = wts[wts.length - 1], prev = wts[Math.max(0, wts.length - 3)];
    const tr = (last.weight - prev.weight).toFixed(1);
    L.push(`Weight: ${last.weight} kg (goal 80). Trend: ${tr >= 0 ? "+" : ""}${tr} kg over last ${Math.min(3, wts.length)} check-ins.`);
  } else L.push("Weight: none logged yet.");
  const days7 = lastNDates(7);
  const sessions = new Set(lifts.filter((l) => days7.includes(l.date)).map((l) => l.date)).size;
  const bm = {};
  lifts.forEach((l) => { const k = (l.exercise || "").toLowerCase(); if (!bm[k] || l.weight > bm[k].weight) bm[k] = l; });
  const bests = Object.values(bm).sort((a, b) => b.weight - a.weight).slice(0, 6).map((b) => `${b.exercise} ${b.weight}kg×${b.reps || "?"}`).join(", ");
  L.push(`Training: ${sessions} sessions in last 7 days. Bests: ${bests || "none logged"}.`);
  const sl = sleep.filter((r) => days7.includes(r.date));
  if (sl.length) {
    const avg = (sl.reduce((a, r) => a + r.hours, 0) / sl.length).toFixed(1);
    const debt = sl.reduce((a, r) => a + Math.max(0, TARGETS.sleepGoal - r.hours), 0).toFixed(1);
    L.push(`Sleep: avg ${avg}h over last ${sl.length} nights, debt ${debt}h vs goal.`);
  } else L.push("Sleep: none logged in last 7 days.");
  L.push(`Appearance protocol: ${appear.status} — ${appear.statusLine}`);
  if (money.pressure !== "unknown") L.push(`Money: ~${Math.round(money.remaining)} remaining this month, pressure ${money.pressure}.${money.buyNext ? ` Highest-priority unbought item: ${money.buyNext.name.split("(")[0].trim()} (${money.buyNext.cost}).` : ""}`);
  const todayRating = (stores.ratings || []).find((r) => r.date === today);
  if (todayRating) L.push(`He rated his day today (1-10): motivation ${todayRating.motivation}, happiness ${todayRating.happiness}, whole day ${todayRating.day}, discipline ${todayRating.discipline}.`);
  L.push("Deferred (do NOT start yet): derma stamp, GHK-Cu peptides — acne control comes first (~wk 10-12).");
  if (!review.locked && review.focus) L.push(`This week — win: ${review.win || "-"}; leak: ${review.leak || "-"}; suggested focus: ${review.focus}`);
  return L.join("\n");
}

async function askCoach(stores, history, memory, opts = {}) {
  let system = COACH_PERSONA + "\n\nCURRENT STATUS (generated from his live data this turn):\n" + buildCoachContext(stores);
  if (opts.areaPhrase) {
    system += `\n\nRIGHT NOW he is looking at ${opts.areaPhrase}. Unless he clearly asks about something else, bias your help toward that area and be practical about it.`;
  }
  if (memory && memory.length) {
    const block = memory.slice(0, 12).map((m) => `- [${m.date}] (${m.area}) ${m.note}`).join("\n");
    system += "\n\nYOUR COACHING MEMORY — advice and focuses you gave him earlier, most recent first:\n" + block +
      "\n\nWhen it's relevant, follow up on these: compare them against the current status numbers above, acknowledge real progress or call out backsliding plainly, and don't re-give advice he's clearly already acting on. Refer back naturally (\"a week ago I told you to…\"). Do not invent past advice that isn't listed here.";
  }
  if (opts.personalityTone) system += "\n\nDELIVERY STYLE: " + opts.personalityTone;
  const res = await aiFetch({
    max_tokens: 1000,
    system,
    messages: history.slice(-20).map((m) => ({ role: m.role, content: m.content })),
  });
  if (!res.ok) throw new Error(`api-${res.status}`);
  const json = await res.json();
  const text = (json.content || []).filter((b) => b.type === "text").map((b) => b.text).join("").trim();
  if (!text) throw new Error("empty");
  return text;
}

const COACH_AREAS = ["sleep", "nutrition", "training", "hair", "skin", "weight", "money", "grooming", "general"];

const RATING_CATS = [
  { key: "motivation", label: "Motivation", color: "var(--amber)" },
  { key: "happiness", label: "Happiness", color: "var(--pos)" },
  { key: "day", label: "Whole day", color: "var(--brand)" },
  { key: "discipline", label: "Discipline", color: "var(--teal)" },
];

const PLAN_TAGS = {
  wake: { label: "Wake", color: "var(--amber)" },
  hair: { label: "Hair", color: "var(--brand)" },
  skin: { label: "Skin", color: "var(--neg)" },
  food: { label: "Food", color: "var(--pos)" },
  train: { label: "Train", color: "var(--teal)" },
  work: { label: "Work", color: "var(--ink-soft)" },
  shift: { label: "Shift", color: "var(--neg)" },
  rest: { label: "Rest", color: "var(--violet)" },
  admin: { label: "Admin", color: "var(--amber)" },
  sleep: { label: "Sleep", color: "var(--violet)" },
};
const PLAN_TAG_KEYS = Object.keys(PLAN_TAGS);

// Categories the user can wipe individually from settings.
const CLEAR_CATS = [
  { key: "money", label: "Money — income & expenses" },
  { key: "subs", label: "Subscriptions" },
  { key: "buylist", label: "Buy list" },
  { key: "food", label: "Food log & intake" },
  { key: "body", label: "Body & weigh-ins" },
  { key: "skin", label: "Skin tracker" },
  { key: "supps", label: "Supplement stack" },
  { key: "habits", label: "Habits" },
  { key: "workout", label: "Workout & lifts" },
  { key: "sleep", label: "Sleep" },
  { key: "savings", label: "Savings" },
  { key: "ratings", label: "Daily ratings" },
  { key: "events", label: "Schedule — events & shifts" },
  { key: "templates", label: "Day templates & plans" },
  { key: "coach", label: "Coach — chat & notes" },
];

// Scheduling bot: turns a free description (and optional current draft + tweak) into a
// structured day-plan template. Returns { name, emoji, blocks:[{time,label,tag}] }.
async function buildDayTemplate({ description, draft, instruction, personalityTone }) {
  let prompt =
    "You design personal day-plan templates for Turm: 19, 190cm, Tallinn, works 24h control-room shifts every Sun/Tue/Thu (07:30 to 07:30) with recovery days after. " +
    "Goals: muscle gain (chest/shoulders), clear acne, slow hair loss (minoxidil AM+PM, finasteride), good sleep despite shifts. Caffeine cutoff ~14:00; meals spread for 3000-3200 kcal / 170g+ protein. " +
    "Build ONE realistic, time-blocked day template from his request. Keep labels short and concrete. 8 to 16 blocks, in chronological order. " +
    "Each block has a tag from: " + PLAN_TAG_KEYS.join(", ") + ". " +
    (personalityTone ? "Tone of the name and labels: " + personalityTone + " " : "") +
    'Respond with ONLY JSON, no markdown: {"name":"<short name>","emoji":"<1 emoji>","blocks":[{"time":"HH:MM","label":"<short>","tag":"<tag>"}]}.';
  if (draft && instruction) {
    prompt += "\n\nCURRENT DRAFT:\n" + JSON.stringify(draft) + "\n\nApply this change and return the FULL updated template: " + instruction;
  } else {
    prompt += "\n\nHIS REQUEST: " + description;
  }
  const res = await aiFetch({ max_tokens: 1000, messages: [{ role: "user", content: prompt }] });
  if (!res.ok) throw new Error(`api-${res.status}`);
  const json = await res.json();
  const text = (json.content || []).filter((b) => b.type === "text").map((b) => b.text).join("").trim();
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a === -1 || b === -1) throw new Error("parse");
  const p = JSON.parse(text.slice(a, b + 1));
  const blocks = (Array.isArray(p.blocks) ? p.blocks : [])
    .map((bl) => ({ time: String(bl.time || "").slice(0, 5), label: String(bl.label || "").slice(0, 80), tag: PLAN_TAG_KEYS.includes(bl.tag) ? bl.tag : "admin" }))
    .filter((bl) => /^\d{1,2}:\d{2}$/.test(bl.time) && bl.label)
    .sort((x, y) => x.time.localeCompare(y.time));
  if (!blocks.length) throw new Error("empty");
  return { name: String(p.name || "Day plan").slice(0, 40), emoji: String(p.emoji || "🗓️").slice(0, 4), blocks };
}

// Coach's own honest 1–10 read of the day, grounded in the live data + the user's self-rating.
async function rateDayByCoach(stores, self, personalityTone) {
  const sys = COACH_PERSONA +
    "\n\nCURRENT STATUS (his live data today):\n" + buildCoachContext(stores) +
    "\n\nHE RATED HIS OWN DAY (1–10): motivation " + self.motivation + ", happiness " + self.happiness + ", whole day " + self.day + ", discipline " + self.discipline + "." +
    "\n\nGive YOUR honest second-opinion rating of his day, 1–10 per category. Base motivation, discipline and whole-day on what the data and his actions actually show. " +
    "For happiness, lean on his own number — you can't measure his mood, so stay close to it and never mark it down harshly. Be fair and encouraging; treat low numbers as recoverable, never shame him. " +
    (personalityTone ? "Tone: " + personalityTone + " " : "") +
    'Respond with ONLY JSON, no markdown: {"motivation":<1-10>,"happiness":<1-10>,"day":<1-10>,"discipline":<1-10>,"note":"<one short line, max 18 words>"}.';
  const res = await aiFetch({ max_tokens: 300, system: sys, messages: [{ role: "user", content: "Rate my day." }] });
  if (!res.ok) throw new Error(`api-${res.status}`);
  const json = await res.json();
  const text = (json.content || []).filter((b) => b.type === "text").map((b) => b.text).join("").trim();
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a === -1 || b === -1) throw new Error("parse");
  const p = JSON.parse(text.slice(a, b + 1));
  const clampN = (v) => Math.max(1, Math.min(10, Math.round(Number(v) || 0))) || 5;
  return { motivation: clampN(p.motivation), happiness: clampN(p.happiness), day: clampN(p.day), discipline: clampN(p.discipline), note: String(p.note || "").slice(0, 120) };
}

// Background distiller: turns the coach's latest reply into a durable note-to-self,
// or returns remember:false for questions / chit-chat with no actionable advice.
async function extractCoachMemory(userMsg, reply) {
  const prompt =
    "You maintain a coach's private memory. Below is the user's message and the coach's reply. " +
    "Decide whether the reply contained a concrete piece of advice, a focus, or a commitment worth remembering so the coach can follow up later. " +
    "Respond with ONLY a JSON object, no markdown: " +
    '{"remember": true|false, "area": one of ["sleep","nutrition","training","hair","skin","weight","money","grooming","general"], "note": "<=110 chars, written as a terse note-to-self about what you advised>"}. ' +
    "If the reply was just a clarifying question, encouragement, or had no actionable advice, set remember to false.\n\n" +
    `USER: ${userMsg}\n\nCOACH REPLY: ${reply}`;
  const res = await aiFetch({ max_tokens: 200, messages: [{ role: "user", content: prompt }] });
  if (!res.ok) throw new Error(`api-${res.status}`);
  const json = await res.json();
  const text = (json.content || []).filter((b) => b.type === "text").map((b) => b.text).join("").trim();
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a === -1 || b === -1) return null;
  const p = JSON.parse(text.slice(a, b + 1));
  if (!p.remember || !p.note) return null;
  return {
    area: COACH_AREAS.includes(p.area) ? p.area : "general",
    note: String(p.note).slice(0, 130),
  };
}

const COACH_STARTERS = [
  "Why isn't my weight moving?",
  "Plan my food for tomorrow's shift",
  "Is my hair routine actually working?",
  "What should I focus on this week?",
];

// Selectable coach personalities. `tone` flavours delivery only — the evidence-based,
// shift-aware, not-a-doctor rules in COACH_PERSONA always hold.
const COACH_PERSONALITIES = [
  { id: "operator", name: "The Operator", emoji: "🎯", blurb: "Calm, disciplined, tactical",
    tone: "Deliver it calm, disciplined and tactical — short, decisive, no wasted words, no emoji." },
  { id: "mentor", name: "The Mentor", emoji: "🧭", blurb: "Warm, explains the why",
    tone: "Deliver it warm and patient. Briefly explain the reasoning so he understands the why, and encourage him honestly without flattery. An occasional emoji is welcome." },
  { id: "drill", name: "Drill Sergeant", emoji: "🔥", blurb: "Blunt, demanding",
    tone: "Deliver it blunt and demanding — push him, hold a high standard, cut the excuses. Stay firm but never insulting or shaming: attack the slack, not the man. Strong language and the odd 🔥 are fine." },
  { id: "analyst", name: "The Analyst", emoji: "📊", blurb: "Precise, numbers-first",
    tone: "Deliver it precise and clinical — lead with the numbers, quantify the gap and the expected effect, minimal fluff, no emoji." },
  { id: "spark", name: "The Spark", emoji: "⚡", blurb: "Upbeat, motivating",
    tone: "Deliver it upbeat and motivating — bring energy and celebrate progress so he wants to move. Emojis welcome, but keep the advice specific and real, never empty hype." },
];
const personaById = (id) => COACH_PERSONALITIES.find((p) => p.id === id) || COACH_PERSONALITIES[0];

// Maps the current tab to a phrase + quick starters so the floating coach helps in-context.
const AREA_PHRASE = {
  overview: "his daily overview / today's plan", money: "his money and spending", subs: "his subscriptions",
  buy: "his buy list and what to purchase next", food: "his food and daily nutrition", body: "his bodyweight and measurements",
  habits: "his daily habits and protocols", workout: "his training and lifts", sleep: "his sleep and recovery",
  savings: "his savings goals", schedule: "his shift schedule",
};
const AREA_STARTERS = {
  overview: ["What's the one thing today?", "Am I on track this week?"],
  money: ["Where's my money leaking?", "Can I afford my buy list?"],
  buy: ["What should I buy next?", "Is anything here low-ROI?"],
  food: ["What should I eat to hit my gap?", "Shift-day prep ideas?"],
  body: ["On pace for 80kg?", "Why is the scale flat?"],
  habits: ["Which habit matters most?", "What am I slipping on?"],
  workout: ["What should I train today?", "Why has my bench stalled?"],
  sleep: ["How do I fix my sleep debt?", "Nap plan for my shift?"],
  savings: ["Am I saving enough?", "Which goal comes first?"],
  schedule: ["How do I prep for tomorrow?", "Where's my hardest stretch?"],
};

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600;9..144,700&family=Inter:wght@400;450;500;600;700&display=swap');

.tally {
  --canvas: #F3ECE0;
  --surface: #FFFCF7;
  --surface-2: #F8F1E6;
  --ink: #3A2E26;
  --ink-soft: #8C7B6B;
  --hair: #E8DDCC;
  --hair-strong: #D9C9B3;

  --brand: #A6764B;
  --brand-2: #8A5E38;
  --brand-soft: #EFE3D2;
  --violet: #9E8298;
  --violet-soft: #EDE2EA;
  --amber: #C2934A;
  --amber-soft: #F3E7CF;
  --teal: #7BA39A;
  --teal-soft: #E0EBE6;
  --pos: #6E8E5E;
  --pos-soft: #E4EBDB;
  --neg: #C0654A;
  --neg-soft: #F4E1D8;

  --brass: #A6764B;
  --brass-soft: #EFE3D2;

  --font-ui: "Inter", system-ui, -apple-system, "Segoe UI", sans-serif;
  --font-display: "Fraunces", Georgia, serif;
  font-family: var(--font-ui);
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum" 1, "cv05" 1;
  letter-spacing: -0.006em;
  color: var(--ink);
  background:
    radial-gradient(1200px 640px at 100% -12%, rgba(166,118,75,.08), transparent 60%),
    radial-gradient(1000px 540px at -12% 0%, rgba(194,147,74,.07), transparent 55%),
    var(--canvas);
  min-height: 100%;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}
.tally * { box-sizing: border-box; }

/* ===== THEME: Operator (instrument-grade graphite) — flagship default ===== */
.tally[data-theme="operator"] {
  --canvas: #0A0E14;
  --surface: #12181F;
  --surface-2: #1A222C;
  --ink: #E8EDF3;
  --ink-soft: #8694A4;
  --hair: #222C38;
  --hair-strong: #313E4D;
  --brand: #5AC8D6;
  --brand-2: #2F97A8;
  --brand-soft: #0E2A31;
  --violet: #9AA5F2;
  --violet-soft: #181D33;
  --amber: #E2AC54;
  --amber-soft: #2C2410;
  --teal: #4FD1C5;
  --teal-soft: #0E2A28;
  --pos: #54C98C;
  --pos-soft: #102E20;
  --neg: #F0846A;
  --neg-soft: #321813;
  --brass: #5AC8D6;
  --brass-soft: #0E2A31;
  background:
    radial-gradient(1200px 660px at 100% -12%, rgba(90,200,214,.11), transparent 60%),
    radial-gradient(1000px 540px at -12% 2%, rgba(226,172,84,.06), transparent 55%),
    var(--canvas);
}
.tally[data-theme="operator"] .card.hero {
  background: linear-gradient(135deg, #070B11 0%, #0E1A24 52%, #163742 130%);
  box-shadow: 0 1px 2px rgba(0,0,0,.4), 0 18px 46px rgba(0,0,0,.5);
}
.tally[data-theme="operator"] .card.hero::after { background: radial-gradient(circle, rgba(90,200,214,.30), transparent 65%); }
.tally[data-theme="operator"] .card.hero .netfig.pos { color: #7EE3B0; }
.tally[data-theme="operator"] .card.hero .netfig.neg { color: #FF9E86; }
.tally[data-theme="operator"] .card { box-shadow: 0 1px 2px rgba(0,0,0,.3), 0 4px 12px rgba(0,0,0,.32), 0 18px 40px rgba(0,0,0,.42); }

/* ===== THEME: Noir (black, green & red) ===== */
.tally[data-theme="noir"] {
  --canvas: #0A0D0B;
  --surface: #141A16;
  --surface-2: #1B231C;
  --ink: #E9F1EA;
  --ink-soft: #8AA08F;
  --hair: #242E26;
  --hair-strong: #34402F;
  --brand: #3FD06A;
  --brand-2: #1FA34E;
  --brand-soft: #143020;
  --violet: #8B93F0;
  --violet-soft: #1A1E3A;
  --amber: #E0B24A;
  --amber-soft: #2E2611;
  --teal: #2DD4BF;
  --teal-soft: #0E2A28;
  --pos: #28D45F;
  --pos-soft: #11331C;
  --neg: #F2553F;
  --neg-soft: #341614;
  --brass: #3FD06A;
  --brass-soft: #143020;
  background:
    radial-gradient(1200px 640px at 100% -12%, rgba(40,212,95,.10), transparent 60%),
    radial-gradient(1000px 540px at -12% 0%, rgba(242,85,63,.07), transparent 55%),
    var(--canvas);
}
.tally[data-theme="noir"] .card.hero {
  background: linear-gradient(135deg, #060A07 0%, #0E1A11 54%, #16361F 130%);
  box-shadow: 0 12px 36px rgba(0,0,0,.55);
}
.tally[data-theme="noir"] .card.hero::after { background: radial-gradient(circle, rgba(40,212,95,.30), transparent 65%); }
.tally[data-theme="noir"] .card.hero .netfig.pos { color: #6BF09A; }
.tally[data-theme="noir"] .card.hero .netfig.neg { color: #FF8C7A; }
.tally[data-theme="noir"] .card { box-shadow: 0 1px 2px rgba(0,0,0,.3), 0 4px 12px rgba(0,0,0,.35), 0 18px 40px rgba(0,0,0,.4); }

/* ===== THEME: Valentine (pink / rose) ===== */
.tally[data-theme="valentine"] {
  --canvas: #FFF0F4;
  --surface: #FFFAFB;
  --surface-2: #FFEBF1;
  --ink: #4A2330;
  --ink-soft: #A66E7E;
  --hair: #F6D7E1;
  --hair-strong: #EFBBCC;
  --brand: #D6517A;
  --brand-2: #B23E7E;
  --brand-soft: #FBDFE8;
  --violet: #B264B8;
  --violet-soft: #F4E2F4;
  --amber: #E0936F;
  --amber-soft: #FBE6D9;
  --teal: #C77FB5;
  --teal-soft: #F6E2F0;
  --pos: #4FA873;
  --pos-soft: #E0F0E5;
  --neg: #E04C6B;
  --neg-soft: #FBDEE3;
  --brass: #D6517A;
  --brass-soft: #FBDFE8;
  background:
    radial-gradient(1200px 640px at 100% -12%, rgba(214,81,122,.13), transparent 60%),
    radial-gradient(1000px 540px at -12% 0%, rgba(178,100,184,.10), transparent 55%),
    var(--canvas);
}
.tally[data-theme="valentine"] .card.hero {
  background: linear-gradient(135deg, #7A1F3A 0%, #B83A63 54%, #E27396 130%);
  box-shadow: 0 12px 36px rgba(176,58,99,.34);
}
.tally[data-theme="valentine"] .card.hero::after { background: radial-gradient(circle, rgba(255,200,220,.45), transparent 65%); }
.tally[data-theme="valentine"] .card.hero .netfig.pos { color: #BFE8CC; }
.tally[data-theme="valentine"] .card.hero .netfig.neg { color: #FFC6D2; }

.tally .mono { font-family: "Fraunces", Georgia, serif; font-variant-numeric: tabular-nums; font-feature-settings: "tnum" 1; }
.tally .disp { font-family: "Fraunces", Georgia, serif; }
.tally .netfig, .tally .figure, .tally .val, .tally .big, .tally .spent,
.tally .macro .val, .tally .mtag, .tally .amt, .tally .streak, .tally .metric .val, .tally .metric .delta {
  font-variant-numeric: tabular-nums; font-feature-settings: "tnum" 1;
}

.tally .shell { max-width: 980px; margin: 0 auto; padding: 22px 18px 60px; }

/* top bar */
.tally .topbar {
  display: flex; align-items: center; justify-content: space-between;
  margin-bottom: 22px; padding-bottom: 16px; gap: 12px;
  border-bottom: 1px solid var(--hair);
}
.tally .brand { display: flex; align-items: center; gap: 11px; }
.tally .logo {
  width: 36px; height: 36px; border-radius: 11px; flex: none; display: grid; place-items: center;
  font-family: var(--font-display); font-weight: 600; font-size: 19px; color: #FFF8EF;
  background: linear-gradient(150deg, var(--brand) 0%, var(--brand-2) 100%);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.22), 0 1px 2px rgba(0,0,0,.14), 0 7px 18px rgba(166,118,75,.30);
}
.tally .mark {
  font-family: var(--font-display); font-weight: 600; font-size: 26px;
  letter-spacing: -0.025em;
  background: linear-gradient(95deg, var(--brand-2), var(--brand));
  -webkit-background-clip: text; background-clip: text; color: transparent;
}
.tally .mark .dot { -webkit-text-fill-color: var(--teal); color: var(--teal); }
.tally .tagline { font-size: 11.5px; color: var(--ink-soft); letter-spacing: 0.01em; }

.tally .iconbtn {
  border: 1px solid var(--hair); background: var(--surface); color: var(--ink-soft);
  width: 36px; height: 36px; border-radius: 9px; cursor: pointer;
  display: grid; place-items: center; transition: border-color .15s, color .15s;
}
.tally .iconbtn:hover { color: var(--ink); border-color: var(--ink-soft); }

/* layout */
.tally .body { display: grid; grid-template-columns: 196px 1fr; gap: 18px; }
.tally .nav { display: flex; flex-direction: column; gap: 4px; }
.tally .navbtn {
  display: flex; align-items: center; gap: 11px; padding: 11px 13px; position: relative;
  border-radius: 10px; border: 1px solid transparent; background: transparent;
  color: var(--ink-soft); font-size: 14px; font-weight: 500; cursor: pointer;
  text-align: left; transition: background .15s, color .15s, box-shadow .15s;
}
.tally .navbtn:hover { background: var(--surface-2); color: var(--ink); }
.tally .navbtn.on {
  background: var(--surface); color: var(--ink); border-color: var(--hair);
  box-shadow: 0 1px 2px rgba(0,0,0,.04), 0 6px 16px rgba(0,0,0,.06);
}
.tally .navsection {
  font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .09em;
  color: var(--ink-soft); opacity: .65; padding: 14px 13px 5px;
}
.tally .navsection:first-child { padding-top: 4px; }
.tally .navbtn.navmore { color: var(--ink-soft); opacity: .8; margin-top: 6px; font-weight: 600; }
.tally .navbtn.navmore:hover { opacity: 1; }

/* cards */
.tally .card {
  background: var(--surface); border: 1px solid var(--hair); border-radius: 18px;
  padding: 20px; box-shadow: 0 1px 2px rgba(0,0,0,.03), 0 4px 10px rgba(0,0,0,.03), 0 16px 36px rgba(0,0,0,.045);
}
.tally .card + .card { margin-top: 14px; }

/* month strip */
.tally .monthstrip {
  display: flex; align-items: center; gap: 8px; margin-bottom: 14px;
}
.tally .monthstrip .m {
  font-family: "Fraunces", sans-serif; font-weight: 600; font-size: 17px; min-width: 150px;
}

/* net header */
.tally .nethead { display: flex; align-items: flex-end; justify-content: space-between; flex-wrap: wrap; gap: 14px; }
.tally .netlabel { font-size: 12px; text-transform: uppercase; letter-spacing: .08em; color: var(--ink-soft); }
.tally .netfig { font-family: "Fraunces", monospace; font-weight: 700; font-size: 42px; line-height: 1; letter-spacing: -.01em; }
.tally .netfig.pos { color: var(--pos); }
.tally .netfig.neg { color: var(--neg); }

/* hero */
.tally .card.hero {
  background: linear-gradient(135deg, #2C2017 0%, #5B402A 52%, #A6764B 130%);
  border: none; color: #FBF4E9; overflow: hidden; position: relative;
  box-shadow: 0 12px 36px rgba(91,64,42,.34);
}
.tally .card.hero::after {
  content: ""; position: absolute; top: -40%; right: -10%; width: 320px; height: 320px;
  background: radial-gradient(circle, rgba(214,176,120,.45), transparent 65%); pointer-events: none;
}
.tally .card.hero .netlabel { color: rgba(251,244,233,.66); }
.tally .card.hero .nethead > div:last-child { color: rgba(251,244,233,.74) !important; }
.tally .card.hero .netfig { color: #FBF4E9; }
.tally .card.hero .netfig.pos { color: #CBD9A8; }
.tally .card.hero .netfig.neg { color: #ECB79E; }
.tally .card.hero .stat { background: rgba(255,250,242,.10); border-color: rgba(255,250,242,.18); }
.tally .card.hero .stat .lab { color: rgba(251,244,233,.66); }

.tally .stats { display: grid; grid-template-columns: repeat(3,1fr); gap: 10px; margin-top: 20px; position: relative; }
.tally .stat { border: 1px solid var(--hair); border-radius: 12px; padding: 13px 14px; }
.tally .stat .lab { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--ink-soft); margin-bottom: 7px; display: flex; align-items: center; gap: 6px; }
.tally .stat .lab .swatch { width: 8px; height: 8px; border-radius: 50%; }
.tally .stat .val { font-family: "Fraunces", monospace; font-weight: 700; font-size: 20px; }

/* breakdown bars */
.tally .brow { display: flex; align-items: center; gap: 10px; margin-top: 10px; font-size: 13px; }
.tally .brow .nm { width: 78px; color: var(--ink-soft); }
.tally .track { flex: 1; height: 9px; background: var(--surface-2); border-radius: 6px; overflow: hidden; }
.tally .fill { height: 100%; background: linear-gradient(90deg, var(--brand), var(--amber)); border-radius: 6px; }
.tally .brow .amt { font-family: "Fraunces", monospace; font-size: 12px; width: 84px; text-align: right; }

/* section title */
.tally .sectitle { font-family: "Fraunces", sans-serif; font-weight: 600; font-size: 16px; margin: 0 0 4px; display: flex; align-items: center; gap: 9px; }
.tally .sectitle::before { content: ""; width: 4px; height: 17px; border-radius: 3px; background: var(--accent, var(--brand)); flex: none; }
.tally .secsub { font-size: 13px; color: var(--ink-soft); margin: 0 0 16px; }

/* column header row */
.tally .thead {
  display: flex; align-items: center; gap: 12px; padding: 0 4px 9px;
  border-bottom: 1.5px solid var(--hair-strong); margin-bottom: 4px;
  font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .07em; color: var(--ink-soft);
}
.tally .thead .grow { flex: 1; }
.tally .thead .c-left { width: 66px; flex: none; }
.tally .thead .c-right { text-align: right; }
.tally .thead .c-del { width: 26px; flex: none; }

/* add row */
.tally .addrow { display: grid; gap: 8px; margin-bottom: 16px; }
.tally .addrow.money { grid-template-columns: 1.4fr 1fr 1fr 0.9fr auto; }
.tally .addrow.subs  { grid-template-columns: 1.4fr 1fr 0.9fr 1fr 1fr auto; }
.tally .addrow.sched { grid-template-columns: 1.6fr 1fr 0.9fr auto; }
.tally .addrow.buy   { grid-template-columns: 1.5fr 1.2fr 0.8fr auto; }
.tally .addrow.food  { grid-template-columns: 1.5fr 1fr 1fr 0.8fr auto; }
.tally .addrow.body  { grid-template-columns: 1.1fr 0.8fr 0.8fr 0.8fr 0.8fr auto; }
.tally .addrow.hab   { grid-template-columns: 1fr auto; }
.tally .addrow.lift  { grid-template-columns: 1.4fr 0.8fr 0.8fr 1fr auto; }
.tally .addrow.sleep { grid-template-columns: 1fr 0.8fr 1.6fr auto; }
.tally .addrow.newgoal  { grid-template-columns: 1.5fr 1fr auto; }

.tally input, .tally select {
  font: inherit; font-size: 13px; padding: 9px 10px; border: 1px solid var(--hair);
  border-radius: 9px; background: var(--surface); color: var(--ink); width: 100%; min-width: 0;
}
.tally input:focus, .tally select:focus, .tally textarea:focus {
  outline: none; border-color: var(--brand);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--brand) 16%, transparent);
}
.tally .seg { display: flex; gap: 4px; }
.tally .segbtn {
  flex: 1; font-size: 12px; padding: 8px 4px; border: 1px solid var(--hair); border-radius: 8px;
  background: var(--surface); color: var(--ink-soft); cursor: pointer; font-weight: 600;
}
.tally .segbtn.on.inc { background: var(--pos-soft); color: var(--pos); border-color: var(--pos); }
.tally .segbtn.on.exp { background: var(--neg-soft); color: var(--neg); border-color: var(--neg); }

.tally .addbtn {
  display: inline-flex; align-items: center; gap: 6px; justify-content: center;
  background: linear-gradient(135deg, var(--brand), var(--brand-2)); color: #FFF8EF; border: none; border-radius: 10px; padding: 0 15px;
  font-weight: 600; font-size: 13px; cursor: pointer; white-space: nowrap;
  box-shadow: inset 0 1px 0 rgba(255,255,255,.18), 0 1px 2px rgba(0,0,0,.12), 0 6px 16px rgba(166,118,75,.22);
  transition: filter .15s ease, transform .08s ease, box-shadow .15s ease;
}
.tally .addbtn:hover { filter: brightness(1.05); box-shadow: inset 0 1px 0 rgba(255,255,255,.2), 0 2px 4px rgba(0,0,0,.12), 0 10px 22px rgba(166,118,75,.28); }
.tally .addbtn:active { transform: translateY(1px); }

/* list */
.tally .item {
  display: flex; align-items: center; gap: 12px; padding: 12px 4px;
  border-top: 1px solid var(--hair); font-size: 14px;
}
.tally .item:first-child { border-top: none; }
.tally .pill { font-size: 11px; font-weight: 600; padding: 3px 9px; border-radius: 999px; background: var(--brand-soft); color: var(--brand); white-space: nowrap; }
.tally .item .grow { flex: 1; min-width: 0; }
.tally .item .title { font-weight: 500; }
.tally .item .meta { font-size: 12px; color: var(--ink-soft); margin-top: 1px; }
.tally .item .figure { font-family: "Fraunces", monospace; font-weight: 700; }
.tally .item .figure.inc { color: var(--pos); }
.tally .item .figure.exp { color: var(--neg); }
.tally .del { border: none; background: transparent; color: #B6BCC4; cursor: pointer; padding: 5px; border-radius: 7px; display: grid; place-items: center; }
.tally .del:hover { color: var(--neg); background: var(--neg-soft); }

.tally .empty { text-align: center; color: var(--ink-soft); font-size: 14px; padding: 26px 10px; }
.tally .empty b { color: var(--ink); font-weight: 600; }

.tally .menu { position: relative; }
.tally .menupanel {
  position: absolute; right: 0; top: 44px; z-index: 20; width: 220px;
  background: var(--surface); border: 1px solid var(--hair); border-radius: 14px;
  box-shadow: 0 2px 6px rgba(0,0,0,.06), 0 18px 48px rgba(0,0,0,.16); padding: 14px;
}
.tally .menupanel label { display: block; font-size: 12px; color: var(--ink-soft); margin-bottom: 6px; }
.tally .menupanel label + label, .tally .themepick + label { margin-top: 14px; }
.tally .themepick { display: flex; flex-direction: column; gap: 7px; margin-bottom: 4px; }
.tally .themeopt { display: flex; align-items: center; gap: 10px; padding: 7px 9px; border: 1px solid var(--hair-strong); background: var(--surface-2); border-radius: 10px; cursor: pointer; transition: border-color .12s; }
.tally .themeopt:hover { border-color: var(--brand); }
.tally .themeopt.on { border-color: var(--brand); box-shadow: 0 0 0 1px var(--brand); }
.tally .themeswatches { display: inline-flex; flex: none; border-radius: 5px; overflow: hidden; border: 1px solid var(--hair); }
.tally .themeswatches span { width: 15px; height: 18px; display: block; }
.tally .themename { font-size: 13px; font-weight: 600; color: var(--ink); }
.tally .danger {
  margin-top: 12px; width: 100%; border: 1px solid var(--neg); color: var(--neg);
  background: var(--neg-soft); border-radius: 9px; padding: 8px; font-size: 13px; font-weight: 600; cursor: pointer;
}
.tally .banner { font-size: 12px; color: var(--ink-soft); text-align: center; margin-bottom: 12px; }
.tally .banner.offline { color: var(--amber); background: color-mix(in srgb, var(--amber) 12%, transparent); border: 1px solid color-mix(in srgb, var(--amber) 35%, transparent); border-radius: 10px; padding: 8px 12px; font-weight: 600; }

/* buy list */
.tally .buyitem { display: flex; align-items: center; gap: 12px; padding: 12px 4px; border-top: 1px solid var(--hair); font-size: 14px; }
.tally .buyitem:first-of-type { border-top: none; }
.tally .check {
  width: 22px; height: 22px; flex: none; border: 1.5px solid var(--ink-soft); border-radius: 6px;
  background: var(--surface); cursor: pointer; display: grid; place-items: center; color: #fff; transition: background .12s, border-color .12s;
}
.tally .check:hover { border-color: var(--ink); }
.tally .buyitem.done .check { background: var(--pos); border-color: var(--pos); }
.tally .buyitem .grow { flex: 1; min-width: 0; }
.tally .buyitem .title { font-weight: 500; }
.tally .buyitem .meta { font-size: 12px; color: var(--ink-soft); margin-top: 1px; }
.tally .buyitem.done .title { text-decoration: line-through; color: var(--ink-soft); }
.tally .buyitem.done .meta { opacity: .6; }
.tally .buyitem .figure { font-family: "Fraunces", monospace; font-weight: 700; }
.tally .buyitem.done .figure { color: var(--ink-soft); text-decoration: line-through; }

.tally .buytotals {
  display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  margin-top: 6px; padding-top: 14px; border-top: 2px solid var(--ink);
}
.tally .buytotals .lab { font-size: 12px; text-transform: uppercase; letter-spacing: .07em; color: var(--ink-soft); margin-right: 8px; }
.tally .buytotals .big { font-family: "Fraunces", monospace; font-weight: 700; font-size: 22px; }
.tally .buytotals .muted { font-size: 12px; color: var(--ink-soft); }

/* food / meal plan */
.tally .macrobar { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 18px; }
.tally .macro { border: 1px solid var(--hair); border-radius: 12px; padding: 13px 14px; background: var(--surface-2); }
.tally .macro .lab { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--ink-soft); margin-bottom: 6px; }
.tally .macro .val { font-family: "Fraunces", monospace; font-weight: 700; font-size: 21px; }
.tally .macro .tgt { font-size: 11px; color: var(--ink-soft); margin-top: 3px; }

/* photo macro estimation */
.tally .snapwrap { display: flex; flex-direction: column; gap: 6px; margin-bottom: 10px; }
.tally .snapbtn {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px; align-self: flex-start;
  background: linear-gradient(135deg, var(--brand), var(--brand-2)); color: #FFF8EF; border: none;
  border-radius: 11px; padding: 11px 18px; font-size: 14px; font-weight: 600; cursor: pointer;
  box-shadow: 0 4px 14px rgba(0,0,0,.18); transition: filter .15s, transform .05s;
}
.tally .snapbtn:hover { filter: brightness(1.06); }
.tally .snapbtn:active { transform: translateY(1px); }
.tally .snapbtn:disabled { opacity: .7; cursor: default; }
.tally .snaphint { font-size: 11.5px; color: var(--ink-soft); }
.tally .snaperr { font-size: 12.5px; color: var(--neg); background: var(--neg-soft); border: 1px solid var(--neg); border-radius: 9px; padding: 9px 12px; margin-bottom: 12px; }
.tally .spin { animation: tspin 1s linear infinite; }
@keyframes tspin { to { transform: rotate(360deg); } }

.tally .estcard { border: 1px solid var(--brand); background: var(--surface-2); border-radius: 14px; padding: 14px; margin-bottom: 14px; box-shadow: 0 6px 20px rgba(0,0,0,.06); }
.tally .estrow { display: flex; gap: 13px; }
.tally .estthumb { width: 78px; height: 78px; flex: none; border-radius: 11px; object-fit: cover; border: 1px solid var(--hair); }
.tally .estbody { flex: 1; min-width: 0; }
.tally .esttop { display: flex; align-items: center; gap: 8px; justify-content: space-between; margin-bottom: 9px; }
.tally .estname { font-family: "Fraunces", Georgia, serif; font-weight: 600; font-size: 15px; padding: 5px 8px; }
.tally .conf-high { color: var(--pos); background: var(--pos-soft); }
.tally .conf-medium { color: var(--amber); background: var(--amber-soft); }
.tally .conf-low { color: var(--ink-soft); background: var(--surface); }
.tally .estfields { display: grid; grid-template-columns: 1fr 1fr; gap: 9px; }
.tally .estfields label { font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: var(--ink-soft); display: flex; flex-direction: column; gap: 5px; }
.tally .estfields input { font-family: "Fraunces", Georgia, serif; font-weight: 700; font-size: 17px; padding: 7px 9px; }
.tally .estnote { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ink-soft); margin-top: 9px; }
.tally .estactions { display: flex; gap: 9px; justify-content: flex-end; margin-top: 13px; }
.tally .estactions .ghostbtn { width: auto; margin-top: 0; display: inline-flex; align-items: center; gap: 5px; }
.tally .estactions .addbtn { padding: 9px 16px; }
.tally .estdiscard { color: var(--ink-soft); }
.tally .estfine { font-size: 11px; color: var(--ink-soft); margin-top: 10px; font-style: italic; }

.tally .orline { display: flex; align-items: center; gap: 12px; margin: 4px 0 12px; color: var(--ink-soft); font-size: 11px; text-transform: uppercase; letter-spacing: .07em; }
.tally .orline::before, .tally .orline::after { content: ""; flex: 1; height: 1px; background: var(--hair); }

.tally .todayintake { margin-bottom: 6px; }
.tally .intakerow { display: flex; align-items: center; gap: 11px; padding: 10px 2px; border-top: 1px solid var(--hair); font-size: 14px; }
.tally .ipill { width: 26px; height: 26px; flex: none; border-radius: 8px; display: grid; place-items: center; background: var(--brand-soft); color: var(--brand); }

/* AI coach */
.tally .coachcard { display: flex; flex-direction: column; }
.tally .chatscroll { display: flex; flex-direction: column; gap: 14px; min-height: 220px; max-height: 56vh; overflow-y: auto; padding: 6px 2px 4px; margin: 6px 0; }
.tally .chatempty { text-align: center; color: var(--ink-soft); margin: auto; max-width: 360px; padding: 18px 8px; }
.tally .chatemptyicon { width: 44px; height: 44px; border-radius: 13px; margin: 0 auto 12px; display: grid; place-items: center; background: var(--brand-soft); color: var(--brand); }
.tally .chatempty p { font-size: 13.5px; line-height: 1.55; }
.tally .cmsg { display: flex; flex-direction: column; gap: 4px; max-width: 86%; }
.tally .cmsg.user { align-self: flex-end; align-items: flex-end; }
.tally .cmsg.assistant { align-self: flex-start; }
.tally .cwho { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .07em; color: var(--brand); padding-left: 2px; }
.tally .cbubble { font-size: 14px; line-height: 1.55; padding: 11px 14px; border-radius: 14px; }
.tally .cmsg.user .cbubble { background: linear-gradient(135deg, var(--brand), var(--brand-2)); color: #FFF8EF; border-bottom-right-radius: 5px; }
.tally .cmsg.assistant .cbubble { background: var(--surface-2); border: 1px solid var(--hair); color: var(--ink); border-bottom-left-radius: 5px; }
.tally .cbubble .cpar { margin: 0; }
.tally .cbubble .cpar + .cpar, .tally .cbubble .cpar + .cbul, .tally .cbubble .cbul + .cpar { margin-top: 9px; }
.tally .cbubble .cbul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }
.tally .cbubble .cbul li { line-height: 1.5; }
.tally .cbubble.typing { display: inline-flex; gap: 5px; align-items: center; padding: 14px 16px; }
.tally .cbubble.typing span { width: 7px; height: 7px; border-radius: 50%; background: var(--ink-soft); opacity: .5; animation: cbounce 1.1s infinite ease-in-out; }
.tally .cbubble.typing span:nth-child(2) { animation-delay: .15s; }
.tally .cbubble.typing span:nth-child(3) { animation-delay: .3s; }
@keyframes cbounce { 0%, 60%, 100% { transform: translateY(0); opacity: .4; } 30% { transform: translateY(-4px); opacity: .9; } }
.tally .starters { display: flex; flex-wrap: wrap; gap: 8px; margin: 4px 0 12px; }
.tally .starterchip { font-size: 12.5px; font-weight: 600; padding: 9px 13px; border-radius: 999px; border: 1px solid var(--hair-strong); background: var(--surface-2); color: var(--ink); cursor: pointer; transition: border-color .12s, color .12s; text-align: left; }
.tally .starterchip:hover { border-color: var(--brand); color: var(--brand); }
.tally .chatbar { display: flex; gap: 9px; align-items: stretch; margin-top: auto; }
.tally .chatinput { flex: 1; font-family: "Fraunces", Georgia, serif; font-size: 14px; padding: 11px 13px; }
.tally .chatsend { padding: 0 16px; }

/* coach memory notes */
.tally .cnotes { border: 1px solid var(--hair); border-radius: 12px; background: var(--surface-2); margin-bottom: 12px; overflow: hidden; }
.tally .cnoteshead { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 13px; background: none; border: none; cursor: pointer; color: var(--ink); }
.tally .cnoteshead > span:first-child { display: inline-flex; align-items: center; gap: 7px; font-size: 12.5px; font-weight: 700; color: var(--brand); }
.tally .cnoteslist { padding: 2px 6px 8px; }
.tally .cnote { display: flex; align-items: center; gap: 9px; padding: 8px 7px; border-top: 1px solid var(--hair); font-size: 13px; }
.tally .cnotedate { font-size: 11px; color: var(--ink-soft); flex: none; font-family: "Fraunces", Georgia, serif; }
.tally .cnotearea { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; color: var(--brand); background: var(--brand-soft); padding: 2px 7px; border-radius: 999px; flex: none; }
.tally .cnotetext { flex: 1; min-width: 0; line-height: 1.4; }

/* persona picker */
.tally .coachhdr { display: flex; align-items: center; gap: 12px; }
.tally .personawrap { position: relative; }
.tally .personabtn { display: inline-flex; align-items: center; gap: 7px; padding: 6px 10px; border: 1px solid var(--hair-strong); background: var(--surface-2); border-radius: 999px; cursor: pointer; color: var(--ink); font-size: 12.5px; font-weight: 600; }
.tally .personabtn:hover { border-color: var(--brand); }
.tally .pemoji { font-size: 15px; line-height: 1; }
.tally .personascrim { position: fixed; inset: 0; z-index: 60; }
.tally .personamenu { position: absolute; z-index: 61; top: calc(100% + 6px); right: 0; width: 232px; background: var(--surface); border: 1px solid var(--hair); border-radius: 13px; box-shadow: 0 12px 30px rgba(0,0,0,.18); padding: 6px; }
.tally .personamenu.up { top: auto; bottom: calc(100% + 6px); }
.tally .personaopt { display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 10px; border: none; background: none; border-radius: 9px; cursor: pointer; text-align: left; }
.tally .personaopt:hover { background: var(--surface-2); }
.tally .personaopt.on { background: var(--brand-soft); }
.tally .personaopt .pemoji { font-size: 19px; }
.tally .pmeta { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.tally .pname { font-size: 13px; font-weight: 600; color: var(--ink); }
.tally .pblurb { font-size: 11px; color: var(--ink-soft); }

/* floating coach dock */
.tally .coachdock { position: fixed; right: 20px; bottom: 20px; z-index: 50; }
.tally .dockbubble {
  width: 58px; height: 58px; border-radius: 50%; border: none; cursor: pointer; position: relative;
  background: linear-gradient(135deg, var(--brand), var(--brand-2));
  box-shadow: 0 8px 22px rgba(0,0,0,.28); display: grid; place-items: center;
  transition: transform .12s, box-shadow .12s;
}
.tally .dockbubble:hover { transform: translateY(-2px); box-shadow: 0 12px 28px rgba(0,0,0,.34); }
.tally .bubbleemoji { font-size: 26px; line-height: 1; }
.tally .bubblechat { position: absolute; right: -2px; bottom: -2px; width: 22px; height: 22px; border-radius: 50%; background: var(--surface); color: var(--brand); display: grid; place-items: center; box-shadow: 0 2px 6px rgba(0,0,0,.2); }
.tally .dockpanel {
  width: 360px; max-width: calc(100vw - 32px); height: 540px; max-height: calc(100vh - 120px);
  background: var(--surface); border: 1px solid var(--hair-strong); border-radius: 18px;
  box-shadow: 0 18px 50px rgba(0,0,0,.3); display: flex; flex-direction: column; overflow: hidden;
  animation: dockpop .16s ease-out;
}
@keyframes dockpop { from { opacity: 0; transform: translateY(10px) scale(.98); } to { opacity: 1; transform: none; } }
.tally .dockhead { display: flex; align-items: center; gap: 9px; padding: 11px 12px; border-bottom: 1px solid var(--hair); background: var(--surface-2); }
.tally .docktitle { flex: 1; min-width: 0; font-weight: 700; font-size: 13.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tally .dockarea { color: var(--ink-soft); font-weight: 500; }
.tally .dockheadbtns { display: flex; gap: 4px; flex: none; }
.tally .dockicon { width: 30px; height: 30px; border-radius: 8px; border: none; background: none; color: var(--ink-soft); cursor: pointer; display: grid; place-items: center; }
.tally .dockicon:hover { background: var(--surface); color: var(--ink); }
.tally .dockpanel .cnotes { margin: 10px 12px 0; }
.tally .dockpanel .chatscroll { padding: 12px; margin: 0; }
.tally .dockpanel .chatscroll.mini { flex: 1; max-height: none; min-height: 0; }
.tally .dockpanel .starters { padding: 0 12px; }
.tally .dockpanel .chatbar { padding: 10px 12px 12px; margin-top: 0; }
.tally .dockpanel .snaperr { margin: 0 12px; }
.tally .bigemoji { font-size: 30px; line-height: 1; }

@media (max-width: 560px) {
  .tally .coachdock { right: 14px; bottom: 14px; }
  .tally .dockpanel { width: calc(100vw - 28px); height: calc(100vh - 96px); }
}





.tally .meal { display: flex; gap: 13px; padding: 13px 0; border-top: 1px solid var(--hair); }
.tally .meal:first-of-type { border-top: none; }
.tally .meal .mtime { width: 96px; flex: none; }
.tally .meal .mname { font-weight: 600; font-size: 14px; }
.tally .meal .mwhen { font-size: 11px; color: var(--ink-soft); margin-top: 2px; }
.tally .meal .mbody { flex: 1; min-width: 0; }
.tally .meal .mfoods { font-size: 13.5px; line-height: 1.45; }
.tally .meal .mmacros { display: flex; gap: 7px; margin-top: 7px; }
.tally .mtag { font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 999px; font-family: "Fraunces", monospace; }
.tally .mtag.kcal { background: var(--amber-soft); color: #9A7430; }
.tally .mtag.prot { background: var(--pos-soft); color: var(--pos); }

.tally .note { font-size: 13px; color: var(--ink-soft); line-height: 1.5; background: var(--surface-2); border: 1px solid var(--hair); border-radius: 11px; padding: 12px 13px; margin-top: 6px; }

.tally .budgetbar { margin: 4px 0 16px; }
.tally .budgetbar .row { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13px; margin-bottom: 8px; flex-wrap: wrap; }
.tally .budgetbar .spent { font-family: "Fraunces", monospace; font-weight: 700; font-size: 18px; }
.tally .budgetbar .budget-input { width: 84px; }
.tally .bigtrack { height: 11px; background: var(--surface-2); border-radius: 7px; overflow: hidden; }
.tally .bigfill { height: 100%; border-radius: 7px; transition: width .25s; }

/* body & progress */
.tally .metrics { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; margin-bottom: 16px; }
.tally .metric { border: 1px solid var(--hair); border-radius: 12px; padding: 13px 14px; }
.tally .metric .lab { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--ink-soft); margin-bottom: 6px; }
.tally .metric .val { font-family: "Fraunces", monospace; font-weight: 700; font-size: 22px; display: flex; align-items: baseline; gap: 8px; }
.tally .metric .unit { font-size: 12px; color: var(--ink-soft); font-weight: 400; }
.tally .metric .delta { font-size: 12px; font-weight: 600; font-family: "Fraunces", monospace; }
.tally .delta.up { color: var(--pos); }
.tally .delta.down { color: var(--neg); }
.tally .delta.flat { color: var(--ink-soft); }

.tally .measures { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
.tally .measures .metric .val { font-size: 18px; }

.tally .spark { width: 100%; height: 96px; display: block; margin: 4px 0 6px; }
.tally .sparkwrap { border: 1px solid var(--hair); border-radius: 12px; padding: 14px; background: var(--surface-2); margin-bottom: 16px; }
.tally .sparkwrap .cap { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--ink-soft); margin-bottom: 4px; }

/* habits */
.tally .habsum { font-size: 13px; color: var(--ink-soft); margin-bottom: 14px; }
.tally .habsum b { color: var(--ink); }
.tally .habrow { display: flex; align-items: center; gap: 12px; padding: 12px 4px; border-top: 1px solid var(--hair); }
.tally .habrow:first-of-type { border-top: none; }
.tally .habname { flex: 1; min-width: 0; font-weight: 500; font-size: 14px; }
.tally .streak { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 700; font-family: "Fraunces", monospace; color: var(--amber); white-space: nowrap; }
.tally .streak.zero { color: var(--ink-soft); }
.tally .week { display: flex; gap: 4px; }
.tally .wd { width: 13px; height: 13px; border-radius: 4px; background: var(--surface-2); }
.tally .wd.on { background: linear-gradient(135deg, var(--brand), var(--brand-2)); }
.tally .wd.today { box-shadow: 0 0 0 2px var(--surface), 0 0 0 3px var(--brand); }
.tally .check.on { background: var(--pos); border-color: var(--pos); }

/* workout */
.tally .splitrow { display: flex; gap: 13px; padding: 11px 0; border-top: 1px solid var(--hair); }
.tally .splitrow:first-of-type { border-top: none; }
.tally .splitday { width: 100px; flex: none; }
.tally .splitday .d { font-weight: 600; font-size: 14px; font-family: "Fraunces", serif; }
.tally .splitday .f { font-size: 11px; color: var(--ink-soft); margin-top: 2px; }
.tally .splitlifts { flex: 1; font-size: 13px; line-height: 1.5; }
.tally .prgrid { display: grid; grid-template-columns: repeat(auto-fit, minmax(118px, 1fr)); gap: 10px; margin-bottom: 6px; }
.tally .pr { border: 1px solid var(--hair); border-radius: 12px; padding: 12px; background: var(--surface-2); }
.tally .pr .n { font-size: 12px; color: var(--ink-soft); margin-bottom: 7px; min-height: 30px; line-height: 1.3; }
.tally .pr .w { font-family: "Fraunces", serif; font-weight: 700; font-size: 21px; }
.tally .pr .w span { font-size: 12px; color: var(--ink-soft); font-weight: 400; }
.tally .pr .prdate { font-size: 10.5px; color: var(--ink-soft); margin-top: 5px; }
.tally .bestgrouplabel { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .07em; color: var(--brand); margin-bottom: 7px; }
.tally .finehint { font-size: 11.5px; color: var(--ink-soft); margin: -2px 0 6px; }

/* sleep */
.tally .sleepbars { display: flex; align-items: flex-end; gap: 8px; height: 124px; margin: 8px 0; }
.tally .sb { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 5px; height: 100%; justify-content: flex-end; }
.tally .sb .bar { width: 100%; max-width: 36px; border-radius: 7px 7px 4px 4px; min-height: 4px; transition: height .25s; }
.tally .sb .bl { font-size: 10px; color: var(--ink-soft); }
.tally .sb .hh { font-size: 11px; font-weight: 700; font-family: "Fraunces", serif; }
.tally .qpick { display: flex; gap: 5px; }
.tally .qbtn { flex: 1; font-size: 11px; font-weight: 600; padding: 8px 4px; border: 1px solid var(--hair); border-radius: 8px; background: var(--surface-2); color: var(--ink-soft); cursor: pointer; }

/* savings */
.tally .goal { border: 1px solid var(--hair); border-radius: 14px; padding: 16px; margin-bottom: 12px; background: var(--surface-2); }
.tally .goal .gtop { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; margin-bottom: 11px; }
.tally .goal .gname { font-weight: 600; font-size: 15px; font-family: "Fraunces", serif; }
.tally .goal .gnote { font-size: 12px; color: var(--ink-soft); margin-top: 2px; }
.tally .goal .gnums { font-family: "Fraunces", serif; font-weight: 700; font-size: 15px; white-space: nowrap; text-align: right; }
.tally .goal .gnums span { color: var(--ink-soft); font-weight: 400; }
.tally .goal .gpct { font-size: 12px; color: var(--ink-soft); margin-top: 8px; display: flex; justify-content: space-between; gap: 8px; }
.tally .goal .gadd { display: flex; gap: 8px; margin-top: 13px; }
.tally .goal .gadd input { max-width: 140px; }

/* ===== command center (Overview) ===== */
.tally .cmdtop { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.tally .cmddate { font-size: 19px; font-weight: 600; }
.tally .cmdline { font-family: "Fraunces", Georgia, serif; font-style: italic; font-size: 17px; margin: 12px 0 14px; color: rgba(251,244,233,.92); }
.tally .cmdprimary { display: flex; gap: 11px; align-items: baseline; background: rgba(255,250,242,.10); border: 1px solid rgba(255,250,242,.18); border-radius: 12px; padding: 12px 14px; font-weight: 600; font-size: 14.5px; }
.tally .cmdprimary .plab { font-size: 10px; text-transform: uppercase; letter-spacing: .09em; color: rgba(251,244,233,.6); flex: none; }
.tally .cmdchips { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 10px; }
.tally .cchip { font-size: 12px; padding: 5px 11px; border-radius: 999px; background: rgba(255,250,242,.10); border: 1px solid rgba(255,250,242,.16); color: rgba(251,244,233,.88); }
.tally .warnstrip { margin-top: 10px; background: rgba(194,147,74,.26); border: 1px solid rgba(228,207,166,.42); color: #F3E7CF; font-size: 12.5px; padding: 8px 12px; border-radius: 9px; }
.tally .cmdprep { margin-top: 11px; font-size: 12.5px; color: rgba(251,244,233,.7); }

.tally .dock { display: flex; gap: 7px; overflow-x: auto; padding: 3px 1px; margin: 14px 0 6px; scrollbar-width: none; }
.tally .dock::-webkit-scrollbar { display: none; }
.tally .dockbtn { display: inline-flex; align-items: center; gap: 5px; flex: none; font-size: 12.5px; font-weight: 600; padding: 8px 13px; border-radius: 999px; border: 1px solid var(--hair-strong); background: var(--surface); color: var(--ink-soft); cursor: pointer; transition: background .12s, color .12s, border-color .12s; }
.tally .dockbtn:hover { border-color: var(--brand); color: var(--brand); }
.tally .dockbtn.on { background: var(--pos); border-color: var(--pos); color: #FFF8EF; }
.tally .dockbtn.pf { border-style: dashed; }

.tally .qwrap { display: flex; gap: 8px; margin: 8px 0 4px; }
.tally .qinput { flex: 1; font-family: "Fraunces", Georgia, serif; }
.tally .qwrap .addbtn { padding: 10px 16px; }
.tally .qmsg { font-size: 12px; color: var(--pos); margin: 2px 2px 4px; }
.tally .qmsg.err { color: var(--neg); }

.tally .twocol { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-top: 14px; }
.tally .twocol .card + .card { margin-top: 0; }
.tally .twocol + .card { margin-top: 14px; }
.tally .scorebig { font-family: "Fraunces", Georgia, serif; font-weight: 700; font-size: 48px; line-height: 1; display: flex; align-items: baseline; gap: 12px; margin: 4px 0 12px; }
.tally .scorelabel { font-size: 14px; font-weight: 600; color: var(--ink-soft); }
.tally .reason { font-size: 13px; color: var(--ink-soft); line-height: 1.5; }
.tally .scoreaction { margin-top: 10px; font-size: 13.5px; font-weight: 600; background: var(--brass-soft); color: var(--brand); border-radius: 9px; padding: 9px 12px; }
.tally .readylabel { font-family: "Fraunces", Georgia, serif; font-weight: 700; font-size: 21px; margin: 2px 0 10px; }
.tally .instr { font-size: 13px; color: var(--ink); background: var(--surface-2); border: 1px solid var(--hair); border-radius: 9px; padding: 8px 11px; margin-top: 6px; }

.tally .cardtop { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 4px; border: none; background: none; padding: 0; width: 100%; cursor: default; }
.tally .statuschip { font-size: 11px; font-weight: 700; padding: 4px 11px; border-radius: 999px; white-space: nowrap; }
.tally .protocols { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; }
.tally .pgroup { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .07em; color: var(--ink-soft); margin-bottom: 7px; }
.tally .prow { display: flex; align-items: center; gap: 8px; font-size: 13px; padding: 5px 0; border: none; background: none; cursor: pointer; text-align: left; width: 100%; color: var(--ink); }
.tally .prow.asrow { cursor: default; }
.tally .pdot { width: 14px; height: 14px; border-radius: 5px; border: 1.5px solid var(--hair-strong); flex: none; }
.tally .pdot.on { background: var(--pos); border-color: var(--pos); }
.tally .deflock { margin-top: 12px; font-size: 12.5px; color: var(--ink-soft); background: var(--surface-2); border: 1px dashed var(--hair-strong); border-radius: 10px; padding: 9px 12px; }

.tally .gaps { display: grid; gap: 12px; }
.tally .glabel { display: flex; justify-content: space-between; font-size: 12.5px; color: var(--ink-soft); margin-bottom: 6px; }
.tally .glabel span:last-child { font-family: "Fraunces", Georgia, serif; font-weight: 700; color: var(--ink); }

.tally .moneyrow { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
.tally .mcell { border: 1px solid var(--hair); border-radius: 11px; padding: 11px 12px; background: var(--surface-2); }
.tally .mlab { font-size: 10.5px; text-transform: uppercase; letter-spacing: .06em; color: var(--ink-soft); margin-bottom: 5px; }
.tally .mval { font-family: "Fraunces", Georgia, serif; font-weight: 700; font-size: 17px; }

.tally .intelchips { display: flex; gap: 9px; flex-wrap: wrap; }
.tally .ichip { display: inline-flex; align-items: center; gap: 7px; font-size: 12.5px; padding: 7px 12px; border: 1px solid var(--hair); border-radius: 999px; background: var(--surface-2); }
.tally .ichip b { font-size: 10px; text-transform: uppercase; letter-spacing: .06em; color: var(--ink-soft); }
.tally .ghostlink { margin-top: 12px; border: none; background: none; color: var(--brand); font-size: 12.5px; font-weight: 600; cursor: pointer; padding: 0; }
.tally .ghostbtn { display: block; width: 100%; margin-top: 9px; border: 1px solid var(--hair-strong); background: var(--surface-2); color: var(--ink); border-radius: 9px; padding: 8px; font-size: 13px; font-weight: 600; cursor: pointer; }
.tally .wkhead { cursor: pointer; }
.tally .wkgrid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-top: 8px; }

/* schedule */
.tally .schedtop { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 16px; flex-wrap: wrap; }
.tally .vtoggle { display: flex; gap: 4px; }
.tally .vtoggle .segbtn { padding: 8px 16px; flex: none; }
.tally .segbtn.on2 { background: var(--brand); color: #fff; border-color: var(--brand); }

.tally .daynav { display: flex; align-items: center; gap: 10px; }
.tally .todaybtn {
  border: 1px solid var(--hair); background: var(--surface); color: var(--ink-soft);
  border-radius: 9px; padding: 8px 13px; font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap;
  transition: border-color .15s, color .15s;
}
.tally .todaybtn:hover { border-color: var(--brand); color: var(--brand); }

.tally .cal { display: grid; grid-template-columns: repeat(7, 1fr); gap: 6px; }
.tally .cal.head { margin-bottom: 6px; }
.tally .dow { text-align: center; font-size: 11px; color: var(--ink-soft); font-weight: 600; }
.tally .cell {
  aspect-ratio: 1 / 1; border: 1px solid var(--hair); border-radius: 10px; background: var(--surface);
  cursor: pointer; padding: 7px; display: flex; flex-direction: column; align-items: flex-start; gap: 5px;
  transition: border-color .12s, background .12s;
}
.tally .cell:hover { background: var(--surface-2); border-color: var(--ink-soft); }
.tally .cell.sel { border-color: var(--ink); box-shadow: inset 0 0 0 1px var(--ink); }
.tally .cell.today .dnum { color: var(--brass); }
.tally .cell .dnum { font-size: 13px; font-weight: 600; font-family: "Fraunces", sans-serif; }
.tally .cdot { width: 9px; height: 9px; border-radius: 50%; display: inline-block; flex: none; }
.tally .cell .cev { margin-top: auto; font-size: 9px; color: var(--ink-soft); line-height: 1.1; }

.tally .legend { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 14px; padding-top: 13px; border-top: 1px solid var(--hair); }
.tally .lg { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ink-soft); }

.tally .dayhead { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; flex-wrap: wrap; }
.tally .ddate { font-size: 18px; font-weight: 600; }
.tally .badge { display: inline-block; margin-top: 7px; color: #fff; font-size: 12px; font-weight: 600; padding: 4px 11px; border-radius: 999px; }

.tally .chips { display: flex; flex-wrap: wrap; gap: 7px; }
.tally .chip {
  display: inline-flex; align-items: center; gap: 7px; font-size: 12px; font-weight: 600;
  padding: 7px 11px; border: 1px solid var(--hair); border-radius: 999px; background: var(--surface-2);
  color: var(--ink-soft); cursor: pointer; transition: border-color .12s, color .12s;
}
.tally .chip.on { background: var(--surface); border-color: var(--brand); color: var(--ink); }

.tally .subhead { font-size: 12px; text-transform: uppercase; letter-spacing: .07em; color: var(--ink-soft); margin: 20px 0 11px; font-weight: 600; }

.tally .timeline { display: flex; flex-direction: column; }
.tally .tline { display: flex; align-items: flex-start; gap: 11px; padding: 9px 0; border-top: 1px solid var(--hair); font-size: 13.5px; }
.tally .tline:first-child { border-top: none; }
.tally .ttime { width: 50px; flex: none; font-size: 12px; color: var(--ink-soft); padding-top: 1px; }
.tally .tdot { width: 8px; height: 8px; border-radius: 50%; flex: none; margin-top: 6px; }
.tally .ttext { flex: 1; line-height: 1.45; }

@media (max-width: 720px) {
  .tally .body { grid-template-columns: 1fr; }
  .tally .twocol { grid-template-columns: 1fr; }
  .tally .twocol .card + .card { margin-top: 14px; }
  .tally .protocols { grid-template-columns: 1fr; }
  .tally .moneyrow, .tally .wkgrid { grid-template-columns: repeat(2, 1fr); }
  .tally .prevcat { width: 96px; }
  .tally .prevamt { width: 66px; }
  .tally .catname { width: 92px; }
  .tally .catamt { width: 88px; }
  .tally .crgrid { grid-template-columns: repeat(2, 1fr); }
  .tally .nav { flex-direction: row; overflow-x: auto; gap: 6px; margin: 0 -4px 14px; padding: 2px 4px 6px; scrollbar-width: none; align-items: center; }
  .tally .nav::-webkit-scrollbar { display: none; }
  .tally .navbtn { flex: none; white-space: nowrap; padding: 9px 14px; }
  .tally .navsection { flex: none; padding: 0 2px 0 8px; align-self: center; border-left: 1px solid var(--hair); margin-left: 2px; }
  .tally .navsection:first-child { border-left: none; padding-left: 2px; }
  .tally .stats { grid-template-columns: 1fr; }
  .tally .addrow.money, .tally .addrow.subs, .tally .addrow.sched, .tally .addrow.buy, .tally .addrow.food, .tally .addrow.body, .tally .addrow.lift, .tally .addrow.sleep, .tally .addrow.newgoal { grid-template-columns: 1fr 1fr; }
  .tally .addrow .addbtn { grid-column: 1 / -1; padding: 10px; }
}

/* ===== polish: scrollbars, selection, focus, theme transitions, loader ===== */
.tally ::selection { background: var(--brand-soft); color: var(--ink); }
.tally *::-webkit-scrollbar { width: 10px; height: 10px; }
.tally *::-webkit-scrollbar-track { background: transparent; }
.tally *::-webkit-scrollbar-thumb { background: var(--hair-strong); border-radius: 999px; border: 2px solid transparent; background-clip: padding-box; }
.tally *::-webkit-scrollbar-thumb:hover { background: var(--ink-soft); background-clip: padding-box; }
.tally .chatscroll, .tally .dockpanel { scrollbar-width: thin; scrollbar-color: var(--hair-strong) transparent; }
.tally button:focus-visible, .tally .navbtn:focus-visible, .tally .dockbubble:focus-visible, .tally .starterchip:focus-visible, .tally .dockbtn:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
.tally :focus:not(:focus-visible) { outline: none; }
/* smooth the snap when switching colour themes */
.tally, .tally .card, .tally input, .tally select, .tally .macro, .tally .mcell, .tally .metric, .tally .goal, .tally .pr, .tally .cbubble, .tally .dockpanel, .tally .personabtn, .tally .statuschip, .tally .cnotes, .tally .instr {
  transition: background-color .24s ease, border-color .24s ease, color .24s ease;
}
.tally .coachdock { bottom: calc(20px + env(safe-area-inset-bottom, 0px)); }
/* premium loading screen */
.tally .loadwrap { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px; min-height: 70vh; }
.tally .loadlogo { width: 56px; height: 56px; border-radius: 16px; display: grid; place-items: center; font-family: "Fraunces", serif; font-weight: 700; font-size: 28px; color: #FFF8EF; background: linear-gradient(135deg, var(--brand), var(--brand-2)); box-shadow: 0 8px 22px rgba(0,0,0,.22); animation: loadpulse 1.5s ease-in-out infinite; }
.tally .loadword { font-family: "Fraunces", serif; font-weight: 600; font-size: 20px; background: linear-gradient(95deg, var(--brand-2), var(--brand)); -webkit-background-clip: text; background-clip: text; color: transparent; }
.tally .loadsub { font-size: 12.5px; color: var(--ink-soft); }
@keyframes loadpulse { 0%, 100% { transform: scale(1); opacity: 1; } 50% { transform: scale(1.06); opacity: .82; } }

@media (max-width: 560px) {
  .tally .coachdock { bottom: calc(14px + env(safe-area-inset-bottom, 0px)); }
}
/* planner / day templates */
.tally .draftwrap { margin-top: 14px; border: 1px solid var(--brand); border-radius: 14px; padding: 14px; background: var(--surface-2); }
.tally .drafthead { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
.tally .draftemoji, .tally .tmplemoji { font-size: 22px; line-height: 1; flex: none; }
.tally .draftname { font-family: "Fraunces", Georgia, serif; font-weight: 700; font-size: 17px; padding: 6px 9px; }
.tally .planlist { display: flex; flex-direction: column; }
.tally .planblock { display: flex; align-items: center; gap: 11px; padding: 9px 0; border-top: 1px solid var(--hair); }
.tally .planblock:first-child { border-top: none; }
.tally .pbtime { font-family: "Fraunces", Georgia, serif; font-weight: 700; font-size: 13px; width: 46px; flex: none; color: var(--ink-soft); }
.tally .pbbar { width: 4px; align-self: stretch; border-radius: 3px; flex: none; min-height: 18px; }
.tally .pblabel { flex: 1; min-width: 0; font-size: 14px; }
.tally .pbtag { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; flex: none; }
.tally .planedit { display: flex; align-items: center; gap: 7px; padding: 5px 0; }
.tally .peTime { width: 92px; flex: none; }
.tally .peLabel { flex: 1; min-width: 50px; }
.tally .peTag { width: 92px; flex: none; }
.tally .refinebar { display: flex; gap: 8px; margin-top: 12px; }
.tally .refinebar .chatinput { flex: 1; }
.tally .draftactions { display: flex; justify-content: flex-end; gap: 9px; margin-top: 13px; }
.tally .draftactions .ghostbtn { margin-top: 0; }
.tally .tmplrow { display: flex; align-items: center; gap: 11px; padding: 11px 4px; border-top: 1px solid var(--hair); }
.tally .tmplrow:first-of-type { border-top: none; }
.tally .miniapply { flex: none; border: 1px solid var(--brand); background: var(--brand-soft); color: var(--brand); border-radius: 8px; padding: 6px 13px; font-size: 12.5px; font-weight: 600; cursor: pointer; }
.tally .miniapply:hover { background: var(--brand); color: #FFF8EF; }
.tally .appliedhead { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px; font-weight: 700; font-size: 14px; }
.tally .appliedhead > span:first-child { display: inline-flex; align-items: center; gap: 8px; }
.tally .bulkbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 14px; padding: 11px 12px; border: 1px solid var(--hair); border-radius: 12px; background: var(--surface-2); }
.tally .bulkbar .bulksel { width: auto; flex: 1; min-width: 130px; }
.tally .bulkbar .bulkto { font-size: 12.5px; color: var(--ink-soft); }
.tally .bulkbar .addbtn { padding: 9px 16px; }
.tally .ctmpl { font-size: 11px; margin-left: 3px; vertical-align: 1px; }
.tally .planpick { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
.tally .planpick select { flex: 1; }
.tally .planpicktag { font-size: 11px; font-weight: 600; color: var(--ink-soft); white-space: nowrap; }
/* schedule day view — controls, timeline, now indicator */
.tally .chiplabel { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; color: var(--ink-soft); margin-bottom: 7px; }
.tally .todaypill { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; color: #fff; background: var(--brand); padding: 2px 8px; border-radius: 999px; margin-left: 9px; vertical-align: 2px; }
.tally .planctl { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; }
.tally .planctl .planpick { flex: 1; min-width: 160px; margin-bottom: 0; }
.tally .defbtn { flex: none; border: 1px solid var(--hair-strong); background: var(--surface); color: var(--ink-soft); border-radius: 9px; padding: 9px 13px; font-size: 12.5px; font-weight: 600; cursor: pointer; white-space: nowrap; transition: border-color .12s, color .12s, background-color .12s; }
.tally .defbtn:hover { border-color: var(--brand); color: var(--brand); }
.tally .defbtn.on { background: var(--brand-soft); border-color: var(--brand); color: var(--brand); }
.tally .plansource { display: flex; align-items: center; gap: 10px; font-size: 12px; color: var(--ink-soft); margin-bottom: 4px; }

.tally .timeline2 { display: flex; flex-direction: column; margin-top: 4px; }
.tally .tlrow { display: grid; grid-template-columns: 52px 18px 1fr auto; align-items: start; gap: 9px; padding: 8px 0; }
.tally .tltime { font-family: "Fraunces", Georgia, serif; font-weight: 700; font-size: 12.5px; color: var(--ink-soft); text-align: right; padding-top: 1px; white-space: nowrap; }
.tally .tlmark { position: relative; display: flex; justify-content: center; align-self: stretch; }
.tally .tlmark::before, .tally .tlmark::after { content: ""; position: absolute; left: 50%; transform: translateX(-50%); width: 2px; background: var(--hair-strong); }
.tally .tlmark::before { top: 0; height: 7px; }
.tally .tlmark::after { top: 7px; bottom: -8px; }
.tally .tlrow:first-child .tlmark::before { display: none; }
.tally .tlrow:last-child .tlmark::after { display: none; }
.tally .tldot { width: 10px; height: 10px; border-radius: 50%; margin-top: 3px; z-index: 1; border: 2px solid var(--surface); box-sizing: content-box; }
.tally .tlbody { display: flex; flex-direction: column; min-width: 0; }
.tally .tllabel { font-size: 14px; line-height: 1.45; display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.tally .tlnote { font-size: 12px; color: var(--ink-soft); margin-top: 2px; }
.tally .tlrow.event .tllabel { font-weight: 600; }
.tally .tlrow.past { opacity: .42; }
.tally .tlrow.now .tllabel { font-weight: 700; }
.tally .tlrow.now .tldot { box-shadow: 0 0 0 4px var(--brand-soft); animation: nowpulse 2.4s ease-in-out infinite; }
@keyframes nowpulse { 0%, 100% { box-shadow: 0 0 0 4px var(--brand-soft); } 50% { box-shadow: 0 0 0 7px transparent; } }
.tally .tlchip { font-size: 9.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; color: var(--brand-2); background: var(--brand-soft); padding: 1px 7px; border-radius: 999px; }
.tally .tlnow { font-size: 9.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; color: #fff; background: var(--brand); padding: 1px 8px; border-radius: 999px; }
.tally .tlnext { font-size: 9.5px; font-weight: 600; text-transform: uppercase; letter-spacing: .05em; color: var(--ink-soft); border: 1px solid var(--hair-strong); padding: 0 7px; border-radius: 999px; }
.tally .cevdots { display: flex; gap: 2px; margin-top: 1px; }
.tally .cevdot { width: 4px; height: 4px; border-radius: 50%; background: var(--brand-2); }

/* money: bulk paste + categories */
.tally .pastetoggle { display: inline-flex; align-items: center; gap: 6px; padding: 9px 14px; border: 1px dashed var(--hair-strong); background: var(--surface-2); color: var(--ink); border-radius: 10px; font-size: 13px; font-weight: 600; cursor: pointer; margin-bottom: 4px; transition: border-color .12s, color .12s; }
.tally .pastetoggle:hover, .tally .pastetoggle.on { border-color: var(--brand); color: var(--brand); }
.tally .pastebox { margin: 12px 0 4px; padding: 14px; border: 1px solid var(--hair); border-radius: 13px; background: var(--surface-2); }
.tally .pastearea { width: 100%; font-family: "Fraunces", Georgia, serif; font-size: 13.5px; line-height: 1.6; resize: vertical; min-height: 110px; }
.tally .pasteactions { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 10px; flex-wrap: wrap; }
.tally .previewwrap { margin-top: 14px; border-top: 1px solid var(--hair); padding-top: 12px; }
.tally .previewhead { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; color: var(--ink-soft); margin-bottom: 9px; }
.tally .prevrow { display: flex; align-items: center; gap: 8px; padding: 6px 0; }
.tally .tinytoggle { width: 30px; height: 30px; flex: none; border-radius: 8px; border: 1px solid var(--hair-strong); cursor: pointer; display: grid; place-items: center; }
.tally .tinytoggle.income { background: var(--pos-soft); color: var(--pos); border-color: var(--pos); }
.tally .tinytoggle.expense { background: var(--neg-soft); color: var(--neg); border-color: var(--neg); }
.tally .prevdesc { flex: 1; min-width: 60px; }
.tally .prevcat { width: 116px; flex: none; }
.tally .prevamt { width: 84px; flex: none; text-align: right; font-family: "Fraunces", Georgia, serif; font-weight: 600; }
.tally .commitall { width: 100%; margin-top: 12px; padding: 11px; }

.tally .catsummary { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 14px; }
.tally .cscell { border: 1px solid var(--hair); border-radius: 11px; padding: 11px 12px; background: var(--surface-2); }
.tally .catrow { display: flex; align-items: center; gap: 12px; padding: 8px 0; }
.tally .catname { display: inline-flex; align-items: center; gap: 8px; width: 116px; flex: none; font-size: 13px; font-weight: 600; }
.tally .catdot { width: 10px; height: 10px; border-radius: 3px; flex: none; }
.tally .cattrack { flex: 1; height: 9px; background: var(--surface-2); border-radius: 6px; overflow: hidden; }
.tally .catfill { height: 100%; border-radius: 6px; transition: width .45s cubic-bezier(.2,.7,.2,1); }
.tally .catamt { font-family: "Fraunces", Georgia, serif; font-weight: 700; font-size: 14px; width: 104px; text-align: right; flex: none; }
.tally .catpct { font-family: system-ui, sans-serif; font-size: 11px; font-weight: 500; color: var(--ink-soft); margin-left: 7px; }

/* body: projection + progress photos */
.tally .goalcap { font-weight: 500; color: var(--ink-soft); margin-left: 10px; display: inline-flex; align-items: center; gap: 5px; }
.tally .goaldash { display: inline-block; width: 16px; height: 0; border-top: 2px dashed #6E8E5E; }
.tally .projline { font-size: 13px; color: var(--ink-soft); margin-top: 10px; line-height: 1.5; }
.tally .projline b { color: var(--ink); font-weight: 700; }
.tally .photocap { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 14px; }
.tally .poserow { display: flex; gap: 6px; }
.tally .posechip { border: 1px solid var(--hair-strong); background: var(--surface); color: var(--ink-soft); border-radius: 999px; padding: 7px 14px; font-size: 12.5px; font-weight: 600; cursor: pointer; transition: border-color .12s, color .12s, background-color .12s; }
.tally .posechip.on { background: var(--brand-soft); border-color: var(--brand); color: var(--brand); }
.tally .photoadd { flex: 1; min-width: 150px; justify-content: center; cursor: pointer; }
.tally .photoadd.busy { opacity: .7; pointer-events: none; }
.tally .comparewrap { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 10px; margin-bottom: 16px; padding: 12px; border: 1px solid var(--hair); border-radius: 14px; background: var(--surface-2); }
.tally .comparecol { text-align: center; }
.tally .cmpimg { width: 100%; aspect-ratio: 3 / 4; object-fit: cover; border-radius: 10px; cursor: pointer; background: var(--surface); display: block; }
.tally .cmpcap { font-size: 11.5px; font-weight: 600; color: var(--ink-soft); margin-top: 6px; }
.tally .cmparrow { font-size: 20px; color: var(--brand); font-weight: 700; }
.tally .photogrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); gap: 8px; margin-bottom: 6px; }
.tally .photothumb { position: relative; border: none; padding: 0; border-radius: 10px; overflow: hidden; cursor: pointer; aspect-ratio: 3 / 4; background: var(--surface-2); }
.tally .photothumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.tally .photoph { background: var(--surface-2); border-radius: 10px; width: 100%; animation: phpulse 1.4s ease-in-out infinite; }
.tally .photothumb .photoph { height: 100%; border-radius: 0; }
.tally .cmpimg.photoph { aspect-ratio: 3 / 4; }
.tally .photolbinner .photoph { aspect-ratio: 3 / 4; max-height: 76vh; }
@keyframes phpulse { 0%, 100% { opacity: .55; } 50% { opacity: .85; } }

/* Skin tracker */
.tally .skinnow { display: flex; align-items: center; gap: 18px; margin: 12px 0 4px; }
.tally .skinscore { display: flex; align-items: baseline; line-height: 1; }
.tally .skinnum { font-size: 52px; font-weight: 800; letter-spacing: -1.5px; }
.tally .skinof { font-size: 18px; font-weight: 600; opacity: .5; margin-left: 2px; }
.tally .skinband { font-size: 16px; font-weight: 700; }
.tally .skinsub { font-size: 13px; color: var(--ink-soft); margin-top: 2px; }
.tally .skinnote { font-size: 13px; color: var(--ink-soft); font-style: italic; margin-top: 6px; max-width: 42ch; }
.tally .skinerr { font-size: 12.5px; color: var(--neg); margin-top: 8px; }
.tally .skintrend { width: 100%; height: 96px; display: block; margin-top: 6px; }
.tally .skintrend .skinaxis { stroke: var(--hair); stroke-width: 1; stroke-dasharray: 3 4; }
.tally .phasegate { border: 1px solid color-mix(in srgb, var(--pos) 45%, transparent); background: color-mix(in srgb, var(--pos) 9%, transparent); }
.tally .skinlist { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
.tally .skinrow { display: flex; align-items: center; gap: 12px; padding: 8px; border-radius: 12px; transition: background .15s ease; }
.tally .skinrow:hover { background: var(--surface-2); }
.tally .skinthumb { width: 52px; height: 52px; border-radius: 10px; overflow: hidden; flex: 0 0 auto; padding: 0; border: 1px solid var(--hair); background: var(--surface-2); cursor: pointer; }
.tally .skinthumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.tally .skinthumb .photoph { width: 100%; height: 100%; border-radius: 0; }
.tally .skinrowmeta { flex: 1 1 auto; min-width: 0; }
.tally .skinrowtop { display: flex; align-items: center; gap: 10px; }
.tally .skinchip { font-size: 12px; font-weight: 700; padding: 2px 8px; border-radius: 999px; border: 1px solid; }
.tally .skindate { font-size: 12px; color: var(--ink-soft); }
.tally .skinrownote { font-size: 12.5px; color: var(--ink-soft); margin-top: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* Supplement stack */
.tally .stackalert { font-size: 11.5px; font-weight: 700; color: var(--amber); background: color-mix(in srgb, var(--amber) 14%, transparent); padding: 3px 10px; border-radius: 999px; }
.tally .suppadd { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
.tally .suppadd2 { display: grid; grid-template-columns: 1.2fr .9fr 1fr; gap: 8px; }
.tally .suppcrit { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--ink-soft); cursor: pointer; }
.tally .suppcrit input { width: 16px; height: 16px; }
.tally .supplist { display: flex; flex-direction: column; gap: 14px; }
.tally .supprow { padding: 12px; border-radius: 14px; background: var(--surface-2); }
.tally .supptop { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.tally .suppname { font-size: 14.5px; font-weight: 700; display: flex; align-items: center; gap: 8px; }
.tally .suppcritbadge { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .4px; color: var(--neg); border: 1px solid color-mix(in srgb, var(--neg) 45%, transparent); padding: 1px 6px; border-radius: 5px; }
.tally .suppstat { font-size: 13px; font-weight: 700; white-space: nowrap; }
.tally .suppbar { height: 6px; border-radius: 999px; background: var(--hair); overflow: hidden; margin: 9px 0 7px; }
.tally .suppbar > span { display: block; height: 100%; border-radius: 999px; transition: width .4s ease; }
.tally .suppmeta { font-size: 12px; color: var(--ink-soft); }
.tally .suppactions, .tally .supprestock { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.tally .supprestock input { flex: 1 1 120px; }
.tally .minibtn { font-size: 12.5px; font-weight: 600; padding: 6px 12px; border-radius: 9px; border: 1px solid var(--hair); background: var(--surface); color: var(--ink); cursor: pointer; transition: transform .08s ease, background .15s ease; }
.tally .minibtn:active { transform: scale(.96); }
.tally .minibtn.accent { background: var(--brand); border-color: var(--brand); color: #FFF8EF; }
.tally .minibtn.ghost { background: transparent; }
.tally .minibtn.danger { color: var(--neg); }
.tally .minibtn:disabled { opacity: .6; cursor: default; }

/* Calculators */
.tally .segbtn.on.sel { background: var(--brand-soft); color: var(--brand); border-color: var(--brand); }
.tally .calceyebrow { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .1em; color: var(--ink-soft); margin: 14px 0 2px; }
.tally .calcform { display: flex; flex-direction: column; gap: 12px; margin-top: 8px; }
.tally .calcgrid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
.tally .calcfield { display: flex; flex-direction: column; gap: 6px; }
.tally .calcfield > span { font-size: 12px; font-weight: 600; color: var(--ink-soft); }
.tally .calcbig { display: flex; flex-direction: column; align-items: center; text-align: center; padding: 14px 0 8px; }
.tally .calcbignum { font-family: var(--font-display); font-weight: 600; font-size: 50px; line-height: 1; letter-spacing: -.02em; color: var(--brand); }
.tally .calcbiglab { font-size: 12.5px; color: var(--ink-soft); margin-top: 8px; max-width: 30ch; }
.tally .calcrows { display: flex; flex-direction: column; gap: 1px; margin-top: 6px; border-top: 1px solid var(--hair); }
.tally .calcrow { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 2px; border-bottom: 1px solid var(--hair); font-size: 13.5px; }
.tally .calcrow span { color: var(--ink-soft); }
.tally .calcrow b { font-weight: 700; }
.tally .calcmuted { color: var(--ink-soft); font-weight: 500; font-size: 12px; }
.tally .calcslider { margin: 4px 0 8px; }
.tally .calcsliderhead { display: flex; align-items: center; justify-content: space-between; font-size: 13px; color: var(--ink-soft); margin-bottom: 8px; }
.tally .calcslider input[type="range"] { width: 100%; accent-color: var(--brand); height: 4px; cursor: pointer; }
.tally .calcband { font-size: 12.5px; font-weight: 600; margin-top: 8px; }
.tally .calccat { display: flex; gap: 8px; margin-top: 14px; }
.tally .calccatbtn { flex: 1; padding: 9px 10px; border-radius: 10px; border: 1px solid var(--hair); background: var(--surface-2); color: var(--ink-soft); font-weight: 600; font-size: 13px; cursor: pointer; transition: background .15s ease, color .15s ease, border-color .15s ease; }
.tally .calccatbtn:hover { color: var(--ink); }
.tally .calccatbtn.on { background: var(--brand-soft); color: var(--brand); border-color: var(--brand); }
.tally .lifegrid { display: grid; grid-template-columns: repeat(36, 1fr); gap: 2px; margin-top: 8px; }
.tally .lifecell { aspect-ratio: 1; border-radius: 1.5px; background: var(--hair); }
.tally .lifecell.lived { background: color-mix(in srgb, var(--brand) 55%, transparent); }
.tally .lifecell.now { background: var(--amber); box-shadow: 0 0 0 1.5px var(--amber); }
.tally .bedlist { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-top: 4px; }
.tally .bedopt { background: var(--surface-2); border: 1px solid var(--hair); border-radius: 12px; padding: 12px 8px; text-align: center; }
.tally .bedtime { font-family: var(--font-display); font-size: 22px; font-weight: 600; color: var(--brand); letter-spacing: -.01em; }
.tally .bedmeta { font-size: 11px; color: var(--ink-soft); margin-top: 4px; }
.tally .msrow .msright { display: inline-flex; align-items: center; gap: 10px; }
.tally .msadd { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.tally .msadd input { flex: 1 1 130px; }
.tally .phmeta { position: absolute; left: 0; right: 0; bottom: 0; font-size: 10px; font-weight: 600; color: #fff; background: linear-gradient(to top, rgba(0,0,0,.62), rgba(0,0,0,0)); padding: 12px 6px 5px; text-align: left; }
.tally .photolb { position: fixed; inset: 0; z-index: 80; background: rgba(0,0,0,.82); display: flex; align-items: center; justify-content: center; padding: 20px; animation: lbfade .18s ease; }
@keyframes lbfade { from { opacity: 0; } to { opacity: 1; } }
.tally .photolbinner { max-width: 460px; width: 100%; }
.tally .photolbinner img { width: 100%; max-height: 76vh; object-fit: contain; border-radius: 12px; display: block; }
.tally .photolbbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 12px; color: #fff; font-size: 13px; font-weight: 600; }
.tally .photolbbar .iconbtn { background: rgba(255,255,255,.12); border-color: rgba(255,255,255,.2); color: #fff; }
.tally .photolbbar .del { color: #fff; }

/* settings toggle + daily ratings */
.tally .toggle { display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%; margin-top: 12px; padding: 9px 11px; border: 1px solid var(--hair-strong); background: var(--surface-2); border-radius: 10px; cursor: pointer; }
.tally .toglab { font-size: 13px; font-weight: 600; color: var(--ink); }
.tally .togsw { width: 38px; height: 22px; border-radius: 999px; background: var(--hair-strong); position: relative; flex: none; transition: background-color .18s ease; }
.tally .togknob { position: absolute; top: 2px; left: 2px; width: 18px; height: 18px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,.3); transition: transform .18s ease; }
.tally .toggle.on .togsw { background: var(--brand); }
.tally .toggle.on .togknob { transform: translateX(16px); }

.tally .ratehead { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; color: var(--ink-soft); margin-bottom: 12px; }
.tally .ratecats { display: flex; flex-direction: column; gap: 16px; }
.tally .ratecat { position: relative; }
.tally .ratelab { display: flex; align-items: baseline; justify-content: space-between; margin-bottom: 7px; }
.tally .ratelab > span:first-child { font-size: 13.5px; font-weight: 600; }
.tally .ratenum { font-family: "Fraunces", Georgia, serif; font-weight: 700; font-size: 17px; }
.tally .rateden { font-size: 11px; color: var(--ink-soft); font-weight: 400; margin-left: 1px; }
.tally .scale10 { display: flex; gap: 5px; }
.tally .scaledot { flex: 1; min-width: 0; height: 32px; border: 1px solid var(--hair-strong); background: var(--surface); color: var(--ink-soft); border-radius: 8px; font-size: 12px; font-weight: 600; cursor: pointer; transition: background-color .12s, border-color .12s, color .12s; }
.tally .scaledot:hover { border-color: var(--ink-soft); }
.tally .scaledot.fill { background: color-mix(in srgb, var(--sc) 18%, var(--surface)); border-color: var(--sc); color: var(--ink); }
.tally .scaledot.on { background: var(--sc); border-color: var(--sc); color: #fff; box-shadow: 0 2px 8px rgba(0,0,0,.18); }
.tally .ratenote { margin-top: 16px; }

.tally .coachrate { margin-top: 18px; padding: 14px; border: 1px solid var(--brand); border-radius: 13px; background: var(--surface-2); }
.tally .coachratehead { display: flex; align-items: center; gap: 7px; font-size: 12.5px; font-weight: 700; color: var(--brand); margin-bottom: 11px; }
.tally .crgrid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 9px; }
.tally .crcell { text-align: center; border: 1px solid var(--hair); border-radius: 10px; padding: 9px 4px; background: var(--surface); }
.tally .crlab { font-size: 10px; text-transform: uppercase; letter-spacing: .04em; color: var(--ink-soft); margin-bottom: 5px; }
.tally .crval { font-family: "Fraunces", Georgia, serif; font-weight: 700; font-size: 22px; line-height: 1; }
.tally .crmine { display: block; font-family: system-ui, sans-serif; font-size: 10px; font-weight: 500; color: var(--ink-soft); margin-top: 4px; }
.tally .crnote { font-style: italic; font-size: 13px; color: var(--ink); margin-top: 11px; line-height: 1.5; }
.tally .coachrate .ghostbtn, .tally .coachrate .addbtn { margin-top: 12px; }
.tally .coachrate .addbtn { width: 100%; padding: 11px; }

.tally .rateavg { display: flex; align-items: baseline; justify-content: space-between; margin-top: 18px; padding: 12px 14px; border-radius: 11px; background: var(--surface-2); border: 1px solid var(--hair); }
.tally .rateavg > span:first-child { font-size: 12.5px; color: var(--ink-soft); font-weight: 600; }
.tally .rateavg .big { font-family: "Fraunces", Georgia, serif; font-weight: 700; font-size: 24px; color: var(--amber); }
.tally .raterow { display: flex; align-items: center; gap: 11px; padding: 11px 4px; border-top: 1px solid var(--hair); }
.tally .ratedate { font-size: 12.5px; color: var(--ink-soft); width: 116px; flex: none; }
.tally .ratechips { display: flex; gap: 6px; flex: 1; }
.tally .ratechip { font-family: "Fraunces", Georgia, serif; font-weight: 700; font-size: 14px; width: 26px; text-align: center; }
.tally .rateavgnum { font-family: "Fraunces", Georgia, serif; font-weight: 700; font-size: 15px; display: inline-flex; align-items: center; }

/* micro-interactions */
.tally, .tally * { -webkit-tap-highlight-color: transparent; }
.tally .fill, .tally .bigfill, .tally .catfill { transition: width .5s cubic-bezier(.2,.7,.2,1); }
/* progress bars grow in from zero on mount */
@keyframes growx { from { transform: scaleX(0); } }
.tally .fill, .tally .bigfill, .tally .catfill { transform-origin: left center; animation: growx .66s cubic-bezier(.22,.8,.28,1); }
/* cards rise in, with a soft staggered cascade */
@keyframes cardin { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
.tally main .card { animation: cardin .42s cubic-bezier(.22,.8,.28,1) both; }
.tally main > .card:nth-child(2) { animation-delay: .05s; }
.tally main > .card:nth-child(3) { animation-delay: .1s; }
.tally main > .card:nth-child(4) { animation-delay: .15s; }
.tally main > .card:nth-child(5) { animation-delay: .2s; }
.tally main > .card:nth-child(6) { animation-delay: .24s; }
/* chat messages glide in as they arrive */
@keyframes msgin { from { opacity: 0; transform: translateY(7px); } to { opacity: 1; transform: none; } }
.tally .cmsg { animation: msgin .3s ease both; }
/* the coach bubble springs in once */
@keyframes bubblein { from { opacity: 0; transform: scale(.8); } to { opacity: 1; transform: scale(1); } }
.tally .dockbubble { animation: bubblein .44s cubic-bezier(.34,1.56,.64,1); }
.tally .item, .tally .buyitem, .tally .intakerow, .tally .cnote, .tally .meal { transition: background-color .13s ease; }
.tally .item:hover, .tally .buyitem:hover, .tally .intakerow:hover, .tally .cnote:hover, .tally .meal:hover { background: var(--surface-2); }
.tally .iconbtn:active, .tally .dockicon:active, .tally .check:active, .tally .del:active { transform: scale(.92); }
.tally .pdot { transition: background-color .15s ease, border-color .15s ease; }
.tally .starterchip:active, .tally .dockbtn:active, .tally .qbtn:active { transform: scale(.97); }
.tally .del { transition: color .12s ease, transform .08s ease; }

@media (prefers-reduced-motion: reduce) {
  .tally *, .tally *::before, .tally *::after { animation-duration: .001ms !important; animation-iteration-count: 1 !important; transition-duration: .001ms !important; scroll-behavior: auto !important; }
}
`;

class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err) { try { console.error("Jarvis error:", err); } catch { /* ignore */ } }
  render() {
    if (this.state.err) {
      return (
        <div className="tally" data-theme="operator">
          <div className="shell">
            <div className="card" style={{ maxWidth: 460, margin: "48px auto" }}>
              <h3 className="sectitle">Something went sideways</h3>
              <p className="secsub">The app hit an unexpected error and paused to keep your data safe. Everything you've saved is still stored — reload to pick up where you left off.</p>
              <button className="addbtn" onClick={() => { try { flushAllWrites(); } catch { /* ignore */ } window.location.reload(); }}><span>Reload</span></button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function App() {
  const [tab, setTab] = useState("overview");
  const [loading, setLoading] = useState(true);
  const [online, setOnline] = useState(typeof navigator === "undefined" ? true : navigator.onLine !== false);
  const [currency, setCurrency] = useState("EUR");
  const [menuOpen, setMenuOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [armReset, setArmReset] = useState(false);
  const [clearCat, setClearCat] = useState("");
  const [armCat, setArmCat] = useState(false);
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  const [tx, setTx] = useState([]);
  const [subs, setSubs] = useState([]);
  const [events, setEvents] = useState([]);
  const [shifts, setShifts] = useState({});
  const [buylist, setBuylist] = useState([]);
  const [food, setFood] = useState([]);
  const [foodBudget, setFoodBudget] = useState(320);
  const [checkins, setCheckins] = useState([]);
  const [habits, setHabits] = useState([]);
  const [habitLog, setHabitLog] = useState({});
  const [goalWeight, setGoalWeight] = useState(80);
  const [theme, setTheme] = useState("operator");
  const [personality, setPersonality] = useState("operator");
  const [lifts, setLifts] = useState([]);
  const [sleep, setSleep] = useState([]);
  const [savings, setSavings] = useState([]);
  const [coachLog, setCoachLog] = useState([]);
  const [coachMem, setCoachMem] = useState([]);
  const [ratings, setRatings] = useState([]);
  const [photos, setPhotos] = useState([]);
  const [skin, setSkin] = useState([]);
  const [supps, setSupps] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [dayplans, setDayplans] = useState({});
  const [planDefaults, setPlanDefaults] = useState({});
  const [coachRates, setCoachRates] = useState(false);
  const [intake, setIntake] = useState([]);
  const [daylog, setDaylog] = useState({});

  useEffect(() => {
    const el = document.createElement("style");
    el.textContent = CSS;
    document.head.appendChild(el);
    return () => el.remove();
  }, []);

  useEffect(() => {
    (async () => {
      const [t, s, e, sh, bl, fd, ci, hb, hl, lf, sl, sv, ik, dl, cl, cm, rt, ph, sk, sp, tp, dp, pd, st] = await Promise.all([
        loadList(KEYS.tx),
        loadList(KEYS.subs),
        loadList(KEYS.events),
        loadShifts(),
        loadList(KEYS.buylist),
        loadList(KEYS.food),
        loadList(KEYS.checkins),
        loadList(KEYS.habits),
        loadObject(KEYS.habitlog),
        loadList(KEYS.lifts),
        loadList(KEYS.sleep),
        loadList(KEYS.savings),
        loadList(KEYS.intake),
        loadObject(KEYS.daylog),
        loadList(KEYS.coachlog),
        loadList(KEYS.coachmem),
        loadList(KEYS.ratings),
        loadList(KEYS.photos),
        loadList(KEYS.skin),
        loadList(KEYS.supps),
        loadList(KEYS.templates),
        loadObject(KEYS.dayplans),
        loadObject(KEYS.plandefaults),
        loadSettings(),
      ]);
      setTx(t);
      setSubs(s);
      let ev = e;
      if (ev.length === 0) { ev = JUNE_EVENTS.slice(); saveList(KEYS.events, ev); }
      setEvents(ev);
      setShifts(sh);
      let bil = bl;
      if (bil.length === 0) { bil = DEFAULT_BUYLIST.slice(); saveList(KEYS.buylist, bil); }
      const bil2 = migrateBuylist(bil);
      if (JSON.stringify(bil2) !== JSON.stringify(bil)) saveList(KEYS.buylist, bil2);
      setBuylist(bil2);
      setFood(fd);
      let cin = ci;
      if (cin.length === 0) { cin = [{ id: "c-seed", date: todayStr(), weight: 70 }]; saveList(KEYS.checkins, cin); }
      setCheckins(cin);
      let hbs = hb;
      if (hbs.length === 0) { hbs = DEFAULT_HABITS.slice(); saveList(KEYS.habits, hbs); }
      const hbs2 = migrateHabits(hbs);
      if (JSON.stringify(hbs2) !== JSON.stringify(hbs)) saveList(KEYS.habits, hbs2);
      setHabits(hbs2);
      setHabitLog(hl);
      setLifts(lf);
      setSleep(sl);
      let sav = sv;
      if (sav.length === 0) { sav = DEFAULT_SAVINGS.slice(); saveList(KEYS.savings, sav); }
      setSavings(sav);
      setIntake(ik);
      setCoachLog(Array.isArray(cl) ? cl : []);
      setCoachMem(Array.isArray(cm) ? cm : []);
      setRatings(Array.isArray(rt) ? rt : []);
      {
        const ph2 = Array.isArray(ph) ? ph : [];
        ph2.forEach((p) => { if (p && p.src) { savePhotoImage(p.id, p.src); photoCache.set(p.id, p.src); } });
        setPhotos(ph2.map((p) => ({ id: p.id, date: p.date, pose: p.pose })));
      }
      {
        const sk2 = Array.isArray(sk) ? sk : [];
        sk2.forEach((p) => { if (p && p.src) { savePhotoImage(p.id, p.src); photoCache.set(p.id, p.src); } });
        setSkin(sk2.map((p) => ({ id: p.id, date: p.date, score: p.score, redness: p.redness, count: p.count, note: p.note })));
      }
      setSupps(Array.isArray(sp) ? sp : []);
      setTemplates(Array.isArray(tp) ? tp : []);
      setDayplans(dp && typeof dp === "object" ? dp : {});
      setPlanDefaults(pd && typeof pd === "object" ? pd : {});
      setDaylog(dl);
      setCurrency(st.currency || "EUR");
      setFoodBudget(st.foodBudget ?? 320);
      setGoalWeight(st.goalWeight ?? 80);
      setTheme(st.theme || "operator");
      setPersonality(st.personality || "operator");
      setCoachRates(!!st.coachRates);
      setLoading(false);
    })();
  }, []);

  // App chrome: keep the tab title and the mobile browser theme-color in sync with the theme.
  useEffect(() => {
    if (typeof document === "undefined") return;
    document.title = `${APP.name} — daily protocol`;
    const bg = { operator: "#0A0E14", cafe: "#F3ECE0", noir: "#0A0D0B", valentine: "#FFF0F4" }[theme] || "#0A0E14";
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) { meta = document.createElement("meta"); meta.setAttribute("name", "theme-color"); document.head.appendChild(meta); }
    meta.setAttribute("content", bg);
  }, [theme]);

  // Track connectivity so AI features can explain a failure instead of hanging.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const up = () => setOnline(true), down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, []);

  // persist
  const commitTx = (next) => { setTx(next); saveList(KEYS.tx, next); };
  const commitSubs = (next) => { setSubs(next); saveList(KEYS.subs, next); };
  const commitEvents = (next) => { setEvents(next); saveList(KEYS.events, next); };
  const setShift = (date, type) => {
    const next = { ...shifts, [date]: type };
    setShifts(next); saveList(KEYS.shifts, next);
  };
  const commitBuy = (next) => { setBuylist(next); saveList(KEYS.buylist, next); };
  const commitFood = (next) => { setFood(next); saveList(KEYS.food, next); };
  const commitCheckins = (next) => { setCheckins(next); saveList(KEYS.checkins, next); };
  const commitHabits = (next) => { setHabits(next); saveList(KEYS.habits, next); };
  const toggleHabit = (habitId, date) => {
    const day = { ...(habitLog[date] || {}) };
    if (day[habitId]) delete day[habitId]; else day[habitId] = true;
    const next = { ...habitLog, [date]: day };
    setHabitLog(next); saveList(KEYS.habitlog, next);
  };
  const persistSettings = (obj) => { saveList(KEYS.settings, obj); };
  const commitLifts = (next) => { setLifts(next); saveList(KEYS.lifts, next); };
  const commitSleep = (next) => { setSleep(next); saveList(KEYS.sleep, next); };
  const commitSavings = (next) => { setSavings(next); saveList(KEYS.savings, next); };
  const commitCoach = (next) => { setCoachLog(next); saveList(KEYS.coachlog, next); };
  const commitCoachMem = (next) => { setCoachMem(next); saveList(KEYS.coachmem, next); };
  const addCoachMemory = ({ area, note }) => {
    setCoachMem((prev) => {
      // Skip if an identical note already exists in the recent set
      if (prev.slice(0, 10).some((m) => m.note.trim().toLowerCase() === note.trim().toLowerCase())) return prev;
      const next = [{ id: uid(), date: todayStr(), area, note }, ...prev].slice(0, 40);
      saveList(KEYS.coachmem, next);
      return next;
    });
  };
  const forgetCoachMemory = (id) => setCoachMem((prev) => { const next = prev.filter((m) => m.id !== id); saveList(KEYS.coachmem, next); return next; });
  const commitRatings = (next) => { setRatings(next); saveList(KEYS.ratings, next); };
  const commitPhotos = (next) => { setPhotos(next); saveList(KEYS.photos, next); };
  const commitSkin = (next) => { setSkin(next); saveList(KEYS.skin, next); };
  const commitSupps = (next) => { setSupps(next); saveList(KEYS.supps, next); };
  const commitTemplates = (next) => { setTemplates(next); saveList(KEYS.templates, next); };
  const commitDayplans = (next) => { setDayplans(next); saveList(KEYS.dayplans, next); };
  const commitPlanDefaults = (next) => { setPlanDefaults(next); saveList(KEYS.plandefaults, next); };
  const setPlanDefault = (shiftType, templateId) => { const next = { ...planDefaults }; if (templateId) next[shiftType] = templateId; else delete next[shiftType]; commitPlanDefaults(next); };
  const applyTemplate = (date, templateId) => { const next = { ...dayplans }; if (templateId) next[date] = templateId; else delete next[date]; commitDayplans(next); };
  const applyTemplateMany = (dates, templateId) => { const next = { ...dayplans }; dates.forEach((d) => { if (templateId) next[d] = templateId; else delete next[d]; }); commitDayplans(next); };
  const clearCategory = (key) => {
    switch (key) {
      case "money": commitTx([]); break;
      case "subs": commitSubs([]); break;
      case "buylist": commitBuy([]); break;
      case "food": commitFood([]); commitIntake([]); setDaylog({}); saveList(KEYS.daylog, {}); break;
      case "body": commitCheckins([]); photos.forEach((p) => removePhotoImage(p.id)); photoCache.clear(); commitPhotos([]); break;
      case "skin": skin.forEach((p) => removePhotoImage(p.id)); commitSkin([]); break;
      case "supps": commitSupps([]); break;
      case "habits": commitHabits([]); setHabitLog({}); saveList(KEYS.habitlog, {}); break;
      case "workout": commitLifts([]); break;
      case "sleep": commitSleep([]); break;
      case "savings": commitSavings([]); break;
      case "ratings": commitRatings([]); break;
      case "events": commitEvents([]); setShifts({}); saveList(KEYS.shifts, {}); break;
      case "templates": commitTemplates([]); commitDayplans({}); commitPlanDefaults({}); break;
      case "coach": commitCoach([]); commitCoachMem([]); break;
      default: break;
    }
  };
  const saveRating = (entry) => {
    const others = ratings.filter((r) => r.date !== entry.date);
    commitRatings([entry, ...others].sort((a, b) => b.date.localeCompare(a.date)));
  };
  const commitIntake = (next) => { setIntake(next); saveList(KEYS.intake, next); };
  const setDayFlag = (flag, val) => {
    const d = todayStr();
    const day = { ...(daylog[d] || {}) };
    if (val) day[flag] = true; else delete day[flag];
    const next = { ...daylog, [d]: day };
    setDaylog(next); saveList(KEYS.daylog, next);
  };
  const markHabitDone = (id) => {
    const d = todayStr();
    const day = { ...(habitLog[d] || {}), [id]: true };
    const next = { ...habitLog, [d]: day };
    setHabitLog(next); saveList(KEYS.habitlog, next);
  };
  // Quick-command dispatcher: parse -> write to the right store
  const runCommand = (text) => {
    const r = parseCommand(text);
    if (r.error) return r;
    const d = todayStr();
    switch (r.type) {
      case "expense": commitTx([{ id: uid(), type: "expense", desc: r.desc, category: r.category, amount: r.amount, date: d }, ...tx]); break;
      case "income": commitTx([{ id: uid(), type: "income", desc: r.category, category: r.category, amount: r.amount, date: d }, ...tx]); break;
      case "weight": commitCheckins([{ id: uid(), date: d, weight: r.value }, ...checkins]); break;
      case "sleep": commitSleep([{ id: uid(), date: d, hours: r.hours, quality: r.quality, note: "" }, ...sleep]); break;
      case "kcal": commitIntake([{ id: uid(), date: d, kcal: r.value }, ...intake]); break;
      case "proteinAmt": commitIntake([{ id: uid(), date: d, protein: r.value }, ...intake]); break;
      case "lift": commitLifts([{ id: uid(), date: d, exercise: r.exercise, weight: r.weight, reps: r.reps }, ...lifts]); break;
      case "habit": markHabitDone(r.id); break;
      case "flag": setDayFlag(r.flag, true); break;
      case "buy": commitBuy(buylist.map((x) => x.id === r.id ? { ...x, done: true } : x)); break;
      case "shift": setShift(r.when === "today" ? d : addDays(d, 1), r.shiftType); break;
      default: break;
    }
    return r;
  };
  const exportData = async () => {
    const photoOut = await Promise.all(photos.map(async (p) => ({ ...p, src: photoCache.get(p.id) || (await loadPhotoImage(p.id)) || null })));
    const skinOut = await Promise.all(skin.map(async (p) => ({ ...p, src: photoCache.get(p.id) || (await loadPhotoImage(p.id)) || null })));
    const data = { version: SCHEMA_VERSION, exportedAt: new Date().toISOString(), tx, subs, events, shifts, buylist, food, intake, daylog, checkins, habits, habitLog, lifts, sleep, savings, coachLog, coachMem, ratings, photos: photoOut, skin: skinOut, supps, templates, dayplans, planDefaults, settings: { currency, foodBudget, goalWeight, theme, personality, coachRates } };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `jarvis-backup-${todayStr()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const importData = (file) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const d = JSON.parse(reader.result);
        if (!d || typeof d !== "object") throw new Error("bad shape");
        if (Array.isArray(d.tx)) commitTx(d.tx);
        if (Array.isArray(d.subs)) commitSubs(d.subs);
        if (Array.isArray(d.events)) commitEvents(d.events);
        if (d.shifts && typeof d.shifts === "object") { setShifts(d.shifts); saveList(KEYS.shifts, d.shifts); }
        if (Array.isArray(d.buylist)) commitBuy(migrateBuylist(d.buylist));
        if (Array.isArray(d.food)) commitFood(d.food);
        if (Array.isArray(d.intake)) commitIntake(d.intake);
        if (d.daylog && typeof d.daylog === "object") { setDaylog(d.daylog); saveList(KEYS.daylog, d.daylog); }
        if (Array.isArray(d.checkins)) commitCheckins(d.checkins);
        if (Array.isArray(d.habits)) commitHabits(migrateHabits(d.habits));
        if (d.habitLog && typeof d.habitLog === "object") { setHabitLog(d.habitLog); saveList(KEYS.habitlog, d.habitLog); }
        if (Array.isArray(d.lifts)) commitLifts(d.lifts);
        if (Array.isArray(d.sleep)) commitSleep(d.sleep);
        if (Array.isArray(d.savings)) commitSavings(d.savings);
        if (Array.isArray(d.coachLog)) commitCoach(d.coachLog);
        if (Array.isArray(d.coachMem)) commitCoachMem(d.coachMem);
        if (Array.isArray(d.ratings)) commitRatings(d.ratings);
        if (Array.isArray(d.photos)) {
          const idx = d.photos.map((p) => { if (p && p.src) { savePhotoImage(p.id, p.src); photoCache.set(p.id, p.src); } return { id: p.id, date: p.date, pose: p.pose }; });
          commitPhotos(idx);
        }
        if (Array.isArray(d.skin)) {
          const idx = d.skin.map((p) => { if (p && p.src) { savePhotoImage(p.id, p.src); photoCache.set(p.id, p.src); } return { id: p.id, date: p.date, score: p.score, redness: p.redness, count: p.count, note: p.note }; });
          commitSkin(idx);
        }
        if (Array.isArray(d.supps)) commitSupps(d.supps);
        if (Array.isArray(d.templates)) commitTemplates(d.templates);
        if (d.dayplans && typeof d.dayplans === "object") commitDayplans(d.dayplans);
        if (d.planDefaults && typeof d.planDefaults === "object") commitPlanDefaults(d.planDefaults);
        if (d.settings) { if (d.settings.currency) setCur(d.settings.currency); if (d.settings.foodBudget != null) setBudget(d.settings.foodBudget); if (d.settings.goalWeight != null) setGoal(d.settings.goalWeight); if (d.settings.theme) setThemePref(d.settings.theme); if (d.settings.personality) setPersonalityPref(d.settings.personality); if (typeof d.settings.coachRates === "boolean") setCoachRatesPref(d.settings.coachRates); }
        alert("Backup restored.");
      } catch {
        alert("That file doesn't look like a Jarvis backup — nothing was changed.");
      }
    };
    reader.readAsText(file);
  };
  const setCur = (c) => { setCurrency(c); persistSettings({ currency: c, foodBudget, goalWeight, theme, personality, coachRates }); };
  const setBudget = (b) => { setFoodBudget(b); persistSettings({ currency, foodBudget: b, goalWeight, theme, personality, coachRates }); };
  const setGoal = (g) => { setGoalWeight(g); persistSettings({ currency, foodBudget, goalWeight: g, theme, personality, coachRates }); };
  const setThemePref = (t) => { setTheme(t); persistSettings({ currency, foodBudget, goalWeight, theme: t, personality, coachRates }); };
  const setPersonalityPref = (p) => { setPersonality(p); persistSettings({ currency, foodBudget, goalWeight, theme, personality: p, coachRates }); };
  const setCoachRatesPref = (v) => { setCoachRates(v); persistSettings({ currency, foodBudget, goalWeight, theme, personality, coachRates: v }); };

  const mk = monthKey(month);
  const monthTx = useMemo(() => tx.filter((r) => (r.date || "").startsWith(mk)), [tx, mk]);
  const monthFood = useMemo(() => food.filter((r) => (r.date || "").startsWith(mk)), [food, mk]);
  const income = useMemo(() => monthTx.filter((r) => r.type === "income").reduce((a, r) => a + Number(r.amount || 0), 0), [monthTx]);
  const spending = useMemo(() => monthTx.filter((r) => r.type === "expense").reduce((a, r) => a + Number(r.amount || 0), 0), [monthTx]);
  const recurring = useMemo(() => subs.reduce((a, s) => a + monthlyEquiv(s), 0), [subs]);
  const net = income - spending - recurring;

  const catBreakdown = useMemo(() => {
    const m = {};
    monthTx.filter((r) => r.type === "expense").forEach((r) => {
      const k = r.category || "Other";
      m[k] = (m[k] || 0) + Number(r.amount || 0);
    });
    const arr = Object.entries(m).map(([name, amt]) => ({ name, amt }));
    arr.sort((a, b) => b.amt - a.amt);
    const max = arr.length ? arr[0].amt : 0;
    return { arr: arr.slice(0, 5), max };
  }, [monthTx]);

  const upcoming = useMemo(() => {
    const t = todayStr();
    return [...events]
      .filter((e) => (e.date || "") >= t)
      .sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")))
      .slice(0, 4);
  }, [events]);

  const shiftMonth = (n) => setMonth((d) => new Date(d.getFullYear(), d.getMonth() + n, 1));

  // One stores object feeds every selector (the "brain")
  const stores = useMemo(() => ({
    tx, subs, events, shifts, buylist, food, intake, daylog, checkins, habits, habitlog: habitLog, lifts, sleep, savings, ratings,
  }), [tx, subs, events, shifts, buylist, food, intake, daylog, checkins, habits, habitLog, lifts, sleep, savings, ratings]);
  const readiness = useMemo(() => getReadiness({ sleep, shifts, lifts }), [sleep, shifts, lifts]);

  // One shared coach brain used by both the Coach tab and the floating dock.
  const [coachBusy, setCoachBusy] = useState(false);
  const [coachErr, setCoachErr] = useState(null);
  const sendCoach = async (text, areaId) => {
    const q = (text || "").trim();
    if (!q || coachBusy) return;
    setCoachErr(null);
    const next = [...coachLog, { role: "user", content: q }];
    commitCoach(next.slice(-100));
    setCoachBusy(true);
    try {
      const opts = { areaPhrase: areaId ? AREA_PHRASE[areaId] : undefined, personalityTone: personaById(personality).tone };
      const reply = await askCoach(stores, next, coachMem, opts);
      const final = [...next, { role: "assistant", content: reply }];
      commitCoach(final.slice(-100));
      extractCoachMemory(q, reply).then((note) => { if (note) addCoachMemory(note); }).catch(() => {});
    } catch (e) {
      const msg = String(e.message || "");
      setCoachErr(msg.startsWith("api-")
        ? "Couldn't reach the coach just now — check your connection and try again."
        : "Something went wrong getting a reply. Try again in a moment.");
    } finally {
      setCoachBusy(false);
    }
  };
  const coach = {
    messages: coachLog, busy: coachBusy, error: coachErr,
    send: sendCoach,
    memory: coachMem, forgetMem: forgetCoachMemory,
    clear: () => { commitCoach([]); setCoachErr(null); },
    personality, setPersonality: setPersonalityPref,
  };

  if (loading) {
    return (
      <div className="tally" data-theme={theme}>
        <div className="shell">
          <div className="loadwrap">
            <div className="loadlogo">J</div>
            <div className="loadword">Jarvis</div>
            <div className="loadsub">Loading your data…</div>
          </div>
        </div>
      </div>
    );
  }

  const NAV_GROUPS = [
    { section: null, items: [
      { id: "overview", label: "Overview", icon: LayoutGrid, hint: "Your daily command center — today's focus, score and gaps at a glance" },
      { id: "schedule", label: "Schedule", icon: CalendarDays, hint: "Shifts, day-plan templates and one-off events" },
      { id: "food", label: "Food", icon: Utensils, hint: "Calories & protein toward your daily target — log by photo or by hand" },
      { id: "habits", label: "Habits", icon: Flame, hint: "Daily protocol — keep your streaks alive" },
      { id: "money", label: "Money", icon: Wallet, hint: "Income & spending, sorted into categories" },
      { id: "subs", label: "Subscriptions", icon: Repeat, hint: "Your recurring monthly costs" },
      { id: "buy", label: "Buy list", icon: ShoppingCart, hint: "What to buy, ordered by impact — with ROI guardrails" },
    ] },
    { section: "More", collapsible: true, groups: [
      { section: "Body", items: [
        { id: "workout", label: "Workout", icon: Dumbbell, hint: "Log your lifts and track strength over time" },
        { id: "sleep", label: "Sleep", icon: Moon, hint: "Track sleep and the debt that builds around your shifts" },
        { id: "body", label: "Progress", icon: Activity, hint: "Weight trend, progress photos and the road to 80kg" },
        { id: "skin", label: "Skin", icon: Sparkles, hint: "Track acne over time from a face photo — AI scores the trend" },
        { id: "supps", label: "Stack", icon: Repeat, hint: "Supplements & medication — never run out of minoxidil or fin" },
      ] },
      { section: "Mind", items: [
        { id: "coach", label: "Coach", icon: MessageSquare, hint: "Your AI coach — ask anything; it knows your whole plan and history" },
        { id: "ratings", label: "Ratings", icon: Star, hint: "Rate your day 1–10 and get the coach's read" },
      ] },
      { section: "Money", items: [
        { id: "savings", label: "Savings", icon: PiggyBank, hint: "Savings goals and what you're putting aside" },
      ] },
      { section: "Tools", items: [
        { id: "calc", label: "Calculators", icon: Calculator, hint: "Work out your real numbers — calories to grow, rate to bulk, and more" },
      ] },
    ] },
  ];
  const NAV = NAV_GROUPS.flatMap((g) => (g.items ? g.items : (g.groups || []).flatMap((sg) => sg.items)));
  const moreGroup = NAV_GROUPS.find((g) => g.collapsible);
  const moreItems = moreGroup ? (moreGroup.groups || []).flatMap((sg) => sg.items) : [];
  const moreActive = moreItems.some((i) => i.id === tab);
  const moreShown = moreOpen || moreActive;

  return (
    <div className="tally" data-theme={theme}>
      <div className="shell">
        <div className="topbar">
          <div className="brand">
            <span className="logo">J</span>
            <span className="mark">Jarvis<span className="dot">.</span></span>
            <span className="tagline">your personal command center</span>
          </div>
          <div className="menu">
            <button className="iconbtn" onClick={() => { setMenuOpen((o) => !o); setArmReset(false); setArmCat(false); setClearCat(""); }} aria-label="Settings">
              <Settings size={18} />
            </button>
            {menuOpen && (
              <div className="menupanel">
                <label>Theme</label>
                <div className="themepick">
                  {THEMES.map((t) => (
                    <button key={t.id} className={`themeopt ${theme === t.id ? "on" : ""}`} onClick={() => setThemePref(t.id)}>
                      <span className="themeswatches">
                        {t.swatches.map((c, i) => <span key={i} style={{ background: c }} />)}
                      </span>
                      <span className="themename">{t.name}</span>
                    </button>
                  ))}
                </div>
                <label>Currency</label>
                <select value={currency} onChange={(e) => setCur(e.target.value)}>
                  <option value="EUR">€ Euro (EUR)</option>
                  <option value="USD">$ Dollar (USD)</option>
                  <option value="GBP">£ Pound (GBP)</option>
                </select>
                <button className={`toggle ${coachRates ? "on" : ""}`} onClick={() => setCoachRatesPref(!coachRates)}>
                  <span className="toglab">Coach rates your day</span>
                  <span className="togsw"><span className="togknob" /></span>
                </button>
                <button className="ghostbtn" onClick={exportData}>Export backup (JSON)</button>
                <label className="ghostbtn" style={{ textAlign: "center", cursor: "pointer", display: "block" }}>
                  Restore from backup
                  <input type="file" accept=".json,application/json" style={{ display: "none" }} onChange={(e) => { if (e.target.files && e.target.files[0]) importData(e.target.files[0]); e.target.value = ""; }} />
                </label>
                <label>Clear one category</label>
                <select value={clearCat} onChange={(e) => { setClearCat(e.target.value); setArmCat(false); }}>
                  <option value="">Choose what to delete…</option>
                  {CLEAR_CATS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                </select>
                {clearCat && (
                  <>
                    <button
                      className="danger"
                      onClick={() => {
                        if (!armCat) { setArmCat(true); return; }
                        clearCategory(clearCat);
                        setArmCat(false); setClearCat("");
                      }}
                    >
                      {armCat ? `Tap again to clear ${(CLEAR_CATS.find((c) => c.key === clearCat) || {}).label}` : "Clear this category"}
                    </button>
                    {armCat && <button className="ghostbtn" onClick={() => setArmCat(false)}>Cancel</button>}
                  </>
                )}
                <button
                  className="danger"
                  onClick={() => {
                    if (!armReset) { setArmReset(true); return; }
                    commitTx([]); commitSubs([]); commitEvents([]);
                    setShifts({}); saveList(KEYS.shifts, {});
                    commitBuy([]); commitFood([]);
                    commitCheckins([]); commitHabits([]);
                    setHabitLog({}); saveList(KEYS.habitlog, {});
                    commitLifts([]); commitSleep([]); commitSavings([]);
                    commitIntake([]); setDaylog({}); saveList(KEYS.daylog, {});
                    commitCoach([]); commitCoachMem([]);
                    commitRatings([]); photos.forEach((p) => removePhotoImage(p.id)); skin.forEach((p) => removePhotoImage(p.id)); photoCache.clear(); commitPhotos([]); commitSkin([]); commitSupps([]);
                    commitTemplates([]); commitDayplans({}); commitPlanDefaults({});
                    setArmReset(false); setMenuOpen(false);
                  }}
                >
                  {armReset ? "Tap again to wipe everything" : "Clear all data"}
                </button>
                {armReset && <button className="ghostbtn" onClick={() => setArmReset(false)}>Cancel</button>}
              </div>
            )}
          </div>
        </div>

        {!hasStore && (
          <div className="banner">Heads up — saving isn't available in this preview, so entries won't persist after you close it.</div>
        )}
        {!online && (
          <div className="banner offline">You're offline — everything still logs and saves locally; the coach and photo estimates will reconnect automatically.</div>
        )}

        <div className="body">
          <nav className="nav">
            {(() => {
              const navButton = (n) => {
                const Icon = n.icon;
                const on = tab === n.id;
                return (
                  <button
                    key={n.id}
                    className={`navbtn ${on ? "on" : ""}`}
                    onClick={() => setTab(n.id)}
                    title={n.hint}
                    style={on ? { boxShadow: `inset 3px 0 0 var(--brand), 0 2px 10px rgba(0,0,0,.07)` } : {}}
                  >
                    <Icon size={18} style={{ color: on ? "var(--brand)" : undefined }} />
                    {n.label}
                  </button>
                );
              };
              return NAV_GROUPS.map((g) => {
                if (g.collapsible) {
                  return (
                    <React.Fragment key="more">
                      <button
                        className={`navbtn navmore ${moreShown ? "open" : ""}`}
                        onClick={() => setMoreOpen((o) => !o)}
                        title="Show the rest of your tools"
                      >
                        <ChevronRight size={18} style={{ transform: moreShown ? "rotate(90deg)" : "none", transition: "transform .2s ease" }} />
                        {moreShown ? "Less" : "More"}
                      </button>
                      {moreShown && (g.groups || []).map((sg) => (
                        <React.Fragment key={sg.section}>
                          <div className="navsection">{sg.section}</div>
                          {sg.items.map(navButton)}
                        </React.Fragment>
                      ))}
                    </React.Fragment>
                  );
                }
                return (
                  <React.Fragment key={g.section || "top"}>
                    {g.section && <div className="navsection">{g.section}</div>}
                    {g.items.map(navButton)}
                  </React.Fragment>
                );
              });
            })()}
          </nav>

          <main>
            {(tab === "money" || tab === "food" || tab === "schedule") && (
              <div className="monthstrip">
                <button className="iconbtn" onClick={() => shiftMonth(-1)} aria-label="Previous month"><ChevronLeft size={18} /></button>
                <span className="m disp">{monthLabel(month)}</span>
                <button className="iconbtn" onClick={() => shiftMonth(1)} aria-label="Next month"><ChevronRight size={18} /></button>
              </div>
            )}

            {tab === "overview" && (
              <Overview
                stores={stores} currency={currency}
                actions={{ runCommand, toggleHabit, setDayFlag, goTab: setTab }}
              />
            )}
            {tab === "coach" && (
              <Coach coach={coach} />
            )}
            {tab === "money" && (
              <Money currency={currency} rows={monthTx} month={month} onAdd={(r) => commitTx([r, ...tx])} onAddMany={(list) => commitTx([...list, ...tx])} onDel={(id) => commitTx(tx.filter((x) => x.id !== id))} />
            )}
            {tab === "subs" && (
              <Subs currency={currency} rows={subs} onAdd={(r) => commitSubs([r, ...subs])} onDel={(id) => commitSubs(subs.filter((x) => x.id !== id))} />
            )}
            {tab === "buy" && (
              <BuyList
                currency={currency} rows={buylist}
                onAdd={(r) => commitBuy([...buylist, r])}
                onToggle={(id) => commitBuy(buylist.map((x) => x.id === id ? { ...x, done: !x.done } : x))}
                onDel={(id) => commitBuy(buylist.filter((x) => x.id !== id))}
              />
            )}
            {tab === "food" && (
              <Food
                currency={currency} rows={monthFood} month={month}
                budget={foodBudget} setBudget={setBudget}
                intake={intake} daylog={daylog}
                onIntake={(r) => commitIntake([r, ...intake])}
                onDelIntake={(id) => commitIntake(intake.filter((x) => x.id !== id))}
                onAdd={(r) => commitFood([r, ...food])}
                onDel={(id) => commitFood(food.filter((x) => x.id !== id))}
              />
            )}
            {tab === "body" && (
              <Body
                rows={checkins} goalWeight={goalWeight} setGoal={setGoal}
                photos={photos}
                onAddPhoto={(meta, dataUrl) => { savePhotoImage(meta.id, dataUrl); photoCache.set(meta.id, dataUrl); commitPhotos([meta, ...photos]); }}
                onDelPhoto={(id) => { removePhotoImage(id); photoCache.delete(id); commitPhotos(photos.filter((x) => x.id !== id)); }}
                onAdd={(r) => commitCheckins([r, ...checkins])}
                onDel={(id) => commitCheckins(checkins.filter((x) => x.id !== id))}
              />
            )}
            {tab === "skin" && (
              <Skin
                rows={skin}
                onAdd={(meta, dataUrl) => { savePhotoImage(meta.id, dataUrl); photoCache.set(meta.id, dataUrl); commitSkin([meta, ...skin]); }}
                onDel={(id) => { removePhotoImage(id); photoCache.delete(id); commitSkin(skin.filter((x) => x.id !== id)); }}
              />
            )}
            {tab === "supps" && (
              <Stack
                rows={supps}
                onSave={(s) => commitSupps([s, ...supps.filter((x) => x.id !== s.id)])}
                onDel={(id) => commitSupps(supps.filter((x) => x.id !== id))}
                onAddToBuy={(name) => commitBuy([...buylist, { id: uid(), name, place: "", cost: 0, note: "Running low — restock", done: false, impact: "high", evidence: "high", urgency: "now" }])}
              />
            )}
            {tab === "calc" && (
              <Calculators checkins={checkins} goalWeight={goalWeight} />
            )}
            {tab === "ratings" && (
              <Ratings rows={ratings} coachRates={coachRates} stores={stores} personality={personality}
                onSave={saveRating} onDel={(id) => commitRatings(ratings.filter((x) => x.id !== id))} />
            )}
            {tab === "habits" && (
              <Habits habits={habits} log={habitLog} onToggle={toggleHabit}
                onAdd={(h) => commitHabits([...habits, h])}
                onDel={(id) => commitHabits(habits.filter((x) => x.id !== id))}
              />
            )}
            {tab === "workout" && (
              <Workout rows={lifts} readiness={readiness}
                onAdd={(r) => commitLifts([r, ...lifts])}
                onDel={(id) => commitLifts(lifts.filter((x) => x.id !== id))}
              />
            )}
            {tab === "sleep" && (
              <Sleep rows={sleep} readiness={readiness}
                onAdd={(r) => commitSleep([r, ...sleep])}
                onDel={(id) => commitSleep(sleep.filter((x) => x.id !== id))}
              />
            )}
            {tab === "savings" && (
              <Savings currency={currency} rows={savings}
                onAdd={(g) => commitSavings([...savings, g])}
                onUpdate={(next) => commitSavings(next)}
                onDel={(id) => commitSavings(savings.filter((x) => x.id !== id))}
              />
            )}
            {tab === "schedule" && (
              <>
                <TemplateBuilder
                  templates={templates} personality={personality}
                  onSaveTemplate={(t) => commitTemplates([t, ...templates.filter((x) => x.id !== t.id)])}
                  onDelTemplate={(id) => { commitTemplates(templates.filter((x) => x.id !== id)); const np = { ...dayplans }; Object.keys(np).forEach((d) => { if (np[d] === id) delete np[d]; }); commitDayplans(np); const nd = { ...planDefaults }; Object.keys(nd).forEach((k) => { if (nd[k] === id) delete nd[k]; }); commitPlanDefaults(nd); }}
                />
                <Schedule
                  month={month} setMonth={setMonth} shifts={shifts} setShift={setShift} events={events}
                  templates={templates} dayplans={dayplans} planDefaults={planDefaults}
                  onApply={applyTemplate} onApplyMany={applyTemplateMany} onSetDefault={setPlanDefault}
                  onAdd={(r) => commitEvents([r, ...events])}
                  onDel={(id) => commitEvents(events.filter((x) => x.id !== id))}
                />
              </>
            )}
          </main>
        </div>
        {tab !== "coach" && (
          <CoachDock coach={coach} areaId={tab} label={(NAV.find((n) => n.id === tab) || {}).label} />
        )}
      </div>
    </div>
  );
}

const DOCK_ITEMS = [
  { kind: "habit", id: "h-minox-am", label: "Hair AM" },
  { kind: "habit", id: "h-minox-pm", label: "Hair PM" },
  { kind: "habit", id: "h-fin", label: "Finasteride" },
  { kind: "habit", id: "h-spf", label: "SPF" },
  { kind: "habit", id: "h-skin", label: "Skincare" },
  { kind: "habit", id: "h-panoxyl", label: "Body wash" },
  { kind: "flag", id: "proteinHit", label: "Protein hit" },
  { kind: "flag", id: "caloriesHit", label: "Calories hit" },
  { kind: "flag", id: "mealPrep", label: "Meal prep" },
  { kind: "prefill", id: "sleep ", label: "+ Sleep" },
  { kind: "prefill", id: "weight ", label: "+ Weight" },
  { kind: "prefill", id: "spent ", label: "+ Expense" },
];

function StatusChip({ status }) {
  const map = {
    "on-track": { t: "On track", c: "var(--pos)", bg: "var(--pos-soft)" },
    clear: { t: "Clear", c: "var(--pos)", bg: "var(--pos-soft)" },
    low: { t: "Low pressure", c: "var(--pos)", bg: "var(--pos-soft)" },
    slipping: { t: "Slipping", c: "var(--amber)", bg: "var(--amber-soft)" },
    gap: { t: "Gap open", c: "var(--amber)", bg: "var(--amber-soft)" },
    medium: { t: "Watch it", c: "var(--amber)", bg: "var(--amber-soft)" },
    urgent: { t: "Urgent", c: "var(--neg)", bg: "var(--neg-soft)" },
    bottleneck: { t: "Bottleneck", c: "var(--neg)", bg: "var(--neg-soft)" },
    high: { t: "High pressure", c: "var(--neg)", bg: "var(--neg-soft)" },
    unknown: { t: "Not logged", c: "var(--ink-soft)", bg: "var(--surface-2)" },
    start: { t: "Start today", c: "var(--ink-soft)", bg: "var(--surface-2)" },
  };
  const m = map[status] || map.unknown;
  return <span className="statuschip" style={{ color: m.c, background: m.bg }}>{m.t}</span>;
}

function Overview({ stores, currency, actions }) {
  const [cmdText, setCmdText] = useState("");
  const [cmdMsg, setCmdMsg] = useState(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const inputRef = React.useRef(null);
  const today = todayStr();

  const command = useMemo(() => getTodayCommand(stores), [stores]);
  const score = useMemo(() => getTransformationScore(stores), [stores]);
  const appear = useMemo(() => getAppearanceStatus(stores), [stores]);
  const review = useMemo(() => getWeeklyReview(stores), [stores]);
  const { readiness, nutrition, money, intel } = command;

  const run = () => {
    if (!cmdText.trim()) return;
    const r = actions.runCommand(cmdText);
    if (r.error) setCmdMsg({ err: true, text: `${r.error} ${r.hint || ""}` });
    else { setCmdMsg({ err: false, text: r.message || "Logged." }); setCmdText(""); }
  };
  const dockTap = (item) => {
    if (item.kind === "habit") actions.toggleHabit(item.id, today);
    else if (item.kind === "flag") actions.setDayFlag(item.id, !((stores.daylog[today] || {})[item.id]));
    else if (item.kind === "prefill") { setCmdText(item.id); if (inputRef.current) inputRef.current.focus(); }
  };
  const dockOn = (item) => {
    if (item.kind === "habit") return !!(stores.habitlog[today] && stores.habitlog[today][item.id]);
    if (item.kind === "flag") return !!((stores.daylog[today] || {})[item.id]);
    return false;
  };
  const dateLabel = new Date(today + "T00:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const READY_COLOR = ["var(--neg)", "#9A7430", "var(--teal)", "var(--pos)"];

  return (
    <>
      {/* 1 · Today Command */}
      <div className="card hero">
        <div className="cmdtop">
          <span className="cmddate disp">{dateLabel}</span>
          <span className="badge" style={{ background: SHIFT_TYPES[command.type].color }}>
            {SHIFT_TYPES[command.type].label}{SHIFT_TYPES[command.type].time ? ` · ${SHIFT_TYPES[command.type].time}` : ""}
          </span>
        </div>
        <div className="cmdline">{command.tone}</div>
        <div className="cmdprimary"><span className="plab">First</span><span>{command.primary}</span></div>
        {command.secondary.length > 0 && (
          <div className="cmdchips">{command.secondary.map((s, i) => <span className="cchip" key={i}>{s}</span>)}</div>
        )}
        {command.warnings.map((w, i) => <div className="warnstrip" key={i}>{w}</div>)}
        {(command.prep || command.eventNote) && (
          <div className="cmdprep">{[command.eventNote, command.prep].filter(Boolean).join(" · ")}</div>
        )}
      </div>

      {/* 2 · Quick Action Dock */}
      <div className="dock">
        {DOCK_ITEMS.map((it) => (
          <button key={it.id} className={`dockbtn ${dockOn(it) ? "on" : ""} ${it.kind === "prefill" ? "pf" : ""}`} onClick={() => dockTap(it)}>
            {dockOn(it) && <Check size={12} strokeWidth={3} />}{it.label}
          </button>
        ))}
      </div>

      {/* 3 · Quick Command Input */}
      <div className="qwrap">
        <input
          ref={inputRef} className="qinput" placeholder="Type a command — spent 4.50 food · sleep 7 good · bench 80x5"
          value={cmdText} onChange={(e) => setCmdText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") run(); }}
        />
        <button className="addbtn" onClick={run}>Run</button>
      </div>
      {cmdMsg && <div className={`qmsg ${cmdMsg.err ? "err" : ""}`}>{cmdMsg.text}</div>}

      {/* 4+5 · Transformation Score + Readiness */}
      <div className="twocol">
        <div className="card" style={{ "--accent": "var(--brand)" }}>
          <h3 className="sectitle">Transformation score</h3>
          {score.calibrating ? (
            <div className="empty">Calibrating — log a few days of sleep, food, and habits and the score wakes up.</div>
          ) : (
            <>
              <div className="scorebig">{score.score}<span className="scorelabel">{score.label}</span></div>
              {score.reasons.map((r, i) => <div className="reason" key={i}>· {r}</div>)}
              <div className="scoreaction">{score.action}</div>
              {score.missing.length > 0 && <div className="reason" style={{ marginTop: 8, fontStyle: "italic" }}>Not yet counted: {score.missing.join(", ")}.</div>}
            </>
          )}
        </div>
        <div className="card" style={{ "--accent": "var(--teal)" }}>
          <h3 className="sectitle">Readiness</h3>
          <div className="readylabel" style={{ color: READY_COLOR[readiness.level] }}>{readiness.label}</div>
          {readiness.reasons.map((r, i) => <div className="reason" key={i}>· {r}</div>)}
          <div className="instr">{readiness.caffeine}</div>
          {readiness.nap && <div className="instr">{readiness.nap}</div>}
        </div>
      </div>

      {/* 6 · Appearance Protocol */}
      <div className="card" style={{ "--accent": "var(--amber)" }}>
        <div className="cardtop"><h3 className="sectitle">Appearance protocol</h3><StatusChip status={appear.status} /></div>
        <p className="secsub" style={{ marginBottom: 12 }}>{appear.statusLine}</p>
        <div className="protocols">
          <div>
            <div className="pgroup">Hair — highest priority</div>
            {appear.hair.map((h) => (
              <button className="prow" key={h.id} onClick={() => actions.toggleHabit(h.id, today)}>
                <span className={`pdot ${appear.tickedToday(h.id) ? "on" : ""}`} />{h.name}
              </button>
            ))}
          </div>
          <div>
            <div className="pgroup">Skin — acne phase</div>
            {appear.skin.map((h) => (
              <button className="prow" key={h.id} onClick={() => actions.toggleHabit(h.id, today)}>
                <span className={`pdot ${appear.tickedToday(h.id) ? "on" : ""}`} />{h.name}
              </button>
            ))}
          </div>
          <div>
            <div className="pgroup">Grooming — quick wins</div>
            {appear.grooming.map((g) => (
              <div className="prow asrow" key={g.id}><span className={`pdot ${g.done ? "on" : ""}`} />{g.name.split("(")[0].trim()}</div>
            ))}
          </div>
        </div>
        {appear.next && <div className="instr" style={{ marginTop: 12 }}>Next: {appear.next.name}.</div>}
        {appear.deferred.length > 0 && (
          <div className="deflock">Deferred — {appear.deferred.map((d) => d.name.split("(")[0].trim()).join(", ")}. Acne first. Derma stamp later (~wk 10–12).</div>
        )}
      </div>

      {/* 7 · Food Bottleneck */}
      <div className="card" style={{ "--accent": "#C0654A" }}>
        <div className="cardtop"><h3 className="sectitle">Food</h3><StatusChip status={nutrition.verdict} /></div>
        <p className="secsub" style={{ marginBottom: 12 }}>{nutrition.line}</p>
        <div className="gaps">
          <div className="gap">
            <div className="glabel"><span>Calories</span><span>{nutrition.kcal != null && nutrition.kcal > 0 ? `${nutrition.kcal} / ${TARGETS.kcal}` : nutrition.kcalDone ? "hit" : "not logged"}</span></div>
            <div className="bigtrack"><div className="bigfill" style={{ width: `${nutrition.kcalDone ? 100 : nutrition.kcal ? Math.min(100, (nutrition.kcal / TARGETS.kcal) * 100) : 0}%`, background: "linear-gradient(90deg, #C0654A, #C2934A)" }} /></div>
          </div>
          <div className="gap">
            <div className="glabel"><span>Protein</span><span>{nutrition.prot != null && nutrition.prot > 0 ? `${nutrition.prot}g / ${TARGETS.protein}g` : nutrition.proteinDone ? "hit" : "not logged"}</span></div>
            <div className="bigtrack"><div className="bigfill" style={{ width: `${nutrition.proteinDone ? 100 : nutrition.prot ? Math.min(100, (nutrition.prot / TARGETS.protein) * 100) : 0}%`, background: "linear-gradient(90deg, var(--pos), #9BB07A)" }} /></div>
          </div>
        </div>
        {nutrition.prepWarning && <div className="instr" style={{ marginTop: 10 }}>{nutrition.prepWarning}</div>}
      </div>

      {/* 8 · Money Pressure */}
      <div className="card" style={{ "--accent": "var(--pos)" }}>
        <div className="cardtop"><h3 className="sectitle">Money</h3><StatusChip status={money.pressure} /></div>
        <p className="secsub" style={{ marginBottom: 12 }}>{money.line}</p>
        <div className="moneyrow">
          <div className="mcell"><div className="mlab">Remaining</div><div className="mval" style={{ color: money.remaining >= 0 ? "var(--pos)" : "var(--neg)" }}>{fmt(money.remaining, currency)}</div></div>
          <div className="mcell"><div className="mlab">Safe / day</div><div className="mval">{fmt(money.safePerDay, currency)}</div></div>
          <div className="mcell"><div className="mlab">Subs / mo</div><div className="mval">{fmt(money.recurring, currency)}</div></div>
        </div>
        {money.topCat && <div className="reason" style={{ marginTop: 10 }}>· Biggest category this month: {money.topCat[0]} ({fmt(money.topCat[1], currency)})</div>}
        {money.buyNext && <div className="instr" style={{ marginTop: 8 }}>Buy next: {money.buyNext.name.split("(")[0].trim()} — {fmt(money.buyNext.cost, currency)} · {money.buyNext.place}</div>}
      </div>

      {/* 9 · Schedule Intelligence */}
      <div className="card" style={{ "--accent": "#6F9590" }}>
        <h3 className="sectitle">Schedule</h3>
        <div className="intelchips">
          <span className="ichip"><b>Today</b><span className="cdot" style={{ background: SHIFT_TYPES[intel.today].color }} />{SHIFT_TYPES[intel.today].label}</span>
          <span className="ichip"><b>Tomorrow</b><span className="cdot" style={{ background: SHIFT_TYPES[intel.tomorrow].color }} />{SHIFT_TYPES[intel.tomorrow].label}</span>
        </div>
        {intel.prep && <div className="instr" style={{ marginTop: 11 }}>{intel.prep}</div>}
        {intel.stress && <div className="instr" style={{ marginTop: 6, color: "var(--neg)" }}>{intel.stress}</div>}
        {intel.upcoming && (
          <div className="reason" style={{ marginTop: 10 }}>· Next event: {intel.upcoming.title}, {new Date(intel.upcoming.date).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}{intel.upcoming.time ? ` ${intel.upcoming.time}` : ""}</div>
        )}
        <button className="ghostlink" onClick={() => actions.goTab("schedule")}>Open schedule →</button>
      </div>

      {/* 10 · Weekly Review */}
      <div className="card" style={{ "--accent": "var(--violet)" }}>
        <button className="cardtop wkhead" onClick={() => setReviewOpen((o) => !o)}>
          <h3 className="sectitle">Weekly review</h3>
          <span className="reason">{review.locked ? "Unlocks after a few days of data" : reviewOpen ? "Hide" : (review.win || "Open")}</span>
        </button>
        {!review.locked && reviewOpen && (
          <>
            <div className="wkgrid">
              <div className="mcell"><div className="mlab">Sleep avg</div><div className="mval">{review.sleepAvg != null ? `${review.sleepAvg}h` : "—"}</div></div>
              <div className="mcell"><div className="mlab">Sessions</div><div className="mval">{review.workouts}</div></div>
              <div className="mcell"><div className="mlab">Habits</div><div className="mval">{review.habitPct != null ? `${review.habitPct}%` : "—"}</div></div>
              <div className="mcell"><div className="mlab">Hair routine</div><div className="mval">{review.hairPct != null ? `${review.hairPct}%` : "—"}</div></div>
              <div className="mcell"><div className="mlab">Protein days</div><div className="mval">{review.protDays}/7</div></div>
              <div className="mcell"><div className="mlab">Weight Δ</div><div className="mval">{review.wTrend != null ? `${review.wTrend > 0 ? "+" : ""}${review.wTrend} kg` : "—"}</div></div>
            </div>
            {review.win && <div className="reason" style={{ marginTop: 12 }}>· Win: {review.win}</div>}
            {review.leak && <div className="reason">· Leak: {review.leak}</div>}
            {review.focus && <div className="instr" style={{ marginTop: 8 }}>Next week: {review.focus}</div>}
          </>
        )}
      </div>
    </>
  );
}


function CoachReply({ text }) {
  // Light renderer: paragraphs on blank lines, dash/asterisk lines become bullets.
  const blocks = text.split(/\n{2,}/);
  return (
    <>
      {blocks.map((blk, bi) => {
        const lines = blk.split("\n");
        const isList = lines.every((l) => /^\s*[-*•]\s+/.test(l)) && lines.length > 0;
        if (isList) {
          return (
            <ul className="cbul" key={bi}>
              {lines.map((l, li) => <li key={li}>{l.replace(/^\s*[-*•]\s+/, "")}</li>)}
            </ul>
          );
        }
        return <p className="cpar" key={bi}>{lines.map((l, li) => <React.Fragment key={li}>{li > 0 && <br />}{l}</React.Fragment>)}</p>;
      })}
    </>
  );
}

function PersonaPicker({ value, onPick, compact }) {
  const [open, setOpen] = useState(false);
  const cur = personaById(value);
  return (
    <div className="personawrap">
      <button className="personabtn" onClick={() => setOpen((o) => !o)} title="Coach personality">
        <span className="pemoji">{cur.emoji}</span>{!compact && <span className="pname">{cur.name}</span>}
      </button>
      {open && (
        <>
          <div className="personascrim" onClick={() => setOpen(false)} />
          <div className={`personamenu ${compact ? "up" : ""}`}>
            {COACH_PERSONALITIES.map((p) => (
              <button key={p.id} className={`personaopt ${p.id === value ? "on" : ""}`} onClick={() => { onPick(p.id); setOpen(false); }}>
                <span className="pemoji">{p.emoji}</span>
                <span className="pmeta"><span className="pname">{p.name}</span><span className="pblurb">{p.blurb}</span></span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function CoachNotes({ memory, onForgetMem }) {
  const [open, setOpen] = useState(false);
  if (!memory || !memory.length) return null;
  const fmt = (d) => new Date(d + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return (
    <div className="cnotes">
      <button className="cnoteshead" onClick={() => setOpen((o) => !o)}>
        <span><Sparkles size={13} /> Coach's notes ({memory.length})</span>
        <span className="reason">{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <div className="cnoteslist">
          {memory.map((m) => (
            <div className="cnote" key={m.id}>
              <span className="cnotedate">{fmt(m.date)}</span>
              <span className="cnotearea">{m.area}</span>
              <span className="cnotetext">{m.note}</span>
              {onForgetMem && <button className="del" onClick={() => onForgetMem(m.id)} aria-label="Forget this note"><X size={14} /></button>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Controlled chat surface shared by the Coach tab and the floating dock.
function CoachChat({ messages, busy, error, onSend, persona, starters, intro, compact }) {
  const [input, setInput] = useState("");
  const scrollRef = React.useRef(null);
  React.useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight; }, [messages, busy]);
  const submit = (text) => { const q = (text != null ? text : input).trim(); if (!q || busy) return; setInput(""); onSend(q); };
  const who = persona ? `${persona.emoji} ${persona.name}` : "Jarvis";
  return (
    <>
      <div className={`chatscroll ${compact ? "mini" : ""}`} ref={scrollRef}>
        {messages.length === 0 && !busy && (
          <div className="chatempty">
            <div className="chatemptyicon">{persona ? <span className="bigemoji">{persona.emoji}</span> : <Sparkles size={20} />}</div>
            <p>{intro}</p>
          </div>
        )}
        {messages.map((m, i) => (
          <div className={`cmsg ${m.role}`} key={i}>
            {m.role === "assistant" && <span className="cwho">{who}</span>}
            <div className="cbubble">{m.role === "assistant" ? <CoachReply text={m.content} /> : m.content}</div>
          </div>
        ))}
        {busy && (
          <div className="cmsg assistant">
            <span className="cwho">{who}</span>
            <div className="cbubble typing"><span /><span /><span /></div>
          </div>
        )}
      </div>
      {error && <div className="snaperr" style={{ marginTop: 10 }}>{error}</div>}
      {messages.length === 0 && starters && starters.length > 0 && (
        <div className="starters">
          {starters.map((s) => <button key={s} className="starterchip" onClick={() => submit(s)} disabled={busy}>{s}</button>)}
        </div>
      )}
      <div className="chatbar">
        <input className="chatinput" placeholder="Ask your coach…" value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } }}
          disabled={busy} />
        <button className="addbtn chatsend" onClick={() => submit()} disabled={busy || !input.trim()}>
          {busy ? <Loader2 size={16} className="spin" /> : <ArrowUpRight size={18} />}
        </button>
      </div>
    </>
  );
}

function Coach({ coach }) {
  const persona = personaById(coach.personality);
  const [armClear, setArmClear] = useState(false);
  React.useEffect(() => { if (!armClear) return; const t = setTimeout(() => setArmClear(false), 3000); return () => clearTimeout(t); }, [armClear]);
  const clearTap = () => { if (armClear) { coach.clear(); setArmClear(false); } else setArmClear(true); };
  return (
    <div className="card coachcard" style={{ "--accent": "var(--brand)" }}>
      <div className="cardtop">
        <h3 className="sectitle" style={{ marginBottom: 0 }}>Coach</h3>
        <div className="coachhdr">
          <PersonaPicker value={coach.personality} onPick={coach.setPersonality} />
          {coach.messages.length > 0 && <button className="ghostlink" style={armClear ? { color: "var(--neg)" } : undefined} onClick={clearTap}>{armClear ? "Tap to confirm" : "Clear"}</button>}
        </div>
      </div>
      <p className="secsub">Ask anything about your training, food, hair, skin, sleep, money or schedule. The coach reads your live data and remembers what it told you before.</p>
      <CoachNotes memory={coach.memory} onForgetMem={coach.forgetMem} />
      <CoachChat
        messages={coach.messages} busy={coach.busy} error={coach.error}
        onSend={(t) => coach.send(t)} persona={persona} starters={COACH_STARTERS}
        intro="I can see today's numbers — readiness, food gap, weight trend, training, sleep and protocols — and I remember what I've told you before. Ask me what to do, or start here:" />
      <p className="estfine" style={{ marginTop: 8 }}>Guidance, not medical advice — for dosing or side effects, check with your teleconsult or GP.</p>
    </div>
  );
}

// Floating, area-aware coach. One bubble in the corner; opens a compact panel; one tap minimises it.
function CoachDock({ coach, areaId, label }) {
  const [open, setOpen] = useState(false);
  const [armClear, setArmClear] = useState(false);
  React.useEffect(() => { if (!armClear) return; const t = setTimeout(() => setArmClear(false), 3000); return () => clearTimeout(t); }, [armClear]);
  const clearTap = () => { if (armClear) { coach.clear(); setArmClear(false); } else setArmClear(true); };
  const persona = personaById(coach.personality);
  const starters = AREA_STARTERS[areaId] || COACH_STARTERS.slice(0, 2);
  return (
    <div className="coachdock">
      {open ? (
        <div className="dockpanel">
          <div className="dockhead">
            <PersonaPicker value={coach.personality} onPick={coach.setPersonality} compact />
            <span className="docktitle">{persona.name}{label ? <span className="dockarea"> · {label}</span> : null}</span>
            <div className="dockheadbtns">
              {coach.messages.length > 0 && <button className="dockicon" style={armClear ? { color: "var(--neg)" } : undefined} onClick={clearTap} title={armClear ? "Tap again to clear" : "Clear chat"}><Trash2 size={15} /></button>}
              <button className="dockicon" onClick={() => { setOpen(false); setArmClear(false); }} title="Minimise"><X size={17} /></button>
            </div>
          </div>
          <CoachNotes memory={coach.memory} onForgetMem={coach.forgetMem} />
          <CoachChat
            compact messages={coach.messages} busy={coach.busy} error={coach.error}
            onSend={(t) => coach.send(t, areaId)} persona={persona} starters={starters}
            intro={`I'm right here, looking at the same screen you are. Ask me about ${label ? label.toLowerCase() : "anything"}, or anything else.`} />
        </div>
      ) : (
        <button className="dockbubble" onClick={() => setOpen(true)} aria-label="Open coach" title="Ask your coach">
          <span className="bubbleemoji">{persona.emoji}</span>
          <span className="bubblechat"><MessageSquare size={13} /></span>
        </button>
      )}
    </div>
  );
}


function Money({ currency, rows, month, onAdd, onAddMany, onDel }) {
  const [type, setType] = useState("expense");
  const [desc, setDesc] = useState("");
  const [cat, setCat] = useState("Food");
  const [amount, setAmount] = useState("");
  const [paste, setPaste] = useState("");
  const [preview, setPreview] = useState([]);
  const [showPaste, setShowPaste] = useState(false);
  const [date, setDate] = useState(() => {
    const d = new Date();
    const inMonth = d.getMonth() === month.getMonth() && d.getFullYear() === month.getFullYear();
    return inMonth ? todayStr() : `${monthKey(month)}-15`;
  });

  const cats = type === "income" ? INC_CATS : EXP_CATS;
  const add = () => {
    if (!amount || !desc.trim()) return;
    onAdd({ id: uid(), type, desc: desc.trim(), category: cat, amount: parseFloat(amount), date });
    setDesc(""); setAmount("");
  };

  const runParse = () => { setPreview(parseBulkTx(paste)); };
  const editPrev = (id, patch) => setPreview((p) => p.map((r) => r.id === id ? { ...r, ...patch } : r));
  const delPrev = (id) => setPreview((p) => p.filter((r) => r.id !== id));
  const commitPrev = () => {
    if (!preview.length) return;
    onAddMany(preview.map((r) => ({ ...r, amount: Number(r.amount) || 0 })).filter((r) => r.amount > 0));
    setPreview([]); setPaste(""); setShowPaste(false);
  };

  // category breakdown (current month expenses)
  const catTotals = {};
  rows.filter((r) => r.type === "expense").forEach((r) => { const k = r.category || "Other"; catTotals[k] = (catTotals[k] || 0) + Number(r.amount || 0); });
  const catArr = Object.entries(catTotals).sort((a, b) => b[1] - a[1]);
  const maxCat = catArr.length ? catArr[0][1] : 0;
  const totalExp = rows.filter((r) => r.type === "expense").reduce((a, r) => a + Number(r.amount || 0), 0);
  const totalInc = rows.filter((r) => r.type === "income").reduce((a, r) => a + Number(r.amount || 0), 0);
  const CAT_COLOR = { Food: "var(--pos)", Home: "var(--brand)", Transport: "var(--teal)", Health: "var(--neg)", Fun: "var(--violet)", Other: "var(--ink-soft)", Salary: "var(--pos)", Coaching: "var(--teal)", Freelance: "var(--amber)" };

  return (
    <div className="card" style={{ "--accent": "var(--pos)" }}>
      <h3 className="sectitle">Income &amp; expenses</h3>
      <p className="secsub">Log what comes in and what goes out — or paste a whole list and Jarvis sorts each line into a category for you.</p>

      <button className={`pastetoggle ${showPaste ? "on" : ""}`} onClick={() => setShowPaste((s) => !s)}>
        {showPaste ? "Close paste box" : "Paste a list of entries"}
      </button>

      {showPaste && (
        <div className="pastebox">
          <textarea className="pastearea" rows={5} value={paste} onChange={(e) => setPaste(e.target.value)}
            placeholder={"One per line — Jarvis reads the amount and picks a category:\nCoffee 4.50\nRimi groceries 23,40\nMinoxidil 33.89\nSalary 1200\n10.06 Bolt 6.20"} />
          <div className="pasteactions">
            <span className="finehint">Tip: pastes from your bank or a spreadsheet work too. Dates like 2026-06-10 or 10.06 are picked up.</span>
            <button className="addbtn" onClick={runParse} disabled={!paste.trim()}>Parse {paste.trim() ? `(${paste.trim().split(/\r?\n/).filter(Boolean).length})` : ""}</button>
          </div>

          {preview.length > 0 && (
            <div className="previewwrap">
              <div className="previewhead">Review &amp; fix categories, then add {preview.length}</div>
              {preview.map((r) => (
                <div className="prevrow" key={r.id}>
                  <button className={`tinytoggle ${r.type}`} onClick={() => editPrev(r.id, { type: r.type === "income" ? "expense" : "income", category: r.type === "income" ? "Other" : "Other" })} title="Switch income / expense">
                    {r.type === "income" ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
                  </button>
                  <input className="prevdesc" value={r.desc} onChange={(e) => editPrev(r.id, { desc: e.target.value })} />
                  <select className="prevcat" value={r.category} onChange={(e) => editPrev(r.id, { category: e.target.value })}>
                    {(r.type === "income" ? INC_CATS : EXP_CATS).map((c) => <option key={c}>{c}</option>)}
                  </select>
                  <input className="prevamt" type="number" inputMode="decimal" value={r.amount} onChange={(e) => editPrev(r.id, { amount: e.target.value })} />
                  <button className="del" onClick={() => delPrev(r.id)} aria-label="Remove"><X size={15} /></button>
                </div>
              ))}
              <button className="addbtn commitall" onClick={commitPrev}><Plus size={15} /> Add all {preview.length}</button>
            </div>
          )}
          {preview.length === 0 && paste.trim() && <div className="finehint" style={{ marginTop: 8 }}>Hit Parse to preview the sorted entries.</div>}
        </div>
      )}

      <div className="seg" style={{ margin: "16px 0 8px", maxWidth: 240 }}>
        <button className={`segbtn inc ${type === "income" ? "on" : ""}`} onClick={() => { setType("income"); setCat("Salary"); }}>Income</button>
        <button className={`segbtn exp ${type === "expense" ? "on" : ""}`} onClick={() => { setType("expense"); setCat("Food"); }}>Expense</button>
      </div>

      <div className="addrow money">
        <input placeholder={type === "income" ? "e.g. Coaching session" : "e.g. Groceries"} value={desc} onChange={(e) => setDesc(e.target.value)} />
        <select value={cat} onChange={(e) => setCat(e.target.value)}>
          {cats.map((c) => <option key={c}>{c}</option>)}
        </select>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <input type="number" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <button className="addbtn" onClick={add}><Plus size={15} /> Add</button>
      </div>

      {catArr.length > 0 && (
        <>
          <div className="subhead">Spending by category</div>
          <div className="catsummary">
            <div className="cscell"><div className="mlab">In</div><div className="mval" style={{ color: "var(--pos)" }}>{fmt(totalInc, currency)}</div></div>
            <div className="cscell"><div className="mlab">Out</div><div className="mval" style={{ color: "var(--neg)" }}>{fmt(totalExp, currency)}</div></div>
            <div className="cscell"><div className="mlab">Net</div><div className="mval" style={{ color: totalInc - totalExp >= 0 ? "var(--pos)" : "var(--neg)" }}>{fmt(totalInc - totalExp, currency)}</div></div>
          </div>
          {catArr.map(([name, amt]) => (
            <div className="catrow" key={name}>
              <span className="catname"><span className="catdot" style={{ background: CAT_COLOR[name] || "var(--ink-soft)" }} />{name}</span>
              <span className="cattrack"><span className="catfill" style={{ width: `${maxCat ? (amt / maxCat) * 100 : 0}%`, background: CAT_COLOR[name] || "var(--ink-soft)" }} /></span>
              <span className="catamt">{fmt(amt, currency)}<span className="catpct">{totalExp ? Math.round((amt / totalExp) * 100) : 0}%</span></span>
            </div>
          ))}
        </>
      )}

      {rows.length === 0 ? (
        <div className="empty">Nothing logged for this month yet. Add your first entry above.</div>
      ) : (
        <>
          <div className="subhead">All entries</div>
          <div className="thead">
            <span className="c-left">Date</span>
            <span className="grow">What it was</span>
            <span className="c-right">Amount</span>
            <span className="c-del" />
          </div>
          {rows.map((r) => (
            <div className="item" key={r.id}>
              <span className="pill">{new Date(r.date).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>
              <div className="grow">
                <div className="title">{r.desc}</div>
                <div className="meta">{r.category}</div>
              </div>
              <span className={`figure ${r.type === "income" ? "inc" : "exp"}`}>
                {r.type === "income" ? <ArrowUpRight size={13} style={{ verticalAlign: "-2px" }} /> : <ArrowDownRight size={13} style={{ verticalAlign: "-2px" }} />}
                {" "}{fmt(r.amount, currency)}
              </span>
              <button className="del" onClick={() => onDel(r.id)} aria-label="Delete"><Trash2 size={16} /></button>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function Subs({ currency, rows, onAdd, onDel }) {
  const [name, setName] = useState("");
  const [cat, setCat] = useState("Software");
  const [cost, setCost] = useState("");
  const [cycle, setCycle] = useState("monthly");
  const [next, setNext] = useState("");

  const add = () => {
    if (!name.trim() || !cost) return;
    onAdd({ id: uid(), name: name.trim(), category: cat, cost: parseFloat(cost), cycle, nextDate: next });
    setName(""); setCost(""); setNext("");
  };

  const total = rows.reduce((a, s) => a + monthlyEquiv(s), 0);

  return (
    <div className="card" style={{ "--accent": "var(--violet)" }}>
      <h3 className="sectitle">Subscriptions &amp; products</h3>
      <p className="secsub">Recurring services and tools you pay for. Everything's converted to a monthly figure so you can compare them.</p>

      <div className="addrow subs">
        <input placeholder="e.g. Spotify, Chessable" value={name} onChange={(e) => setName(e.target.value)} />
        <select value={cat} onChange={(e) => setCat(e.target.value)}>
          {SUB_CATS.map((c) => <option key={c}>{c}</option>)}
        </select>
        <input type="number" inputMode="decimal" placeholder="0.00" value={cost} onChange={(e) => setCost(e.target.value)} />
        <select value={cycle} onChange={(e) => setCycle(e.target.value)}>
          <option value="weekly">Weekly</option>
          <option value="monthly">Monthly</option>
          <option value="yearly">Yearly</option>
        </select>
        <input type="date" title="Next renewal" value={next} onChange={(e) => setNext(e.target.value)} />
        <button className="addbtn" onClick={add}><Plus size={15} /> Add</button>
      </div>

      {rows.length === 0 ? (
        <div className="empty">No subscriptions yet. Add the services and tools you pay for above.</div>
      ) : (
        <>
          <div className="thead">
            <span className="c-left">Type</span>
            <span className="grow">Service &amp; billing</span>
            <span className="c-right">Per month</span>
            <span className="c-del" />
          </div>
          {rows.map((s) => (
            <div className="item" key={s.id}>
              <span className="pill" style={{ background: "var(--violet-soft)", color: "var(--violet)" }}>{s.category}</span>
              <div className="grow">
                <div className="title">{s.name}</div>
                <div className="meta">
                  {fmt(s.cost, currency)} / {s.cycle}
                  {s.nextDate ? ` · renews ${new Date(s.nextDate).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""}
                </div>
              </div>
              <span className="figure">{fmt(monthlyEquiv(s), currency)}<span style={{ fontSize: 11, color: "var(--ink-soft)", fontWeight: 400 }}>/mo</span></span>
              <button className="del" onClick={() => onDel(s.id)} aria-label="Delete"><Trash2 size={16} /></button>
            </div>
          ))}
          <div className="item" style={{ borderTop: "2px solid var(--violet)" }}>
            <div className="grow"><div className="title">Total monthly load</div></div>
            <span className="figure" style={{ color: "var(--violet)" }}>{fmt(total, currency)}<span style={{ fontSize: 11, color: "var(--ink-soft)", fontWeight: 400 }}>/mo</span></span>
            <span style={{ width: 26 }} />
          </div>
        </>
      )}
    </div>
  );
}

function BuyList({ currency, rows, onAdd, onToggle, onDel }) {
  const [name, setName] = useState("");
  const [place, setPlace] = useState("");
  const [cost, setCost] = useState("");

  const add = () => {
    if (!name.trim()) return;
    onAdd({ id: uid(), name: name.trim(), place: place.trim(), cost: cost ? parseFloat(cost) : 0, note: "", done: false, impact: "med", evidence: "moderate", urgency: "soon" });
    setName(""); setPlace(""); setCost("");
  };

  const [armedDeferred, setArmedDeferred] = useState(null);
  React.useEffect(() => { if (!armedDeferred) return; const t = setTimeout(() => setArmedDeferred(null), 4000); return () => clearTimeout(t); }, [armedDeferred]);

  // ROI guard: deferred items arm on first tap, then proceed on the second.
  const guardedToggle = (r) => {
    if (!r.done && r.urgency === "deferred" && armedDeferred !== r.id) { setArmedDeferred(r.id); return; }
    setArmedDeferred(null);
    onToggle(r.id);
  };

  const URG_ORDER = { now: 0, soon: 1, later: 2, deferred: 3 };
  const sorted = [...rows].sort((a, b) => (a.done - b.done) || ((URG_ORDER[a.urgency] ?? 1) - (URG_ORDER[b.urgency] ?? 1)));
  const buyNext = sorted.find((r) => !r.done && r.urgency === "now");
  const remaining = rows.filter((r) => !r.done && r.urgency !== "deferred").reduce((a, r) => a + Number(r.cost || 0), 0);
  const total = rows.reduce((a, r) => a + Number(r.cost || 0), 0);
  const boughtCount = rows.filter((r) => r.done).length;
  const URG_CHIP = {
    now: { t: "Now", c: "var(--pos)", bg: "var(--pos-soft)" },
    soon: { t: "Soon", c: "#9A7430", bg: "var(--amber-soft)" },
    later: { t: "Later", c: "var(--ink-soft)", bg: "var(--surface-2)" },
    deferred: { t: "Not yet", c: "var(--neg)", bg: "var(--neg-soft)" },
  };

  return (
    <div className="card" style={{ "--accent": "var(--amber)" }}>
      <h3 className="sectitle">Buy list</h3>
      <p className="secsub">Ordered by ROI — high-impact, strong-evidence basics first. Deferred items stay locked until the basics are handled.</p>

      {buyNext && (
        <div className="instr" style={{ marginBottom: 14 }}>
          Buy next: <strong>{buyNext.name.split("(")[0].trim()}</strong> — {fmt(buyNext.cost, currency)} · {buyNext.place}. Everything below it can wait.
        </div>
      )}

      <div className="addrow buy">
        <input placeholder="Item" value={name} onChange={(e) => setName(e.target.value)} />
        <input placeholder="Where to buy" value={place} onChange={(e) => setPlace(e.target.value)} />
        <input type="number" inputMode="decimal" placeholder="Cost" value={cost} onChange={(e) => setCost(e.target.value)} />
        <button className="addbtn" onClick={add}><Plus size={15} /> Add</button>
      </div>

      {rows.length === 0 ? (
        <div className="empty">Your buy list is empty. Add an item above.</div>
      ) : (
        <>
          <div className="thead">
            <span style={{ width: 22, flex: "none" }}>Got</span>
            <span className="grow">Item &amp; where to buy</span>
            <span className="c-right">Cost</span>
            <span className="c-del" />
          </div>
          {sorted.map((r) => {
            const uc = URG_CHIP[r.urgency] || URG_CHIP.soon;
            return (
              <div className={`buyitem ${r.done ? "done" : ""}`} key={r.id}>
                <button className="check" onClick={() => guardedToggle(r)} aria-label={r.done ? "Mark as not bought" : "Mark as bought"}>
                  {r.done && <Check size={14} strokeWidth={3} />}
                </button>
                <div className="grow">
                  <div className="title">{r.name} <span className="statuschip" style={{ color: uc.c, background: uc.bg, marginLeft: 4 }}>{uc.t}</span>{r.impact === "high" && !r.done && <span className="statuschip" style={{ color: "var(--brand)", background: "var(--brand-soft)", marginLeft: 4 }}>High ROI</span>}</div>
                  {armedDeferred === r.id
                    ? <div className="meta" style={{ color: "var(--neg)" }}>Not now — {r.reason || "acne control comes first"}. Tap the box again to mark it bought anyway.</div>
                    : (r.place || r.note || r.reason) && <div className="meta">{[r.place, r.note, r.urgency === "deferred" ? r.reason : null].filter(Boolean).join(" · ")}</div>}
                </div>
                {r.cost > 0 && <span className="figure">{fmt(r.cost, currency)}</span>}
                <button className="del" onClick={() => onDel(r.id)} aria-label="Delete"><Trash2 size={16} /></button>
              </div>
            );
          })}
          <div className="buytotals">
            <div><span className="lab">Still to buy (active)</span><span className="big" style={{ color: "var(--amber)" }}>{fmt(remaining, currency)}</span></div>
            <div className="muted">{boughtCount}/{rows.length} done · {fmt(total, currency)} total incl. deferred</div>
          </div>
        </>
      )}
    </div>
  );
}

function Workout({ rows, readiness, onAdd, onDel }) {
  const [ex, setEx] = useState("");
  const [weight, setWeight] = useState("");
  const [reps, setReps] = useState("");
  const [date, setDate] = useState(todayStr());

  const add = () => {
    if (!ex.trim() || !weight) return;
    onAdd({ id: uid(), date, exercise: ex.trim(), weight: parseFloat(weight), reps: reps ? parseInt(reps, 10) : null });
    setEx(""); setWeight(""); setReps("");
  };

  // Bests: one entry per exercise you've actually logged, taking the heaviest set.
  const bests = (() => {
    const map = {};
    rows.forEach((r) => {
      const key = (r.exercise || "").trim().toLowerCase();
      if (!key) return;
      if (!map[key] || Number(r.weight) > Number(map[key].weight)) {
        map[key] = { ...r, name: r.exercise.trim(), muscle: EXERCISE_MUSCLE[key] || "Other" };
      }
    });
    return Object.values(map);
  })();
  // Group bests by muscle, in a sensible order; only groups with logged lifts appear.
  const bestGroups = [...GROUP_ORDER, "Other"]
    .map((g) => ({ group: g, items: bests.filter((b) => b.muscle === g).sort((a, b) => Number(b.weight) - Number(a.weight)) }))
    .filter((g) => g.items.length > 0);
  const isPriority = (name) => KEY_LIFTS.some((k) => k.toLowerCase() === name.toLowerCase());
  const recent = [...rows].sort((a, b) => (b.date + b.id).localeCompare(a.date + a.id)).slice(0, 12);
  const sessions7 = new Set(rows.filter((l) => lastNDates(7).includes(l.date)).map((l) => l.date)).size;

  return (
    <div className="card" style={{ "--accent": "#B5654D" }}>
      <h3 className="sectitle">Workout log</h3>
      <p className="secsub">A 5-day split that hits chest and shoulders twice — your priority. Log any lift; your bests build themselves from what you record.</p>

      {readiness && (
        <div className="instr" style={{ marginBottom: 6 }}>
          <strong>Today:</strong> {readiness.label} {readiness.reasons[0] ? `— ${readiness.reasons[0]}` : ""}
        </div>
      )}
      <div className="reason" style={{ marginBottom: 10 }}>
        · {sessions7} session{sessions7 === 1 ? "" : "s"} in the last 7 days (target {TARGETS.weeklyWorkouts}, less on heavy shift weeks).
      </div>

      <div className="subhead">Log a lift</div>
      <div className="addrow lift">
        <input list="liftlist" placeholder="Type any exercise…" value={ex} onChange={(e) => setEx(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") add(); }} />
        <datalist id="liftlist">{EXERCISE_LIBRARY.map((l) => <option key={l} value={l} />)}</datalist>
        <input type="number" inputMode="decimal" placeholder="kg" value={weight} onChange={(e) => setWeight(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") add(); }} />
        <input type="number" inputMode="numeric" placeholder="reps" value={reps} onChange={(e) => setReps(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") add(); }} />
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <button className="addbtn" onClick={add}><Plus size={15} /> Log</button>
      </div>
      <p className="finehint">Type anything — the list is just suggestions. Whatever you log appears in your bests below.</p>

      <div className="subhead">Current bests</div>
      {bestGroups.length === 0 ? (
        <div className="empty" style={{ marginBottom: 14 }}>No bests yet — log a lift above and it appears here automatically.</div>
      ) : (
        bestGroups.map((g) => (
          <div key={g.group} style={{ marginBottom: 12 }}>
            <div className="bestgrouplabel">{g.group}</div>
            <div className="prgrid">
              {g.items.map((b) => (
                <div className="pr" key={b.name.toLowerCase()}>
                  <div className="n">{b.name}{isPriority(b.name) && <span className="statuschip" style={{ color: "var(--brand)", background: "var(--brand-soft)", marginLeft: 5 }}>Priority</span>}</div>
                  <div className="w">{b.weight}<span> kg{b.reps ? ` × ${b.reps}` : ""}</span></div>
                  <div className="prdate">best on {new Date(b.date).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</div>
                </div>
              ))}
            </div>
          </div>
        ))
      )}

      <div className="subhead">Your weekly split</div>
      {WORKOUT_SPLIT.map((d, i) => (
        <div className="splitrow" key={i}>
          <div className="splitday"><div className="d">{d.day}</div><div className="f">{d.focus}</div></div>
          <div className="splitlifts">{d.lifts}</div>
        </div>
      ))}

      <div className="subhead">Recent sets</div>
      {rows.length === 0 ? (
        <div className="empty">No sets logged yet. Log your first lift above.</div>
      ) : (
        <>
          <div className="thead">
            <span className="c-left">Date</span>
            <span className="grow">Exercise</span>
            <span className="c-right">Weight × reps</span>
            <span className="c-del" />
          </div>
          {recent.map((r) => (
            <div className="item" key={r.id}>
              <span className="pill" style={{ background: "var(--neg-soft)", color: "var(--neg)" }}>{new Date(r.date).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>
              <div className="grow"><div className="title">{r.exercise}</div></div>
              <span className="figure">{r.weight} kg{r.reps ? ` × ${r.reps}` : ""}</span>
              <button className="del" onClick={() => onDel(r.id)} aria-label="Delete"><Trash2 size={16} /></button>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function Sleep({ rows, readiness, onAdd, onDel }) {
  const [date, setDate] = useState(todayStr());
  const [hours, setHours] = useState("");
  const [quality, setQuality] = useState(3);
  const [note, setNote] = useState("");

  const add = () => {
    if (!hours) return;
    onAdd({ id: uid(), date, hours: parseFloat(hours), quality, note: note.trim() });
    setHours(""); setNote(""); setQuality(3);
  };

  const byDate = {};
  rows.forEach((r) => { byDate[r.date] = r; });
  const week = lastNDates(7);
  const avg7 = (() => {
    const vals = week.map((d) => byDate[d]).filter(Boolean).map((r) => r.hours);
    if (!vals.length) return null;
    return +(vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1);
  })();
  const qColor = (q) => (SLEEP_QUALITY.find((x) => x.v === q) || {}).color || "#A99A88";
  const maxH = Math.max(9, ...week.map((d) => (byDate[d] ? byDate[d].hours : 0)));
  const recent = [...rows].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 14);
  const debt = +week.map((d) => byDate[d]).filter(Boolean).reduce((a, r) => a + Math.max(0, TARGETS.sleepGoal - r.hours), 0).toFixed(1);

  return (
    <div className="card" style={{ "--accent": "#8587A8" }}>
      <h3 className="sectitle">Sleep log</h3>
      <p className="secsub">A quick nightly note. With 24h shifts breaking your rhythm, the pattern here tells you whether your recovery days are doing their job.</p>

      {readiness && (
        <div className="instr" style={{ marginBottom: 12 }}>
          {readiness.caffeine}{readiness.nap ? ` ${readiness.nap}` : ""}
        </div>
      )}

      <div className="metrics" style={{ gridTemplateColumns: "repeat(3, 1fr)" }}>
        <div className="metric"><div className="lab">7-night average</div><div className="val">{avg7 != null ? avg7 : "—"}<span className="unit">h</span></div></div>
        <div className="metric"><div className="lab">Sleep debt (7d)</div><div className="val" style={{ color: debt > 6 ? "var(--neg)" : debt > 3 ? "#9A7430" : "var(--pos)" }}>{debt}<span className="unit">h</span></div></div>
        <div className="metric"><div className="lab">Nights logged</div><div className="val">{rows.length}</div></div>
      </div>

      <div className="sparkwrap">
        <div className="cap">Last 7 nights</div>
        <div className="sleepbars">
          {week.map((d) => {
            const r = byDate[d];
            const h = r ? r.hours : 0;
            const dd = new Date(d + "T00:00:00");
            return (
              <div className="sb" key={d}>
                {r && <span className="hh">{r.hours}</span>}
                <div className="bar" style={{ height: `${(h / maxH) * 100}%`, background: r ? qColor(r.quality) : "#E7DCCB" }} title={r ? `${r.hours}h` : "no log"} />
                <span className="bl">{dd.toLocaleDateString("en-GB", { weekday: "short" }).slice(0, 2)}</span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="subhead">Log a night</div>
      <div className="addrow sleep">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <input type="number" inputMode="decimal" placeholder="hours" value={hours} onChange={(e) => setHours(e.target.value)} />
        <div className="qpick">
          {SLEEP_QUALITY.map((q) => (
            <button key={q.v} className="qbtn" style={quality === q.v ? { background: q.color, color: "#fff", borderColor: q.color } : {}} onClick={() => setQuality(q.v)}>{q.label}</button>
          ))}
        </div>
        <button className="addbtn" onClick={add}><Plus size={15} /> Log</button>
      </div>
      <input placeholder="Optional note (e.g. recovery day, woke at 3am)" value={note} onChange={(e) => setNote(e.target.value)} style={{ marginBottom: 16 }} />

      {rows.length === 0 ? (
        <div className="empty">No nights logged yet.</div>
      ) : (
        <>
          <div className="thead">
            <span className="c-left">Date</span>
            <span className="grow">Hours &amp; quality</span>
            <span className="c-del" />
          </div>
          {recent.map((r) => {
            const q = SLEEP_QUALITY.find((x) => x.v === r.quality);
            return (
              <div className="item" key={r.id}>
                <span className="pill" style={{ background: "var(--violet-soft)", color: "var(--violet)" }}>{new Date(r.date).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>
                <div className="grow">
                  <div className="title">{r.hours}h{q ? ` · ${q.label}` : ""}</div>
                  {r.note && <div className="meta">{r.note}</div>}
                </div>
                <button className="del" onClick={() => onDel(r.id)} aria-label="Delete"><Trash2 size={16} /></button>
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}

function Savings({ currency, rows, onAdd, onUpdate, onDel }) {
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [contrib, setContrib] = useState({});

  const addGoal = () => {
    if (!name.trim() || !target) return;
    onAdd({ id: uid(), name: name.trim(), target: parseFloat(target), saved: 0, note: "" });
    setName(""); setTarget("");
  };
  const addContribution = (id) => {
    const v = parseFloat(contrib[id]);
    if (!v) return;
    onUpdate(rows.map((g) => g.id === id ? { ...g, saved: Math.max(0, (Number(g.saved) || 0) + v) } : g));
    setContrib({ ...contrib, [id]: "" });
  };

  const totalSaved = rows.reduce((a, g) => a + Number(g.saved || 0), 0);
  const totalTarget = rows.reduce((a, g) => a + Number(g.target || 0), 0);

  return (
    <div className="card" style={{ "--accent": "#BD9442" }}>
      <h3 className="sectitle">Savings goals</h3>
      <p className="secsub">Turn the money side into direction. Set a target, add to it as you save, and watch the bar fill.</p>

      {rows.length > 0 && (
        <div className="metrics">
          <div className="metric"><div className="lab">Saved across goals</div><div className="val" style={{ color: "var(--pos)" }}>{fmt(totalSaved, currency)}</div></div>
          <div className="metric"><div className="lab">Total targets</div><div className="val">{fmt(totalTarget, currency)}</div></div>
        </div>
      )}

      {rows.map((g) => {
        const saved = Number(g.saved) || 0, tgt = Number(g.target) || 0;
        const pct = tgt > 0 ? Math.min(100, (saved / tgt) * 100) : 0;
        const done = tgt > 0 && saved >= tgt;
        return (
          <div className="goal" key={g.id}>
            <div className="gtop">
              <div>
                <div className="gname">{g.name}</div>
                {g.note && <div className="gnote">{g.note}</div>}
              </div>
              <div className="gnums">{fmt(saved, currency)} <span>/ {fmt(tgt, currency)}</span></div>
            </div>
            <div className="bigtrack"><div className="bigfill" style={{ width: `${pct}%`, background: done ? "var(--pos)" : "linear-gradient(90deg, #BD9442, #C2934A)" }} /></div>
            <div className="gpct">
              <span>{Math.round(pct)}% there</span>
              <span>{done ? "Goal reached" : `${fmt(tgt - saved, currency)} to go`}</span>
            </div>
            <div className="gadd">
              <input type="number" inputMode="decimal" placeholder="Add amount" value={contrib[g.id] || ""} onChange={(e) => setContrib({ ...contrib, [g.id]: e.target.value })} />
              <button className="addbtn" onClick={() => addContribution(g.id)}><Plus size={15} /> Add</button>
              <button className="del" onClick={() => onDel(g.id)} aria-label="Delete goal" style={{ marginLeft: "auto" }}><Trash2 size={16} /></button>
            </div>
          </div>
        );
      })}

      <div className="subhead">New goal</div>
      <div className="addrow newgoal">
        <input placeholder="Goal name" value={name} onChange={(e) => setName(e.target.value)} />
        <input type="number" inputMode="decimal" placeholder={`Target ${currency === "EUR" ? "€" : ""}`} value={target} onChange={(e) => setTarget(e.target.value)} />
        <button className="addbtn" onClick={addGoal}><Plus size={15} /> Create</button>
      </div>
      {rows.length === 0 && <div className="empty">No goals yet. Create one above.</div>}
    </div>
  );
}

function ProgressPhoto({ id, className, alt, onClick }) {
  const [src, setSrc] = useState(() => photoCache.get(id) || null);
  useEffect(() => {
    let alive = true;
    if (photoCache.has(id)) { setSrc(photoCache.get(id)); return; }
    loadPhotoImage(id).then((d) => { if (alive && d) { photoCache.set(id, d); setSrc(d); } });
    return () => { alive = false; };
  }, [id]);
  if (!src) return <div className={`photoph ${className || ""}`} onClick={onClick} aria-label={alt} />;
  return <img className={className} src={src} alt={alt} onClick={onClick} />;
}

function Body({ rows, goalWeight, setGoal, photos, onAddPhoto, onDelPhoto, onAdd, onDel }) {
  const [date, setDate] = useState(todayStr());
  const [weight, setWeight] = useState("");
  const [chest, setChest] = useState("");
  const [arms, setArms] = useState("");
  const [waist, setWaist] = useState("");
  const [pose, setPose] = useState("front");
  const [busyPhoto, setBusyPhoto] = useState(false);
  const [viewPhoto, setViewPhoto] = useState(null);

  const sorted = [...rows].sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  const latest = sorted[sorted.length - 1];
  const prev = sorted[sorted.length - 2];

  const add = () => {
    if (!weight && !chest && !arms && !waist) return;
    onAdd({
      id: uid(), date,
      weight: weight ? parseFloat(weight) : null,
      chest: chest ? parseFloat(chest) : null,
      arms: arms ? parseFloat(arms) : null,
      waist: waist ? parseFloat(waist) : null,
    });
    setWeight(""); setChest(""); setArms(""); setWaist("");
  };

  const addPhoto = async (file) => {
    if (!file) return;
    setBusyPhoto(true);
    try {
      const { data, mediaType } = await imageToBase64(file, 720);
      onAddPhoto({ id: uid(), date: todayStr(), pose }, `data:${mediaType};base64,${data}`);
    } catch { /* ignore */ } finally { setBusyPhoto(false); }
  };

  const delta = (key) => {
    if (!latest || !prev || latest[key] == null || prev[key] == null) return null;
    return +(latest[key] - prev[key]).toFixed(1);
  };
  const deltaEl = (d, goodUp = true) => {
    if (d == null) return null;
    if (d === 0) return <span className="delta flat">±0</span>;
    const cls = (d > 0) === goodUp ? "up" : "down";
    return <span className={`delta ${cls}`}>{d > 0 ? "+" : ""}{d}</span>;
  };

  const wpts = sorted.filter((r) => r.weight != null).map((r) => r.weight);
  const toGo = latest && latest.weight != null ? +(goalWeight - latest.weight).toFixed(1) : null;

  // Weight-to-goal projection from a linear fit over the trailing check-ins.
  const projection = (() => {
    const dated = sorted.filter((r) => r.weight != null && r.date);
    if (dated.length < 2) return null;
    const win = dated.slice(-8);
    const x0 = new Date(win[0].date + "T00:00:00").getTime();
    const xs = win.map((r) => (new Date(r.date + "T00:00:00").getTime() - x0) / 86400000);
    const ys = win.map((r) => r.weight);
    const n = xs.length;
    const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
    let num = 0, den = 0;
    for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2; }
    const slope = den ? num / den : 0; // kg/day
    const rateWk = +(slope * 7).toFixed(2);
    const cur = ys[ys.length - 1];
    const remaining = +(goalWeight - cur).toFixed(2);
    let eta = null, onTrack = false;
    if (Math.abs(remaining) <= 0.1) { onTrack = true; }
    else if (slope !== 0 && Math.sign(slope) === Math.sign(remaining)) {
      const days = remaining / slope;
      if (days > 0 && days < 3650) { const d = new Date(); d.setDate(d.getDate() + Math.round(days)); eta = d; onTrack = true; }
    }
    return { rateWk, remaining, eta, onTrack };
  })();

  const spark = () => {
    const pts = wpts;
    if (pts.length < 2) return <div style={{ fontSize: 13, color: "var(--ink-soft)", padding: "10px 0" }}>Log a couple more check-ins to see your weight trend.</div>;
    const W = 600, H = 96, pad = 10;
    const goalIn = goalWeight && Math.abs(goalWeight - pts[pts.length - 1]) < (Math.max(...pts) - Math.min(...pts) + 6) * 2;
    const lo = Math.min(...pts, goalIn ? goalWeight : Infinity);
    const hi = Math.max(...pts, goalIn ? goalWeight : -Infinity);
    const min = lo, max = hi, range = (max - min) || 1;
    const yOf = (v) => pad + (H - pad * 2) * (1 - (v - min) / range);
    const step = (W - pad * 2) / (pts.length - 1);
    const coords = pts.map((v, i) => [pad + i * step, yOf(v)]);
    const line = coords.map((c, i) => `${i === 0 ? "M" : "L"}${c[0].toFixed(1)},${c[1].toFixed(1)}`).join(" ");
    const area = `${line} L${coords[coords.length - 1][0].toFixed(1)},${H - pad} L${coords[0][0].toFixed(1)},${H - pad} Z`;
    const gy = goalIn ? yOf(goalWeight) : null;
    return (
      <svg className="spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <defs>
          <linearGradient id="wg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(181,128,138,.30)" />
            <stop offset="100%" stopColor="rgba(181,128,138,0)" />
          </linearGradient>
        </defs>
        {gy != null && <line x1={pad} y1={gy} x2={W - pad} y2={gy} stroke="#6E8E5E" strokeWidth="1.5" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" opacity="0.8" />}
        <path d={area} fill="url(#wg)" />
        <path d={line} fill="none" stroke="#B5808A" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        {coords.map((c, i) => <circle key={i} cx={c[0]} cy={c[1]} r="3.5" fill="#fff" stroke="#B5808A" strokeWidth="2" />)}
      </svg>
    );
  };

  const fmtEta = (d) => d.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  const photosByNew = [...photos].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const firstPhoto = photosByNew[photosByNew.length - 1];
  const lastPhoto = photosByNew[0];

  return (
    <div className="card" style={{ "--accent": "#B5808A" }}>
      <h3 className="sectitle">Body &amp; progress</h3>
      <p className="secsub">Check in weekly. You're chasing lean mass, so the trend you want is weight and chest/arms up while your waist holds steady.</p>

      <div className="metrics">
        <div className="metric">
          <div className="lab">Current weight</div>
          <div className="val">{latest && latest.weight != null ? latest.weight : "—"}<span className="unit">kg</span>{deltaEl(delta("weight"), true)}</div>
        </div>
        <div className="metric">
          <div className="lab">Goal weight</div>
          <div className="val">
            <input className="budget-input" type="number" inputMode="decimal" value={goalWeight} onChange={(e) => setGoal(parseFloat(e.target.value) || 0)} style={{ fontSize: 16 }} /><span className="unit">kg</span>
          </div>
          {toGo != null && <div style={{ fontSize: 12, color: "var(--ink-soft)", marginTop: 6 }}>{toGo > 0 ? `${toGo} kg to go` : (toGo < 0 ? `${Math.abs(toGo)} kg over goal` : "you're at your goal")}</div>}
        </div>
      </div>

      <div className="sparkwrap">
        <div className="cap">Weight trend{goalWeight ? <span className="goalcap"><span className="goaldash" /> goal {goalWeight}kg</span> : null}</div>
        {spark()}
        {projection && (
          <div className="projline">
            {projection.rateWk === 0
              ? <span>Flat over recent check-ins — no clear trend yet.</span>
              : <span><b>{projection.rateWk > 0 ? "+" : ""}{projection.rateWk} kg/week</b> lately
                {projection.onTrack && projection.eta
                  ? <> · on track to hit <b>{goalWeight}kg</b> around <b>{fmtEta(projection.eta)}</b></>
                  : projection.onTrack ? <> · you're at your goal</> : <> · but that's heading away from {goalWeight}kg</>}</span>}
          </div>
        )}
      </div>

      <div className="measures">
        <div className="metric">
          <div className="lab">Chest</div>
          <div className="val">{latest && latest.chest != null ? latest.chest : "—"}<span className="unit">cm</span>{deltaEl(delta("chest"), true)}</div>
        </div>
        <div className="metric">
          <div className="lab">Arms</div>
          <div className="val">{latest && latest.arms != null ? latest.arms : "—"}<span className="unit">cm</span>{deltaEl(delta("arms"), true)}</div>
        </div>
        <div className="metric">
          <div className="lab">Waist</div>
          <div className="val">{latest && latest.waist != null ? latest.waist : "—"}<span className="unit">cm</span>{deltaEl(delta("waist"), false)}</div>
        </div>
      </div>

      <div className="subhead">Progress photos</div>
      <p className="finehint" style={{ marginTop: -2, marginBottom: 10 }}>Same pose, same light, same time of day. The camera shows what the scale can't.</p>
      <div className="photocap">
        <div className="poserow">
          {["front", "side", "back"].map((p) => (
            <button key={p} className={`posechip ${pose === p ? "on" : ""}`} onClick={() => setPose(p)}>{p[0].toUpperCase() + p.slice(1)}</button>
          ))}
        </div>
        <label className={`addbtn photoadd ${busyPhoto ? "busy" : ""}`}>
          {busyPhoto ? <Loader2 size={15} className="spin" /> : <Camera size={15} />}{busyPhoto ? "Saving…" : `Add ${pose} photo`}
          <input type="file" accept="image/*" style={{ display: "none" }} disabled={busyPhoto}
            onChange={(e) => { if (e.target.files && e.target.files[0]) addPhoto(e.target.files[0]); e.target.value = ""; }} />
        </label>
      </div>

      {photos.length >= 2 && firstPhoto && lastPhoto && firstPhoto.id !== lastPhoto.id && (
        <div className="comparewrap">
          <div className="comparecol">
            <ProgressPhoto id={firstPhoto.id} className="cmpimg" alt="first" onClick={() => setViewPhoto(firstPhoto)} />
            <div className="cmpcap">Then · {new Date(firstPhoto.date).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</div>
          </div>
          <div className="cmparrow">→</div>
          <div className="comparecol">
            <ProgressPhoto id={lastPhoto.id} className="cmpimg" alt="now" onClick={() => setViewPhoto(lastPhoto)} />
            <div className="cmpcap">Now · {new Date(lastPhoto.date).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</div>
          </div>
        </div>
      )}

      {photos.length > 0 ? (
        <div className="photogrid">
          {photosByNew.map((p) => (
            <button className="photothumb" key={p.id} onClick={() => setViewPhoto(p)}>
              <ProgressPhoto id={p.id} alt={p.pose} />
              <span className="phmeta">{new Date(p.date).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} · {p.pose}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="empty" style={{ padding: "10px", marginBottom: 4 }}>No photos yet — your first one becomes the "before".</div>
      )}

      {viewPhoto && (
        <div className="photolb" onClick={() => setViewPhoto(null)}>
          <div className="photolbinner" onClick={(e) => e.stopPropagation()}>
            <ProgressPhoto id={viewPhoto.id} alt={viewPhoto.pose} />
            <div className="photolbbar">
              <span>{new Date(viewPhoto.date).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long" })} · {viewPhoto.pose}</span>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="del" onClick={() => { onDelPhoto(viewPhoto.id); setViewPhoto(null); }} aria-label="Delete photo"><Trash2 size={17} /></button>
                <button className="iconbtn" onClick={() => setViewPhoto(null)} aria-label="Close"><X size={17} /></button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="subhead">New check-in</div>
      <div className="addrow body">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <input type="number" inputMode="decimal" placeholder="kg" value={weight} onChange={(e) => setWeight(e.target.value)} />
        <input type="number" inputMode="decimal" placeholder="chest" value={chest} onChange={(e) => setChest(e.target.value)} />
        <input type="number" inputMode="decimal" placeholder="arms" value={arms} onChange={(e) => setArms(e.target.value)} />
        <input type="number" inputMode="decimal" placeholder="waist" value={waist} onChange={(e) => setWaist(e.target.value)} />
        <button className="addbtn" onClick={add}><Plus size={15} /> Log</button>
      </div>

      {sorted.length === 0 ? (
        <div className="empty">No check-ins yet. Log your first above.</div>
      ) : (
        <>
          <div className="thead">
            <span className="c-left">Date</span>
            <span className="grow">Weight &amp; measurements</span>
            <span className="c-del" />
          </div>
          {[...sorted].reverse().map((r) => (
            <div className="item" key={r.id}>
              <span className="pill" style={{ background: "var(--neg-soft)", color: "var(--neg)" }}>{new Date(r.date).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>
              <div className="grow">
                <div className="title">{r.weight != null ? `${r.weight} kg` : "—"}</div>
                <div className="meta">{[r.chest && `chest ${r.chest}`, r.arms && `arms ${r.arms}`, r.waist && `waist ${r.waist}`].filter(Boolean).join(" · ") || "weight only"}</div>
              </div>
              <button className="del" onClick={() => onDel(r.id)} aria-label="Delete"><Trash2 size={16} /></button>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function scoreBand(s) {
  if (s <= 1) return { label: "Clear", color: "var(--pos)" };
  if (s <= 3) return { label: "Mostly clear", color: "var(--pos)" };
  if (s <= 5) return { label: "Mild", color: "var(--amber)" };
  if (s <= 7) return { label: "Moderate", color: "#C8803E" };
  return { label: "Flaring", color: "var(--neg)" };
}

function SkinTrend({ rows }) {
  const n = rows.length;
  if (n < 2) return null;
  const W = 300, H = 96, pad = 10;
  const x = (i) => pad + (i / (n - 1)) * (W - pad * 2);
  const y = (v) => pad + (1 - Math.max(0, Math.min(10, v)) / 10) * (H - pad * 2);
  const d = rows.map((r, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(r.score).toFixed(1)}`).join(" ");
  const improving = rows[n - 1].score <= rows[0].score;
  const col = improving ? "var(--pos)" : "var(--amber)";
  return (
    <svg className="skintrend" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
      <line x1={pad} y1={y(0)} x2={W - pad} y2={y(0)} className="skinaxis" />
      <path d={d} fill="none" stroke={col} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      {rows.map((r, i) => <circle key={r.id} cx={x(i)} cy={y(r.score)} r="3" fill={col} />)}
    </svg>
  );
}

function Skin({ rows, onAdd, onDel }) {
  const fileRef = React.useRef(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [viewPhoto, setViewPhoto] = useState(null);

  const sorted = [...rows].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const latest = sorted[sorted.length - 1];
  const prev = sorted[sorted.length - 2];
  const band = latest ? scoreBand(latest.score) : null;
  const delta = latest && prev ? latest.score - prev.score : null;
  const recent = sorted.slice(-3);
  const phase2 = recent.length >= 2 && recent.every((r) => r.score <= 2);

  const capture = async (file) => {
    if (!file) return;
    setBusy(true); setErr("");
    try {
      const { data, mediaType } = await imageToBase64(file, 720);
      const est = await estimateSkinScore({ data, mediaType });
      onAdd({ id: uid(), date: todayStr(), score: est.score, redness: est.redness, count: est.count, note: est.note }, `data:${mediaType};base64,${data}`);
    } catch {
      setErr("Couldn't analyse that one — check your connection and try again.");
    } finally { setBusy(false); }
  };

  return (
    <div className="stack">
      <input ref={fileRef} type="file" accept="image/*" capture="user" style={{ display: "none" }}
        onChange={(e) => { const f = e.target.files && e.target.files[0]; capture(f); e.target.value = ""; }} />

      <div className="card">
        <div className="cardhead"><div>
          <h3 className="sectitle">Skin</h3>
          <p className="secsub">A face photo, scored for breakout severity. Watch the trend across weeks — not any single day.</p>
        </div></div>

        {latest ? (
          <div className="skinnow">
            <div className="skinscore" style={{ color: band.color }}><span className="skinnum">{latest.score}</span><span className="skinof">/10</span></div>
            <div className="skinmeta">
              <div className="skinband" style={{ color: band.color }}>{band.label}</div>
              <div className="skinsub">{delta == null ? "First check-in logged." : delta < 0 ? `Down ${Math.abs(delta)} since last — clearing.` : delta > 0 ? `Up ${delta} since last — a flare day.` : "Holding steady since last."}</div>
              {latest.note ? <div className="skinnote">“{latest.note}”</div> : null}
            </div>
          </div>
        ) : (
          <p className="secsub" style={{ marginTop: 4 }}>No check-ins yet. Add a clear, well-lit, front-on face photo to set your baseline.</p>
        )}

        <button className="addbtn" disabled={busy} onClick={() => fileRef.current && fileRef.current.click()}>
          <Camera size={16} /><span>{busy ? "Analysing your skin…" : latest ? "Add today's check-in" : "Add your first photo"}</span>
        </button>
        {err ? <div className="skinerr">{err}</div> : null}
        <p className="tinynote">Estimates only — lighting and angle move the number, so trust the trend, not one reading. Photos stay on this device.</p>
      </div>

      {sorted.length >= 2 && (
        <div className="card">
          <div className="cardhead"><div><h4 className="cardtitle">Trend</h4><p className="secsub">Lower is clearer — a downward line is progress.</p></div></div>
          <SkinTrend rows={sorted} />
        </div>
      )}

      {phase2 && (
        <div className="card phasegate">
          <h4 className="cardtitle">Green light for phase 2</h4>
          <p className="secsub">Your recent check-ins are reading clear. If that holds, this is the window to bring in the derma stamp and GHK-Cu you've been holding back — stamping over active acne was the thing to avoid.</p>
        </div>
      )}

      {sorted.length > 0 && (
        <div className="card">
          <div className="cardhead"><div><h4 className="cardtitle">History</h4></div></div>
          <div className="skinlist">
            {[...sorted].reverse().map((r) => {
              const b = scoreBand(r.score);
              return (
                <div className="skinrow" key={r.id}>
                  <button className="skinthumb" onClick={() => setViewPhoto(r)}><ProgressPhoto id={r.id} alt="skin" /></button>
                  <div className="skinrowmeta">
                    <div className="skinrowtop">
                      <span className="skinchip" style={{ color: b.color, borderColor: b.color }}>{r.score}/10 · {b.label}</span>
                      <span className="skindate">{new Date(r.date).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>
                    </div>
                    {r.note ? <div className="skinrownote">{r.note}</div> : null}
                  </div>
                  <button className="del" onClick={() => onDel(r.id)} aria-label="delete"><Trash2 size={15} /></button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {viewPhoto && (
        <div className="photolb" onClick={() => setViewPhoto(null)}>
          <div className="photolbinner" onClick={(e) => e.stopPropagation()}>
            <ProgressPhoto id={viewPhoto.id} alt="skin" />
            <div className="photolbbar">
              <span>{new Date(viewPhoto.date).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long" })} · {viewPhoto.score}/10</span>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="del" onClick={() => { onDel(viewPhoto.id); setViewPhoto(null); }} aria-label="Delete"><Trash2 size={17} /></button>
                <button className="iconbtn" onClick={() => setViewPhoto(null)} aria-label="Close"><X size={17} /></button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Stack({ rows, onSave, onDel, onAddToBuy }) {
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("caps");
  const [count, setCount] = useState("");
  const [perDay, setPerDay] = useState("");
  const [critical, setCritical] = useState(false);
  const [editId, setEditId] = useState(null);
  const [editVal, setEditVal] = useState("");
  const [added, setAdded] = useState({});

  const today = todayStr();
  const dayDiff = (asOf) => { try { const a = new Date(asOf + "T00:00:00"), b = new Date(today + "T00:00:00"); return Math.max(0, Math.round((b - a) / 86400000)); } catch { return 0; } };

  const computed = rows.map((s) => {
    const remaining = Math.max(0, (Number(s.count) || 0) - (Number(s.perDay) || 0) * dayDiff(s.asOf));
    const daysLeft = (Number(s.perDay) || 0) > 0 ? remaining / s.perDay : null;
    const threshold = s.critical ? 14 : 7;
    const status = remaining <= 0 ? "out" : (daysLeft != null && daysLeft <= threshold) ? "low" : "ok";
    const runOut = daysLeft != null ? addDays(today, Math.ceil(daysLeft)) : null;
    return { ...s, remaining, daysLeft, status, runOut };
  }).sort((a, b) => (a.daysLeft == null ? Infinity : a.daysLeft) - (b.daysLeft == null ? Infinity : b.daysLeft));

  const add = () => {
    if (!name.trim() || !count || !perDay) return;
    onSave({ id: uid(), name: name.trim(), unit, count: parseFloat(count), perDay: parseFloat(perDay), asOf: today, critical });
    setName(""); setCount(""); setPerDay(""); setCritical(false);
  };
  const saveRestock = (s) => {
    const v = parseFloat(editVal);
    if (!isNaN(v) && v >= 0) onSave({ ...s, count: v, asOf: today });
    setEditId(null); setEditVal("");
  };
  const lowCount = computed.filter((s) => s.status !== "ok").length;

  return (
    <div className="stack">
      <div className="card">
        <div className="cardhead">
          <div>
            <h3 className="sectitle">Stack</h3>
            <p className="secsub">Track what you take and the app predicts each run-out date — so minoxidil and finasteride never lapse.</p>
          </div>
          {lowCount > 0 ? <span className="stackalert">{lowCount} low</span> : null}
        </div>

        <div className="suppadd">
          <input placeholder="e.g. Minoxidil 5%" value={name} onChange={(e) => setName(e.target.value)} />
          <div className="suppadd2">
            <input type="number" inputMode="decimal" placeholder="amount left" value={count} onChange={(e) => setCount(e.target.value)} />
            <select value={unit} onChange={(e) => setUnit(e.target.value)}>
              <option value="caps">caps</option><option value="tabs">tabs</option><option value="ml">ml</option><option value="g">g</option><option value="drops">drops</option><option value="doses">doses</option>
            </select>
            <input type="number" inputMode="decimal" placeholder="per day" value={perDay} onChange={(e) => setPerDay(e.target.value)} />
          </div>
          <label className="suppcrit"><input type="checkbox" checked={critical} onChange={(e) => setCritical(e.target.checked)} /> <span>Critical — alert me early (don't let this one lapse)</span></label>
          <button className="addbtn" onClick={add}><Plus size={15} /> Add to stack</button>
        </div>
      </div>

      {computed.length > 0 ? (
        <div className="card">
          <div className="supplist">
            {computed.map((s) => {
              const pct = s.daysLeft == null ? 1 : Math.max(0.04, Math.min(1, s.daysLeft / 30));
              const col = s.status === "out" ? "var(--neg)" : s.status === "low" ? "var(--amber)" : "var(--pos)";
              return (
                <div className="supprow" key={s.id}>
                  <div className="supptop">
                    <div className="suppname">{s.name}{s.critical ? <span className="suppcritbadge">critical</span> : null}</div>
                    <div className="suppstat" style={{ color: col }}>{s.status === "out" ? "Out now" : s.daysLeft == null ? "Set a dose" : `${Math.floor(s.daysLeft)}d left`}</div>
                  </div>
                  <div className="suppbar"><span style={{ width: `${pct * 100}%`, background: col }} /></div>
                  <div className="suppmeta">{Math.round(s.remaining)} {s.unit} left · {s.perDay}/day{s.runOut ? ` · out ~${new Date(s.runOut).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""}</div>
                  {editId === s.id ? (
                    <div className="supprestock">
                      <input type="number" inputMode="decimal" autoFocus placeholder={`new ${s.unit} count`} value={editVal} onChange={(e) => setEditVal(e.target.value)} />
                      <button className="minibtn accent" onClick={() => saveRestock(s)}>Save</button>
                      <button className="minibtn ghost" onClick={() => { setEditId(null); setEditVal(""); }}>Cancel</button>
                    </div>
                  ) : (
                    <div className="suppactions">
                      <button className="minibtn" onClick={() => { setEditId(s.id); setEditVal(String(Math.round(s.remaining))); }}>Restock</button>
                      {s.status !== "ok" ? (added[s.id]
                        ? <button className="minibtn ghost" disabled>On buy list ✓</button>
                        : <button className="minibtn accent" onClick={() => { onAddToBuy(s.name); setAdded((m) => ({ ...m, [s.id]: true })); }}>Add to buy list</button>) : null}
                      <button className="minibtn ghost danger" onClick={() => onDel(s.id)}>Remove</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="card"><div className="empty">Nothing tracked yet. Add minoxidil, finasteride, creatine — anything you don't want to run out of.</div></div>
      )}
    </div>
  );
}

const ACTIVITY = [
  { v: 1.2, label: "Mostly sitting", note: "desk / monitoring" },
  { v: 1.375, label: "Lightly active", note: "light steps, some training" },
  { v: 1.45, label: "Shift + training", note: "on-feet spells + 3–5 sessions" },
  { v: 1.55, label: "Moderately active", note: "daily movement + hard training" },
  { v: 1.725, label: "Very active", note: "physical job + heavy training" },
];

function bulkBand(rate) {
  if (rate <= 0.25) return { label: "Conservative — leanest gain", color: "var(--pos)" };
  if (rate <= 0.4) return { label: "Lean-bulk sweet spot", color: "var(--brand)" };
  if (rate <= 0.5) return { label: "Faster — some fat comes with it", color: "var(--amber)" };
  return { label: "Aggressive — expect fat gain", color: "var(--neg)" };
}

function hmToMin(s) { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || "")); if (!m) return 0; return (Number(m[1]) % 24) * 60 + Number(m[2]); }
function minToHM(m) { m = ((m % 1440) + 1440) % 1440; const h = Math.floor(m / 60), mm = m % 60; return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`; }

const CALC_CATS = [
  { id: "body", label: "Body" },
  { id: "money", label: "Money" },
  { id: "mind", label: "Time & mind" },
];

function Calculators({ checkins, goalWeight }) {
  const latestW = useMemo(() => {
    const s = [...checkins].filter((c) => c.weight != null).sort((a, b) => a.date.localeCompare(b.date));
    return s.length ? Number(s[s.length - 1].weight) : null;
  }, [checkins]);

  const [cat, setCat] = useState("body");
  const [loaded, setLoaded] = useState(false);
  const [msLabel, setMsLabel] = useState("");
  const [msDate, setMsDate] = useState("");
  const [f, setF] = useState({
    sex: "male", age: 19, height: 190, weight: latestW || 72, activity: 1.45, goal: goalWeight || 80, rate: 0.35,
    liftWeight: 60, liftReps: 6,
    waist: 80, neck: 38, hip: 95, bfManual: 15,
    income: 1500, saved: 300, expenses: 900, ret: 7, years: 10,
    hourly: 9, purchase: 120, efMonths: 3,
    bedtime: "23:00", caffTime: "14:00", caffMg: 80, wake: "07:00",
    dailyPct: 1, dailyDays: 180,
    birth: "2006-06-01", milestones: [],
  });

  useEffect(() => {
    let alive = true;
    (async () => {
      const o = await loadObject(KEYS.calc);
      if (alive && o && typeof o === "object" && Object.keys(o).length) setF((p) => ({ ...p, ...o }));
      if (alive) setLoaded(true);
    })();
    return () => { alive = false; };
  }, []);
  useEffect(() => { if (!loaded) return; saveList(KEYS.calc, f); }, [loaded, f]);

  const up = (k) => (e) => setF((p) => ({ ...p, [k]: e && e.target ? e.target.value : e }));
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const N = (v) => Number(v) || 0;
  const num = (v) => Math.round(v).toLocaleString("en-US");
  const log10 = (x) => Math.log(x) / Math.LN10;

  // ---- Body ----
  const w = N(f.weight), h = N(f.height), a = N(f.age), hM = h / 100;
  const bmr = f.sex === "male" ? 10 * w + 6.25 * h - 5 * a + 5 : 10 * w + 6.25 * h - 5 * a - 161;
  const tdee = Math.max(0, Math.round(bmr * N(f.activity)));
  const protRec = Math.round(w * 2.0), protLow = Math.round(w * 1.6), protHigh = Math.round(w * 2.2);

  const weeklyGain = +(w * (N(f.rate) / 100)).toFixed(2);
  const remaining = Math.max(0, N(f.goal) - w);
  const weeks = weeklyGain > 0 && remaining > 0 ? Math.ceil(remaining / weeklyGain) : 0;
  const eta = weeks > 0 ? addDays(todayStr(), weeks * 7) : null;
  const dailySurplus = Math.round((weeklyGain * 7700) / 7);
  const bulkIntake = tdee + dailySurplus;
  const band = bulkBand(N(f.rate));
  const atGoal = remaining <= 0;

  const oneRM = N(f.liftWeight) * (1 + N(f.liftReps) / 30);
  const wForReps = (r) => (oneRM > 0 ? oneRM / (1 + r / 30) : 0);
  const roundKg = (x) => Math.round(x / 2.5) * 2.5;

  let bf = null;
  const waist = N(f.waist), neck = N(f.neck), hip = N(f.hip);
  if (f.sex === "male") { if (waist - neck > 0 && h > 0) bf = 495 / (1.0324 - 0.19077 * log10(waist - neck) + 0.15456 * log10(h)) - 450; }
  else { if (waist + hip - neck > 0 && h > 0) bf = 495 / (1.29579 - 0.35004 * log10(waist + hip - neck) + 0.22100 * log10(h)) - 450; }
  if (bf != null) bf = Math.max(3, Math.min(60, bf));
  const leanMass = bf != null ? w * (1 - bf / 100) : null;
  const fatMass = bf != null ? w - leanMass : null;

  const bfFFMI = bf != null ? bf : N(f.bfManual);
  const lean = w * (1 - bfFFMI / 100);
  const ffmi = hM > 0 ? lean / (hM * hM) : 0;
  const normFFMI = ffmi + 6.1 * (1.8 - hM);
  const ceiling = 25;
  const runwayPts = Math.max(0, ceiling - normFFMI);
  const runwayKg = runwayPts * hM * hM;

  // ---- Money ----
  const income = N(f.income), saved = N(f.saved);
  const srate = income > 0 ? (saved / income) * 100 : 0;
  const i = N(f.ret) / 100 / 12, n = N(f.years) * 12;
  const fv = i > 0 ? saved * ((Math.pow(1 + i, n) - 1) / i) : saved * n;
  const contributed = saved * n;
  const growth = Math.max(0, fv - contributed);

  const hourly = N(f.hourly) > 0 ? N(f.hourly) : (income > 0 ? income / 160 : 0);
  const costHours = hourly > 0 ? N(f.purchase) / hourly : 0;
  const costDays = costHours / 8;

  const efTarget = N(f.expenses) * N(f.efMonths);

  // ---- Time & mind ----
  const half = 5.5;
  const bedMin = hmToMin(f.bedtime), caffMin = hmToMin(f.caffTime);
  let gap = (bedMin - caffMin) / 60; if (gap < 0) gap += 24;
  const caffRemain = N(f.caffMg) * Math.pow(0.5, gap / half);
  const cutoff = minToHM(bedMin - 9 * 60);

  const wakeMin = hmToMin(f.wake);
  const bedOpts = [6, 5, 4].map((c) => ({ cycles: c, time: minToHM(wakeMin - (c * 90 + 15)), hrs: c * 1.5 }));

  const up1 = Math.pow(1 + N(f.dailyPct) / 100, N(f.dailyDays));
  const down1 = Math.pow(1 - N(f.dailyPct) / 100, N(f.dailyDays));

  const lifeYears = 90, totalMonths = lifeYears * 12;
  const livedMonths = (() => { try { const b = new Date(f.birth + "T00:00:00"); return Math.max(0, Math.min(totalMonths, Math.floor((Date.now() - b) / (1000 * 60 * 60 * 24 * 30.4375)))); } catch { return 0; } })();
  const livedWeeks = Math.floor(livedMonths * 4.345);
  const lifePct = (livedMonths / totalMonths) * 100;
  const lifeCells = useMemo(() => Array.from({ length: totalMonths }), [totalMonths]);

  const daysUntil = (d) => { try { return Math.ceil((new Date(d + "T00:00:00") - new Date(todayStr() + "T00:00:00")) / 86400000); } catch { return null; } };
  const addMs = () => { if (!msLabel.trim() || !msDate) return; setF((p) => ({ ...p, milestones: [...(p.milestones || []), { id: uid(), label: msLabel.trim(), date: msDate }] })); setMsLabel(""); setMsDate(""); };
  const delMs = (id) => setF((p) => ({ ...p, milestones: (p.milestones || []).filter((m) => m.id !== id) }));
  const ms = [...(f.milestones || [])].map((m) => ({ ...m, d: daysUntil(m.date) })).filter((m) => m.d != null).sort((x, y) => x.d - y.d);

  return (
    <div className="stack">
      <div className="card">
        <div className="cardhead"><div>
          <h3 className="sectitle">Calculators</h3>
          <p className="secsub">Turn your goals into exact numbers. Everything saves as you type and pre-fills from your data.</p>
        </div></div>
        <div className="calccat">
          {CALC_CATS.map((c) => (
            <button key={c.id} className={`calccatbtn ${cat === c.id ? "on" : ""}`} onClick={() => setCat(c.id)}>{c.label}</button>
          ))}
        </div>
      </div>

      {cat === "body" && (<>
        <div className="card">
          <div className="calceyebrow">Your profile</div>
          <div className="calcform">
            <label className="calcfield"><span>You are</span>
              <div className="seg">
                <button className={`segbtn ${f.sex === "male" ? "on sel" : ""}`} onClick={() => set("sex", "male")}>Male</button>
                <button className={`segbtn ${f.sex === "female" ? "on sel" : ""}`} onClick={() => set("sex", "female")}>Female</button>
              </div>
            </label>
            <div className="calcgrid">
              <label className="calcfield"><span>Age</span><input type="number" inputMode="numeric" value={f.age} onChange={up("age")} /></label>
              <label className="calcfield"><span>Height (cm)</span><input type="number" inputMode="numeric" value={f.height} onChange={up("height")} /></label>
              <label className="calcfield"><span>Weight (kg)</span><input type="number" inputMode="decimal" value={f.weight} onChange={up("weight")} /></label>
            </div>
            <label className="calcfield"><span>Daily activity</span>
              <select value={f.activity} onChange={up("activity")}>
                {ACTIVITY.map((x) => <option key={x.v} value={x.v}>{x.label} — {x.note}</option>)}
              </select>
            </label>
          </div>
        </div>

        <div className="card">
          <div className="cardhead"><div><h4 className="cardtitle">Energy — what your body burns</h4><p className="secsub">Mifflin-St Jeor, the most accurate everyday formula.</p></div></div>
          <div className="calcbig"><div className="calcbignum">{num(tdee)}</div><div className="calcbiglab">kcal / day to maintain</div></div>
          <div className="calcrows">
            <div className="calcrow"><span>Resting burn (BMR)</span><b>{num(bmr)} kcal</b></div>
            <div className="calcrow"><span>Protein target</span><b>{protRec} g <span className="calcmuted">({protLow}–{protHigh} g)</span></b></div>
          </div>
        </div>

        <div className="card">
          <div className="cardhead"><div><h4 className="cardtitle">Lean bulk — how fast to grow</h4><p className="secsub">Slower gain stays leaner. Mostly-muscle lives around 0.25–0.4% of bodyweight a week.</p></div></div>
          <div className="calcslider">
            <div className="calcsliderhead"><span>Weekly gain rate</span><b style={{ color: band.color }}>{N(f.rate).toFixed(2)}% / wk</b></div>
            <input type="range" min="0.15" max="0.6" step="0.05" value={f.rate} onChange={up("rate")} />
            <div className="calcband" style={{ color: band.color }}>{band.label}</div>
          </div>
          <div className="calcbig"><div className="calcbignum">{num(bulkIntake)}</div><div className="calcbiglab">kcal / day to grow — {num(tdee)} + {num(dailySurplus)} surplus</div></div>
          <div className="calcrows">
            <div className="calcrow"><span>Target weekly gain</span><b>+{weeklyGain} kg</b></div>
            <div className="calcrow"><span>{w || "–"} kg → {N(f.goal)} kg</span><b>{atGoal ? "you're there" : `${weeks} weeks`}</b></div>
            {eta && !atGoal ? <div className="calcrow"><span>On track to hit {N(f.goal)} kg</span><b>{new Date(eta).toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</b></div> : null}
          </div>
          <label className="calcfield" style={{ marginTop: 12 }}><span>Goal weight (kg)</span><input type="number" inputMode="decimal" value={f.goal} onChange={up("goal")} /></label>
          <p className="tinynote">Your app's logged target is 3,100 kcal / 170 g. If your number sits steadily off that and the scale isn't moving at the rate above, adjust intake — the scale is the truth, not the formula.</p>
        </div>

        <div className="card">
          <div className="cardhead"><div><h4 className="cardtitle">1RM &amp; progressive overload</h4><p className="secsub">From a real set, your estimated max and your working weights.</p></div></div>
          <div className="calcgrid" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <label className="calcfield"><span>Weight lifted (kg)</span><input type="number" inputMode="decimal" value={f.liftWeight} onChange={up("liftWeight")} /></label>
            <label className="calcfield"><span>Reps</span><input type="number" inputMode="numeric" value={f.liftReps} onChange={up("liftReps")} /></label>
          </div>
          <div className="calcbig"><div className="calcbignum">{num(oneRM)}</div><div className="calcbiglab">kg estimated one-rep max</div></div>
          <div className="calcrows">
            <div className="calcrow"><span>Strength (3–5 reps)</span><b>{roundKg(wForReps(5))} kg</b></div>
            <div className="calcrow"><span>Hypertrophy (8 reps)</span><b>{roundKg(wForReps(8))} kg</b></div>
            <div className="calcrow"><span>Volume (12 reps)</span><b>{roundKg(wForReps(12))} kg</b></div>
            <div className="calcrow"><span>Next session</span><b style={{ color: "var(--brand)" }}>+2.5 kg on your top set</b></div>
          </div>
        </div>

        <div className="card">
          <div className="cardhead"><div><h4 className="cardtitle">Body fat &amp; lean mass</h4><p className="secsub">US-Navy circumference method — measure relaxed, at the navel.</p></div></div>
          <div className="calcgrid" style={{ gridTemplateColumns: f.sex === "female" ? "1fr 1fr 1fr" : "1fr 1fr" }}>
            <label className="calcfield"><span>Waist (cm)</span><input type="number" inputMode="decimal" value={f.waist} onChange={up("waist")} /></label>
            <label className="calcfield"><span>Neck (cm)</span><input type="number" inputMode="decimal" value={f.neck} onChange={up("neck")} /></label>
            {f.sex === "female" ? <label className="calcfield"><span>Hip (cm)</span><input type="number" inputMode="decimal" value={f.hip} onChange={up("hip")} /></label> : null}
          </div>
          {bf != null ? (<>
            <div className="calcbig"><div className="calcbignum">{bf.toFixed(1)}%</div><div className="calcbiglab">estimated body fat</div></div>
            <div className="calcrows">
              <div className="calcrow"><span>Lean mass</span><b>{leanMass.toFixed(1)} kg</b></div>
              <div className="calcrow"><span>Fat mass</span><b>{fatMass.toFixed(1)} kg</b></div>
            </div>
          </>) : <p className="tinynote">Enter waist and neck (waist must be larger than neck) to estimate.</p>}
        </div>

        <div className="card">
          <div className="cardhead"><div><h4 className="cardtitle">FFMI — muscle potential</h4><p className="secsub">How much muscle you carry, and the runway to a natural ceiling (~25).</p></div></div>
          {bf == null ? <label className="calcfield" style={{ marginBottom: 10 }}><span>Body fat % (estimate)</span><input type="number" inputMode="decimal" value={f.bfManual} onChange={up("bfManual")} /></label> : null}
          <div className="calcbig"><div className="calcbignum">{normFFMI.toFixed(1)}</div><div className="calcbiglab">normalized FFMI {bf != null ? "(using your body-fat estimate)" : ""}</div></div>
          <div className="calcrows">
            <div className="calcrow"><span>Lean body mass</span><b>{lean.toFixed(1)} kg</b></div>
            <div className="calcrow"><span>Natural ceiling</span><b>~{ceiling}</b></div>
            <div className="calcrow"><span>Runway left</span><b style={{ color: "var(--pos)" }}>{runwayPts.toFixed(1)} pts · ~{runwayKg.toFixed(1)} kg muscle</b></div>
          </div>
          <p className="tinynote">A normalized FFMI near 25 is roughly the drug-free limit. At 19 with years ahead, that runway is yours to take slowly.</p>
        </div>
      </>)}

      {cat === "money" && (<>
        <div className="card">
          <div className="cardhead"><div><h4 className="cardtitle">Savings rate &amp; compound growth</h4><p className="secsub">The truest measure of discipline — and what it becomes over time.</p></div></div>
          <div className="calcgrid" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <label className="calcfield"><span>Monthly income (€)</span><input type="number" inputMode="decimal" value={f.income} onChange={up("income")} /></label>
            <label className="calcfield"><span>Saved / month (€)</span><input type="number" inputMode="decimal" value={f.saved} onChange={up("saved")} /></label>
          </div>
          <div className="calcgrid" style={{ gridTemplateColumns: "1fr 1fr", marginTop: 10 }}>
            <label className="calcfield"><span>Return % / yr</span><input type="number" inputMode="decimal" value={f.ret} onChange={up("ret")} /></label>
            <label className="calcfield"><span>Years</span><input type="number" inputMode="numeric" value={f.years} onChange={up("years")} /></label>
          </div>
          <div className="calcbig"><div className="calcbignum">{srate.toFixed(0)}%</div><div className="calcbiglab">savings rate</div></div>
          <div className="calcrows">
            <div className="calcrow"><span>In {N(f.years)} years you'd have</span><b>€{num(fv)}</b></div>
            <div className="calcrow"><span>You put in</span><b>€{num(contributed)}</b></div>
            <div className="calcrow"><span>Growth on top</span><b style={{ color: "var(--pos)" }}>€{num(growth)}</b></div>
          </div>
        </div>

        <div className="card">
          <div className="cardhead"><div><h4 className="cardtitle">Cost in life-hours</h4><p className="secsub">Reframe any purchase as the time it actually costs you.</p></div></div>
          <div className="calcgrid" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <label className="calcfield"><span>Your hourly (€)</span><input type="number" inputMode="decimal" value={f.hourly} onChange={up("hourly")} /></label>
            <label className="calcfield"><span>Price (€)</span><input type="number" inputMode="decimal" value={f.purchase} onChange={up("purchase")} /></label>
          </div>
          <div className="calcbig"><div className="calcbignum">{costHours.toFixed(1)}</div><div className="calcbiglab">hours of your work</div></div>
          <div className="calcrows">
            <div className="calcrow"><span>That's</span><b>{costDays.toFixed(1)} work days</b></div>
            <div className="calcrow"><span>Hourly used</span><b>€{hourly.toFixed(1)}{N(f.hourly) > 0 ? "" : " (from income)"}</b></div>
          </div>
        </div>

        <div className="card">
          <div className="cardhead"><div><h4 className="cardtitle">Emergency fund</h4><p className="secsub">A clean stability number — worth more with service ahead.</p></div></div>
          <div className="calcgrid" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <label className="calcfield"><span>Monthly expenses (€)</span><input type="number" inputMode="decimal" value={f.expenses} onChange={up("expenses")} /></label>
            <label className="calcfield"><span>Months of cover</span><input type="number" inputMode="numeric" value={f.efMonths} onChange={up("efMonths")} /></label>
          </div>
          <div className="calcbig"><div className="calcbignum">€{num(efTarget)}</div><div className="calcbiglab">target reserve ({N(f.efMonths)} months)</div></div>
        </div>
      </>)}

      {cat === "mind" && (<>
        <div className="card">
          <div className="cardhead"><div><h4 className="cardtitle">Caffeine cutoff</h4><p className="secsub">Caffeine has a ~5.5h half-life — protect your sleep by stopping early enough.</p></div></div>
          <div className="calcgrid" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>
            <label className="calcfield"><span>Target sleep</span><input type="time" value={f.bedtime} onChange={up("bedtime")} /></label>
            <label className="calcfield"><span>Last dose at</span><input type="time" value={f.caffTime} onChange={up("caffTime")} /></label>
            <label className="calcfield"><span>Dose (mg)</span><input type="number" inputMode="numeric" value={f.caffMg} onChange={up("caffMg")} /></label>
          </div>
          <div className="calcbig"><div className="calcbignum">{cutoff}</div><div className="calcbiglab">stop caffeine by this time</div></div>
          <div className="calcrows">
            <div className="calcrow"><span>Still active at bedtime</span><b style={{ color: caffRemain > N(f.caffMg) * 0.25 ? "var(--neg)" : "var(--pos)" }}>{Math.round(caffRemain)} mg of {N(f.caffMg)}</b></div>
          </div>
          <p className="tinynote">Aim for under ~25% of a dose left by sleep. On shift days, anchor the cutoff to when you'll actually sleep, not the clock.</p>
        </div>

        <div className="card">
          <div className="cardhead"><div><h4 className="cardtitle">Ideal bedtime</h4><p className="secsub">Wake at the end of a sleep cycle (90 min) and you wake up sharper.</p></div></div>
          <label className="calcfield" style={{ marginBottom: 10 }}><span>I need to wake at</span><input type="time" value={f.wake} onChange={up("wake")} /></label>
          <div className="bedlist">
            {bedOpts.map((o) => (
              <div className="bedopt" key={o.cycles}>
                <div className="bedtime">{o.time}</div>
                <div className="bedmeta">{o.cycles} cycles · {o.hrs}h sleep</div>
              </div>
            ))}
          </div>
          <p className="tinynote">Assumes ~15 min to fall asleep. 5–6 cycles (7.5–9h) is the target most nights.</p>
        </div>

        <div className="card">
          <div className="cardhead"><div><h4 className="cardtitle">1% — the compounding case</h4><p className="secsub">Small daily edges, multiplied over time.</p></div></div>
          <div className="calcgrid" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <label className="calcfield"><span>Daily edge (%)</span><input type="number" inputMode="decimal" value={f.dailyPct} onChange={up("dailyPct")} /></label>
            <label className="calcfield"><span>Over (days)</span><input type="number" inputMode="numeric" value={f.dailyDays} onChange={up("dailyDays")} /></label>
          </div>
          <div className="calcbig"><div className="calcbignum">{up1.toFixed(1)}×</div><div className="calcbiglab">better over {N(f.dailyDays)} days</div></div>
          <div className="calcrows">
            <div className="calcrow"><span>Same effort, going backwards</span><b style={{ color: "var(--neg)" }}>{down1.toFixed(2)}×</b></div>
          </div>
          <p className="tinynote">{N(f.dailyDays)} days is roughly your 6-month arc. The gap between the two lines is the whole point.</p>
        </div>

        <div className="card">
          <div className="cardhead"><div><h4 className="cardtitle">Life calendar &amp; countdowns</h4><p className="secsub">Each square is a month of a ~90-year life. Perspective is a tool.</p></div></div>
          <label className="calcfield" style={{ marginBottom: 12 }}><span>Born</span><input type="date" value={f.birth} onChange={up("birth")} /></label>
          <div className="lifegrid">
            {lifeCells.map((_, idx) => <span key={idx} className={`lifecell ${idx < livedMonths ? "lived" : ""} ${idx === livedMonths ? "now" : ""}`} />)}
          </div>
          <div className="calcrows" style={{ marginTop: 12 }}>
            <div className="calcrow"><span>Lived</span><b>{num(livedWeeks)} weeks · {lifePct.toFixed(1)}%</b></div>
          </div>
          <div className="calceyebrow" style={{ marginTop: 16 }}>Countdowns</div>
          {ms.length ? (
            <div className="calcrows">
              {ms.map((m) => (
                <div className="calcrow msrow" key={m.id}>
                  <span>{m.label}</span>
                  <span className="msright"><b>{m.d <= 0 ? "today" : `${m.d} days`}</b><button className="del" onClick={() => delMs(m.id)} aria-label="remove"><Trash2 size={14} /></button></span>
                </div>
              ))}
            </div>
          ) : null}
          <div className="msadd">
            <input placeholder="Milestone (e.g. service starts)" value={msLabel} onChange={(e) => setMsLabel(e.target.value)} />
            <input type="date" value={msDate} onChange={(e) => setMsDate(e.target.value)} />
            <button className="minibtn accent" onClick={addMs}>Add</button>
          </div>
        </div>
      </>)}
    </div>
  );
}

function Scale10({ value, onChange, color }) {
  return (
    <div className="scale10">
      {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
        <button key={n} className={`scaledot ${value === n ? "on" : ""} ${value && n <= value ? "fill" : ""}`}
          style={value && n <= value ? { "--sc": color } : undefined}
          onClick={() => onChange(value === n ? null : n)}>{n}</button>
      ))}
    </div>
  );
}

function Ratings({ rows, coachRates, stores, personality, onSave, onDel }) {
  const today = todayStr();
  const todayRow = rows.find((r) => r.date === today) || null;
  const [draft, setDraft] = useState(() => ({
    motivation: todayRow ? todayRow.motivation : null,
    happiness: todayRow ? todayRow.happiness : null,
    day: todayRow ? todayRow.day : null,
    discipline: todayRow ? todayRow.discipline : null,
    note: todayRow ? (todayRow.note || "") : "",
  }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const coach = todayRow && todayRow.coach ? todayRow.coach : null;

  const persist = (next, keepCoach = true) => {
    const entry = { id: todayRow ? todayRow.id : uid(), date: today, ...next, coach: keepCoach ? (todayRow && todayRow.coach) || null : null };
    onSave(entry);
  };
  const setCat = (key, v) => { const next = { ...draft, [key]: v }; setDraft(next); persist(next); };
  const setNote = (v) => { const next = { ...draft, note: v }; setDraft(next); };
  const complete = RATING_CATS.every((c) => draft[c.key]);

  const getCoachRating = async () => {
    setErr(null); setBusy(true);
    try {
      const cr = await rateDayByCoach(stores, { motivation: draft.motivation, happiness: draft.happiness, day: draft.day, discipline: draft.discipline }, personaById(personality).tone);
      onSave({ id: todayRow ? todayRow.id : uid(), date: today, ...draft, coach: cr });
    } catch (e) {
      setErr("Couldn't get the coach's rating just now — try again in a moment.");
    } finally { setBusy(false); }
  };

  const avg = (r) => Math.round(((r.motivation + r.happiness + r.day + r.discipline) / 4) * 10) / 10;
  const history = rows.filter((r) => r.date !== today).slice(0, 14);
  const last7 = rows.slice(0, 7);
  const avg7 = last7.length ? (last7.reduce((a, r) => a + avg(r), 0) / last7.length).toFixed(1) : null;
  const fmtD = (d) => new Date(d + "T00:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

  return (
    <div className="card" style={{ "--accent": "var(--amber)" }}>
      <h3 className="sectitle">Daily ratings</h3>
      <p className="secsub">Score your day across four lenses. It's your honest read — used to track how you actually feel and act over time, not just what you logged.{coachRates ? " The coach adds its own take below." : ""}</p>

      <div className="ratehead">{fmtD(today)} · today</div>
      <div className="ratecats">
        {RATING_CATS.map((c) => (
          <div className="ratecat" key={c.key}>
            <div className="ratelab"><span>{c.label}</span><span className="ratenum" style={{ color: draft[c.key] ? c.color : "var(--ink-soft)" }}>{draft[c.key] || "—"}<span className="rateden">/10</span></span></div>
            <Scale10 value={draft[c.key]} onChange={(v) => setCat(c.key, v)} color={c.color} />
          </div>
        ))}
      </div>
      <input className="ratenote" placeholder="A line about today (optional)…" value={draft.note}
        onChange={(e) => setNote(e.target.value)} onBlur={() => persist(draft)} />

      {coachRates && (
        <div className="coachrate">
          {coach ? (
            <>
              <div className="coachratehead"><Sparkles size={14} /> Coach's read of your day</div>
              <div className="crgrid">
                {RATING_CATS.map((c) => (
                  <div className="crcell" key={c.key}>
                    <div className="crlab">{c.label}</div>
                    <div className="crval"><span style={{ color: c.color }}>{coach[c.key]}</span><span className="crmine">you {draft[c.key] || "—"}</span></div>
                  </div>
                ))}
              </div>
              {coach.note && <div className="crnote">"{coach.note}"</div>}
              <button className="ghostbtn" onClick={getCoachRating} disabled={busy || !complete}>{busy ? "Re-rating…" : "Re-rate today"}</button>
            </>
          ) : (
            <>
              <p className="secsub" style={{ margin: "0 0 10px" }}>Want a second opinion? The coach will rate today from your data and actions.</p>
              <button className="addbtn" onClick={getCoachRating} disabled={busy || !complete}>
                {busy ? <Loader2 size={16} className="spin" /> : <Sparkles size={15} />}{busy ? "Reading your day…" : "Get the coach's rating"}
              </button>
              {!complete && <div className="finehint" style={{ marginTop: 8 }}>Fill in all four scores first.</div>}
            </>
          )}
          {err && <div className="snaperr" style={{ marginTop: 10 }}>{err}</div>}
        </div>
      )}

      {avg7 != null && (
        <div className="rateavg"><span>Last {last7.length}-day average</span><span className="big">{avg7}<span className="rateden">/10</span></span></div>
      )}

      {history.length > 0 && (
        <>
          <div className="subhead">History</div>
          {history.map((r) => (
            <div className="raterow" key={r.id}>
              <span className="ratedate">{fmtD(r.date)}</span>
              <div className="ratechips">
                {RATING_CATS.map((c) => <span className="ratechip" key={c.key} title={c.label} style={{ color: c.color }}>{r[c.key] || "–"}</span>)}
              </div>
              <span className="rateavgnum">{avg(r)}{r.coach ? <Sparkles size={11} style={{ marginLeft: 4, opacity: .6 }} /> : null}</span>
              <button className="del" onClick={() => onDel(r.id)} aria-label="Delete"><Trash2 size={16} /></button>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function Habits({ habits, log, onToggle, onAdd, onDel }) {
  const [name, setName] = useState("");
  const today = todayStr();
  const week = lastNDates(7);
  const doneToday = habits.filter((h) => log[today] && log[today][h.id]).length;

  const add = () => {
    if (!name.trim()) return;
    onAdd({ id: uid(), name: name.trim() });
    setName("");
  };

  return (
    <div className="card" style={{ "--accent": "#7BA39A" }}>
      <h3 className="sectitle">Daily habits</h3>
      <p className="secsub">Your non-negotiables. Tick them off each day — adherence is what makes everything else actually work.</p>
      <div className="habsum"><b>{doneToday}</b> of <b>{habits.length}</b> done today. Each row shows your last 7 days and current streak.</div>

      <div className="addrow hab">
        <input placeholder="Add a habit (e.g. 10k steps, read 20 min)" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="addbtn" onClick={add}><Plus size={15} /> Add</button>
      </div>

      {habits.length === 0 ? (
        <div className="empty">No habits yet. Add one above.</div>
      ) : (
        habits.map((h) => {
          const s = streakOf(h.id, log);
          const todayDone = !!(log[today] && log[today][h.id]);
          return (
            <div className="habrow" key={h.id}>
              <button className={`check ${todayDone ? "on" : ""}`} onClick={() => onToggle(h.id, today)} aria-label={todayDone ? "Undo today" : "Mark done today"}>
                {todayDone && <Check size={14} strokeWidth={3} />}
              </button>
              <div className="habname">{h.name}</div>
              <span className="week">
                {week.map((d) => (
                  <span key={d} className={`wd ${log[d] && log[d][h.id] ? "on" : ""} ${d === today ? "today" : ""}`} title={d} />
                ))}
              </span>
              <span className={`streak ${s === 0 ? "zero" : ""}`}><Flame size={13} />{s}</span>
              <button className="del" onClick={() => onDel(h.id)} aria-label="Delete"><Trash2 size={16} /></button>
            </div>
          );
        })
      )}
    </div>
  );
}

function Food({ currency, rows, month, budget, setBudget, intake = [], daylog = {}, onIntake, onDelIntake, onAdd, onDel }) {
  const [name, setName] = useState("");
  const [cat, setCat] = useState("Groceries");
  const [cost, setCost] = useState("");
  const [ikcal, setIkcal] = useState("");
  const [iprot, setIprot] = useState("");
  // photo-estimation state
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoErr, setPhotoErr] = useState(null);
  const [draft, setDraft] = useState(null); // { preview, food, kcal, protein, confidence, note }
  const photoInputRef = React.useRef(null);
  const [date, setDate] = useState(() => {
    const d = new Date();
    const inMonth = d.getMonth() === month.getMonth() && d.getFullYear() === month.getFullYear();
    return inMonth ? todayStr() : `${monthKey(month)}-15`;
  });

  const planKcal = MEAL_PLAN.reduce((a, m) => a + m.kcal, 0);
  const planProtein = MEAL_PLAN.reduce((a, m) => a + m.protein, 0);
  const today = todayStr();
  const todayRows = intake.filter((r) => r.date === today);
  const todayKcal = todayRows.reduce((a, r) => a + (Number(r.kcal) || 0), 0);
  const todayProt = todayRows.reduce((a, r) => a + (Number(r.protein) || 0), 0);
  const dl = daylog[today] || {};
  const logIntake = () => {
    if (!ikcal && !iprot) return;
    onIntake && onIntake({ id: uid(), date: today, kcal: ikcal ? parseFloat(ikcal) : 0, protein: iprot ? parseFloat(iprot) : 0 });
    setIkcal(""); setIprot("");
  };

  const onPhotoPicked = async (file) => {
    if (!file) return;
    setPhotoErr(null); setDraft(null); setPhotoBusy(true);
    try {
      const { data, mediaType } = await imageToBase64(file);
      const preview = `data:${mediaType};base64,${data}`;
      const est = await estimateMealMacros({ data, mediaType });
      if (!est.kcal && !est.protein) {
        setPhotoErr(est.note || "No food detected in that photo. Try another, or log the numbers manually.");
      } else {
        setDraft({ preview, food: est.food || "Meal", kcal: String(est.kcal), protein: String(est.protein), confidence: est.confidence, note: est.note });
      }
    } catch (e) {
      const msg = String(e.message || "");
      setPhotoErr(
        msg.includes("unsupported-format") ? "That image format isn't supported — try a JPEG or PNG."
        : msg.startsWith("api-") ? "Couldn't reach the estimator just now. You can log the numbers manually below."
        : "Couldn't read that photo. Try again, or log manually below."
      );
    } finally {
      setPhotoBusy(false);
    }
  };
  const saveDraft = () => {
    if (!draft) return;
    onIntake && onIntake({ id: uid(), date: today, kcal: draft.kcal ? parseFloat(draft.kcal) : 0, protein: draft.protein ? parseFloat(draft.protein) : 0, note: draft.food, photo: true });
    setDraft(null);
  };

  const spent = rows.reduce((a, r) => a + Number(r.cost || 0), 0);
  const pct = budget > 0 ? Math.min(100, (spent / budget) * 100) : 0;
  const over = spent > budget;
  const remaining = budget - spent;

  const add = () => {
    if (!name.trim() || !cost) return;
    onAdd({ id: uid(), name: name.trim(), category: cat, cost: parseFloat(cost), date });
    setName(""); setCost("");
  };

  const sorted = [...rows].sort((a, b) => (b.date || "").localeCompare(a.date || ""));

  return (
    <>
      <div className="card" style={{ "--accent": "#C0654A" }}>
        <h3 className="sectitle">Your meal plan</h3>
        <p className="secsub">Built for muscle gain on your frame — roughly {MACRO_TARGET.kcal.toLocaleString()} kcal and {MACRO_TARGET.protein}g+ protein a day, from cheap Estonian staples.</p>

        <div className="macrobar">
          <div className="macro">
            <div className="lab">Logged today</div>
            <div className="val">{todayKcal > 0 || dl.caloriesHit ? (dl.caloriesHit && !todayKcal ? "hit ✓" : todayKcal.toLocaleString()) : "—"}</div>
            <div className="tgt">target ~{MACRO_TARGET.kcal.toLocaleString()} kcal</div>
          </div>
          <div className="macro">
            <div className="lab">Protein today</div>
            <div className="val" style={{ color: "var(--pos)" }}>{todayProt > 0 || dl.proteinHit ? (dl.proteinHit && !todayProt ? "hit ✓" : `${todayProt}g`) : "—"}</div>
            <div className="tgt">target {MACRO_TARGET.protein}g+</div>
          </div>
        </div>
        <div className="snapwrap">
          <button className="snapbtn" onClick={() => photoInputRef.current && photoInputRef.current.click()} disabled={photoBusy}>
            {photoBusy ? <Loader2 size={16} className="spin" /> : <Camera size={16} />}
            {photoBusy ? "Reading your plate…" : "Estimate from a photo"}
          </button>
          <input ref={photoInputRef} type="file" accept="image/*" capture="environment" style={{ display: "none" }}
            onChange={(e) => { const f = e.target.files && e.target.files[0]; e.target.value = ""; onPhotoPicked(f); }} />
          <span className="snaphint">Snap a meal — Jarvis estimates calories &amp; protein. You confirm before it logs.</span>
        </div>
        {photoErr && <div className="snaperr">{photoErr}</div>}

        {draft && (
          <div className="estcard">
            <div className="estrow">
              <img className="estthumb" src={draft.preview} alt="meal" />
              <div className="estbody">
                <div className="esttop">
                  <input className="estname" value={draft.food} onChange={(e) => setDraft({ ...draft, food: e.target.value })} />
                  <span className={`statuschip conf-${draft.confidence}`}>{draft.confidence} confidence</span>
                </div>
                <div className="estfields">
                  <label>Calories<input type="number" inputMode="numeric" value={draft.kcal} onChange={(e) => setDraft({ ...draft, kcal: e.target.value })} /></label>
                  <label>Protein (g)<input type="number" inputMode="numeric" value={draft.protein} onChange={(e) => setDraft({ ...draft, protein: e.target.value })} /></label>
                </div>
                {draft.note && <div className="estnote"><Sparkles size={12} /> {draft.note}</div>}
              </div>
            </div>
            <div className="estactions">
              <button className="ghostbtn estdiscard" onClick={() => setDraft(null)}><X size={14} /> Discard</button>
              <button className="addbtn" onClick={saveDraft}><Check size={15} /> Add to today</button>
            </div>
            <div className="estfine">An estimate, not a food scale — tweak the numbers if you know better, then add.</div>
          </div>
        )}

        <div className="orline"><span>or log the numbers</span></div>
        <div className="addrow newgoal" style={{ marginBottom: 14 }}>
          <input type="number" inputMode="numeric" placeholder="Add kcal eaten" value={ikcal} onChange={(e) => setIkcal(e.target.value)} />
          <input type="number" inputMode="numeric" placeholder="Add protein (g)" value={iprot} onChange={(e) => setIprot(e.target.value)} />
          <button className="addbtn" onClick={logIntake}><Plus size={15} /> Log intake</button>
        </div>

        {todayRows.length > 0 && (
          <div className="todayintake">
            <div className="subhead" style={{ marginTop: 4 }}>Logged today</div>
            {todayRows.map((r) => (
              <div className="intakerow" key={r.id}>
                <span className="ipill">{r.photo ? <Camera size={12} /> : <Plus size={12} />}</span>
                <div className="grow"><div className="title">{r.note || (r.photo ? "Photo estimate" : "Manual entry")}</div></div>
                <span className="figure">{r.kcal ? `${Number(r.kcal).toLocaleString()} kcal` : ""}{r.kcal && r.protein ? " · " : ""}{r.protein ? `${r.protein}g P` : ""}</span>
                {onDelIntake && <button className="del" onClick={() => onDelIntake(r.id)} aria-label="Remove"><Trash2 size={16} /></button>}
              </div>
            ))}
          </div>
        )}

        <div className="macrobar">
          <div className="macro">
            <div className="lab">Calories / day</div>
            <div className="val">≈ {planKcal.toLocaleString()}</div>
            <div className="tgt">target ~{MACRO_TARGET.kcal.toLocaleString()} kcal</div>
          </div>
          <div className="macro">
            <div className="lab">Protein / day</div>
            <div className="val" style={{ color: "var(--pos)" }}>≈ {planProtein}g</div>
            <div className="tgt">target {MACRO_TARGET.protein}g+</div>
          </div>
        </div>

        {MEAL_PLAN.map((m) => (
          <div className="meal" key={m.id}>
            <div className="mtime">
              <div className="mname">{m.name}</div>
              <div className="mwhen">{m.when}</div>
            </div>
            <div className="mbody">
              <div className="mfoods">{m.foods}</div>
              <div className="mmacros">
                <span className="mtag kcal">{m.kcal} kcal</span>
                <span className="mtag prot">{m.protein}g protein</span>
              </div>
            </div>
          </div>
        ))}

        <div className="note" style={{ marginTop: 14 }}>
          <strong>How it fits your week:</strong> batch-cook the chicken, rice and a tray of mince on <strong>Saturday</strong> so meals 2–4 are grab-and-go for your Sun/Tue/Thu shifts — take them in a cooler bag. {PROTEIN_STAPLES}
        </div>
      </div>

      <div className="card" style={{ "--accent": "#C0654A" }}>
        <h3 className="sectitle">Food spending — {monthLabel(month)}</h3>
        <p className="secsub">Track groceries and eating out separately from the rest of your money, so you can see what food really costs you.</p>

        <div className="budgetbar">
          <div className="row">
            <div><span className="spent" style={{ color: over ? "var(--neg)" : "var(--ink)" }}>{fmt(spent, currency)}</span> <span style={{ color: "var(--ink-soft)", fontSize: 12 }}>spent</span></div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--ink-soft)" }}>
              Monthly budget
              <input className="budget-input" type="number" inputMode="decimal" value={budget} onChange={(e) => setBudget(parseFloat(e.target.value) || 0)} />
            </div>
          </div>
          <div className="bigtrack"><div className="bigfill" style={{ width: `${pct}%`, background: over ? "var(--neg)" : "linear-gradient(90deg, #C0654A, #C2934A)" }} /></div>
          <div style={{ fontSize: 12, color: over ? "var(--neg)" : "var(--ink-soft)", marginTop: 7 }}>
            {over ? `${fmt(spent - budget, currency)} over budget` : `${fmt(remaining, currency)} left this month`}
          </div>
        </div>

        <div className="addrow food">
          <input placeholder="e.g. Weekly shop at Rimi" value={name} onChange={(e) => setName(e.target.value)} />
          <select value={cat} onChange={(e) => setCat(e.target.value)}>
            {FOOD_CATS.map((c) => <option key={c}>{c}</option>)}
          </select>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <input type="number" inputMode="decimal" placeholder="0.00" value={cost} onChange={(e) => setCost(e.target.value)} />
          <button className="addbtn" onClick={add}><Plus size={15} /> Add</button>
        </div>

        {rows.length === 0 ? (
          <div className="empty">No food spending logged this month yet.</div>
        ) : (
          <>
            <div className="thead">
              <span className="c-left">Date</span>
              <span className="grow">What &amp; type</span>
              <span className="c-right">Cost</span>
              <span className="c-del" />
            </div>
            {sorted.map((r) => (
              <div className="item" key={r.id}>
                <span className="pill" style={{ background: "var(--amber-soft)", color: "var(--amber)" }}>{new Date(r.date).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>
                <div className="grow">
                  <div className="title">{r.name}</div>
                  <div className="meta">{r.category}</div>
                </div>
                <span className="figure">{fmt(r.cost, currency)}</span>
                <button className="del" onClick={() => onDel(r.id)} aria-label="Delete"><Trash2 size={16} /></button>
              </div>
            ))}
          </>
        )}
      </div>
    </>
  );
}

function TemplateBuilder({ templates, personality, onSaveTemplate, onDelTemplate }) {
  const [desc, setDesc] = useState("");
  const [draft, setDraft] = useState(null);
  const [refine, setRefine] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  const persoTone = personaById(personality).tone;
  const build = async (instruction) => {
    if (!instruction && !desc.trim()) return;
    setErr(null); setBusy(true);
    try {
      const t = await buildDayTemplate(instruction
        ? { draft, instruction, personalityTone: persoTone }
        : { description: desc, personalityTone: persoTone });
      setDraft({ id: draft ? draft.id : uid(), ...t });
    } catch (e) {
      setErr("The bot couldn't build that just now — try rephrasing, or try again in a moment.");
    } finally { setBusy(false); }
  };
  const editBlock = (i, patch) => setDraft((d) => ({ ...d, blocks: d.blocks.map((b, j) => j === i ? { ...b, ...patch } : b) }));
  const delBlock = (i) => setDraft((d) => ({ ...d, blocks: d.blocks.filter((_, j) => j !== i) }));
  const addBlock = () => setDraft((d) => ({ ...d, blocks: [...d.blocks, { time: "12:00", label: "New block", tag: "admin" }] }));
  const saveDraft = () => { if (!draft) return; const sorted = { ...draft, blocks: [...draft.blocks].sort((a, b) => a.time.localeCompare(b.time)) }; onSaveTemplate(sorted); setDraft(null); setDesc(""); setRefine(""); };

  return (
    <>
      <div className="card" style={{ "--accent": "var(--brand)" }}>
        <h3 className="sectitle"><NotebookPen size={17} style={{ marginRight: -2 }} /> Build a day template</h3>
        <p className="secsub">Describe the kind of day you want and the bot turns it into a full time-blocked plan. Save it as a template, then apply it to days in the calendar below — across a whole month if you like.</p>

        {!draft && (
          <>
            <textarea className="pastearea" rows={3} value={desc} onChange={(e) => setDesc(e.target.value)}
              placeholder={"e.g. A productive day off: sleep in a bit, biggest gym session, meal prep for shift days, hair + skin routines, some deep work, early night.\nor: A 24h shift day — packed meals, caffeine cut by 2pm, light mobility, simple skincare."} />
            <button className="addbtn" style={{ width: "100%", marginTop: 10, padding: 11 }} onClick={() => build()} disabled={busy || !desc.trim()}>
              {busy ? <Loader2 size={16} className="spin" /> : <Sparkles size={15} />}{busy ? "Building your plan…" : "Build day plan with the bot"}
            </button>
            {templates.length === 0 && !busy && <div className="finehint" style={{ marginTop: 8 }}>You have no templates yet — describe your first day above to get started.</div>}
          </>
        )}
        {err && <div className="snaperr" style={{ marginTop: 10 }}>{err}</div>}

        {draft && (
          <div className="draftwrap">
            <div className="drafthead">
              <span className="draftemoji">{draft.emoji}</span>
              <input className="draftname" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </div>
            <div className="planlist">
              {draft.blocks.map((b, i) => (
                <div className="planedit" key={i}>
                  <input className="peTime" type="time" value={b.time} onChange={(e) => editBlock(i, { time: e.target.value })} />
                  <input className="peLabel" value={b.label} onChange={(e) => editBlock(i, { label: e.target.value })} />
                  <select className="peTag" value={b.tag} onChange={(e) => editBlock(i, { tag: e.target.value })}>
                    {PLAN_TAG_KEYS.map((k) => <option key={k} value={k}>{PLAN_TAGS[k].label}</option>)}
                  </select>
                  <button className="del" onClick={() => delBlock(i)} aria-label="Remove"><X size={15} /></button>
                </div>
              ))}
              <button className="ghostbtn" onClick={addBlock}><Plus size={14} /> Add a block</button>
            </div>
            <div className="refinebar">
              <input className="chatinput" placeholder="Tweak it — e.g. add a 90-min nap, move gym earlier…" value={refine}
                onChange={(e) => setRefine(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && refine.trim()) { build(refine); setRefine(""); } }} disabled={busy} />
              <button className="addbtn chatsend" onClick={() => { if (refine.trim()) { build(refine); setRefine(""); } }} disabled={busy || !refine.trim()}>{busy ? <Loader2 size={16} className="spin" /> : <ArrowUpRight size={18} />}</button>
            </div>
            <div className="draftactions">
              <button className="ghostbtn" style={{ width: "auto" }} onClick={() => { setDraft(null); setRefine(""); }}>Discard</button>
              <button className="addbtn" onClick={saveDraft}><Check size={15} /> Save template</button>
            </div>
          </div>
        )}
      </div>

      {templates.length > 0 && (
        <div className="card" style={{ "--accent": "var(--teal)" }}>
          <h3 className="sectitle">Your templates</h3>
          <p className="secsub">{templates.length} saved. Apply them to days in the calendar below — one day, or in bulk across the month.</p>
          {templates.map((t) => (
            <div className="tmplrow" key={t.id}>
              <span className="tmplemoji">{t.emoji}</span>
              <div className="grow"><div className="title">{t.name}</div><div className="meta">{t.blocks.length} blocks · {t.blocks[0] ? t.blocks[0].time : ""}–{t.blocks[t.blocks.length - 1] ? t.blocks[t.blocks.length - 1].time : ""}</div></div>
              <button className="del" onClick={() => onDelTemplate(t.id)} aria-label="Delete template"><Trash2 size={16} /></button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function Schedule({ month, setMonth, shifts, setShift, events, onAdd, onDel, templates, dayplans, planDefaults, onApply, onApplyMany, onSetDefault }) {
  const inThisMonth = () => {
    const t = new Date();
    return t.getMonth() === month.getMonth() && t.getFullYear() === month.getFullYear();
  };
  const [view, setView] = useState("day");
  const [bulkTmpl, setBulkTmpl] = useState("");
  const [bulkTarget, setBulkTarget] = useState("weekday");
  const [sel, setSel] = useState(() =>
    inThisMonth() ? todayStr() : dstr(month.getFullYear(), month.getMonth(), 1)
  );
  useEffect(() => {
    if (sel.startsWith(monthKey(month))) return;
    setSel(inThisMonth() ? todayStr() : dstr(month.getFullYear(), month.getMonth(), 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month]);

  const [etitle, setEtitle] = useState("");
  const [etime, setEtime] = useState("");
  const [enotes, setEnotes] = useState("");

  const y = month.getFullYear();
  const m = month.getMonth();
  const daysIn = new Date(y, m + 1, 0).getDate();
  const firstDow = (new Date(y, m, 1).getDay() + 6) % 7; // Monday-first
  const cells = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let d = 1; d <= daysIn; d++) cells.push(d);

  const evByDay = useMemo(() => {
    const map = {};
    events.forEach((e) => { (map[e.date] = map[e.date] || []).push(e); });
    return map;
  }, [events]);

  const selType = shifts[sel] || patternType(sel);
  const routine = ROUTINES[selType] || ROUTINES.off;
  const dayEvents = (evByDay[sel] || []).slice().sort((a, b) => (a.time || "").localeCompare(b.time || ""));
  const selDate = new Date(sel + "T00:00:00");
  const DOW = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
  const WD_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  // Effective plan = explicit day override → shift-type default → none (shift routine)
  const planIdFor = (ds, tp) => dayplans[ds] || planDefaults[tp] || "";
  const explicitId = dayplans[sel] || "";
  const defaultId = planDefaults[selType] || "";
  const effId = explicitId || defaultId;
  const effTpl = templates.find((t) => t.id === effId) || null;
  const effSource = explicitId ? "day" : (defaultId ? "default" : null);
  const isDefaultForType = !!defaultId && effId === defaultId && !explicitId;

  const bulkApply = () => {
    if (!bulkTmpl) return;
    const dates = [];
    const selDow = selDate.getDay();
    const weekMonday = (() => { const d = new Date(sel + "T00:00:00"); const off = (d.getDay() + 6) % 7; d.setDate(d.getDate() - off); return d; })();
    for (let d = 1; d <= daysIn; d++) {
      const ds = dstr(y, m, d);
      const dt = new Date(ds + "T00:00:00");
      const tp = shifts[ds] || patternType(ds);
      let hit = false;
      if (bulkTarget === "month") hit = true;
      else if (bulkTarget === "weekday") hit = dt.getDay() === selDow;
      else if (bulkTarget === "off") hit = tp === "off";
      else if (bulkTarget === "shift") hit = tp === "s24" || tp === "night" || tp === "s12";
      else if (bulkTarget === "week") { const diff = (dt - weekMonday) / 86400000; hit = diff >= 0 && diff < 7; }
      if (hit) dates.push(ds);
    }
    if (dates.length) onApplyMany(dates, bulkTmpl);
  };

  const goToDay = (ds) => {
    setSel(ds);
    const d = new Date(ds + "T00:00:00");
    if (d.getMonth() !== month.getMonth() || d.getFullYear() !== month.getFullYear()) {
      setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
    }
  };
  const stepDay = (n) => {
    const d = new Date(sel + "T00:00:00");
    d.setDate(d.getDate() + n);
    goToDay(dstr(d.getFullYear(), d.getMonth(), d.getDate()));
  };
  const addEvent = () => {
    if (!etitle.trim()) return;
    onAdd({ id: uid(), title: etitle.trim(), date: sel, time: etime, notes: enotes.trim() });
    setEtitle(""); setEtime(""); setEnotes("");
  };

  // Unified day timeline: plan (or routine) blocks + events, merged chronologically.
  const toMin = (t) => { const mm = /^(\d{1,2}):(\d{2})$/.exec(t || ""); return mm ? (+mm[1]) * 60 + (+mm[2]) : null; };
  const isToday = sel === todayStr();
  const nowMin = isToday ? (() => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); })() : null;
  const baseItems = effTpl
    ? effTpl.blocks.map((b) => ({ time: b.time, label: b.label, tag: b.tag, kind: "plan" }))
    : routine.map((b) => ({ time: b.time, label: b.text, tag: b.tag, kind: "routine" }));
  const evItems = dayEvents.map((e) => ({ time: e.time || "", label: e.title, notes: e.notes, kind: "event", id: e.id }));
  const timeline = [...baseItems, ...evItems]
    .map((it) => { const min = toMin(it.time); return { ...it, min, sortKey: min != null ? min : (it.kind === "event" ? -1 : 9999) }; })
    .sort((a, b) => a.sortKey - b.sortKey);
  let curIdx = -1;
  if (isToday) for (let i = 0; i < timeline.length; i++) if (timeline[i].min != null && timeline[i].min <= nowMin) curIdx = i;
  const dotColor = (it) => it.kind === "event" ? "var(--brand-2)" : it.kind === "plan" ? (PLAN_TAGS[it.tag] || PLAN_TAGS.admin).color : (TAGCOLORS[it.tag] || "var(--ink-soft)");

  return (
    <div className="card" style={{ "--accent": "var(--teal)" }}>
      <div className="schedtop">
        <div>
          <h3 className="sectitle">Schedule &amp; routine</h3>
          <p className="secsub" style={{ margin: 0 }}>Built around your 24h shifts on Sun / Tue / Thu. Set a default plan per shift type once and every matching day fills itself in — override any single day anytime.</p>
        </div>
        <div className="vtoggle">
          <button className={`segbtn ${view === "day" ? "on2" : ""}`} onClick={() => setView("day")}>Day</button>
          <button className={`segbtn ${view === "month" ? "on2" : ""}`} onClick={() => setView("month")}>Month</button>
        </div>
      </div>

      {view === "month" && (
        <>
          {templates.length > 0 && (
            <div className="bulkbar">
              <select className="bulksel" value={bulkTmpl} onChange={(e) => setBulkTmpl(e.target.value)}>
                <option value="">Apply a template…</option>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.emoji} {t.name}</option>)}
              </select>
              <span className="bulkto">to</span>
              <select className="bulksel" value={bulkTarget} onChange={(e) => setBulkTarget(e.target.value)}>
                <option value="weekday">every {WD_FULL[selDate.getDay()]}</option>
                <option value="week">this week</option>
                <option value="off">all recovery / off days</option>
                <option value="shift">all shift days</option>
                <option value="month">the whole month</option>
              </select>
              <button className="addbtn" onClick={bulkApply} disabled={!bulkTmpl}>Apply</button>
            </div>
          )}
          <div className="cal head">{DOW.map((d) => <div key={d} className="dow">{d}</div>)}</div>
          <div className="cal">
            {cells.map((d, i) => {
              if (d === null) return <div key={"b" + i} />;
              const ds = dstr(y, m, d);
              const tp = shifts[ds] || patternType(ds);
              const evs = evByDay[ds] || [];
              const plan = templates.find((t) => t.id === planIdFor(ds, tp));
              const viaDefault = !dayplans[ds] && !!plan;
              return (
                <button
                  key={ds}
                  className={`cell ${ds === sel ? "sel" : ""} ${ds === todayStr() ? "today" : ""}`}
                  onClick={() => { goToDay(ds); setView("day"); }}
                >
                  <span className="dnum">{d}{plan && <span className="ctmpl" style={viaDefault ? { opacity: .55 } : undefined} title={`${plan.name}${viaDefault ? " (default)" : ""}`}>{plan.emoji}</span>}</span>
                  <span className="cdot" style={{ background: SHIFT_TYPES[tp].color }} title={SHIFT_TYPES[tp].label} />
                  {evs.length > 0 && <span className="cevdots">{evs.slice(0, 3).map((_, k) => <span key={k} className="cevdot" />)}</span>}
                </button>
              );
            })}
          </div>
          <div className="legend">
            {Object.entries(SHIFT_TYPES).filter(([k]) => k !== "off").map(([k, v]) => (
              <span key={k} className="lg"><span className="cdot" style={{ background: v.color }} />{v.label}</span>
            ))}
          </div>
        </>
      )}

      {view === "day" && (
        <>
          <div className="dayhead">
            <div className="daynav">
              <button className="iconbtn" onClick={() => stepDay(-1)} aria-label="Previous day"><ChevronLeft size={18} /></button>
              <div>
                <div className="ddate disp">{selDate.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}{isToday && <span className="todaypill">Today</span>}</div>
                <span className="badge" style={{ background: SHIFT_TYPES[selType].color }}>
                  {SHIFT_TYPES[selType].label}{SHIFT_TYPES[selType].time ? ` · ${SHIFT_TYPES[selType].time}` : ""}
                </span>
              </div>
              <button className="iconbtn" onClick={() => stepDay(1)} aria-label="Next day"><ChevronRight size={18} /></button>
            </div>
            <button className="todaybtn" onClick={() => goToDay(todayStr())}>Today</button>
          </div>

          <div className="chiplabel">This day is a</div>
          <div className="chips">
            {Object.entries(SHIFT_TYPES).map(([k, v]) => (
              <button
                key={k}
                className={`chip ${selType === k ? "on" : ""}`}
                style={selType === k ? { borderColor: v.color, color: v.color } : {}}
                onClick={() => setShift(sel, k)}
              >
                <span className="cdot" style={{ background: v.color }} />{v.short}
              </button>
            ))}
          </div>

          {templates.length > 0 && (
            <>
              <div className="planctl">
                <div className="planpick">
                  <select value={explicitId} onChange={(e) => onApply(sel, e.target.value || null)}>
                    <option value="">{defaultId ? `Default: ${effTpl ? effTpl.emoji + " " + effTpl.name : "—"}` : "No plan — shift routine"}</option>
                    {templates.map((t) => <option key={t.id} value={t.id}>{t.emoji} {t.name}</option>)}
                  </select>
                </div>
                {effTpl && (
                  <button className={`defbtn ${isDefaultForType ? "on" : ""}`} onClick={() => onSetDefault(selType, isDefaultForType ? null : effTpl.id)}>
                    {isDefaultForType ? `✓ Default for ${SHIFT_TYPES[selType].short} days` : `Use for all ${SHIFT_TYPES[selType].short} days`}
                  </button>
                )}
              </div>
              {effSource && (
                <div className="plansource">
                  <span>{effSource === "day" ? `Custom plan for this day${isDefaultForType ? "" : ""}` : `Auto-applied — your default for ${SHIFT_TYPES[selType].label} days`}</span>
                  {explicitId && <button className="ghostlink" onClick={() => onApply(sel, null)}>clear this day</button>}
                </div>
              )}
            </>
          )}

          <div className="subhead">{effTpl ? `${effTpl.emoji} ${effTpl.name}` : "Day timeline"}</div>
          <div className="addrow sched">
            <input placeholder="Add something to this day…" value={etitle} onChange={(e) => setEtitle(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addEvent(); }} />
            <input type="time" value={etime} onChange={(e) => setEtime(e.target.value)} />
            <input placeholder="Note (optional)" value={enotes} onChange={(e) => setEnotes(e.target.value)} />
            <button className="addbtn" onClick={addEvent}><Plus size={15} /> Add</button>
          </div>

          {timeline.length === 0 ? (
            <div className="empty" style={{ padding: "10px" }}>Nothing planned this day yet.</div>
          ) : (
            <div className="timeline2">
              {timeline.map((it, i) => {
                const state = isToday ? (i < curIdx ? "past" : i === curIdx ? "now" : i === curIdx + 1 ? "next" : "") : "";
                return (
                  <div className={`tlrow ${it.kind} ${state}`} key={i}>
                    <span className="tltime">{it.time && it.time !== "—" ? it.time : (it.kind === "event" ? "all day" : "—")}</span>
                    <span className="tlmark"><span className="tldot" style={{ background: dotColor(it) }} /></span>
                    <span className="tlbody">
                      <span className="tllabel">
                        {it.label}
                        {it.kind === "event" && <span className="tlchip">event</span>}
                        {state === "now" && <span className="tlnow">now</span>}
                        {state === "next" && <span className="tlnext">next up</span>}
                      </span>
                      {it.notes && <span className="tlnote">{it.notes}</span>}
                    </span>
                    {it.kind === "event" && <button className="del" onClick={() => onDel(it.id)} aria-label="Delete"><Trash2 size={15} /></button>}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function Root() {
  return (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}
