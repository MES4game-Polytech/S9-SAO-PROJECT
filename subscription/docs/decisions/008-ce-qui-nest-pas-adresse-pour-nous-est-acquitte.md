# 008 — Ce qui n'est pas adressé pour nous est acquitté, pas rejeté

**État** : adoptée · **Date** : 26 décembre 2026

Référence : contrat `EVENTS.md` (`referenceId` opaque, aucun format imposé à `userId`),
décision [007](007-contenu-invalide-nest-pas-une-panne-technique.md).

## Contexte

Le stream est **partagé** : `payment` y publie pour tous les hôtes de la plateforme, pas
seulement pour nous. Le contrat le dit explicitement — `referenceId` est « l'identifiant de
l'objet central de l'hôte, **opaque** pour le service sous contrat », et rien ne fixe le
format de `userId`. Le script de conformité fourni avec le sujet, `check-payment.sh`,
fabrique d'ailleurs des `referenceId` de la forme `ref-1735123456`.

Nous manipulaient jusque-là l'inverse : le schéma de validation du consommateur exigeait
`z.uuid()` sur `referenceId` et `userId`, et tout événement refusé partait au dead-letter.
Deux défauts côte à côte :

- des événements **parfaits** au contrat, publiés pour un autre hôte, remplissaient notre
  fichier mort à chaque paiement de la plateforme ;
- l'inverse de ce qu'on croyait faire : le dead-letter est un signal d'incident. Un fichier
  qui grossit d'événements sains rend le signal inutilisable, et le jour où il y a une vraie
  entrée à relire, elle est noyée.

Le besoin réel, lui, est double : ne jamais laisser une forme invalide atteindre PostgreSQL
(un `findById('')` lève une erreur de type, confondue avec une panne — c'est la décision 007),
et ne rien reprocher à ce qui ne nous concerne pas.

## Décision

Séparer la question de la **forme** de la question de la **destination**.

1. La forme est validée au contrat : `paymentId`, `referenceId`, `userId` non vides, plus
   `reason` pour `payment.failed`. Un payload sans ses clefs part au dead-letter, comme une
   enveloppe abîmée.
2. La destination est une question fermée, pas une faute : nos `id` d'abonnement et nos
   `userId` sont des UUID. Si `referenceId` ou `userId` n'est pas un UUID, l'événement ne
   peut pas désigner un abonnement à nous → `XACK` silencieux, trace au niveau `debug`.

Ordre des deux tests : forme, puis destination, puis base. Cet ordre est le garde-fou :
c'est parce que la destination est tranchée **avant** l'appel à `findById` qu'aucune forme
inattendue n'atteint le moteur de base.

## Conséquences

- Le fichier mort ne contient plus que de vrais incidents : il redevient lisible.
- Un `payment.*` destiné à un autre service traverse notre groupe sans laisser de trace,
  comme un `post.created` aujourd'hui. Le stream partagé devient une messagerie où chacun
  prend son courrier, au lieu d'une file d'attente où chacun trie celui des autres.
- Coût : un événement qui **aurait dû** être pour nous mais dont la référence est abîmée est
  acquitté en silence. C'est le même risque que le `unknown-subscription` déjà accepté — un
  abonnement qui reste `PENDING` — et il se lit de la même façon : la base, pas le stream.
- La vérification « est-ce un UUID » n'est plus une exigence posée sur `payment`, ce qui
  nous évite d'être le service qui casse quand l'équipe d'authentification choisit un autre
  format d'identifiant.

## Alternatives écartées

- **Exiger des UUID chez l'émetteur.** Plus commode pour nous, mais ce serait imposer une
  contrainte que le contrat ne contient pas. Le contrat est ce qui permet à deux groupes
  d'écrire chacun de leur côté : on ne peut pas l'étendre unilatéralement par le code.
- **Tout envoyer au dead-letter par précaution.** Le préfixe « par précaution » tombe dès
  qu'on regarde le volume : c'est le nombre de paiements des autres hôtes, pas le nombre d'erreurs.
- **Interroger la base d'abord et attraper l'erreur.** Le code serait plus court, et il
  confondrait de nouveau un contenu inattendu avec une panne — exactement ce que la décision 007 interdit.
