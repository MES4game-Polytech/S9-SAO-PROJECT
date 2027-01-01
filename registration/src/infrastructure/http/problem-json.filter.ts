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

@Catch()
export class ProblemJsonFilter implements ExceptionFilter {
    private readonly logger = new Logger('Exceptions');

    catch(exception: unknown, host: ArgumentsHost): void {
        const http = host.switchToHttp();
        const res = http.getResponse<Response>();
        const req = http.getRequest<Request>();

        const { status, slug, title, detail, cause } = describe(exception);

        if(cause) {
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

    /* Erreur inattendue : message générique côté client (pas de fuite interne),
       cause complète conservée uniquement dans les logs serveur. */
    return {
        status: 500,
        slug: 'internal-error',
        title: 'Internal Server Error',
        detail: 'An unexpected error occurred.',
        cause: exception,
    };
}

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

function slugify(value: string): string {
    return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}