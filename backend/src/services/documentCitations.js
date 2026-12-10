// Replace only retrieved document markers with matching numbered citations.
export function numberDocumentCitations(answer, retrieved) {
  const available = [...new Map(retrieved.map((citation) =>
    [citation.marker, citation])).values()];
  const used = [];
  const content = answer.replace(/\[doc:([0-9a-f-]{36})\]/gi, (marker) => {
    const source = available.find((citation) => citation.marker === marker);
    if (!source) return '';
    let index = used.findIndex((citation) => citation.marker === marker);
    if (index === -1) {
      used.push(source);
      index = used.length - 1;
    }
    return `[${index + 1}]`;
  });
  return {
    content,
    citations: used.map((citation, index) => ({
      number: index + 1, documentId: citation.documentId,
      filename: citation.filename, page: citation.page, section: citation.section,
    })),
    sources: [...new Set(available.map((citation) => citation.documentId))]
      .map((documentId) => ({ type: 'document', documentId })),
    chunkIds: available.map((citation) => citation.marker.slice(5, -1)),
  };
}
