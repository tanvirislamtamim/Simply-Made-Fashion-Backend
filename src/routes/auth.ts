import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, verifyFirebaseToken } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";

export const authRouter = Router();

const syncProfileSchema = z.object({
  fullName: z.string().trim().min(1).max(120).optional(),
  phone: z.string().trim().max(30).optional(),
});

/**
 * POST /api/auth/sync
 * Upserts the authenticated Firebase user into PostgreSQL.
 * ALWAYS assigns role=CUSTOMER on new registration; never trusts client-submitted roles.
 */
authRouter.post("/sync", verifyFirebaseToken, async (req, res, next) => {
  try {
    const auth = req.authToken!;
    const body = syncProfileSchema.parse(req.body ?? {});

    const existing = await prisma.user.findUnique({
      where: { firebaseUid: auth.uid },
    });

    if (existing) {
      const updated = await prisma.user.update({
        where: { id: existing.id },
        data: {
          email: auth.email,
          emailVerified: auth.emailVerified,
          ...(body.fullName !== undefined ? { fullName: body.fullName } : {}),
          ...(body.phone !== undefined ? { phone: body.phone } : {}),
          ...(auth.picture && !existing.avatarUrl ? { avatarUrl: auth.picture } : {}),
        },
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
          createdAt: true,
        },
      });

      res.status(200).json({ success: true, data: updated });
      return;
    }

    const created = await prisma.user.create({
      data: {
        firebaseUid: auth.uid,
        email: auth.email,
        fullName: body.fullName ?? auth.name ?? null,
        phone: body.phone ?? null,
        avatarUrl: auth.picture ?? null,
        emailVerified: auth.emailVerified,
        role: "CUSTOMER", // Enforced strictly on backend
      },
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
        createdAt: true,
      },
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/auth/me
 * Returns the authenticated user's PostgreSQL profile and authoritative role.
 */
authRouter.get("/me", requireAuth, async (req, res, next) => {
  try {
    const user = req.currentUser;
    if (!user) {
      throw new AppError(401, "UNAUTHORIZED", "Authentication required.");
    }
    res.status(200).json({ success: true, data: user });
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH /api/auth/me
 * Updates allowed profile fields only (never role, emailVerified, or isActive).
 */
authRouter.patch("/me", requireAuth, async (req, res, next) => {
  try {
    const body = syncProfileSchema.parse(req.body ?? {});
    const updated = await prisma.user.update({
      where: { id: req.currentUser!.id },
      data: {
        ...(body.fullName !== undefined ? { fullName: body.fullName } : {}),
        ...(body.phone !== undefined ? { phone: body.phone } : {}),
      },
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

    res.status(200).json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});
