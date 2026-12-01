"use client";

import { useMemo, useState } from "react";
import { motion } from "motion/react";
import { CreditCard, Download, Mail, PenLine, Phone, Trash2 } from "lucide-react";
import { adminPost, deleteDoc, patchDoc, type Timestamp } from "@/lib/api";
import { cn } from "@/lib/utils";
import { EmailComposer, type ComposeTarget } from "../EmailComposer";
import { AreaIn, Btn, Chip, Empty, fmtTs, Loading, Panel, type Row, Search, SectionHeader, useCollection, useDialog, useToast } from "../kit";
import { SentEmail } from "./Emails";

type Config = {
  col: "evaluations" | "bookings" | "messages";
  title: string;
  lede: string;
  stages: string[];
  /** Extra filters that are not statuses staff set by hand. "test" means test-mode bookings. */
  filters?: string[];
  subtitle: (r: Row) => string;
  details: (r: Row) => [string, string][];
};

/** Online payment for bookings made on the payment page (worker/payments.ts); empty for /book/ requests. */
type Payment = { status?: string; amount?: number; amountRefunded?: number; intent?: string; live?: boolean; paidAt?: Timestamp };
const money = (c?: number) => `$${((c ?? 0) / 100).toFixed(2)}`;
export function paymentText(p?: Payment): string {
  if (!p) return "";
  switch (p.status) {
    case "paid":
      return `Paid ${money(p.amount)}${p.paidAt ? ` on ${fmtTs(p.paidAt)} ET` : ""}`;
    case "refunded":
      return `Refunded ${money(p.amountRefunded ?? p.amount)}`;
    case "partially-refunded":
      return `Paid ${money(p.amount)}, ${money(p.amountRefunded)} refunded`;
    case "pending":
      return `Awaiting payment of ${money(p.amount)}`;
    case "expired":
      return `Not paid (${money(p.amount)} was due)`;
    case "free":
      return "No fee for this matter";
    default:
      return p.status ?? "";
  }
}
const stripeLink = (p: Payment) => `https://dashboard.stripe.com/${p.live ? "" : "test/"}payments/${encodeURIComponent(p.intent ?? "")}`;
const matches = (r: Row, f: string) => (f === "all" ? true : f === "test" ? !!r.test : r.status === f);

const label = (k: string) => k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());
const show = (v: unknown) => (Array.isArray(v) ? v.join(", ") : typeof v === "string" ? v : v == null ? "" : String(v));

export const EVALUATIONS: Config = {
  col: "evaluations",
  title: "Free evaluations",
  lede: "Questionnaires submitted from the free evaluation page, with any attached CV.",
  stages: ["new", "reviewing", "evaluated", "consultation-booked", "retained", "not-a-fit"],
  subtitle: (r) => `${r.track === "professional" ? "Professional" : "Family"}, born in ${r.birthCountry ?? "unknown"}`,
  details: (r) => [
    ["Track", r.track === "professional" ? "Professional or employer petition" : "Family, citizenship or problem case"],
    ["Country of birth", r.birthCountry],
    ...Object.entries((r.answers ?? {}) as Record<string, unknown>)
      .filter(([, v]) => show(v))
      .map(([k, v]) => [label(k), show(v)] as [string, string]),
    ["Received", fmtTs(r.createdAt as Timestamp)],
  ],
};

