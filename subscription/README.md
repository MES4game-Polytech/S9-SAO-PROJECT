# Service `subscription` — PolyBird

Service central de PolyBird : l'abonnement premium, qui ouvre le droit de créer des
événements et de publier sans limite de caractères. Le service possède sa base
PostgreSQL, appelle `payment` en synchrone pour débiter, et publie les changements de
droits sur Redis Streams pour que `post` et `event` appliquent les leurs.

- Documentation en ligne : `/docs` (à travers le gateway, `/docs/subscription/`)
- Modèle métier, états et justifications : [docs/domain-model.md](docs/domain-model.md)
- Choix d'architecture tracés : [docs/decisions/](docs/decisions/)

## Ce qui est fait

**Domaine et cas d'usage**, sans dépendance à un framework : entité `Subscription` et
ses transitions, catalogue de plans, erreurs métier portant leur code HTTP,
`CreateSubscription`, `CancelSubscription`, `GetSubscription`, `ListSubscriptions`,
gestionnaires `payment.succeeded` / `payment.failed`.

**Adaptateurs** : repository Prisma (avec compare-and-set), appel `payment` avec
timeout et retries, publisher et consommateur Redis Streams, guard JWT, validation
Zod, erreurs `problem+json`, logs corrélés, `/health`, `/ready`, `/docs`.

**Tests** : 100 au total, dont 95 dans `npm test`. Unitaires (domaine, cas d'usage,
adaptateurs sur faux supports), e2e HTTP (garde, validation, propriété, formats), et deux
suites d'intégration qui tapent une vraie base et un vrai Redis — sautées, pas rouges,
quand le service manque. Le scénario de bout en bout tourne dans son propre processus,
avec son port et son stream : le service réel lance son consommateur, qui volerait les
messages de la suite d'intégration Redis s'ils partageaient le même groupe.

## Lancer

Avec Docker, le service seul et ses dépendances :

```bash
cd subscription
cp .env.example .env          # POSTGRES_PASSWORD et JWT_SECRET sont requis
docker compose up -d --build
curl -s localhost:3005/ready  # {"status":"ok",…} si la base et le bus répondent
```

En local, avec un PostgreSQL et un Redis déjà démarrés :

```bash
cp .env.example .env
npm ci
npm run db:generate && npm run db:migrate
npm run dev                   # http://localhost:3005
```

## Tester

```bash
npm test          # suite complète — les suites d'intégration se déclarent sautées
npm run test:db   # repository Prisma contre PostgreSQL
npm run test:e2e  # scénario complet sur la vraie application
```

`test:db` et `test:e2e` demandent les deux services et les migrations appliquées :

```bash
docker run -d --name sub-db -e POSTGRES_USER=polybird -e POSTGRES_PASSWORD=polybird \
  -e POSTGRES_DB=subscriptions -p 5433:5432 postgres:17-alpine
docker run -d -p 6379:6379 redis:7-alpine
DATABASE_URL=postgresql://polybird:polybird@localhost:5433/subscriptions npx prisma migrate deploy
DATABASE_URL=postgresql://polybird:polybird@localhost:5433/subscriptions npm run test:db
DATABASE_URL=postgresql://polybird:polybird@localhost:5433/subscriptions npm run test:e2e
```

## API

Préfixe `/api/v1/subscriptions`, partout sous Bearer JWT (`sub` obligatoire, `role`
par défaut `user`). Le `userId` n'est jamais pris dans le corps.

| Méthode | Route | Rôle | Codes |
| --- | --- | --- | --- |
| `POST` | `/` | Souscrire, payer, activer | `201` `400` `401` `409` `502` `503` |
| `GET` | `/` | Liste paginée (`page` `pageSize` `status` `sort` `userId`) | `200` `400` `401` |
| `GET` | `/:id` | Détail, propriétaire ou admin | `200` `400` `401` `403` `404` |
| `POST` | `/:id/cancel` | `ACTIVE → CANCELLED` | `200` `400` `401` `403` `404` `409` |

Erreurs en `application/problem+json` (RFC 9457), `requestId` repris du
`x-request-id` reçu. Détails et exemples dans `/docs`.

## Catalogue d'événements

Stream unique lu dans `EVENTS_STREAM` (défaut `polybird:events`). Chaque entrée
`XADD` porte deux champs : `type` et `event` (l'enveloppe
`{ id, type, occurredAt, requestId?, payload }` en JSON). Consumer group
`subscription`, `XACK` après traitement, `XAUTOCLAIM` des orphelins, enveloppes
illisible envoyées dans `polybird:events:dead`.

