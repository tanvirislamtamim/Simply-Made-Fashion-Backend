import type { NextFunction, Request, Response } from "express";
import type { UserRole } from "@prisma/client";
import { getFirebaseAdminApp } from "../config/firebase";
import { prisma } from "../lib/prisma";
import { AppError } from "./errorHandler";

export interface AuthenticatedUser {
  id: string;
  firebaseUid: string;
  email: string;
  fullName: string | null;
  phone: string | null;
  avatarUrl: string | null;
  emailVerified: boolean;
  role: UserRole;
  isActive: boolean;
}

export interface AuthTokenContext {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  picture?: string;
}

declare global {
  namespace Express {
    interface Request {
      authToken?: AuthTokenContext;
      currentUser?: AuthenticatedUser;
    }
  }
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  return token.length > 0 ? token : null;
}

/**
 * Verifies the Firebase ID token using Firebase Admin SDK only.
 * Does NOT trust any role or identity fields sent in the request body.
 */
export async function verifyFirebaseToken(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      throw new AppError(401, "UNAUTHORIZED", "Authentication token is required.");
    }

    const firebaseApp = getFirebaseAdminApp();
    if (!firebaseApp) {
      throw new AppError(
        503,
        "AUTH_UNAVAILABLE",
        "Firebase Admin SDK is not configured on the server.",
      );
    }

    const decoded = await firebaseApp.auth().verifyIdToken(token);
    if (!decoded.email) {
      throw new AppError(401, "EMAIL_REQUIRED", "Firebase account must have an email address.");
    }

    req.authToken = {
      uid: decoded.uid,
      email: decoded.email,
      emailVerified: Boolean(decoded.email_verified),
      name: typeof decoded.name === "string" ? decoded.name : undefined,
      picture: typeof decoded.picture === "string" ? decoded.picture : undefined,
    };

    next();
  } catch (err) {
    if (err instanceof AppError) {
      next(err);
      return;
    }
    next(new AppError(401, "INVALID_TOKEN", "Invalid or expired authentication token."));
  }
}

/**
 * Verifies Firebase ID token AND loads the authoritative user profile & role from PostgreSQL.
 */
export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  await verifyFirebaseToken(req, res, async (tokenErr?: unknown) => {
    if (tokenErr) {
      next(tokenErr);
      return;
    }
    try {
      const auth = req.authToken!;
      const user = await prisma.user.findUnique({
        where: { firebaseUid: auth.uid },
        select: {
          id: true,
          firebaseUid: true,
          email: true,
          fullName: true,
          phone: true,
          avatarUrl: true,
          emailVerified: true,
          role: true,
          isActive: true,
        },
      });

      if (!user) {
        throw new AppError(
          401,
          "USER_NOT_SYNCED",
          "User profile not found. Please sync your account first.",
        );
      }

      if (!user.isActive) {
        throw new AppError(403, "ACCOUNT_DISABLED", "This account has been deactivated.");
      }

      req.currentUser = user;
      next();
    } catch (err) {
      next(err);
    }
  });
}

/**
 * Role-based access control middleware verified strictly against PostgreSQL user role.
 */
export function requireRole(allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.currentUser) {
      next(new AppError(401, "UNAUTHORIZED", "Authentication required."));
      return;
    }

    if (!allowedRoles.includes(req.currentUser.role)) {
      next(new AppError(403, "FORBIDDEN", "You do not have permission to access this resource."));
      return;
    }

    next();
  };
}
