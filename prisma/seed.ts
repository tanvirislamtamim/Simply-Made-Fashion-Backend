import { PrismaClient, BannerPlacement, DiscountType } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  console.log("Seeding Simply Made Fashion database...");

  // 1. Categories
  const categoriesData = [
    {
      name: "Essential Shirts",
      slug: "essential-shirts",
      description: "Tailored everyday shirts in breathable cotton and linen blends.",
      sortOrder: 1,
    },
    {
      name: "Minimal Tees",
      slug: "minimal-tees",
      description: "Heavyweight combed cotton tees with clean, structured silhouettes.",
      sortOrder: 2,
    },
    {
      name: "Trousers & Bottoms",
      slug: "trousers-bottoms",
      description: "Relaxed pleated trousers and refined everyday bottoms.",
      sortOrder: 3,
    },
    {
      name: "Outerwear",
      slug: "outerwear",
      description: "Transitional overshirts and lightweight layers.",
      sortOrder: 4,
    },
  ];

  const categories = new Map<string, string>();
  for (const cat of categoriesData) {
    const record = await prisma.category.upsert({
      where: { slug: cat.slug },
      update: { name: cat.name, description: cat.description, sortOrder: cat.sortOrder },
      create: cat,
    });
    categories.set(cat.slug, record.id);
  }

  // 2. Sample Products with size/color variants (prices in integer paisa)
  const productsData = [
    {
      name: "Relaxed Linen Overshirt",
      slug: "relaxed-linen-overshirt",
      shortDescription: "Lightweight breathable linen blend overshirt for effortless layering.",
      description:
        "Crafted from a soft cotton-linen blend suited for Bangladesh's warm climate. Features a clean concealed placket, tonal buttons, and a relaxed boxy drape.",
      categorySlug: "essential-shirts",
      basePricePaisa: 285000, // ৳2,850
      discountPricePaisa: 245000, // ৳2,450
      fabric: "55% Linen, 45% Organic Cotton",
      careInstructions: "Gentle cold wash. Dry in shade. Warm iron inside out.",
      isFeatured: true,
      isNewArrival: true,
      variants: [
        { sku: "SMF-OVS-SND-M", size: "M", color: "Sand Beige", colorHex: "#D5C8B5", stockQuantity: 15 },
        { sku: "SMF-OVS-SND-L", size: "L", color: "Sand Beige", colorHex: "#D5C8B5", stockQuantity: 12 },
        { sku: "SMF-OVS-BLK-M", size: "M", color: "Obsidian Black", colorHex: "#111111", stockQuantity: 10 },
        { sku: "SMF-OVS-BLK-L", size: "L", color: "Obsidian Black", colorHex: "#111111", stockQuantity: 8 },
      ],
    },
    {
      name: "Heavyweight Boxy Tee",
      slug: "heavyweight-boxy-tee",
      shortDescription: "240 GSM combed cotton t-shirt with structured collar.",
      description:
        "An elevated wardrobe staple knitted from 240 GSM ring-spun cotton. Designed with a slightly dropped shoulder and crisp ribbed neckline that holds its shape.",
      categorySlug: "minimal-tees",
      basePricePaisa: 125000, // ৳1,250
      discountPricePaisa: null,
      fabric: "100% Combed Cotton (240 GSM)",
      careInstructions: "Machine wash cold with similar colors. Do not bleach.",
      isFeatured: true,
      isNewArrival: true,
      variants: [
        { sku: "SMF-TEE-IVR-S", size: "S", color: "Ivory", colorHex: "#FAF8F5", stockQuantity: 20 },
        { sku: "SMF-TEE-IVR-M", size: "M", color: "Ivory", colorHex: "#FAF8F5", stockQuantity: 25 },
        { sku: "SMF-TEE-BLK-M", size: "M", color: "Jet Black", colorHex: "#111111", stockQuantity: 22 },
        { sku: "SMF-TEE-BLK-L", size: "L", color: "Jet Black", colorHex: "#111111", stockQuantity: 18 },
      ],
    },
    {
      name: "Pleated Straight Trouser",
      slug: "pleated-straight-trouser",
      shortDescription: "Clean single-pleat trouser with fluid everyday drape.",
      description:
        "Tailored with a mid-to-high rise and subtle front pleat for comfort and refinement. Pairs effortlessly with relaxed shirts or minimal knitwear.",
      categorySlug: "trousers-bottoms",
      basePricePaisa: 320000, // ৳3,200
      discountPricePaisa: 289000, // ৳2,890
      fabric: "Cotton Twill Blend",
      careInstructions: "Cold gentle wash or dry clean recommended.",
      isFeatured: true,
      isNewArrival: false,
      variants: [
        { sku: "SMF-TRS-CHR-30", size: "30", color: "Charcoal", colorHex: "#2E2E2E", stockQuantity: 10 },
        { sku: "SMF-TRS-CHR-32", size: "32", color: "Charcoal", colorHex: "#2E2E2E", stockQuantity: 14 },
        { sku: "SMF-TRS-BEG-32", size: "32", color: "Warm Beige", colorHex: "#C9BDA9", stockQuantity: 9 },
        { sku: "SMF-TRS-BEG-34", size: "34", color: "Warm Beige", colorHex: "#C9BDA9", stockQuantity: 7 },
      ],
    },
  ];

  for (const prod of productsData) {
    const categoryId = categories.get(prod.categorySlug);
    if (!categoryId) continue;

    const product = await prisma.product.upsert({
      where: { slug: prod.slug },
      update: {
        name: prod.name,
        shortDescription: prod.shortDescription,
        description: prod.description,
        categoryId,
        basePricePaisa: prod.basePricePaisa,
        discountPricePaisa: prod.discountPricePaisa,
        fabric: prod.fabric,
        careInstructions: prod.careInstructions,
        isFeatured: prod.isFeatured,
        isNewArrival: prod.isNewArrival,
      },
      create: {
        name: prod.name,
        slug: prod.slug,
        shortDescription: prod.shortDescription,
        description: prod.description,
        categoryId,
        basePricePaisa: prod.basePricePaisa,
        discountPricePaisa: prod.discountPricePaisa,
        fabric: prod.fabric,
        careInstructions: prod.careInstructions,
        isFeatured: prod.isFeatured,
        isNewArrival: prod.isNewArrival,
      },
    });

    for (const v of prod.variants) {
      await prisma.productVariant.upsert({
        where: { sku: v.sku },
        update: {
          size: v.size,
          color: v.color,
          colorHex: v.colorHex,
          stockQuantity: v.stockQuantity,
        },
        create: {
          productId: product.id,
          sku: v.sku,
          size: v.size,
          color: v.color,
          colorHex: v.colorHex,
          stockQuantity: v.stockQuantity,
        },
      });
    }
  }

  // 3. Default Store Settings
  const settings = [
    {
      key: "store_name",
      value: "Simply Made Fashion",
      description: "Public brand display name",
    },
    {
      key: "currency",
      value: { code: "BDT", symbol: "৳" },
      description: "Store currency configuration",
    },
    {
      key: "shipping_fees_paisa",
      value: { insideDhaka: 8000, outsideDhaka: 15000, freeShippingMinPaisa: 500000 },
      description: "Standard Bangladesh delivery fees in integer paisa",
    },
    {
      key: "payment_methods",
      value: { cod: true, bkash: false, sslcommerz: false, mode: "sandbox" },
      description: "Enabled payment gateways (sandbox only until merchant credentials exist)",
    },
  ];

  for (const s of settings) {
    await prisma.storeSetting.upsert({
      where: { key: s.key },
      update: { value: s.value, description: s.description },
      create: s,
    });
  }

  // 4. Sample Welcome Coupon
  await prisma.coupon.upsert({
    where: { code: "WELCOME10" },
    update: {},
    create: {
      code: "WELCOME10",
      description: "10% off your first order (up to ৳500).",
      discountType: DiscountType.PERCENTAGE,
      discountValue: 10,
      minOrderAmountPaisa: 150000, // ৳1,500
      maxDiscountPaisa: 50000, // ৳500
      usageLimitPerUser: 1,
      isActive: true,
    },
  });

  // 5. Initial Hero Banner (only create if none exists)
  const existingBanners = await prisma.banner.count();
  if (existingBanners === 0) {
    await prisma.banner.create({
      data: {
        title: "Effortless silhouettes, made simply.",
        subtitle: "Contemporary minimalist essentials designed for everyday elegance in Bangladesh.",
        imageUrl: "/logo.jpg",
        ctaLabel: "Shop Collection",
        ctaHref: "/shop",
        placement: BannerPlacement.HOME_HERO,
        sortOrder: 1,
        isActive: true,
      },
    });
  }

  console.log("Seed completed successfully.");
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
