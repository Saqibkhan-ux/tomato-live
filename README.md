# Tomato Live

Order dispatch and live tracking backend (Node.js, TypeScript, PostgreSQL, Redis, BullMQ).

## Run locally (Node 22+, Docker)
    cp .env.example .env      # then change the secrets
    docker compose up -d
    npm ci
    npm run dev               # docs at http://localhost:3000/docs
    node --env-file=.env --import tsx --test test/*.test.ts

## Status
- [x] Stage 1: setup, schema, auth and roles, error format, test actors, docs
- [ ] Stage 2: orders, state machine, payment webhook
- [ ] Stage 3: rider locations, dispatch
- [ ] Stage 4: live tracking, ETA, AI support
- [ ] Stage 5: race tests, simulator, deployment
