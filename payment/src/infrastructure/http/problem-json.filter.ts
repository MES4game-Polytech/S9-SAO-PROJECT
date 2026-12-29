import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

import { DomainError } from '../../shared/domain-error.js';

interface ProblemFields {
  status: number;
  slug: string;
  title: string;
  detail: string;
  cause?: unknown;
}

const TITLE_BY_STATUS: ReadonlyMap<number, string> = new Map([
  [400, 'Bad Request'],
  [401, 'Unauthorized'],
  [403, 'Forbidden'],
  [404, 'Not Found'],
  [409, 'Conflict'],
  [422, 'Unprocessable Entity'],
  [429, 'Too Many Requests'],
  [502, 'Bad Gateway'],
  [503, 'Service Unavailable'],
]);

/**
 * Filtre racine : toute erreur qui sort du service prend le format
 * `application/problem+json` (RFC 9457), celui qu'attend le contrat.
 *
 * `@Catch()` sans argument intercepte aussi les `HttpException` de Nest — le 404
 * d'une route inconnue, le 401 du guard, le 400 d'une validation — sinon le
 * format d'erreur ne serait uniforme que pour les erreurs métier.
 */
@Catch()
export class ProblemJsonFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<Request>();

    const { status, slug, title, detail, cause } = describe(exception);

    // Une 500 doit rester lisible côté serveur sans fuiter sa cause côté client.
    if (cause) {
      this.logger.error({ err: cause, requestId: req.requestId }, 'unhandled exception');
    }

    res.status(status).type('application/problem+json').json({
      type: `https://polybird/errors/${slug}`,
      title,
      status,
      detail,
      instance: req.originalUrl,
      requestId: req.requestId,
    });
  }
}

function describe(exception: unknown): ProblemFields {
  if (exception instanceof DomainError) {
    // Le domaine connaît son code HTTP et son nom d'erreur : on ne réinterprète rien.
    return {
      status: exception.status,
      slug: slugify(exception.type),
      title: exception.title,
      detail: exception.message,
    };
  }

  if (exception instanceof HttpException) {
    const status = exception.getStatus();

    return {
      status,
      slug: slugify(`http ${status}`),
      title: TITLE_BY_STATUS.get(status) ?? 'Error',
      detail: detailOf(exception),
    };
  }

  return {
    status: 500,
    slug: 'internal-error',
    title: 'Internal Server Error',
    detail: 'An unexpected error occurred.',
    cause: exception,
  };
}

/** `getResponse()` renvoie une chaîne ou un objet `{ message }`, lui-même possible tableau. */
function detailOf(exception: HttpException): string {
  const payload = exception.getResponse();

  if (typeof payload === 'string') {
    return payload;
  }

  const message = (payload as { message?: string | string[] }).message;

  if (Array.isArray(message)) {
    return message.join(', ');
  }

  return message ?? exception.message;
}

/** `SUBSCRIPTION_NOT_FOUND` -> `subscription-not-found`, le format d'URL fixé par le modèle métier. */
function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
