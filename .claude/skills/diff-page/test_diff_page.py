"""Tests of diff-page.py through its command line: a throwaway git repository goes in, the
page comes out. Run: python -m unittest discover -s .claude/skills/diff-page
(not part of `bun run check:all`)."""
import html, json, os, re, subprocess, sys, tempfile, unittest

SCRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "diff-page.py")


class DiffPageTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.repo = directory.name
        self.git("init", "-q")

    def git(self, *args):
        identity = ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "core.autocrlf=false"]
        subprocess.run(["git", *identity, *args], cwd=self.repo, check=True, capture_output=True)

    def commit(self, files):
        """Writes each file (None deletes it) and commits."""
        for name, content in files.items():
            path = os.path.join(self.repo, name)
            if content is None:
                os.remove(path)
            else:
                with open(path, "wb") as f:
                    f.write(content if isinstance(content, bytes) else content.encode())
        self.git("add", "-A")
        self.git("commit", "-q", "--allow-empty", "-m", "change")

    def make_page(self, **spec):
        spec = {"title": "t", "intro": "i", "range": "HEAD~1..HEAD", "requests": [], **spec}
        with open(os.path.join(self.repo, "..spec.json"), "w", encoding="utf-8") as f:
            json.dump(spec, f)
        subprocess.run([sys.executable, SCRIPT, "..spec.json", "..page.html"], cwd=self.repo, check=True, capture_output=True)
        with open(os.path.join(self.repo, "..page.html"), encoding="utf-8") as f:
            return f.read()

    def data(self, page, name):
        """The value the page's script gets for `const <name> = ...`."""
        start = page.index(f"const {name} = ") + len(f"const {name} = ")
        return json.JSONDecoder().raw_decode(page, start)[0]

    def changed_lines(self, page, kind):
        return [html.unescape(re.sub(r"</?(ins|del)>", "", text))
                for hunk in self.data(page, "HUNKS") for k, text in hunk["changed"] if k == kind]

    def test_lines_that_look_like_file_headers_are_shown(self):
        self.commit({"a.md": "one\n---\n-- note\ntwo\n"})
        self.commit({"a.md": "one\n++ more\ntwo\n"})
        page = self.make_page()
        self.assertEqual(self.changed_lines(page, "rem"), ["---", "-- note"])
        self.assertEqual(self.changed_lines(page, "add"), ["++ more"])
        self.assertEqual({h["file"] for h in self.data(page, "HUNKS")}, {"a.md"})

    def test_deleted_files_keep_their_names(self):
        self.commit({"a.txt": "a\n", "b.txt": "b\n"})
        self.commit({"a.txt": None, "b.txt": None})
        self.assertEqual([h["file"] for h in self.data(self.make_page(), "HUNKS")], ["a.txt", "b.txt"])

    def test_files_without_changed_lines_are_listed(self):
        self.commit({"old.txt": "same\n" * 5})
        self.commit({"old.txt": None, "new.txt": "same\n" * 5, "image.bin": b"\0\1\2", "empty.txt": ""})
        listed = {h["file"] for h in self.data(self.make_page(), "HUNKS")}
        self.assertEqual(listed, {"new.txt", "image.bin", "empty.txt"})

    def test_placeholder_and_script_text_leave_the_data_readable(self):
        self.commit({"a.txt": "x\n"})
        self.commit({"a.txt": "__REQUESTS__ __HUNKS__\n"})
        request = {"id": "R1", "text": "</script><b>", "match": ["REQUESTS"]}
        page = self.make_page(requests=[request], intro="Map<string>")
        self.assertEqual(self.changed_lines(page, "add"), ["__REQUESTS__ __HUNKS__"])
        self.assertEqual(self.data(page, "REQUESTS")[0]["text"], "</script><b>")
        self.assertEqual(page.count("</script>"), 1)
        self.assertIn("Map&lt;string&gt;", page)

    def test_unchanged_lines_are_shown_without_asking(self):
        self.commit({"a.txt": "1\n2\n3\n4\n5\n"})
        self.commit({"a.txt": "1\n2\nchanged\n4\n5\n"})
        hunk = self.data(self.make_page(), "HUNKS")[0]
        self.assertEqual([text for _, text in hunk["before"]], ["1", "2"])
        self.assertEqual([text for _, text in hunk["after"]], ["4", "5"])


if __name__ == "__main__":
    unittest.main()
