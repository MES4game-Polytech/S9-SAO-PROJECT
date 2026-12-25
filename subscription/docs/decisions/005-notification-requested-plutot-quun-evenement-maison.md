# 005 — `notification.requested` plutôt qu'un événement maison

**État** : adoptée, non implémentée en v1 · **Date** : décembre 2026

## Contexte

Le modèle de domaine prévoyait, pour avertir un utilisateur que son paiement a été
refusé, un événement `subscription.payment_failed`.

Le contrat inter-groupes (`Cours-TP/Exercises/contract/EVENTS.md` et
`notification.openapi.yaml`) ne connaît pas ce type. Ce qu'attend le service
`notification` est `notification.requested`, avec son propre enveloppage. Publier
`subscription.payment_failed` produirait un événement que personne ne consomme : notre
consumer group à nous l'acquitterait comme inconnu, et celui de `notification`
l'ignorera de même.

## Décision

**Ne pas inventer d'événement.** Quand la notification sera branchée, elle passera par
`notification.requested`, type défini par le contrat, avec le payload du contrat.

En v1, **rien n'est publié sur l'échec de paiement** : l'information est déjà stockée,
visible sur la ressource (`status: FAILED`, `failureReason`), et `payment` publie son
propre `payment.failed`, dont `notification` peut se saisir directement. Émettre une
seconde fois la même nouvelle depuis `subscription` créerait deux sources pour un même
fait, donc deux risques de courriel en double.

## Conséquences

Le catalogue d'événements du service se limite à quatre types, tous alignés sur le
contrat : deux consommés (`payment.succeeded`, `payment.failed`), deux publiés
(`subscription.activated`, `subscription.cancelled`).

Le modèle de domaine mentionnait `subscription.payment_failed` : cette mention est
caduque, et la décision est ici plutôt que dans le modèle, parce que le modèle décrit le
métier et que ceci est une affaire d'interface entre équipes.

Ce qui reste à faire quand `notification` existera : publier `notification.requested`
depuis le gestionnaire `payment.failed`, en gardant la règle d'idempotence de
[002](002-idempotence-par-etat-et-non-par-identifiant.md) — sinon chaque rediffusion
d'un `payment.failed` enverrait un nouveau courriel.

## Alternative écartée

**Publier `subscription.payment_failed` maintenant**, « pour être prêt ». Un événement
sans consommateur ne coûte rien sur le coup et trompe tout le monde ensuite : on croit
la notification branchée parce qu'un événement existe dans le stream. Le contrat est
l'interface entre équipes — c'est lui qui décide du nom.
