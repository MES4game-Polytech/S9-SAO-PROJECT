# Service `registration` — PolyBird

Service de PolyBird chargé des inscriptions aux événements : inscription, consultation
paginée, historique des événements passés et désinscription. Il possède sa propre base
PostgreSQL (`registrations`), interroge `event` en HTTP lors d'une inscription pour
vérifier l'existence de l'événement et récupérer sa date de fin (`endsAt`), et échange
les faits métier sur Redis Streams.

- Documentation en ligne : `/docs` (spécification : [docs/openapi.yaml](docs/openapi.yaml))
- **[Essayer le service à la main](docs/essai-manuel.md)** — démarrer, appeler les routes,
  observer PostgreSQL et les streams Redis, même sans le service `event`
- Modèle métier, cycle de vie et justifications : [docs/domain-model.md](docs/domain-model.md)
- Choix d'architecture tracés : [docs/decisions/](docs/decisions/)

## Ce qui est fait

**Domaine et cas d'usage**, sans dépendance à un framework : entité `Registration` et
règle `canBeCancelled`, erreurs métier portant leur code HTTP (`EventNotFound`,
`RegistrationNotFound`, `ForbiddenAction`, `AlreadyRegistered`,
`EventAlreadyEnded`, `EventServiceUnavailable`), cas d'usage `CreateRegistration`,
`DeleteRegistration`, `GetRegistration`, `ListRegistrations`, et gestionnaires
`UpdateRegistrationsOnEventUpdated` / `DeleteRegistrationsOnEventDeleted`.

**Adaptateurs** : repository Prisma (`registrations`), client HTTP `HttpEventGateway`
vers `event` avec timeout et retries (`502` si rejet inattendu, `503` si injoignable),
publisher et consommateur Redis Streams (consumer group `registration`, `XACK`,
`XAUTOCLAIM`, dead-letter `polybird:events:dead`), guard JWT, validation Zod, erreurs
`application/problem+json`, logs structurés pino corrélés par `x-request-id`, `/health`,
`/ready` et `/docs`.

