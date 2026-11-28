# InvoiceGuard

**Autonomous Pre-Payment Invoice & Vendor Compliance** built for **Telegraph Hackathon Season II** (Apps & Agents Track — **Mission 4: Legal Diligence** & **Mission 15: Consumer Automation**).

Zero mocks. Zero simulated payments. Every verification dispatches live parallel Intent calls to Telegraph's testnet node (`http://13.237.89.59:7044/engine/v1/ask`) via `@x402/fetch`, settles micro-payments in Base Sepolia USDC (`eip155:84532`), and produces a deterministic compliance verdict with decoded `PAYMENT-RESPONSE` receipts.

---

## Commercial Thesis & Target Missions

Accounts-payable teams and autonomous treasury agents lose billions annually to forged invoices, shell vendors, sanctioned counterparties, and phishing payment portals. **InvoiceGuard** gates every payout behind four real-time Telegraph intelligence primitives:

- **Mission 4 (Legal Diligence):** `DOCUMENT_AUTHENTICITY_GENERAL`, `CORPORATE_REGISTRY_LOOKUP_GENERAL`, `SANCTIONS_SCREENING_MATCH_GENERAL`
- **Mission 15 (Consumer & Workflow Automation):** `URL_SAFE_GENERAL`

---

## Architecture

```text
┌───────────────────────────┐       ┌───────────────────────────┐
│   Next.js Web Console     │       │   Telegram Bot (Grammy)   │
│   app/page.tsx            │       │   bot/telegram-bot.ts     │
│   PDF Dropzone / Form     │       │   /check & PDF Forward    │
└─────────────┬─────────────┘       └─────────────┬─────────────┘
              │                                   │
              ▼                                   │
┌───────────────────────────┐                     │
│  POST /api/verify         │                     │
│  lib/invoice-parser.ts    │◄────────────────────┘
└─────────────┬─────────────┘
              │  4 Parallel Intents + Second-Opinion Escalation
              ▼
┌───────────────────────────────────────────────────────────────┐
│  lib/telegraph-x402.ts (@x402/fetch + @x402/evm + viem)       │
│  POST http://13.237.89.59:7044/engine/v1/ask (eip155:84532)   │
└─────────────┬─────────────────────────────────────────────────┘
              │  Decoded PAYMENT-RESPONSE Receipts + Miner IDs
              ▼
┌───────────────────────────────────────────────────────────────┐
│  lib/policy-engine.ts                                         │
│  APPROVE_PAYMENT | HOLD_FOR_REVIEW | REJECT_HIGH_RISK         │
└───────────────────────────────────────────────────────────────┘
```

---

## Live Base Sepolia x402 Proof (`npm run verify:live`)

Executed against `http://13.237.89.59:7044` from payer `0xE4220c4b71877bb94EB173f467ef5c5557017085` on `eip155:84532`:

| Role | Intent | Miner ID | Spend (USD) | Base Sepolia Tx Hash |
|---|---|---|---:|---|
| Primary | `DOCUMENT_AUTHENTICITY_GENERAL` | `9002` (TxLens) | `$0.010000` | `0x15b9fd7a1e32f2d18640ea7c6f6df2ce36f1672fbf316bad3f13094bdc986095` |
| Primary | `SANCTIONS_SCREENING_MATCH_GENERAL` | `710637` (Sanctions Name Evidence) | `$0.010000` | `0x15b9fd7a1e32f2d18640ea7c6f6df2ce36f1672fbf316bad3f13094bdc986095` |
| Primary | `CORPORATE_REGISTRY_LOOKUP_GENERAL` | `9002` (TxLens) | `$0.010000` | `0xe2c7bb808078936dea0702b9e36afaa79f22c9c89d2768a603dd6cd7c099a857` |
| Primary | `URL_SAFE_GENERAL` | `771353` (GuardWire Source-Backed URL Safety) | `$0.010000` | `0xb5c9a989f53646d057770f724f1a55bda0b0e9ff1e4c1061a02789c54c9e46b2` |
| 2nd Opinion | `DOCUMENT_AUTHENTICITY_GENERAL` | `9002` (TxLens) | `$0.010000` | `0x49e0117545c5a5728c041932be80f4a99d7bedd85998deeb2defb878911646c6` |
| 2nd Opinion | `SANCTIONS_SCREENING_MATCH_GENERAL` | `710637` (Sanctions Name Evidence) | `$0.010000` | `0x8e86bf7fac18e22a1b93d076c9b6e989dd3a6d13379d57a123ab3525d8c2eadc` |
| 2nd Opinion | `URL_SAFE_GENERAL` | `771353` (GuardWire Source-Backed URL Safety) | `$0.010000` | `0x82886150a10a665d7df02744e5c7b5ca26139988c6152d7953aaa151be98dc2c` |

**Total:** 7 live x402 requests · **$0.070000 USD**

---

## One-Command Judge Verification

```bash
cp .env.example .env.local
# Add a Base Sepolia USDC-funded EVM_PRIVATE_KEY to .env.local
npm install
npm run verify:live
```

To run the web console or Telegram bot:

```bash
npm run dev   # Next.js web console on http://localhost:3000
npm run bot   # Grammy Telegram bot (requires TELEGRAM_BOT_TOKEN in .env.local)
```

See [TUTORIAL.md](TUTORIAL.md) for a 10-minute integration guide for builders.