export const BOOKINGS: Config = {
  col: "bookings",
  title: "Consultations",
  lede: "Consultation requests from the booking page. Confirm each by email after the conflict check.",
  stages: ["new", "confirmed", "held", "retained", "referred", "not-a-fit", "no-show", "cancelled"],
  // Set by the payment page, never by hand.
  filters: ["awaiting-payment", "payment-expired", "paid-conflict", "test"],
  subtitle: (r) => `${r.matterLabel}, ${fmtTs(r.start as Timestamp)} ET`,
  details: (r) => [
    ...(r.payment ? ([["Payment", `${paymentText(r.payment)}${r.test ? " (Stripe test mode, no real money)" : ""}`]] as [string, string][]) : []),
    ["Matter", r.matterLabel],
    ["When (Eastern)", `${fmtTs(r.start as Timestamp)}, ${r.durationMin} minutes`],
    ["Client's time", `${fmtTs(r.start as Timestamp, r.visitorTz)} (${r.visitorTz})`],
    ["Format", r.mode],
    ["Attorney", r.attorney],
    ["Country", r.country],
    ["Language", r.language],
    ["Other parties", r.otherParties || "None given"],
    ["Notes", r.notes || "None"],
    ["Source", r.source || "Not given"],
    ["Received", fmtTs(r.createdAt as Timestamp)],
  ],
};

export const MESSAGES: Config = {
  col: "messages",
  title: "Messages",
  lede: "Messages from the contact form.",
  stages: ["new", "replied", "closed"],
  subtitle: (r) => `${r.topic}, ${fmtTs(r.createdAt as Timestamp)}`,
  details: (r) => [
    ["Topic", r.topic],
    ["Message", r.message],
    ["Received", fmtTs(r.createdAt as Timestamp)],
  ],
};

