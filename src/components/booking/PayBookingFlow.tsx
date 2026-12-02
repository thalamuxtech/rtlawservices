"use client";

// The booking flow with an online payment step, served at the hidden /book-pay/
// page. It starts as a copy of BookingFlow.tsx, so /book/ is not affected while
// payments are tested. The server (worker/payments.ts) sets the fee, holds the
// time while the client pays, and confirms the payment with Stripe.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { track } from "@/lib/analytics";
import { useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, CalendarCheck, CalendarPlus, Check, CreditCard, FlaskConical, Loader2, Lock, Phone, Video, Building2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { TRACK_LABELS } from "@/content/expertise";
import { NO_RELATIONSHIP } from "@/content/site";
import { useContent } from "@/content/LiveContent";
import { attorneyFor, blocksFor, bookableDays, durationFor, fetchUsHolidays, FIRM_TZ, fmtDayLong, fmtTime, icsFile, MATTERS, MODES, slotsFor, type Mode, tzLabel, visitorTz } from "@/lib/booking";
import { cn, focusStep } from "@/lib/utils";

const noopSubscribe = () => () => {};
const STEPS = ["Matter", "Format", "Time", "Details", "Review", "Pay"] as const;
const MODE_ICONS = { video: Video, phone: Phone, office: Building2 };

type PayConfig =
  | { available: false; mode: string; reason?: string }
  | {
      available: true;
      mode: "test" | "live";
      publishableKey: string;
      fees: Record<string, number>;
      placeholderPolicy: boolean;
      freeMatters: string[];
      policy: { title: string; text: string };
    };

type Hold = { bookingId: string; sessionId: string; clientSecret: string };

const money = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

/* ---------- Stripe.js, loaded from Stripe only when the Pay step opens ---------- */

type EmbeddedCheckout = { mount: (el: HTMLElement) => void; destroy: () => void };
type StripeJs = { initEmbeddedCheckout: (o: { fetchClientSecret: () => Promise<string> }) => Promise<EmbeddedCheckout> };
type StripeCtor = (key: string) => StripeJs;

let stripeScript: Promise<StripeCtor> | null = null;
function loadStripe(): Promise<StripeCtor> {
  const w = window as unknown as { Stripe?: StripeCtor };
  if (w.Stripe) return Promise.resolve(w.Stripe);
  stripeScript ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://js.stripe.com/v3/";
    s.async = true;
    s.onload = () => (w.Stripe ? resolve(w.Stripe) : reject(new Error("Stripe.js did not load")));
    s.onerror = () => {
      stripeScript = null;
      reject(new Error("Stripe.js did not load"));
    };
    document.head.appendChild(s);
  });
  return stripeScript;
}

/** Stripe's own card form, inside our page. Card details go straight from the browser to Stripe. */
function StripeCheckout({ publishableKey, clientSecret, onError }: { publishableKey: string; clientSecret: string; onError: (detail: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let checkout: EmbeddedCheckout | null = null;
    loadStripe()
      .then((Stripe) => Stripe(publishableKey.trim()).initEmbeddedCheckout({ fetchClientSecret: () => Promise.resolve(clientSecret) }))
      .then((c) => {
        if (cancelled) return c.destroy();
        checkout = c;
        if (ref.current) {
          c.mount(ref.current);
          setReady(true);
        }
      })
      .catch((e: unknown) => {
        // Kept in the console, and shown in test mode, so a setup problem can be diagnosed.
        console.error("Stripe checkout failed to load", e);
        if (!cancelled) onError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
      checkout?.destroy();
    };
  }, [publishableKey, clientSecret, onError]);
  return (
    <div className="min-h-[420px] rounded-2xl border border-line bg-white p-2">
      {!ready && (
        <p className="flex items-center gap-2 p-4 text-stone">
          <Loader2 aria-hidden className="size-4 animate-spin" /> Loading the secure payment form
        </p>
      )}
      {/* Stripe requires an empty element to mount into; React never renders children here. */}
      <div ref={ref} />
    </div>
  );
}

function TestBanner({ placeholderPolicy }: { placeholderPolicy?: boolean }) {
  return (
    <div role="note" className="mb-8 flex gap-3 rounded-2xl border-2 border-dashed border-brass bg-brass-pale p-4 text-sm text-ink">
      <FlaskConical aria-hidden className="size-5 shrink-0 text-brass-ink" />
      <p>
        <strong>TEST MODE.</strong> No real money moves. Pay with card 4242 4242 4242 4242, any future date and any CVC. Bookings made here are marked TEST in the
        back office and do not block real clients&apos; times.{placeholderPolicy && " The refund policy shown is a placeholder until the firm enters it in Settings."}
      </p>
    </div>
  );
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl rounded-3xl border border-line bg-white p-8 text-center">
      <h2 className="font-serif-display text-3xl text-ink">{title}</h2>
      <div className="mt-4 leading-relaxed text-stone">{children}</div>
    </div>
  );
}

