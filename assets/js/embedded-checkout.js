(() => {
  // Replace YOUR-SUBDOMAIN with the workers.dev subdomain shown by Cloudflare.
  const API_BASE = "https://mozerki-checkout.seth-soileau1234.workers.dev";
  const root = document.getElementById("mozerki-checkout");
  if (!root) return;

  const status = document.getElementById("checkout-status");
  const mount = document.getElementById("stripe-checkout");
  const button = document.getElementById("checkout-start");
  let embeddedCheckout;

  function setStatus(message, isError = false) {
    status.textContent = message;
    status.classList.toggle("checkout-error", isError);
  }

  function configured() {
    return API_BASE.startsWith("https://") && !API_BASE.includes("YOUR-SUBDOMAIN");
  }

  async function verifyReturn() {
    const sessionId = new URLSearchParams(window.location.search).get("session_id");
    if (!sessionId) return false;
    setStatus("Verifying your payment with Stripe…");
    try {
      const response = await fetch(API_BASE + "/session-status?session_id=" + encodeURIComponent(sessionId));
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to verify payment.");
      if (result.status === "complete" && result.paymentStatus === "paid") {
        root.classList.add("checkout-complete");
        mount.hidden = true;
        button.hidden = true;
        setStatus("Payment confirmed. Thank you for supporting MOZERKI.");
        window.history.replaceState({}, document.title, window.location.pathname + "#payment");
      } else {
        setStatus("The checkout wasn't completed. You can try again below.", true);
      }
    } catch (error) {
      setStatus("We couldn't verify the payment yet. Please contact seth@mozerki.com before trying again.", true);
    }
    return true;
  }

  async function startCheckout() {
    if (!configured()) {
      setStatus("Embedded checkout is being connected. Please check back soon.", true);
      return;
    }
    button.disabled = true;
    button.textContent = "Loading secure checkout…";
    setStatus("Connecting securely to Stripe…");
    try {
      const configResponse = await fetch(API_BASE + "/config");
      const config = await configResponse.json();
      if (!configResponse.ok || !config.publishableKey) throw new Error(config.error || "Checkout configuration is incomplete.");

      const stripe = Stripe(config.publishableKey);
      embeddedCheckout = await stripe.initEmbeddedCheckout({
        fetchClientSecret: async () => {
          const response = await fetch(API_BASE + "/create-checkout-session", { method: "POST" });
          const data = await response.json();
          if (!response.ok || !data.clientSecret) throw new Error(data.error || "Unable to start checkout.");
          return data.clientSecret;
        }
      });
      mount.hidden = false;
      embeddedCheckout.mount("#stripe-checkout");
      button.hidden = true;
      setStatus("Secure checkout is ready.");
    } catch (error) {
      setStatus(error.message || "Checkout could not be loaded. Please try again later.", true);
      button.disabled = false;
      button.textContent = "Load secure checkout";
    }
  }

  button.addEventListener("click", startCheckout);

  if (!configured()) {
    setStatus("Secure embedded checkout is being connected to MOZERKI.");
    button.disabled = true;
    button.textContent = "Checkout setup in progress";
  } else {
    button.disabled = false;
    button.textContent = "Start secure checkout";
    verifyReturn().then((hasSession) => {
      if (!hasSession) setStatus("Select Start secure checkout to enter payment details securely on this page.");
    });
  }
})();
