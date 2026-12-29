# Essayer le service à la main

But de ce document : pouvoir, seul, démarrer `subscription`, appeler ses routes, et
voir ce que ça change dans PostgreSQL et dans les streams Redis. Chaque étape donne la
commande, ce qu'on doit observer, et pourquoi cette observation veut quelque chose.

Il est écrit pour un terminal **bash** (Git Bash sous Windows), depuis la racine du dépôt.
Il ne suppose pas le service `payment` : ce qu'un paiement ferait, tu le fabriques toi-même.

Quand `payment` existe à côté de toi — il est dans ce dépôt — le scénario réel des
**deux services lancés ensemble**, avec les deux bases et le bus partagé à
observer, est détaillé dans
[payment/docs/essai-croise.md](../../payment/docs/essai-croise.md). Ce guide-ci
reste le bon pour comprendre le service tout seul, sans dépendre d'un voisin.

---

## 1. Ce que tu manipules

```
                       ┌──────────────┐
   curl (toi)  ──────▶ │ subscription │ ──▶ PostgreSQL  base subscriptions
                       │  port 3005   │
                       └──────┬───────┘
                              │  XADD / XREADGROUP / XACK
                       ┌──────▼───────┐
                       │     Redis    │  stream polybird:events
                       └──────────────┘
```

Le service parle à deux infrastructures, et c'est tout. Le fichier `payment` n'existe pas
encore : le service l'appellerait par HTTP (`PAYMENT_URL`) et lirait ses événements depuis
le même stream.

Quatre mots suffisent pour lire ce qui se passe dans Redis :

| Mot | Ce que c'est ici |
| --- | --- |
| **stream** | une liste appendue, `polybird:events`. Chaque entrée a un identifiant de position, `1798233109493-0`, qui augmente tout le temps. |
| **enveloppe** | le contenu d'une entrée : deux champs, `type` (le nom de l'événement) et `event` (le JSON `{id, type, occurredAt, requestId?, payload}`). |
| **groupe de consommateurs** | `subscription`. Le stream est partagé par toute la plateforme ; chaque service a son groupe, donc chaque service lit *toute* la file de son côté. |
| **en attente (pending)** | les messages distribués à un groupe mais pas encore acquittés. Revenir à `0` veut dire « traité jusqu'au bout ». |

Une entrée **publiée** n'est pas une entrée **consommée** : c'est la distinction que
`XPENDING` rend visible, et celle que les interfaces graphiques montrent le moins bien.

---

## 2. Démarrer, vérifier, arrêter

```bash
cd S9-SAO-PROJECT/subscription
cp .env.example .env            # une seule fois : POSTGRES_PASSWORD et JWT_SECRET sont requis
docker compose up -d --build
curl -s localhost:3005/ready
```

```text
{"status":"ok","service":"subscription","checks":{"database":{"status":"ok"},"events":{"status":"ok"}},"requestId":"…"}
```

`/ready` est la seule sonde qui essaie vraiment : elle fait un `SELECT 1` et un `PING` Redis.
`/health` répond dès que le processus est vivant, sans rien consulter.

Ports publiés par le compose de développement :

| Quoi | Adresse |
| --- | --- |
| l'API | http://localhost:3005 |
| sa documentation | http://localhost:3005/docs |
| PostgreSQL | `localhost:5433`, utilisateur `polybird`, mot de passe `polybird`, bases `subscriptions` et `subscriptions_test` |
| Redis | `localhost:6379`, sans mot de passe |
| pgAdmin / Redis Insight (à la demande) | http://localhost:5050 · http://localhost:5540 |

Arrêter : `docker compose stop`. Tout perdre et repartir d'une base vide :
`docker compose down -v`.

---

## 3. Préparer ta session de terminal

Tout se passe dans **un seul** terminal : les variables ci-dessous n'existent que dans la
session en cours. Un onglet neuf les efface, et une variable vide produit des commandes
qui paraissent justes mais ne sont pas les mêmes.

```bash
cd S9-SAO-PROJECT/subscription
API=localhost:3005
R="docker compose exec -T redis redis-cli"
DB="docker compose exec -T subscription-db psql -U polybird -d subscriptions -tAc"

Quatre fonctions, et tout le reste du document s'appuie sur elles. Elles existent pour une
raison : les trois identifiants d'un exercice — l'utilisateur, son jeton, son abonnement —
doivent rester **appariés**. Les récupérer séparément est la principale source de fausses
manipulations.

```bash
new_id() {   # un UUID, rendu par la base elle-même
  docker compose exec -T subscription-db psql -U polybird -d postgres -tAc "select gen_random_uuid()"
}

# un utilisateur frais par exercice : c'est ce qui évite les 409 de reproduction
nouvel_utilisateur() {
  USER=$(new_id)
  U=$(npm run -s dev:token -- --sub "$USER")
  echo "utilisateur $USER"
}

