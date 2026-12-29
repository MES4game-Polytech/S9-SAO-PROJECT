# Tester les deux services ensemble, étape par étape

But : lancer `payment` et `subscription` en même temps, déclencher une souscription,
et voir le même objet exister à deux endroits — une ligne dans chaque base, un fait
sur le bus, un fichier de journaux qui raconte l'ordre réel.

Tout se tape dans **un terminal bash** (Git Bash sous Windows va très bien), depuis
la **racine du dépôt**. Un second onglet sert aux journaux. Les sorties citées sont
celles vérifiées le 26 décembre 2026 avec les deux compositions telles quelles.

## 0. Ce que tu manipules

```text
curl ──▶ subscription :3005 ──HTTP──▶ payment :3006
              │                          │
       base 5433                   base 5434
              └──────────┬───────────────┘
                    Redis :6380      ← le bus, forcé d'être le même
                    stream polybird:events
```

| Port sur ton poste | Ce que c'est |
| --- | --- |
| 3005 | API `subscription` |
| 3006 | API `payment` |
| 5433 / 5434 | base PostgreSQL de `subscription` / de `payment` |
| 6379 / 6380 | Redis de la compose de `subscription` / de celle de `payment` |

Deux `docker compose`, donc deux réseaux, deux bases et **deux Redis**. C'est le
piège de l'exercice, et il est silencieux : si tu ne forces rien, les appels HTTP
marcheront parfaitement et les événements ne se croiseront jamais, sans la moindre
erreur pour te le dire. Trois choses doivent être d'accord : le **même Redis**, le
**même `EVENTS_STREAM`**, le **même `JWT_SECRET`**.

Prérequis : Docker Desktop démarré, et un `.env` dans chaque dossier (`cp
.env.example .env`) portant le **même** `JWT_SECRET` des deux côtés. Secret
différent → `payment` répond 401 à tout, et `subscription` traduit ça en 502.

```bash
cd <chemin>/S9-SAO-PROJECT
```

## 1. Démarrer

```bash
docker compose -f payment/compose.yml up -d --build
```

Puis `subscription`, en le branchant sur le bus de `payment` :

```bash
REDIS_URL=redis://host.docker.internal:6380 \
PAYMENT_URL=http://localhost:3006/api/v1 \
EVENTS_STREAM=polybird:events \
docker compose -f subscription/compose.yml up -d --build
```

Trois choses à comprendre dans cette ligne, parce que tout le reste en dépend :

- `PAYMENT_URL` est lue **depuis le conteneur** `subscription`. Le nom de service
  `payment` n'existe pas dans son réseau (autre projet compose) : on passe par
  `host.docker.internal`, le nom par lequel un conteneur joint le poste hôte, sur
  le port publié 3006.
- `REDIS_URL` désigne le Redis d'en face, publié sur 6380 — le 6379 local est déjà
  pris par la compose de `subscription`.
- `PAYMENT_URL` s'écrit **avec `/api/v1`**, la convention du contrat : la variable
  est la base de l'API. Sans le préfixe, tu obtiendras un `502` libellé « paiement
  refusé » qui n'a strictement rien à voir avec un refus.

Sous PowerShell, les préfixes `VAR=valeur commande` ne fonctionnent pas :

```powershell
$env:REDIS_URL="redis://host.docker.internal:6380"
$env:PAYMENT_URL="http://localhost:3006/api/v1"
$env:EVENTS_STREAM="polybird:events"
docker compose -f subscription/compose.yml up -d --build
```

## 2. Vérifier l'accord avant n'importe quoi d'autre

C'est l'étape qu'on saute, et c'est celle qui fait perdre une heure.

```bash
docker compose -f subscription/compose.yml exec -T subscription \
  sh -c 'echo $PAYMENT_URL; echo $REDIS_URL; echo $EVENTS_STREAM'
```

Tu dois lire exactement :

```text
http://host.docker.internal:3006/api/v1
redis://host.docker.internal:6380
polybird:events
```

Puis les deux sondes de disponibilité :

