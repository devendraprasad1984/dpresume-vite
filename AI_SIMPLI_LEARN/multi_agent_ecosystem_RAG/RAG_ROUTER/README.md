# Agentic RAG: Router-Retriever System with PDF and Web Search Tools

A multi-agent Retrieval-Augmented Generation (RAG) system built with **CrewAI**.

- A **Router agent** reads a natural-language question and decides where the answer should come from.
- A **Retriever agent** answers using **only** that source:
  - the *"Attention Is All You Need"* paper (PDF vector search), or
  - the live web (Tavily), or
  - the LLM's own knowledge (no retrieval).

Every agent step, tool call and hand-off is written to a JSONL trace log.

| Route | Used for                                                    | Tool                                                        |
|-------|-------------------------------------------------------------|-------------------------------------------------------------|
| `pdf` | Transformer architecture / paper content                    | `crewai_tools.PDFSearchTool` (OpenAI embeddings + Qdrant)   |
| `web` | Recent, real-time or external facts                         | LangChain `TavilySearchResults` wrapped as a CrewAI tool    |
| `llm` | General knowledge that needs no retrieval (optional path)   | none, the LLM answers directly                              |

---

## 1. Folder contents

| File | Purpose |
|------|---------|
| `rag_router.py` | Core solution and CLI: agents, tools, orchestration, logging. The notebook imports it. |
| `rag_router.ipynb` | **Demo notebook** (the deliverable): routing, PDF and web retrieval, fallback, trace visualisation. |
| `trasformer_research_paper-dataset.pdf` | Dataset: Vaswani et al., 2017. |
| `requirements.txt` | Pinned Python dependencies. |
| `.env.example` | Template for API keys and model names. |
| `run.sh` | One-shot setup and run helper. |
| `PROJECT_SUMMARY.md` | Short project summary (objective, approach, results, limitations). |
| `logs/` *(generated)* | Trace logs, CrewAI logs, JSON results. |
| `storage/qdrant/` *(generated)* | Persistent local vector index of the PDF. |

---

## 2. Architecture

```mermaid
flowchart TD
    Q[User question] --> R["Router Agent<br/>(Query Router)<br/>output_pydantic = RouteDecision"]
    R -- "route = pdf" --> P["Retriever Agent<br/>+ PDFSearchTool<br/>(Qdrant vector search)"]
    R -- "route = web" --> W["Retriever Agent<br/>+ Tavily web search"]
    R -- "route = llm" --> L["Retriever Agent<br/>no tool"]
    P -- "answer == NOT_FOUND" --> W
    P --> A[Grounded answer + source]
    W --> A
    L --> A
    R -. step / task callbacks .-> T[("logs/trace_*.jsonl")]
    P -.-> T
    W -.-> T
    L -.-> T
```

```
question ─▶ Router crew ─▶ RouteDecision{route, refined_query, reason, confidence}
                                  │
            ┌─────────────────────┼─────────────────────┐
            ▼                     ▼                     ▼
   Retriever + PDF tool   Retriever + Web tool   Retriever (no tool)
            │  NOT_FOUND ───────▶ │                     │
            └──────────▶ RAGResult (answer, source, timings, trace file) ◀┘
```

### Agent roles and responsibilities

**Router Agent (`role="Query Router"`)**
- Analyses the question only. It never answers it, has no tools and cannot delegate.
- Follows explicit routing rules (`ROUTER_GUIDE` in `rag_router.py`):
  - Transformer and paper topics go to `pdf`.
  - Current, "latest" or post-2017 topics go to `web`.
  - Definitions, basic coding and maths go to `llm`.
  - If a Transformer question could be either `pdf` or `web`, it prefers `pdf`.
- Returns a **typed** `RouteDecision` (Pydantic, via `output_pydantic`) with these fields:
  - `route` (`pdf` / `web` / `llm`)
  - `refined_query` (a search-friendly rewrite)
  - `reason` (one sentence)
  - `confidence` (0–1)
- If the model's output can't be parsed, it falls back defensively to `llm`.

**Retriever Agent (`role="Knowledge Retriever"`)**
- Built per request and given **only the tool for the chosen route**, so it cannot "wander" to another source.
- Uses the original question plus the router's `refined_query`, and answers from the tool's evidence only.
- Per-route behaviour:
  - **pdf:** may try 1–2 query variations, quotes numbers exactly, and returns the literal `NOT_FOUND` if the paper doesn't contain the answer.
  - **web:** answers from the search results and appends a `Sources:` list of URLs.
  - **llm:** gives a concise answer from model knowledge.

### Coordination flow (input → output)

