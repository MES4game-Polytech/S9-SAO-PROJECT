import { Global, Module } from "@nestjs/common";
import { PrismaClient } from "../../generated/prisma/client.js";
import { PrismaService } from "./prisma.service.js";

@Global()
@Module({
    providers: [{ provide: PrismaClient, useClass: PrismaService }],
    exports: [PrismaClient],
})
export class DatabaseModule {}