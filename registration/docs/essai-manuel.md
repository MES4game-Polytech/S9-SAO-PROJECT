# Essayer le service à la main

But de ce document : pouvoir, seul, démarrer `registration`, appeler chaque route HTTP et
voir concrètement ce qui change dans PostgreSQL et dans les streams Redis — même sans le
service `event`.

Chaque action est accompagnée de sa **commande exacte**, du **résultat attendu** et de ce
que ce résultat prouve.

Les commandes utilisent **bash** (**Git Bash** sous Windows).

---

## 1. Ce que tu manipules

```text
                       ┌──────────────┐
   curl (toi)  ──────▶ │ registration │ ──▶ PostgreSQL  base registration (table registrations)
                       │  port 3004   │
                       └──────┬───────┘
                              │  XADD / XREADGROUP / XACK
                       ┌──────▼───────┐
                       │     Redis    │  stream polybird:events (+ polybird:events:dead)
                       └──────────────┘
```

Quatre mots suffisent pour lire ce qui se passe dans Redis :

| Mot | Ce que c'est ici |
| --- | --- |
| **stream** | une liste appendue, `polybird:events`. Chaque entrée a un identifiant de position croissant (ex. `1798233109493-0`). |
| **enveloppe** | le contenu d'une entrée : deux champs, `type` (le nom de l'événement) et `event` (le JSON `{id, type, occurredAt, requestId?, payload}`). |
| **groupe de consommateurs** | `registration`. Chaque microservice a son groupe et lit le stream de son côté. |
| **en attente (pending)** | les messages distribués au groupe mais pas encore acquittés (`XACK`). Revenir à `0` signifie « traité jusqu'au bout ». |

---

## 2. Démarrer, vérifier, arrêter

### Démarrer PostgreSQL et Redis

Depuis la **racine du dépôt** (`S9-SAO-PROJECT`) :

```bash
docker compose up -d
docker compose ps
```

Tu dois voir `registration-db` (port `5433`) et `redis` (port `6379`) en état `healthy`.

### Démarrer le service `registration` (Terminal 1)

```bash
cd registration
cp .env.example .env            # une seule fois (DATABASE_URL pointe sur localhost:5433)
npm install
npm run db:generate
npm run db:migrate
npm run dev
```

Tu dois voir `Nest application successfully started` et le serveur écouter sur
`http://localhost:3004`.

### Vérifier que le service est vivant et prêt (Terminal 2)

```bash
# Liveness : le processus répond (sans tester les dépendances)
curl -s http://localhost:3004/health

# Readiness : exécute réellement SELECT 1 (PostgreSQL) et PING (Redis)
curl -s http://localhost:3004/ready
```

> **Sous PowerShell**, `curl` est un alias de `Invoke-WebRequest` : utilise
> `curl.exe -s http://localhost:3004/ready` (ou `Invoke-RestMethod http://localhost:3004/ready`).

Résultat attendu pour `/ready` :

```json
{"status":"ok","service":"registration","checks":{"database":{"status":"ok"},"events":{"status":"ok"}},"requestId":"..."}
```

| Quoi | Adresse |
| --- | --- |
| API | `http://localhost:3004` |
| Swagger UI | `http://localhost:3004/docs` |
| PostgreSQL | `localhost:5433` (`polybird` / `polybird`, base `registration`) |
| Prisma Studio | `npm run db:studio` → `http://localhost:5555` |
| Redis | `localhost:6379` |

---

## 3. Préparer ta session Git Bash

Tout le reste du guide s'exécute dans le **même Terminal 2 (Git Bash)**, depuis le dossier
**`registration/`**.

```bash
cd registration                 # si tu n'y es pas déjà
API=http://localhost:3004
R="docker compose -f ../compose.yml exec -T redis redis-cli"
DB="docker compose -f ../compose.yml exec -T registration-db psql -U polybird -d registration -tAc"
```

Génère un jeton utilisateur et un jeton admin avec le script `scripts/dev-token.ts` :

```bash
TOKEN=$(npm run -s dev:token -- --role user)
ADMIN_TOKEN=$(npm run -s dev:token -- --role admin)
echo "TOKEN=${TOKEN:0:30}..."
echo "ADMIN_TOKEN=${ADMIN_TOKEN:0:30}..."
```

