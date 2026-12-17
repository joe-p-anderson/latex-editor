import { describe, expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { liveFile, liveMode, type LiveHooks } from '../src/renderer/src/lib/live/live'

const hooks: LiveHooks = {
  render: () => () => null as never,
  images: () => [],
  dir: () => '',
  lists: () => ({ itemize: 'item', enumerate: 'item' }),
  citations: () => null,
  cited: () => null,
  bibResources: () => null,
  paper: () => null,
}

/** The live decorations' classes for `doc` with the cursor at `cursor`. */
function classes(doc: string, cursor: number): string[] {
  const state = EditorState.create({ doc, selection: { anchor: cursor }, extensions: [liveFile.of('a.tex'), liveMode(hooks, () => true)] })
  const out: string[] = []
  for (const set of state.facet(EditorView.decorations)) {
    if (typeof set === 'function') continue
    set.between(0, doc.length, (_f, _t, d) => {
      if (d.spec.class) out.push(d.spec.class)
    })
  }
  return out
}

describe('live formatting', () => {
  // Ctrl+B after a space inserts \textbf{} with the cursor inside; live mode used to throw on its empty mark.
  it('keeps an empty \\textbf{} with the cursor in it', () => {
    const doc = 'a \\textbf{} b'
    expect(() => classes(doc, doc.indexOf('}'))).not.toThrow()
  })
  it('shows an empty \\textbf{} as source once the cursor leaves', () => {
    expect(classes('a \\textbf{} b', 0)).not.toContain('cm-live-textbf')
  })
  it('still makes a non-empty one bold', () => {
    expect(classes('a \\textbf{x} b', 0)).toContain('cm-live-textbf')
  })
})
