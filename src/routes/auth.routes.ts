import { Router } from "express";
import {
  signUp,
  signIn,
  demoLogin,
  signOut,
  googleRedirect,
  googleCallback,
  getProfile,
  updateProfile,
} from "../controllers/auth.controller";
import { authenticate } from "../middleware/auth.middleware";

const router = Router();

router.post("/signup", signUp);
router.post("/signin", signIn);
// Demo buttons; handler 404s unless ENABLE_DEMO_LOGIN=true.
router.post("/demo-login", demoLogin);
router.post("/signout", signOut);
router.post("/logout", signOut);

// Real Google OAuth 2.0 flow
router.get("/google", googleRedirect);
router.get("/google/callback", googleCallback);
// Alias for Better Auth's default callback path, in case that URI is registered.
router.get("/callback/google", googleCallback);

router.get("/profile", authenticate, getProfile);
router.patch("/profile", authenticate, updateProfile);

export default router;