Le script génère automatiquement un UUID pour `sub` si tu ne passes pas `--sub <uuid>`.
*(Si tu veux voir le `sub` exact d'un jeton, ou en fixer un : `TOKEN=$(npm run -s dev:token -- --sub <uuid> --role user)`.)*

---

## 4. Exercice 1 — Authentification et validation

### Sans jeton → `401 Unauthorized`

```bash
curl -i -s "$API/api/v1/registrations"
```

Attendu : `HTTP/1.1 401 Unauthorized`, header `WWW-Authenticate: Bearer`, corps
`application/problem+json`.

### Jeton invalide → `401 Unauthorized`

```bash
curl -i -s "$API/api/v1/registrations" -H "Authorization: Bearer nimporte-quoi"
```

Attendu : `HTTP/1.1 401 Unauthorized`, header `WWW-Authenticate: Bearer error="invalid_token"`.

### Liste vide avec jeton valide → `200 OK`

```bash
curl -s "$API/api/v1/registrations" -H "Authorization: Bearer $TOKEN"
```

Attendu :

```json
{"items":[],"page":1,"pageSize":20,"total":0}
```

### Paramètre de requête invalide → `400 Bad Request`

```bash
curl -i -s "$API/api/v1/registrations?timeframe=invalid" -H "Authorization: Bearer $TOKEN"
```

Attendu : `HTTP/1.1 400 Bad Request` en `application/problem+json`.

---

## 5. Exercice 2 — Inscription sans le service `event`

```bash
EVENT_ID=$(node.exe -e "console.log(crypto.randomUUID())")
echo "EVENT_ID=$EVENT_ID"

curl -i -s -X POST "$API/api/v1/registrations" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "x-request-id: manuel-503" \
  -d "{\"eventId\":\"$EVENT_ID\"}"
```

Attendu : `HTTP/1.1 503 Service Unavailable`, corps `application/problem+json` contenant :
- `"type": "https://polybird/errors/event-service-unavailable"`
- `"requestId": "manuel-503"`

Et aucune ligne n'est créée en base :

```bash
$DB "select count(*) from registrations;"
```

Attendu : `0`.

---

## 6. Exercice 3 — Faux serveur `event` et inscription réussie (`201`)

### Lancer un faux serveur `event` (Terminal 3)

Ce mini serveur Node natif répond sur `GET /events/:eventId` avec des dates différentes
selon l'événement demandé (ce qui permet de tester le tri, `404` et `409 event-already-ended`
sans jamais modifier la base à la main) :

```bash
node -e "
const http = require('http');
const EVENTS = {
  '11111111-1111-4111-8111-111111111111': '2028-01-01T12:00:00.000Z',
  '22222222-2222-4222-8222-222222222222': '2027-06-01T12:00:00.000Z',
  '33333333-3333-4333-8333-333333333333': '2025-01-15T12:00:00.000Z',
};
http.createServer((req, res) => {
  const match = req.url?.match(/^\/events\/([^/?]+)/);
  if (req.method === 'GET' && match) {
    const id = match[1];
    if (id === '99999999-9999-4999-8999-999999999999') {
      res.writeHead(404);
      res.end();
      return;
    }
    const endsAt = EVENTS[id] ?? '2028-01-01T12:00:00.000Z';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id, endsAt }));
    return;
  }
  res.writeHead(404);
  res.end();
}).listen(3003, () => console.log('Mock event on http://localhost:3003'));
"
```

Vérifie que `registration/.env` contient bien `EVENT_URL=http://localhost:3003` (si tu la
modifies, redémarre `npm run dev`).

### Créer une inscription (Terminal 2)

```bash
EVENT_ID=11111111-1111-4111-8111-111111111111
curl -i -s -X POST "$API/api/v1/registrations" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "x-request-id: manuel-201" \
  -d "{\"eventId\":\"$EVENT_ID\"}"
```

Attendu :
- `HTTP/1.1 201 Created`
- Header `Location: /api/v1/registrations/<id>`
- Corps JSON avec `id`, `userId`, `eventId`, `endsAt`, `createdAt`.

Récupère l'identifiant de cette inscription en base :

```bash
REG_ID=$($DB "select id from registrations where event_id = '$EVENT_ID' limit 1;" | tr -d '[:space:]')
echo "REG_ID=$REG_ID"
```

