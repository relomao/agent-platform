import { Module } from "@nestjs/common";
import { SettingsService } from "./settings.service";
import { SettingsController } from "./settings.controller";
import { NotifierService } from "./notifier.service";
import { GuardsModule } from "../common/guards/guards.module";

@Module({
  imports: [GuardsModule],
  controllers: [SettingsController],
  providers: [SettingsService, NotifierService],
  exports: [SettingsService, NotifierService],
})
export class SettingsModule {}