1. `ask(question)` creates a `TraceLogger` with a unique `run_id`.
2. **Routing:** `route_question()` runs a one-agent, one-task crew and gets back a `RouteDecision`.
3. **Retrieval:** `retrieve_answer()` builds a Retriever crew with the tool for the route and passes it `{question, refined_query}`.
4. **Fallback:** if the PDF route returns `NOT_FOUND`, the system logs a `fallback` event and re-runs retrieval on the web route.
5. The result is returned as a `RAGResult` with these fields:
   - question, route, final_source, refined_query, reason, confidence
   - answer, fallback_used, seconds, trace_file

The two agents work as a **pipeline of two crews** (not a single crew with delegation). The router's structured output is the explicit contract between them.

### Tools

- **`PDFSearchTool`** (`crewai_tools`)
  - Chunks and embeds the PDF with `text-embedding-3-small` and stores the vectors in a **persistent local Qdrant** DB (`storage/qdrant`).
  - Returns the top 5 chunks with similarity ≥ 0.35.
  - Chunk ids are content hashes, so re-runs upsert rather than duplicate.
- **Web search** (`TavilyWebSearchTool`)
  - A CrewAI `BaseTool` (`name="web_search"`) that calls LangChain's `TavilySearchResults`, the class named in the brief.
  - Returns Tavily's summary answer plus the top 5 hits (title, URL, snippet).
  - On failure (e.g. a bad key) it returns a readable error string instead of crashing.
- **LLM:** `gpt-4o-mini` at `temperature=0`. Change it with `OPENAI_MODEL_NAME`.

### Interaction logging and traceability

Every run writes three kinds of file to `logs/`:

| File | Content |
|------|---------|
| `trace_<timestamp>_<runid>.jsonl` | One JSON event per line. See the event types below. |
| `crew_<timestamp>_<runid>.txt` | CrewAI's own task/agent log (`output_log_file`). |
| `results_<timestamp>.json` | Final `RAGResult`s (only with `--json`). |

Each trace event has `ts`, `run_id`, `stage` (`router`, `retriever:pdf|web|llm`, `orchestrator`) and `event`. Event types:
- `start` and `decision`, from the router
- `tool_call`: tool name, tool input, the agent's thought, and the observation (truncated)
- `agent_finish`
- `task_complete`
- `fallback`
- `result`

The notebook loads these into a pandas DataFrame to show **which agent did what, with which tool, in what order**.

---

## 3. Setup