# l'abonnement DE CET UTILISATEUR — jamais « le premier PENDING de la table »
mon_abonnement() { ID=$($DB "select id from subscriptions where user_id='$USER'"); echo "$ID"; }

# fabrique l'événement d'un paiement : $2 = succeeded (défaut) ou failed, $3 = paymentId
paye() {
  local type="payment.${2:-succeeded}" extra=""
  [ "$2" = "failed" ] && extra=',"reason":"carte expirée"'
  $R XADD polybird:events '*' type "$type" event \
    "{\"id\":\"$(new_id)\",\"type\":\"$type\",\"occurredAt\":\"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\",\"requestId\":\"manuel-$type\",\"payload\":{\"paymentId\":\"${3:-pay-manuel}\",\"referenceId\":\"$1\",\"userId\":\"$USER\",\"amountCents\":499$extra}}"
}

nouvel_utilisateur
ADMIN=00000000-0000-4000-8000-00000000000a
A=$(npm run -s dev:token -- --sub $ADMIN --role admin)
```

`paye` existe aussi parce que le JSON d'une enveloppe, échappé à la main dans un shell, est
fragile : une apostate de trop et l'événement part avec un `referenceId` coupé. Le tapé une
une apostrophe de trop et l'événement part avec un `referenceId` coupé. La fonction est
écrite une fois, réutilisée vingt fois sans risque.

Le jeton est signé avec le `JWT_SECRET` du `.env` par `scripts/dev-token.ts` : mêmes
claims, même secret que ce que produirait `auth`. `$U` porte le rôle `user`, `$A` le rôle
`admin`.

Vérifie que tu es bien en bash avant d'aller plus loin : `echo $BASH_VERSION` doit
afficher un numéro. Sous PowerShell, `$R` n'est pas une variable, `curl` est un alias, et
les guillemets des enveloppes JSON partent en morceaux.

---

## 4. Fiche des routes

Préfixe `/api/v1/subscriptions`. Partout sous Bearer, `sub` obligatoire, `role` par
défaut `user`.

| Route | Attendu | Ce que la réponse prouve |
| --- | --- | --- |
| `POST /` | `201` avec `Location`, ou `400`, `409`, `502`, `503` | le prix est calculé serveur, l'état dépend du paiement |
| `GET /` | `200`, pagination `{items,page,pageSize,total}` | un utilisateur ne voit que les siens, l'admin voit tout |
| `GET /{id}` | `200`, ou `403`, `404` | la propriété est vérifiée à la lecture |
| `POST /{id}/cancel` | `200`, ou `409` | seule une ligne `ACTIVE` se résilie |
| `GET /health` · `GET /ready` | `200`, `503` pour `/ready` | la seconde a réellement interrogé la base et le bus |

Toutes les erreurs sortent en `application/problem+json`, avec un `type` dérivé du code
métier : `https://polybird/errors/subscription-not-found`,
`…/subscription-already-pending-or-active`, `…/not-subscription-owner`,
`…/invalid-subscription-transition`, `…/unknown-subscription-plan`.

---

## 5. Les refus, avant toute souscription

```bash
curl -s $API/api/v1/subscriptions | tail -1
curl -s $API/api/v1/subscriptions -H "authorization: Bearer un-jeton-faux" | tail -1
curl -s -X POST $API/api/v1/subscriptions -H "authorization: Bearer $U" \
  -H 'content-type: application/json' -d '{"plan":"PREMIUM_MENSUEL"}' | tail -1
curl -s $API/api/v1/subscriptions/pas-un-uuid -H "authorization: Bearer $U" | tail -1
```

Sorties réelles, sur ce qu'on vient de taper :

```text
401  {"type":"https://polybird/errors/http-401","title":"Unauthorized","status":401,"detail":"Missing bearer token",…}
401  {"type":"https://polybird/errors/http-401","title":"Unauthorized","status":401,"detail":"Invalid or expired token",…}
400  {"type":"https://polybird/errors/http-400","title":"Bad Request","status":400,"detail":"plan: Invalid option: expected one of \"PREMIUM_MONTHLY\"|\"PREMIUM_YEARLY\"",…}
400  {"type":"https://polybird/errors/http-400","title":"Bad Request","status":400,"detail":"body: id must be a UUID","instance":"/api/v1/subscriptions/pas-un-uuid",…}
```

Les deux derniers sont des refus de **validation**, typés `http-400` : le corps n'a pas
été compris, le métier n'a jamais été appelé. Les erreurs du métier portent un autre
`type` (`subscription-not-found`, `not-subscription-owner`, `unknown-subscription-plan`…)
et une autre origine. Confondre les deux fait chercher un bug de règle là où c'est le
schéma qui a parlé.

