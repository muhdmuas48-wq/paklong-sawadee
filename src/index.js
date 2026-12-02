import { neon } from '@neondatabase/serverless';
import {
  buildClearSessionCookie,
  buildSessionCookie,
  createSessionToken,
  getCookie,
  hashPassword,
  verifyPassword,
  verifySessionToken,
} from './auth.js';
import { streamR2Object } from './r2.js';

const ALLOWED_TYPES = {
  image: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/svg+xml'],
  audio: ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/ogg', 'audio/flac', 'audio/aac', 'audio/mp4', 'audio/webm'],
  pdf: ['application/pdf'],
};

const EXT_MAP = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'audio/aac': 'aac',
  'audio/mp4': 'm4a',
  'audio/webm': 'weba',
  'application/pdf': 'pdf',
};

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

function getSql(env) {
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL belum dikonfigurasi.');
  }
  return neon(env.DATABASE_URL);
}

async function getCurrentUser(request, env, sql) {
  const token = getCookie(request);
  if (!token) return null;
  const payload = await verifySessionToken(token, env.SESSION_SECRET);
  if (!payload) return null;

  const rows = await sql`
    SELECT id, username, email, role, created_at
    FROM users
    WHERE id = ${payload.uid}
    LIMIT 1
  `;
  return rows[0] || null;
}

