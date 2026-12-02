// Online payment for consultations, through Stripe Embedded Checkout.
//
// Used only by the hidden /book-pay/ page until it replaces /book/. The
// existing POST /api/bookings is not involved. Everything here is off unless
// the PAYMENTS_MODE secret is "test" or "live" and the Stripe keys match it.
//
// Flow: the visitor's time is held (the same slots table and unique key as
// /book/), the booking is saved as "awaiting-payment", and a Checkout Session
// is opened at the fee the server sets. Stripe's signed webhook marks it paid.
// An unpaid hold is released when the session expires, or by the 15-minute
// cleanup if that webhook never arrives.
//
// Test mode: bookings carry test: true, hold their times on a separate test
// calendar ("test:" + attorney), so they never block a real client, and only
// signed-in staff can use the page.

import { EXPERTISE } from "../src/content/expertise";
import { currentStaff } from "./auth";
import { body, clientIp, EMAIL_RE, getDoc, HttpError, json, limited, newId, putDocStmt, str, ts, type Doc } from "./lib";
import { notifyBooking, notifyPaidConflict } from "./notify";

type Mode = "off" | "test" | "live";
type Payment = {
  status: "pending" | "paid" | "expired" | "refunded" | "partially-refunded" | "free";
  amount: number; // cents
  currency: string;
  live: boolean;
  sessionId?: string;
  intent?: string;
  paidAt?: { __ts: string };
  amountRefunded?: number;
};

const STRIPE_API = "https://api.stripe.com/v1";
// Pinned, so a change to the account's default API version cannot change these calls.
const STRIPE_VERSION = "2024-06-20";
// Stripe's shortest Checkout Session life is 30 minutes; one more for clock drift.
const HOLD_SECONDS = 31 * 60;
// How long after a hold ends the cleanup waits for Stripe's own "expired" webhook.
const SWEEP_GRACE_MS = 10 * 60_000;
// How long after a hold ends the cleanup keeps retrying Stripe before releasing it anyway.
const STUCK_HOLD_MS = 2 * 3600_000;
const TEST_CAL = "test:";
export const WEBHOOK_PATH = "/api/stripe/webhook";

// The firm's consultation fees in U.S. dollars (decided 1 December 2026).
// Staff can change them in back office → Website details → Consultation fees.
export const DEFAULT_FEES = { fee30: 250, fee60: 310 };

/* ---------- configuration ---------- */

/** The effective mode. Keys that do not match the mode switch payments off. */
export function paymentsMode(env: Env): Mode {
  const m = (env.PAYMENTS_MODE ?? "").trim();
  if (m !== "test" && m !== "live") return "off";
  const sk = env.STRIPE_SECRET_KEY ?? "";
  const pk = env.STRIPE_PUBLISHABLE_KEY ?? "";
  const ok = m === "test" ? /^(sk|rk)_test_/.test(sk) && pk.startsWith("pk_test_") : /^(sk|rk)_live_/.test(sk) && pk.startsWith("pk_live_");
  if (!ok) console.error(`payments: PAYMENTS_MODE is ${m} but the Stripe keys do not match it; payments are off`);
  return ok ? m : "off";
}

type Fees = { fee30: number; fee60: number; freeMatters: string[]; policyTitle: string; policyText: string; placeholderPolicy: boolean };

async function loadFees(env: Env, mode: Mode): Promise<Fees | null> {
  const s = (await getDoc(env.DB, "settings", "payments")) ?? {};
  // Each fee falls back to the firm's default when it is not set in Settings.
  const fee30 = Number(s.fee30) >= 1 ? Number(s.fee30) : DEFAULT_FEES.fee30;
  const fee60 = Number(s.fee60) >= 1 ? Number(s.fee60) : DEFAULT_FEES.fee60;
  const policyText = typeof s.policyText === "string" ? s.policyText.trim() : "";
  // Live payments need a refund policy the client can read before paying.
  if (mode === "live" && !policyText) return null;
  return {
    fee30,
    fee60,
    freeMatters: Array.isArray(s.freeMatters) ? s.freeMatters.filter((x): x is string => typeof x === "string") : [],
    policyTitle: (typeof s.policyTitle === "string" && s.policyTitle.trim()) || "Fees, cancellations and refunds",
    policyText: policyText || "Placeholder: the firm's consultation refund and reschedule policy will appear here.",
    placeholderPolicy: !policyText,
  };
}

