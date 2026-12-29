import { Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from 'docx'
import JSZip from 'jszip'
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib'
import * as z from 'zod'

import { artifactFormats } from '@shared/ai/nativeArtifact'

const str = z.string().max(12000)
const formula = z.string().min(1).max(1000)
const cell = z.union([
  str,
  z.number(),
  z.boolean(),
  z.null(),
  z.object({ formula, numberFormat: z.enum(['date', 'percent', 'decimal']).optional() }),
  z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })
])
const color = z.enum(['red', 'amber', 'green'])
const sheet = z.object({
  name: z.string().min(1).max(31),
  rows: z.array(z.array(cell).max(100)).max(5000),
  widths: z.array(z.number().min(5).max(80)).max(100).optional(),
  headerRow: z.number().int().min(1).max(5000).optional(),
  accentRows: z.array(z.number().int().min(1).max(5000)).max(20).optional(),
  freezeRows: z.number().int().min(0).max(20).optional(),
  autoFilter: z.boolean().optional(),
  fillFormulas: z
    .array(
      z.object({
        column: z.number().int().min(1).max(100),
        from: z.number().int().min(1).max(5000),
        to: z.number().int().min(1).max(5000),
        formula: formula.describe('Use {row} for the row number, e.g. IF(A{row}="","",TODAY()-A{row}).')
      })
    )
    .max(100)
    .optional(),
  conditionalFormats: z
    .array(z.object({ range: z.string().regex(/^[A-Z]{1,2}\d{1,4}:[A-Z]{1,2}\d{1,4}$/), formula, color }))
    .max(30)
    .optional()
})
const section = z.object({
  heading: str.optional(),
  paragraphs: z.array(str).max(100).optional(),
  bullets: z.array(str).max(100).optional(),
  table: z.array(z.array(str).min(1).max(12)).min(1).max(100).optional()
})
export const nativeArtifactInput = z.object({
  format: z.enum(artifactFormats),
  filename: z.string().min(1).max(100).describe('Filename without path or extension'),
  title: z.string().min(1).max(200),
  sheets: z.array(sheet).min(1).max(12).optional(),
  sections: z.array(section).min(1).max(100).optional(),
  slides: z
    .array(z.object({ title: z.string().min(1).max(100), bullets: z.array(z.string().min(1).max(140)).max(6) }))
    .min(1)
    .max(40)
    .optional()
})
export type NativeArtifactInput = z.infer<typeof nativeArtifactInput>

const xml = (value: string) =>
  value
    // XML 1.0 forbids these control characters.
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!)
const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const relNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const pkgNS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const ctNS = 'http://schemas.openxmlformats.org/package/2006/content-types'
const rels = (entries: [string, string, string][]) =>
  declaration +
  '<Relationships xmlns="' +
  pkgNS +
  '">' +
  entries
    .map(
      ([id, type, target]) =>
        '<Relationship Id="' + id + '" Type="' + relNS + '/' + type + '" Target="' + target + '"/>'
    )
    .join('') +
  '</Relationships>'
const types = (entries: [string, string][]) =>
  declaration +
  '<Types xmlns="' +
  ctNS +
  '"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
  entries
    .map(
      ([path, type]) =>
        '<Override PartName="/' +
        path +
        '" ContentType="application/vnd.openxmlformats-officedocument.' +
        type +
        '+xml"/>'
    )
    .join('') +
  '</Types>'
const zipBytes = (zip: JSZip) => zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
const col = (n: number): string =>
  n <= 26 ? String.fromCharCode(64 + n) : col(Math.floor((n - 1) / 26)) + col(((n - 1) % 26) + 1)
