# 001 — NestJS comme cadre, domaine isolé des décorateurs

**État** : adoptée · **Date** : décembre 2026

## Contexte

Le module demande un service HTTP avec authentification, validation, erreurs
homogènes, accès à une base et à un bus d'événements, le tout découpé en couches
testables. Les supports de travaux pratiques étaient construits sur Express nu. Il
fallait choisir entre poursuivre sur Express, avec les couches écrites à la main, et
un cadre qui fournit ces pièces.

## Décision

NestJS comme cadre, à une condition : **aucun décorateur Nest dans `domain/` ni dans
`use-cases/`**. Ces dossiers n'importent que TypeScript standard. Les décorateurs
vivent dans `infrastructure/` (contrôleurs, adaptateurs, modules) et le câblage des
cas d'usage passe par `useFactory` et des jetons `Symbol`, pas par `@Injectable()`.

## Conséquences

Ce que le cadre donne gratuitement, et qu'il a fallu réinventer sinon : l'injection de
dépendances, une garde d'authentification déclarée une fois pour toutes (`APP_GUARD`),
un filtre d'exception global (`APP_FILTER`), les hooks d'arrêt propre qui branchent
`/health` sur la fermeture du pool et du bus.

Ce qu'il coûte : la friction ESM avec `module: NodeNext` (extensions `.js` dans les
imports, import nommé de `pino-http`), et la verbosité des `useFactory` — sept
fournisseurs explicites là où `@Injectable()` aurait suffi.

Ce que la contrainte « pas de décorateur dans le domaine » achète : les 37 tests du
domaine et des cas d'usage tournent en construisant les objets directement, sans
conteneur. Le domaine se relit sans connaître Nest, et se porterait sur un autre cadre
sans réécriture.

## Alternatives écartées

**Express nu, comme les travaux pratiques.** Il aurait fallu écrire la garde, le
filtre, le conteneur et les hooks de soi, pour un résultat identique. Le temps gagné
aurait été perdu ailleurs.

**Nest avec `@Injectable()` partout, y compris dans les cas d'usage.** Moins de
plumbing, mais le domaine dépendrait alors de `@nestjs/common` : les tests
d'exigences métier auraient besoin du conteneur, et le modèle métier ne serait plus
indépendant de la technologie — ce que le découpage en couches demandait justement.