Vérifie justement que le métier n'a pas été appelé : `$DB "select count(*) from
subscriptions"` n'a pas bougé. C'est « la validation est devant le métier », montré au lieu
d'affirmé.

Ajoute `-i` à l'un des appels : le `401` porte `WWW-Authenticate: Bearer`, et
`Bearer error="invalid_token"` quand le jeton est présent mais faux. Le client distingue
ainsi « je n'ai pas essayé » de « j'ai essayé et ça n'a pas marché ».

---

## 6. Souscrire sans `payment` : le chemin dégradé

```bash
curl -si -X POST $API/api/v1/subscriptions -H "authorization: Bearer $U" \
  -H 'content-type: application/json' -H 'x-request-id: exercice-6' \
  -d '{"plan":"PREMIUM_MONTHLY"}' | tail -4
$DB "select id, status, price_cents from subscriptions order by created_at desc limit 1"
$R XLEN polybird:events
```

```text
HTTP/1.1 503 Service Unavailable
x-request-id: exercice-6
content-type: application/problem+json; charset=utf-8

{"type":"https://polybird/errors/payment-unavailable","title":"Payment Service Unavailable","status":503,"detail":"Payment service unavailable for reference 7d531e52-…","requestId":"exercice-6"}
```

```text
7d531e52-ddc2-4af8-9837-810b18d0ec20|PENDING|499   ← la ligne existe, le prix vient du catalogue
8                                                  ← la longueur du stream n'a pas changé
```

Trois choses à lire ensemble. La ligne est **créée** : l'abonnement est une ressource, pas
un résumé de paiement. Elle est `PENDING`, parce que trois tentatives sans réponse ne
disent pas que le débit a échoué — écrire `FAILED` serait une affirmation fausse, et
l'état est terminal. Et **rien n'est publié** : sans certitude, aucun fait ne part vers
`post` et `event`.

Le `x-request-id: exercice-6` est réapparu dans la réponse. Cherche-le maintenant dans les
journaux (`docker compose logs -f subscription`) et, plus loin, dans les événements que
cet abonnement provoquera. C'est le seul fil qui suit une requête à travers plusieurs
services.

---

## 7. Fabriquer le paiement : le consommateur travaille déjà

Le consommateur lit le stream. Il n'a aucune idée de qui y écrit. Tu peux donc jouer le
rôle de `payment`.

```bash
ID=$(mon_abonnement)
echo "ID=[$ID]"
paye "${ID:?aucun abonnement pour cet utilisateur}"
sleep 3
$DB "select status, payment_id, starts_at, ends_at from subscriptions where id='$ID'"
```

`mon_abonnement` cherche l'abonnement **de `$USER`**, pas « le premier `PENDING` de la
table ». La nuance n'est pas stylistique : avec une table qui garde les lignes des exercices
précédents, `where status='PENDING' limit 1` peut te rendre la ligne d'un autre utilisateur.
L'événement fabriqué porte alors le `userId` du courant, la garde de propriété le remarque,
et le consommateur écarte poliment l'événement — rien ne bouge, `XPENDING` reste à `0`, et tu
crois que le consommateur est mort. C'est exactement ce qui m'est arrivé en écrivant ce
document.

```text
ACTIVE|pay-manuel|2026-12-26 09:15:07.124+00|2027-01-25 09:15:07.124+00
```

Le `PENDING` est devenu `ACTIVE`, le `paymentId` vient de l'événement, et `endsAt` vaut
`startsAt` plus la durée du plan — 30 jours pour un mensuel. Regarde l'heure de `startsAt` :
c'est l'instant où le consommateur a traité le message, **pas** le `occurredAt` que tu avais
écrit dans l'enveloppe (`2026-12-25T12:00:00Z`). Un événement raconte ce qui s'est passé
chez un autre service ; les dates métier du service qui le reçoit restent les siennes. C'est
ce qui rend le traitement correct même si l'événement arrive avec trois heures de retard.

Le délai d'environ une seconde n'est pas une latence anormale : le lecteur s'endort 500 ms
entre deux relèves du stream.

Le `${ID:?…}` n'est pas un ornement. Si la requête n'a rien trouvé, la variable est vide,
et sans cette garde ton `XADD` part avec un `referenceId` vide — le consommateur ignore
poliment, et tu passes vingt minutes à croire qu'il ne marche pas. C'est arrivé.

Et le fait publié par ce traitement :

```bash
$R XRANGE polybird:events - + | grep -c '"type":"subscription.activated"'
$R XPENDING polybird:events subscription
```

Un `subscription.activated` de plus, `0` en attente. Ce deuxième chiffre est la vraie
preuve : publier est trivial, acquitter veut dire que la base a été écrite et l'événement
suivant publié.