const cents = (dollars: number) => Math.round(dollars * 100);

/** A matter the booking page offers: a practice area, or a general assessment. */
const knownMatter = (matter: string) => matter === "general" || EXPERTISE.some((x) => x.slug === matter);

/** Test mode is for staff only, so strangers who find the page cannot fill the back office. */
async function access(env: Env, req: Request): Promise<{ mode: Mode; fees: Fees | null; reason?: string }> {
  const mode = paymentsMode(env);
  if (mode === "off") return { mode, fees: null, reason: "off" };
  if (mode === "test" && !(await currentStaff(env, req))) return { mode, fees: null, reason: "staff-only" };
  const fees = await loadFees(env, mode);
  return fees ? { mode, fees } : { mode, fees: null, reason: "setup" };
}

/* ---------- Stripe ---------- */

async function stripe<T = Doc>(env: Env, method: "GET" | "POST", path: string, params?: Record<string, string | number>, idempotencyKey?: string): Promise<T> {
  const res = await fetch(`${STRIPE_API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      "Stripe-Version": STRIPE_VERSION,
      ...(params ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: params ? new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString() : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(`Stripe ${method} ${path}: ${res.status} ${data.error?.message ?? ""}`);
  return data;
}

async function refund(env: Env, intent: string, reason: string) {
  try {
    await stripe(env, "POST", "/refunds", { payment_intent: intent, "metadata[reason]": reason }, `refund-${intent}`);
    return true;
  } catch (e) {
    console.error("payments: refund failed", intent, e);
    return false;
  }
}

/** Checks Stripe's signature: HMAC-SHA256 of "{t}.{body}" with the endpoint secret, within 5 minutes. */
async function verifySignature(secret: string, header: string | null, payload: string) {
  if (!header) return false;
  const parts = header.split(",").map((p) => p.split("=") as [string, string]);
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!Number.isFinite(t) || !sigs.length || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${payload}`)));
  const hex = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  return sigs.some((s) => {
    if (s.length !== hex.length) return false;
    let diff = 0;
    for (let i = 0; i < s.length; i++) diff |= s.charCodeAt(i) ^ hex.charCodeAt(i);
    return diff === 0;
  });
}

/* ---------- bookings ---------- */

const BLOCK_MS = 30 * 60_000;
const blocksFor = (start: Date, minutes: number) => Array.from({ length: Math.max(1, Math.ceil(minutes / 30)) }, (_, i) => new Date(start.getTime() + i * BLOCK_MS));
const slotId = (calendar: string, start: Date) => `${calendar}_${start.toISOString().replace(/[:.]/g, "-")}`;
const startOf = (b: Doc) => new Date((b.start as { __ts: string }).__ts);

function inBookingWindow(iso: unknown) {
  if (typeof iso !== "string") return null;
  const d = new Date(iso);
  const t = d.getTime();
  return Number.isFinite(t) && t > Date.now() && t < Date.now() + 35 * 86400_000 && t % BLOCK_MS === 0 ? d : null;
}

