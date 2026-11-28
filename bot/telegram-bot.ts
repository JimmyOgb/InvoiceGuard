import "dotenv/config";
import { config as loadEnv } from "dotenv";
import path from "node:path";
import { createTelegramBot } from "../lib/telegram-bot-core";

loadEnv({ path: path.resolve(process.cwd(), ".env.local") });

const bot = createTelegramBot();
console.log("[InvoiceGuard Bot] Starting Grammy long-polling bot...");
bot.start();
