# Tomato Live

Order dispatch and live tracking backend: Node.js, TypeScript, PostgreSQL, Redis, BullMQ, Gemini.

- Live: https://tomato-live-zpzy.onrender.com
- API docs: https://tomato-live-zpzy.onrender.com/docs

The server runs on a free plan, so the first request after a quiet period may take up to a minute.
See [ARCHITECTURE.md](ARCHITECTURE.md) for the design.

## Setup (Node 22+, Docker)
    cp .env.example .env      # set JWT_SECRET, ADMIN_PASSWORD, GEMINI_API_KEY
    docker compose up -d
    npm ci
    npm run dev               # http://localhost:3000/docs
    npm test

Load test: `BASE_URL=http://localhost:3000 ORDERS=300 RIDERS=100 npm run simulate`

## Test logins (live demo)
Send to `POST /api/auth/login`. Password for all three: `DemoPass123`

| Role | Email |
|---|---|
| Customer | customer@demo.com |
| Restaurant | restaurant@demo.com |
| Rider | rider@demo.com |

Automated tests can also create actors with `POST /api/eval/actors`.

## Feature status
| Item | Status |
|---|---|
| M1 Auth, roles, validation, one error format | Done |
| M2 State machine, idempotent order creation | Done |
| M3 Rider locations (Redis GEO), 60s offline | Done |
| M4 Dispatch with 30s offers, safe under parallel load | Done |
| M5 Live tracking (SSE) with ETA | Done |
| M6 Signed, idempotent payment webhook | Done |
| M7 AI support with tool calls, delay reasons | Done (delay reasons are rule-based) |
| G1 Race tests | Done |
| G2 Simulator | Done |
| Bonus: rate limiting | Login/register and support only |
| Bonus: route batching, surge-aware assignment | Not built |

## AI usage log
The code, tests, deployment config and these documents were written by Claude (Anthropic), stage by stage:

1. Setup, schema, auth, test actors
2. Orders, state machine, payment webhook
3. Rider locations and dispatch
4. Live tracking, ETA, AI support (first drafted for OpenAI, then moved to Gemini at my request)
5. Simulator, rate limiting, Render blueprint

My part: chose the stack with Claude's suggestion, ran and tested each stage, set up GitHub and Render, configured secrets and verified the live deployment.

At runtime, Gemini answers support questions using only order data returned by tools.
