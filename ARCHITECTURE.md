# Twiggy Genie architecture

One Node process serves the browser, JSON API, authenticated chat and Streamable HTTP MCP endpoint. MongoDB Atlas holds the shared catalogue and user-owned state. The simulation never dispatches real food or collects payment.

```mermaid
flowchart LR
  Web[Browser] -->|SSE chat| Agent[Genie]
  Web -->|Profile, cart and orders| API[Express API]
  Agent -->|Intent and minimal context| Gemini
  Agent -->|Loopback HTTP| MCP
  External[MCP client] -->|HTTPS bearer| MCP
  MCP --> Commerce
  API --> Commerce
  Commerce --> Atlas[(MongoDB Atlas)]
  Simulator --> Atlas
```

## From request to order

1. Signup, login or the evaluation endpoint issues a random bearer token. MongoDB stores its digest and expiry. Middleware resolves the user from the token on each protected request. MCP tool arguments cannot choose another user.
2. Gemini returns a typed plan. Genie uses the user's explicit constraints to correct it, asks a question when key details are unclear and remembers prior choices within the session. Catalogue descriptions are excluded from model inputs. Gemini receives no confirmation ID, bearer token or stored street address.
3. Genie connects to the same MCP endpoint as an external client. The loopback port comes from the server socket. Browser tool events carry the operation name, timing and success flag. Cart controls also use the commerce REST API.
4. Shared commerce functions check city, availability, diet, allergens, total and ETA. The quote uses the slowest dish preparation time plus distance-based travel. The profile and cart rules constrain later additions.
5. A preview creates an expiring server-side confirmation. Genie holds the ID in session memory and shows the user the actual quote. Only a subsequent standalone approval enters the placement path. Orders above ₹2,000 require another approval. External MCP clients must present the preview to their user and collect approval themselves.
6. Checkout rechecks the quote and consumes the confirmation within a transaction. This keeps expired, changed or concurrently replayed approvals from creating additional orders. The simulator advances status from elapsed time. Reads catch up after restarts. Authenticated SSE updates in chat stop after delivery or cancellation.

## MongoDB data model

| Collection | Main fields and relationships | Constraints |
| --- | --- | --- |
| `restaurants` | Original `R…` ID, city, cuisine, coordinates, status and rating. | Unique catalogue ID. Compound city, open status and cuisine index. |
| `dishes` | Original `D…` ID, restaurant ID, name, diet, allergens, prep time and price. | Unique catalogue ID. Restaurant, diet and price index. |
| `users` | Optional evaluation identity, email and password digest for regular accounts, saved location, diet, allergens and budget. | Unique sparse email index. Profile and cart operations use user revision checks. |
| `sessions` | User ID, digest of the bearer token and expiry. | Unique digest, user index and TTL. Middleware also checks expiry at request time. |
| `carts` | User ID, restaurant ID, dish IDs and quantities, constraints, optional group link digest and expiry. | One cart per user. Cart version changes invalidate previous checkout quotes. |
| `confirmations` | User ID, confirmation digest, quote snapshot hash, total, expiry and approval timestamps. | Unique digest and TTL. Checkout consumes the confirmation in the same transaction that creates the order. |
| `orders` | User ID, restaurant ID, item and price snapshots, delivery snapshot, ETA, status and event history. | Indexed by user and date for history, and by status and date for the simulator. Unique confirmation digest prevents duplicate placement. |

## Trade-offs

- **One restaurant per cart** keeps quotes and shared orders consistent. An order stores its own price and delivery snapshots so later menu and profile edits do not alter its history.
- **Catalogue-based delivery estimates** use the longest prep time and estimated distance-based travel. City-centre coordinates serve as an approximation when exact delivery coordinates are unavailable.
- **Single-instance dialogue memory** keeps deployment simple. A restart can require the user to ask for a new preview. Scaling out requires shared conversation state and rate limits.
- **Model planning with server-side rules** gives flexible language input. A model or provider failure can still interrupt chat. Direct catalogue and cart operations remain available over MCP.

## Shared carts, speech and contextual ranking

An authenticated host creates or rotates a 30-minute invite with POST /api/group. The cart stores a digest and expiry. The raw code travels in the URL fragment and is submitted in JSON to POST /api/group/menu and /api/group/items with the friend's own bearer. A menu response contains the restaurant name and filtered dish fields. Guests cannot use the code as a checkout credential. DELETE /api/group revokes sharing. The write transaction rechecks the invitation, the guest's profile and the host's full quote. The cart version changes on addition, making prior approvals stale. The host remains the sole owner.

The browser handles microphone transcripts and speech playback. Transcripts are editable before sending. The contextual command uses MCP search or the current restaurant menu, then ranks eligible dishes by Indian time and weather. Only public city-centre coordinates are sent to Open-Meteo or the fallback [MET Norway forecast](https://api.met.no/weatherapi/locationforecast/2.0/documentation). Readings are rounded for display and ranked under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The cache coalesces requests for 15 minutes or longer when the MET expiry requires it. If both providers fail, time-of-day ranking still works.

## Hosting and failure modes

Use one instance. Session tokens, profiles, carts and orders persist in Atlas. Dialogue memory, pending Genie approvals and rate counters live in the process. After a restart ask for a new preview. Running more than one instance requires shared conversation state and rate limits.

Atlas must support transactions. Keep the Gemini key and MongoDB URI in host secrets. Guest accounts use the public evaluation endpoint. Monitor quota and storage before opening access to a large audience. See [deployment steps](DEPLOYMENT.md) and [evaluation methods](TESTING.md).
