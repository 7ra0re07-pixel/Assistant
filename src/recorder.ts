/**
 * Records the WebGL canvas composited with the counters into a vertical
 * 1080x1920 clip (MediaRecorder), with the Web Audio mix.
 */
export class ClipRecorder {
  private comp = document.createElement('canvas');
  private ctx = this.comp.getContext('2d')!;
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private mime = '';
  recording = false;
  startedAt = 0;

  constructor() {
    this.comp.width = 1080;
    this.comp.height = 1920;
  }

  static supported() {
    return typeof MediaRecorder !== 'undefined' && !!HTMLCanvasElement.prototype.captureStream;
  }

  start(audio: MediaStream | null) {
    const types = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    this.mime = types.find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
    const stream = this.comp.captureStream(60);
    audio?.getAudioTracks().forEach((t) => stream.addTrack(t));
    this.rec = new MediaRecorder(stream, { mimeType: this.mime || undefined, videoBitsPerSecond: 12_000_000 });
    this.chunks = [];
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.rec.onstop = () => this.save();
    this.rec.start(250);
    this.recording = true;
    this.startedAt = performance.now();
  }

  stop() {
    this.recording = false;
    this.rec?.stop();
  }

  private save() {
    const type = this.rec?.mimeType || this.mime || 'video/webm';
    const blob = new Blob(this.chunks, { type });
    const ext = type.includes('mp4') ? 'mp4' : 'webm';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `asmr-cut-${Date.now()}.${ext}`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 2000);
  }

  /** call right after rendering the WebGL frame */
  frame(src: HTMLCanvasElement, cuts: string, cubes: string) {
    if (!this.recording) return;
    const { ctx } = this;
    const W = 1080, H = 1920;
    // cover-fit the 3D canvas
    const s = Math.max(W / src.width, H / src.height);
    const w = src.width * s, h = src.height * s;
    ctx.drawImage(src, (W - w) / 2, (H - h) / 2, w, h);
    const font = '800 "Montserrat", "Arial Black", sans-serif';
    ctx.textAlign = 'center';
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = '#ffffff';
    ctx.font = `120px ${font}`;
    ctx.fillText(cuts, W / 2, 230);
    ctx.fillStyle = '#e9c46a';
    ctx.font = `48px ${font}`;
    ctx.fillText('COUPES', W / 2, 295);
    ctx.fillStyle = '#ffffff';
    ctx.font = `${cubes.length > 11 ? Math.round((120 * 11) / cubes.length) : 120}px ${font}`;
    ctx.fillText(cubes, W / 2, H - 470);
    ctx.fillStyle = '#e9c46a';
    ctx.font = `48px ${font}`;
    ctx.fillText('CUBES', W / 2, H - 405);
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
  }
}
