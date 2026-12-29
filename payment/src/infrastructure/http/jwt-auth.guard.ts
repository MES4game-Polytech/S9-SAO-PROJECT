import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request, Response } from 'express';

import type { AuthenticatedUser } from '../../shared/authenticated-user.js';
import { IS_PUBLIC_KEY } from './public.decorator.js';

declare module 'express-serve-static-core' {
  interface Request {
    /** Déposé par le guard ; jamais lu depuis le corps de la requête. */
    user: AuthenticatedUser;
  }
}

/** Claims que le service lit. `iss` et `exp` sont vérifiés par jsonwebtoken, pas ici. */
interface TokenPayload {
  sub?: string;
  role?: string;
}

/**
 * Guard global : Bearer JWT HS256, secret et issuer communs à la plateforme.
 *
 * Le secret est partagé avec `auth` (contrat annexe B.1), donc ses tokens sont
 * acceptés tels quels. Les algorithmes sont figés sur HS256 : sans cette
 * liste, un token signé en `none` ou présenté comme RS256 se vérifierait avec
 * la clé secrète comme clé publique.
 *
 * Le guard ne rend jamais d'erreur lui-même : il lève une `UnauthorizedException`
 * et laisse `ProblemJsonFilter` mettre en forme, pour que le 401 ait exactement
 * la même tête qu'un 404 ou qu'un 409 métier.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();

    const token = bearerToken(req);
    if (!token) {
      // L'en-tête d'authentification ne fait pas partie du corps : il se pose ici.
      res.setHeader('WWW-Authenticate', 'Bearer');
      throw new UnauthorizedException('Missing bearer token');
    }

    try {
      const payload = this.jwt.verify<TokenPayload>(token);

      if (!payload.sub) {
        throw new Error('token without sub');
      }

      req.user = { userId: payload.sub, role: roleOf(payload.role) };

      return true;
    } catch {
      // Volontairement vague : un token invalide, expiré ou mal signé ne mérite
      // pas de dire à l'appelant lequel des trois il vient de produire.
      res.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"');
      throw new UnauthorizedException('Invalid or expired token');
    }
  }
}

function bearerToken(req: Request): string | undefined {
  const header = req.header('authorization');

  return header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : undefined;
}

/**
 * Privilège minimal : un claim `role` absent ou inconnu devient `user`.
 * Le `role` du contrat ne vaut que `user` ou `admin`, et `admin` ouvre la liste
 * de tous les abonnements — ça ne peut pas venir d'un défaut.
 */
function roleOf(role: string | undefined): AuthenticatedUser['role'] {
  return role === 'admin' ? 'admin' : 'user';
}
