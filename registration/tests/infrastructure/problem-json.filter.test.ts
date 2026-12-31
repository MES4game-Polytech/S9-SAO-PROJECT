import { type ArgumentsHost, HttpException, HttpStatus, Logger } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

import { EventServiceUnavailable } from "../../src/contexts/registration/domain/event-gateway.js";
import { RegistrationNotFound } from "../../src/contexts/registration/domain/registration.errors.js";
import { ProblemJsonFilter } from "../../src/infrastructure/http/problem-json.filter.js";

/*
tests prévus :
    - rend une erreur du domaine au format application/problem+json (slug, title, status, detail, instance, requestId)
    - conserve le 503 de EventServiceUnavailable avec son slug
    - aligne une HttpException NestJS sur le même format (http-<status>)
    - joint les messages de validation quand HttpException contient un tableau de messages
    - remplace une exception inconnue par un 500 générique sans fuite de détail, et journalise la cause
*/

interface Captured {
    status?: number;
    contentType?: string;
    body?: Record<string, unknown>;
}

function render(exception: unknown, url = "/api/v1/registrations"): Captured {
    const captured: Captured = {};

    const res = {
        status(code: number) {
            captured.status = code;
            return res;
        },
        type(value: string) {
            captured.contentType = value;
            return res;
        },
        json(body: Record<string, unknown>) {
            captured.body = body;
            return res;
        },
    };

    const req = { originalUrl: url, requestId: "req-1" };
    const host = {
        switchToHttp: () => ({
            getResponse: () => res,
            getRequest: () => req,
        }),
    } as unknown as ArgumentsHost;

    new ProblemJsonFilter().catch(exception, host);

    return captured;
}

describe("ProblemJsonFilter", () => {
    it("rend une erreur du domaine au format application/problem+json", () => {
        const problem = render(
            new RegistrationNotFound("3f2a1c88-0000-4000-8000-000000000001"),
        );

        expect(problem.status).toBe(404);
        expect(problem.contentType).toBe("application/problem+json");
        expect(problem.body).toEqual({
            type: "https://polybird/errors/registration-not-found",
            title: "Registration Not Found",
            status: 404,
            detail: "Registration with id 3f2a1c88-0000-4000-8000-000000000001 not found",
            instance: "/api/v1/registrations",
            requestId: "req-1",
        });
    });

    it("conserve le 503 de EventServiceUnavailable avec son slug", () => {
        const problem = render(new EventServiceUnavailable("event-42"));

        expect(problem.status).toBe(503);
        expect(problem.body?.["type"]).toBe(
            "https://polybird/errors/event-service-unavailable",
        );
    });

    it("aligne les erreurs HttpException NestJS sur le même format", () => {
        const problem = render(
            new HttpException("Cannot GET /nope", HttpStatus.NOT_FOUND),
            "/nope",
        );

        expect(problem.status).toBe(404);
        expect(problem.body?.["type"]).toBe("https://polybird/errors/http-404");
        expect(problem.body?.["title"]).toBe("Not Found");
        expect(problem.body?.["detail"]).toBe("Cannot GET /nope");
    });

    it("joint les messages de validation en tableau", () => {
        const problem = render(
            new HttpException(
                { message: ["eventId must be a valid uuid", "page must be >= 1"] },
                HttpStatus.BAD_REQUEST,
            ),
        );

        expect(problem.body?.["detail"]).toBe(
            "eventId must be a valid uuid, page must be >= 1",
        );
    });

    it("remplace une exception inconnue par un 500 générique et journalise la cause", () => {
        const logged = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);

        const problem = render(new Error("connection string leaked=db://user:pass"));

        expect(problem.status).toBe(500);
        expect(problem.body?.["detail"]).toBe("An unexpected error occurred.");
        expect(JSON.stringify(problem.body)).not.toContain("leaked");
        expect(logged).toHaveBeenCalledOnce();

        logged.mockRestore();
    });
});