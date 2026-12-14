/**
 * Idempotent demo dataset seed + restore.
 *
 * Creates (or restores, if deleted) the isolated demo dataset that
 * Demo Admin may fully manage: demo services (isDemoData: true) and
 * dedicated test users (isDemoData: true). Real services/users are
 * never touched. Safe to re-run any time demo data was deleted —
 * that is the restore procedure.
 *
 * Usage:
 *   node scripts/seed-demo-data.mjs            # dry-run
 *   node scripts/seed-demo-data.mjs --apply    # write
 *
 * Refuses Atlas (mongodb+srv) URIs unless SEED_ALLOW_ATLAS=true.
 */
import mongoose from "mongoose";
import bcrypt from "bcryptjs";

const apply = process.argv.includes("--apply");
const uri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/salonbook";
if (uri.startsWith("mongodb+srv://") && process.env.SEED_ALLOW_ATLAS !== "true") {
  console.error("Refusing Atlas URI without SEED_ALLOW_ATLAS=true.");
  process.exit(1);
}

await mongoose.connect(uri, { dbName: process.env.MONGODB_DB_NAME || "salonbook" });
const db = mongoose.connection.db;

const demoServices = [
  { serviceName: "Demo Signature Haircut", category: "Haircut & Styling", description: "Demo service for admin CRUD testing.", price: 40, duration: 45, image: "https://example.com/demo-haircut.jpg", status: "active" },
  { serviceName: "Demo Glow Facial", category: "Facial & Skincare", description: "Demo service for admin CRUD testing.", price: 70, duration: 60, image: "https://example.com/demo-facial.jpg", status: "active" },
  { serviceName: "Demo Spa Massage", category: "Spa & Massage", description: "Demo service for admin CRUD testing.", price: 90, duration: 75, image: "https://example.com/demo-spa.jpg", status: "inactive" },
];
const testUsers = [
  { name: "Demo Test Customer One", email: "demo-test1@salonbook.app" },
  { name: "Demo Test Customer Two", email: "demo-test2@salonbook.app" },
];

let created = 0, existing = 0;
for (const svc of demoServices) {
  const found = await db.collection("services").findOne({ serviceName: svc.serviceName, isDemoData: true });
  if (found) { existing++; continue; }
  if (apply) await db.collection("services").insertOne({ ...svc, isDemoData: true, createdAt: new Date(), updatedAt: new Date() });
  created++;
}
for (const u of testUsers) {
  const found = await db.collection("users").findOne({ email: u.email });
  if (found) { existing++; continue; }
  if (apply) {
    const password = process.env.DEMO_TEST_USER_PASSWORD || "DemoTest123";
    await db.collection("users").insertOne({
      ...u,
      password: await bcrypt.hash(password, 10),
      image: "", phone: "", role: "customer", isBlocked: false,
      provider: "credential", isDemoData: true,
      createdAt: new Date(), updatedAt: new Date(),
    });
  }
  created++;
}

console.log(`Demo seed (${apply ? "APPLY" : "DRY-RUN"}): would create/restore ${created}, already present ${existing}. Real data untouched.`);
await mongoose.disconnect();
