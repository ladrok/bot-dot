# Release signatures

Updates use ECDSA P-256 with SHA-256 and ASN.1 DER signatures, encoded as base64.
The verification key is a SubjectPublicKeyInfo DER value compiled into each client
and the server. It is never taken from the update server or its environment.

The canonical bytes are UTF-8 ASCII fields, separated by LF, with a final LF:

```
botdot-release-v1
<app>
<version>
<revision>
<file>
<sha256>
```

`app` is `mac`, `android`, `server`, or `desktop`.
`version` is a positive integer build number, without leading zeros. `revision` is
the lowercase 40-character Git revision; `sha256` is the lowercase 64-character
artifact hash. `file` is the artifact basename, or the image repository and digest.
No string contains whitespace. Clients reject a different app or an older build.
The outer `app.json` retains its existing fields and adds `release` with these five
fields and `signature`.

The production private key belongs only in the protected `release` environment's
`BOTDOT_RELEASE_PRIVATE_KEY` secret. It is never committed, sent to clients, or
placed in a container. The checked-in test key is a fixture, never a release key.

## Production trust

Provisioned on 17 October 2026. The public key is pinned in `lib/release-trust.js`
and the Swift and Kotlin `ReleaseTrust` constants. Its SHA-256
fingerprint, over the SPKI DER bytes, is:

```
cf737963a033e0626c69309360fc77a7c9715da1c0b1c5638192ff4b136e4b2d
```

The GitHub `release` environment permits deployments from the `main` branch only. It
holds the secrets and has no required reviewer. An Android or iOS release is approved once,
in the `release-approval` environment (required reviewer: the owner, `main` only, no
secrets), by the `approve` job of `android.yml` and of `ios-release.yml`. Image publishes
(`images.yml`: nightly, run by hand, or started by `android.yml`) are unattended by the
owner's choice: they have no approval at all, and only the `main`-only branch policy
protects `BOTDOT_RELEASE_PRIVATE_KEY`.
The key pair was made fresh for the public repository. The signing secret was
uploaded directly from a temporary mode-0600 file, which was then securely deleted.
No private-key backup is kept in this repository or on the workstation.

## The desktop app's update key

