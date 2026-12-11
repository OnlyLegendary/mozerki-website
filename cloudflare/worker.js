import { DurableObject } from "cloudflare:workers";

const ALLOWED_ORIGINS = new Set([
  "https://mozerki.com",
  "https://www.mozerki.com"
]);

const INVENTORY_LIMIT = 40;
const SESSION_LIFETIME_SECONDS = 45 * 60;
const RESERVATION_LIFETIME_MS = 55 * 60 * 1000;
const RESERVATION_RECHECK_MS = 5 * 60 * 1000;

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
      ...(origin ? corsHeaders(origin) : {}),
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
    const stripeError = data && data.error ? data.error : {};
    const safeDetails = {
      status: response.status,
      type: stripeError.type || null,
      code: stripeError.code || null,
      param: stripeError.param || null
    };
    console.error("Stripe API rejected checkout", safeDetails);
    const error = new Error(
      typeof stripeError.message === "string"
        ? stripeError.message.slice(0, 240)
        : "Stripe could not process the checkout request."
    );
    error.stripeDetails = safeDetails;
    throw error;
  }
  return data;
}

function inventoryStub(env) {
  const id = env.OFFINATOR_INVENTORY.idFromName("offinator-v1");
  return env.OFFINATOR_INVENTORY.get(id);
}

