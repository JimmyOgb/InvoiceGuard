"use client";

import React, { useRef, useState } from "react";
import type { PolicyVerdict, VerificationBundle } from "@/lib/policy-engine";

const INTENTS = [
  {
    id: "DOCUMENT_AUTHENTICITY_GENERAL",
    label: "Document Authenticity",
    subtitle: "Signatures, seals & provenance",
  },
  {
    id: "SANCTIONS_SCREENING_MATCH_GENERAL",
    label: "Sanctions Screening",
    subtitle: "OFAC, EU & UN consolidated lists",
  },
  {
    id: "CORPORATE_REGISTRY_LOOKUP_GENERAL",
    label: "Corporate Registry",
    subtitle: "Incorporation & active standing",
  },
  {
    id: "URL_SAFE_GENERAL",
    label: "Vendor URL Safety",
    subtitle: "Threat feeds & phishing blocklists",
  },
] as const;

function verdictBadgeStyle(verdict: PolicyVerdict): string {
  switch (verdict) {
    case "APPROVE_PAYMENT":
      return "bg-emerald-50 text-emerald-800 border-emerald-300";
    case "HOLD_FOR_REVIEW":
      return "bg-amber-50 text-amber-800 border-amber-300";
    case "REJECT_HIGH_RISK":
      return "bg-rose-50 text-rose-800 border-rose-300";
  }
}

function ruleStatusStyle(status: "PASS" | "HOLD" | "REJECT"): string {
  switch (status) {
    case "PASS":
      return "bg-emerald-100 text-emerald-800";
    case "HOLD":
      return "bg-amber-100 text-amber-800";
    case "REJECT":
      return "bg-rose-100 text-rose-800";
  }
}