```bash
curl -s -o /dev/null -w "payment      %{http_code}\n" http://localhost:3006/ready
curl -s -o /dev/null -w "subscription %{http_code}\n" http://localhost:3005/ready
```

Deux `200`. Un `503` se lit dans le corps de la réponse, qui nomme la dépendance
en défaut (`database` ou `events`).

## 3. Poser les quatre aides de session

Elles resservent à chaque étape ; tape-les une fois, dans cet onglet.

```bash
R()   { docker compose -f payment/compose.yml exec -T redis redis-cli "$@"; }
DBP() { docker compose -f payment/compose.yml exec -T payment-db psql -U polybird -d payments -tAc "$1"; }
DBS() { docker compose -f subscription/compose.yml exec -T subscription-db psql -U polybird -d subscriptions -tAc "$1"; }
T()   { (cd subscription && npm run -s dev:token -- --sub "$1"); }
```

`DBP` et `DBS` interrogent les deux bases sans changer de dossier. `R` parle au
Redis de `payment`, puisque c'est lui qui fait office de bus. `T` fabrique un jeton
signé du même secret que celui que produirait l'`auth` de la plateforme.

## 4. Ouvrir les journaux

Dans un second onglet — et un troisième si tu veux les deux services en parallèle.
C'est là que la démonstration devient visible :

```bash
docker compose -f payment/compose.yml logs -f payment
```

## 5. Souscrire

```bash
USER=$(python -c "import uuid;print(uuid.uuid4())")
TOKEN=$(T $USER)

curl -si -X POST http://localhost:3005/api/v1/subscriptions \
  -H "authorization: Bearer $TOKEN" -H "content-type: application/json" \
  -H "x-request-id: croise-1" -d '{"plan":"PREMIUM_YEARLY"}'
```

**Ce que tu dois voir** : `HTTP/1.1 201 Created`, un en-tête `Location`, et dans le
corps `"status":"ACTIVE"` avec un `paymentId`.

