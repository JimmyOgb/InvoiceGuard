import "dotenv/config";
import { config as loadEnv } from "dotenv";
import path from "node:path";
import { TelegraphX402Client } from "../lib/telegraph-x402.ts";

// Load .env.local if present (never commit .env.local)
loadEnv({ path: path.resolve(process.cwd(), ".env.local") });

async function main() {
  console.log("=== InvoiceGuard Phase 1: Live Telegraph x402 Parallel Buy ===\n");

  const client = new TelegraphX402Client();
  console.log(`Telegraph Node : ${client.baseUrl}`);
  console.log(`Payer Wallet   : ${client.payerAddress}`);
  console.log(`Network        : eip155:84532 (Base Sepolia USDC)\n`);

  const queries = [
    {
      intent: "DOCUMENT_AUTHENTICITY_GENERAL",
      params: {
        document: "https://www.rfc-editor.org/rfc/rfc9110.txt",
      },
    },
    {
      intent: "SANCTIONS_SCREENING_MATCH_GENERAL",
      params: {
        name: "Acme Cloud Infrastructure Ltd",
      },
    },
    {
      intent: "CORPORATE_REGISTRY_LOOKUP_GENERAL",
      params: {
        company: "Stripe Inc",
        jurisdiction: "US",
      },
    },
    {
      intent: "URL_SAFE_GENERAL",
      params: {
        url: "https://stripe.com",
      },
    },
  ];

  console.log(`Dispatching ${queries.length} parallel x402 Intent calls...\n`);
  const audit = await client.buyIntentsParallel(queries);

  for (const res of [...audit.results, ...audit.escalations]) {
    const tag = res.isSecondOpinion ? "[SECOND OPINION]" : "[PRIMARY]";
    console.log(`${tag} ${res.intent}`);
    console.log(`  HTTP Status   : ${res.status} (${res.ok ? "OK" : "ERROR"})`);
    console.log(`  Miner ID      : ${res.minerId ?? "N/A"} (${res.minerName ?? "routed"})`);
    console.log(`  Latency       : ${res.latencyMs}ms`);
    console.log(`  Confidence    : ${res.confidence ?? "N/A"}`);
    if (res.escalationReason) {
      console.log(`  Escalation    : ${res.escalationReason}`);
    }
    console.log(`  Spend (USD)   : $${res.receipt.spendUsd.toFixed(6)}`);
    console.log(`  Receipt OK    : ${res.receipt.success}`);
    console.log(`  Tx Hash       : ${res.receipt.transaction ?? "NONE"}`);
    console.log(`  Network       : ${res.receipt.network ?? "NONE"}`);
    console.log(`  Payer         : ${res.receipt.payer ?? "NONE"}`);
    console.log(`  Response Keys : ${Object.keys(res.data).join(", ")}`);
    console.log("");
  }

  if (audit.conflicts.length > 0) {
    console.log("Detected Conflicts:");
    for (const c of audit.conflicts) {
      console.log(`  - ${c}`);
    }
    console.log("");
  }

  console.log("=== Summary ===");
  console.log(`Total x402 Requests : ${audit.totalRequests}`);
  console.log(`Total Escalations   : ${audit.escalations.length}`);
  console.log(`Total USD Spend     : $${audit.totalSpendUsd.toFixed(6)}`);

  const missingReceipts = [...audit.results, ...audit.escalations].filter(
    (r) => !r.receipt.rawHeader
  );
  if (missingReceipts.length > 0) {
    console.error(
      `\nWARNING: ${missingReceipts.length} call(s) did not return a PAYMENT-RESPONSE header.`
    );
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("\n[verify:live FAILED]", err instanceof Error ? err.message : err);
  process.exit(1);
});
