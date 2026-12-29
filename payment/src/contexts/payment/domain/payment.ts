import { randomUUID } from 'node:crypto';

import { InvalidPaymentAmount, InvalidPaymentCurrency } from './payment.errors.js';

export type PaymentStatus = 'SUCCEEDED' | 'FAILED';

/** Ce que l'hôte envoie (contrat annexe B.2). `simulate` force le résultat. */
export type SimulatedOutcome = 'succeed' | 'fail';

export interface PaymentProps {
  readonly id: string;
  readonly referenceId: string;
  readonly userId: string;
  readonly amountCents: number;
  readonly currency: string;
  readonly status: PaymentStatus;
  readonly failureReason: string | null;
  readonly createdAt: Date;
}

export interface NewPayment {
  readonly referenceId: string;
  readonly userId: string;
  readonly amountCents: number;
  readonly currency?: string;
  readonly simulate?: SimulatedOutcome;
  readonly now?: Date;
}

/**
 * Le paiement simulé du contrat inter-groupes.
 *
 * Le domaine ignore jusqu'à l'existence d'HTTP, de PostgreSQL et de Redis : il
 * sait qu'un paiement est un fait déterministe, avec un payeur, un montant et
 * une devise. La simulation n'est pas un gadget de démo — le contrat l'exige
 * parce qu'un hôte doit pouvoir scripted le chemin d'échec sans truquer sa base.
 */
export class Payment {
  private constructor(private readonly props: PaymentProps) {}

  static create(input: NewPayment): Payment {
    if (!Number.isSafeInteger(input.amountCents) || input.amountCents < 0) {
      throw new InvalidPaymentAmount(input.amountCents);
    }

    const currency = (input.currency ?? 'EUR').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
      throw new InvalidPaymentCurrency(input.currency ?? '');
    }

    // Déterministe : `fail` seulement si l'hôte l'a demandé explicitement.
    // Aucun tirage, aucune horloge de facturation, aucun risque : rejouer la
    // même demande donne le même résultat.
    const failed = input.simulate === 'fail';

    return new Payment({
      id: randomUUID(),
      referenceId: input.referenceId,
      userId: input.userId,
      amountCents: input.amountCents,
      currency,
      status: failed ? 'FAILED' : 'SUCCEEDED',
      failureReason: failed ? 'simulated' : null,
      createdAt: input.now ?? new Date(),
    });
  }

  /** Reconstitue l'entité depuis la persistance, sans la juger. */
  static fromPersistence(props: PaymentProps): Payment {
    return new Payment(props);
  }

  get id(): string {
    return this.props.id;
  }

  get referenceId(): string {
    return this.props.referenceId;
  }

  get userId(): string {
    return this.props.userId;
  }

  get amountCents(): number {
    return this.props.amountCents;
  }

  get currency(): string {
    return this.props.currency;
  }

  get status(): PaymentStatus {
    return this.props.status;
  }

  get failureReason(): string | null {
    return this.props.failureReason;
  }

  get createdAt(): Date {
    return this.props.createdAt;
  }

  get succeeded(): boolean {
    return this.props.status === 'SUCCEEDED';
  }

  /** Un paiement n'évolue jamais : seule la date de création est produite. */
  toProps(): PaymentProps {
    return { ...this.props };
  }
}
