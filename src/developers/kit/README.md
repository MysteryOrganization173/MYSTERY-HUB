# Mystery Hub sandbox quickstart

Sign in at https://mysterybundlehub.com/developers/console, verify your phone, activate test access and create a test key. Inject MH_TEST_KEY from a server secret store. Set MH_INTENT to a unique purchase ID of 8–96 letters, digits, periods, underscores or hyphens. Never check either variable into source control. Each example uses the first available fictional package and a synthetic recipient. No real delivery or money is involved.

Run one example from this directory with Node 20+, Python 3.10+ or PHP 8 with curl.

    node start.mjs
    python3 start.py
    php start.php

The client reads current prices in pesewas, checks eligibility, submits and fetches the order. Save the returned ID. Reusing the intent with identical inputs retrieves the original purchase. Persist the submitted body alongside the intent in your application. Reconcile before changing it if pricing changes or the outcome is unclear. For 401 replace the key. For 409 inspect the original order and refreshed package. For 429 wait at least a minute. For transport failures and 503 back off and retry the exact request with the same intent. Never generate a fresh purchase ID to retry an uncertain submission.

In Postman import both JSON templates. Store the test key locally, set intent, copy the package version from GET packages, then copy the returned order ID into orderId. To test confirmation, add "scenario":"unverified" to an order with a new intent and use the default policy.

For outbound delivery, verify X-MH-Timestamp and X-MH-Signature over the original bytes with the endpoint secret. Compare event.environment with your configuration and record the event ID in a durable unique index in the same transaction as your update. Respond with 2xx after saving. Expect duplicate or out-of-order events and recheck order status. Inspect simulated events in the console when delivery is disabled.
