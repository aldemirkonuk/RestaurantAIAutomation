import { IsInt, Max, Min, ValidateIf } from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";

/** Body of the Gmail force-fetch recovery action (P-11). */
export class ForceGmailFetchDto {
  @ApiPropertyOptional({
    description: "How far back to look, in minutes (1 to 1440). Defaults to 60.",
    minimum: 1,
    maximum: 1440,
  })
  // Absent is fine; present means a real integer (IsOptional would also admit null).
  @ValidateIf((o) => o.minutesBack !== undefined)
  @IsInt()
  @Min(1)
  @Max(1440)
  minutesBack?: number;
}
