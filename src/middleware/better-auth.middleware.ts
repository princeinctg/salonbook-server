import mongoose from "mongoose";
import { User } from "../models/user.model";

/**
 * Better Auth JWT verification path (Phase 2A).
 *
 * The Next.js app runs Better Auth and issues short-lived JWTs through
 * its jwt plugin. This module verifies those tokens against the JWKS
 * endpoint with jose (signature, issuer, audience, expiry), resolves
 * the user by JWT subject, and reads role/isBlocked from MongoDB.
 * The role claim inside the token is never trusted on its own.
 *
 * Enabled only when BETTER_AUTH_URL is set; the legacy custom-JWT path
 * in auth.middleware.ts remains untouched for rollback.
 * (jose is ESM-only, hence the dynamic import from this CJS codebase.)
 */

const betterAuthUrl = (process.env.BETTER_AUTH_URL || "").replace(/\/$/, "");

let jwksPromise: Promise<any> | null = null;
function getJwks(): Promise<any> {
  if (!jwksPromise) {
    jwksPromise = import("jose").then(({ createRemoteJWKSet }) =>
      createRemoteJWKSet(new URL(`${betterAuthUrl}/api/auth/jwks`))
    );
  }
  return jwksPromise;
}

export function isBetterAuthEnabled(): boolean {
  return Boolean(betterAuthUrl);
}

/**
 * Try to authenticate a Bearer token as a Better Auth JWT.
 * Returns the user on success, null when the token is not a valid
 * Better Auth JWT for an existing, unblocked user.
 */
export async function authenticateBetterAuthToken(token: string) {
  if (!betterAuthUrl) return null;

  let payload: any;
  try {
    const { jwtVerify } = await import("jose");
    ({ payload } = await jwtVerify(token, await getJwks(), {
      issuer: betterAuthUrl,
      audience: betterAuthUrl,
    }));
  } catch {
    return null; // invalid signature / expired / wrong issuer — not ours
  }

  if (!payload.sub || !mongoose.Types.ObjectId.isValid(payload.sub)) return null;

  // Role and blocked status come from the database, never the claim.
  // Prefer the Better Auth "user" collection; fall back to the legacy
  // "users" collection during the transition.
  const db = mongoose.connection.db;
  if (db) {
    const baUser = await db
      .collection("user")
      .findOne({ _id: new mongoose.Types.ObjectId(payload.sub) });
    if (baUser) {
      if (baUser.isBlocked) return null;
      // Sync Better Auth sign-ups (email/Google) into legacy "users" so
      // Admin user list, overview counts and appointment populate see them.
      await db.collection("users").updateOne(
        { _id: baUser._id },
        { $setOnInsert: { name: baUser.name, email: baUser.email,
            image: baUser.image || "", phone: baUser.phone || "",
            role: baUser.role === "admin" ? "admin" : "customer",
            isBlocked: Boolean(baUser.isBlocked), provider: "better-auth",
            createdAt: baUser.createdAt || new Date() } },
        { upsert: true }
      ).catch(() => {});
      // Shape-compatible with the legacy IUser the controllers expect.
      return {
        _id: baUser._id,
        name: baUser.name,
        email: baUser.email,
        image: baUser.image || "",
        phone: baUser.phone || "",
        role: baUser.role === "admin" ? "admin" : "customer",
        isBlocked: Boolean(baUser.isBlocked),
        provider: "credential",
      } as any;
    }
  }

  const legacyUser = await User.findById(payload.sub);
  if (!legacyUser || legacyUser.isBlocked) return null;
  return legacyUser;
}
