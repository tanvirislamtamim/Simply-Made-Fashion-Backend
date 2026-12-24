import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { AppError } from "../middleware/errorHandler";

export const catalogRouter = Router();

const productQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  category: z.string().trim().max(100).optional(),
  featured: z.enum(["true", "false"]).optional(),
  newArrival: z.enum(["true", "false"]).optional(),
  size: z.string().trim().max(20).optional(),
  color: z.string().trim().max(40).optional(),
  minPricePaisa: z.coerce.number().int().nonnegative().optional(),
  maxPricePaisa: z.coerce.number().int().nonnegative().optional(),
  sort: z.enum(["newest", "price_asc", "price_desc", "featured"]).default("newest"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(48).default(12),
});

catalogRouter.get("/categories", async (_req, res, next) => {
  try {
    const categories = await prisma.category.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: {
        _count: { select: { products: { where: { isActive: true } } } },
      },
    });
    res.status(200).json({ success: true, data: categories });
  } catch (err) {
    next(err);
  }
});

catalogRouter.get("/banners", async (req, res, next) => {
  try {
    const placement = typeof req.query.placement === "string" ? req.query.placement : undefined;
    const validPlacements = ["HOME_HERO", "HOME_PROMO", "SHOP_TOP"] as const;
    const parsedPlacement = validPlacements.includes(placement as (typeof validPlacements)[number])
      ? (placement as (typeof validPlacements)[number])
      : undefined;

    const banners = await prisma.banner.findMany({
      where: {
        isActive: true,
        ...(parsedPlacement ? { placement: parsedPlacement } : {}),
      },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
    });

    res.status(200).json({ success: true, data: banners });
  } catch (err) {
    next(err);
  }
});

catalogRouter.get("/store/settings", async (_req, res, next) => {
  try {
    const publicKeys = ["store_name", "currency", "shipping_fees_paisa", "payment_methods"];
    const settings = await prisma.storeSetting.findMany({
      where: { key: { in: publicKeys } },
    });
    const map = Object.fromEntries(settings.map((s) => [s.key, s.value]));
    res.status(200).json({ success: true, data: map });
  } catch (err) {
    next(err);
  }
});

catalogRouter.get("/products", async (req, res, next) => {
  try {
    const q = productQuerySchema.parse(req.query);
    const where: Record<string, unknown> = { isActive: true };

    if (q.search) {
      where.OR = [
        { name: { contains: q.search, mode: "insensitive" } },
        { description: { contains: q.search, mode: "insensitive" } },
        { shortDescription: { contains: q.search, mode: "insensitive" } },
      ];
    }

    if (q.category) {
      where.category = { slug: q.category, isActive: true };
    }

    if (q.featured === "true") where.isFeatured = true;
    if (q.newArrival === "true") where.isNewArrival = true;

    if (q.minPricePaisa !== undefined || q.maxPricePaisa !== undefined) {
      where.basePricePaisa = {
        ...(q.minPricePaisa !== undefined ? { gte: q.minPricePaisa } : {}),
        ...(q.maxPricePaisa !== undefined ? { lte: q.maxPricePaisa } : {}),
      };
    }

    if (q.size || q.color) {
      where.variants = {
        some: {
          isActive: true,
          ...(q.size ? { size: { equals: q.size, mode: "insensitive" } } : {}),
          ...(q.color ? { color: { equals: q.color, mode: "insensitive" } } : {}),
        },
      };
    }

    const orderBy =
      q.sort === "price_asc"
        ? [{ basePricePaisa: "asc" as const }]
        : q.sort === "price_desc"
          ? [{ basePricePaisa: "desc" as const }]
          : q.sort === "featured"
            ? [{ isFeatured: "desc" as const }, { createdAt: "desc" as const }]
            : [{ createdAt: "desc" as const }];

    const skip = (q.page - 1) * q.limit;

    const [items, total] = await Promise.all([
      prisma.product.findMany({
        where,
        orderBy,
        skip,
        take: q.limit,
        include: {
          category: { select: { id: true, name: true, slug: true } },
          images: { orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }], take: 2 },
          variants: {
            where: { isActive: true },
            select: {
              id: true,
              sku: true,
              size: true,
              color: true,
              colorHex: true,
              stockQuantity: true,
              pricePaisa: true,
            },
          },
        },
      }),
      prisma.product.count({ where }),
    ]);

    res.status(200).json({
      success: true,
      data: {
        items,
        pagination: {
          page: q.page,
          limit: q.limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / q.limit)),
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

catalogRouter.get("/products/:slug", async (req, res, next) => {
  try {
    const slug = req.params.slug;
    const product = await prisma.product.findFirst({
      where: { slug, isActive: true },
      include: {
        category: { select: { id: true, name: true, slug: true } },
        images: { orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }] },
        variants: {
          where: { isActive: true },
          orderBy: [{ color: "asc" }, { size: "asc" }],
        },
        reviews: {
          where: { status: "APPROVED" },
          orderBy: { createdAt: "desc" },
          take: 20,
          include: {
            user: { select: { id: true, fullName: true } },
          },
        },
      },
    });

    if (!product) {
      throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found.");
    }

    res.status(200).json({ success: true, data: product });
  } catch (err) {
    next(err);
  }
});
