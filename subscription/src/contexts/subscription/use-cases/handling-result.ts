/**
 * Issue du traitement d'un événement, journalisée par le consommateur.
 *
 * Les quatre valeurs sont des succès : elles conduisent toutes à un `XACK`. Une
 * application qui ne peut pas aboutir n'est pas une panne technique — la rejouer
 * ne changera rien, et la garder dans la file empoisonnerait le stream.
 *
 * `user-mismatch` mérite une lecture particulière : l'abonnement désigné par
 * `referenceId` n'appartient pas au `userId` de l'événement. Soit un service a
 * publié une incohérence, soit quelqu'un a écrit dans le stream un événement qui
 * ne le concernait pas. Dans les deux cas, personne ne doit y gagner des droits.
 */
export type HandlingResult =
  | 'applied'
  | 'already-processed'
  | 'unknown-subscription'
  | 'user-mismatch';

export interface HandleEventOptions {
  requestId?: string;
  now?: Date;
}