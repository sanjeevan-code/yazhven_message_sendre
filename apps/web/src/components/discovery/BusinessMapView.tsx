import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { BusinessRecord } from "@/lib/api";

interface BusinessMapViewProps {
  businesses: BusinessRecord[];
}

export function BusinessMapView({ businesses }: BusinessMapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);

  const mappable = businesses.filter(
    (b) => typeof b.latitude === "number" && typeof b.longitude === "number"
  );

  useEffect(() => {
    if (!containerRef.current || mappable.length === 0) return;

    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
    }

    const first = mappable[0];
    const map = L.map(containerRef.current).setView(
      [first.latitude as number, first.longitude as number],
      13
    );
    mapRef.current = map;

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19
    }).addTo(map);

    const bounds = L.latLngBounds([]);

    for (const biz of mappable) {
      const lat = biz.latitude as number;
      const lng = biz.longitude as number;
      bounds.extend([lat, lng]);

      const marker = L.circleMarker([lat, lng], {
        radius: 7,
        color: biz.hasWebsite ? "#475569" : "#0284c7",
        fillColor: biz.hasWebsite ? "#94a3b8" : "#0ea5e9",
        fillOpacity: 0.85,
        weight: 2
      }).addTo(map);

      const websiteLabel = biz.hasWebsite ? "Has Website" : "No Website (High Lead Potential)";
      marker.bindPopup(
        `<div style="font-size:12px;line-height:1.4;">
          <strong>${biz.name}</strong><br/>
          <span>${biz.category}</span><br/>
          <span>${websiteLabel} · Score: ${biz.leadScore}</span>
        </div>`
      );
    }

    if (mappable.length > 1) {
      map.fitBounds(bounds, { padding: [24, 24] });
    }

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [mappable]);

  if (mappable.length === 0) {
    return (
      <div className="h-80 flex items-center justify-center rounded-md border border-dashed border-slate-200 text-sm text-slate-500">
        No geographic coordinates available for the current results.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-4 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-sky-500 inline-block" /> No Website
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-slate-400 inline-block" /> Has Website
        </span>
        <span className="text-slate-400">Showing {mappable.length} pinned locations</span>
      </div>
      <div
        ref={containerRef}
        className="h-96 w-full rounded-md border border-slate-200 overflow-hidden z-0"
      />
    </div>
  );
}
