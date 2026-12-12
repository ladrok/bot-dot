# ADR-363: An interactive page may reach the internet over https

- **Status:** Accepted (by the owner, 2026-12-12)
- **Owning task:** the owner's decision of 2026-12-12 (no issue)
- **Amends:** [ADR 072](072-an-interactive-page-is-a-bots-static-site-sandboxed-on-an-address-of-its-own.md) (its CSP limited a page to its own token's files), and with it the app check of [ADR 354](354-the-chief-asks-at-most-three-questions-then-builds-an-app-onto-the-board.md)

## Context

ADR 072 sandboxed a bot's interactive page on an address of its own and also kept it off the internet: its CSP let it load and fetch only its own token's files. The isolation from the account is what makes a bot's HTML safe to show. Keeping the page off the internet only made the page less useful. Alfred built a "Weather Todo" page that could not get the real weather. A page also cannot use a chart library from a CDN, a web font or a picture from the web unless the bot copies it into the folder.

## Decision

- **A bot's page may reach `https:` and `wss:`.** The sandbox's CSP adds `https:` to `script-src`, `style-src`, `img-src`, `font-src` and `media-src`, and `https:` and `wss:` to `connect-src`. Everything else stays: its own token's prefix and `data:`/`blob:` where they were, `'unsafe-inline'` for scripts and styles, `default-src 'none'`, `frame-src`, `worker-src`, `object-src`, `form-action` and `base-uri` all `'none'`, `frame-ancestors` the app, and `sandbox allow-scripts`. Plain `http:` and `ws:` stay blocked: a page served over https could not use them anyway, and nothing on the way may read or change what the page gets.
- **The isolation from the account is unchanged.** The page keeps its address on :8443, the opaque origin of `sandbox allow-scripts` (no cookie, no storage, no same-origin access to the app, no top navigation, no popups, no forms), the front door that passes on nothing of the browser's but the path, and the frame's `sandbox="allow-scripts"`. The page still never gets the owner's session. The app's own address is now an `https:` address the page could send a request to. It is the same site on another port, so the front door answers any request with `Origin: null` (what a sandboxed page sends) as signed out, dropping its cookie. The session cookie is `SameSite=Lax` and a write needs `X-Bot-Dot`, which a page of another origin cannot send without a preflight that nothing approves.
- **Only a bot's page.** An HTML file the owner opens in the viewer ([ADR 281](281-an-html-file-the-owner-opens-is-shown-rendered-on-the-sandbox-address-from-a-copy-of-its-bytes.md), [ADR 282](282-an-html-file-the-owner-opens-is-shown-with-the-files-beside-it-copied-as-one-bundle.md)) may come from anywhere, a mail's attachment included, and keeps the closed rules. The account's botdot server tells the front door which kind an answer is with `X-Botdot-Sandbox-Kind: page` on a page's files. The front door reads that header and does not pass it on. Without it (a preview, an older server) the rules stay closed.
- **Android** loads what the CSP allows: its WebView has no request filter, only `shouldOverrideUrlLoading` for navigations. A page's fetches and subresources follow the CSP, and a top-level navigation off the page is still the "Open a link?" question or blocked. ADR 072's "anything off the page's own token prefix is asked about or blocked" now means navigations only.
- **The viewer's bar** says "Isolated: runs on its own address and cannot see your account." and no longer claims the page cannot reach the internet.
- **What bots are told** (the `kit:pages` skill, the tools' descriptions, the kit's comments, the Chief's app build): a page may load from https and fetch a public https API that needs no key. It must never hold a key, a token, a password or anything of the owner's account, because anyone with its files can read them. Data from the owner's account still goes in through `data.json` or the Board's tiles. The Chief's app check ([ADR 354](354-the-chief-asks-at-most-three-questions-then-builds-an-app-onto-the-board.md)) accepts https addresses and refuses plain http, a frame, an object, a form, a window and what looks like a key in the code.

## Alternatives

- **Keep it closed, with a proxy in botdot for a few APIs**: the page stays off the internet, but botdot would carry and vet each API, and a weather page would still wait for one.
- **An allow-list of hosts per page**, named at publish: narrower, but a bot cannot know every host a library or an API redirects to, and the owner would be asked about host names they can't judge.
- **Open previews too**: the same benefit for an HTML file, but that file may come from anyone, and opening it would let a stranger's page call home.

## Consequences

- **Accepted risk (the owner's):** a page can now send what it shows to any server. That means the values of the Board tiles it named, the data it saved with `botdot.save`, and anything the bot wrote into it. A page is written by the owner's own bot, so this is a bot that misbehaves or was misled by what it read. The owner accepted that on 2026-12-12.
- A page can load a script from a CDN. If that host is compromised, the script runs in the page with the same reach the page has, and no more.
- A page can be tracked by the hosts it loads from: they see the sandbox's address (no referrer, `Referrer-Policy: no-referrer`) and the owner's IP.
- ADR 072's note on WebRTC no longer adds a reach the page lacks.
