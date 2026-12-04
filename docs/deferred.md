# Deferred changes

Changes found and deliberately put off, with where they apply and why they wait. The [roadmap](../ROADMAP.md) says when.

## From Phase 1's simplify pass (December 2026)

For Phase 3 (Robust): restructurings that clean up a mechanism but touch many tests; best done when the mechanism needs changing anyway.

- **A card's phase as an explicit field.** `cardMode` (`apps/web/client/page-state.ts`) works the card's mode out on every call from the Session's ending, its ending phase, held events, the intermission time and the slot state, and `advancePage` asks it whether the waiting cursor is shown. A `phase` field on the slot view ("typing", "ending", "intermission", "waiting", "sleeping"), set only where events and time move the view on, would make `cardMode` a lookup and drop the `isCursorShown` parameter.
- **One minimum-display timer.** `waitingCursorShownMs` and `intermissionShownMs` (`apps/web/client/slot-view.ts`) are two timers for "show this for at least so long". One elapsed time per phase, reset when the phase changes, would replace both and the carry-over in `takeNextSession`.
- **One rule for "Valkey is usable".** The readiness check's `hasValkeyAnswered` (`apps/web/server/app.ts`) and the reader loop's match on the error text "Connection closed" (`apps/web/server/reader.ts`) each work around how Bun's client reports a connection that isn't up. One function on a small wrapper around the client would serve both.
- **One ordered queue in the connection handler.** `ConnectionHandler` (`apps/web/server/events.ts`) holds live entries in `held` during the catch-up and then sends through a promise chain. Sending everything through the one chain from the start would drop the two states of `held`.

Not planned unless a measurement shows a need:

- **Typing renders** (`apps/web/client/slot-card.tsx`, `carousel.tsx`): each frame of typing renders every message of the card again, the copies at the carousel's ends render it twice, and the chat measures its layout after each write. A memoized message component and lighter end copies would help. A Session has about 20 messages, so the gain is small.
- **Work per connection** (`apps/web/server/events.ts`): the catch-up reads one slot after another; a new viewer's catch-up reads a Session's whole stream, though it needs only the first entry and the latest message onwards; each event is turned into JSON once per connected browser. It matters only with many viewers at once.
- **Small duplicates:** the Valkey host and port settings are declared by both components, and the doubling of a retry pause is written twice.
