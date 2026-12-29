import { describe, expect, it } from 'vitest';

import { Payment } from '../../src/contexts/payment/domain/payment.js';
import { InvalidPaymentAmount, InvalidPaymentCurrency } from '../../src/contexts/payment/domain/payment.errors.js';

const NOW = new Date('2026-12-26T09:00:00.000Z');

describe('Payment', () => {
  it('émet un paiement réussi, en euros par défaut', () => {
    const payment = Payment.create({
      referenceId: 'ref-1',
      userId: 'user-1',
      amountCents: 4200,
      now: NOW,
    });

    expect(payment.status).toBe('SUCCEEDED');
    expect(payment.currency).toBe('EUR');
    expect(payment.failureReason).toBeNull();
    expect(payment.succeeded).toBe(true);
    expect(payment.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('échoue quand l’hôte le demande, avec une raison', () => {
    const payment = Payment.create({
      referenceId: 'ref-2',
      userId: 'user-1',
      amountCents: 100,
      simulate: 'fail',
    });

    expect(payment.status).toBe('FAILED');
    expect(payment.failureReason).toBe('simulated');
  });

  it('ignore toute autre valeur de simulate : seule `fail` force l’échec', () => {
    // `simulate: "succeed"` et l'absence du champ doivent donner la même chose.
    // Le contrat ne prévoit que ces deux valeurs, et le domaine ne devine pas
    // au-delà.
    const explicit = Payment.create({
      referenceId: 'ref-3',
      userId: 'user-1',
      amountCents: 100,
      simulate: 'succeed',
    });

    expect(explicit.status).toBe('SUCCEEDED');
  });

  it('refuse un montant négatif, fractionnaire ou démesuré', () => {
    const base = { referenceId: 'ref', userId: 'user-1' };

    expect(() => Payment.create({ ...base, amountCents: -1 })).toThrow(InvalidPaymentAmount);
    expect(() => Payment.create({ ...base, amountCents: 12.5 })).toThrow(InvalidPaymentAmount);
    // 2^53 : au-delà, un `number` n'est plus un entier exact. Mieux vaut refuser
    // que d'enregistrer un montant faux.
    expect(() => Payment.create({ ...base, amountCents: Number.MAX_SAFE_INTEGER + 1 })).toThrow(
      InvalidPaymentAmount,
    );
    expect(() => Payment.create({ ...base, amountCents: 0 })).not.toThrow();
  });

  it('normalise la devise en trois majuscules, sinon refuse', () => {
    expect(
      Payment.create({ referenceId: 'r', userId: 'u', amountCents: 1, currency: 'usd' }).currency,
    ).toBe('USD');

    expect(() =>
      Payment.create({ referenceId: 'r', userId: 'u', amountCents: 1, currency: 'euros' }),
    ).toThrow(InvalidPaymentCurrency);
  });

  it('accepte un identifiant d’utilisateur qui n’est pas un UUID', () => {
    // Le contrat ne fixe le format de personne. Un `sub` d'un autre style reste
    // un payeur parfaitement enregistré.
    const payment = Payment.create({
      referenceId: 'cmd-2026-0001',
      userId: 'utilisateur-existant-42',
      amountCents: 100,
    });

    expect(payment.userId).toBe('utilisateur-existant-42');
  });

  it('est immuable : la copie des propriétés ne modifie pas l’entité', () => {
    const payment = Payment.create({ referenceId: 'r', userId: 'u', amountCents: 100 });
    const props = payment.toProps();
    (props as { amountCents: number }).amountCents = 999999;

    expect(payment.amountCents).toBe(100);
  });
});
