import { jsPDF } from 'jspdf';
import fontUrl from './assets/NotoSans-Regular.ttf?url';

export type BibRow = { bib: number; name: string; category: string; birthYear?: number | null; club?: string | null };

export async function makeBibPdf(app: string, name: string, round: string, rows: BibRow[]) {
    const res = await fetch(fontUrl);
    if (!res.ok) throw new Error('The PDF font could not load. Try again while online.');
    const bytes = new Uint8Array(await res.arrayBuffer());
    let raw = '';
    for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const doc = new jsPDF({ format: 'a4', unit: 'mm', compress: true, putOnlyUsedFonts: true });
    doc.addFileToVFS('NotoSans-Regular.ttf', btoa(raw));
    doc.addFont('NotoSans-Regular.ttf', 'Noto', 'normal');
    doc.setFont('Noto');
    doc.setProperties({ title: `${name} | Bib list`, subject: `${round} | Admin copy` });
    const left = 14, width = 182;
    const columns = [13, 65, 24, 23, 57];
    const heads = ['Bib', 'Athlete', 'Class', 'Birth year', 'Club'];
    const xs = columns.map((_, i) => left + 2 + columns.slice(0, i).reduce((x, y) => x + y, 0));
    const ink = () => doc.setTextColor('#251f21');
    const muted = () => doc.setTextColor('#585254');
    const clean = (text: string) => text.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
    const lines = (text: string, max: number): string[] => doc.splitTextToSize(clean(text), max);
    const count = `${rows.length} ${rows.length === 1 ? 'athlete' : 'athletes'} with bibs`;
    function pageHeader() {
        doc.setTextColor('#346a5e'); doc.setFontSize(10);
        doc.text(`${app}  /  BIB LIST`, left, 18);
        ink(); doc.setFontSize(22);
        const title = lines(name, width).slice(0, 4);
        doc.text(title, left, 30);
        const metaY = 30 + (title.length - 1) * 9 + 9;
        muted(); doc.setFontSize(10); doc.text(`${round}  ·  ${count}`, left, metaY);
        const headerY = metaY + 6;
        doc.setFillColor('#e7f0ed'); doc.rect(left, headerY, width, 9, 'F');
        ink(); doc.setFontSize(9);
        heads.forEach((h, i) => doc.text(h, xs[i], headerY + 5.8));
        return headerY + 9;
    }
    let y = pageHeader();
    for (const [idx, row] of rows.entries()) {
        doc.setFontSize(10);
        let cells = [row.bib, row.name, row.category, row.birthYear, row.club].map((v, i) => lines(String(v ?? '—'), columns[i] - 4));
        while (cells.some((v) => v.length)) {
            const n = Math.max(...cells.map((v) => v.length));
            const room = Math.floor((278 - y - 3) / 4.1);
            if (room < 1 || (n > room && room <= 5)) { doc.addPage(); y = pageHeader(); doc.setFontSize(10); continue; }
            const shown = Math.min(n, room);
            const h = 3 + shown * 4.1;
            if (idx % 2 === 0) { doc.setFillColor('#f7f7f6'); doc.rect(left, y, width, h, 'F'); }
            ink();
            cells.forEach((v, i) => v.slice(0, shown).forEach((line, j) => doc.text(line, xs[i], y + 4.6 + j * 4.1)));
            cells = cells.map((v) => v.slice(shown));
            y += h;
        }
    }
    const pages = doc.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
        doc.setPage(i); doc.setDrawColor('#eae9ea'); doc.line(left, 281, left + width, 281);
        doc.setFontSize(8); muted();
        doc.text('Admin copy · Contains athlete details', left, 286);
        doc.text(`${i} / ${pages}`, left + width, 286, { align: 'right' });
    }
    return doc.output('blob');
}
