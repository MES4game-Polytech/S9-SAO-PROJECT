export const EVENT_EVENT_TYPES = {
    DELETED: 'event.deleted',
    UPDATED: 'event.updated',
} as const;

export type EventEventType = (typeof EVENT_EVENT_TYPES)[keyof typeof EVENT_EVENT_TYPES];

export interface EventDeletedPayload {
    eventId: string;
}

export interface EventUpdatedPayload {
    eventId: string;
    endsAt: string;
}