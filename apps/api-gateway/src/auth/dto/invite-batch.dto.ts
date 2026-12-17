import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  ValidateNested,
} from "class-validator";

/** One person on `POST /auth/invite/batch` (onboarding-r113-g2). */
export class InviteBatchPersonDto {
  @IsOptional() @IsEmail() email?: string;
  @IsIn(["owner", "manager", "staff"]) role: string;
}

/** 1 to 20 people for one house; the service checks the count again. */
export class InviteBatchDto {
  @IsString() restaurantId: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => InviteBatchPersonDto)
  people: InviteBatchPersonDto[];
}
