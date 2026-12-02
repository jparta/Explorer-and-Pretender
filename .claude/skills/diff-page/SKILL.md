---
name: diff-page
description: Publish a diff of changes for the author as a review page, with a "Mark reviewed" button per continuous change and each change tagged with the request it answers. Use when handing over changes to review.
---

# Diff page

1. Write a spec file, `.review/<round>/<name>.json`. Its fields are described at the top of [diff-page.py](diff-page.py). Give every request a `summary` (1–2 sentences) and `details` (paragraphs), both written for someone who has forgotten what the item was about.
2. Build the page. The tool is written in Python, unlike the rest of the project, so run it with `python`, which must be installed:

   ```sh
   python .claude/skills/diff-page/diff-page.py .review/<round>/<name>.json .review/<round>/<name>.html
   ```

3. Publish it as an Artifact with the `db` capability. The author's marks are in the collection `reviewed`: one document per reviewed change, keyed by its file and its lines with the unchanged ones around them, so a change shows as unreviewed again when any of those are edited.

After changing the tool, run its tests with Python yourself (`bun run check:all` doesn't cover them):

```sh
python -m unittest discover -s .claude/skills/diff-page
```

The page's own script has no tests; try it in a browser.

The author's requirements for the page:

- One box per file, its changes in order with a few unchanged lines around them.
- A "hunk" is one continuous run of removed and added lines, and each has its own mark, on a bar at its top that stays on screen while scrolling through it.
- That bar names the file before the line number.
- A toolbox at the top right opens on hover (or tap) into round tool buttons, each with a tooltip, and closes by itself when the pointer leaves. It keeps some room from the corner, and its icons are centred drawings, not text characters. Its tool so far: jump to the next unreviewed change.
- In a run, all removed lines come first, then all added ones.
- Hovering (or tapping) a request's tag shows its summary and, under it, the longer version labelled "More detail", with no extra click.

The tags are matched by the spec's regexes, so they can be wrong or missing ("Other"); say so on the page.
