# MOZERKI embedded Stripe checkout

This Cloudflare Worker creates and verifies Stripe Embedded Checkout Sessions for the TV Offinator. The browser never receives the Stripe secret key or chooses the product price.

## Deploy

1. In Cloudflare, open **Workers & Pages** and create a Worker named `mozerki-checkout`.
2. Paste the contents of `worker.js` into the Worker editor and deploy.
3. In the Worker settings, add the following as encrypted secrets/variables:
   - `STRIPE_SECRET_KEY`: use a Stripe **test-mode** secret key first.
   - `STRIPE_PUBLISHABLE_KEY`: matching test-mode publishable key.
   - `STRIPE_PRICE_ID`: test-mode price ID for the Offinator ($15.99 USD).
   - `STRIPE_SHIPPING_RATE_ID`: test-mode fixed shipping rate ($3.00 USD).
4. Use the Worker URL (for example, `https://mozerki-checkout.<your-workers-subdomain>.workers.dev`) as the API base in `assets/js/embedded-checkout.js`.
5. Confirm `/health` returns JSON with `ok: true`, then test checkout with Stripe's test card numbers.
6. Only after successful end-to-end testing, replace all four values with matching **live-mode** keys, price ID, and shipping-rate ID. Never mix test and live values.

## Important

- Never put a Stripe secret key in GitHub, HTML, or browser JavaScript.
- The Worker currently accepts requests only from `https://mozerki.com` and `https://www.mozerki.com`.
- The existing live Payment Link remains separate. This embedded integration creates new Checkout Sessions directly.
- The existing Payment Link's 40-session limit does **not** automatically carry over to these new sessions. Do not advertise a live quantity cap until inventory enforcement is added.
- Stripe Tax is enabled on the Checkout Session. Stripe Tax collection depends on registrations configured in the Stripe Dashboard.
- Mount Dora hand delivery remains a separate, pre-arranged option; the embedded online checkout is configured for US shipping.
