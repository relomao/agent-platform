import { Module } from "@nestjs/common";
import { ProviderConfigService } from "./provider-config.service";
import { ProviderConfigController, ProviderConfigViewController } from "./provider-config.controller";
import { GuardsModule } from "../common/guards/guards.module";

@Module({
  imports: [GuardsModule],
  controllers: [ProviderConfigController, ProviderConfigViewController],
  providers: [ProviderConfigService],
  exports: [ProviderConfigService],
})
export class ProviderConfigModule {}
