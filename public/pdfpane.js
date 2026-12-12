// 教師校對用的原始 PDF 檢視器：翻頁、縮放、框選擷取
import { h, toast } from './common.js';

let lib;
const loadLib = async () => {
  if (!lib) { lib = await import('/vendor/pdfjs/build/pdf.min.mjs'); lib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/build/pdf.worker.min.mjs'; }
  return lib;
};

export class PdfPane {
  constructor({ onCrop }) {
    this.onCrop = onCrop; this.docs = new Map(); this.zoom = 1; this.seq = 0; this.page = 1;
    this.canvas = h('canvas'); this.box = h('div.cropbox', { hidden: true });
    this.stage = h('div.stage', this.canvas, this.box);
    this.sel = h('select', { 'aria-label': '選擇 PDF', onchange: () => this.show(Number(this.sel.value), 1) });
    this.num = h('input.pageno', { type: 'number', min: '1', value: '1', 'aria-label': '頁碼', onchange: () => this.go(Number(this.num.value)) });
    this.total = h('span.meta');
    this.cropBtn = h('button.btn.small', { type: 'button', 'aria-pressed': 'false', onclick: () => this.setCrop(!this.crop) }, '框選擷取圖片');
    this.msg = h('p.empty');
    this.view = h('div.stagewrap', this.msg, this.stage);
    this.el = h('section.pdfpane', { 'aria-label': '原始 PDF' }, h('div.pdfbar', this.sel, h('button.btn.small', { type: 'button', onclick: () => this.go(this.page - 1) }, '上頁'), this.num, this.total, h('button.btn.small', { type: 'button', onclick: () => this.go(this.page + 1) }, '下頁'),
      h('button.btn.small', { type: 'button', 'aria-label': '縮小', onclick: () => this.setZoom(this.zoom / 1.25) }, '－'), h('button.btn.small', { type: 'button', 'aria-label': '放大', onclick: () => this.setZoom(this.zoom * 1.25) }, '＋'), this.cropBtn), this.view);
    this.bindCrop();
  }

  setPdfs(list) { this.list = list.filter((p) => p.status !== 'processing'); this.sel.replaceChildren(...this.list.map((p) => h('option', { value: String(p.id) }, p.filename))); }

  async show(id, page) {
    if (!this.list?.length) { this.msg.textContent = '沒有上傳的 PDF 可對照。'; this.stage.hidden = true; return; }
    this.id = this.list.some((p) => p.id === id) ? id : (this.id || this.list[0].id);
    this.sel.value = String(this.id); this.page = page || this.page;
    await this.render();
  }

  go(n) { if (n >= 1 && (!this.count || n <= this.count)) { this.page = n; this.render(); } else this.num.value = String(this.page); }

  setZoom(z) { this.zoom = Math.min(4, Math.max(0.5, z)); this.render(); }

  async render() {
    const seq = ++this.seq; const { id } = this;
    try {
      const L = await loadLib();
      if (!this.docs.has(id)) {
        this.msg.textContent = '載入 PDF 中…'; this.stage.hidden = true;
        this.docs.set(id, L.getDocument({ url: `/api/pdfs/${id}/file`, cMapUrl: '/vendor/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/vendor/pdfjs/standard_fonts/', isEvalSupported: false }).promise);
      }
      const doc = await this.docs.get(id);
      if (seq !== this.seq) return;
      this.count = doc.numPages; this.page = Math.min(this.page, doc.numPages); this.num.value = String(this.page); this.total.textContent = `／${doc.numPages}`;
      const page = await doc.getPage(this.page);
      this.msg.textContent = ''; this.stage.hidden = false;
      const base = page.getViewport({ scale: 1 }); const css = Math.max(280, this.view.clientWidth - 24) * this.zoom;
      const dpr = Math.max(2, window.devicePixelRatio || 1); const vp = page.getViewport({ scale: (css / base.width) * dpr });
      const c = h('canvas'); c.width = vp.width; c.height = vp.height; c.style.width = `${css}px`;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      if (seq !== this.seq) return;
      this.canvas.replaceWith(c); this.canvas = c;
    } catch (e) { if (seq === this.seq) { this.docs.delete(id); this.msg.textContent = `PDF 無法顯示：${e.message}`; this.stage.hidden = true; } }
  }

  setCrop(on) { this.crop = on; this.stage.classList.toggle('cropping', on); this.cropBtn.setAttribute('aria-pressed', String(on)); this.cropBtn.textContent = on ? '取消框選' : '框選擷取圖片'; this.box.hidden = true; if (on) toast('在 PDF 上拖曳框出圖片、表格或公式'); }

  bindCrop() {
    let a = null;
    const pos = (e) => { const r = this.canvas.getBoundingClientRect(); return { x: Math.min(r.width, Math.max(0, e.clientX - r.left)), y: Math.min(r.height, Math.max(0, e.clientY - r.top)) }; };
    const rect = (b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
    this.stage.addEventListener('pointerdown', (e) => { if (!this.crop) return; e.preventDefault(); a = pos(e); this.stage.setPointerCapture(e.pointerId); });
    this.stage.addEventListener('pointermove', (e) => { if (!a) return; const r = rect(pos(e)); this.box.hidden = false; Object.assign(this.box.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` }); });
    this.stage.addEventListener('pointercancel', () => { a = null; this.box.hidden = true; });
    this.stage.addEventListener('pointerup', (e) => {
      if (!a) return;
      const r = rect(pos(e)); a = null;
      if (r.w < 8 || r.h < 8) { this.box.hidden = true; return; }
      const k = this.canvas.width / this.canvas.getBoundingClientRect().width;
      const c = h('canvas'); c.width = r.w * k; c.height = r.h * k;
      c.getContext('2d').drawImage(this.canvas, r.x * k, r.y * k, r.w * k, r.h * k, 0, 0, c.width, c.height);
      this.setCrop(false); c.toBlob((b) => this.onCrop(b), 'image/png');
    });
  }

  destroy() { this.seq++; for (const p of this.docs.values()) p.then((d) => d.destroy(), () => {}); this.docs.clear(); }
}
