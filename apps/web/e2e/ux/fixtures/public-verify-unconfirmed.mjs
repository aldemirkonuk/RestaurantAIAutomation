import { withMailNote } from './public-verify-not-sent.mjs'

/** Sign-up made the account but the mailer did not confirm the send in time. */
export default withMailNote('unconfirmed')
