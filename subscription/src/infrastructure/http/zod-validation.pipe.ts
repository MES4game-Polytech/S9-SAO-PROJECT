import { BadRequestException, Injectable, type PipeTransform } from '@nestjs/common';
import type { ZodType } from 'zod';

/**
 * Valide une entrée HTTP (corps, query, paramètres de route) avec un schéma Zod
 * et renvoie la valeur **parsée** : coercition des nombres de pagination, valeurs
 * par défaut, rejet des champs inconnus.
 *
 * Une entrée invalide n'atteint donc jamais un cas d'usage, et l'erreur garde le
 * format `problem+json` commun — c'est la ligne « les entrées sont validées » de
 * la grille, tenue à un seul endroit.
 */
@Injectable()
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);

    if (!result.success) {
      // Les issues sont listées lisiblement : une 400 muette coûte du temps à
      // celui qui l'appelle, et le contrat inter-groupes exige des erreurs claires.
      throw new BadRequestException(
        result.error.issues.map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`),
      );
    }

    return result.data;
  }
}
