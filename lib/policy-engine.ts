import crypto from "node:crypto";
import type {
  DecodedPaymentReceipt,
  IntentPurchaseResult,
  ParallelAuditResult,
} from "./telegraph-x402";

export type PolicyVerdict =
  | "APPROVE_PAYMENT"
  | "HOLD_FOR_REVIEW"
  | "REJECT_HIGH_RISK";

export type RuleStatus = "PASS" | "HOLD" | "REJECT";

export interface PolicyRuleResult {
  ruleId: string;
  intent: string;
  status: RuleStatus;
  minerId: string | null;
  minerName: string | null;
  confidence: number | null;
  summary: string;
  escalated: boolean;
}

export interface InvoiceAuditInput {
  vendorName: string;
  jurisdiction: string;
  vendorUrl: string;
  documentReference: string;
  invoiceId?: string | null;
  amount?: string | null;
  sha256?: string | null;
  source: "pdf_upload" | "manual_form" | "telegram_bot";
}

export interface VerificationBundle {
  certificateId: string;
  issuedAt: string;
  verdict: PolicyVerdict;
  riskScore: number;
  invoice: InvoiceAuditInput;
  rules: PolicyRuleResult[];
  conflicts: string[];
  primaryResults: IntentPurchaseResult[];
  escalations: IntentPurchaseResult[];
  receipts: Array<{
    intent: string;
    isSecondOpinion: boolean;
    minerId: string | null;
    minerName: string | null;
    spendUsd: number;
    receipt: DecodedPaymentReceipt;
  }>;
  totalSpendUsd: number;
  totalRequests: number;
  spendLimits: {
    maxCostPerCallUsd: number;
    maxAuditSpendUsd: number;
  };
}

function getEffectiveResult(
  primary: IntentPurchaseResult | undefined,
  escalations: IntentPurchaseResult[],
  intent: string
): { result: IntentPurchaseResult | undefined; escalated: boolean } {
  const second = escalations.find((e) => e.intent === intent && e.ok);
  if (second) {
    return { result: second, escalated: true };
  }
  return { result: primary, escalated: escalations.some((e) => e.intent === intent) };
}

function asRecord(val: unknown): Record<string, unknown> {
  return val && typeof val === "object" && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : {};
}

