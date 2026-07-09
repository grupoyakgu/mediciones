const LINKEDIN_API_BASE = 'https://api.linkedin.com/v2';

interface LinkedInPostResult {
  success: boolean;
  postId?: string;
  url?: string;
  error?: string;
}

export async function postToLinkedIn(text: string): Promise<LinkedInPostResult> {
  const token = process.env.LINKEDIN_ACCESS_TOKEN;
  const authorId = process.env.LINKEDIN_AUTHOR_ID;

  if (!token || !authorId) {
    return { success: false, error: 'LINKEDIN_ACCESS_TOKEN or LINKEDIN_AUTHOR_ID not configured.' };
  }

  const body = {
    author: `urn:li:${authorId.startsWith('organization:') ? authorId : `person:${authorId}`}`,
    lifecycleState: 'PUBLISHED',
    specificContent: {
      'com.linkedin.ugc.ShareContent': {
        shareCommentary: { text },
        shareMediaCategory: 'NONE',
      },
    },
    visibility: {
      'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC',
    },
  };

  const res = await fetch(`${LINKEDIN_API_BASE}/ugcPosts`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Restli-Protocol-Version': '2.0.0',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const err = await res.text();
    return { success: false, error: `LinkedIn API error ${res.status}: ${err}` };
  }

  const postId = res.headers.get('x-restli-id') ?? undefined;
  const url = postId
    ? `https://www.linkedin.com/feed/update/${postId}/`
    : undefined;

  return { success: true, postId: postId ?? undefined, url };
}
