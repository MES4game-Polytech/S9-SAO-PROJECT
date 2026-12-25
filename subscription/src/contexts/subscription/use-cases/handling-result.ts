/**
 * Issue du traitement d'un événement, journalisée par le consommateur.
 * Les trois valeurs sont des succès : elles conduisent toutes à un XACK.
 */
export type HandlingResult = 'applied' | 'already-processed' | 'unknown-subscription';

export interface HandleEventOptions {
  requestId?: string;
  now?: Date;
}