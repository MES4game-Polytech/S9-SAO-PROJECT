import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/**
 * Décarre une route du guard JWT global.
 *
 * Le guard est branché en `APP_GUARD` : par défaut, toute route est protégée.
 * Une route publique est donc un choix écrit et relisible, jamais un oubli —
 * c'est ce que vérifie la grille (« authentification et contrôle de propriété
 * sur toute ressource personnelle »).
 */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);
