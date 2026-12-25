-- Invariant « un seul abonnement en cours par utilisateur », garanti par la base.
--
-- Le cas d'usage de création fait déjà la vérification, mais deux POST simultanés
-- peuvent tous deux la franchir avant l'insertion de l'autre : la lecture n'est pas
-- une exclusion mutuelle. L'index unique partiel ferme la fenêtre, et ne concerne
-- que les lignes vivantes — un utilisateur peut totaliser autant de FAILED et de
-- CANCELLED qu'il veut.
--
-- Prisma ne sait pas exprimer un index partiel dans le schéma : d'où cette migration
-- écrite à la main (voir docs/domain-model.md §7, « Index partiel »).
CREATE UNIQUE INDEX "subscriptions_one_live_per_user"
    ON "subscriptions" ("user_id")
    WHERE "status" IN ('PENDING', 'ACTIVE');
