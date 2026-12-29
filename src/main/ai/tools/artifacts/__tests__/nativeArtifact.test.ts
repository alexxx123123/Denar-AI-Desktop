import { writeFile } from 'node:fs/promises'
import path from 'node:path'

import { read } from '@e965/xlsx'
import JSZip from 'jszip'
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'

import { wantsNativeArtifact, isStandaloneNativeArtifact } from '@shared/ai/nativeArtifact'

import { generateNativeArtifact, nativeArtifactInput } from '../nativeArtifact'

const fixture = nativeArtifactInput.parse({
  format: 'xlsx',
  filename: 'Employee_Training_Compliance',
  title: 'Employee Training Compliance',
  sheets: [
    {
      name: 'Dashboard',
      rows: [
        ['EMPLOYEE TRAINING COMPLIANCE'],
        ['Assignment-level reporting'],
        [],
        ['As of', { formula: 'TODAY()', numberFormat: 'date' }, null, 'Due soon (days)', 30],
        [],
        ['Training assignments', null, 'Current (not expired)', null, 'Compliance rate'],
        [
          { formula: 'SUM(B11:B16)' },
          null,
          { formula: 'SUM(B11:B12)' },
          null,
          { formula: 'IF(A7=0,"",C7/A7)', numberFormat: 'percent' }
        ],
        [],
        [],
        ['Status breakdown', 'Records', 'Share of assignments'],
        ...['Compliant', 'Due soon', 'Expired', 'No expiry date', 'Invalid expiry date', 'Incomplete record'].map(
          (status, i) => [
            status,
            { formula: "COUNTIF('Training Register'!$G$6:$G$505,A" + (i + 11) + ')' },
            { formula: 'IF($A$7=0,0,B' + (i + 11) + '/$A$7)', numberFormat: 'percent' }
          ]
        ),
        [],
        ['How to read this dashboard'],
        ['Compliance rate includes current and due-soon assignments.'],
        ['Adjust E4 to change the due-soon threshold.'],
        ['Missing or invalid dates remain noncompliant.'],
        ['Use register filters to review up to 500 assignments.']
      ],
      widths: [44, 18, 27, 24, 18],
      headerRow: 10,
      accentRows: [1, 6, 18],
      freezeRows: 0,
      conditionalFormats: [
        { range: 'E7:E7', formula: 'AND(ISNUMBER(E7),E7<0.9)', color: 'red' },
        { range: 'E7:E7', formula: 'AND(ISNUMBER(E7),E7>=0.9)', color: 'green' }
      ]
    },
    {
      name: 'Training Register',
      rows: [
        ['TRAINING REGISTER'],
        ['Enter training assignments; blank rows are included.'],
        ['Dates must be Excel dates.'],
        [],
        ['Employee ID', 'Employee', 'Department', 'Training course', 'Expiry date', 'Days left', 'Compliance status'],
        ['E001', 'Example Employee', 'Operations', 'BLS', { date: '2027-01-20' }]
      ],
      headerRow: 5,
      freezeRows: 5,
      autoFilter: true,
      widths: [16, 25, 20, 28, 18, 14, 24],
      fillFormulas: [
        { column: 6, from: 6, to: 505, formula: 'IF(OR(E{row}="",NOT(ISNUMBER(E{row}))),"",E{row}-TODAY())' },
        {
          column: 7,
          from: 6,
          to: 505,
          formula:
            'IF(COUNTA(A{row}:E{row})=0,"",IF(OR(A{row}="",B{row}="",D{row}=""),"Incomplete record",IF(E{row}="","No expiry date",IF(NOT(ISNUMBER(E{row})),"Invalid expiry date",IF(F{row}<0,"Expired",IF(F{row}<=Dashboard!$E$4,"Due soon","Compliant"))))))'
        }
      ],
      conditionalFormats: [
        { range: 'G6:G505', formula: 'G6="Expired"', color: 'red' },
        { range: 'G6:G505', formula: 'G6="Due soon"', color: 'amber' },
        { range: 'G6:G505', formula: 'G6="Compliant"', color: 'green' }
      ]
    }
  ]
})
async function saveIfRequested(filename: string, bytes: Uint8Array) {
  if (process.env.DENAR_ARTIFACT_TEST_DIR)
    await writeFile(path.join(process.env.DENAR_ARTIFACT_TEST_DIR, filename), bytes)
}
describe('native artifacts', () => {
  it('routes file creation but not unrelated advice, and retains mixed sources', () => {
    expect(wantsNativeArtifact('Create an Excel compliance workbook')).toBe(true)
    expect(isStandaloneNativeArtifact('Create an Excel compliance workbook')).toBe(true)
    expect(isStandaloneNativeArtifact('Research current regulations and generate a PDF')).toBe(false)
    expect(wantsNativeArtifact('Explain how Excel works')).toBe(false)
    expect(wantsNativeArtifact('Create a Word report')).toBe(true)
    expect(wantsNativeArtifact('Write a Python script to create a spreadsheet')).toBe(false)
    expect(isStandaloneNativeArtifact('Create a PDF from my emails')).toBe(false)
  })
  it('creates a 500-row workbook with real formulas, styling and filters', async () => {
    const start = performance.now()
    const { bytes } = await generateNativeArtifact(fixture)
    const wb = read(bytes, { type: 'array', cellFormula: true, sheetStubs: true })
    expect(wb.SheetNames).toEqual(['Dashboard', 'Training Register'])
    expect(wb.Sheets['Training Register'].F505.f).toContain('E505')
    expect(wb.Sheets['Training Register'].G505.f).toContain('A505')
    const zip = await JSZip.loadAsync(bytes)
    const dashboard = await zip.file('xl/worksheets/sheet1.xml')!.async('string')
    expect(dashboard.match(/<f>/g)).toHaveLength(16)
    expect(dashboard).toContain('r="E7" s="4"')
    const body = await zip.file('xl/worksheets/sheet2.xml')!.async('string')
    expect(body.match(/<f>/g)).toHaveLength(1000)
    expect(body).toContain('ySplit="5"')
    expect(body).toContain('ref="A5:G505"')
    expect(body.match(/<conditionalFormatting /g)).toHaveLength(3)
    expect(body).toContain('s="2"')
    await saveIfRequested('benchmark.xlsx', bytes)
    console.info(
      'XLSX generation ms:',
      Math.round(performance.now() - start),
      'bytes:',
      bytes.length,
      'structured input chars:',
      JSON.stringify(fixture).length
    )
  })
  it('rejects external formulas, invalid dates and overlapping fills', async () => {
    const base = { format: 'xlsx', filename: 'test', title: 'test' } as const
    await expect(
      generateNativeArtifact({
        ...base,
        sheets: [{ name: 'Test', rows: [[{ formula: 'WEBSERVICE("https://example.com")' }]] }]
      })
    ).rejects.toThrow('External')
    await expect(
      generateNativeArtifact({ ...base, sheets: [{ name: 'Test', rows: [[null], [{ date: '2027-02-30' }]] }] })
    ).rejects.toThrow('Invalid spreadsheet date')
    await expect(
      generateNativeArtifact({
        ...base,
        sheets: [{ name: 'Test', rows: [['existing']], fillFormulas: [{ column: 1, from: 1, to: 1, formula: '1+1' }] }]
      })
    ).rejects.toThrow('overlaps')
  })
  const common = {
    filename: 'Training_Report',
    title: 'Training Report',
    sections: [
      {
        heading: 'Summary',
        paragraphs: ['Compliance status is reviewed monthly.'],
        bullets: ['Review missing dates'],
        table: [
          ['Status', 'Count'],
          ['Compliant', '12']
        ]
      }
    ]
  }
  it('generates an editable DOCX table and headings', async () => {
    const { bytes } = await generateNativeArtifact({ ...common, format: 'docx' })
    const zip = await JSZip.loadAsync(bytes)
    const body = await zip.file('word/document.xml')!.async('string')
    expect(body).toContain('Compliance status is reviewed monthly.')
    expect(body).toContain('<w:tbl>')
    await saveIfRequested('report.docx', bytes)
  })
  it('generates readable PDF pages', async () => {
    const { bytes } = await generateNativeArtifact({ ...common, format: 'pdf' })
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1)
    await saveIfRequested('report.pdf', bytes)
  })
  it('generates editable PowerPoint slides', async () => {
    const { bytes } = await generateNativeArtifact({
      format: 'pptx',
      filename: 'slides',
      title: 'Training',
      slides: [
        { title: 'Training Overview', bullets: ['Compliance status', 'Monthly review'] },
        { title: 'Next steps', bullets: ['Fill missing dates'] }
      ]
    })
    const zip = await JSZip.loadAsync(bytes)
    expect(await zip.file('ppt/slides/slide1.xml')!.async('string')).toContain('Training Overview')
    expect(await zip.file('ppt/slides/slide2.xml')!.async('string')).toContain('Fill missing dates')
    await saveIfRequested('slides.pptx', bytes)
  })
})
