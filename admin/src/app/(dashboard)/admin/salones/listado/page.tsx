'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Building2, Loader2, Search, MapPin, Users, CalendarDays, Phone, Mail, ShieldCheck, ExternalLink } from 'lucide-react';

interface Salon {
  id: number;
  nombre_salon: string;
  nit: string | null;
  direccion: string | null;
  telefono: string | null;
  ciudad: string | null;
  plan_saas: string | null;
  id_dueno: number;
  latitude: number | null;
  longitude: number | null;
  location_enabled: boolean;
  location_public: boolean;
  total_colaboradores: number;
  business_profile_id: number;
  business_profile_name: string | null;
  dueno_nombre: string | null;
  dueno_email: string | null;
}

const empty = 'No registrado';
const formatValue = (v: unknown) => v === null || v === undefined || v === '' ? empty : String(v);

function Field({ label, value: fieldValue }: { label: string; value: unknown }) {
  return (
    <div className="min-w-0 rounded-xl bg-[#f8f6f2] p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-[#82796d]">{label}</p>
      <p className="mt-1 break-words text-sm font-semibold text-[#302a24]">{formatValue(fieldValue)}</p>
    </div>
  );
}

function Group({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-[#e5dfd3] bg-white p-5 shadow-sm sm:p-6">
      <div className="mb-4 flex items-center gap-3">
        <span className="rounded-xl bg-[#fbf2e1] p-2 text-[#92702c]">{icon}</span>
        <h2 className="text-lg font-bold text-[#302a24]">{title}</h2>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    </section>
  );
}

export default function SalonListPage() {
  const [query, setQuery] = useState('');
  const [salones, setSalones] = useState<Salon[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selected = useMemo(() => salones.find((salon) => salon.id === selectedId) || null, [salones, selectedId]);

  async function loadSalones(term: string) {
    const normalized = term.trim();
    setLoading(true);
    setError(null);
    setSearched(true);
    try {
      const qs = normalized.length >= 2 ? `?q=${encodeURIComponent(normalized)}` : '';
      const response = await fetch(`/api/admin/salones${qs}`, {
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        cache: 'no-store',
      });
      const payload = await response.json();
      if (!response.ok || payload?.success !== true || !Array.isArray(payload.data)) {
        throw new Error(payload?.error || 'No se pudieron cargar los salones.');
      }
      setSalones(payload.data);
      setSelectedId(payload.data[0]?.id ?? null);
    } catch (cause) {
      setSalones([]);
      setSelectedId(null);
      setError(cause instanceof Error ? cause.message : 'No se pudo conectar con el servicio.');
    } finally {
      setLoading(false);
    }
  }

  function searchSalones(event: React.FormEvent) {
    event.preventDefault();
    void loadSalones(query);
  }

  // Carga el LISTADO GENERAL de salones al entrar, sin necesidad de buscar.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void loadSalones(''); }, []);

  return (
    <main className="min-h-screen space-y-6 bg-[#f7f5f0] p-4 text-[#27231d] sm:p-6 lg:p-8">
      <header className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-700">GlowAdmin / Clientes / Salones</p>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Listado general de salones</h1>
        <p className="max-w-3xl text-sm leading-6 text-[#6c655b]">
          Consulta los salones registrados en la plataforma. Busca por nombre, NIT, dirección, ciudad o dueño.
        </p>
      </header>

      <form onSubmit={searchSalones} className="flex flex-col gap-3 rounded-2xl border border-[#e5dfd3] bg-white p-4 shadow-sm sm:flex-row">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Buscar salón por nombre, NIT, dirección, ciudad o dueño</span>
          <Search className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-[#82796d]" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Nombre, NIT, dirección, ciudad o dueño"
            className="min-h-12 w-full rounded-xl border border-[#ded7cb] bg-white py-3 pl-10 pr-4 text-sm outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-100"
          />
        </label>
        <button disabled={loading} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#302a24] px-6 py-3 text-sm font-semibold text-white hover:bg-black disabled:opacity-60">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          Buscar
        </button>
      </form>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <AlertCircle className="h-5 w-5 shrink-0" />
          {error}
        </div>
      )}

      {searched && salones.length === 0 && !loading && !error && (
        <div className="rounded-2xl border border-[#e5dfd3] bg-white p-10 text-center text-sm text-[#6c655b]">
          No encontramos salones con esos datos.
        </div>
      )}

      {salones.length > 0 && (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(280px,0.7fr)_minmax(0,1.7fr)]">
          <section className="overflow-hidden rounded-2xl border border-[#e5dfd3] bg-white shadow-sm">
            <div className="border-b border-[#eee8de] px-5 py-4">
              <h2 className="font-bold">Resultados</h2>
              <p className="mt-1 text-xs text-[#777064]">
                {salones.length} salón{salones.length === 1 ? '' : 'es'} encontrado{salones.length === 1 ? '' : 's'}
              </p>
            </div>
            <div className="max-h-[70vh] divide-y divide-[#eee8de] overflow-y-auto">
              {salones.map((salon) => (
                <button
                  key={salon.id}
                  type="button"
                  onClick={() => setSelectedId(salon.id)}
                  className={`flex w-full items-center gap-3 p-4 text-left transition hover:bg-[#faf8f4] ${selectedId === salon.id ? 'bg-amber-50' : ''}`}
                >
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#f1eee7] text-[#776442]">
                    <Building2 className="h-5 w-5" />
                  </div>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{salon.nombre_salon}</span>
                    <span className="block truncate text-xs text-[#777064]">
                      {salon.ciudad || 'Sin ciudad'} · {salon.total_colaboradores} colaborador{salon.total_colaboradores === 1 ? '' : 'es'}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </section>

          {selected && (
            <article className="min-w-0 space-y-5">
              <section className="overflow-hidden rounded-2xl border border-[#e5dfd3] bg-white shadow-sm">
                <div className="flex flex-col gap-4 bg-gradient-to-r from-[#fffaf0] to-white p-5 sm:flex-row sm:items-center sm:p-7">
                  <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl bg-[#f1eee7] text-[#776442]">
                    <Building2 className="h-9 w-9" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-2xl font-bold">{selected.nombre_salon}</h2>
                      <span className="rounded-full px-3 py-1 text-xs font-semibold bg-emerald-50 text-emerald-800">
                        Activo
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-[#71685f]">
                      {selected.business_profile_name || 'Sin business profile'} · ID {selected.id}
                    </p>
                  </div>
                </div>
              </section>

              <Group title="Información del salón" icon={<Building2 className="h-5 w-5" />}>
                <Field label="Nombre del salón" value={selected.nombre_salon} />
                <Field label="NIT" value={selected.nit} />
                <Field label="Dirección" value={selected.direccion} />
                <Field label="Ciudad" value={selected.ciudad} />
                <Field label="Teléfono" value={selected.telefono} />
                <Field label="Plan SaaS" value={selected.plan_saas} />
                <Field label="Total colaboradores" value={selected.total_colaboradores} />
                <Field label="Ubicación habilitada" value={selected.location_enabled ? 'Sí' : 'No'} />
                <Field label="Ubicación pública" value={selected.location_public ? 'Sí' : 'No'} />
              </Group>

              <Group title="Coordenadas" icon={<MapPin className="h-5 w-5" />}>
                <Field label="Latitud" value={selected.latitude} />
                <Field label="Longitud" value={selected.longitude} />
              </Group>

              <Group title="Dueño del salón" icon={<ShieldCheck className="h-5 w-5" />}>
                <Field label="Nombre del dueño" value={selected.dueno_nombre} />
                <Field label="Correo del dueño" value={selected.dueno_email} />
                <Field label="ID del dueño" value={selected.id_dueno} />
              </Group>

              <Group title="Business Profile" icon={<Users className="h-5 w-5" />}>
                <Field label="Business Profile ID" value={selected.business_profile_id} />
                <Field label="Nombre del Business Profile" value={selected.business_profile_name} />
              </Group>
            </article>
          )}
        </div>
      )}

      {!searched && (
        <div className="rounded-2xl border border-dashed border-[#d8cfbf] bg-white/70 p-10 text-center text-sm text-[#6c655b]">
          <Search className="mx-auto mb-3 h-8 w-8 text-[#92702c]" />
          Busca un salón por nombre, NIT, dirección, ciudad o dueño para consultar su información.
        </div>
      )}
    </main>
  );
}