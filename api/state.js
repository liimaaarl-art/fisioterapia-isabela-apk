const { Pool } = require('pg');
const { attachDatabasePool } = require('@vercel/functions');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4, connectionTimeoutMillis: 10000 });
attachDatabasePool(pool);
const CHUNK = 524288;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (!['GET', 'POST', 'PUT'].includes(req.method)) return res.status(405).json({ error: 'Método não permitido.' });
  const authorization = req.headers.authorization || '';
  if (!/^Bearer [A-Za-z0-9._-]+$/.test(authorization)) return res.status(401).json({ error: 'Acesso não autorizado.' });
  try {
    const auth = await fetch(`${process.env.SUPABASE_URL}/auth/v1/user`, {
      headers: { authorization, apikey: process.env.SUPABASE_ANON_KEY }, signal: AbortSignal.timeout(10000),
    });
    if (!auth.ok) return res.status(401).json({ error: 'Sessão inválida ou expirada.' });
    const user = await auth.json();
    if (!user.id || user.id !== process.env.ISABELA_OWNER_ID) return res.status(403).json({ error: 'Acesso não autorizado.' });
    if (req.method === 'GET') {
      const part = Number(req.query.part || 0);
      if (!Number.isInteger(part) || part < 0 || part >= 512) return res.status(400).json({ error: 'Parte inválida.' });
      const result = await pool.query(
        "SELECT revision, updated_at, octet_length(convert_to(data::text, 'UTF8')) AS size, encode(sha256(convert_to(data::text, 'UTF8')), 'hex') AS digest, encode(substring(convert_to(data::text, 'UTF8') FROM $2 FOR $3), 'base64') AS chunk FROM app_state WHERE user_id = $1",
        [user.id, part * CHUNK + 1, CHUNK]
      );
      if (result.rows.length !== 1) return res.status(404).json({ error: 'Dados não encontrados.' });
      return res.status(200).json(result.rows[0]);
    }
    if (req.method === 'POST') {
      const { uploadId, part, chunk } = req.body || {};
      if (!ID.test(uploadId || '') || !Number.isInteger(part) || part < 0 || part >= 512 ||
          typeof chunk !== 'string' || chunk.length > Math.ceil(CHUNK / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(chunk)) {
        return res.status(400).json({ error: 'Parte inválida.' });
      }
      const bytes = Buffer.from(chunk, 'base64');
      if (!bytes.length || bytes.length > CHUNK || bytes.toString('base64') !== chunk) return res.status(400).json({ error: 'Parte inválida.' });
      await pool.query('INSERT INTO app_state_uploads(user_id, upload_id, part, payload) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id, upload_id, part) DO UPDATE SET payload = EXCLUDED.payload', [user.id, uploadId, part, bytes]);
      return res.status(200).json({ ok: true });
    }
    const { uploadId, parts, revision, sha256 } = req.body || {};
    if (!ID.test(uploadId || '') || !Number.isInteger(parts) || parts < 1 || parts > 512 ||
        !/^\d+$/.test(String(revision)) || !/^[0-9a-f]{64}$/.test(sha256 || '')) {
      return res.status(400).json({ error: 'Dados inválidos.' });
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const assembled = await client.query(
        "SELECT count(*)::int AS parts, encode(sha256(string_agg(payload, ''::bytea ORDER BY part)), 'hex') AS digest, convert_from(string_agg(payload, ''::bytea ORDER BY part), 'UTF8')::jsonb AS data FROM app_state_uploads WHERE user_id=$1 AND upload_id=$2",
        [user.id, uploadId]
      );
      const item = assembled.rows[0];
      const keys = ['patients', 'appointments', 'assessments', 'templates', 'recurrences', 'finance', 'categories', 'professionals'];
      if (item.parts !== parts || item.digest !== sha256 || !item.data || !keys.every(k => Array.isArray(item.data[k]))) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'A cópia enviada está incompleta.' });
      }
      const saved = await client.query(
        'UPDATE app_state SET data=$1::jsonb, revision=revision+1, updated_at=now() WHERE user_id=$2 AND revision=$3::bigint RETURNING revision,updated_at',
        [JSON.stringify(item.data), user.id, String(revision)]
      );
      if (!saved.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Os dados foram modificados em outro aparelho.' });
      }
      await client.query('DELETE FROM app_state_uploads WHERE user_id=$1 AND upload_id=$2', [user.id, uploadId]);
      await client.query('COMMIT');
      return res.status(200).json(saved.rows[0]);
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally { client.release(); }
  } catch (error) {
    console.error('Falha na operação de dados:', error.code || error.name || 'unknown');
    return res.status(503).json({ error: 'Serviço de dados indisponível. A cópia local deve ser preservada.' });
  }
};
