import crypto from 'node:crypto';
import { isIP } from 'node:net';

export function readConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const port = Number(env.PORT || 5050);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535');

  const jwtSecret = String(env.JWT_SECRET || '').trim();
  if (production && jwtSecret.length < 32) throw new Error('Production JWT_SECRET must contain at least 32 characters');
  if (env.COOKIE_SECURE && !['true', 'false'].includes(env.COOKIE_SECURE)) throw new Error('COOKIE_SECURE must be true or false');
  const cookieSecure = env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : production;
  if (production && !cookieSecure) throw new Error('Production cookies require COOKIE_SECURE=true and HTTPS ingress');

  if (production && !String(env.FRONTEND_ORIGINS || '').trim()) throw new Error('Production FRONTEND_ORIGINS must be explicit');
  const origins = String(env.FRONTEND_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000,http://localhost:8080,http://127.0.0.1:8080')
    .split(',').map((origin) => origin.trim()).filter(Boolean).map((origin) => {
      let parsed;
      try { parsed = new URL(origin); } catch { throw new Error('FRONTEND_ORIGINS must contain valid HTTP origins'); }
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') {
        throw new Error('FRONTEND_ORIGINS must contain origins without paths or credentials');
      }
      if (production && parsed.protocol !== 'https:') throw new Error('Production FRONTEND_ORIGINS must use HTTPS');
      return parsed.origin;
    });
  if (!origins.length) throw new Error('FRONTEND_ORIGINS must not be empty');

  const proxySetting = String(env.TRUST_PROXY || '').trim();
  let trustProxy = false;
  if (proxySetting && proxySetting !== 'false') {
    trustProxy = proxySetting.split(',').map((entry) => entry.trim());
    for (const entry of trustProxy) {
      if (['loopback', 'linklocal', 'uniquelocal'].includes(entry)) continue;
      const [address, prefix, extra] = entry.split('/');
      const family = isIP(address);
      if (!family || extra !== undefined || (prefix !== undefined && (!/^\d+$/.test(prefix) || Number(prefix) > (family === 4 ? 32 : 128)))) {
        throw new Error('TRUST_PROXY must name trusted IP addresses or CIDR subnets, not a hop count');
      }
    }
  }

  return Object.freeze({
    port,
    production,
    cookieSecure,
    origins: Object.freeze(origins),
    trustProxy,
    jwtSecret: jwtSecret || crypto.randomBytes(32).toString('hex'),
    database: env.DATABASE_URL ? { connectionString: env.DATABASE_URL } : {
      host: env.POSTGRES_HOST || 'localhost',
      database: env.POSTGRES_DB || 'postgres',
      user: env.POSTGRES_USER || 'postgres',
      password: env.POSTGRES_PASSWORD || '',
    },
  });
}
