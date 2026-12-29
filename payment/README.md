# payment — paiement simulé (service sous contrat)

Service interchangeable d'une plateforme à l'autre : il ne connaît ni les
abonnements, ni les commandes, ni les réservations de l'hôte. Il connaît une
`referenceId` **opaque**, un payeur désigné par le jeton, un montant. C'est tout,
et c'est ce qui le rend remplaçable par le `payment` d'un autre groupe sans
retoucher le service central.

Contrat de référence (dépôt de cours, hors de celui-ci) :
`Cours-TP/Exercises/contract/payment.openapi.yaml` et `EVENTS.md`. La copie qui a
servi à écrire ce service est celle publiée **dans ce dépôt**,
[`docs/openapi.yaml`](docs/openapi.yaml), servie sur
[http://localhost:3006/docs](http://localhost:3006/docs) — un partenaire n'a pas
besoin de notre arborescence de cours pour nous joindre.

## Lancer

```bash
cd payment
cp .env.example .env          # JWT_SECRET identique à celui de l'hôte
docker compose up -d --build
curl "http://localhost:3006/ready"
```

Ports publiés en développement (le service, lui, écoute sur `PORT=3000`) :

| Hôte | Service |
| --- | --- |
| 3006 | API `payment` |
| 5434 | PostgreSQL du service |
| 6380 | Redis (bus d'événements) |
| 5051 / 5541 | pgAdmin / Redis Insight — `docker compose --profile outils up -d` |

Devant une base vide, appliquer les migrations : `npx prisma migrate deploy`, ou
laisser faire le job `payment-migrate` de la compose.

## Tester

```bash
export TEST_DATABASE_URL=postgresql://polybird:polybird@localhost:5434/payments_test
DATABASE_URL=$TEST_DATABASE_URL npx prisma migrate deploy   # une seule fois

npm test                                    # 55 tests, dont l'intégration Postgres et Redis
npm run test:e2e                            # scénario de bout en bout sur la vraie application
npm run test:contract                       # le script de conformité du cours (voir plus bas)
```

`npm test` passe **sans Docker** : les suites qui exigent une base ou un bus se
déclarent sautées au lieu de rougir, et le disent. 60 tests au total, dont 55
dans `npm test` et 5 dans le scénario de démarrage.

Le contrat, lui, se vérifie avec l'artefact du cours — 27 assertions, aucune
négociable :

```bash
npm run dev:auth-forge &   # fixture : fabrique les JWT que le script demande à l'auth de l'hôte
COMPOSE_DIR=$PWD EVENTS_STREAM=polybird:events \
  ../../Cours-TP/Exercises/contract/check-payment.sh http://localhost:3006/api/v1 http://localhost:3922/api/v1/auth
```

Dernière exécution : `Résultat : 27 OK, 0 KO`. Le script a besoin de `curl`, `jq`
et d'un service d'authentification ; en l'absence de celui des autres groupes,
[`scripts/auth-forge.ts`](scripts/auth-forge.ts) joue son rôle — voir
[Interopérabilité](#interopérabilité).

## Architecture

Clean architecture, même découpage que le service central de la promotion, pour
qu'on circule de l'un à l'autre sans changer d'habitudes :

```text
src/
  config.ts                       environnement validée par Zod : un service mal
                                  configuré refuse de démarrer
  app.ts / main.ts                composition partagée par la production et les tests
  shared/                         DomainError, Page, enveloppe d'événement
  infrastructure/
    http/                         garde JWT, filtre problem+json, x-request-id, /health, /ready
    database/                     client Prisma, schéma, migrations
    messaging/                    client Redis, publication des faits
  contexts/payment/
    domain/                       Payment, ses erreurs, ses événements, les PORTS
    use-cases/                    CreatePayment · GetPayment · ListPayments
    infrastructure/               adaptateurs Prisma et HTTP, jetons d'injection
```

Le domaine et les cas d'usage ne portent **aucun** décorateur Nest : ils se
construisent avec `new CreatePayment(unDepot, unPublication)` dans un test. Ce
sont les modules qui relient les ports aux adaptateurs, par jetons.

Trois règles commandent le reste :

- **Un paiement est un fait, pas un cycle de vie.** Aucune transition, aucune
  colonne `updated_at`. Ce service ne sait pas rembourser — le contrat ne le
  demande pas, et un service sous contrat ne devine pas la demande de demain.
- **L'idempotence est un index unique, pas un `SELECT`.** `UNIQUE (user_id,
  reference_id)` ; un rejeu relit la ligne gagnée et la rend en `200`, **sans
  second événement**. Un `SELECT` avant `INSERT` laisserait passer deux POST
  simultanés, et deux événements activent deux fois l'abonnement de l'hôte.
- **Les identifiants des autres ne nous appartiennent pas.** `user_id` et
  `reference_id` sont des `TEXT`, pas des UUID : le contrat dit `referenceId`
  opaque et ne fixe aucun format à `userId`. Un `sub` d'un autre style devient un
  payeur enregistré, pas une erreur 500.

## Catalogue d'événements

Détail et exemples dans [docs/evenements.md](docs/evenements.md).

| Type | Quand | Payload |
| --- | --- | --- |
| `payment.succeeded` | paiement créé et réussi | `{ paymentId, referenceId, userId, amountCents }` |
| `payment.failed` | paiement créé et refusé (`simulate: "fail"`) | le même, plus `reason` |

Enveloppe conforme à `EVENTS.md` : `{ id, type, occurredAt, requestId?, payload }`,
écrite en **deux champs** XADD (`type` et `event`) sur le stream lu dans
`EVENTS_STREAM`. Ce service ne **consomme rien** : un service sous contrat est «
pull only », il ignore les événements métier de l'hôte.

## Scénario de démonstration

```bash
SUB=6f1c0000-0000-4000-8000-000000000001   # un identifiant d'emprunt, n'importe lequel
JETON=$(npm run -s dev:token -- --sub "$SUB")

# un paiement, puis son rejeu : 201 puis 200, même identifiant
curl -si -X POST localhost:3006/api/v1/payments -H "authorization: Bearer $JETON" \
  -H 'content-type: application/json' -d '{"referenceId":"demo-1","amountCents":4999}'
curl -s  -X POST localhost:3006/api/v1/payments -H "authorization: Bearer $JETON" \
  -H 'content-type: application/json' -d '{"referenceId":"demo-1","amountCents":4999}'

# le chemin d'échec, que l'hôte doit pouvoir scripter
curl -s -X POST localhost:3006/api/v1/payments -H "authorization: Bearer $JETON" \
  -H 'content-type: application/json' -d '{"referenceId":"demo-2","amountCents":4999,"simulate":"fail"}'

# les deux faits, dans le stream
docker compose exec -T redis redis-cli XRANGE polybird:events - +
```

### Croisé avec le service central

`subscription` et `payment` sont deux compositions différentes. Pour qu'un
événement aille de l'un à l'autre, il faut qu'ils lisent le **même** Redis et le
**même** stream, avec le **même** `JWT_SECRET` :

Ce paragraphe suppose la branche `subscription-service` à côté de celle-ci — sur
`main`, `subscription/` n'est encore qu'un squelette et ses commandes échouent. Le
service présent ici se suffit à lui-même : `docker compose up -d` et
`check-payment.sh` se jouent sans aucun voisin.

```bash
cd payment && docker compose up -d                       # publie redis sur 6380
cd ../subscription && \
  REDIS_URL=redis://host.docker.internal:6380 \
  PAYMENT_URL=http://host.docker.internal:3006/api/v1 \
  EVENTS_STREAM=polybird:events docker compose up -d

JETON=$(cd ../subscription && npm run -s dev:token -- --sub "$(python -c 'import uuid;print(uuid.uuid4())')")
curl -s -X POST localhost:3005/api/v1/subscriptions -H "authorization: Bearer $JETON" \
  -H 'content-type: application/json' -d '{"plan":"PREMIUM_MONTHLY"}'
```

Le mode d'emploi complet de ce scénario, journaux et bases des deux côtés compris :
[docs/essai-croise.md](docs/essai-croise.md).

Le `201` attendu porte `status: "ACTIVE"` et un `paymentId` qui est l'identifiant
d'une ligne de la table `payments` de l'autre service. Dans le stream :
`payment.succeeded` puis `subscription.activated`.

## Interopérabilité

**Quel service, de quel groupe.** Ce `payment` est écrit pour être appelé par le
service central de la promotion (`subscription`, même promotion), et pour être
remplacé par le `payment` d'un autre groupe sans que celui-ci change une ligne.
Le sens inverse vaut : quand l'hôte aura son `payment` à lui, le nôtre pourra le
servir.

**Ce qui a été vérifié, et quand.** Le 26 décembre 2026, contre le conteneur
construit par ce dépôt : `check-payment.sh` → **27 OK, 0 KO**. Démo croisée avec
`subscription` rejouée le même jour : création d'abonnement → appel HTTP → ligne
`payments` en base → `payment.succeeded` → `subscription.activated`.

**Comment nous nous sommes branchés l'un de l'autre.** Trois points du contrat
méritaient d'être lus deux fois, et ils sont tous les trois du côté de l'hôte :

1. `PAYMENT_URL` est **la base de l'API, `/api/v1` compris** — c'est ce qu'écrivent
   `payment.openapi.yaml` (`servers`) et `check-payment.sh`. Un adaptateur qui
   réajoute le préfixe obtient `/api/v1/api/v1/payments`, un 404, et — pire — un
   404 classé « refus de paiement ».
2. Le payeur se lit **dans le jeton**. Le corps de la requête n'a pas de champ
   `userId` ; un hôte qui ne relance pas l'en-tête `Authorization` reçoit un 401
   sur chaque appel. Nous renvoyons un 400 explicite si quelqu'un essaie.
3. `referenceId` est **opaque** et `userId` n'a pas de format. Un paiement qui
   exigerait des UUID de la part de l'hôte casse le jour où l'`auth` de la
   plateforme change d'avis.

**Ce qui a coincé.**

- *Le script de conformité ne peut pas tourner sans service d'authentification.*
  Il fabrique ses deux utilisateurs en appelant `AUTH_URL/register` et `/login`,
  et l'`auth` de la plateforme n'est pas encore livré. Plutôt que d'attendre,
  `scripts/auth-forge.ts` joue ces deux routes avec le `JWT_SECRET` partagé :
  fixture de test, hors `src/`, jamais embarquée dans l'image, et à remplacer
  d'un seul paramètre quand l'`auth` réel sera là. `jq` est le second prérequis
  du script, et il n'est pas installé partout.
- *Deux services, deux Redis.* Chacun a sa compose, donc chacun a son bus, et
  rien ne dit quand une publication part dans un stream que personne n'écoute :
  la voie HTTP synchrone, elle, continue de marcher, et l'incident est invisible.
  C'est pour ça que `REDIS_URL` et `EVENTS_STREAM` sont surchargeables dans les
  deux compositions, et que la recette croisée est écrite ci-dessus.
- *Les ports conseillés se marchent dessus.* Le contrat réserve 3005 à `payment`
  en local ; sur nos postes, 3005 est pris par `subscription`. Nous publions 3006
  et le service écoute sur 3000, la valeur que fixe l'annexe B.1.

**Remplacer ce service par celui d'un autre groupe.**
[`compose.swap.yml`](compose.swap.yml) :

```bash
# depuis la racine du dépôt, quand la compose de la plateforme existera
docker compose -f compose.yml -f payment/compose.swap.yml up -d --build
```

Ce fichier ne change que la source de l'image `payment` ; aucun volume, aucune
variable, aucun port n'est particulariste ici, c'est précisément le point du
contrat. En attendant la compose commune, il s'emploie tel quel sur la compose de
ce dossier : `docker compose -f compose.yml -f compose.swap.yml up -d --build`.

## Choix d'architecture

Ils sont écrits, avec les alternatives écartées, dans
[`docs/decisions/`](docs/decisions/). Sept décisions, une par fichier.

## Limites connues

- **Pas de table d'émission.** Si Redis est en panne au moment où le paiement est
  écrit, la publication est journalisée en ERROR et la réponse reste un succès :
  l'hôte a déjà la même information dans la réponse HTTP. L'événement, lui, est
  perdu. Un *outbox* le lendemain coûterait une table et un job ; le contrat ne
  demande pas cette garantie.
- **Remboursement hors périmètre.** Un paiement ne change jamais d'état.
- **Aucune donnée de test embarquée** : les suites créent et vident leurs lignes.