| Type | Sens | Payload | Consommateurs et effet |
| --- | --- | --- | --- |
| `payment.succeeded` | consomme | `{ paymentId, referenceId, userId, amountCents }` | active le `PENDING` dont `referenceId` est l'identifiant |
| `payment.failed` | consomme | `{ paymentId, referenceId, userId, amountCents, reason }` | passe le `PENDING` en `FAILED` |
| `subscription.activated` | publie | `{ subscriptionId, userId, plan, startsAt, endsAt }` | `post` et `event` ouvrent les droits premium |
| `subscription.cancelled` | publie | `{ subscriptionId, userId, cancelledAt }` | `post` et `event` révoquent les droits |

**Idempotence.** Le stream livre au moins une fois, donc un même événement peut être
reçu deux fois. Le `PENDING → ACTIVE` est écrit par un
`UPDATE … WHERE status = 'PENDING'` : la seconde livraison ne touche aucune ligne et
ne republie rien. Un événement désignant un abonnement inconnu est acquitté sans rien
faire.

## Scénario de démonstration

```bash
# 1. un jeton (en attendant le service auth : même secret, mêmes claims)
TOKEN=$(npm run -s dev:token -- --sub $(docker exec sub-db psql -U polybird -tAc \
  "select gen_random_uuid()") --role user)

# 2. souscrire : payment répond SUCCEEDED, l'abonnement devient ACTIVE
curl -s -X POST localhost:3005/api/v1/subscriptions \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H 'x-request-id: demo-1' -d '{"plan":"PREMIUM_MONTHLY"}'

# 3. le fait publié, avec l'enveloppe du contrat
docker exec -it polybird-redis redis-cli XRANGE polybird:events - +

# 4. la liste ne montre que ses abonnements
curl -s localhost:3005/api/v1/subscriptions -H "authorization: Bearer $TOKEN"

# 5. résilier : second événement, droits révoqués chez post et event
curl -s -X POST localhost:3005/api/v1/subscriptions/<id>/cancel -H "authorization: Bearer $TOKEN"
```

Le `x-request-id: demo-1` revient dans la réponse, dans les logs et dans
`subscription.activated` : c'est le fil qui permet de suivre une requête de bout en bout.

## Branché sur le compose du groupe

`compose.yml` dans ce dossier ne démarre que le service central. Pour la plateforme
complète, le bloc à ajouter à la racine :

```yaml
  subscription-db:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: polybird
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: subscriptions
    volumes: [subscription-data:/var/lib/postgresql/data]
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -h 127.0.0.1 -U polybird -d subscriptions"]
      interval: 5s
      timeout: 3s
      retries: 10

  subscription-migrate:
    build: { context: ./subscription, target: build }
    command: ["npx", "prisma", "migrate", "deploy"]
    environment: *subscription-env
    depends_on: { subscription-db: { condition: service_healthy } }

  subscription:
    build: ./subscription
    ports: ["3005:3000"]
    environment: *subscription-env
    depends_on:
      subscription-migrate: { condition: service_completed_successfully }
      redis: { condition: service_started }
    restart: unless-stopped
```

avec, dans les ancres d'environnement :

```yaml
x-subscription-env: &subscription-env
  DATABASE_URL: postgresql://polybird:${POSTGRES_PASSWORD}@subscription-db:5432/subscriptions
  JWT_SECRET: ${JWT_SECRET}
  JWT_ISSUER: polybird-auth
  REDIS_URL: redis://redis:6379
  EVENTS_STREAM: polybird:events
  PAYMENT_URL: http://payment:3000
```

Le gateway doit router `/api/v1/subscriptions` vers `subscription:3000` et exposer
`/docs/subscription/` sur le `/docs` du service.

## Variables d'environnement

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `PORT` | `3000` | port d'écoute (3000 en conteneur, publication 3005 en dev) |
| `DATABASE_URL` | — | base `subscriptions`, propre au service |
| `JWT_SECRET` | — | même secret que `auth`, sinon ses tokens sont refusés |
| `JWT_ISSUER` | `polybird-auth` | émetteur attendu |
| `REDIS_URL` | `redis://localhost:6379` | bus d'événements |
| `EVENTS_STREAM` | `polybird:events` | stream partagé de la plateforme |
| `PAYMENT_URL` | — | base d'URL du service sous contrat |
| `PAYMENT_TIMEOUT_MS` | `2000` | délai par tentative |
| `PAYMENT_RETRIES` | `2` | retries après le premier essai |
| `CORS_ORIGINS` | `http://localhost:5173` | origines autorisées, liste séparée par des virgules |
| `LOG_LEVEL` | `info` | niveau pino |

## Commandes

```bash
npm run lint && npm run typecheck && npm run build
npm run db:generate | db:migrate | db:deploy | db:studio
npm run dev:token -- --sub <uuid> [--role admin]   # jeton de développement
```
