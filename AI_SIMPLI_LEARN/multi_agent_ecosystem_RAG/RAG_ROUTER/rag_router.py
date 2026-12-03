"""
Agentic RAG: Router-Retriever System with PDF and Web Search Tools
https://platform.openai.com/
https://app.tavily.com/onboarding

==================================================================

A two-agent CrewAI system that answers a user question from the most suitable
source:

    user question
        │
        ▼
    ┌───────────────┐   RouteDecision (pdf | web | llm, refined_query, reason)
    │ Router Agent  │ ───────────────────────────────────────────────┐
    └───────────────┘                                                │
                                                                     ▼
                                              ┌──────────────────────────────────┐
                                              │ Retriever Agent                  │
                                              │  pdf → PDFSearchTool (Qdrant RAG)│
                                              │  web → TavilyWebSearchTool       │
                                              │  llm → no tool (model knowledge) │
                                              └──────────────────────────────────┘
                                                                     │
                       NOT_FOUND in PDF? ── fallback to web ─────────┤
                                                                     ▼
                                                              final answer + trace

* The Router agent only *decides*; it never answers. Its output is a typed
  Pydantic object, so the hand-off to the Retriever is deterministic.
* The Retriever agent is built per request with ONLY the selected tool, so it
  cannot wander to the wrong source.
* Every agent step, tool call and task result is written to a JSONL trace in
  ``logs/`` (plus CrewAI's own ``output_log_file``) for debugging and grading.

Usage
-----
    python rag_router.py "What is multi-head attention?"
    python rag_router.py --demo            # runs the built-in demo questions
    python rag_router.py --demo --quiet    # same, without CrewAI verbose output

Required environment variables (see ``.env.example``):
    OPENAI_API_KEY   - LLM + embeddings for the PDF vector index
    TAVILY_API_KEY   - web search
    OPENAI_MODEL_NAME (optional, default ``gpt-4o-mini``)
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import uuid
import warnings
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

from dotenv import load_dotenv

# --------------------------------------------------------------------------------------
# Paths & environment. Must run before crewai is imported so CrewAI's storage (and the
# PDF vector index) lives inside this project instead of the user's app-data folder.
# --------------------------------------------------------------------------------------
BASE_DIR = Path(__file__).resolve().parent
PDF_PATH = BASE_DIR / "trasformer_research_paper-dataset.pdf"
LOG_DIR = BASE_DIR / "logs"
STORAGE_DIR = BASE_DIR / "storage"
QDRANT_DIR = STORAGE_DIR / "qdrant"

load_dotenv(BASE_DIR / ".env")
os.environ.setdefault("CREWAI_STORAGE_DIR", str(STORAGE_DIR))
os.environ.setdefault("CREWAI_TRACING_ENABLED", "false")
os.environ.setdefault("OTEL_SDK_DISABLED", "true")
# Closure callbacks are fine here: this project never uses CrewAI checkpoint/restore.
warnings.filterwarnings("ignore", message="A function callback cannot be saved in a checkpoint")

from crewai import LLM, Agent, Crew, Process, Task  # noqa: E402
from crewai.tools import BaseTool  # noqa: E402
from crewai_tools import PDFSearchTool  # noqa: E402
from pydantic import BaseModel, Field  # noqa: E402

MODEL_NAME = os.getenv("OPENAI_MODEL_NAME", "gpt-4o-mini")
EMBEDDING_MODEL = os.getenv("OPENAI_EMBEDDING_MODEL", "text-embedding-3-small")
PDF_COLLECTION = "transformer_paper"
NOT_FOUND = "NOT_FOUND"

DEMO_QUESTIONS: list[str] = [
    # PDF: answered by "Attention Is All You Need"
    "What is multi-head attention and why does the Transformer use it?",
    "What BLEU score did the big Transformer model achieve on the WMT 2014 English-to-German task?",
    # Web: recent / real-time information
    "What are the latest developments in large language models this month?",
    # LLM: general knowledge, no retrieval needed
    "Explain in two sentences what a Python list comprehension is.",
]


def check_env() -> list[str]:
    """Return the names of required environment variables that are missing."""
    return [k for k in ("OPENAI_API_KEY", "TAVILY_API_KEY") if not os.getenv(k)]


# --------------------------------------------------------------------------------------
# Structured router output
# --------------------------------------------------------------------------------------
class RouteDecision(BaseModel):
    """Typed decision produced by the Router agent."""

    route: Literal["pdf", "web", "llm"] = Field(
        description="pdf = the Transformer paper; web = current/external info; llm = general knowledge"
    )
    refined_query: str = Field(description="Search-friendly rewrite of the user question")
    reason: str = Field(description="One-sentence justification for the chosen route")
    confidence: float = Field(ge=0, le=1, description="Confidence in the route, 0..1")


# --------------------------------------------------------------------------------------
# Tools
# --------------------------------------------------------------------------------------
class WebSearchInput(BaseModel):
    query: str = Field(description="The web search query")


class TavilyWebSearchTool(BaseTool):
    """Real-time web search: LangChain's ``TavilySearchResults`` wrapped as a CrewAI ``BaseTool``."""

    name: str = "web_search"
    description: str = (
        "Searches the live web for current events, recent news, and any information that "
        "is not in the Transformer research paper. Input: a concise search query."
    )
    args_schema: type[BaseModel] = WebSearchInput
    max_results: int = 5

    def _run(self, query: str) -> str:
        with warnings.catch_warnings():  # class is flagged deprecated but is the one the brief names
            warnings.simplefilter("ignore")
            from langchain_community.tools.tavily_search import TavilySearchResults

            tavily = TavilySearchResults(
                max_results=self.max_results, search_depth="basic", include_answer=True
            )
        # response_format="content_and_artifact": content = cleaned hits, artifact = raw API reply
        results, raw = tavily._run(query)
        if isinstance(results, str):  # the wrapper returns the error text as a string
            return f"Web search failed: {results}"
        lines: list[str] = []
        if raw.get("answer"):
            lines.append(f"Summary: {raw['answer']}\n")
        for i, r in enumerate(results, 1):
            content = (r.get("content") or "").strip().replace("\n", " ")
            lines.append(f"[{i}] {r.get('title', '')}\nURL: {r.get('url', '')}\n{content[:600]}\n")
        return "\n".join(lines) or "No web results found."


