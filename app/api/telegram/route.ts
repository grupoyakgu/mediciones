import { NextRequest, NextResponse } from 'next/server';
import { chat, clearHistory, setActiveProject, getActiveProject, listAllProjects, findProjectByName } from '@/lib/agent';
import { TelegramClient } from '@/lib/telegram';
import { postToLinkedIn } from '@/lib/linkedin-poster';
import { enqueueLinkedInPost } from '@/lib/linkedin-queue';

export const maxDuration = 60;

// Download a file from Telegram's servers and return it as a Buffer
async function downloadTelegramFile(fileId: string): Promise<{ buffer: Buffer; mimeType: string; mediaType: 'IMAGE' | 'VIDEO' } | null> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return null;

  const infoRes = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${fileId}`);
  const info = await infoRes.json();
  if (!info.ok) return null;

  const filePath: string = info.result.file_path;
  const fileRes = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`);
  if (!fileRes.ok) return null;

  const buffer = Buffer.from(await fileRes.arrayBuffer());
  const isVideo = filePath.endsWith('.mp4') || filePath.includes('video');
  const mimeType = isVideo ? 'video/mp4' : 'image/jpeg';
  const mediaType = isVideo ? 'VIDEO' : 'IMAGE';

  return { buffer, mimeType, mediaType };
}

export async function POST(req: NextRequest) {
  let chatId: number | undefined;
  const telegram = new TelegramClient();

  try {
    const body = await req.json();
    const message = body?.message;
    chatId = message?.chat?.id;

    if (!chatId) return NextResponse.json({ ok: true });

    const text: string | undefined = message?.text?.trim();
    const caption: string | undefined = message?.caption?.trim();

    // Detect media attachments
    const photo = message?.photo;
    const video = message?.video;
    const hasMedia = photo || video;

    // Handle /post linkedin via text command
    if (text?.startsWith('/post linkedin ')) {
      const content = text.slice('/post linkedin '.length).trim();
      if (!content) {
        await telegram.sendMessage(chatId, '❌ Usage: /post linkedin <your message>');
        return NextResponse.json({ ok: true });
      }
      await telegram.sendMessage(chatId, '⏳ Posting to LinkedIn...');
      const result = await postToLinkedIn(content);
      if (result.success) {
        await telegram.sendMessage(chatId, result.url ? `✅ Posted to LinkedIn!\n\n${result.url}` : '✅ Posted to LinkedIn!');
      } else {
        await telegram.sendMessage(chatId, `❌ Failed to post: ${result.error}`);
      }
      return NextResponse.json({ ok: true });
    }

    // Handle media message with caption starting with /post linkedin
    if (hasMedia && caption?.startsWith('/post linkedin')) {
      const content = caption.replace('/post linkedin', '').trim();

      let fileId: string;
      let mediaType: 'IMAGE' | 'VIDEO';
      if (photo) {
        fileId = photo[photo.length - 1].file_id;
        mediaType = 'IMAGE';
      } else {
        fileId = video.file_id;
        mediaType = 'VIDEO';
      }

      // Videos go through background queue (may exceed 60s timeout)
      if (mediaType === 'VIDEO') {
        await telegram.sendMessage(chatId, '⏳ Queuing video upload to LinkedIn... I\'ll notify you when it\'s posted.');
        const jobId = await enqueueLinkedInPost(chatId, content, fileId, 'VIDEO');
        const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? `https://${req.headers.get('host')}`;
        // Fire and forget — we respond to Telegram immediately
        fetch(`${baseUrl}/api/linkedin/process`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-internal-secret': process.env.INTERNAL_SECRET ?? '',
          },
          body: JSON.stringify({ jobId }),
        }).catch(() => {});
        return NextResponse.json({ ok: true });
      }

      // Images are small enough to handle inline
      await telegram.sendMessage(chatId, '⏳ Uploading image and posting to LinkedIn...');
      const mediaFile = await downloadTelegramFile(fileId);
      if (!mediaFile) {
        await telegram.sendMessage(chatId, '❌ Failed to download image from Telegram.');
        return NextResponse.json({ ok: true });
      }

      const result = await postToLinkedIn(content, mediaFile);
      if (result.success) {
        await telegram.sendMessage(chatId, result.url ? `✅ Posted to LinkedIn!\n\n${result.url}` : '✅ Posted to LinkedIn!');
      } else {
        await telegram.sendMessage(chatId, `❌ Failed to post: ${result.error}`);
      }
      return NextResponse.json({ ok: true });
    }

    // All other commands require text
    if (!text) return NextResponse.json({ ok: true });

    if (text === '/start' || text === '/help') {
      await telegram.sendMessage(chatId,
        `👋 MEDICIONES AGENT\n\nCommands:\n/project list — list all projects\n/project <name> — select a project\n/reset — clear conversation\n/post linkedin <message> — post text to LinkedIn\n\nTo post with media: send a photo or video with caption:\n/post linkedin <your message>\n\nOnce a project is selected, ask me anything about its BOQ or invoices!`
      );
      return NextResponse.json({ ok: true });
    }

    if (text === '/reset') {
      clearHistory(chatId);
      await telegram.sendMessage(chatId, '🔄 Conversation reset. No active project.');
      return NextResponse.json({ ok: true });
    }

    if (text === '/project list') {
      const projects = await listAllProjects();
      if (projects.length === 0) {
        await telegram.sendMessage(chatId, 'No projects found.');
      } else {
        const list = projects.map((p) => `• ${p.name}`).join('\n');
        await telegram.sendMessage(chatId, `📁 Projects:\n${list}\n\nUse /project <name> to select one.`);
      }
      return NextResponse.json({ ok: true });
    }

    if (text.startsWith('/project ')) {
      const name = text.slice('/project '.length).trim();
      const project = await findProjectByName(name);
      if (!project) {
        await telegram.sendMessage(chatId, `❌ No project found matching "${name}". Use /project list to see all projects.`);
      } else {
        setActiveProject(chatId, project);
        await telegram.sendMessage(chatId, `✅ Active project set to: ${project.name}\n\nYou can now ask me questions about this project's BOQ, budget, and invoices.`);
      }
      return NextResponse.json({ ok: true });
    }

    const active = getActiveProject(chatId);
    if (!active && !text.startsWith('/')) {
      await telegram.sendMessage(chatId, `No project selected. Use /project list to see projects, then /project <name> to select one.`);
      return NextResponse.json({ ok: true });
    }

    const reply = await chat(chatId, text);
    await telegram.sendMessage(chatId, reply);
  } catch (err: unknown) {
    console.error('[telegram] error:', err);
    if (chatId) {
      try {
        const msg = err instanceof Error ? err.message : String(err);
        const userMsg = msg.includes('credit balance is too low')
          ? '⚠️ The AI service is temporarily unavailable (billing issue). Please try again later.'
          : msg.includes('timed out')
          ? '⏱ Request timed out. Try asking a simpler question or select a smaller project.'
          : '❌ Something went wrong. Please try again.';
        await telegram.sendMessage(chatId, userMsg);
      } catch { /* ignore secondary error */ }
    }
  }

  return NextResponse.json({ ok: true });
}
