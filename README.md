# Data Agent Platform

Multi-agent NL2SQL system for autonomous driving data warehouse, built with TypeScript + LangGraph.

## Architecture

```mermaid
graph TD
    Start([User Query]) --> Entry[Entry Node<br/>Intent + Rewrite + Features]
    Entry -->|pass=false| Clarify([Clarification])
    Entry -->|pass=true| Router[Router<br/>Simple / Medium / Expert]
    Router --> Retrieval[Retrieval Agent]

    subgraph Retrieval Agent
        direction TB
        R1[Schema Subgraph] & R2[Experience KB] & R3[FewShot KB]
    end

    Retrieval -->|needs_clarification| Clarify
    Retrieval -->|metric conflict| Clarify
    Retrieval --> SQLAgent[SQL Agent<br/>Generate + Validate + Execute]
    SQLAgent -->|mode=expert| Reflect[Reflect Agent<br/>Semantic Check]
    SQLAgent -->|error/empty| Upgrade[Mode Upgrade]
    Upgrade --> Router
    Reflect -->|retry_sql| SQLAgent
    Reflect -->|retry_tables| Retrieval
    Reflect -->|pass/abort| Analysis[Analysis<br/>Result + Report]
    SQLAgent -->|success| Analysis
    Analysis --> End([Response])
```

### 4 Knowledge Bases

| KB | Access Pattern | Trigger |
|---|---|---|
| **Schema** | Hierarchical markdown (DOMAIN.md → table cards) | Every query (deterministic match first, LLM fallback) |
| **Experience** | Vector + BM25 hybrid (RRF fusion) | Every query (direct reuse at score ≥ 0.95) |
| **FewShot** | Vector retrieval, 3-slot | SQL generation (auto-promoted from Experience) |
| **BusinessRule** | Keyword inverted index | Entry node (formula + table binding) |

### 3-Tier LLM with Prompt Caching

| Tier | Use | Default | Cache |
|---|---|---|---|
| Tier1 | Reflect + Analysis | Claude Sonnet 4 | System prompt cached (90% discount) |
| Tier2 | SQL generation + retry | GPT-4o-mini | — |
| Tier3 | Entry + domain routing | GPT-4o-mini | — |

## Quick Start

### Docker (recommended)

```bash
cp .env.example .env
# Fill in OPENAI_API_KEY and/or ANTHROPIC_API_KEY

docker compose up
# → http://localhost:3000      (Query UI)
# → http://localhost:3000/dashboard  (Dashboard)
```

### Local

```bash
npm install
cp .env.example .env
# Fill in API keys

# Seed PostgreSQL
createdb data_agent
psql data_agent < data/sql/seed.sql

# Optional: pre-compute embeddings
npm run embed

# Run
npm run dev          # HTTP server on :3000
npm run dev -- cli   # Interactive CLI
```

## Web UI

- **Query Interface** (`/`): Natural language input → SSE streaming progress → SQL + results + analysis
- **Dashboard** (`/dashboard`): Accuracy trends, domain breakdown, error distribution, query timeline, KB health

### UI Features
- Real-time SSE streaming (shows progress: 解析意图 → 检索知识 → 生成SQL → ...)
- Markdown rendering for analysis output (tables, headers, code blocks)
- Query history with localStorage persistence and search
- Thumbs up/down feedback (drives Experience KB verification)
- CSV export for result tables
- Token/latency visualization in trace expansion
- Clarification options as clickable buttons

## API

### Core

```bash
# Query (JSON response)
curl -X POST localhost:3000/query -H "Content-Type: application/json" \
  -d '{"query": "上周各车型急刹车次数对比"}'

# Query (SSE streaming)
curl -X POST localhost:3000/query/stream -H "Content-Type: application/json" \
  -d '{"query": "上周各车型急刹车次数对比"}'

# User feedback
curl -X POST localhost:3000/feedback -H "Content-Type: application/json" \
  -d '{"sql": "SELECT ...", "helpful": true}'
```

### Evaluation

```bash
curl -X POST localhost:3000/eval/run          # Golden set evaluation
curl -X POST localhost:3000/eval/e2e          # End-to-end (SQL equivalence + analysis quality)
curl -X POST localhost:3000/eval/ab           # A/B comparison
curl -X POST localhost:3000/eval/benchmark    # Performance benchmark (p50/p95/p99)
curl localhost:3000/eval/results              # Latest eval report
curl localhost:3000/eval/quality              # LLM-as-Judge quality report
```

