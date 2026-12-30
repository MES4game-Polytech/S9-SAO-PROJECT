import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

declare module 'express-serve-static-core' {
    interface Request {
        requestId: string;
    }
}

export const REQUEST_ID_HEADER = 'x-request-id';

export function requestId(req: Request, res: Response, next: NextFunction): void {
    const incoming = req.header(REQUEST_ID_HEADER)?.trim();

    req.requestId = incoming || randomUUID();
    res.setHeader(REQUEST_ID_HEADER, req.requestId);

    next();
}