export default function InvoiceGuardPage() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const [vendorName, setVendorName] = useState("Stripe Inc");
  const [jurisdiction, setJurisdiction] = useState("US");
  const [vendorUrl, setVendorUrl] = useState("https://stripe.com");
  const [documentRef, setDocumentRef] = useState("https://www.rfc-editor.org/rfc/rfc9110.txt");
  const [invoiceId, setInvoiceId] = useState("INV-2026-0841");
  const [amount, setAmount] = useState("$12,450.00");

  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bundle, setBundle] = useState<VerificationBundle | null>(null);
  const [showReceipts, setShowReceipts] = useState(false);

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    setRunning(true);
    setError(null);
    setBundle(null);

    try {
      let response: Response;
      if (pdfFile) {
        const fd = new FormData();
        fd.append("file", pdfFile);
        if (vendorName.trim()) fd.append("vendorName", vendorName.trim());
        if (jurisdiction.trim()) fd.append("jurisdiction", jurisdiction.trim());
        if (vendorUrl.trim()) fd.append("vendorUrl", vendorUrl.trim());
        if (documentRef.trim()) fd.append("document", documentRef.trim());
        if (invoiceId.trim()) fd.append("invoiceId", invoiceId.trim());
        if (amount.trim()) fd.append("amount", amount.trim());

        response = await fetch("/api/verify", {
          method: "POST",
          body: fd,
        });
      } else {
        response = await fetch("/api/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            vendorName,
            jurisdiction,
            vendorUrl,
            document: documentRef,
            invoiceId,
            amount,
          }),
        });
      }

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error ?? `HTTP ${response.status}`);
      }
      setBundle(data as VerificationBundle);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification request failed");
    } finally {
      setRunning(false);
    }
  }

  function handleDownloadJson() {
    if (!bundle) return;
    const blob = new Blob([JSON.stringify(bundle, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${bundle.certificateId}-certificate.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file && file.type === "application/pdf") {
      setPdfFile(file);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Bar */}
      <header className="border-b border-slate-200 bg-white no-print">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-sm font-bold text-white">
              IG
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-slate-900">
                InvoiceGuard
              </h1>
              <p className="text-xs text-slate-500">
                Autonomous Pre-Payment Compliance · Telegraph x402 (Base Sepolia)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-600">
            <span className="hidden rounded-full border border-slate-200 bg-slate-50 px-3 py-1 font-mono text-[11px] text-slate-600 sm:inline-block">
              Cap: $0.15/audit · $0.05/call
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 font-medium">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              Live x402 Network
            </span>
            <span className="hidden font-mono text-slate-500 md:inline">
              Missions 4 &amp; 15
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-7xl grid-cols-1 gap-6 px-6 py-8 lg:grid-cols-12">
        {/* Left Panel: Intake Form & PDF Dropzone */}
        <section className="lg:col-span-5 no-print">
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-700">
                1. Invoice &amp; Vendor Intake
              </h2>
              <button
                type="button"
                onClick={() => {
                  setPdfFile(null);
                  setVendorName("Stripe Inc");
                  setJurisdiction("US");
                  setVendorUrl("https://stripe.com");
                  setDocumentRef("https://www.rfc-editor.org/rfc/rfc9110.txt");
                  setInvoiceId("INV-2026-0841");
                  setAmount("$12,450.00");
                }}
                className="text-xs font-medium text-slate-600 underline decoration-slate-300 hover:text-slate-900"
              >
                Reset sample
              </button>
            </div>

            <form onSubmit={handleVerify} className="space-y-4">
              {/* Drag & Drop PDF */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`cursor-pointer rounded-lg border-2 border-dashed p-5 text-center transition ${
                  dragActive
                    ? "border-slate-900 bg-slate-100"
                    : "border-slate-300 bg-slate-50 hover:border-slate-400"
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf"
                  className="hidden"
                  onChange={(e) => setPdfFile(e.target.files?.[0] ?? null)}
                />
                {pdfFile ? (
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-slate-900">{pdfFile.name}</p>
                    <p className="text-xs text-slate-500">
                      {(pdfFile.size / 1024).toFixed(1)} KB · PDF will override blank fields
                    </p>
                    <button
                      type="button"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setPdfFile(null);
                      }}
                      className="mt-1 text-xs font-medium text-rose-600 hover:underline"
                    >
                      Remove PDF
                    </button>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-slate-700">
                      Drop Invoice PDF here, or click to browse
                    </p>
                    <p className="text-xs text-slate-500">
                      Parsed server-side via pdf-parse; or use fields below
                    </p>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Vendor Legal Name
                  </label>
                  <input
                    type="text"
                    value={vendorName}
                    onChange={(e) => setVendorName(e.target.value)}
                    placeholder="Acme Cloud Ltd"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Jurisdiction
                  </label>
                  <input
                    type="text"
                    value={jurisdiction}
                    onChange={(e) => setJurisdiction(e.target.value)}
                    placeholder="US, GB, DE..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Vendor Website / Payment Portal URL
                </label>
                <input
                  type="url"
                  value={vendorUrl}
                  onChange={(e) => setVendorUrl(e.target.value)}
                  placeholder="https://vendor.com"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Document / Provenance Reference
                </label>
                <input
                  type="text"
                  value={documentRef}
                  onChange={(e) => setDocumentRef(e.target.value)}
                  placeholder="Document URL or SHA-256 reference"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Invoice #
                  </label>
                  <input
                    type="text"
                    value={invoiceId}
                    onChange={(e) => setInvoiceId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Invoice Amount
                  </label>
                  <input
                    type="text"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              {error && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={running}
                className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {running
                  ? "Executing Live x402 Intents on Telegraph..."
                  : "Verify Invoice via Live x402"}
              </button>
            </form>
          </div>
        </section>

        {/* Right Panel: Live Execution Stepper & Audit Certificate */}
        <section className="space-y-6 lg:col-span-7">
          {/* Live Parallel Intent Stepper */}
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-700">
                2. Parallel Telegraph Intent Execution
              </h2>
              {bundle && bundle.escalations.length > 0 && (
                <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                  Second-Opinion Escalation Triggered ({bundle.escalations.length})
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {INTENTS.map((item) => {
                const primary = bundle?.primaryResults.find(
                  (r) => r.intent === item.id
                );
                const escalated = bundle?.escalations.find(
                  (e) => e.intent === item.id
                );

                return (
                  <div
                    key={item.id}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-900">
                          {item.label}
                        </p>
                        <p className="text-[11px] text-slate-500">{item.subtitle}</p>
                      </div>
                      {running ? (
                        <span className="rounded bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-700 animate-pulse">
                          PAYING x402
                        </span>
                      ) : primary ? (
                        <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                          {primary.status} OK
                        </span>
                      ) : (
                        <span className="rounded bg-slate-200 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                          READY
                        </span>
                      )}
                    </div>

                    {primary && (
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1 border-t border-slate-200 pt-2 text-[11px] text-slate-600 tabular-nums">
                        <span>
                          Miner:{" "}
                          <strong className="font-mono text-slate-800">
                            {primary.minerId ?? "routed"}
                          </strong>
                          {primary.servedRank !== null && (
                            <span className="ml-1 text-slate-400">
                              (#{primary.servedRank})
                            </span>
                          )}
                        </span>
                        <span>{(primary.latencyMs / 1000).toFixed(1)}s</span>
                        <span>${primary.receipt.spendUsd.toFixed(4)}</span>
                      </div>
                    )}

                    {escalated && (
                      <div className="mt-1.5 rounded bg-amber-50 px-2 py-1 text-[10px] font-medium text-amber-800">
                        2nd Opinion: Miner {escalated.minerId ?? "routed"}
                        {escalated.servedRank !== null ? ` (#${escalated.servedRank})` : ""} ·{" "}
                        {escalated.escalationReason}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Audit Certificate */}
          {bundle && (
            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
                <div>
                  <p className="font-mono text-xs text-slate-500">
                    CERTIFICATE {bundle.certificateId} ·{" "}
                    {new Date(bundle.issuedAt).toLocaleString()}
                  </p>
                  <div className="mt-2 flex items-center gap-3">
                    <span
                      className={`inline-flex items-center rounded-lg border px-3.5 py-1.5 text-sm font-bold tracking-wide ${verdictBadgeStyle(
                        bundle.verdict
                      )}`}
                    >
                      {bundle.verdict.replace(/_/g, " ")}
                    </span>
                    <span className="text-xs font-medium text-slate-600 tabular-nums">
                      Risk Score: <strong>{bundle.riskScore}/100</strong>
                    </span>
                  </div>
                </div>

                <div className="text-right tabular-nums">
                  <p className="text-xs text-slate-500">Total x402 Spend</p>
                  <p className="font-mono text-lg font-bold text-slate-900">
                    ${bundle.totalSpendUsd.toFixed(6)}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {bundle.totalRequests} live Base Sepolia calls · Cap $
                    {bundle.spendLimits.maxAuditSpendUsd.toFixed(2)}
                  </p>
                </div>
              </div>

              {/* Invoice Metadata Summary */}
              <div className="mt-4 grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3 text-xs sm:grid-cols-4">
                <div>
                  <span className="text-slate-500">Vendor</span>
                  <p className="font-semibold text-slate-900">
                    {bundle.invoice.vendorName}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Jurisdiction</span>
                  <p className="font-semibold text-slate-900">
                    {bundle.invoice.jurisdiction}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Invoice #</span>
                  <p className="font-mono font-semibold text-slate-900">
                    {bundle.invoice.invoiceId ?? "N/A"}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Amount</span>
                  <p className="font-mono font-semibold text-slate-900">
                    {bundle.invoice.amount ?? "N/A"}
                  </p>
                </div>
              </div>

              {/* Deterministic Policy Rules */}
              <div className="mt-5 space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                  Deterministic Policy Evaluation
                </h3>
                {bundle.rules.map((rule) => (
                  <div
                    key={rule.ruleId}
                    className="flex flex-col justify-between gap-2 rounded-lg border border-slate-200 p-3 sm:flex-row sm:items-center"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-bold ${ruleStatusStyle(
                            rule.status
                          )}`}
                        >
                          {rule.status}
                        </span>
                        <span className="text-xs font-semibold text-slate-900">
                          {rule.ruleId}
                        </span>
                        {rule.escalated && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                            2nd-Opinion
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600">{rule.summary}</p>
                    </div>
                    <div className="shrink-0 text-right font-mono text-[11px] text-slate-500">
                      <div>Miner {rule.minerId ?? "routed"}</div>
                      {rule.confidence !== null && (
                        <div>conf: {rule.confidence.toFixed(2)}</div>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {bundle.conflicts.length > 0 && (
                <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <p className="font-semibold">Cross-Signal Conflicts Detected:</p>
                  <ul className="mt-1 list-disc pl-4">
                    {bundle.conflicts.map((c, idx) => (
                      <li key={idx}>{c}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Actions & Expandable Receipts */}
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 no-print">
                <button
                  type="button"
                  onClick={() => setShowReceipts((v) => !v)}
                  className="text-xs font-semibold text-slate-700 underline decoration-slate-300 hover:text-slate-900"
                >
                  {showReceipts
                    ? "Hide Raw x402 PAYMENT-RESPONSE Receipts"
                    : `Inspect ${bundle.receipts.length} Raw x402 PAYMENT-RESPONSE Receipts`}
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadJson}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    Download Certificate (JSON)
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Print / Save PDF
                  </button>
                </div>
              </div>

              {showReceipts && (
                <div className="mt-4 space-y-2">
                  {bundle.receipts.map((item, i) => (
                    <div
                      key={`${item.intent}-${i}`}
                      className="rounded-lg border border-slate-200 bg-slate-900 p-3 font-mono text-[11px] text-slate-100"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-slate-300">
                        <span>
                          {item.isSecondOpinion ? "[2ND OPINION] " : "[PRIMARY] "}
                          {item.intent} · Miner {item.minerId ?? "routed"}
                        </span>
                        <span>${item.spendUsd.toFixed(6)}</span>
                      </div>
                      <div className="mt-1 break-all text-emerald-400">
                        tx: {item.receipt.transaction ?? "NONE"}
                      </div>
                      <pre className="mt-2 max-h-40 overflow-auto text-[10px] text-slate-400">
                        {JSON.stringify(item.receipt.decoded ?? item.receipt, null, 2)}
                      </pre>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
