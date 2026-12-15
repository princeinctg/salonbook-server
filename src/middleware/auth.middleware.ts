import { Request, Response, NextFunction } from "express";
import { verifyToken, TokenPayload } from "../utils/jwt";
import { User, IUser } from "../models/user.model";
import { RevokedToken } from "../models/revokedToken.model";
import { ENV } from "../config/env";
import { authenticateBetterAuthToken, isBetterAuthEnabled } from "./better-auth.middleware";

// Extend Express Request interface
declare global {
  namespace Express {
    interface Request {
      user?: IUser;
      tokenPayload?: TokenPayload;
    }
  }
}

export async function authenticate(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    // Collect every token the client offered, in priority order: Bearer header
    // first, then the HttpOnly cookie. A token is only used if it verifies;
    // an invalid Bearer token (e.g. a stale "Bearer null") must not block a
    // valid cookie, and vice versa.
    const candidates: string[] = [];
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const bearer = authHeader.split(" ")[1];
      if (bearer) candidates.push(bearer);
    }
    if ((req as any).cookies) {
      const cookieToken =
        (req as any).cookies.salonbook_token || (req as any).cookies.token;
      if (cookieToken && !candidates.includes(cookieToken)) candidates.push(cookieToken);
    }

    if (candidates.length === 0) {
      res.status(401).json({ success: false, message: "Authentication required. Missing Bearer token or session cookie." });
      return;
    }

    // Better Auth JWT path (Phase 2A): when configured, a Bearer token
    // issued by Better Auth is verified via JWKS and role/isBlocked are
    // read from MongoDB. Falls through to the legacy custom-JWT path
    // below, which stays intact for rollback.
    if (isBetterAuthEnabled()) {
      for (const candidate of candidates) {
        const baUser = await authenticateBetterAuthToken(candidate);
        if (baUser) {
          req.user = baUser;
          next();
          return;
        }
      }
    }

    let decoded: TokenPayload | null = null;
    for (const candidate of candidates) {
      try {
        decoded = verifyToken(candidate);
        break;
      } catch {
        // Try the next candidate.
      }
    }

    if (!decoded) {
      res.status(401).json({ success: false, message: "Invalid or expired token." });
      return;
    }

    // Tokens revoked by sign-out carry a jti recorded in the denylist.
    // Tokens issued before jtis existed have none and skip this check.
    if (decoded.jti) {
      const revoked = await RevokedToken.exists({ jti: decoded.jti });
      if (revoked) {
        res.status(401).json({ success: false, message: "Invalid or expired token." });
        return;
      }
    }

    const user = await User.findById(decoded.userId);
    if (!user) {
      res.status(401).json({ success: false, message: "User account no longer exists." });
      return;
    }

    if (user.isBlocked) {
      res.status(403).json({ success: false, message: "Access denied. Your account has been suspended by an administrator." });
      return;
    }

    req.user = user;
    req.tokenPayload = decoded;
    next();
  } catch (error: any) {
    res.status(500).json({ success: false, message: "Authentication error", error: error.message });
  }
}

/**
 * Demo accounts (see POST /api/auth/demo-login) are public by design, so
 * they must not perform destructive administrative operations. Apply after
 * authenticate on routes such as deleting services or blocking users.
 * Reads and reversible showcase actions remain available to demo accounts.
 */
export function blockDemoAccount(req: Request, res: Response, next: NextFunction): void {
  const email = req.user?.email?.toLowerCase();
  if (email && (email === ENV.DEMO_ADMIN_EMAIL || email === ENV.DEMO_CUSTOMER_EMAIL)) {
    res.status(403).json({
      success: false,
      message: "Demo accounts cannot perform this administrative operation.",
    });
    return;
  }
  next();
}

export function authorizeRole(roles: Array<"customer" | "admin">) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ success: false, message: "Unauthorized. Authentication required." });
      return;
    }

    if (!roles.includes(req.user.role)) {
      res.status(403).json({
        success: false,
        message: `Forbidden. Action restricted to [${roles.join(", ")}] roles.`,
      });
      return;
    }

    next();
  };
}
