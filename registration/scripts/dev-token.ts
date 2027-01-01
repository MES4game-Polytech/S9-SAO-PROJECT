/**
 * Jeton de développement : de quoi appeler l'API avant que le service `auth`
 * existe, et rejouer le scénario du guide d'essai manuel sans dépendre d'un autre
 * service.
 *
 *     npm run dev:token -- --sub <uuid> [--role admin] [--ttl 3600]
 *
 * Le secret vient de `JWT_SECRET`, donc le jeton est accepté par tous les services
 * de la plateforme — exactement comme celui d'`auth`, et signé par le même
 * composant. Ce n'est pas une porte dérobée : il signe hors requête ce qu'`auth`
 * signerait. Le Dockerfile ne copie que `dist/`, ce script n'est donc jamais
 * embarqué dans une image.
 */
import { randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';

import { config } from '../src/config.js';

function flag(name: string, fallback?: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);

  return index === -1 ? fallback : process.argv[index + 1];
}

const sub = flag('sub') ?? randomUUID();
const role = flag('role') ?? 'user';
const ttlSeconds = Number(flag('ttl') ?? 3600);

const signer = new JwtService({
  secret: config.JWT_SECRET,
  signOptions: { algorithm: 'HS256', issuer: config.JWT_ISSUER },
});

console.log(signer.sign({ role }, { subject: sub, expiresIn: ttlSeconds }));