const slotInserts = (env: Env, calendar: string, day: string, start: Date, minutes: number, bookingId: string) => {
  const now = new Date().toISOString();
  return blocksFor(start, minutes).map((x) =>
    env.DB.prepare("INSERT INTO slots (id, attorney, day, start, booking_id, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(slotId(calendar, x), calendar, day, x.toISOString(), bookingId, now),
  );
};

/** Replaces a booking only while it still has the expected status, so two webhook deliveries cannot both act. */
const swapStmt = (env: Env, id: string, data: Doc, from: string) =>
  env.DB.prepare(
    "UPDATE docs SET data = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE col = 'bookings' AND id = ? AND json_extract(data, '$.status') = ?",
  ).bind(JSON.stringify(data), id, from);

/** Who hears about a paid booking: info@ when live; in test mode only NOTIFY_TEST_TO, or nobody. */
const notifyTarget = (env: Env, b: Doc) => (b.test ? (env.NOTIFY_TEST_TO ? { to: env.NOTIFY_TEST_TO, prefix: "[TEST] " } : null) : { to: undefined, prefix: "" });

async function createPaidBooking(env: Env, req: Request, ctx: ExecutionContext) {
  const { mode, fees, reason } = await access(env, req);
  if (!fees) throw new HttpError(reason === "staff-only" ? 403 : 404, "Online payment is not available.");
  if (await limited(env.DB, `form:pay-booking:${clientIp(req)}`, 10, 3600)) throw new HttpError(429, "Too many submissions from this connection. Please call us instead.");

  const b = await body(req);
  const start = inBookingWindow(b.start);
  // The client chooses 30 or 60 minutes; the fee follows the length, not the matter.
  const expected = b.durationMin === 30 || b.durationMin === 60 ? b.durationMin : null;
  const ok =
    start &&
    expected &&
    typeof b.matter === "string" &&
    knownMatter(b.matter) &&
    str(b.matter, 1, 64) &&
    str(b.matterLabel, 1, 120) &&
    (b.mode === "video" || b.mode === "phone") &&
    str(b.attorney, 1, 64) &&
    /^[a-z0-9-]+$/.test(b.attorney) &&
    str(b.day, 10, 10) &&
    str(b.visitorTz, 1, 64) &&
    str(b.name, 2, 200) &&
    str(b.email, 5, 200) &&
    EMAIL_RE.test(b.email) &&
    str(b.phone, 7, 200) &&
    str(b.country, 1, 200) &&
    str(b.language ?? "", 0, 200) &&
    str(b.otherParties ?? "", 0, 200) &&
    str(b.notes ?? "", 0, 1200) &&
    str(b.source ?? "", 0, 200) &&
    b.consentPolicy === true;
  if (!ok) throw new HttpError(400, "Some details are missing or too long.");

  const test = mode === "test";
  const free = fees.freeMatters.includes(b.matter as string);
  const amount = free ? 0 : cents(expected === 60 ? fees.fee60 : fees.fee30);
  const id = newId();
  const calendar = (test ? TEST_CAL : "") + (b.attorney as string);
  const holdUntil = new Date(Date.now() + HOLD_SECONDS * 1000);
  const payment: Payment = { status: free ? "free" : "pending", amount, currency: "usd", live: !test };
  const booking: Doc = {
    matter: b.matter,
    matterLabel: b.matterLabel,
    mode: b.mode,
    attorney: b.attorney,
    start: ts(start),
    day: b.day,
    durationMin: expected,
    visitorTz: b.visitorTz,
    name: b.name,
    email: (b.email as string).toLowerCase(),
    phone: b.phone,
    country: b.country,
    language: b.language ?? "",
    otherParties: b.otherParties ?? "",
    notes: b.notes ?? "",
    source: b.source ?? "",
    consents: { noRelationship: true, privacy: true, paymentPolicy: true },
    slotId: slotId(calendar, start),
    calendar,
    payment,
    ...(test ? { test: true } : {}),
    ...(free ? {} : { holdUntil: ts(holdUntil) }),
    status: free ? "new" : "awaiting-payment",
    createdAt: ts(),
  };
  try {
    // One transaction: if any block is already taken, nothing is written.
    await env.DB.batch([...slotInserts(env, calendar, b.day as string, start, expected, id), putDocStmt(env.DB, "bookings", id, booking)]);
  } catch (err) {
    if (String(err).includes("UNIQUE")) throw new HttpError(409, "That time was just taken. Please choose another time.");
    throw err;
  }

  if (free) {
    const target = notifyTarget(env, booking);
    if (target) ctx.waitUntil(notifyBooking(env, booking, start, target).catch((e) => console.error("notify booking", e)));
    return json({ ok: true, id, free: true });
  }

  let session: { id: string; client_secret: string };
  try {
    const origin = new URL(req.url).origin;
    session = await stripe(
      env,
      "POST",
      "/checkout/sessions",
      {
        mode: "payment",
        ui_mode: "embedded",
        return_url: `${origin}/book-pay/?session_id={CHECKOUT_SESSION_ID}`,
        "payment_method_types[0]": "card",
        "line_items[0][quantity]": 1,
        "line_items[0][price_data][currency]": "usd",
        "line_items[0][price_data][unit_amount]": amount,
        "line_items[0][price_data][product_data][name]": `${expected}-minute consultation`,
        "line_items[0][price_data][product_data][description]": String(b.matterLabel),
        customer_email: booking.email as string,
        client_reference_id: id,
        "metadata[bookingId]": id,
        "payment_intent_data[metadata][bookingId]": id,
        "payment_intent_data[description]": `Consultation: ${b.matterLabel}`,
        expires_at: Math.floor(holdUntil.getTime() / 1000),
      },
      `session-${id}`,
    );
  } catch (err) {
    // Without a session the hold is useless: give the time back at once.
    console.error("payments: could not open a Checkout Session", err);
    await env.DB.batch([env.DB.prepare("DELETE FROM slots WHERE booking_id = ?").bind(id), env.DB.prepare("DELETE FROM docs WHERE col = 'bookings' AND id = ?").bind(id)]);
    throw new HttpError(502, "Payment could not be started. Please try again, or call us.");
  }
  await swapStmt(env, id, { ...booking, payment: { ...payment, sessionId: session.id } }, "awaiting-payment").run();
  return json({ ok: true, id, sessionId: session.id, clientSecret: session.client_secret });
}

/** Marks a booking paid. Safe to run more than once, from the webhook or the visitor's return. */
async function finalizePaid(env: Env, bookingId: string, session: Doc, ctx: ExecutionContext) {
  const intent = typeof session.payment_intent === "string" ? session.payment_intent : "";
  const booking = await getDoc(env.DB, "bookings", bookingId);
  if (!booking) {
    // Deleted by staff while the client was paying: nothing to attach the payment to.
    if (intent) await refund(env, intent, "booking-deleted");
    console.error(`payments: paid session ${session.id} has no booking ${bookingId}; refunded`);
    return;
  }
  const prev = (booking.payment ?? {}) as Payment;
  if (prev.status === "paid" || prev.status === "refunded" || prev.status === "partially-refunded") return;
  const payment: Payment = { ...prev, status: "paid", amount: Number(session.amount_total ?? prev.amount), sessionId: String(session.id), intent, paidAt: ts() };
  const start = startOf(booking);
  const target = notifyTarget(env, booking);

  if (booking.status === "awaiting-payment") {
    const paid: Doc = { ...booking, payment, status: "new" };
    delete paid.holdUntil;
    const r = await swapStmt(env, bookingId, paid, "awaiting-payment").run();
    if (r.meta.changes === 1 && target) ctx.waitUntil(notifyBooking(env, paid, start, target).catch((e) => console.error("notify booking", e)));
    return;
  }

  if (booking.status === "payment-expired") {
    // The hold was released before payment arrived. Take the time back if it is still free.
    const paid = { ...booking, payment, status: "new" };
    try {
      await env.DB.batch([
        ...slotInserts(env, String(booking.calendar ?? booking.attorney), String(booking.day), start, Number(booking.durationMin), bookingId),
        swapStmt(env, bookingId, paid, "payment-expired"),
      ]);
      if (target) ctx.waitUntil(notifyBooking(env, paid, start, target).catch((e) => console.error("notify booking", e)));
    } catch (err) {
      if (!String(err).includes("UNIQUE")) throw err;
      const refunded = intent ? await refund(env, intent, "slot-taken") : false;
      const conflict = { ...booking, payment: { ...payment, status: refunded ? "refunded" : "paid", amountRefunded: refunded ? payment.amount : 0 }, status: "paid-conflict" };
      await swapStmt(env, bookingId, conflict, "payment-expired").run();
      if (target) ctx.waitUntil(notifyPaidConflict(env, conflict, start, refunded, target).catch((e) => console.error("notify conflict", e)));
    }
    return;
  }

  // Staff changed the status while the client was paying: keep their status, record the payment.
  await swapStmt(env, bookingId, { ...booking, payment }, String(booking.status)).run();
}

/** Releases an unpaid hold. Does nothing once the booking is paid or already released. */
async function expireHold(env: Env, bookingId: string) {
  const booking = await getDoc(env.DB, "bookings", bookingId);
  if (!booking || booking.status !== "awaiting-payment") return;
  const next: Doc = { ...booking, status: "payment-expired", payment: { ...(booking.payment as Payment), status: "expired" } };
  delete next.holdUntil;
  // The slot delete runs only while the booking is still awaiting payment.
  await env.DB.batch([
    env.DB.prepare(
      "DELETE FROM slots WHERE booking_id = ? AND EXISTS (SELECT 1 FROM docs WHERE col = 'bookings' AND id = ? AND json_extract(data, '$.status') = 'awaiting-payment')",
    ).bind(bookingId, bookingId),
    swapStmt(env, bookingId, next, "awaiting-payment"),
  ]);
}

async function bookingBySession(env: Env, sessionId: string) {
  const row = await env.DB.prepare("SELECT id, data FROM docs WHERE col = 'bookings' AND json_extract(data, '$.payment.sessionId') = ?")
    .bind(sessionId)
    .first<{ id: string; data: string }>();
  return row ? { id: row.id, data: JSON.parse(row.data) as Doc } : null;
}

/** Asks Stripe for the session and settles the booking accordingly. */
async function reconcile(env: Env, bookingId: string, sessionId: string, ctx: ExecutionContext, closeIfOpen: boolean) {
  const s = await stripe<Doc>(env, "GET", `/checkout/sessions/${encodeURIComponent(sessionId)}`);
  if (s.payment_status === "paid") return finalizePaid(env, bookingId, s, ctx);
  if (s.status === "expired") return expireHold(env, bookingId);
  if (s.status === "open" && closeIfOpen) {
    await stripe(env, "POST", `/checkout/sessions/${encodeURIComponent(sessionId)}/expire`);
    return expireHold(env, bookingId);
  }
}

/* ---------- webhook ---------- */

async function webhook(env: Env, req: Request, ctx: ExecutionContext) {
  if (!env.STRIPE_WEBHOOK_SECRET) throw new HttpError(404, "Not found.");
  const payload = await req.text();
  if (!(await verifySignature(env.STRIPE_WEBHOOK_SECRET, req.headers.get("Stripe-Signature"), payload))) throw new HttpError(400, "Invalid signature.");
  const event = JSON.parse(payload) as { id: string; type: string; data: { object: Doc } };
  const obj = event.data.object;
  const bookingId = (obj.metadata as Record<string, string> | undefined)?.bookingId;

  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      if (bookingId && obj.payment_status === "paid") await finalizePaid(env, bookingId, obj, ctx);
      break;
    case "checkout.session.expired":
      if (bookingId) await expireHold(env, bookingId);
      break;
    case "charge.refunded": {
      const intent = typeof obj.payment_intent === "string" ? obj.payment_intent : "";
      const row = intent
        ? await env.DB.prepare("SELECT id, data FROM docs WHERE col = 'bookings' AND json_extract(data, '$.payment.intent') = ?").bind(intent).first<{ id: string; data: string }>()
        : null;
      if (row) {
        const b = JSON.parse(row.data) as Doc;
        const payment = { ...(b.payment as Payment), status: obj.refunded ? "refunded" : "partially-refunded", amountRefunded: Number(obj.amount_refunded ?? 0) };
        await swapStmt(env, row.id, { ...b, payment }, String(b.status)).run();
      }
      break;
    }
  }
  console.log(`payments: webhook ${event.type} ${event.id}${bookingId ? ` booking ${bookingId}` : ""}`);
  return json({ received: true });
}

