function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var ${name}`);
  return v;
}
export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: required("DATABASE_URL"),
  jwtSecret: required("JWT_SECRET"),
  evalHooks: process.env.ENABLE_EVAL_HOOKS === "true",
  webhookSecret: required("PAYMENT_WEBHOOK_SECRET"),
  redisUrl: required("REDIS_URL"),
  radiusKm: Number(process.env.DISPATCH_RADIUS_KM ?? 5),
  geminiKey: process.env.GEMINI_API_KEY,
  geminiModel: process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite",
  adminEmail: process.env.ADMIN_EMAIL,
  adminPassword: process.env.ADMIN_PASSWORD,
};
