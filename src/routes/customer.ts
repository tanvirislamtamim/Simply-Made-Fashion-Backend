import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";

export const wishlistRouter = Router();
wishlistRouter.use(requireAuth);

const toggleSchema = z.object({ productId: z.string().min(1) });

wishlistRouter.get("/", async (req, res, next) => {
  try {
    const items = await prisma.wishlist.findMany({
      where: { userId: req.currentUser!.id },
      orderBy: { createdAt: "desc" },
      include: {
        product: {
          include: {
            category: { select: { name: true, slug: true } },
            images: { orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }], take: 1 },
          },
        },
      },
    });
    res.status(200).json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
});

wishlistRouter.post("/toggle", async (req, res, next) => {
  try {
    const { productId } = toggleSchema.parse(req.body);
    const product = await prisma.product.findUnique({ where: { id: productId } });
    if (!product || !product.isActive) {
      throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found.");
    }

    const existing = await prisma.wishlist.findUnique({
      where: { userId_productId: { userId: req.currentUser!.id, productId } },
    });

    if (existing) {
      await prisma.wishlist.delete({ where: { id: existing.id } });
      res.status(200).json({ success: true, data: { saved: false, productId } });
      return;
    }

    await prisma.wishlist.create({
      data: { userId: req.currentUser!.id, productId },
    });
    res.status(201).json({ success: true, data: { saved: true, productId } });
  } catch (err) {
    next(err);
  }
});

export const addressesRouter = Router();
addressesRouter.use(requireAuth);

const addressSchema = z.object({
  label: z.string().trim().max(40).optional(),
  recipientName: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(8).max(20),
  division: z.string().trim().min(2).max(60),
  district: z.string().trim().min(2).max(60),
  area: z.string().trim().max(80).optional(),
  streetAddress: z.string().trim().min(4).max(300),
  postalCode: z.string().trim().max(16).optional(),
  isDefault: z.boolean().optional(),
});

addressesRouter.get("/", async (req, res, next) => {
  try {
    const addresses = await prisma.address.findMany({
      where: { userId: req.currentUser!.id },
      orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
    });
    res.status(200).json({ success: true, data: addresses });
  } catch (err) {
    next(err);
  }
});

addressesRouter.post("/", async (req, res, next) => {
  try {
    const body = addressSchema.parse(req.body);
    const created = await prisma.$transaction(async (tx) => {
      if (body.isDefault) {
        await tx.address.updateMany({
          where: { userId: req.currentUser!.id },
          data: { isDefault: false },
        });
      }
      return tx.address.create({
        data: { ...body, userId: req.currentUser!.id },
      });
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

addressesRouter.patch("/:id", async (req, res, next) => {
  try {
    const body = addressSchema.partial().parse(req.body);
    const existing = await prisma.address.findFirst({
      where: { id: req.params.id, userId: req.currentUser!.id },
    });
    if (!existing) {
      throw new AppError(404, "ADDRESS_NOT_FOUND", "Address not found.");
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (body.isDefault) {
        await tx.address.updateMany({
          where: { userId: req.currentUser!.id },
          data: { isDefault: false },
        });
      }
      return tx.address.update({
        where: { id: existing.id },
        data: body,
      });
    });

    res.status(200).json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

addressesRouter.delete("/:id", async (req, res, next) => {
  try {
    const deleted = await prisma.address.deleteMany({
      where: { id: req.params.id, userId: req.currentUser!.id },
    });
    if (deleted.count === 0) {
      throw new AppError(404, "ADDRESS_NOT_FOUND", "Address not found.");
    }
    res.status(200).json({ success: true, data: { deleted: true } });
  } catch (err) {
    next(err);
  }
});
