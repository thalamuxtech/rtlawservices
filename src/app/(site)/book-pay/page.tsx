import type { Metadata } from "next";
import { page } from "@/content/seo";
import { Suspense } from "react";
import { PageHero } from "@/components/site/PageHero";
import { PayBookingFlow } from "@/components/booking/PayBookingFlow";
import { Container } from "@/components/ui/primitives";
import { HEADINGS } from "@/content/headings";

// Booking with online payment, while it is tested. Deliberately unlinked, kept
// out of sitemap.ts and llms.txt, and marked noindex here and in public/_headers.
// It replaces /book/ once live payments are confirmed (see
// planning/Stripe_Consultation_Payment_Runbook.md, Phase F).
export const metadata: Metadata = page("/book-pay/", {
  title: "Book and pay for a consultation",
  description: "Choose a matter, a format and a time, then pay the consultation fee securely online.",
  noindex: true,
});

export default function BookPayPage() {
  return (
    <>
      <PageHero
        image="law-consultation"
        imagePosition="50% 30%"
        title={HEADINGS["/book/"].title}
        lede={HEADINGS["/book/"].lede}
        crumbs={[{ label: "Book" }]}
      />
      <section className="py-16 sm:py-20">
        <Container>
          <Suspense fallback={<p className="text-stone">Loading the booking calendar</p>}>
            <PayBookingFlow />
          </Suspense>
        </Container>
      </section>
    </>
  );
}
