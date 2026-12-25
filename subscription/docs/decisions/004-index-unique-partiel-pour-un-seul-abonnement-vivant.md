# 004 — Index unique partiel pour un seul abonnement vivant par utilisateur

**État** : adoptée · **Date** : décembre 2026

## Contexte

Règle métier : un utilisateur ne porte qu'un seul abonnement `PENDING` ou `ACTIVE` à la
fois. `CreateSubscription` la vérifie déjà, en lisant puis en insérant.

Deux requêtes simultanées peuvent passer cette vérification en même temps — les deux
lisent « aucun abonnement vivant », les deux insèrent. Sans rien de plus en base,
l'utilisateur se retrouve avec deux abonnements actifs, donc deux paiements, et
`post`/`event` ne savent plus lequel suivre.

## Décision

Déplacer la règle dans PostgreSQL, avec un **index unique partiel** :

```sql
CREATE UNIQUE INDEX "subscriptions_one_live_per_user"
    ON "subscriptions" ("user_id")
    WHERE "status" IN ('PENDING', 'ACTIVE');
```

Côté code, la contrainte `P2002` de Prisma est convertie dans l'erreur métier déjà
utilisée par le contrôle de cohérence : `SubscriptionAlreadyPendingOrActive`, donc `409`.
Les deux couches rendent exactement la même réponse, que la règle ait été prise par le
cas d'usage ou par le moteur.

## Conséquences

La règle devient vraie même si le code applicatif change, si un second exemplaire du
service tourne, ou si quelqu'un écrit dans la base à la main. C'est le seul endroit où
une contrainte d'unicité est réellement garantie.

Le filtre `WHERE` est ce qui rend l'index compatible avec l'historique : un utilisateur
peut accumuler autant d'abonnements `CANCELLED` ou `FAILED` qu'il veut, ils ne sont pas
dans l'index. Un `UNIQUE (user_id)` simple aurait interdit de souscrire à nouveau après
une résiliation, ce qui est absurde.

Coût : l'erreur remonte maintenant par deux chemins, et il faut que les deux donnent le
même résultat. Un test d'intégration sur PostgreSQL vérifie le second chemin — la
version en mémoire du dépôt simule la même contrainte, pour que les tests HTTP rapides
la voient aussi.

## Alternatives écartées

**Garder uniquement le contrôle applicatif.** La course reste ouverte, et une
double souscription payée est une erreur visible du client.

**Sérialiser par transaction `SERIALIZABLE` ou par verrou applicatif.** Résout le
problème, mais paie le coût de sérialisation sur toutes les écritures, y compris celles
qui ne se disputent rien. L'index unique ne coûte rien aux écritures sans conflit.

**Une colonne booléenne `is_live` calculée, rendue unique avec `user_id`.** Possible,
mais elle dualise l'information : l'état *est* déjà la source de « vivant », et une
colonne calculée peut diverger de lui.
