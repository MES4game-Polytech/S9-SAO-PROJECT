import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';

import { AuthenticatedUser } from "../../shared/authenticated-user.js";
import { IS_PUBLIC_KEY } from "./public.decorator.js";

declare module 'express-serve-static-core' {
    interface Request {
        user: AuthenticatedUser;
    }
}

interface TokenPayload {
    sub?: string;
    role?: string;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
    constructor(
        @Inject(JwtService) private readonly jwt: JwtService,
        @Inject(Reflector) private readonly reflector: Reflector
    ) {}

    canActivate(context: ExecutionContext): boolean {
        const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
            context.getHandler(),
            context.getClass(),
        ])
        if (isPublic) return true;

        const http = context.switchToHttp();
        const req = http.getRequest<Request>();
        const res = http.getResponse<Response>();

        const token = bearerToken(req);
        if(!token) {
            res.setHeader('WWW-Authenticate', 'Bearer');
            throw new UnauthorizedException('Missing bearer token');
        }

        try {
            const payload = this.jwt.verify<TokenPayload>(token);

            if (!payload.sub) {
                throw new Error('token without sub');
            }

            req.user = { userId: payload.sub, role: roleOf(payload.role) };

            return true;
        } catch {
            res.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"');
            throw new UnauthorizedException('Invalid or expired token');
        }
    }
}

function bearerToken(req: Request): string | undefined {
    const header = req.header('authorization');

    return header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : undefined;
}

// Moindre privilège : tout rôle absent ou inconnu est ramené à `user`.
function roleOf(role: string | undefined): AuthenticatedUser['role'] {
    return role === 'admin' ? 'admin' : 'user';
}