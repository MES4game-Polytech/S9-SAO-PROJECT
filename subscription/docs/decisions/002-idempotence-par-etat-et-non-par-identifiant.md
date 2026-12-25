# 002 — Idempotence portée par l'état, non par l'identifiant d'événement

**État** : adoptée · **Date** : décembre 2026

## Contexte

Redis Streams livre **au moins une fois**. Un même `payment.succeeded` peut donc être
reçu deux fois, volontairement (reprise d'un orphelin par `XAUTOCLAIM`) ou après un
`XACK` perdu. Si le consommateur réagit deux fois, l'abonnement est activé deux fois,
`endsAt` est repoussé, et un second `subscription.activated` part vers `post` et
`event`.

Deux façons de rendre le traitement idempotent étaient sur la table :

1. une table `processed_events` où l'on inscrit `event.id` avant d'agir ;
2. s'appuyer sur la machine à états : n'écrire que si la transition est encore possible.

## Décision

**La machine à états.** `ActivateSubscriptionOnPaymentSucceeded` appelle
`repository.save(subscription, { expectedStatus: 'PENDING' })`, qui exécute

```sql
UPDATE subscriptions SET status = 'ACTIVE', … WHERE id = $1 AND status = 'PENDING'
```

Si aucune ligne n'est touchée, la transition était déjà faite : le cas d'usage ne
publie rien et l'événement est acquitté.

## Conséquences

Aucune table supplémentaire, donc aucune migration et aucune croissance : la table
`processed_events` grossit d'une ligne par événement traité, indéfiniment, et demande
une politique d'archivage.

La garantie ne dépend pas de l'identifiant d'événement, que `payment` est libre de
choisir. Deux événements distincts décrivant la même activation sont traités une fois,
ce qu'une table d'identifiants aurait laissé passer.

La course qui reste : un `payment.succeeded` arrivé **avant** que notre ligne existe
serait ignoré. Elle n'existe pas dans ce parcours, parce que `CreateSubscription`
insère la ligne `PENDING` **avant** d'appeler `payment`, donc avant que quiconque
puisse publier à son sujet.

L'inverse non plus n'est pas perdu : si le paiement réussit alors que notre appel HTTP
a expiré, l'abonnement est encore `PENDING` et l'événement le rattrape — c'est
l'objet de [003](003-paiement-synchrone-avec-filet-async.md).

Test qui verrouille la décision : `ne publie qu'une fois si le même événement est livré
deux fois`, dans `tests/messaging/redis-streams.integration.test.ts`, sur un vrai Redis.

## Alternative écartée

**La table `processed_events`.** Elle règle le problème général — y compris pour des
effets sans état vérifiable, comme envoyer un courriel — mais ici l'état de
l'abonnement *est* ce vérifiable, et il est déjà dans la base. On aurait dupliqué une
information que l'on sait déjà interroger, avec un archivage à maintenir.
