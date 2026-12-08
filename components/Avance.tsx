'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAviso } from './Ui';
import { fechaCorta, hoy } from '@/lib/formato';

type Etapa = {
  id: number; orden: number; grupo: string; nombre: string; rubro_id: number | null;
  responsable: string | null; plan_inicio: string | null; plan_fin: string | null;
  real_inicio: string | null; real_fin: string | null;
  aprobada_por: string | null; aprobada_at: string | null; notas: string | null;
};
type EstadoCtrl = 'pendiente' | 'ok' | 'observado' | 'no_aplica';
type Control = {
  id: number; etapa_id: number; orden: number; texto: string; antes_de_tapar: boolean;
  estado: EstadoCtrl; nota: string | null; fotos: string[];
  actualizado_por: string | null; actualizado_at: string | null;
};
type Estado = 'aprobada' | 'observada' | 'lista' | 'en_curso' | 'pendiente';

const BUCKET = 'obra-fotos';

const ETIQUETA: Record<Estado, string> = {
  aprobada: 'aprobada', observada: 'con observaciones', lista: 'lista para aprobar',
  en_curso: 'en curso', pendiente: 'pendiente',
};
const CHIP: Record<Estado, string> = {
  aprobada: '', observada: 'tarde', lista: 'pronto', en_curso: 'pronto', pendiente: 'gris',
};

const dias = (a: string, b: string) =>
  Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

function estadoDe(e: Etapa, cs: Control[]): Estado {
  if (e.aprobada_at) return 'aprobada';
  if (cs.some((c) => c.estado === 'observado')) return 'observada';
  if (cs.length && cs.every((c) => c.estado === 'ok' || c.estado === 'no_aplica')) return 'lista';
  if (e.real_inicio || cs.some((c) => c.estado !== 'pendiente')) return 'en_curso';
  return 'pendiente';
}

function atrasoDe(e: Etapa, est: Estado, h: string): { dias: number; texto: string } | null {
  if (est === 'aprobada') return null;
  if (e.plan_fin && e.plan_fin < h) {
    const d = dias(e.plan_fin, h);
    return { dias: d, texto: `${d} d de atraso` };
  }
  if (e.plan_inicio && e.plan_inicio < h && !e.real_inicio && est === 'pendiente') {
    const d = dias(e.plan_inicio, h);
    return { dias: d, texto: `debía empezar hace ${d} d` };
  }
  return null;
}

async function achicar(f: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(f);
    const max = 1800;
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas');
    cv.width = Math.round(bmp.width * k);
    cv.height = Math.round(bmp.height * k);
    cv.getContext('2d')!.drawImage(bmp, 0, 0, cv.width, cv.height);
    const b = await new Promise<Blob | null>((r) => cv.toBlob(r, 'image/jpeg', 0.82));
    return b || f;
  } catch {
    return f;
  }
}

