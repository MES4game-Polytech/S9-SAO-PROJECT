import { type ArgumentsHost, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import {
  InvalidPaymentAmount,
  NotPaymentOwner,
  PaymentNotFound,
} from '../../src/contexts/payment/domain/payment.errors.js';
import { ProblemJsonFilter } from '../../src/infrastructure/http/problem-json.filter.js';

interface Captured {
  status?: number;
  contentType?: string;
  body?: Record<string, unknown>;
}

/**
 * Le filtre ne se teste pas en HTTP : on lui tend l'exception et un
 * `ArgumentsHost` faux, et on regarde ce qu'il écrit sur la réponse.
 */
function render(exception: unknown, url = '/api/v1/payments'): Captured {
  const captured: Captured = {};

  const res = {
    status(code: number) {
      captured.status = code;
      return res;
    },
    type(value: string) {
      captured.contentType = value;
      return res;
    },
    json(body: Record<string, unknown>) {
      captured.body = body;
      return res;
    },
  };

  const req = { originalUrl: url, requestId: 'req-1' };
  const host = {
    switchToHttp: () => ({
      getResponse: () => res,
      getRequest: () => req,
    }),
  } as unknown as ArgumentsHost;

  new ProblemJsonFilter().catch(exception, host);

  return captured;
}

describe('ProblemJsonFilter', () => {
  it('rend une erreur du domaine dans le format du contrat', () => {
    const problem = render(new PaymentNotFound('3f2a1c88-0000-4000-8000-000000000001'));

    expect(problem.status).toBe(404);
    expect(problem.contentType).toBe('application/problem+json');
    expect(problem.body).toEqual({
      type: 'https://polybird/errors/payment-not-found',
      title: 'Payment Not Found',
      status: 404,
      detail: 'Payment with id 3f2a1c88-0000-4000-8000-000000000001 not found',
      instance: '/api/v1/payments',
      requestId: 'req-1',
    });
  });

  it('rend le 403 de propriété, que le contrat exige nommément', () => {
    const problem = render(new NotPaymentOwner('pay-1', 'user-2'));

    expect(problem.status).toBe(403);
    expect(problem.body?.['type']).toBe('https://polybird/errors/not-payment-owner');
  });

  it('rend le 400 d’un montant invalide', () => {
    const problem = render(new InvalidPaymentAmount(-5));

    expect(problem.status).toBe(400);
    expect(problem.body?.['type']).toBe('https://polybird/errors/invalid-payment-amount');
  });

  it('aligne les erreurs Nest sur le même format', () => {
    const problem = render(new HttpException('Cannot GET /nope', HttpStatus.NOT_FOUND), '/nope');

    expect(problem.status).toBe(404);
    expect(problem.body?.['type']).toBe('https://polybird/errors/http-404');
    expect(problem.body?.['title']).toBe('Not Found');
    expect(problem.body?.['detail']).toBe('Cannot GET /nope');
  });

  it('joint les messages de validation en tableau', () => {
    const problem = render(
      new HttpException({ message: ['plan must be a known plan', 'currency must be EUR'] }, HttpStatus.BAD_REQUEST),
    );

    expect(problem.body?.['detail']).toBe('plan must be a known plan, currency must be EUR');
  });

  it('remplace une exception inconnue par un 500 dont la cause part dans les logs, pas dans la réponse', () => {
    // Sans stub, le filtre écrit sa pile d'appel dans la sortie des tests.
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    const problem = render(new Error('connection string leaked=db://user:pass'));

    expect(problem.status).toBe(500);
    expect(problem.body?.['detail']).toBe('An unexpected error occurred.');
    expect(JSON.stringify(problem.body)).not.toContain('leaked');
    expect(logged).toHaveBeenCalledOnce();

    logged.mockRestore();
  });
});
