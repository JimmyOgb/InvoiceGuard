import crypto from "node:crypto";

export interface ParsedInvoiceFields {
  vendorName: string;
  jurisdiction: string;
  vendorUrl: string;
  documentReference: string;
  invoiceId: string | null;
  amount: string | null;
  sha256: string;
  rawTextPreview: string;
}

const COMPANY_SUFFIX_RE =
  /\b([A-Z][A-Za-z0-9&.,' -]{1,60}?\s+(?:Inc\.?|LLC|Ltd\.?|Limited|Corp\.?|Corporation|GmbH|PLC|S\.A\.|SAS|B\.V\.|Pte\.?\s+Ltd\.?))\b/;

export async function parseInvoicePdf(
  buffer: Buffer,
  fileName = "invoice.pdf"
): Promise<ParsedInvoiceFields> {
  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");

  let rawText = "";
  try {
    // Polyfill browser geometry globals required by pdfjs-dist in serverless Node
    const g = globalThis as Record<string, unknown>;
    if (typeof g.DOMMatrix === "undefined") {
      g.DOMMatrix = class DOMMatrix {};
    }
    if (typeof g.ImageData === "undefined") {
      g.ImageData = class ImageData {};
    }
    if (typeof g.Path2D === "undefined") {
      g.Path2D = class Path2D {};
    }

    const { PDFParse } = await import("pdf-parse");
    const parser = new PDFParse({ data: buffer });
    try {
      const textResult = await parser.getText();
      rawText = textResult.text ?? "";
    } finally {
      await parser.destroy().catch(() => undefined);
    }
  } catch {
    // Fallback for serverless environments where pdfjs worker/canvas is unavailable:
    // extract literal PDF text strings from uncompressed content streams.
    const latin = buffer.toString("latin1");
    const chunks: string[] = [];
    const re = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(latin)) !== null) {
      chunks.push(m[1].replace(/\\([()\\])/g, "$1"));
    }
    rawText = chunks.join("\n");
  }

  const normalized = rawText.replace(/\r/g, "");
  const lines = normalized
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  // Extract Vendor Name
  let vendorName = "";
  const explicitVendor = normalized.match(
    /(?:Vendor|Supplier|Bill\s+From|From|Issuer|Payee|Company)\s*[:\-]\s*([^\n]{2,80})/i
  );
  if (explicitVendor?.[1]) {
    vendorName = explicitVendor[1].trim();
  } else {
    for (const line of lines.slice(0, 15)) {
      const m = line.match(COMPANY_SUFFIX_RE);
      if (m?.[1]) {
        vendorName = m[1].trim();
        break;
      }
    }
  }
  if (!vendorName) {
    vendorName = lines[0]?.slice(0, 60) || fileName.replace(/\.pdf$/i, "");
  }

  // Extract Jurisdiction
  let jurisdiction = "US";
  const explicitJur = normalized.match(
    /(?:Jurisdiction|Country|Registered\s+In|State\/Country)\s*[:\-]\s*([A-Za-z .,-]{2,40})/i
  );
  if (explicitJur?.[1]) {
    jurisdiction = explicitJur[1].trim();
  } else if (/\b(?:United Kingdom|UK|London|England|Companies House)\b/i.test(normalized)) {
    jurisdiction = "GB";
  } else if (/\b(?:Germany|Deutschland|Berlin|Munich|GmbH)\b/i.test(normalized)) {
    jurisdiction = "DE";
  } else if (/\b(?:Singapore|SG)\b/i.test(normalized)) {
    jurisdiction = "SG";
  } else if (/\b(?:Canada|Toronto|Vancouver)\b/i.test(normalized)) {
    jurisdiction = "CA";
  }

  // Extract Vendor URL
  let vendorUrl = "";
  const urlMatch = normalized.match(/https?:\/\/[^\s)>"']+/i);
  if (urlMatch?.[0]) {
    vendorUrl = urlMatch[0].replace(/[.,;]+$/, "");
  } else {
    const wwwMatch = normalized.match(/\bwww\.[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/i);
    if (wwwMatch?.[0]) {
      vendorUrl = `https://${wwwMatch[0]}`;
    } else {
      const emailMatch = normalized.match(/[a-zA-Z0-9._%+-]+@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
      if (emailMatch?.[1]) {
        vendorUrl = `https://${emailMatch[1]}`;
      }
    }
  }
  if (!vendorUrl) {
    const slug = vendorName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "")
      .slice(0, 24);
    vendorUrl = `https://${slug || "vendor"}.com`;
  }

  // Extract Invoice ID & Amount
  const invMatch = normalized.match(
    /(?:Invoice\s*(?:#|No\.?|Number|ID)\s*[:\-]?\s*([A-Z0-9-]{3,32}))/i
  );
  const invoiceId = invMatch?.[1]?.trim() ?? null;

  const amtMatch = normalized.match(
    /(?:Total\s*(?:Amount|Due)?|Amount\s*Due|Balance\s*Due)\s*[:\-]?\s*([$€£]?\s*[0-9,]+\.[0-9]{2})/i
  );
  const amount = amtMatch?.[1]?.replace(/\s+/g, "") ?? null;

  const docUrlMatch = normalized.match(
    /https?:\/\/[^\s)>"']*(?:\.pdf|\.txt|rfc|invoice|doc|verify)[^\s)>"']*/i
  );
  const documentReference =
    docUrlMatch?.[0]?.replace(/[.,;]+$/, "") ??
    `Invoice ${invoiceId ?? fileName} | Issuer: ${vendorName} | SHA-256: ${sha256}`;

  return {
    vendorName,
    jurisdiction,
    vendorUrl,
    documentReference,
    invoiceId,
    amount,
    sha256,
    rawTextPreview: lines.slice(0, 12).join("\n").slice(0, 800),
  };
}