Ce `paymentId` n'est pas fabriqué par `subscription` : c'est la clef primaire d'une
ligne qui existe dans une **autre** base, sur un **autre** port. Un `503` ici veut
dire « payment injoignable » (retourne à l'étape 2) ; un `502` veut dire « joignable
mais refusé » (URL mal écrite ou secret différent).

## 6. Voir le même objet dans les deux bases

```bash
DBS "select id, status, payment_id, price_cents from subscriptions order by created_at desc limit 1"
DBP "select id, reference_id, status, amount_cents from payments order by created_at desc limit 1"
```

```text
7e959ea9-2338-4481-86f2-230c4c08e6ea|ACTIVE|48ffb69a-…|4999
48ffb69a-…|7e959ea9-2338-4481-86f2-230c4c08e6ea|SUCCEEDED|4999
```

Lis la seconde ligne à l'envers : le `reference_id` de `payment` **est** l'`id` de
l'abonnement, et l'`id` du paiement **est** le `payment_id` de l'abonnement. Aucune
clef étrangère ne relie les deux bases — c'est voulu. `payment` recopie une
référence **opaque**, il ignore qu'elle désigne un abonnement, et c'est exactement ce
qui le rend remplaçable par le service d'un autre groupe.

Le montant est le même des deux côtés, et il vient du catalogue de l'hôte : un
prestataire ne décide jamais d'un prix.

## 7. Voir ce qui est passé par le bus

```bash
R XINFO GROUPS polybird:events
```

```text
name
subscription          ← le consumer group du service central, créé sur ce bus
consumers
1
pending
0                     ← tout a été acquitté
lag
0
```

Ce `pending 0` est une preuve, pas un détail : le consommateur de `subscription` a
bien lu et acquitté les faits de `payment`. S'il grimpait à chaque cycle, ce
serait une entrée empoisonnée qui tourne en boucle — c'est exactement l'incident que
raconte la décision 007 du service central.

Compte les faits des deux services, et retrouve ta requête :

```bash
R XRANGE polybird:events - + | grep -o "subscription\.[a-z]*\|payment\.[a-z]*" | sort | uniq -c
R XRANGE polybird:events - + | grep -c croise-1
```

Le `x-request-id` que tu as posé sur le `curl` a traversé deux services et survécu
à la sérialisation de l'événement. C'est le seul fil qui relie, a posteriori, un
fait publié à la requête qui l'a causé.

## 8. Lire l'ordre réel des opérations

Regarde l'onglet de l'étape 4, pour la souscription que tu viens de faire :

```text
payment        POST /api/v1/payments                       ← l'appel synchrone
payment        publié sur polybird:events                  ← payment.succeeded
subscription   201 Created                                 ← ta réponse
subscription   événement traité {result:'already-processed'}
```

La dernière ligne est la plus instructive de la démonstration. Le fait arrive au
consommateur **après** que la voie HTTP a déjà activé l'abonnement : le
`UPDATE … WHERE status='PENDING'` ne trouve plus rien à écrire, le cas d'usage
répond `already-processed`, le consommateur acquitte quand même.

Sans cette idempotence par état, la même souscription produirait deux activations
et deux `subscription.activated`, et tout ce qui branche sur ce fait partirait deux
fois. Tu viens de voir les deux voies de paiement se télescoper sans se marcher
dessus.

## 9. Rejouer, des deux côtés

Depuis l'hôte :

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:3005/api/v1/subscriptions \
  -H "authorization: Bearer $TOKEN" -H "content-type: application/json" -d '{"plan":"PREMIUM_YEARLY"}'
```

`409` : la règle métier de l'hôte — un seul abonnement vivant par utilisateur,
tenue jusqu'à l'index unique partiel de sa base. Ce n'est **pas** l'idempotence du
paiement, qui est inatteignable par `subscription` (il refuse avant d'appeler). On
la vérifie en appelant `payment` en direct :

```bash
REF="rejeu-$(date +%s)"
curl -s -o /dev/null -w "premier  %{http_code}\n" -X POST http://localhost:3006/api/v1/payments \
  -H "authorization: Bearer $TOKEN" -H "content-type: application/json" -d "{\"referenceId\":\"$REF\",\"amountCents\":4200}"
curl -s -o /dev/null -w "rejeu    %{http_code}\n" -X POST http://localhost:3006/api/v1/payments \
  -H "authorization: Bearer $TOKEN" -H "content-type: application/json" -d "{\"referenceId\":\"$REF\",\"amountCents\":4200}"
DBP "select count(*) from payments where reference_id='$REF'"
```

`201` puis `200`, même `id`, une seule ligne, et **un seul** `payment.succeeded`
sur le bus. C'est ce qui empêche un double clic de débiter deux fois — et, chez
l'hôte, d'activer deux fois.

## 10. Le chemin d'échec d'un paiement

Un abonnement ne passe en `FAILED` que si `payment` répond `FAILED`, et l'hôte ne
peut pas le demander : le contrat réserve `simulate` à la démonstration du
prestataire. On l'appelle donc directement :

```bash
curl -s -X POST http://localhost:3006/api/v1/payments -H "authorization: Bearer $TOKEN" \
  -H "content-type: application/json" -d '{"referenceId":"demo-echec","amountCents":4999,"simulate":"fail"}'
```

`"status":"FAILED"`, et un `payment.failed` publié. Le consommateur de
`subscription` le lit, ne trouve aucun abonnement correspondant — `demo-echec` n'est
le UUID de rien — et **l'acquitte en silence** :

```bash
R XPENDING polybird:events subscription     # 0
R XLEN polybird:events:dead                 # inchangé
```

Un fait qui n'est pas adressé pour nous n'est pas une faute : il ne doit bloquer la
file ni grossir le fichier mort. C'est la décision 008 du service central.

## 11. La panne, et le défaut qu'elle révèle

```bash
USER2=$(python -c "import uuid;print(uuid.uuid4())")
TOKEN2=$(T $USER2)

docker compose -f payment/compose.yml stop payment
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:3005/api/v1/subscriptions \
  -H "authorization: Bearer $TOKEN2" -H "content-type: application/json" -d '{"plan":"PREMIUM_MONTHLY"}'
DBS "select status, payment_id from subscriptions where user_id='$USER2'"
```

`503`, et une ligne `PENDING` **sans** `payment_id` : le paiement a peut-être été
accepté, on ne sait pas, l'événement tranchera. Remets `payment` en marche :

```bash
docker compose -f payment/compose.yml start payment
sleep 8
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:3005/api/v1/subscriptions \
  -H "authorization: Bearer $TOKEN2" -H "content-type: application/json" -d '{"plan":"PREMIUM_MONTHLY"}'
```

`409`. Et ce `409` est définitif — vérifié trois fois :

```bash
ADMIN=$( (cd subscription && npm run -s dev:token -- --sub "$USER2" --role admin) )
ID=$(DBS "select id from subscriptions where user_id='$USER2'")
curl -s -o /dev/null -w "cancel proprio -> %{http_code}\n" \
  -X POST "http://localhost:3005/api/v1/subscriptions/$ID/cancel" -H "authorization: Bearer $TOKEN2"
curl -s -o /dev/null -w "cancel admin   -> %{http_code}\n" \
  -X POST "http://localhost:3005/api/v1/subscriptions/$ID/cancel" -H "authorization: Bearer $ADMIN"
```

`409` et `409`. L'utilisateur est enfermé : plus de souscription possible, et aucune
voie API pour libérer la place, même avec le rôle admin. La cause est précise, et
elle troue le filet asynchrone : **si l'appel synchrone n'a jamais atteint `payment`,
il n'y a rien à raconter, donc aucun événement n'arrivera jamais.** Le filet ne
rattrape que ce que `payment` a vu.

Trente secondes de panne suffisent à créer cet état, et il tombe pile sur ceux qui
essaient pendant la fenêtre. Deux issues, à trancher par une décision écrite avant
de coder : autoriser `cancel` depuis `PENDING`, ou faire expirer les `PENDING`
au-delà d'un délai.

## 12. Repartir de zéro

```bash
docker compose -f payment/compose.yml down -v
docker compose -f subscription/compose.yml down -v
```

Le `-v` supprime les volumes : les deux bases et le bus repartent vides, ce qui rend
les comptages des étapes 6 à 10 lisibles. Sans lui, tout s'accumule.

Pour revenir à `subscription` **seul** — sans `payment`, mode dans lequel tu fabriques
les événements toi-même, que son propre guide de test manuel détaille — relance sa
composition **sans** les trois variables de surcharge. Il retrouvera son propre Redis
sur 6379.

## Diagnostics rapides

| Symptôme | Cause la plus probable |
| --- | --- |
| `503` sur `POST /subscriptions` | `PAYMENT_URL` mal orthographiée, ou `payment` arrêté (étape 2) |
| `502` sur `POST /subscriptions` | `PAYMENT_URL` sans `/api/v1`, ou `JWT_SECRET` différent des deux côtés |
| `401` sur n'importe quoi | jeton expiré (une heure) — refais `T $USER` |
| `409` à chaque souscription | un abonnement `PENDING` ou `ACTIVE` existe déjà : `DBS "select id,status from subscriptions where user_id='$USER'"` |
| Stream vide alors tout répond | les deux services ne lisent pas le même Redis : `R` ci-dessus vise 6380, vérifie `$REDIS_URL` côté subscription |
| `payment.succeeded` publiés, `pending` qui grimpe | ton image de `subscription` est ancienne : `docker compose -f subscription/compose.yml up -d --build subscription` |

## Ce que la démonstration prouve

Un seul appel HTTP de l'hôte vers le prestataire, le même objet écrit chez chacun et
relié par une référence que seul l'hôte comprend ; deux voies d'information qui
peuvent arriver dans n'importe quel ordre sans jamais doubler l'effet ; une panne
qui se lit dans un code d'erreur et un journal plutôt que dans un plantage. Et, à
l'étape 11, un trou réel et reproductible — la meilleure raison d'être fier du reste.
