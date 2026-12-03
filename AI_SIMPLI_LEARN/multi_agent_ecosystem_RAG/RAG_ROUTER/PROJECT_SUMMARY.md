# Project Summary: Agentic RAG Router-Retriever (CrewAI)

## Objective
Build a multi-agent RAG system that takes a natural-language question and does three things:
- decides **where** the answer should come from: a static domain PDF, the live web, or the LLM alone;
- retrieves evidence from that source only;
- returns a grounded answer with full reasoning traceability.

The dataset is the Transformer paper *"Attention Is All You Need"* (Vaswani et al., 2017).

## Approach
| Component | Implementation |
|-----------|----------------|
| Orchestration | CrewAI 1.15: two sequential single-task crews (Router → Retriever) linked by a typed contract |
| Router Agent | No tools, `temperature=0`, explicit routing rules; outputs a Pydantic `RouteDecision {route, refined_query, reason, confidence}` |
| Retriever Agent | Built per request with **exactly one** tool for the chosen route; answers only from that evidence |
| PDF tool | `crewai_tools.PDFSearchTool`: OpenAI `text-embedding-3-small` + persistent local Qdrant (`storage/qdrant`), top-5 chunks |
| Web tool | LangChain `TavilySearchResults` wrapped as a CrewAI `BaseTool` (summary + top-5 hits with URLs) |
| LLM | `gpt-4o-mini` (configurable through `.env`) |
| Fallback | If the PDF route answers `NOT_FOUND`, the orchestrator re-runs retrieval on the web route |
| Logging | `TraceLogger`: JSONL events from agent `step_callback`, task `callback` and the orchestrator, plus CrewAI `output_log_file` |
| Demo | `rag_router.ipynb` (notebook) and `rag_router.py` (CLI, `--demo`, `--json`) |

## How each requirement is met
| Requirement (problem statement) | Where |
|---|---|
| At least two agents with defined roles | `build_router()` (*Query Router*), `build_retriever()` (*Knowledge Retriever*) |
| Accept a question → route → retrieve → grounded answer | `ask()` → `route_question()` → `retrieve_answer()` → `RAGResult` |
| PDF search tool (`crewai_tools` PDFSearchTool) | `get_pdf_tool()` |
| Web search tool (`TavilySearchResults`) | `TavilyWebSearchTool` → `langchain_community...TavilySearchResults` |
| Optional direct-LLM path | `route = "llm"`, a Retriever with no tools |
| Framework choice justified | README §6 |
| Clear input-output flow between agents | `RouteDecision` Pydantic model passed as `{question, refined_query}` inputs |
| Interaction / reasoning logs | `logs/trace_*.jsonl`, `logs/crew_*.txt`; visualised in the notebook |
| Working demo with PDF **and** web retrieval | Notebook §4 (end-to-end PDF, web and LLM questions), §5 (PDF→web fallback), §6 (trace) |
| README: architecture, agent logic, coordination, challenges and trade-offs | `README.md` §2 and §7 |

## Expected results
These are the expected routes for the demo questions. Exact wording varies between runs.

| Question | Expected route | Grounding |
|---|---|---|
| What is multi-head attention and why does the Transformer use it? | `pdf` | Paper §3.2.2 |
| BLEU score of the big Transformer on WMT 2014 EN-DE? | `pdf` | 28.4 BLEU (paper Table 2) |
| Latest developments in large language models this month? | `web` | Tavily results with source URLs |
| Explain what a Python list comprehension is. | `llm` | Model knowledge, no retrieval |
| Current citation count of the paper (notebook §5, PDF forced) | `pdf` → `NOT_FOUND` → `web` | Demonstrates the fallback |

Observations:
- Typed router output removed all free-text parsing between the agents.
- Giving the retriever a single tool keeps routing decisions authoritative.
- The persistent vector index makes repeat runs fast. Only the first run pays the embedding cost.

## Limitations
- Routing quality depends on the LLM and the prompt rules. Ambiguous questions (e.g. "Transformer variants in 2025") may go to either `pdf` or `web`.
- Only one source per question, apart from the PDF→web fallback. There is no hybrid answer that merges sources.
- `TavilySearchResults` is deprecated in LangChain in favour of `langchain_tavily.TavilySearch`. It is kept because the brief names it.
- There is no automated evaluation set. Correctness is checked manually from the demo and the traces.

## Future work
- A hybrid route that retrieves from both sources and cites each.
- A small labelled routing set to measure router accuracy, plus answer-faithfulness scoring (e.g. RAGAS).
- Answer caching, and streaming responses in a simple UI (Streamlit or Gradio).
- Multi-document support (several PDFs, each with its own collection), with the router choosing among them.
- OpenTelemetry or Langfuse tracing in place of the JSONL logger, for production use.
