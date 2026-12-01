// Secrets set with `wrangler secret put`. They are optional: without them the
// site works, but cannot send email, start a rebuild or take payments.
interface Env {
  BREVO_API_KEY?: string;
  GITHUB_TOKEN?: string;
  // Online consultation payments (worker/payments.ts). Off unless PAYMENTS_MODE
  // is "test" or "live" and the Stripe keys match that mode.
  PAYMENTS_MODE?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_PUBLISHABLE_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  // Where test-mode booking emails go. Without it, test bookings email nobody.
  NOTIFY_TEST_TO?: string;
}
