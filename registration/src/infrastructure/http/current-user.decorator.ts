import { createParamDecorator, ExecutionContext } from "@nestjs/common";
import type { Request } from 'express';

import { AuthenticatedUser } from "../../shared/authenticated-user.js";

export const CurrentUser = createParamDecorator(
    (_data: unknown, context: ExecutionContext): AuthenticatedUser => context.switchToHttp().getRequest<Request>().user,
);