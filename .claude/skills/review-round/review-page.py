"""Makes the review page from the reviewer's review.json and the round's git diff.

Usage: python .claude/skills/review-round/review-page.py <review.json> <out.html>

Each hunk of the diff goes to the first tour layer whose line ranges it overlaps (same
file, new-side lines; old-side for a removed file); hunks no layer covers are shown
under "Not in the tour". Changed words within a changed line are highlighted.
"""
import difflib, html, json, os, re, subprocess, sys

review = json.load(open(sys.argv[1], encoding="utf-8"))
diff = subprocess.run(
    ["git", "diff", "-U3", review["range"]],
    capture_output=True, text=True, encoding="utf-8", check=True,
).stdout


def words_diff(a, b):
    ta, tb = re.findall(r"\s+|\S+", a), re.findall(r"\s+|\S+", b)
    oa, ob = [], []
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, ta, tb, autojunk=False).get_opcodes():
        x, y = html.escape("".join(ta[i1:i2])), html.escape("".join(tb[j1:j2]))
        if op == "equal":
            oa.append(x)
            ob.append(y)
        else:
            if x:
                oa.append(f"<del>{x}</del>")
            if y:
                ob.append(f"<ins>{y}</ins>")
    return "".join(oa), "".join(ob)


# Parse the diff into hunks.
hunks, old_file, new_file, cur = [], None, None, None
for line in diff.split("\n"):
    if line.startswith("--- "):
        old_file = line[6:] if line.startswith("--- a/") else None
    elif line.startswith("+++ "):
        new_file = line[6:] if line.startswith("+++ b/") else None
    elif line.startswith("@@"):
        m = re.match(r"@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@", line)
        removed = new_file is None
        cur = {
            "file": old_file if removed else new_file,
            "removedFile": removed,
            "old": int(m.group(1)), "oldCount": int(m.group(2) or 1),
            "new": int(m.group(3)), "newCount": int(m.group(4) or 1),
            "lines": [],
        }
        hunks.append(cur)
    elif cur is not None and line and line[0] in " +-" and not line.startswith(("+++", "---")):
        cur["lines"].append(line)


def rows_of(h):
    """Rows as [kind, oldNo, newNo, html], with removed and added lines paired for word highlights."""
    rows, ls, i, o, n = [], h["lines"], 0, h["old"], h["new"]
    while i < len(ls):
        if ls[i][0] == " ":
            rows.append(["ctx", o, n, html.escape(ls[i][1:])])
            o, n, i = o + 1, n + 1, i + 1
            continue
        rem, add = [], []
        while i < len(ls) and ls[i][0] == "-":
            rem.append(ls[i][1:])
            i += 1
        while i < len(ls) and ls[i][0] == "+":
            add.append(ls[i][1:])
            i += 1
        paired = min(len(rem), len(add))
        rem_html, add_html = [], []
        for k in range(max(len(rem), len(add))):
            if k < paired:
                a, b = words_diff(rem[k], add[k])
                rem_html.append(a)
                add_html.append(b)
            elif k < len(rem):
                rem_html.append(html.escape(rem[k]))
            else:
                add_html.append(html.escape(add[k]))
        for x in rem_html:
            rows.append(["rem", o, None, x])
            o += 1
        for x in add_html:
            rows.append(["add", None, n, x])
            n += 1
    return rows


def span(h):
    return (h["old"], h["old"] + h["oldCount"] - 1) if h["removedFile"] else (h["new"], h["new"] + h["newCount"] - 1)


out = []
for index, h in enumerate(hunks):
    start, end = span(h)
    # The first layer with a range that overlaps the hunk; `order` is that range's position
    # in the layer, so the layer shows its hunks in the order the reviewer listed its ranges.
    layer, order = None, 0
    for l in review["tour"]:
        for position, r in enumerate(l["ranges"]):
            if r["file"] == h["file"] and r["start"] <= end and start <= r["end"]:
                layer, order = l["id"], position
                break
        if layer:
            break
    out.append({"id": f"h{index}", "file": h["file"], "start": start, "end": end,
                "layer": layer, "order": order, "rows": rows_of(h)})

template = open(os.path.join(os.path.dirname(__file__), "review-page.template.html"), encoding="utf-8").read()
data = json.dumps({"review": review, "hunks": out}, ensure_ascii=False).replace("<", "\\u003c")
page = template.replace("__TITLE__", html.escape(review["title"])).replace("__DATA__", data)
open(sys.argv[2], "w", encoding="utf-8").write(page)
in_tour = sum(1 for h in out if h["layer"])
print(f"{len(out)} hunks, {in_tour} in the tour, {len(out) - in_tour} not; {len(review['items'])} items")
