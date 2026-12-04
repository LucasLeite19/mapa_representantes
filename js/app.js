/**
 * MÓDULO PRINCIPAL: APP CONTROLLER
 * Coordena interface, eventos, regras de negócio e sincronização entre mapa e tabela.
 * Suporta exportação com foto enquadrada no Estado selecionado, geração de PDF de 2 folhas (Mapa + Legenda/Resumo)
 * e barra de navegação corporativa centralizada com 4 ações principais.
 */

const App = (() => {
  const state = {
    estados: [],
    municipiosAtuais: [],
    estadoSelecionado: null,
    estadoBounds: null,
    marcas: [
      { id: 1, nome: 'Marca 1' },
      { id: 2, nome: 'Marca 2' },
      { id: 3, nome: 'Marca 3' },
      { id: 4, nome: 'Marca 4' },
      { id: 5, nome: 'Marca 5' },
      { id: 6, nome: 'Marca 6' }
    ],
    itensCadastrados: [],
    nextSeqId: 1,
    previewGeoJson: null,
    isExporting: false,
    abaAtiva: 'manual',
    basesSugestao: [],
    brushBaseId: null
  };

  const SUG_PALETTE = [
    '#2563EB', '#F59E0B', '#10B981', '#E11D48',
    '#8B5CF6', '#06B6D4', '#EA580C', '#EC4899'
  ];

  function t(key, params = {}) {
    return (window.I18nManager && window.I18nManager.t) ? window.I18nManager.t(key, params) : key;
  }

  function formatGeo(text) {
    return (window.SettingsManager && window.SettingsManager.formatGeoName)
      ? window.SettingsManager.formatGeoName(text)
      : text;
  }

  function persistState() {
    if (window.StorageManager) {
      window.StorageManager.scheduleSave(state);
    }
  }

  /**
   * Inicialização do Sistema
   */
  async function init() {
    if (window.I18nManager) {
      window.I18nManager.init();
    }
    if (window.SettingsManager) {
      window.SettingsManager.init();
    }
    if (window.StorageManager && typeof window.StorageManager.refreshStatusText === 'function') {
      window.StorageManager.refreshStatusText();
    }
    syncDefaultBrandNamesWithLang();
    MapManager.init();
    MapManager.setRegisteredCityClickHandler(handleRegisteredCityClick);
    bindEvents();
    renderSelectMarcas();
    setCorAtual(getRandomColor());
    const inputCorBase = document.getElementById('inputCorBase');
    if (inputCorBase) inputCorBase.value = SUG_PALETTE[0];
    await carregarEstados();
    await restaurarTrabalhoSalvo();
    syncDefaultBrandNamesWithLang();
    renderSelectMarcas();
    renderListaBases();
    renderBrushPills();
    renderTabela();
    atualizarMetricas();
    atualizarResumoLateral();
  }

  /**
   * Restaura automaticamente o último trabalho salvo no IndexedDB local
   */
  async function restaurarTrabalhoSalvo() {
    if (!window.StorageManager) return;

    try {
      const saved = await window.StorageManager.loadWorkspace();
      if (!saved) return;

      if (Array.isArray(saved.marcas) && saved.marcas.length === 6) {
        state.marcas = saved.marcas;
      }

      if (typeof saved.nextSeqId === 'number' && saved.nextSeqId >= 1) {
        state.nextSeqId = saved.nextSeqId;
      }

      if (saved.estadoSelecionadoId) {
        const selectEstado = document.getElementById('selectEstado');
        if (selectEstado) {
          selectEstado.value = String(saved.estadoSelecionadoId);
        }
        await onEstadoChange(saved.estadoSelecionadoId, true);
      }

      if (Array.isArray(saved.itensCadastrados) && saved.itensCadastrados.length > 0) {
        state.itensCadastrados = saved.itensCadastrados;

        // Se algum item salvo não tiver geoJson embutido, busca na malha local
        const cidadesUnicas = new Set(state.itensCadastrados.map(it => String(it.municipioId)));
        for (const mId of cidadesUnicas) {
          const itensDaCidade = state.itensCadastrados.filter(it => String(it.municipioId) === mId);
          let geoJson = itensDaCidade[0] ? itensDaCidade[0].geoJson : null;
          if (!geoJson) {
            try {
              geoJson = await IBGEService.getMalhaMunicipio(mId);
              itensDaCidade.forEach(it => { it.geoJson = geoJson; });
            } catch (e) {
              console.warn('Não foi possível restaurar geometria do município', mId, e);
            }
          }
          if (geoJson) {
            MapManager.syncMunicipalityLayer(mId, geoJson, itensDaCidade);
          }
        }

        atualizarSelectMunicipios();
        renderTabela();
        atualizarMetricas();
        atualizarResumoLateral();
        showToast(t('toast_trabalho_restaurado', { n: state.itensCadastrados.length }), 'info');
      }
    } catch (err) {
      console.warn('Falha ao restaurar trabalho salvo:', err);
    }
  }

  /**
   * Limpa todos os dados salvos no IndexedDB e reinicia a área de trabalho
   */
  async function limparTrabalhoCompleto() {
    const cidadesAntigas = new Set(state.itensCadastrados.map(it => String(it.municipioId)));
    cidadesAntigas.forEach(mId => {
      MapManager.removeMunicipality(mId, []);
    });

    MapManager.clearPreview();
    MapManager.clearStateHighlight();
    MapManager.clearBaseMarkers();
    MapManager.setBrushCursor(false);
    MapManager.resetToBrasil();

    state.itensCadastrados = [];
    state.nextSeqId = 1;
    state.estadoSelecionado = null;
    state.municipiosAtuais = [];
    state.estadoBounds = null;
    state.previewGeoJson = null;
    state.malhaEstado = null;
    state.malhaMunicipios = null;
    state.basesSugestao = [];
    state.brushBaseId = null;
    state.marcas = [
      { id: 1, nome: `${t('brand_default_prefix')} 1` },
      { id: 2, nome: `${t('brand_default_prefix')} 2` },
      { id: 3, nome: `${t('brand_default_prefix')} 3` },
      { id: 4, nome: `${t('brand_default_prefix')} 4` },
      { id: 5, nome: `${t('brand_default_prefix')} 5` },
      { id: 6, nome: `${t('brand_default_prefix')} 6` }
    ];

    const selectEstado = document.getElementById('selectEstado');
    if (selectEstado) selectEstado.value = '';
    const selectEstadoSug = document.getElementById('selectEstadoSug');
    if (selectEstadoSug) selectEstadoSug.value = '';

    const selectMunicipio = document.getElementById('selectMunicipio');
    if (selectMunicipio) {
      selectMunicipio.innerHTML = `<option value="">${t('opt_selecione_estado_primeiro')}</option>`;
      selectMunicipio.disabled = true;
    }
    const selectCidadeBase = document.getElementById('selectCidadeBase');
    if (selectCidadeBase) {
      selectCidadeBase.innerHTML = `<option value="">${t('opt_selecione_estado_primeiro')}</option>`;
      selectCidadeBase.disabled = true;
    }

    const labelTotal = document.getElementById('labelTotalMunicipios');
    if (labelTotal) labelTotal.textContent = '';

    const infoModelo = document.getElementById('infoModeloEstado');
    if (infoModelo) infoModelo.textContent = t('info_nenhum_estado');

    const inputRep = document.getElementById('inputRepresentante');
    if (inputRep) inputRep.value = '';

    const inputBusca = document.getElementById('inputBuscaTabela');
    if (inputBusca) inputBusca.value = '';

    renderSelectMarcas(null);
    renderListaBases();
    renderBrushPills();
    renderTabela();
    atualizarMetricas();
    atualizarResumoLateral();

    if (window.StorageManager) {
      await window.StorageManager.clearWorkspace();
    }

    const modalLimpar = document.getElementById('modalLimparDados');
    if (modalLimpar) modalLimpar.classList.add('hidden');

    showToast(t('toast_dados_limpos'), 'info');
  }

  function syncDefaultBrandNamesWithLang() {
    const prefix = t('brand_default_prefix');
    state.marcas.forEach(m => {
      if (/^(Marca|Brand)\s+[1-6]$/i.test(m.nome.trim())) {
        const novoNome = `${prefix} ${m.id}`;
        m.nome = novoNome;
        state.itensCadastrados.forEach(it => {
          if (Number(it.marcaId) === m.id && /^(Marca|Brand)\s+[1-6]$/i.test((it.marcaNome || '').trim())) {
            it.marcaNome = novoNome;
          }
        });
      }
      const badgeModal = document.querySelector(`#modalMarcas .brand-${m.id}`);
      if (badgeModal) badgeModal.textContent = `${prefix} ${m.id}`;
    });
  }

  function onSettingsChanged(key, value) {
    if (key === 'stripAccents') {
      // Atualiza nomes dos Estados nos comboboxes mantendo a seleção atual
      ['selectEstado', 'selectEstadoSug'].forEach(selId => {
        const selectEl = document.getElementById(selId);
        if (selectEl && state.estados && state.estados.length > 0) {
          const valorUf = selectEl.value;
          Array.from(selectEl.options).forEach(opt => {
            if (opt.value && opt.dataset.nome && opt.dataset.sigla) {
              opt.textContent = `${formatGeo(opt.dataset.nome)} (${opt.dataset.sigla})`;
            }
          });
          selectEl.value = valorUf;
        }
      });

      // Atualiza label do modelo Excel e lista de municípios
      const infoModelo = document.getElementById('infoModeloEstado');
      if (state.estadoSelecionado) {
        if (infoModelo) {
          infoModelo.textContent = t('info_estado_selecionado', {
            nome: formatGeo(state.estadoSelecionado.nome),
            sigla: state.estadoSelecionado.sigla
          });
        }
        atualizarSelectMunicipios();
        atualizarSelectCidadeBase();
      }

      renderListaBases();
      renderBrushPills();
      syncBaseMarkersOnMap();
      renderTabela();
      atualizarResumoLateral();

      // Re-sincroniza tooltips e popups das cidades cadastradas no mapa
      const cidadesUnicas = new Set(state.itensCadastrados.map(it => String(it.municipioId)));
      cidadesUnicas.forEach(mId => {
        const itensDaCidade = state.itensCadastrados.filter(it => String(it.municipioId) === mId);
        MapManager.syncMunicipalityLayer(mId, null, itensDaCidade);
      });
    } else if (key === 'autoSaveEnabled' && value === true) {
      persistState();
    }
  }

  function onLanguageChanged() {
    setAbaAtiva(state.abaAtiva || 'manual');
    syncDefaultBrandNamesWithLang();
    if (window.StorageManager && typeof window.StorageManager.refreshStatusText === 'function') {
      window.StorageManager.refreshStatusText();
    }

    // Atualiza o primeiro item de selectEstado e selectEstadoSug
    ['selectEstado', 'selectEstadoSug'].forEach(selId => {
      const sel = document.getElementById(selId);
      if (sel && sel.options.length > 0 && sel.options[0].value === '') {
        sel.options[0].textContent = t('opt_selecione_estado');
      }
    });

    // Atualiza o selectMunicipio, selectCidadeBase e labels
    const selectMunicipio = document.getElementById('selectMunicipio');
    const selectCidadeBase = document.getElementById('selectCidadeBase');
    const labelTotal = document.getElementById('labelTotalMunicipios');
    const infoModelo = document.getElementById('infoModeloEstado');

    if (!state.estadoSelecionado) {
      if (selectMunicipio) {
        selectMunicipio.innerHTML = `<option value="">${t('opt_selecione_estado_primeiro')}</option>`;
      }
      if (selectCidadeBase) {
        selectCidadeBase.innerHTML = `<option value="">${t('opt_selecione_estado_primeiro')}</option>`;
      }
      if (infoModelo) infoModelo.textContent = t('info_nenhum_estado');
      if (labelTotal) labelTotal.textContent = '';
    } else {
      if (infoModelo) {
        infoModelo.textContent = t('info_estado_selecionado', {
          nome: formatGeo(state.estadoSelecionado.nome),
          sigla: state.estadoSelecionado.sigla
        });
      }
      if (labelTotal && state.municipiosAtuais) {
        labelTotal.textContent = t('label_qtd_municipios', { n: state.municipiosAtuais.length });
      }
      atualizarSelectMunicipios();
      atualizarSelectCidadeBase();
    }

    renderSelectMarcas(selectMunicipio ? selectMunicipio.value : null);
    renderListaBases();
    renderBrushPills();
    renderTabela();
    atualizarResumoLateral();

    // Atualiza popups das cidades cadastradas no mapa
    const cidadesUnicas = new Set(state.itensCadastrados.map(it => String(it.municipioId)));
    cidadesUnicas.forEach(mId => {
      const itensDaCidade = state.itensCadastrados.filter(it => String(it.municipioId) === mId);
      MapManager.syncMunicipalityLayer(mId, null, itensDaCidade);
    });
  }

  /**
   * Renderiza as opções do <select id="selectMarca">
   */
  function renderSelectMarcas(municipioId = null) {
    const select = document.getElementById('selectMarca');
    if (!select) return;

    select.innerHTML = '';

    const marcasOcupadas = new Set();
    if (municipioId) {
      state.itensCadastrados
        .filter(it => String(it.municipioId) === String(municipioId))
        .forEach(it => marcasOcupadas.add(Number(it.marcaId)));
    }

    state.marcas.forEach(marca => {
      const opt = document.createElement('option');
      opt.value = marca.id;
      opt.dataset.nome = marca.nome;

      if (marcasOcupadas.has(marca.id)) {
        opt.disabled = true;
        opt.textContent = t('opt_marca_ocupada', { nome: marca.nome });
      } else {
        opt.textContent = marca.nome;
      }
      select.appendChild(opt);
    });

    const primeiraDisponivel = Array.from(select.options).find(opt => !opt.disabled);
    if (primeiraDisponivel) {
      select.value = primeiraDisponivel.value;
    }

    // Mantém o seletor de Marca da aba Sugestão de Divisões sincronizado
    const selectMarcaSug = document.getElementById('selectMarcaSug');
    if (selectMarcaSug) {
      const prevVal = selectMarcaSug.value;
      selectMarcaSug.innerHTML = '';
      state.marcas.forEach(marca => {
        const opt = document.createElement('option');
        opt.value = marca.id;
        opt.textContent = marca.nome;
        selectMarcaSug.appendChild(opt);
      });
      if (prevVal && state.marcas.some(m => String(m.id) === String(prevVal))) {
        selectMarcaSug.value = prevVal;
      }
    }
  }

  /**
   * Alterna entre modo manual, modo importar excel e sugestão de divisões
   */
  function setAbaAtiva(modo) {
    state.abaAtiva = modo;
    const contentManual = document.getElementById('contentManual');
    const contentMassa = document.getElementById('contentMassa');
    const contentSugestoes = document.getElementById('contentSugestoes');
    const navBtnManual = document.getElementById('navBtnManual');
    const navBtnExcel = document.getElementById('navBtnExcel');
    const navBtnSugestoes = document.getElementById('navBtnSugestoes');
    const cardHeaderTitle = document.getElementById('cardHeaderTitle');

    const activeClasses = 'px-4 py-2 rounded-lg text-xs sm:text-sm font-bold flex items-center gap-2 transition-all nav-btn-active';
    const inactiveClasses = 'px-4 py-2 rounded-lg text-xs sm:text-sm font-bold flex items-center gap-2 transition-all nav-btn-inactive';

    if (contentManual) contentManual.classList.toggle('hidden', modo !== 'manual');
    if (contentMassa) contentMassa.classList.toggle('hidden', modo !== 'massa');
    if (contentSugestoes) contentSugestoes.classList.toggle('hidden', modo !== 'sugestoes');

    if (navBtnManual) navBtnManual.className = modo === 'manual' ? activeClasses : inactiveClasses;
    if (navBtnExcel) navBtnExcel.className = modo === 'massa' ? activeClasses : inactiveClasses;
    if (navBtnSugestoes) navBtnSugestoes.className = modo === 'sugestoes' ? activeClasses : inactiveClasses;

    if (cardHeaderTitle) {
      const titleKey =
        modo === 'manual' ? 'card_title_manual' :
        modo === 'massa' ? 'card_title_massa' :
        'card_title_sugestoes';
      cardHeaderTitle.setAttribute('data-i18n', titleKey);
      cardHeaderTitle.textContent = t(titleKey);
    }

    if (modo !== 'sugestoes') {
      desativarPincel();
    } else {
      renderListaBases();
      renderBrushPills();
      syncBaseMarkersOnMap();
    }
  }

  /**
   * Vinculação de Eventos da Interface
   */
  function bindEvents() {
    // 4 Botões Centrais da Sub-Barra de Navegação
    const navBtnManual = document.getElementById('navBtnManual');
    const navBtnExcel = document.getElementById('navBtnExcel');
    const navBtnSugestoes = document.getElementById('navBtnSugestoes');
    const navBtnAjuda = document.getElementById('navBtnAjuda');

    if (navBtnManual) {
      navBtnManual.addEventListener('click', () => setAbaAtiva('manual'));
    }
    if (navBtnExcel) {
      navBtnExcel.addEventListener('click', () => setAbaAtiva('massa'));
    }
    if (navBtnSugestoes) {
      navBtnSugestoes.addEventListener('click', () => setAbaAtiva('sugestoes'));
    }
    if (navBtnAjuda) {
      navBtnAjuda.addEventListener('click', () => {
        const modal = document.getElementById('modalAjuda');
        if (modal) modal.classList.remove('hidden');
      });
    }

    // Fechar modal de Ajuda
    const btnFecharAjuda = document.getElementById('btnFecharModalAjuda');
    if (btnFecharAjuda) {
      btnFecharAjuda.addEventListener('click', () => {
        document.getElementById('modalAjuda').classList.add('hidden');
      });
    }

    // Controles da Aba Sugestão de Divisões
    const selectEstadoSug = document.getElementById('selectEstadoSug');
    if (selectEstadoSug) {
      selectEstadoSug.addEventListener('change', (e) => {
        const mainSel = document.getElementById('selectEstado');
        if (mainSel) mainSel.value = e.target.value;
        onEstadoChange(e.target.value);
      });
    }

    const selectMarcaSug = document.getElementById('selectMarcaSug');
    if (selectMarcaSug) {
      selectMarcaSug.addEventListener('change', () => {
        renderListaBases();
        renderBrushPills();
      });
    }

    const btnAddBase = document.getElementById('btnAddBase');
    if (btnAddBase) {
      btnAddBase.addEventListener('click', adicionarBaseSugestao);
    }

    const inputRepBase = document.getElementById('inputRepBase');
    if (inputRepBase) {
      inputRepBase.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          adicionarBaseSugestao();
        }
      });
    }

    const btnLimparBases = document.getElementById('btnLimparBases');
    if (btnLimparBases) {
      btnLimparBases.addEventListener('click', () => {
        state.basesSugestao = [];
        desativarPincel();
        MapManager.clearBaseMarkers();
        renderListaBases();
        renderBrushPills();
      });
    }

    const btnGerarSugestao = document.getElementById('btnGerarSugestao');
    if (btnGerarSugestao) {
      btnGerarSugestao.addEventListener('click', gerarSugestaoDivisao);
    }

    const btnDesativarPincel = document.getElementById('btnDesativarPincel');
    if (btnDesativarPincel) {
      btnDesativarPincel.addEventListener('click', desativarPincel);
    }

    // Seletor de Estados
    document.getElementById('selectEstado').addEventListener('change', (e) => {
      onEstadoChange(e.target.value);
    });

    // Seletor de Municípios
    document.getElementById('selectMunicipio').addEventListener('change', (e) => {
      onMunicipioChange(e.target.value);
    });

    // Checkbox de divisões municipais (Barra principal e Tela Cheia)
    const checkDivisoes = document.getElementById('checkDivisoesCidades');
    const checkDivisoesFull = document.getElementById('checkDivisoesFullscreen');
    if (checkDivisoes) {
      checkDivisoes.addEventListener('change', (e) => {
        if (checkDivisoesFull) checkDivisoesFull.checked = e.target.checked;
        MapManager.toggleMunicipalDivisions(e.target.checked);
      });
    }
    if (checkDivisoesFull) {
      checkDivisoesFull.addEventListener('change', (e) => {
        if (checkDivisoes) checkDivisoes.checked = e.target.checked;
        MapManager.toggleMunicipalDivisions(e.target.checked);
      });
    }

    // Checkbox de Rótulos no Mapa (Barra principal e Tela Cheia)
    const checkRotulos = document.getElementById('checkRotulosMapa');
    const checkRotulosFull = document.getElementById('checkRotulosFullscreen');
    if (checkRotulos) {
      checkRotulos.addEventListener('change', (e) => {
        const val = e.target.checked;
        if (checkRotulosFull) checkRotulosFull.checked = val;
        MapManager.toggleTooltips(val);
      });
    }
    if (checkRotulosFull) {
      checkRotulosFull.addEventListener('change', (e) => {
        const val = e.target.checked;
        if (checkRotulos) checkRotulos.checked = val;
        MapManager.toggleTooltips(val);
      });
    }

    // Campo de Representante: auto preenche cor existente
    const inputRep = document.getElementById('inputRepresentante');
    inputRep.addEventListener('input', () => {
      const nomeDigitado = inputRep.value.trim().toLowerCase();
      if (!nomeDigitado) return;

      const existente = state.itensCadastrados.find(
        it => it.representante.trim().toLowerCase() === nomeDigitado
      );
      if (existente) {
        setCorAtual(existente.cor);
      }
    });

    // Color Picker & Hex Input
    const inputCor = document.getElementById('inputCor');
    const inputCorHex = document.getElementById('inputCorHex');
    const btnCorAleatoria = document.getElementById('btnCorAleatoria');

    inputCor.addEventListener('input', (e) => {
      inputCorHex.value = e.target.value.toUpperCase();
    });

    inputCorHex.addEventListener('input', (e) => {
      let val = e.target.value.trim();
      if (!val.startsWith('#')) val = '#' + val;
      if (/^#[0-9A-F]{6}$/i.test(val)) {
        inputCor.value = val;
      }
    });

    btnCorAleatoria.addEventListener('click', () => {
      setCorAtual(getRandomColor());
    });

    // Botão Salvar Representante (Manual)
    document.getElementById('btnSalvarRepresentante').addEventListener('click', salvarRepresentanteManual);

    // Botões de Camadas de Fundo do Mapa
    document.querySelectorAll('.btn-tile-layer').forEach(btn => {
      btn.addEventListener('click', (e) => {
        MapManager.setTileProvider(e.currentTarget.dataset.layer);
      });
    });

    // Botão Enquadrar (Reset Zoom) - Principal e Tela Cheia
    const handleResetZoom = () => {
      if (state.estadoBounds) {
        MapManager.fitToBounds(state.estadoBounds);
      } else if (state.itensCadastrados.length > 0) {
        MapManager.fitAllRegisteredCities();
      } else {
        MapManager.resetToBrasil();
      }
    };
    document.getElementById('btnResetZoom').addEventListener('click', handleResetZoom);
    const btnResetZoomFull = document.getElementById('btnResetZoomFullscreen');
    if (btnResetZoomFull) {
      btnResetZoomFull.addEventListener('click', handleResetZoom);
    }

    // Botão Tela Cheia (Alternância e Botão Flutuante de Sair)
    document.getElementById('btnFullScreen').addEventListener('click', () => {
      MapManager.toggleFullScreen();
    });
    const btnExitFull = document.getElementById('btnExitFullScreenFloating');
    if (btnExitFull) {
      btnExitFull.addEventListener('click', () => {
        MapManager.toggleFullScreen();
      });
    }

    const closeAllOpenModals = () => {
      document.querySelectorAll('#modalAjuda, #modalMarcas, #modalAlterarCor, #modalLimparDados, #modalConfiguracoes').forEach(m => m.classList.add('hidden'));
      const langMenu = document.getElementById('langDropdownMenu');
      if (langMenu) langMenu.classList.add('hidden');
    };

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' || e.key === 'Esc') {
        const wrapper = document.getElementById('mapWrapper');
        if (wrapper && wrapper.classList.contains('map-fullscreen')) {
          MapManager.toggleFullScreen();
        }
        if (state.brushBaseId) {
          desativarPincel();
        }
        closeAllOpenModals();
      }
    });

    // Fechar modais ao clicar fora (no fundo escuro do overlay)
    document.querySelectorAll('#modalAjuda, #modalMarcas, #modalAlterarCor, #modalLimparDados, #modalConfiguracoes').forEach(overlay => {
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
          overlay.classList.add('hidden');
        }
      });
    });

    // Busca Rápida na Tabela
    document.getElementById('inputBuscaTabela').addEventListener('input', renderTabela);

    // Modal de Alteração de Cor do Representante (Design Não-Sensível e Seguro)
    document.getElementById('btnFecharModalCor').addEventListener('click', fecharModalAlterarCor);
    document.getElementById('btnCancelarModalCor').addEventListener('click', fecharModalAlterarCor);

    const inputModalCor = document.getElementById('inputModalCor');
    const inputModalHex = document.getElementById('inputModalCorHex');
    const badgePreview = document.getElementById('modalCorPreviewBadge');

    inputModalCor.addEventListener('input', (e) => {
      const val = e.target.value.toUpperCase();
      inputModalHex.value = val;
      badgePreview.style.backgroundColor = val;
    });

    inputModalHex.addEventListener('input', (e) => {
      let val = e.target.value.trim();
      if (!val.startsWith('#')) val = '#' + val;
      if (/^#[0-9A-F]{6}$/i.test(val)) {
        inputModalCor.value = val;
        badgePreview.style.backgroundColor = val;
      }
    });

    document.getElementById('btnModalCorAleatoria').addEventListener('click', () => {
      const nova = getRandomColor();
      inputModalCor.value = nova;
      inputModalHex.value = nova;
      badgePreview.style.backgroundColor = nova;
    });

    document.getElementById('btnSalvarModalCor').addEventListener('click', () => {
      if (!repSelecionadoParaCor) return;
      const inputNome = document.getElementById('inputModalNomeRep');
      const novoNome = inputNome ? inputNome.value.trim() : repSelecionadoParaCor;

      if (!novoNome) {
        showToast(t('toast_nome_vazio'), 'warning');
        if (inputNome) inputNome.focus();
        return;
      }

      const corFinal = inputModalCor.value.toUpperCase();
      atualizarRepresentanteCompleto(repSelecionadoParaCor, novoNome, corFinal);
      fecharModalAlterarCor();
    });

    const inputModalNome = document.getElementById('inputModalNomeRep');
    if (inputModalNome) {
      inputModalNome.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          document.getElementById('btnSalvarModalCor').click();
        }
      });
    }

    // Delegar cliques para abrir o modal de cor a partir do Mapa ou da Tabela
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('.btn-abrir-modal-cor');
      if (btn) {
        e.preventDefault();
        e.stopPropagation();
        const repName = btn.dataset.rep;
        const cor = btn.dataset.cor;
        abrirModalAlterarCor(repName, cor);
      }
    });

    // Padronização do título da aba do navegador (mantém sempre o nome oficial limpo)
    document.title = t('page_title');

    // Aviso inteligente ao sair: apenas se houver alterações pendentes ainda não gravadas no IndexedDB
    window.addEventListener('beforeunload', (e) => {
      if (window.StorageManager && window.StorageManager.hasUnsavedChanges()) {
        window.StorageManager.flushPendingSave();
        e.preventDefault();
        e.returnValue = 'Existem alterações pendentes de salvamento.';
        return e.returnValue;
      }
    });

    // Importação em Massa: Baixar Modelo
    document.getElementById('btnBaixarModelo').addEventListener('click', baixarPlanilhaModelo);

    // Importação em Massa: Upload de Arquivo
    const inputFile = document.getElementById('inputFilePlanilha');
    const dropZone = document.getElementById('dropZonePlanilha');

    dropZone.addEventListener('click', () => inputFile.click());

    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.classList.add('border-indigo-600', 'bg-indigo-50');
    });

    dropZone.addEventListener('dragleave', () => {
      dropZone.classList.remove('border-indigo-600', 'bg-indigo-50');
    });

    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('border-indigo-600', 'bg-indigo-50');
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        processarPlanilhaUpload(e.dataTransfer.files[0]);
      }
    });

    inputFile.addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length > 0) {
        processarPlanilhaUpload(e.target.files[0]);
        inputFile.value = '';
      }
    });

    // 4 Botões Independentes de Exportação (Imagem, PDF, Excel, Pacote .ZIP)
    const btnImg = document.getElementById('btnBaixarImagem');
    const btnPdf = document.getElementById('btnBaixarPdf');
    const btnExcel = document.getElementById('btnBaixarExcel');
    const btnZip = document.getElementById('btnBaixarPacote');

    if (btnImg) btnImg.addEventListener('click', baixarApenasImagem);
    if (btnPdf) btnPdf.addEventListener('click', baixarApenasPdf);
    if (btnExcel) btnExcel.addEventListener('click', baixarApenasExcel);
    if (btnZip) btnZip.addEventListener('click', baixarPacoteFinal);

    // Botão e Modal de Limpar Dados Salvos (Novo Trabalho)
    const btnLimpar = document.getElementById('btnLimparDados');
    const modalLimpar = document.getElementById('modalLimparDados');
    const btnFecharLimpar = document.getElementById('btnFecharModalLimpar');
    const btnCancelarLimpar = document.getElementById('btnCancelarModalLimpar');
    const btnConfirmarLimpar = document.getElementById('btnConfirmarLimparDados');

    if (btnLimpar && modalLimpar) {
      btnLimpar.addEventListener('click', () => {
        modalLimpar.classList.remove('hidden');
      });
    }
    if (btnFecharLimpar && modalLimpar) {
      btnFecharLimpar.addEventListener('click', () => modalLimpar.classList.add('hidden'));
    }
    if (btnCancelarLimpar && modalLimpar) {
      btnCancelarLimpar.addEventListener('click', () => modalLimpar.classList.add('hidden'));
    }
    if (btnConfirmarLimpar) {
      btnConfirmarLimpar.addEventListener('click', limparTrabalhoCompleto);
    }

    // Modal de Gerenciar Nomes das Marcas
    const btnGerenciarMarcas = document.getElementById('btnGerenciarMarcas');
    const modalMarcas = document.getElementById('modalMarcas');
    const btnFecharModalMarcas = document.getElementById('btnFecharModalMarcas');
    const btnSalvarNomesMarcas = document.getElementById('btnSalvarNomesMarcas');

    if (btnGerenciarMarcas && modalMarcas) {
      btnGerenciarMarcas.addEventListener('click', () => {
        state.marcas.forEach(m => {
          const inp = document.getElementById(`inputNomeMarca${m.id}`);
          if (inp) inp.value = m.nome;
        });
        modalMarcas.classList.remove('hidden');
      });

      btnFecharModalMarcas.addEventListener('click', () => {
        modalMarcas.classList.add('hidden');
      });

      btnSalvarNomesMarcas.addEventListener('click', () => {
        state.marcas.forEach(m => {
          const inp = document.getElementById(`inputNomeMarca${m.id}`);
          if (inp && inp.value.trim()) {
            m.nome = inp.value.trim();
          }
        });

        state.itensCadastrados.forEach(it => {
          const marcaObj = state.marcas.find(m => m.id === Number(it.marcaId));
          if (marcaObj) it.marcaNome = marcaObj.nome;
        });

        const cidadesUnicas = new Set(state.itensCadastrados.map(it => String(it.municipioId)));
        cidadesUnicas.forEach(mId => {
          const itensDaCidade = state.itensCadastrados.filter(it => String(it.municipioId) === mId);
          MapManager.syncMunicipalityLayer(mId, null, itensDaCidade);
        });

        const selectMun = document.getElementById('selectMunicipio');
        renderSelectMarcas(selectMun ? selectMun.value : null);
        renderTabela();
        persistState();
        modalMarcas.classList.add('hidden');
        showToast(t('toast_marcas_ok'), 'success');
      });
    }
  }

  /**
   * Carrega os Estados da Federação via IBGEService
   */
  async function carregarEstados() {
    const select = document.getElementById('selectEstado');
    const selectSug = document.getElementById('selectEstadoSug');
    try {
      const estados = await IBGEService.getEstados();
      state.estados = estados;

      [select, selectSug].forEach(sel => {
        if (!sel) return;
        sel.innerHTML = `<option value="">${t('opt_selecione_estado')}</option>`;
        estados.forEach(uf => {
          const opt = document.createElement('option');
          opt.value = uf.id;
          opt.dataset.sigla = uf.sigla;
          opt.dataset.nome = uf.nome;
          opt.textContent = `${formatGeo(uf.nome)} (${uf.sigla})`;
          sel.appendChild(opt);
        });
      });
    } catch (err) {
      console.error(err);
      [select, selectSug].forEach(sel => {
        if (sel) sel.innerHTML = `<option value="">${t('opt_erro_estados')}</option>`;
      });
      showToast(t('toast_erro_estados'), 'error');
    }
  }

  /**
   * Ação ao trocar o Estado selecionado
   */
  async function onEstadoChange(estadoId, skipSave = false) {
    const selectEstado = document.getElementById('selectEstado');
    const selectEstadoSug = document.getElementById('selectEstadoSug');
    const selectMunicipio = document.getElementById('selectMunicipio');
    const selectCidadeBase = document.getElementById('selectCidadeBase');
    const labelTotal = document.getElementById('labelTotalMunicipios');
    const infoModelo = document.getElementById('infoModeloEstado');

    const mudouEstado = !state.estadoSelecionado || String(state.estadoSelecionado.id) !== String(estadoId || '');

    if (selectEstado && String(selectEstado.value) !== String(estadoId || '')) {
      selectEstado.value = estadoId || '';
    }
    if (selectEstadoSug && String(selectEstadoSug.value) !== String(estadoId || '')) {
      selectEstadoSug.value = estadoId || '';
    }

    if (mudouEstado) {
      state.basesSugestao = [];
      desativarPincel();
      MapManager.clearBaseMarkers();
      renderListaBases();
      renderBrushPills();
    }

    MapManager.clearPreview();
    MapManager.clearStateHighlight();
    state.previewGeoJson = null;

    if (!estadoId) {
      state.estadoSelecionado = null;
      state.municipiosAtuais = [];
      state.estadoBounds = null;
      selectMunicipio.innerHTML = `<option value="">${t('opt_selecione_estado_primeiro')}</option>`;
      selectMunicipio.disabled = true;
      if (selectCidadeBase) {
        selectCidadeBase.innerHTML = `<option value="">${t('opt_selecione_estado_primeiro')}</option>`;
        selectCidadeBase.disabled = true;
      }
      labelTotal.textContent = '';
      infoModelo.textContent = t('info_nenhum_estado');
      MapManager.resetToBrasil();
      renderSelectMarcas(null);
      atualizarResumoLateral();
      if (!skipSave) persistState();
      return;
    }

    const uf = state.estados.find(e => String(e.id) === String(estadoId));
    if (!uf) return;
    state.estadoSelecionado = uf;
    infoModelo.textContent = t('info_estado_selecionado', { nome: formatGeo(uf.nome), sigla: uf.sigla });
    if (!skipSave) persistState();

    const bounds = IBGEService.getEstadoBounds(uf.sigla);
    if (bounds) {
      state.estadoBounds = bounds;
      MapManager.fitToBounds(bounds);
    }

    selectMunicipio.disabled = true;
    selectMunicipio.innerHTML = `<option value="">${t('opt_carregando_municipios')}</option>`;
    if (selectCidadeBase) {
      selectCidadeBase.disabled = true;
      selectCidadeBase.innerHTML = `<option value="">${t('opt_carregando_municipios')}</option>`;
    }
    labelTotal.textContent = t('label_carregando_malhas');

    try {
      const municipios = await IBGEService.getMunicipios(uf.id);
      state.municipiosAtuais = municipios;
      atualizarSelectMunicipios();
      atualizarSelectCidadeBase();
      labelTotal.textContent = t('label_qtd_municipios', { n: municipios.length });

      const municipiosMap = new Map();
      municipios.forEach(m => municipiosMap.set(String(m.id), m.nome));

      const [malhaEstado, malhaMunicipios] = await Promise.all([
        IBGEService.getMalhaEstado(uf.sigla).catch(e => {
          console.warn('Falha contorno estado:', e);
          return null;
        }),
        IBGEService.getMalhaMunicipiosEstado(uf.sigla).catch(e => {
          console.warn('Falha divisão municípios:', e);
          return null;
        })
      ]);

      state.malhaEstado = malhaEstado;
      state.malhaMunicipios = malhaMunicipios;

      MapManager.setStateHighlight(malhaEstado, malhaMunicipios, municipiosMap, (clickedMunicipioId) => {
        if (!clickedMunicipioId) return;
        if (state.abaAtiva === 'sugestoes') {
          if (state.brushBaseId) {
            aplicarPincelNaCidade(clickedMunicipioId);
          } else {
            const selBase = document.getElementById('selectCidadeBase');
            if (selBase) {
              selBase.value = clickedMunicipioId;
              const inpRep = document.getElementById('inputRepBase');
              if (inpRep && !inpRep.value.trim()) inpRep.focus();
            }
          }
          return;
        }
        if (selectMunicipio) {
          selectMunicipio.value = clickedMunicipioId;
          onMunicipioChange(clickedMunicipioId);
        }
      });

      syncBaseMarkersOnMap();

    } catch (err) {
      console.error(err);
      selectMunicipio.innerHTML = `<option value="">${t('opt_erro_municipios')}</option>`;
      if (selectCidadeBase) {
        selectCidadeBase.innerHTML = `<option value="">${t('opt_erro_municipios')}</option>`;
      }
      showToast(t('toast_erro_ibge_uf'), 'error');
    } finally {
      selectMunicipio.disabled = false;
      if (selectCidadeBase) selectCidadeBase.disabled = false;
    }
  }

  function atualizarSelectMunicipios() {
    const select = document.getElementById('selectMunicipio');
    const valorAnterior = select.value;
    select.innerHTML = `<option value="">${t('opt_selecione_municipio')}</option>`;

    const contagemPorCidade = new Map();
    state.itensCadastrados.forEach(it => {
      const key = String(it.municipioId);
      contagemPorCidade.set(key, (contagemPorCidade.get(key) || 0) + 1);
    });

    state.municipiosAtuais.forEach(m => {
      const opt = document.createElement('option');
      const mId = String(m.id);
      opt.value = m.id;
      opt.dataset.nome = m.nome;

      const nomeExibicao = formatGeo(m.nome);
      const qtdMarcas = contagemPorCidade.get(mId) || 0;
      if (qtdMarcas >= 6) {
        opt.disabled = true;
        opt.textContent = t('opt_cidade_esgotada', { nome: nomeExibicao });
      } else if (qtdMarcas > 0) {
        opt.textContent = t('opt_cidade_parcial', { nome: nomeExibicao, n: qtdMarcas });
      } else {
        opt.textContent = nomeExibicao;
      }
      select.appendChild(opt);
    });

    if (valorAnterior && (contagemPorCidade.get(String(valorAnterior)) || 0) < 6) {
      select.value = valorAnterior;
    }

    renderSelectMarcas(select.value);
    atualizarResumoLateral();
  }

  /**
   * Atualiza as informações do rodapé do card lateral com o resumo territorial
   */
  function atualizarResumoLateral() {
    const cardEstadoAtivo = document.getElementById('cardEstadoAtivo');
    const cardCidadesAtivas = document.getElementById('cardCidadesAtivas');
    const cardCidadesDisponiveis = document.getElementById('cardCidadesDisponiveis');

    if (!cardEstadoAtivo) return;

    if (state.estadoSelecionado) {
      cardEstadoAtivo.textContent = `${formatGeo(state.estadoSelecionado.nome)} (${state.estadoSelecionado.sigla})`;
      const totalDoEstado = state.municipiosAtuais ? state.municipiosAtuais.length : 0;
      const cadastradasNoEstado = new Set(
        state.itensCadastrados
          .filter(it => it.estadoSigla === state.estadoSelecionado.sigla)
          .map(it => String(it.municipioId))
      ).size;

      if (cardCidadesAtivas) {
        cardCidadesAtivas.textContent = t(cadastradasNoEstado === 1 ? 'summary_cadastrada_one' : 'summary_cadastrada_other', { n: cadastradasNoEstado });
      }
      if (cardCidadesDisponiveis) {
        const livres = Math.max(0, totalDoEstado - cadastradasNoEstado);
        cardCidadesDisponiveis.textContent = totalDoEstado > 0 ? t('summary_disponiveis', { livres, total: totalDoEstado }) : '-';
      }
    } else {
      cardEstadoAtivo.textContent = t('summary_nenhum_selecionado');
      if (cardCidadesAtivas) {
        const total = new Set(state.itensCadastrados.map(it => String(it.municipioId))).size;
        cardCidadesAtivas.textContent = t(total === 1 ? 'summary_cidade_cadastrada_one' : 'summary_cidade_cadastrada_other', { n: total });
      }
      if (cardCidadesDisponiveis) {
        cardCidadesDisponiveis.textContent = '-';
      }
    }
  }

  async function onMunicipioChange(municipioId) {
    MapManager.clearPreview();
    state.previewGeoJson = null;

    renderSelectMarcas(municipioId);

    const helper = document.getElementById('helperMunicipio');
    if (!municipioId) {
      helper.classList.add('hidden');
      return;
    }

    helper.classList.remove('hidden');

    try {
      let geoJson = null;
      if (state.malhaMunicipios && Array.isArray(state.malhaMunicipios.features)) {
        geoJson = state.malhaMunicipios.features.find(f => 
          String(f.id) === String(municipioId) ||
          (f.properties && String(f.properties.codarea) === String(municipioId))
        );
      }
      if (!geoJson) {
        geoJson = await IBGEService.getMalhaMunicipio(municipioId);
      }
      state.previewGeoJson = geoJson;
      MapManager.showPreview(geoJson);
    } catch (err) {
      console.error(err);
      showToast(t('toast_erro_contorno'), 'warning');
    } finally {
      helper.classList.add('hidden');
    }
  }

  async function salvarRepresentanteManual() {
    const selectEstado = document.getElementById('selectEstado');
    const selectMunicipio = document.getElementById('selectMunicipio');
    const selectMarca = document.getElementById('selectMarca');
    const inputRep = document.getElementById('inputRepresentante');
    const inputCor = document.getElementById('inputCor');

    const estadoId = selectEstado.value;
    const municipioId = selectMunicipio.value;
    const marcaId = Number(selectMarca.value);
    const nome = inputRep.value.trim();
    const cor = inputCor.value.toUpperCase();

    if (!estadoId) {
      showToast(t('toast_sel_estado'), 'warning');
      return;
    }
    if (!municipioId) {
      showToast(t('toast_sel_municipio'), 'warning');
      return;
    }
    if (!marcaId) {
      showToast(t('toast_sel_marca'), 'warning');
      return;
    }
    if (!nome) {
      showToast(t('toast_digite_rep'), 'warning');
      inputRep.focus();
      return;
    }

    const marcaJaExiste = state.itensCadastrados.some(
      it => String(it.municipioId) === String(municipioId) && Number(it.marcaId) === marcaId
    );
    if (marcaJaExiste) {
      showToast(t('toast_marca_existe'), 'warning');
      return;
    }

    const totalNestaCidade = state.itensCadastrados.filter(
      it => String(it.municipioId) === String(municipioId)
    ).length;
    if (totalNestaCidade >= 6) {
      showToast(t('toast_limite_marcas'), 'warning');
      return;
    }

    const optUf = selectEstado.options[selectEstado.selectedIndex];
    const optMun = selectMunicipio.options[selectMunicipio.selectedIndex];
    const optMarca = selectMarca.options[selectMarca.selectedIndex];
    const municipioNome = optMun.dataset.nome || optMun.textContent.split(' (')[0].trim();
    const marcaNome = optMarca.dataset.nome || optMarca.textContent.split(' (')[0].trim();

    let geoJson = state.previewGeoJson;
    if (!geoJson && state.malhaMunicipios && Array.isArray(state.malhaMunicipios.features)) {
      geoJson = state.malhaMunicipios.features.find(f => 
        String(f.id) === String(municipioId) ||
        (f.properties && String(f.properties.codarea) === String(municipioId))
      );
    }
    if (!geoJson) {
      try {
        geoJson = await IBGEService.getMalhaMunicipio(municipioId);
      } catch (e) {
        showToast(t('toast_erro_malha'), 'error');
        return;
      }
    }

    MapManager.clearPreview();
    state.previewGeoJson = null;

    sincronizarCorRepresentante(nome, cor);

    const seqId = state.nextSeqId++;
    const item = {
      id: 'rep_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
      seqId: seqId,
      estadoId: optUf.value,
      estadoSigla: optUf.dataset.sigla,
      estadoNome: optUf.dataset.nome,
      municipioId: municipioId,
      municipioNome: municipioNome,
      marcaId: marcaId,
      marcaNome: marcaNome,
      representante: nome,
      cor: cor,
      geoJson: geoJson
    };

    state.itensCadastrados.unshift(item);

    const itensDestaCidade = state.itensCadastrados.filter(it => String(it.municipioId) === String(municipioId));
    MapManager.syncMunicipalityLayer(municipioId, geoJson, itensDestaCidade);

    atualizarSelectMunicipios();
    renderTabela();
    atualizarMetricas();
    atualizarResumoLateral();
    persistState();

    selectMunicipio.value = '';
    renderSelectMarcas(null);
    setCorAtual(getRandomColor());

    if (state.estadoBounds) {
      MapManager.fitToBounds(state.estadoBounds);
    }
  }

  // 12 cores recomendadas vibrantes e corporativas para toque rápido
  const CORES_RECOMENDADAS = [
    '#2563EB', '#059669', '#DC2626', '#D97706',
    '#0891B2', '#4F46E5', '#DB2777', '#EA580C',
    '#0D9488', '#65A30D', '#7C3AED', '#334155'
  ];

  let repSelecionadoParaCor = null;

  function abrirModalAlterarCor(nomeRep, corAtual) {
    if (!nomeRep) return;
    repSelecionadoParaCor = nomeRep;

    const modal = document.getElementById('modalAlterarCor');
    const txtSub = document.getElementById('modalCorNomeRep');
    const inputNome = document.getElementById('inputModalNomeRep');
    const infoCidades = document.getElementById('modalQtdCidadesInfo');
    const badge = document.getElementById('modalCorPreviewBadge');
    const inputCor = document.getElementById('inputModalCor');
    const inputHex = document.getElementById('inputModalCorHex');
    const paleta = document.getElementById('modalCorPaletaPredefinida');

    const totalCidades = new Set(
      state.itensCadastrados
        .filter(it => it.representante.trim().toLowerCase() === nomeRep.trim().toLowerCase())
        .map(it => String(it.municipioId))
    ).size;

    if (inputNome) {
      inputNome.value = nomeRep;
    }
    if (txtSub) {
      txtSub.textContent = t('modal_cor_sub_atual', { nome: nomeRep });
    }
    if (infoCidades) {
      infoCidades.textContent = t(totalCidades === 1 ? 'modal_cor_info_one' : 'modal_cor_info_other', { n: totalCidades });
    }

    const corInicial = (corAtual && corAtual.startsWith('#')) ? corAtual.toUpperCase() : '#2563EB';
    inputCor.value = corInicial;
    inputHex.value = corInicial;
    badge.style.backgroundColor = corInicial;

    paleta.innerHTML = '';
    CORES_RECOMENDADAS.forEach(c => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'w-9 h-9 rounded-xl border border-gray-300 shadow-xs transition-transform hover:scale-110 active:scale-95 focus:outline-none';
      btn.style.backgroundColor = c;
      btn.title = c;
      btn.addEventListener('click', () => {
        inputCor.value = c;
        inputHex.value = c.toUpperCase();
        badge.style.backgroundColor = c;
      });
      paleta.appendChild(btn);
    });

    modal.classList.remove('hidden');
    if (inputNome) {
      setTimeout(() => inputNome.focus(), 80);
    }
  }

  function atualizarDatalist() {
    const datalist = document.getElementById('datalistRepresentantes');
    if (!datalist) return;
    datalist.innerHTML = '';
    const repsUnicos = [...new Set(state.itensCadastrados.map(it => (it.representante || '').trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'pt-BR'));
    repsUnicos.forEach(rep => {
      const opt = document.createElement('option');
      opt.value = rep;
      datalist.appendChild(opt);
    });
  }

  function atualizarRepresentanteCompleto(nomeAntigo, novoNome, novaCor) {
    if (!nomeAntigo || !novoNome) return;
    const antigoLower = nomeAntigo.trim().toLowerCase();
    const nomeLimpo = novoNome.trim();
    const corLimpa = (novaCor && novaCor.startsWith('#')) ? novaCor.toUpperCase() : '#2563EB';

    let atualizados = 0;
    const cidadesAfetadas = new Set();

    state.itensCadastrados.forEach(it => {
      if (it.representante.trim().toLowerCase() === antigoLower) {
        it.representante = nomeLimpo;
        it.cor = corLimpa;
        cidadesAfetadas.add(String(it.municipioId));
        atualizados++;
      }
    });

    if (atualizados > 0) {
      if (state.representantesExistentes) {
        state.representantesExistentes.delete(nomeAntigo.trim());
        state.representantesExistentes.add(nomeLimpo);
      }
      atualizarDatalist();

      cidadesAfetadas.forEach(mId => {
        const itensDaCidade = state.itensCadastrados.filter(it => String(it.municipioId) === mId);
        MapManager.syncMunicipalityLayer(mId, null, itensDaCidade);
      });

      const inputRep = document.getElementById('inputRepresentante');
      if (inputRep && inputRep.value.trim().toLowerCase() === antigoLower) {
        inputRep.value = nomeLimpo;
        setCorAtual(corLimpa);
      }

      renderTabela();
      atualizarResumoLateral();
      atualizarMetricas();
      persistState();

      showToast(
        t(cidadesAfetadas.size === 1 ? 'toast_rep_atualizado_one' : 'toast_rep_atualizado_other', {
          nome: nomeLimpo,
          n: cidadesAfetadas.size
        }),
        'success'
      );
    }
  }

  function fecharModalAlterarCor() {
    const modal = document.getElementById('modalAlterarCor');
    if (modal) modal.classList.add('hidden');
    repSelecionadoParaCor = null;
  }

  function sincronizarCorRepresentante(nomeRep, novaCor) {
    const nomeLower = nomeRep.trim().toLowerCase();
    let atualizados = 0;
    const cidadesAfetadas = new Set();

    state.itensCadastrados.forEach(it => {
      if (it.representante.trim().toLowerCase() === nomeLower && it.cor !== novaCor) {
        it.cor = novaCor;
        cidadesAfetadas.add(String(it.municipioId));
        atualizados++;
      }
    });

    if (atualizados > 0) {
      cidadesAfetadas.forEach(mId => {
        const itensDaCidade = state.itensCadastrados.filter(it => String(it.municipioId) === mId);
        MapManager.syncMunicipalityLayer(mId, null, itensDaCidade);
      });
      renderTabela();
      persistState();
    }
  }

  function alterarCorRepresentante(nomeRep, novaCor) {
    if (!nomeRep || !novaCor) return;
    sincronizarCorRepresentante(nomeRep, novaCor);
    const inputRep = document.getElementById('inputRepresentante');
    if (inputRep && inputRep.value.trim().toLowerCase() === nomeRep.trim().toLowerCase()) {
      setCorAtual(novaCor);
    }
  }

  function renderTabela() {
    const tbody = document.getElementById('tabelaCorpo');
    const badgeCount = document.getElementById('badgeTableCount');
    const termo = (document.getElementById('inputBuscaTabela').value || '').trim().toLowerCase();

    let itens = state.itensCadastrados;
    if (termo) {
      const strip = (window.SettingsManager && window.SettingsManager.stripSpecialChars)
        ? window.SettingsManager.stripSpecialChars
        : (s => s);
      const termoNorm = strip(termo).toLowerCase();
      itens = itens.filter(it =>
        it.municipioNome.toLowerCase().includes(termo) ||
        strip(it.municipioNome).toLowerCase().includes(termoNorm) ||
        it.representante.toLowerCase().includes(termo) ||
        it.marcaNome.toLowerCase().includes(termo) ||
        it.estadoSigla.toLowerCase().includes(termo) ||
        String(it.seqId).includes(termo)
      );
    }

    const totalLen = state.itensCadastrados.length;
    badgeCount.textContent = t(totalLen === 1 ? 'table_count_one' : 'table_count_other', { n: totalLen });
    atualizarResumoLateral();
    atualizarDatalist();

    if (itens.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" class="py-10 text-center text-gray-500 font-medium">
            ${totalLen === 0 ? t('table_empty_no_items') : t('table_empty_no_results')}
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = '';

    itens.forEach(item => {
      const tr = document.createElement('tr');
      tr.className = 'hover:bg-gray-50 transition-colors border-b border-gray-100';
      const editTitle = t('title_editar_rep', { nome: escapeHtml(item.representante) });

      tr.innerHTML = `
        <td class="py-3 px-4 text-center font-bold text-black whitespace-nowrap">
          <span class="inline-flex items-center justify-center px-2 py-0.5 rounded text-xs font-mono font-bold bg-gray-100 text-black border border-gray-300 whitespace-nowrap">
            Nº ${item.seqId}
          </span>
        </td>
        <td class="py-3 px-4 text-center whitespace-nowrap">
          <button type="button" class="btn-abrir-modal-cor inline-flex items-center justify-center space-x-2 py-1 px-2.5 rounded-lg hover:bg-purple-50 border border-gray-300 hover:border-purple-600 transition-all group" data-rep="${escapeHtml(item.representante)}" data-cor="${item.cor}" title="${editTitle}">
            <div class="w-5 h-5 rounded-md shadow-xs border border-black/20 flex-shrink-0 transition-transform group-hover:scale-110" style="background-color: ${item.cor};"></div>
            <span class="text-xs font-mono uppercase text-black font-bold">${item.cor}</span>
          </button>
        </td>
        <td class="py-3 px-4 text-center whitespace-nowrap">
          <span class="px-2 py-0.5 rounded text-xs font-bold bg-purple-100 text-purple-900 border border-purple-200">
            ${item.estadoSigla}
          </span>
        </td>
        <td class="py-3 px-4 font-bold text-black">
          ${escapeHtml(formatGeo(item.municipioNome))}
        </td>
        <td class="py-3 px-4 text-center whitespace-nowrap">
          <span class="rep-brand-badge brand-${item.marcaId}">
            ${escapeHtml(item.marcaNome)}
          </span>
        </td>
        <td class="py-3 px-4 font-semibold text-black">
          <div class="flex items-center gap-2 max-w-[230px] overflow-hidden">
            <span class="w-3 h-3 rounded-full border border-gray-400 flex-shrink-0" style="background-color: ${item.cor};"></span>
            <span class="truncate">${escapeHtml(item.representante)}</span>
          </div>
        </td>
        <td class="py-3 px-4 text-center whitespace-nowrap">
          <div class="flex items-center justify-center space-x-1.5">
            <button type="button" class="btn-abrir-modal-cor text-gray-500 hover:text-purple-700 p-1.5 hover:bg-purple-100 rounded-md transition-colors" data-rep="${escapeHtml(item.representante)}" data-cor="${item.cor}" title="${editTitle}">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" /></svg>
            </button>
            <button data-id="${item.id}" class="btn-focar text-purple-700 hover:text-purple-900 p-1.5 hover:bg-purple-100 rounded-md transition-colors" title="${t('title_focar_mapa')}">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" /><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
            </button>
            <button data-id="${item.id}" class="btn-remover btn-danger-icon p-1.5 rounded-md transition-colors" title="${t('title_remover_registro')}">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
            </button>
          </div>
        </td>
      `;

      tbody.appendChild(tr);
    });

    tbody.querySelectorAll('.btn-remover').forEach(btn => {
      btn.addEventListener('click', (e) => {
        removerItem(e.currentTarget.dataset.id);
      });
    });

    tbody.querySelectorAll('.btn-focar').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const id = e.currentTarget.dataset.id;
        const item = state.itensCadastrados.find(it => it.id === id);
        if (item) {
          const entry = MapManager.getCityLayer(item.municipioId);
          if (entry && entry.layer) {
            const map = MapManager.getMapInstance();
            map.fitBounds(entry.layer.getBounds(), { maxZoom: 12, padding: [50, 50] });
            const mIdStr = String(item.municipioId);
            const itensDaCidade = state.itensCadastrados.filter(it => String(it.municipioId) === mIdStr);
            entry.layer.setStyle({ weight: 4, color: '#FFFFFF' });
            MapManager.syncMunicipalityLayer(mIdStr, null, itensDaCidade);
          }
        }
      });
    });
  }

  function removerItem(id) {
    const index = state.itensCadastrados.findIndex(it => it.id === id);
    if (index === -1) return;

    const item = state.itensCadastrados[index];
    const mId = String(item.municipioId);

    state.itensCadastrados.splice(index, 1);

    const itensRestantesDaCidade = state.itensCadastrados.filter(it => String(it.municipioId) === mId);
    MapManager.syncMunicipalityLayer(mId, null, itensRestantesDaCidade);

    atualizarSelectMunicipios();
    renderTabela();
    atualizarMetricas();
    atualizarResumoLateral();
    persistState();
  }

  function atualizarMetricas() {
    document.getElementById('metricTotalCidades').textContent = new Set(
      state.itensCadastrados.map(it => String(it.municipioId))
    ).size;
    const reps = new Set(state.itensCadastrados.map(it => it.representante.trim().toLowerCase())).size;
    document.getElementById('metricTotalReps').textContent = reps;
  }

  function baixarPlanilhaModelo() {
    if (!state.estadoSelecionado) {
      showToast(t('toast_sel_estado_modelo'), 'warning');
      return;
    }
    if (!state.municipiosAtuais || state.municipiosAtuais.length === 0) {
      showToast(t('toast_aguarde_municipios'), 'warning');
      return;
    }

    try {
      ExcelManager.downloadTemplate(
        state.estadoSelecionado.sigla,
        state.municipiosAtuais,
        state.marcas
      );
      showToast(t('toast_modelo_baixado', { n: state.municipiosAtuais.length }), 'success');
    } catch (e) {
      showToast(e.message, 'error');
    }
  }

  async function processarPlanilhaUpload(file) {
    if (!file.name.match(/\.(xlsx|xls)$/i)) {
      showToast(t('toast_arq_invalido'), 'error');
      return;
    }

    try {
      const rows = await ExcelManager.readImportFile(file);
      if (rows.length === 0) {
        showToast(t('toast_planilha_vazia'), 'warning');
        return;
      }
      await executarImportacaoEmLote(rows);
    } catch (err) {
      console.error(err);
      showToast(t('toast_erro_planilha') + err.message, 'error');
    }
  }

  async function executarImportacaoEmLote(rows) {
    const modal = document.getElementById('modalProgresso');
    const txtProgresso = document.getElementById('modalProgressoTexto');
    const pctProgresso = document.getElementById('modalProgressoPorcentagem');
    const barraProgresso = document.getElementById('modalProgressoBarra');

    modal.classList.remove('hidden');

    const total = rows.length;
    let concluidos = 0;
    let adicionados = 0;
    let erros = 0;

    const coresReps = new Map();
    state.itensCadastrados.forEach(it => {
      coresReps.set(it.representante.trim().toLowerCase(), it.cor);
    });

    const cidadesModificadas = new Set();
    const batchSize = 4;

    for (let i = 0; i < total; i += batchSize) {
      const lote = rows.slice(i, i + batchSize);

      await Promise.all(lote.map(async (row) => {
        const idIbge = String(row['ID IBGE'] || row['ID'] || row['IBGE'] || row['id_ibge'] || row['Codigo']).trim();
        const nomeRep = String(row['Representante'] || row['representante'] || row['REPRESENTANTE']).trim();
        const nomeMun = String(row['Município'] || row['Municipio'] || row['municipio'] || 'Município').trim();
        const siglaUf = String(row['Estado'] || row['UF'] || row['uf'] || (state.estadoSelecionado ? state.estadoSelecionado.sigla : 'BR')).trim();
        let nomeMarca = String(row['Marca'] || row['marca'] || row['MARCA'] || '').trim();
        let corHex = String(row['Cor Hex'] || row['Cor'] || row['cor'] || '').trim().toUpperCase();

        try {
          let marcaObj = null;
          if (nomeMarca) {
            marcaObj = state.marcas.find(m => m.nome.toLowerCase() === nomeMarca.toLowerCase());
          }
          if (!marcaObj) {
            const marcasUsadas = new Set(
              state.itensCadastrados.filter(it => String(it.municipioId) === idIbge).map(it => it.marcaId)
            );
            marcaObj = state.marcas.find(m => !marcasUsadas.has(m.id)) || state.marcas[0];
          }

          const idxAntigo = state.itensCadastrados.findIndex(
            it => String(it.municipioId) === idIbge && it.marcaId === marcaObj.id
          );
          if (idxAntigo !== -1) {
            state.itensCadastrados.splice(idxAntigo, 1);
          }

          const qtdAtual = state.itensCadastrados.filter(it => String(it.municipioId) === idIbge).length;
          if (qtdAtual >= 6) {
            return;
          }

          const repKey = nomeRep.toLowerCase();
          if (!corHex || !/^#[0-9A-F]{6}$/i.test(corHex)) {
            if (coresReps.has(repKey)) {
              corHex = coresReps.get(repKey);
            } else {
              corHex = getRandomColor();
              coresReps.set(repKey, corHex);
            }
          } else {
            coresReps.set(repKey, corHex);
            sincronizarCorRepresentante(nomeRep, corHex);
          }

          const geoJson = await IBGEService.getMalhaMunicipio(idIbge);
          if (!geoJson) throw new Error('Malha vazia');

          const seqId = state.nextSeqId++;
          const item = {
            id: 'rep_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
            seqId: seqId,
            estadoId: '',
            estadoSigla: siglaUf,
            estadoNome: '',
            municipioId: idIbge,
            municipioNome: nomeMun,
            marcaId: marcaObj.id,
            marcaNome: marcaObj.nome,
            representante: nomeRep,
            cor: corHex,
            geoJson: geoJson
          };

          state.itensCadastrados.unshift(item);
          cidadesModificadas.add(idIbge);
          adicionados++;

        } catch (err) {
          console.error(`Erro no município ${idIbge}:`, err);
          erros++;
        } finally {
          concluidos++;
          const pct = Math.round((concluidos / total) * 100);
          txtProgresso.textContent = t('modal_prog_count', { atual: concluidos, total });
          pctProgresso.textContent = `${pct}%`;
          barraProgresso.style.width = `${pct}%`;
        }
      }));
    }

    cidadesModificadas.forEach(mId => {
      const itensDaCidade = state.itensCadastrados.filter(it => String(it.municipioId) === mId);
      const geoJson = itensDaCidade[0] ? itensDaCidade[0].geoJson : null;
      MapManager.syncMunicipalityLayer(mId, geoJson, itensDaCidade);
    });

    modal.classList.add('hidden');

    atualizarSelectMunicipios();
    renderTabela();
    atualizarMetricas();
    atualizarResumoLateral();
    persistState();

    if (state.itensCadastrados.length > 0) {
      MapManager.fitAllRegisteredCities();
    }

    const errPart = erros > 0 ? t('toast_import_err_part', { erros }) : '';
    showToast(t('toast_import_ok', { add: adicionados, err: errPart }), adicionados > 0 ? 'success' : 'warning');
  }

  /**
   * Obtém o Estado alvo e carrega sua malha municipal (mesmo que o combobox esteja em "Nenhum selecionado")
   */
  async function obterContextoParaExportacao() {
    let estadoAlvo = state.estadoSelecionado;
    if (!estadoAlvo && state.itensCadastrados.length > 0) {
      const siglaItem = state.itensCadastrados[0].estadoSigla;
      if (siglaItem) {
        estadoAlvo = state.estados.find(e => e.sigla.toUpperCase() === siglaItem.toUpperCase()) || {
          sigla: siglaItem.toUpperCase(),
          nome: state.itensCadastrados[0].estadoNome || siglaItem.toUpperCase()
        };
      }
    }

    let malha = state.malhaMunicipios;
    if (!malha && estadoAlvo && estadoAlvo.sigla) {
      malha = await IBGEService.getMalhaMunicipiosEstado(estadoAlvo.sigla);
      if (state.estadoSelecionado && state.estadoSelecionado.sigla === estadoAlvo.sigla) {
        state.malhaMunicipios = malha;
      }
    }
    return { malha, estadoAlvo };
  }

  /**
   * 1. Baixar Apenas Imagem (PNG)
   */
  async function baixarApenasImagem() {
    if (state.isExporting) return;
    if (state.itensCadastrados.length === 0) {
      showToast(t('toast_cadastre_antes'), 'warning');
      return;
    }

    state.isExporting = true;
    const btn = document.getElementById('btnBaixarImagem');
    const btnText = document.getElementById('btnBaixarImagemText');

    try {
      if (btn) btn.classList.add('opacity-75', 'cursor-wait');
      if (btnText) btnText.textContent = t('export_img_loading');

      const { malha, estadoAlvo } = await obterContextoParaExportacao();
      const vectorMapResult = await ExcelManager.renderExecutiveVectorMap(
        malha,
        state.itensCadastrados,
        estadoAlvo,
        state.municipiosAtuais,
        { forPdf: false }
      );

      const ufSigla = estadoAlvo ? estadoAlvo.sigla : '';
      ExcelManager.downloadSingleImage(vectorMapResult.blob, ufSigla);
      showToast(t('toast_img_ok'), 'success');
    } catch (err) {
      console.error(err);
      showToast(t('toast_erro_pacote') + err.message, 'error');
    } finally {
      state.isExporting = false;
      if (btnText) btnText.textContent = t('btn_baixar_imagem');
      if (btn) btn.classList.remove('opacity-75', 'cursor-wait');
    }
  }

  /**
   * 2. Baixar Apenas PDF
   */
  async function baixarApenasPdf() {
    if (state.isExporting) return;
    if (state.itensCadastrados.length === 0) {
      showToast(t('toast_cadastre_antes'), 'warning');
      return;
    }

    state.isExporting = true;
    const btn = document.getElementById('btnBaixarPdf');
    const btnText = document.getElementById('btnBaixarPdfText');

    try {
      if (btn) btn.classList.add('opacity-75', 'cursor-wait');
      if (btnText) btnText.textContent = t('export_pdf_loading');

      const { malha, estadoAlvo } = await obterContextoParaExportacao();
      const vectorMapResult = await ExcelManager.renderExecutiveVectorMap(
        malha,
        state.itensCadastrados,
        estadoAlvo,
        state.municipiosAtuais,
        { forPdf: true }
      );

      const pdfBlob = await ExcelManager.generatePdfReport(
        vectorMapResult,
        estadoAlvo,
        state.itensCadastrados,
        state.municipiosAtuais
      );

      const ufSigla = estadoAlvo ? estadoAlvo.sigla : '';
      ExcelManager.downloadSinglePdf(pdfBlob, ufSigla);
      showToast(t('toast_pdf_ok'), 'success');
    } catch (err) {
      console.error(err);
      showToast(t('toast_erro_pacote') + err.message, 'error');
    } finally {
      state.isExporting = false;
      if (btnText) btnText.textContent = t('btn_baixar_pdf');
      if (btn) btn.classList.remove('opacity-75', 'cursor-wait');
    }
  }

  /**
   * 3. Baixar Apenas Planilha Excel (.xlsx)
   */
  async function baixarApenasExcel() {
    if (state.isExporting) return;
    if (state.itensCadastrados.length === 0) {
      showToast(t('toast_cadastre_antes'), 'warning');
      return;
    }

    state.isExporting = true;
    const btn = document.getElementById('btnBaixarExcel');
    const btnText = document.getElementById('btnBaixarExcelText');

    try {
      if (btn) btn.classList.add('opacity-75', 'cursor-wait');
      if (btnText) btnText.textContent = t('export_excel_loading');

      const { estadoAlvo } = await obterContextoParaExportacao();
      const excelBuffer = await ExcelManager.generateStyledExcelBuffer(state.itensCadastrados);
      const ufSigla = estadoAlvo ? estadoAlvo.sigla : '';
      ExcelManager.downloadSingleExcel(excelBuffer, ufSigla);
      showToast(t('toast_excel_ok'), 'success');
    } catch (err) {
      console.error(err);
      showToast(t('toast_erro_pacote') + err.message, 'error');
    } finally {
      state.isExporting = false;
      if (btnText) btnText.textContent = t('btn_baixar_excel');
      if (btn) btn.classList.remove('opacity-75', 'cursor-wait');
    }
  }

  /**
   * 4. Baixar Pacote Final (.zip)
   */
  async function baixarPacoteFinal() {
    if (state.isExporting) return;

    if (state.itensCadastrados.length === 0) {
      showToast(t('toast_cadastre_antes'), 'warning');
      return;
    }

    state.isExporting = true;
    const btn = document.getElementById('btnBaixarPacote');
    const btnText = document.getElementById('btnBaixarPacoteText');

    try {
      btn.classList.add('opacity-75', 'cursor-wait');
      btnText.textContent = t('export_step_1');

      const { malha, estadoAlvo } = await obterContextoParaExportacao();

      const vectorMapForImage = await ExcelManager.renderExecutiveVectorMap(
        malha,
        state.itensCadastrados,
        estadoAlvo,
        state.municipiosAtuais,
        { forPdf: false }
      );

      const vectorMapForPdf = await ExcelManager.renderExecutiveVectorMap(
        malha,
        state.itensCadastrados,
        estadoAlvo,
        state.municipiosAtuais,
        { forPdf: true }
      );

      btnText.textContent = t('export_step_2');
      const excelBuffer = await ExcelManager.generateStyledExcelBuffer(state.itensCadastrados);

      btnText.textContent = t('export_step_3');
      const pdfBlob = await ExcelManager.generatePdfReport(
        vectorMapForPdf,
        estadoAlvo,
        state.itensCadastrados,
        state.municipiosAtuais
      );

      btnText.textContent = t('export_step_4');
      await ExcelManager.downloadZipPackage(vectorMapForImage.blob, excelBuffer, pdfBlob);

      showToast(t('toast_pacote_ok'), 'success');

    } catch (err) {
      console.error(err);
      showToast(t('toast_erro_pacote') + err.message, 'error');
    } finally {
      state.isExporting = false;
      btnText.textContent = t('btn_baixar_pacote');
      btn.classList.remove('opacity-75', 'cursor-wait');
    }
  }

  // =========================================================================
  // MÓDULO: SUGESTÃO AUTOMÁTICA DE DIVISÕES & AJUSTE FINO (PINCEL NO MAPA)
  // =========================================================================

  function atualizarSelectCidadeBase() {
    const select = document.getElementById('selectCidadeBase');
    if (!select) return;
    const prev = select.value;
    select.innerHTML = `<option value="">${t('sug_opt_cidade_base')}</option>`;
    (state.municipiosAtuais || []).forEach(m => {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.dataset.nome = m.nome;
      opt.textContent = formatGeo(m.nome);
      select.appendChild(opt);
    });
    if (prev && state.municipiosAtuais.some(m => String(m.id) === String(prev))) {
      select.value = prev;
    }
  }

  function getMarcaSugSelecionada() {
    const sel = document.getElementById('selectMarcaSug');
    const id = sel ? Number(sel.value) : 1;
    return state.marcas.find(m => m.id === id) || state.marcas[0] || { id: 1, nome: `${t('brand_default_prefix')} 1` };
  }

  function getContagemPorRepNaMarcaAtual() {
    const counts = new Map();
    if (!state.estadoSelecionado) return counts;
    const marca = getMarcaSugSelecionada();
    state.itensCadastrados.forEach(it => {
      if (it.estadoSigla === state.estadoSelecionado.sigla && Number(it.marcaId) === Number(marca.id)) {
        const key = it.representante.trim().toLowerCase();
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    });
    return counts;
  }

  function adicionarBaseSugestao() {
    if (!state.estadoSelecionado) {
      showToast(t('sug_toast_sel_estado'), 'warning');
      return;
    }

    const inputRep = document.getElementById('inputRepBase');
    const selectCidade = document.getElementById('selectCidadeBase');
    const inputCor = document.getElementById('inputCorBase');

    const repNome = inputRep ? inputRep.value.trim() : '';
    const munId = selectCidade ? String(selectCidade.value) : '';
    const cor = (inputCor && inputCor.value ? inputCor.value : SUG_PALETTE[0]).toUpperCase();

    if (!repNome) {
      showToast(t('sug_toast_digite_rep'), 'warning');
      if (inputRep) inputRep.focus();
      return;
    }
    if (!munId) {
      showToast(t('sug_toast_sel_cidade'), 'warning');
      if (selectCidade) selectCidade.focus();
      return;
    }

    const duplicada = state.basesSugestao.some(
      b => String(b.municipioId) === munId || b.representante.trim().toLowerCase() === repNome.toLowerCase()
    );
    if (duplicada) {
      showToast(t('sug_toast_base_duplicada'), 'warning');
      return;
    }

    const munObj = state.municipiosAtuais.find(m => String(m.id) === munId);
    const munNome = munObj ? munObj.nome : (selectCidade.options[selectCidade.selectedIndex]?.dataset.nome || munId);

    state.basesSugestao.push({
      id: `base-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      representante: repNome,
      cor,
      municipioId: munId,
      municipioNome: munNome
    });

    if (inputRep) inputRep.value = '';
    if (selectCidade) selectCidade.value = '';
    if (inputCor) {
      const nextColor = SUG_PALETTE[state.basesSugestao.length % SUG_PALETTE.length];
      inputCor.value = nextColor;
    }

    renderListaBases();
    renderBrushPills();
    syncBaseMarkersOnMap();
  }

  function removerBaseSugestao(baseId) {
    state.basesSugestao = state.basesSugestao.filter(b => b.id !== baseId);
    if (state.brushBaseId === baseId) {
      desativarPincel();
    }
    renderListaBases();
    renderBrushPills();
    syncBaseMarkersOnMap();
  }

  function renderListaBases() {
    const container = document.getElementById('listaBasesSugestao');
    const btnLimpar = document.getElementById('btnLimparBases');
    if (!container) return;

    if (btnLimpar) {
      btnLimpar.classList.toggle('hidden', state.basesSugestao.length === 0);
    }

    if (state.basesSugestao.length === 0) {
      container.innerHTML = `<p data-i18n="sug_bases_empty" class="text-[11px] text-gray-500 italic text-center py-2">${t('sug_bases_empty')}</p>`;
      return;
    }

    const counts = getContagemPorRepNaMarcaAtual();
    container.innerHTML = '';

    state.basesSugestao.forEach(base => {
      const qtd = counts.get(base.representante.trim().toLowerCase()) || 0;
      const card = document.createElement('div');
      card.className = 'sug-base-card';
      card.innerHTML = `
        <div class="flex items-center gap-2 min-w-0 flex-1">
          <span class="w-3.5 h-3.5 rounded-full flex-shrink-0 border border-white/60 shadow-xs" style="background-color: ${base.cor};"></span>
          <div class="min-w-0 flex-1 leading-tight">
            <div class="text-xs font-bold text-black truncate">${escapeHtml(base.representante)}</div>
            <div class="text-[10px] text-gray-500 font-semibold truncate">★ ${escapeHtml(formatGeo(base.municipioNome))}</div>
          </div>
        </div>
        <div class="flex items-center gap-1.5 flex-shrink-0">
          ${qtd > 0 ? `<span class="sug-base-count-badge">${t('sug_base_city_count', { n: qtd })}</span>` : ''}
          <button type="button" class="btn-remove-base p-1 text-gray-400 hover:text-black rounded transition-colors" data-base-id="${base.id}" title="${t('sug_btn_remove_base')}">
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      `;
      const btnRem = card.querySelector('.btn-remove-base');
      if (btnRem) {
        btnRem.addEventListener('click', () => removerBaseSugestao(base.id));
      }
      container.appendChild(card);
    });
  }

  function syncBaseMarkersOnMap() {
    if (!state.malhaMunicipios || !window.DivisionEngine || state.basesSugestao.length === 0) {
      MapManager.clearBaseMarkers();
      return;
    }
    const centroids = window.DivisionEngine.buildCentroidIndex(state.malhaMunicipios);
    const markersData = [];
    state.basesSugestao.forEach(b => {
      const c = centroids.get(String(b.municipioId));
      if (c) {
        markersData.push({
          lat: c.lat,
          lng: c.lng,
          cor: b.cor,
          representante: b.representante,
          cidadeNome: b.municipioNome
        });
      }
    });
    MapManager.setBaseMarkers(markersData);
  }

  function getRepresentantesDisponiveisParaPincel() {
    const list = [];
    const seen = new Set();

    state.basesSugestao.forEach(b => {
      const key = b.representante.trim().toLowerCase();
      seen.add(key);
      list.push({
        id: b.id,
        representante: b.representante,
        cor: b.cor,
        baseCidade: b.municipioNome
      });
    });

    if (state.estadoSelecionado) {
      const marca = getMarcaSugSelecionada();
      state.itensCadastrados.forEach(it => {
        if (it.estadoSigla === state.estadoSelecionado.sigla && Number(it.marcaId) === Number(marca.id)) {
          const key = it.representante.trim().toLowerCase();
          if (!seen.has(key)) {
            seen.add(key);
            list.push({
              id: `rep-${key}`,
              representante: it.representante,
              cor: it.cor,
              baseCidade: null
            });
          }
        }
      });
    }

    return list;
  }

  function renderBrushPills() {
    const container = document.getElementById('brushPillsContainer');
    const banner = document.getElementById('brushActiveBanner');
    const btnOff = document.getElementById('btnDesativarPincel');
    if (!container) return;

    const reps = getRepresentantesDisponiveisParaPincel();
    const counts = getContagemPorRepNaMarcaAtual();
    container.innerHTML = '';

    if (reps.length === 0) {
      if (banner) banner.classList.add('hidden');
      if (btnOff) btnOff.classList.add('hidden');
      return;
    }

    let activeRep = null;
    reps.forEach(rep => {
      const isActive = state.brushBaseId === rep.id;
      if (isActive) activeRep = rep;
      const qtd = counts.get(rep.representante.trim().toLowerCase()) || 0;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `brush-pill${isActive ? ' brush-pill-active' : ''}`;
      btn.innerHTML = `
        <span class="w-2.5 h-2.5 rounded-full flex-shrink-0 border border-white/70" style="background-color: ${rep.cor};"></span>
        <span>${escapeHtml(rep.representante)}</span>
        <span class="font-mono text-[10px] opacity-80">(${qtd})</span>
      `;
      btn.addEventListener('click', () => {
        if (state.brushBaseId === rep.id) {
          desativarPincel();
        } else {
          ativarPincelRepresentante(rep.id);
        }
      });
      container.appendChild(btn);
    });

    if (activeRep) {
      if (banner) {
        banner.textContent = t('sug_brush_active_banner', { nome: activeRep.representante });
        banner.classList.remove('hidden');
      }
      if (btnOff) btnOff.classList.remove('hidden');
    } else {
      if (banner) banner.classList.add('hidden');
      if (btnOff) btnOff.classList.add('hidden');
    }
  }

  function ativarPincelRepresentante(brushId) {
    state.brushBaseId = brushId;
    MapManager.setBrushCursor(true);
    renderBrushPills();
  }

  function desativarPincel() {
    state.brushBaseId = null;
    MapManager.setBrushCursor(false);
    renderBrushPills();
  }

  function handleRegisteredCityClick(municipioId) {
    if (state.abaAtiva === 'sugestoes' && state.brushBaseId) {
      aplicarPincelNaCidade(municipioId);
      return true;
    }
    return false;
  }

  async function aplicarPincelNaCidade(municipioId) {
    if (!state.estadoSelecionado || !state.brushBaseId) return;

    const reps = getRepresentantesDisponiveisParaPincel();
    const rep = reps.find(r => r.id === state.brushBaseId);
    if (!rep) {
      desativarPincel();
      return;
    }

    const mIdStr = String(municipioId);
    const munObj = state.municipiosAtuais.find(m => String(m.id) === mIdStr);
    if (!munObj) return;

    const marca = getMarcaSugSelecionada();

    let geoJson = null;
    if (state.malhaMunicipios && Array.isArray(state.malhaMunicipios.features)) {
      geoJson = state.malhaMunicipios.features.find(f =>
        String(f.id) === mIdStr || (f.properties && String(f.properties.codarea) === mIdStr)
      );
    }
    if (!geoJson) {
      const existingLayer = MapManager.getCityLayer(mIdStr);
      if (existingLayer && existingLayer.geoJson) {
        geoJson = existingLayer.geoJson;
      } else {
        try {
          geoJson = await IBGEService.getMalhaMunicipio(mIdStr);
        } catch (e) {
          showToast(t('toast_erro_malha'), 'error');
          return;
        }
      }
    }

    const existente = state.itensCadastrados.find(
      it => String(it.municipioId) === mIdStr && Number(it.marcaId) === Number(marca.id)
    );

    if (existente) {
      if (existente.representante.trim().toLowerCase() === rep.representante.trim().toLowerCase() && existente.cor === rep.cor) {
        return;
      }
      existente.representante = rep.representante;
      existente.cor = rep.cor;
      if (!existente.geoJson) existente.geoJson = geoJson;
    } else {
      const itensDaCidadeAtuais = state.itensCadastrados.filter(it => String(it.municipioId) === mIdStr);
      if (itensDaCidadeAtuais.length >= 6) {
        showToast(t('toast_limite_marcas'), 'warning');
        return;
      }
      state.itensCadastrados.push({
        seqId: state.nextSeqId++,
        estadoId: state.estadoSelecionado.id,
        estadoSigla: state.estadoSelecionado.sigla,
        estadoNome: state.estadoSelecionado.nome,
        municipioId: mIdStr,
        municipioNome: munObj.nome,
        marcaId: marca.id,
        marcaNome: marca.nome,
        representante: rep.representante,
        cor: rep.cor,
        geoJson
      });
    }

    const itensDaCidade = state.itensCadastrados.filter(it => String(it.municipioId) === mIdStr);
    MapManager.syncMunicipalityLayer(mIdStr, geoJson, itensDaCidade);

    atualizarSelectMunicipios();
    renderListaBases();
    renderBrushPills();
    renderTabela();
    atualizarMetricas();
    atualizarResumoLateral();
    persistState();

    showToast(t('sug_toast_pincel_ok', {
      cidade: formatGeo(munObj.nome),
      rep: rep.representante
    }), 'success');
  }

  function gerarSugestaoDivisao() {
    if (!state.estadoSelecionado) {
      showToast(t('sug_toast_sel_estado'), 'warning');
      return;
    }
    if (state.basesSugestao.length < 2) {
      showToast(t('sug_toast_min_bases'), 'warning');
      return;
    }
    if (!state.malhaMunicipios || !Array.isArray(state.malhaMunicipios.features) || state.malhaMunicipios.features.length === 0) {
      showToast(t('sug_toast_aguarde_malha'), 'warning');
      return;
    }
    if (!window.DivisionEngine) {
      return;
    }

    const marca = getMarcaSugSelecionada();
    const selModo = document.getElementById('selectModoDivisao');
    const mode = selModo ? selModo.value : 'proximity';

    const result = window.DivisionEngine.computeDivision(
      state.malhaMunicipios,
      state.municipiosAtuais,
      state.basesSugestao,
      mode
    );

    if (!result || !result.assignments || result.assignments.length === 0) {
      showToast(t('sug_toast_aguarde_malha'), 'warning');
      return;
    }

    // Índice rápido de features GeoJSON por codarea
    const featureMap = new Map();
    state.malhaMunicipios.features.forEach(f => {
      const cod = String((f.properties && f.properties.codarea) || f.id || '');
      if (cod) featureMap.set(cod, f);
    });

    // Coleta cidades que tinham atribuição anterior nesta UF + Marca
    const cidadesAfetadas = new Set();
    state.itensCadastrados.forEach(it => {
      if (it.estadoSigla === state.estadoSelecionado.sigla && Number(it.marcaId) === Number(marca.id)) {
        cidadesAfetadas.add(String(it.municipioId));
      }
    });

    // Substitui atribuições anteriores da mesma UF + Marca (preservando outras marcas/estados)
    state.itensCadastrados = state.itensCadastrados.filter(
      it => !(it.estadoSigla === state.estadoSelecionado.sigla && Number(it.marcaId) === Number(marca.id))
    );

    result.assignments.forEach(asg => {
      const mIdStr = String(asg.municipioId);
      const geoJson = featureMap.get(mIdStr) || null;
      cidadesAfetadas.add(mIdStr);

      state.itensCadastrados.push({
        seqId: state.nextSeqId++,
        estadoId: state.estadoSelecionado.id,
        estadoSigla: state.estadoSelecionado.sigla,
        estadoNome: state.estadoSelecionado.nome,
        municipioId: mIdStr,
        municipioNome: asg.municipioNome,
        marcaId: marca.id,
        marcaNome: marca.nome,
        representante: asg.representante,
        cor: asg.cor,
        geoJson
      });
    });

    // Sincroniza todas as camadas afetadas no mapa em lote
    cidadesAfetadas.forEach(mIdStr => {
      const itensDaCidade = state.itensCadastrados.filter(it => String(it.municipioId) === mIdStr);
      const geoJson = featureMap.get(mIdStr) || (itensDaCidade[0] ? itensDaCidade[0].geoJson : null);
      MapManager.syncMunicipalityLayer(mIdStr, geoJson, itensDaCidade);
    });

    syncBaseMarkersOnMap();
    if (state.estadoBounds) {
      MapManager.fitToBounds(state.estadoBounds);
    }

    atualizarSelectMunicipios();
    renderListaBases();
    renderBrushPills();
    renderTabela();
    atualizarMetricas();
    atualizarResumoLateral();
    persistState();

    showToast(t('sug_toast_gerado_ok', {
      total: result.totalCities,
      reps: state.basesSugestao.length
    }), 'success');
  }

  function setCorAtual(corHex) {
    const val = corHex.toUpperCase();
    document.getElementById('inputCor').value = val;
    document.getElementById('inputCorHex').value = val;
  }

  function getRandomColor() {
    const hue = Math.floor(Math.random() * 360);
    return hslToHex(hue, 75, 52);
  }

  function hslToHex(h, s, l) {
    s /= 100;
    l /= 100;
    const a = s * Math.min(l, 1 - l);
    const f = n => {
      const k = (n + h / 30) % 12;
      const color = l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
      return Math.round(255 * color).toString(16).padStart(2, '0');
    };
    return `#${f(0)}${f(8)}${f(4)}`.toUpperCase();
  }

  function showToast(mensagem, tipo = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const toast = document.createElement('div');
    const variantClass =
      tipo === 'success' ? 'toast-card-success' :
      tipo === 'error' ? 'toast-card-error' :
      tipo === 'warning' ? 'toast-card-warning' :
      'toast-card-info';

    toast.className = `pointer-events-auto flex items-center p-3.5 rounded-xl border text-xs sm:text-sm font-semibold transition-all transform duration-300 translate-y-2 opacity-0 max-w-sm toast-card-base ${variantClass}`;

    const icon = tipo === 'success' ? '✓' : tipo === 'error' ? '✕' : tipo === 'warning' ? '⚠' : 'ℹ';
    toast.innerHTML = `<span class="mr-2 text-base font-bold">${icon}</span><span>${mensagem}</span>`;

    container.appendChild(toast);
    requestAnimationFrame(() => {
      toast.classList.remove('translate-y-2', 'opacity-0');
    });

    setTimeout(() => {
      toast.classList.add('opacity-0', 'translate-y-2');
      setTimeout(() => toast.remove(), 300);
    }, 4000);
  }

  function escapeHtml(text) {
    if (!text) return '';
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  return {
    init,
    onLanguageChanged,
    onSettingsChanged,
    alterarCorRepresentante,
    abrirModalAlterarCor
  };
})();

window.App = App;
window.addEventListener('DOMContentLoaded', App.init);
