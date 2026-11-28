import { describe, it, before, after } from "node:test";
import assert from "node:assert";
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import { createApp } from "./index";
import { User } from "./models/user.model";

describe("SalonBook Authentication & Session Verification", () => {
  let mongoServer: MongoMemoryServer;
  let app: any;

  before(async () => {
    mongoServer = await MongoMemoryServer.create();
    const uri = mongoServer.getUri();
    await mongoose.connect(uri);
    app = createApp();
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  const testCustomer = {
    name: "Jane SalonCustomer",
    email: `customer_${Date.now()}@test.com`,
    password: "Password123",
    phone: "1234567890",
  };

  let customerToken = "";
  let customerCookie = "";

  it("1. Sign Up creates customer, hashes password, sets HTTP-only cookie and prevents role escalation", async () => {
    const res = await request(app)
      .post("/api/auth/signup")
      .send({
        ...testCustomer,
        role: "admin", // Malicious user tries to register as admin
      });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.success, true);
    assert.strictEqual(res.body.user.role, "customer", "Role must be customer regardless of requested role");
    assert.ok(res.body.token, "JWT token must be returned");
    assert.strictEqual(res.body.user.password, undefined, "Password must never be exposed in response");

    // Verify cookie was set
    const cookiesHeader = res.headers["set-cookie"];
    const cookies: string[] = Array.isArray(cookiesHeader) ? cookiesHeader : [cookiesHeader as string];
    assert.ok(cookies.length > 0, "Set-Cookie header must be present");
    const tokenCookie = cookies.find((c: string) => c && c.startsWith("salonbook_token="));
    assert.ok(tokenCookie, "salonbook_token cookie must be set");
    assert.ok(tokenCookie.includes("HttpOnly"), "Cookie must have HttpOnly flag");

    customerToken = res.body.token;
    customerCookie = tokenCookie.split(";")[0];

    // Verify in MongoDB
    const dbUser = await User.findOne({ email: testCustomer.email }).select("+password");
    assert.ok(dbUser, "User must persist in database");
    assert.strictEqual(dbUser.role, "customer");
    assert.notStrictEqual(dbUser.password, testCustomer.password, "Password in database must be hashed with bcrypt");
    assert.ok(dbUser.password?.startsWith("$2"), "Password hash must be bcrypt format");
  });

  it("2. Sign In with valid credentials returns session and cookie", async () => {
    const res = await request(app)
      .post("/api/auth/signin")
      .send({
        email: testCustomer.email,
        password: testCustomer.password,
      });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.success, true);
    assert.strictEqual(res.body.user.email, testCustomer.email);
    assert.ok(res.body.token);

    const cookiesHeader = res.headers["set-cookie"];
    const cookies: string[] = Array.isArray(cookiesHeader) ? cookiesHeader : [cookiesHeader as string];
    assert.ok(cookies.length > 0);
    const tokenCookie = cookies.find((c: string) => c && c.startsWith("salonbook_token="));
    assert.ok(tokenCookie?.includes("HttpOnly"));
  });

  it("3. Sign In rejects invalid password", async () => {
    const res = await request(app)
      .post("/api/auth/signin")
      .send({
        email: testCustomer.email,
        password: "WrongPassword999",
      });

    assert.strictEqual(res.status, 401);
    assert.strictEqual(res.body.success, false);
    assert.strictEqual(res.body.message, "Invalid email or password");
  });

  it("4. Authenticated profile lookup works via Bearer token", async () => {
    const res = await request(app)
      .get("/api/auth/profile")
      .set("Authorization", `Bearer ${customerToken}`);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.success, true);
    assert.strictEqual(res.body.user.email, testCustomer.email);
    assert.strictEqual(res.body.user.role, "customer");
  });

  it("5. Authenticated profile lookup works via HTTP-only Cookie", async () => {
    const res = await request(app)
      .get("/api/auth/profile")
      .set("Cookie", customerCookie);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.success, true);
    assert.strictEqual(res.body.user.email, testCustomer.email);
  });

  it("6. RBAC prevents customer from accessing admin dashboard routes", async () => {
    const res = await request(app)
      .get("/api/dashboard/admin")
      .set("Authorization", `Bearer ${customerToken}`);

    assert.strictEqual(res.status, 403);
    assert.strictEqual(res.body.success, false);
  });

  it("7. Profile update updates information and persists to MongoDB", async () => {
    const res = await request(app)
      .patch("/api/auth/profile")
      .set("Authorization", `Bearer ${customerToken}`)
      .send({
        name: "Jane SalonCustomer Updated",
        phone: "9876543210",
        role: "admin", // User should not be able to upgrade role
      });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.user.name, "Jane SalonCustomer Updated");
    assert.strictEqual(res.body.user.role, "customer", "Role modification attempt must be ignored");

    const updatedUser = await User.findOne({ email: testCustomer.email });
    assert.strictEqual(updatedUser?.name, "Jane SalonCustomer Updated");
    assert.strictEqual(updatedUser?.role, "customer");
  });

  it("8. Sign Out clears the session cookie", async () => {
    const res = await request(app).post("/api/auth/signout");
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.success, true);

    const cookiesHeader = res.headers["set-cookie"];
    const cookies: string[] = Array.isArray(cookiesHeader) ? cookiesHeader : [cookiesHeader as string];
    assert.ok(cookies.length > 0);
    const cleared = cookies.find((c: string) => c && c.startsWith("salonbook_token=;"));
    assert.ok(cleared, "salonbook_token cookie must be cleared on logout");
  });
});
