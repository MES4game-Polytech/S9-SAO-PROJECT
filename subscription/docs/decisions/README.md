# Décisions d'architecture

Une décision par fichier, au format *contexte → décision → conséquences*. Elles sont
numérotées dans l'ordre où elles ont été prises, et aucune n'est retirée quand elle est
dépassée : une décision remplacée garde son numéro et porte la mention *Remplacée par*.

| Numéro | Décision | État |
| --- | --- | --- |
| [001](001-cadre-nest-avec-domaine-isole.md) | NestJS comme cadre, domaine isolé des décorateurs | adoptée |
| [002](002-idempotence-par-etat-et-non-par-identifiant.md) | Idempotence portée par l'état, non par l'identifiant d'événement | adoptée |
| [003](003-paiement-synchrone-avec-filet-async.md) | Paiement appelé en synchrone, les événements comme filet | adoptée |
| [004](004-index-unique-partiel-pour-un-seul-abonnement-vivant.md) | Index unique partiel pour un seul abonnement vivant | adoptée |
| [005](005-notification-requested-plutot-quun-evenement-maison.md) | `notification.requested` plutôt qu'un événement maison | adoptée, non implémentée |
| [006](006-composition-partagee-entre-production-et-tests.md) | Composition partagée entre production et tests | adoptée |
| [007](007-contenu-invalide-nest-pas-une-panne-technique.md) | Un contenu invalide n'est pas une panne technique | adoptée |
| [008](008-ce-qui-nest-pas-adresse-pour-nous-est-acquitte.md) | Ce qui n'est pas adressé pour nous est acquitté, pas rejeté | adoptée |

Les deux dernières tiennent à un test qui a échoué. La 004 répond à une course que le
seul contrôle applicatif ne peut pas fermer ; le premier jeu de données du test
d'intégration en base l'a montrée du bon côté, en se faisant refuser par l'index. La 006
répond à un test de bout en bout qui a reçu `requestId: undefined`, parce que le
middleware testé n'était pas dans l'application construite par le test.

## Ce qui reste à trancher avec les autres groupes

Le contrat est ce qui permet d'écrire chacun de son côté. Quand ce service s'en écarte,
c'est écrit ici plutôt que laissé dans le code — quatre points, par ordre d'urgence :

1. **Nom du stream par défaut.** `EVENTS.md` écrit `polyshop:events`, nous servons
   `polybird:events` (le renommage demandé pour toute la plateforme). Tant que la compose
   commune force `EVENTS_STREAM` partout, rien ne se passe ; sinon deux moitiés de la
   plateforme s'ignorent sans aucune erreur. À confirmer avant l'intégration.
2. **Création du consumer group.** Le contrat dit `$` (ne voir que ce qui arrive après
   soi), nous faisons `'0'` (ne rien manquer, y compris un événement publié pendant notre
   démarrage). Le rejeu est inoffensif grâce à l'idempotence par état (002), mais sur un
   stream qui n'est jamais écrêté, un premier démarrage relit toute la plateforme.
   Soit on s'accorde sur un `XTRIM` périodique, soit on passe à `$`.
3. **`notification.requested`.** Le contrat le fait produire par l'hôte — donc par nous.
   Décision 005 prise, jamais implémentée : le groupe notification n'attend rien qui vienne.
4. **`subscription.activated` et `subscription.cancelled`.** Ils respectent la convention
   de nommage et l'enveloppe, mais leurs payloads ne sont nulle part négociés. Si un autre
   groupe doit les consommer, ces champs deviennent un contrat — à écrire avant qu'il ne
   s'y attache.

Un point de configuration, pour plus tard : le contrat conseille le port **3005** à
`payment` en local, et notre compose publie `subscription` sur 3005. Ce n'est gênant que
si tout le monde lance ses services en local sans compose commune.