Regarde-le, ce troisième événement :

```bash
$R XREVRANGE polybird:events + - COUNT 1
```

```text
type
subscription.activated
event
{"id":"06258a56-…","type":"subscription.activated","occurredAt":"2026-12-26T09:15:07.124Z","requestId":"exercice-7","payload":{"subscriptionId":"7d531e52-…","userId":"809f0618-…","plan":"PREMIUM_MONTHLY","startsAt":"…","endsAt":"…"}}
```

Son `requestId` est `exercice-7`, l'identifiant que tu avais mis dans l'événement
**entrant** au point 7, lui-même venu du `x-request-id: exercice-6` que tu avais donné au
`curl` du point 6. La corrélation a survécu à un aller-retour asynchrone : une requête HTTP
d'un côté, un fait publié de l'autre, et le même fil des deux côtés. C'est exactement ce
qu'on demande quand six services doivent être diagnostiqués ensemble.

---

## 8. Rejouer le même événement

Redis livre **au moins une fois**. Un doublon est normal, et le consommateur doit y être
sourd.

```bash
AVANT=$($R XRANGE polybird:events - + | grep -c '"type":"subscription.activated"')
paye "$ID"          # même référence, et pourtant un id d'événement différent
sleep 2
APRES=$($R XRANGE polybird:events - + | grep -c '"type":"subscription.activated"')
echo "$AVANT -> $APRES"
```

Même nombre. La transition s'écrit avec un `UPDATE … WHERE status = 'PENDING'` : la seconde
livraison ne touche aucune ligne, donc elle ne publie rien. Ce n'est pas une table
d'événements traités qui le garantit, c'est l'état de la ressource — voir la décision
`docs/decisions/002-…`.

Note au passage, parce qu'elle est importante : `paye` tire un `id` d'événement neuf à
chaque appel. Ce test prouve donc la propriété la plus forte des deux — deux événements
**distincts** racontant la même activation ne produisent qu'une activation. Une table
d'identifiants traités n'aurait pas vu celle-là.

---

## 9. Paiement refusé

```bash
nouvel_utilisateur
curl -s -o /dev/null -w "%{http_code}\n" -X POST $API/api/v1/subscriptions \
  -H "authorization: Bearer $U" -H 'content-type: application/json' -d '{"plan":"PREMIUM_MONTHLY"}'
ID=$(mon_abonnement)
paye "$ID" failed pay-refuse
sleep 2
$DB "select status, failure_reason from subscriptions where id='$ID'"
```

```text
FAILED|carte expirée
```

Un `payment.failed` qui désigne un `PENDING` connu le passe terminal, avec le motif
enregistré. Et cette fois **aucun événement n'est publié** par `subscription` : l'ouverture
de droits est la seule chose que les autres services ont à appliquer. La notification à
l'utilisateur passe par `notification.requested`, défini par le contrat, et n'est pas
encore branchée — décision `docs/decisions/005-…`.

---

## 10. Résilier

Un abonnement `ACTIVE` seul compte pour résilier. Les exercices d'avant ont laissé des
lignes `PENDING` et `FAILED` : on repart d'un utilisateur neuf, et on garde les trois
identifiants appariés du début à la fin. Rien à retrouver après coup, donc rien à appairer
de travers.

```bash
nouvel_utilisateur                                              # définit USER et U
curl -s -o /dev/null -w "1) POST %{http_code}\n" -X POST $API/api/v1/subscriptions \
  -H "authorization: Bearer $U" -H 'content-type: application/json' -d '{"plan":"PREMIUM_MONTHLY"}'
ID=$(mon_abonnement)                                            # la sienne, pas « le premier PENDING »
echo "2) ID=${ID:0:13}…"
paye "${ID:?}"                                                  # payment.succeeded → ACTIVE
sleep 3
echo "3) état = $($DB "select status from subscriptions where id='$ID'")"
echo "4) cancel : $(curl -s -o /dev/null -w '%{http_code}' -X POST $API/api/v1/subscriptions/$ID/cancel -H "authorization: Bearer $U")"
echo "5) bis    : $(curl -s -X POST $API/api/v1/subscriptions/$ID/cancel -H "authorization: Bearer $U" | grep -o '"type":"[^"]*"')"
sleep 1
$R XREVRANGE polybird:events + - COUNT 1
```

Sorties relevées :

```text
1) POST 503
2) ID=2e490ef1-5bdf…
3) état = ACTIVE
4) cancel : 200
5) bis    : "type":"https://polybird/errors/invalid-subscription-transition"
1798283206678-0  type subscription.cancelled  event {"id":"422708e8-…","payload":{"subscriptionId":"2e490ef1-…","cancelledAt":"…"}}
```

