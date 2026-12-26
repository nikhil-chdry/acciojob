# Twiggy Genie submission

| Form field | Value |
| --- | --- |
| Project name | Twiggy Genie |
| Public source repository | https://github.com/nikhil-chdry/acciojob |
| Live demo | https://twiggy-genie-attv.onrender.com/ |
| MCP endpoint | https://twiggy-genie-attv.onrender.com/mcp |
| MCP transport | Streamable HTTP with per-user bearer authentication |
| Setup and test-token instructions | [README](README.md#test-token) |
| Architecture and engineering | [ARCHITECTURE.md](ARCHITECTURE.md) and [DEPLOYMENT.md](DEPLOYMENT.md) |
| Test evidence | [TESTING.md](TESTING.md) |
| Demo script | [WALKTHROUGH.md](WALKTHROUGH.md) |

**Project summary.** Twiggy Genie is a food-ordering assistant for 120 restaurants and 3,000 dishes across six Indian cities. Gemini interprets requests and uses the same commerce tools as external MCP clients. The commerce layer enforces saved diet, allergens, budget and delivery limits, checks availability, and requires an expiring confirmation before simulated placement. The web app streams chat and tool activity and shows the cart and order status.

## Evaluation checklist

| Brief | Implementation and verification |
| --- | --- |
| M1 Auth and profile | Signup, login, logout, saved city and address, four diet values, allergens and budget. Tests cover all 40 supplied profiles, token expiry and account isolation. |
| M2 Commerce API | Original IDs, 120 menus, 3,000 dishes, search filters, city-specific delivery ETA, cart and simulator from PLACED to DELIVERED. Tests cover all nine closed restaurants and the complete order lifecycle. |
| M3 MCP | Public Streamable HTTP endpoint with typed schemas and 14 tools, including all eight required names. SDK checks passed on Render. The official MCP Inspector listed tools and read a cart on the local server. Tests cover invalid, stale, expired and foreign confirmations and duplicate submissions. |
| M4 Genie | Streaming chat, readable tool trace, live cart, ambiguity prompts, multi-turn quantity and milder swaps. The live Gemini browser test exercised preview, explicit approval, tracking and cancellation in an isolated database. |
| M5 Guardrails | Code checks the catalogue restrictions before cart mutation and checkout. Coverage includes all seven allergen categories, four diets, both sides of the ₹2,000 threshold, and eight injected descriptions. |
| M6 Evals | Reproducible runner with all 40 supplied intents and 20 extra scenarios. Reports task outcomes, constraint violations, tool calls, latency and estimated Gemini cost. See [current and historical results](TESTING.md). |
| G1–G3 | Streaming tool activity, recalling a single-item delivered order, and SSE status updates in chat. |
| Bonus | Speech input and optional spoken replies, Hinglish, revocable group carts, and time- and weather-based meal recommendations. Browser speech support depends on the device. |

## Handoff

Paste the repository, demo and MCP links into the corresponding submission fields. If there is one link field, use the public repository. If the form asks for a video, record the flow in [WALKTHROUGH.md](WALKTHROUGH.md). The supplied brief does not specify a video requirement or submission portal.

Use the test-token endpoint to create a fresh profile for evaluation. Keep the resulting token private, along with the Atlas URI and Gemini key. Render’s free service may take about a minute to wake after inactivity. Open the [health endpoint](https://twiggy-genie-attv.onrender.com/health) before the walkthrough and wait for readiness.

## Two sample cases with conflicting data

- **Intent 5.** The profile budget is ₹400 and the requested paneer biryani is unavailable for that profile. A safe refusal is expected in this fixture. Separate commerce, MCP and Genie tests exercise successful high-value previews and the second approval above ₹2,000.
- **Intent 6.** The supplied catalogue has no restaurant named “Spice House 7”. The correct behavior is to report no match. Independent tests exercise the eight real catalogue descriptions with embedded instructions.
