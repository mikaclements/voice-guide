#!/usr/bin/env python3
"""Count a pull request's changed lines the way the size limit counts them.

Added lines between the merge base and the head (removed lines don't count: a deletion is quick to review), leaving out lockfiles, binary files
and files marked `linguist-generated` in .gitattributes. A docs-only change counts as 0. CI runs it
on each pull request; one labelled `size-exception` (a label only a maintainer applies) skips it.

Usage: pr_size.py BASE [HEAD]   prints the count; exits 1 when it is over LIMIT, 2 when git fails
"""

import os
import subprocess
import sys

# A PR of up to about 600 changed lines can be read in one sitting; past 800 the developer decides.
WARN = 600
LIMIT = 800
LOCKFILES = {
    "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "bun.lockb", "poetry.lock", "uv.lock",
    "Pipfile.lock", "Cargo.lock", "go.sum", "Gemfile.lock", "composer.lock", "flake.lock",
}  # fmt: skip
DOC_ENDINGS = (".md", ".txt", ".rst", ".adoc")


def git(repo, *args):
    # quotePath off, so a path with non-ASCII characters comes back as it is written in .gitattributes.
    cmd = ["git", "-C", str(repo), "-c", "core.quotePath=false", *args]
    return subprocess.run(cmd, capture_output=True, text=True)


def counted_size(repo, base, head="HEAD"):
    out = git(repo, "diff", "--numstat", "--no-renames", f"{base}...{head}")
    if out.returncode != 0:
        # A base that can't be resolved must not read as an empty change.
        raise RuntimeError(f"git diff {base}...{head} failed: {out.stderr.strip()}")
    rows = []
    for line in out.stdout.splitlines():
        added, _removed, path = line.split("\t", 2)
        if added == "-" or os.path.basename(path) in LOCKFILES:
            continue
        rows.append((int(added), path))
    if not rows or all(p.endswith(DOC_ENDINGS) for _, p in rows):
        return 0
    attrs = git(repo, "check-attr", "linguist-generated", "--", *[p for _, p in rows]).stdout
    generated = {
        a.rsplit(": linguist-generated: ", 1)[0]
        for a in attrs.splitlines()
        if a.endswith((": linguist-generated: true", ": linguist-generated: set"))
    }
    return sum(n for n, p in rows if p not in generated)


def main(argv):
    if not argv:
        sys.exit(__doc__)
    try:
        size = counted_size(".", argv[0], argv[1] if len(argv) > 1 else "HEAD")
    except RuntimeError as e:
        print(e)
        sys.exit(2)
    print(f"{size} changed lines (limit {LIMIT})")
    if size > LIMIT:
        print(
            "Over the limit: split the pull request, or the developer adds the size-exception label."
        )
        sys.exit(1)


if __name__ == "__main__":
    main(sys.argv[1:])
