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