### Knowledge Base

```bash
curl localhost:3000/kb/stats                  # KB statistics
curl -X POST localhost:3000/kb/graph/build    # Rebuild knowledge graph index
curl localhost:3000/kb/graph/staleness        # Detect staleness issues
curl -X POST localhost:3000/kb/experience \
  -H "Content-Type: application/json" \
  -d '{"query": "...", "sql": "...", "verified": true}'
```

### Operations

```bash
curl localhost:3000/health                    # Database health
curl localhost:3000/health/llm               # LLM provider health
curl localhost:3000/stats/daily              # Daily query statistics
curl localhost:3000/query-log?n=20           # Recent query log
curl -X POST localhost:3000/background/run/ddl-sync  # Manual task trigger
curl localhost:3000/docs                     # Full API documentation
```

## CLI Commands

```
> 上周各车型急刹车次数对比    # Natural language query
> /eval                       # Run golden set evaluation
> /bench                      # Performance benchmark
> /new                        # New session
> /quit                       # Exit
```

## Background Tasks

| Task | Schedule | Purpose |
|---|---|---|
| DDL Sync | Hourly | Detect schema drift between DB and KB |
| Experience Cleanup | Daily 3am | Remove stale unverified entries (>21 days) |
| FewShot Promotion | Weekly Mon 4am | Auto-promote high-quality experience → fewshot |
| Table Governance | Weekly Mon 5am | Suggest materialized views from query patterns |
| Quality Judge | Daily 6am | LLM-as-Judge scoring on recent queries |
| Evaluation | Daily 6:30am | Golden set regression test |
| Cross-KB Check | Daily 7am | Detect dangling references across KBs |
| Rule Discovery | Weekly Mon 8am | Find uncovered metric terms from query log |
| KG Rebuild | Daily 2am | Rebuild knowledge graph index |
| Daily Stats | Daily 11:55pm | Aggregate daily query statistics |

## Project Structure

```
src/
├── serving/                # Serving graph (LangGraph pipeline)
│   ├── graph.ts            # Main StateGraph with error boundary
│   ├── nodes/              # Entry, Router, Retrieval, SQL Agent, Reflect, Analysis
│   ├── schema-subgraph/    # Schema KB navigation subgraph
│   ├── otel.ts             # OpenTelemetry integration
│   └── trace.ts            # Query tracing with SSE listener
├── kb/                     # Knowledge Bases
│   ├── schema/             # Hierarchical markdown loader + knowledge graph
│   ├── experience/         # Vector+BM25 hybrid retrieval + semantic dedup
│   ├── fewshot/            # Curated examples + auto-promotion
│   ├── business-rule/      # Inverted index matcher
│   └── vector/             # In-memory vector store, BM25, RRF
├── llm/                    # Multi-provider LLM (OpenAI + Anthropic + prompt caching)
├── sql/                    # PostgreSQL executor + AST validator + result cache
├── security/               # RBAC, PII masking, injection guard
├── memory/                 # Session memory with query dedup
├── background/             # Background tasks (cron scheduler with retry)
├── eval/                   # Evaluation (golden set, e2e judge, A/B, benchmark)
└── api/                    # Fastify server + Web UI + Dashboard

data/
├── schema_kb/              # Domain markdown files (DOMAIN.md + table cards)
├── business_rules/         # BusinessRule definitions (JSON)
├── fewshot_kb/             # Curated FewShot examples
├── golden_set/             # Evaluation test cases
└── sql/                    # PostgreSQL seed data
```

## Key Design Decisions

1. **Deterministic routing over RAG** — Domain routing uses keyword rules, table selection uses BusinessRule.relatedTables + DOMAIN.md questionRouting before LLM fallback
2. **Progressive knowledge loading** — 30,000 lines of KB, only 200-400 loaded per query via hierarchical routing
3. **Prompt caching** — Static system prompts marked with `cache_control: ephemeral` for 90% input token discount
4. **Self-healing SQL** — Failed SQL retried with EXPLAIN plan diagnostics injected into the retry prompt
5. **4-KB retrieval fusion** — Schema + Experience + FewShot + BusinessRule, with Experience auto-promoting to FewShot
6. **Tiered SQL timeout** — simple=10s, medium=30s, expert=60s to match query complexity

## Testing

```bash
npm test              # Run all tests (vitest)
npm run test:watch    # Watch mode
```
