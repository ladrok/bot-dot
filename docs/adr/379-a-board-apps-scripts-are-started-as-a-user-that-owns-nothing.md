# ADR-379: A Board app's scripts are started as a user that owns nothing

- **Status:** Accepted (2026-12-30)
- **Changes:** "Try it" of [ADR 354](354-the-chief-asks-at-most-three-questions-then-builds-an-app-onto-the-board.md): who starts the app's scripts, and where they are not started
- **Builds on:** [ADR 007](007-installed-tools-are-pinned-lists-placed-by-a-tools-user.md) (work the server hands to a user of its own, by a fixed operation of the privilege broker), [ADR 131](131-a-bots-commands-end-with-its-run-and-have-limits-on-both-its-shells.md)

## Context

Before an app is published, botdot starts its scripts once in a stand-in for a page, to find one that throws at its start (ADR 354). A model writes those scripts, and since [ADR 368](368-the-chief-can-read-the-web-while-building-an-app.md) it may have read the web first. They run in a process of their own under Node's permission model. This adds the operating system's own walls to it.

## Decision

- **A user for the try.** `botdot-try`, UID 60600, owns no file, is in no other group and is nobody botdot answers on its own port.
- **The broker starts it, from data.** The privilege broker has one more fixed operation, `tryApp`. The request holds the scripts and nothing else: the command, the user, the folder and the empty environment are the broker's. It answers with what `lib/app-smoke.js` found, or that the scripts did not settle in 5 seconds; then the whole process group is ended.
- **No network.** The process is started through `lib/no-network.py`, which puts a seccomp filter on itself and then becomes Node: no process under it can open a connection, to the network or to a socket on this machine. Where the filter cannot be set, the scripts are not started. The container has no right to make a network namespace, and a filter needs none.
- **Node's permission model and the empty environment stay**, as before.
- **Without separate users nothing is started.** On a Mac (`npm start`) everything runs as the owner, and there is no other user to start the scripts as. The check then reads the files and parses the scripts, and tells the build that it is not known whether they start. The same is said when the try gives no answer.
- **botdot's own numbers are botdot's.** A connection from a user numbered 60000 to 62999 that is not the server, the Chief or a bot is refused, so a user added later is a stranger until the code says who it is (the users of Google's `agy` are named by [ADR 380](380-googles-agy-runs-as-a-user-of-its-own-beside-each-bot.md), and reach their run's tools only). The server and the broker read the numbers from one file, `lib/system-users.js`.
- **The server's debugger does not open on a signal**: the broker starts it with `--disable-sigusr1` where Node knows the flag (24 does).

The user is made by the broker when it is first needed, as every other user of botdot's is (`ensureUser`), in the container's own `/etc/passwd`. A new install and an updated one get it the same way, and the installer has nothing to do.

## Alternatives

- **The Chief's user**, as the build run is: a process of that user is the Chief to botdot, with all its controls, while the run has eight tools.
- **Not starting the scripts at all**: the mistakes it finds are the common ones, and the owner would meet them on the Board.
- **A container for each try**: seconds and memory for a check of milliseconds.

## Consequences

- The image's Python is needed for a try. It is there for the bots' runs already.
- On a Mac an app that throws at its start is published, and the owner sees it. Only development runs there.
- `test/app-try.test.js` tries it with the real broker, as root on Linux; `test/app-builds.test.js` what is said without the broker.
