# 004 — Vérification synchrone du service `event` avec timeout et retries

**État** : adoptée

## Contexte

Lors d'un `POST /api/v1/registrations`, le service doit garantir que l'événement ciblé
existe réellement, qu'il n'est pas déjà terminé, et connaître son `endsAt` avant d'écrire
en base. Une validation purement asynchrone obligerait à créer des inscriptions « en
attente » et à complexifier le cycle de vie.

## Décision

- `CreateRegistration` vérifie d'abord localement que l'utilisateur n'est pas déjà inscrit
  (`409 already-registered`), afin d'éviter un appel réseau inutile.
- Il appelle ensuite `event` de manière synchrone via `HttpEventGateway` :
  - propagation des en-têtes `authorization` et `x-request-id` ;
  - timeout configurable (`EVENT_TIMEOUT_MS`, défaut `2000` ms) via `AbortSignal.timeout` ;
  - retries configurables (`EVENT_RETRIES`, défaut `2`) avec backoff linéaire (`200 ms × tentative`)
    uniquement sur erreur réseau, timeout ou réponse `5xx`.
- Traduction explicite des statuts :
  - `404` → `null` → `404 event-not-found` ;
  - autre statut non-200 / non-5xx → `EventRejected` (`502 event-rejected`, sans retry) ;
  - indisponible après retries → `EventServiceUnavailable` (`503 event-service-unavailable`).

## Conséquences

- Une réponse `201 Created` garantit immédiatement que l'événement existait et n'était pas
  terminé au moment de l'inscription.
- L'indisponibilité de `event` empêche la création de nouvelles inscriptions (`503`), mais
  n'impacte ni la consultation (`GET`) ni la désinscription (`DELETE`).
- Le modèle reste simple sans état intermédiaire `PENDING`.
