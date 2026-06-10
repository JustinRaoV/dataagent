# Data Agent Platform

Multi-agent NL2SQL system for autonomous driving data warehouse, built with TypeScript + LangGraph.

## Architecture

```
用户提问
  → Entry Node (意图判断 + BusinessRule 注入 + 改写 + 特征提取)
  → Router (Simple / Medium / Expert)
  → Retrieval Agent (Schema 子图 + Experience + FewShot)
  → SQL Agent (生成 + 自检 + 执行)
  → [Expert: Reflect Agent ↔ SQL Agent 协商循环]
  → Analysis (结果解读 + 口径说明)
```

### 4 Knowledge Bases

| KB | Access | Trigger |
|---|---|---|
| **Schema** | Hierarchical markdown (DOMAIN.md → table cards) | Every query |
| **Experience** | Vector + BM25 hybrid retrieval | Every query |
| **FewShot** | Vector retrieval, fixed 3-slot | SQL generation |
| **BusinessRule** | Keyword inverted index | Entry node |

### 3-Tier LLM

| Tier | Use | Default |
|---|---|---|
| Tier1 | Reflect + Analysis | Claude Sonnet 4 |
| Tier2 | SQL generation | GPT-4o-mini |
| Tier3 | Entry rewrite + features | GPT-4o-mini |

## Quick Start

```bash
# 1. Install
npm install

# 2. Configure
cp .env.example .env
# Fill in OPENAI_API_KEY and ANTHROPIC_API_KEY

# 3. Seed PostgreSQL
createdb data_agent
npm run seed         # or: psql data_agent < data/sql/seed.sql

# 4. Pre-compute embeddings (optional, improves retrieval quality)
npm run embed

# 5. Run
npm run dev          # HTTP server on :3000
npm run dev -- cli   # Interactive CLI (supports /eval, /new)
```

## API

```bash
# Query
curl -X POST http://localhost:3000/query \
  -H "Content-Type: application/json" \
  -d '{"query": "上周各车型急刹车次数对比"}'

# Health
curl http://localhost:3000/health

# LLM provider health
curl http://localhost:3000/health/llm

# API documentation
curl http://localhost:3000/docs

# Run evaluation
curl -X POST http://localhost:3000/eval/run

# Get eval results
curl http://localhost:3000/eval/results

# Get quality judge report
curl http://localhost:3000/eval/quality

# KB stats
curl http://localhost:3000/kb/stats

# Add experience entry
curl -X POST http://localhost:3000/kb/experience \
  -H "Content-Type: application/json" \
  -d '{"query": "上周总里程", "sql": "SELECT SUM(total_mileage_km) FROM driving.drive_daily_summary WHERE stat_date >= CURRENT_DATE - INTERVAL '\''7 days'\''"}'

# Query log
curl http://localhost:3000/query-log?n=20

# Manually trigger background task
curl -X POST http://localhost:3000/background/run/ddl-sync
```

## Project Structure

```
src/
├── serving/           # Serving Agent (main graph + nodes)
│   ├── graph.ts       # LangGraph StateGraph assembly
│   ├── nodes/         # Entry, Router, Retrieval, SQL Agent, Reflect, Analysis
│   └── schema-subgraph/  # Schema KB navigation subgraph
├── kb/                # Knowledge Bases
│   ├── schema/        # Hierarchical markdown loader
│   ├── experience/    # Vector+BM25 hybrid retrieval
│   ├── fewshot/       # Curated examples
│   ├── business-rule/ # Inverted index matcher
│   └── vector/        # In-memory vector store, BM25, RRF
├── llm/               # Multi-provider abstraction (OpenAI + Anthropic)
├── sql/               # PostgreSQL executor + AST validator
├── security/          # RBAC, PII masking, injection guard
├── memory/            # Short-term session memory
├── background/        # Background Agent (cron tasks)
├── eval/              # Evaluation system (golden set, runner, attribution)
└── api/               # Fastify HTTP server

data/
├── schema_kb/         # Domain markdown files
├── business_rules/    # BusinessRule definitions
├── fewshot_kb/        # Curated FewShot examples
├── golden_set/        # Evaluation test cases
└── sql/               # PostgreSQL seed data
```
