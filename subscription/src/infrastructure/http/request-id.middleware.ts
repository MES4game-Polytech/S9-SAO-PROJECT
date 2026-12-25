import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

// @types/express 5 déclare Request dans ce module, pas dans le namespace global.
declare module 'express-serve-static-core' {
  interface Request {
    /**
     * Identifiant de corrélation de la requête : celui reçu dans
     * `x-request-id`, ou créé ici. Repris dans les logs, les erreurs
     * `problem+json` et les événements publiés.
     */
    requestId: string;
  }
}

export const REQUEST_ID_HEADER = 'x-request-id';

/**
 * Middleware de corrélation (contrat annexe B.1 : « x-request-id lu et propagé »).
 *
 * Il tourne avant le logger et avant les contrôleurs, donc toute ligne produite
 * ensuite peut porter l'identifiant.
 */
export function requestId(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header(REQUEST_ID_HEADER)?.trim();

  // On reprend l'identifiant de l'appelant pour pouvoir suivre une requête
  // d'un bout à l'autre de la plateforme (gateway -> service -> événements).
  req.requestId = incoming || randomUUID();
  res.setHeader(REQUEST_ID_HEADER, req.requestId);

  next();
}
