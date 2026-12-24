import { createApp } from "./app";
import { env, isDatabaseConfigured, isFirebaseAdminConfigured } from "./config/env";
import { getFirebaseAdminApp } from "./config/firebase";
import { prisma } from "./lib/prisma";

const app = createApp();

if (isFirebaseAdminConfigured) {
  getFirebaseAdminApp();
  console.log("[Firebase Admin] Initialized.");
} else {
  console.warn(
    "[Firebase Admin] Not configured yet. Add FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY to apps/api/.env.",
  );
}

const server = app.listen(env.PORT, () => {
  console.log(`[API] Simply Made Fashion API running at http://localhost:${env.PORT}`);
  console.log(
    `[API] Mode: ${env.NODE_ENV} | Database URL ready: ${isDatabaseConfigured} | Payment: ${env.PAYMENT_MODE}`,
  );
});

async function shutdown(signal: string) {
  console.log(`[API] Received ${signal}. Shutting down gracefully...`);
  server.close(async () => {
    await prisma.$disconnect().catch(() => undefined);
    process.exit(0);
  });
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