function sanitizeFilename(name) {
  return String(name || 'file').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method.toUpperCase();
    const isHttps = url.protocol === 'https:';

    if (!pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    try {
      // Health check
      if (pathname === '/api/health' && method === 'GET') {
        const sql = getSql(env);
        await sql`SELECT 1 AS ok`;
        return json({ status: 'ok', app: env.APP_NAME || 'The Paklong Library' });
      }

      const sql = getSql(env);
      const currentUser = await getCurrentUser(request, env, sql);

      // --- AUTH ROUTES ---
      if (pathname === '/api/auth/me' && method === 'GET') {
        return json({ user: currentUser });
      }

      if (pathname === '/api/auth/register' && method === 'POST') {
        const body = await request.json().catch(() => null);
        if (!body) return json({ error: 'Data JSON tidak sah.' }, 400);

        const username = String(body.username || '').trim();
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');

        if (username.length < 3 || username.length > 50) {
          return json({ error: 'Nama pengguna mesti antara 3 hingga 50 aksara.' }, 400);
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return json({ error: 'Format emel tidak sah.' }, 400);
        }
        if (password.length < 6) {
          return json({ error: 'Kata laluan mesti sekurang-kurangnya 6 aksara.' }, 400);
        }

        const existing = await sql`
          SELECT id FROM users WHERE LOWER(email) = ${email} OR LOWER(username) = ${username.toLowerCase()} LIMIT 1
        `;
        if (existing.length > 0) {
          return json({ error: 'Emel atau nama pengguna sudah didaftarkan.' }, 409);
        }

        // First registered user OR matching SUPERADMIN_EMAIL automatically becomes superadmin
        const countRows = await sql`SELECT COUNT(*)::int AS total FROM users`;
        const isFirstUser = countRows[0].total === 0;
        const superadminEmail = String(env.SUPERADMIN_EMAIL || '').trim().toLowerCase();
        const role = isFirstUser || (superadminEmail && email === superadminEmail) ? 'superadmin' : 'user';

        const passwordHash = await hashPassword(password);
        const inserted = await sql`
          INSERT INTO users (username, email, password_hash, role)
          VALUES (${username}, ${email}, ${passwordHash}, ${role})
          RETURNING id, username, email, role, created_at
        `;
        const user = inserted[0];
        const token = await createSessionToken(user.id, env.SESSION_SECRET);

        return json(
          { user },
          201,
          { 'Set-Cookie': buildSessionCookie(token, isHttps) }
        );
      }

      if (pathname === '/api/auth/login' && method === 'POST') {
        const body = await request.json().catch(() => null);
        if (!body) return json({ error: 'Data JSON tidak sah.' }, 400);

        const identifier = String(body.identifier || body.email || '').trim().toLowerCase();
        const password = String(body.password || '');

        if (!identifier || !password) {
          return json({ error: 'Emel/nama pengguna dan kata laluan diperlukan.' }, 400);
        }

        const rows = await sql`
          SELECT id, username, email, password_hash, role, created_at
          FROM users
          WHERE LOWER(email) = ${identifier} OR LOWER(username) = ${identifier}
          LIMIT 1
        `;
        const userRow = rows[0];
        if (!userRow || !(await verifyPassword(password, userRow.password_hash))) {
          return json({ error: 'Emel/nama pengguna atau kata laluan salah.' }, 401);
        }

        const token = await createSessionToken(userRow.id, env.SESSION_SECRET);
        const user = {
          id: userRow.id,
          username: userRow.username,
          email: userRow.email,
          role: userRow.role,
          created_at: userRow.created_at,
        };

        return json(
          { user },
          200,
          { 'Set-Cookie': buildSessionCookie(token, isHttps) }
        );
      }

      if (pathname === '/api/auth/logout' && method === 'POST') {
        return json(
          { ok: true },
          200,
          { 'Set-Cookie': buildClearSessionCookie(isHttps) }
        );
      }

      // --- MEDIA LIST & UPLOAD ---
      if (pathname === '/api/media' && method === 'GET') {
        const type = url.searchParams.get('type');
        const q = (url.searchParams.get('q') || '').trim();
        const userId = currentUser ? currentUser.id : -1;

        const validType = type && ['image', 'audio', 'pdf'].includes(type) ? type : null;
        const searchPattern = q ? `%${q}%` : null;

        const items = await sql`
          SELECT
            m.id,
            m.title,
            m.description,
            m.author_artist,
            m.type,
            m.mime_type,
            m.file_size,
            (m.cover_r2_key IS NOT NULL) AS has_cover,
            u.username AS uploader_name,
            m.created_at,
            COUNT(DISTINCT l.id)::int AS like_count,
            COUNT(DISTINCT c.id)::int AS comment_count,
            BOOL_OR(l.user_id = ${userId}) AS liked_by_me
          FROM media_items m
          JOIN users u ON u.id = m.uploaded_by
          LEFT JOIN likes l ON l.media_id = m.id
          LEFT JOIN comments c ON c.media_id = m.id
          WHERE (${validType}::text IS NULL OR m.type = ${validType})
            AND (
              ${searchPattern}::text IS NULL
              OR m.title ILIKE ${searchPattern}
              OR m.description ILIKE ${searchPattern}
              OR m.author_artist ILIKE ${searchPattern}
            )
          GROUP BY m.id, u.username
          ORDER BY m.created_at DESC
        `;

        return json({ items });
      }

      if (pathname === '/api/media' && method === 'POST') {
        if (!currentUser) return json({ error: 'Sila log masuk dahulu.' }, 401);
        if (currentUser.role !== 'superadmin') {
          return json({ error: 'Hanya Superadmin dibenarkan memuat naik kandungan.' }, 403);
        }

        const formData = await request.formData();
        const title = String(formData.get('title') || '').trim();
        const description = String(formData.get('description') || '').trim();
        const authorArtist = String(formData.get('author_artist') || '').trim();
        const type = String(formData.get('type') || '').trim();
        const file = formData.get('file');
        const coverFile = formData.get('cover');

        if (!title) return json({ error: 'Tajuk diperlukan.' }, 400);
        if (!['image', 'audio', 'pdf'].includes(type)) {
          return json({ error: 'Jenis media tidak sah (image, audio, pdf).' }, 400);
        }
        if (!file || typeof file === 'string') {
          return json({ error: 'Fail utama diperlukan.' }, 400);
        }

        const mimeType = file.type || (type === 'pdf' ? 'application/pdf' : '');
        if (!ALLOWED_TYPES[type].includes(mimeType)) {
          return json({ error: `Jenis fail "${mimeType}" tidak disokong untuk kategori ${type}.` }, 400);
        }

        const ext = EXT_MAP[mimeType] || 'bin';
        const uniquePrefix = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
        const r2Key = `${type}/${uniquePrefix}-${sanitizeFilename(file.name || `${title}.${ext}`)}`;

        await env.MEDIA_BUCKET.put(r2Key, file.stream(), {
          httpMetadata: { contentType: mimeType },
        });

        let coverR2Key = null;
        if (coverFile && typeof coverFile !== 'string' && coverFile.size > 0) {
          if (ALLOWED_TYPES.image.includes(coverFile.type)) {
            coverR2Key = `covers/${uniquePrefix}-${sanitizeFilename(coverFile.name || 'cover.jpg')}`;
            await env.MEDIA_BUCKET.put(coverR2Key, coverFile.stream(), {
              httpMetadata: { contentType: coverFile.type },
            });
          }
        }

        const inserted = await sql`
          INSERT INTO media_items (title, description, author_artist, type, r2_key, cover_r2_key, mime_type, file_size, uploaded_by)
          VALUES (${title}, ${description}, ${authorArtist}, ${type}, ${r2Key}, ${coverR2Key}, ${mimeType}, ${file.size}, ${currentUser.id})
          RETURNING id, title, description, author_artist, type, mime_type, file_size, (cover_r2_key IS NOT NULL) AS has_cover, created_at
        `;

        return json({ item: inserted[0] }, 201);
      }

      // --- SINGLE MEDIA ROUTES ---
      const mediaFileMatch = pathname.match(/^\/api\/media\/(\d+)\/(file|cover)$/);
      if (mediaFileMatch && method === 'GET') {
        const mediaId = Number(mediaFileMatch[1]);
        const target = mediaFileMatch[2];
        const rows = await sql`
          SELECT title, type, r2_key, cover_r2_key, mime_type
          FROM media_items
          WHERE id = ${mediaId}
          LIMIT 1
        `;
        const item = rows[0];
        if (!item) return json({ error: 'Kandungan tidak dijumpai.' }, 404);

        const key = target === 'cover' ? item.cover_r2_key : item.r2_key;
        if (!key) return json({ error: 'Tiada gambar kulit.' }, 404);

        const forceDownload = url.searchParams.get('download') === '1';
        const ext = EXT_MAP[item.mime_type] || 'bin';
        const filename = target === 'cover' ? `cover-${mediaId}.jpg` : `${sanitizeFilename(item.title)}.${ext}`;
        const fallbackMime = target === 'cover' ? 'image/jpeg' : item.mime_type;

        return streamR2Object(env.MEDIA_BUCKET, key, request, fallbackMime, filename, forceDownload);
      }

      const mediaIdMatch = pathname.match(/^\/api\/media\/(\d+)$/);
      if (mediaIdMatch && method === 'DELETE') {
        if (!currentUser) return json({ error: 'Sila log masuk dahulu.' }, 401);
        if (currentUser.role !== 'superadmin') {
          return json({ error: 'Hanya Superadmin dibenarkan memadam kandungan.' }, 403);
        }

        const mediaId = Number(mediaIdMatch[1]);
        const rows = await sql`
          DELETE FROM media_items
          WHERE id = ${mediaId}
          RETURNING r2_key, cover_r2_key
        `;
        if (rows.length === 0) return json({ error: 'Kandungan tidak dijumpai.' }, 404);

        const deleted = rows[0];
        await env.MEDIA_BUCKET.delete(deleted.r2_key);
        if (deleted.cover_r2_key) {
          await env.MEDIA_BUCKET.delete(deleted.cover_r2_key);
        }

        return json({ ok: true });
      }

      // --- LIKES ---
      const likeMatch = pathname.match(/^\/api\/media\/(\d+)\/like$/);
      if (likeMatch && method === 'POST') {
        if (!currentUser) return json({ error: 'Sila log masuk untuk menyukai kandungan ini.' }, 401);
        const mediaId = Number(likeMatch[1]);

        const existing = await sql`
          SELECT id FROM likes WHERE media_id = ${mediaId} AND user_id = ${currentUser.id} LIMIT 1
        `;

        let liked;
        if (existing.length > 0) {
          await sql`DELETE FROM likes WHERE id = ${existing[0].id}`;
          liked = false;
        } else {
          await sql`INSERT INTO likes (media_id, user_id) VALUES (${mediaId}, ${currentUser.id})`;
          liked = true;
        }

        const countRows = await sql`
          SELECT COUNT(*)::int AS like_count FROM likes WHERE media_id = ${mediaId}
        `;
        return json({ liked, like_count: countRows[0].like_count });
      }

      // --- COMMENTS ---
      const commentsMatch = pathname.match(/^\/api\/media\/(\d+)\/comments$/);
      if (commentsMatch && method === 'GET') {
        const mediaId = Number(commentsMatch[1]);
        const comments = await sql`
          SELECT c.id, c.content, c.created_at, u.id AS user_id, u.username, u.role
          FROM comments c
          JOIN users u ON u.id = c.user_id
          WHERE c.media_id = ${mediaId}
          ORDER BY c.created_at DESC
        `;
        return json({ comments });
      }

      if (commentsMatch && method === 'POST') {
        if (!currentUser) return json({ error: 'Sila log masuk untuk menghantar komen.' }, 401);
        const mediaId = Number(commentsMatch[1]);
        const body = await request.json().catch(() => null);
        const content = String(body?.content || '').trim();

        if (!content || content.length > 1000) {
          return json({ error: 'Komen mesti antara 1 hingga 1000 aksara.' }, 400);
        }

        const inserted = await sql`
          INSERT INTO comments (media_id, user_id, content)
          VALUES (${mediaId}, ${currentUser.id}, ${content})
          RETURNING id, content, created_at
        `;

        return json({
          comment: {
            ...inserted[0],
            user_id: currentUser.id,
            username: currentUser.username,
            role: currentUser.role,
          },
        }, 201);
      }

      const commentIdMatch = pathname.match(/^\/api\/comments\/(\d+)$/);
      if (commentIdMatch && method === 'DELETE') {
        if (!currentUser) return json({ error: 'Sila log masuk dahulu.' }, 401);
        const commentId = Number(commentIdMatch[1]);

        const rows = await sql`SELECT user_id FROM comments WHERE id = ${commentId} LIMIT 1`;
        if (rows.length === 0) return json({ error: 'Komen tidak dijumpai.' }, 404);

        if (currentUser.role !== 'superadmin' && rows[0].user_id !== currentUser.id) {
          return json({ error: 'Tiada kebenaran untuk memadam komen ini.' }, 403);
        }

        await sql`DELETE FROM comments WHERE id = ${commentId}`;
        return json({ ok: true });
      }

      // --- SUPERADMIN USER MANAGEMENT ---
      if (pathname === '/api/admin/users' && method === 'GET') {
        if (!currentUser || currentUser.role !== 'superadmin') {
          return json({ error: 'Akses terhad kepada Superadmin sahaja.' }, 403);
        }
        const users = await sql`
          SELECT id, username, email, role, created_at
          FROM users
          ORDER BY created_at ASC
        `;
        return json({ users });
      }

      const userRoleMatch = pathname.match(/^\/api\/admin\/users\/(\d+)\/role$/);
      if (userRoleMatch && method === 'PATCH') {
        if (!currentUser || currentUser.role !== 'superadmin') {
          return json({ error: 'Akses terhad kepada Superadmin sahaja.' }, 403);
        }
        const targetId = Number(userRoleMatch[1]);
        if (targetId === currentUser.id) {
          return json({ error: 'Anda tidak boleh mengubah peranan anda sendiri.' }, 400);
        }
        const body = await request.json().catch(() => null);
        const role = body?.role;
        if (!['user', 'superadmin'].includes(role)) {
          return json({ error: 'Peranan tidak sah.' }, 400);
        }
        const updated = await sql`
          UPDATE users SET role = ${role} WHERE id = ${targetId}
          RETURNING id, username, email, role, created_at
        `;
        if (updated.length === 0) return json({ error: 'Pengguna tidak dijumpai.' }, 404);
        return json({ user: updated[0] });
      }

      return json({ error: 'Endpoint tidak dijumpai.' }, 404);
    } catch (err) {
      console.error('Worker API Error:', err);
      return json({ error: err.message || 'Ralat pelayan dalaman.' }, 500);
    }
  },
};
