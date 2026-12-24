import { Router } from "express";
import { env, isDatabaseConfigured, isFirebaseAdminConfigured } from "../config/env";

export const healthRouter = Router();

healthRouter.get("/", (_req, res) => {
  res.status(200).json({
    success: true,
    data: {
      service: "simply-made-fashion-api",
      status: "ok",
      environment: env.NODE_ENV,
      paymentMode: env.PAYMENT_MODE,
      services: {
        databaseConfigured: isDatabaseConfigured,
        firebaseAdminConfigured: isFirebaseAdminConfigured,
      },
      timestamp: new Date().toISOString(),
    },
  });
});
