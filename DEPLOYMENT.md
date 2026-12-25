# Deploying Twiggy Genie on Render

The [Blueprint](render.yaml) defines one free Node 22 web service in Singapore on the main branch. Run from the repository root. Express serves apps/web directly and the TypeScript build emits the backend under dist. Keep the repository files available at runtime.

## First deployment

1. Create a public GitHub repository after the brief unlocks. Push the source to main. Verify that .env, local dependencies and build output are absent.
2. Connect the repository to a [Render Blueprint](https://render.com/docs/blueprint-spec). Set MONGODB_URI and GOOGLE_GENERATIVE_AI_API_KEY in Render's secret fields. Use the full Atlas URI, retaining any percent-encoded password characters. Do not paste them in Git, chat or build commands.
3. In the Render service's Connect menu, open Outbound. Add its [outbound ranges](https://render.com/docs/outbound-ip-addresses) to Atlas Network Access. These are shared ranges. Use a dedicated database account scoped to twiggy. The existing seeded cluster already has the catalogue. For a new cluster, run npm run db:seed once from an allowed workstation.
4. Retry deployment if the first startup occurred before Atlas allowed the host. Check /health for HTTP 200 and the home page for the Genie interface. The service listens on the platform PORT. TRUST_PROXY_HOPS=1 assumes one trusted proxy hop. Verify the ingress topology before reusing this setting.
5. For browser MCP clients set MCP_ALLOWED_ORIGINS to the exact trusted origins separated by commas. Clients without an Origin header can use bearer authentication directly. The web chat uses server-side loopback.

## Acceptance checks

Run npm run build followed by npm run test:production locally to launch a compiled server on a temporary port with an isolated database. It checks static assets, health, auth, tool discovery and a cart read. No production credentials are needed.

On the deployed origin, request a token using the README example with the deployed HTTPS host. Use the same host plus /mcp in MCP Inspector with the bearer token. Check search, menu and cart preview, then verify that no order exists without confirmation. Test a fresh chat from the web page and check the tool trace.

[Free services](https://render.com/docs/free) can sleep after 15 minutes of inactivity. Open /health before a walkthrough and allow time for startup. A restart loses in-memory conversation context. If needed, redeploy the last passing commit and request a new cart preview.
