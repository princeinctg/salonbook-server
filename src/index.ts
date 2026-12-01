import express, { Request, Response, NextFunction } from "express";
import mongoose from "mongoose";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import { ENV } from "./config/env";
import { connectDB } from "./config/database";

import authRoutes from "./routes/auth.routes";
import serviceRoutes from "./routes/service.routes";
import appointmentRoutes from "./routes/appointment.routes";
import paymentRoutes from "./routes/payment.routes";
import dashboardRoutes from "./routes/dashboard.routes";

export function createApp() {
  const app = express();

  // Basic security and logging
  app.use(helmet());
  app.use(morgan("dev"));
  app.use(cookieParser());

  // Rate limiter for authentication routes (prevent brute force attacks)
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 100, // Limit each IP to 100 auth requests per 15-minute window
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      message: "Too many authentication requests from this IP. Please try again after 15 minutes.",
    },
  });

  // CORS configuration
  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow requests with no origin (like mobile apps or curl requests)
        if (!origin) return callback(null, true);
        const allowedOrigins = [
          ENV.CLIENT_URL,
          "http://localhost:3000",
          "http://127.0.0.1:3000",
        ];
        if (
          allowedOrigins.includes(origin) ||
          origin.endsWith(".vercel.app") ||
          origin.endsWith(".netlify.app")
        ) {
          return callback(null, true);
        }
        return callback(null, true);
      },
      credentials: true,
    })
  );

  // Raw body for Stripe Webhook; JSON body for other routes
  app.use((req, res, next) => {
    if (req.originalUrl === "/api/payments/webhook") {
      express.raw({ type: "application/json" })(req, res, next);
    } else {
      express.json({ limit: "10mb" })(req, res, next);
    }
  });

  app.use(express.urlencoded({ extended: true, limit: "10mb" }));

  // Health routes
  app.get(["/health", "/api/health"], (req: Request, res: Response) => {
    res.status(200).json({
      status: "ok",
      timestamp: new Date().toISOString(),
      service: "SalonBook API Server",
      environment: ENV.NODE_ENV,
      // Lets the platform health check and anyone debugging production see
      // immediately whether the database is up, instead of guessing.
      database:
        mongoose.connection.readyState === 1 ? "connected" : "disconnected",
    });
  });

  // Mount API feature routes
  app.use("/api/auth", authLimiter, authRoutes);
  app.use("/api/services", serviceRoutes);
  app.use("/api/appointments", appointmentRoutes);
  app.use("/api/payments", paymentRoutes);
  app.use("/api/dashboard", dashboardRoutes);

  // 404 Route handler
  app.use((req: Request, res: Response) => {
    res.status(404).json({
      success: false,
      message: `Endpoint not found: ${req.method} ${req.originalUrl}`,
    });
  });

  // Global Error Handler
  app.use((err: any, req: Request, res: Response, next: NextFunction) => {
    console.error("[Global Error Handler]:", err);
    res.status(err.status || 500).json({
      success: false,
      message: err.message || "Internal Server Error",
      error: ENV.NODE_ENV === "development" ? err.stack : undefined,
    });
  });

  return app;
}

// Server startup if run directly or via tsx/node
if (
  require.main === module ||
  process.argv[1]?.includes("src/index.ts") ||
  process.argv[1]?.includes("src\\index.ts") ||
  process.argv[1]?.endsWith("index.ts") ||
  process.argv[1]?.endsWith("index.js")
) {
  const app = createApp();

  // Start listening FIRST, before the database connects. Platforms like
  // Railway route traffic to the container only while it is listening: if
  // MongoDB is slow or misconfigured, waiting for it before listen() means
  // the process exits without ever serving a request, and the platform
  // answers the public domain with its own "Application not found" page.
  // The database now connects in the background and retries, so the service
  // stays up and diagnosable (see /api/health -> database) while it does.
  // Bind all interfaces so the Railway proxy can reach the service;
  // Railway supplies the port through process.env.PORT.
  app.listen(ENV.PORT, "0.0.0.0", () => {
    console.log(`[SalonBook API] Server running on port ${ENV.PORT} (${ENV.NODE_ENV})`);
  });

  if (ENV.IS_PRODUCTION && !process.env.MONGODB_URI) {
    console.error(
      "[SalonBook API] WARNING: MONGODB_URI is not set in production; " +
        "the server is falling back to mongodb://127.0.0.1:27017/salonbook, " +
        "which does not exist on Railway. Set MONGODB_URI to the Atlas URI."
    );
  }

  connectDB().catch((err) => {
    console.error("[SalonBook API] Database connection failed at startup:", err.message);
    console.error("[SalonBook API] Retrying database connection every 10s...");
    const retry = setInterval(() => {
      connectDB()
        .then(() => {
          console.log("[SalonBook API] Database connected after retry");
          clearInterval(retry);
        })
        .catch((retryErr: any) => {
          console.error("[SalonBook API] Database retry failed:", retryErr.message);
        });
    }, 10000);
    retry.unref();
  });
}
