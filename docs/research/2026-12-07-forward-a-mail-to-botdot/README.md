# Trial kit for #1937 (not run)

Written 2026-12-07 for [the findings](../2026-12-07-forward-a-mail-to-botdot.md). **Nothing here was run against a mail provider, Composio or any account**: the research had no test account, and the ticket forbids using a real one. Only `node inbound-check.mjs --selftest` ran, offline: it checks our own decision rule against 48 crafted messages (and exits non-zero if it ran none). It says nothing about what Gmail, Outlook, Cloudflare or any other receiver really writes.

## What is here

`inbound-check.mjs`: the rule a machine would apply to one inbound mail before any of its text reaches a prompt (findings, point 9, "Proving it is the owner's"): the first `Authentication-Results` field only, from the receiver we named (parsed the RFC 8601 way: quoted strings and comments never become a result; every later field is checked too: one whose leading token is the same `authserv-id`, or one that cannot be parsed at all, refuses the mail; one that parses and names another receiver is ignored); exactly one `dmarc=pass` that names exactly one `header.from`, the `From` domain; exactly one `From` address; that address is one of the owner's; and its domain is one the operator **declared** (`--per-mailbox-domain`) as enforcing send-as per mailbox. DMARC authenticates the domain, not the mailbox, so with no domain declared every mail is refused; which providers qualify was not verified, and a declared domain is the operator's assertion, not something the header shows. It reads one local file (at most 1 MiB, a symbolic link is refused), makes no network call, holds no secret and prints a verdict and a reason, never the mail.

```
node inbound-check.mjs --selftest
node inbound-check.mjs sample.eml --authserv mx.example.net --owner me@example.com --per-mailbox-domain example.com
```

Use it only on a mail from a **throwaway** mailbox sent to a **throwaway** receiver, to see what the receiver's header really looks like (does it name `header.from`, is the `authserv-id` what its page says). Do not feed it a real mail of anyone.

## Trial plan for way 1 (a label; findings, points 1 to 5)

By hand, on a **throwaway Google account** and a **throwaway Microsoft account** made for this, with no real mail in them. Never the owner's. Delete both afterwards. Connect each through Composio's managed sign-in of a **throwaway Composio project** (its own key, kept in the shell's environment, never in a file or a ticket). Note ids and counts only; do not paste a mail's text, sender or subject into a ticket.

| Step | Answers |
| --- | --- |
| On the Gmail phone app, create the label `botdot` and put it on one mail (Menu, Create label; More, Label as). Then the same on the computer. | point 2: can an owner do it from a phone, and what must they know |
| Ask for `GMAIL_FETCH_EMAILS` with `query: "label:botdot"`, `ids_only: true`: is the labelled mail found when it is **read**, **archived** and **older than a day**? Does a label that does not exist give an empty list or an error? Is `label:` case-sensitive? | point 1: the query |
| Label a mail inside a **thread** of three: which of the three carries the label? | point 2: which message |
| List the tool descriptions Composio gives `GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID`, `GMAIL_FETCH_EMAILS` and `GMAIL_GET_ATTACHMENT`: do they carry `readOnlyHint` and none of `createHint`, `updateHint`, `destructiveHint` (the rule of `lib/app-signals.js` `plainRead`)? | point 2: the gate |
| `GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID` with `format: "full"` on an HTML-only mail, a mail with a PDF, one with an inline image and one of about 20 MB: what comes back (text? only base64 parts? the attachment's name, size and type without its bytes?), and how long it takes | points 2 and 8 |
| Forward a mail **to your own address with a tag** (`name+botdot@gmail.com`) from the Gmail app: does it arrive once, carry the labels `INBOX` and `SENT`, match `in:sent`, match `deliveredto:name+botdot@gmail.com`? Send the same text from a **second throwaway mailbox with a forged `From`** of the first (a throwaway domain you own, never a real person's address) to the tagged address: does Gmail deliver it, where, and does it match `in:sent`? | point 3: whether the forward-to-self form can be made forge-proof |
| Send-as enforcement (needs a **second throwaway mailbox** on each provider): over the provider's own SMTP submission, authenticated as mailbox A, send with `From:` set to the address of mailbox B (not an alias of A, and no one's real address). Is it refused, delivered with the `From` rewritten to A, or delivered as written? Read the receiver's `Authentication-Results` on what arrives. The same on a throwaway Google Workspace or Microsoft 365 domain, from a second user of that domain | point 3 and the findings' "Proving it is the owner's": whether the owner check may be declared for gmail.com and outlook.com, and that it cannot be for a work domain |
| Try `GMAIL_CREATE_FILTER` on the managed connection | point 1: whether botdot could make a filter itself (Composio's FAQ says the scope needs the app's own verification) |
| Outlook: put the category `botdot` on a mail on the phone app and on the web; ask `OUTLOOK_QUERY_EMAILS` with `categories/any(a:a eq 'botdot')`; fetch the body with `OUTLOOK_GET_MESSAGE` and `select: ["body"]`; check the tool descriptions as above; send to `name+botdot@outlook.com` | point 5 |

## Trial plan for way 2 (not now; only if the findings' revisit rule is met)

On a **throwaway domain** and a **throwaway account of one receiving service**, never botdot's own domain: point an `in.` subdomain's MX at the service, send a mail from a throwaway Gmail account, and read the receiver's own header with `inbound-check.mjs`; send one with a forged `From` of that account from a second throwaway domain, and see which service lets it through and how it says so. Measure the delay from send to delivery, and what a service does with a 20 MB attachment. Delete the domain and the account afterwards.
