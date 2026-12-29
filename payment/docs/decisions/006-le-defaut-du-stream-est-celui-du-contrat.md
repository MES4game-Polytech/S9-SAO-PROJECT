# 006 — Le défaut du stream est celui du contrat, pas celui de la promotion

**État** : adoptée · **Date** : 26 décembre 2026

## Contexte

`EVENTS.md` et `check-payment.sh` écrivent tous deux `polyshop:events` comme
défaut de `EVENTS_STREAM`. La promotion, elle, a renommé sa plateforme en
`polybird` et son service central sert `polybird:events`.

## Décision

Dans le code, `EVENTS_STREAM` vaut `polyshop:events` par défaut. Dans nos
compositions de développement, la variable est forcée à `polybird:events`.

## Conséquences

- Un groupe qui clone ce dépôt et lance le service sans configuration publie là où
  son hôte écoute par défaut. C'est exactement le scénario « interchangeable » que
  note la grille.
- Un seul endroit où décider du nom de la plateforme : la composition, partagée
  entre tous les services. Quand la compose racine imposera `EVENTS_STREAM`, le
  code n'aura pas besoin d'être touché.
- **Le point de vigilance reste entier** : si un service force le nom et un autre
  s'en remet à son défaut, les deux s'ignorent sans la moindre erreur — la voie
  HTTP synchrone continuant de répondre, rien ne le signale. À trancher une fois
  pour toutes dans la compose de la plateforme.

## Alternatives écartées

- **Le renommage `polybird` comme défaut du code.** Cohérent avec nos postes,
  mais c'est imposer à un hôte extérieur une convention négociée nulle part.