**Tests** : unitaires (domaine, cas d'usage, adaptateurs sur faux supports), e2e HTTP
(boot, auth JWT, lecture, écriture), test de persistance Prisma contre PostgreSQL et
test d'intégration Redis Streams.

## Lancer

À la racine du dépôt, `compose.yml` démarre PostgreSQL (publié sur **`5433`**) et
Redis (publié sur **`6379`**) :

```bash
docker compose up -d
cd registration
cp .env.example .env            # DATABASE_URL utilise localhost:5433
npm ci
npm run db:generate
npm run db:migrate
npm run dev                     # http://localhost:3004
```

Vérifie que le service, la base et Redis répondent :

```bash
curl -s http://localhost:3004/ready
# {"status":"ok","service":"registration","checks":{"database":{"status":"ok"},"events":{"status":"ok"}},"requestId":"..."}
```

> Sous PowerShell, `curl` est un alias de `Invoke-WebRequest` : utilise
> `curl.exe -s http://localhost:3004/ready` ou `Invoke-RestMethod http://localhost:3004/ready`.

## Tester

Depuis le dossier `registration/` (avec `docker compose up -d` lancé à la racine pour
`test:db` et `test:e2e`, PostgreSQL sur `5433` et Redis sur `6379`) :

```bash
cd registration
npm test          # tests unitaires et tests rapides (sans base ni Redis)
```

Pour les tests d'intégration et de bout en bout, utilise la base dédiée
**`registration_test`** (créée au premier démarrage du conteneur via
`scripts/db/01-test-database.sh`, car ces suites vident la table avec `deleteMany()`).
Passe **`TEST_DATABASE_URL`** pour `test:db` et **`DATABASE_URL`** pour `test:e2e`
(sinon `tests/setup/env.ts` utilise un port factice `55999`, ce qui fait échouer les
appels base de données avec une erreur `500`) :

> Si ton volume `registration-pgdata` existait déjà avant l'ajout du script :
> `docker compose exec registration-db psql -U polybird -d postgres -c "CREATE DATABASE registration_test OWNER polybird;"`

**Git Bash :**

```bash
DATABASE_URL=postgresql://polybird:polybird@localhost:5433/registration_test npm run db:deploy
TEST_DATABASE_URL=postgresql://polybird:polybird@localhost:5433/registration_test npm run test:db
DATABASE_URL=postgresql://polybird:polybird@localhost:5433/registration_test npm run test:e2e
```

**PowerShell :**

```powershell
$env:DATABASE_URL="postgresql://polybird:polybird@localhost:5433/registration_test"
npm run db:deploy

$env:TEST_DATABASE_URL="postgresql://polybird:polybird@localhost:5433/registration_test"
npm run test:db

npm run test:e2e
```

## Consulter l'état

| Outil | Commande / Adresse | Usage |
| --- | --- | --- |
| Prisma Studio | `npm run db:studio` (`http://localhost:5555`) | parcourir la table `registrations` via `DATABASE_URL` |
| Swagger UI | `http://localhost:3004/docs` | explorer et tester l'API (`Authorize` avec un JWT) |
| Stream Redis | `docker compose exec redis redis-cli XRANGE polybird:events - +` | voir les événements publiés et reçus |
| Groupes & pending | `docker compose exec redis redis-cli XINFO GROUPS polybird:events` | vérifier l'avancement du groupe `registration` |
| Messages en attente | `docker compose exec redis redis-cli XPENDING polybird:events registration` | repérer un événement non acquitté |
| Dead-letter | `docker compose exec redis redis-cli XRANGE polybird:events:dead - +` | voir les enveloppes invalides écartées |

## API

Préfixe `/api/v1/registrations`, protégé partout par Bearer JWT (`sub` obligatoire,
`role` par défaut `user`). `userId` n'est jamais lu dans le corps de la requête.

| Méthode | Route | Rôle | Codes |
| --- | --- | --- | --- |
| `POST` | `/` | S'inscrire à un événement (`{ eventId }`) | `201` `400` `401` `404` `409` `502` `503` |
| `GET` | `/` | Liste paginée (`page`, `pageSize`, `sort`, `timeframe`, `eventId`, `userId` admin) | `200` `400` `401` |
| `GET` | `/:id` | Détail d'une inscription (propriétaire ou admin) | `200` `400` `401` `403` `404` |
| `DELETE` | `/:id` | Désinscription (suppression physique si `endsAt > now`) | `204` `400` `401` `403` `404` `409` |

Erreurs au format `application/problem+json` (RFC 9457), avec `requestId` repris du
header `x-request-id`. Détails et schémas dans `/docs`.

Routes publiques d'exploitation (sans `/api/v1`) : `GET /health` (liveness),
`GET /ready` (readiness base + Redis) et `GET /docs` (Swagger UI).

## Catalogue d'événements

Stream lu dans `EVENTS_STREAM` (défaut `polybird:events`). Chaque entrée `XADD` porte
deux champs : `type` et `event` (enveloppe JSON `{ id, type, occurredAt, requestId?, payload }`).
Consumer group `registration` (`XGROUP CREATE ... '0' MKSTREAM`), `XACK` après traitement
réussi, `XAUTOCLAIM` des orphelins après 30 s. Les enveloppes illisibles ou payloads
invalides sont envoyés vers `<EVENTS_STREAM>:dead` (`polybird:events:dead`) puis acquittés.

| Type | Sens | Payload | Effet |
| --- | --- | --- | --- |
| `event.updated` | consomme | `{ eventId, endsAt }` | met à jour `endsAt` sur toutes les inscriptions de l'événement |
| `event.deleted` | consomme | `{ eventId }` | supprime toutes les inscriptions de l'événement |
| `registration.created` | publie | `{ registrationId, userId, eventId, createdAt }` | notifie une nouvelle inscription (`notification`, `event`) |
| `registration.deleted` | publie | `{ registrationId, userId, eventId, deletedAt }` | notifie une désinscription |

**Idempotence.** Redis Streams livre au moins une fois. `updateMany` et `deleteMany`
ciblent `eventId` : si aucune inscription ne correspond, l'opération est un no-op et le
message est acquitté. Les événements d'autres services sont acquittés sans effet.

## Scénario de démonstration

Depuis `registration/` dans **Git Bash** (avec `npm run dev` lancé dans un autre terminal) :

```bash
# 1. Générer un jeton de développement (même secret et issuer que auth)
TOKEN=$(npm run -s dev:token -- --role user)

# 2. Lister ses inscriptions (vide au départ)
curl -s http://localhost:3004/api/v1/registrations \
  -H "Authorization: Bearer $TOKEN"

# 3. S'inscrire à un événement (avec event lancé : 201 + Location ; sans event : 503)
EVENT_ID=$(node.exe -e "console.log(crypto.randomUUID())")
curl -i -s -X POST http://localhost:3004/api/v1/registrations \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -H "x-request-id: demo-1" -d "{\"eventId\":\"$EVENT_ID\"}"

# 4. Vérifier les faits publiés dans Redis Streams
docker compose -f ../compose.yml exec redis redis-cli XRANGE polybird:events - +
```

Le `x-request-id: demo-1` est propagé vers `event`, repris dans les logs, dans les
réponses d'erreur `problem+json` et dans les événements publiés. Pour un guide complet
incluant la simulation de `event.updated`, `event.deleted` et du dead-letter, voir
[docs/essai-manuel.md](docs/essai-manuel.md).

## Branché sur le compose du groupe

Le `compose.yml` à la racine ne démarre que `registration-db` et `redis` pour le
développement local. Pour intégrer le service à la plateforme complète :

```yaml
  registration-db:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: polybird
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: registration
    volumes: [registration-pgdata:/var/lib/postgresql/data]
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -h 127.0.0.1 -U polybird -d registration"]
      interval: 5s
      timeout: 3s
      retries: 10

  registration-migrate:
    build: { context: ./registration, target: build }
    command: ["npx", "prisma", "migrate", "deploy"]
    environment: *registration-env
    depends_on: { registration-db: { condition: service_healthy } }

  registration:
    build: ./registration
    ports: ["3004:3000"]
    environment: *registration-env
    depends_on:
      registration-migrate: { condition: service_completed_successfully }
      redis: { condition: service_started }
    restart: unless-stopped
```

avec l'ancre d'environnement :

```yaml
x-registration-env: &registration-env
  DATABASE_URL: postgresql://polybird:${POSTGRES_PASSWORD}@registration-db:5432/registration
  JWT_SECRET: ${JWT_SECRET}
  JWT_ISSUER: polybird-auth
  REDIS_URL: redis://redis:6379
  EVENTS_STREAM: polybird:events
  EVENT_URL: http://event:3000/api/v1
```

Le gateway doit router `/api/v1/registrations` vers `registration:3000` et exposer
`/docs/registration/` vers le `/docs` du service.

## Variables d'environnement

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `PORT` | `3000` | port d'écoute du service (`3004` dans `.env.example` pour le dev local) |
| `SERVICE_NAME` | `registration` | nom retourné par `/health` et `/ready` |
| `LOG_LEVEL` | `info` | niveau de logs pino |
| `DATABASE_URL` | — | URL PostgreSQL dédiée (`localhost:5433` en local avec `compose.yml`) |
| `JWT_SECRET` | — | secret JWT partagé avec `auth` (32 caractères min.) |
| `JWT_ISSUER` | `polybird-auth` | émetteur JWT attendu |
| `REDIS_URL` | `redis://localhost:6379` | URL du bus Redis |
| `EVENTS_STREAM` | `polybird:events` | stream partagé de la plateforme |
| `EVENT_URL` | — | base d'URL du service `event` (ex. `http://localhost:3003/api/v1`) |
| `EVENT_TIMEOUT_MS` | `2000` | timeout par tentative HTTP vers `event` |
| `EVENT_RETRIES` | `2` | retries après la première tentative |
| `CORS_ORIGINS` | `http://localhost:5173` | origines autorisées (séparées par des virgules) |

## Structure

```text
registration/
├── src/
│   ├── main.ts                         # bootstrap Nest
│   ├── app.ts                          # configuration HTTP (helmet, CORS, requestId, pino, Swagger)
│   ├── app.module.ts                   # composition root racine
│   ├── config.ts                       # variables d'environnement validées par Zod
│   ├── contexts/registration/
│   │   ├── registration.module.ts      # composition root du contexte
│   │   ├── domain/                     # entité, ports, erreurs, événements (sans Nest/Prisma)
│   │   ├── use-cases/                  # un cas d'usage par action / événement consommé
│   │   └── infrastructure/
│   │       ├── http/                   # contrôleur et DTO HTTP
│   │       ├── persistence/            # adaptateur Prisma du repository
│   │       └── event/                  # adaptateur HTTP vers le service event
│   ├── infrastructure/
│   │   ├── database/                   # schéma Prisma, migrations, PrismaService
│   │   ├── http/                       # guard JWT, filtre problem+json, pipe Zod, health/ready
│   │   └── messaging/                  # publisher et consumer Redis Streams
│   └── shared/                         # erreurs et types partagés
├── scripts/
│   └── dev-token.ts                    # générateur de JWT de développement
├── tests/
├── docs/
│   ├── domain-model.md                 # modèle métier et données
│   ├── openapi.yaml                    # spécification OpenAPI 3.1
│   ├── essai-manuel.md                 # guide pas-à-pas à la main
│   └── decisions/                      # ADR (décisions d'architecture)
├── Dockerfile
├── prisma.config.ts
├── vitest.config.ts
├── vitest.e2e.config.ts
├── eslint.config.js
├── tsconfig.json
└── package.json
```

## Commandes utiles

```bash
npm run lint && npm run typecheck && npm run build
npm test | test:db | test:e2e
npm run db:generate | db:migrate | db:deploy | db:studio
npm run dev:token -- --sub <uuid> [--role admin] [--ttl 3600]
```

## Documentation

- [Essayer le service à la main](docs/essai-manuel.md)
- [Modèle métier et données](docs/domain-model.md)
- [Décisions d'architecture](docs/decisions/)
- [OpenAPI](docs/openapi.yaml)
