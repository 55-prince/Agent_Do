import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

// Extract readable text and original page numbers without trusting PDF instructions.
export async function extractPdf(buffer, reservePages = async () => true) {
  const task = getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    enableXfa: false,
    useSystemFonts: true,
  });
  const sections = [];
  const skippedPages = [];
  try {
    const pdf = await task.promise;
    if (!await reservePages(pdf.numPages)) {
      throw new Error('Daily PDF page limit reached. Try again tomorrow.');
    }
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      try {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();
        const text = content.items.map((item) => item.str ?? '').join(' ')
          .replace(/\s+/g, ' ').trim();
        if (text.length < 20) {
          skippedPages.push(pageNumber);
        } else {
          sections.push({ page: pageNumber, heading: null, text });
        }
      } catch {
        skippedPages.push(pageNumber);
      }
    }
    return { sections, totalPages: pdf.numPages, skippedPages };
  } finally {
    await task.destroy();
  }
}

// Divide Markdown at headings so retrieved passages retain a useful section label.
export function extractMarkdown(buffer) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  const sections = [];
  let heading = 'Document';
  let lines = [];
  for (const line of text.split(/\r?\n/)) {
    if (/^#{1,6}\s+/.test(line)) {
      if (lines.join('').trim()) sections.push({ page: null, heading, text: lines.join('\n') });
      heading = line.replace(/^#{1,6}\s+/, '').trim();
      lines = [];
    } else {
      lines.push(line);
    }
  }
  if (lines.join('').trim()) sections.push({ page: null, heading, text: lines.join('\n') });
  return { sections, totalPages: 0, skippedPages: [] };
}

// Create overlapping chunks without crossing PDF pages or Markdown sections.
export function chunkSections(sections, size = 900, overlap = 150) {
  const chunks = [];
  for (const section of sections) {
    const text = section.text.replace(/\s+/g, ' ').trim();
    for (let start = 0; start < text.length;) {
      const end = Math.min(start + size, text.length);
      chunks.push({
        ordinal: chunks.length,
        page: section.page,
        heading: section.heading,
        extraction: section.page ? 'text' : 'markdown',
        content: text.slice(start, end),
      });
      if (end === text.length) break;
      start = end - overlap;
    }
  }
  return chunks;
}
