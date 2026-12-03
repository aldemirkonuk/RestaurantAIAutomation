import { ApiProperty } from "@nestjs/swagger";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsString, MaxLength } from "class-validator";

/** r111 menu-g4: the sections of the current menu a kept read replaces. */
export class ReplaceSectionsDto {
  @ApiProperty({ description: "Section names (line categories) of the current menu to replace; matched case-, accent- and Turkish-I-blind.", type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  sections: string[];
}
