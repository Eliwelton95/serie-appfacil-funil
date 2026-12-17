// Proteção contra cópia/plágio casual de imagens e do leitor.
// Bloqueia arrastar, clique direito/"salvar imagem", long-press,
// seleção e atalhos de copiar/salvar/imprimir nas áreas protegidas.
// NÃO impede screenshot nem acesso técnico aos arquivos públicos —
// é uma barreira contra cópia casual, não DRM.
// Campos editáveis (busca, checkout, admin) mantêm copiar/colar/selecionar.

const PROTECTED_SELECTOR = [
  'img', 'picture', 'video', 'canvas',
  '.reader', '.gallery-main', '.gallery-thumbs', '.book-cover-wrap',
  '.fan', '.brand', '.menu-logo', '.footer', '.footer-logo',
  '.shelf-card a', '.book-card', '.book-card-link',
  '.cart-item', '.trail li', '.install-banner',
].join(',');

const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable="true"], [contenteditable=""]';

function elementOf(node) {
  if (!node) return null;
  return node.nodeType === 1 ? node : node.parentElement;
}

function isEditable(target) {
  const el = elementOf(target);
  return Boolean(el?.closest?.(EDITABLE_SELECTOR));
}

function isProtected(target) {
  const el = elementOf(target);
  return Boolean(el?.closest?.(PROTECTED_SELECTOR));
}

function selectionInReader() {
  const sel = window.getSelection?.();
  if (!sel || sel.isCollapsed) return false;
  const el = elementOf(sel.anchorNode);
  return Boolean(el?.closest?.('.reader'));
}

function protectImage(img) {
  if (!(img instanceof HTMLImageElement)) return;
  img.draggable = false;
  img.setAttribute('draggable', 'false');
  img.dataset.protected = 'true';
}

function protectAllImages(root = document) {
  root.querySelectorAll?.('img').forEach(protectImage);
  if (root instanceof HTMLImageElement) protectImage(root);
}

let installed = false;

export function installImageProtection() {
  if (installed || typeof document === 'undefined') return;
  installed = true;

  protectAllImages();

  // Imagens que entram depois (catálogo, carrinho, modal, leitor, PWA)
  // já nascem protegidas, sem precisar lembrar em cada componente.
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      mutation.addedNodes.forEach((node) => {
        if (node.nodeType === 1) protectAllImages(node);
      });
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  const block = (e) => { e.preventDefault(); e.stopPropagation(); };

  // Clique direito / long-press (iOS/Android disparam contextmenu)
  document.addEventListener('contextmenu', (e) => {
    if (isEditable(e.target)) return;
    if (isProtected(e.target)) block(e);
  }, true);

  // Arrastar imagem (ou link que contém capa/logo) para fora / nova aba
  document.addEventListener('dragstart', (e) => {
    if (isEditable(e.target)) return;
    const el = elementOf(e.target);
    if (isProtected(e.target) || el?.closest?.('a')?.querySelector('img')) block(e);
  }, true);

  // Seleção de imagem/leitor (texto comum e campos continuam selecionáveis)
  document.addEventListener('selectstart', (e) => {
    if (isEditable(e.target)) return;
    if (isProtected(e.target)) block(e);
  }, true);

  // Copiar/recortar a partir do leitor ou de área protegida
  for (const type of ['copy', 'cut']) {
    document.addEventListener(type, (e) => {
      if (isEditable(e.target)) return;
      if (selectionInReader() || isProtected(e.target)) block(e);
    }, true);
  }

  // Atalhos: salvar página, imprimir, ver código-fonte e copiar do leitor.
  // Ctrl/Cmd+C/X/V/A dentro de campos editáveis continua normal.
  document.addEventListener('keydown', (e) => {
    const key = String(e.key || '').toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || e.altKey) return;
    if (['s', 'p', 'u'].includes(key)) { block(e); return; }
    if (['c', 'x'].includes(key) && !isEditable(e.target) && (selectionInReader() || isProtected(e.target))) {
      block(e);
    }
  }, true);

  // Imprimir pelo menu do navegador: o CSS @media print esconde
  // imagens/leitor e mostra só o aviso de direitos autorais.
}
