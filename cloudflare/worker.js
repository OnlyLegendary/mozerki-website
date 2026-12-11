const ALLOWED_ORIGINS = new Set([
  "https://mozerki.com",
  "https://www.mozerki.com"
]);

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(origin) ? origin : "https://mozerki.com",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin"
  };
}

function json(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders(origin),
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

async function stripeRequest(path, secret, params) {
  const response = await fetch("https://api.stripe.com/v1/" + path, {
    method: params ? "POST" : "GET",
    headers: {
      "Authorization": "Bearer " + secret,
      ...(params ? { "Content-Type": "application/x-www-form-urlencoded" } : {})
    },
    body: params ? params.toString() : undefined
  });
  const data = await response.json();
  if (!response.ok) {
    console.error("Stripe API error", response.status, data && data.error && data.error.type);
    throw new Error("Stripe could not process the checkout request.");
  }
  return data;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";

    if (request.method === "OPTIONS") {
      if (!ALLOWED_ORIGINS.has(origin)) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    // Health checks are public and can be opened directly in a browser (no Origin header).
    if (url.pathname === "/health" && request.method === "GET") {
      return json({ ok: true, service: "MOZERKI checkout" }, 200, origin);
    }

    if (!ALLOWED_ORIGINS.has(origin)) return json({ error: "Origin not allowed." }, 403, origin);

    if (url.pathname === "/config" && request.method === "GET") {
      if (!env.STRIPE_PUBLISHABLE_KEY) return json({ error: "Checkout is not configured yet." }, 503, origin);
      return json({ publishableKey: env.STRIPE_PUBLISHABLE_KEY }, 200, origin);
    }

    if (url.pathname === "/create-checkout-session" && request.method === "POST") {
      if (!env.STRIPE_SECRET_KEY || !env.STRIPE_PRICE_ID || !env.STRIPE_SHIPPING_RATE_ID) {
        return json({ error: "Checkout is not configured yet." }, 503, origin);
      }

      try {
        const params = new URLSearchParams();
        params.set("mode", "payment");
        params.set("ui_mode", "embedded");
        params.set("redirect_on_completion", "if_required");
        params.set("return_url", "https://mozerki.com/shop.html?session_id={CHECKOUT_SESSION_ID}");
        params.set("line_items[0][price]", env.STRIPE_PRICE_ID);
        params.set("line_items[0][quantity]", "1");
        params.set("shipping_address_collection[allowed_countries][0]", "US");
        params.set("shipping_options[0][shipping_rate]", env.STRIPE_SHIPPING_RATE_ID);
        params.set("automatic_tax[enabled]", "true");
        params.set("metadata[product]", "TV Offinator");
        params.set("metadata[fulfillment_type]", "US shipping");
        const session = await stripeRequest("checkout/sessions", env.STRIPE_SECRET_KEY, params);
        if (!session.client_secret) return json({ error: "Stripe did not return an embedded checkout secret." }, 502, origin);
        return json({ clientSecret: session.client_secret }, 200, origin);
      } catch (error) {
        return json({ error: error.message || "Unable to start checkout." }, 502, origin);
      }
    }

    if (url.pathname === "/session-status" && request.method === "GET") {
      const sessionId = url.searchParams.get("session_id") || "";
      if (!env.STRIPE_SECRET_KEY || !/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
        return json({ error: "Invalid checkout session." }, 400, origin);
      }
      try {
        const session = await stripeRequest("checkout/sessions/" + encodeURIComponent(sessionId), env.STRIPE_SECRET_KEY);
        return json({
          status: session.status,
          paymentStatus: session.payment_status
        }, 200, origin);
      } catch (error) {
        return json({ error: "Could not verify payment status." }, 502, origin);
      }
    }

    return json({ error: "Not found." }, 404, origin);
  }
};
