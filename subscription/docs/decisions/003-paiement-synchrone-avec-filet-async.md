# 003 — Paiement appelé en synchrone, les événements comme filet

**État** : adoptée · **Date** : décembre 2026

## Contexte

Souscrire déclenche un débit chez `payment`. Deux architectures :

- **tout synchrone** : `POST /subscriptions` attend la réponse de `payment` et rend
  l'état définitif ;
- **tout asynchrone** : on crée l'abonnement `PENDING`, on publie
  `payment.requested`, et le client apprend le résultat plus tard.

Le contrat inter-groupes donne `POST /api/v1/payments` en HTTP, avec un code 201 à la
création et 200 en rejeu idempotent sur la même `referenceId`.

## Décision

**Appel synchrone avec timeout et retries, et les événements comme filet de sécurité.**

`POST /api/v1/subscriptions` insère `PENDING`, appelle `payment` avec
`PAYMENT_TIMEOUT_MS` par tentative et `PAYMENT_RETRIES` essais, puis applique la
transition et rend la ressource avec son état. Trois issues :

| Issue de l'appel | Réponse HTTP | État en base | Événement publié |
| --- | --- | --- | --- |
| paiement accepté | `201` | `ACTIVE` | `subscription.activated` |
| refus explicite (4xx) | `201` | `FAILED` | aucun |
| injoignable après retries | `503` | `PENDING` | aucun |

Le troisième cas est le seul délicat, et c'est ce qui justifie le filet : au bout de
trois tentatives on ne sait **pas** si le paiement a eu lieu. Rendre `FAILED` serait
affirmer une chose fausse — un débit a peut-être été passé, et l'utilisateur ne pourrait
pas réessayer puisque son abonnement serait terminal. L'abonnement reste donc `PENDING`,
et les événements `payment.succeeded` / `payment.failed` viendront le trancher si `payment`
les publie.

## Conséquences

Refus explicite → `201` et non `4xx` : la ressource créée existe et son échec est une
information légitime. Le client qui veut un code d'échec lit `status`.

Le `referenceId` envoyé à `payment` est l'identifiant de l'abonnement. Un retry sur une
réponse perdue en route ne débite donc pas deux fois : `payment` répond 200 avec le
paiement déjà créé. C'est la raison pour laquelle `referenceId` n'est pas un aléatoire.

Le timeout borne le pire cas : à `PAYMENT_TIMEOUT_MS=2000` et deux retries, un
`payment` passé au vert ne bloque pas les abonnés pendant des minutes.

## Alternatives écartées

**Tout asynchrone.** `POST` rendrait toujours `PENDING` ; l'utilisateur aurait un
abonnement fantôme tant que personne n'a consommé l'événement. Cela oblige à exposer
un suivi de statut et allonge le parcours de souscription, pour un service qui doit
pouvoir dire « c'est payé, vos droits sont ouverts » dans la réponse.

**Rendre `FAILED` après épuisement des retries.** On transformerait une incertitude en
certitude négative, sur un état terminal. Le coût de l'erreur est une double
souscription refusée à tort, et aucun rattrapage n'est possible ensuite.
