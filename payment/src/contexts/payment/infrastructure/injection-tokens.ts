/**
 * Jetons d'injection des ports.
 *
 * Une interface TypeScript n'existe pas à l'exécution : Nest a besoin d'une clé
 * pour relier un cas d'usage à l'adaptateur choisi. Poser les jetons ici laisse
 * le domaine et les cas d'usage sans la moindre dépendance de framework.
 */
export const PAYMENT_REPOSITORY = Symbol('PAYMENT_REPOSITORY');
export const EVENT_PUBLISHER = Symbol('EVENT_PUBLISHER');
