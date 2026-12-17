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

/** The live view's marks (by class) and hidden ranges for `doc` with the cursor at `cursor`. */
function decorations(doc: string, cursor: number): { marks: string[]; hidden: string[] } {
  const state = EditorState.create({ doc, selection: { anchor: cursor }, extensions: [liveFile.of('a.tex'), liveMode(hooks, () => true)] })
  const marks: string[] = []
  const hidden: string[] = []
  for (const set of state.facet(EditorView.decorations)) {
    if (typeof set === 'function') continue
    set.between(0, doc.length, (from, to, d) => {
      if (d.spec.class) marks.push(d.spec.class)
      else if (from < to && !d.spec.widget) hidden.push(doc.slice(from, to))
    })
  }
  return { marks, hidden }
}

// Ctrl+B after a space inserts \textbf{} with the cursor inside. The live
// view used to throw on its empty mark ("Mark decorations may not be empty").
describe('an empty formatting command in the live view', () => {
  const doc = 'a \\textbf{} b'
  for (const [where, cursor] of [
    ['with the cursor in it', doc.indexOf('}')],
    ['once the cursor leaves', 0],
  ] as const) {
    it(`shows as source ${where}`, () => {
      const { marks, hidden } = decorations(doc, cursor)
      expect(marks).not.toContain('cm-live-textbf')
      expect(hidden).toEqual([])
    })
  }
})

describe('a formatting command with text in it', () => {
  it('is bold, with its command hidden once the cursor leaves', () => {
    const { marks, hidden } = decorations('a \\textbf{x} b', 0)
    expect(marks).toContain('cm-live-textbf')
    expect(hidden).toEqual(['\\textbf{', '}'])
  })
})