The desktop app (ADR 137) updates itself with Tauri's updater, which checks its own minisign signature, not the
botdot release signature above (#883). Its public key is `plugins.updater.pubkey` in
`desktop/src-tauri/tauri.conf.json`; the private key and its password are the repository secrets
`TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, with a copy in the owner's Mac login keychain
("botdot desktop update key"). Only the publish job of `.github/workflows/desktop-release.yml` reads them, to sign
each Mac `.app.tar.gz` and Windows installer that the manifest `latest.json` names. A lost key leaves installed apps
without updates until they are installed again with a new public key; changing it is the same: ship the new public
key in a release signed with the old one first.

## The iOS app's App Store Connect key

The iOS app (ADR 242) goes to TestFlight and the App Store signed by hand (#1365): with the team's Apple Distribution
certificate and, for each app and extension target, an App Store provisioning profile with that certificate.
Automatic signing is not used: it wants an iOS App Development profile for each target, which Apple makes only for a
team with registered devices, and this team has none (TestFlight is the way to phones). The secrets, in the protected
`release` environment (main only):

- `APPLE_TEAM_ID` (the team's ten characters), `APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID` and
  `APP_STORE_CONNECT_KEY` (the text of the `.p8` file Apple lets you download once).
- `IOS_DISTRIBUTION_P12`: the "Apple Distribution: <name> (<team id>)" certificate with its private key and the WWDR
  G3 intermediate, as a `.p12` encoded in base64.
- `IOS_DISTRIBUTION_P12_PASSWORD`: the password it was exported with.

Only the release job of `.github/workflows/ios-release.yml` reads them. It puts the certificate in a keychain of its
own run, with a random password, and the key in a mode-0600 file, and deletes both at the end. Then
`scripts/ios-archive.sh --upload`, which links the framework a job without secrets built in the same run (#2666), asks
`scripts/ios-profiles.js` for the profiles: for each app and extension target of
`ios/project.yml` (a widget target added later included), a profile named `botdot App Store <bundle id>` of type
`IOS_APP_STORE` with this certificate, found or made with the API key and installed where Xcode looks; a botdot profile
of the bundle id that is expired, invalid, ends within a week or has another certificate is deleted rather than kept.
Each bundle id must already be registered (Certificates, Identifiers & Profiles → Identifiers). The archive is signed
with `CODE_SIGN_STYLE=Manual`, the distribution identity and each target's profile, with `aps-environment` set to
`production` in the release copy of the spec (`project-release.yml`) as an App Store profile carries it, and exported
with `app-store-connect`, manual signing and the bundle id → profile map, then uploaded. Without
`APP_STORE_CONNECT_KEY` the run archives unsigned and uploads nothing; with it but without the certificate it fails.
`scripts/ios-archive.sh --export` signs the same way on a Mac and keeps the `.ipa` in `ios/build/release/export`,
uploading nothing (`IOS_KEYCHAIN` names a keychain in the search list that holds the identity).

Making the key (the owner, once): App Store Connect → Users and Access → Integrations → App Store Connect API → Team
Keys → Generate, with the Admin role (it makes and deletes the profiles). Before the first upload the app needs its
record in App Store Connect (My Apps → New App, bundle id `app.botdot`) and an internal testing group in TestFlight.
A revoked key is replaced by a new one in the same secrets; the builds already uploaded stay.

Making the certificate (the owner, once): a certificate signing request as for the Developer ID below (step 1), then
Certificates, Identifiers & Profiles → Certificates → + → Apple Distribution, and the `.p12` exported and put in the
two secrets as in steps 3 and 4 there. It is valid for a year; a renewed one goes in the same secrets, and the next
release replaces the profiles of the old one by itself.

## The Mac desktop app's Developer ID

The desktop app's Mac builds (the `.dmg` a person downloads and the `.app.tar.gz` the updater installs) are signed with
a Developer ID Application certificate and notarized by Apple, so macOS opens them without the Gatekeeper warning
(#1365). `.github/workflows/desktop.yml` builds them signed ad hoc and holds no secret, for a pull request and a
release alike; only a release from `main` signs them again, in the `mac-sign` job of
`.github/workflows/desktop-release.yml`, which runs in the protected `release` environment (main only) itself (#2447).
A pull request's build and a `desktop-v*` tag's release stay signed ad hoc, and the release's notes tell Mac users to
choose Open Anyway.

The signing is not in `desktop.yml`: a reusable workflow gets no secret, its own environment's included, unless its
caller passes them, and `secrets: inherit` would hand the six builds the update key and every other repository secret
too.

The secrets, in the `release` environment:

- `MAC_DEVELOPER_ID_P12`: the certificate and its private key, as a `.p12` file encoded in base64 (`base64 -i
  developer-id.p12 | pbcopy`).
- `MAC_DEVELOPER_ID_P12_PASSWORD`: the password the `.p12` was exported with.
- `APPLE_TEAM_ID`, `APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID` and `APP_STORE_CONNECT_KEY`: the iOS
  release's (above), reused for notarization; the team id also picks the certificate's identity.

With any of these six missing, or with Apple refusing a submission, `mac-sign` fails, naming the missing secrets, and
nothing is published, rather than ship from `main` a Mac app that is signed ad hoc or signed but not notarized.
For each Mac build `mac-sign` puts the certificate in a
keychain of its own run, with a random password, and the key in a mode-0600 file, and deletes both at the end. It takes
the `.app` out of the build's `.app.tar.gz` and signs it inside out with the hardened runtime and a timestamp: each
Mach-O file in the bundle with the entitlements it already has (the bundled `limactl` keeps Lima's virtualization one,
`desktop/lima.sh`), then the app with `Entitlements.plist`. Apple notarizes the `.app` (`notarytool`, the App Store
Connect key) and it is stapled; the `.dmg` is made again from Tauri's, with the signed `.app` in place of the old one,
then signed, notarized and stapled; and the `.app.tar.gz` is made again from the stapled `.app`, so the update key in
the `publish` job signs what is shipped. Then its step `Check what ships` checks the files as they are uploaded: the
`.dmg` (`codesign --verify --strict`, `xcrun stapler validate`, `spctl -a -t open --context
context:primary-signature`) and the `botdot.app` inside it and inside the `.app.tar.gz` (`codesign --verify --deep
--strict`, a `Developer ID Application` authority and the hardened runtime, `xcrun stapler validate`, `spctl -a -t
exec`), each `spctl` having to say `source=Notarized Developer ID`. The publish job takes these in place of the ad hoc
ones.

A release run shows it worked when each `mac-sign` job logs `Signing with "Developer ID Application: … (<team id>)" and
notarizing.`, `notarytool: the .app is Accepted` and `notarytool: the .dmg is Accepted`, `The staple and validate
action worked!` twice, and `Check what ships` passes, its `spctl` saying `source=Notarized Developer ID` for the
`.dmg` and both copies of the `.app`; the release's notes then say `Mac: signed and notarized by Apple`.

Making the certificate (the owner, once; only the Account Holder can make a Developer ID certificate):

1. A certificate signing request. In Keychain Access: Keychain Access → Certificate Assistant → Request a Certificate
   From a Certificate Authority, your email, Saved to disk. Or with openssl, which keeps the key out of the keychain:
   `openssl req -new -newkey rsa:2048 -nodes -keyout developer-id.key -out developer-id.csr -subj "/emailAddress=<you>/CN=<your name>/C=<country>"`.
2. In the Apple Developer site: Certificates, Identifiers & Profiles → Certificates → + → Developer ID Application
   (profile type G2 Sub-CA), upload the `.csr`, and download `developerID_application.cer`.
3. Export it with its private key as a `.p12`. Keychain route: open the `.cer` so it lands beside its key in the login
   keychain, then in My Certificates right-click "Developer ID Application: <name> (<team id>)" → Export, as
   Personal Information Exchange (.p12), with a password. openssl route:
   `openssl x509 -inform DER -in developerID_application.cer -out developer-id.pem` and
   `openssl pkcs12 -export -legacy -inkey developer-id.key -in developer-id.pem -out developer-id.p12`
   (`-legacy`, as macOS's `security import` reads no newer encryption).
4. Put the base64 of the `.p12` and its password in the two secrets, then delete the `.p12`, the `.key` and the
   `.csr` from the disk; the copy in the login keychain, if any, is the backup.

The certificate is valid for five years. An expired or revoked one is replaced by a new one in the same two secrets;
builds already notarized and stapled keep opening. The next nightly release with a desktop change, or a run by hand,
is the first signed one.

## Where a release is published

An image's signed release is an index tagged `accounts-release` in its repository, whose annotation
`dev.botdot.release` is the signed manifest (`lib/registry.js`, `RELEASE_TAG`). The same index is also tagged
`accounts-release-<the image digest's 64 hex digits>` and `accounts-release-<its source revision>`, so that an update
can name that release later and find its computer image by the revision (`lib/signed-image.js --at`, [ADR 155](adr/155-an-update-can-name-its-version-and-keeps-a-snapshot-of-each-accounts-data.md)). A botdot from before accounts
reads the tag `release`, which stays at the last version without accounts: a botdot with accounts is installed
again and never offered to one as an update ([ADR 028](adr/028-botdot-serves-several-accounts-on-one-machine-each-walled-off.md)).

## The first install

`install.sh` makes the updater's own check (`lib/signed-image.js`) before it downloads an image from a
registry: it runs that file from the source the installer is in, on the Node image the Dockerfile names
(pinned by its digest), and downloads the signed digest, never the tag. A missing or wrong signature
stops the installer before any download. An image named without a registry is built on the machine and
is not checked.

The nested-Docker stage `make install-real` signs its stand-in images with the fixture key and trusts it
only in the copy of `lib/` it puts beside `install.sh` on its test machine. Nothing else chooses the key
the installer trusts.

## Fixture and rotation

The public fixture signer is rejected by the production pins. Release signers verify
their output against the compiled Node pin before publishing, so an absent secret or
a mismatched private key stops publication. Changing a release key requires updating
all three verifiers; existing clients must trust the new key before releases switch to
it. Do not replace the environment secret alone.
