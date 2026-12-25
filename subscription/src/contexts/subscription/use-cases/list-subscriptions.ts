import type { AuthenticatedUser } from '../../../shared/authenticated-user.js';
import type { Page } from '../../../shared/page.js';
import type { SubscriptionRepository, SubscriptionSort } from '../domain/subscription.repository.js';
import type { SubscriptionStatus } from '../domain/subscription-status.js';
import type { Subscription } from '../domain/subscription.js';

export interface ListSubscriptionsQuery {
  requester: AuthenticatedUser;
  status?: SubscriptionStatus;
  page: number;
  pageSize: number;
  sort?: SubscriptionSort;
  /**
   * Filtre « pour qui » demandé par un admin. Il n'a d'effet que pour ce rôle :
   * la visibilité reste décidée ici, pas par celui qui appelle.
   */
  ownerFilter?: string;
}

export class ListSubscriptions {
  constructor(private readonly subscriptions: SubscriptionRepository) {}

  execute(query: ListSubscriptionsQuery): Promise<Page<Subscription>> {
    return this.subscriptions.findPage({
      // Un utilisateur ne voit que ses abonnements ; un admin voit tout, ou
      // seulement le propriétaire qu'il a désigné.
      userId:
        query.requester.role === 'admin' ? query.ownerFilter : query.requester.userId,
      status: query.status,
      page: query.page,
      pageSize: query.pageSize,
      sort: query.sort,
    });
  }
}