Vérifie que l'événement `registration.created` a été publié dans Redis Streams :

```bash
$R XRANGE polybird:events - +
```

Tu dois voir une entrée `type = registration.created` dont le JSON `event` contient
`"requestId":"manuel-201"` et `"eventId":"<EVENT_ID>"`.

---

## 7. Exercice 4 — Règles métier à la création (`409`, `400`, `404`)

### Double inscription → `409 Conflict`

Rejoue exactement la même requête avec le même `$EVENT_ID` et le même `$TOKEN` :

```bash
curl -i -s -X POST "$API/api/v1/registrations" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"eventId\":\"$EVENT_ID\"}"
```

Attendu : `409 Conflict` avec `"type": "https://polybird/errors/already-registered"`.

### Champ supplémentaire interdit (`.strict()`) → `400 Bad Request`

```bash
curl -i -s -X POST "$API/api/v1/registrations" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"eventId\":\"$EVENT_ID\",\"endsAt\":\"2028-01-01T12:00:00.000Z\"}"
```

Attendu : `400 Bad Request` (`endsAt` est déterminé côté serveur, jamais fourni par le client).

### Événement déjà terminé à l'inscription → `409 Conflict`

Le faux serveur renvoie `2025-01-15T12:00:00.000Z` pour l'identifiant `33333333-...` :

```bash
curl -i -s -X POST "$API/api/v1/registrations" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"eventId":"33333333-3333-4333-8333-333333333333"}'
```

Attendu : `409 Conflict` (`"type": "https://polybird/errors/event-already-ended"`).

### Événement inexistant → `404 Not Found`

Le faux serveur renvoie `404` pour l'identifiant `99999999-...` :

```bash
curl -i -s -X POST "$API/api/v1/registrations" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"eventId":"99999999-9999-4999-8999-999999999999"}'
```

Attendu : `404 Not Found` (`"type": "https://polybird/errors/event-not-found"`).

### UUID invalide → `400 Bad Request`

```bash
curl -i -s -X POST "$API/api/v1/registrations" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"eventId":"pas-un-uuid"}'
```

Attendu : `400 Bad Request`.

---

## 8. Exercice 5 — Consultation, filtres, tri et droits

### Ajouter deux inscriptions supplémentaires (dates distinctes, sans modifier la base)

Avec une seule inscription, le tri ne se voit pas. Utilise les événements distincts du
faux serveur `event` (`22222222-...` en `2027-06-01`, et un 3ᵉ créé puis passé dans le
passé via un vrai événement Redis `event.updated` — aucune requête SQL directe) :

```bash
# 2e inscription : événement à venir plus proche (2027-06-01 via le faux serveur event)
EVENT_ID_2=22222222-2222-4222-8222-222222222222
curl -s -X POST "$API/api/v1/registrations" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d "{\"eventId\":\"$EVENT_ID_2\"}" > /dev/null

# 3e inscription : créée sur un événement à venir, puis passée en 2025 via event.updated
EVENT_ID_3=44444444-4444-4444-8444-444444444444
curl -s -X POST "$API/api/v1/registrations" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d "{\"eventId\":\"$EVENT_ID_3\"}" > /dev/null

$R XADD polybird:events '*' \
  type event.updated \
  event "{\"id\":\"evt-past-1\",\"type\":\"event.updated\",\"occurredAt\":\"2027-01-01T12:00:00.000Z\",\"payload\":{\"eventId\":\"$EVENT_ID_3\",\"endsAt\":\"2025-01-15T12:00:00.000Z\"}}"
sleep 1
```

Tu as maintenant **3 inscriptions** (`2028-01-01`, `2027-06-01` et `2025-01-15`).

### Liste paginée filtrée par `timeframe` et `sort`

```bash
# Uniquement les événements à venir, triés par date de fin décroissante (2028 puis 2027)
curl -s "$API/api/v1/registrations?page=1&pageSize=10&timeframe=upcoming&sort=-endsAt" \
  -H "Authorization: Bearer $TOKEN"

# Même filtre, tri croissant (2027 puis 2028)
curl -s "$API/api/v1/registrations?timeframe=upcoming&sort=endsAt" \
  -H "Authorization: Bearer $TOKEN"

# Toutes les inscriptions, triées de la plus ancienne création à la plus récente
curl -s "$API/api/v1/registrations?sort=createdAt" \
  -H "Authorization: Bearer $TOKEN"

# Uniquement l'historique (événements passés → uniquement celle de 2025)
curl -s "$API/api/v1/registrations?timeframe=past" \
  -H "Authorization: Bearer $TOKEN"
```

