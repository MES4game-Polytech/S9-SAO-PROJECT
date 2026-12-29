# 004 — Les identifiants des autres restent opaques

**État** : adoptée · **Date** : 26 décembre 2026

## Contexte

Le contrat dit `referenceId` « opaque pour le service sous contrat, il ne fait que
le recopier », et laisse `userId` sans format. Notre service central, lui, manipule
des UUID partout. La tentation était de mettre `@db.Uuid` sur les deux colonnes et
`z.uuid()` à l'entrée : rien ne casse tant que l'hôte est le nôtre.

Le script de conformité du cours fabrique justement des `referenceId` de la forme
`ref-1735123456`.

## Décision

`user_id` et `reference_id` sont des `VARCHAR(512)`. La bordure HTTP exige une
chaîne non vide et bornée, rien de plus. Un test d'intégration enregistre un
payeur nommé `utilisateur-existant-42`.

## Conséquences

- Un hôte dont l'`auth` choisirait un autre format d'identifiant reste
  parfaitement servi. Nous n'avons aucun moyen d'imposer notre convenance, et
  aucun droit.
- L'`id` du paiement, lui, reste un UUID : c'est notre identité, et le contrat la
  demande (`format: uuid`).
- Une erreur d'écriture d'identifiant ne peut plus être rattrapée par le type de la
  colonne : c'est le rôle de la validation d'entrée, et elle est testée.

## Alternatives écartées

- **Colonnes `@db.Uuid`.** Plus rigoureuses chez nous, et un 500 opaque chez un
  hôte conforme. Le coût de la rigidité est payé par l'autre équipe, ce qui est
  la pire des répartitions.
