import mongoose, { Document, Schema } from "mongoose";

/**
 * Stored responses for Idempotency-Key requests. With multiple backend
 * instances behind a gateway, a retried POST (timeout + failover) could
 * otherwise create duplicate appointments or checkout sessions. The first
 * completed response for a key is replayed for duplicates, whichever
 * instance receives them, because all instances share this database.
 */
export interface IIdempotencyKey extends Document {
  key: string;
  userId: string;
  route: string;
  statusCode: number;
  responseBody: unknown;
  createdAt: Date;
}

const IdempotencyKeySchema = new Schema<IIdempotencyKey>({
  key: { type: String, required: true },
  userId: { type: String, required: true },
  route: { type: String, required: true },
  statusCode: { type: Number, required: true },
  responseBody: { type: Schema.Types.Mixed },
  createdAt: { type: Date, default: Date.now, expires: 24 * 60 * 60 },
});

IdempotencyKeySchema.index({ key: 1, userId: 1, route: 1 }, { unique: true });

export const IdempotencyKey = mongoose.model<IIdempotencyKey>(
  "IdempotencyKey",
  IdempotencyKeySchema
);
