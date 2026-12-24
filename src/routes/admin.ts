import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireRole } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { uploadImageToImgbb } from "../services/imgbb";

const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter(_req, file, cb) {
    if (!ALLOWED_IMAGE_TYPES.has(file.mimetype)) {
      cb(new AppError(400, "INVALID_FILE_TYPE", "Only JPEG, PNG, WEBP, and AVIF images are allowed."));
      return;
    }
    cb(null, true);
  },
});

export const adminRouter = Router();

// All admin routes require verified Firebase token + PostgreSQL STAFF/ADMIN/SUPER_ADMIN role
adminRouter.use(requireAuth, requireRole(["STAFF", "ADMIN", "SUPER_ADMIN"]));

adminRouter.post(
  "/upload",
  requireRole(["ADMIN", "SUPER_ADMIN"]),
  upload.single("image"),
  async (req, res, next) => {
    try {
      if (!req.file) {
        throw new AppError(400, "FILE_REQUIRED", "Please select an image file to upload.");
      }
      const result = await uploadImageToImgbb(req.file.buffer, req.file.originalname);
      res.status(201).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  },
);

adminRouter.get("/analytics", async (_req, res, next) => {
  try {
    const [
      totalOrders,
      pendingOrders,
      totalCustomers,
      totalProducts,
      lowStockVariants,
      paidRevenueAgg,
      recentOrders,
    ] = await Promise.all([
      prisma.order.count(),
      prisma.order.count({ where: { orderStatus: "PENDING" } }),
      prisma.user.count({ where: { role: "CUSTOMER" } }),
      prisma.product.count({ where: { isActive: true } }),
      prisma.productVariant.count({ where: { isActive: true, stockQuantity: { lte: 5 } } }),
      prisma.order.aggregate({
        where: { paymentStatus: "PAID" },
        _sum: { totalPaisa: true },
      }),
      prisma.order.findMany({
        take: 10,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          orderNumber: true,
          shippingName: true,
          orderStatus: true,
          paymentStatus: true,
          paymentMethod: true,
          totalPaisa: true,
          createdAt: true,
        },
      }),
    ]);

    res.status(200).json({
      success: true,
      data: {
        totalOrders,
        pendingOrders,
        totalCustomers,
        totalProducts,
        lowStockVariants,
        paidRevenuePaisa: paidRevenueAgg._sum.totalPaisa ?? 0,
        recentOrders,
      },
    });
  } catch (err) {
    next(err);
  }
});

// ---- Categories ----
const categorySchema = z.object({
  name: z.string().trim().min(2).max(100),
  slug: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).optional(),
  imageUrl: z.string().trim().max(500).optional(),
  parentId: z.string().nullable().optional(),
  sortOrder: z.number().int().min(0).default(0),
  isActive: z.boolean().default(true),
});

