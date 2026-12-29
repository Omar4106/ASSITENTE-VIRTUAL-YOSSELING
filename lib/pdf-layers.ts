import { PDFDocument, degrees } from 'pdf-lib';
import { paint, type Project } from './visual-project';

export async function annotatedPdf(project: Project) {
  const pdf = await PDFDocument.load(await project.file.arrayBuffer());
  const pages = pdf.getPages();
  for (const n of new Set(project.marks.map(mark => mark.page))) {
    const page = pages[n-1];
    const {x,y,width:w,height:h} = page.getCropBox();
    const angle = (page.getRotation().angle % 360 + 360) % 360;
    const width = angle%180 ? h : w, height = angle%180 ? w : h;
    const factor = Math.min(3,3200/Math.max(w,h));
    const layer = document.createElement('canvas');
    layer.width = Math.round(width*factor);
    layer.height = Math.round(height*factor);
    paint(layer,project.marks.filter(mark => mark.page === n));
    const png = await pdf.embedPng(layer.toDataURL());
    page.drawImage(png,{x:x+(angle===90||angle===180?w:0),y:y+(angle===180||angle===270?h:0),
      width,height,rotate:degrees(angle)});
  }
  const bytes = await pdf.save();
  return new Blob([new Uint8Array(bytes)],{type:'application/pdf'});
}
