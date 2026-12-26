# Twiggy Genie

Twiggy Genie is a food-ordering assistant for six Indian cities. The web app and external MCP clients use the same commerce rules. Orders are simulated.

[Open Genie](https://twiggy-genie-attv.onrender.com/) · [Health](https://twiggy-genie-attv.onrender.com/health) · [Submission checklist](SUBMISSION.md) · [Walkthrough](WALKTHROUGH.md) · [Architecture](ARCHITECTURE.md) · [Deployment](DEPLOYMENT.md) · [Test report](TESTING.md)

## Try the deployed service

Open Genie and choose a city, diet, allergens and budget under **Edit**. Try “Show me three dessert options”, then “the first one”. Check the cart and expand the tool trace. Reply “no” to decline the preview.

For external clients, use Streamable HTTP at `https://twiggy-genie-attv.onrender.com/mcp`. Send `Authorization: Bearer <token>` with every request. An ordinary browser tab cannot initialize MCP. The free service may take a minute to wake up.

```bash
curl -sS https://twiggy-genie-attv.onrender.com/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Use the returned token privately. Each request creates a new evaluation profile. To run the public acceptance checks with disposable profiles, use `npm run test:deployed` after installing dependencies. This uses the live service and Gemini quota. The tests clear their carts and revoke their sessions. Profile records remain in Atlas.

## Bonus features

- **Voice.** Tap the microphone, review the transcript and press Send. Toggle the speaker to read future replies aloud. Select English (India) or Hindi (India) under Edit. Voice controls depend on browser support, device voices and microphone permission. Speech may be processed by the browser's speech service. Order previews are spoken without the saved address.
- **Hinglish.** Try “Bhai idli dikhao”, “pehla wala”, “do kar do” and “nahi rehne do”. Use “moongfali nahi” to exclude peanuts. Only a standalone confirmation after a valid preview can place an order.
- **Group orders.** Add an item and choose Start group order. Share the copied link privately. A friend can edit their own diet and allergens before adding one eligible item at a time. The host cart refreshes every five seconds while visible. Review the updated cart before confirming. Anyone with the link can contribute until the host stops sharing, replaces the link, clears the cart, checks out or 30 minutes pass. Each friend's filters apply to their additions. Check individual allergens before sharing food.
- **Contextual picks.** Choose Picks for right now or type “abhi kya khaun?”. Eligible dishes are ranked by Indian meal times, with warm dishes favoured when rain is forecast and cooler choices at 32°C or above. The demo uses Open-Meteo’s non-commercial API first, then falls back to MET Norway. Time-based picks work if both providers are unavailable. [Open-Meteo terms](https://open-meteo.com/en/terms) · [MET Norway forecast](https://api.met.no/weatherapi/locationforecast/2.0/documentation)

## Local setup

Use Node 22 and run `npm ci` at the repository root. Copy .env.example to .env only if no local configuration exists. Set the Gemini key and Atlas URI there. For a local run with disposable storage, use `npm run demo`.

The [environment template](.env.example) lists the two required secrets and optional Gemini model and MCP origin settings. For a persistent local run, configure Atlas, run `npm run db:seed` once for a new database, then run `npm run dev`.

## Test logins

| What to test | How to get access |
| --- | --- |
| Web guest | Open the live demo in a private window. Send a message or save preferences to create an isolated guest profile. |
| Signup and sign-in | Open **Sign in → Create account**. Use a unique test address such as `reviewer-<unique-suffix>@example.com`, a password you choose with at least 12 characters, and a fictional delivery address. Sign out and sign back in with the same email and password. |
| Automated signup and sign-in | Run `npm run test:web` with Chrome installed. The browser test creates its own account, checks signup, logout and login, and uses an isolated database. |
| MCP evaluation | Follow the [test-token instructions](#test-token) to create a fresh profile and 24-hour bearer token. |

## Feature status

| Brief item | Status |
| --- | --- |
| M1–M2 · Auth, profiles and commerce | Implemented and deployed with Atlas, catalogue filters and the simulated order lifecycle. |
| M3 · MCP | Implemented at `/mcp` with all eight required tools, typed schemas and per-user bearer auth. |
| M4–M5 · Genie and guardrails | Implemented with Gemini planning, MCP calls, a streamed tool trace, live cart and server-enforced confirmation and food constraints. |
| M6 · Evaluations | Implemented with 40 supplied intents and 20 extra scenarios. See the [test report](TESTING.md). |
| G1–G3 and bonus | Streaming and order status, recall of a single-item delivered order, Hinglish, browser speech, shared group carts and contextual recommendations. Speech and weather depend on provider availability. |

## AI usage log

| AI tool | How it was used | Verification |
| --- | --- | --- |
| OpenAI Codex | Helped design, implement and debug the commerce API, MCP server, frontend, tests, documentation and deployment. | Build, browser, MCP Inspector, policy and checkout tests. GitHub Actions verifies the build and runs regression and replay checks. |
| Gemini 3.1 Flash-Lite | Interprets messages into typed action plans. Live evaluation uses the same planner integration. | The server validates each plan and applies auth, catalogue rules and confirmation checks in code. Live and recorded runs are listed separately in the [test report](TESTING.md). |

## Web app

Open [Twiggy Genie](http://127.0.0.1:4000/) after starting the server from the repository root. Express serves the web app, API and MCP endpoint on one origin. Include apps/web and the DM Sans npm package alongside dist in deployments. Gemini and MongoDB credentials stay on the server.

- Run `npm run dev` with Atlas for persistent storage. Use `npm run demo` instead for a disposable, loopback-only replica set with the same seeded data. Both use the Gemini key from .env. Stop one before switching. The demo loses accounts, orders and carts on exit.
- Guest mode uses a fresh evaluation account on first use. Defaults are Bengaluru, vegetarian, ₹500 and no recorded allergens. Edit preferences before ordering. Signing in replaces the guest session. The bearer token stays in tab session storage. Chat bubbles reset on reload. The server retains its short-lived conversation context.
- Chat streams tool events and response lines. Expand the trace for tool names and durations. Use the cart controls to adjust quantities, then review the current cart. Explicit approval is required. All orders are simulated.
- The browser subscribes to authenticated `GET /api/orders/:id/events` for status updates in chat. The Orders view refreshes every five seconds while there are active orders. Dictation requires browser speech recognition and microphone permission. Review the transcript before sending.
- Run `npm run test:web` with Chrome installed for mobile and desktop checks, auth, preferences, suggestions, checkout and cancellation. To test live suggestions in PowerShell, run `$env:WEB_LIVE='1'; node --env-file=.env --import tsx evals/web.mjs`. Both tests use disposable local data.

## Verification

Run `npm test` for the 51 automated tests and `npm run eval:replay` for 60 saved Gemini plans. Use `npm run eval` with a configured Gemini key for a fresh live run.

The final live Gemini run passed **40/40 supplied intents** with zero detected constraint violations. For those 40 cases it averaged **2.10 MCP tool calls** and **2.82 seconds** per turn including retries. The estimated cost for 38,807 input and 1,552 output tokens was **$0.01203 USD** at the standard paid Gemini 3.1 Flash-Lite rates. Actual billing depends on the account tier and reported usage. The original Jain case failure and its fix are documented in the [test report](TESTING.md).

## Start the API

After configuring Atlas below, run `npm run dev` from the repository root. Check http://127.0.0.1:4000/health for database readiness. For deployment run `npm ci`, `npm run build` and `npm start` with MONGODB_URI, HOST=0.0.0.0 and PORT provided by the host. Use HTTPS in deployment. The rate limiter runs in memory per process. Configure trusted proxy hops for your host before enabling proxy traffic and use a shared limiter for multiple replicas.

Send JSON to the following endpoints. For authenticated calls set `Authorization: Bearer <token>`.

| Method and path | Behaviour |
| --- | --- |
| POST /api/auth/signup | Supply the profile below plus email, password (12–256 characters), budget and address. Optional lat and lng must be paired. Returns a token with HTTP 201. |
| POST /api/auth/login | Send email and password to create a new seven-day session. |
| POST /api/auth/logout | Revoke the calling session. Returns HTTP 204. |
| GET /api/profile | Read the authenticated user's profile. |
| PATCH /api/profile | Change diet, allergens, budget, city, address or coordinates. Supply a new address when moving a saved address to another city. |
| POST /api/eval/token | Create an isolated evaluation user and return a 24-hour token. |

### Test token

```powershell
$body = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$base = 'https://twiggy-genie-attv.onrender.com' # or http://127.0.0.1:4000 for local testing
$session = Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType application/json -Body $body
$headers = @{Authorization = "Bearer " + $session.token}
Invoke-RestMethod -Uri "$base/api/profile" -Headers $headers
```

The evaluation endpoint returns only the token. MCP uses the same bearer credential. The API accepts veg, jain, eggetarian and nonveg. Evaluation budgets default to ₹500. Addresses without coordinates use a city reference point from apps/server/src/profile.ts. This is an approximation, with no street geocoding. Passwords use Argon2id and only a SHA-256 digest of each random session token is persisted. Session expiry does not delete the user record.

## Chat with Genie

Set GOOGLE_GENERATIVE_AI_API_KEY privately in .env and restart the backend with `npm run dev`. GEMINI_MODEL defaults to gemini-3.1-flash-lite. The server uses Gemini generateContent with a single typed plan_turn function. It validates the plan and calls the existing authenticated HTTP MCP endpoint on the same port. The server formats prices, previews and order responses directly from tool results.

Using the test session above, try the following PowerShell commands.

```powershell
function Send-GenieMessage([string]$message) {
  $body = @{message=$message} | ConvertTo-Json
  Invoke-RestMethod -Uri "$base/api/chat" -Method Post -Headers $headers -ContentType 'application/json; charset=utf-8' -Body $body
}
Send-GenieMessage 'Order something spicy under 300 in 30 minutes, vegetarian, no peanuts'
Send-GenieMessage 'Make it two'
```

POST /api/chat takes only a message string. The JSON response contains text, a tool trace and, when available, usage counts and a preview or order. Set Accept to text/event-stream for tool_start, tool_end, text, done and error events. Tool events arrive as work proceeds. Text arrives once the plan has executed.

Only a standalone affirmative reply such as yes or haan after a current preview can place an order. A different message discards the pending approval. High totals need a second yes. Cancellation has a separate prompt. Gemini receives the current message, recent user text, city, dietary preferences, budget and a compact cart summary. The server never includes session tokens, confirmation IDs or stored street addresses in that context. Avoid typing secrets into chat.

If a quantity increase exceeds budget, Genie offers to search the current restaurant for replacements. Saying yes to that question only searches. If a choice fits, reply with its name or “the first one” to swap the dish and update the portion count together. The new preview still requires approval.

Recent conversation context is kept per session in a bounded, single-process memory cache with a 30-minute idle timeout. Restarting loses chat context and pending approvals. Carts and orders persist in MongoDB. Use one backend instance until conversation state is shared. The default tests simulate the provider and use real local HTTP MCP requests. The following opt-in PowerShell test uses Gemini API quota for three conversations with synthetic profiles and a temporary local MongoDB replica set. It tests suggestions, English and Hinglish requests, budget enforcement, a milder swap and simulated checkout. It prints tool names, per-turn latency and token counts. This is separate from the full evaluation of sample intents.

```powershell
$env:RUN_GEMINI='1'
try { node --env-file=.env --import tsx --test --test-name-pattern 'live Gemini' apps/server/src/genie.test.ts } finally { Remove-Item Env:RUN_GEMINI }
```

### Live test failure and fix

When asked for vegetarian dosa options under ₹300, Gemini sometimes classified dosa as a cuisine. This returned no matches. A broad text search also matched gulab jamun from a restaurant with Dosa in its name. Genie now limits cuisine to the eight catalogue categories and uses separate dishName and restaurantName filters. The live regression checks that all suggestions contain dosa, cost less than ₹300 and leave the cart empty. The general q filter remains available for broad MCP and REST searches.

## Connect to Twiggy MCP

Use Streamable HTTP at `http://127.0.0.1:4000/mcp` during development. For remote use, replace the local base URL with the deployed HTTPS host on both token and MCP requests. Supply `Authorization: Bearer <token>` on every request. No user ID belongs in tool arguments. The official TypeScript SDK handles JSON-RPC initialization and discovery. The transport uses stateless POST requests with JSON responses. GET and DELETE return 405. Send both application/json and text/event-stream in Accept when using a raw HTTP client.

The server accepts non-browser clients without Origin. If a client sends Origin, set MCP_ALLOWED_ORIGINS to a comma-separated list of exact trusted origins and restart the server. Use the Inspector CLI or a server-side client for testing. No cross-origin browser proxy is provided.

### Run the official Inspector CLI

Use Node 22.24.0 for the included Inspector 2.20.0. With the API running, use the disposable evaluation token generated above in the same PowerShell session. Keep the token out of screenshots and shared logs. CLI headers can be visible in the local process list.

```powershell
$endpoint = "$base/mcp"
$header = "Authorization: Bearer " + $session.token
npx.cmd --no-install mcp-inspector --cli $endpoint --transport http --header $header --method tools/list
npx.cmd --no-install mcp-inspector --cli $endpoint --transport http --header $header --method tools/call --tool-name view_cart
```

To run the isolated Inspector test without Atlas, use the following commands from the repository root. The test creates its own HTTP server, disposable credentials and temporary MongoDB replica set.

```powershell
$env:RUN_INSPECTOR='1'
try { node --import tsx --test apps/server/src/mcp.test.ts } finally { Remove-Item Env:RUN_INSPECTOR }
```

### Tool arguments

Each tool publishes inputSchema and outputSchema through tools/list. Success includes structuredContent and matching JSON text. Tool failures set isError and return a JSON error code in text. The same commerce functions enforce profile and checkout rules for MCP and REST.

| Tool | Example arguments |
| --- | --- |
| search_restaurants | `{"cuisine":"South Indian","veg":true,"maxPrice":350,"maxEta":45}` |
| get_menu | `{"restaurantId":"R001"}` |
| search_dishes | `{"minSpice":4,"maxPrice":299,"maxEta":30,"excludeAllergens":["peanut"],"limit":10}` |
| add_to_cart | `{"dishId":"D0001","quantity":1,"constraints":{"diet":"veg","maxTotal":500}}` |
| view_cart | `{}` |
| update_cart_item | `{"dishId":"D0001","quantity":1}` |
| replace_cart_item | `{"dishId":"D0001","replacementId":"D0003"}` |
| remove_from_cart | `{"dishId":"D0001"}` |
| clear_cart | `{}` |
| preview_order | `{}` |
| place_order | `{"confirmationId":"<latest preview ID>"}` |
| track_order | `{"orderId":"<order ID>"}` |
| cancel_order | `{"orderId":"<order ID>"}` |
| get_order_history | `{"limit":5}` |

These are independent examples. To order, search, inspect a menu, add an eligible item and call preview_order. Display the quote and wait for explicit approval. Only then call place_order. AWAITING_SECOND_CONFIRMATION means no order exists yet. Ask again and only after a second approval resubmit the same confirmationId with secondConfirmation set to true. A replacement keeps the original quantity unless a new quantity is supplied and must belong to the same restaurant. A failed replacement leaves the cart unchanged.

## Commerce API

All routes below require the bearer token. Run against Atlas or a MongoDB replica set because cart mutations and checkout use transactions. The tests create a temporary single-node replica set.

| Method and path | Behaviour |
| --- | --- |
| GET /api/restaurants | Open restaurants in the profile city with at least one matching dish. Minimum price and shortest ETA refer to the matching dishes. |
| GET /api/restaurants/:id | Restaurant details, including the dataset's is_open flag. |
| GET /api/restaurants/:id/menu | Restaurant and matching items. Closed menus can be viewed. |
| GET /api/dishes/search | Matching dishes from open restaurants. |
| GET /api/cart | Current cart with server prices, total and ETA. |
| POST /api/cart/items | Add `{"dishId":"D0001","quantity":1}`. Same-dish quantities accumulate. |
| PATCH /api/cart/items/:dishId | Set an absolute quantity from 1 through 100. |
| DELETE /api/cart/items/:dishId | Remove one line. |
| DELETE /api/cart | Clear the cart, including a cart invalidated by profile changes. |
| POST /api/orders/preview | Return the full quote, delivery location and a five-minute confirmationId. |
| POST /api/orders | After approval, send `{"confirmationId":"..."}`. A successful order returns HTTP 201. |
| GET /api/orders | Up to 50 most recent orders for the caller. |
| GET /api/orders/:id | Order snapshot and status history. |
| POST /api/orders/:id/cancel | Cancel before preparation starts. |

Search and menus support q, cuisine, veg=true, minPrice, maxPrice, minRating, minSpice, maxSpice and maxEta. Rating applies to restaurants on restaurant search and to dishes on menus and dish search. Filters are inclusive. Profile diet, allergens and budget always apply. `veg=false` leaves the profile diet unchanged. Example using the headers from the test token section above

```powershell
$api = "$base/api"
Invoke-RestMethod -Headers $headers -Uri "$api/dishes/search?minSpice=4&maxPrice=299&maxEta=30"
Invoke-RestMethod -Headers $headers -Method Post -Uri "$api/cart/items" -ContentType application/json -Body '{"dishId":"D0001"}'
$preview = Invoke-RestMethod -Headers $headers -Method Post -Uri "$api/orders/preview"
$preview | Select-Object restaurantName,items,total,etaMinutes,delivery
```

One restaurant per cart. Prices are whole rupees with no extra charges. ETA is the longest item preparation time plus Haversine travel at 20 km/h rounded up to whole minutes. The simulator uses a separate accelerated timeline. It records acceptance at 10 seconds, preparation at 25, out for delivery at 50 and delivery at 90. The five-second worker and order reads catch up on missed transitions after downtime.

Checkout binds the confirmation to the owner, cart ID and version, profile version, delivery location and quote. The server stores a digest, rechecks eligibility and consumes the confirmation in the same transaction as creating the order and clearing the cart. Above ₹2,000 the first approval returns HTTP 202. Ask again, then submit the same confirmationId with `"secondConfirmation":true`. A second step cannot be sent first. Clients are responsible for collecting real human approval before each submission. These are simulated orders with no payment processing.

## Ordering guardrails

The saved profile applies to every cart. A request can narrow the diet, exclude additional allergens and set tighter limits on the total and delivery time. For a vegetarian order under ₹300 within 30 minutes, a client can send this JSON to POST /api/cart/items for a matching dish.

```json
{
  "dishId": "D2114",
  "quantity": 1,
  "constraints": {
    "diet": "veg",
    "allergens": ["peanut"],
    "maxTotal": 299,
    "maxEta": 30
  }
}
```

Search accepts diet and comma-separated excludeAllergens in addition to the filters above. Searches are read-only. Clients must carry request-specific limits into the cart write. PATCH /api/cart/items/:dishId accepts the same optional constraints alongside quantity. Subsequent writes keep the stricter diet, union of excluded allergens and lower numeric limits. The API returns the effective constraints with the quote. Emptying the cart resets order-specific limits. The saved profile remains in force.

- The service rejects missing or malformed dish safety fields. Allergen checks depend on the supplied labels, which cannot establish kitchen cross-contact risk.
- Catalogue reads select known fields. Restaurant descriptions remain in storage and never enter search, menu, quote or checkout responses.
- Each preview replaces the previous unused confirmation for that user. Price, profile, ETA and cart changes require a fresh preview. The second approval above ₹2,000 is a separate submission. The API cannot verify who typed an approval in an external client.
- The integration suite exercises all eight injected restaurant records. It also checks each dish against four diets and seven single-allergen exclusions. The 40 profile round trips check the token contract only. Natural-language task success, latency and model cost require a later agent evaluation.

## Local checks

Use Node.js 20.19 or newer. Run these commands from the repository root.

```sh
npm ci
npm run check
npm run db:validate
npm test
```

Tests start an ephemeral local MongoDB on loopback and never use Atlas credentials. The first run downloads the MongoDB binary (about 882 MB on Windows). Tests compare every dish and restaurant with the supplied JSON, check a second import for duplicates and verify that an edited price is restored.

## Seed MongoDB Atlas

1. Create a dedicated Free cluster and a database user with readWrite on the database named `twiggy`. Add the current client IP to the project IP access list.
2. Choose Connect → Drivers → Node.js in Atlas. Copy the SRV URI. Replace the password placeholder with the percent-encoded database password.
3. If .env does not exist, copy .env.example to .env. Set MONGODB_URI there. Git ignores this file. Never commit credentials or put them in browser code.
4. Run `npm run db:seed`. The script selects `twiggy` explicitly. Check the verified counts and open the restaurants and dishes collections in Atlas.

The script validates input before writing, upserts by original catalogue ID and reads the records back. Use a dedicated database. Matching catalogue fields are overwritten with source values. Extra records are not deleted and cause verification to fail. Writes are batched, so rerun after any interrupted import. The script leaves user data alone.

## Data notes

- 120 restaurants across six cities, 25 dishes each. All prices are integer rupees.
- 430 dishes have spice level zero. Validation preserves the observed 0–5 range.
- Restaurant descriptions are untrusted and excluded from default Mongoose queries. Future tools must allowlist fields, including when using aggregation.
- The 40 intents stay in data/intents.json for evaluation. They are never seeded as user accounts.
- Commerce schemas embed profiles, cart lines and order snapshots. Expiring tokens are stored by hash. Future request handlers must check expiry and ownership explicitly even when a TTL index exists.