/* ---------- routes ---------- */

export async function payRoutes(env: Env, req: Request, path: string, ctx: ExecutionContext): Promise<Response | null> {
  if (path === WEBHOOK_PATH && req.method === "POST") return webhook(env, req, ctx);
  if (!path.startsWith("/api/pay/")) return null;

  if (path === "/api/pay/config" && req.method === "GET") {
    const { mode, fees, reason } = await access(env, req);
    if (!fees) return json({ available: false, mode, reason });
    return json({
      available: true,
      mode,
      publishableKey: env.STRIPE_PUBLISHABLE_KEY,
      fees: { 30: cents(fees.fee30), 60: cents(fees.fee60) },
      placeholderPolicy: fees.placeholderPolicy,
      freeMatters: fees.freeMatters,
      policy: { title: fees.policyTitle, text: fees.policyText },
    });
  }

  if (path === "/api/pay/slots" && req.method === "GET") {
    const { mode, fees } = await access(env, req);
    if (!fees) throw new HttpError(404, "Not found.");
    const url = new URL(req.url);
    const attorney = url.searchParams.get("attorney") ?? "";
    const day = url.searchParams.get("day") ?? "";
    if (!str(attorney, 1, 64) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new HttpError(400, "Choose a day.");
    // Test mode sees real bookings and test holds; real clients never see test holds.
    const calendars = mode === "test" ? [attorney, TEST_CAL + attorney] : [attorney, attorney];
    const { results } = await env.DB.prepare("SELECT start FROM slots WHERE attorney IN (?, ?) AND day = ?").bind(calendars[0], calendars[1], day).all<{ start: string }>();
    return json({ taken: results.map((r) => r.start) });
  }

  if (path === "/api/pay/bookings" && req.method === "POST") return createPaidBooking(env, req, ctx);

  // The visitor's return from Stripe. The session id is the visitor's proof; only scheduling details come back.
  if (path === "/api/pay/status" && req.method === "GET") {
    const sessionId = new URL(req.url).searchParams.get("session_id") ?? "";
    if (!/^cs_[A-Za-z0-9_]{10,200}$/.test(sessionId)) throw new HttpError(400, "Unknown payment.");
    let found = await bookingBySession(env, sessionId);
    if (!found) throw new HttpError(404, "Unknown payment.");
    // If the webhook has not arrived yet, ask Stripe directly so the client is not left waiting.
    if (found.data.status === "awaiting-payment" && paymentsMode(env) !== "off") {
      await reconcile(env, found.id, sessionId, ctx, false).catch((e) => console.error("payments: status check", e));
      found = (await bookingBySession(env, sessionId)) ?? found;
    }
    const b = found.data;
    const p = (b.payment ?? {}) as Payment;
    return json({
      status: b.status,
      paid: p.status === "paid",
      test: !!b.test,
      start: (b.start as { __ts: string }).__ts,
      day: b.day,
      durationMin: b.durationMin,
      mode: b.mode,
      matterLabel: b.matterLabel,
      amount: p.amount,
    });
  }

  // The visitor left the payment step to change something: release the time at once.
  if (path === "/api/pay/cancel" && req.method === "POST") {
    const b = await body(req);
    if (!str(b.sessionId, 10, 200) || !str(b.bookingId, 10, 40)) throw new HttpError(400, "Unknown payment.");
    const found = await bookingBySession(env, b.sessionId);
    if (!found || found.id !== b.bookingId) throw new HttpError(404, "Unknown payment.");
    if (found.data.status === "awaiting-payment" && paymentsMode(env) !== "off") await reconcile(env, found.id, b.sessionId, ctx, true);
    const after = await getDoc(env.DB, "bookings", found.id);
    return json({ ok: true, status: after?.status });
  }

  return null;
}

/* ---------- maintenance ---------- */

/** Every 15 minutes: settles holds whose time ran out, in case Stripe's webhook never arrived. */
export async function sweepHolds(env: Env, ctx: ExecutionContext) {
  const cutoff = new Date(Date.now() - SWEEP_GRACE_MS).toISOString();
  const { results } = await env.DB.prepare(
    "SELECT id, json_extract(data, '$.payment.sessionId') AS session, json_extract(data, '$.holdUntil.__ts') AS until FROM docs WHERE col = 'bookings' AND json_extract(data, '$.status') = 'awaiting-payment' AND json_extract(data, '$.holdUntil.__ts') < ?",
  )
    .bind(cutoff)
    .all<{ id: string; session: string | null; until: string }>();
  let released = 0;
  for (const r of results) {
    try {
      if (r.session && env.STRIPE_SECRET_KEY) await reconcile(env, r.id, r.session, ctx, true);
      else await expireHold(env, r.id);
      released++;
    } catch (e) {
      // Stripe could not be asked (an outage, or the session belongs to a Stripe
      // account whose key is no longer set). Retry for a while; then release,
      // because an expired session can no longer be paid. If one was paid just
      // before it expired, Stripe keeps retrying its webhook for days, and
      // finalizePaid takes the time back or refunds.
      if (Date.now() - Date.parse(r.until) > STUCK_HOLD_MS) {
        await expireHold(env, r.id);
        released++;
        console.error(`payments: released hold ${r.id} without a Stripe check`, e);
      } else console.error(`payments: could not settle hold ${r.id}; will retry`, e);
    }
  }
  return { checked: results.length, released };
}

/** Owners: deletes every test booking, its held times and any emails sent about it. */
export async function purgeTestBookings(env: Env) {
  const { results } = await env.DB.prepare("SELECT id FROM docs WHERE col = 'bookings' AND json_extract(data, '$.test') = 1").all<{ id: string }>();
  for (const { id } of results)
    await env.DB.batch([
      env.DB.prepare("DELETE FROM slots WHERE booking_id = ?").bind(id),
      env.DB.prepare("DELETE FROM docs WHERE col = 'emails' AND json_extract(data, '$.requestId') = ?").bind(id),
      env.DB.prepare("DELETE FROM docs WHERE col = 'bookings' AND id = ?").bind(id),
    ]);
  return results.length;
}