export function Requests({ cfg, rows, role }: { cfg: Config; rows: Row[] | null; role?: string }) {
  const toast = useToast();
  const dialog = useDialog();
  const [filter, setFilter] = useState("all");
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [compose, setCompose] = useState<ComposeTarget>(null);
  const current = rows?.find((r) => r.id === openId);

  const counts = useMemo(() => {
    const m: Record<string, number> = { all: rows?.length ?? 0 };
    rows?.forEach((r) => {
      m[r.status] = (m[r.status] ?? 0) + 1;
      if (r.test) m.test = (m.test ?? 0) + 1;
    });
    return m;
  }, [rows]);

  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (rows ?? []).filter((r) => matches(r, filter) && (!t || `${r.name} ${r.email} ${r.phone ?? ""}`.toLowerCase().includes(t)));
  }, [rows, filter, q]);

  // Owners: removes every booking made while payments were in Stripe test mode.
  const purgeTests = async () => {
    if (
      !(await dialog.confirm({
        title: "Delete all test bookings?",
        message: `${counts.test ?? 0} booking${counts.test === 1 ? "" : "s"} marked TEST, their held times and any emails sent about them are deleted permanently. Real bookings are not affected.`,
        confirmLabel: "Delete test bookings",
        danger: true,
      }))
    )
      return;
    setBusy(true);
    try {
      const { deleted } = await adminPost<{ deleted: number }>("test-bookings/purge");
      setOpenId(null);
      if (filter === "test") setFilter("all");
      toast("ok", `${deleted} test booking${deleted === 1 ? "" : "s"} deleted`);
    } catch {
      toast("error", "Could not delete. Only owners can delete requests.");
    } finally {
      setBusy(false);
    }
  };

  const update = async (patch: Record<string, unknown>, done: string) => {
    if (!current) return;
    setBusy(true);
    try {
      // The server releases a booking's time when its status means the meeting will not happen.
      const { released } = await patchDoc(cfg.col, current.id, patch);
      toast("ok", released ? `${done}. The time is open for booking again.` : done);
    } catch {
      toast("error", "Could not save. Check your connection and permissions.");
    } finally {
      setBusy(false);
    }
  };

  // Owners can erase a request, for example when a client asks for their data to be deleted.
  const erase = async () => {
    if (
      !current ||
      !(await dialog.confirm({ title: "Delete this request?", message: `The request from ${current.name}, any CV and the emails sent about it are deleted permanently. This cannot be undone.`, confirmLabel: "Delete request", danger: true }))
    )
      return;
    setBusy(true);
    try {
      // The server also removes any CV, booked times and sent emails.
      await deleteDoc(cfg.col, current.id);
      setOpenId(null);
      toast("ok", "Request deleted");
    } catch {
      toast("error", "Could not delete. Only owners can delete requests.");
    } finally {
      setBusy(false);
    }
  };


  return (
    <div className="grid gap-6">
      <SectionHeader
        title={cfg.title}
        lede={cfg.lede}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {role === "owner" && (counts.test ?? 0) > 0 && (
              <Btn variant="danger" busy={busy} onClick={purgeTests}>
                <Trash2 aria-hidden className="size-4" /> Delete all test bookings
              </Btn>
            )}
            <Search value={q} onChange={setQ} placeholder="Search name, email or phone" />
          </div>
        }
      />

      <div className="flex flex-wrap gap-2">
        {/* Payment filters appear only once there is something to show. */}
        {["all", ...cfg.stages, ...(cfg.filters ?? []).filter((f) => counts[f])].map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setFilter(s)}
            className={cn(
              "inline-flex min-h-10 items-center gap-2 rounded-full border px-4 text-sm font-bold capitalize transition-colors",
              filter === s ? "border-ink bg-ink text-paper" : "border-line bg-white text-stone hover:text-ink",
            )}
          >
            {s.replace(/-/g, " ")}
            <span className={cn("rounded-full px-1.5 text-xs", filter === s ? "bg-paper/20" : "bg-mist")}>{counts[s] ?? 0}</span>
          </button>
        ))}
      </div>

      {rows === null ? (
        <Loading />
      ) : list.length === 0 ? (
        <Empty text={rows.length ? "Nothing matches this filter." : "No submissions yet. New ones appear here instantly."} />
      ) : (
        <ul className="overflow-hidden rounded-2xl border border-line bg-white">
          {list.map((r, i) => (
            <motion.li key={r.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 12) * 0.025 }} className="border-b border-line last:border-0">
              <button
                type="button"
                onClick={() => {
                  setOpenId(r.id);
                  setNote(r.staffNote ?? "");
                }}
                className="grid w-full gap-1 px-5 py-4 text-left transition-colors hover:bg-mist sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
              >
                <span className="min-w-0">
                  <span className="block truncate font-bold text-ink">{r.name}</span>
                  <span className="block truncate text-sm text-stone">{cfg.subtitle(r)}</span>
                </span>
                <span className="flex items-center gap-3">
                  {r.file && <span className="rounded-full bg-mist px-2.5 py-1 text-xs font-bold text-stone">CV</span>}
                  {r.test && <span className="rounded-full border-2 border-dashed border-brass px-2.5 py-0.5 text-xs font-bold text-brass-ink">TEST</span>}
                  {r.payment?.status === "paid" && <span className="rounded-full bg-success/15 px-2.5 py-1 text-xs font-bold text-success">Paid</span>}
                  {r.payment?.status === "refunded" && <span className="rounded-full bg-mist px-2.5 py-1 text-xs font-bold text-stone">Refunded</span>}
                  {/* A new free evaluation shows when it arrived (Eastern Time) instead of "New". */}
                  <Chip status={r.status} label={cfg.col === "evaluations" && r.status === "new" && r.createdAt ? `${fmtTs(r.createdAt as Timestamp)} ET` : undefined} />
                </span>
              </button>
            </motion.li>
          ))}
        </ul>
      )}

      <Panel
        open={!!current}
        title={current?.name ?? ""}
        onClose={() => setOpenId(null)}
        wide
        footer={
          current && (
            <>
              {role === "owner" && (
                <Btn variant="danger" busy={busy} onClick={erase} className="mr-auto">
                  <Trash2 aria-hidden className="size-4" /> Delete
                </Btn>
              )}
              <Btn variant="ghost" onClick={() => setOpenId(null)}>
                Close
              </Btn>
              <Btn busy={busy} onClick={() => update({ staffNote: note.slice(0, 4000) }, "Note saved")}>
                Save note
              </Btn>
            </>
          )
        }
      >
        {current && (
          <div className="grid gap-6">
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setCompose({ col: cfg.col, row: current })} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-brass px-5 text-sm font-bold text-ink transition-colors hover:bg-brass-light">
                <Mail aria-hidden className="size-4" /> Send email
              </button>
              {current.phone && (
                <a href={`tel:${current.phone}`} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-5 text-sm font-bold text-ink">
                  <Phone aria-hidden className="size-4" /> {current.phone}
                </a>
              )}
              {current.payment?.intent && (
                <a
                  href={stripeLink(current.payment)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-5 text-sm font-bold text-ink hover:border-ink/40"
                >
                  <CreditCard aria-hidden className="size-4" /> Payment in Stripe
                </a>
              )}
              {current.file && (
                <a href={`/api/admin/cv/${encodeURIComponent(current.id)}`} download={current.file.name} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-5 text-sm font-bold text-ink hover:border-ink/40">
                  <Download aria-hidden className="size-4" /> {current.file.name}
                </a>
              )}
            </div>

            <div>
              <p className="text-sm font-bold text-ink">Status</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {cfg.stages.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => update({ status: s }, `Marked ${s.replace(/-/g, " ")}`)}
                    className={cn(
                      "min-h-10 rounded-full border px-4 text-sm font-bold capitalize transition-colors",
                      current.status === s ? "border-ink bg-ink text-paper" : "border-line bg-white text-stone hover:border-ink/40 hover:text-ink",
                    )}
                  >
                    {s.replace(/-/g, " ")}
                  </button>
                ))}
              </div>
            </div>

            <dl className="overflow-hidden rounded-2xl border border-line">
              <Detail k="Email" v={current.email} />
              {cfg.details(current).map(([k, v]) => (
                <Detail key={k} k={k} v={v} />
              ))}
            </dl>

            <AreaIn label="Internal note" hint="Visible to staff only." value={note} onChange={setNote} rows={4} />

            <SentEmails request={current} onCompose={() => setCompose({ col: cfg.col, row: current })} />
          </div>
        )}
      </Panel>
      <EmailComposer target={compose} onClose={() => setCompose(null)} />
    </div>
  );
}

