/**
 * Whether the gateway serves GET /communications/letters/intake (and its
 * POST .../intake/read-again). It does not yet: both land with #1049
 * (`HouseLettersController.intakeHealth`, still a draft). Until then the Mail
 * tab does not ask, so opening "How mail reaches the house" sends no request
 * the gateway can only answer 404 (merge-train B5 walk: three to four console
 * errors per open). The sheet words the record exactly as it did on a 404:
 * "not recorded yet".
 *
 * CLAIMS `MAIL-INTAKE-READ-FOLLOWS-ROUTE` holds this to the controller: the
 * day it gains `@Get("intake")` while this still says false, the build fails,
 * and whoever lands the route turns the read on here.
 */
export const MAIL_INTAKE_ROUTE_LIVE = false;
