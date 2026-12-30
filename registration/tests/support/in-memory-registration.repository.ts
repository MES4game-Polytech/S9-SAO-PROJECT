import { Registration, type RegistrationProps } from "../../src/contexts/registration/domain/registration.js";
import type { RegistrationQuery, RegistrationRepository, RegistrationSort } from "../../src/contexts/registration/domain/registration.repository.js";
import type { Page } from "../../src/shared/page.js";

export class InMemoryRegistrationRepository implements RegistrationRepository {
    private readonly rows = new Map<string, RegistrationProps>();
    private readonly now: () => Date;

    constructor(now: () => Date = () => new Date()) {this.now = now;}

    /** Vider la table entre deux tests */
    clear(): void {
        this.rows.clear();
    }

    async create(registration: Registration): Promise<void> {
        this.rows.set(registration.id, registration.toProps());
    }

    async findById(id: string): Promise<Registration | null> {
        const props = this.rows.get(id);
        return props ? Registration.rehydrate(props) : null;
    }

    async findByUserAndEvent(userId: string, eventId: string): Promise<Registration | null> {
        for (const row of this.rows.values()) {
            if (row.userId === userId && row.eventId === eventId){
                return Registration.rehydrate(row);
            }
        }
        return null;
    }

    async findPage(query: RegistrationQuery): Promise<Page<Registration>> {
        const currentTime = this.now().getTime();

        const filtered = [...this.rows.values()]
            .filter((row) => query.userId === undefined || row.userId === query.userId)
            .filter((row) => query.eventId === undefined || row.eventId === query.eventId)
            .filter((row) => query.timeframe === undefined || (query.timeframe === 'past' && row.endsAt.getTime()<=currentTime) || (query.timeframe === 'upcoming' && row.endsAt.getTime()>currentTime))
            .sort(compareOf(query.sort ?? '-createdAt'));

        const start = (query.page - 1) * query.pageSize;

        return {
            items: filtered.slice(start, start + query.pageSize).map((row) => Registration.rehydrate(row)),
            page: query.page,
            pageSize: query.pageSize,
            total: filtered.length,
        }
    }

    async updateEndsAtByEventId(eventId: string, endsAt: Date): Promise<number> {
        let updated = 0;

        for (const [id, row] of this.rows.entries()) {
            if (row.eventId === eventId) {
                this.rows.set(id, { ...row, endsAt });
                updated += 1;
            }
        }
        return updated;
    }

    async deleteByEventId(eventId: string): Promise<number> {
        let deleted = 0;

        for (const [id, row] of this.rows.entries()){
            if (row.eventId === eventId) {
                this.rows.delete(id);
                deleted += 1;
            }
        }
        return deleted
    }

    async deleteById(id: string): Promise<boolean> {
        return this.rows.delete(id);
    }
}

function compareOf(sort: RegistrationSort): (a: RegistrationProps, b: RegistrationProps) => number {
    const direction = sort.startsWith('-') ? -1 : 1;
    const field = sort.replace(/^-/, '') as 'createdAt' | 'endsAt';

    return (a, b) => {
        if (field === 'endsAt') {
            if (a.endsAt.getTime() !== b.endsAt.getTime()) {
                return direction * (a.endsAt.getTime() - b.endsAt.getTime());
            }

            return b.createdAt.getTime() - a.createdAt.getTime();
        }
        
        return direction * (a.createdAt.getTime() - b.createdAt.getTime());
    };
}