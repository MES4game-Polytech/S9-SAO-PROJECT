import { Registration } from "./registration.js";
import { Page } from "../../../shared/page.js";

/** Jeton d'injection du port */
export const REGISTRATION_REPOSITORY = Symbol('REGISTRATION_REPOSITORY');

/** Ordres acceptés par la liste, notation `champ` / `-champ` */
export const REGISTRATION_SORTS = [
    'createdAt',
    '-createdAt',
    'endsAt',
    '-endsAt',
] as const;

export const TIMEFRAME_FILTER = [
    'upcoming',
    'past',
] as const;

export type RegistrationSort = (typeof REGISTRATION_SORTS)[number];
export type TimeframeFilter = (typeof TIMEFRAME_FILTER)[number];

/** Filtres et pagination d'une liste d'inscriptions. */
export interface RegistrationQuery {
    /** Absent = pas de filtre par propriétaire : réservé au rôle admin. */
    userId?: string;
    eventId?: string;
    timeframe?: TimeframeFilter;
    page: number;
    pageSize: number;
    /** Défaut : `-createdAt` */
    sort?: RegistrationSort;
}

export interface RegistrationRepository {
    create(registration: Registration): Promise<void>;

    findById(id: string): Promise<Registration | null>;
    findByUserAndEvent(userId: string, eventId: string): Promise<Registration | null>;

    findPage(query: RegistrationQuery): Promise<Page<Registration>>;

    deleteById(id: string): Promise<boolean>;
    deleteByEventId(eventId: string): Promise<number>;
}