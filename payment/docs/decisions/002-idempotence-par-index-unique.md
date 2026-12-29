# 002 — L'idempotence est un index unique, et le rejeu ne publie rien

**État** : adoptée · **Date** : 26 décembre 2026
- Référence : annexe B.2 (« idempotent sur (referenceId, userId) »), décision [005](005-la-publication-ne-fait-pas-echouer-la-requete.md)

## Contexte

Le contrat promet que rejouer le même POST renvoie `200` avec le paiement existant.
La première idée qui vient est `SELECT` puis `INSERT`. Deux POST simultanés du
même couple passent tous les deux ce test, et le service crée deux paiements pour
un même objet — puis publie deux `payment.succeeded`, ce qui, chez l'hôte,
active deux abonnements.

## Décision

`UNIQUE (user_id, reference_id)` dans la base. À la violation `P2002`, le
repository relit la ligne gagnée et rend `{ payment, created: false }`. Le cas
d'usage ne publie **que** si `created` est vrai, et le contrôleur traduit
`created` en `201` ou `200`.

## Conséquences

- La course est fermée par le moteur, pas par la bonne volonté du code. Le test
  d'intégration lance trois créations en parallèle et n'en voit qu'une passer.
- Le code HTTP lit une information métier : `201` et `200` ne sont pas deux
  codes, ils racontent deux faits différents.
- Un rejeu avec un montant différent rend le paiement d'origine, sans plainte :
  l'idempotence est sur le couple, pas sur la requête entière. C'est écrit dans
  un test pour que ça ne change pas un jour par inadvertance.

## Alternatives écartées

- **Clé d'idempotence fournie par le client.** Plus strict, mais le contrat ne la
  prévoit pas : ce serait imposer une contrainte à tous les hôtes.
- **Verrou applicatif en mémoire.** Inutile dès qu'il y a deux exemplaires du
  service, et donc exactement là où le problème existe.