export function evaluateInvoicePolicy(
  audit: ParallelAuditResult,
  invoice: InvoiceAuditInput
): VerificationBundle {
  const rules: PolicyRuleResult[] = [];

  // 1. SANCTIONS_SCREENING_MATCH_GENERAL
  const sancPair = getEffectiveResult(
    audit.results.find((r) => r.intent === "SANCTIONS_SCREENING_MATCH_GENERAL"),
    audit.escalations,
    "SANCTIONS_SCREENING_MATCH_GENERAL"
  );
  if (!sancPair.result || !sancPair.result.ok) {
    rules.push({
      ruleId: "SANCTIONS_SCREENING",
      intent: "SANCTIONS_SCREENING_MATCH_GENERAL",
      status: "HOLD",
      minerId: sancPair.result?.minerId ?? null,
      minerName: sancPair.result?.minerName ?? null,
      confidence: sancPair.result?.confidence ?? null,
      summary: "Sanctions screening call did not complete cleanly; manual review required.",
      escalated: sancPair.escalated,
    });
  } else {
    const res = asRecord(sancPair.result.data.result ?? sancPair.result.data);
    const matched = res.matched === true;
    const matchScore = typeof res.match_score === "number" ? res.match_score : 0;

    if (matched || matchScore >= 0.75) {
      rules.push({
        ruleId: "SANCTIONS_SCREENING",
        intent: "SANCTIONS_SCREENING_MATCH_GENERAL",
        status: "REJECT",
        minerId: sancPair.result.minerId,
        minerName: sancPair.result.minerName,
        confidence: sancPair.result.confidence,
        summary: `Sanctions hit detected (matched=${String(matched)}, score=${matchScore}). Payment blocked.`,
        escalated: sancPair.escalated,
      });
    } else if (matchScore >= 0.4) {
      rules.push({
        ruleId: "SANCTIONS_SCREENING",
        intent: "SANCTIONS_SCREENING_MATCH_GENERAL",
        status: "HOLD",
        minerId: sancPair.result.minerId,
        minerName: sancPair.result.minerName,
        confidence: sancPair.result.confidence,
        summary: `Fuzzy sanctions near-match (score=${matchScore}). Hold for compliance review.`,
        escalated: sancPair.escalated,
      });
    } else {
      rules.push({
        ruleId: "SANCTIONS_SCREENING",
        intent: "SANCTIONS_SCREENING_MATCH_GENERAL",
        status: "PASS",
        minerId: sancPair.result.minerId,
        minerName: sancPair.result.minerName,
        confidence: sancPair.result.confidence,
        summary: `No OFAC/EU/UN sanctions match found (match_score=${matchScore}).`,
        escalated: sancPair.escalated,
      });
    }
  }

  // 2. URL_SAFE_GENERAL
  const urlPair = getEffectiveResult(
    audit.results.find((r) => r.intent === "URL_SAFE_GENERAL"),
    audit.escalations,
    "URL_SAFE_GENERAL"
  );
  if (!urlPair.result || !urlPair.result.ok) {
    rules.push({
      ruleId: "URL_SAFETY",
      intent: "URL_SAFE_GENERAL",
      status: "HOLD",
      minerId: urlPair.result?.minerId ?? null,
      minerName: urlPair.result?.minerName ?? null,
      confidence: urlPair.result?.confidence ?? null,
      summary: "URL threat screening did not complete cleanly; manual review required.",
      escalated: urlPair.escalated,
    });
  } else {
    const res = asRecord(urlPair.result.data.result ?? urlPair.result.data);
    const verdict = typeof res.verdict === "string" ? res.verdict : "Unknown";
    const detections = typeof res.detections === "number" ? res.detections : 0;

    if (/malicious/i.test(verdict) || detections > 0) {
      rules.push({
        ruleId: "URL_SAFETY",
        intent: "URL_SAFE_GENERAL",
        status: "REJECT",
        minerId: urlPair.result.minerId,
        minerName: urlPair.result.minerName,
        confidence: urlPair.result.confidence,
        summary: `Vendor URL flagged as ${verdict} (${detections} detections). Payment blocked.`,
        escalated: urlPair.escalated,
      });
    } else if (/suspicious|unknown/i.test(verdict)) {
      rules.push({
        ruleId: "URL_SAFETY",
        intent: "URL_SAFE_GENERAL",
        status: "HOLD",
        minerId: urlPair.result.minerId,
        minerName: urlPair.result.minerName,
        confidence: urlPair.result.confidence,
        summary: `Vendor URL verdict is ${verdict}; hold for domain verification.`,
        escalated: urlPair.escalated,
      });
    } else {
      rules.push({
        ruleId: "URL_SAFETY",
        intent: "URL_SAFE_GENERAL",
        status: "PASS",
        minerId: urlPair.result.minerId,
        minerName: urlPair.result.minerName,
        confidence: urlPair.result.confidence,
        summary: `Vendor URL cleared as ${verdict} (${detections} detections).`,
        escalated: urlPair.escalated,
      });
    }
  }

  // 3. CORPORATE_REGISTRY_LOOKUP_GENERAL
  const corpPair = getEffectiveResult(
    audit.results.find((r) => r.intent === "CORPORATE_REGISTRY_LOOKUP_GENERAL"),
    audit.escalations,
    "CORPORATE_REGISTRY_LOOKUP_GENERAL"
  );
  if (!corpPair.result || !corpPair.result.ok) {
    rules.push({
      ruleId: "CORPORATE_REGISTRY",
      intent: "CORPORATE_REGISTRY_LOOKUP_GENERAL",
      status: "HOLD",
      minerId: corpPair.result?.minerId ?? null,
      minerName: corpPair.result?.minerName ?? null,
      confidence: corpPair.result?.confidence ?? null,
      summary: "Corporate registry lookup failed; manual entity verification required.",
      escalated: corpPair.escalated,
    });
  } else {
    const res = asRecord(corpPair.result.data.result ?? corpPair.result.data);
    const active = res.active;
    const legalName = typeof res.legal_name === "string" ? res.legal_name : invoice.vendorName;
    const regId = typeof res.registration_id === "string" ? res.registration_id : "N/A";

    if (active === false) {
      rules.push({
        ruleId: "CORPORATE_REGISTRY",
        intent: "CORPORATE_REGISTRY_LOOKUP_GENERAL",
        status: "REJECT",
        minerId: corpPair.result.minerId,
        minerName: corpPair.result.minerName,
        confidence: corpPair.result.confidence,
        summary: `Entity "${legalName}" is marked inactive/dissolved in corporate registry.`,
        escalated: corpPair.escalated,
      });
    } else if (active === true) {
      rules.push({
        ruleId: "CORPORATE_REGISTRY",
        intent: "CORPORATE_REGISTRY_LOOKUP_GENERAL",
        status: "PASS",
        minerId: corpPair.result.minerId,
        minerName: corpPair.result.minerName,
        confidence: corpPair.result.confidence,
        summary: `Entity "${legalName}" verified active in registry (ID: ${regId}).`,
        escalated: corpPair.escalated,
      });
    } else {
      rules.push({
        ruleId: "CORPORATE_REGISTRY",
        intent: "CORPORATE_REGISTRY_LOOKUP_GENERAL",
        status: "HOLD",
        minerId: corpPair.result.minerId,
        minerName: corpPair.result.minerName,
        confidence: corpPair.result.confidence,
        summary: `Corporate registry status for "${legalName}" is unconfirmed; hold for KYC check.`,
        escalated: corpPair.escalated,
      });
    }
  }

  // 4. DOCUMENT_AUTHENTICITY_GENERAL
  const docPair = getEffectiveResult(
    audit.results.find((r) => r.intent === "DOCUMENT_AUTHENTICITY_GENERAL"),
    audit.escalations,
    "DOCUMENT_AUTHENTICITY_GENERAL"
  );
  if (!docPair.result || !docPair.result.ok) {
    rules.push({
      ruleId: "DOCUMENT_AUTHENTICITY",
      intent: "DOCUMENT_AUTHENTICITY_GENERAL",
      status: "HOLD",
      minerId: docPair.result?.minerId ?? null,
      minerName: docPair.result?.minerName ?? null,
      confidence: docPair.result?.confidence ?? null,
      summary: "Document authenticity check did not complete cleanly; manual review required.",
      escalated: docPair.escalated,
    });
  } else {
    const res = asRecord(docPair.result.data.result ?? docPair.result.data);
    const authentic = res.authentic;
    const verdict = typeof res.verdict === "string" ? res.verdict : "Inconclusive";

    if (authentic === false || /forged/i.test(verdict)) {
      rules.push({
        ruleId: "DOCUMENT_AUTHENTICITY",
        intent: "DOCUMENT_AUTHENTICITY_GENERAL",
        status: "REJECT",
        minerId: docPair.result.minerId,
        minerName: docPair.result.minerName,
        confidence: docPair.result.confidence,
        summary: `Document failed authenticity check (verdict=${verdict}). Payment blocked.`,
        escalated: docPair.escalated,
      });
    } else if (authentic === true || /^(authentic|likely authentic)$/i.test(verdict)) {
      rules.push({
        ruleId: "DOCUMENT_AUTHENTICITY",
        intent: "DOCUMENT_AUTHENTICITY_GENERAL",
        status: "PASS",
        minerId: docPair.result.minerId,
        minerName: docPair.result.minerName,
        confidence: docPair.result.confidence,
        summary: `Document authenticity verified (verdict=${verdict}).`,
        escalated: docPair.escalated,
      });
    } else {
      rules.push({
        ruleId: "DOCUMENT_AUTHENTICITY",
        intent: "DOCUMENT_AUTHENTICITY_GENERAL",
        status: "HOLD",
        minerId: docPair.result.minerId,
        minerName: docPair.result.minerName,
        confidence: docPair.result.confidence,
        summary: `Document authenticity verdict is ${verdict}; hold for manual attestation.`,
        escalated: docPair.escalated,
      });
    }
  }

  // Deterministic aggregation
  const hasReject = rules.some((r) => r.status === "REJECT");
  const hasHold = rules.some((r) => r.status === "HOLD") || audit.conflicts.length > 0;

  const verdict: PolicyVerdict = hasReject
    ? "REJECT_HIGH_RISK"
    : hasHold
      ? "HOLD_FOR_REVIEW"
      : "APPROVE_PAYMENT";

  const rejectCount = rules.filter((r) => r.status === "REJECT").length;
  const holdCount = rules.filter((r) => r.status === "HOLD").length;
  const riskScore = Math.min(
    100,
    rejectCount * 45 + holdCount * 20 + audit.conflicts.length * 15
  );

  const allCalls = [...audit.results, ...audit.escalations];
  const receipts = allCalls.map((c) => ({
    intent: c.intent,
    isSecondOpinion: Boolean(c.isSecondOpinion),
    minerId: c.minerId,
    minerName: c.minerName,
    spendUsd: c.receipt.spendUsd,
    receipt: c.receipt,
  }));

  return {
    certificateId: `IG-${crypto.randomBytes(6).toString("hex").toUpperCase()}`,
    issuedAt: new Date().toISOString(),
    verdict,
    riskScore,
    invoice,
    rules,
    conflicts: audit.conflicts,
    primaryResults: audit.results,
    escalations: audit.escalations,
    receipts,
    totalSpendUsd: audit.totalSpendUsd,
    totalRequests: audit.totalRequests,
    spendLimits: audit.spendLimits,
  };
}