function hex(bytes) {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function verifyStripeSignature(payload, header, secret) {
  if (!header || !secret) return false;
  const parts = header.split(",").map((part) => part.trim().split("="));
  const timestamp = parts.find(([key]) => key === "t")?.[1];
  const signatures = parts.filter(([key]) => key === "v1").map(([, value]) => value);
  if (!timestamp || !/^\d+$/.test(timestamp) || !signatures.length) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signed = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(timestamp + "." + payload)
  );
  const expected = hex(signed);
  return signatures.some((signature) => {
    if (!/^[a-f0-9]{64}$/i.test(signature) || signature.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.toLowerCase().charCodeAt(i);
    return diff === 0;
  });
}

async function handleStripeWebhook(request, env) {
  if (!env.STRIPE_WEBHOOK_SECRET) {
    return json({ error: "Webhook is not configured." }, 503);
  }

  const payload = await request.text();
  const signature = request.headers.get("Stripe-Signature");
  if (!(await verifyStripeSignature(payload, signature, env.STRIPE_WEBHOOK_SECRET))) {
    return json({ error: "Invalid webhook signature." }, 400);
  }

  let event;
  try {
    event = JSON.parse(payload);
  } catch {
    return json({ error: "Invalid event payload." }, 400);
  }

  const session = event?.data?.object;
  const reservationId = session?.metadata?.reservation_id;
  if (reservationId && typeof reservationId === "string") {
    const inventory = inventoryStub(env);
    if (
      (event.type === "checkout.session.completed" ||
       event.type === "checkout.session.async_payment_succeeded") &&
      session.payment_status === "paid"
    ) {
      await inventory.complete(reservationId, session.id);
    } else if (
      event.type === "checkout.session.expired" ||
      event.type === "checkout.session.async_payment_failed"
    ) {
      await inventory.release(reservationId);
    }
  }

  return json({ received: true }, 200);
}

export class OffinatorInventory extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS reservations (
        id TEXT PRIMARY KEY,
        session_id TEXT UNIQUE,
        status TEXT NOT NULL CHECK (status IN ('reserved', 'paid', 'released')),
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      )
    `);
    this.ctx.storage.sql.exec(
      "CREATE INDEX IF NOT EXISTS reservations_status_expiry ON reservations(status, expires_at)"
    );
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS manual_sales (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL CHECK (source IN ('local', 'payment_link')),
        quantity INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      )
    `);
  }

  async reserve(reservationId, expiresAt) {
    const now = Date.now();
    const result = this.ctx.storage.transactionSync(() => {
      const row = this.ctx.storage.sql.exec(
        "SELECT COUNT(*) AS used FROM reservations WHERE status IN ('paid', 'reserved')"
      ).toArray()[0];
      if (Number(row.used) >= INVENTORY_LIMIT) return false;
      this.ctx.storage.sql.exec(
        "INSERT INTO reservations (id, session_id, status, expires_at, created_at) VALUES (?, NULL, 'reserved', ?, ?)",
        reservationId,
        expiresAt,
        now
      );
      return true;
    });
    await this.scheduleNextAlarm();
    return result;
  }

  async attachSession(reservationId, sessionId) {
    const before = this.ctx.storage.sql.exec(
      "SELECT status, expires_at FROM reservations WHERE id = ?",
      reservationId
    ).toArray()[0] || null;
    const result = this.ctx.storage.sql.exec(
      "UPDATE reservations SET session_id = ? WHERE id = ? AND status = 'reserved'",
      sessionId,
      reservationId
    );
    if (result.rowsWritten !== 1) {
      const status = before ? before.status : "missing";
      const expired = before ? Number(before.expires_at) <= Date.now() : false;
      console.error("Inventory reservation attach diagnostic", {
        found: Boolean(before),
        status,
        expired,
        rowsWritten: result.rowsWritten
      });
      throw new Error(
        "Inventory reservation attach failed (found=" + Boolean(before) +
        ", status=" + status + ", expired=" + expired + ")."
      );
    }
  }

  async recordManualSale(quantity = 1, saleId, source = 'local') {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > INVENTORY_LIMIT) {
      throw new Error("Quantity must be a whole number between 1 and 40.");
    }
    if (typeof saleId !== "string" || !/^[A-Za-z0-9_-]{8,80}$/.test(saleId)) {
      throw new Error("A valid idempotency key is required.");
    }
    if (!["local", "payment_link"].includes(source)) {
      throw new Error("Source must be local or payment_link.");
    }
    const now = Date.now();
    return this.ctx.storage.transactionSync(() => {
      const prior = this.ctx.storage.sql.exec(
        "SELECT quantity, source FROM manual_sales WHERE id = ?",
        saleId
      ).toArray()[0];
      if (prior && (Number(prior.quantity) !== quantity || prior.source !== source)) {
        throw new Error("That idempotency key was already used for a different sale.");
      }
      if (!prior) {
        const row = this.ctx.storage.sql.exec(
          "SELECT COUNT(*) AS used FROM reservations WHERE status IN ('paid', 'reserved')"
        ).toArray()[0];
        if (Number(row.used) + quantity > INVENTORY_LIMIT) {
          throw new Error("Not enough Offinators remain in inventory.");
        }
        this.ctx.storage.sql.exec(
          "INSERT INTO manual_sales (id, source, quantity, created_at) VALUES (?, ?, ?, ?)",
          saleId,
          source,
          quantity,
          now
        );
        for (let i = 0; i < quantity; i++) {
          this.ctx.storage.sql.exec(
            "INSERT INTO reservations (id, session_id, status, expires_at, created_at) VALUES (?, NULL, 'paid', 0, ?)",
            "manual-" + saleId + "-" + i,
            now
          );
        }
      }
      const updated = this.ctx.storage.sql.exec(
        "SELECT COUNT(*) AS used FROM reservations WHERE status IN ('paid', 'reserved')"
      ).toArray()[0];
      return Math.max(0, INVENTORY_LIMIT - Number(updated.used));
    });
  }

  async release(reservationId) {
    this.ctx.storage.sql.exec(
      "UPDATE reservations SET status = 'released' WHERE id = ? AND status = 'reserved'",
      reservationId
    );
    await this.scheduleNextAlarm();
  }

  async complete(reservationId, sessionId) {
    // A verified Stripe success takes precedence over an earlier release event.
    // This also makes webhook retries and out-of-order delivery idempotent.
    this.ctx.storage.sql.exec(
      "UPDATE reservations SET status = 'paid', session_id = COALESCE(?, session_id) WHERE id = ? AND status IN ('reserved', 'released')",
      sessionId || null,
      reservationId
    );
    await this.scheduleNextAlarm();
  }

  async available() {
    const row = this.ctx.storage.sql.exec(
      "SELECT COUNT(*) AS used FROM reservations WHERE status IN ('paid', 'reserved')"
    ).toArray()[0];
    return Math.max(0, INVENTORY_LIMIT - Number(row.used));
  }

  async scheduleNextAlarm() {
    const row = this.ctx.storage.sql.exec(
      "SELECT MIN(expires_at) AS next_expiry FROM reservations WHERE status = 'reserved'"
    ).toArray()[0];
    if (row.next_expiry == null) {
      await this.ctx.storage.deleteAlarm();
    } else {
      await this.ctx.storage.setAlarm(Math.max(Date.now() + 1000, Number(row.next_expiry)));
    }
  }

  async alarm() {
    const now = Date.now();
    const due = this.ctx.storage.sql.exec(
      "SELECT id, session_id FROM reservations WHERE status = 'reserved' AND expires_at <= ?",
      now
    ).toArray();

    for (const reservation of due) {
      if (!reservation.session_id) {
        this.ctx.storage.sql.exec(
          "UPDATE reservations SET status = 'released' WHERE id = ? AND status = 'reserved'",
          reservation.id
        );
        continue;
      }

      try {
        // Never release stock based on a local timer alone. Confirm the Stripe
        // Checkout Session is actually expired before freeing its reservation.
        const response = await fetch(
          "https://api.stripe.com/v1/checkout/sessions/" + encodeURIComponent(reservation.session_id),
          { headers: { Authorization: "Bearer " + this.env.STRIPE_SECRET_KEY } }
        );
        if (!response.ok) throw new Error("Unable to verify checkout session.");
        const session = await response.json();

        if (session.status === "complete" && session.payment_status === "paid") {
          await this.complete(reservation.id, session.id);
        } else if (session.status === "expired" && session.payment_status !== "paid") {
          await this.release(reservation.id);
        } else {
          this.ctx.storage.sql.exec(
            "UPDATE reservations SET expires_at = ? WHERE id = ? AND status = 'reserved'",
            Date.now() + RESERVATION_RECHECK_MS,
            reservation.id
          );
        }
      } catch (error) {
        console.error("Inventory session verification failed; reservation retained.");
        this.ctx.storage.sql.exec(
          "UPDATE reservations SET expires_at = ? WHERE id = ? AND status = 'reserved'",
          Date.now() + RESERVATION_RECHECK_MS,
          reservation.id
        );
      }
    }
    await this.scheduleNextAlarm();
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";

    if (url.pathname === "/stripe-webhook" && request.method === "POST") {
      return handleStripeWebhook(request, env);
    }

    if (request.method === "OPTIONS") {
      if (!ALLOWED_ORIGINS.has(origin)) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (url.pathname === "/health" && request.method === "GET") {
      return json({ ok: true, service: "MOZERKI checkout" }, 200, origin);
    }

    if (url.pathname === "/admin/record-sale" && request.method === "POST") {
      if (!env.INVENTORY_ADMIN_SECRET ||
          request.headers.get("Authorization") !== "Bearer " + env.INVENTORY_ADMIN_SECRET) {
        return json({ error: "Unauthorized." }, 401);
      }
      if (!env.OFFINATOR_INVENTORY) return json({ error: "Inventory is not configured." }, 503);
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: "Send a JSON body with an optional quantity." }, 400);
      }
      const quantity = body?.quantity === undefined ? 1 : body.quantity;
      const saleId = request.headers.get("Idempotency-Key") || "";
      try {
        const available = await inventoryStub(env).recordManualSale(quantity, saleId, body?.source || "local");
        return json({ recorded: quantity, source: body?.source || "local", available }, 200);
      } catch (error) {
        return json({ error: error.message || "Unable to record local sale." }, 409);
      }
    }

    if (!ALLOWED_ORIGINS.has(origin)) return json({ error: "Origin not allowed." }, 403, origin);

    if (url.pathname === "/config" && request.method === "GET") {
      if (!env.STRIPE_PUBLISHABLE_KEY) return json({ error: "Checkout is not configured yet." }, 503, origin);
      return json({ publishableKey: env.STRIPE_PUBLISHABLE_KEY }, 200, origin);
    }

    if (url.pathname === "/create-checkout-session" && request.method === "POST") {
      if (env.EMBEDDED_CHECKOUT_ENABLED !== "true") {
        return json({ error: "Embedded checkout is not open yet." }, 503, origin);
      }
      if (
        !env.STRIPE_SECRET_KEY ||
        !env.STRIPE_PRICE_ID ||
        !env.STRIPE_SHIPPING_RATE_ID ||
        !env.OFFINATOR_INVENTORY
      ) {
        return json({ error: "Checkout is not configured yet." }, 503, origin);
      }

      const reservationId = crypto.randomUUID();
      const expiresAt = Date.now() + RESERVATION_LIFETIME_MS;
      const inventory = inventoryStub(env);

      try {
        const reserved = await inventory.reserve(reservationId, expiresAt);
        if (!reserved) return json({ error: "The TV Offinator is currently sold out." }, 409, origin);

        const params = new URLSearchParams();
        params.set("mode", "payment");
        params.set("allowed_payment_method_types[0]", "card");
        params.set("ui_mode", "embedded_page");
        params.set("redirect_on_completion", "if_required");
        params.set("expires_at", String(Math.floor(Date.now() / 1000) + SESSION_LIFETIME_SECONDS));
        params.set("return_url", "https://mozerki.com/shop.html?session_id={CHECKOUT_SESSION_ID}");
        params.set("line_items[0][price]", env.STRIPE_PRICE_ID);
        params.set("line_items[0][quantity]", "1");
        params.set("shipping_address_collection[allowed_countries][0]", "US");
        params.set("shipping_options[0][shipping_rate]", env.STRIPE_SHIPPING_RATE_ID);
        params.set("metadata[product]", "TV Offinator");
        params.set("metadata[fulfillment_type]", "US shipping");
        params.set("metadata[reservation_id]", reservationId);

        const session = await stripeRequest("checkout/sessions", env.STRIPE_SECRET_KEY, params);
        if (!session.client_secret) throw new Error("Stripe did not return an embedded checkout secret.");
        await inventory.attachSession(reservationId, session.id);
        return json({ clientSecret: session.client_secret }, 200, origin);
      } catch (error) {
        await inventory.release(reservationId);
        return json({
          error: error.message || "Unable to start checkout.",
          ...(error.stripeDetails ? { stripeError: error.stripeDetails } : {})
        }, 502, origin);
      }
    }

    if (url.pathname === "/session-status" && request.method === "GET") {
      const sessionId = url.searchParams.get("session_id") || "";
      if (!env.STRIPE_SECRET_KEY || !/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
        return json({ error: "Invalid checkout session." }, 400, origin);
      }
      try {
        const session = await stripeRequest("checkout/sessions/" + encodeURIComponent(sessionId), env.STRIPE_SECRET_KEY);
        if (
          session.status === "complete" &&
          session.payment_status === "paid" &&
          session.metadata?.reservation_id &&
          env.OFFINATOR_INVENTORY
        ) {
          await inventoryStub(env).complete(session.metadata.reservation_id, session.id);
        }
        return json({
          status: session.status,
          paymentStatus: session.payment_status
        }, 200, origin);
      } catch {
        return json({ error: "Could not verify payment status." }, 502, origin);
      }
    }

    if (url.pathname === "/inventory" && request.method === "GET") {
      if (!env.OFFINATOR_INVENTORY) return json({ error: "Inventory is not configured." }, 503, origin);
      return json({ available: await inventoryStub(env).available() }, 200, origin);
    }

    return json({ error: "Not found." }, 404, origin);
  }
};
