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

## Hosting and failure modes

Use one instance. Session tokens, profiles, carts and orders persist in Atlas. Dialogue memory, pending Genie approvals and rate counters live in the process. After a restart ask for a new preview. Running more than one instance requires shared conversation state and rate limits.

Atlas must support transactions. Keep the Gemini key and MongoDB URI in host secrets. Guest accounts use the public evaluation endpoint. Monitor quota and storage before opening access to a large audience. See [deployment steps](DEPLOYMENT.md) and [evaluation methods](TESTING.md).
