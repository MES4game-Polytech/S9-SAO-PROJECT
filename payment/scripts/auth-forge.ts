/**
 * FORGE DE JETONS DE TEST — uniquement pour le script de conformité du cours.
 *
 * `check-payment.sh` ne fabrique pas ses JWT lui-même : il s'authentifie auprès
 * du service `auth` de l'hôte (`/register`, `/login`) et lit `.accessToken`. Ce
 * service appartient à un autre groupe et n'existe pas encore sur notre machine,
 * donc sans ceci le script de conformité ne peut pas être exécuté une seule fois.
 *
 * Ce fichier ne fait PAS partie du service : il n'est pas dans `src/`, le
 * Dockerfile ne le copie pas, et aucune route de `payment` ne l'expose. C'est un
 * bouchon de test, au même titre que `tests/support/fake-payment-gateway.ts`.
 * Quand l'`auth` réel sera livré, on l'appellera à sa place :
 *
 *   ../../Cours-TP/Exercises/contract/check-payment.sh http://localhost:3006/api/v1 http://localhost:3005/api/v1/auth
 *
 * Une seule adresse d'écoute, deux routes, aucune base : les identifiants sont
 * acceptés tels quels et l'identifiant d'utilisateur dérivé de l'email, donc
 * deux runs du même email donnent le même `sub`.
 *
 *   npm run dev:auth-forge            # écoute sur :3922
 */
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

import { JwtService } from '@nestjs/jwt';

const PORT = Number(process.env.AUTH_FORGE_PORT ?? 3922);
const SECRET = process.env.JWT_SECRET ?? 'dev-secret-change-me-0123456789abcdef-32chars';
const ISSUER = process.env.JWT_ISSUER ?? 'polybird-auth';

const signer = new JwtService({
  secret: SECRET,
  signOptions: { algorithm: 'HS256', issuer: ISSUER },
});

/**
 * `sub` stable et en forme d'UUID : l'`auth` d'un hôte renvoie des UUID, et
 * `payment` doit pouvoir stocker ce qu'on lui donne sans se plaindre.
 */
function userIdFor(email: string): string {
  const digest = createHash('sha256').update(email.toLowerCase()).digest('hex').slice(0, 32);

  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

function json(res: import('node:http').ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readBody(req: import('node:http').IncomingMessage): Promise<Record<string, string>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

createServer((req, res) => {
  const url = req.url ?? '';

  if (req.method === 'POST' && (url.endsWith('/register') || url.endsWith('/login'))) {
    void readBody(req).then(({ email, password }) => {
      if (!email || !password) {
        json(res, 400, { title: 'Bad Request', detail: 'email and password are required' });

        return;
      }

      const userId = userIdFor(email);
      const accessToken = signer.sign(
        { role: 'user' },
        { subject: userId, expiresIn: 3600 },
      );

      console.log(`${url.endsWith('/login') ? 'login' : 'register'} ${email} -> ${userId}`);
      json(res, url.endsWith('/register') ? 201 : 200, { accessToken, userId });
    });

    return;
  }

  json(res, 404, { title: 'Not Found', detail: `auth-forge ne sert que /register et /login (${url})` });
}).listen(PORT, '0.0.0.0', () => {
  console.log(
    `forge de jetons sur http://localhost:${PORT}/api/v1/auth (émetteur ${ISSUER}) — fixture de test, jamais en production`,
  );
});
