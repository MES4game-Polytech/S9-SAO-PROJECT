# Catalogue d'événements — `payment`

Convention commune : `EVENTS.md` du contrat inter-groupes (dépôt de cours,
`Cours-TP/Exercises/contract/`).
Un seul stream, lu dans `EVENTS_STREAM` ; chaque entrée XADD porte **deux
champs**, `type` (pour lire à l'œil dans Redis Insight) et `event` (l'enveloppe
complète en JSON).

## payment.succeeded

Émis **une seule fois par paiement**, à la création, quand le résultat est
`SUCCEEDED`. Un rejeu du même POST (même couple `referenceId` + `userId`) ne publie
rien : deux faits pour un même paiement déclencheraient deux fois la suite chez
l'hôte — activation d'abonnement, email, décrément de stock.

```json
{
  "id": "0f0c1a3e-6f3a-4a1c-9b3e-2f5b1c9d7a11",
  "type": "payment.succeeded",
  "occurredAt": "2026-12-26T15:27:28.601Z",
  "requestId": "croise-1",
  "payload": {
    "paymentId": "48ffb69a-9468-408f-ba94-e590d4455ced",
    "referenceId": "7e959ea9-2338-4481-86f2-230c4c08e6ea",
    "userId": "624d968c-c329-469f-82a2-13ecd15f00d1",
    "amountCents": 4999
  }
}
```

## payment.failed

Même instant, même unicité, quand l'hôte a posé `simulate: "fail"`. Le contrat y
ajoute `reason`.

```json
{
  "id": "7b4d2f10-1c9e-4d0b-8a5f-6e2c4b8d3a02",
  "type": "payment.failed",
  "occurredAt": "2026-12-26T15:27:31.114Z",
  "requestId": "contract-1798298774",
  "payload": {
    "paymentId": "c1a9e7d2-5b48-4f6a-9d3c-8e2f1a0b7c55",
    "referenceId": "ref-1798298774-fail",
    "userId": "3f2a1c88-0000-4000-8000-000000000001",
    "amountCents": 100,
    "reason": "simulated"
  }
}
```

## Ce que ces événements ne sont pas

- **Pas une commande.** Ils racontent un fait passé. Un consommateur qui
  voudrait « payer en réaction à » a mal lu le contrat.
- **Pas une source de vérité monétaire.** `amountCents` est informatif : le prix
  d'un abonnement se relit dans le catalogue de l'hôte, pas dans un événement.
- **Pas adressés à un type d'objet.** `referenceId` est opaque. Ce service ignore
  s'il s'agit d'un abonnement, d'une commande ou d'une réservation — c'est ce qui
  laisse l'hôte changer de domaine sans changer de service.

## Les consommer

Le stream est partagé : il porte aussi les événements des autres services, et
`payment.succeeded` peut avoir été publié pour un autre hôte. Un consommateur
filtre sur le type **et** vérifie que la référence est la sienne avant d'agir —
le service central, lui, écarte en silence ce qui ne peut pas le concerner.

```bash
docker compose exec -T redis redis-cli XRANGE polybird:events - +
docker compose exec -T redis redis-cli XLEN polybird:events
```

## Le stream par défaut

Le code prend `polyshop:events`, la valeur qu'écrit le contrat, pour qu'un hôte
qui se fie aux défauts trouve nos paiements sans rien configurer. Nos
développements locaux forcent `polybird:events` (le nom retenu par la promotion)
depuis la compose. **Tant que tous les services ne forcent pas le même
`EVENTS_STREAM`, deux moitiés de la plateforme peuvent s'ignorer sans aucune
erreur** : la voie HTTP synchrone, elle, continue de répondre.
