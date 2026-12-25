# 006 — Composition d'application partagée entre production et tests

**État** : adoptée · **Date** : décembre 2026

## Contexte

Le scénario de bout en bout construit l'application à partir de `AppModule` et vérifie
les réponses HTTP réelles. À sa première exécution, trois tests passent et un échoue :
`x-request-id` absent de la réponse, `requestId: undefined` dans le corps
`problem+json`.

Ce n'était pas une erreur du test. Le middleware de corrélation et le logger étaient
branchés dans `main.ts`, le fichier qui lance le serveur — donc absents de l'application
que le test construisait. Le test exerçait un empilement que la production ne produit
pas, et le contraire était vrai aussi : rien ne prouvait que la production, elle, était
bien câblée.

## Décision

Extraire la composition dans `src/app.ts`, qui exporte `createApp()` : helmet, puis
corrélation, puis logger, puis CORS, puis hooks d'arrêt, puis documentation.

`main.ts` réduit à ce qui ne peut pas être partagé — appeler `createApp()`, écouter,
quitter sur erreur. Le test appelle `createApp()` comme `main.ts`.

## Conséquences

Un test qui passe exerce la même pile que celle qui tourne en conteneur. C'est la
seule façon dont un test d'intégration peut prouver un ordre de middlewares : l'ordre
n'est pas dans `AppModule`, il est dans la composition.

L'ordre est maintenant une décision écrite à un seul endroit, avec sa raison : le
corrélateur avant le logger, sinon la première ligne de log d'une requête n'a pas
d'identifiant, et le `genReqId` de pino lit justement `req.requestId`.

Ce que la décision ne règle pas : `createApp()` suppose `process.cwd()` pour retrouver
`docs/openapi.yaml`. C'est vrai en développement et dans l'image, où le Dockerfile copie
`docs/` à côté de `dist/` et ne change pas répertoire de travail. Un déménagement du
point d'entrée casserait `/docs` — vérifié par le test qui la requête.

## Alternative écartée

**Recopier les middlewares dans le test.** Le test serait passé immédiatement. Il aurait
fallu penser à recopier chaque nouveau middleware à la main, et l'oublier aurait donné un
test vert sur une production défaillante — exactement le défaut que le test venait de
révéler.
