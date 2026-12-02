"""Makes a review page from a git diff: coloured, with changed words highlighted, and the
author's requests in a side panel. Each hunk is tagged with every request it answers (by
the regexes in the spec, matched against its added and removed lines); ticking requests
in the panel filters them: a change no ticked request matches is dimmed if it shares a git
hunk with one that does, and left out otherwise.

Usage: python .claude/skills/diff-page/diff-page.py <spec.json> <out.html>
spec.json: {
  "title": "...", "intro": "...", "range": "A..B", "files": ["path", ...] (optional),
  "context": unchanged lines shown around a change (optional, 3 if left out),
  "requests": [{"id": "R1", "text": "the author's words", "match": ["regex", ...],
                "summary": "1-2 sentences, shown on hovering the tag",
                "details": ["a paragraph", ...] (shown under the summary)}, ...],
  "other": {"summary": ..., "details": [...]} (optional, for the "Other" tag)
}
Hunks no request matches are tagged "Other".
"""
import difflib, html, json, re, subprocess, sys

spec = json.load(open(sys.argv[1], encoding="utf-8"))
CONTEXT_LINES = spec.get("context", 3)
# The options make the output independent of the user's git settings.
diff = subprocess.run(
    ["git", "-c", "core.quotepath=false", "diff", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/",
     f"-U{CONTEXT_LINES}", spec["range"], "--", *spec.get("files", [])],
    capture_output=True, text=True, encoding="utf-8", check=True,
).stdout


def parse_diff(diff):
    """The diff's files, each with its name, git's hunks and what its header says. A line is
    read as a header only before the file's first hunk: after it, a line starting with
    "---" or "+++" is a removed or added line."""
    files, hunk = [], None
    for line in diff.split("\n"):
        if line.startswith("diff --git "):
            same = re.match(r"diff --git a/(.*) b/\1$", line)
            files.append({"name": same.group(1) if same else line[11:], "hunks": [], "notes": []})
            hunk = None
        elif line.startswith("@@"):
            m = re.match(r"@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@", line)
            hunk = {"file": files[-1]["name"], "old": int(m.group(1)), "new": int(m.group(2)), "lines": []}
            files[-1]["hunks"].append(hunk)
        elif hunk is not None:
            if line and line[0] in " +-":
                hunk["lines"].append(line)
        elif line.startswith("+++ b/"):
            files[-1]["name"] = line[6:].rstrip("\t")
        elif line.startswith("rename to "):
            files[-1]["name"] = line[10:]
        elif line.startswith(("rename from ", "new file", "deleted file", "old mode", "new mode", "Binary files")):
            files[-1]["notes"].append("binary content" if line.startswith("Binary") else line)
    return files


def ranges_of(hunk, block, context):
    """A git hunk can hold several continuous runs of removed and added lines. Returns one
    range per run: its lines, the unchanged lines to show before it (and after it, for the
    block's last run), and the lines with context that its saved mark is keyed by."""
    ls, ranges, i, shown_until = hunk["lines"], [], 0, 0
    while i < len(ls):
        if ls[i][0] == " ":
            i += 1
            continue
        end = i
        while end < len(ls) and ls[end][0] != " ":
            end += 1
        start = i
        while start > 0 and i - start < context and ls[start - 1][0] == " ":
            start -= 1
        stop = end
        while stop < len(ls) and stop - end < context and ls[stop][0] == " ":
            stop += 1
        ranges.append({
            "file": hunk["file"],
            "block": block,
            "old": hunk["old"] + sum(l[0] != "+" for l in ls[:i]),
            "new": hunk["new"] + sum(l[0] != "-" for l in ls[:i]),
            "keyed": ls[start:stop],
            "before": ls[shown_until:i],
            "changed": ls[i:end],
            "after": [],
        })
        i = shown_until = end
    if ranges:
        ranges[-1]["after"] = ls[shown_until:]
    return ranges


def ranges_of_file(file, block):
    """The file's ranges. A file with no changed lines (renamed only, binary, empty, mode
    changed) still gets one, which says so, so nothing is left off the page."""
    if file["hunks"]:
        return [r for i, h in enumerate(file["hunks"]) for r in ranges_of(h, f"{block}.{i}", CONTEXT_LINES)]
    lines = [f" (no changed lines: {', '.join(file['notes'])})"]
    return [{"file": file["name"], "block": f"{block}.0", "old": 0, "new": 0,
             "keyed": lines, "before": [], "changed": lines, "after": []}]


hunks = [r for block, file in enumerate(parse_diff(diff)) for r in ranges_of_file(file, block)]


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


def to_rows(ls):
    rows, i = [], 0
    while i < len(ls):
        if ls[i][0] == " ":
            rows.append(["ctx", html.escape(ls[i][1:])])
            i += 1
            continue
        rem, add = [], []
        while i < len(ls) and ls[i][0] == "-":
            rem.append(ls[i][1:])
            i += 1
        while i < len(ls) and ls[i][0] == "+":
            add.append(ls[i][1:])
            i += 1
        for k in range(max(len(rem), len(add))):
            a = rem[k] if k < len(rem) else None
            b = add[k] if k < len(add) else None
            if a is not None and b is not None:
                da, db = words_diff(a, b)
                rows += [["rem", da], ["add", db]]
            elif a is not None:
                rows.append(["rem", html.escape(a)])
            else:
                rows.append(["add", html.escape(b)])
    return rows


out = []
for h in hunks:
    changed = " ".join(l[1:] for l in h["changed"])
    tags = [r["id"] for r in spec["requests"] if any(re.search(p, changed) for p in r["match"])] or ["Other"]
    out.append({"tags": tags, "file": h["file"], "block": h["block"], "old": h["old"], "new": h["new"],
                "rows": to_rows(h["keyed"]), "before": to_rows(h["before"]),
                "changed": to_rows(h["changed"]), "after": to_rows(h["after"])})

requests = spec["requests"] + ([{"id": "Other", "text": "Changes no request asked for", **spec.get("other", {})}] if any("Other" in h["tags"] for h in out) else [])
page = open(__file__.replace("diff-page.py", "diff-page.template.html"), encoding="utf-8").read()
# "<" is written as an escape, so no text in the data can end the page's script.
as_script_json = lambda value: json.dumps(value, ensure_ascii=False).replace("<", "\\u003c")
filled = {"TITLE": html.escape(spec["title"]), "INTRO": html.escape(spec["intro"]),
          "HUNKS": as_script_json(out), "REQUESTS": as_script_json(requests)}
# One pass, so a placeholder's name inside the diff or the spec stays as it is.
page = re.sub("__(TITLE|INTRO|HUNKS|REQUESTS)__", lambda m: filled[m.group(1)], page)
open(sys.argv[2], "w", encoding="utf-8").write(page)
print(f"{len(out)} hunks, tags: " + ", ".join(f"{r['id']}={sum(r['id'] in h['tags'] for h in out)}" for r in requests))
