import { createClient } from '@supabase/supabase-js';
import type { Config } from '../config.js';
import { HttpError } from '../errors.js';

export interface Storage {
  put(key: string, bytes: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

export function privateStorage(config: Config): Storage {
  const bucket = config.supabaseUrl && config.supabaseKey ? createClient(config.supabaseUrl,config.supabaseKey,
    { auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false} }).storage.from(config.bucket) : null;
  function getBucket() {
    if (!bucket) throw new HttpError(503,'Private document Storage is awaiting configuration.','storage_config');
    return bucket;
  }
  return {
    async put(key,bytes,contentType) {
      const result=await getBucket().upload(key,bytes,{contentType,upsert:false,cacheControl:'0'});
      if (result.error) throw new HttpError(502,'Could not store the upload.','storage_write');
    },
    async get(key) {
      const result=await getBucket().download(key);
      if (result.error || !result.data) throw new HttpError(502,'Could not read the private document.','storage_read');
      return Buffer.from(await result.data.arrayBuffer());
    },
    async remove(key) {
      const result=await getBucket().remove([key]);
      if (result.error) throw new HttpError(502,'Document file cleanup will be retried.','storage_delete');
    },
  };
}