export default function Avance({ email }: { email: string }) {
  const avisar = useAviso();
  const [etapas, setEtapas] = useState<Etapa[]>([]);
  const [controles, setControles] = useState<Control[]>([]);
  const [cargando, setCargando] = useState(true);
  const [vista, setVista] = useState<'activas' | 'todas'>('activas');
  const [abierta, setAbierta] = useState<number | null>(null);

  const cargar = useCallback(async () => {
    const [e, c] = await Promise.all([
      supabase.from('obra_etapas').select('*').order('orden'),
      supabase.from('obra_controles').select('*').order('orden'),
    ]);
    if (e.error || c.error) avisar((e.error || c.error)!.message, true);
    setEtapas((e.data as Etapa[]) || []);
    setControles((c.data as Control[]) || []);
    setCargando(false);
  }, [avisar]);

  useEffect(() => { void cargar(); }, [cargar]);

  const h = hoy();
  const filas = useMemo(() => etapas.map((e) => {
    const cs = controles.filter((c) => c.etapa_id === e.id);
    const est = estadoDe(e, cs);
    return {
      e, cs, est,
      atraso: atrasoDe(e, est, h),
      ok: cs.filter((c) => c.estado === 'ok' || c.estado === 'no_aplica').length,
      obs: cs.filter((c) => c.estado === 'observado').length,
      fotos: cs.reduce((n, c) => n + c.fotos.length, 0),
    };
  }), [etapas, controles, h]);

  if (cargando) return <section className="pantalla"><p className="cargando">Cargando avance…</p></section>;

  const aprobadas = filas.filter((f) => f.est === 'aprobada').length;
  const atrasadas = filas.filter((f) => f.atraso).length;
  const observ = filas.reduce((n, f) => n + f.obs, 0);
  const totC = controles.length;
  const okC = filas.reduce((n, f) => n + f.ok, 0);

  const en14 = new Date(Date.parse(h) + 14 * 86400000).toISOString().slice(0, 10);
  const activa = (f: typeof filas[number]) =>
    f.est !== 'aprobada' && (f.est !== 'pendiente' || !!f.atraso || (!!f.e.plan_inicio && f.e.plan_inicio <= en14));
  const visibles = vista === 'todas' ? filas : filas.filter(activa);
  const grupos = [...new Set(visibles.map((f) => f.e.grupo))];
  const actual = filas.find((f) => f.e.id === abierta);

  return (
    <section className="pantalla">
      <div className="kpis">
        <div className="kpi"><div className="lbl">Etapas aprobadas</div>
          <div className="val">{aprobadas}<span className="alt"> / {filas.length}</span></div></div>
        <div className="kpi"><div className="lbl">Controles OK</div>
          <div className="val">{totC ? Math.round((okC / totC) * 100) : 0}%</div>
          <div className="alt">{okC} de {totC}</div></div>
        <div className="kpi"><div className="lbl">Atrasadas</div>
          <div className={'val' + (atrasadas ? ' neg' : '')}>{atrasadas}</div></div>
        <div className="kpi"><div className="lbl">Observaciones abiertas</div>
          <div className={'val' + (observ ? ' warn' : '')}>{observ}</div></div>
      </div>

      <div className="seg" style={{ marginBottom: 12 }}>
        <button aria-pressed={vista === 'activas'} onClick={() => setVista('activas')}>En curso y próximas</button>
        <button aria-pressed={vista === 'todas'} onClick={() => setVista('todas')}>Todas</button>
      </div>

      {!visibles.length && <div className="card"><div className="vacio">Nada en curso ni en las próximas dos semanas.</div></div>}

      {grupos.map((g) => (
        <div className="card" key={g}>
          <h2>{g}</h2>
          {visibles.filter((f) => f.e.grupo === g).map((f) => (
            <button className="etapa" key={f.e.id} onClick={() => setAbierta(f.e.id)}>
              <div className="etapa-head">
                <div className="t">{f.e.orden}. {f.e.nombre}</div>
                <span className={'chip ' + CHIP[f.est]}>{ETIQUETA[f.est]}</span>
              </div>
              <div className="pista"><i className="g" style={{ width: `${f.cs.length ? (f.ok / f.cs.length) * 100 : 0}%` }} />
                {f.obs > 0 && <i className="x" style={{ width: `${(f.obs / f.cs.length) * 100}%` }} />}</div>
              <div className="etapa-pie">
                <span>
                  {f.e.plan_inicio ? `Plan ${fechaCorta(f.e.plan_inicio)}–${fechaCorta(f.e.plan_fin || '')}` : 'Sin fecha'}
                  {f.e.responsable ? ` · ${f.e.responsable}` : ''}
                </span>
                <span>
                  {f.atraso && <b className="neg">{f.atraso.texto} · </b>}
                  {f.ok}/{f.cs.length}{f.fotos ? ` · ${f.fotos} fotos` : ''}
                </span>
              </div>
            </button>
          ))}
        </div>
      ))}

      {actual && (
        <Detalle
          key={actual.e.id}
          fila={actual}
          email={email}
          onCerrar={() => setAbierta(null)}
          onEtapa={(e) => setEtapas((xs) => xs.map((x) => (x.id === e.id ? e : x)))}
          onControl={(c) => setControles((xs) => xs.map((x) => (x.id === c.id ? c : x)))}
        />
      )}
    </section>
  );
}

