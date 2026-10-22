"""Stamp every script and stylesheet URL in index.html with a hash of its contents.

Browsers keep files from a static host for a while (GitHub Pages: ten minutes). Without this,
a new index.html can run beside JavaScript cached from the previous version, and the page stops
before it draws anything. With it, each version of the page asks for its own files by name.

Run before committing whenever anything under src/ changes:

    python stamp.py
"""

import hashlib
import json
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent
INDEX = ROOT / "index.html"
BEGIN = "<!-- stamp:begin (written by stamp.py) -->"
END = "<!-- stamp:end -->"


def digest(path):
    return hashlib.sha1(path.read_bytes()).hexdigest()[:10]


def main():
    scripts = sorted((ROOT / "src").rglob("*.js"))
    # an import map rewrites every module's URL, including the ones modules import from each other
    imports = {}
    for path in scripts:
        rel = "./" + path.relative_to(ROOT).as_posix()
        imports[rel] = f"{rel}?v={digest(path)}"
    importmap = json.dumps({"imports": imports}, indent=2, ensure_ascii=False)
    css = ROOT / "src" / "ui" / "style.css"

    block = "\n".join(
        [
            BEGIN,
            f'    <link rel="stylesheet" href="src/ui/style.css?v={digest(css)}" />',
            '    <script type="importmap">',
            "\n".join("    " + line for line in importmap.splitlines()),
            "    </script>",
            f'    <script type="module" src="{imports["./src/main.js"][2:]}" onerror="window.__yohakuFail && __yohakuFail()"></script>',
            f"    {END}",
        ]
    )
    html = INDEX.read_text(encoding="utf-8")
    pattern = re.compile(re.escape(BEGIN) + r".*?" + re.escape(END), re.S)
    if not pattern.search(html):
        raise SystemExit("index.html has no stamp markers")
    INDEX.write_text(pattern.sub(lambda _: block.strip(), html), encoding="utf-8")
    print(f"stamped {len(scripts)} scripts and style.css")


if __name__ == "__main__":
    main()
