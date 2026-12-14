import dns from "dns";
import dotenv from "dotenv";

try {
  dns.setServers(["8.8.8.8", "1.1.1.1"]);
} catch (e) {}

dotenv.config();

const IS_PRODUCTION = (process.env.NODE_ENV || "development") === "production";

// Known production origins. They are only used as a safety net when a deployed
// environment is missing a URL variable or still has a localhost value.
const PRODUCTION_CLIENT_URL = "https://salonbook-client.vercel.app";
const PRODUCTION_SERVER_URL = "https://salonbook-server-production-21688bf6.up.railway.app";

function trimTrailingSlashes(value: string): string {
  return value.replace(/\/+$/, "");
}

function isLoopbackUrl(value: string): boolean {
  try {
    const hostname = new URL(value).hostname;
    return (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "::1" ||
      hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

/**
 * Resolves a public URL. In production a localhost value is ignored so the API
 * can never redirect a deployed user back to a developer machine.
 */
function resolvePublicUrl(
  configured: string | undefined,
  localFallback: string,
  productionFallback: string
): string {
  const value = configured?.trim();
  if (value && !(IS_PRODUCTION && isLoopbackUrl(value))) {
    return trimTrailingSlashes(value);
  }
  return IS_PRODUCTION ? productionFallback : localFallback;
}

const CLIENT_URL = resolvePublicUrl(
  process.env.CLIENT_URL,
  "http://localhost:3000",
  PRODUCTION_CLIENT_URL
);

const SERVER_URL = resolvePublicUrl(
  process.env.SERVER_URL,
  "http://localhost:5000",
  PRODUCTION_SERVER_URL
);

const BETTER_AUTH_URL = resolvePublicUrl(
  process.env.BETTER_AUTH_URL,
  "http://localhost:5000",
  PRODUCTION_SERVER_URL
);

// In production the Google redirect URI MUST be the Next.js callback bridge that
// is registered in Google Cloud Console. This deliberately ignores a stale
// localhost or direct-API value in the hosting dashboard.
const GOOGLE_REDIRECT_URI = IS_PRODUCTION
  ? `${CLIENT_URL}/api/auth/callback/google`
  : process.env.GOOGLE_REDIRECT_URI?.trim() ||
    `${CLIENT_URL}/api/auth/callback/google`;

export const ENV = {
  PORT: process.env.PORT ? parseInt(process.env.PORT, 10) : 5000,
  NODE_ENV: process.env.NODE_ENV || "development",
  // Demo login (Customer Demo / Admin Demo buttons). Disabled unless
  // explicitly enabled: when on, anyone can obtain a demo session without
  // credentials, so only enable it for demos/showcases, never for a real
  // production salon. No demo password exists in frontend code; the server
  // issues the session directly.
  ENABLE_DEMO_LOGIN: process.env.ENABLE_DEMO_LOGIN === "true",
  DEMO_CUSTOMER_EMAIL:
    process.env.DEMO_CUSTOMER_EMAIL?.trim().toLowerCase() ||
    "customer@salonbook.com",
  DEMO_ADMIN_EMAIL:
    process.env.DEMO_ADMIN_EMAIL?.trim().toLowerCase() ||
    "admin@salonbook.com",
  // Which deployment this process is ("render" primary / "railway" backup).
  // Surfaced as the X-SalonBook-Backend response header and in /api/health
  // so logs and support can tell which backend served a request. Both
  // deployments run identical code against the same database; only this
  // label and the per-instance SERVER_URL/BETTER_AUTH_URL differ.
  SERVER_INSTANCE: process.env.SERVER_INSTANCE?.trim() || "unknown",
  IS_PRODUCTION,
  MONGODB_URI: process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/salonbook",
  // Server-only secrets. Never expose these through NEXT_PUBLIC_* variables or
  // return them from an API response. There is deliberately no usable fallback
  // secret in production: if neither JWT_SECRET nor BETTER_AUTH_SECRET is set,
  // the server refuses to start (see src/index.ts) instead of signing tokens
  // with a publicly known string. Local development keeps a dev-only default.
  BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET || (IS_PRODUCTION ? "" : "dev-only-insecure-secret-change-me"),
  BETTER_AUTH_URL,
  JWT_SECRET: process.env.JWT_SECRET || process.env.BETTER_AUTH_SECRET || (IS_PRODUCTION ? "" : "dev-only-insecure-secret-change-me"),
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || "7d",
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || "",
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET || "",
  // Must exactly match an "Authorized redirect URI" in the Google Cloud Console
  // on the same OAuth client as GOOGLE_CLIENT_ID.
  GOOGLE_REDIRECT_URI,
  STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || "",
  STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET || "",
  IMGBB_API_KEY: process.env.IMGBB_API_KEY || "",
  CLIENT_URL,
  SERVER_URL,
};
