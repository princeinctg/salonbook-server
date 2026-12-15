/**
 * Migrate legacy SalonBook users ("users" collection) into Better Auth
 * collections ("user" + "account"), preserving ObjectIds, roles,
 * blocked status and bcrypt password hashes. Idempotent: existing
 * Better Auth users are never overwritten.
 *
 * Usage:
 *   node scripts/migrate-to-better-auth.mjs            # dry-run (default)
 *   node scripts/migrate-to-better-auth.mjs --apply    # write
 *
 * Safety: refuses to run against a mongodb+srv:// (Atlas/production)
 * URI unless MIGRATION_ALLOW_ATLAS=true is set explicitly. Phase 2A
 * must never migrate production data.
 */
import mongoose from "mongoose";

const apply = process.argv.includes("--apply");
const uri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/salonbook";

if (uri.startsWith("mongodb+srv://") && process.env.MIGRATION_ALLOW_ATLAS !== "true") {
  console.error("Refusing to run against an Atlas (mongodb+srv) URI without MIGRATION_ALLOW_ATLAS=true.");
  process.exit(1);
}

await mongoose.connect(uri, { dbName: process.env.MONGODB_DB_NAME || "salonbook" });
const db = mongoose.connection.db;

const legacyUsers = await db.collection("users").find({}).toArray();
console.log(`Legacy users found: ${legacyUsers.length} (mode: ${apply ? "APPLY" : "DRY-RUN"})`);

// Duplicate email detection in legacy data
const emailCounts = new Map();
for (const u of legacyUsers) {
  const email = (u.email || "").toLowerCase();
  emailCounts.set(email, (emailCounts.get(email) || 0) + 1);
}
const duplicates = [...emailCounts.entries()].filter(([, n]) => n > 1).map(([e]) => e);
if (duplicates.length) console.warn("Duplicate legacy emails:", duplicates.join(", "));

let created = 0, skipped = 0, conflicts = 0;
for (const u of legacyUsers) {
  const email = (u.email || "").toLowerCase();
  const existingById = await db.collection("user").findOne({ _id: u._id });
  const existingByEmail = await db.collection("user").findOne({ email });

  if (existingById) {
    skipped++;
    continue; // idempotent: already migrated, never overwrite
  }
  if (existingByEmail) {
    conflicts++;
    console.warn(`CONFLICT: ${email} exists in Better Auth with a different id; skipped.`);
    continue;
  }

  if (apply) {
    await db.collection("user").insertOne({
      _id: u._id, // preserve ObjectId so appointment customerId refs stay valid
      name: u.name,
      email,
      emailVerified: u.provider === "google",
      image: u.image || "",
      role: u.role === "admin" ? "admin" : "customer",
      isBlocked: Boolean(u.isBlocked),
      phone: u.phone || "",
      createdAt: u.createdAt || new Date(),
      updatedAt: u.updatedAt || new Date(),
    });
    if (u.password) {
      await db.collection("account").insertOne({
        _id: new mongoose.Types.ObjectId(),
        accountId: u._id.toString(),
        providerId: "credential",
        userId: u._id,
        password: u.password, // existing bcrypt hash, verified via custom verify
        createdAt: u.createdAt || new Date(),
        updatedAt: u.updatedAt || new Date(),
      });
    }
    if (u.provider === "google") {
      await db.collection("account").insertOne({
        _id: new mongoose.Types.ObjectId(),
        accountId: email, // replaced by Google sub on first BA Google sign-in linking
        providerId: "google",
        userId: u._id,
        createdAt: u.createdAt || new Date(),
        updatedAt: u.updatedAt || new Date(),
      });
    }
  }
  created++;
}

console.log(`Would create: ${created}, already migrated (skipped): ${skipped}, conflicts: ${conflicts}`);
if (!apply) console.log("Dry-run only — no writes performed. Re-run with --apply to write.");
await mongoose.disconnect();
