import {
  decodePaymentResponseHeader,
  wrapFetchWithPayment,
  x402Client,
} from "@x402/fetch";
import { registerExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";

export const DEFAULT_TELEGRAPH_BASE_URL = "http://13.237.89.59:7044";
export const BASE_SEPOLIA_NETWORK = "eip155:84532" as const;

export type TelegraphIntentId =
  | "DOCUMENT_AUTHENTICITY_GENERAL"
  | "SANCTIONS_SCREENING_MATCH_GENERAL"
  | "CORPORATE_REGISTRY_LOOKUP_GENERAL"
  | "URL_SAFE_GENERAL";

export interface IntentParamMap {
  DOCUMENT_AUTHENTICITY_GENERAL: { document: string };
  SANCTIONS_SCREENING_MATCH_GENERAL: { name: string };
  CORPORATE_REGISTRY_LOOKUP_GENERAL: { company: string; jurisdiction: string };
  URL_SAFE_GENERAL: { url: string };
}

export interface IntentQuery<T extends TelegraphIntentId = TelegraphIntentId> {
  intent: T;
  params: IntentParamMap[T];
  /** Optional natural-language prompt override for routed /engine/v1/ask */
  query?: string;
}

export interface DecodedPaymentReceipt {
  success: boolean;
  transaction: string | null;
  network: string | null;
  payer: string | null;
  amountMicroUsdc: string | null;
  spendUsd: number;
  rawHeader: string | null;
  decoded: Record<string, unknown> | null;
}

export interface IntentPurchaseResult<T extends TelegraphIntentId = TelegraphIntentId> {
  intent: T;
  params: IntentParamMap[T];
  status: number;
  ok: boolean;
  minerId: string | null;
  minerName: string | null;
  servedRank: number | null;
  confidence: number | null;
  data: Record<string, unknown>;
  receipt: DecodedPaymentReceipt;
  latencyMs: number;
  isSecondOpinion?: boolean;
  escalationReason?: string;
}

export interface ParallelAuditResult {
  results: IntentPurchaseResult[];
  escalations: IntentPurchaseResult[];
  conflicts: string[];
  totalSpendUsd: number;
  totalRequests: number;
  spendLimits: {
    maxCostPerCallUsd: number;
    maxAuditSpendUsd: number;
  };
}

export interface TelegraphBuyerOptions {
  baseUrl?: string;
  privateKey?: string;
  timeoutMs?: number;
  confidenceThreshold?: number;
  maxCostPerCallUsd?: number;
  maxAuditSpendUsd?: number;
}

const DEFAULT_TIMEOUT_MS = 45_000;
const DEFAULT_CONFIDENCE_THRESHOLD = 0.75;
export const DEFAULT_MAX_COST_PER_CALL_USD = 0.05;
export const DEFAULT_MAX_AUDIT_SPEND_USD = 0.15;

function normalizePrivateKey(raw?: string): `0x${string}` {
  const key = (raw ?? process.env.EVM_PRIVATE_KEY ?? "").trim();
  if (!key) {
    throw new Error(
      "EVM_PRIVATE_KEY is required for live x402 payments. Set it in .env.local (never commit secrets)."
    );
  }
  const prefixed = key.startsWith("0x") ? key : `0x${key}`;
  if (!/^0x[a-fA-F0-9]{64}$/.test(prefixed)) {
    throw new Error("EVM_PRIVATE_KEY must be a 32-byte hex string.");
  }
  return prefixed as `0x${string}`;
}

export function buildCanonicalQuery<T extends TelegraphIntentId>(
  intent: T,
  params: IntentParamMap[T]
): string {
  switch (intent) {
    case "DOCUMENT_AUTHENTICITY_GENERAL": {
      const p = params as IntentParamMap["DOCUMENT_AUTHENTICITY_GENERAL"];
      return `Verify document authenticity and integrity for: ${p.document}`;
    }
    case "SANCTIONS_SCREENING_MATCH_GENERAL": {
      const p = params as IntentParamMap["SANCTIONS_SCREENING_MATCH_GENERAL"];
      return `Screen "${p.name}" against OFAC, EU, and UN consolidated sanctions lists and report matches with confidence.`;
    }
    case "CORPORATE_REGISTRY_LOOKUP_GENERAL": {
      const p = params as IntentParamMap["CORPORATE_REGISTRY_LOOKUP_GENERAL"];
      return `Look up official corporate registry record, incorporation status, and registered address for "${p.company}" in jurisdiction "${p.jurisdiction}".`;
    }
    case "URL_SAFE_GENERAL": {
      const p = params as IntentParamMap["URL_SAFE_GENERAL"];
      return `Check ${p.url} against live threat feeds, DNS blocklists, and phishing databases.`;
    }
  }
}

export function parsePaymentRequiredAmount(headerValue: string | null): string | null {
  if (!headerValue) return null;
  try {
    const json = JSON.parse(Buffer.from(headerValue, "base64").toString("utf8")) as {
      accepts?: Array<{ network?: string; amount?: string }>;
    };
    const evmAccept = json.accepts?.find((a) => a.network === BASE_SEPOLIA_NETWORK);
    return evmAccept?.amount ?? json.accepts?.[0]?.amount ?? null;
  } catch {
    return null;
  }
}

export function decodePaymentReceipt(
  headers: Headers,
  amountMicroUsdc: string | null
): DecodedPaymentReceipt {
  const rawHeader =
    headers.get("payment-response") ??
    headers.get("x-payment-response") ??
    headers.get("x-payment-settle-response");

  const spendUsd = amountMicroUsdc ? Number(amountMicroUsdc) / 1_000_000 : 0;

  if (!rawHeader) {
    return {
      success: false,
      transaction: null,
      network: null,
      payer: null,
      amountMicroUsdc,
      spendUsd,
      rawHeader: null,
      decoded: null,
    };
  }

  try {
    const decoded = decodePaymentResponseHeader(rawHeader) as unknown as Record<string, unknown>;
    const tx =
      (typeof decoded.transaction === "string" && decoded.transaction) ||
      (typeof decoded.tx === "string" && decoded.tx) ||
      null;
    const network = typeof decoded.network === "string" ? decoded.network : null;
    const payer = typeof decoded.payer === "string" ? decoded.payer : null;

    return {
      success: decoded.success !== false,
      transaction: tx,
      network,
      payer,
      amountMicroUsdc,
      spendUsd,
      rawHeader,
      decoded,
    };
  } catch {
    try {
      const json = JSON.parse(Buffer.from(rawHeader, "base64").toString("utf8")) as Record<
        string,
        unknown
      >;
      return {
        success: json.success !== false,
        transaction:
          (typeof json.transaction === "string" && json.transaction) ||
          (typeof json.tx === "string" && json.tx) ||
          null,
        network: typeof json.network === "string" ? json.network : null,
        payer: typeof json.payer === "string" ? json.payer : null,
        amountMicroUsdc,
        spendUsd,
        rawHeader,
        decoded: json,
      };
    } catch {
      return {
        success: false,
        transaction: null,
        network: null,
        payer: null,
        amountMicroUsdc,
        spendUsd,
        rawHeader,
        decoded: null,
      };
    }
  }
}

function extractMinerMetadata(payload: Record<string, unknown>): {
  minerId: string | null;
  minerName: string | null;
  servedRank: number | null;
  confidence: number | null;
} {
  const miner = (payload.miner ?? payload.provider ?? {}) as Record<string, unknown>;
  const minerIdRaw = payload.miner_id ?? payload.minerId ?? miner.id;
  const minerNameRaw = payload.miner_name ?? payload.minerName ?? miner.name;
  const servedRankRaw = payload.served_rank ?? payload.servedRank;
  const servedRank =
    typeof servedRankRaw === "number" && Number.isFinite(servedRankRaw) ? servedRankRaw : null;

  const result = (payload.result ?? payload.answer ?? payload) as Record<string, unknown>;
  const confRaw =
    payload.confidence ??
    result.confidence ??
    (typeof result.score === "number" ? result.score : undefined);

  const confidence =
    typeof confRaw === "number" && Number.isFinite(confRaw)
      ? Math.max(0, Math.min(1, confRaw))
      : null;

  return {
    minerId: minerIdRaw !== undefined && minerIdRaw !== null ? String(minerIdRaw) : null,
    minerName: typeof minerNameRaw === "string" ? minerNameRaw : null,
    servedRank,
    confidence,
  };
}

export class TelegraphX402Client {
  readonly baseUrl: string;
  readonly payerAddress: string;
  readonly maxCostPerCallUsd: number;
  readonly maxAuditSpendUsd: number;
  private readonly timeoutMs: number;
  private readonly confidenceThreshold: number;
  private readonly x402Fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  private lastRequiredAmount: string | null = null;
  private reservedSpendUsd = 0;

  constructor(options: TelegraphBuyerOptions = {}) {
    this.baseUrl = (
      options.baseUrl ??
      process.env.TELEGRAPH_BASE_URL ??
      DEFAULT_TELEGRAPH_BASE_URL
    ).replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.confidenceThreshold = options.confidenceThreshold ?? DEFAULT_CONFIDENCE_THRESHOLD;
    this.maxCostPerCallUsd = options.maxCostPerCallUsd ?? DEFAULT_MAX_COST_PER_CALL_USD;
    this.maxAuditSpendUsd = options.maxAuditSpendUsd ?? DEFAULT_MAX_AUDIT_SPEND_USD;

    const privateKey = normalizePrivateKey(options.privateKey);
    const account = privateKeyToAccount(privateKey);
    this.payerAddress = account.address;

    const client = new x402Client();
    registerExactEvmScheme(client, {
      signer: account,
      networks: [BASE_SEPOLIA_NETWORK],
    });

    const spyFetch: typeof globalThis.fetch = async (input, init) => {
      const res = await globalThis.fetch(input, init);
      if (res.status === 402) {
        const reqHeader = res.headers.get("payment-required");
        const amt = parsePaymentRequiredAmount(reqHeader);
        if (amt) {
          const quoteUsd = Number(amt) / 1_000_000;
          if (quoteUsd > this.maxCostPerCallUsd) {
            throw new Error(
              `x402 spend guard: call quote $${quoteUsd.toFixed(6)} exceeds maxCostPerCallUsd ($${this.maxCostPerCallUsd.toFixed(2)})`
            );
          }
          if (this.reservedSpendUsd + quoteUsd > this.maxAuditSpendUsd + 1e-9) {
            throw new Error(
              `x402 spend guard: projected audit spend $${(this.reservedSpendUsd + quoteUsd).toFixed(6)} exceeds maxAuditSpendUsd ($${this.maxAuditSpendUsd.toFixed(2)})`
            );
          }
          this.reservedSpendUsd += quoteUsd;
          this.lastRequiredAmount = amt;
        }
      }
      return res;
    };

    this.x402Fetch = wrapFetchWithPayment(spyFetch, client);
  }

  async buyIntent<T extends TelegraphIntentId>(
    item: IntentQuery<T>,
    extraBody: Record<string, unknown> = {}
  ): Promise<IntentPurchaseResult<T>> {
    const started = Date.now();
    const url = `${this.baseUrl}/engine/v1/ask`;
    const queryText = item.query ?? buildCanonicalQuery(item.intent, item.params);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let capturedAmount: string | null = null;
    const localFetch: typeof globalThis.fetch = async (input, init) => {
      const res = await this.x402Fetch(input, init);
      if (this.lastRequiredAmount) {
        capturedAmount = this.lastRequiredAmount;
      }
      return res;
    };

    try {
      const response = await localFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent: item.intent,
          params: item.params,
          query: queryText,
          ...extraBody,
        }),
        signal: controller.signal,
      });

      const text = await response.text();
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(text) as Record<string, unknown>;
      } catch {
        data = { rawText: text };
      }

      const receipt = decodePaymentReceipt(response.headers, capturedAmount);
      const { minerId, minerName, servedRank, confidence } = extractMinerMetadata(data);

      return {
        intent: item.intent,
        params: item.params,
        status: response.status,
        ok: response.ok,
        minerId,
        minerName,
        servedRank,
        confidence,
        data,
        receipt,
        latencyMs: Date.now() - started,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private detectBorderlineOrConflicts(results: IntentPurchaseResult[]): {
    borderline: Array<{ result: IntentPurchaseResult; reason: string }>;
    conflicts: string[];
  } {
    const borderline: Array<{ result: IntentPurchaseResult; reason: string }> = [];
    const conflicts: string[] = [];

    for (const r of results) {
      const payload = (r.data.result ?? r.data) as Record<string, unknown>;
      const verdict = typeof payload.verdict === "string" ? payload.verdict : "";

      if (r.confidence !== null && r.confidence < this.confidenceThreshold) {
        borderline.push({
          result: r,
          reason: `Borderline confidence (${r.confidence.toFixed(2)} < ${this.confidenceThreshold})`,
        });
      } else if (/inconclusive|suspicious|unknown/i.test(verdict)) {
        borderline.push({
          result: r,
          reason: `Ambiguous verdict (${verdict})`,
        });
      }
    }

    const doc = results.find((r) => r.intent === "DOCUMENT_AUTHENTICITY_GENERAL");
    const corp = results.find((r) => r.intent === "CORPORATE_REGISTRY_LOOKUP_GENERAL");
    const sanc = results.find((r) => r.intent === "SANCTIONS_SCREENING_MATCH_GENERAL");
    const url = results.find((r) => r.intent === "URL_SAFE_GENERAL");

    const docRes = (doc?.data.result ?? doc?.data ?? {}) as Record<string, unknown>;
    const corpRes = (corp?.data.result ?? corp?.data ?? {}) as Record<string, unknown>;
    const sancRes = (sanc?.data.result ?? sanc?.data ?? {}) as Record<string, unknown>;
    const urlRes = (url?.data.result ?? url?.data ?? {}) as Record<string, unknown>;

    if (docRes.authentic === true && corpRes.active === false) {
      conflicts.push(
        "Document marked authentic, but Corporate Registry reports entity is inactive/dissolved."
      );
    }
    if (docRes.authentic === true && sancRes.matched === true) {
      conflicts.push(
        "Document marked authentic, but Sanctions Screening reported a positive match."
      );
    }
    if (corpRes.active === true && typeof urlRes.verdict === "string" && /malicious|suspicious/i.test(urlRes.verdict)) {
      conflicts.push(
        `Corporate entity is active, but vendor URL was flagged as ${urlRes.verdict}.`
      );
    }

    return { borderline, conflicts };
  }

  async buyIntentsParallel(queries: IntentQuery[]): Promise<ParallelAuditResult> {
    this.reservedSpendUsd = 0;
    const results = await Promise.all(queries.map((q) => this.buyIntent(q)));
    const { borderline, conflicts } = this.detectBorderlineOrConflicts(results);

    const escalationTargets = new Map<TelegraphIntentId, { query: IntentQuery; reason: string }>();

    for (const item of borderline) {
      const q = queries.find((x) => x.intent === item.result.intent);
      if (q) escalationTargets.set(item.result.intent, { query: q, reason: item.reason });
    }

    if (conflicts.length > 0 && !escalationTargets.has("DOCUMENT_AUTHENTICITY_GENERAL")) {
      const docQ = queries.find((x) => x.intent === "DOCUMENT_AUTHENTICITY_GENERAL");
      if (docQ) {
        escalationTargets.set("DOCUMENT_AUTHENTICITY_GENERAL", {
          query: docQ,
          reason: `Cross-signal conflict: ${conflicts[0]}`,
        });
      }
    }

    const escalations = await Promise.all(
      Array.from(escalationTargets.values()).map(async ({ query, reason }) => {
        const primary = results.find((r) => r.intent === query.intent);
        const excludeMiners = primary?.minerId ? [primary.minerId] : undefined;
        const second = await this.buyIntent(
          query,
          excludeMiners
            ? {
                exclude_miners: excludeMiners,
                exclude_miner_ids: excludeMiners,
                rank: 2,
              }
            : { rank: 2 }
        );
        return {
          ...second,
          isSecondOpinion: true,
          escalationReason: reason,
        };
      })
    );

    const all = [...results, ...escalations];
    const totalSpendUsd = all.reduce((sum, r) => sum + r.receipt.spendUsd, 0);

    return {
      results,
      escalations,
      conflicts,
      totalSpendUsd,
      totalRequests: all.length,
      spendLimits: {
        maxCostPerCallUsd: this.maxCostPerCallUsd,
        maxAuditSpendUsd: this.maxAuditSpendUsd,
      },
    };
  }
}
