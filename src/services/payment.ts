import type { PaymentMethod } from "@prisma/client";
import { env } from "../config/env";

export interface PaymentInitInput {
  orderId: string;
  orderNumber: string;
  amountPaisa: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
}

export interface PaymentInitResult {
  method: PaymentMethod;
  status: "PENDING";
  isSandbox: boolean;
  gatewayPaymentId?: string;
  redirectUrl?: string;
  message: string;
}

/**
 * Payment adapter architecture for Bangladesh:
 * - COD: ready for immediate use.
 * - bKash / SSLCommerz: sandbox-only stubs until real merchant credentials are configured.
 *   Never pretends to be a live gateway.
 */
export async function initiatePayment(input: PaymentInitInput, method: PaymentMethod): Promise<PaymentInitResult> {
  const isSandbox = env.PAYMENT_MODE !== "live";

  if (method === "COD") {
    return {
      method: "COD",
      status: "PENDING",
      isSandbox: false,
      message: "Order placed with Cash on Delivery. Pay when your parcel arrives.",
    };
  }

  if (method === "BKASH") {
    return {
      method: "BKASH",
      status: "PENDING",
      isSandbox: true,
      gatewayPaymentId: `SANDBOX-BKASH-${input.orderNumber}`,
      message: isSandbox
        ? "bKash is running in sandbox mode (no merchant credentials configured). Order recorded with PENDING payment status."
        : "bKash live credentials are not configured on this server.",
    };
  }

  return {
    method: "SSLCOMMERZ",
    status: "PENDING",
    isSandbox: true,
    gatewayPaymentId: `SANDBOX-SSL-${input.orderNumber}`,
    message: isSandbox
      ? "SSLCommerz is running in sandbox mode (no merchant credentials configured). Order recorded with PENDING payment status."
      : "SSLCommerz live credentials are not configured on this server.",
  };
}
