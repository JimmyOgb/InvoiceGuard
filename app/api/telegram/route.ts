import { NextRequest, NextResponse } from "next/server";
import { webhookCallback } from "grammy";
import { createTelegramBot } from "@/lib/telegram-bot-core";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const bot = createTelegramBot();
    const handleUpdate = webhookCallback(bot, "std/http");
    return await handleUpdate(req);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Telegram webhook error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
