# 005 — La publication ne fait pas échouer la requête

**État** : adoptée · **Date** : 26 décembre 2026

## Contexte

Le paiement est écrit, puis l'événement est publié. Si Redis est en panne à cette
seconde, deux comportements sont possibles et l'un des deux ment.

## Décision

L'adaptateur de publication attrape l'erreur, journalise en ERROR avec l'identifiant
du fait, et rend la main. La réponse reste `201`.

## Conséquences

- Un incident Redis ne se transforme pas en 500 chez l'hôte, qui relancerait,
  recevrait l'idempotent `200`, et ne pourrait plus distinguer « rien n'est fait »
  de « tout est fait, l'événement manque ».
- `/ready` tombe en 503 et le journal dit quel fait n'est pas parti : c'est un
  incident d'exploitation, il se traite comme tel.
- **Cet événement est perdu.** Contrepartie écrite noir sur blanc, sans table
  d'émission. Pour `payment`, la conséquence est bornée : l'hôte a déjà la même
  information dans la réponse HTTP synchrone.

## Alternatives écartées

- **Laisser l'exception remonter.** Un succès annoncé en échec.
- **Table d'émission + job de reprise.** La vraie réponse, et hors périmètre :
  une table, un worker, sa surveillance, pour une garantie que le contrat ne
  demande pas. Si l'interopérabilité exige un jour un fait irréductiblement perdu,
  on écrira une décision 00x qui la remplace.