Le `503` de la ligne 1 n'empêche rien : c'est le `payment.succeeded` du §7 qui a fait
`ACTIVE`, et la résiliation travaille sur cet état. La ligne 5 est la règle d'état qui
parle — un `CANCELLED` est terminal, il n'y a pas de « résilier encore ».

**Si tu as quand même besoin de retrouver à qui appartient un abonnement** — un id resté
dans l'historique du terminal, une ligne aperçue dans pgAdmin :

```bash
$DB "select user_id, status from subscriptions where id='<id>'"     # l'inverse aussi marche :
$DB "select id, status from subscriptions where user_id='$USER'"    # ← où est le mien ?
```

Et **le jeton doit correspondre à ce propriétaire** : `cancel` refuse un jeton qui n'est pas
celui du propriétaire… sauf s'il porte le rôle `admin`, qui peut résilier n'importe qui.
Vérifié : `$A` a résilié l'abonnement d'un autre avec un `200`. C'est voulu (un support qui
débloque un client en est un cas d'usage), mais cela veut dire que le rôle admin est bien un
pouvoir, pas une étiquette d'affichage.

`XREVRANGE` prend un début **puis** une fin : `+ -` pour « du plus récent vers le plus
ancien ». Écrire `+ +` rend une réponse vide, ce qui ressemble à un événement perdu.

---

## 11. Ce qui est illisible part, et ne bloque personne

```bash
$R XADD polybird:events '*' type payment.succeeded event '{ pas du json'
sleep 2
$R XRANGE polybird:events:dead - +
$R XPENDING polybird:events subscription
```

L'entrée se retrouve dans `polybird:events:dead`, accompagnée de `reason`,
`originalStream` et `originalId` — de quoi retrouver la faute sans deviner. Et l'attente
retombe à `0` : sans ce départ volontaire, un message abîmé resterait en tête de file et
repasserait éternellement, ce qui bloque tout ce qui arrive derrière.

Deux motifs envoient au dead-letter, et la différence avec le troisième est la clé :

```text
reason  enveloppe illisible                          ← le champ event n'est pas du JSON
reason  payload invalide : paymentId (…)             ← JSON correct, mais sans ses clefs
(aucun)                                              ← référence d'un autre hôte : acquitté en silence
```

Le troisième cas mérite d'être essayé, parce que c'est celui de la plateforme entière :

```bash
$R XADD polybird:events '*' type payment.succeeded event \
  "{\"id\":\"$(new_id)\",\"type\":\"payment.succeeded\",\"occurredAt\":\"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\",\"payload\":{\"paymentId\":\"pay-x\",\"referenceId\":\"ref-1735123456\",\"userId\":\"$(new_id)\"}}"
sleep 2
$R XLEN polybird:events:dead      # inchangé
$R XPENDING polybird:events subscription     # 0
```

`payment` publie sur le stream partagé pour **tous** les hôtes, et le contrat déclare
`referenceId` opaque : le script du cours, lui, manipule des `ref-…`. Une référence qui
n'est pas un UUID ne peut pas désigner un de nos abonnements — ce n'est pas une faute,
juste une lettre qui n'est pas adressée à nous. Elle est acquittée sans bruit. La mettre
au dead-letter remplirait le fichier mort à chaque paiement d'un autre service ; la laisser
atteindre la base, elle, ferait lever une erreur de type sur un UUID invalide, prise pour
une panne. C'est ce troisième cas que la validation vérifie avant d'interroger la base.

Un contenu irrécupérable est traité comme une enveloppe abîmée, **jamais** comme une panne.
Un événement mal formé ne guérit pas en étant rejoué. La décision
`docs/decisions/007-…` raconte l'entrée qui a tourné 114 fois avant cette correction.

**La garde de propriété, à essayer aussi.** Publie un `payment.succeeded` parfait mais
portant le `userId` d'un autre que le propriétaire de l'abonnement : rien ne bouge en base,
aucun événement publié, et le journal dit `événement écarté : le payeur n’est pas le
propriétaire`. Sans cette garde, n'importe qui écrivant dans le stream pourrait activer
l'abonnement d'un autre — les `referenceId` sont les `id` lisibles dans la table.

---

## 12. Un seul abonnement vivant

Un utilisateur tout neuf, deux souscriptions d'affilée :

```bash
nouvel_utilisateur
curl -s -o /dev/null -w "%{http_code}\n" -X POST $API/api/v1/subscriptions \
  -H "authorization: Bearer $U" -H 'content-type: application/json' -d '{"plan":"PREMIUM_MONTHLY"}'
curl -s -X POST $API/api/v1/subscriptions -H "authorization: Bearer $U" \
  -H 'content-type: application/json' -d '{"plan":"PREMIUM_YEARLY"}'
```

