import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** 256-bit url-safe token. Returned to the caller once; only its hash is stored. */
export const newToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const safeEqual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
