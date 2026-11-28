import { Bot } from "grammy";
import { parseInvoicePdf } from "./invoice-parser";
import { evaluateInvoicePolicy, type VerificationBundle } from "./policy-engine";
import { TelegraphX402Client, type IntentQuery } from "./telegraph-x402";

function formatVerdictMessage(bundle: VerificationBundle): string {
  const verdictEmoji =
    bundle.verdict === "APPROVE_PAYMENT"
      ? "✅"
      : bundle.verdict === "HOLD_FOR_REVIEW"
        ? "⚠️"
        : "🛑";

  const lines: string[] = [
    `${verdictEmoji} *InvoiceGuard Verdict: ${bundle.verdict}*`,
    `Certificate: \`${bundle.certificateId}\``,
    `Vendor: *${bundle.invoice.vendorName}* (${bundle.invoice.jurisdiction})`,
    `URL: ${bundle.invoice.vendorUrl}`,
    `Risk Score: ${bundle.riskScore}/100`,
    `x402 Spend: *$${bundle.totalSpendUsd.toFixed(6)}* (${bundle.totalRequests} live calls)`,
    "",
    "*Policy Rules:*",
  ];

  for (const r of bundle.rules) {
    const icon = r.status === "PASS" ? "✓" : r.status === "HOLD" ? "!" : "✕";
    const esc = r.escalated ? " [2nd-Opinion]" : "";
    lines.push(
      `${icon} *${r.ruleId}*${esc} — Miner \`${r.minerId ?? "routed"}\`: ${r.summary}`
    );
  }

  if (bundle.conflicts.length > 0) {
    lines.push("", "*Cross-Signal Conflicts:*");
    for (const c of bundle.conflicts) {
      lines.push(`• ${c}`);
    }
  }

  const txHashes = Array.from(
    new Set(
      bundle.receipts
        .map((r) => r.receipt.transaction)
        .filter((tx): tx is string => Boolean(tx))
    )
  );
  if (txHashes.length > 0) {
    lines.push("", "*Base Sepolia x402 Tx Receipts:*");
    for (const tx of txHashes.slice(0, 6)) {
      lines.push(`• \`${tx}\``);
    }
  }

  return lines.join("\n");
}

async function runLiveAudit(input: {
  vendorName: string;
  jurisdiction: string;
  vendorUrl: string;
  documentReference: string;
  invoiceId?: string | null;
  amount?: string | null;
  sha256?: string | null;
}): Promise<VerificationBundle> {
  const client = new TelegraphX402Client();
  const queries: IntentQuery[] = [
    {
      intent: "DOCUMENT_AUTHENTICITY_GENERAL",
      params: { document: input.documentReference },
    },
    {
      intent: "SANCTIONS_SCREENING_MATCH_GENERAL",
      params: { name: input.vendorName },
    },
    {
      intent: "CORPORATE_REGISTRY_LOOKUP_GENERAL",
      params: { company: input.vendorName, jurisdiction: input.jurisdiction },
    },
    {
      intent: "URL_SAFE_GENERAL",
      params: { url: input.vendorUrl },
    },
  ];

  const audit = await client.buyIntentsParallel(queries);
  return evaluateInvoicePolicy(audit, {
    ...input,
    source: "telegram_bot",
  });
}

export function createTelegramBot(rawToken?: string): Bot {
  const token = (rawToken ?? process.env.TELEGRAM_BOT_TOKEN ?? "").trim();
  if (!token) {
    throw new Error("TELEGRAM_BOT_TOKEN is required to initialize the Telegram bot.");
  }

  const bot = new Bot(token);

  bot.command(["start", "help"], async (ctx) => {
    await ctx.reply(
      [
        "*InvoiceGuard — Live Telegraph x402 Compliance Bot*",
        "",
        "1️⃣ Forward or upload any *Invoice PDF* directly to this chat.",
        "2️⃣ Or run a quick check:",
        "`/check Stripe Inc | US | https://stripe.com`",
        "",
        "Every check executes 4 live Telegraph x402 Intents on Base Sepolia and returns a deterministic APPROVE / HOLD / REJECT verdict with cryptographic receipts.",
      ].join("\n"),
      { parse_mode: "Markdown" }
    );
  });

  bot.command("check", async (ctx) => {
    const raw = ctx.match?.trim() ?? "";
    const parts = raw
      .split("|")
      .map((s) => s.trim())
      .filter(Boolean);

    if (parts.length < 3) {
      await ctx.reply(
        "Usage: `/check <company> | <jurisdiction> | <url>`\nExample: `/check Stripe Inc | US | https://stripe.com`",
        { parse_mode: "Markdown" }
      );
      return;
    }

    const [vendorName, jurisdiction, vendorUrl, docOverride] = parts;
    const statusMsg = await ctx.reply(
      `⏳ Running 4 parallel live Telegraph x402 Intents for *${vendorName}*...`,
      { parse_mode: "Markdown" }
    );

    try {
      const bundle = await runLiveAudit({
        vendorName,
        jurisdiction,
        vendorUrl,
        documentReference:
          docOverride || `Invoice verification for ${vendorName} (${vendorUrl})`,
      });

      await ctx.api.editMessageText(
        ctx.chat.id,
        statusMsg.message_id,
        formatVerdictMessage(bundle),
        { parse_mode: "Markdown" }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Verification failed";
      await ctx.api.editMessageText(
        ctx.chat.id,
        statusMsg.message_id,
        `❌ Verification error: ${msg}`
      );
    }
  });

  bot.on("message:document", async (ctx) => {
    const doc = ctx.message.document;
    const isPdf =
      doc.mime_type === "application/pdf" ||
      (doc.file_name?.toLowerCase().endsWith(".pdf") ?? false);

    if (!isPdf) {
      await ctx.reply("Please upload a PDF invoice (.pdf).");
      return;
    }

    const statusMsg = await ctx.reply(
      `📄 Parsing *${doc.file_name ?? "invoice.pdf"}* and executing live Telegraph x402 checks...`,
      { parse_mode: "Markdown" }
    );

    try {
      const file = await ctx.api.getFile(doc.file_id);
      const fileUrl = `https://api.telegram.org/file/bot${token}/${file.file_path}`;
      const res = await fetch(fileUrl);
      if (!res.ok) throw new Error(`Failed to download Telegram file (${res.status})`);
      const buffer = Buffer.from(await res.arrayBuffer());

      const parsed = await parseInvoicePdf(buffer, doc.file_name ?? "invoice.pdf");
      const bundle = await runLiveAudit({
        vendorName: parsed.vendorName,
        jurisdiction: parsed.jurisdiction,
        vendorUrl: parsed.vendorUrl,
        documentReference: parsed.documentReference,
        invoiceId: parsed.invoiceId,
        amount: parsed.amount,
        sha256: parsed.sha256,
      });

      await ctx.api.editMessageText(
        ctx.chat.id,
        statusMsg.message_id,
        formatVerdictMessage(bundle),
        { parse_mode: "Markdown" }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "PDF verification failed";
      await ctx.api.editMessageText(
        ctx.chat.id,
        statusMsg.message_id,
        `❌ Error: ${msg}`
      );
    }
  });

  return bot;
}
