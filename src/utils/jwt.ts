import jwt, { SignOptions } from "jsonwebtoken";
import { randomUUID } from "crypto";
import { ENV } from "../config/env";

export interface TokenPayload {
  userId: string;
  email: string;
  role: "customer" | "admin";
  /** Unique token id, used to revoke the token on sign-out. */
  jti?: string;
  /** Issued-at and expiry (seconds since epoch), set by jsonwebtoken. */
  iat?: number;
  exp?: number;
}

export function generateToken(payload: TokenPayload): string {
  const options: SignOptions = {
    expiresIn: (ENV.JWT_EXPIRES_IN || "7d") as any,
    // Every token gets a unique id so sign-out can revoke exactly this token.
    jwtid: randomUUID(),
  };
  return jwt.sign(payload, ENV.JWT_SECRET, options);
}

export function verifyToken(token: string): TokenPayload {
  return jwt.verify(token, ENV.JWT_SECRET, { algorithms: ["HS256"] }) as TokenPayload;
}
