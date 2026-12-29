# 007 — La forge de jetons est une fixture, pas une route du service

**État** : adoptée · **Date** : 26 décembre 2026

## Contexte

`check-payment.sh`, l'artefact qui vaut le point de conformité, ne signe rien
lui-même : il inscrit deux utilisateurs auprès de l'`auth` de l'hôte
(`POST /register`, `POST /login`) et lit `.accessToken`. Ce service appartient à
un autre groupe et n'existe pas encore. Sans jetons, le script ne peut être
exécuté une seule fois, et le point reste non vérifié jusqu'à l'intégration.

## Décision

`scripts/auth-forge.ts` : deux routes, une seule adresse d'écoute, un
`accessToken` HS256 signé du `JWT_SECRET` partagé. Ni base, ni mot de passe
vérifié, ni session.

## Conséquences

- Le script officiel tourne dès ce soir, et rejouera à chaque modification.
- La fixture est **hors** de `src/`, absente de l'image (le Dockerfile ne copie
  que `dist/` et `docs/`), et aucune route de `payment` ne la sert. Elle ne peut
  pas se retrouver en production par accident de build.
- Quand l'`auth` réel arrivera, un paramètre de ligne de commande suffira à
  l'appeler à sa place ; la forge restera utile pour les tests hors ligne.
- Ce n'est pas une porte dérobée : elle signe hors requête ce que l'`auth` signerait
  avec le même secret. Le service, lui, ne fait que vérifier.

## Alternatives écartées

- **Attendre le service `auth`.** Le point de grille resterait non vérifié, et un
  écart découvert le jour de l'intégration se répare dans l'urgence.
- **Faire croire au script qu'il parle à l'`auth` en modifiant `payment` pour
  accepter un jeton de test.** Cela introduirait une faille réelle dans le
  service, pour un confort de développement.
