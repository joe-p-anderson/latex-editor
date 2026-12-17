// Live mode: the document shown as it reads, not as it's written. Headings
// are headings, list markers are numbers and bullets, math and figures are
// rendered, labels and refs are chips. Whatever the cursor is in (a line for
// headings and list markers, the whole construct otherwise) shows as source
// again, so editing is always editing LaTeX. Nothing here changes the text.
//
// The parsing lives in @shared/livemodel; this file turns it into
// decorations. They come from a StateField rather than a ViewPlugin because
// CodeMirror only takes block widgets and line-spanning replacements from state.
import { Facet, StateEffect, StateField, type EditorState, type Extension, type Range } from '@codemirror/state'
import { Decoration, EditorView, GutterMarker, MatchDecorator, ViewPlugin, gutterLineClass, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { RangeSet } from '@codemirror/state'
import { isCite, liveModel, type LiveModel, type LiveOptions } from '@shared/livemodel'
import { dirOf, joinRel, parseIncludes } from '@shared/project'
import { citeLabels, entryText, withBibExt } from '@shared/bibtex'
import type { Citations } from '../citations'
import { graphicsFolders } from '@shared/images'
import { resolveImage } from '../imageSupport'
import { refreshMath, type RenderFn } from '../mathPreview'
import { liveTheme } from './theme'
import {
  BibitemWidget,
  BibliographyWidget,
  type BibCardFile,
  FenceWidget,
  FrontWidget,
  CiteWidget,
  FigureWidget,
  HeadingNumberWidget,
  ImageWidget,
  IncludeWidget,
  NeighbourWidget,
  type IncludeCard,
  LabelWidget,
  MarkerWidget,
  MathWidget,
  PreambleWidget,
  RefWidget,
  SymbolWidget,
  TableWidget,
} from './widgets'

export interface LiveHooks {
  /** The math renderer, with the document's macros. */
  render(): RenderFn
  /** The vault's images, for figures. */
  images(): string[]
  /** The open file's folder, vault-relative ('' at the root). */
  dir(): string
  /** List environment → item command, without the backslash. */
  lists(): Record<string, string>
  /** The document's bibliography, for citation chips (null until loaded). */
  citations(): Citations | null
  /** How many distinct keys the project cites (the root and every file it includes), for the bibliography card. */
  cited(): number | null
  /**
   * The .bib files the project's root adds with \addbibresource (`.bib`
   * added), for a \printbibliography card in a file it includes; null when
   * the open file isn't part of a project, so the card reads its own.
   */
  bibResources(): string[] | null
  /** For a file of a multi-part paper: where it stands in the paper (null otherwise). */
  paper(rel: string | null): LivePaper | null
}

/** A file's place in its paper, for the live view. */
export interface LivePaper {
  /** Its starting counters, the paper's numbering style, its includes, labels elsewhere. */
  options: LiveOptions
  /** The card for an include in this file. */
  card(inc: { cmd: string; dir: string; arg: string }, off: boolean): IncludeCard
  /** The files before and after it in the paper's reading order, for the cards at its top and foot. */
  prev: { rel: string; label: string | null } | null
  next: { rel: string; label: string | null } | null
  /** The paper's root file, linked from those cards; null in the root itself. */
  root: { rel: string; name: string } | null
  /** The root's \graphicspath folders, vault-relative (see graphicsFolders). */
  graphicspath: string[]
}

/** The vault-relative file an editor state holds (set when the state is made). */
export const liveFile = Facet.define<string, string | null>({ combine: (v) => v[0] ?? null })

/** Live mode is for LaTeX documents only: not classes, packages, .bib or text files. */
const liveable = (state: EditorState) => /\.tex$/i.test(state.facet(liveFile) ?? '')

/** Turns live mode on or off for one editor state. */
export const setLive = StateEffect.define<boolean>()

/** Whether live mode is on in `state` (false if the extension isn't there). */
export function isLive(state: EditorState): boolean {
  return state.field(liveOn, false) ?? false
}

/** Flips live mode, as Ctrl+Shift+L does. */
export function toggleLive(view: EditorView): boolean {
  if (!liveable(view.state)) return false
  view.dispatch({ effects: setLive.of(!isLive(view.state)) })
  return true
}

const liveOn = StateField.define<boolean>({
  create: () => true,
  update(value, tr) {
    // A file renamed away from .tex leaves live mode.
    if (!liveable(tr.state)) return false
    for (const e of tr.effects) if (e.is(setLive)) value = e.value
    return value
  },
})

const srcNumber = new (class extends GutterMarker {
  elementClass = 'cm-live-srcnum'
})()

/** Indent per list level, and the room a marker takes, in em. */
const LEVEL_EM = 1.6
const MARKER_EM = 2

/** `on` gives a new state's starting mode. */
export function liveMode(hooks: LiveHooks, on: () => boolean): Extension {
  const make = (state: EditorState) => liveModel(state.doc.toString(), hooks.lists(), hooks.paper(state.facet(liveFile))?.options ?? {})
  const model = StateField.define<LiveModel | null>({
    create: (state) => (state.field(liveOn) ? make(state) : null),
    update(value, tr) {
      const live = tr.state.field(liveOn)
      if (!live) return null
      // refreshMath also says the paper (its numbers, its files) changed.
      if (value && !tr.docChanged && !tr.effects.some((e) => e.is(refreshMath))) return value
      return make(tr.state)
    },
  })

  const decorations = StateField.define<DecorationSet>({
    create: (state) => build(state, state.field(model), hooks),
    update(value, tr) {
      const m = tr.state.field(model)
      if (m === tr.startState.field(model) && !tr.selection && !tr.effects.some((e) => e.is(refreshMath))) return value
      return build(tr.state, m, hooks)
    },
    provide: (f) => EditorView.decorations.from(f),
  })

  return [
    liveOn.init((state) => liveable(state) && on()),
    model,
    decorations,
    // The source block's lines are numbered in the margin; other line numbers stay hidden in live mode.
    gutterLineClass.compute([decorations], (state) => {
      const marks: Range<GutterMarker>[] = []
      state.field(decorations).between(0, state.doc.length, (from, _to, deco) => {
        if (deco.spec.class === 'cm-live-src') marks.push(srcNumber.range(from))
      })
      return RangeSet.of(marks, true)
    }),
    spaces,
    EditorView.editorAttributes.compute([liveOn], (s) => (s.field(liveOn) ? { class: 'cm-live' } : ({} as Record<string, string>))),
    // Ctrl+Shift+L is the registry's View: Live View (coreCommands.ts).
    liveTheme,
  ]
}

/**
 * The \graphicspath folders images are looked for in, vault-relative, for a
 * file in folder `dir` whose own \graphicspath is `own`: those (relative to
 * the folder the build runs in), else the paper root's.
 */
export function imageFolders(own: string[], paper: LivePaper | null, dir: string): string[] {
  if (own.length) return graphicsFolders(own, paper?.root ? dirOf(paper.root.rel) : dir)
  return paper?.graphicspath ?? []
}

function build(state: EditorState, model: LiveModel | null, hooks: LiveHooks): DecorationSet {
  if (!model) return Decoration.none
  const doc = state.doc
  const text = (from: number, to: number) => doc.sliceString(from, to)
  const sel = state.selection.ranges
  const out: Range<Decoration>[] = []
  const render = hooks.render()
  const paper = hooks.paper(state.facet(liveFile))
  const imageDirs = imageFolders(model.graphicspath, paper, hooks.dir())
  const touches = (from: number, to: number) => sel.some((r) => r.from <= to && r.to >= from)
  const lineTouched = (pos: number) => {
    const l = doc.lineAt(pos)
    return touches(l.from, l.to)
  }
  const hide = (from: number, to: number) => from < to && out.push(Decoration.replace({}).range(from, to))
  const lineClass = (pos: number, cls: string) => out.push(Decoration.line({ class: cls }).range(doc.lineAt(pos).from))
  const tint = (from: number, to: number, cls: string) => {
    for (let l = doc.lineAt(from); ; l = doc.line(l.number + 1)) {
      out.push(Decoration.line({ class: cls }).range(l.from))
      if (l.to >= to || l.number === doc.lines) break
    }
  }
  /** from..to widened to whole lines, when nothing else shares those lines. */
  const wholeLines = (from: number, to: number) => {
    const a = doc.lineAt(from)
    const b = doc.lineAt(to)
    if (text(a.from, from).trim() || text(to, b.to).trim()) return null
    return { from: a.from, to: b.to }
  }
  /** A block widget over whole lines where possible, otherwise inline. */
  const widget = (from: number, to: number, make: (block: boolean) => import('@codemirror/view').WidgetType) => {
    const lines = wholeLines(from, to)
    if (lines) out.push(Decoration.replace({ widget: make(true), block: true }).range(lines.from, lines.to))
    else out.push(Decoration.replace({ widget: make(false) }).range(from, to))
  }

  // Lines inside lists: indented by level, markers hanging in the margin.
  const listDepth = new Map<number, number>()
  for (const b of model.lists) {
    if (b.to <= b.from) continue
    // Not the \begin and \end lines themselves (when they're on lines of their own).
    const a = doc.lineAt(b.from)
    const z = doc.lineAt(b.to)
    const first = a.number + (text(b.from, a.to).trim() ? 0 : 1)
    const last = z.number - (text(z.from, b.to).trim() ? 0 : 1)
    for (let n = first; n <= last; n++) listDepth.set(n, Math.max(listDepth.get(n) ?? 0, b.depth))
  }
  const itemLines = new Set<number>()
  const fenceLines = new Set<number>()
  for (const n of model.nodes) {
    const line = doc.lineAt(n.from)
    const firstOnLine = !text(line.from, n.from).trim()
    if ((n.kind === 'item' || n.kind === 'bibitem') && firstOnLine) itemLines.add(line.number)
    if (n.kind === 'fence' && firstOnLine && !text(n.to, line.to).trim()) fenceLines.add(line.number)
  }
  // An abstract's lines, set in from both sides (not its \begin and \end lines).
  for (const b of model.insets) {
    const first = doc.lineAt(b.from).number + (text(b.from, doc.lineAt(b.from).to).trim() ? 0 : 1)
    const last = doc.lineAt(b.to).number - (text(doc.lineAt(b.to).from, b.to).trim() ? 0 : 1)
    for (let n = first; n <= last; n++) out.push(Decoration.line({ class: 'cm-live-inset' }).range(doc.line(n).from))
  }

  for (const [n, depth] of listDepth) {
    const line = doc.line(n)
    if (!line.text.trim()) continue
    const indent = (depth - 1) * LEVEL_EM + MARKER_EM
    const style = itemLines.has(n) ? `padding-left: ${indent}em; text-indent: -${MARKER_EM}em` : `padding-left: ${indent}em`
    out.push(Decoration.line({ attributes: { style } }).range(line.from))
    if (fenceLines.has(n)) continue // the fence hides its own indentation
    // The source's own indentation gives way to the padding, unless the cursor is in it.
    const ws = /^[ \t]*/.exec(line.text)![0].length
    if (ws && !sel.some((r) => r.head >= line.from && r.head < line.from + ws)) hide(line.from, line.from + ws)
  }

  for (const n of model.nodes) {
    switch (n.kind) {
      case 'preamble': {
        if (touches(n.from, n.to)) tint(n.from, n.to, 'cm-live-src')
        else widget(n.from, n.to, () => new PreambleWidget(n.docclass, n.packages, n.macros))
        break
      }
      case 'front': {
        if (touches(n.from, n.to)) tint(n.from, n.to, 'cm-live-src')
        else widget(n.from, n.to, () => new FrontWidget(n.parts, render))
        break
      }
      case 'heading': {
        lineClass(n.from, `cm-live-h${n.level}`)
        if (n.openTo < 0 || lineTouched(n.from)) break
        out.push(Decoration.replace({ widget: new HeadingNumberWidget(n.number) }).range(n.from, n.openTo))
        hide(n.closeFrom, n.to)
        break
      }
      case 'fence': {
        const line = doc.lineAt(n.from)
        if (lineTouched(n.from)) break
        if (fenceLines.has(line.number)) {
          lineClass(n.from, 'cm-live-fence')
          hide(line.from, n.from)
        }
        out.push(Decoration.replace({ widget: new FenceWidget(n.env, n.begin) }).range(n.from, n.to))
        break
      }
      case 'item': {
        if (lineTouched(n.from)) break
        out.push(Decoration.replace({ widget: new MarkerWidget(n.label, n.style, n.points, n.correct) }).range(n.from, n.to))
        break
      }
      case 'bibitem': {
        if (lineTouched(n.from)) break
        out.push(Decoration.replace({ widget: new BibitemWidget(n.label, n.key) }).range(n.from, n.to))
        break
      }
      case 'math': {
        if (touches(n.from, n.to)) {
          if (n.display && wholeLines(n.from, n.to)) tint(n.from, n.to, 'cm-live-src')
          break
        }
        widget(n.from, n.to, (block) => new MathWidget(n.tex, n.display, block, render))
        break
      }
      case 'figure': {
        if (touches(n.from, n.to)) {
          tint(n.from, n.to, 'cm-live-src')
          break
        }
        const images = hooks.images()
        const resolved = n.images.map((a): [string, string | null] => [a, resolveImage(a, images, hooks.dir(), imageDirs)])
        widget(n.from, n.to, () => new FigureWidget(resolved, n.caption, n.number, n.labels, render))
        break
      }
      case 'table': {
        if (touches(n.from, n.to)) {
          tint(n.from, n.to, 'cm-live-src')
          break
        }
        widget(n.from, n.to, () => new TableWidget(n.tabular, text(n.from, n.to), n.caption, n.number, n.labels, render))
        break
      }
      case 'verbatim': {
        // The body's lines as code (not the \begin and \end lines, when they're
        // on lines of their own); the line the cursor is on shows as source.
        const a = doc.lineAt(n.bodyFrom)
        const z = doc.lineAt(n.bodyTo)
        const first = a.number + (text(n.bodyFrom, a.to).trim() ? 0 : 1)
        const last = z.number - (text(z.from, n.bodyTo).trim() ? 0 : 1)
        for (let l = first; l <= last; l++) {
          const line = doc.line(l)
          if (!touches(line.from, line.to)) lineClass(line.from, 'cm-live-code')
        }
        break
      }
      case 'code': {
        // \verb|…|: just the contents, as code. An empty one stays as source.
        if (touches(n.from, n.to) || n.bodyFrom === n.bodyTo) break
        hide(n.from, n.bodyFrom)
        hide(n.bodyTo, n.to)
        out.push(Decoration.mark({ class: 'cm-live-code' }).range(n.bodyFrom, n.bodyTo))
        break
      }
      case 'image': {
        if (touches(n.from, n.to)) break
        const rel = resolveImage(n.path, hooks.images(), hooks.dir(), imageDirs)
        widget(n.from, n.to, (block) => new ImageWidget(n.path, rel, block))
        break
      }
      case 'format': {
        // An empty one (Ctrl+B with nothing to wrap) stays as source: a
        // mark can't be empty, and hiding it would leave nothing to see.
        if (n.openTo === n.closeFrom) break
        out.push(Decoration.mark({ class: `cm-live-${n.cmd}` }).range(n.openTo, n.closeFrom))
        if (touches(n.from, n.to)) break
        hide(n.from, n.openTo)
        hide(n.closeFrom, n.to)
        break
      }
      case 'label': {
        if (touches(n.from, n.to)) break
        out.push(Decoration.replace({ widget: new LabelWidget(n.key) }).range(n.from, n.to))
        break
      }
      case 'ref': {
        if (touches(n.from, n.to)) break
        if (isCite(n.cmd)) {
          const bibitem = (k: string) => model.bibitems.get(k) ?? paper?.options.bibitem?.(k)
          out.push(Decoration.replace({ widget: citeWidget(n.cmd, n.keys, hooks.citations(), bibitem) }).range(n.from, n.to))
          break
        }
        const local = model.labels.get(n.keys[0])
        const away = local ? null : paper?.options.label?.(n.keys[0])
        const targetLine = local ? doc.lineAt(local.pos).text.trim().slice(0, 80) : null
        const elsewhere = away?.file ? { file: away.file, line: away.line ?? 1 } : null
        out.push(Decoration.replace({ widget: new RefWidget(n.cmd, n.keys, n.text, local?.pos ?? null, targetLine, elsewhere) }).range(n.from, n.to))
        break
      }
      case 'include': {
        if (!paper || touches(n.from, n.to)) break
        widget(n.from, n.to, () => new IncludeWidget(paper.card(n, false)))
        break
      }
      case 'symbol': {
        if (touches(n.from, n.to)) break
        out.push(Decoration.replace({ widget: new SymbolWidget(n.text, n.faint) }).range(n.from, n.to))
        break
      }
      case 'bibliography': {
        if (touches(n.from, n.to)) break
        // A \printbibliography reads the root's \addbibresources (this file's
        // own when it's no part of a project, or the root adds none).
        const project = n.cmd === 'printbibliography' ? hooks.bibResources() : null
        const names = project?.length ? project : n.files
        const files = bibCardFiles(names, hooks.citations(), paper?.root ? dirOf(paper.root.rel) : hooks.dir())
        widget(n.from, n.to, () => new BibliographyWidget(files, hooks.cited()))
        break
      }
    }
  }
  // In a file of a paper: the files before and after it, a click away.
  if (paper && (paper.prev || paper.root)) out.push(Decoration.widget({ widget: new NeighbourWidget(paper.prev?.rel ?? null, paper.prev?.label ?? null, false, paper.root), block: true, side: -1 }).range(0))
  if (paper && (paper.next || paper.root)) out.push(Decoration.widget({ widget: new NeighbourWidget(paper.next?.rel ?? null, paper.next?.label ?? null, true, paper.root), block: true, side: 1 }).range(doc.length))

  // A commented-out include is a file switched off: a dimmed card.
  if (paper) {
    for (const inc of parseIncludes(doc.toString())) {
      if (!inc.commented || touches(inc.from, inc.to)) continue
      widget(inc.from, inc.to, () => new IncludeWidget(paper.card(inc, true)))
    }
  }
  return Decoration.set(out, true)
}

/**
 * The .bib files a bibliography card names, as vault paths: the file the
 * loaded bibliography found for each name (next to the root, or at the vault
 * root), else the name relative to the root's folder `rootDir`. A name the
 * bibliography couldn't find is missing.
 */
function bibCardFiles(names: string[], cites: Citations | null, rootDir: string): BibCardFile[] {
  const bare = (n: string) => joinRel(withBibExt(n))
  return names.map((name) => {
    const want = bare(name)
    const found = cites?.info.bibs.find((rel) => rel === joinRel(rootDir, want) || rel === want)
    const missing = !!cites?.info.missing.some((m) => bare(m) === want)
    return { name: name.split('/').pop()!, rel: found ?? joinRel(rootDir, want), missing: !found && missing }
  })
}

/**
 * What a citation shows: the labels the last build gave its keys ([3, 12]),
 * or their \bibitems' in a thebibliography until then, with the authors for
 * \citet / \textcite and alone for \citeauthor; the keys themselves when
 * neither has numbered them.
 */
function citeWidget(cmd: string, keys: string[], cites: Citations | null, bibitem: (key: string) => string | null | undefined): CiteWidget {
  const entries = keys.map((k) => cites?.byKey.get(k))
  const labels = citeLabels(keys, cites?.info.labels, bibitem)
  // A key with a \bibitem is in the bibliography, even with no .bib entry.
  const listed = keys.map((k, i) => !!entries[i] || !!bibitem(k))
  // Only flagged once the bibliography has loaded (and has entries at all).
  const missing = !!cites?.info.entries.length && listed.some((l) => !l)
  const tooltip = keys
    .map((k, i) => {
      const at = labels[i] ? `[${labels[i]}] ` : ''
      if (entries[i]) return `${at}${entryText(entries[i]!)}`
      return listed[i] ? `${at}${k}` : `${k}: not in the bibliography`
    })
    .join('\n')
  const bracket = labels.every(Boolean) ? `[${labels.join(', ')}]` : `[${keys.join(', ')}]`
  let text = bracket
  const authors = entries.map((e, i) => e?.author || keys[i]).join(', ')
  if (/^(citet|textcite|Citet|Textcite)$/.test(cmd)) text = `${authors} ${bracket}`
  else if (/^[Cc]iteauthor$/.test(cmd)) text = authors
  else if (/^citeyear/.test(cmd)) text = entries.map((e, i) => e?.year || keys[i]).join(', ')
  else if (cmd === 'nocite') text = `nocite ${keys.join(', ')}`
  const first = entries.find(Boolean)
  return new CiteWidget(text, missing, tooltip, first ? { file: first.file, line: first.line } : null)
}

// Each space gets a faint dot, like an editor's "render whitespace", so the
// source's spacing stays visible in a proportional font. The dots are drawn
// only when the "Show spaces in Live view" setting is on (see theme.ts).
const spaceMatcher = new MatchDecorator({ regexp: / /g, decoration: Decoration.mark({ class: 'cm-live-sp' }) })
const spaces = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = isLive(view.state) ? spaceMatcher.createDeco(view) : Decoration.none
    }
    update(u: ViewUpdate) {
      const live = isLive(u.state)
      if (live !== isLive(u.startState)) this.decorations = live ? spaceMatcher.createDeco(u.view) : Decoration.none
      else if (live) this.decorations = spaceMatcher.updateDeco(u, this.decorations)
    }
  },
  { decorations: (v) => v.decorations },
)
