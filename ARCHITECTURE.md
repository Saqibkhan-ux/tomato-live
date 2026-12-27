# Architecture

One deployable containing the API, the dispatch worker and the SSE gateway.

```mermaid
flowchart LR
  Clients[Customer / Restaurant / Rider] --> API[Express API]
  Pay[Payment provider] -->|signed webhook| API
  API --> PG[(PostgreSQL)]
  API -->|location pings| R[(Redis)]
  API -->|dispatch job| Q[BullMQ queue]
  Q --> W[Dispatch worker]
  W --> PG
  W -->|nearest riders| R
  API -->|SSE| Clients
  API -->|tool calling| G[Gemini]
```

## Data model
```mermaid
erDiagram
  users ||--o{ orders : "customer, restaurant, rider"
  orders ||--o{ offers : has
  users ||--o{ offers : receives
  orders ||--o{ payment_events : has
  orders ||--o{ order_events : logs
```

- `users`: role, location, capacity, active_orders (CHECK: never above capacity)
- `orders`: status, total, rider_id, paid_at, idempotency_key (unique per customer)
- `offers`: PENDING, ACCEPTED or EXPIRED, with expires_at (one PENDING per order)
- `payment_events`: event id as primary key
- `order_events`: status history, written by a database trigger
- Redis: `riders:geo` positions, `riders:seen` last ping, queue, rate limit counters

## Key flows
**Order:** PLACED → ACCEPTED (only after payment) → READY → PICKED_UP → DELIVERED, with role-based cancellation.

**Dispatch:** READY enqueues a job. The worker locks the order, finds online riders within 5 km, and offers it to the nearest one with spare capacity for 30 seconds. A delayed job handles the timeout, and a check every 2 seconds recovers missed work.

**Preventing double assignment:** accept locks the order row, verifies the offer is open and unexpired, assigns only if `rider_id` is null, and increments load only if below capacity. Any failure rolls back. Open offers also count towards capacity.

## Trade-offs
| Choice | Why | Cost |
|---|---|---|
| One deployable | Simple to run and deploy | API and worker can't scale separately |
| Positions only in Redis | Cheap high-frequency writes | No location history; lost if Redis restarts, until the next ping |
| Row locks in Postgres | Correct under parallel accepts | Contention on a single database |
| SSE with one 1s loop | Simple, query count independent of viewers | Up to about 1s delay; payload grows with watched orders |
| Rule-based delay reasons | Predictable and grounded | Less nuanced than a model |
| Template fallback for support | Works when Gemini is unavailable | Less natural answer |
| Simple ETA | No external maps API | Ignores roads and traffic |
| Client-sent item prices | No menu in scope | Not safe for a real product |

## Next steps
A server-side menu, route batching, location keys split by zone, and a separate worker process.
