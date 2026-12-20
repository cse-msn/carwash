import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from '../config.js';

export interface Storage {
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  /** Must succeed (resolve) when the object is already gone — makes cleanup idempotent. */
  delete(key: string): Promise<void>;
  signedUrl(key: string): Promise<string>;
  read?(key: string): Promise<Buffer | null>;
}

const sign = (key: string, exp: number) =>
  crypto.createHmac('sha256', config.fileSigningSecret).update(`${key}|${exp}`).digest('base64url');

export function verifyLocalSignature(key: string, exp: number, sig: string): boolean {
  if (!Number.isFinite(exp) || exp < Date.now() / 1000) return false;
  const a = Buffer.from(sign(key, exp)), b = Buffer.from(sig);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export class LocalStorage implements Storage {
  constructor(private dir = config.storage.dir) {}
  private p(key: string) {
    const full = path.resolve(this.dir, key);
    if (!full.startsWith(path.resolve(this.dir) + path.sep)) throw new Error('Invalid storage key');
    return full;
  }
  async put(key: string, data: Buffer) {
    const f = this.p(key);
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, data);
  }
  async delete(key: string) { await fs.rm(this.p(key), { force: true }); }
  async read(key: string) { try { return await fs.readFile(this.p(key)); } catch { return null; } }
  async signedUrl(key: string) {
    const exp = Math.floor(Date.now() / 1000) + config.signedUrlTtlSec;
    return `${config.storage.publicBaseUrl}/files/${key}?exp=${exp}&sig=${sign(key, exp)}`;
  }
}

export class S3Storage implements Storage {
  private c: S3Client;
  private bucket: string;
  constructor() {
    const s = config.storage.s3;
    if (!s.endpoint || !s.bucket || !s.accessKeyId || !s.secretAccessKey) throw new Error('S3 storage is not fully configured');
    this.bucket = s.bucket;
    this.c = new S3Client({ region: 'auto', endpoint: s.endpoint, credentials: { accessKeyId: s.accessKeyId, secretAccessKey: s.secretAccessKey } });
  }
  async put(key: string, data: Buffer, contentType: string) {
    await this.c.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: data, ContentType: contentType }));
  }
  async delete(key: string) { await this.c.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key })); } // S3 delete of a missing key succeeds
  async signedUrl(key: string) {
    return getSignedUrl(this.c, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: config.signedUrlTtlSec });
  }
}

export const createStorage = (): Storage => (config.storage.driver === 's3' ? new S3Storage() : new LocalStorage());
