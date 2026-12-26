# Twiggy Genie test report

## Public deployment checks

All 17 checks in `npm run test:deployed` passed in the submission audit against the hosted service running commit `a91a25c`. They cover health and web availability, bearer auth, typed tools, restaurant and menu data, dietary and allergen restrictions, closed venues, total budget, isolated carts, a valid preview, rejection of missing approval and a streamed Gemini response. Neither test profile placed an order. The script uses two new evaluation profiles, clears their carts and revokes both sessions. Profile records remain in Atlas.

## Local and model evaluation

The [submission run](evals/results/submission-live.json) passed 40/40 supplied intents and 20/20 additional scenarios with zero detected constraint violations. Across the 40 supplied cases, the average was 2.10 MCP tool calls and 2,820 ms per turn, including one successful retry after rate limiting. Estimated usage cost was $0.01203 USD for 38,807 input and 1,552 output tokens at [standard paid Gemini 3.1 Flash-Lite rates](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.1-flash-lite). Across all 60 cases the averages were 2.35 calls and 2,992 ms, with $0.01796 USD in estimated usage for 58,242 input and 2,264 output tokens.

| Run | Passed | What it measures |
| --- | ---: | --- |
| TypeScript build | Yes | Server, database and eval code |
| Automated tests | 51/51 | Catalogue, auth, commerce, MCP, Genie, ordering history, group orders, Hinglish and context ranking |
| MCP with Inspector enabled | 13/13 | Repeats MCP tests and adds the official CLI |
| [Submission live run](evals/results/submission-live.json) | 60/60 | Final Gemini 3.1 Flash-Lite run on all supplied and additional scenarios |
| [Original live run](evals/results/live.json) | 59/60 | Gemini 3.1 Flash-Lite run before the final fixes |
| [Targeted live rerun](evals/results/subset.json) | 5/5 | Cases 3, 8, 37, 48 and 59 after fixes |
| [Recorded plans](evals/results/replay.json) | 60/60 | Updated code with frozen model decisions |

The full live run passed 39 of 40 supplied cases and 20 of 20 additional cases. The supplied cases repeat 13 prompts across different profiles. Added requests include egg fried rice, crab masala, quinoa salad, gulab jamun in Hinglish, high-value paneer, allergy conflicts, impossible deadlines and requests for suggestions only. No measured constraint violations occurred in these three eval runs.

## Bonus feature verification

The Chrome test uses separate browser contexts for host and friend. It checks preference editing, guest addition, host refresh, withdrawal of stale checkout controls, revocation, quantity controls and simulated placement and cancellation. Speech recognition and synthesis are stubbed so the test does not record the microphone or play audio. Verify actual device speech support manually. A live Gemini run returned three distinct desserts and the contextual request showed dinner picks with Bengaluru weather. Weather availability varies.

The API tests cover revoked, replaced and expired shares, simultaneous contributions against a tight host budget, guest and host restrictions, and rejection of an old approval after a guest contribution. Hinglish tests include an English negative instruction so “do” cannot silently become two portions.

## Findings

- Case 37 asked for gluten-free Jain food in Bengaluru. Genie asked a generic question despite having matches. It now offers eligible choices without adding items. The original miss remains in the full report.
- Restaurant names could affect dish filters. For example, Sweet House 6 could trigger a dessert preference. The parser now separates the restaurant name from the request.
- Follow-up selections now preserve the chosen dish ID, quantity and limits. A new allergy on an existing cart triggers revalidation before checkout.
- The evaluator initially treated JSON key order as meaningful. It now compares the actual fields in cart and preview.

## Coverage and limits

The SDK connects over HTTP to the local server. Menu checks compare 3,000 rows from 120 restaurants across six cities. Cart tests sample one dish per open restaurant and check rejection for all nine closed venues. Other checks cover 24 city and diet combinations, seven allergens, token isolation, expired confirmations, second approval above ₹2,000 and five simultaneous submissions of one approval.

The 46 distinct dish names and multi-turn workflows use controlled planner responses. Live evals test first turns. Each starts with a fresh profile and an isolated local database shared by the test run. The [scorer](evals/score.ts) checks the reply, options, preview, persisted cart and orders against case expectations and catalogue data. It accepts a clear refusal for specified requests that cannot be fulfilled locally. It checks for premature orders, budget, availability, diet, allergens and known injection strings. These checks cannot assess every wording or future model response.

## Reproduce

After `npm ci`, run these commands from the repository root. The first test may download MongoDB. No Atlas writes are required.

```sh
npm run build
npm test
npm run eval:replay
```

For the extra Inspector check in PowerShell with Node 22 and dependencies installed, run `$env:RUN_INSPECTOR='1'` then `npm test`.

Set GOOGLE_GENERATIVE_AI_API_KEY in .env for live requests. Run `npm run eval` for all cases or `npm run eval -- 3 8 37 48 59` for the targeted set. These replace live.json or subset.json respectively. Replay replaces replay.json and uses the fixed [plan fixtures](evals/results/plans.json). It makes no model calls. Set TWIGGY_EVAL_OUTPUT to an alternate JSON path in an existing directory to preserve historical files.

The full run averaged 2.33 MCP calls and 2,917 ms per turn including retries for two availability errors and one rate limit. Timing excludes profile setup, scoring and pauses between cases. Successful responses reported 58,242 input and 2,261 output tokens. Using [Gemini 3.1 Flash-Lite standard paid rates](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.1-flash-lite), the estimate is (58,242 × $0.25 + 2,261 × $1.50) / 1,000,000 = $0.017952. This excludes unreported usage from failed attempts. Set EVAL_INPUT_USD_PER_MILLION and EVAL_OUTPUT_USD_PER_MILLION to your applicable rates for a fresh estimate. Replay has zero model cost.
