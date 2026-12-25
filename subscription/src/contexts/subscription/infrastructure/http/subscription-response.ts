import type { Subscription } from '../../domain/subscription.js';

/**
 * Représentation HTTP d'un abonnement — la forme fixée par docs/domain-model.md §5.
 *
 * Le domaine n'a pas à connaître ce gabarit, et le client n'a pas à deviner les
 * noms de colonnes : tout le monde se rencontre ici.
 */
export interface SubscriptionResponse {
  id: string;
  userId: string;
  plan: string;
  status: string;
  priceCents: number;
  currency: string;
  paymentId: string | null;
  failureReason: string | null;
  startsAt: string | null;
  endsAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
}

export function toSubscriptionResponse(subscription: Subscription): SubscriptionResponse {
  const props = subscription.toProps();

  return {
    id: props.id,
    userId: props.userId,
    plan: props.plan,
    status: props.status,
    priceCents: props.priceCents,
    currency: props.currency,
    paymentId: props.paymentId,
    failureReason: props.failureReason,
    startsAt: toIso(props.startsAt),
    endsAt: toIso(props.endsAt),
    cancelledAt: toIso(props.cancelledAt),
    createdAt: toIso(props.createdAt) as string,
  };
}

/** Le contrat expose des horodatages ISO 8601 ; `null` reste `null`, pas `""`. */
function toIso(date: Date | null): string | null {
  return date ? date.toISOString() : null;
}
