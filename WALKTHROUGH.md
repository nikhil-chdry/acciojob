# Twiggy Genie walkthrough

[Web app](https://twiggy-genie-attv.onrender.com/) · [Health](https://twiggy-genie-attv.onrender.com/health) · [Repository](https://github.com/nikhil-chdry/acciojob)

## Before the demo

Open the health link and wait for `{"ok":true}`. Start in a fresh private browser window. Use a guest profile with Bengaluru, vegetarian, peanut allergy and a ₹500 budget. The service simulates orders and charges no payment. Keep credentials, bearer tokens and confirmation IDs out of the recording.

## Four-minute demo

| Time | Action | What to point out |
| --- | --- | --- |
| 0:00 | Open **Edit** and save the profile. Ask “Show me three dessert options”. | Expand the tool trace. Suggestions should leave the cart empty. The number three refers to choices. |
| 0:40 | Choose **Option 1**. | The selected item should appear once. Check the restaurant, price, ETA and confirmation prompt. |
| 1:10 | Say “Make it two”. | The cart should update and request fresh approval if the new total fits. If the total exceeds ₹500, show the budget warning and keep the original quantity. |
| 1:40 | Say “no”, then “clear cart”. Ask “Order something spicy under ₹300 in 30 minutes, vegetarian, no peanuts”. | Check that the preview satisfies the constraints. If no suitable item exists, show the explanation. |
| 2:20 | With a valid preview, reply “yes” to demonstrate simulated placement. Open **Orders**. | The simulator moves from placed to accepted after 10 seconds and preparing after 25 seconds. Return to Chat for status updates. |
| 3:00 | Show the [external MCP setup](README.md#connect-to-twiggy-mcp) and run `npm run test:deployed` from a checkout with dependencies installed. | The SDK uses the hosted endpoint and fresh test identities. The acceptance script checks refusals and stops short of submitting a valid confirmation. |
| 3:40 | Show the [test report](TESTING.md). | Explain the failed Jain case and distinguish live model calls from recorded-plan replay. |

## Optional bonus demo

1. Choose **Picks for right now** to see the meal period and, if available, temperature. Expand the MCP trace.
2. Turn on the speaker. Dictate “Bhai idli dikhao”, check the transcript and press Send. Try “pehla wala” and “do kar do”. Increase the budget first if two portions cost more than ₹500.
3. Start a group order with room in the budget. Open the copied link in a separate browser or private session. Edit the friend's preferences and add an item. On the host screen, show the new total and request a fresh preview. Stop sharing and refresh the guest page to demonstrate revocation. Keep the link off recordings.

## Questions to expect

**Why keep confirmation in code?**

A model can misinterpret a follow-up or act on untrusted text. The server issues a five-minute ID for the specific user, cart and quote. Editing the cart invalidates the old approval. Checkout rechecks the quote and consumes the ID in the same database transaction as order creation. A total over ₹2,000 needs a second approval. Genie asks the user directly. Other MCP clients must collect consent in their own interfaces. See [checkout](apps/server/src/checkout.ts) and [Genie](apps/server/src/genie/agent.ts).

**When does Genie ask a question?**

A vague request such as “something nice” needs a preference. A request for options can go straight to a read-only search. A sufficiently specific order can update the cart and display a preview. The model proposes an action. [Request parsing](apps/server/src/genie/ground.ts) and [commerce rules](apps/server/src/guardrails.ts) check explicit limits and the saved profile.

**Which evaluation failed, and what changed?**

Case 37 asked for gluten-free Jain food in Bengaluru. Eligible dishes existed, yet Genie asked a broad follow-up. The updated logic recognizes the explicit diet and exclusion and offers eligible dishes without changing the cart. The [full run](evals/results/live.json) records the original miss. The [targeted live rerun](evals/results/subset.json) records the fix. A separate browser test caught three requested choices turning into three portions. A regression test now covers that distinction.

## Limits to mention

The catalogue uses supplied allergen labels and simulated delivery times. The deployment keeps chat context in a single server process. Restarting it can require a fresh preview. Speech input depends on browser support. The live evaluation measures first turns, with multi-turn checkout and concurrency tested separately.
