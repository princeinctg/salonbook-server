import mongoose, { Document, Schema } from "mongoose";

/**
 * Revoked JWT ids. Sign-out inserts the token's `jti` here; the auth
 * middleware rejects any token whose id is present. Documents expire
 * automatically once the token itself would have expired, so the
 * collection never grows unbounded.
 */
export interface IRevokedToken extends Document {
  jti: string;
  expiresAt: Date;
}

const RevokedTokenSchema = new Schema<IRevokedToken>(
  {
    jti: { type: String, required: true, unique: true, index: true },
    expiresAt: { type: Date, required: true, index: true },
  },
  { timestamps: true }
);

// MongoDB removes the document once expiresAt passes.
RevokedTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const RevokedToken = mongoose.model<IRevokedToken>(
  "RevokedToken",
  RevokedTokenSchema
);
