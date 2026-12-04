/**
 * MÓDULO: MAP MANAGER
 * Responsável pelo Leaflet, camadas de fundo (tiles),
 * divisões municipais em cores de alto contraste para todos os tipos de mapas,
 * rótulos compactos iniciais (Município + Representante) e detalhamento completo no hover/clique.
 */

const MapManager = (() => {
  let map = null;
  let currentTileKey = 'esri';
  let currentTileLayer = null;
  let previewLayer = null;
  let isFullscreen = false;

  // Camadas de destaque de Estado e divisões municipais
  let stateBoundaryLayer = null;
  let municipalDivisionsLayer = null;
  let baseMarkersLayer = null;
  let showDivisions = true;
  let brushActive = false;
  let registeredCityClickHandler = null;

  // Mapa de camadas ativas de cidades cadastradas: municipioId -> { layer, geoJson, items }
  const cityLayersMap = new Map();

  const BRASIL_CENTER = [-14.235, -51.9253];
  const BRASIL_ZOOM = 4;

  // Provedores de Mapa com crossOrigin: 'anonymous'
  const TILE_PROVIDERS = {
    esri: {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      options: {
        maxZoom: 19,
        crossOrigin: 'anonymous',
        attribution: 'Tiles &copy; Esri &mdash; Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community'
      }
    },
    osm: {
      url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      options: {
        maxZoom: 19,
        subdomains: ['a', 'b', 'c'],
        crossOrigin: 'anonymous',
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
      }
    },
    google: {
      url: 'https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
      options: {
        maxZoom: 20,
        subdomains: ['0', '1', '2', '3'],
        crossOrigin: 'anonymous',
        attribution: '&copy; Google Maps Híbrido'
      }
    },
    carto: {
      url: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
      options: {
        maxZoom: 19,
        subdomains: 'abcd',
        crossOrigin: 'anonymous',
        attribution: '&copy; <a href="https://carto.com/">CARTO</a>'
      }
    }
  };

  // Cores fortes e contrastantes das divisões municipais para cada tipo de mapa
  const DIVISION_STYLES = {
    esri: {
      color: '#38BDF8',       // Azul Céu / Ciano vibrante - contraste altíssimo sobre Satélite escuro
      weight: 1.25,
      opacity: 0.85,
      fillColor: '#38BDF8',
      fillOpacity: 0.03
    },
    osm: {
      color: '#1E3A8A',       // Azul Marinho Escuro - destaque nítido sobre OpenStreetMap claro
      weight: 1.35,
      opacity: 0.85,
      fillColor: '#1E3A8A',
      fillOpacity: 0.02
    },
    google: {
      color: '#1E3A8A',       // Azul Marinho Escuro - destaque nítido sobre Google Maps
      weight: 1.35,
      opacity: 0.85,
      fillColor: '#1E3A8A',
      fillOpacity: 0.02
    },
    carto: {
      color: '#0F172A',       // Slate Preto/Grafite Profundo - contraste total sobre CartoDB Light
      weight: 1.4,
      opacity: 0.9,
      fillColor: '#0F172A',
      fillOpacity: 0.02
    }
  };

  /**
   * Inicializa o Leaflet (SVG renderer para padrões dinâmicos)
   */
  function init() {
    const mapEl = document.getElementById('map');
    if (!mapEl) return;

    map = L.map('map', {
      zoomControl: true,
      preferCanvas: false
    }).setView(BRASIL_CENTER, BRASIL_ZOOM);

    setTileProvider('esri');

    setTimeout(() => {
      map.invalidateSize();
    }, 150);
  }

  function setTileProvider(providerKey) {
    const config = TILE_PROVIDERS[providerKey];
    if (!config || !map) return;

    currentTileKey = providerKey;

    if (currentTileLayer) {
      map.removeLayer(currentTileLayer);
    }

    currentTileLayer = L.tileLayer(config.url, config.options);
    currentTileLayer.addTo(map);
    currentTileLayer.bringToBack();

    // Atualiza estilo das divisões municipais para a cor de alto contraste do mapa escolhido
    applyDivisionStyle();

    document.querySelectorAll('.btn-tile-layer').forEach(btn => {
      if (btn.dataset.layer === providerKey) {
        btn.classList.add('btn-tile-active');
        btn.classList.remove('btn-tile-inactive');
      } else {
        btn.classList.remove('btn-tile-active');
        btn.classList.add('btn-tile-inactive');
      }
    });
  }

  function applyDivisionStyle() {
    if (!municipalDivisionsLayer) return;
    const style = DIVISION_STYLES[currentTileKey] || DIVISION_STYLES.esri;
    municipalDivisionsLayer.setStyle(style);
  }

  function formatGeo(text) {
    return (window.SettingsManager && window.SettingsManager.formatGeoName)
      ? window.SettingsManager.formatGeoName(text)
      : text;
  }

  /**
   * Configura o DESTAQUE DO ESTADO e as DIVISÕES MUNICIPAIS DETALHADAS
   */
  function setStateHighlight(stateBorderGeoJson, municipalitiesGeoJson, municipiosMap, onCityClick) {
    clearStateHighlight();
    if (!map) return;

    const divStyle = DIVISION_STYLES[currentTileKey] || DIVISION_STYLES.esri;

    // 1. Camada de Divisões Municipais
    if (municipalitiesGeoJson) {
      municipalDivisionsLayer = L.geoJSON(municipalitiesGeoJson, {
        style: () => ({ ...divStyle }),
        onEachFeature: (feature, layer) => {
          const codArea = String(feature.properties ? (feature.properties.codarea || '') : '');
          const nomeCidade = municipiosMap.get(codArea) || 'Município';

          // Tooltip dinâmico ao passar o mouse sobre a cidade não cadastrada
          layer.bindTooltip(() => formatGeo(nomeCidade), {
            permanent: false,
            direction: 'center',
            className: 'city-hover-tooltip'
          });

          layer.on('mouseover', () => {
            if (!cityLayersMap.has(codArea)) {
              layer.setStyle({
                color: '#F59E0B',
                weight: 2.5,
                opacity: 1,
                fillColor: '#F59E0B',
                fillOpacity: 0.3
              });
              layer.bringToFront();
            }
          });

          layer.on('mouseout', () => {
            if (!cityLayersMap.has(codArea)) {
              municipalDivisionsLayer.resetStyle(layer);
            }
          });

          layer.on('click', () => {
            if (onCityClick && codArea) {
              onCityClick(codArea);
            }
          });
        }
      });

      if (showDivisions) {
        municipalDivisionsLayer.addTo(map);
      }
    }

    // 2. Camada de Contorno Externo do Estado (Borda proeminente Sentinel Cobalt)
    if (stateBorderGeoJson) {
      stateBoundaryLayer = L.geoJSON(stateBorderGeoJson, {
        style: {
          color: '#3080FF',       // Sentinel Cobalt
          weight: 4,
          opacity: 1,
          fill: false,
          interactive: false
        }
      }).addTo(map);
    }

    bringRegisteredCitiesToFront();
  }

  function clearStateHighlight() {
    if (stateBoundaryLayer && map) {
      map.removeLayer(stateBoundaryLayer);
      stateBoundaryLayer = null;
    }
    if (municipalDivisionsLayer && map) {
      map.removeLayer(municipalDivisionsLayer);
      municipalDivisionsLayer = null;
    }
  }

  function toggleMunicipalDivisions(visible) {
    showDivisions = visible;
    if (!map || !municipalDivisionsLayer) return;

    if (showDivisions) {
      if (!map.hasLayer(municipalDivisionsLayer)) {
        municipalDivisionsLayer.addTo(map);
        applyDivisionStyle();
        bringRegisteredCitiesToFront();
      }
    } else {
      if (map.hasLayer(municipalDivisionsLayer)) {
        map.removeLayer(municipalDivisionsLayer);
      }
    }
  }

  function bringRegisteredCitiesToFront() {
    cityLayersMap.forEach(entry => {
      if (entry && entry.layer) {
        entry.layer.bringToFront();
      }
    });
    if (previewLayer) {
      previewLayer.bringToFront();
    }
  }

  /**
   * Preview com linha amarela pontilhada
   */
  function showPreview(geoJson) {
    clearPreview();
    if (!geoJson || !map) return;

    previewLayer = L.geoJSON(geoJson, {
      style: {
        color: '#F59E0B',
        weight: 3.5,
        dashArray: '6, 8',
        fillColor: '#FBBF24',
        fillOpacity: 0.28
      }
    }).addTo(map);

    previewLayer.bringToFront();

    map.fitBounds(previewLayer.getBounds(), {
      maxZoom: 12,
      padding: [45, 45]
    });
  }

  function clearPreview() {
    if (previewLayer && map) {
      map.removeLayer(previewLayer);
      previewLayer = null;
    }
  }

  function getOrCreateSvgDefs() {
    const svg = document.querySelector('#map svg');
    if (!svg) return null;
    let defs = svg.querySelector('defs');
    if (!defs) {
      defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
      svg.insertBefore(defs, svg.firstChild);
    }
    return defs;
  }

  function createStripePattern(municipioId, cores) {
    const defs = getOrCreateSvgDefs();
    if (!defs) return null;

    const patternId = `stripe-pat-${municipioId}`;
    let pattern = document.getElementById(patternId);
    if (!pattern) {
      pattern = document.createElementNS('http://www.w3.org/2000/svg', 'pattern');
      pattern.setAttribute('id', patternId);
      pattern.setAttribute('patternUnits', 'userSpaceOnUse');
      pattern.setAttribute('patternTransform', 'rotate(45)');
      defs.appendChild(pattern);
    }

    pattern.innerHTML = '';
    const stripeWidth = 14;
    const totalSize = stripeWidth * cores.length;
    pattern.setAttribute('width', totalSize);
    pattern.setAttribute('height', totalSize);

    cores.forEach((cor, idx) => {
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', idx * stripeWidth);
      rect.setAttribute('y', 0);
      rect.setAttribute('width', stripeWidth);
      rect.setAttribute('height', totalSize);
      rect.setAttribute('fill', cor);
      rect.setAttribute('fill-opacity', '0.85');
      pattern.appendChild(rect);
    });

    return `url(#${patternId})`;
  }

  /**
   * RÓTULO COMPACTO VERTICALIZADO: Município e Representante(s) estreitos
   * Quebra em linhas e ocupa uma área reduzida para evitar sobreposições
   */
  function buildCompactTooltipHtml(cidadeNome, itensDaCidade) {
    const nomesReps = [...new Set(itensDaCidade.map(it => it.representante))].join(', ');
    return `
      <div class="rep-compact-label">
        <span class="rep-compact-city">${escapeHtml(formatGeo(cidadeNome))}</span>
        <span class="rep-compact-rep">${escapeHtml(nomesReps)}</span>
      </div>
    `;
  }

  /**
   * CARD DETALHADO (Exibido no HOVER ou no CLIQUE):
   * Mostra todas as marcas, representantes, badges, números e cores
   */
  function buildDetailedCardHtml(cidadeNome, itensDaCidade) {
    const t = (window.I18nManager && window.I18nManager.t) ? window.I18nManager.t : (k => k);
    let rowsHtml = '';
    itensDaCidade.forEach(it => {
      const editTitle = t('title_editar_rep', { nome: escapeHtml(it.representante) });
      rowsHtml += `
        <div class="flex items-center justify-between gap-2 py-1.5 border-b border-gray-700 last:border-0">
          <div class="flex items-center gap-2 overflow-hidden flex-1">
            <button type="button" class="btn-abrir-modal-cor p-0.5 rounded-full hover:ring-2 hover:ring-white transition-all flex items-center justify-center flex-shrink-0" data-rep="${escapeHtml(it.representante)}" data-cor="${it.cor}" title="${editTitle}">
              <span class="w-4 h-4 rounded-full border border-white/80 shadow-xs flex-shrink-0" style="background-color: ${it.cor};"></span>
            </button>
            <span class="rep-brand-badge brand-${it.marcaId || '1'}">${escapeHtml(it.marcaNome || 'Marca')}</span>
            <span class="font-semibold text-white text-xs truncate">${escapeHtml(it.representante)}</span>
            <button type="button" class="btn-abrir-modal-cor p-1 text-gray-400 hover:text-white hover:bg-white/20 rounded transition-colors ml-auto flex-shrink-0" data-rep="${escapeHtml(it.representante)}" data-cor="${it.cor}" title="${editTitle}">
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" /></svg>
            </button>
          </div>
          <span class="text-amber-400 font-extrabold font-mono text-[10px] ml-1 flex-shrink-0">Nº ${it.seqId}</span>
        </div>
      `;
    });

    return `
      <div class="rep-marker-label">
        <div class="rep-marker-city-title flex items-center justify-between">
          <span>${escapeHtml(formatGeo(cidadeNome))}</span>
          <span class="text-[9px] font-semibold text-blue-400 ml-2">${t('popup_marcas_count', { n: itensDaCidade.length })}</span>
        </div>
        <div class="flex flex-col gap-0.5">
          ${rowsHtml}
        </div>
        <div class="text-[9px] text-gray-400 mt-1.5 pt-1 border-t border-gray-700/60 text-center font-medium">
          ${t('popup_tip_edit')}
        </div>
      </div>
    `;
  }

  /**
   * Adiciona ou atualiza a cidade no mapa
   * - De início: exibe apenas Município e Representante compacto
   * - No hover ou clique: exibe card detalhado com todas as marcas
   */
  function syncMunicipalityLayer(municipioId, geoJson, itensDaCidade) {
    if (!map) return;

    const mIdStr = String(municipioId);

    if (!itensDaCidade || itensDaCidade.length === 0) {
      if (cityLayersMap.has(mIdStr)) {
        const entry = cityLayersMap.get(mIdStr);
        map.removeLayer(entry.layer);
        cityLayersMap.delete(mIdStr);
      }
      return;
    }

    const cidadeNome = itensDaCidade[0].municipioNome;
    const cores = itensDaCidade.map(it => it.cor);
    let entry = cityLayersMap.get(mIdStr);

    if (!entry) {
      const layer = L.geoJSON(geoJson, {
        style: {
          weight: 1.8,
          color: '#111827',
          opacity: 0.95
        }
      });

      layer.addTo(map);
      layer.bringToFront();

      entry = { layer, geoJson, items: itensDaCidade };
      cityLayersMap.set(mIdStr, entry);
    } else {
      entry.items = itensDaCidade;
    }

    const layer = entry.layer;

    function applyLayerFillAndBorder(isHover = false) {
      const currentColors = entry.items.map(it => it.cor);
      if (currentColors.length === 1) {
        layer.setStyle({
          fillColor: currentColors[0],
          fillOpacity: 0.78,
          weight: isHover ? 3.5 : 1.8,
          color: isHover ? '#FFFFFF' : '#111827'
        });
        layer.eachLayer(l => {
          if (l._path) {
            l._path.setAttribute('fill', currentColors[0]);
            l._path.setAttribute('fill-opacity', '0.78');
          }
        });
      } else {
        const patternUrl = createStripePattern(mIdStr, currentColors);
        layer.setStyle({
          weight: isHover ? 3.5 : 2.2,
          color: isHover ? '#FFFFFF' : '#000000',
          fillOpacity: 0.92
        });
        if (patternUrl) {
          layer.eachLayer(l => {
            if (l._path) {
              l._path.setAttribute('fill', patternUrl);
              l._path.setAttribute('fill-opacity', '0.92');
            }
          });
        }
      }
    }

    // Pintura inicial: sólida se 1 marca, listras se 2 a 6 marcas
    applyLayerFillAndBorder(false);

    function isLayerPopupOpen() {
      if (layer.isPopupOpen && layer.isPopupOpen()) return true;
      let open = false;
      if (layer.eachLayer) {
        layer.eachLayer(sub => {
          if (sub.isPopupOpen && sub.isPopupOpen()) open = true;
        });
      }
      return open;
    }

    function restoreCompactTooltip() {
      layer.unbindTooltip();
      if (!isLayerPopupOpen()) {
        layer.bindTooltip(buildCompactTooltipHtml(cidadeNome, entry.items), {
          permanent: true,
          direction: 'center',
          className: 'rep-compact-tooltip'
        });
      }
    }

    // 1. Rótulo COMPACTO inicial (Município e Representante apenas)
    restoreCompactTooltip();

    // 2. No HOVER: Transiciona para o card DETALHADO (somente se o popup não estiver aberto)
    layer.off('mouseover');
    layer.on('mouseover', () => {
      applyLayerFillAndBorder(true);
      if (isLayerPopupOpen()) {
        layer.unbindTooltip();
        return;
      }
      layer.unbindTooltip();
      layer.bindTooltip(buildDetailedCardHtml(cidadeNome, entry.items), {
        permanent: true,
        direction: 'center',
        className: 'rep-custom-tooltip'
      }).openTooltip();
    });

    // Ao sair com o mouse: Retorna ao rótulo compacto e preserva listras multimarca
    layer.off('mouseout');
    layer.on('mouseout', () => {
      applyLayerFillAndBorder(false);
      restoreCompactTooltip();
    });

    // Ao abrir/fechar Popup: Oculta o tooltip de fundo e preserva o preenchimento listrado
    layer.off('popupopen');
    layer.on('popupopen', () => {
      if (brushActive) {
        if (map) map.closePopup();
        return;
      }
      layer.unbindTooltip();
      applyLayerFillAndBorder(true);
    });

    layer.off('popupclose');
    layer.on('popupclose', () => {
      applyLayerFillAndBorder(false);
      restoreCompactTooltip();
    });

    layer.off('click');
    layer.on('click', (e) => {
      if (registeredCityClickHandler && registeredCityClickHandler(mIdStr)) {
        if (e && e.originalEvent) {
          L.DomEvent.stopPropagation(e);
        }
        if (map) map.closePopup();
      }
    });

    // 3. No CLIQUE: Abre Popup rico com todas as marcas e dados completos
    const popupHtml = buildDetailedCardHtml(cidadeNome, itensDaCidade);
    let popupAberto = isLayerPopupOpen();
    if (popupAberto) {
      if (layer.isPopupOpen && layer.isPopupOpen()) {
        layer.setPopupContent(popupHtml);
      }
      if (layer.eachLayer) {
        layer.eachLayer(sub => {
          if (sub.isPopupOpen && sub.isPopupOpen()) {
            sub.setPopupContent(popupHtml);
          }
        });
      }
    } else {
      layer.unbindPopup();
      layer.bindPopup(popupHtml, {
        className: 'rep-detailed-popup',
        autoPan: true
      });
    }

    layer.bringToFront();
    return entry;
  }

  function removeMunicipality(municipioId, itensRestantes) {
    syncMunicipalityLayer(municipioId, null, itensRestantes);
  }

  function fitToBounds(bounds) {
    if (!map || !bounds) return;
    map.fitBounds(bounds, { padding: [25, 25] });
  }

  function fitAllRegisteredCities() {
    if (!map || cityLayersMap.size === 0) return;
    const allLayers = [];
    cityLayersMap.forEach(entry => allLayers.push(entry.layer));
    const group = L.featureGroup(allLayers);
    map.fitBounds(group.getBounds(), { padding: [35, 35] });
  }

  function resetToBrasil() {
    if (map) {
      map.setView(BRASIL_CENTER, BRASIL_ZOOM);
    }
  }

  function toggleFullScreen() {
    const wrapper = document.getElementById('mapWrapper');
    const iconExpand = document.getElementById('iconExpand');
    const iconCompress = document.getElementById('iconCompress');
    const textFullScreen = document.getElementById('textFullScreen');
    const floatingToolbar = document.getElementById('floatingFullscreenToolbar');

    const t = (window.I18nManager && window.I18nManager.t) ? window.I18nManager.t : (k => k);
    isFullscreen = !isFullscreen;

    if (isFullscreen) {
      wrapper.classList.add('map-fullscreen');
      if (iconExpand) iconExpand.classList.add('hidden');
      if (iconCompress) iconCompress.classList.remove('hidden');
      if (textFullScreen) textFullScreen.textContent = t('map_sair');
      if (floatingToolbar) floatingToolbar.classList.remove('hidden');
    } else {
      wrapper.classList.remove('map-fullscreen');
      if (iconExpand) iconExpand.classList.remove('hidden');
      if (iconCompress) iconCompress.classList.add('hidden');
      if (textFullScreen) textFullScreen.textContent = t('map_tela_cheia');
      if (floatingToolbar) floatingToolbar.classList.add('hidden');
    }

    setTimeout(() => {
      if (map) map.invalidateSize();
    }, 200);

    return isFullscreen;
  }

  /**
   * Alterna a visibilidade dos rótulos compactos sobre as cidades
   */
  function toggleTooltips(visible) {
    const mapElement = document.getElementById('map');
    if (!mapElement) return;
    if (visible) {
      mapElement.classList.remove('hide-map-tooltips');
    } else {
      mapElement.classList.add('hide-map-tooltips');
    }
  }

  /**
   * Ativa/desativa o modo pincel no mapa (cursor em mira e suprime popup ao clicar)
   */
  function setBrushCursor(active) {
    brushActive = Boolean(active);
    const mapElement = document.getElementById('map');
    if (mapElement) {
      mapElement.classList.toggle('map-brush-cursor', brushActive);
    }
    if (brushActive && map) {
      map.closePopup();
    }
  }

  function setRegisteredCityClickHandler(handler) {
    registeredCityClickHandler = typeof handler === 'function' ? handler : null;
  }

  /**
   * Exibe marcadores discretos de estrela nas cidades-base dos representantes
   */
  function setBaseMarkers(basesWithCoords) {
    clearBaseMarkers();
    if (!map || !Array.isArray(basesWithCoords) || basesWithCoords.length === 0) return;

    const markers = [];
    basesWithCoords.forEach(b => {
      if (typeof b.lat !== 'number' || typeof b.lng !== 'number') return;
      const icon = L.divIcon({
        className: 'no-export',
        html: `<div class="base-city-pin" style="background-color: ${b.cor};" title="${escapeHtml(b.representante)} (${escapeHtml(formatGeo(b.cidadeNome))})">★</div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12]
      });
      markers.push(L.marker([b.lat, b.lng], { icon, interactive: false, zIndexOffset: 900 }));
    });

    if (markers.length > 0) {
      baseMarkersLayer = L.layerGroup(markers).addTo(map);
    }
  }

  function clearBaseMarkers() {
    if (baseMarkersLayer && map) {
      map.removeLayer(baseMarkersLayer);
      baseMarkersLayer = null;
    }
  }

  /**
   * Captura screenshot em alta resolução (scale: 2) usando dom-to-image.
   * Enquadra automaticamente o estado selecionado (ou todas as cidades cadastradas),
   * eliminando qualquer risco de print fora de posição caso o usuário tenha movido o mapa.
   * Retorna tanto o Blob (para o zip) quanto a dataUrl com largura e altura (para o PDF).
   */
  async function captureMapScreenshot(targetBounds) {
    const mapElement = document.getElementById('map');
    if (!mapElement) throw new Error('Elemento do mapa não encontrado');

    const zoomControls = mapElement.querySelectorAll('.leaflet-control-zoom');
    zoomControls.forEach(ctrl => ctrl.style.display = 'none');

    // Reenquadra automaticamente o Estado no momento do print
    if (map) {
      if (targetBounds) {
        try {
          map.fitBounds(targetBounds, { padding: [25, 25], animate: false });
        } catch (e) {
          console.warn('Falha no fitBounds com targetBounds:', e);
        }
      } else if (stateLayer && typeof stateLayer.getBounds === 'function') {
        const b = stateLayer.getBounds();
        if (b && typeof b.isValid === 'function' && b.isValid()) {
          map.fitBounds(b, { padding: [25, 25], animate: false });
        }
      } else if (cityLayersMap.size > 0) {
        fitAllRegisteredCities();
      }
    }

    // Aguardar 800ms para renderizar completamente as camadas, polígonos e tiles do estado
    await new Promise(resolve => setTimeout(resolve, 800));

    try {
      const scale = 2;
      const origWidth = mapElement.offsetWidth || 800;
      const origHeight = mapElement.offsetHeight || 560;

      // dom-to-image toPng para obter a dataURL (necessária para o PDF e o PNG)
      const dataUrl = await domtoimage.toPng(mapElement, {
        width: origWidth * scale,
        height: origHeight * scale,
        style: {
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
          width: `${origWidth}px`,
          height: `${origHeight}px`
        },
        filter: (node) => {
          if (node.classList) {
            if (node.classList.contains('leaflet-control-zoom')) return false;
            if (node.classList.contains('no-export')) return false;
          }
          return true;
        }
      });

      // Converter dataUrl em Blob para o pacote .zip
      const res = await fetch(dataUrl);
      const blob = await res.blob();

      return {
        blob,
        dataUrl,
        width: origWidth * scale,
        height: origHeight * scale
      };
    } finally {
      zoomControls.forEach(ctrl => ctrl.style.display = '');
    }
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
    setTileProvider,
    setStateHighlight,
    clearStateHighlight,
    toggleMunicipalDivisions,
    showPreview,
    clearPreview,
    syncMunicipalityLayer,
    removeMunicipality,
    fitToBounds,
    fitAllRegisteredCities,
    resetToBrasil,
    toggleFullScreen,
    toggleTooltips,
    setBrushCursor,
    setRegisteredCityClickHandler,
    setBaseMarkers,
    clearBaseMarkers,
    captureMapScreenshot,
    getCityLayer: (mId) => cityLayersMap.get(String(mId)),
    getMapInstance: () => map
  };
})();
