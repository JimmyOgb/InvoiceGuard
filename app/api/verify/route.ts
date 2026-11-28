import { NextRequest, NextResponse } from "next/server";
import { parseInvoicePdf } from "@/lib/invoice-parser";
import { evaluateInvoicePolicy, type InvoiceAuditInput } from "@/lib/policy-engine";
import {
  DEFAULT_MAX_AUDIT_SPEND_USD,
  DEFAULT_MAX_COST_PER_CALL_USD,
  TelegraphX402Client,
  type IntentQuery,
} from "@/lib/telegraph-x402";

export const maxDuration = 60;

function parsePositiveLimit(raw: unknown, fallback: number, hardCeiling: number): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(n, hardCeiling);
}

export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get("content-type") ?? "";
    let auditInput: InvoiceAuditInput;
    let maxCostPerCallUsd = DEFAULT_MAX_COST_PER_CALL_USD;
    let maxAuditSpendUsd = DEFAULT_MAX_AUDIT_SPEND_USD;

    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get("file");

      let parsed: Awaited<ReturnType<typeof parseInvoicePdf>> | null = null;
      if (file instanceof File && file.size > 0) {
        const arrayBuf = await file.arrayBuffer();
        parsed = await parseInvoicePdf(Buffer.from(arrayBuf), file.name);
      }

      const vendorName = String(formData.get("vendorName") ?? "").trim() || parsed?.vendorName || "";
      const jurisdiction =
        String(formData.get("jurisdiction") ?? "").trim() || parsed?.jurisdiction || "US";
      const vendorUrl = String(formData.get("vendorUrl") ?? "").trim() || parsed?.vendorUrl || "";
      const documentReference =
        String(formData.get("document") ?? "").trim() || parsed?.documentReference || "";
      const invoiceId =
        String(formData.get("invoiceId") ?? "").trim() || parsed?.invoiceId || null;
      const amount = String(formData.get("amount") ?? "").trim() || parsed?.amount || null;
      maxCostPerCallUsd = parsePositiveLimit(
        formData.get("maxCostPerCallUsd"),
        DEFAULT_MAX_COST_PER_CALL_USD,
        DEFAULT_MAX_COST_PER_CALL_USD
      );
      maxAuditSpendUsd = parsePositiveLimit(
        formData.get("maxAuditSpendUsd"),
        DEFAULT_MAX_AUDIT_SPEND_USD,
        DEFAULT_MAX_AUDIT_SPEND_USD
      );

      if (!vendorName || !vendorUrl) {
        return NextResponse.json(
          { error: "Provide an invoice PDF or vendorName and vendorUrl." },
          { status: 400 }
        );
      }

      auditInput = {
        vendorName,
        jurisdiction,
        vendorUrl,
        documentReference:
          documentReference || `Invoice ${invoiceId ?? "N/A"} for ${vendorName}`,
        invoiceId,
        amount,
        sha256: parsed?.sha256 ?? null,
        source: parsed ? "pdf_upload" : "manual_form",
      };
    } else {
      const body = (await req.json()) as Partial<InvoiceAuditInput> & {
        document?: string;
        maxCostPerCallUsd?: number;
        maxAuditSpendUsd?: number;
      };
      const vendorName = (body.vendorName ?? "").trim();
      const jurisdiction = (body.jurisdiction ?? "US").trim() || "US";
      const vendorUrl = (body.vendorUrl ?? "").trim();
      const documentReference = (body.documentReference ?? body.document ?? "").trim();
      maxCostPerCallUsd = parsePositiveLimit(
        body.maxCostPerCallUsd,
        DEFAULT_MAX_COST_PER_CALL_USD,
        DEFAULT_MAX_COST_PER_CALL_USD
      );
      maxAuditSpendUsd = parsePositiveLimit(
        body.maxAuditSpendUsd,
        DEFAULT_MAX_AUDIT_SPEND_USD,
        DEFAULT_MAX_AUDIT_SPEND_USD
      );

      if (!vendorName || !vendorUrl) {
        return NextResponse.json(
          { error: "vendorName and vendorUrl are required." },
          { status: 400 }
        );
      }

      auditInput = {
        vendorName,
        jurisdiction,
        vendorUrl,
        documentReference:
          documentReference || `Invoice ${body.invoiceId ?? "N/A"} for ${vendorName}`,
        invoiceId: body.invoiceId ?? null,
        amount: body.amount ?? null,
        sha256: null,
        source: "manual_form",
      };
    }

    const client = new TelegraphX402Client({
      maxCostPerCallUsd,
      maxAuditSpendUsd,
    });
    const queries: IntentQuery[] = [
      {
        intent: "DOCUMENT_AUTHENTICITY_GENERAL",
        params: { document: auditInput.documentReference },
      },
      {
        intent: "SANCTIONS_SCREENING_MATCH_GENERAL",
        params: { name: auditInput.vendorName },
      },
      {
        intent: "CORPORATE_REGISTRY_LOOKUP_GENERAL",
        params: {
          company: auditInput.vendorName,
          jurisdiction: auditInput.jurisdiction,
        },
      },
      {
        intent: "URL_SAFE_GENERAL",
        params: { url: auditInput.vendorUrl },
      },
    ];

    const audit = await client.buyIntentsParallel(queries);
    const bundle = evaluateInvoicePolicy(audit, auditInput);

    return NextResponse.json(bundle, { status: 200 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown verification error";
    const status = message.includes("x402 spend guard") ? 422 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
