# 002 — Stockage local de `endsAt` et synchronisation via événements

**État** : adoptée

## Contexte

Pour filtrer les inscriptions à venir (`timeframe=upcoming`) ou passées (`timeframe=past`),
trier par date de fin (`sort=endsAt` / `-endsAt`) et bloquer la désinscription après la fin
d'un événement, le service `registration` doit connaître `endsAt`.

Interroger le service `event` en HTTP à chaque `GET /api/v1/registrations` créerait un fort
couplage temporel, multiplierait les appels réseau et rendrait la pagination/tri SQL
impossibles.

## Décision

- Chaque ligne de `registrations` stocke une copie locale de `endsAt` (`ends_at`), récupérée
  auprès de `event` lors du `POST /api/v1/registrations`.
- La table porte un index `(user_id, ends_at DESC)` et un index `(event_id)`.
- Le consommateur Redis Streams (`EventEventsConsumer`) maintient cette copie à jour :
  - `event.updated` → met à jour `endsAt` sur toutes les inscriptions de `eventId` ;
  - `event.deleted` → supprime toutes les inscriptions de `eventId`.

## Conséquences

- Les lectures (`GET /`, `GET /:id`) et la vérification temporelle du `DELETE /:id` restent
  100 % locales et fonctionnent même si `event` est temporairement indisponible.
- La cohérence de `endsAt` et des suppressions en cascade est **éventuelle** (décalage lié
  au traitement asynchrone du stream Redis).
- Si un événement `event.updated` ou `event.deleted` n'est jamais publié par `event`, les
  lignes locales peuvent diverger.
