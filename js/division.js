/**
 * MÓDULO: DIVISION ENGINE (Sugestão Inteligente de Divisões Territoriais)
 * Responsável por:
 * 1. Extrair centróides geográficos [lat, lng] a partir das malhas GeoJSON oficiais do IBGE.
 * 2. Calcular distâncias geodésicas reais em quilômetros (Fórmula de Haversine).
 * 3. Gerar divisões territoriais automáticas a partir das cidades-base de cada representante:
 *    - Modo "proximity" (Voronoi Geográfico): cada município vai para a base mais próxima.
 *    - Modo "balanced" (Voronoi Ponderado Contíguo): prioriza proximidade mantendo zonas
 *      geograficamente contíguas e equilibradas em quantidade de municípios.
 */

const DivisionEngine = (() => {
  const EARTH_RADIUS_KM = 6371;

  function toRad(deg) {
    return (deg * Math.PI) / 180;
  }

  /**
   * Distância geodésica real em km entre dois pontos [lat, lng] (Haversine)
   */
  function haversineKm(lat1, lng1, lat2, lng2) {
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return EARTH_RADIUS_KM * c;
  }

  /**
   * Extrai o maior anel de coordenadas de um Polygon ou MultiPolygon GeoJSON
   */
  function getLargestRing(geometry) {
    if (!geometry || !geometry.coordinates) return null;
    if (geometry.type === 'Polygon') {
      return geometry.coordinates[0] || null;
    }
    if (geometry.type === 'MultiPolygon') {
      let best = null;
      let bestLen = -1;
      geometry.coordinates.forEach(poly => {
        if (poly && poly[0] && poly[0].length > bestLen) {
          bestLen = poly[0].length;
          best = poly[0];
        }
      });
      return best;
    }
    return null;
  }

  /**
   * Calcula o centróide geográfico { lat, lng } de uma feature GeoJSON
   */
  function getFeatureCentroid(feature) {
    if (!feature || !feature.geometry) return null;
    const ring = getLargestRing(feature.geometry);
    if (!ring || ring.length === 0) return null;

    let area = 0;
    let cx = 0;
    let cy = 0;

    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const x1 = ring[j][0];
      const y1 = ring[j][1];
      const x2 = ring[i][0];
      const y2 = ring[i][1];
      const f = x1 * y2 - x2 * y1;
      area += f;
      cx += (x1 + x2) * f;
      cy += (y1 + y2) * f;
    }

    if (Math.abs(area) < 1e-10) {
      let sumLng = 0;
      let sumLat = 0;
      ring.forEach(pt => {
        sumLng += pt[0];
        sumLat += pt[1];
      });
      return {
        lat: sumLat / ring.length,
        lng: sumLng / ring.length
      };
    }

    area *= 0.5;
    return {
      lat: cy / (6 * area),
      lng: cx / (6 * area)
    };
  }

  /**
   * Calcula o mapa de centróides de todos os municípios da malha do Estado:
   * Map<codareaString, { lat, lng, feature }>
   */
  function buildCentroidIndex(malhaMunicipios) {
    const index = new Map();
    if (!malhaMunicipios || !Array.isArray(malhaMunicipios.features)) return index;

    malhaMunicipios.features.forEach(f => {
      const cod = String(f.properties ? (f.properties.codarea || f.id || '') : (f.id || ''));
      if (!cod) return;
      const centroid = getFeatureCentroid(f);
      if (centroid) {
        index.set(cod, {
          lat: centroid.lat,
          lng: centroid.lng,
          feature: f
        });
      }
    });

    return index;
  }

  /**
   * Gera a sugestão de divisão territorial para todos os municípios de um Estado.
   *
   * @param {Object} malhaMunicipios - FeatureCollection GeoJSON do Estado
   * @param {Array} municipiosLista - Lista [{ id, nome }] oficial do Estado
   * @param {Array} bases - Lista [{ repName, baseMunicipioId, baseMunicipioNome, cor }]
   * @param {string} mode - 'proximity' | 'balanced'
   * @returns {Object} { assignments: Array<{ municipioId, municipioNome, repIndex, base, distanceKm, geoJson }>, stats: Array }
   */
  function computeDivision(malhaMunicipios, municipiosLista, bases, mode = 'proximity') {
    if (!bases || bases.length === 0) {
      throw new Error('Adicione ao menos um representante com cidade-base.');
    }

    const centroidIndex = buildCentroidIndex(malhaMunicipios);
    if (centroidIndex.size === 0) {
      throw new Error('Malha geográfica do Estado não disponível.');
    }

    // Normaliza estrutura das bases (aceita municipioId/baseMunicipioId e representante/repName)
    const normalizedBases = bases.map(b => ({
      ...b,
      baseMunicipioId: String(b.municipioId !== undefined ? b.municipioId : b.baseMunicipioId),
      baseMunicipioNome: b.municipioNome || b.baseMunicipioNome || '',
      representante: b.representante || b.repName || '',
      cor: b.cor || '#2563EB'
    }));

    // Mapeia centróides das cidades-base
    const baseCoords = normalizedBases.map(b => {
      const info = centroidIndex.get(b.baseMunicipioId);
      return info ? { lat: info.lat, lng: info.lng } : null;
    });

    if (baseCoords.some(c => !c)) {
      throw new Error('Não foi possível localizar as coordenadas de uma das cidades-base.');
    }

    // Monta lista de cidades com centróide e matriz de distâncias reais (km)
    const cities = [];
    municipiosLista.forEach(m => {
      const cod = String(m.id);
      const info = centroidIndex.get(cod);
      if (!info) return;
      const dists = baseCoords.map(bc => haversineKm(info.lat, info.lng, bc.lat, bc.lng));
      cities.push({
        municipioId: cod,
        municipioNome: m.nome,
        feature: info.feature,
        dists
      });
    });

    const numBases = normalizedBases.length;
    const baseIdToRepIdx = new Map();
    normalizedBases.forEach((b, idx) => {
      baseIdToRepIdx.set(b.baseMunicipioId, idx);
    });

    // Pesos aditivos (em km) para modo balanceado (Power Diagram / Voronoi Ponderado Contíguo)
    const weights = new Array(numBases).fill(0);

    function assignWithWeights() {
      const counts = new Array(numBases).fill(0);
      const chosen = new Array(cities.length);

      for (let i = 0; i < cities.length; i++) {
        const c = cities[i];
        // A própria cidade-base SEMPRE pertence ao seu representante
        if (baseIdToRepIdx.has(c.municipioId)) {
          const fixedIdx = baseIdToRepIdx.get(c.municipioId);
          chosen[i] = fixedIdx;
          counts[fixedIdx]++;
          continue;
        }

        let bestIdx = 0;
        let bestScore = c.dists[0] + weights[0];
        for (let b = 1; b < numBases; b++) {
          const score = c.dists[b] + weights[b];
          if (score < bestScore) {
            bestScore = score;
            bestIdx = b;
          }
        }
        chosen[i] = bestIdx;
        counts[bestIdx]++;
      }

      return { chosen, counts };
    }

    let result = assignWithWeights();

    if (mode === 'balanced' && numBases > 1 && cities.length > numBases) {
      const target = cities.length / numBases;
      // Escala de passo baseada no diâmetro aproximado das distâncias do Estado
      let maxDist = 100;
      cities.forEach(c => {
        c.dists.forEach(d => {
          if (d > maxDist) maxDist = d;
        });
      });

      let bestSpread = Infinity;
      let bestChosen = result.chosen;
      let bestCounts = result.counts;

      const iterations = 60;
      for (let iter = 0; iter < iterations; iter++) {
        const { chosen, counts } = assignWithWeights();
        const maxC = Math.max(...counts);
        const minC = Math.min(...counts);
        const spread = maxC - minC;

        if (spread < bestSpread) {
          bestSpread = spread;
          bestChosen = chosen;
          bestCounts = counts;
          if (spread <= 1) break;
        }

        // Passo decrescente suave (garante convergência mantendo fronteiras contíguas limpas)
        const step = (maxDist * 0.28) / (1 + iter * 0.18);
        for (let b = 0; b < numBases; b++) {
          const diff = (counts[b] - target) / Math.max(1, target);
          weights[b] += diff * step;
        }

        // Normaliza média dos pesos para zero (evita drift numérico)
        const avgW = weights.reduce((acc, w) => acc + w, 0) / numBases;
        for (let b = 0; b < numBases; b++) {
          weights[b] -= avgW;
        }
      }

      result = { chosen: bestChosen, counts: bestCounts };
    }

    const assignments = cities.map((c, i) => {
      const repIdx = result.chosen[i];
      const assignedBase = normalizedBases[repIdx];
      return {
        municipioId: c.municipioId,
        municipioNome: c.municipioNome,
        repIndex: repIdx,
        representante: assignedBase.representante,
        cor: assignedBase.cor,
        base: assignedBase,
        distanceKm: Math.round(c.dists[repIdx]),
        geoJson: c.feature
      };
    });

    const stats = normalizedBases.map((b, idx) => ({
      repName: b.representante,
      representante: b.representante,
      baseMunicipioId: b.baseMunicipioId,
      baseMunicipioNome: b.baseMunicipioNome,
      cor: b.cor,
      count: result.counts[idx] || 0
    }));

    return {
      assignments,
      stats,
      totalCities: cities.length
    };
  }

  return {
    haversineKm,
    getFeatureCentroid,
    buildCentroidIndex,
    computeDivision
  };
})();

window.DivisionEngine = DivisionEngine;
