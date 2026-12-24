import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";

export const reviewsRouter = Router();

const createReviewSchema = z.object({
  productId: z.string().min(1),
  rating: z.number().int().min(1).max(5),
  title: z.string().trim().max(120).optional(),
  comment: z.string().trim().min(5).max(1200),
});

reviewsRouter.post("/", requireAuth, async (req, res, next) => {
  try {
    const body = createReviewSchema.parse(req.body);
    const product = await prisma.product.findUnique({ where: { id: body.productId } });
    if (!product || !product.isActive) {
      throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found.");
    }

    const purchased = await prisma.orderItem.findFirst({
      where: {
        productId: body.productId,
        order: { userId: req.currentUser!.id, orderStatus: "DELIVERED" },
      },
    });

    const review = await prisma.review.upsert({
      where: { productId_userId: { productId: body.productId, userId: req.currentUser!.id } },
      update: {
        rating: body.rating,
        title: body.title ?? null,
        comment: body.comment,
        status: "PENDING",
        isVerified: Boolean(purchased),
      },
      create: {
        productId: body.productId,
        userId: req.currentUser!.id,
        rating: body.rating,
        title: body.title ?? null,
        comment: body.comment,
        status: "PENDING",
        isVerified: Boolean(purchased),
      },
    });

    res.status(201).json({ success: true, data: review });
  } catch (err) {
    next(err);
  }
});