Prerequisites:
- **Python 3.10–3.13.** CrewAI does **not** support 3.14 yet; this project uses 3.12.
- An **OpenAI API key** (LLM + embeddings) and a **Tavily API key** (<https://app.tavily.com>, free tier is fine).

```bash
cd AI_SIMPLI_LEARN/multi_agent_ecosystem_RAG/RAG_ROUTER

# 1. Virtual environment (uv recommended; plain venv also works)
uv venv --python 3.12 .venv            # or: python3.12 -m venv .venv
source .venv/bin/activate

# 2. Dependencies
uv pip install -r requirements.txt      # or: pip install -r requirements.txt

# 3. API keys
cp .env.example .env
#   then edit .env:  OPENAI_API_KEY=sk-...   TAVILY_API_KEY=tvly-...
```

`.env` is git-ignored. Never commit real keys.

---

## 4. How to run

### Option A: one-shot helper

```bash
./run.sh                                   # creates .venv if needed, runs the 4 demo questions, writes JSON results
./run.sh "What is positional encoding?"    # ask a single question
```

### Option B: CLI

```bash
source .venv/bin/activate

python rag_router.py --demo                # 4 demo questions (pdf, pdf, web, llm), verbose agent output
python rag_router.py --demo --quiet --json # compact output + logs/results_*.json
python rag_router.py "What is multi-head attention?"
python rag_router.py "Who won the latest Formula 1 race?"
python rag_router.py --help
```

### Option C: Jupyter notebook (the submission demo)

```bash
source .venv/bin/activate
python -m ipykernel install --user --name rag-router --display-name "Python (rag-router)"   # once
jupyter notebook rag_router.ipynb          # or: jupyter lab
```

Select the **Python (rag-router)** kernel, then **Run → Run All Cells**. The notebook walks through these sections:
1. Environment check.
2. PDF index build and a direct PDF-tool query (proves the vector search works).
3. Router-only probe: routing decisions for 6 questions, as a table.
4. End-to-end demo: router and retriever on PDF, web and LLM questions, with a results table.
5. PDF → web fallback demo.
6. Trace-log visualisation: event timeline, tool calls per agent, fallback events.
7. Ask your own question.

> The first run takes about 30–60 s longer while the PDF is embedded into `storage/qdrant`. Later runs reuse the index.

---

## 5. Seeing the output

Console output per question (example shape):

```
========================================================================================
Q: What BLEU score did the big Transformer model achieve on the WMT 2014 English-to-German task?
Route: PDF  (confidence 0.95)  →  source: PDF: Attention Is All You Need
Why  : Asks for a specific result reported in the Transformer paper.
Query: Transformer big model BLEU WMT 2014 English-German
Time : 7.8s   Trace: logs/trace_20260101_120000_ab12cd34.jsonl
----------------------------------------------------------------------------------------
The big Transformer model achieved a BLEU score of 28.4 on WMT 2014 English-to-German ...
========================================================================================
```

Inspect the logs:

```bash
ls -lt logs/                                          # newest files first
tail -n 20 logs/trace_*.jsonl                         # raw JSONL events
python -m json.tool --json-lines < "$(ls -t logs/trace_*.jsonl | head -1)"   # pretty-print latest trace
jq -c '{stage, event, tool}' logs/trace_*.jsonl       # compact timeline (if jq is installed)
jq 'select(.event=="decision")' logs/trace_*.jsonl    # router decisions only
jq 'select(.event=="fallback")' logs/trace_*.jsonl    # PDF→web fallbacks
cat "$(ls -t logs/results_*.json | head -1)"          # final answers from a --json run
less "$(ls -t logs/crew_*.txt | head -1)"             # CrewAI's own log
```

Reset the state:

```bash
rm -rf logs storage     # removes traces and the vector index (it is rebuilt on the next run)
```

---

## 6. Why CrewAI

- **Role-based agents out of the box.** `role`, `goal` and `backstory` map directly to the brief's "defined roles and responsibilities".
- **First-class tools.** `crewai_tools.PDFSearchTool` gives PDF RAG (chunking, embeddings, vector store) in a few lines, and any function can be wrapped as a `BaseTool`.
- **Structured hand-off.** `Task(output_pydantic=RouteDecision)` gives a typed, validated router output, so the retriever never has to parse free text.
- **Built-in observability.** `step_callback`, `task callback` and `output_log_file` provide the hooks for the reasoning trace without extra infrastructure.
- **Lightweight.** CrewAI is simpler than LangGraph for a linear two-stage pipeline, and gives more structure than hand-rolled prompt chaining.

---

## 7. Challenges and trade-offs

| Challenge | Decision / trade-off |
|-----------|---------------------|
| Router must be reliable and machine-readable | Pydantic `output_pydantic` + explicit routing rules + `temperature=0`; defensive fallback to `llm` if parsing fails. |
| Retriever could ignore the route and use any tool | Retriever is built **per route with exactly one tool**. Strict separation, at the cost of rebuilding a small agent per call. |
| PDF can't answer everything that "sounds" like the paper (e.g. citation counts) | `NOT_FOUND` sentinel + automatic **PDF → web fallback**, logged as a `fallback` event. Adds one extra crew run in that case. |
| `PDFSearchTool` calls the OpenAI embeddings API as soon as it is constructed | The PDF tool is built **lazily** (`lru_cache`) and only for the `pdf` route, so web and LLM questions never touch the embedder. |
| Re-indexing the PDF every run is slow and costly | Persistent **local Qdrant** in `storage/qdrant`; content-hash chunk ids make re-runs idempotent. |
| Two crews vs one crew with delegation | Two sequential crews give a deterministic, debuggable flow and clean logs. Delegation would let the LLM decide the flow, which is less predictable. |
| Brief names `TavilySearchResults`, which LangChain now marks deprecated | Used as specified, wrapped in a CrewAI `BaseTool`, with the deprecation warning silenced. Swap to `langchain_tavily.TavilySearch` later if needed. |
| Cost and latency | `gpt-4o-mini` + `text-embedding-3-small`, top-5 chunks, ≤ 5 retriever iterations. A typical answer takes about 5–15 s. |
| Python 3.14 is not supported by CrewAI | The venv is pinned to Python 3.12. |

---

## 8. Troubleshooting

| Symptom | Fix |
|---------|-----|
| `Missing environment variables: OPENAI_API_KEY ...` | Create `.env` from `.env.example` and fill in the keys. |
| `401 Unauthorized` from OpenAI / Tavily | The key is wrong or expired. Check `.env` (no quotes or spaces). |
| `Web search failed: HTTPError(...)` in an answer | Tavily key or quota problem. |
| `crewai` install fails / `requires-python` error | You are on Python 3.14. Recreate the venv with 3.12: `uv venv --python 3.12 .venv`. |
| Notebook can't import `rag_router` / wrong packages | Select the `Python (rag-router)` kernel and start Jupyter from this folder. |
| Stale or odd PDF answers after changing the embedding model | `rm -rf storage` to rebuild the index. |
