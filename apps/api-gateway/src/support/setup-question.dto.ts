import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsString, MaxLength, MinLength } from "class-validator";

/** The signed-in onboarding pages that carry "Stuck? Ask a person" (r111 onboarding-g4). */
export const SETUP_STEPS = [
  "verify-email",
  "get-started",
  "house-menu",
  "house",
] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/**
 * A setup question. Only the step and the words: the person and the house
 * come from the session, so the body carries no id to trust.
 */
export class SetupQuestionDto {
  @ApiProperty({ enum: SETUP_STEPS })
  @IsIn(SETUP_STEPS as unknown as string[])
  step: SetupStep;

  @ApiProperty({ maxLength: 2000 })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  text: string;
}
