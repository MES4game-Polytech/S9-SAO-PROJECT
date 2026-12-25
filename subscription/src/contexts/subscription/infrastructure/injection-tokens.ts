/**
 * Jetons d'injection des ports.
 *
 * Une interface TypeScript n'existe pas à l'exécution : Nest a besoin d'une clé
 * pour relier un cas d'usage à l'adaptateur choisi. Poser les jetons ici laisse
 * le domaine et les cas d'usage sans la moindre dépendance de framework — ils ne
 * voient que leurs interfaces, et c'est le module qui fait la jonction.
 */
export const SUBSCRIPTION_REPOSITORY = Symbol('SUBSCRIPTION_REPOSITORY');
export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');
export const EVENT_PUBLISHER = Symbol('EVENT_PUBLISHER');
