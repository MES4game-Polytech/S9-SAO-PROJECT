import { z } from 'zod';

try {
  process.loadEnvFile('.env');
} catch {
  // En conteneur, les variables sont injectées par Compose.
}

const Env = z.object({
  PORT: z.coerce.number().int().min(1).default(3000),
  SERVICE_NAME: z.string().default('payment'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  DATABASE_URL: z.url(),

  // Le contrat (annexe B.1) impose le MÊME secret que l'hôte : ce sont les jetons
  // de son `auth` qui arrivent ici, pas les nôtres. Nous n'émettons jamais de JWT.
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_ISSUER: z.string().default('polybird-auth'),

  REDIS_URL: z.url().default('redis://localhost:6379'),
  // Défaut du contrat, écrit tel quel : `EVENTS.md` et `check-payment.sh` posent
  // tous deux `polyshop:events`. Un hôte qui se fie aux défauts doit trouver nos
  // paiements sans rien configurer — c'est tout l'enjeu d'un service
  // interchangeable. En dev, la compose force le nom retenu par la promotion.
  EVENTS_STREAM: z.string().default('polyshop:events'),

  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173')
    .transform((origins) => origins.split(',').map((origin) => origin.trim())),
});

/** Un service mal configuré refuse de démarrer (12-factor, M10). */
export const config = Env.parse(process.env);
export type Config = z.infer<typeof Env>;
