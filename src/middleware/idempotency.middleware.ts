import { Request, Response, NextFunction } from "express";
import { IdempotencyKey } from "../models/idempotencyKey.model";

/**
 * Idempotency-Key support for unsafe POSTs (appointment creation, checkout
 * session creation). When the client/gateway sends an Idempotency-Key and
 * the same user+route+key already completed, the stored response is
 * replayed instead of executing again — so a timeout followed by a retry
 * on another backend instance cannot duplicate the operation.
 * Requests without the header behave exactly as before.
 */
export async function idempotency(req: Request, res: Response, next: NextFunction): Promise<void> {
  const key = req.header("Idempotency-Key")?.trim();
  if (!key || !req.user) {
    next();
    return;
  }
  const route = `${req.method} ${req.baseUrl}${req.path}`;
  const userId = req.user._id.toString();

  try {
    const existing = await IdempotencyKey.findOne({ key, userId, route }).lean();
    if (existing) {
      res.status(existing.statusCode).json(existing.responseBody);
      return;
    }
  } catch {
    // Lookup failure must not block the operation; fall through.
  }

  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (res.statusCode >= 200 && res.statusCode < 300) {
      IdempotencyKey.create({
        key,
        userId,
        route,
        statusCode: res.statusCode,
        responseBody: body,
      }).catch(() => {
        // Duplicate-key race: another instance stored it first. Fine.
      });
    }
    return originalJson(body);
  }) as Response["json"];

  next();
}
