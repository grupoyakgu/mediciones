const LINKEDIN_API_BASE = 'https://api.linkedin.com/v2';

export interface LinkedInPostResult {
  success: boolean;
  postId?: string;
  url?: string;
  error?: string;
}

type MediaType = 'IMAGE' | 'VIDEO';

interface MediaUpload {
  buffer: Buffer;
  mimeType: string;
  mediaType: MediaType;
}

function buildAuthorUrn(authorId: string): string {
  if (authorId.startsWith('urn:li:')) return authorId;
  if (authorId.startsWith('organization:')) return `urn:li:${authorId}`;
  return `urn:li:person:${authorId}`;
}

async function registerUpload(token: string, authorUrn: string, mediaType: MediaType): Promise<{ uploadUrl: string; asset: string }> {
  const recipe = mediaType === 'IMAGE'
    ? 'urn:li:digitalmediaRecipe:feedshare-image'
    : 'urn:li:digitalmediaRecipe:feedshare-video';

  const res = await fetch(`${LINKEDIN_API_BASE}/assets?action=registerUpload`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Restli-Protocol-Version': '2.0.0',
    },
    body: JSON.stringify({
      registerUploadRequest: {
        owner: authorUrn,
        recipes: [recipe],
        serviceRelationships: [{ identifier: 'urn:li:userGeneratedContent', relationshipType: 'OWNER' }],
      },
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`LinkedIn registerUpload failed ${res.status}: ${err}`);
  }

  const data = await res.json();
  const uploadUrl: string = data.value.uploadMechanism['com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest'].uploadUrl;
  const asset: string = data.value.asset;
  return { uploadUrl, asset };
}

async function uploadMedia(uploadUrl: string, buffer: Buffer, mimeType: string): Promise<void> {
  const res = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': mimeType },
    body: buffer,
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`LinkedIn media upload failed ${res.status}: ${err}`);
  }
}

export async function postToLinkedIn(text: string, media?: MediaUpload): Promise<LinkedInPostResult> {
  const token = process.env.LINKEDIN_ACCESS_TOKEN;
  const authorId = process.env.LINKEDIN_AUTHOR_ID;

  if (!token || !authorId) {
    return { success: false, error: 'LINKEDIN_ACCESS_TOKEN or LINKEDIN_AUTHOR_ID not configured.' };
  }

  const authorUrn = buildAuthorUrn(authorId);

  let shareMediaCategory: string;
  let mediaElements: object[] | undefined;

  if (media) {
    try {
      const { uploadUrl, asset } = await registerUpload(token, authorUrn, media.mediaType);
      await uploadMedia(uploadUrl, media.buffer, media.mimeType);
      shareMediaCategory = media.mediaType;
      mediaElements = [{ status: 'READY', media: asset }];
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  } else {
    shareMediaCategory = 'NONE';
  }

  const shareContent: Record<string, unknown> = {
    shareCommentary: { text },
    shareMediaCategory,
  };
  if (mediaElements) shareContent.media = mediaElements;

  const res = await fetch(`${LINKEDIN_API_BASE}/ugcPosts`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Restli-Protocol-Version': '2.0.0',
    },
    body: JSON.stringify({
      author: authorUrn,
      lifecycleState: 'PUBLISHED',
      specificContent: { 'com.linkedin.ugc.ShareContent': shareContent },
      visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' },
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    return { success: false, error: `LinkedIn API error ${res.status}: ${err}` };
  }

  const postId = res.headers.get('x-restli-id') ?? undefined;
  const url = postId ? `https://www.linkedin.com/feed/update/${postId}/` : undefined;

  return { success: true, postId, url };
}
