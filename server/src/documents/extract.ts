import { execFile } from 'node:child_process';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Config } from '../config.js';
import { HttpError } from '../errors.js';

export type Chunk = { content: string; page: number | null; heading: string | null; extraction: 'text' | 'ocr' | 'markdown'; lowConfidence: boolean };
const execute = promisify(execFile);

async function loadPdf(bytes: Buffer) {
  const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdf.getDocument({ data:new Uint8Array(bytes),disableFontFace:true,useSystemFonts:false,isEvalSupported:false,stopAtErrors:true,maxImageSize:4000000 });
  const timeout=setTimeout(() => { void task.destroy().catch(() => undefined); },12000);
  try { return await task.promise; }
  finally { clearTimeout(timeout); }
}

export async function pdfPages(bytes: Buffer) {
  try { const pdf=await loadPdf(bytes); try { return pdf.numPages; } finally { await pdf.destroy(); } }
  catch { throw new HttpError(422,'The PDF could not be opened. Check that it is valid and unlocked.','invalid_pdf'); }
}

function cut(text: string, page: number | null, heading: string | null, extraction: Chunk['extraction'], lowConfidence = false): Chunk[] {
  const clean=text.replace(/\u0000/g,'').trim();
  const chunks: Chunk[]=[];
  for (let start=0;start<clean.length;) {
    const cap=Math.min(clean.length,start+2100);
    const boundary=cap === clean.length ? cap : clean.lastIndexOf(' ',cap);
    const end=boundary>start+1300 ? boundary : cap;
    chunks.push({content:clean.slice(start,end).trim(),page,heading,extraction,lowConfidence});
    if (end===clean.length) break;
    start=end-160;
  }
  return chunks.filter(chunk => chunk.content.length);
}

export function markdownChunks(text: string) {
  return text.split(/\n(?=#{1,6}\s)/).flatMap(section => {
    const heading=section.match(/^#{1,6}\s+(.+)/)?.[1]?.trim() ?? null;
    return cut(section,null,heading,'markdown');
  });
}

async function ocrPage(input: string, raster: string, page: number, config: Config) {
  const base=raster.slice(0,-4);
  try {
    await execute('pdftoppm',['-f',String(page),'-l',String(page),'-scale-to','1600','-singlefile','-png',input,base],
      {timeout:config.docs.ocrTimeout,windowsHide:true,maxBuffer:65536});
    const {stdout}=await execute('tesseract',[raster,'stdout','-l',config.docs.language,'tsv'],
      {timeout:config.docs.ocrTimeout,windowsHide:true,maxBuffer:250000,env:{...process.env,OMP_THREAD_LIMIT:'1'}});
    const words=stdout.split('\n').slice(1).map(line=>line.split('\t')).filter(row=>row.length>=12&&row[11].trim()&&Number(row[10])>=0);
    const confidence=words.reduce((total,row)=>total+Number(row[10]),0)/Math.max(1,words.length);
    const text=words.map(row=>row[11]).join(' ').trim();
    return text.length>=12 && confidence>=40 ? {text,lowConfidence:confidence<75} : null;
  } catch { return null; }
  finally { await unlink(raster).catch(() => undefined); }
}

export async function extractPdf(bytes: Buffer, config: Config) {
  const pdf=await loadPdf(bytes);
  const chunks: Chunk[]=[];
  const skipped: number[]=[];
  let ocr=0, processed=0, directory: string | undefined;
  const total=pdf.numPages;
  try {
    for (let index=1;index<=total;index++) {
      let text='';
      try {
        const page=await pdf.getPage(index);
        const content=await page.getTextContent();
        text=content.items.flatMap(item => 'str' in item ? [item.str+(item.hasEOL?'\n':' ')] : []).join('').trim();
        page.cleanup();
      } catch { /* The OCR fallback can still render a page with unusable text. */ }
      if (text.replace(/\W/g,'').length>=24) { chunks.push(...cut(text,index,null,'text')); processed++; continue; }
      let recognized: Awaited<ReturnType<typeof ocrPage>>=null;
      if (config.docs.ocr) {
        if (!directory) { directory=await mkdtemp(join(tmpdir(),'agentdo-ocr-')); await writeFile(join(directory,'input.pdf'),bytes,{mode:0o600}); }
        recognized=await ocrPage(join(directory,'input.pdf'),join(directory,'page.png'),index,config);
      }
      if (recognized) { chunks.push(...cut(recognized.text,index,null,'ocr',recognized.lowConfidence)); ocr++; processed++; }
      else if (text.length>=3) { chunks.push(...cut(text,index,null,'text',true)); processed++; }
      else skipped.push(index);
    }
    return {chunks,total,processed,ocr,skipped};
  } finally {
    await pdf.destroy();
    if (directory) { await unlink(join(directory,'input.pdf')).catch(() => undefined); await rmdir(directory).catch(() => undefined); }
  }
}
