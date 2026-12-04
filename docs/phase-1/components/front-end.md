# Front end

The React page that shows the slots ([architecture §10 Front end](../architecture.md#10-front-end)). It takes the place of the web server's test page (D73). What it must do is in the [spec §4 Viewing](../spec.md#4-viewing), and how it looks is in the [visual design](../visual-design.md).

## Decisions

| Decision | What it says |
|---|---|
| D16 | Bun's dev server and bundler |
| D83 | Our own carousel on CSS scroll-snap |
| D84 | Tests in `bun test` with happy-dom and Testing Library |
| D85 | Desktop screens only |
| D86, D101 | After a refused connection, reconnect with a cursor in the address, keeping each slot's place |
| D87 | The page reads the reveal rates from `GET /settings`, every 30 s |
| D88 | Bun serves the imported page; its files bypass the per-address limits |
| D89 | A hidden tab's display waits and holds later Sessions |
| D102 | In development, Tilt restarts the web server after each sync |
| D92, D101 | A reload keeps your place, getting its Sessions whole by a cursor in the address |

The rest of this doc is my own choices, each with its reason.

## 1. How a slot's view works

The page keeps one *view* per slot: the Session it is showing, how far that Session's text has been typed, where its ending has got to, and how long the intermission and the waiting cursor have been shown. The view is plain data, changed by two functions that know nothing of React, so they can be tested without a browser:

- **applying an event** from the server to the view;
- **advancing time**, which types more text and moves an ending along.

**The view lags behind the server.** The runner waits for each reveal (D66), but a browser can still be behind, for example after its tab was in the background. So the next Session's events can arrive while the previous one is still typing. They are held, and the next Session takes the card only once the previous one has faded to black and its intermission has been shown long enough (S2.8), or, after a *sleeping* ending, once its notice is on screen. Nothing is skipped or hurried (S4.11).

**A reload keeps your place (D92, D101).** When the page is left, a reload included (the `pagehide` event), it saves how far each slot's Session has been typed in the tab's own storage. The reloaded page asks the server for those Sessions from their start ([architecture §5.1](../architecture.md#51-the-sse-stream)) and shows each one at once up to that place, without the waiting cursor, then types on. A new connection after a lost one does the same. If the slot has moved on, the rest of the saved Session comes first, as for any reconnect, while its stream is still there. Without the tab's storage, as in some private windows, a reload starts from the latest message, as before.

**Waiting for the first message.** Nothing of a Session is typed until the card has shown the waiting cursor long enough (S4.6); time it showed before the Session arrived counts. This applies to every Session, also one a new visitor joins halfway. The runner counts the first message's reveal from when it writes it, so when the first answer comes quicker than the cursor's minimum, the page falls a little behind; a shorter intermission on screen makes it up.

**Typing** advances by the role's rate times the time since the last step, with a cap on that time ([architecture §7 Pacing](../architecture.md#7-pacing)).

**Endings.** Once all text is typed:

- *found*, *ran its course*, *interrupted* and *no viewers* stay on screen, then fade to black in steps, then comes the intermission box, for its minimum even if the next Session has already arrived, and for as long as the slot is in its intermission;
- *sleeping* shows the notice below the last message and does not fade (S6.2). With no messages, it shows the notice centred, as a sleeping slot does.

**The Codephrase (S4.15).** As the Explorer types it, the same number of its characters light up wherever it appeared earlier in the Pretender's messages, commentary or output. A message is split into plain and Codephrase *segments*, which React renders as text, never as HTML, because model output is untrusted.

## 2. What a card shows

A card shows the Session in its view for as long as there is something to see. Otherwise it follows the slot's state:

| Slot and view | The card shows |
|---|---|
| A Session with something typed, or ending, that hasn't faded | The chat |
| A Session with nothing typed yet | An empty Explorer box with a cursor (S4.6) |
| Running, and no Session event has arrived yet | The cursor |
| Idle, and no later Session held | The cursor |
| Sleeping, and no later Session held | The sleeping notice |
| Intermission, or a fade not yet followed by its minimum intermission | Black, with a centred grey box saying "intermission" |
| Otherwise, after a fade (the next Session not yet arrived) | The cursor |

A slot that goes idle right after a Session, because nobody was watching, shows the cursor without an intermission.

A Session that ended as *sleeping* keeps its chat and notice until its slot is idle again.

**Commentary,** what only viewers see, is typed first, in italics and dimmed, then the action or output below them. An empty one is left out. The cursor stays solid while text is typed and blinks only while waiting.

The chat follows new text until the viewer scrolls up (S4.13). The latest-text button appears only once new text has arrived while scrolled up.

## 3. Carousel

The carousel (D83) has one card per slot. It loops by **reordering the cards around the focused slot** with the CSS `order` property, then centring the focused card at once. Moving by `order` leaves the cards where they are in the DOM, so each chat keeps its scroll position.

**Copies at the ends.** With three or more slots, each end of the row also has a copy of the card that comes next in the loop, so it is already there while the row slides towards it. A copy can't be clicked or read by a screen reader; if the row settles on one, its slot gets the focus. A copy has its own scroll position and its own torn box shape, so these can differ from the original's: a copy is normally off screen and comes into view only while the row slides. The alternative, making the copy the real card after a slide, would lose the scroll position a viewer left in a chat.

- The focus moves when scrolling settles, on the left and right arrow keys, and on a click on a neighbour's visible sliver. Of the two scroll directions, horizontal changes the slot and vertical moves the chat.
- With two slots there is a neighbour on the right only; with one slot there is nothing to scroll.
- A new visitor lands on an idle slot if there is one, otherwise on the first (S4.5).

## 4. Connection

The browser's `EventSource` reconnects a dropped connection by itself and resumes from its position (S4.12). After an error answer, such as a `429`, it gives up. The page then opens a new one, which names the Sessions it was showing, as after a reload (D86, D101):

- The pause before it doubles while attempts keep failing, up to a maximum, so a limited browser doesn't keep itself limited.
- What the page shows stays until the new connection delivers its first event; then every view starts again, each at its saved place.
- An event that fails the shared schema is skipped with a warning in the console.

After a few seconds without a connection the header says "reconnecting…". Shorter gaps, such as a rollout's, pass unmentioned.

## 5. Settings and presence

- **Reveal rates** come from `GET /settings` (D87). Until the first answer nothing is typed, so the page retries often; after it, a failed refresh keeps the previous rates.
- **Presence** (D21) is sent for the focused slot at once when the focus changes or the tab becomes visible, then on the heartbeat interval while it stays visible. A failed one is only logged: the next follows soon.

## 6. Serving and building

Bun serves the imported `index.html` and its built files (D88). They bypass the Hono app, so the per-address limits of D81 don't apply to them.

- **Development:** Tilt starts the server from source, with Bun's dev server (D16), and restarts it after every synced change; reload the browser to see it. Bun's dev server alone would rebuild the page on a change, but it watches each file's inode, the file's record on disk: Tilt's sync replaces a file with a new one, so the dev server stopped noticing it, while an edit in place was picked up every time (tested in the pods, December 2026). A restart sets its watches up again. Tilt's `restart_process` extension does the restarting (D102), and each restart takes about 5 s, since the server first waits as on any shutdown (D74); the page reconnects and keeps its place (D101).
- **Production image:** the server and page are built ahead with `bun build`. The built server finds the page's files relative to its working directory, so the image starts it from the output folder.
- Built files have content hashes in their names. Bun sends them with an `ETag` and no `Cache-Control`, so a browser may ask again whether its copy is current.
- **Risk during a rollout** (reasoned, not observed): a page loaded from a new pod may ask an old pod for a file it doesn't have, and get a `404`. Reloading after the rollout fixes it.
- The fonts are in the page's files (`@fontsource`), so the page asks nothing of other servers. Only their Latin character sets are included, as the text is expected to be English; other characters show in a fallback font. The build puts the font files inside the style sheet, so each added set would be downloaded by every visitor.

## 7. Limits of Phase 1

Desktop screens only (D85). The card keeps its width and only its height follows the window, so a narrow window cuts it off. Resizing and narrow screens are Phase 4.

With reduced motion turned on in the operating system, the shimmer, the cursor and the amber dot stay still, and an ending turns black in one step, at the time the fade would have finished. Changing slots by arrow key or neighbour click jumps instead of sliding.

## 8. Testing

- **The view, the segments, the page state, the connection:** plain `bun test`, with events and elapsed time as input.
- **The assembled page:** happy-dom and Testing Library (D84).
- **By hand in a real browser:** scrolling, snapping, looping, fades and sizes, which happy-dom can't show because it does no layout.
