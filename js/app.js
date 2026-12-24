/* Standalone Runtime Shim (sehir-bisiklet) — zero-backend, zero-login, localStorage-only via VibeRuntime */
window.__VIBE_STANDALONE__ = true;
window.__VIBE_APP_ID__ = "sehir-bisiklet";
if (typeof window.isLoggedIn !== 'function') window.isLoggedIn = function () { return false; };
if (typeof window.getCurrentUser !== 'function') window.getCurrentUser = function () { return null; };
if (typeof window.syncAppUserData !== 'function') window.syncAppUserData = async function () { return null; };
if (typeof window.saveAppUserData !== 'function') window.saveAppUserData = async function (aid, k, v) {
  return window.VibeRuntime ? window.VibeRuntime.storage.set(aid, k, v) : false;
};

function isBisikletStandalone() {
  if (typeof window !== 'undefined' && window.__VIBE_STANDALONE__ === true) return true;
  if (typeof window !== 'undefined' && window.VibeRuntime && window.VibeRuntime.isStandalone === true) return true;
  try {
    const h = (window.location && window.location.hostname) || '';
    const p = (window.location && window.location.protocol) || '';
    return p === 'file:' || h.endsWith('.github.io');
  } catch (_) { return false; }
}

let bikeMap = null;
// XSS Prevention: HTML escape utility
function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

        let stationMarkers = [];
        let currentStations = [];
        let allNetworks = [];
        let activeSelectedStation = null;

        function initBikeMap() {
          bikeMap = L.map('bike-map', {
            center: [41.0082, 28.9784],
            zoom: 12
          });

          L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '&copy; OpenStreetMap contributors',
            maxZoom: 19
          }).addTo(bikeMap);
        }

        async function loadNetworks() {
          try {
            let data;
            if (isBisikletStandalone()) {
              const res = await fetch('https://api.citybik.es/v2/networks?fields=id,name,city,country,location');
              if (!res.ok) throw new Error('CityBikes ağ listesi alınamadı');
              const raw = await res.json();
              const formatted = (raw.networks || []).map(n => ({
                id: n.id, name: n.name, city: (n.location && n.location.city) || n.name,
                country: (n.location && n.location.country) || '',
                latitude: (n.location && n.location.latitude) || 0,
                longitude: (n.location && n.location.longitude) || 0
              })).filter(n => n.id && n.latitude !== 0);
              data = { success: true, count: formatted.length, networks: formatted };
            } else {
              const res = await fetch('/api/bisiklet/networks');
              data = await res.json();
            }
            if (!data.success) throw new Error(data.error);

            allNetworks = data.networks || [];
            const select = document.getElementById('select-network');

            // Şehir adına göre sırala
            allNetworks.sort((a, b) => a.city.localeCompare(b.city));

            window.vibeSetHTML(select, allNetworks.map(n => `
              <option value="${escapeHtml(n.id)}">${escapeHtml(n.city)} - ${escapeHtml(n.name)} (${escapeHtml(n.country)})</option>
            `).join(''));

            // Varsayılan: İstanbul İsbike veya ilk ağ
            const defaultNet = allNetworks.find(n => n.id === 'isbike' || n.city.toLowerCase().includes('istanbul')) || allNetworks[0];
            if (defaultNet) {
              select.value = defaultNet.id;
              loadNetworkStations(defaultNet.id);
            }
          } catch(err) {
            (window.showToast ? window.showToast('Bisiklet şebekeleri yüklenemedi: ' + err.message) : console.warn('Bisiklet şebekeleri yüklenemedi: ' + err.message));
          }
        }

        async function loadNetworkStations(netId) {
          document.getElementById('bike-net-status').innerText = 'Duraklar Yükleniyor...';

          try {
            let data;
            if (isBisikletStandalone()) {
              const cleanId = String(netId || '').trim().toLowerCase().replace(/[^a-z0-9\-]/g, '').slice(0, 60);
              const res = await fetch(`https://api.citybik.es/v2/networks/${encodeURIComponent(cleanId)}`);
              if (!res.ok) throw new Error('Ağ istasyon verileri alınamadı');
              const raw = await res.json();
              const net = raw.network || {};
              const stations = (net.stations || []).map(s => ({
                id: s.id, name: s.name || 'İstasyon', emptySlots: s.empty_slots ?? null,
                freeBikes: s.free_bikes ?? 0, latitude: s.latitude, longitude: s.longitude, timestamp: s.timestamp
              }));
              data = {
                success: true,
                network: {
                  id: net.id, name: net.name, city: (net.location && net.location.city) || '',
                  country: (net.location && net.location.country) || '',
                  latitude: (net.location && net.location.latitude) || 0,
                  longitude: (net.location && net.location.longitude) || 0
                },
                stationCount: stations.length,
                stations
              };
            } else {
              const res = await fetch(`/api/bisiklet/network/${encodeURIComponent(netId)}`);
              data = await res.json();
            }
            if (!data.success) throw new Error(data.error);

            currentStations = data.stations || [];
            const net = data.network || {};

            // İstatistikler
            let totalBikes = 0;
            let totalEmpty = 0;
            currentStations.forEach(s => {
              totalBikes += (s.freeBikes || 0);
              totalEmpty += (s.emptySlots || 0);
            });

            document.getElementById('stat-total-stations').innerText = currentStations.length;
            document.getElementById('stat-free-bikes').innerText = Number(totalBikes).toLocaleString('tr-TR');
            document.getElementById('stat-empty-slots').innerText = Number(totalEmpty).toLocaleString('tr-TR');
            document.getElementById('stat-city-label').innerText = net.city || net.name;
            document.getElementById('stat-country-label').innerText = (net.country || '') + ' Şebekesi';
            document.getElementById('bike-net-status').innerText = 'Canlı Duraklar Açık';

            // Harita Markerlarını Temizle & Çiz
            renderMapMarkers(net.latitude, net.longitude);
            renderStationList(currentStations);
          } catch(err) {
            document.getElementById('bike-net-status').innerText = 'Bağlantı Hatası';
          }
        }

        function renderMapMarkers(centerLat, centerLon) {
          // Eski markerları temizle
          stationMarkers.forEach(m => m.remove());
          stationMarkers = [];

          if (currentStations.length > 0) {
            const group = [];
            currentStations.forEach(s => {
              if (!s.latitude || !s.longitude) return;

              const bikes = s.freeBikes || 0;
              let color = '#10b981'; // yeşil
              if (bikes === 0) color = '#f43f5e'; // kırmızı
              else if (bikes <= 4) color = '#f59e0b'; // sarı

              const customIcon = L.divIcon({
                html: `<div class="bike-station-dot" data-vibe-bg="${color}">${bikes}</div>`,
                className: 'bike-station-marker',
                iconSize: [18, 18]
              });

              const marker = L.marker([s.latitude, s.longitude], { icon: customIcon })
                .addTo(bikeMap)
                .bindPopup(`<strong>${escapeHtml(s.name)}</strong><br>Müsait: ${s.freeBikes}<br>🅿️ Boş Park: ${s.emptySlots || 0}`);

              marker.on('click', () => {
                selectStation(s);
              });

              stationMarkers.push(marker);
              group.push([s.latitude, s.longitude]);
            });

            if (group.length > 0) {
              bikeMap.fitBounds(group, { padding: [40, 40], maxZoom: 14 });
            }
          } else if (centerLat && centerLon) {
            bikeMap.setView([centerLat, centerLon], 12);
          }
        }

        function selectStation(s) {
          activeSelectedStation = s;
          document.getElementById('sel-station-name').innerText = s.name;
          document.getElementById('sel-free-bikes').innerText = s.freeBikes;
          document.getElementById('sel-empty-slots').innerText = s.emptySlots !== null ? s.emptySlots : 'N/A';
          document.getElementById('sel-status').innerText = s.freeBikes > 0 ? 'Müsait Bisiklet Var' : 'Bisiklet Tükendi';
        }

        function centerOnSelectedStation() {
          if (activeSelectedStation && bikeMap) {
            bikeMap.setView([activeSelectedStation.latitude, activeSelectedStation.longitude], 16, { animate: true });
          }
        }

        function renderStationList(list) {
          const box = document.getElementById('stations-list-box');
          document.getElementById('filtered-count').innerText = list.length;

          if (list.length === 0) {
            window.vibeSetHTML(box, '<div class="py-4 text-center text-mistral-stone">İstasyon bulunamadı.</div>');
            return;
          }

          window.__renderedBikeStations = list.slice(0, 30);
          window.vibeSetHTML(box, window.__renderedBikeStations.map((s, idx) => `
            <div data-vibe-onclick="selectStationByIdx|n:${idx}" class="p-2.5 rounded-lg text-mistral-ink font-bold bg-mistral-cream-light hover:bg-mistral-cream border border-mistral-hairline cursor-pointer flex items-center justify-between transition">
              <span class="font-medium text-mistral-ink truncate max-w-[170px]">${escapeHtml(s.name)}</span>
              <div class="flex items-center gap-1 text-[11px] font-bold">
                <span class="text-emerald-700">${s.freeBikes}</span>
                <span class="text-mistral-stone">•</span>
                <span class="text-mistral-slate">🅿️ ${s.emptySlots || 0}</span>
              </div>
            </div>
          `).join(''));
        }

        function selectStationAndCenter(s) {
          selectStation(s);
          centerOnSelectedStation();
        }
        window.selectStationByIdx = function(idx) {
          const s = (window.__renderedBikeStations || [])[idx];
          if (s) selectStationAndCenter(s);
        };

        function filterStationList() {
          const q = (document.getElementById('filter-station-input').value || '').trim().toLowerCase();
          const filtered = currentStations.filter(s => s.name.toLowerCase().includes(q));
          renderStationList(filtered);
        }

        function onNetworkChange() {
          const netId = document.getElementById('select-network').value;
          if (netId) loadNetworkStations(netId);
        }

        function selectCityById(id) {
          const select = document.getElementById('select-network');
          let targetId = id;

          // CityBikes API esleme notlari (2026-09-29 canli dogrulama):
          // - Istanbul (Isbike) API'de YOK; TR'de yalnizca baksi-antalya, baksi-cabis, baksi-nilesplit var.
          // - Paris butonu 'velib-metropole' gonderiyor; API'deki guncel id 'velib'.
          if (targetId === 'velib-metropole') {
            const fr = allNetworks.find(n => n.id === 'velib' || String(n.name || '').toLowerCase().includes('velib'));
            if (fr) targetId = fr.id;
          }

          select.value = targetId;
          loadNetworkStations(targetId);
        }

        document.addEventListener('DOMContentLoaded', () => {
          initBikeMap();
          loadNetworks();
        });
