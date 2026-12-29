# Décisions d'architecture

Une décision par fichier, au format *contexte → décision → conséquences*.
Numérotées dans l'ordre où elles ont été prises ; une décision dépassée garde son
numéro et porte la mention *Remplacée par*.

| Numéro | Décision | État |
| --- | --- | --- |
| [001](001-nest-avec-domaine-isole.md) | NestJS comme cadre, domaine isolé des décorateurs | adoptée |
| [002](002-idempotence-par-index-unique.md) | L'idempotence est un index unique, et le rejeu ne publie rien | adoptée |
| [003](003-un-paiement-est-un-fait.md) | Un paiement est un fait, pas un cycle de vie | adoptée |
| [004](004-les-identifiants-des-autres-restent-opaques.md) | Les identifiants des autres restent opaques | adoptée |
| [005](005-la-publication-ne-fait-pas-echouer-la-requete.md) | La publication ne fait pas échouer la requête | adoptée |
| [006](006-le-defaut-du-stream-est-celui-du-contrat.md) | Le défaut du stream est celui du contrat | adoptée |
| [007](007-la-forge-de-jetons-est-une-fixture.md) | La forge de jetons est une fixture, pas une route | adoptée |

Les deux dernières viennent d'une contrainte de terrain — le script de conformité
du cours ne peut pas tourner sans service d'authentification — et non d'une
préférence de style. C'est souvent comme ça qu'une décision vaut la peine d'être
écrite.

## Ce qui reste à trancher avec les autres groupes

Le contrat est ce qui permet d'écrire chacun de son côté. Trois points, par ordre
d'urgence, à régler dans la compose de la plateforme plutôt que dans le code :

1. **Le nom du stream.** `polyshop:events` dans le contrat, `polybird:events` sur
   nos postes. Tant que personne ne force `EVENTS_STREAM`, deux moitiés de la
   plateforme s'ignorent — et comme la voie HTTP synchrone, elle, fonctionne,
   l'incident est invisible. Décision 006.
2. **Un Redis ou deux.** Chaque service a sa compose, donc son bus. Pour la démo
   croisée, il faut surcharger `REDIS_URL` et `EVENTS_STREAM` pour que tout le
   monde lise le même serveur (recette dans le README). La compose commune
   réglera le problème à la racine.
3. **Les ports publiés.** Le contrat conseille 3005 à `payment` en local ; 3005
   est pris par `subscription` sur nos machines, nous publions donc 3006. Ce n'est
   génant que si chaque groupe lance tout en local sans compose commune — auquel
   cas il faudra une table des ports, pas une convention improvisée.

Une question ouverte, à trancher avec les hôtes : quand `payment` publie un fait
que l'hôte a déjà appris par la réponse HTTP synchrone, celui-ci doit-il rester
idempotent **par état** (comme le service central le fait) ou **par
`event.id`** ? Le contrat promet la livraison *au moins une fois* et laisse le
choix libre ; nos deux services sont cohérents entre eux, mais un hôte d'un autre
groupe pourrait faire l'autre choix et s'étonner.
