import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { config } from '../../src/config.js';
import { HttpPaymentGateway, PaymentDeclined } from '../../src/contexts/subscription/infrastructure/payment/http-payment-gateway.js';
import { PaymentUnavailable, type PaymentRequest } from '../../src/contexts/subscription/domain/payment-gateway.js';

interface Reply {
  status: number;
  body?: unknown;
  /** Millisecondes avant la réponse ; au-delà du timeout, l'appel abandonne. */
  delayMs?: number;
}

const REQUEST: PaymentRequest = {
  referenceId: '3f2a1c88-0000-4000-8000-000000000001',
  userId: '3f2a1c88-0000-4000-8000-0000000000aa',
  amountCents: 499,
  currency: 'EUR',
};

let server: Server;
let replies: Reply[];
let received: { method?: string; path?: string; body?: string; headers: Record<string, string | string[] | undefined> }[];

function handler(req: IncomingMessage, res: ServerResponse): void {
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => chunks.push(chunk));
  req.on('end', () => {
    received.push({
      method: req.method,
      path: req.url,
      body: Buffer.concat(chunks).toString('utf8'),
      headers: req.headers,
    });

    // File de réponses : un test peut ainsi faire échouer le premier essai et
    // réussir le suivant, ce qui est exactement le comportement d'un retry.
    const reply = replies.shift() ?? replies.at(-1) ?? { status: 500 };
    const send = (): void => {
      if (res.writableEnded) return;
      res.writeHead(reply.status, { 'content-type': 'application/json' });
      res.end(reply.body === undefined ? '' : JSON.stringify(reply.body));
    };

    if (reply.delayMs) {
      setTimeout(send, reply.delayMs);
      return;
    }

    send();
  });
}

beforeAll(async () => {
  server = createServer(handler);
  await new Promise<void>((resolve) => {
    server.listen(39_111, '127.0.0.1', resolve);
  });
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

describe('HttpPaymentGateway', () => {
  const gateway = new HttpPaymentGateway();

  beforeEach(() => {
    replies = [];
    received = [];
  });

  it('paie une référence et lit le paiement créé', async () => {
    replies.push({
      status: 201,
      body: { id: 'pay-1', status: 'SUCCEEDED', referenceId: REQUEST.referenceId },
    });

    await expect(gateway.pay(REQUEST)).resolves.toEqual({ status: 'SUCCEEDED', paymentId: 'pay-1' });

    expect(received[0]?.method).toBe('POST');
    expect(received[0]?.path).toBe('/api/v1/payments');
    // Le contrat n'accepte pas userId dans le corps : le payeur se lit dans le JWT.
    expect(JSON.parse(received[0]?.body ?? '{}')).toEqual({
      referenceId: REQUEST.referenceId,
      amountCents: 499,
      currency: 'EUR',
    });
  });

  it('relance le jeton de l’appelant et le x-request-id', async () => {
    replies.push({ status: 201, body: { id: 'pay-1', status: 'SUCCEEDED' } });

    await gateway.pay(REQUEST, { authorization: 'Bearer jwt-de-lappelant', requestId: 'demo-42' });

    expect(received[0]?.headers.authorization).toBe('Bearer jwt-de-lappelant');
    expect(received[0]?.headers['x-request-id']).toBe('demo-42');
  });

  it('accepte le 200 de rejeu idempotent comme le 201', async () => {
    replies.push({ status: 200, body: { id: 'pay-existing', status: 'SUCCEEDED' } });

    await expect(gateway.pay(REQUEST)).resolves.toEqual({
      status: 'SUCCEEDED',
      paymentId: 'pay-existing',
    });
  });

  it('traduit un échec, avec un motif par défaut quand le contrat n’en donne pas', async () => {
    replies.push({ status: 201, body: { id: 'pay-2', status: 'FAILED' } });

    await expect(gateway.pay(REQUEST)).resolves.toEqual({
      status: 'FAILED',
      paymentId: 'pay-2',
      reason: 'declined',
    });
  });

  it('conserve le motif d’un payment enrichi', async () => {
    replies.push({ status: 201, body: { id: 'pay-3', status: 'FAILED', reason: 'insufficient funds' } });

    await expect(gateway.pay(REQUEST)).resolves.toEqual({
      status: 'FAILED',
      paymentId: 'pay-3',
      reason: 'insufficient funds',
    });
  });

  it('réessaie sur une panne 5xx puis réussit', async () => {
    // PAYMENT_RETRIES=1 dans l'environnement de test : deux tentatives au total.
    replies.push({ status: 503 }, { status: 201, body: { id: 'pay-4', status: 'SUCCEEDED' } });

    await expect(gateway.pay(REQUEST)).resolves.toEqual({
      status: 'SUCCEEDED',
      paymentId: 'pay-4',
    });
    expect(received).toHaveLength(2);
  });

  it('déclare le paiement indisponible après épuisement des retries', async () => {
    replies.push({ status: 500 });

    await expect(gateway.pay(REQUEST)).rejects.toBeInstanceOf(PaymentUnavailable);
    expect(received).toHaveLength(config.PAYMENT_RETRIES + 1);
  });

  it('déclare le paiement indisponible sur un timeout, sans attendre le mort', async () => {
    replies.push({ status: 201, body: {}, delayMs: 5_000 });

    const started = Date.now();
    await expect(gateway.pay(REQUEST)).rejects.toBeInstanceOf(PaymentUnavailable);

    // Le timeout court : on n'a pas attendu la réponse fantôme.
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('ne rejoue pas un 4xx : c’est notre requête qui est fautive', async () => {
    replies.push({ status: 400, body: { title: 'Bad Request' } });

    await expect(gateway.pay(REQUEST)).rejects.toBeInstanceOf(PaymentDeclined);
    expect(received).toHaveLength(1);
  });
});
