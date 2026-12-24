import crypto from "crypto";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { initiatePayment } from "../services/payment";

export const ordersRouter = Router();

const createOrderSchema = z.object({
  paymentMethod: z.enum(["COD", "BKASH", "SSLCOMMERZ"]),
  couponCode: z.string().trim().max(40).optional(),
  shippingName: z.string().trim().min(2).max(120),
  shippingPhone: z.string().trim().min(8).max(20),
  shippingDivision: z.string().trim().min(2).max(60),
  shippingDistrict: z.string().trim().min(2).max(60),
  shippingArea: z.string().trim().max(80).optional(),
  shippingStreet: z.string().trim().min(4).max(300),
  shippingPostalCode: z.string().trim().max(16).optional(),
  customerNote: z.string().trim().max(500).optional(),
});

const couponPreviewSchema = z.object({
  code: z.string().trim().min(1).max(40),
  subtotalPaisa: z.number().int().positive(),
});

async function computeShippingFeePaisa(district: string, subtotalPaisa: number): Promise<number> {
  const setting = await prisma.storeSetting.findUnique({ where: { key: "shipping_fees_paisa" } });
  const cfg = (setting?.value ?? {}) as {
    insideDhaka?: number;
    outsideDhaka?: number;
    freeShippingMinPaisa?: number;
  };
  const insideDhaka = typeof cfg.insideDhaka === "number" ? cfg.insideDhaka : 8000;
  const outsideDhaka = typeof cfg.outsideDhaka === "number" ? cfg.outsideDhaka : 15000;
  const freeMin = typeof cfg.freeShippingMinPaisa === "number" ? cfg.freeShippingMinPaisa : 500000;

  if (subtotalPaisa >= freeMin) return 0;
  return district.trim().toLowerCase() === "dhaka" ? insideDhaka : outsideDhaka;
}

function generateOrderNumber(): string {
  const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, "");
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `SMF-${datePart}-${rand}`;
}

/**
 * POST /api/orders/validate-coupon
 * Server-side coupon calculation (never trusts client discount amounts).
 */