@lru_cache(maxsize=1)
def get_pdf_tool() -> PDFSearchTool:
    """Build (once per process) the PDF RAG tool backed by a local Qdrant index.

    Chunk ids are content hashes, so re-indexing on a new run upserts the same points
    rather than duplicating them.
    """
    QDRANT_DIR.mkdir(parents=True, exist_ok=True)
    return PDFSearchTool(
        pdf=str(PDF_PATH),
        collection_name=PDF_COLLECTION,
        limit=5,
        similarity_threshold=0.35,
        config={
            "embedding_model": {"provider": "openai", "config": {"model_name": EMBEDDING_MODEL}},
            "vectordb": {"provider": "qdrant", "config": {"options": {"path": str(QDRANT_DIR)}}},
        },
    )


@lru_cache(maxsize=1)
def get_web_tool() -> TavilyWebSearchTool:
    return TavilyWebSearchTool()


@lru_cache(maxsize=1)
def get_llm() -> LLM:
    return LLM(model=MODEL_NAME, temperature=0)


# --------------------------------------------------------------------------------------
# Tracing / logging
# --------------------------------------------------------------------------------------
def _clip(value: Any, n: int = 800) -> str:
    s = value if isinstance(value, str) else str(value)
    return s if len(s) <= n else s[:n] + " …"


@dataclass
class TraceLogger:
    """Collects agent steps, tool calls and task outputs; mirrors them to a JSONL file."""

    run_id: str = field(default_factory=lambda: uuid.uuid4().hex[:8])
    events: list[dict[str, Any]] = field(default_factory=list)
    path: Path = field(init=False)

    def __post_init__(self) -> None:
        LOG_DIR.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        self.path = LOG_DIR / f"trace_{stamp}_{self.run_id}.jsonl"

    def log(self, stage: str, event: str, **data: Any) -> None:
        rec = {
            "ts": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "run_id": self.run_id,
            "stage": stage,
            "event": event,
            **data,
        }
        self.events.append(rec)
        with self.path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(rec, ensure_ascii=False, default=str) + "\n")

    def step_callback(self, stage: str):
        """Agent ``step_callback``: records thoughts, tool calls and final answers."""

        def _cb(step: Any) -> None:
            tool = getattr(step, "tool", None)
            if tool:  # AgentAction
                self.log(
                    stage,
                    "tool_call",
                    tool=tool,
                    tool_input=_clip(getattr(step, "tool_input", "")),
                    thought=_clip(getattr(step, "thought", ""), 400),
                    observation=_clip(getattr(step, "result", "")),
                )
            else:  # AgentFinish
                self.log(
                    stage,
                    "agent_finish",
                    thought=_clip(getattr(step, "thought", ""), 400),
                    output=_clip(getattr(step, "output", getattr(step, "text", ""))),
                )

        return _cb

    def task_callback(self, stage: str):
        def _cb(out: Any) -> None:
            self.log(stage, "task_complete", agent=getattr(out, "agent", ""), output=_clip(out.raw))

        return _cb

    @property
    def crew_log_file(self) -> str:
        return str(self.path.with_name(self.path.stem.replace("trace_", "crew_") + ".txt"))