function safeFormula(value: string): string {
  const f = value.replace(/^=/, '')
  if (
    /[[\]|]|https?:|\\|\b(?:WEBSERVICE|HYPERLINK|RTD|DDE|CALL|REGISTER|EXEC|IMPORTXML|IMPORTDATA|IMAGE)\s*\(/i.test(f)
  )
    throw new Error('External or executable spreadsheet formulas are not supported.')
  return xml(f)
}
async function workbook(input: NativeArtifactInput) {
  if (!input.sheets) throw new Error('Provide sheets for XLSX.')
  const zip = new JSZip()
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const names = new Set<string>()
  let cellCount = 0
  const entries: [string, string][] = [
    ['xl/workbook.xml', 'spreadsheetml.sheet.main'],
    ['xl/styles.xml', 'spreadsheetml.styles']
  ]
  const sheetRels: [string, string, string][] = [['rIdStyles', 'styles', 'styles.xml']]
  for (const [i, s] of input.sheets.entries()) {
    if (/[\\/?*[\]:]/.test(s.name) || /^'|'$/.test(s.name) || names.has(s.name.toLowerCase()))
      throw new Error('Worksheet names must be unique and valid.')
    names.add(s.name.toLowerCase())
    const rows = s.rows.map((row) => [...row])
    let sheetCellCount = rows.reduce((n, r) => n + r.length, 0)
    for (const fill of s.fillFormulas ?? []) {
      if (fill.from > fill.to) throw new Error('Formula range is reversed.')
      for (let r = fill.from; r <= fill.to; r++) {
        while (rows.length < r) rows.push([])
        const row = rows[r - 1]
        sheetCellCount += Math.max(0, fill.column - row.length)
        if (cellCount + sheetCellCount > 100000) throw new Error('Workbook exceeds 100,000 cells.')
        while (row.length < fill.column) row.push(null)
        if (row[fill.column - 1] !== null) throw new Error('Formula fill overlaps an existing cell.')
        row[fill.column - 1] = { formula: fill.formula.replaceAll('{row}', String(r)) }
      }
    }
    cellCount += sheetCellCount
    if (cellCount > 100000) throw new Error('Workbook exceeds 100,000 cells.')
    const maxCol = Math.max(1, ...rows.map((r) => r.length))
    const header = s.headerRow ?? 1
    const data = rows
      .map(
        (row, r) =>
          '<row r="' +
          (r + 1) +
          '">' +
          row
            .map((v, c) => {
              if (v === null) return ''
              const addr = col(c + 1) + (r + 1)
              const format = typeof v === 'object' && 'formula' in v ? v.numberFormat : undefined
              const style =
                (typeof v === 'object' && 'date' in v) || format === 'date'
                  ? 2
                  : format === 'percent'
                    ? 4
                    : format === 'decimal'
                      ? 5
                      : r + 1 === header || s.accentRows?.includes(r + 1)
                        ? 1
                        : r % 2 === 0
                          ? 3
                          : 0
              const start = '<c r="' + addr + '" s="' + style + '"'
              if (typeof v === 'object' && 'formula' in v)
                return start + '><f>' + safeFormula(v.formula) + '</f><v></v></c>'
              if (typeof v === 'object' && 'date' in v) {
                const date = new Date(v.date + 'T00:00:00Z')
                if (
                  !Number.isFinite(date.getTime()) ||
                  date.toISOString().slice(0, 10) !== v.date ||
                  date.getUTCFullYear() < 1900
                )
                  throw new Error('Invalid spreadsheet date.')
                const serial =
                  (date.getTime() - Date.UTC(1899, 11, 31)) / 86400000 +
                  (date.getTime() >= Date.UTC(1900, 2, 1) ? 1 : 0)
                return start + '><v>' + serial + '</v></c>'
              }
              if (typeof v === 'number') return start + '><v>' + v + '</v></c>'
              if (typeof v === 'boolean') return start + ' t="b"><v>' + (v ? 1 : 0) + '</v></c>'
              return start + ' t="inlineStr"><is><t xml:space="preserve">' + xml(v) + '</t></is></c>'
            })
            .join('') +
          '</row>'
      )
      .join('')
    const freeze = s.freezeRows ?? 1
    const view =
      '<sheetViews><sheetView workbookViewId="0">' +
      (freeze
        ? '<pane ySplit="' + freeze + '" topLeftCell="A' + (freeze + 1) + '" activePane="bottomLeft" state="frozen"/>'
        : '') +
      '</sheetView></sheetViews>'
    const widths =
      '<cols>' +
      Array.from(
        { length: maxCol },
        (_, c) =>
          '<col min="' + (c + 1) + '" max="' + (c + 1) + '" width="' + (s.widths?.[c] ?? 20) + '" customWidth="1"/>'
      ).join('') +
      '</cols>'
    const filter =
      s.autoFilter && rows.length >= header
        ? '<autoFilter ref="A' + header + ':' + col(maxCol) + rows.length + '"/>'
        : ''
    const cf = (s.conditionalFormats ?? [])
      .map(
        (f, j) =>
          '<conditionalFormatting sqref="' +
          f.range +
          '"><cfRule type="expression" dxfId="' +
          ['red', 'amber', 'green'].indexOf(f.color) +
          '" priority="' +
          (j + 1) +
          '"><formula>' +
          safeFormula(f.formula) +
          '</formula></cfRule></conditionalFormatting>'
      )
      .join('')
    const path = 'xl/worksheets/sheet' + (i + 1) + '.xml'
    zip.file(
      path,
      declaration +
        '<worksheet xmlns="' +
        ns +
        '"><dimension ref="A1:' +
        col(maxCol) +
        Math.max(1, rows.length) +
        '"/>' +
        view +
        widths +
        '<sheetData>' +
        data +
        '</sheetData>' +
        filter +
        cf +
        '</worksheet>'
    )
    entries.push([path, 'spreadsheetml.worksheet'])
    sheetRels.push(['rId' + (i + 1), 'worksheet', 'worksheets/sheet' + (i + 1) + '.xml'])
  }
  const dxfs = ['FCE8E6', 'FFF4CE', 'D9EAD3']
    .map(
      (c) =>
        '<dxf><fill><patternFill patternType="solid"><fgColor rgb="FF' +
        c +
        '"/><bgColor indexed="64"/></patternFill></fill></dxf>'
    )
    .join('')
  zip.file(
    'xl/styles.xml',
    declaration +
      '<styleSheet xmlns="' +
      ns +
      '"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF17365D"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEAF1F8"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="3">' +
      dxfs +
      '</dxfs></styleSheet>'
  )
  zip.file(
    'xl/workbook.xml',
    declaration +
      '<workbook xmlns="' +
      ns +
      '" xmlns:r="' +
      relNS +
      '"><sheets>' +
      input.sheets
        .map((s, i) => '<sheet name="' + xml(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>')
        .join('') +
      '</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>'
  )
  zip.file('xl/_rels/workbook.xml.rels', rels(sheetRels))
  zip.file('_rels/.rels', rels([['rId1', 'officeDocument', 'xl/workbook.xml']]))
  zip.file('[Content_Types].xml', types(entries))
  return zipBytes(zip)
}

async function word(input: NativeArtifactInput) {
  if (!input.sections) throw new Error('Provide sections for DOCX.')
  const children: (Paragraph | Table)[] = [new Paragraph({ text: input.title, heading: HeadingLevel.TITLE })]
  for (const s of input.sections) {
    if (s.heading) children.push(new Paragraph({ text: s.heading, heading: HeadingLevel.HEADING_1 }))
    for (const text of s.paragraphs ?? []) children.push(new Paragraph({ text, spacing: { after: 120 } }))
    for (const text of s.bullets ?? []) children.push(new Paragraph({ text, bullet: { level: 0 } }))
    if (s.table)
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: s.table.map(
            (row, i) =>
              new TableRow({
                tableHeader: i === 0,
                children: row.map(
                  (text) =>
                    new TableCell({
                      shading: i === 0 ? { fill: '17365D' } : undefined,
                      children: [
                        new Paragraph({
                          children: [new TextRun({ text, bold: i === 0, color: i === 0 ? 'FFFFFF' : '202020' })]
                        })
                      ]
                    })
                )
              })
          )
        })
      )
  }
  return new Uint8Array(await Packer.toBuffer(new Document({ sections: [{ children }] })))
}

