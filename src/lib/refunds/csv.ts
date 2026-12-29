// Minimal RFC 4180 CSV reader (quoted fields, "" escapes, CRLF/LF, optional BOM). No dependencies.
// Cells are returned as plain strings: nothing in a cell is ever evaluated or treated as an instruction.

export function parseCsv(text: string): Record<string, string>[] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(field)
      field = ''
      if (row.length > 1 || row[0] !== '') rows.push(row)
      row = []
    } else {
      field += ch
    }
  }
  if (inQuotes) throw new Error('CSV ended inside a quoted field')
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  const [header, ...body] = rows
  if (!header) return []
  return body.map((cells, n) => {
    if (cells.length !== header.length) {
      throw new Error(`CSV row ${n + 2} has ${cells.length} cells, expected ${header.length}`)
    }
    return Object.fromEntries(header.map((name, i) => [name, cells[i]]))
  })
}

/** "1640.25" -> 164025. Strict: digits with at most two decimals, otherwise throws. */
export function parseCents(value: string): number {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim())
  if (!m) throw new Error(`Not a USD amount: "${value}"`)
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0')
}
