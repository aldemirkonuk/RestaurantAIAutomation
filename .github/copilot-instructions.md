# Mudavym - Copilot Instructions

## Key Files to Reference
- `CLAUDE.md` - Working rules (the six non-negotiables). Start here.
- `.planning/00-index/HOME.md` - Vault entry point: org map, plan, agenda
- `.planning/decisions/` - ADRs + the open-decision register
- `DATABASE_OVERVIEW.md` - Schema reference
- `md/` - Legacy long-form docs (historical; `md_files/` was a duplicate tree, retired)

## Project Overview
Mudavym is an AI-native restaurant backend platform with intelligent, deep analytics: stock, vendors, invoices, orders, tables, waiter reports, team, menu, POS and analytics in one system, with AI agents doing the work and a person approving what spends money or speaks for the house. The canonical statement, and what each small software does, is [ADR 0431](../.planning/decisions/0431-what-is-mudavym.md); use it whenever describing what Mudavym is. (Code and packages may still say WineOps; that is legacy naming.)

## Tech Stack
- Frontend: React 18 + TypeScript + Vite + Tailwind + Tremor
- Backend: NestJS 10 + TypeScript + Socket.IO
- Agents: FastAPI + Python 3.11
- Database: Supabase (PostgreSQL + pgvector)
- Message Bus: RabbitMQ
- Cache: Redis
- AI/ML: Gemini Pro, YOLOv8, EasyOCR

## Project Structure