import { Request } from "express";
import { ENV } from "../config/env";

/**
 * Isolated demo dataset model (Option A):
 * Demo Admin has full admin CRUD, but only over records flagged
 * isDemoData (services/test users it created or seeded demo data).
 * Real services and real customer accounts are read-only for Demo Admin.
 * Real Admin is unrestricted. Identity comes from the authenticated
 * database user, never from client-provided fields.
 */
export function isDemoAdmin(req: Request): boolean {
  return req.user?.role === "admin" && req.user?.email?.toLowerCase() === ENV.DEMO_ADMIN_EMAIL;
}

export const DEMO_DATA_MESSAGE =
  "Demo Admin can only modify demo data. Sign in with a real admin account to manage real records.";

/** Demo dataset users: flagged test users plus the public Demo Customer. */
export function demoUserFilter() {
  return { $or: [{ isDemoData: true }, { email: ENV.DEMO_CUSTOMER_EMAIL }] };
}

export function isDemoUser(user: { isDemoData?: boolean; email?: string } | null | undefined): boolean {
  return !!user && (user.isDemoData === true || user.email?.toLowerCase() === ENV.DEMO_CUSTOMER_EMAIL);
}
