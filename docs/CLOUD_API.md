# JenderalCode Cloud API (v1)

Contract between **JenderalCode Desktop** and **JenderalRouter** (the gateway at
`https://chat.jenderalpanel.com`) for accounts, prepaid plans and payments, so
that a user signs up with Google, buys a plan and uses the model entirely from
the desktop app. Inference itself is the router's existing OpenAI-compatible
API (`/v1/chat/completions`, `/v1/models`) with the device token as the API key.

Both repositories are public: no secrets, hosts or keys in either.

## 1. Concepts

- **Cloud account**: a router user created (or found) by the desktop Google
  sign-in. Accounts created this way have `billing = "prepaid"`: they can only
  call inference while they hold an active **pass**. Existing users keep
  `billing = "standard"` (the router's normal quotas); an admin can change it.
- **Device token**: an ordinary router API key (`jr-…`) issued to one desktop
  install (`name = "JenderalCode Desktop · <device name>"`, `kind = "desktop"`).
  It authenticates both inference and the `/api/desktop/*` endpoints below
  (`Authorization: Bearer jr-…`). Signing out revokes it.
- **Plan**: something to buy. v1 ships one plan:

  | code | name | price | requests | valid for | models | hidden cost cap |
  |---|---|---|---|---|---|---|
  | `daily-400` | Harian 400 | Rp10.000 | 400 | 24 h from payment | `irham-model-flash` | US$0.45 |

  Plans live in a `plans` table (admin-editable); the cost cap is never sent
  to clients.
- **Free tier**: every prepaid account gets a pass with `plan_code =
  "free-daily"` for the current day (00:00–24:00 in the router's time zone,
  WIB), created when first needed (account, `/v1/models`, inference). Default
  100 requests of `irham-model-flash` (router setting
  `cloud_free_daily_requests`, `0` turns it off), with a hidden cost cap in the
  same ratio as the paid plan. It is listed in `passes` like any other pass.
  Unsoed emails (`@unsoed.ac.id`, `@mhs.unsoed.ac.id`) get 400 by default
  (`cloud_free_daily_requests_unsoed`).
- **One device at a time (free tier)**: when an account without a usable paid
  pass sends an inference request from one device token while another of its
  device tokens was active in the last 2 minutes (a request started or
  finished), the later device is signed out: its token is revoked and the
  request gets HTTP 401 `{"error":{"type":"authentication_error","code":
  "device_conflict","message":"…"}}` with a warning not to share the account.
  The device already working is not interrupted. Unsoed emails and accounts
  with a paid pass are exempt. The desktop shows the warning in chat, forgets
  the token and offers "Sign in again".
- **Order**: one payment attempt for a plan (SumoPod QRIS). Paying it creates a pass.
- **Pass**: `requests_total`, `requests_used`, `cost_cap_usd`, `cost_used_usd`,
  `models`, `starts_at`, `expires_at`. Passes stack: a request draws from the
  active pass that expires first. A pass is used up when its requests or its
  cost cap run out, whichever comes first.

### Metering rules (router)

- Before forwarding an inference request from a prepaid user, the router
  **reserves** one request on the first usable pass (atomic
  `requests_used < requests_total AND cost_used_usd < cost_cap_usd AND
  expires_at > now AND model allowed`). No usable pass → HTTP 402,
  `{"error":{"type":"insufficient_quota","code":"no_active_pass","message":"…"}}`
  (OpenAI error shape; `/v1/messages` uses the Anthropic error shape).
- Model not covered by any active pass → 403 `model_not_allowed`.
- When the request finishes: success (upstream 2xx and a response/stream that
  completed) keeps the reservation and adds the request's cost to
  `cost_used_usd`; failure (upstream error, nothing streamed, client cancelled
  before the first token) releases the reservation.
- Cost = tokens × the model's `price_in_per_1m` / `price_out_per_1m`, so those
  prices must be set for every sold model.

## 2. Desktop sign-in (Google, loopback + PKCE)

Google does not allow OAuth inside an embedded webview, so the desktop uses the
system browser and a loopback redirect, mediated by the router (the Google
client secret stays on the router; the router's existing Google OAuth client
and `https://<router>/google/callback` redirect URI are reused).

1. Desktop creates `verifier` (43–128 chars, RFC 7636), `challenge =
   BASE64URL(SHA256(verifier))`, a random `state`, and listens on
   `127.0.0.1:<port>` (random free port).
2. Desktop opens in the system browser:
   `GET /desktop/login?port=<port>&state=<state>&code_challenge=<challenge>&code_challenge_method=S256&device=<urlencoded device name>`
3. Router validates the parameters (port 1024–65535, state 16–128 URL-safe
   chars, S256 only), stores them in a short-lived (10 min) HttpOnly cookie
   bound to the OAuth state, and redirects to Google (`prompt=select_account`).
4. `/google/callback` recognises the desktop flow by the cookie. Any verified
   Google email is accepted (the Unsoed-only rule stays for the web login).
   Unknown email → new user, role `member`, `billing = "prepaid"`.
5. Router creates a one-time **auth code** (random, stored hashed, 5 min TTL,
   bound to user, challenge, device name) and redirects to
   `http://127.0.0.1:<port>/callback?code=<code>&state=<state>`.
   On error: `http://127.0.0.1:<port>/callback?error=<code>&error_description=<text>&state=<state>`.
6. Desktop checks `state`, answers the browser with a small "signed in, return
   to JenderalCode" page, and exchanges the code:

`POST /api/desktop/token`
```json
{ "code": "…", "code_verifier": "…" }
```
→ `200`
```json
{
  "token": "jr-…",
  "account": { …Account… }
}
```
Errors: `400 invalid_grant` (unknown, used or expired code, verifier mismatch).
Codes are single-use; the endpoint is rate limited per IP.

## 3. Endpoints (all `Authorization: Bearer <device token>`, JSON)

Errors use `{"error": {"code": "…", "message": "…"}}` with these codes:
`unauthorized` (401: missing, revoked or non-desktop token), `not_found`,
`invalid_request` (400), `plan_unavailable` (409), `payment_unavailable` (503:
payment gateway not configured or failing), `rate_limited` (429).

### `GET /api/desktop/account`
```json
{
  "user": { "id": 12, "email": "a@gmail.com", "name": "A", "billing": "prepaid" },
  "passes": [ …Pass… ],             // active ones, soonest expiry first
  "requests_left": 312,               // sum over active passes
  "expires_at": "2026-12-12T07:05:00Z" // latest expiry among active passes, or null
}
```
`Pass`:
```json
{ "id": 3, "plan_code": "daily-400", "plan_name": "Harian 400",
  "requests_total": 400, "requests_used": 88, "models": ["irham-model-flash"],
  "starts_at": "…", "expires_at": "…", "exhausted": false }
```
`exhausted` is true when the hidden cost cap was reached (the pass shows as used up).

### `GET /api/desktop/plans`
```json
{ "plans": [ { "code": "daily-400", "name": "Harian 400",
  "description": "400 request · berlaku 24 jam", "price_idr": 10000,
  "requests": 400, "duration_hours": 24, "models": ["irham-model-flash"] } ] }
```

### `GET /api/desktop/usage`
This month's usage of the account (month and days in the router's `JR_TZ`, WIB),
all requests of the user (failed ones included, counted in `errors`). No cost.
```json
{ "month": "2026-12", "from": "2026-12-01", "to": "2026-12-11",
  "days": [ { "date": "2026-12-01", "requests": 12, "errors": 0,
              "tokens_in": 48210, "tokens_out": 3120 }, … ],   // every day from..to
  "models": [ { "model": "irham-model-flash", "requests": 140,
                "tokens_in": 512000, "tokens_out": 40100 } ],  // most used first
  "totals": { "date": "", "requests": 140, "errors": 2,
              "tokens_in": 512000, "tokens_out": 40100 } }
```

