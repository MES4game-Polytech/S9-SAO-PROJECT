import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/*
tests prévus :
    - récupère un événement existant (200) et convertit endsAt en Date
    - propage les headers authorization et x-request-id
    - encode eventId dans l'URL
    - renvoie null sur un 404 sans effectuer de retry
    - réessaie sur une erreur 5xx puis réussit
    - lève EventServiceUnavailable après épuisement des retries sur 5xx
    - lève EventServiceUnavailable sur un timeout sans attendre la réponse tardive
    - lève EventRejected sans retry sur une erreur 4xx (hors 404)
*/

const mockedConfig = vi.hoisted(() => ({
    EVENT_URL: "",
    EVENT_TIMEOUT_MS: 200,
    EVENT_RETRIES: 1,
}));

vi.mock("../../src/config.js", () => ({ config: mockedConfig }));

import { EventServiceUnavailable } from "../../src/contexts/registration/domain/event-gateway.js";
import {
    EventRejected,
    HttpEventGateway,
} from "../../src/contexts/registration/infrastructure/event/http-event-gateway.js";

interface Reply {
    status: number;
    body?: unknown;
    delayMs?: number;
}

const EVENT_ID = "22222222-2222-4222-8222-222222222222";
const ENDS_AT_ISO = "2026-12-30T18:00:00.000Z";

let server: Server;
let replies: Reply[];
let received: {
    method?: string;
    path?: string;
    headers: Record<string, string | string[] | undefined>;
}[];

function handler(req: IncomingMessage, res: ServerResponse): void {
    received.push({
        method: req.method,
        path: req.url,
        headers: req.headers,
    });

    const reply = replies.shift() ?? replies.at(-1) ?? { status: 500 };
    const send = (): void => {
        if (res.writableEnded) return;
        res.writeHead(reply.status, { "content-type": "application/json" });
        res.end(reply.body === undefined ? "" : JSON.stringify(reply.body));
    };

    if (reply.delayMs) {
        setTimeout(send, reply.delayMs);
        return;
    }

    send();
}

beforeAll(async () => {
    server = createServer(handler);
    await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", resolve);
    });
    const { port } = server.address() as AddressInfo;
    mockedConfig.EVENT_URL = `http://127.0.0.1:${port}/api/v1`;
});

afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
    });
});

describe("HttpEventGateway", () => {
    const gateway = new HttpEventGateway();

    beforeEach(() => {
        replies = [];
        received = [];
    });

    it("récupère un événement existant (200) et convertit endsAt en Date", async () => {
        replies.push({
            status: 200,
            body: { id: EVENT_ID, endsAt: ENDS_AT_ISO },
        });

        await expect(gateway.getById(EVENT_ID)).resolves.toEqual({
            id: EVENT_ID,
            endsAt: new Date(ENDS_AT_ISO),
        });

        expect(received[0]?.method).toBe("GET");
        expect(received[0]?.path).toBe(`/api/v1/events/${EVENT_ID}`);
    });

    it("propage les headers authorization et x-request-id", async () => {
        replies.push({
            status: 200,
            body: { id: EVENT_ID, endsAt: ENDS_AT_ISO },
        });

        await gateway.getById(EVENT_ID, {
            authorization: "Bearer jwt-test",
            requestId: "req-42",
        });

        expect(received[0]?.headers.authorization).toBe("Bearer jwt-test");
        expect(received[0]?.headers["x-request-id"]).toBe("req-42");
    });

    it("encode eventId dans l'URL", async () => {
        replies.push({ status: 404 });

        await gateway.getById("id with/slash");

        expect(received[0]?.path).toBe("/api/v1/events/id%20with%2Fslash");
    });

    it("renvoie null sur un 404 sans retry", async () => {
        replies.push({ status: 404 });

        await expect(gateway.getById(EVENT_ID)).resolves.toBeNull();
        expect(received).toHaveLength(1);
    });

    it("réessaie sur une panne 5xx puis réussit", async () => {
        replies.push(
            { status: 503 },
            { status: 200, body: { id: EVENT_ID, endsAt: ENDS_AT_ISO } },
        );

        await expect(gateway.getById(EVENT_ID)).resolves.toEqual({
            id: EVENT_ID,
            endsAt: new Date(ENDS_AT_ISO),
        });
        expect(received).toHaveLength(2);
    });

    it("lève EventServiceUnavailable après épuisement des retries sur 5xx", async () => {
        replies.push({ status: 500 });

        await expect(gateway.getById(EVENT_ID)).rejects.toBeInstanceOf(
            EventServiceUnavailable,
        );
        expect(received).toHaveLength(mockedConfig.EVENT_RETRIES + 1);
    });

    it("lève EventServiceUnavailable sur un timeout sans attendre la réponse tardive", async () => {
        replies.push({ status: 200, body: {}, delayMs: 2_000 });

        const started = Date.now();
        await expect(gateway.getById(EVENT_ID)).rejects.toBeInstanceOf(
            EventServiceUnavailable,
        );

        expect(Date.now() - started).toBeLessThan(1_500);
    });

    it("lève EventRejected sans retry sur une erreur 4xx (hors 404)", async () => {
        replies.push({ status: 400, body: { title: "Bad Request" } });

        await expect(gateway.getById(EVENT_ID)).rejects.toBeInstanceOf(EventRejected);
        expect(received).toHaveLength(1);
    });

    it("lève EventRejected sans retry si la réponse 200 est invalide", async () => {
        replies.push({ status: 200, body: { id: EVENT_ID, endsAt: "not-a-date" } });

        await expect(gateway.getById(EVENT_ID)).rejects.toBeInstanceOf(EventRejected);
        expect(received).toHaveLength(1);
    });
});