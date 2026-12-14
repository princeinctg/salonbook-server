import { Request, Response } from "express";
import Stripe from "stripe";
import { ENV } from "../config/env";
import { Appointment } from "../models/appointment.model";
import { Transaction } from "../models/transaction.model";

// Initialize Stripe instance if a real key exists. There is deliberately
// no mock mode: without a real key, checkout is unavailable (503) rather
// than simulating a payment, and the webhook rejects unsigned events.
const stripe =
  ENV.STRIPE_SECRET_KEY && !ENV.STRIPE_SECRET_KEY.startsWith("sk_test_mock")
    ? new Stripe(ENV.STRIPE_SECRET_KEY, { apiVersion: "2025-01-27.acacia" as any })
    : null;

// CUSTOMER: Create Stripe Checkout Session
export async function createCheckoutSession(req: Request, res: Response): Promise<void> {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: "Unauthorized" });
      return;
    }

    if (!stripe) {
      res.status(503).json({ success: false, message: "Payments are not configured on the server." });
      return;
    }

    // Only the appointmentId is accepted from the client. Amount, currency
    // and payment status always come from the database record.
    const { appointmentId } = req.body;
    if (!appointmentId) {
      res.status(400).json({ success: false, message: "appointmentId is required" });
      return;
    }

    const appointment = await Appointment.findById(appointmentId).populate("serviceId");
    if (!appointment) {
      res.status(404).json({ success: false, message: "Appointment not found" });
      return;
    }

    // Critical security: Ownership verification
    if (appointment.customerId.toString() !== req.user._id.toString()) {
      res.status(403).json({ success: false, message: "Forbidden. You can only pay for your own appointments." });
      return;
    }

    // Critical security: Must be Confirmed and Unpaid
    if (appointment.status !== "Confirmed") {
      res.status(400).json({
        success: false,
        message: `Cannot pay for appointment with status '${appointment.status}'. Only Confirmed appointments can be paid.`,
      });
      return;
    }

    if (appointment.paymentStatus === "Paid") {
      res.status(400).json({ success: false, message: "This appointment has already been paid." });
      return;
    }

    const service: any = appointment.serviceId;
    const serviceName = service ? service.serviceName : "Salon Appointment";
    const amountInCents = Math.round(appointment.servicePrice * 100);

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ["card"],
      line_items: [
        {
          price_data: {
            currency: "usd",
            product_data: {
              name: `SalonBook: ${serviceName}`,
              description: `Appointment on ${appointment.appointmentDate} at ${appointment.timeSlot}`,
            },
            unit_amount: amountInCents,
          },
          quantity: 1,
        },
      ],
      mode: "payment",
      success_url: `${ENV.CLIENT_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}&appointment_id=${appointment._id}`,
      cancel_url: `${ENV.CLIENT_URL}/payment/cancel?appointment_id=${appointment._id}`,
      metadata: {
        appointmentId: appointment._id.toString(),
        customerId: req.user._id.toString(),
      },
    });

    res.status(200).json({
      success: true,
      sessionId: session.id,
      url: session.url,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: "Error creating checkout session" });
  }
}

// STRIPE WEBHOOK HANDLER
// CRITICAL SECURITY: This is the ONLY path that can mark an appointment
// Paid. It requires a valid Stripe signature, a paid checkout session,
// and metadata/amount/currency that match the database record exactly.
// No authenticated API route (customer or admin) can change paymentStatus.
export async function handleStripeWebhook(req: Request, res: Response): Promise<void> {
  const sig = req.headers["stripe-signature"] as string;

  if (!stripe || !sig || !ENV.STRIPE_WEBHOOK_SECRET) {
    res.status(400).send("Webhook signature or secret missing");
    return;
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig, ENV.STRIPE_WEBHOOK_SECRET);
  } catch (err: any) {
    console.error(`[Stripe Webhook] Verification failed: ${err.message}`);
    res.status(400).send(`Webhook Error: ${err.message}`);
    return;
  }

  if (event.type !== "checkout.session.completed") {
    // Acknowledge unrelated verified events without acting on them.
    res.status(200).json({ received: true });
    return;
  }

  const session = event.data.object as Stripe.Checkout.Session;

  // The session must actually be paid; a completed-but-unpaid session
  // (e.g. delayed payment methods) must not mark the appointment Paid.
  if (session.payment_status !== "paid") {
    res.status(400).json({ received: false, message: "Checkout session is not paid" });
    return;
  }

  const appointmentId = session.metadata?.appointmentId;
  const customerId = session.metadata?.customerId;
  if (!appointmentId || !customerId || !session.id) {
    res.status(400).json({ received: false, message: "Missing payment metadata" });
    return;
  }

  try {
    // Idempotency: a session already recorded is acknowledged, never
    // processed twice (duplicate delivery, retries, multi-instance).
    const existingTx = await Transaction.findOne({ stripeSessionId: session.id });
    if (existingTx) {
      res.status(200).json({ received: true, message: "Already processed" });
      return;
    }

    const appointment = await Appointment.findById(appointmentId);
    if (!appointment) {
      res.status(400).json({ received: false, message: "Appointment not found" });
      return;
    }

    // Ownership: the paying customer in Stripe metadata must be the
    // appointment's owner in the database.
    if (appointment.customerId.toString() !== customerId) {
      res.status(400).json({ received: false, message: "Payment customer does not match appointment" });
      return;
    }

    // Only a Confirmed appointment can become Paid.
    if (appointment.status !== "Confirmed") {
      res.status(400).json({ received: false, message: "Appointment is not in a payable state" });
      return;
    }

    // Amount and currency must match the database price exactly; values
    // from the event are verified, never trusted as the price source.
    const expectedCents = Math.round(appointment.servicePrice * 100);
    if (session.amount_total !== expectedCents || (session.currency || "").toLowerCase() !== "usd") {
      res.status(400).json({ received: false, message: "Payment amount or currency mismatch" });
      return;
    }

    if (appointment.paymentStatus === "Paid") {
      // Already paid (e.g. recorded through another session): acknowledge
      // without creating a second transaction for this appointment state.
      res.status(200).json({ received: true, message: "Already processed" });
      return;
    }

    // Record the transaction first; the unique stripeSessionId index makes
    // concurrent duplicate deliveries fail with 11000, handled below.
    await Transaction.create({
      appointmentId: appointment._id,
      customerId: appointment.customerId,
      amount: expectedCents / 100,
      currency: "usd",
      stripeSessionId: session.id,
      status: "succeeded",
    });

    await Appointment.findByIdAndUpdate(appointment._id, { paymentStatus: "Paid" });
    console.log(`[Stripe Webhook] Appointment ${appointmentId} marked as Paid. Transaction recorded.`);
    res.status(200).json({ received: true });
  } catch (dbErr: any) {
    if (dbErr?.code === 11000) {
      res.status(200).json({ received: true, message: "Already processed" });
      return;
    }
    console.error(`[Stripe Webhook] DB update error: ${dbErr.message}`);
    res.status(500).send("Internal server error updating booking");
  }
}