### `POST /api/desktop/orders`
```json
{ "plan_code": "daily-400" }
```
→ `201`
```json
{
  "order": {
    "id": "JC-20261211-8F3K2Q",      // also the SumoPod order_id
    "plan_code": "daily-400",
    "amount_idr": 10000,
    "status": "pending",              // pending | paid | failed | expired
    "qris": "00020101021226…",        // QRIS payload to render as a QR code
    "payment_url": "https://…",       // hosted page, fallback (opened in the browser)
    "expires_at": "…",
    "created_at": "…",
    "paid_at": null
  }
}
```
At most 3 pending orders per user (older ones are expired first).

### `GET /api/desktop/orders/{id}` → `{ "order": Order }` (own orders only)

The desktop polls this every 3 s while the QR is shown. When the router has not
heard a webhook for a pending order older than 30 s it may ask SumoPod for the
status itself.

### `GET /api/desktop/orders` → `{ "orders": [Order] }` (latest 20, `qris` omitted)

### `POST /api/desktop/logout` → `204`; revokes the calling device token.

## 4. SumoPod (router only)

Settings (super admin, secrets encrypted like provider credentials):
`sumopod_base_url` (default the sandbox `https://api-pay-sandbox.sumopod.com`),
`sumopod_api_key` (`X-Api-Key`), `sumopod_webhook_secret` (`whsec_…`).

- Create: `POST {base}/api/v1/payments` with `order_id`, `amount`,
  `currency: "IDR"`, `payment_method_type_code: "QRIS"`; keep SumoPod's payment
  id, `payment_code` (→ `qris`), `payment_link_url` (→ `payment_url`) and expiry.
  The price includes the gateway fee (the customer pays exactly `price_idr`).
- Webhook: `POST /api/billing/sumopod/webhook`. Verify the Svix signature
  (`svix-id`, `svix-timestamp`, `svix-signature`; HMAC-SHA256 over
  `"{id}.{timestamp}.{raw body}"` with the base64 secret after `whsec_`;
  accept any `v1,` signature; reject timestamps more than 5 min off) before
  parsing. Events: `payment.completed` → order `paid` + create the pass, in one
  transaction, only if the order is `pending` and `amount` matches (idempotent:
  replays return 200 and change nothing); `payment.failed` → `failed`;
  `payment.expired` → `expired`. Always answer 2xx quickly for verified events.

## 5. Desktop behaviour

- Settings → **Akun** (and a sidebar entry): "Masuk dengan Google", the
  account card (requests left, expiry), plans with a Buy button, the QR dialog
  (QR rendered locally from `qris`, amount, countdown, status polling, "open
  payment page" fallback), order history, sign out.
- The account page also shows this month's usage (`cloud_usage`): totals,
  a requests-per-day bar chart with a table view, and requests per model.
- After sign-in the app adds or updates a provider **"JenderalCode Cloud"**
  (OpenAI-compatible, `<router>/v1`, the device token in the credential store,
  model `irham-model-flash`). Signing out deletes the credential and the
  provider's token.
- A 402 `no_active_pass` from the provider is shown in chat with a "Beli paket"
  action that opens the Akun page.
- The router URL is fixed in the app (`cloud::CLOUD_URL`), like the relay.