```text
503
{"type":"https://polybird/errors/subscription-already-pending-or-active","title":"Subscription Already Pending or Active","status":409,"detail":"User with id c0499592-… already has a subscription in status PENDING",…}
```

Le premier appel a échoué (`503`, payment absent) et a quand même laissé une ligne vivante :
c'est elle que le second refus cite, en nommant l'état trouvé. Le `409` vient ici du
contrôle du cas d'usage. Le même `409` viendrait de PostgreSQL si deux requêtes passaient
ce contrôle en même temps — vérifie le garde-fou, et sa condition :

```bash
docker compose exec -T subscription-db psql -U polybird -d subscriptions \
  -c "select indexdef from pg_indexes where indexname='subscriptions_one_live_per_user'"
```

Le `WHERE status IN ('PENDING','ACTIVE')` est l'essentiel : un utilisateur peut cumuler
autant d'abonnements résiliés ou ratés qu'il veut, eux ne sont pas dans l'index. Essaie une
insertion directe en `ACTIVE` pour un utilisateur qui en a déjà un : la base refuse, sans
que ton code soit dans le circuit.

**Qui voit quoi.** Même table, trois lectures selon le jeton :

```bash
AUTRE=$($DB "select id from subscriptions where user_id <> '$USER' limit 1")
curl -s "$API/api/v1/subscriptions"               -H "authorization: Bearer $U" | grep -o '"total":[0-9]*'
curl -s "$API/api/v1/subscriptions?pageSize=100"  -H "authorization: Bearer $A" | grep -o '"total":[0-9]*'
curl -s "$API/api/v1/subscriptions?userId=$ADMIN" -H "authorization: Bearer $U" | grep -o '"total":[0-9]*'
curl -s "$API/api/v1/subscriptions/$AUTRE"        -H "authorization: Bearer $U" | head -c 90
```

```text
"total":1     ← un utilisateur : les siens
"total":7     ← un admin : toutes les lignes de la table (7 chez moi, autant qu'un count(*) te donnera)
"total":1     ← le filtre userId d'un non-admin est ignoré, pas refusé
{"type":"https://polybird/errors/not-subscription-owner","title":"Not Subscription Owner","status":403,…}
```

Trois lignes, trois décisions différentes, et aucune n'est un réflexe : la visibilité se
décide dans le cas d'usage (le contrôle HTTP transmet `userId` comme un *filtre* réservé à
l'admin, jamais comme une *identité*). Un jeton normal qui demanderait un autre utilisateur
obtient ses propres lignes au lieu d'une erreur : c'est plus tolérent qu'un `403`, et à
discuter si tu préfères être strict — le point est que ce soit un choix écrit quelque part,
pas une coïncidence de requête SQL.

---

## 13. Voir l'état avec des interfaces

```bash
docker compose --profile outils up -d
```

| Interface | Adresse | Connexion |
| --- | --- | --- |
| pgAdmin | http://localhost:5050 | compte `pgadmin@polybird.dev` / `polybird`, puis serveur hôte `subscription-db`, port `5432`, base `subscriptions`, utilisateur `polybird`, mot de passe `polybird` |
| Redis Insight | http://localhost:5540 | hôte `redis`, port `6379`, pas de mot de passe |
| Prisma Studio | http://localhost:5555 | `npm run db:studio`, lit le `.env` |

Redis Insight ouvre le stream entrée par entrée, avec ses groupes et leur décalage : c'est
la vue la plus proche d'un `XRANGE` qui se souviendrait de l'état. Pour la consommation
pure, ces cinq commandes restent plus directes :

```bash
$R XLEN polybird:events                        # combien d'entrées en tout
$R XRANGE polybird:events - +                  # les faits, bruts
$R XREVRANGE polybird:events + - COUNT 3       # les trois derniers
$R XINFO GROUPS polybird:events                # où en est le groupe subscription
$R XPENDING polybird:events subscription       # ce qui attend un acquittement
```

### Depuis Swagger UI

http://localhost:3005/docs sert la spec du service. Les routes y sont appelables, ce qui
évite d'écrire le `curl` pour essayer une variante.

1. Le sélecteur **Servers** en haut affiche trois URLs ; la première est
   `http://localhost:3005/api/v1`, celle qui marche depuis le navigateur. Les deux autres
   (port interne du conteneur, gateway) répondent ailleurs et échoueront d'ici.
2. Bouton **Authorize** → colle le jeton **sans** le préfixe `Bearer ` — le schéma est de
   type `http/bearer`, Swagger ajoute le préfixe lui-même. Le jeton vient de
   `npm run -s dev:token -- --sub <uuid>` ; pour le rôle admin, ajoute `--role admin`.
