import type { PaymentMethod } from "@prisma/client";

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export type ChargeInput = {
  reference: string;
  amount: string;
  currency: string;
  method: PaymentMethod;
  /** International format without "+", for example 252615000000. */
  payerPhone: string;
  description: string;
};

/**
 * What a provider said. Only SUCCEEDED moves money in the books.
 * - FAILED: the customer or provider declined; safe to ask again with a new request.
 * - RETRY: the provider refused before charging (busy, rate limited); safe to try the same request later.
 * - UNKNOWN: no clear answer (timeout, unreadable reply). The customer MAY have been charged,
 *   so nothing is retried automatically; a person checks with the provider.
 */
export type ChargeResult =
  | { outcome: "SUCCEEDED"; transactionId: string | null; code: string | null }
  | { outcome: "FAILED"; code: string | null; message: string }
  | { outcome: "RETRY"; code: string | null; message: string }
  | { outcome: "UNKNOWN"; code: string | null; message: string };

export interface PaymentAdapter {
  readonly provider: "WAAFIPAY" | "SANDBOX_PAYMENTS";
  charge(input: ChargeInput): Promise<ChargeResult>;
}

// ---- WaafiPay ----

export type WaafiConfig = { merchantUid: string; apiUserId: string; baseUrl?: string };
export type WaafiSecrets = { apiKey: string };

const WAAFI_PRODUCTION = "https://api.waafipay.net/asm";

/** WaafiPay reply codes that mean the request never reached a charge and can be sent again. */
const WAAFI_RETRYABLE = new Set(["5001", "5002", "5003"]);

type WaafiReply = {
  responseCode?: string;
  errorCode?: string;
  responseMsg?: string;
  params?: { state?: string; transactionId?: string; referenceId?: string } | null;
};

/**
 * WaafiPay "API_PURCHASE": the customer gets a prompt on their phone and
 * approves with their PIN; the call returns when they answer. Field names
 * follow WaafiPay's merchant API; confirm codes against the merchant
 * documentation before going live (see ADR-0012).
 */
export function waafiPayAdapter(
  config: WaafiConfig,
  secrets: WaafiSecrets,
  fetchImpl: FetchLike,
  timeoutMs = 90_000,
): PaymentAdapter {
  return {
    provider: "WAAFIPAY",
    async charge(input) {
      const body = {
        schemaVersion: "1.0",
        requestId: input.reference,
        timestamp: new Date().toISOString(),
        channelName: "WEB",
        serviceName: "API_PURCHASE",
        serviceParams: {
          merchantUid: config.merchantUid,
          apiUserId: config.apiUserId,
          apiKey: secrets.apiKey,
          paymentMethod: "MWALLET_ACCOUNT",
          payerInfo: { accountNo: input.payerPhone },
          transactionInfo: {
            referenceId: input.reference,
            invoiceId: input.reference,
            amount: input.amount,
            currency: input.currency,
            description: input.description.slice(0, 120),
          },
        },
      };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let status: number;
      let text: string;
      try {
        const response = await fetchImpl(config.baseUrl ?? WAAFI_PRODUCTION, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        status = response.status;
        text = await response.text();
      } catch (error) {
        // Sent but unanswered: the customer may have paid.
        return {
          outcome: "UNKNOWN",
          code: null,
          message:
            error instanceof Error && error.name === "AbortError" ? "Provider timed out" : "Provider unreachable",
        };
      } finally {
        clearTimeout(timer);
      }
      if (status === 429 || status === 503) return { outcome: "RETRY", code: String(status), message: "Provider busy" };
      let reply: WaafiReply;
      try {
        reply = JSON.parse(text) as WaafiReply;
      } catch {
        return { outcome: "UNKNOWN", code: String(status), message: "Unreadable provider reply" };
      }
      const code = reply.responseCode ?? null;
      if (code === "2001" && reply.params?.state === "APPROVED") {
        return { outcome: "SUCCEEDED", transactionId: reply.params?.transactionId ?? null, code };
      }
      if (code && WAAFI_RETRYABLE.has(code))
        return { outcome: "RETRY", code, message: reply.responseMsg ?? "Provider busy" };
      if (code && code !== "2001") return { outcome: "FAILED", code, message: reply.responseMsg ?? "Payment declined" };
      return { outcome: "UNKNOWN", code, message: reply.responseMsg ?? "Unclear provider reply" };
    },
  };
}

// ---- Sandbox ----

/**
 * Test provider: no money moves. The last digit of the phone decides:
 * 1 declines, 2 is busy (retry), 3 gives no answer (unknown), anything else is paid.
 */
export function sandboxPaymentAdapter(): PaymentAdapter {
  return {
    provider: "SANDBOX_PAYMENTS",
    async charge(input) {
      const last = input.payerPhone.slice(-1);
      if (last === "1") return { outcome: "FAILED", code: "SANDBOX_DECLINED", message: "Customer declined (sandbox)" };
      if (last === "2") return { outcome: "RETRY", code: "SANDBOX_BUSY", message: "Provider busy (sandbox)" };
      if (last === "3") return { outcome: "UNKNOWN", code: "SANDBOX_TIMEOUT", message: "No answer (sandbox)" };
      return { outcome: "SUCCEEDED", transactionId: `SBX-${input.reference}`, code: "SANDBOX_OK" };
    },
  };
}
