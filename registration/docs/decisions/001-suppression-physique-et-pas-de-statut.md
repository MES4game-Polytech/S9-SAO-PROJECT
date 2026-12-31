# 001 — Suppression physique et absence de colonne `status`

**État** : adoptée

## Contexte

Une inscription peut être dans trois situations fonctionnelles :
- l'utilisateur est inscrit à un événement à venir ;
- l'utilisateur a participé à un événement passé (historique) ;
- l'utilisateur n'est pas inscrit (ou s'est désinscrit).

Il fallait choisir entre stocker une colonne `status` (ex. `REGISTERED`, `CANCELLED`,
`COMPLETED`) avec suppression logique, ou modéliser l'état uniquement par la présence de la
ligne et la date de fin `endsAt`.

## Décision

- Il n'y a **pas de colonne `status`** dans la table `registrations`.
- La présence de la ligne associée à `endsAt` détermine l'état :
  - `endsAt > now` : inscrit (consultation et désinscription autorisées) ;
  - `endsAt <= now` : historique (consultation uniquement, `DELETE` renvoie `409`).
- Le `DELETE /api/v1/registrations/:id` effectue une **suppression physique** de la ligne.

## Conséquences

- La contrainte `@@unique([userId, eventId])` reste simple et ne nécessite pas d'index
  partiel : supprimer la ligne libère immédiatement le couple `(userId, eventId)` pour une
  éventuelle réinscription.
- Aucun job planifié n'est nécessaire pour basculer les inscriptions vers un état « passé ».
- En contrepartie, on ne conserve pas l'historique des annulations / réinscriptions (hors
  périmètre v1).
