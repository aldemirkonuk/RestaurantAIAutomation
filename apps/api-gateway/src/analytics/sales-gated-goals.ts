/**
 * The goal metrics read from the till, in a module of their own so that the
 * insight generator, which the goals service imports, can read them without
 * an import cycle. `goals.service.ts` re-exports both.
 */

/**
 * Why a days-of-stock goal is not scored for a caller without the sales class
 * (ADR 0298 decision 9): it is the till's cost of goods over the cellar.
 */
export const DAYS_OF_STOCK_WITHHELD =
  "Days of stock is read from the till's sales, which are an owner's or a manager's to see, so it is not scored here.";

/**
 * The goal metrics scored only with the sales gate open (ADR 0298 decision
 * 9). A reader that serves many people at once (the notification producers)
 * reads these for its owners and managers alone.
 */
export const SALES_GATED_GOAL_METRICS: ReadonlySet<string> = new Set([
  "days_of_inventory",
]);
