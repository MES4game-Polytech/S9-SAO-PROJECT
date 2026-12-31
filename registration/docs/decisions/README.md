# Décisions d'architecture — service `registration`

Une décision par fichier, au format *contexte → décision → conséquences*. Elles sont
numérotées dans l'ordre où elles ont été prises, et aucune n'est retirée quand elle est
dépassée : une décision remplacée garde son numéro et porte la mention *Remplacée par*.

| Numéro | Décision | État |
| --- | --- | --- |
| [001](001-suppression-physique-et-pas-de-statut.md) | Suppression physique et absence de colonne `status` | adoptée |
| [002](002-stockage-de-endsat-et-synchronisation-par-evenements.md) | Stockage local de `endsAt` et synchronisation via événements | adoptée |
| [003](003-idempotence-des-consommateurs-et-dead-letter.md) | Consommateurs idempotents, acquittement sélectif et dead-letter | adoptée |
| [004](004-verification-synchrone-de-event.md) | Vérification synchrone du service `event` avec timeout et retries | adoptée |
| [005](005-composition-partagee-entre-production-et-tests.md) | Composition partagée entre production et tests (`createApp`) | adoptée |

## Points à confirmer avec les autres groupes

1. **URL du service `event`.** `HttpEventGateway` appelle `GET {EVENT_URL}/events/:eventId`
   (il attend donc `EVENT_URL` incluant le préfixe d'API si `event` expose `/api/v1/events/:id`).
   À vérifier lors de l'intégration finale avec `event`.
2. **Nom du stream Redis.** Le service utilise `polybird:events` par défaut (`EVENTS_STREAM`).
   Toutes les composantes de la plateforme doivent partager la même valeur.
3. **Offset de création du consumer group.** Le consumer group `registration` est créé avec
   l'offset `'0'` (`MKSTREAM`) pour ne manquer aucun événement émis avant son démarrage. Sur
   un stream non écrêté, un premier démarrage rejoue l'historique ; le rejeu reste sûr grâce
   à l'idempotence ([003](003-idempotence-des-consommateurs-et-dead-letter.md)), mais un
   `XTRIM` ou un passage à `$` pourra être décidé au niveau plateforme.
4. **Contrats des payloads.** Les événements publiés (`registration.created`,
   `registration.deleted`) et consommés (`event.updated`, `event.deleted`) sont décrits dans
   [../domain-model.md](../domain-model.md#5-%C3%A9v%C3%A9nements-redis-streams). À valider
   avec `event` et `notification`.
