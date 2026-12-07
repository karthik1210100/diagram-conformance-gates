#!/usr/bin/env python3
"""The import graph of a Python codebase, as {"edges": [...]} for a component contract's @edges line.

    python3 -I extract-python.py [ROOT] > .conformance/python-edges.json

Every `import x` / `from x import y` becomes an edge from the importing file to the repo file it resolves to,
or to `pkg:<top-level module>` for anything outside the repo (third-party and standard library alike).
Modules are found from the repo root and from src/. Standard library only; reads code, never runs it.
"""
import ast
import json
import os
import subprocess
import sys


def python_files(root):
    try:
        out = subprocess.run(["git", "-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "*.py"],
                             capture_output=True, check=True).stdout.decode()
        files = [f for f in out.split("\0") if f]
    except (OSError, subprocess.CalledProcessError):
        files = []
        for d, dirs, names in os.walk(root):
            dirs[:] = [x for x in dirs if x not in {".git", ".venv", "venv", "node_modules", "__pycache__", "build", "dist"}]
            files += [os.path.relpath(os.path.join(d, n), root) for n in names if n.endswith(".py")]
    return sorted(f.replace(os.sep, "/") for f in files if os.path.isfile(os.path.join(root, f)))


def module_index(files):
    """dotted module name -> file, for modules importable from the root or from src/."""
    index = {}
    for f in files:
        for prefix in ("", "src/"):
            if not f.startswith(prefix):
                continue
            parts = f[len(prefix):-3].split("/")
            if parts[-1] == "__init__":
                parts = parts[:-1]
            if parts and all(p.isidentifier() for p in parts):
                index.setdefault(".".join(parts), f)
    return index


def own_module(f, index):
    return next((m for m, path in index.items() if path == f), None)


def resolve(name, index):
    """The repo file for a dotted name (longest importable prefix), or None."""
    parts = name.split(".")
    for i in range(len(parts), 0, -1):
        hit = index.get(".".join(parts[:i]))
        if hit:
            return hit
    return None


def edges_of(root, f, index):
    try:
        tree = ast.parse(open(os.path.join(root, f), encoding="utf-8").read(), filename=f)
    except (SyntaxError, UnicodeDecodeError) as err:
        print(f"skipped {f}: {err}", file=sys.stderr)
        return []
    me = own_module(f, index) or ""
    package = me if f.endswith("__init__.py") else me.rpartition(".")[0]
    edges = []
    for node in ast.walk(tree):
        names = []
        if isinstance(node, ast.Import):
            names = [a.name for a in node.names]
        elif isinstance(node, ast.ImportFrom):
            base = node.module or ""
            if node.level:
                up = package.split(".") if package else []
                up = up[: len(up) - (node.level - 1)] if node.level > 1 else up
                base = ".".join([p for p in up + ([node.module] if node.module else []) if p])
            # "from pkg import sub" may import the submodule pkg.sub
            names = [f"{base}.{a.name}" if base else a.name for a in node.names if a.name != "*"] or [base]
        for name in names:
            target = resolve(name, index)
            to = target if target else f"pkg:{name.split('.')[0]}"
            if to != f:
                edges.append({"from": f, "to": to, "line": node.lineno})
    return edges


def main():
    root = sys.argv[1] if len(sys.argv) > 1 else "."
    files = python_files(root)
    index = module_index(files)
    seen, edges = set(), []
    for f in files:
        for e in edges_of(root, f, index):
            key = (e["from"], e["to"])
            if key not in seen:
                seen.add(key)
                edges.append(e)
    json.dump({"edges": edges}, sys.stdout, indent=1)
    print()


if __name__ == "__main__":
    main()
