import { randomUUID } from "node:crypto";

export interface RegistrationProps {
    id: string;
    eventId: string;
    userId: string;
    createdAt: Date;
    endsAt: Date;
}

export interface CreateRegistrationInput {
    userId: string;
    eventId: string;
    endsAt: Date;
    id?: string;
    now?: Date;
}

export class Registration {
    private constructor(private readonly props: RegistrationProps) {}

    /**Crée une inscription à un évènement */
    static create(input: CreateRegistrationInput) : Registration {
        const now = input.now ? new Date(input.now) : new Date();

        return new Registration({
            id: input.id ?? randomUUID(),
            eventId: input.eventId,
            userId: input.userId,
            createdAt: now,
            endsAt: new Date(input.endsAt)
        })
    }

    /** Reconstruit l'entité depuis la persistance, sans rejouer les invariants. */
    static rehydrate(props: RegistrationProps): Registration {
        return new Registration({
            ...props, 
            createdAt: new Date(props.createdAt), 
            endsAt: new Date(props.endsAt)
        })
    }

    get id(): string {
        return this.props.id;
    }

    get eventId(): string {
        return this.props.eventId;
    }

    get userId(): string {
        return this.props.userId;
    }

    get createdAt(): Date {
        return new Date(this.props.createdAt);
    }

    get endsAt(): Date {
        return new Date(this.props.endsAt);
    }

    /**Vrai si l'évènement est terminé à la date entrée */
    isPast(now: Date): boolean {
        return this.props.endsAt.getTime() <= now.getTime();
    }

    /**Vrai si l'utilisateur peut se désinscrire */
    canBeCancelled(now: Date): boolean {
        return !this.isPast(now);
    }

    /** Copie défensive : l'extérieur ne peut pas muter l'état interne. */
    toProps(): Readonly<RegistrationProps> {
        return { ...this.props, createdAt: new Date(this.props.createdAt), endsAt: new Date(this.props.endsAt) };
    }
}