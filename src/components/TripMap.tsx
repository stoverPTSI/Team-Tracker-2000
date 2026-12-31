import { useEffect, useRef } from 'react';
import * as L from 'leaflet';
import { MarkerClusterGroup } from 'leaflet.markercluster';
import { colorFor, initials, lastFirstName, type Person, type Trip } from '../lib/types';
import { formatRange } from '../lib/dates';

// leaflet.markercluster v2 ships types written against Leaflet 2; describe the parts we use against Leaflet 1.9.
type ClusterGroup = L.FeatureGroup & {
  addLayers(markers: L.Layer[]): void;
  zoomToShowLayer(marker: L.Marker, callback: () => void): void;
};

const US_CENTER: L.LatLngExpression = [39.5, -98.35];
const US_ZOOM = 4;
const LOWER_48 = L.latLngBounds([24.4, -124.8], [49.4, -66.9]);

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function locationLabel(t: Trip): string {
  return `${t.city}, ${t.state}`;
}

function tooltipHtml(t: Trip, person: Person | undefined): string {
  return `<div class="tt-tip">
    <div class="tt-tip-name">${esc(lastFirstName(person))}</div>
    ${t.event_name ? `<div class="tt-tip-event">${esc(t.event_name)}</div>` : ''}
    <div class="tt-tip-loc">${esc(t.address ? `${t.address}, ` : '')}${esc(locationLabel(t))}</div>
    <div class="tt-tip-dates">${esc(formatRange(t.start_date, t.end_date))}</div>
  </div>`;
}

function pinIcon(person: Person | undefined, userId: string): L.DivIcon {
  return L.divIcon({
    className: 'tt-pin-wrap',
    html: `<div class="tt-pin" style="--pin:${colorFor(userId)}"><span>${esc(initials(person))}</span></div>`,
    iconSize: [32, 42],
    iconAnchor: [16, 42],
    tooltipAnchor: [0, -38],
  });
}

interface Props {
  trips: Trip[];
  listed: Trip[]; // the same trips, in the order shown beside the map
  people: Map<string, Person>;
  focusTripId: string | null;
}

export function TripMap({ trips, listed, people, focusTripId }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const clusterRef = useRef<ClusterGroup | null>(null);
  const markersRef = useRef(new Map<string, L.Marker>());
  const orderRef = useRef(new Map<string, number>());
  orderRef.current = new Map(listed.map((t, i) => [t.id, i]));

  useEffect(() => {
    if (!el.current) return;
    const map = L.map(el.current, { center: US_CENTER, zoom: US_ZOOM, minZoom: 2, zoomSnap: 0.25, worldCopyJump: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);

    const cluster = new MarkerClusterGroup({
      showCoverageOnHover: false,
      maxClusterRadius: 40,
      spiderfyOnMaxZoom: true,
      iconCreateFunction: (c: { getChildCount(): number }) =>
        L.divIcon({ html: `<span>${c.getChildCount()}</span>`, className: 'tt-cluster', iconSize: L.point(40, 40) }),
    } as object) as unknown as ClusterGroup;

    // Hovering a group of pins lists everyone in it.
    cluster.on('clustermouseover', (e: L.LeafletEvent) => {
      const group = e.propagatedFrom as L.Marker & { getAllChildMarkers(): L.Marker[] };
      const rows = group
        .getAllChildMarkers()
        .map((m) => m.options as { ttSummary?: string; ttId?: string })
        .sort((a, b) => (orderRef.current.get(a.ttId ?? '') ?? 0) - (orderRef.current.get(b.ttId ?? '') ?? 0)) // same order as the list beside the map
        .map((o) => o.ttSummary ?? '');
      const shown = rows.slice(0, 10).join('');
      const more = rows.length > 10 ? `<div class="tt-tip-more">+${rows.length - 10} more. Zoom in to see all.</div>` : '';
      group.bindTooltip(`<div class="tt-tip tt-tip-list">${shown}${more}</div>`, { direction: 'top', offset: [0, -18] }).openTooltip();
    });
    cluster.on('clustermouseout', (e: L.LeafletEvent) => {
      (e.propagatedFrom as L.Marker).unbindTooltip();
    });

    map.addLayer(cluster);
    mapRef.current = map;
    clusterRef.current = cluster;
    // Leaflet caches its container size; re-measure when the layout settles or the window resizes,
    // otherwise pins are drawn offset from their real coordinates.
    const resize = new ResizeObserver(() => map.invalidateSize());
    resize.observe(el.current);
    return () => {
      resize.disconnect();
      map.remove();
      mapRef.current = null;
      clusterRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const cluster = clusterRef.current;
    if (!map || !cluster) return;
    map.invalidateSize();
    cluster.clearLayers();
    markersRef.current.clear();
    const markers = trips.map((t) => {
      const person = people.get(t.user_id);
      const summary = `<div class="tt-tip-row"><i style="background:${colorFor(t.user_id)}"></i><b>${esc(lastFirstName(person))}</b> ${esc(locationLabel(t))} · ${esc(formatRange(t.start_date, t.end_date))}</div>`;
      const m = L.marker([t.latitude, t.longitude], {
        icon: pinIcon(person, t.user_id),
        title: `${lastFirstName(person)}: ${locationLabel(t)}`,
        alt: lastFirstName(person),
        ttSummary: summary,
        ttId: t.id,
      } as L.MarkerOptions);
      m.bindTooltip(tooltipHtml(t, person), { direction: 'top', className: 'tt-tooltip' });
      m.on('click', () => m.openTooltip()); // touch screens have no hover
      markersRef.current.set(t.id, m);
      return m;
    });
    cluster.addLayers(markers);
    if (markers.length > 0) {
      map.fitBounds(L.latLngBounds(markers.map((m) => m.getLatLng())).pad(0.25), { maxZoom: 7 });
    } else {
      map.fitBounds(LOWER_48);
    }
  }, [trips, people]);

  useEffect(() => {
    if (!focusTripId) return;
    const marker = markersRef.current.get(focusTripId);
    const cluster = clusterRef.current;
    if (marker && cluster) cluster.zoomToShowLayer(marker, () => marker.openTooltip());
  }, [focusTripId]);

  return <div ref={el} className="map" role="region" aria-label="Map of employee travel" />;
}
