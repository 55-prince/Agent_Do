import { createClient } from '@supabase/supabase-js';

// Use a server-only key and reject a public document bucket.
export async function documentStorage(env = process.env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY || !env.SUPABASE_DOCUMENT_BUCKET) {
    throw new Error('Private document storage is not configured.');
  }
  const client = createClient(new URL(env.SUPABASE_URL).origin, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.storage.getBucket(env.SUPABASE_DOCUMENT_BUCKET);
  if (error || !data || data.public) throw new Error('Private document bucket is unavailable.');
  return client.storage.from(env.SUPABASE_DOCUMENT_BUCKET);
}

// Save the original bytes at an opaque workspace-scoped key.
export async function uploadDocument(key, buffer, contentType) {
  const storage = await documentStorage();
  const { error } = await storage.upload(key, buffer, { contentType, upsert: false });
  if (error) throw new Error('Private document upload failed.');
}

// Retrieve an original document for processing or an authorized download.
export async function downloadDocument(key) {
  const storage = await documentStorage();
  const { data, error } = await storage.download(key);
  if (error || !data) throw new Error('Private document download failed.');
  return Buffer.from(await data.arrayBuffer());
}

// Remove one original file after its database row is blocked from retrieval.
export async function removeDocument(key) {
  const storage = await documentStorage();
  const { error } = await storage.remove([key]);
  if (error) throw new Error('Private document deletion failed.');
}
