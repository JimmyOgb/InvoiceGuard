# How to Chain Telegraph x402 Intents with Verifiable Receipts in 10 Minutes

This guide shows how to drop [`lib/telegraph-x402.ts`](lib/telegraph-x402.ts) into any Next.js App Router project or autonomous agent to:
1. Pay Telegraph's routed Intent endpoint (`POST /engine/v1/ask`) automatically via `@x402/fetch` + `@x402/evm` on Base Sepolia (`eip155:84532`).
2. Decode cryptographic `PAYMENT-RESPONSE` settlement receipts and track exact USD spend.
3. Fan out multiple Intents in parallel and trigger automatic second-opinion escalation on borderline confidence or cross-signal conflicts.

---

## 1. Install Dependencies

```bash
npm install @x402/fetch @x402/evm viem
```

## 2. Configure Your Base Sepolia Wallet

Create `.env.local` (never commit private keys):

```env
TELEGRAPH_BASE_URL=http://13.237.89.59:7044
EVM_PRIVATE_KEY=0xYOUR_BASE_SEPOLIA_PRIVATE_KEY
```

Fund that address with Base Sepolia (`eip155:84532`) USDC (`0x036CbD53842c5426634e7929541eC2318f3dCF7e`). Each routed Intent call on `POST /engine/v1/ask` costs `$0.01` (`10000` uUSDC).

## 3. Copy `lib/telegraph-x402.ts` & Run Parallel Intents

```ts
import { TelegraphX402Client, type IntentQuery } from "@/lib/telegraph-x402";

const client = new TelegraphX402Client();

const queries: IntentQuery[] = [
  {
    intent: "DOCUMENT_AUTHENTICITY_GENERAL",
    params: { document: "https://www.rfc-editor.org/rfc/rfc9110.txt" },
  },
  {
    intent: "SANCTIONS_SCREENING_MATCH_GENERAL",
    params: { name: "Stripe Inc" },
  },
  {
    intent: "CORPORATE_REGISTRY_LOOKUP_GENERAL",
    params: { company: "Stripe Inc", jurisdiction: "US" },
  },
  {
    intent: "URL_SAFE_GENERAL",
    params: { url: "https://stripe.com" },
  },
];

const audit = await client.buyIntentsParallel(queries);
console.log("Total Spend USD:", audit.totalSpendUsd);
console.log("Escalations:", audit.escalations.length);
```

## 4. How `PAYMENT-RESPONSE` Receipt Decoding Works

When `POST /engine/v1/ask` returns `402 Payment Required`, `@x402/fetch` signs an EIP-3009 USDC authorization via `registerExactEvmScheme(client, { signer: account, networks: ["eip155:84532"] })` and retries the request.

On `200 OK`, Telegraph attaches a base64-encoded `PAYMENT-RESPONSE` header. `decodePaymentReceipt()` decodes it via `decodePaymentResponseHeader(rawHeader)` from `@x402/fetch` to extract:
- `transaction` — Base Sepolia settlement tx hash
- `network` — `eip155:84532`
- `payer` — your wallet address
- `spendUsd` — exact USD cost parsed from the `402` `Payment-Required` header

## 5. Deterministic Second-Opinion Routing

`buyIntentsParallel()` inspects every primary response for:
- **Borderline confidence** (`confidence < 0.75`) or ambiguous verdicts (`Inconclusive`, `Suspicious`, `Unknown`)
- **Cross-signal conflicts** (e.g., document marked authentic while corporate registry reports entity inactive or sanctions reports a match)

When triggered, it automatically dispatches a follow-up paid x402 request with `exclude_miners`, `exclude_miner_ids`, and `rank: 2`, recording both the primary and second-opinion `served_rank`, `minerId`, and `PAYMENT-RESPONSE` receipts.
