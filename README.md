# InvoiceGuard

**Pre-Payment Vendor & Invoice Verification Gate powered by Telegraph Protocol x402 micropayments.**

Built for **Telegraph Hackathon Season II** (Apps & Agents Track — **Mission 4: Legal Diligence** & **Mission 15: Consumer Automation**). Zero mocks, zero simulated payments, and zero hardcoded verdicts: every verification executes live parallel Intent calls against Telegraph's testnet node, settles micro-payments in Base Sepolia USDC (`eip155:84532`) via `@x402/fetch`, and produces a deterministic compliance verdict with decoded `PAYMENT-RESPONSE` receipts.

- **Live Web App:** [https://invoiceguard-amber.vercel.app](https://invoiceguard-amber.vercel.app)
- **Telegram Bot:** `@Jimmyogb_bot` (24/7 Vercel Webhook at `https://invoiceguard-amber.vercel.app/api/telegram`)
- **Builder Guide:** [TUTORIAL.md](TUTORIAL.md) — *How to Chain Telegraph x402 Intents with Verifiable Receipts in 10 Minutes*

---

## The Problem It Solves (Commercial Thesis)

B2B invoice fraud, spoofed vendor domains, altered payment portals, and sanctioned counterparties cost freelancers, agencies, and small businesses thousands of dollars per wire transfer. Traditional vendor diligence is either:
- **Too slow and manual** (checking corporate registries, sanctions lists, and domain reputation across separate tools), or
- **Prone to single-LLM hallucination** (asking a generic chatbot whether an invoice or company is legitimate without live registry or threat-feed grounding).

**Unit Economics & ROI:** InvoiceGuard spends **$0.04–$0.07 USDC** in live Telegraph x402 micropayments per invoice check to prevent a **$500–$5,000+** fraudulent payout—turning institutional-grade pre-payment diligence into a sub-minute, cryptographically auditable gate.

### Season II Mission Alignment
- **Mission 4 (Legal Diligence):** `DOCUMENT_AUTHENTICITY_GENERAL`, `CORPORATE_REGISTRY_LOOKUP_GENERAL`, and `SANCTIONS_SCREENING_MATCH_GENERAL`
- **Mission 15 (Consumer Automation):** `URL_SAFE_GENERAL` + zero-friction PDF upload and Telegram workflow automation

---

## How It Works (Architecture & Telegraph Integration)

```text
┌─────────────────────────────┐       ┌─────────────────────────────┐
│  Web Audit Console          │       │  Telegram Bot (@Jimmyogb_bot)│
│  app/page.tsx               │       │  24/7 Webhook / Local Poll  │
│  PDF Dropzone & Intake Form │       │  /check & PDF Forwarding    │
└──────────────┬──────────────┘       └──────────────┬──────────────┘
               │                                     │
               ▼                                     ▼
┌─────────────────────────────┐       ┌─────────────────────────────┐
│  POST /api/verify           │       │  POST /api/telegram         │
│  app/api/verify/route.ts    │       │  app/api/telegram/route.ts  │
│  (maxDuration = 60s)        │       │  (maxDuration = 60s)        │
└──────────────┬──────────────┘       └──────────────┬──────────────┘
               │                                     │
               └──────────────┬──────────────────────┘
                              ▼
               ┌─────────────────────────────┐
               │  lib/invoice-parser.ts      │
               │  pdf-parse + SHA-256 Digest │
               └──────────────┬──────────────┘
                              │
                              ▼
┌───────────────────────────────────────────────────────────────────┐
│  lib/telegraph-x402.ts (@x402/fetch + @x402/evm + viem)           │
│  4 Parallel Intents -> POST http://13.237.89.59:7044/engine/v1/ask│
│  • Base Sepolia USDC (eip155:84532) auto-settlement               │
│  • Automatic Second-Opinion Escalation + servedRank tracking      │
│  • Cryptographic PAYMENT-RESPONSE header decoding                 │
└─────────────────────────────┬─────────────────────────────────────┘
                              │
                              ▼
┌───────────────────────────────────────────────────────────────────┐
│  lib/policy-engine.ts (Deterministic Rules Engine)                │
│  APPROVE_PAYMENT  |  HOLD_FOR_REVIEW  |  REJECT_HIGH_RISK         │
│  Rule-by-rule reasoning, Risk Score (0-100), & Audit Certificate  │
└───────────────────────────────────────────────────────────────────┘
```

### 4 Parallel Live Telegraph Intents
Every check dispatches four concurrent `POST /engine/v1/ask` requests to `http://13.237.89.59:7044` ($0.01 USDC per call on `eip155:84532`):
1. **`DOCUMENT_AUTHENTICITY_GENERAL`** — Validates document provenance, signatures, and integrity (`document`).
2. **`SANCTIONS_SCREENING_MATCH_GENERAL`** — Screens counterparty against OFAC, EU, and UN consolidated sanctions lists (`name`).
3. **`CORPORATE_REGISTRY_LOOKUP_GENERAL`** — Verifies active incorporation status, registration ID, and legal name (`company`, `jurisdiction`).
4. **`URL_SAFE_GENERAL`** — Checks the vendor's website/payment portal against live threat feeds and phishing blocklists (`url`).

### Automatic Second-Opinion Escalation
In `lib/telegraph-x402.ts`, `buyIntentsParallel()` automatically triggers a paid second-opinion follow-up (passing `exclude_miners`, `exclude_miner_ids`, and `rank: 2`, while recording `servedRank`) whenever:
- A Miner returns **borderline confidence** (`< 0.75`),
- A verdict is **ambiguous** (`Inconclusive`, `Suspicious`, or `Unknown`), or
- **Cross-signal conflicts** occur (e.g., document marked authentic while corporate registry reports the entity inactive or sanctions reports a hit).

### Deterministic Policy Engine (`lib/policy-engine.ts`)
Rather than letting an LLM guess a final decision, `evaluateInvoicePolicy()` applies strict deterministic rules across all four Intents and any second-opinion results:
- **`REJECT_HIGH_RISK`**: Triggered if any sanctions match (`matched === true` or `match_score >= 0.75`), malicious URL (`verdict === "Malicious"` or `detections > 0`), dissolved/inactive corporate entity (`active === false`), or forged document (`authentic === false`).
- **`HOLD_FOR_REVIEW`**: Triggered if any check is inconclusive/unconfirmed, fuzzy sanctions near-match (`0.40 <= match_score < 0.75`), suspicious/unknown URL, or unresolved cross-signal conflict.
- **`APPROVE_PAYMENT`**: Issued only when all four compliance rules pass cleanly with zero unresolved conflicts.

---

## How to Use the App (Both Surfaces)

### A. Web Audit Console ([https://invoiceguard-amber.vercel.app](https://invoiceguard-amber.vercel.app))
1. **Submit an Invoice:** Drag and drop any `.pdf` invoice into the intake dropzone (parsed server-side via `pdf-parse` with SHA-256 hashing to extract vendor name, jurisdiction, URL, invoice #, and amount) **or** fill in the vendor fields manually.
2. **Watch Parallel Execution:** The live stepper tracks all four Telegraph Intents executing concurrently, displaying each Miner ID, `servedRank` (`#1`, `#2`, etc.), latency, per-call USD spend, and a **Second-Opinion Escalation** badge if triggered.
3. **Inspect & Export the Audit Certificate:** Review the `APPROVE PAYMENT` / `HOLD FOR REVIEW` / `REJECT HIGH RISK` verdict, risk score (`0–100`), rule-by-rule breakdown, and expandable raw `PAYMENT-RESPONSE` receipts. Export the bundle with **Download Certificate (JSON)** or **Print / Save PDF**.

### B. Telegram Bot (`@Jimmyogb_bot` — 24/7 Live Webhook)
Powered by the shared `lib/telegram-bot-core.ts` handler running on Vercel (`/api/telegram`):
- **`/start` or `/help`** — Displays usage instructions and live examples.
- **`/check <company> | <jurisdiction> | <url>`** — Runs all 4 live Telegraph x402 Intents for a vendor on demand.
  - Example: `/check Stripe Inc | US | https://stripe.com`
- **Forward or Upload a PDF Invoice** — Send any `.pdf` invoice directly in chat. The bot downloads the file, parses vendor metadata via `parseInvoicePdf()`, executes the parallel x402 checks, and replies with the `APPROVE / HOLD / REJECT` verdict, Miner IDs, exact USD spend, and Base Sepolia transaction hashes.

> **Webhook vs. Local Polling:** In production, Vercel serves Telegram updates 24/7 via `POST /api/telegram`. For local development without a public URL, `npm run bot` runs the exact same handlers in Grammy long-polling mode (`bot/telegram-bot.ts`).

---

## Live Base Sepolia x402 Proof Table

Captured verbatim from `npm run verify:live` against `http://13.237.89.59:7044` (payer `0xE4220c4b71877bb94EB173f467ef5c5557017085`, network `eip155:84532`):

| Role | Intent | Miner ID | Latency | Spend (USD) | Base Sepolia Tx Hash |
|---|---|---|---:|---:|---|
| Primary | `DOCUMENT_AUTHENTICITY_GENERAL` | `9002` (TxLens) | 24.2s | `$0.010000` | `0x15b9fd7a1e32f2d18640ea7c6f6df2ce36f1672fbf316bad3f13094bdc986095` |
| Primary | `SANCTIONS_SCREENING_MATCH_GENERAL` | `710637` (Sanctions Name Evidence) | 20.8s | `$0.010000` | `0x15b9fd7a1e32f2d18640ea7c6f6df2ce36f1672fbf316bad3f13094bdc986095` |
| Primary | `CORPORATE_REGISTRY_LOOKUP_GENERAL` | `9002` (TxLens) | 20.7s | `$0.010000` | `0xe2c7bb808078936dea0702b9e36afaa79f22c9c89d2768a603dd6cd7c099a857` |
| Primary | `URL_SAFE_GENERAL` | `771353` (GuardWire Source-Backed URL Safety) | 15.4s | `$0.010000` | `0xb5c9a989f53646d057770f724f1a55bda0b0e9ff1e4c1061a02789c54c9e46b2` |
| 2nd Opinion | `DOCUMENT_AUTHENTICITY_GENERAL` | `9002` (TxLens) | 17.0s | `$0.010000` | `0x49e0117545c5a5728c041932be80f4a99d7bedd85998deeb2defb878911646c6` |
| 2nd Opinion | `SANCTIONS_SCREENING_MATCH_GENERAL` | `710637` (Sanctions Name Evidence) | 22.8s | `$0.010000` | `0x8e86bf7fac18e22a1b93d076c9b6e989dd3a6d13379d57a123ab3525d8c2eadc` |
| 2nd Opinion | `URL_SAFE_GENERAL` | `771353` (GuardWire Source-Backed URL Safety) | 27.8s | `$0.010000` | `0x82886150a10a665d7df02744e5c7b5ca26139988c6152d7953aaa151be98dc2c` |

**Total:** 7 live x402 requests · **$0.070000 USD**

---

## Judge Quick-Start & Local Setup

### 1. Environment Variables
Copy `.env.example` to `.env.local` (never commit `.env.local`):

| Variable | Required | Description |
|---|---|---|
| `EVM_PRIVATE_KEY` | Yes | `0x`-prefixed EVM private key funded with Base Sepolia (`eip155:84532`) USDC. Get testnet USDC from the [Circle Testnet Faucet](https://faucet.circle.com/). |
| `TELEGRAPH_BASE_URL` | Yes | Telegraph Engine endpoint (`http://13.237.89.59:7044`). |
| `TELEGRAM_BOT_TOKEN` | Optional | Bot token from `@BotFather` (required only for `npm run bot` or `/api/telegram`). |

### 2. One-Command Live x402 Verification
```bash
npm install
npm run verify:live
```
Executes real parallel x402 purchases against `http://13.237.89.59:7044/engine/v1/ask` and prints decoded `PAYMENT-RESPONSE` receipts, Miner IDs, and exact USD spend.

### 3. Run Locally & Register Webhook
```bash
npm run dev     # Start Next.js web console at http://localhost:3000
npm run build   # Production build verification
npm run bot     # Start local Grammy long-polling Telegram bot
```

To bind your deployed Vercel webhook to Telegram:
```bash
curl "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook?url=https://<YOUR_VERCEL_DOMAIN>/api/telegram"
```

---

## Failure-Case Tests ("Break It")

Reviewers can test three deterministic failure & guardrail paths against the live production endpoint:

### 1. Input Validation Error (`HTTP 400`)
Missing required `vendorName` or `vendorUrl`:
```bash
curl -i -X POST https://invoiceguard-amber.vercel.app/api/verify \
  -H "Content-Type: application/json" \
  -d '{"vendorName":"","vendorUrl":""}'
```
Expected: `HTTP/1.1 400 Bad Request` with `{"error":"vendorName and vendorUrl are required."}`.

### 2. High-Risk / Unverified Document Verdict (`REJECT_HIGH_RISK`)
Submitting an unverifiable document URL or flagged counterparty triggers the deterministic policy gate:
```bash
curl -s -X POST https://invoiceguard-amber.vercel.app/api/verify \
  -H "Content-Type: application/json" \
  -d '{"vendorName":"Stripe Inc","jurisdiction":"US","vendorUrl":"https://stripe.com","document":"https://www.rfc-editor.org/rfc/rfc9110.txt"}'
```
Expected: `verdict: "REJECT_HIGH_RISK"` (because `DOCUMENT_AUTHENTICITY_GENERAL` returns `authentic: false, verdict: "Inconclusive"` when given only a raw URL without a signed invoice artifact), with `rules`, `totalSpendUsd`, and decoded Base Sepolia `PAYMENT-RESPONSE` receipts.

### 3. Hard x402 Spending-Cap Refusal (`HTTP 422`)
`lib/telegraph-x402.ts` enforces hard spending caps (`maxCostPerCallUsd = $0.05`, `maxAuditSpendUsd = $0.15`) **before** signing any EIP-3009 payment authorization. Setting `maxAuditSpendUsd` below the 4-call cost (`0.01`) aborts safely before signing:
```bash
curl -i -X POST https://invoiceguard-amber.vercel.app/api/verify \
  -H "Content-Type: application/json" \
  -d '{"vendorName":"Stripe Inc","jurisdiction":"US","vendorUrl":"https://stripe.com","maxAuditSpendUsd":0.01}'
```
Expected: `HTTP/1.1 422 Unprocessable Entity` with `x402 spend guard: projected audit spend ... exceeds maxAuditSpendUsd ($0.01)`.

---

## Commercial Summary (Section 08)

1. **Who is it for?** Freelancers, agencies, SMB finance teams, and autonomous treasury agents paying new or infrequent B2B vendors ($500–$5,000+ wires) who face recurring invoice-fraud and vendor-spoofing risk.
2. **What does it improve?** Replaces slow manual checks across separate registries/blocklists and hallucination-prone single-LLM prompts with parallel, ranked Telegraph intelligence and deterministic policy rules.
3. **What does it do today?** Accepts a PDF invoice or vendor metadata via the Web Audit Console or `@Jimmyogb_bot` on Telegram, executes 4 live Telegraph x402 Intents on Base Sepolia (`eip155:84532`) with automatic second-opinion escalation and hard USD spend caps, and outputs an exportable `APPROVE_PAYMENT` / `HOLD_FOR_REVIEW` / `REJECT_HIGH_RISK` certificate with `PAYMENT-RESPONSE` receipts.
4. **Why would someone adopt it?** $0.04–$0.07 USDC per audit (capped at $0.15) is negligible compared to a single fraudulent wire, and the zero-friction Telegram bot fits directly into existing approval chats.
5. **How can someone try it?** Open [https://invoiceguard-amber.vercel.app](https://invoiceguard-amber.vercel.app), message `@Jimmyogb_bot` on Telegram (`/check Stripe Inc | US | https://stripe.com` or upload a PDF), or run `npm run verify:live` locally.

---

## Known Limitations & Testnet Disclosure

- **Testnet Network:** All live payments and receipts currently settle in **Base Sepolia testnet USDC** (`eip155:84532`) against Telegraph's Season II testnet node (`http://13.237.89.59:7044`). Testnet usage is not mainnet production volume.
- **Single-Ranked Miner Availability on Testnet:** `lib/telegraph-x402.ts` sends `exclude_miners`, `exclude_miner_ids`, and `rank: 2` on second-opinion escalations and records `servedRank`. When only one ranked Miner is active on testnet for a given Intent, Telegraph routes to that Miner again (`servedRank: 1`).
- **Spending Caps:** Hard defaults (`$0.05/call`, `$0.15/audit`) protect the server wallet from runaway quotes; audits requiring >15 calls will abort with `HTTP 422`.
- **PDF Parsing in Serverless:** `lib/invoice-parser.ts` uses `pdf-parse` with a pure-JS uncompressed stream fallback when serverless `pdfjs` workers are unavailable; scanned image-only PDFs without embedded text require manual field entry.
- **License:** [MIT](LICENSE)
