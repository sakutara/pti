import { describe, expect, it } from 'vitest'
import { classifyDocument } from '../../src/domain/doc-classify'
import docs from '../fixtures/ocr-docs.json'

describe('classifyDocument', () => {
  it('document-ocr.classify.titles: classifies the real OCR pages by their titles and keywords', () => {
    expect(classifyDocument(docs.prescription).category).toBe('prescription')
    expect(classifyDocument(docs.discharge).category).toBe('discharge')
    expect(classifyDocument(docs.dental).category).toBe('dental-record')
    expect(classifyDocument(docs.labresult).category).toBe('lab-result')
    expect(classifyDocument(docs.einvoice).category).toBe('invoice')
    expect(classifyDocument(docs.receipt).category).toBe('invoice')
  })

  it('document-ocr.classify.unknown: leaves a page with no known phrases as other', () => {
    expect(classifyDocument(['Cảm ơn quý khách']).category).toBe('other')
  })
})