adminRouter.get("/categories", async (_req, res, next) => {
  try {
    const categories = await prisma.category.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: { _count: { select: { products: true } } },
    });
    res.status(200).json({ success: true, data: categories });
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/categories", requireRole(["ADMIN", "SUPER_ADMIN"]), async (req, res, next) => {
  try {
    const body = categorySchema.parse(req.body);
    const created = await prisma.category.create({ data: body });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

adminRouter.delete("/categories/:id", requireRole(["ADMIN", "SUPER_ADMIN"]), async (req, res, next) => {
  try {
    await prisma.category.delete({ where: { id: String(req.params.id) } });
    res.status(200).json({ success: true, data: { deleted: true } });
  } catch (err) {
    next(err);
  }
});

// ---- Products & Variants ----
const createProductSchema = z.object({
  name: z.string().trim().min(2).max(160),
  slug: z.string().trim().min(2).max(160),
  description: z.string().trim().min(5),
  shortDescription: z.string().trim().max(300).optional(),
  categoryId: z.string().min(1),
  basePricePaisa: z.number().int().positive(),
  discountPricePaisa: z.number().int().positive().nullable().optional(),
  fabric: z.string().trim().max(120).optional(),
  careInstructions: z.string().trim().max(300).optional(),
  isFeatured: z.boolean().default(false),
  isNewArrival: z.boolean().default(false),
  isActive: z.boolean().default(true),
  imageUrl: z.string().trim().max(500).optional(),
  variants: z
    .array(
      z.object({
        sku: z.string().trim().min(2).max(80),
        size: z.string().trim().min(1).max(20),
        color: z.string().trim().min(1).max(40),
        colorHex: z.string().trim().max(20).optional(),
        stockQuantity: z.number().int().min(0),
        pricePaisa: z.number().int().positive().nullable().optional(),
      }),
    )
    .min(1),
});

adminRouter.get("/products", async (_req, res, next) => {
  try {
    const products = await prisma.product.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        category: { select: { id: true, name: true } },
        images: { take: 1, orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }] },
        variants: { orderBy: { sku: "asc" } },
      },
    });
    res.status(200).json({ success: true, data: products });
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/products", requireRole(["ADMIN", "SUPER_ADMIN"]), async (req, res, next) => {
  try {
    const body = createProductSchema.parse(req.body);
    const created = await prisma.product.create({
      data: {
        name: body.name,
        slug: body.slug,
        description: body.description,
        shortDescription: body.shortDescription ?? null,
        categoryId: body.categoryId,
        basePricePaisa: body.basePricePaisa,
        discountPricePaisa: body.discountPricePaisa ?? null,
        fabric: body.fabric ?? null,
        careInstructions: body.careInstructions ?? null,
        isFeatured: body.isFeatured,
        isNewArrival: body.isNewArrival,
        isActive: body.isActive,
        ...(body.imageUrl
          ? { images: { create: [{ url: body.imageUrl, isPrimary: true, sortOrder: 0 }] } }
          : {}),
        variants: {
          create: body.variants.map((v) => ({
            sku: v.sku,
            size: v.size,
            color: v.color,
            colorHex: v.colorHex ?? null,
            stockQuantity: v.stockQuantity,
            pricePaisa: v.pricePaisa ?? null,
          })),
        },
      },
      include: { variants: true, images: true },
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch("/variants/:id/stock", async (req, res, next) => {
  try {
    const { stockQuantity } = z.object({ stockQuantity: z.number().int().min(0) }).parse(req.body);
    const updated = await prisma.productVariant.update({
      where: { id: req.params.id },
      data: { stockQuantity },
    });
    res.status(200).json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

adminRouter.delete("/products/:id", requireRole(["ADMIN", "SUPER_ADMIN"]), async (req, res, next) => {
  try {
    await prisma.product.delete({ where: { id: String(req.params.id) } });
    res.status(200).json({ success: true, data: { deleted: true } });
  } catch (err) {
    next(err);
  }
});

// ---- Orders & Payments ----
const updateOrderSchema = z.object({
  orderStatus: z
    .enum(["PENDING", "CONFIRMED", "PROCESSING", "SHIPPED", "DELIVERED", "CANCELLED", "RETURNED"])
    .optional(),
  paymentStatus: z
    .enum(["PENDING", "AUTHORIZED", "PAID", "FAILED", "REFUNDED", "CANCELLED"])
    .optional(),
  trackingNumber: z.string().trim().max(100).optional(),
  adminNote: z.string().trim().max(500).optional(),
});

adminRouter.get("/orders", async (_req, res, next) => {
  try {
    const orders = await prisma.order.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        user: { select: { id: true, email: true, fullName: true } },
        items: true,
        payments: { orderBy: { createdAt: "desc" }, take: 1 },
      },
    });
    res.status(200).json({ success: true, data: orders });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch("/orders/:id", async (req, res, next) => {
  try {
    const body = updateOrderSchema.parse(req.body);
    const updated = await prisma.order.update({
      where: { id: req.params.id },
      data: body,
    });
    res.status(200).json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

adminRouter.get("/payments", async (_req, res, next) => {
  try {
    const payments = await prisma.payment.findMany({
      orderBy: { createdAt: "desc" },
      include: { order: { select: { orderNumber: true, shippingName: true } } },
    });
    res.status(200).json({ success: true, data: payments });
  } catch (err) {
    next(err);
  }
});

// ---- Customers & Staff Roles ----
adminRouter.get("/users", requireRole(["ADMIN", "SUPER_ADMIN"]), async (_req, res, next) => {
  try {
    const users = await prisma.user.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        role: true,
        isActive: true,
        emailVerified: true,
        createdAt: true,
        _count: { select: { orders: true } },
      },
    });
    res.status(200).json({ success: true, data: users });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch("/users/:id/role", requireRole(["ADMIN", "SUPER_ADMIN"]), async (req, res, next) => {
  try {
    const { role } = z
      .object({ role: z.enum(["CUSTOMER", "STAFF", "ADMIN", "SUPER_ADMIN"]) })
      .parse(req.body);

    const target = await prisma.user.findUnique({ where: { id: String(req.params.id) } });
    if (!target) {
      throw new AppError(404, "USER_NOT_FOUND", "User not found.");
    }

    if (req.currentUser!.role !== "SUPER_ADMIN") {
      if (role === "SUPER_ADMIN" || target.role === "SUPER_ADMIN") {
        throw new AppError(403, "FORBIDDEN", "Only SUPER_ADMIN can manage SUPER_ADMIN roles.");
      }
    }

    const updated = await prisma.user.update({
      where: { id: target.id },
      data: { role },
      select: { id: true, email: true, fullName: true, role: true },
    });
    res.status(200).json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

// ---- Coupons ----
const couponSchema = z.object({
  code: z.string().trim().min(2).max(40),
  description: z.string().trim().max(300).optional(),
  discountType: z.enum(["PERCENTAGE", "FIXED_PAISA"]),
  discountValue: z.number().int().positive(),
  minOrderAmountPaisa: z.number().int().min(0).default(0),
  maxDiscountPaisa: z.number().int().positive().nullable().optional(),
  isActive: z.boolean().default(true),
});

adminRouter.get("/coupons", async (_req, res, next) => {
  try {
    const coupons = await prisma.coupon.findMany({ orderBy: { createdAt: "desc" } });
    res.status(200).json({ success: true, data: coupons });
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/coupons", requireRole(["ADMIN", "SUPER_ADMIN"]), async (req, res, next) => {
  try {
    const body = couponSchema.parse(req.body);
    const created = await prisma.coupon.create({
      data: { ...body, code: body.code.toUpperCase() },
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

// ---- Banners ----
const bannerSchema = z.object({
  title: z.string().trim().min(2).max(160),
  subtitle: z.string().trim().max(300).optional(),
  imageUrl: z.string().trim().min(1).max(500),
  ctaLabel: z.string().trim().max(60).optional(),
  ctaHref: z.string().trim().max(200).optional(),
  placement: z.enum(["HOME_HERO", "HOME_PROMO", "SHOP_TOP"]).default("HOME_HERO"),
  sortOrder: z.number().int().min(0).default(0),
  isActive: z.boolean().default(true),
});

adminRouter.get("/banners", async (_req, res, next) => {
  try {
    const banners = await prisma.banner.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }] });
    res.status(200).json({ success: true, data: banners });
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/banners", requireRole(["ADMIN", "SUPER_ADMIN"]), async (req, res, next) => {
  try {
    const body = bannerSchema.parse(req.body);
    const created = await prisma.banner.create({ data: body });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

// ---- Reviews Moderation ----
adminRouter.get("/reviews", async (_req, res, next) => {
  try {
    const reviews = await prisma.review.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        user: { select: { fullName: true, email: true } },
        product: { select: { name: true, slug: true } },
      },
    });
    res.status(200).json({ success: true, data: reviews });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch("/reviews/:id", async (req, res, next) => {
  try {
    const { status } = z.object({ status: z.enum(["PENDING", "APPROVED", "REJECTED"]) }).parse(req.body);
    const updated = await prisma.review.update({
      where: { id: req.params.id },
      data: { status },
    });
    res.status(200).json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

// ---- Store Settings ----
adminRouter.get("/settings", requireRole(["ADMIN", "SUPER_ADMIN"]), async (_req, res, next) => {
  try {
    const settings = await prisma.storeSetting.findMany({ orderBy: { key: "asc" } });
    res.status(200).json({ success: true, data: settings });
  } catch (err) {
    next(err);
  }
});

adminRouter.put("/settings/:key", requireRole(["ADMIN", "SUPER_ADMIN"]), async (req, res, next) => {
  try {
    const body = z
      .object({
        value: z.any(),
        description: z.string().trim().max(300).optional(),
      })
      .parse(req.body);
    const key = String(req.params.key);
    const updated = await prisma.storeSetting.upsert({
      where: { key },
      update: { value: body.value, ...(body.description ? { description: body.description } : {}) },
      create: { key, value: body.value, description: body.description ?? null },
    });
    res.status(200).json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});
