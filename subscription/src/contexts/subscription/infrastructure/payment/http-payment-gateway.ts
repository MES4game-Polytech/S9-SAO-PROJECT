import { Injectable, Logger } from '@nestjs/common';

import { config } from '../../../../config.js';
import { DomainError } from '../../../../shared/domain-error.js';
import {
  PaymentUnavailable,
  type PaymentCallContext,
  type PaymentGateway,
  type PaymentOutcome,
  type PaymentRequest,
} from '../../domain/payment-gateway.js';

/** Ce que le contrat annexe B.2 garantit dans la réponse HTTP. */
interface PaymentResource {
  id: string;
  status: 'SUCCEEDED' | 'FAILED';
  /** Absent du contrat : présent seulement si notre `payment` choisit de l'enrichir. */
  reason?: string;
}

const RETRY_BACKOFF_MS = 200;

/**
 * Adaptateur HTTP du port `PaymentGateway` : appel synchrone avec timeout et
 * retry, l'exigence de résilience du sujet.
 *
 * Le contrat rend le rejeu sûr — `payment` est idempotent sur
 * `(referenceId, userId)` et renvoie `200` avec le paiement existant — donc
 * réessayer un POST ne peut pas débiter deux fois. Sans cette propriété du
 * contrat, il faudrait un identifiant d'idempotence de notre côté.
 */
@Injectable()
export class HttpPaymentGateway implements PaymentGateway {
  private readonly logger = new Logger(HttpPaymentGateway.name);

  async pay(request: PaymentRequest, context: PaymentCallContext = {}): Promise<PaymentOutcome> {
    const attempts = config.PAYMENT_RETRIES + 1;

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        return await this.attempt(request, context);
      } catch (error) {
        // Un refus explicite n'est pas une panne : on ne rejoue pas un 4xx, il
        // répéterait la même erreur en occupant le temps d'appel.
        if (error instanceof PaymentDeclined) {
          throw error;
        }

        if (attempt === attempts) break;

        this.logger.warn(
          {
            referenceId: request.referenceId,
            attempt,
            attempts,
            requestId: context.requestId,
            cause: error instanceof Error ? error.message : String(error),
          },
          'appel payment interrompu, nouvelle tentative',
        );

        await sleep(RETRY_BACKOFF_MS * attempt);
      }
    }

    // Issue inconnue : l'abonnement reste PENDING, et le consommateur
    // payment.* tranchera si l'événement finit par arriver.
    this.logger.error(
      { referenceId: request.referenceId, requestId: context.requestId, attempts },
      'service payment injoignable après retries',
    );

    throw new PaymentUnavailable(request.referenceId);
  }

  private async attempt(
    request: PaymentRequest,
    context: PaymentCallContext,
  ): Promise<PaymentOutcome> {
    // `PAYMENT_URL` est la BASE de l'API payment, `/api/v1` compris : c'est la
    // convention du contrat (`payment.openapi.yaml`, servers: …/api/v1 ;
    // `check-payment.sh http://localhost:8080/api/v1`). Ajouter le préfixe ici
    // doublederait le chemin dès que quelqu'un renseigne la valeur du contrat.
    const response = await fetch(`${config.PAYMENT_URL}/payments`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        // Délégation d'identité : payment lit le payeur dans ce jeton.
        ...(context.authorization ? { authorization: context.authorization } : {}),
        ...(context.requestId ? { 'x-request-id': context.requestId } : {}),
      },
      body: JSON.stringify({
        referenceId: request.referenceId,
        amountCents: request.amountCents,
        currency: request.currency,
      }),
      signal: AbortSignal.timeout(config.PAYMENT_TIMEOUT_MS),
    });

    // 201 = paiement créé, 200 = rejeu idempotent : même corps, même traitement.
    if (response.status !== 201 && response.status !== 200) {
      const detail = await safeBody(response);

      if (response.status >= 500) {
        // 5xx : le sort du paiement est vraiment inconnu, le retry a du sens.
        throw new Error(`payment replied ${response.status}`);
      }

      throw new PaymentDeclined(`payment rejected the request (${response.status}): ${detail}`);
    }

    const payment = (await response.json()) as PaymentResource;

    if (payment.status === 'SUCCEEDED') {
      return { status: 'SUCCEEDED', paymentId: payment.id };
    }

    // Le contrat ne met pas `reason` dans la réponse HTTP : on conserve celui
    // qu'un payment enrichi aurait fourni, sinon un motif générique. Le motif
    // précis reste l'affaire de l'événement payment.failed.
    return { status: 'FAILED', paymentId: payment.id, reason: payment.reason ?? 'declined' };
  }
}

/**
 * Refus net, sans retry : `payment` nous a répondu 4xx, donc la requête ou le
 * contrat est en cause — pas le réseau. 502 plutôt que 500 : la panne est bien
 * du côté de l'amont, et le problème est le nôtre (token, corps, version), pas
 * celui de l'appelant qui verra quand même un `problem+json` propre.
 */
export class PaymentDeclined extends DomainError {
  constructor(detail: string) {
    super(detail, 502, 'PAYMENT_REJECTED', 'Payment Rejected');
  }
}

function safeBody(response: Response): Promise<string> {
  return response
    .text()
    .then((body) => body.slice(0, 200))
    .catch(() => '<sans corps>');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
