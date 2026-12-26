# 007 — Un contenu invalide n'est pas une panne technique

**État** : adoptée · **Date** : 26 décembre 2026

## Contexte

Le consommateur avait deux issues : traitement réussi (`XACK`) ou exception (pas
d'`XACK`, reprise plus tard par `XAUTOCLAIM`). Cette deuxième branche est la bonne pour
une panne de base : la requête échoue aujourd'hui, elle réussira quand la base reviendra.

Un événement publié pendant la manipulation du service a montré le trou. Son contenu :

```json
{"paymentId":"pay-manuel","referenceId":"","userId":"00000000-…","amountCents":499}
```

`referenceId` était vide — une variable shell oubliée au moment du `XADD`. `findById("")`
ne lève pas une erreur métier mais une erreur de **type** : `invalid input syntax for type
uuid: ""`. Elle tombait donc dans la branche « panne technique », donc pas d'acquittement,
donc reprise. Après quatre heures, l'entrée avait été redistribuée **114 fois**, avec une
ligne d'erreur à chaque cycle, et `XPENDING` restait bloqué à 1 : derrière elle, tout le
reste du stream avançait normalement, ce qui rend le symptôme difficile à relier à sa cause.

Une entrée dont le contenu est irrécupérable ne guérit pas en la rejouant. Elle mérite le
sort des enveloppes illisibles, pas celui des pannes.

## Décision

**Vérifier la forme du contenu avant d'appeler le métier**, et distinguer trois issues au
lieu de deux :

| Issue | Traitement | Exemples |
| --- | --- | --- |
| succès | `XACK` | appliqué, déjà appliqué, référence inconnue, payeur différent |
| contenu irrécupérable | copie vers `<stream>:dead` avec un `reason`, puis `XACK` | enveloppe qui n'est pas du JSON, `referenceId` qui n'est pas un UUID, `paymentId` absent |
| panne technique | pas d'`XACK`, reprise par `XAUTOCLAIM` | base injoignable, requête interrompue |

La vérification est une schéma Zod par type d'événement, dans le consommateur : c'est la
frontière qui lit des données venues d'ailleurs. Elle ne porte que sur ce dont le traitement
se sert — les deux identifiants et le `paymentId` — pas sur `amountCents`, informatif ici
puisqu'un prix se lit dans le catalogue.

## Conséquences

Le dead-letter porte maintenant deux motifs, `enveloppe illisible` et `payload invalide :
referenceId (Invalid UUID)` : le second dit quelle clef est en cause, ce qui règle le
diagnostic en une ligne.

`XPENDING` redevient un indicateur fiable. Sa valeur signifiait « une reprise est en cours »
ou « une entrée est fichue » ; elle ne veut plus dire que la première, ce qui est le seul
cas où ce chiffre sert à quelque chose.

Ce que la vérification ne peut pas couvrir : un événement parfaitement formé mais
mensonger. D'où la seconde garde, dans les deux cas d'usage : si le `userId` du payload
n'est pas celui de l'abonnement désigné par `referenceId`, le résultat est `user-mismatch`,
journalisé en `WARN`, aucune écriture, aucune publication, `XACK` quand même. Cette règle
était écrite dans `docs/domain-model.md` §6 depuis le début et n'était pas appliquée — le
même service a activé un abonnement dont l'événement désignait un autre payeur. Les
identifiants sont des UUID v7, donc trouvables en lisant la table : la deviner n'est pas
l'obstacle.

Test qui verrouille la décision : `n'empoisonne pas la file sur un identifiant qui n'est pas
un UUID` (dead-letter atteint, attente retombée à zéro) et `écarte un événement dont le
payeur n'est pas le propriétaire`, dans
`tests/messaging/redis-streams.integration.test.ts`.

## Alternatives écartées

**Compter les redistributions et envoyer au dead-letter après N essais.** Marcherait, mais
laisse tourner une entrée qu'on sait perdue dès la première lecture, et N dépend du temps
d'attente acceptable. La forme du message est connue avant de le traiter : inutile
d'attendre pour savoir qu'il ne passera jamais.

**Acquitter sans rien faire quand le contenu est invalide.** Le stream serait propre, et la
cause aurait disparu. Le dead-letter coûte une clé Redis et garde la trace.

**Valider le payload dans le cas d'usage.** L'eût rendu dépendant de Zod, alors qu'il reçoit
déjà un type déclaré ; et `user-mismatch` y a sa place parce que comparer deux identifiants
appartient au métier, contrairement à la syntaxe d'un UUID.
