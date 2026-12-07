# Trial kit for #1936 (not run)

Written 2026-12-07 for [the findings](../2026-12-07-events-from-connected-apps.md). **Nothing here was run against Composio**: the research ran with no test key, and the ticket forbids using a real account. Only `node receiver.mjs --selftest` ran, offline: it checks the verifier against the algorithm Composio's page documents, not against a real delivery.

## Rules

- A **throwaway Composio project** (its own key) and a **throwaway Google account** made for this, with no real mail or calendar in it. Never the owner's key, account or data. Delete both afterwards.
- The scripts print ids, types and times only: no mail subject, sender or body. Do not paste a delivery body into a ticket.
- Node 22 or newer, no installs.

## Steps

1. In the test project, connect the test Google account through Composio's managed Google auth (the Connect Link of the Apps page, or `composio link gmail`). Note the user id used and the connected account id (`ca_...`).
2. `export COMPOSIO_API_KEY=<the test project's key>`.
3. Point a public address at this machine for the run: `cloudflared tunnel --url http://localhost:8787` (Composio's own page suggests it), then
   `node trial.mjs subscribe https://<the printed trycloudflare address>/webhooks/composio`. Read the subscription's secret from the dashboard or `GET /webhook_subscriptions/<id>`.
4. `COMPOSIO_WEBHOOK_SECRET=<secret> node receiver.mjs` in a second terminal. `node receiver.mjs --selftest` first checks its verifier offline. The receiver refuses (401) a delivery with a missing header, a `webhook-timestamp` that is not a whole number of seconds or is more than 300 s from the clock, or a signature that does not match (HMAC-SHA256 over the raw body bytes, compared in constant time; only `v1,` signatures count; an empty secret is never accepted). It *flags* a repeated `webhook-id` and still answers 200, so that a retry can be observed. It refuses a body over 1 MB and any method but POST, and prints no body.
5. Run the measurements below. Each answers a point of the ticket; write the result under the point in the findings file, with the date.

| Measure | Command | Answers |
| --- | --- | --- |
| Which kind a Gmail and a Calendar trigger is | `node trial.mjs create GMAIL_NEW_GMAIL_MESSAGE <user_id>` and the same for `GOOGLECALENDAR_GOOGLE_CALENDAR_EVENT_CREATED_TRIGGER`; read `type` and `fallback_reason` | point 3 |
| Delay of a realtime mail | send the test account one mail; the receiver prints how many seconds after the event's own timestamp it came | points 1, 3 |
| Delay of the poll form | `create ... <user_id> poll 2`, then the same mail; and `poll 1` (is 1 refused on managed auth: the March 2026 changelog says 15 minutes is the minimum there, the Triggers page says 2 is the default) | points 3, 7 |
| The signature and the secret form | the receiver says which form matched (`secret as shown` or `whsec_ base64-decoded`) | point 1 |
| A replay | the receiver marks a repeated `webhook-id`; make Composio retry by stopping the receiver for a minute and see whether the retry has the same `webhook-id`, how many come and how far apart | point 6 |
| A cut-off connection | stop the receiver for 10 minutes while 3 mails arrive; start it; which come and when | points 6, 7 |
| Cleaning up | delete the connected account in Composio, then `node trial.mjs list <ca_...>`: is the trigger instance gone, disabled, or still active (the docs say only that *disabling* an account disables its triggers) | point 6 |
| The stream with no address | `composio dev triggers listen --forward http://127.0.0.1:8787/webhooks/composio` on the machine with no public address, with the subscription's secret as `COMPOSIO_WEBHOOK_SECRET`; mail one message; does it arrive, how late, does it survive 8 hours and a network change, does the receiver verify the signature the CLI makes | point 2 |
| Two users, one project | make a second test user with its own connection and trigger; mail both; the receiver's `user=` must tell them apart | point 4 |
| Limits | note `rate limit left` after each call; how many trigger instances the test project allows | point 6 |

6. Clean up: `node trial.mjs delete <ti_...>` for each trigger, delete the subscription in the dashboard, delete the connected accounts, the test project and the test Google account.
