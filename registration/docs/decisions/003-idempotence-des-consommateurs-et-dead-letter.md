# 003 — Consommateurs idempotents, acquittement sélectif et dead-letter

**État** : adoptée

## Contexte

Redis Streams livre les messages **au moins une fois** (reprise d'orphelins via `XAUTOCLAIM`,
redémarrages, offset `'0'`). De plus, le stream `polybird:events` est partagé par toute la
plateforme : `registration` reçoit donc des événements d'autres domaines (`auth`, `post`,
`payment`, `subscription`, etc.) et peut recevoir des enveloppes corrompues.

Confondre un message invalide avec une panne technique bloquerait le consumer group en
boucle de retries infinie.

## Décision

Dans `EventEventsConsumer` :
1. **Enveloppe illisible ou payload invalide** (échec de parsing JSON ou validation Zod) :
   le message est copié dans `<EVENTS_STREAM>:dead` (`polybird:events:dead`) avec la raison
   et l'identifiant d'origine, puis acquitté (`XACK`).
2. **Type d'événement hors périmètre** (ni `event.updated` ni `event.deleted`) ou `eventId`
   non-UUID : acquitté immédiatement sans effet.
3. **Idempotence** : `updateMany` et `deleteMany` ciblent `eventId`. Si aucune ligne ne
   correspond (`result === 0`), l'opération est un no-op et le message est acquitté.
4. **Panne technique** (exception DB / Redis pendant le `dispatch`) : le message n'est **pas**
   acquitté et sera repris par `XAUTOCLAIM` après `ORPHAN_IDLE_MS` (30 s).

## Conséquences

- Le stream ne reste pas bloqué par un message poison ou par des événements d'autres services.
- Le rejeu d'un `event.updated` ou `event.deleted` est sûr et ne produit pas d'effet de bord
  indésirable.
- Les messages envoyés en dead-letter sont observables via `XRANGE polybird:events:dead - +`.