function Detalle({
  fila, email, onCerrar, onEtapa, onControl,
}: {
  fila: { e: Etapa; cs: Control[]; est: Estado; atraso: { texto: string } | null };
  email: string;
  onCerrar: () => void;
  onEtapa: (e: Etapa) => void;
  onControl: (c: Control) => void;
}) {
  const avisar = useAviso();
  const { e, cs, est } = fila;
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [subiendo, setSubiendo] = useState<number | null>(null);
  const [ver, setVer] = useState<string | null>(null);

  const paths = useMemo(() => cs.flatMap((c) => c.fotos), [cs]);
  useEffect(() => {
    const faltan = paths.filter((p) => !urls[p]);
    if (!faltan.length) return;
    void supabase.storage.from(BUCKET).createSignedUrls(faltan, 3600).then(({ data }) => {
      if (!data) return;
      setUrls((u) => {
        const n = { ...u };
        data.forEach((d) => { if (d.path && d.signedUrl) n[d.path] = d.signedUrl; });
        return n;
      });
    });
  }, [paths, urls]);

  const guardarEtapa = async (cambios: Partial<Etapa>) => {
    const { data, error } = await supabase.from('obra_etapas').update(cambios).eq('id', e.id).select().single();
    if (error) { avisar(error.message, true); return; }
    onEtapa(data as Etapa);
  };

  const guardarControl = async (c: Control, cambios: Partial<Control>) => {
    const { data, error } = await supabase.from('obra_controles')
      .update({ ...cambios, actualizado_por: email, actualizado_at: new Date().toISOString() })
      .eq('id', c.id).select().single();
    if (error) { avisar(error.message, true); return; }
    onControl(data as Control);
    if (e.aprobada_at && cambios.estado && cambios.estado !== 'ok' && cambios.estado !== 'no_aplica') {
      await guardarEtapa({ aprobada_at: null, aprobada_por: null });
      avisar('La etapa volvió a quedar abierta');
    }
  };

  const marcar = (c: Control, estado: EstadoCtrl) => {
    const nuevo = c.estado === estado ? 'pendiente' : estado;
    void guardarControl(c, { estado: nuevo });
    if (nuevo !== 'pendiente' && !e.real_inicio) void guardarEtapa({ real_inicio: hoy() });
  };

  const subir = async (c: Control, files: FileList | null) => {
    if (!files?.length) return;
    setSubiendo(c.id);
    const nuevas: string[] = [];
    for (const f of Array.from(files)) {
      const blob = await achicar(f);
      const ext = blob.type === 'image/jpeg' ? 'jpg' : (f.name.split('.').pop() || 'jpg').toLowerCase();
      const path = `etapa-${e.orden}/control-${c.id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
      const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || f.type });
      if (error) { avisar(error.message, true); continue; }
      nuevas.push(path);
    }
    if (nuevas.length) await guardarControl(c, { fotos: [...c.fotos, ...nuevas] });
    setSubiendo(null);
  };

  const borrarFoto = async (c: Control, p: string) => {
    if (!confirm('¿Borrar esta foto?')) return;
    await supabase.storage.from(BUCKET).remove([p]);
    await guardarControl(c, { fotos: c.fotos.filter((x) => x !== p) });
    setVer(null);
  };

  const aprobar = async () => {
    await guardarEtapa({ aprobada_por: email, aprobada_at: new Date().toISOString(), real_fin: e.real_fin || hoy() });
    avisar('Etapa aprobada');
  };

  const pendientesTapar = cs.filter((c) => c.antes_de_tapar && c.estado !== 'ok' && c.estado !== 'no_aplica').length;
  const puedeAprobar = est === 'lista';

  return (
    <div className="modal" onClick={(ev) => { if (ev.target === ev.currentTarget) onCerrar(); }}>
      <div className="modal-box">
        <div className="etapa-head">
          <h3>{e.orden}. {e.nombre}</h3>
          <button className="btn sec mini" onClick={onCerrar}>Cerrar</button>
        </div>
        <div style={{ marginTop: 6 }}>
          <span className={'chip ' + CHIP[est]}>{ETIQUETA[est]}</span>
          {fila.atraso && <span className="chip tarde" style={{ marginLeft: 6 }}>{fila.atraso.texto}</span>}
        </div>
        {e.aprobada_at && (
          <div className="conv">Aprobada por {e.aprobada_por} el {new Date(e.aprobada_at).toLocaleDateString('es-AR')}</div>
        )}
        {pendientesTapar > 0 && !e.aprobada_at && (
          <div className="conv malo">
            {pendientesTapar} {pendientesTapar === 1 ? 'control' : 'controles'} a verificar antes de tapar
          </div>
        )}

        <div className="fila">
          <div><label>Plan inicio</label>
            <input type="date" defaultValue={e.plan_inicio || ''} onBlur={(ev) => ev.target.value !== (e.plan_inicio || '') && guardarEtapa({ plan_inicio: ev.target.value || null })} /></div>
          <div><label>Plan fin</label>
            <input type="date" defaultValue={e.plan_fin || ''} onBlur={(ev) => ev.target.value !== (e.plan_fin || '') && guardarEtapa({ plan_fin: ev.target.value || null })} /></div>
        </div>
        <div className="fila">
          <div><label>Inicio real</label>
            <input type="date" defaultValue={e.real_inicio || ''} key={'ri' + e.real_inicio} onBlur={(ev) => ev.target.value !== (e.real_inicio || '') && guardarEtapa({ real_inicio: ev.target.value || null })} /></div>
          <div><label>Fin real</label>
            <input type="date" defaultValue={e.real_fin || ''} key={'rf' + e.real_fin} onBlur={(ev) => ev.target.value !== (e.real_fin || '') && guardarEtapa({ real_fin: ev.target.value || null })} /></div>
        </div>
        <label>Responsable</label>
        <input defaultValue={e.responsable || ''} placeholder="Quién la ejecuta"
          onBlur={(ev) => ev.target.value !== (e.responsable || '') && guardarEtapa({ responsable: ev.target.value || null })} />

        <h3 style={{ marginTop: 18 }}>Controles</h3>
        <div className="hint" style={{ marginTop: 0 }}>Tocá OK u Obs. Tocá de nuevo para volver a pendiente.</div>
        {cs.map((c) => (
          <div className={'ctrl ' + c.estado} key={c.id}>
            <div className="ctrl-t">
              {c.texto}
              {c.antes_de_tapar && <span className="chip tarde" style={{ marginLeft: 6 }}>antes de tapar</span>}
            </div>
            <div className="ctrl-btns">
              <button aria-pressed={c.estado === 'ok'} className="ok" onClick={() => marcar(c, 'ok')}>OK</button>
              <button aria-pressed={c.estado === 'observado'} className="obs" onClick={() => marcar(c, 'observado')}>Obs</button>
              <button aria-pressed={c.estado === 'no_aplica'} onClick={() => marcar(c, 'no_aplica')}>N/A</button>
              <label className="foto-btn">
                {subiendo === c.id ? '…' : '📷'}
                <input type="file" accept="image/*" multiple hidden onChange={(ev) => { void subir(c, ev.target.files); ev.target.value = ''; }} />
              </label>
            </div>
            {(c.estado === 'observado' || c.nota) && (
              <input className="ctrl-nota" defaultValue={c.nota || ''} placeholder="Qué hay que corregir"
                onBlur={(ev) => ev.target.value !== (c.nota || '') && guardarControl(c, { nota: ev.target.value || null })} />
            )}
            {c.fotos.length > 0 && (
              <div className="fotos">
                {c.fotos.map((p) => (
                  <button key={p} onClick={() => setVer(p)}>
                    {urls[p] ? <img src={urls[p]} alt="" /> : <span />}
                  </button>
                ))}
              </div>
            )}
            {c.actualizado_at && (
              <div className="ctrl-quien">{c.actualizado_por} · {new Date(c.actualizado_at).toLocaleDateString('es-AR')}</div>
            )}
            {ver && c.fotos.includes(ver) && (
              <div className="visor" onClick={() => setVer(null)}>
                {urls[ver] && <img src={urls[ver]} alt="" />}
                <button className="btn peligro mini" onClick={(ev) => { ev.stopPropagation(); void borrarFoto(c, ver); }}>Borrar foto</button>
              </div>
            )}
          </div>
        ))}

        <label>Notas de la etapa</label>
        <textarea defaultValue={e.notas || ''}
          onBlur={(ev) => ev.target.value !== (e.notas || '') && guardarEtapa({ notas: ev.target.value || null })} />

        {e.aprobada_at ? (
          <button className="btn sec" onClick={() => guardarEtapa({ aprobada_at: null, aprobada_por: null })}>Reabrir etapa</button>
        ) : (
          <button className="btn" disabled={!puedeAprobar} onClick={aprobar}>
            {puedeAprobar ? 'Aprobar etapa' : 'Para aprobar, todos los controles en OK o N/A'}
          </button>
        )}
      </div>
    </div>
  );
}
