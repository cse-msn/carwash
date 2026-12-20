import { hash, verify } from '@node-rs/argon2';
import crypto from 'node:crypto';

export const hashPassword = (pw: string) => hash(pw, { memoryCost: 19456, timeCost: 2, parallelism: 1 });

// Verified against when the user does not exist, so response time doesn't reveal valid mobiles.
let dummy: Promise<string> | undefined;
export async function verifyPassword(stored: string | undefined, pw: string): Promise<boolean> {
  if (!stored) {
    dummy ??= hashPassword('dummy-password-for-timing');
    await verify(await dummy, pw).catch(() => false);
    return false;
  }
  return verify(stored, pw).catch(() => false);
}
export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
export const randomToken = () => crypto.randomBytes(48).toString('base64url');
