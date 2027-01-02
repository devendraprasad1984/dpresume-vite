#!/usr/bin/env python3
"""Convert all HTML files in ~/workspace/obsidian_memory/AI_HTML_OUTPUT to light mode."""

from __future__ import annotations

import pathlib
import re

HTML_DIR = pathlib.Path("/Users/devendra/workspace/obsidian_memory/AI_HTML_OUTPUT")
DARK_BG_RE = re.compile(
    r"(background(?:-color)?\s*:\s*)#(0f172a|111827|020617|0b1120|0b1220|1e293b|0d1117|161b22|16181d)\b",
    re.IGNORECASE,
)


def strip_dark_media_blocks(css: str) -> str:
    """Remove any `@media (prefers-color-scheme: dark) { ... }` block cleanly."""
    pattern = re.compile(r"@media\s*\([^)]*prefers-color-scheme\s*:\s*dark[^)]*\)\s*\{", re.IGNORECASE)
    while True:
        match = pattern.search(css)
        if not match:
            break
        start = match.start()
        idx = match.end()
        depth = 1
        while idx < len(css) and depth > 0:
            ch = css[idx]
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
            idx += 1
        css = css[:start] + css[idx:]
    return re.sub(r"\n{3,}", "\n\n", css)


def convert_css_to_light(css: str) -> str:
    css = strip_dark_media_blocks(css)
    css = re.sub(r"color-scheme\s*:\s*light\s+dark\s*;", "color-scheme: light;", css, flags=re.IGNORECASE)
    css = re.sub(r"color-scheme\s*:\s*dark\s*;", "color-scheme: light;", css, flags=re.IGNORECASE)

    is_dark_page = bool(
        re.search(r"--bg\s*:\s*#(0|1)", css, re.IGNORECASE)
        or re.search(r"body\s*\{[^}]*background(?:-color)?\s*:\s*#(0|1)", css, re.IGNORECASE)
    )

    if is_dark_page:
        css = _single_pass_dark_tokens(css)

    # Lighten any remaining dark surface/code-block backgrounds cleanly property-by-property
    def lighten_rule_block(match: re.Match[str]) -> str:
        block = match.group(0)
        if not DARK_BG_RE.search(block):
            return block
        block = DARK_BG_RE.sub(r"\g<1>#f1f5f9", block)
        block = re.sub(
            r"(color\s*:\s*)#(e2e8f0|f9fafb|f8fafc|f1f5f9)\b",
            r"\g<1>#0f172a",
            block,
            flags=re.IGNORECASE,
        )
        return block

    css = re.sub(r"[^{}]+\{[^{}]*\}", lighten_rule_block, css)
    return css


def _single_pass_dark_tokens(css: str) -> str:
    var_map = {
        "--bg": "#f8fafc",
        "--card": "#ffffff",
        "--border": "#e2e8f0",
        "--text": "#0f172a",
        "--fg": "#0f172a",
        "--muted": "#475569",
        "--accent": "#0369a1",
        "--code-bg": "#f1f5f9",
        "--ok": "#15803d",
        "--warn": "#b45309",
        "--err": "#b91c1c",
    }
    for var_name, light_val in var_map.items():
        css = re.sub(
            rf"({re.escape(var_name)}\s*:\s*)#[0-9a-fA-F]{{3,6}}",
            rf"\g<1>{light_val}",
            css,
        )

    token_map = {
        "#f8fafc": "#0f172a",
        "#f1f5f9": "#0f172a",
        "#e2e8f0": "#0f172a",
        "#cbd5e1": "#334155",
        "#94a3b8": "#475569",
        "#bae6fd": "#0369a1",
        "#7dd3fc": "#0369a1",
        "#fde68a": "#92400e",
        "#38bdf8": "#0369a1",
        "#4ade80": "#15803d",
        "#34d399": "#15803d",
        "#fbbf24": "#b45309",
        "#f87171": "#b91c1c",
        "#020617": "#f1f5f9",
        "#0b1120": "#f1f5f9",
        "#0d1117": "#f8fafc",
        "#161b22": "#ffffff",
        "#1e293b": "#ffffff",
        "#0f172a": "#f8fafc",
    }

    lines = []
    hex_re = re.compile("|".join(re.escape(k) for k in token_map), re.IGNORECASE)
    for line in css.splitlines(keepends=True):
        if re.match(r"^\s*--[a-zA-Z0-9-]+\s*:", line):
            lines.append(line)
            continue
        lines.append(hex_re.sub(lambda m: token_map.get(m.group(0).lower(), m.group(0)), line))

    css = "".join(lines)
    # Apply rgba() replacement AFTER hex substitution so #f1f5f9 is not flipped back to dark
    css = re.sub(r"rgba\(\s*15\s*,\s*23\s*,\s*42\s*,\s*0\.[0-9]+\s*\)", "#f1f5f9", css)
    return css


def main() -> int:
    changed = []
    unchanged = []
    for p in sorted(HTML_DIR.glob("*.html")):
        if p.name == "notes.txt":
            continue
        orig = p.read_text(encoding="utf-8", errors="replace")

        def replace_style(m: re.Match[str]) -> str:
            return f"{m.group(1)}{convert_css_to_light(m.group(2))}{m.group(3)}"

        updated = re.sub(
            r"(<style[^>]*>)(.*?)(</style>)",
            replace_style,
            orig,
            flags=re.DOTALL | re.IGNORECASE,
        )
        if updated != orig:
            p.write_text(updated, encoding="utf-8")
            changed.append(p.name)
        else:
            unchanged.append(p.name)

    print(f"Total HTML files checked: {len(changed) + len(unchanged)}")
    print(f"Updated in this pass:     {len(changed)}")
    print(f"Already clean light mode: {len(unchanged)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
