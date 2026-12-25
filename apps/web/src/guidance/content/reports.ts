import type { TourDefinition } from '../tours/registry'

// Steps follow the job, not the screen (ADR 0251 D3). Each element must exist
// on the live page; a step whose element is missing is left out by TourEngine.

export const reportsTip = {
  pageId: 'reports' as const,
  title: 'Reports',
  body: 'How the house is doing, against what, and what changed. Open any row for more, or arrange your own sheet.',
}

export const reportsTour: TourDefinition = {
  pageId: 'reports',
  // /reports opens on how the house is doing; the arranged sheet is its other view, and its two steps show only there.
  steps: [
    {
      element: '.rp-ov-lead',
      title: 'How the house is doing',
      description: 'What the till took, against the window before. Every other report is one row below.',
    },
    {
      element: '.rp-sheet',
      title: 'Read the sheet',
      description:
        'Sales, costs, stock and more, each over the window printed under its title. A figure the engine could not work out prints as a dash.',
    },
    {
      element: '[data-tour="reports-ask"]',
      title: 'Ask the book',
      description:
        'Search what the engine has already said from your own rows. It does not answer free-text questions. ⌘K opens it too.',
    },
    {
      element: '[data-tour="reports-arrange"]',
      title: 'Arrange it your way',
      description:
        'Move, resize, swap or take off parts of the sheet, then rule it off to keep it as yours. Undo (or Cmd-Z) steps back one change at a time, all the way to the sheet you started from. Put it all back starts again from the default sheet, and can be undone too.',
    },
    {
      element: '#rp-exports',
      title: 'Take it with you',
      description:
        'Owners and managers pick a part of the sheet and write it up as a CSV and a page laid out for print.',
    },
  ],
}