# --------------------------------------------------------------------------------------
# Agents & tasks
# --------------------------------------------------------------------------------------
ROUTER_GUIDE = """
Routing rules:
- "pdf": the question is about the Transformer architecture or the paper
  "Attention Is All You Need" (Vaswani et al., 2017): self-attention, multi-head
  attention, scaled dot-product attention, positional encoding, encoder/decoder
  stacks, training setup, label smoothing, BLEU results on WMT 2014, etc.
- "web": the question needs current, real-time, or external information (news,
  "latest", "today", prices, recent releases, events after 2017, people, products).
- "llm": general knowledge or reasoning that needs no retrieval (definitions,
  simple explanations, maths, coding basics, chit-chat).
When unsure between pdf and web for a Transformer-related question, prefer "pdf".
"""


def build_router(trace: TraceLogger) -> tuple[Agent, Task]:
    router = Agent(
        role="Query Router",
        goal="Classify each user question and pick the single best knowledge source for it.",
        backstory=(
            "You are a precise dispatcher in a retrieval system. You know the PDF knowledge "
            "base contains only the 2017 paper 'Attention Is All You Need'. You never answer "
            "questions yourself; you only decide where the answer should come from."
            + ROUTER_GUIDE
        ),
        llm=get_llm(),
        tools=[],
        allow_delegation=False,
        max_iter=3,
        verbose=False,
        step_callback=trace.step_callback("router"),
    )
    task = Task(
        description=(
            "User question: {question}\n\n"
            "Decide the route (pdf, web or llm) following your routing rules. Rewrite the "
            "question as a short, search-friendly query and explain your choice in one sentence."
        ),
        expected_output="A RouteDecision with route, refined_query, reason and confidence.",
        agent=router,
        output_pydantic=RouteDecision,
        callback=trace.task_callback("router"),
    )
    return router, task


RETRIEVER_INSTRUCTIONS: dict[str, str] = {
    "pdf": (
        "Use the PDF search tool to retrieve passages from 'Attention Is All You Need' and "
        "answer ONLY from those passages. Try one or two query variations if the first "
        "search is weak. Quote key numbers exactly. If the paper does not contain the "
        f"answer, reply with exactly {NOT_FOUND}."
    ),
    "web": (
        "Use the web_search tool to find current information. Base the answer on the search "
        "results and list the source URLs you relied on."
    ),
    "llm": (
        "No retrieval is needed. Answer concisely and accurately from your own general "
        "knowledge."
    ),
}

SOURCE_LABEL = {
    "pdf": "PDF: Attention Is All You Need",
    "web": "Web search (Tavily)",
    "llm": "LLM general knowledge",
}


def build_retriever(route: str, trace: TraceLogger) -> tuple[Agent, Task]:
    tool_factory = {"pdf": get_pdf_tool, "web": get_web_tool}.get(route)
    tools: list[BaseTool] = [tool_factory()] if tool_factory else []
    retriever = Agent(
        role="Knowledge Retriever",
        goal="Answer the user's question accurately using only the assigned knowledge source.",
        backstory=(
            "You are a careful research assistant. You ground every answer in the evidence "
            "returned by your tool and never invent facts or citations."
        ),
        llm=get_llm(),
        tools=tools,
        allow_delegation=False,
        max_iter=5,
        verbose=False,
        step_callback=trace.step_callback(f"retriever:{route}"),
    )
    task = Task(
        description=(
            "Original question: {question}\n"
            "Search query suggested by the router: {refined_query}\n\n"
            + RETRIEVER_INSTRUCTIONS[route]
        ),
        expected_output=(
            "A clear, well-structured answer of at most ~200 words"
            + (", followed by a 'Sources:' list of URLs." if route == "web" else ".")
        ),
        agent=retriever,
        callback=trace.task_callback(f"retriever:{route}"),
    )
    return retriever, task


