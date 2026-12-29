import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

import type { AuthenticatedUser } from '../../shared/authenticated-user.js';

/**
 * Injecte l'utilisateur authentifié dans la signature du contrôleur :
 * `whoami(@CurrentUser() requester: AuthenticatedUser)`.
 *
 * Le contrôleur n'a jamais à toucher `req`, et un cas d'usage ne peut recevoir
 * un `userId` que de là — jamais du corps de la requête (règle 2 du modèle).
 */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser =>
    context.switchToHttp().getRequest<Request>().user,
);