3. Sur une route, **Try it out** → remplis → **Execute**. Le corps de la réponse s'affiche,
   et le panneau **Response headers** contient le `x-request-id` : celui que tu as saisi dans
   le paramètre `x-request-id` de la route (il est optionnel, il y a une valeur d'exemple),
   ou celui que le service a inventé si tu l'as laissé vide.

Ce que la page ne peut pas te donner, et qui reste dans le terminal : ce qui est écrit en
base, et ce qui est publié sur le stream. Un `POST` qui répond `201` ne dit rien du
`subscription.activated` correspondant. Et sans `payment`, `POST /` répond `503` depuis
Swagger comme depuis curl — la documentation n'améliore pas le sort du service.

La spec est copiée dans l'image au build et lue au démarrage : après une modification de
`docs/openapi.yaml`, il faut `docker compose up -d --build subscription`, sinon `/docs`
continue d'afficher l'ancienne version sans aucune erreur.

Et pour voir la mécanique en direct, dans un second terminal, pendant que tu fais tes
requêtes :

```bash
docker compose exec redis redis-cli MONITOR
```

Tu y liras le `XADD` du publisher, le `XREADGROUP` du consommateur, puis son `XACK` — les
trois temps d'un événement traité.

---

## 14. Le chemin synchrone, avec un faux `payment`

C'est la seule chose que la simulation ne donne pas : le `201 ACTIVE` rendu dans la
réponse de souscription. Un bouchon suffit, hors du dépôt :

```bash
node -e 'require("http").createServer((q,s)=>{let b="";q.on("data",c=>b+=c);q.on("end",()=>{s.writeHead(201,{"content-type":"application/json"});s.end(JSON.stringify({id:"pay-stub",status:"SUCCEEDED",...JSON.parse(b||"{}")}))})}).listen(39111,"0.0.0.0",()=>console.log("bouchon payment sur :39111"))'
```

Dans un autre terminal :

```bash
PAYMENT_URL=http://host.docker.internal:39111/api/v1 docker compose up -d subscription
nouvel_utilisateur
curl -s -X POST $API/api/v1/subscriptions -H "authorization: Bearer $U" \
  -H 'content-type: application/json' -d '{"plan":"PREMIUM_YEARLY"}'
```

`201` avec `"status":"ACTIVE"`, `"paymentId":"pay-stub"` et `"priceCents":4999`, et le
`subscription.activated` correspondant dans le stream. Le conteneur atteint l'hôte par
`host.docker.internal` ; le bouchon doit écouter sur `0.0.0.0`, sinon il ne répond qu'à
lui-même. Pour jouer le refus, fais répondre `{"id":"pay-stub","status":"FAILED"}` : tu
obtiens `201` avec `status: FAILED` et `failureReason: "declined"` — la réponse HTTP du
contrat ne transporte pas de motif, le service en pose un par défaut.

---

## 15. Ce qui ne peut pas encore être vérifié à la main

- La vérité du paiement : tant que `payment` n'existe pas, `SUCCEEDED` et `FAILED` sont des
  réponses que tu choisis.
- Que le `payment` de l'autre équipe publie la bonne enveloppe. Le jour où il existe, la
  comparaison se fait en une ligne : son `payment.succeeded` doit être interchangeable avec
  celui que tu as écrit au §7. Le script `check-payment.sh` du contrat fait ce contrôle.
- `notification.requested` : le service de notification n'est pas écrit, rien ne consomme
  cet événement, donc rien ne part.

**Une conséquence à connaître, visible dès l'exercice 12.** Un `PENDING` bloque son
utilisateur : un second essai répond `409`, et il ne peut pas non plus être résilié (`409`
encore, parce que seul un `ACTIVE` se résilie). C'est voulu tant que `payment` existe et
publie : l'événement `payment.succeeded` ou `payment.failed` débloque la ligne, c'est le
filet de la décision 003. Mais si `payment` ne publie jamais — service mort, événement
perdu — l'abonnement reste `PENDING` indéfiniment, et l'utilisateur ne peut plus souscrire.
Il manque un rattrapage : soit une expiration des `PENDING` plus vieux que X minutes, soit
une route d'annulation qui accepte cet état. Ce n'est pas un bug de ce qui est écrit, c'est
une décision à prendre à deux avec qui fera `payment`, et à écrire dans
`docs/decisions/` avant de la coder.

---

## 16. Ce que tu vois, et ce que ça veut dire

| Symptôme | Lecture |
| --- | --- |
| `503` « Payment Service Unavailable » | comportement attendu sans `payment` ; la ligne reste `PENDING` |
| un corps d'erreur qui n'est pas du `problem+json` | un chemin qui a contourné le filtre — à signaler |
| `404` sur une route que tu viens de coder | conteneur pas recompilé : `docker compose up -d --build` |
| URL avec un segment vide dans le `404` | une variable shell vide, pas un bug du service |
| `pending` qui reste non nul | un traitement échoue : `XPENDING polybird:events subscription - + 10` donne l'identifiant, le nombre de redistributions, les journaux la cause |
| une entrée qui repasse en boucle (`delivery-count` qui grimpe) | contenu irrécupérable pris pour une panne. Depuis la décision 007, elle part au dead-letter ; si tu le vois encore, ton image est ancienne : `docker compose up -d --build` |
| rien dans `MONITOR` alors que tu as publié | tu n'es pas sur le même Redis que le service (deux serveurs peuvent coexister) |
| une entrée dans `polybird:events:dead` | voulu, et acquitté |
| un événement qui ne déclenche rien | `referenceId` inconnu, ou type hors périmètre : les deux sont acquitts en silence |

---

## 17. Pièges, tous rencontrés

- **Le terminal.** Bash, pas PowerShell. `echo $BASH_VERSION` le vérifie.
- **Variables vides.** Elles ne font pas d'erreur, elles fabriquent de fausses requêtes.
  `${ID:?message}` dans une URL, ou un `echo` après chaque affectation. Un `referenceId`
  vide dans une enveloppe a, de plus, failli bloquer le stream pendant des heures : voir la
  décision 007.
- **L'affectation qui ne trouve plus rien, ou trouve la mauvaise.**
  `where status='PENDING' limit 1` n'a aucun lien avec l'utilisateur de ton exercice : la
  ligne cherchée est partie (plus rien) ou est celle d'un autre (pire, la garde de propriété
  écarte l'événement en silence). Les trois identifiants d'un exercice — utilisateur, jeton,
  abonnement — viennent ensemble, avec `nouvel_utilisateur` et `mon_abonnement`.
- **Le JSON échappé à la main.** Une apostrophe ou une parenthèse de travers et l'événement
  part avec un `referenceId` tronqué. `paye` le fabrique une fois pour toutes ; le `XADD`
  écrit en toutes lettres ne reste utile qu'au §11, où l'objectif est justement d'envoyer un
  contenu cassé.
- **Deux bases, deux Redis.** L'instance du compose et un PostgreSQL installé sur le poste
  écoutent tous les deux ; `5432` est le port par défaut du second. Les URL du `.env`
  pointent `5433`.
- **`redis-cli` hors du réseau.** Les conteneurs de données sont joints par leur nom de
  service. Depuis l'hôte, `localhost:6379` fonctionne parce que le compose de développe-
  ment publie ce port ; dans le compose de la plateforme, il ne l'est pas.
- **Un utilisateur par exercice.** Sinon le premier contrôle de cohérence te répond `409`
  et tu cherches une erreur de code.
- **Le délai d'une seconde** entre un `XADD` et son effet : c'est le sommeil du lecteur, pas une panne.
- **`XRANGE` n'a pas de filtre par type.** On compte avec `grep`. `XREVRANGE` prend `+ -`.
- **Les suites de tests écrivent aussi.** `npm run test:db` vide la table ; il vise
  `subscriptions_test`, jamais celle que tu regardes.

---

## 18. Repartir de zéro

```bash
$DB "truncate subscriptions"       # efface les abonnements, garde le schéma
$R DEL polybird:events polybird:events:dead
$R XGROUP CREATE polybird:events subscription 0 MKSTREAM   # le groupe a suivi le stream
docker compose restart subscription                        # le consommateur se rebranche
```

`DEL` d'un stream emporte ses groupes : si tu ne recrées pas le groupe, le consommateur le
recrée lui-même au prochain démarrage, mais les entrées publiées entre-temps auraient été
distribuées à personne.

---

## 19. Contrôle

Tu maîtrises le service quand ces dix questions trouvent une réponse en une commande, sans
que tu aies à relire ce document.

1. Un abonnement peut-il exister sans paiement ? — `select status, count(*) … group by status`
2. Combien de faits `subscription` ce stream contient-il ? — le `grep -c` par type
3. Le consommateur a-t-il fini de travailler ? — `XPENDING`
4. Où le groupe a-t-il lu jusqu'où ? — `XINFO GROUPS`, champ `last-delivered-id`
5. Pourquoi `503` n'annule pas l'abonnement ? — la décision 003
6. Qu'est-ce qui empêche deux abonnements actifs ? — le cas d'usage, et l'index partiel
7. D'où vient le `priceCents` ? — aucune route ne l'accepte en entrée, vérifie avec un champ en trop
8. Comment un client sait-il quels droits révoquer ? — `subscription.cancelled`
9. Une même facture payée deux fois produit-elle deux activations ? — l'exercice 8
10. Quel est le chemin d'une requête que tu viens d'émettre ? — ton `x-request-id`, aux trois endroits
