import admin from "firebase-admin";
import { env, isFirebaseAdminConfigured } from "./env";

let firebaseApp: admin.app.App | null = null;

export function getFirebaseAdminApp(): admin.app.App | null {
  if (firebaseApp) return firebaseApp;

  if (!isFirebaseAdminConfigured) {
    return null;
  }

  if (admin.apps.length > 0 && admin.apps[0]) {
    firebaseApp = admin.apps[0];
    return firebaseApp;
  }

  const privateKey = env.FIREBASE_PRIVATE_KEY!.replace(/\\n/g, "\n");

  firebaseApp = admin.initializeApp({
    credential: admin.credential.cert({
      projectId: env.FIREBASE_PROJECT_ID,
      clientEmail: env.FIREBASE_CLIENT_EMAIL,
      privateKey,
    }),
  });

  return firebaseApp;
}
