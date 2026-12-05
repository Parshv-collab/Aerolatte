// Sample portfolio/demo sites displayed on the CRT monitor.
// Replace `image` with a real 4:3 screenshot (e.g. /assets/samples/1.jpg) when ready;
// otherwise a high-res website snapshot is composited using real photography from /samples/assets/.
// Set `mode: 'link'` (default, opens in new tab) or `mode: 'preview'` (in-page iframe overlay).

export const SAMPLES = [
  {
    title: 'ATELIER VESPER',
    domain: 'ateliervesper.com',
    headline: 'Sculptural Light\nin Raw Stone',
    sub: 'Hand-carved alabaster & blackened brass luminaires.',
    tags: 'WEB DESIGN · E-COMMERCE',
    url: './samples/site-01-atelier-vesper/',
    image: './assets/samples/1.jpg',
    photo: './samples/assets/interior-01.jpg',
    thumb: './samples/assets/interior-02.jpg',
    mode: 'link',
    theme: { bg: '#110d0c', panel: '#1b1412', text: '#f3ede4', accent: '#d95344', nav: ['OBJECTS', 'ATELIER', 'JOURNAL', 'CONTACT'] },
  },
  {
    title: 'KOJI & SALT',
    domain: 'kojiandsalt.co',
    headline: 'Time, Culture\n& Fermentation',
    sub: 'Seasonal tasting room, pantry & fermentation archive.',
    tags: 'BRANDING · WEB PLATFORM',
    url: './samples/site-02-koji-and-salt/',
    image: './assets/samples/2.jpg',
    photo: './samples/assets/culinary-01.jpg',
    thumb: './samples/assets/craft-01.jpg',
    mode: 'link',
    theme: { bg: '#12100b', panel: '#1c1810', text: '#f4efe6', accent: '#d6a449', nav: ['MENU', 'PANTRY', 'JOURNAL', 'RESERVE'] },
  },
  {
    title: 'SOLIS PAVILIONS',
    domain: 'solispavilions.com',
    headline: 'Modular Timber\nRetreats',
    sub: 'Off-grid architectural cabins across alpine valleys.',
    tags: 'ART DIRECTION · 3D',
    url: './samples/site-03-solis-pavilions/',
    image: './assets/samples/3.jpg',
    photo: './samples/assets/arch-01.jpg',
    thumb: './samples/assets/nature-01.jpg',
    mode: 'link',
    theme: { bg: '#0c1017', panel: '#141b26', text: '#eef2f6', accent: '#6d94d6', nav: ['PAVILIONS', 'SITES', 'STUDIO', 'BOOK'] },
  },
  {
    title: 'NOCTURNE SOUND',
    domain: 'nocturnesound.studio',
    headline: 'Spatial Audio\n& Mastering',
    sub: 'Boutique analog mastering room & sound archive.',
    tags: 'INTERACTIVE · AUDIO',
    url: './samples/site-07-nocturne-sound/',
    image: './assets/samples/4.jpg',
    photo: './samples/assets/minimal-01.jpg',
    thumb: './samples/assets/studio-01.jpg',
    mode: 'link',
    theme: { bg: '#0f0b10', panel: '#19121b', text: '#f2ecf4', accent: '#e04f6d', nav: ['ROOMS', 'RELEASES', 'GEAR', 'BOOKING'] },
  },
];

