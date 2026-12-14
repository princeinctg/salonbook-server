import dns from "dns";
import mongoose from "mongoose";
import { ENV } from "./env";

// Ensure Node.js can resolve SRV records for MongoDB Atlas on Windows environments
try {
  dns.setServers(["8.8.8.8", "1.1.1.1"]);
} catch (e) {
  // Ignore if custom servers cannot be set
}

/**
 * The most recent connection failure, if any. Kept so /api/health can report
 * WHY the database is disconnected (wrong credentials? unreachable host?
 * missing variable?) instead of only that it is. The message is sanitised:
 * it never contains a connection string or password.
 */
let lastDbError: { name: string; message: string; at: string } | null = null;

export function getLastDbError(): { name: string; message: string; at: string } | null {
  return lastDbError;
}

/** "env" when MONGODB_URI is set in the environment, "fallback" otherwise. */
export function getMongoUriSource(): "env" | "fallback" {
  return process.env.MONGODB_URI ? "env" : "fallback";
}

function sanitizeDbErrorMessage(message: string): string {
  return message
    .replace(/mongodb(\+srv)?:\/\/[^\s"'`]*@/gi, "mongodb$1://***@")
    .slice(0, 300);
}

export async function connectDB(uri?: string): Promise<typeof mongoose> {
  const targetUri = uri || ENV.MONGODB_URI;
  try {
    mongoose.set("strictQuery", false);
    const conn = await mongoose.connect(targetUri, {
      dbName: "salonbook",
      autoIndex: true,
      serverSelectionTimeoutMS: 10000,
    });
    lastDbError = null;
    console.log(`[MongoDB] Connected successfully to host: ${conn.connection.host}, database: ${conn.connection.name}`);
    return conn;
  } catch (error: any) {
    lastDbError = {
      name: error?.name || "Error",
      message: sanitizeDbErrorMessage(error?.message || "Unknown database error"),
      at: new Date().toISOString(),
    };
    console.error("[MongoDB] Connection to configured database failed:", error.message);
    throw error;
  }
}

export async function disconnectDB(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    console.log("[MongoDB] Disconnected successfully");
  }
}