function Detail({ k, v }: { k: string; v: string }) {
  return (
    <div className="grid gap-1 border-b border-line px-4 py-3 last:border-0 odd:bg-mist/40 sm:grid-cols-[170px_1fr]">
      <dt className="text-sm font-bold text-stone">{k}</dt>
      <dd className="whitespace-pre-wrap break-words text-ink">{v || "None"}</dd>
    </div>
  );
}

/** Emails already sent to this client from the portal. */
function SentEmails({ request, onCompose }: { request: Row; onCompose: () => void }) {
  const emails = useCollection("emails");
  const [open, setOpen] = useState<Row | null>(null);
  const sent = (emails.rows ?? []).filter((e) => e.requestId === request.id);

  return (
    <section className="grid gap-4 rounded-2xl border border-line bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-ink">Emails to {request.name || "the client"}</h3>
          <p className="text-sm text-stone">{sent.length ? "Sent from info@rtlawservices.com. Open one to see it as the client did." : "Nothing sent from the portal yet."}</p>
        </div>
        <Btn variant="ghost" onClick={onCompose}>
          <PenLine aria-hidden className="size-4" /> Write an email
        </Btn>
      </div>
      {sent.length > 0 && (
        <div>
          <p className="text-sm font-bold text-ink">Sent from the portal</p>
          <ul className="mt-2 grid gap-2">
            {sent.map((e) => (
              <li key={e.id}>
                <button type="button" onClick={() => setOpen(e)} className="w-full rounded-xl bg-mist/60 px-4 py-3 text-left text-sm transition-colors hover:bg-mist">
                  <span className="block font-bold text-ink">{e.subject}</span>
                  <span className="block text-stone">
                    {fmtTs(e.createdAt as Timestamp)}, by {e.sentByName}
                    {e.cc?.length ? `, Cc ${e.cc.join(", ")}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <SentEmail row={open} onClose={() => setOpen(null)} />
    </section>
  );
}
