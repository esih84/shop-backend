import { registerAs } from '@nestjs/config';

export default registerAs('redis', () => ({
  // Redis is optional; set REDIS_ENABLED=true to enable it.
  // When disabled, cache runs in local memory and queues are turned off.
  enabled: process.env.REDIS_ENABLED === 'true',
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  password: process.env.REDIS_PASSWORD || undefined,
  db: parseInt(process.env.REDIS_DB || '0', 10),
}));
