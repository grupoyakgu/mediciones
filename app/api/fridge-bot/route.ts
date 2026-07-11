import { NextRequest, NextResponse } from 'next/server';
import { chat, clearHistory } from '@/lib/fridge-agent';
import { TelegramClient } from '@/lib/telegram';

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  let chatId: number | undefined;
  const telegram = new TelegramClient(process.env.FRIDGE_BOT_TOKEN);

  try {
    const body = await req.json();
    const message = body?.message;
    chatId = message?.chat?.id;
    const text: string | undefined = message?.text?.trim();

    if (!chatId || !text) return NextResponse.json({ ok: true });

    if (text === '/start' || text === '/help') {
      await telegram.sendMessage(chatId,
        `👋 סוכן חיפוש מקררים\n\nספר לי מה אתה מחפש - נפח, מידות, תקציב, מותג מועדף ותכונות חשובות (No Frost, דיספנסר מים וכו') ואני אמצא עבורך אפשרויות מתאימות.\n\n/reset — איפוס שיחה`
      );
      return NextResponse.json({ ok: true });
    }

    if (text === '/reset') {
      clearHistory(chatId);
      await telegram.sendMessage(chatId, '🔄 השיחה אופסה.');
      return NextResponse.json({ ok: true });
    }

    const reply = await chat(chatId, text);
    await telegram.sendMessage(chatId, reply);
  } catch (err: unknown) {
    console.error('[fridge-bot] error:', err);
    if (chatId) {
      try {
        const msg = err instanceof Error ? err.message : String(err);
        const userMsg = msg.includes('credit balance is too low')
          ? '⚠️ השירות אינו זמין כרגע (בעיית חיוב). נסה שוב מאוחר יותר.'
          : msg.includes('timed out')
          ? '⏱ הבקשה ארכה זמן רב מדי. נסה לנסח שאלה פשוטה יותר.'
          : '❌ משהו השתבש. נסה שוב.';
        await telegram.sendMessage(chatId, userMsg);
      } catch { /* ignore secondary error */ }
    }
  }

  return NextResponse.json({ ok: true });
}
