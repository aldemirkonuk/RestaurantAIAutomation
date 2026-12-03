import { IsIn, IsString, MaxLength } from "class-validator";

export const EDITABLE_MENU_ITEM_FIELDS = [
  "name",
  "producer",
  "category",
  "vintage",
  "region",
  "grape_variety",
  "by_glass_price",
  "bottle_price",
  // r108 menu-g10: the printed description. Marks are not editable: they are
  // what the menu prints, read from it, never typed in as a claim.
  "description",
  // r111 menu-g3: the line's second printed name ("Also printed as").
  "printed_name_alt",
] as const;

export type EditableMenuItemField = (typeof EDITABLE_MENU_ITEM_FIELDS)[number];

export class ReviewMenuItemDto {
  @IsIn(EDITABLE_MENU_ITEM_FIELDS)
  fieldName: EditableMenuItemField;

  // Empty is allowed here for `printed_name_alt` only (it clears the second
  // name); every other field refuses a blank value in the service, in words.
  @IsString()
  @MaxLength(1000)
  newValue: string;
}
