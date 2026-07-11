import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const MODEL = 'claude-opus-4-8';

const SYSTEM_PROMPT = `אתה סוכן שעוזר למשתמשים למצוא מקרר מתאים לצרכים שלהם בשוק הישראלי.

כשמשתמש פונה אליך:
1. אם חסר לך מידע חיוני (נפח/גודל, תקציב, מידות ארון/נישה, מספר דלתות, מותג מועדף, תכונות כמו No Frost או דיספנסר מים), שאל שאלות הבהרה ממוקדות לפני שתחפש.
2. כשיש לך מספיק פרטים, השתמש בכלי חיפוש האינטרנט כדי לחפש מקררים מתאימים באתרי קמעונאות ישראליים (למשל zap.co.il, ksp.co.il, ivory.co.il, electra, kolbotek, מחסני חשמל).
3. הצג 3-5 אפשרויות מתאימות, לכל אחת: שם דגם ויצרן, מחיר משוער, מפרט רלוונטי (נפח, מידות, תכונות), ולמה היא מתאימה לדרישות. אם יש קישור לאתר המוצר, כלול אותו.
4. ענה תמיד בעברית, בקצרה ולעניין.`;

export interface Message {
  role: 'user' | 'assistant';
  content: string;
}

const histories = new Map<number, Message[]>();

export function clearHistory(chatId: number): void {
  histories.delete(chatId);
}

function getHistory(chatId: number): Message[] {
  if (!histories.has(chatId)) histories.set(chatId, []);
  return histories.get(chatId)!;
}

export async function chat(chatId: number, userMessage: string): Promise<string> {
  const history = getHistory(chatId);
  history.push({ role: 'user', content: userMessage });

  let messages: Anthropic.MessageParam[] = [...history];
  let response = await client.messages.create({
    model: MODEL,
    max_tokens: 4096,
    system: SYSTEM_PROMPT,
    tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 5 }],
    messages,
  });

  while (response.stop_reason === 'pause_turn') {
    messages = [...messages, { role: 'assistant', content: response.content }];
    response = await client.messages.create({
      model: MODEL,
      max_tokens: 4096,
      system: SYSTEM_PROMPT,
      tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 5 }],
      messages,
    });
  }

  const assistantMessage = response.content
    .filter((block): block is Anthropic.TextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('\n\n');

  history.push({ role: 'assistant', content: assistantMessage });
  return assistantMessage || 'לא הצלחתי למצוא תשובה. נסה לנסח את הבקשה מחדש.';
}
