import crypto from 'node:crypto';

const csrfShape = /^([a-f0-9]{48})\.([a-f0-9]{64})$/;

function csrfSignature(nonce, secret, sessionToken) {
  const sessionBinding = crypto.createHash('sha256').update(sessionToken).digest('hex');
  // Domain separation keeps this MAC distinct from other uses of JWT_SECRET.
  return crypto.createHmac('sha256', secret)
    .update(`cyferion-csrf-v1:${sessionBinding}:${nonce}`).digest('hex');
}

export function createCsrfToken(secret, sessionToken = '') {
  const nonce = crypto.randomBytes(24).toString('hex');
  return `${nonce}.${csrfSignature(nonce, secret, sessionToken)}`;
}

export function isValidCsrfToken(token, secret, sessionToken = '') {
  const match = typeof token === 'string' ? csrfShape.exec(token) : null;
  if (!match) return false;
  const expected = csrfSignature(match[1], secret, sessionToken);
  return crypto.timingSafeEqual(Buffer.from(match[2], 'hex'), Buffer.from(expected, 'hex'));
}
