/**
 * The gateway's sentence as a person reads it: the same words, with a page
 * named instead of its address and a technical name set apart by its type
 * instead of by backticks. Nothing is added or left out.
 */
import type { ReactNode } from 'react'

const PAGES: Record<string, string> = {
  '/profile': 'your Profile page',
  '/settings': 'the Settings page',
  '/connections': 'the Connections page',
  '/communications': 'the Communications page',
}

export function inWords(words: string): ReactNode {
  return words.split(/`([^`]+)`/g).map((part, i) =>
    i % 2 ? <span key={i} className="mdv-consent-name">{part}</span>
      : part.replace(/(^|[\s(])(\/[a-z]+)(?=[\s.,;:)]|$)/g, (all, before: string, path: string) => (PAGES[path] ? before + PAGES[path] : all)))
}
