# 001 — NestJS comme cadre, domaine isolé des décorateurs

**État** : adoptée · **Date** : 26 décembre 2026

## Contexte

Le sujet propose de repartir des TP (« `product` / `cart` sont de bons modèles à
copier-adapter ») et note la qualité du code, pas le framework. Le service central
de la promotion est déjà en NestJS avec un domaine sans décorateurs ; `payment`
sera lu, défendu et peut-être repris par la même personne.

## Décision

Même cadre et même découpage : `domain/` et `use-cases/` sans un seul import de
Nest, adaptateurs en `infrastructure/`, jonction par jetons dans le module.

## Conséquences

- Un cas d'usage se teste avec `new CreatePayment(unDepot, unPublication)` : ni
  conteneur, ni base, ni port.
- La cohérence entre les deux services prime sur la préférence personnelle : on
  ne change pas d'habitudes en changeant de dossier.
- Coût : cinq fichiers de câblage pour trois routes. C'est le prix payé une fois.

## Alternatives écartées

- **Express minimal.** Moins de code, mais il faudrait réécrire à la main la
  validation, `problem+json`, le JWT, les logs structurés et la pagination —
  c'est-à-dire réinventer mal ce que le service central fait déjà bien.
- **Nest « tout décoré »**, entités comprises. Le domaine se retrouverait marié à
  l'ORM et au framework, et les tests unitaires exigeraient une base.
