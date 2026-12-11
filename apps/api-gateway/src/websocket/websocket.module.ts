import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { WebsocketGateway } from "./websocket.gateway";
import { resolveJwtSecret } from "../auth/jwt-secret";
import { CacheModule } from "../common/cache/cache.module";
import { TokenBlacklistService } from "../auth/services/token-blacklist.service";

@Module({
  imports: [
    ConfigModule,
    // The connect handshake checks the logout blacklist (ADR 0406).
    CacheModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        secret: resolveJwtSecret(configService.get("JWT_SECRET")),
        signOptions: { expiresIn: "15m" },
      }),
      inject: [ConfigService],
    }),
  ],
  providers: [WebsocketGateway, TokenBlacklistService],
  exports: [WebsocketGateway],
})
export class WebsocketModule {}
