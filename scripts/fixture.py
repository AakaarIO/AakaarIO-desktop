#!/usr/bin/env python3
"""Writes the large project that the performance budgets are measured on.

    python3 scripts/fixture.py <folder> [files]      50,000 files unless told otherwise

About 5,000 folders of small TypeScript, JSON, CSS and Markdown files, a `node_modules` that Git
ignores, and one folder with 5,000 entries. Always the same content. Never commit the result.
"""
import json, os, random, sys
from pathlib import Path

WORDS = "order item price user cart total list view page form field theme route query cache state".split()
NEEDLE = "zebraCrossing"  # In one file of a hundred, for the search measurements.


def code(name, dice, needle):
    lines = [f"/** {name}: generated for measurements. */", f'import {{ use{name} }} from "./{name}.hooks";', ""]
    for n in range(dice.randint(3, 12)):
        a, b = dice.sample(WORDS, 2)
        lines += [
            f"export function {a}{b.title()}{n}({a}: string, {b}: number) {{",
            f"  const {a}Label = `${{{a}}} is ${{{b} * {dice.randint(2, 99)}}}`;",
            f"  return {{ {a}, {b}, label: {a}Label }};",
            "}",
            "",
        ]
    if needle:
        lines.append(f"export const {NEEDLE} = {len(lines)};")
    return "\n".join(lines) + "\n"


def write(root, files):
    dice = random.Random(1)
    root.mkdir(parents=True)
    (root / ".gitignore").write_text("node_modules/\ndist/\n*.log\n")
    (root / "package.json").write_text(json.dumps({"name": "fixture", "private": True}, indent=2))
    many = root / "src/many"
    many.mkdir(parents=True)
    for n in range(5000):
        (many / f"icon-{n:04}.ts").write_text(f"export const icon{n} = {n};\n")
    left = files - 5002
    folder = 0
    while left > 0:
        group, area = dice.choice(WORDS), dice.choice(WORDS)
        here = root / f"packages/{group}-{folder % 40}/src/{area}/{folder}"
        here.mkdir(parents=True)
        folder += 1
        for n in range(min(left, 9)):
            name = f"{dice.choice(WORDS).title()}{dice.choice(WORDS).title()}{n}"
            kind = dice.choices([".tsx", ".ts", ".css", ".json", ".md"], [4, 4, 1, 1, 1])[0]
            text = code(name, dice, dice.random() < 0.01) if kind.startswith(".ts") else f"{name}\n" * 20
            (here / (name + kind)).write_text(text)
            left -= 1
    for n in range(500):
        here = root / f"node_modules/package-{n}/lib"
        here.mkdir(parents=True)
        for m in range(10):
            (here / f"{m}.js").write_text(f"module.exports = {m}; // {NEEDLE}\n")


if __name__ == "__main__":
    target = Path(sys.argv[1])
    if target.exists():
        sys.exit(f"{target} exists already")
    write(target, int(sys.argv[2]) if len(sys.argv) > 2 else 50_000)
    print(sum(len(names) for _, _, names in os.walk(target)), "files in", target)