Attendu :
- `upcoming` + `sort=-endsAt` → `total: 2` (`2028-01-01` puis `2027-06-01`) ;
- `upcoming` + `sort=endsAt` → `total: 2` (`2027-06-01` puis `2028-01-01`) ;
- `sort=createdAt` → `total: 3` (ordre de création) ;
- `timeframe=past` → `total: 1` (`2025-01-15`).

### Détail par identifiant

```bash
curl -i -s "$API/api/v1/registrations/$REG_ID" \
  -H "Authorization: Bearer $TOKEN"
```

Attendu : `HTTP/1.1 200 OK` avec le JSON de l'inscription.

### Droits d'accès (`403` pour un autre utilisateur, `200` pour un admin)

```bash
OTHER_TOKEN=$(npm run -s dev:token -- --role user)

# Autre utilisateur → 403 Forbidden
curl -i -s "$API/api/v1/registrations/$REG_ID" \
  -H "Authorization: Bearer $OTHER_TOKEN"

# Admin → 200 OK
curl -i -s "$API/api/v1/registrations/$REG_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN"
```

### Inscription inconnue → `404 Not Found`

```bash
UNKNOWN_ID=$(node.exe -e "console.log(crypto.randomUUID())")
curl -i -s "$API/api/v1/registrations/$UNKNOWN_ID" \
  -H "Authorization: Bearer $TOKEN"
```

Attendu : `404 Not Found` (`"type": "https://polybird/errors/registration-not-found"`).

---

## 9. Exercice 6 — Désinscription (`DELETE`)

### Refus pour un autre utilisateur → `403 Forbidden`

```bash
curl -i -s -X DELETE "$API/api/v1/registrations/$REG_ID" \
  -H "Authorization: Bearer $OTHER_TOKEN"
```

### Désinscription par le propriétaire → `204 No Content`

```bash
curl -i -s -X DELETE "$API/api/v1/registrations/$REG_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "x-request-id: manuel-del"
```

Attendu : `HTTP/1.1 204 No Content` (sans corps).

Vérifie la suppression physique en base et l'événement publié :

```bash
$DB "select count(*) from registrations where id = '$REG_ID';"
$R XREVRANGE polybird:events + - COUNT 3
```

Attendu : `0` en base, et une entrée `type = registration.deleted` avec `"requestId":"manuel-del"`.

### Désinscription d'un événement déjà terminé → `409 Conflict`

Utilise l'inscription `EVENT_ID_3` (passée en `2025-01-15` via `event.updated` au §8) :

```bash
PAST_REG_ID=$($DB "select id from registrations where event_id = '$EVENT_ID_3' limit 1;" | tr -d '[:space:]')
curl -i -s -X DELETE "$API/api/v1/registrations/$PAST_REG_ID" \
  -H "Authorization: Bearer $TOKEN"
```

Attendu : `409 Conflict` (`"type": "https://polybird/errors/event-already-ended"`).

*(Recrée ensuite une inscription sur `$EVENT_ID` pour les exercices 7 et 8 :)*

```bash
curl -s -X POST "$API/api/v1/registrations" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d "{\"eventId\":\"$EVENT_ID\"}" > /dev/null
```

---

## 10. Exercice 7 — Consommer `event.updated`

Envoie un événement `event.updated` dans Redis Streams pour repousser `endsAt` en 2029 :

```bash
$R XADD polybird:events '*' \
  type event.updated \
  event "{\"id\":\"evt-upd-1\",\"type\":\"event.updated\",\"occurredAt\":\"2027-01-01T12:00:00.000Z\",\"payload\":{\"eventId\":\"$EVENT_ID\",\"endsAt\":\"2029-06-01T18:00:00.000Z\"}}"

sleep 1
$DB "select id, event_id, ends_at from registrations where event_id = '$EVENT_ID';"
$R XPENDING polybird:events registration
```

