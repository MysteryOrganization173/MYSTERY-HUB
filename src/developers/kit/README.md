# Mystery Hub sandbox quickstart

Sign in at https://mysterybundlehub.com/developers/console, verify your phone, activate test access and create a test key. Inject MH_TEST_KEY from a server secret store. Set MH_INTENT to a unique purchase ID of 8–96 letters, digits, periods, underscores or hyphens. Never check either variable into source control. Each example uses the first available fictional package and a synthetic recipient. No real delivery or money is involved.

Run one example from this directory with Node 20+, Python 3.10+ or PHP 8 with curl.

    node start.mjs
    python3 start.py
    php start.php

The client reads current prices in pesewas, checks eligibility, submits and fetches the order. Save the returned ID. Reusing the intent with identical inputs retrieves the original purchase. Persist the submitted body alongside the intent in your application. Reconcile before changing it if pricing changes or the outcome is unclear. For 401 replace the key. For 409 inspect the original order and refreshed package. For 429 wait at least a minute. For transport failures and 503 back off and retry the exact request with the same intent. Never generate a fresh purchase ID to retry an uncertain submission.

In Postman import both JSON templates. Store the test key locally, set intent, copy the package version from GET packages, then copy the returned order ID into orderId. To test confirmation, add "scenario":"unverified" to an order with a new intent and use the default policy.

For outbound delivery, verify X-MH-Timestamp and X-MH-Signature over the original bytes with the endpoint secret. Compare event.environment with your configuration and record the event ID in a durable unique index in the same transaction as your update. Respond with 2xx after saving. Expect duplicate or out-of-order events and recheck order status. Inspect simulated events in the console when delivery is disabled.

## Recipient decisions

The public simulator needs no key. These downloads use the authenticated Test API and virtual credit. Use a server-side Bearer key. The default account budget is 30 requests per minute across keys in an environment and may be lower. Additional traffic limits apply.

1. Get the current package and version. POST recipients/check using the same recipient and package as the purchase. A check never charges. Stop on verification_unavailable, eligibility_unknown or ineligible. An unavailable check provides no permission to send.
2. For a strict checkout set policy to verified_only. For explicit consent use confirm_unverified. Try this Test body on POST orders with a fresh Idempotency-Key, adjusting the version to the current offer.

       {"package_id":"test_001","version":1,"recipient":"0241234567","scenario":"unverified","policy":"confirm_unverified"}

3. On confirmation_required show the customer the total and the possibility of several days of delay. Only after acceptance, POST orders/{orderId}/confirm with no body within five minutes. Use the returned id. An expired or changed quote requires a fresh price and consent. No funds are held before confirmation.
4. Use accept_delayed only if your customer has already agreed, the account permits it and the route supports it. A request may tighten the account policy. A reservation reduces spendable funds. While next_action is check_status or await_reconciliation, read GET orders/{orderId} with increasing intervals. Preserve the original intent even across restarts. A timeout or long delay does not establish failure.
5. Compare GET transactions, GET events and GET balance against the order. Check both available and reserved movement. Count a debit, release, refund or linked correction only once. Escalate inconsistent observations with the request and order IDs. Never refund a pending delivery based on elapsed time alone.

## Commercial boundary

Live needs independent activation, current terms, a separate key and a qualified supplier product. No commercial product is qualified in this release. Never send scenario on Live. Check account restrictions and limits in the console. An approved deposit credits purchasing funds after reconciliation. A screenshot, browser redirect or pending payment is insufficient. Wait for verified settlement before spending. If a deposit or reversal is disputed, retain the original reference and seek review. Avoid new transfers while a claim is unresolved.

For webhook receivers allow five minutes of clock skew. Acknowledge only after durable processing. Retry delivery can occur up to five attempts per delivery cycle. A manual replay may repeat an event ID. Preserve deduplication across secret rotation.
