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

Les deux dernières tiennent à un test qui a échoué. La 004 répond à une course que le
seul contrôle applicatif ne peut pas fermer ; le premier jeu de données du test
d'intégration en base l'a montrée du bon côté, en se faisant refuser par l'index. La 006
répond à un test de bout en bout qui a reçu `requestId: undefined`, parce que le
middleware testé n'était pas dans l'application construite par le test.
