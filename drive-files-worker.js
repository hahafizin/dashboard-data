/**
 * Cloudflare Worker: safely list one public Google Drive folder tree.
 * Set these in Workers & Pages > Settings > Variables and Secrets:
 *   Secret: GOOGLE_DRIVE_API_KEY
 *   Variable: ROOT_FOLDER_ID
 *   Variable: ALLOWED_ORIGIN (for example https://hahafizin.github.io)
 */
export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowedOrigin = env.ALLOWED_ORIGIN || '';
    const cors = {
      'Access-Control-Allow-Origin': origin === allowedOrigin ? origin : 'null',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Accept',
      'Vary': 'Origin'
    };

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET' || new URL(request.url).pathname !== '/api/files') {
      return json({ error: 'Not found' }, 404, cors);
    }
    if (!origin || origin !== allowedOrigin) return json({ error: 'Origin not allowed' }, 403, cors);
    if (!env.GOOGLE_DRIVE_API_KEY || !env.ROOT_FOLDER_ID) {
      return json({ error: 'Worker configuration is incomplete' }, 500, cors);
    }

    try {
      const root = await driveGet(env.ROOT_FOLDER_ID, env.GOOGLE_DRIVE_API_KEY);
      const items = [{ id: root.id, name: root.name, mimeType: root.mimeType, parentId: null }];
      const queue = [{ id: root.id, depth: 0 }];
      const visited = new Set([root.id]);

      while (queue.length) {
        const current = queue.shift();
        if (current.depth > 12) continue;
        const children = await driveList(current.id, env.GOOGLE_DRIVE_API_KEY);
        for (const file of children) {
          const item = {
            id: file.id,
            name: file.name,
            mimeType: file.mimeType,
            parentId: current.id
          };
          items.push(item);
          if (file.mimeType === 'application/vnd.google-apps.folder' && !visited.has(file.id)) {
            visited.add(file.id);
            queue.push({ id: file.id, depth: current.depth + 1 });
          }
          if (items.length >= 5000) break;
        }
        if (items.length >= 5000) break;
      }

      return json({ rootId: root.id, items }, 200, {
        ...cors,
        'Cache-Control': 'public, max-age=60'
      });
    } catch (error) {
      return json({ error: 'Could not read the public Drive folder', detail: error.message }, 502, cors);
    }
  }
};

async function driveGet(fileId, apiKey) {
  const url = new URL(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`);
  url.searchParams.set('key', apiKey);
  url.searchParams.set('fields', 'id,name,mimeType');
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Drive API ${response.status}`);
  return response.json();
}

async function driveList(folderId, apiKey) {
  const files = [];
  let pageToken = '';
  do {
    const url = new URL('https://www.googleapis.com/drive/v3/files');
    url.searchParams.set('key', apiKey);
    url.searchParams.set('q', `'${folderId}' in parents and trashed = false`);
    url.searchParams.set('fields', 'nextPageToken,files(id,name,mimeType)');
    url.searchParams.set('pageSize', '1000');
    url.searchParams.set('supportsAllDrives', 'true');
    url.searchParams.set('includeItemsFromAllDrives', 'true');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Drive API ${response.status}`);
    const data = await response.json();
    files.push(...(data.files || []));
    pageToken = data.nextPageToken || '';
  } while (pageToken && files.length < 5000);
  return files;
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers }
  });
}
