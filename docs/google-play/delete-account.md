# Deleting your botdot account

Your botdot account and its data (bots, chats, files, notes, the Board) are kept on the botdot server you sign in to, not in the app. To delete them, use the way that fits your server:

- **Your own server** (you installed botdot): you are its admin, and the admin's account can't be deleted on its own. Remove the whole install, with every account on it, with `sudo sh install.sh --uninstall` on the server. It does not remove off-site backups or Boat PCs: delete the backups at your storage provider, and the Boat PCs, which hold the bots' files and may keep costing money, at boat.dev. An account's owner who added a boat.dev key of their own deletes theirs there.
- **An account on someone else's machine**: open **Settings → Delete account** in the app or on the web page, or ask its admin to delete it. They do it in the admin page (Accounts → the account → Delete). Either way the account's data, containers, files and passkeys are erased from the machine at once. Where off-site backup is on, its copies are kept for at least 14 days, then removed.
- **An account on a managed machine** (a server a hosting service runs for you): open **Settings → Delete account**. The account is paused and you are signed out at once, and its data is erased within 7 days. Off-site backup copies can stay longer.

Deleting an account, but not uninstalling the server, also asks botdot's developers to delete the Feedback it sent them. If you uninstall your own server, write to the developer contact on the app's Google Play or App Store page instead, and say when you sent the Feedback and what it said, so that it can be found. A report already published as a public issue stays; it holds no personal details.

Uninstalling the app removes what it kept on the phone (your sessions, the server's address and cached files), not the account. Before you remove the app from an iPhone, sign out of each server you signed in to: otherwise iOS may keep the sessions in its Keychain.
