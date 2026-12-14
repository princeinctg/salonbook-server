import { Request, Response, NextFunction } from "express";
import { verifyToken, TokenPayload } from "../utils/jwt";
import { User, IUser } from "../models/user.model";
import { RevokedToken } from "../models/revokedToken.model";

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