ordersRouter.post("/validate-coupon", requireAuth, async (req, res, next) => {
  try {
    const body = couponPreviewSchema.parse(req.body);
    const code = body.code.toUpperCase();
    const coupon = await prisma.coupon.findUnique({ where: { code } });

    if (!coupon || !coupon.isActive) {
      throw new AppError(404, "INVALID_COUPON", "Coupon code is invalid or inactive.");
    }
    const now = new Date();
    if (coupon.startsAt > now || (coupon.expiresAt && coupon.expiresAt < now)) {
      throw new AppError(400, "COUPON_EXPIRED", "This coupon has expired or is not active yet.");
    }
    if (body.subtotalPaisa < coupon.minOrderAmountPaisa) {
      throw new AppError(400, "MIN_ORDER_NOT_MET", "Order subtotal does not meet coupon minimum.");
    }
    if (coupon.usageLimitTotal !== null && coupon.usedCount >= coupon.usageLimitTotal) {
      throw new AppError(400, "COUPON_LIMIT_REACHED", "This coupon usage limit has been reached.");
    }
    if (coupon.usageLimitPerUser !== null) {
      const userUses = await prisma.couponUsage.count({
        where: { couponId: coupon.id, userId: req.currentUser!.id },
      });
      if (userUses >= coupon.usageLimitPerUser) {
        throw new AppError(400, "COUPON_ALREADY_USED", "You have already used this coupon.");
      }
    }

    let discountPaisa =
      coupon.discountType === "PERCENTAGE"
        ? Math.round((body.subtotalPaisa * coupon.discountValue) / 100)
        : coupon.discountValue;

    if (coupon.maxDiscountPaisa !== null) {
      discountPaisa = Math.min(discountPaisa, coupon.maxDiscountPaisa);
    }
    discountPaisa = Math.min(discountPaisa, body.subtotalPaisa);

    res.status(200).json({
      success: true,
      data: {
        code: coupon.code,
        discountPaisa,
        description: coupon.description,
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/orders
 * Places an order strictly from the user's server-side cart inside a PostgreSQL transaction.
 * Prevents overselling with atomic conditional stock decrements and snapshots item prices.
 */
ordersRouter.post("/", requireAuth, async (req, res, next) => {
  try {
    const body = createOrderSchema.parse(req.body);
    const user = req.currentUser!;

    const result = await prisma.$transaction(
      async (tx) => {
        const cart = await tx.cart.findUnique({
          where: { userId: user.id },
          include: {
            items: {
              include: {
                variant: {
                  include: {
                    product: {
                      include: {
                        images: { orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }], take: 1 },
                      },
                    },
                  },
                },
              },
            },
          },
        });

      if (!cart || cart.items.length === 0) {
        throw new AppError(400, "EMPTY_CART", "Your shopping cart is empty.");
      }

      let subtotalPaisa = 0;
      const itemSnapshots: Array<{
        productId: string;
        variantId: string;
        productName: string;
        productSlug: string;
        productImageUrl: string | null;
        sku: string;
        size: string;
        color: string;
        unitPricePaisa: number;
        quantity: number;
        lineTotalPaisa: number;
      }> = [];

      for (const item of cart.items) {
        const variant = item.variant;
        const product = variant.product;

        if (!variant.isActive || !product.isActive) {
          throw new AppError(400, "ITEM_UNAVAILABLE", `${product.name} is no longer available.`);
        }

        // Atomic conditional stock decrement to prevent overselling
        const updated = await tx.productVariant.updateMany({
          where: {
            id: variant.id,
            isActive: true,
            stockQuantity: { gte: item.quantity },
          },
          data: {
            stockQuantity: { decrement: item.quantity },
          },
        });

        if (updated.count === 0) {
          throw new AppError(
            409,
            "INSUFFICIENT_STOCK",
            `Insufficient stock for ${product.name} (${variant.size} / ${variant.color}).`,
          );
        }

        const unitPricePaisa =
          variant.pricePaisa ?? product.discountPricePaisa ?? product.basePricePaisa;
        const lineTotalPaisa = unitPricePaisa * item.quantity;
        subtotalPaisa += lineTotalPaisa;

        itemSnapshots.push({
          productId: product.id,
          variantId: variant.id,
          productName: product.name,
          productSlug: product.slug,
          productImageUrl: product.images[0]?.url ?? null,
          sku: variant.sku,
          size: variant.size,
          color: variant.color,
          unitPricePaisa,
          quantity: item.quantity,
          lineTotalPaisa,
        });
      }

      // Coupon validation inside transaction
      let couponId: string | null = null;
      let couponCodeSnapshot: string | null = null;
      let discountPaisa = 0;

      if (body.couponCode) {
        const code = body.couponCode.toUpperCase();
        const coupon = await tx.coupon.findUnique({ where: { code } });
        const now = new Date();
        if (
          coupon &&
          coupon.isActive &&
          coupon.startsAt <= now &&
          (!coupon.expiresAt || coupon.expiresAt >= now) &&
          subtotalPaisa >= coupon.minOrderAmountPaisa &&
          (coupon.usageLimitTotal === null || coupon.usedCount < coupon.usageLimitTotal)
        ) {
          const userUses = await tx.couponUsage.count({
            where: { couponId: coupon.id, userId: user.id },
          });
          if (coupon.usageLimitPerUser === null || userUses < coupon.usageLimitPerUser) {
            let calc =
              coupon.discountType === "PERCENTAGE"
                ? Math.round((subtotalPaisa * coupon.discountValue) / 100)
                : coupon.discountValue;
            if (coupon.maxDiscountPaisa !== null) {
              calc = Math.min(calc, coupon.maxDiscountPaisa);
            }
            discountPaisa = Math.min(calc, subtotalPaisa);
            couponId = coupon.id;
            couponCodeSnapshot = coupon.code;
          }
        }
      }

      const shippingFeePaisa = await tx.storeSetting
        .findUnique({ where: { key: "shipping_fees_paisa" } })
        .then((setting) => {
          const cfg = (setting?.value ?? {}) as {
            insideDhaka?: number;
            outsideDhaka?: number;
            freeShippingMinPaisa?: number;
          };
          const insideDhaka = typeof cfg.insideDhaka === "number" ? cfg.insideDhaka : 8000;
          const outsideDhaka = typeof cfg.outsideDhaka === "number" ? cfg.outsideDhaka : 15000;
          const freeMin =
            typeof cfg.freeShippingMinPaisa === "number" ? cfg.freeShippingMinPaisa : 500000;
          const taxable = subtotalPaisa - discountPaisa;
          if (taxable >= freeMin) return 0;
          return body.shippingDistrict.trim().toLowerCase() === "dhaka"
            ? insideDhaka
            : outsideDhaka;
        });
      const totalPaisa = Math.max(0, subtotalPaisa - discountPaisa + shippingFeePaisa);
      const orderNumber = generateOrderNumber();

      const order = await tx.order.create({
        data: {
          orderNumber,
          userId: user.id,
          orderStatus: "PENDING",
          paymentStatus: "PENDING",
          paymentMethod: body.paymentMethod,
          subtotalPaisa,
          discountPaisa,
          shippingFeePaisa,
          totalPaisa,
          couponId,
          couponCodeSnapshot,
          shippingName: body.shippingName,
          shippingPhone: body.shippingPhone,
          shippingDivision: body.shippingDivision,
          shippingDistrict: body.shippingDistrict,
          shippingArea: body.shippingArea ?? null,
          shippingStreet: body.shippingStreet,
          shippingPostalCode: body.shippingPostalCode ?? null,
          customerNote: body.customerNote ?? null,
          items: {
            create: itemSnapshots,
          },
        },
        include: { items: true },
      });

      if (couponId) {
        await tx.coupon.update({
          where: { id: couponId },
          data: { usedCount: { increment: 1 } },
        });
        await tx.couponUsage.create({
          data: {
            couponId,
            userId: user.id,
            orderId: order.id,
            discountPaisa,
          },
        });
      }

      const paymentInit = await initiatePayment(
        {
          orderId: order.id,
          orderNumber: order.orderNumber,
          amountPaisa: order.totalPaisa,
          customerName: body.shippingName,
          customerEmail: user.email,
          customerPhone: body.shippingPhone,
        },
        body.paymentMethod,
      );

      const payment = await tx.payment.create({
        data: {
          orderId: order.id,
          method: body.paymentMethod,
          status: paymentInit.status,
          amountPaisa: order.totalPaisa,
          isSandbox: paymentInit.isSandbox,
          gatewayPaymentId: paymentInit.gatewayPaymentId ?? null,
          gatewayResponse: { note: paymentInit.message },
        },
      });

        // Clear user cart
        await tx.cartItem.deleteMany({ where: { cartId: cart.id } });

        return { order, payment, paymentMessage: paymentInit.message };
      },
      { maxWait: 10000, timeout: 25000 },
    );

    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

ordersRouter.get("/mine", requireAuth, async (req, res, next) => {
  try {
    const orders = await prisma.order.findMany({
      where: { userId: req.currentUser!.id },
      orderBy: { createdAt: "desc" },
      include: {
        items: true,
        payments: { orderBy: { createdAt: "desc" }, take: 1 },
      },
    });
    res.status(200).json({ success: true, data: orders });
  } catch (err) {
    next(err);
  }
});

ordersRouter.get("/track/:orderNumber", requireAuth, async (req, res, next) => {
  try {
    const order = await prisma.order.findFirst({
      where: { orderNumber: String(req.params.orderNumber), userId: req.currentUser!.id },
      include: {
        items: true,
        payments: { orderBy: { createdAt: "desc" }, take: 1 },
      },
    });
    if (!order) {
      throw new AppError(404, "ORDER_NOT_FOUND", "Order not found.");
    }
    res.status(200).json({ success: true, data: order });
  } catch (err) {
    next(err);
  }
});
