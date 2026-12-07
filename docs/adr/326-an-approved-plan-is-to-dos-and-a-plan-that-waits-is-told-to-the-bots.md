# ADR-326: An approved plan is to-dos, and a plan that waits is told to the bots

- **Status:** Accepted (2026-12-07, the owner's decision)
- **Owning task:** the owner's report of 7 December 2026: asked to "remove ios todos", the project's manager bot answered there was none, while the plan card in the same panel held "iOS: TestFlight as soon as Apple activates the account"
- **Amends:** [ADR 118](118-a-lead-is-started-on-its-teams-plan-items-and-reports-at-the-owners-rhythm.md) (what the lead is started on), [ADR 110](110-a-company-is-a-place-of-its-own-with-teams-that-each-have-one-lead.md) (the week's plan), [ADR 115](115-a-projects-to-do-is-shared-by-its-bots-and-the-owner-and-a-repeating-item-comes-back-when-done.md) (the to-do's items)

## Context

The project's To-do panel shows the Chief's weekly plan ("This week": up to ten items, each with its team, with Change and Approve) above the to-do's items. To the owner, everything in the panel called To-do is a to-do. In the data they are two lists: the plan is `plan` on the project, the items are `todos`. A team's bot is told only of `todos` (`list_project_todos`, its turn's to-do note), so it could not know of a plan item, and said, truthfully by what it could see, that there was none.

## Decision

- **One panel, one kind of item.** Before the owner approves, "This week" is a proposal card, with Change and Approve as before. After Approve it is gone from the panel and its items are ordinary to-dos: ticked, reassigned, dated and deleted like any other.
- **Approve makes each plan item a to-do, once.** It is for the lead of the item's team, or for the owner when the item has no team or its team is gone; due on the Sunday of the plan's week; `by` is `"chief"`, as the Chief's own items are, so the item starts no bot by itself (ADR 115, ADR 190: only the owner's dated items do) and the lead's start below stays the one start. The to-do carries `plan: <week>` (the Monday) and `planTeam`, the team its item named, and the plan carries `converted: true`. The plan is not converted twice: not by a second Approve, not by a read, and not again after the owner deleted the to-dos. A new plan of the same week does not make an item whose text a to-do of that week already has.
- **A plan changed after Approve is the same plan.** The card is gone after Approve, so the owner changes an approved plan by asking the Chief, whose `set_company_plan` puts back an unapproved plan for the week. That plan keeps what the first one made (`made`: each to-do's id, text, bot and day as made) and which leads were started (`started`). While it waits, the to-dos of the first version stay and the bots' note says so. When the owner approves it, the to-dos the first version made that the new items no longer name are removed, if each is as it was made: open, with the same text, bot and day, and no note, doing or result. One the owner or a bot changed or ticked stays, and one the owner removed stays removed: a redraft that still names it does not make it again. A reworded item is a new to-do and the old wording goes. A team whose lead was already started is started again only when it got an item it had not been given; a dropped item starts nobody. An item that moved to another team keeps the to-do it had.
- **The lead's start (ADR 118) is kept, and reads the to-dos.** Once a plan is converted, a team's items for its lead's start are the open to-dos of the plan's week that name that team (`planTeam`): what the owner ticked or deleted is no longer asked of it, and a bot that leads two teams is started once for each, on its own items only. The start prompt says the items are on the to-do and are ticked there. Before conversion the plan's own items are read, as before. `plan.started` and the retry at botdot's next look are unchanged. The items of no team still go to the Chief, who is told they are on the to-do for the owner.
- **A plan that waits is told to the bots.** A team bot's turn names the plan's items, numbered, as the Chief's proposal for the week that waits for the owner's OK, and says that only the Chief or the owner (Change on the card) changes it, so a bot asked to remove or change one says that and never claims it does not exist. `list_project_todos` (`open` and `all`) lists the same items after the to-dos, marked as plan items. Their text and the teams' names go through the same quote as every other line (AGENTS.md rule 6).
- **A plan approved before this is converted once, when it is of this week.** At botdot's next look and at the owner's next read of the project, an approved plan of this week that has no `converted` is made to-dos by the same step as Approve; an older week's is left as it was. The step writes nothing when there is nothing to make, and a full list never fails a read.
- **The cap holds.** The list keeps 200 items (ADR 115). Approve makes way by the oldest done items, as an added item does, and never by an open one; when that is not enough Approve is refused whole (`409`, `full`), the plan still waits and nothing changes.
- **The apps draw the card only while the plan waits.** The web page and the Android app (`ProjectPlan.of`, shared with iOS) show "This week" for a plan that waits, and for an approved one the server has not made to-dos of (`converted` absent: an older server, or a plan of an earlier week), so a plan never shows nowhere.

## Alternatives

- **Show the plan's items as to-dos in the panel without storing them as to-dos.** Rejected: bots, ticking, reassigning and deleting would each need a second path for a plan item, and the bots would still not see them.
- **Make every plan item a to-do when the Chief drafts it, before the owner's OK.** Rejected: a proposal the owner has not approved would be work the leads can read and start on; the owner's Approve is what ADR 118 starts the leads on.
- **Let a bot remove a plan item.** Rejected: only the Chief or the owner changes the plan; a bot that is asked says where it is changed.
- **Mark the owner's removal on the plan so the lead start knows.** Not needed: the lead reads the to-dos that remain.

## Consequences

- A plan's items are on the project's calendar and in a bot's note as dated to-dos for the Sunday; an item of no team is the owner's.
- An approved plan's items count among the 200; a plan of ten makes ten.
- The plan stays stored after Approve (the Chief's prompt, the standup's "This week's plan" and ADR 118's `started` read it); the to-dos are what the owner works on.
- An older app that does not know `plan` on a to-do shows it as any to-do; one that draws the approved plan card shows the card and the to-dos both until it is updated.
