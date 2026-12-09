---
name: choices-page
description: Build the page where the author answers a round's choices (Keep or Change), the "Exhibition Desk" format. Use when a round or a piece of work has choices made in implementation that the author must review, other than the reading tour that review-round makes.
---

# Choices page

The author reviews choices, not code ([AGENTS.md, Review](../../../AGENTS.md#review)). This is how the page that holds them is built. It is a published artifact, not a repository file, so the format is written down here and the live example is the reference. The page is the **Exhibition Desk**, one page reused from round to round; it also holds the status, what the author can do meanwhile, and the round's choices.

## Layout

- A narrow column, 720 px, light and dark themes. A heading and one line, then an **answered counter**.
- **Big** choices (at most 5) and **small** choices (at most 10) as compact cards.
- Answers are saved with the artifact `db` capability, in collection `decisions`, so the next session reads them back.

## One card

Every card has the same three blocks and the same labels. Check this before publishing: the author found inconsistent labels.

1. **Context,** shown, not folded: enough background (technologies, how the parts interact, terms) that someone new to the area can answer. A term gets a dotted underline and a hover tooltip.
2. **Before → After.** Before and after mean before and after *the change the choice is about* (the commit), never "the Keep option" and "the Change option". Show the actual lines, as they were and as they are (config, code, command), and the result where it differs, such as the rendered value. After is what **Keep** keeps.
3. **Instead.** What **Change** would do, as its own third block. A choice about a new thing shows what the alternative would look like.

Under the blocks: the **Risk** in plain words, a pros and cons table where clicking an option's column header picks it, the buttons **Keep** and **Change**, and a note field.

## Reversals

A card whose Change option would undo an answer the author already gave says so in its first line ("This reverses your <id> answer"), names the cost that only showed while building, and says how big it really is. Offer a reversal only when that cost is real.

## Before handing over

- Each card can be answered on its own, in plain words, with the terms explained ([writing for the author](../../../AGENTS.md#always)).
- Read the `db` answers of the last round first, and act on them, before telling the author to answer new ones.
- The reading tour, the tests as a spec and the quiz come from [review-round](../review-round/SKILL.md); this skill is only the choices page.
