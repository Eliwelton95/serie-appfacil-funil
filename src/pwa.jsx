import { useEffect, useState } from 'react';

const DISMISS_KEY = 'appfacil-install-dismissed-at';
const INSTALLED_KEY = 'appfacil-app-installed';
const DISMISS_DAYS = 7;

const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches ||
  window.matchMedia?.('(display-mode: window-controls-overlay)').matches ||
  window.navigator.standalone === true;

const isIOS = () =>
  /iphone|ipad|ipod/i.test(window.navigator.userAgent) ||
  (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);

const isSafariIOS = () =>
  isIOS() && /webkit/i.test(window.navigator.userAgent) && !/crios|fxios|edgios|opios/i.test(window.navigator.userAgent);

const isAndroid = () => /android/i.test(window.navigator.userAgent);

function dismissedRecently() {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY) || 0);
    return at > 0 && Date.now() - at < DISMISS_DAYS * 24 * 60 * 60 * 1000;
  } catch { return false; }
}

/* Banner inteligente de instalação:
   - Android/PC (Chrome/Edge): botão real "Instalar aplicativo" via beforeinstallprompt.
   - iPhone/iPad (Safari): passo a passo Compartilhar -> Adicionar à Tela de Início
     (a Apple não permite botão automático de instalação).
   - Não aparece se já estiver instalado/standalone, nem por 7 dias após fechar. */
export function InstallBanner() {
  const [deferred, setDeferred] = useState(() => window.__appfacilInstallPrompt || null);
  const [visible, setVisible] = useState(false);
  const [updateReady, setUpdateReady] = useState(false);
  const ios = isIOS();

  useEffect(() => {
    if (isStandalone()) return;
    try { if (localStorage.getItem(INSTALLED_KEY)) return; } catch {}
    if (dismissedRecently()) return;

    const onPrompt = (e) => { e.preventDefault?.(); window.__appfacilInstallPrompt = e; setDeferred(e); setVisible(true); };
    const onInstalled = () => {
      try { localStorage.setItem(INSTALLED_KEY, '1'); } catch {}
      setVisible(false);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);

    // Ao acessar já pede para baixar: iOS/Android mostram logo;
    // no PC espera o navegador liberar a instalação (beforeinstallprompt).
    const t = setTimeout(() => {
      if (window.__appfacilInstallPrompt || isIOS() || isAndroid()) setVisible(true);
    }, 900);
    return () => {
      clearTimeout(t);
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  useEffect(() => {
    const onUpdate = () => setUpdateReady(true);
    window.addEventListener('appfacil-pwa-update', onUpdate);
    return () => window.removeEventListener('appfacil-pwa-update', onUpdate);
  }, []);

  const close = () => {
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch {}
    setVisible(false);
  };

  const install = async () => {
    const promptEvent = deferred || window.__appfacilInstallPrompt;
    if (!promptEvent) return;
    promptEvent.prompt();
    const choice = await promptEvent.userChoice.catch(() => null);
    window.__appfacilInstallPrompt = null;
    setDeferred(null);
    if (choice?.outcome === 'accepted') {
      try { localStorage.setItem(INSTALLED_KEY, '1'); } catch {}
      setVisible(false);
    } else {
      close();
    }
  };

  const applyUpdate = () => {
    window.__appfacilWaitingSW?.postMessage({ type: 'SKIP_WAITING' });
    setUpdateReady(false);
  };

  if (updateReady) {
    return (
      <div className="install-banner" role="dialog" aria-label="Nova versão do aplicativo">
        <img draggable={false} width="192" height="192" loading="lazy" decoding="async" src="/icons/icon-192.png" alt="" />
        <div className="install-banner-text">
          <strong>Nova versão disponível</strong>
          <span>Atualize para ver as novidades da loja.</span>
        </div>
        <button className="btn btn-gold install-banner-cta" onClick={applyUpdate}>Atualizar</button>
        <button className="install-banner-close" onClick={() => setUpdateReady(false)} aria-label="Fechar">✕</button>
      </div>
    );
  }

  if (!visible) return null;

  return (
    <div className="install-banner" role="dialog" aria-label="Baixar o aplicativo AppFácil Livros">
      <img draggable={false} width="192" height="192" loading="lazy" decoding="async" src="/icons/icon-192.png" alt="" />
      <div className="install-banner-text">
        <strong>Baixe o aplicativo AppFácil Livros</strong>
        {ios ? (
          <span>
            {isSafariIOS() ? 'No Safari: toque em ' : 'Abra no Safari e toque em '}
            <b>Compartilhar ⬆</b> → <b>Adicionar à Tela de Início</b> → <b>Adicionar</b>.
            A loja e sua biblioteca ficam no seu iPhone/iPad.
          </span>
        ) : deferred ? (
          <span>Loja e biblioteca na tela inicial do celular ou do PC, rápido e sem ocupar espaço.</span>
        ) : (
          <span>Toque no menu <b>⋮</b> do navegador → <b>Instalar aplicativo</b> / <b>Adicionar à tela inicial</b>.</span>
        )}
      </div>
      {!ios && deferred && (
        <button className="btn btn-gold install-banner-cta" onClick={install}>📲 Instalar aplicativo</button>
      )}
      <button className="install-banner-close" onClick={close} aria-label="Agora não, fechar">✕</button>
    </div>
  );
}