/** Wraps the flow: loads the payment settings, or handles the client's return from Stripe. */
export function PayBookingFlow() {
  const params = useSearchParams();
  const sessionId = params.get("session_id");
  const [config, setConfig] = useState<PayConfig | null>(null);

  useEffect(() => {
    if (sessionId) return;
    fetch("/api/pay/config", { credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<PayConfig>) : Promise.reject(new Error("config"))))
      .then(setConfig)
      .catch(() => setConfig({ available: false, mode: "off", reason: "error" }));
  }, [sessionId]);

  if (sessionId) return <PaymentReturn sessionId={sessionId} />;
  if (!config) return <p className="flex items-center gap-2 text-stone"><Loader2 aria-hidden className="size-4 animate-spin" /> Loading</p>;
  if (!config.available)
    return config.reason === "staff-only" ? (
      <Notice title="Test mode: staff only">
        Online payment is being tested. <a href="/admin/" className="font-bold text-brass-ink underline underline-offset-4">Sign in to the back office</a> in this browser,
        then reload this page.
      </Notice>
    ) : (
      <Notice title="Online payment is not available yet">
        Please use our <a href="/book/" className="font-bold text-brass-ink underline underline-offset-4">booking page</a> to request a consultation.
      </Notice>
    );
  return <PayFlow config={config} />;
}

type StatusReply = { status: string; paid: boolean; test: boolean; start: string; day: string; durationMin: number; mode: string; matterLabel: string; amount: number };

/** Stripe sends the client back here with ?session_id=… The server confirms the payment before we say so. */
function PaymentReturn({ sessionId }: { sessionId: string }) {
  const { SITE } = useContent();
  const [reply, setReply] = useState<StatusReply | null>(null);
  const [failed, setFailed] = useState(false);
  const tz = useSyncExternalStore(noopSubscribe, visitorTz, () => FIRM_TZ);

  useEffect(() => {
    let live = true;
    let tries = 0;
    const check = async () => {
      try {
        const r = await fetch(`/api/pay/status?session_id=${encodeURIComponent(sessionId)}`);
        if (!r.ok) throw new Error(String(r.status));
        const data = (await r.json()) as StatusReply;
        if (!live) return;
        setReply(data);
        // The webhook can take a few seconds; keep asking briefly while the payment settles.
        if (data.status === "awaiting-payment" && ++tries < 8) setTimeout(check, 1500);
        else if (data.paid && !data.test) track("generate_lead", { form: "consultation_paid", value: data.amount / 100, currency: "USD" });
      } catch {
        if (live) setFailed(true);
      }
    };
    check();
    return () => {
      live = false;
    };
  }, [sessionId]);

  if (failed)
    return (
      <Notice title="We could not find this payment">
        If you paid, you will receive a receipt from Stripe and we will contact you. Questions: <a href={SITE.phoneHref} className="font-bold text-brass-ink">{SITE.phone}</a>.
      </Notice>
    );
  if (!reply || reply.status === "awaiting-payment")
    return (
      <Notice title="Confirming your payment">
        <span className="inline-flex items-center gap-2"><Loader2 aria-hidden className="size-4 animate-spin" /> This takes a few seconds.</span>
        {reply && <p className="mt-4">Still waiting? You will receive a receipt by email once the payment completes. Questions: {SITE.phone}.</p>}
      </Notice>
    );
  if (!reply.paid && reply.status !== "new")
    return (
      <Notice title={reply.status === "paid-conflict" ? "That time is no longer available" : "Your payment was not completed"}>
        {reply.status === "paid-conflict"
          ? "Your time was taken while the payment was processing, so your payment has been refunded. We will contact you to arrange another time."
          : "No payment was taken and the time has been released."}{" "}
        <a href="/book-pay/" className="font-bold text-brass-ink underline underline-offset-4">Choose a time again</a> or call {SITE.phone}.
      </Notice>
    );

  const start = new Date(reply.start);
  const ics = icsFile({
    start,
    minutes: reply.durationMin,
    title: `Consultation with ${SITE.name}`,
    description: `${reply.matterLabel} consultation (${reply.mode}). Questions: ${SITE.phone}`,
  });
  return (
    <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="mx-auto max-w-2xl text-center">
      {reply.test && <TestBanner />}
      <motion.span
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        transition={{ type: "spring", stiffness: 260, damping: 18, delay: 0.1 }}
        className="mx-auto grid size-20 place-items-center rounded-full bg-brass text-ink"
      >
        <Check aria-hidden className="size-9" />
      </motion.span>
      <h2 className="font-serif-display mt-8 text-4xl text-ink sm:text-5xl">You&apos;re booked</h2>
      <p className="mt-5 text-lg leading-relaxed text-stone">
        {fmtDayLong(reply.day)} at {fmtTime(start, tz)} ({tzLabel(tz, start)}), {MODES.find((m) => m.id === reply.mode)?.label.toLowerCase()} consultation,{" "}
        {reply.durationMin} minutes.{reply.paid ? ` Payment of ${money(reply.amount)} received; a receipt is on its way by email.` : ""} Our intake team confirms the details
        by email within one business day, after a conflict check.
      </p>
      <div className="mt-10 flex flex-wrap justify-center gap-3">
        <a
          href={`data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`}
          download="rt-law-consultation.ics"
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-ink/25 px-6 font-bold text-ink transition-colors hover:bg-ink hover:text-paper"
        >
          <CalendarPlus aria-hidden className="size-4" /> Add to calendar
        </a>
        <a href="/start-here/" className="inline-flex min-h-11 items-center gap-2 rounded-full bg-brass px-6 font-bold text-ink hover:bg-brass-light">
          Read the Start Here guide
        </a>
      </div>
    </motion.div>
  );
}

