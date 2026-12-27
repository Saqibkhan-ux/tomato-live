# Tomato Live

Order dispatch and live tracking backend (Node.js, TypeScript, PostgreSQL, Redis, BullMQ).

## Live demo
- API base URL: https://tomato-live-zpzy.onrender.com
- API docs: https://tomato-live-zpzy.onrender.com/docs
- Health check: https://tomato-live-zpzy.onrender.com/health

The server runs on a free plan, so the first request after a quiet period may take up to a minute.

## Run locally (Node 22+, Docker)
    cp .env.example .env      # then change the secrets
    docker compose up -d
    npm ci
    npm run dev               # docs at http://localhost:3000/docs
    npm test

## Live tracking
`GET /api/orders/:id/track` (Bearer header or `?token=`) sends `status` and `location` events and closes after delivery or cancellation.

## AI support
Set `GEMINI_API_KEY` (and optionally `GEMINI_MODEL`). Without it, or if Gemini fails, a template answer built from the database is returned.

## API
Interactive docs at `/docs`.

- `POST /api/auth/register`, `POST /api/auth/login`
- `POST /api/orders` (Idempotency-Key), `GET /api/orders/:id`, `POST /api/orders/:id/status`, `GET /api/orders/:id/track`
- `POST /api/riders/:id/location`, `GET /api/riders/:id/offers`, `POST /api/riders/:id/offers/:offerId/accept`
- `POST /api/payments/webhook`, `POST /api/support/ask`, `GET /api/support/delays` (admin)
- `POST /api/eval/actors` (only with `ENABLE_EVAL_HOOKS=true`)

## Design
One deployable: API, BullMQ dispatch worker and SSE gateway. Postgres is the source of truth; Redis holds rider positions, the queue and rate limits.

- **No double assignment:** accept locks the order row and assigns only if it has no rider. A partial unique index allows one open offer per order.
- **Capacity:** open offers reserve capacity, the update checks `active_orders < capacity`, and a CHECK constraint backs it up.
- **Late accept:** `expires_at` is checked inside the transaction, so it gets 409 even if the timeout job is late.
- **Location writes:** Redis only. Riders silent for 60s are filtered out and swept.
- **Rate limiting (bonus):** login/register 30 per minute per IP, support 20 per minute per customer.

## Assumptions and limits
- Item prices come from the client (no menu in scope).
- Restaurants accept manually, only after payment. A replayed webhook gets 409.
- ETA uses straight-line distance, a fixed speed and a fixed prep time.

## Load test
    BASE_URL=http://localhost:3000 ORDERS=300 RIDERS=100 npm run simulate

## Deploy (Render)
New > Blueprint > select this repo (`render.yaml`), then enter the secret values.