# --------------------------------------------------------------------------------------
# Orchestration
# --------------------------------------------------------------------------------------
@dataclass
class RAGResult:
    question: str
    route: str
    final_source: str
    refined_query: str
    reason: str
    confidence: float
    answer: str
    fallback_used: bool
    seconds: float
    trace_file: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def route_question(question: str, trace: TraceLogger, verbose: bool = True) -> RouteDecision:
    """Step 1 – run the Router crew and return its typed decision."""
    router, task = build_router(trace)
    trace.log("router", "start", question=question)
    out = Crew(
        agents=[router],
        tasks=[task],
        process=Process.sequential,
        verbose=verbose,
        output_log_file=trace.crew_log_file,
    ).kickoff(inputs={"question": question})

    decision = out.pydantic if isinstance(out.pydantic, RouteDecision) else None
    if decision is None:  # defensive: model ignored the schema
        decision = RouteDecision(
            route="llm", refined_query=question, reason="Router output unparsable", confidence=0.0
        )
    trace.log("router", "decision", **decision.model_dump())
    return decision


def retrieve_answer(
    question: str, route: str, refined_query: str, trace: TraceLogger, verbose: bool = True
) -> str:
    """Step 2 – run the Retriever crew restricted to the chosen tool."""
    retriever, task = build_retriever(route, trace)
    trace.log(f"retriever:{route}", "start", refined_query=refined_query)
    out = Crew(
        agents=[retriever],
        tasks=[task],
        process=Process.sequential,
        verbose=verbose,
        output_log_file=trace.crew_log_file,
    ).kickoff(inputs={"question": question, "refined_query": refined_query})
    return out.raw.strip()


def ask(question: str, verbose: bool = True, trace: TraceLogger | None = None) -> RAGResult:
    """Route a question, retrieve an answer, and fall back to the web if the PDF lacks it."""
    trace = trace or TraceLogger()
    t0 = time.perf_counter()

    decision = route_question(question, trace, verbose)
    final_route = decision.route
    answer = retrieve_answer(question, final_route, decision.refined_query, trace, verbose)

    fallback = False
    if final_route == "pdf" and NOT_FOUND in answer.upper():
        trace.log("orchestrator", "fallback", from_route="pdf", to_route="web")
        fallback, final_route = True, "web"
        answer = retrieve_answer(question, "web", decision.refined_query, trace, verbose)

    result = RAGResult(
        question=question,
        route=decision.route,
        final_source=SOURCE_LABEL[final_route],
        refined_query=decision.refined_query,
        reason=decision.reason,
        confidence=decision.confidence,
        answer=answer,
        fallback_used=fallback,
        seconds=round(time.perf_counter() - t0, 1),
        trace_file=str(trace.path.relative_to(BASE_DIR)),
    )
    trace.log("orchestrator", "result", **{k: v for k, v in result.to_dict().items() if k != "answer"})
    return result


def print_result(r: RAGResult) -> None:
    bar = "=" * 88
    print(f"\n{bar}\nQ: {r.question}")
    print(f"Route: {r.route.upper()}  (confidence {r.confidence:.2f})  →  source: {r.final_source}"
          + ("  [fallback from PDF]" if r.fallback_used else ""))
    print(f"Why  : {r.reason}")
    print(f"Query: {r.refined_query}")
    print(f"Time : {r.seconds}s   Trace: {r.trace_file}\n{'-' * 88}\n{r.answer}\n{bar}")


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Agentic RAG router (PDF / Web / LLM) with CrewAI")
    p.add_argument("question", nargs="*", help="Question to ask")
    p.add_argument("--demo", action="store_true", help="Run the built-in demo questions")
    p.add_argument("--quiet", action="store_true", help="Hide CrewAI verbose agent output")
    p.add_argument("--json", action="store_true", help="Also save results to logs/results_*.json")
    args = p.parse_args(argv)

    missing = check_env()
    if missing:
        print(f"Missing environment variables: {', '.join(missing)}. Copy .env.example to .env "
              "and fill them in.", file=sys.stderr)
        return 1

    questions = DEMO_QUESTIONS if args.demo else ([" ".join(args.question)] if args.question else [])
    if not questions:
        p.print_help()
        return 2

    results = [ask(q, verbose=not args.quiet) for q in questions]
    for r in results:
        print_result(r)

    if args.json:
        LOG_DIR.mkdir(exist_ok=True)
        out = LOG_DIR / f"results_{datetime.now():%Y%m%d-%H%M%S}.json"
        out.write_text(json.dumps([r.to_dict() for r in results], indent=2, ensure_ascii=False))
        print(f"\nSaved results → {out.relative_to(BASE_DIR)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