function loadImg(src) {
  return new Promise((res) => {
    if (!src) return res(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => res(img);
    img.onerror = () => res(null);
    img.src = src;
  });
}

function drawCover(g, img, x, y, w, h) {
  if (!img) return;
  const sc = Math.max(w / img.width, h / img.height);
  const dw = img.width * sc, dh = img.height * sc;
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  g.restore();
}

async function renderWebsiteSnapshot(sample) {
  const W = 1280, H = 960;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d');
  const t = sample.theme;

  // Base background
  g.fillStyle = t.bg;
  g.fillRect(0, 0, W, H);

  const [heroImg, thumbImg] = await Promise.all([loadImg(sample.photo), loadImg(sample.thumb)]);

  // Top browser/site bar
  g.fillStyle = 'rgba(255,255,255,0.03)';
  g.fillRect(0, 0, W, 68);
  g.strokeStyle = 'rgba(255,255,255,0.10)';
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(0, 68);
  g.lineTo(W, 68);
  g.stroke();

  // Site wordmark + nav
  g.fillStyle = t.text;
  g.font = '800 18px "Montserrat", sans-serif';
  g.textAlign = 'left';
  g.fillText(sample.title, 54, 41);

  g.font = '500 13px monospace';
  g.fillStyle = 'rgba(255,255,255,0.55)';
  g.textAlign = 'right';
  g.fillText(t.nav.join('    '), W - 54, 40);

  // Split editorial hero: Left typography, Right real photography
  const padX = 54, heroY = 104, heroH = 540;
  const rightX = 590, rightW = W - rightX - padX;

  // Right hero photo with subtle frame
  if (heroImg) {
    drawCover(g, heroImg, rightX, heroY, rightW, heroH);
    const grad = g.createLinearGradient(rightX, heroY, rightX, heroY + heroH);
    grad.addColorStop(0, 'rgba(0,0,0,0.05)');
    grad.addColorStop(1, 'rgba(0,0,0,0.45)');
    g.fillStyle = grad;
    g.fillRect(rightX, heroY, rightW, heroH);
  } else {
    g.fillStyle = t.panel;
    g.fillRect(rightX, heroY, rightW, heroH);
  }
  g.strokeStyle = 'rgba(255,255,255,0.14)';
  g.strokeRect(rightX, heroY, rightW, heroH);

  // Left hero copy
  g.textAlign = 'left';
  g.fillStyle = t.accent;
  g.font = '600 13px monospace';
  g.fillText(sample.domain.toUpperCase(), padX, heroY + 72);

  g.fillStyle = t.text;
  g.font = '800 54px "Montserrat", sans-serif';
  const lines = (sample.headline || sample.title).split('\n');
  lines.forEach((ln, idx) => {
    g.fillText(ln, padX, heroY + 148 + idx * 64, 490);
  });

  g.fillStyle = 'rgba(255,255,255,0.68)';
  g.font = '400 18px "Wix Madefor Text", sans-serif';
  g.fillText(sample.sub, padX, heroY + 310, 480);

  // Hero CTA pill
  g.fillStyle = t.accent;
  g.fillRect(padX, heroY + 365, 196, 46);
  g.fillStyle = '#0a0a0b';
  g.font = '700 13px "Montserrat", sans-serif';
  g.textAlign = 'center';
  g.fillText('EXPLORE COLLECTION', padX + 98, heroY + 393);

  // Lower feature strip (3-column editorial cards inside the snapshot)
  const stripY = 678, stripH = 190;
  g.fillStyle = t.panel;
  g.fillRect(padX, stripY, W - padX * 2, stripH);
  g.strokeStyle = 'rgba(255,255,255,0.10)';
  g.strokeRect(padX, stripY, W - padX * 2, stripH);

  if (thumbImg) {
    drawCover(g, thumbImg, padX + 16, stripY + 16, 220, stripH - 32);
  }
  g.textAlign = 'left';
  g.fillStyle = t.accent;
  g.font = '600 12px monospace';
  g.fillText('FEATURED CASE', padX + 264, stripY + 52);
  g.fillStyle = t.text;
  g.font = '700 24px "Montserrat", sans-serif';
  g.fillText(`${sample.title} — Flagship Experience`, padX + 264, stripY + 90);
  g.fillStyle = 'rgba(255,255,255,0.6)';
  g.font = '400 16px "Wix Madefor Text", sans-serif';
  g.fillText(sample.desc, padX + 264, stripY + 126, 680);

  return cv;
}

export function loadSampleTexture(sample, THREE) {
  return new Promise((resolve) => {
    const useSnapshot = async () => {
      const cv = await renderWebsiteSnapshot(sample);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      resolve(tex);
    };
    if (!sample.image) { useSnapshot(); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const W = 1280, H = 960;
      const cv = document.createElement('canvas');
      cv.width = W;
      cv.height = H;
      const g = cv.getContext('2d');
      drawCover(g, img, 0, 0, W, H);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      resolve(tex);
    };
    img.onerror = useSnapshot;
    img.src = sample.image;
  });
}

export function getFallbackPosterUrl(sample) {
  return sample.photo || '';
}