Attendu : `ends_at` passe à `2029-06-01 18:00:00+00`, et `XPENDING` indique `0`.

---

## 11. Exercice 8 — Consommer `event.deleted` (et idempotence)

```bash
$R XADD polybird:events '*' \
  type event.deleted \
  event "{\"id\":\"evt-del-1\",\"type\":\"event.deleted\",\"occurredAt\":\"2027-01-01T12:05:00.000Z\",\"payload\":{\"eventId\":\"$EVENT_ID\"}}"

sleep 1
$DB "select count(*) from registrations where event_id = '$EVENT_ID';"
$R XPENDING polybird:events registration
```

Attendu : `0` ligne restante en base et `XPENDING` à `0`.

Rejouer le même message une seconde fois ne produit aucune erreur : l'opération est un
no-op idempotent et le message est acquitté.

---

## 12. Exercice 9 — Tester le dead-letter

Envoie volontairement une enveloppe JSON cassée :

```bash
$R XADD polybird:events '*' type event.updated event "ceci-nest-pas-du-json"
sleep 1
$R XRANGE polybird:events:dead - +
$R XPENDING polybird:events registration
```

Attendu : l'entrée apparaît dans `polybird:events:dead` avec `reason = enveloppe illisible`
et `XPENDING` reste à `0` (le stream n'est pas bloqué).

---

## 13. Exercice 10 — Vérifier l'état des groupes Redis

```bash
$R XINFO GROUPS polybird:events
$R XPENDING polybird:events registration
```

`lag` et `pending` doivent être à `0` lorsque tout est traité.

---

## 14. Ce que tu vois, et ce que ça veut dire

| Symptôme | Lecture |
| --- | --- |
| `503 event-service-unavailable` sur `POST` | normal sans `event` (ou faux serveur arrêté) |
| `502 event-rejected` sur `POST` | `event` a répondu avec un statut hors `200`, `404` et `5xx` |
| `400` sur `POST` avec `eventId` vide | `node` dans Git Bash a renvoyé `stdout is not a tty` → utilise `node.exe` |
| `401` sur toutes les routes métier | `JWT_SECRET` / `JWT_ISSUER` différent de celui utilisé pour signer le jeton |
| `P1000: Authentication failed` à `db:migrate` | `DATABASE_URL` pointe sur `5432` au lieu de **`5433`** |
| Message dans `polybird:events:dead` | enveloppe illisible ou payload invalide volontairement écarté et acquitté |
| `XPENDING` non nul | échec technique (DB/Redis) lors du traitement ; regarde les logs pino |

---

## 15. Pièges courants

- **Terminal.** `curl`, `API=...`, `$(...)` sont en syntaxe **bash** (Git Bash). Sous
  PowerShell, utilise `curl.exe`.
- **`node` vs `node.exe` dans Git Bash.** Si `$(node -e ...)` affiche `stdout is not a tty`
  et laisse la variable vide, remplace `node` par `node.exe`.
- **Dossier courant.** `npm run dev:token` doit être exécuté depuis `registration/`.
- **Date dans le passé.** Le faux serveur `event` doit renvoyer une date `endsAt` **future**,
  sinon `POST` renvoie `409 event-already-ended`.
- **Port PostgreSQL.** `compose.yml` publie PostgreSQL sur **`5433`** (le `5432` est souvent
  pris par une instance PostgreSQL locale).

---

## 16. Repartir de zéro

### Vider les données en gardant Docker allumé

```bash
$DB "truncate registrations;"
$R DEL polybird:events polybird:events:dead
$R XGROUP CREATE polybird:events registration 0 MKSTREAM
```

### Supprimer les conteneurs, volumes et images Docker

Depuis la racine du dépôt (`S9-SAO-PROJECT`) :

```bash
# Arrêter et supprimer conteneurs, réseau et volumes (efface la base et Redis)
docker compose down -v

# Supprimer aussi toutes les images associées à compose.yml
docker compose down -v --rmi all
```

*(Pour supprimer uniquement les images construites localement : `--rmi local`. Pour une image
précise : `docker image rm <nom-ou-id>`.)*

Pour tout relancer proprement depuis zéro :

```bash
docker compose up -d
cd registration
npm run db:migrate
npm run dev
```
