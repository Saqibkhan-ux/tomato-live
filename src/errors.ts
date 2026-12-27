import { ErrorRequestHandler } from "express";
import { ZodError } from "zod";

export class AppError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

// Every error leaves the API as { error: { code, message, details? } }
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  const send = (status: number, code: string, message: string, details?: unknown) =>
    void res.status(status).json({ error: { code, message, details } });
  if (err instanceof ZodError) return send(400, "VALIDATION_ERROR", "Invalid input", err.issues);
  if (err instanceof AppError) return send(err.status, err.code, err.message);
  if (err?.type === "entity.parse.failed") return send(400, "BAD_JSON", "Malformed JSON body");
  if (err?.status >= 400 && err.status < 500) return send(err.status, "BAD_REQUEST", err.message);
  console.error(err);
  send(500, "INTERNAL_ERROR", "Something went wrong");
};
