# 003 — Un paiement est un fait, pas un cycle de vie

**État** : adoptée · **Date** : 26 décembre 2026

## Contexte

Le contrat ne connaît que deux états, `SUCCEEDED` et `FAILED`, fixés à la
création. Un service de paiement réel a des remboursements, des
remboursements partiels, des chargesbacks, des statuts intermédiaires.

## Décision

Aucune transition. Pas de colonne `updated_at`, pas de méthode `refund()`, pas
d'événement `payment.refunded`. L'entité se construit entière ou n'existe pas.

## Conséquences

- Le domaine tient en une fabrique et deux règles (montant entier positif, devise
  à trois lettres). Il n'y a pas d'ordre de transitions à protéger, donc pas
  d'idempotence de mise à jour à inventer.
- Ce qui n'est pas dans le contrat n'est pas deviné : un remboursement demandé
  demain s'écrira contre un accord nouveau, pas dans ce modèle.
- La table est inappendable-en-pratique, donc simple à auditer : une ligne = un
  paiement, pour toujours.

## Alternatives écartées

- **Prévoir la machine à états « pour plus tard ».** Une colonne d'état
  supplémentaire et un `updated_at` que personne ne lit, c'est une surface
  d'attaque pour un hôte qui devinerait une transition inexistante.
