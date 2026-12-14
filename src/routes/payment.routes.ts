import { Router } from "express";
import {
  createCheckoutSession,
  handleStripeWebhook,
} from "../controllers/payment.controller";
import { authenticate, authorizeRole } from "../middleware/auth.middleware";
import { idempotency } from "../middleware/idempotency.middleware";

const router = Router();

// NOTE: There is intentionally no simulate/mock success route in any
// environment. Payment status changes only through the signature-verified
// Stripe webhook below.
router.post("/create-checkout-session", authenticate, authorizeRole(["customer"]), idempotency, createCheckoutSession);
router.post("/webhook", handleStripeWebhook);

export default router;
