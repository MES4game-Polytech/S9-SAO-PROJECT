import { AuthenticatedUser } from "../../../shared/authenticated-user.js";
import { Page } from "../../../shared/page.js";
import { Registration } from "../domain/registration.js";
import { RegistrationRepository, RegistrationSort, TimeframeFilter } from "../domain/registration.repository.js";

export interface ListRegistrationsQuery {
    requester: AuthenticatedUser;
    page: number;
    pageSize: number;
    sort?: RegistrationSort;
    eventFilter?: string;
    registeredFilter?: string; //admin only
    timeframe?: TimeframeFilter;
}

export class ListRegistrations {
    constructor(private readonly registrations: RegistrationRepository) {}

    execute(query: ListRegistrationsQuery): Promise<Page<Registration>> {
        return this.registrations.findPage({
            userId:
                query.requester.role === "admin" ? query.registeredFilter : query.requester.userId,
            eventId: query.eventFilter,
            timeframe: query.timeframe,
            page: query.page,
            pageSize: query.pageSize,
            sort: query.sort,
        });
    }
}