async function pdf(input: NativeArtifactInput) {
  if (!input.sections) throw new Error('Provide sections for PDF.')
  const doc = await PDFDocument.create()
  const normal = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  let page = doc.addPage([595, 842]),
    y = 785
  function write(text: string, size = 11, heading = false) {
    const font = heading ? bold : normal
    // Standard PDF fonts do not cover every script. Fail rather than silently dropping characters.
    for (const para of text.split('\n')) {
      let line = ''
      const flush = () => {
        if (y < 60) {
          page = doc.addPage([595, 842])
          y = 785
        }
        page.drawText(line, { x: 50, y, size, font, color: heading ? rgb(0.09, 0.21, 0.36) : rgb(0.15, 0.16, 0.18) })
        y -= size * 1.5
        line = ''
      }
      for (const token of para.split(/\s+/)) {
        if (font.widthOfTextAtSize(token, size) > 495) {
          if (line) flush()
          for (const ch of token) {
            if (font.widthOfTextAtSize(line + ch, size) > 495) flush()
            line += ch
          }
        } else {
          const next = line ? line + ' ' + token : token
          if (font.widthOfTextAtSize(next, size) > 495) flush()
          line = line ? line + ' ' + token : token
        }
      }
      flush()
    }
    y -= 6
  }
  write(input.title, 23, true)
  for (const s of input.sections) {
    if (s.heading) write(s.heading, 16, true)
    for (const p of s.paragraphs ?? []) write(p)
    for (const b of s.bullets ?? []) write('• ' + b)
    if (s.table) for (const r of s.table) write(r.join(' | '))
  }
  if (doc.getPageCount() > 100) throw new Error('PDF exceeds 100 pages.')
  return doc.save()
}

