import type { TourDefinition } from '../tours/registry'

// Steps follow the job, not the screen (ADR 0251 D3). Each element must exist
// on the live page; a step whose element is missing is left out by TourEngine.

export const calendarTip = {
  pageId: 'calendar' as const,
  title: 'Calendar',
  body: 'Deliveries, tastings and meetings, by day. Put something in the book, or see it on your own phone.',
}

// On a phone the search and the link share one closed panel, so the step points
// at the button that opens it. That button comes first in the page and exists
// only there, so a selector list picks the right one on each.
const PHONE_FIND = '[aria-label="Search, filter and calendar link"]'

export const calendarTour: TourDefinition = {
  pageId: 'calendar',
  steps: [
    {
      element: 'header.cn-head button[data-primary="true"]',
      title: 'Put something in the book',
      description:
        'A delivery, a tasting or a meeting, on the day it happens.',
    },
    {
      element: '[role="grid"][aria-label^="Month ledger"]',
      title: 'Read the month',
      description:
        'Each day shows what is booked. Pick a day to see it in full.',
    },
    {
      element: `${PHONE_FIND}, [aria-label="Search the entries in this period"]`,
      title: 'Find an entry',
      description:
        'Search the entries loaded for this period, by title, description or vendor. A period too full to load at once says so on the page.',
    },
    {
      element: `${PHONE_FIND}, [data-tour="calendar-connect"]`,
      title: 'See it on your own calendar',
      description:
        'Get your own link, and the calendar app on your phone shows only the entries your role lets you see.',
    },
  ],
}