// Matters are listed in the same groups as the Expertise menu, so a long list stays easy to scan on a phone.
const MATTER_GROUPS = [
  { track: "individuals", label: TRACK_LABELS.individuals },
  { track: "professionals", label: TRACK_LABELS.professionals },
  { track: "relief", label: TRACK_LABELS.relief },
  { track: "other", label: "Wills, trusts and general questions" },
] as const;

type Details = {
  name: string; email: string; phone: string; country: string; language: string; otherParties: string; notes: string; source: string;
  consentNoRelationship: boolean; consentPrivacy: boolean; website: string;
};

const EMPTY: Details = {
  name: "", email: "", phone: "", country: "United States", language: "English", otherParties: "", notes: "", source: "",
  consentNoRelationship: false, consentPrivacy: false, website: "",
};

function PayFlow({ config }: { config: Extract<PayConfig, { available: true }> }) {
  const { ATTORNEYS, SITE, getExpertise } = useContent();
  // Practice area titles can be edited in the back office.
  const matters = MATTERS.map((m) => ({ ...m, label: getExpertise(m.id)?.title ?? m.label }));
  const params = useSearchParams();
  const initialMatter = params.get("matter");
  const preferredAttorney = params.get("attorney");
  const [step, setStep] = useState(initialMatter && matters.some((m) => m.id === initialMatter) ? 1 : 0);
  const [matter, setMatter] = useState<string>(initialMatter && matters.some((m) => m.id === initialMatter) ? initialMatter : "");
  const [mode, setMode] = useState<Mode | "">("");
  // The client chooses the length; the fee follows it, whatever the matter.
  const [length, setLength] = useState<30 | 60 | null>(null);
  const [day, setDay] = useState("");
  const [slot, setSlot] = useState<Date | null>(null);
  const [details, setDetails] = useState<Details>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<keyof Details, string>>>({});
  const [holidays, setHolidays] = useState<Set<string>>(new Set());
  const [taken, setTaken] = useState<Set<number>>(new Set());
  const [loadedKey, setLoadedKey] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [done, setDone] = useState(false);
  const [consentPolicy, setConsentPolicy] = useState(false);
  const [policyError, setPolicyError] = useState("");
  const [hold, setHold] = useState<Hold | null>(null);
  const [payError, setPayError] = useState("");
  const tz = useSyncExternalStore(noopSubscribe, visitorTz, () => FIRM_TZ);

  const attorney = attorneyFor(matter || "general", preferredAttorney, ATTORNEYS);
  const attorneyName = ATTORNEYS.find((a) => a.slug === attorney)?.name;
  const suggested = durationFor(matter);
  const duration = length ?? suggested;
  const matterInfo = matters.find((m) => m.id === matter);
  // Shown for information; the server sets the amount actually charged.
  const free = !!matter && config.freeMatters.includes(matter);
  const feeFor = (minutes: number) => (free ? 0 : (config.fees[String(minutes)] ?? 0));
  const fee = feeFor(duration);
  const feeLabel = free ? "No fee" : money(fee);
  const chooseLength = (m: 30 | 60) => {
    if (m === length) return;
    setLength(m);
    // A longer meeting may not fit the time already picked.
    setSlot(null);
  };

  useEffect(() => {
    const y = new Date().getFullYear();
    fetchUsHolidays([y, y + 1]).then(setHolidays);
  }, []);

  const days = useMemo(() => bookableDays(holidays), [holidays]);

  const slotKey = `${attorney}|${day}`;
  const loadingSlots = !!day && loadedKey !== slotKey;

  useEffect(() => {
    if (!day) return;
    let live = true;
    // Never leave the calendar waiting: after 6 seconds show every time. The
    // database still refuses a second booking of the same time.
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 6000));
    // In test mode this also returns test holds; real clients' bookings are always included.
    const lookup = fetch(`/api/pay/slots?attorney=${encodeURIComponent(attorney)}&day=${day}`).then((r) => (r.ok ? (r.json() as Promise<{ taken: string[] }>) : Promise.reject(new Error("slots"))));
    Promise.race([lookup, timeout])
      .then(({ taken }) => {
        if (live) setTaken(new Set(taken.map((t) => Date.parse(t))));
      })
      .catch(() => {
        if (live) setTaken(new Set());
      })
      .finally(() => {
        if (live) setLoadedKey(`${attorney}|${day}`);
      });
    return () => {
      live = false;
    };
  }, [day, attorney]);

  const times = day ? slotsFor(day, duration) : [];

  const validate = () => {
    const e: Partial<Record<keyof Details, string>> = {};
    if (details.name.trim().length < 2) e.name = "Enter your full name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(details.email.trim())) e.email = "Enter a valid email address.";
    if (details.phone.replace(/\D/g, "").length < 7) e.phone = "Enter a phone number, including the country code if outside the U.S.";
    if (!details.country.trim()) e.country = "Enter your country of residence.";
    if (!details.consentNoRelationship) e.consentNoRelationship = "Please confirm you have read this notice.";
    if (!details.consentPrivacy) e.consentPrivacy = "Please agree to the privacy policy.";
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const canNext = [!!matter, !!mode && !!length, !!slot, true, true, false][step];

  const next = () => {
    if (step === 3 && !validate()) return;
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
    window.scrollTo({ top: 0, behavior: "smooth" });
    focusStep();
  };
  const back = () => {
    setStep((s) => Math.max(s - 1, 0));
    focusStep();
  };

  /** Leaves the Pay step: the server closes the Stripe session and frees the time at once. */
  const cancelPayment = async () => {
    if (!hold) return setStep(4);
    setSubmitting(true);
    try {
      await fetch("/api/pay/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingId: hold.bookingId, sessionId: hold.sessionId }),
      });
    } catch {
      // The hold ends by itself within about 30 minutes.
    } finally {
      setHold(null);
      setPayError("");
      setSubmitting(false);
      setStep(4);
      focusStep();
    }
  };

  const submit = async () => {
    if (!slot || !mode) return;
    if (!consentPolicy) {
      setPolicyError("Please confirm you have read the fee and refund terms.");
      return;
    }
    setPolicyError("");
    if (details.website) {
      setDone(true); // honeypot: silently accept bots
      return;
    }
    setSubmitting(true);
    setSubmitError("");
    try {
      // The server holds every 30-minute block the consultation covers in one
      // step, refuses the request if any of them was taken meanwhile, and opens
      // a Stripe payment at the fee it sets.
      const res = await fetch("/api/pay/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
        consentPolicy: true,
        matter,
        matterLabel: matterInfo?.label ?? matter,
        mode,
        attorney,
        start: slot.toISOString(),
        day,
        durationMin: duration,
        visitorTz: tz,
        name: details.name.trim(),
        email: details.email.trim().toLowerCase(),
        phone: details.phone.trim(),
        country: details.country.trim(),
        language: details.language.trim(),
        otherParties: details.otherParties.trim(),
        notes: details.notes.trim(),
        source: details.source.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; free?: boolean; id?: string; sessionId?: string; clientSecret?: string };
      if (res.status === 409) {
        setSubmitError("That time was just taken. Please choose another time, or call us.");
        setTaken((t) => new Set(t).add(slot.getTime()));
        setSlot(null);
        setStep(2);
        return;
      }
      if (!res.ok) throw new Error(data.error || "The request failed.");
      if (data.free) {
        if (config.mode === "live") track("generate_lead", { form: "consultation", matter });
        setDone(true);
      } else if (data.id && data.sessionId && data.clientSecret) {
        setHold({ bookingId: data.id, sessionId: data.sessionId, clientSecret: data.clientSecret });
        setStep(5);
        focusStep();
      } else throw new Error("The request failed.");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setSubmitError(`${(e as Error).message || "The connection failed."} Please try again, or call us.`);
    } finally {
      setSubmitting(false);
    }
  };

  if (done && slot) {
    const ics = icsFile({
      start: slot,
      minutes: duration,
      title: `Consultation with ${SITE.name}`,
      description: `${matterInfo?.label ?? ""} consultation (${mode}). Questions: ${SITE.phone}`,
    });
    return (
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="mx-auto max-w-2xl text-center">
        <motion.span
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ type: "spring", stiffness: 260, damping: 18, delay: 0.1 }}
          className="mx-auto grid size-20 place-items-center rounded-full bg-brass text-ink"
        >
          <Check aria-hidden className="size-9" />
        </motion.span>
        <h2 className="font-serif-display mt-8 text-4xl text-ink sm:text-5xl">Your request is in</h2>
        <p className="mt-5 text-lg leading-relaxed text-stone">
          {fmtDayLong(day)} at {fmtTime(slot, tz)} ({tzLabel(tz, slot)}), {MODES.find((m) => m.id === mode)?.label.toLowerCase()} consultation,{" "}
          {duration} minutes. Our intake team reviews every request and confirms by email within one business day, after a conflict check.
        </p>
        <div className="mt-10 flex flex-wrap justify-center gap-3">
          <a
            href={`data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`}
            download="rt-law-consultation.ics"
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-ink/25 px-6 font-bold text-ink transition-colors hover:bg-ink hover:text-paper"
          >
            <CalendarPlus aria-hidden className="size-4" /> Add to calendar
          </a>
          <a href="/start-here/" className="inline-flex min-h-11 items-center gap-2 rounded-full bg-brass px-6 font-bold text-ink hover:bg-brass-light">
            Read the Start Here guide
          </a>
        </div>
      </motion.div>
    );
  }

  return (
    <div className="grid gap-10 lg:grid-cols-[1fr_340px]">
      <div className="min-w-0">
        {config.mode === "test" && <TestBanner placeholderPolicy={config.placeholderPolicy} />}
        <ol className="flex flex-wrap gap-x-6 gap-y-3" aria-label="Booking steps">
          {STEPS.map((s, i) => (
            <li key={s} className="flex items-center gap-2 text-sm" aria-current={i === step ? "step" : undefined}>
              <span
                className={cn(
                  "grid size-7 place-items-center rounded-full border text-xs font-bold transition-colors duration-300",
                  i < step ? "border-brass bg-brass text-ink" : i === step ? "border-ink bg-ink text-paper" : "border-line text-stone",
                )}
              >
                {i < step ? <Check aria-hidden className="size-3.5" /> : i + 1}
              </span>
              <span className={cn("font-bold", i === step ? "text-ink" : "text-stone")}>{s}</span>
            </li>
          ))}
        </ol>

        <div className="mt-10 min-h-[420px]" data-step-root>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={step}
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -24 }}
              transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
            >
              {step === 0 && (
                <fieldset>
                  <legend className="font-serif-display text-3xl text-ink sm:text-4xl">What would you like to discuss?</legend>
                  {MATTER_GROUPS.map((g) => {
                    const list = matters.filter((m) => m.track === g.track);
                    if (!list.length) return null;
                    return (
                      <div key={g.track} className="mt-8">
                        <p className="eyebrow mb-3 text-brass-ink">{g.label}</p>
                        <div className="grid gap-2.5 sm:grid-cols-2 sm:gap-3">
                          {list.map((m) => (
                            <label
                              key={m.id}
                              className={cn(
                                "flex min-h-14 items-center justify-between gap-4 rounded-2xl border bg-white p-3.5 transition-colors duration-300 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ink sm:min-h-16 sm:p-4",
                                matter === m.id ? "border-ink shadow-[inset_0_0_0_1px_var(--color-ink)]" : "border-line hover:border-ink/40",
                              )}
                            >
                              <input type="radio" name="matter" value={m.id} checked={matter === m.id} onChange={() => setMatter(m.id)} className="sr-only" />
                              <span>
                                <span className="block font-bold text-ink">{m.label}</span>
                                <span className="block text-xs font-bold text-stone">{m.codes}</span>
                              </span>
                              <span className={cn("grid size-6 shrink-0 place-items-center rounded-full border", matter === m.id ? "border-ink bg-ink text-paper" : "border-line")}>
                                {matter === m.id && <Check aria-hidden className="size-3.5" />}
                              </span>
                            </label>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </fieldset>
              )}

              {step === 1 && (
                <fieldset>
                  <legend className="font-serif-display text-3xl text-ink sm:text-4xl">How would you like to meet?</legend>
                  <div className="mt-8 grid gap-3 sm:grid-cols-2">
                    {MODES.map((m) => {
                      const Icon = MODE_ICONS[m.id];
                      return (
                        <label
                          key={m.id}
                          className={cn(
                            "flex flex-col gap-4 rounded-2xl border bg-white p-6 transition-colors duration-300 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ink",
                            mode === m.id ? "border-ink shadow-[inset_0_0_0_1px_var(--color-ink)]" : "border-line hover:border-ink/40",
                          )}
                        >
                          <input type="radio" name="mode" value={m.id} checked={mode === m.id} onChange={() => setMode(m.id)} className="sr-only" />
                          <Icon aria-hidden className="size-7 text-brass-ink" />
                          <span className="font-bold text-ink">{m.label}</span>
                          <span className="text-sm text-stone">{m.detail}</span>
                        </label>
                      );
                    })}
                  </div>
                  <p className="mt-10 font-serif-display text-2xl text-ink sm:text-3xl">How long do you need?</p>
                  <div className="mt-5 grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Consultation length">
                    {([30, 60] as const).map((m) => (
                      <label
                        key={m}
                        className={cn(
                          "flex flex-col gap-2 rounded-2xl border bg-white p-6 transition-colors duration-300 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ink",
                          length === m ? "border-ink shadow-[inset_0_0_0_1px_var(--color-ink)]" : "border-line hover:border-ink/40",
                        )}
                      >
                        <input type="radio" name="length" value={m} checked={length === m} onChange={() => chooseLength(m)} className="sr-only" />
                        <span className="flex items-baseline justify-between gap-3">
                          <span className="font-bold text-ink">{m === 30 ? "30 minutes" : "1 hour"}</span>
                          <span className="font-serif-display text-2xl text-ink">{free ? "No fee" : money(feeFor(m))}</span>
                        </span>
                        <span className="text-sm text-stone">
                          {m === 30 ? "A focused first conversation about one question or option." : "Time to review several options, documents or a business or employment case."}
                        </span>
                        {m === suggested && <span className="text-xs font-bold text-brass-ink">Usually enough for {matterInfo?.label ?? "this matter"}</span>}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}

              {step === 2 && (
                <div>
                  <h2 className="font-serif-display text-3xl text-ink sm:text-4xl">Choose a time</h2>
                  <p className="mt-3 text-stone">
                    Times shown in your time zone: <strong className="text-ink">{tzLabel(tz)}</strong>
                    {tz !== FIRM_TZ && <> (our schedule runs on Eastern Time)</>}.
                  </p>
                  {submitError && <p role="alert" className="mt-4 rounded-xl bg-danger/10 p-4 text-sm font-bold text-danger">{submitError}</p>}
                  <div className="mt-8 -mx-1 flex gap-2 overflow-x-auto px-1 pb-3" role="group" aria-label="Available days">
                    {days.map((d) => {
                      const [y, m, dd] = d.split("-").map(Number);
                      const dt = new Date(Date.UTC(y, m - 1, dd, 12));
                      return (
                        <button
                          key={d}
                          type="button"
                          aria-pressed={day === d}
                          onClick={() => {
                            setDay(d);
                            setSlot(null);
                          }}
                          className={cn(
                            "flex min-w-[76px] shrink-0 flex-col items-center rounded-2xl border px-3 py-3 transition-colors duration-300",
                            day === d ? "border-ink bg-ink text-paper" : "border-line bg-white text-ink hover:border-ink/40",
                          )}
                        >
                          <span className="text-xs font-bold opacity-70">
                            {dt.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })}
                          </span>
                          <span className="font-serif-display text-2xl">{dd}</span>
                          <span className="text-xs opacity-70">{dt.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })}</span>
                        </button>
                      );
                    })}
                  </div>
                  {!day && <p className="mt-6 text-stone">Select a day to see available times.</p>}
                  {day && (
                    <div className="mt-6">
                      <p className="font-bold text-ink">{fmtDayLong(day)}</p>
                      {loadingSlots ? (
                        <p className="mt-4 flex items-center gap-2 text-stone"><Loader2 aria-hidden className="size-4 animate-spin" /> Checking availability</p>
                      ) : (
                        <div className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-5">
                          {times.map((t) => {
                            const isTaken = blocksFor(t, duration).some((b) => taken.has(b.getTime()));
                            const selected = slot?.getTime() === t.getTime();
                            return (
                              <button
                                key={t.toISOString()}
                                type="button"
                                disabled={isTaken}
                                aria-pressed={selected}
                                onClick={() => setSlot(t)}
                                className={cn(
                                  "min-h-11 rounded-xl border text-sm font-bold transition-colors duration-200",
                                  isTaken
                                    ? "cursor-not-allowed border-line bg-mist text-stone line-through"
                                    : selected
                                      ? "border-brass bg-brass text-ink"
                                      : "border-line bg-white text-ink hover:border-ink",
                                )}
                              >
                                {fmtTime(t, tz)}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {step === 3 && (
                <form
                  noValidate
                  onSubmit={(e) => {
                    e.preventDefault();
                    next();
                  }}
                >
                  <h2 className="font-serif-display text-3xl text-ink sm:text-4xl">Your details</h2>
                  <p className="mt-3 text-stone">Only what we need to schedule and run a conflict check. Please do not include passport or file numbers.</p>
                  <div className="mt-8 grid gap-5 sm:grid-cols-2">
                    <Field id="name" label="Full name" autoComplete="name" value={details.name} error={errors.name} onChange={(v) => setDetails({ ...details, name: v })} required />
                    <Field id="email" label="Email" type="email" autoComplete="email" value={details.email} error={errors.email} onChange={(v) => setDetails({ ...details, email: v })} required />
                    <Field id="phone" label="Phone" type="tel" autoComplete="tel" value={details.phone} error={errors.phone} onChange={(v) => setDetails({ ...details, phone: v })} required hint="Include the country code if outside the U.S." />
                    <Field id="country" label="Country of residence" autoComplete="country-name" value={details.country} error={errors.country} onChange={(v) => setDetails({ ...details, country: v })} required />
                    <Field id="language" label="Preferred language" value={details.language} onChange={(v) => setDetails({ ...details, language: v })} />
                    <Field id="source" label="How did you hear about us? (optional)" value={details.source} onChange={(v) => setDetails({ ...details, source: v })} />
                    <Field id="otherParties" className="sm:col-span-2" label="Names of other people involved (optional)" hint="For example a spouse, employer or sponsor. We use this only for a conflict of interest check." value={details.otherParties} onChange={(v) => setDetails({ ...details, otherParties: v })} />
                    <div className="sm:col-span-2">
                      <label htmlFor="notes" className="block text-sm font-bold text-ink">Anything we should know before the call? (optional)</label>
                      <textarea id="notes" rows={4} maxLength={1200} value={details.notes} onChange={(e) => setDetails({ ...details, notes: e.target.value })} className="mt-2 w-full rounded-xl border border-line bg-white px-4 py-3 text-base text-ink outline-none transition-colors focus:border-ink" />
                    </div>
                    <div className="hidden" aria-hidden>
                      <label htmlFor="website">Website</label>
                      <input id="website" tabIndex={-1} autoComplete="off" value={details.website} onChange={(e) => setDetails({ ...details, website: e.target.value })} />
                    </div>
                  </div>
                  <div className="mt-8 grid gap-4 rounded-2xl bg-mist p-5">
                    <Check2 id="c1" checked={details.consentNoRelationship} error={errors.consentNoRelationship} onChange={(v) => setDetails({ ...details, consentNoRelationship: v })}>
                      I understand: {NO_RELATIONSHIP}
                    </Check2>
                    <Check2 id="c2" checked={details.consentPrivacy} error={errors.consentPrivacy} onChange={(v) => setDetails({ ...details, consentPrivacy: v })}>
                      I agree to the <a href="/legal/privacy/" target="_blank" className="font-bold text-brass-ink underline underline-offset-4">privacy policy</a>.
                    </Check2>
                  </div>
                  <button type="submit" className="sr-only">Continue</button>
                </form>
              )}

              {step === 4 && slot && (
                <div>
                  <h2 className="font-serif-display text-3xl text-ink sm:text-4xl">Review and confirm</h2>
                  <dl className="mt-8 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
                    {[
                      ["Matter", matterInfo?.label],
                      ["Format", `${MODES.find((m) => m.id === mode)?.label}, ${duration} minutes`],
                      ["When", `${fmtDayLong(day)} at ${fmtTime(slot, tz)} (${tzLabel(tz, slot)})`],
                      ...(tz !== FIRM_TZ ? [["Firm time", `${fmtTime(slot, FIRM_TZ)} Eastern Time`]] : []),
                      ["Attorney", attorneyName ?? "Assigned by the firm"],
                      ["Name", details.name],
                      ["Email", details.email],
                      ["Phone", details.phone],
                      ["Consultation fee", feeLabel],
                    ].map(([k, v]) => (
                      <div key={k} className="grid gap-1 p-4 sm:grid-cols-[160px_1fr]">
                        <dt className="text-sm font-bold text-stone">{k}</dt>
                        <dd className="text-ink">{v}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="mt-6 rounded-2xl bg-mist p-5">
                    <p className="font-bold text-ink">{config.policy.title}</p>
                    <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-ink-soft">{config.policy.text}</p>
                    <div className="mt-4">
                      <Check2 id="c3" checked={consentPolicy} error={policyError} onChange={setConsentPolicy}>
                        I have read the fee, cancellation and refund terms above.
                      </Check2>
                    </div>
                  </div>
                  {submitError && <p role="alert" className="mt-4 text-sm font-bold text-danger">{submitError}</p>}
                </div>
              )}

              {step === 5 && hold && (
                <div>
                  <h2 className="font-serif-display text-3xl text-ink sm:text-4xl">Pay the consultation fee</h2>
                  <p className="mt-3 flex items-start gap-2 text-stone">
                    <Lock aria-hidden className="mt-1 size-4 shrink-0" />
                    Your time is held for 30 minutes while you pay. Card details go directly to Stripe, our payment provider; the firm never sees them.
                  </p>
                  <div className="mt-8">
                    {payError ? (
                      <p role="alert" className="rounded-xl bg-danger/10 p-4 text-sm font-bold text-danger">{payError}</p>
                    ) : (
                      <StripeCheckout
                        publishableKey={config.publishableKey}
                        clientSecret={hold.clientSecret}
                        onError={(detail) =>
                          setPayError(
                            `The payment form could not load. Check your connection, then go back and try again, or call us.${config.mode === "test" && detail ? ` (Stripe said: ${detail})` : ""}`,
                          )
                        }
                      />
                    )}
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="mt-10 flex items-center justify-between gap-4 border-t border-line pt-6">
          {step === 5 ? (
            <button type="button" onClick={cancelPayment} disabled={submitting} className="inline-flex min-h-11 items-center gap-2 font-bold text-stone hover:text-ink">
              <ArrowLeft aria-hidden className="size-4" /> Cancel payment and change details
            </button>
          ) : step > 0 ? (
            <button type="button" onClick={back} className="inline-flex min-h-11 items-center gap-2 font-bold text-stone hover:text-ink">
              <ArrowLeft aria-hidden className="size-4" /> Back
            </button>
          ) : <span />}
          {step < 4 ? (
            <Button onClick={next} disabled={!canNext}>
              Continue
            </Button>
          ) : step === 4 ? (
            <Button onClick={submit} disabled={submitting}>
              {submitting ? <Loader2 aria-hidden className="size-4 animate-spin" /> : free ? <CalendarCheck aria-hidden className="size-4" /> : <CreditCard aria-hidden className="size-4" />}
              {submitting ? "Sending" : free ? "Request this time" : `Continue to payment (${feeLabel})`}
            </Button>
          ) : null}
        </div>
      </div>

      <aside className="h-fit rounded-3xl bg-ink p-7 text-paper lg:sticky lg:top-32">
        <p className="eyebrow text-brass-light">Your consultation</p>
        <dl className="mt-6 grid gap-4 text-sm">
          <div><dt className="text-stone-dark">Matter</dt><dd className="mt-1 font-bold">{matterInfo?.label ?? "Not selected"}</dd></div>
          <div><dt className="text-stone-dark">Format</dt><dd className="mt-1 font-bold">{mode ? `${MODES.find((m) => m.id === mode)?.label}, ${duration} min` : "Not selected"}</dd></div>
          <div><dt className="text-stone-dark">Time</dt><dd className="mt-1 font-bold">{slot ? `${fmtDayLong(day)}, ${fmtTime(slot, tz)}` : "Not selected"}</dd></div>
          <div><dt className="text-stone-dark">Fee</dt><dd className="mt-1 font-bold">{matter ? feeLabel : "Depends on the matter"}</dd></div>
        </dl>
        <div className="mt-8 flex gap-3 border-t border-line-dark pt-6 text-sm text-stone-dark">
          <ShieldCheck aria-hidden className="size-5 shrink-0 text-brass" />
          Sent securely. Only authorized firm staff can read what you send.
        </div>
        <a href={SITE.phoneHref} className="mt-4 inline-flex min-h-11 items-center gap-2 text-sm font-bold text-brass-light hover:text-paper">
          <Phone aria-hidden className="size-4" /> Prefer to call? {SITE.phone}
        </a>
      </aside>
    </div>
  );
}

function Field({
  id, label, value, onChange, error, hint, type = "text", autoComplete, required, className,
}: {
  id: string; label: string; value: string; onChange: (v: string) => void; error?: string; hint?: string;
  type?: string; autoComplete?: string; required?: boolean; className?: string;
}) {
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-bold text-ink">
        {label} {required && <span aria-hidden className="text-danger">*</span>}
      </label>
      <input
        id={id}
        type={type}
        autoComplete={autoComplete}
        required={required}
        value={value}
        maxLength={200}
        aria-invalid={!!error}
        aria-describedby={[error && `${id}-err`, hint && `${id}-hint`].filter(Boolean).join(" ") || undefined}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          "mt-2 min-h-12 w-full rounded-xl border bg-white px-4 text-base text-ink outline-none transition-colors focus:border-ink",
          error ? "border-danger" : "border-line",
        )}
      />
      {hint && <p id={`${id}-hint`} className="mt-1.5 text-xs text-stone">{hint}</p>}
      {error && <p id={`${id}-err`} role="alert" className="mt-1.5 text-sm font-bold text-danger">{error}</p>}
    </div>
  );
}

function Check2({ id, checked, onChange, error, children }: { id: string; checked: boolean; onChange: (v: boolean) => void; error?: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="flex gap-3">
        <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 size-5 shrink-0 accent-ink" aria-invalid={!!error} />
        <label htmlFor={id} className="text-sm leading-relaxed text-ink-soft">{children}</label>
      </div>
      {error && <p role="alert" className="ml-8 mt-1 text-sm font-bold text-danger">{error}</p>}
    </div>
  );
}
