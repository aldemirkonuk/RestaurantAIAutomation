import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";
import { SEND_AT_CHOICES, type SendAtChoice } from "./send-at";
import { REMIND_CHOICES, type RemindChoice } from "./remind-if-silent";

/**
 * One engine sentence, carried into the letter WHOLE.
 *
 * The merge unit is the sentence the engine already computed, with its
 * provenance — never a figure scraped back out of one. `rec-forward.ts:16-21`
 * already gives the reason on the recommendations side: a figure re-derived on
 * the client is a second arithmetic that can disagree with the first, and the
 * letter is the worst possible place for that disagreement to surface.
 *
 * The client sends the sentence it displayed AND the row's provenance; the
 * server re-reads that row and refuses anything it cannot match (see
 * `house-letters.service.ts`, `verifyInsertions`). A client-supplied sentence is
 * therefore never trusted — it is checked.
 */
export class InsertedInsightDto {
  @ApiProperty({ description: "analytics_insights.candidate_key" })
  @IsString()
  @MaxLength(300)
  candidateKey: string;

  @ApiProperty({ description: "The sentence as it was inserted." })
  @IsString()
  @MaxLength(2000)
  sentence: string;
}

/** The newest letter the composer showed when the reply was opened (r110 g2). */
export class SeenThroughDto {
  @ApiProperty({ description: "procurement_conversations id" })
  @IsUUID()
  id: string;

  @ApiProperty({ description: "That letter's createdAt, as the thread page gave it." })
  @IsISO8601()
  createdAt: string;
}

export class QueueLetterDto {
  @ApiPropertyOptional({
    description:
      "The provider this letter is addressed to. Absent only on a reply to a team or guest letter (then `answers` names that letter and `to` must be the address it came from).",
  })
  @IsOptional()
  @IsUUID()
  providerId?: string;

  @ApiProperty({
    description:
      "The recipient address. It must already be in the book for that provider; an unknown address is refused, never quietly added.",
  })
  @IsEmail()
  to: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  subject: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(20000)
  body: string;

  @ApiPropertyOptional({
    description:
      "The order this letter belongs to, when it belongs to one. A letter with an order is counted by the AI reply path's round limit for that order; a letter without one is not (there is no thread for it to be a round of).",
  })
  @IsOptional()
  @IsUUID()
  orderId?: string;

  @ApiPropertyOptional({
    description:
      "The draft this letter is sent from (ADR 0230). Sending it is the approval: the draft row becomes the queued letter, and a draft that is no longer a draft is refused rather than sent twice.",
  })
  @IsOptional()
  @IsUUID()
  draftId?: string;

  @ApiPropertyOptional({ description: "The house template this started from." })
  @IsOptional()
  @IsUUID()
  templateId?: string;

