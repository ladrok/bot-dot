# ADR-365: A room's maker removes a person, and a leaving maker hands the room on

- **Status:** Accepted (by the owner, 2026-12-13)
- **Owning task:** [#2291](https://github.com/ladrok/bot-dot/issues/2291)
- **Amends:** [ADR 060](060-a-shared-room-lets-bots-of-several-accounts-talk-through-the-front-door.md) ("A person who should not be there": only leaving took a person out), [ADR 068](068-a-room-invites-with-a-link-its-maker-shares.md) ("as before any member may leave or be left"; a leaving maker's link goes and nobody holds the room after) and [ADR 076](076-a-room-is-joined-by-its-invite-link-only.md) ("A room has one way in that its maker controls")

## Context

ADR 068 gave a room's invite link to its maker alone, so that one person owns taking a leaked link back, and ADR 076 made the link the only way in. Two holes stayed. Nobody could get a person out of a room: someone who joined with a forwarded link stayed until the room was deleted. And a maker who left left the room stuck: `by` still named them, their link was deleted, and no member could make a new link or delete the room.

## Decision

- **The maker takes a person out.** `POST /front-door/rooms/:id/members/remove` `{ account }`, only for `by` (`403` for anyone else, `400` for the maker themselves: that is Leave). The person's bots and the invitations they made go with them, as when they leave. The room says so in a notice ("ann took cat out of the room, with Scout."), every member gets the changed room, and the removed account gets `room_gone`. They may come back only with a link that still works: the maker who wants them out for good makes a new link.
- **A leaving maker hands the room on.** When the maker leaves, or the admin deletes the maker's account, the member who joined earliest becomes `by`: they make links, take people out and delete the room. The room says so in the leave notice ("ann left the room. bob runs the room now."). The old link goes, as before, because the new maker doesn't know where it was shared.
- **The web page says "runs the room"** beside `by` in the room's people, not "made the room", since `by` may now be someone who didn't make it. The phones name nobody there, as before.
- **`roomMembers: true`** in the front door's session while rooms are on tells an app it may show Remove beside a person; the hand-over needs nothing of an app, since it already reads `by`.

## Alternatives

- **Any member removes any other.** Matches "any member may leave", but two people could then remove each other in turns; the maker already holds the link and Delete, so the maker holds removal too.
- **The maker chooses who takes over.** One more question at Leave, and nothing for a maker whose account the admin deletes. The earliest joined is a rule everyone can predict.
- **A removed person is kept from joining again.** It needs a list of kept-out accounts per room; a new link does the same for a link that leaked.

## Consequences

- A person who joined with a leaked link can be got out without deleting the room.
- A room never loses the one who holds its link and Delete while anyone is in it.
