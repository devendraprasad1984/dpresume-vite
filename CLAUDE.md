# CLAUDE.md — dpresume-vite

## Graph first: check `graphify-out/` before burning tokens

This repo ships a built graphify knowledge graph in `graphify-out/` (tracked in git).
For any question about the codebase — "where is X?", "what calls Y?", "how does Z work?",
architecture/relationship questions — answer from the graph BEFORE any raw exploration
(rg/grep, reading whole files, spawning search agents):

1. **Overview (cheapest):** read `graphify-out/GRAPH_REPORT.md` — community map, god nodes
   (the core abstractions), surprising connections.
2. **Precise lookups (tens of tokens each, print `file:line` like rg):**
   - `graphify def NAME` — where NAME is defined
   - `graphify callers NAME [--depth N]` / `graphify callees NAME` — call sites
   - `graphify chain FROM TO`, `graphify importers FILE`, `graphify tests NAME`
   - `graphify outline FILE` — a file's symbols with line numbers instead of reading it
   - `callers` already rg-cross-checks its output — don't grep again to confirm.
3. **Broad questions:** `graphify query "<question>"` (returns a scoped subgraph; cap with
   `--budget N`), `graphify path A B`, `graphify explain NODE`.
4. **Node detail:** each node in `graphify-out/graph.json` carries `source_file` +
   `source_location` (`L<line>`) — Read only those lines, not the file.

Fall back to raw rg/Read only when: the graph has no answer, the target is outside graph
coverage (below), or you need literal strings, config values, or comments (rg is right for those).

## Graph coverage & freshness

- **Coverage: `src/` only** (174 files, 525 nodes, 866 edges — built 2026-12-11).
  Top-level dirs outside `src/` (`npm-express-redis/`, `aws-tunnel/`, `__tests__/`, `SanskarApp/`, …)
  are NOT in the graph → go straight to raw search for those.
- The report's "Unclassified" list = files not represented in the graph; skip the graph for those.
- The graph is a snapshot. Compare the report header (date + file count) against recent changes
  to `src/`; if `src/` moved materially, run `/graphify --update` first (or fall back to raw search).
- After substantial edits to `src/`, run `/graphify --update` and commit `graphify-out/` so the
  next session gets a current graph.

## Vault

Session context and durable project knowledge live in `~/workspace/obsidian_memory` — see
`~/.claude/AGENTS.md` for the protocol.