  @ApiPropertyOptional({ type: [InsertedInsightDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => InsertedInsightDto)
  insights?: InsertedInsightDto[];

  @ApiPropertyOptional({
    description:
      "A manager releasing a staff member's waiting letter names its request (founder answer 3, 2026-09-21). The request is taken once; the letter keeps the composer's undo window.",
  })
  @IsOptional()
  @IsUUID()
  requestId?: string;

  @ApiPropertyOptional({
    description:
      "The house's letter this one answers (a procurement_conversations id), from Mail's \"Write a reply\". It must be this house's, from or to the same vendor, and have arrived or left. The reply joins its thread and carries In-Reply-To and References.",
  })
  @IsOptional()
  @IsUUID()
  answers?: string;

  @ApiPropertyOptional({
    description:
      "Forward this house's stored letter (r112 g5; a procurement_conversations id). Owner or manager only. The recipient is a vendor in the book (providerId + to) or, with no providerId, the account address of someone who works in this house; any other address is 422. The server writes the body: these words, then a \"Forwarded letter\" block read from the stored row. Its files come from POST /communications/letters/forward-files as fileIds.",
  })
  @IsOptional()
  @IsUUID()
  forwardOf?: string;

  @ApiPropertyOptional({
    description:
      "A reply to a letter that came in leaves from the mailbox it came to (r111 mail-gap g1). true sends it from the house's own address instead. Ignored on a fresh letter or a released request.",
  })
  @IsOptional()
  @IsBoolean()
  fromHouseChoice?: boolean;

  @ApiPropertyOptional({
    type: [String],
    description:
      "Files uploaded with POST /communications/letters/files (g6b, DD-r107-11): at most 3, 5 MB together, owner or manager only. The seal holds each file's id, sha-256 and size, so a seal over other files does not queue this letter. There is no URL or path field.",
  })
  @IsOptional()
  @IsArray()
  // In the house's words, not class-validator's ("fileIds must contain no more than 3 elements").
  @ArrayMaxSize(3, { message: "A letter can carry 3 files at most. Nothing was queued and nothing was sent." })
  @IsUUID("4", { each: true })
  fileIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    description:
      "Also write to (r112 mail-gap g1, an ADR 0396 note): the people the answered letter, or the newest letter a person wrote on its thread, went to, as stored. Owners and managers only, a reply only, at most 10. Any other address answers 422; the house's own addresses are never among them. Part of the seal.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10, { message: "A reply can copy 10 people at most. Nothing was queued and nothing was sent." })
  @IsEmail({}, { each: true, message: "Only the people their letter went to can be copied. Nothing was queued and nothing was sent." })
  alsoTo?: string[];

  @ApiPropertyOptional({
    enum: SEND_AT_CHOICES,
    description:
      "A choice on the house's clock (r110 g1), never a client clock. Owners and managers only; not part of the seal.",
  })
  @IsOptional()
  @IsIn(SEND_AT_CHOICES)
  sendAt?: SendAtChoice;

  @ApiPropertyOptional({
    enum: REMIND_CHOICES,
    description:
      "Remind the sender if the person has not written back by 09:00 on the house's clock, counted from the day the letter leaves (r112 g3). Owners and managers only; not part of the seal.",
  })
  @IsOptional()
  @IsIn(REMIND_CHOICES)
  remindIfSilent?: RemindChoice;

  @ApiPropertyOptional({
    type: SeenThroughDto,
    description:
      "A reply's view of its thread when it was opened (r110 g2). A newer letter from another member, or a newer letter a person wrote in, answers 409 NEWER_IN_THREAD. Not part of the seal.",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => SeenThroughDto)
  seenThrough?: SeenThroughDto;

  @ApiPropertyOptional({
    type: [String],
    description: "The newer letters the writer was shown and chose to send past (\"Send mine as well\").",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID("all", { each: true })
  acknowledged?: string[];
}

/** The address a signature is for (r110 g3): one this house sends from. */
export class SignatureQueryDto {
  @ApiProperty()
  @IsEmail()
  address: string;
}

/** A sending address's signature (r110 g3). An empty body clears it. */
export class SaveSignatureDto {
  @ApiProperty()
  @IsEmail()
  address: string;

  @ApiProperty({ description: "At most 600 characters. Inserted in the composer, part of the sealed body." })
  @IsString()
  @MaxLength(600)
  body: string;
}

/** One file for a letter, as bytes (base64). No URL and no path field exists. */
export class LetterFileUploadDto {
  @ApiProperty({ description: "The file's name as the person chose it; cut to a safe set before it reaches a header." })
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name: string;

  @ApiProperty({ description: "A MIME type, type/subtype only." })
  @IsString()
  @MaxLength(127)
  @Matches(/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i)
  contentType: string;

  @ApiProperty({ description: "The bytes, base64. The server computes the sha-256 and the size." })
  @IsString()
  @MinLength(1)
  contentBase64: string;
}

export class UploadLetterFilesDto {
  @ApiProperty({ type: [LetterFileUploadDto] })
  @IsArray()
  // In the house's words (r109 walk: 4 files answered "files must contain no more than 3 elements").
  @ArrayMinSize(1, { message: "No file was sent. Nothing was uploaded." })
  @ArrayMaxSize(3, { message: "A letter can carry 3 files at most. Nothing was uploaded." })
  @ValidateNested({ each: true })
  @Type(() => LetterFileUploadDto)
  files: LetterFileUploadDto[];
}

/**
 * An owner or a manager declines a staff member's letter request, saying why
 * (founder, 2026-09-21: "Decline/withdraw; undo re-waits"). The person who
 * asked reads the reason on the bell.
 */
export class DeclineLetterRequestDto {
  @ApiProperty({ description: "Why it is declined; the person who asked reads it." })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason: string;
}

export class UpsertLetterTemplateDto {
  @ApiPropertyOptional({ description: "Omit to create." })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name: string;

  @ApiProperty({
    description:
      "One of the vendor purposes. A staff broadcast is deliberately not one of them (founder, 2026-09-04): the composer writes to the vendor book only.",
  })
  @IsString()
  @MaxLength(60)
  category: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  subject?: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(20000)
  body: string;
}

/** The letter whose stored files a forward carries (r112 g5). */
export class ForwardFilesDto {
  @ApiProperty({ description: "procurement_conversations id, this house's" })
  @IsUUID()
  letterId: string;
}
