// King 2027-01-01: Render removed/suspended, Google sign-up down.
// Same Express app + same MongoDB Atlas on Vercel serverless.
// No data copied/deleted/reset; API contracts unchanged.
import mongoose from "mongoose";
import { createApp } from "../src/index";
import { connectDB } from "../src/config/database";

const app = createApp();
let connecting: Promise<unknown> | null = null;

function ensureDb(): Promise<unknown> {
  if (mongoose.connection.readyState === 1) return Promise.resolve();
  if (!connecting) {
    connecting = connectDB().catch((e) => { connecting = null; throw e; });
  }
  return connecting;
}

export default async function handler(req: any, res: any) {
  const path = String(req.url || "").split("?")[0];
  if (path === "/") { res.statusCode = 302; res.setHeader("Location", "/api/health"); res.end(); return; }
  if (path !== "/api/health" && path !== "/health") {
    try { await ensureDb(); } catch {
      res.statusCode = 503; res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ success: false, message: "Database connection failed, please try again" }));
      return;
    }
  } else if (mongoose.connection.readyState !== 1) {
    // health reports database status; try connect but still answer
    try { await ensureDb(); } catch {}
  }
  return app(req, res);
}