const pNS = 'http://schemas.openxmlformats.org/presentationml/2006/main'
const aNS = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const pAttrs = ' xmlns:p="' + pNS + '" xmlns:a="' + aNS + '" xmlns:r="' + relNS + '"'
const tree =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
const clrMap =
  '<p:clrMap accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" bg1="lt1" bg2="lt2" folHlink="folHlink" hlink="hlink" tx1="dk1" tx2="dk2"/>'
function shape(id: number, text: string, y: number, h: number, size: number, color: string) {
  return (
    '<p:sp><p:nvSpPr><p:cNvPr id="' +
    id +
    '" name="Text ' +
    id +
    '"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="600000" y="' +
    y +
    '"/><a:ext cx="10992000" cy="' +
    h +
    '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr wrap="square"/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="' +
    size +
    '" b="' +
    (id === 2 ? '1' : '0') +
    '"><a:solidFill><a:srgbClr val="' +
    color +
    '"/></a:solidFill><a:latin typeface="Arial"/></a:rPr><a:t>' +
    xml(text) +
    '</a:t></a:r></a:p></p:txBody></p:sp>'
  )
}
async function presentation(input: NativeArtifactInput) {
  if (!input.slides) throw new Error('Provide slides for PPTX.')
  const zip = new JSZip()
  const main = 'ppt/presentation.xml',
    master = 'ppt/slideMasters/slideMaster1.xml',
    layout = 'ppt/slideLayouts/slideLayout1.xml'
  const entries: [string, string][] = [
    [main, 'presentationml.presentation.main'],
    [master, 'presentationml.slideMaster'],
    [layout, 'presentationml.slideLayout']
  ]
  // A complete theme relationship keeps desktop Office and third-party readers compatible.
  const themePath = 'ppt/theme/theme1.xml'
  entries.push([themePath, 'theme'])
  const colors = [
    'dk1',
    'lt1',
    'dk2',
    'lt2',
    'accent1',
    'accent2',
    'accent3',
    'accent4',
    'accent5',
    'accent6',
    'hlink',
    'folHlink'
  ]
    .map(
      (name, i) =>
        '<a:' +
        name +
        '><a:srgbClr val="' +
        [
          '202020',
          'FFFFFF',
          '17365D',
          'F4F7FB',
          '3276B1',
          '2E8B57',
          'D68B27',
          '8E5EA2',
          '5C728A',
          'C14A4A',
          '0563C1',
          '954F72'
        ][i] +
        '"/></a:' +
        name +
        '>'
    )
    .join('')
  const solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
  const line =
    '<a:ln w="9525" cap="flat" cmpd="sng" algn="ctr">' +
    solid +
    '<a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>'
  const font = '<a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/>'
  zip.file(
    themePath,
    declaration +
      '<a:theme xmlns:a="' +
      aNS +
      '" name="Denar"><a:themeElements><a:clrScheme name="Denar">' +
      colors +
      '</a:clrScheme><a:fontScheme name="Arial"><a:majorFont>' +
      font +
      '</a:majorFont><a:minorFont>' +
      font +
      '</a:minorFont></a:fontScheme><a:fmtScheme name="Denar"><a:fillStyleLst>' +
      solid.repeat(3) +
      '</a:fillStyleLst><a:lnStyleLst>' +
      line.repeat(3) +
      '</a:lnStyleLst><a:effectStyleLst>' +
      '<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3) +
      '</a:effectStyleLst><a:bgFillStyleLst>' +
      solid.repeat(3) +
      '</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>'
  )
  const rr: [string, string, string][] = [['rIdMaster', 'slideMaster', 'slideMasters/slideMaster1.xml']]
  for (const [i, s] of input.slides.entries()) {
    const path = 'ppt/slides/slide' + (i + 1) + '.xml'
    zip.file(
      path,
      declaration +
        '<p:sld' +
        pAttrs +
        '><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="F4F7FB"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>' +
        tree +
        shape(2, s.title, 350000, 1300000, 3000, '17365D') +
        s.bullets.map((b, j) => shape(j + 3, '• ' + b, 1700000 + j * 800000, 770000, 2000, '24364A')).join('') +
        '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>'
    )
    zip.file(
      'ppt/slides/_rels/slide' + (i + 1) + '.xml.rels',
      rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml']])
    )
    entries.push([path, 'presentationml.slide'])
    rr.push(['rId' + (i + 1), 'slide', 'slides/slide' + (i + 1) + '.xml'])
  }
  zip.file(
    master,
    declaration +
      '<p:sldMaster' +
      pAttrs +
      '><p:cSld><p:spTree>' +
      tree +
      '</p:spTree></p:cSld>' +
      clrMap +
      '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>'
  )
  zip.file(
    'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    rels([
      ['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'],
      ['rId2', 'theme', '../theme/theme1.xml']
    ])
  )
  zip.file(
    layout,
    declaration +
      '<p:sldLayout' +
      pAttrs +
      ' type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>' +
      tree +
      '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>'
  )
  zip.file(
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
    rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']])
  )
  zip.file(
    main,
    declaration +
      '<p:presentation' +
      pAttrs +
      '><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdMaster"/></p:sldMasterIdLst><p:sldIdLst>' +
      input.slides.map((_, i) => '<p:sldId id="' + (256 + i) + '" r:id="rId' + (i + 1) + '"/>').join('') +
      '</p:sldIdLst><p:sldSz cx="12192000" cy="6858000" type="screen16x9"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>'
  )
  zip.file('ppt/_rels/presentation.xml.rels', rels(rr))
  zip.file('_rels/.rels', rels([['rId1', 'officeDocument', main]]))
  zip.file('[Content_Types].xml', types(entries))
  return zipBytes(zip)
}

export async function generateNativeArtifact(input: NativeArtifactInput) {
  if (JSON.stringify(input).length > 1_000_000) throw new Error('Artifact input exceeds 1 MB.')
  const basename = input.filename
    .replace(/\.(xlsx|docx|pdf|pptx)$/i, '')
    .replace(/[^\p{L}\p{N} _-]/gu, '_')
    .trim()
    .slice(0, 80)
  if (!basename || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(basename)) throw new Error('Choose a valid filename.')
  const bytes = await { xlsx: workbook, docx: word, pdf, pptx: presentation }[input.format](input)
  if (bytes.length > 20_000_000) throw new Error('Artifact exceeds 20 MB.')
  return { basename, bytes }
}
