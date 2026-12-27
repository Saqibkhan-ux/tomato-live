const body = (properties: Record<string, object>, required: string[]) => ({
  required: true,
  content: { "application/json": { schema: { type: "object", properties, required } } },
});
const s = { type: "string" }, n = { type: "number" };

export const openapi = {
  openapi: "3.0.3",
  info: { title: "Tomato Live API", version: "0.1.0" },
  components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
  paths: {
    "/api/orders/{id}/track": { get: {
      summary: "Live tracking (SSE): status and location events", security: [{ bearer: [] }],
      parameters: [{ in: "path", name: "id", required: true, schema: s }, { in: "query", name: "token", schema: s }],
      responses: { 200: { description: "text/event-stream" } },
    } },
    "/api/support/ask": { post: {
      summary: "Ask about your order", security: [{ bearer: [] }],
      requestBody: body({ question: s, order_id: s }, ["question"]),
      responses: { 200: { description: "Answer grounded in order data" } },
    } },
    "/api/support/delays": { get: {
      summary: "Late orders with reasons (admin)", security: [{ bearer: [] }],
      responses: { 200: { description: "Late orders" } },
    } },
    "/api/riders/{id}/location": { post: {
      summary: "Rider location ping", security: [{ bearer: [] }],
      parameters: [{ in: "path", name: "id", required: true, schema: s }],
      requestBody: body({ lat: n, lng: n }, ["lat", "lng"]),
      responses: { 200: { description: "Saved" } },
    } },
    "/api/riders/{id}/offers": { get: {
      summary: "Open offers", security: [{ bearer: [] }],
      parameters: [{ in: "path", name: "id", required: true, schema: s }],
      responses: { 200: { description: "offers: offer_id, order_id" } },
    } },
    "/api/riders/{id}/offers/{offerId}/accept": { post: {
      summary: "Accept an offer", security: [{ bearer: [] }],
      parameters: ["id", "offerId"].map((name) => ({ in: "path", name, required: true, schema: s })),
      responses: { 200: { description: "Accepted" }, 409: { description: "Expired, taken or at capacity" } },
    } },
    "/api/orders": { post: {
      summary: "Create an order (customer)", security: [{ bearer: [] }],
      parameters: [{ in: "header", name: "Idempotency-Key", required: true, schema: s }],
      requestBody: body({ restaurant_id: s, items: { type: "array", items: { type: "object", properties: { name: s, qty: n, price: n } } } }, ["restaurant_id", "items"]),
      responses: { 201: { description: "Order" }, 422: { description: "Key reused or unknown restaurant" } },
    } },
    "/api/orders/{id}": { get: {
      summary: "Get an order", security: [{ bearer: [] }],
      parameters: [{ in: "path", name: "id", required: true, schema: s }],
      responses: { 200: { description: "Order" }, 404: { description: "Not found" } },
    } },
    "/api/orders/{id}/status": { post: {
      summary: "Change order status", security: [{ bearer: [] }],
      parameters: [{ in: "path", name: "id", required: true, schema: s }],
      requestBody: body({ status: s }, ["status"]),
      responses: { 200: { description: "Order" }, 403: { description: "Wrong role" }, 409: { description: "Illegal transition or unpaid" } },
    } },
    "/api/payments/webhook": { post: {
      summary: "Signed payment webhook",
      parameters: [{ in: "header", name: "X-Signature", required: true, schema: s }],
      requestBody: body({ id: s, type: s, data: { type: "object" } }, ["id", "type", "data"]),
      responses: { 200: { description: "Processed" }, 401: { description: "Bad or stale signature" }, 409: { description: "Duplicate event" } },
    } },
    "/api/auth/register": { post: {
      summary: "Register a customer, restaurant or rider",
      requestBody: body({ email: s, password: s, role: s, lat: n, lng: n }, ["email", "password", "role"]),
      responses: { 201: { description: "id and token" }, 400: { description: "Validation error" }, 409: { description: "Email taken" } },
    } },
    "/api/auth/login": { post: {
      summary: "Log in",
      requestBody: body({ email: s, password: s }, ["email", "password"]),
      responses: { 200: { description: "id and token" }, 401: { description: "Bad credentials" } },
    } },
    "/api/me": { get: {
      summary: "Current user", security: [{ bearer: [] }],
      responses: { 200: { description: "User" }, 401: { description: "Unauthenticated" } },
    } },
    "/api/eval/actors": { post: {
      summary: "Create test actors (only if ENABLE_EVAL_HOOKS=true)",
      requestBody: body({ riders: n, restaurants: n, customers: n, near: { type: "object" }, rider_capacity: n },
        ["riders", "restaurants", "customers", "near"]),
      responses: { 201: { description: "Actors with tokens" } },
    } },
  },
};
