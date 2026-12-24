import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";

export const cartRouter = Router();

cartRouter.use(requireAuth);

const addItemSchema = z.object({
  variantId: z.string().min(1),
  quantity: z.number().int().min(1).max(20),
});

const updateItemSchema = z.object({
  quantity: z.number().int().min(1).max(20),
});

async function getOrCreateCart(userId: string) {
  let cart = await prisma.cart.findUnique({ where: { userId } });
  if (!cart) {
    cart = await prisma.cart.create({ data: { userId } });
  }
  return cart;
}

async function loadCartWithItems(userId: string) {
  const cart = await getOrCreateCart(userId);
  const fullCart = await prisma.cart.findUnique({
    where: { id: cart.id },
    include: {
      items: {
        orderBy: { createdAt: "asc" },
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

  const subtotalPaisa = (fullCart?.items ?? []).reduce((sum, item) => {
    const unit =
      item.variant.pricePaisa ??
      item.variant.product.discountPricePaisa ??
      item.variant.product.basePricePaisa;
    return sum + unit * item.quantity;
  }, 0);

  return {
    id: cart.id,
    items: fullCart?.items ?? [],
    subtotalPaisa,
  };
}

cartRouter.get("/", async (req, res, next) => {
  try {
    const data = await loadCartWithItems(req.currentUser!.id);
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

cartRouter.post("/items", async (req, res, next) => {
  try {
    const body = addItemSchema.parse(req.body);
    const variant = await prisma.productVariant.findUnique({
      where: { id: body.variantId },
      include: { product: { select: { isActive: true } } },
    });

    if (!variant || !variant.isActive || !variant.product.isActive) {
      throw new AppError(404, "VARIANT_NOT_FOUND", "Selected product variant is unavailable.");
    }

    if (variant.stockQuantity < body.quantity) {
      throw new AppError(400, "INSUFFICIENT_STOCK", `Only ${variant.stockQuantity} left in stock.`);
    }

    const cart = await getOrCreateCart(req.currentUser!.id);
    const existing = await prisma.cartItem.findUnique({
      where: { cartId_variantId: { cartId: cart.id, variantId: body.variantId } },
    });

    const newQty = (existing?.quantity ?? 0) + body.quantity;
    if (newQty > variant.stockQuantity) {
      throw new AppError(400, "INSUFFICIENT_STOCK", `Only ${variant.stockQuantity} left in stock.`);
    }

    await prisma.cartItem.upsert({
      where: { cartId_variantId: { cartId: cart.id, variantId: body.variantId } },
      update: { quantity: newQty },
      create: { cartId: cart.id, variantId: body.variantId, quantity: body.quantity },
    });

    const data = await loadCartWithItems(req.currentUser!.id);
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

cartRouter.patch("/items/:itemId", async (req, res, next) => {
  try {
    const body = updateItemSchema.parse(req.body);
    const cart = await getOrCreateCart(req.currentUser!.id);

    const item = await prisma.cartItem.findFirst({
      where: { id: req.params.itemId, cartId: cart.id },
      include: { variant: true },
    });

    if (!item) {
      throw new AppError(404, "CART_ITEM_NOT_FOUND", "Cart item not found.");
    }

    if (body.quantity > item.variant.stockQuantity) {
      throw new AppError(
        400,
        "INSUFFICIENT_STOCK",
        `Only ${item.variant.stockQuantity} left in stock.`,
      );
    }

    await prisma.cartItem.update({
      where: { id: item.id },
      data: { quantity: body.quantity },
    });

    const data = await loadCartWithItems(req.currentUser!.id);
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

cartRouter.delete("/items/:itemId", async (req, res, next) => {
  try {
    const cart = await getOrCreateCart(req.currentUser!.id);
    await prisma.cartItem.deleteMany({
      where: { id: req.params.itemId, cartId: cart.id },
    });
    const data = await loadCartWithItems(req.currentUser!.id);
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

cartRouter.delete("/", async (req, res, next) => {
  try {
    const cart = await getOrCreateCart(req.currentUser!.id);
    await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
    res.status(200).json({ success: true, data: { id: cart.id, items: [], subtotalPaisa: 0 } });
  } catch (err) {
    next(err);
  }
});
