/**
 * MÓDULO: SETTINGS MANAGER
 * Gerencia as preferências globais do usuário persistidas localmente (localStorage):
 * 1. stripAccents: Remove acentos, cedilha e caracteres especiais de Estados e Municípios
 *    tanto na interface quanto nos arquivos exportados (Excel, PDF, PNG e Modelo).
 * 2. autoSaveEnabled: Ativa ou desativa o salvamento automático em segundo plano (IndexedDB).
 */

const SettingsManager = (() => {
  const STORAGE_KEY = 'gestor_rep_settings';

  const defaults = {
    stripAccents: false,
    autoSaveEnabled: true
  };

  let settings = { ...defaults };

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          settings = {
            stripAccents: Boolean(parsed.stripAccents),
            autoSaveEnabled: parsed.autoSaveEnabled !== undefined ? Boolean(parsed.autoSaveEnabled) : true
          };
        }
      }
    } catch (e) {
      console.warn('[SettingsManager] Falha ao ler preferências:', e);
      settings = { ...defaults };
    }
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch (e) {
      console.warn('[SettingsManager] Falha ao gravar preferências:', e);
    }
  }

  /**
   * Remove acentos, cedilha e caracteres especiais deixando apenas ASCII limpo (letras, números e espaços).
   * Ex.: "São Paulo" -> "Sao Paulo", "Mossoró" -> "Mossoro", "Olho-d'Água" -> "Olho d Agua"
   */
  function stripSpecialChars(text) {
    if (text === null || text === undefined) return '';
    return String(text)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Formata nomes geográficos (Estados e Municípios) conforme a configuração ativa.
   */
  function formatGeoName(text) {
    if (text === null || text === undefined) return '';
    const str = String(text);
    return settings.stripAccents ? stripSpecialChars(str) : str;
  }

  function syncModalInputs() {
    const toggleAccents = document.getElementById('toggleStripAccents');
    const toggleAutoSave = document.getElementById('toggleAutoSave');
    if (toggleAccents) toggleAccents.checked = settings.stripAccents;
    if (toggleAutoSave) toggleAutoSave.checked = settings.autoSaveEnabled;
  }

  function init() {
    load();
    syncModalInputs();

    const btnOpen = document.getElementById('btnSettingsToggle');
    const modal = document.getElementById('modalConfiguracoes');
    const btnClose = document.getElementById('btnFecharModalConfig');
    const btnDone = document.getElementById('btnConcluirModalConfig');
    const toggleAccents = document.getElementById('toggleStripAccents');
    const toggleAutoSave = document.getElementById('toggleAutoSave');

    if (btnOpen && modal) {
      btnOpen.addEventListener('click', () => {
        syncModalInputs();
        modal.classList.remove('hidden');
      });
    }
    if (btnClose && modal) {
      btnClose.addEventListener('click', () => modal.classList.add('hidden'));
    }
    if (btnDone && modal) {
      btnDone.addEventListener('click', () => modal.classList.add('hidden'));
    }

    if (toggleAccents) {
      toggleAccents.addEventListener('change', (e) => {
        settings.stripAccents = Boolean(e.target.checked);
        save();
        if (window.App && typeof window.App.onSettingsChanged === 'function') {
          window.App.onSettingsChanged('stripAccents', settings.stripAccents);
        }
      });
    }

    if (toggleAutoSave) {
      toggleAutoSave.addEventListener('change', (e) => {
        settings.autoSaveEnabled = Boolean(e.target.checked);
        save();
        if (window.StorageManager && typeof window.StorageManager.onAutoSaveToggled === 'function') {
          window.StorageManager.onAutoSaveToggled(settings.autoSaveEnabled);
        }
        if (window.App && typeof window.App.onSettingsChanged === 'function') {
          window.App.onSettingsChanged('autoSaveEnabled', settings.autoSaveEnabled);
        }
      });
    }
  }

  return {
    init,
    formatGeoName,
    stripSpecialChars,
    isStripAccentsEnabled: () => settings.stripAccents,
    isAutoSaveEnabled: () => settings.autoSaveEnabled,
    getSettings: () => ({ ...settings })
  };
})();

window.SettingsManager = SettingsManager;
