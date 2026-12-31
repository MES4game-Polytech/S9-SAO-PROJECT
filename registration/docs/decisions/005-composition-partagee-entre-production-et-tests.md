# 005 — Composition partagée entre production et tests (`createApp`)

**État** : adoptée

## Contexte

Si les tests HTTP montent manuellement une application NestJS différente de celle de la
production, certains middlewares globaux (`helmet`, `requestId`, `pinoHttp`, CORS, Swagger)
peuvent être oubliés, masquant des bugs réels (ex. `requestId` absent des réponses d'erreur
`problem+json`).

## Décision

La création et la configuration de l'application Express/Nest sont centralisées dans
`createApp()` ([src/app.ts](../../src/app.ts)). `src/main.ts` ne fait qu'appeler
`createApp()` puis `app.listen(config.PORT)`.

Les tests e2e s'appuient sur cette même composition (avec des doublures pour les ports
externes lorsque nécessaire).

## Conséquences

- Ce qui est testé en e2e inclut fidèlement les en-têtes de sécurité, la génération et
  propagation de `x-request-id`, le filtre `ProblemJsonFilter` et la validation Zod.
- Le point d'entrée `main.ts` reste minimal et sans logique métier.
