'use client';

import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useDatos } from './Datos';
import { useAviso } from './Ui';
import { Dispersion } from './Graficos';
import { ars, hoy } from '@/lib/formato';

export default function Cambio() {
  const { fx, cotizaciones, tcRef, gastos, recargar } = useDatos();
  const avisar = useAviso();
  const [sincronizando, setSincronizando] = useState(false);
  const [fecha, setFecha] = useState(hoy());
  const [valor, setValor] = useState('');
  const [nota, setNota] = useState('');
  const [guardando, setGuardando] = useState(false);

  const sincronizar = async () => {
    setSincronizando(true);
    const { data, error } = await supabase.rpc('obra_sync_fx');
    setSincronizando(false);
    if (error) { avisar(error.message, true); return; }
    avisar(`${data ?? 0} operaciones de cambio sincronizadas`);
    await recargar();
  };

  const guardar = async () => {
    const tc = parseFloat(valor) || 0;
    if (tc <= 0) { avisar('Escribí un valor mayor a cero.', true); return; }
    setGuardando(true);
    const { error } = await supabase
      .from('obra_cotizaciones')
      .upsert({ fecha, tc, nota: nota.trim() || null }, { onConflict: 'fecha' });
    setGuardando(false);
    if (error) { avisar(error.message, true); return; }
    avisar(`Cotización del ${fecha.split('-').reverse().join('/')}: ${ars(tc)}`);
    setValor(''); setNota('');
    await recargar();
  };

  const borrar = async (f: string) => {
    if (!confirm(`¿Borrar la cotización del ${f.split('-').reverse().join('/')}?`)) return;
    const { error } = await supabase.from('obra_cotizaciones').delete().eq('fecha', f);
    if (error) { avisar(error.message, true); return; }
    avisar('Cotización borrada');
    await recargar();
  };

  const usadas = new Map<string, number>();
  gastos.forEach((g) => {
    if (g.fx_op) usadas.set(g.fx_op, (usadas.get(g.fx_op) || 0) + 1);
  });

  const serie = [...cotizaciones].sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
  const ultima = cotizaciones.length ? cotizaciones[cotizaciones.length - 1] : null;
  const manuales = cotizaciones.filter((c) => c.origen === 'manual');

  const tcs = fx.map((f) => f.tc);
  const min = tcs.length ? Math.min(...tcs) : 0;
  const max = tcs.length ? Math.max(...tcs) : 0;

  return (
    <section className="pantalla">
      <div className="kpis">
        <div className="kpi">
          <div className="lbl">Cambio de referencia</div>
          <div className="val">{ars(tcRef)}</div>
          <div className="alt">
            {ultima
              ? `${ultima.fecha.split('-').reverse().join('/')} · ${ultima.origen === 'manual' ? 'a mano' : 'operación de obra'}`
              : 'sin datos'}
          </div>
        </div>
        <div className="kpi">
          <div className="lbl">Operaciones de obra</div>
          <div className="val">{fx.length}</div>
          <div className="alt">traídas de LUCA</div>
        </div>
        <div className="kpi">
          <div className="lbl">Mínima / máxima</div>
          <div className="val" style={{ fontSize: 17 }}>{ars(min)} – {ars(max)}</div>
          <div className="alt">de las operaciones</div>
        </div>
        <div className="kpi">
          <div className="lbl">Cargadas a mano</div>
          <div className="val">{manuales.length}</div>
          <div className="alt">para valuar lo pendiente</div>
        </div>
      </div>

      <div className="card">
        <h2>Cargar una cotización <span className="sub">para valuar lo que falta pagar</span></h2>
        <div className="hint">
          Lo ya pagado queda congelado al cambio de su propio pago. Esto se usa para el
          presupuesto que todavía no se ejecutó y las cuotas pendientes. Se toma siempre
          la última cotización de la lista, sea de acá o de una operación de la obra.
        </div>
        <div className="fila" style={{ marginTop: 10 }}>
          <div>
            <label>Fecha</label>
            <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
          </div>
          <div>
            <label>Pesos por dólar</label>
            <input
              type="number" step="0.01" value={valor} placeholder="0"
              onChange={(e) => setValor(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void guardar(); }}
            />
          </div>
        </div>
        <label>Nota</label>
        <input
          type="text" value={nota} placeholder="Ej. blue de hoy"
          onChange={(e) => setNota(e.target.value)}
        />
        <button className="btn" onClick={guardar} disabled={guardando}>
          Guardar cotización
        </button>
        <button className="btn sec" onClick={sincronizar} disabled={sincronizando}>
          {sincronizando ? 'Consultando LUCA…' : 'Traer operaciones nuevas de LUCA'}
        </button>
      </div>

      {manuales.length > 0 && (
        <div className="card">
          <h2>Cotizaciones cargadas a mano</h2>
          {[...manuales].reverse().map((c) => (
            <div className="item" style={{ cursor: 'default' }} key={c.fecha}>
              <div>
                <div className="t">
                  {c.fecha.split('-').reverse().join('/')} · {ars(c.tc)}
                  {ultima?.fecha === c.fecha && ultima.origen === 'manual' && (
                    <> <span className="chip">en uso</span></>
                  )}
                </div>
                <div className="d">{c.detalle || 'sin nota'}</div>
              </div>
              <div className="m">
                <button className="btn sec mini" onClick={() => borrar(c.fecha)}>Borrar</button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <h2>
          Operaciones de la cuenta Obra
          <span className="sub">cada punto es una operación</span>
        </h2>
        <div className="hint">
          Cada gasto toma la tasa de la operación que lo financió, no un promedio del día.
          Puede haber dos tasas distintas en la misma fecha.
        </div>
        <div style={{ marginTop: 12 }}>
          <Dispersion puntos={[...fx].sort((a, b) => (a.fecha < b.fecha ? -1 : 1))} />
        </div>
      </div>

      <div className="card">
        <h2>Serie completa <span className="sub">lo de LUCA y lo cargado a mano</span></h2>
        {!serie.length ? (
          <div className="vacio">Sin cotizaciones.</div>
        ) : (
          <table>
            <tbody>
              <tr>
                <th>Fecha</th><th className="n">Cambio</th><th>Origen</th><th className="n">Gastos</th>
              </tr>
              {serie.slice(0, 40).map((c, i) => (
                <tr key={`${c.fecha}-${c.origen}-${i}`}>
                  <td>{c.fecha.split('-').reverse().join('/')}</td>
                  <td className="n">{ars(c.tc)}</td>
                  <td>
                    {c.origen === 'manual'
                      ? <span className="chip pronto">a mano</span>
                      : <span className="d">{c.detalle}</span>}
                  </td>
                  <td className="n">
                    {c.origen === 'luca' && c.detalle?.startsWith('Operación ')
                      ? (usadas.get(c.detalle.replace('Operación ', '')) || '—')
                      : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

