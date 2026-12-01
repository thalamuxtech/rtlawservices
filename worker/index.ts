// Entry point. Static pages come from the assets in out/; this code answers
// only requests under /api/ (see run_worker_first in wrangler.jsonc).

import { adminRoutes } from "./admin";
import { authRoutes } from "./auth";
import { receiveEmail } from "./inbox";
import { clearBlocks } from "./mail";
import { HttpError, json } from "./lib";
import { payRoutes, sweepHolds, WEBHOOK_PATH } from "./payments";
import { publicRoutes } from "./public";

/**
 * Requests that change data must come from a page on the same site. Stripe's
 * webhook is the one exception: it has no Origin header and is checked by its
 * signature instead (worker/payments.ts).
 */
function sameOrigin(req: Request, path: string) {
  if (req.method === "GET" || req.method === "HEAD") return true;
  if (path === WEBHOOK_PATH && req.method === "POST") return true;
  const origin = req.headers.get("Origin");
  return !!origin && origin === new URL(req.url).origin;
}

export default {
  async fetch(req, env, ctx) {
    const path = new URL(req.url).pathname;
    if (!path.startsWith("/api/")) return env.ASSETS.fetch(req);
    try {
      if (!sameOrigin(req, path)) throw new HttpError(403, "This request must come from the website.");
      return (
        (await authRoutes(env, req, path)) ??
        (await payRoutes(env, req, path, ctx)) ??
        (await publicRoutes(env, req, path, ctx)) ??
        (await adminRoutes(env, req, path, ctx)) ??
        json({ error: "Not found." }, 404)
      );
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      console.error(err);
      return json({ error: "Something went wrong. Please try again." }, 500);
    }
  },

  // Mail for clientservice@ and info@, delivered by Email Routing.
  async email(message, env) {
    await receiveEmail(message, env);
  },

  // Every 15 minutes: lift delivery blocks Brevo has placed (see clearBlocks),
  // and release consultation times held for payments that never came.
  async scheduled(_event, env, ctx) {
    try {
      const lifted = await clearBlocks(env);
      console.log(`delivery blocks: ${lifted.length ? `unblocked ${lifted.join(", ")}` : "none to lift"}`);
    } catch (err) {
      console.error(`delivery blocks: check failed, ${(err as Error).message}`);
    }
    // Separate, so a failure here never stops the delivery-block check above.
    try {
      const { checked, released } = await sweepHolds(env, ctx);
      if (checked) console.log(`payment holds: ${released} of ${checked} settled`);
    } catch (err) {
      console.error(`payment holds: check failed, ${(err as Error).message}`);
    }
  },
} satisfies ExportedHandler<Env>;
